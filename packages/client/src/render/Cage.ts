import * as THREE from 'three';
import { CAGE_FLOOR, CAGE_RADIUS, cageHalf, ringHasPanel, ringHasPost } from '@kc/core';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ArenaDef, BoxCollider, CylinderCollider, LevelDef } from '@kc/core';

import { fbmField, heightToNormal } from './noise.js';
import { loadScan } from './scan.js';

/** The chain-link's diamond, in metres across, and the wire's share of it. */
export const CHAIN_LINK_CELL = 0.15;
const WIRE = 0.115;
const TEXTURE_SIZE = 128;

/**
 * Chain-link as a texture: a diamond of wire, open in the middle, alpha 255 on the wire and 0
 * between. A `DataTexture`, not a canvas, so it is built the same way under Node as in a browser.
 *
 * The colour is the wire's everywhere, holes included: a mip level averages colour with alpha, and
 * black under the holes turned the far fence dark.
 */
export function chainLinkTexture(): THREE.DataTexture {
  const data = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE * 4);
  for (let y = 0; y < TEXTURE_SIZE; y++) {
    for (let x = 0; x < TEXTURE_SIZE; x++) {
      const u = (x + 0.5) / TEXTURE_SIZE;
      const v = (y + 0.5) / TEXTURE_SIZE;
      // Distance to the nearest of the two diagonals through the tile, which tile into diamonds.
      const a = Math.abs(((u + v) % 1) - 0.5);
      const b = Math.abs((((u - v) % 1) + 1) % 1 - 0.5);
      const wire = Math.min(0.5 - a, 0.5 - b) < WIRE / 2;
      const i = (y * TEXTURE_SIZE + x) * 4;
      data[i] = 205;
      data[i + 1] = 209;
      data[i + 2] = 215;
      data[i + 3] = wire ? 255 : 0;
    }
  }
  const texture = new THREE.DataTexture(data, TEXTURE_SIZE, TEXTURE_SIZE, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** The same diamonds as relief: round wire, and one strand passing over the other where they cross. */
function chainLinkNormals(): THREE.DataTexture {
  const height = new Float32Array(TEXTURE_SIZE * TEXTURE_SIZE);
  for (let y = 0; y < TEXTURE_SIZE; y++) {
    for (let x = 0; x < TEXTURE_SIZE; x++) {
      const u = (x + 0.5) / TEXTURE_SIZE;
      const v = (y + 0.5) / TEXTURE_SIZE;
      const a = 0.5 - Math.abs(((u + v) % 1) - 0.5);
      const b = 0.5 - Math.abs((((u - v) % 1) + 1) % 1 - 0.5);
      const round = (d: number): number => Math.sqrt(Math.max(0, 1 - (d / (WIRE / 2)) ** 2));
      // Which strand is on top swaps from one crossing to the next, as in woven wire.
      const over = Math.sin(u * Math.PI * 2) > 0 ? 0.5 : -0.5;
      height[y * TEXTURE_SIZE + x] = Math.max(round(a) * (1 + over * 0.5), round(b) * (1 - over * 0.5));
    }
  }
  return tiling(new Uint8Array(heightToNormal(height, TEXTURE_SIZE, 5)), TEXTURE_SIZE);
}

function tiling(data: Uint8Array, size: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export interface CageMeshes {
  /** The chain-link, one instance per fence panel. */
  fence: THREE.InstancedMesh;
  dispose(): void;
}

/**
 * A fight cage's fence (`LevelBuilder.cage`, `drawAs: 'cage'`), drawn as chain-link you can see the
 * fight through. The posts and rails it hangs on are `buildCageDressing`'s.
 *
 * Each panel is a plane through the middle of its box, placed by the same `matrixOf` the solid
 * boxes use, so the wire a player sees is where the fence stops them. One draw call for the whole
 * cage. The chain-link casts no shadow: a shadow pass alpha-tests nothing, so it would cast a solid
 * octagon of shade over the floor.
 *
 * Blended, not alpha-tested. A third of the tile is wire, so from the third mip level on the
 * average alpha is under any cut-off that keeps the holes open up close, and the whole fence was
 * discarded: measured on a fixed camera, 11k fence pixels at 20 m, 1.7k at 30 m and none at all
 * past 45 m, which is most of the lobby. Blended, a far fence is the faint grey haze real
 * chain-link is from a distance. Every texel is the same grey, so the order the eight panels blend
 * in cannot show, and depth is not written; one pass for both sides for the same reason.
 */
export function buildCageFence(panels: BoxCollider[], matrixOf: (collider: BoxCollider, out: THREE.Matrix4) => THREE.Matrix4, shadows: boolean): CageMeshes {
  const texture = chainLinkTexture();
  const first = panels[0];
  const normals = chainLinkNormals();
  if (first) {
    texture.repeat.set((first.half.x * 2) / CHAIN_LINK_CELL, (first.half.y * 2) / CHAIN_LINK_CELL);
    normals.repeat.copy(texture.repeat);
  }
  const plane = new THREE.PlaneGeometry(1, 1);
  const fenceMaterial = new THREE.MeshStandardMaterial({
    map: texture,
    normalMap: normals,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // Zinc that has stood outdoors: it takes the light of the sky and gives back half of it.
    color: 0x9a9da0,
    metalness: 0.55,
    roughness: 0.62,
  });
  fenceMaterial.forceSinglePass = true;
  const fence = new THREE.InstancedMesh(plane, fenceMaterial, panels.length);
  fence.userData.kind = 'cage';
  fence.castShadow = false;
  fence.receiveShadow = shadows;
  // Transparent objects are sorted by their own position, and an instanced mesh's is the origin
  // unless it is moved: put it at the cage, and the panels relative to it.
  const middle = new THREE.Vector3();
  for (const panel of panels) middle.add(new THREE.Vector3(panel.center.x, panel.center.y, panel.center.z));
  if (panels.length > 0) middle.divideScalar(panels.length);
  fence.position.copy(middle);
  const toLocal = new THREE.Matrix4().makeTranslation(-middle.x, -middle.y, -middle.z);

  const matrix = new THREE.Matrix4();
  panels.forEach((panel, i) => {
    fence.setMatrixAt(i, matrixOf(panel, matrix).premultiply(toLocal));
  });
  fence.instanceMatrix.needsUpdate = true;

  return {
    fence,
    dispose() {
      plane.dispose();
      texture.dispose();
      normals.dispose();
      fenceMaterial.dispose();
    },
  };
}

const CANVAS_SIZE = 512;
/** How far the canvas lies over the boards: enough that the two never share a depth from the lobby. */
const CANVAS_LIFT = 0.012;
/** A post's padding, round the post that stops you (0.09 m). */
export const POST_PAD = 0.15;
const RED = 0xb3202a;
const BLUE = 0x1f4fa8;
const BLACK = 0x17181c;

/**
 * The fight floor seen from above: stretched canvas inside the octagon, scuffed where people fight,
 * a paw print in the middle, a red and a blue corner, and a black apron outside the fence.
 */
export function canvasTexture(radius: number, half: number): THREE.DataTexture {
  const key = `${radius}:${half}`;
  let data = canvases.get(key);
  if (!data) canvases.set(key, (data = paintCanvas(radius, half)));
  const texture = tiling(data, CANVAS_SIZE);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Painted once: every map's cage is the same size, and nothing is ever drawn on one. */
const canvases = new Map<string, Uint8Array>();

function paintCanvas(radius: number, half: number): Uint8Array {
  const data = new Uint8Array(CANVAS_SIZE * CANVAS_SIZE * 4);
  const c = new THREE.Color();
  const [cloth, black, green, red, blue] = [0xb4ae9f, BLACK, 0x1d3b2a, RED, BLUE].map((hex) => new THREE.Color(hex)) as [THREE.Color, THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  const stains = fbmField(CANVAS_SIZE, { octaves: 4, frequency: 8, lacunarity: 2, gain: 0.55 }, 5, 0.5);
  // Distance to the nearest fence panel: the octagon's flats face 0, 45, 90… degrees.
  const flats = Array.from({ length: 8 }, (_, i) => [Math.sin((i * Math.PI) / 4), Math.cos((i * Math.PI) / 4)] as const);
  for (let py = 0; py < CANVAS_SIZE; py++) {
    const z = (((py + 0.5) / CANVAS_SIZE) * 2 - 1) * half;
    for (let px = 0; px < CANVAS_SIZE; px++) {
      const x = (((px + 0.5) / CANVAS_SIZE) * 2 - 1) * half;
      let edge = Infinity;
      for (const flat of flats) edge = Math.min(edge, radius - (x * flat[0] + z * flat[1]));
      const stain = stains[py * CANVAS_SIZE + px] as number;
      if (edge < 0) {
        c.copy(black).multiplyScalar(0.85 + stain * 0.4);
      } else if (edge < 0.3) {
        c.copy(black);
      } else {
        c.copy(cloth).multiplyScalar(0.84 + stain * 0.2);
        // Sewn from strips; the seams run one way.
        if (Math.abs(((x + 60) % 2.4) - 1.2) < 0.018) c.multiplyScalar(0.8);
        const worn = 0.72 + stain * 0.3;
        const r = Math.hypot(x, z);
        if (Math.abs(r - 1.9) < 0.07 || Math.abs(r - 1.72) < 0.025) c.lerp(green, 0.95 * worn);
        if (r < 1.6 && paw(x, z)) c.lerp(green, 0.92 * worn);
        // The corners stand where the red and the blue team do, on Z.
        if (Math.abs(z) > radius * 0.72) c.lerp(z > 0 ? blue : red, 0.85 * worn);
        // Scuffed dark by feet, most of all round the middle.
        c.multiplyScalar(1 - 0.5 * Math.max(0, stain - 0.45) * (r < 4.5 ? 3 : 1.4));
      }
      const i = (py * CANVAS_SIZE + px) * 4;
      data[i] = srgbByte(c.r);
      data[i + 1] = srgbByte(c.g);
      data[i + 2] = srgbByte(c.b);
      data[i + 3] = 255;
    }
  }
  return data;
}

/** The lowest linear value that is written as each byte: `Color.convertLinearToSRGB` turned round. */
const STEPS = Float64Array.from({ length: 257 }, (_, b) => {
  if (b === 0 || b === 256) return b ? Infinity : -Infinity;
  const v = (b - 0.5) / 255;
  return v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** (1 / 0.41666);
});
/** Which byte to start looking from, for every 1024th of the way. */
const NEAREST = Uint8Array.from({ length: 1025 }, (_, i) => STEPS.findLastIndex((v) => v <= i / 1024));
/** A linear value as an sRGB byte. */
function srgbByte(value: number): number {
  let b = NEAREST[Math.min(1024, Math.max(0, Math.floor(value * 1024)))] as number;
  while (value >= (STEPS[b + 1] as number)) b++;
  while (value < (STEPS[b] as number)) b--;
  return b;
}

/** A kangaroo's print: one long toe, a short one either side of it, and the heel. */
function paw(x: number, z: number): boolean {
  const blob = (cx: number, cz: number, rx: number, rz: number, turn: number): boolean => {
    const dx = (x - cx) * Math.cos(turn) - (z - cz) * Math.sin(turn);
    const dz = (x - cx) * Math.sin(turn) + (z - cz) * Math.cos(turn);
    return (dx / rx) ** 2 + (dz / rz) ** 2 < 1;
  };
  return blob(0, 0.35, 0.24, 0.85, 0) || blob(0.45, 0.1, 0.15, 0.48, 0.3) || blob(-0.45, 0.1, 0.15, 0.48, -0.3) || blob(0, -0.85, 0.36, 0.42, 0);
}

export interface CageDressing {
  floor: THREE.Mesh;
  /** Posts, their padding and the rails, in one mesh. */
  frame: THREE.Mesh;
  dispose(): void;
}

/** The strips down `cage-frame`, foot of the picture first (`tools/cage/pack.py`): what a thing is covered in. */
const STRIP = { red: 0, blue: 1, black: 2, rail: 3, zinc: 4 } as const;
const STRIP_COLOR = [RED, BLUE, BLACK, BLACK, 0x9aa0a6];
const STRIP_WIDTH = 192 / 1024;
/** Where the padding is sewn across, as shares of a strip's length. Between them it is stuffed. */
const SEAMS = [0, 0.02, 0.258, 0.503, 0.745, 0.98, 1];

/**
 * How far padding stands out at `t` along a strip, 1 at its fullest: drawn in at each seam, and
 * fuller towards the foot of every length, where the stuffing has slid.
 */
export function stuffing(t: number): number {
  for (let i = 1; i < SEAMS.length; i++) {
    const from = SEAMS[i - 1]!;
    const to = SEAMS[i]!;
    if (t > to) continue;
    const along = Math.max(0, (t - from) / (to - from));
    return Math.sin(Math.PI * Math.pow(along, 0.75)) ** 0.5;
  }
  return 0;
}

/** Tubes in one geometry, each wearing one strip of the frame's picture. */
class Tubes {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly index: number[] = [];

  /** `at(t, angle)` is a point of the skin, `t` along it and `angle` round it; `rows` are the values of `t`. */
  add(strip: number, rows: readonly number[], sides: number, at: (t: number, angle: number, out: THREE.Vector3) => THREE.Vector3): void {
    const first = this.positions.length / 3;
    const color = new THREE.Color(STRIP_COLOR[strip]);
    const p = new THREE.Vector3();
    const along = new THREE.Vector3();
    const round = new THREE.Vector3();
    const q = new THREE.Vector3();
    for (const t of rows) {
      for (let i = 0; i <= sides; i++) {
        const angle = (i / sides) * Math.PI * 2;
        at(t, angle, p);
        along.copy(at(Math.min(1, t + 0.004), angle, q)).sub(at(Math.max(0, t - 0.004), angle, round));
        round.copy(at(t, angle + 0.01, q)).sub(at(t, angle - 0.01, new THREE.Vector3()));
        const n = round.cross(along).normalize();
        this.positions.push(p.x, p.y, p.z);
        this.normals.push(n.x, n.y, n.z);
        this.uvs.push((strip + 0.015 + (i / sides) * 0.97) * STRIP_WIDTH, t);
        this.colors.push(color.r, color.g, color.b);
      }
    }
    for (let r = 1; r < rows.length; r++) {
      for (let i = 0; i < sides; i++) {
        const a = first + (r - 1) * (sides + 1) + i;
        const b = a + sides + 1;
        this.index.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** Rows for padding: both sides of every seam, and enough between to round it. */
const PAD_ROWS = SEAMS.flatMap((s, i) => (i === 0 || SEAMS[i]! - SEAMS[i - 1]! < 0.05 ? [s] : [0.06, 0.2, 0.45, 0.75, 0.94, 1].map((k) => SEAMS[i - 1]! + (s - SEAMS[i - 1]!) * k)));

/** A post that stops you is this thick (`LevelBuilder.cage`). */
const POST = 0.09;

/** One of the posts a cage hangs on, which are drawn with their padding. */
export const isCagePost = (level: LevelDef, c: CylinderCollider): boolean =>
  c.radius <= POST && (level.arenas ?? []).some((a) => Math.abs(Math.hypot(c.center.x - a.center.x, c.center.z - a.center.z) - a.radius / Math.cos(Math.PI / 8)) < 0.01);

/** The cage's posts, pads and rails, in the level's own space. */
export function cageFrameGeometry(rings: readonly ArenaDef[]): THREE.BufferGeometry {
  const tubes = new Tubes();
  for (const ring of rings) addFrame(tubes, ring);
  return tubes.build();
}

function addFrame(tubes: Tubes, arena: ArenaDef): void {
  const { x, y, z } = arena.center;
  const reach = arena.radius / Math.cos(Math.PI / 8);
  const side = arena.radius * Math.tan(Math.PI / 8);
  const height = arena.fenceHeight - 0.1;
  for (let i = 0; i < 8; i++) {
    const corner = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const px = x + Math.sin(corner) * reach;
    const pz = z + Math.cos(corner) * reach;
    const dz = Math.cos(corner) * reach;
    const strip = dz > arena.radius * 0.7 ? STRIP.blue : dz < -arena.radius * 0.7 ? STRIP.red : STRIP.black;
    const post = ringHasPost(arena, i);
    // The bare pipe, up to the height that stops you, with a cap on it.
    if (post) tubes.add(STRIP.zinc, [0, 0.01, 0.955, 0.956, 0.985, 1], 10, (t, a, out) => {
      const r = t > 0.999 || t < 0.001 ? 0.002 : t > 0.99 ? POST * 0.8 : t > 0.955 ? POST * 1.12 : POST;
      return out.set(px + Math.sin(a) * r, y + t * (arena.fenceHeight + 0.2), pz + Math.cos(a) * r);
    });
    // Its padding, laced up the outside, no two hanging alike.
    const lean = Math.sin(i * 2.4) * 0.012;
    if (post) tubes.add(strip, PAD_ROWS, 12, (t, a, out) => {
      const full = stuffing(t);
      const r = POST + (POST_PAD - POST) * (0.45 + 0.55 * full) * (1 - 0.1 * (1 + Math.cos(a)) * 0.5) - (t < 0.001 || t > 0.999 ? 0.02 : 0);
      // The lacing is at the middle of the strip, so half a turn from where the angle starts.
      const turn = corner + Math.PI + a;
      return out.set(px + Math.sin(turn) * r + lean * t, y + 0.05 + t * height, pz + Math.cos(turn) * r);
    });

    if (!ringHasPanel(arena, i)) continue;
    // Along the panel that starts at this corner's right.
    const facing = (i / 8) * Math.PI * 2;
    const cx = x + Math.sin(facing) * arena.radius;
    const cz = z + Math.cos(facing) * arena.radius;
    const rail = (at: number, radius: (t: number) => number, sag: number) => (t: number, a: number, out: THREE.Vector3) => {
      const l = (t * 2 - 1) * (side + 0.04);
      const r = radius(t);
      const outward = Math.sin(a) * r;
      return out.set(cx + Math.cos(facing) * l + Math.sin(facing) * outward, y + at - sag * Math.sin(Math.PI * t) - Math.cos(a) * r, cz - Math.sin(facing) * l + Math.cos(facing) * outward);
    };
    tubes.add(STRIP.rail, [0, 0.1, 0.25, 0.4, 0.49, 0.5, 0.51, 0.6, 0.75, 0.9, 1], 10, rail(arena.fenceHeight - 0.06, (t) => 0.082 + 0.018 * Math.sqrt(Math.abs(Math.sin(Math.PI * 2 * t))), 0.02));
    tubes.add(STRIP.zinc, [0, 1], 8, rail(0.05, () => 0.045, 0));
  }
}

/** A lid over the boards: its top carries the canvas, its sides the last half metre of the apron, turned down. */
function lidGeometry(arena: ArenaDef): THREE.BufferGeometry {
  const half = cageHalf(arena.radius);
  // Up to the line on the side that opens into the next ring, whose lid begins there.
  const west = arena.open !== undefined && arena.open > Math.PI ? -arena.radius : -half - 0.015;
  const east = arena.open !== undefined && arena.open < Math.PI ? arena.radius : half + 0.015;
  const lid = new THREE.BoxGeometry(east - west, CAGE_FLOOR + CANVAS_LIFT, half * 2 + 0.03);
  lid.translate((west + east) / 2, CANVAS_LIFT - (CAGE_FLOOR + CANVAS_LIFT) / 2, 0);
  const normal = lid.getAttribute('normal');
  const at = lid.getAttribute('position');
  const uv = lid.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    if (normal.getY(i) > 0.5) uv.setXY(i, at.getX(i) / (half * 2) + 0.5, at.getZ(i) / (half * 2) + 0.5);
    else uv.setXY(i, 0.005 + uv.getX(i) * 0.99, 0.005 + (1 - uv.getY(i)) * 0.034);
  }
  return lid.translate(arena.center.x, arena.center.y, arena.center.z);
}

/**
 * What a cage wears over the boards and posts that stop you: the canvas with its skirt, and posts,
 * padding and rails, a red and a blue corner among the black. Two draw calls. Nothing here is solid;
 * the pads stand 6 cm proud of their posts, as padding does.
 *
 * Its canvas, leather and zinc are photographs (`tools/cage/pack.py`). Until they arrive the floor is
 * painted by `canvasTexture` and the frame by its corners' colours.
 */
export function buildCageDressing(rings: readonly ArenaDef[], shadows: boolean, normals = true): CageDressing {
  // One picture for every size of ring: `cageHalf` keeps the floor and the fence in proportion.
  const texture = canvasTexture(CAGE_RADIUS, cageHalf(CAGE_RADIUS));
  const lids = rings.map(lidGeometry);
  const lid = lids.length === 1 ? lids[0]! : mergeGeometries(lids)!;
  const canvas = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.9, metalness: 0 });
  const floor = new THREE.Mesh(lid, canvas);
  floor.receiveShadow = shadows;
  floor.userData.kind = 'cage-floor';

  const tubes = cageFrameGeometry(rings);
  const cover = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0 });
  const frame = new THREE.Mesh(tubes, cover);
  frame.userData.kind = 'cage-frame';
  frame.castShadow = shadows;
  frame.receiveShadow = shadows;

  let gone = false;
  const files = '/textures/props/cage';
  void Promise.all([loadScan(`${files}-floor.ktx2`, 'color', { repeat: false, anisotropy: 8 }), normals ? loadScan(`${files}-weave.ktx2`, 'normal') : null]).then(([map, weave]) => {
    if (gone || !map) return;
    canvas.map = map;
    if (weave) {
      // The scan's cloth is 27 cm across.
      weave.repeat.setScalar((cageHalf(CAGE_RADIUS) * 2) / 0.27);
      canvas.normalMap = weave;
      canvas.normalScale.setScalar(0.5);
    }
    canvas.needsUpdate = true;
    texture.dispose();
  });
  void Promise.all([
    loadScan(`${files}-frame-color.ktx2`, 'color', { repeat: false }),
    normals ? loadScan(`${files}-frame-normal.ktx2`, 'normal', { repeat: false }) : null,
    loadScan(`${files}-frame-arm.ktx2`, 'data', { repeat: false }),
  ]).then(([map, relief, arm]) => {
    if (gone || !map) return;
    cover.map = map;
    cover.vertexColors = false;
    if (relief) cover.normalMap = relief;
    if (arm) {
      cover.roughnessMap = cover.metalnessMap = arm;
      cover.roughness = cover.metalness = 1;
    }
    cover.needsUpdate = true;
  });
  return {
    floor,
    frame,
    dispose() {
      gone = true;
      lid.dispose();
      texture.dispose();
      canvas.dispose();
      tubes.dispose();
      cover.dispose();
    },
  };
}
