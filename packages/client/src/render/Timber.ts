import * as THREE from 'three';
import { Rand } from '@kc/core';
import type { BoxCollider, Collider, CylinderCollider } from '@kc/core';
import { Floats } from './grow.js';
import { ironRoofs, roofFrame } from './Iron.js';
import { fbmField, heightToNormal } from './noise.js';
import { loadScan } from './scan.js';

/**
 * Things built out of wood: diving boards, tree-village platforms, sheds, crates.
 *
 * They were drawn as their boxes in the `wood` surface, which is bark, so a plank was a slab of tree
 * and a shed was a block of it. Somebody sawed these: they are drawn as boards laid side by side with
 * a gap between them, each its own length of grain, its own colour and very slightly its own height.
 *
 * **Inside the box, always**, and flush with its top and sides to within `SINK`: these are stood on,
 * climbed and hidden behind, so what is drawn is what is there.
 */

/** A deal board's width, the gap to the next, and how far one may sit below its neighbour. */
const BOARD = 0.19;
const GAP = 0.008;
export const SINK = 0.012;
/** Thickness of a board nailed to a frame. */
const SIDING = 0.045;
/** Below this height a box is a deck of planks; above it, a frame with boards nailed round it. */
const DECK_HEIGHT = 0.35;
/** The sheet of photographed boards (`tools/timber/pack.py`): one above another, each its whole length. */
const SHEET_ROWS = 8;
const SHEET_LENGTH = BOARD * 16;
/** The longest board anybody carries in; past this two meet end to end. */
const LONGEST = 4.8;

/** Any wooden box nothing else draws: a branch and a log have their own shapes. */
export const isTimber = (c: Collider): c is BoxCollider & { drawAs?: undefined } => c.kind === 'box' && c.surface.material === 'wood' && c.drawAs === undefined;

/** A wooden cylinder nothing else draws: the posts of fences, sheds and towers. */
export const isTimberPost = (c: Collider): c is CylinderCollider & { drawAs?: undefined } => c.kind === 'cylinder' && c.surface.material === 'wood' && c.drawAs === undefined;

class Boards {
  readonly positions = new Floats();
  readonly normals = new Floats();
  readonly uvs = new Floats();
  readonly colors = new Floats();
}

/** One thing made of timber, put into `into` with the rest. */
class Joinery {
  private readonly positions: Floats;
  private readonly normals: Floats;
  private readonly uvs: Floats;
  private readonly colors: Floats;

  constructor(
    into: Boards,
    private readonly rand: Rand,
    private readonly place: (x: number, y: number, z: number) => THREE.Vector3,
    private readonly turn: (x: number, y: number, z: number) => THREE.Vector3,
  ) {
    this.positions = into.positions;
    this.normals = into.normals;
    this.uvs = into.uvs;
    this.colors = into.colors;
  }

  /** Boards end to end from `lo` to `hi`, each no longer than one is, their ends nowhere in line. */
  run(lo: [number, number, number], hi: [number, number, number], along: 0 | 1 | 2): void {
    const length = hi[along] - lo[along];
    const n = Math.ceil(length / LONGEST);
    let from = lo[along];
    for (let i = 0; i < n; i++) {
      const to = i === n - 1 ? hi[along] : lo[along] + ((i + 1 + this.rand.range(-0.3, 0.3)) * length) / n;
      const a: [number, number, number] = [...lo];
      const b: [number, number, number] = [...hi];
      a[along] = from;
      b[along] = i === n - 1 ? to : to - GAP / 2;
      this.board(a, b, along);
      from = to + GAP / 2;
    }
  }

  /** A round post squared with an adze: eight long faces, their arrises on the cylinder, and a weathered top. */
  post(radius: number, half: number): void {
    const row = Math.floor(this.rand.range(0, SHEET_ROWS - 1e-6));
    const tone = this.rand.range(0.8, 1.05);
    const turned = this.rand.range(0, Math.PI / 4);
    const chamfer = Math.min(0.05, radius * 0.25);
    const width = 2 * radius * Math.sin(Math.PI / 8);
    const share = Math.min(1, width / (BOARD * 0.8));
    const at = (i: number, r: number, y: number): THREE.Vector3 => {
      const a = turned + (i / 8) * Math.PI * 2;
      return this.place(Math.sin(a) * r, y, Math.cos(a) * r);
    };
    const put = (p: THREE.Vector3, n: THREE.Vector3, u: number, t: number, shade: number): void => {
      this.positions.push3(p.x, p.y, p.z);
      this.normals.push3(n.x, n.y, n.z);
      this.uvs.push2(u, (row + 0.04 + 0.92 * t) / SHEET_ROWS);
      this.colors.push3(tone * shade, tone * shade, tone * shade);
    };
    for (let i = 0; i < 8; i++) {
      const a = turned + ((i + 0.5) / 8) * Math.PI * 2;
      const u0 = this.rand.range(0, 1);
      const t0 = this.rand.range(0, 1 - share);
      const shade = this.rand.range(0.9, 1.06);
      // The arris is worn, so light turns it rather than breaking on it.
      const flat = this.turn(Math.sin(a), 0, Math.cos(a));
      const edge = (k: number): THREE.Vector3 => at(k, 1, 0).sub(this.place(0, 0, 0)).lerp(flat, 0.55).normalize();
      const [l, r] = [edge(i), edge(i + 1)];
      const rows: [number, number][] = [[-half, radius], [half - chamfer, radius], [half, radius - chamfer]];
      for (let k = 1; k < rows.length; k++) {
        const [y0, r0] = rows[k - 1]!;
        const [y1, r1] = rows[k]!;
        const up = k === 2 ? this.turn(0, 0.8, 0) : this.turn(0, 0, 0);
        const [nl, nr] = [l.clone().add(up).normalize(), r.clone().add(up).normalize()];
        const quad = [[i, r0, y0, nl, 0], [i + 1, r0, y0, nr, 1], [i + 1, r1, y1, nr, 1], [i, r1, y1, nl, 0]] as const;
        for (const q of [0, 1, 2, 0, 2, 3]) {
          const [c, rad, y, n, side] = quad[q]!;
          put(at(c, rad, y), n, u0 + (y + half) / SHEET_LENGTH, t0 + share * side, k === 2 ? shade * 0.85 : shade);
        }
      }
      const top = this.turn(0, 1, 0);
      const cap = radius - chamfer;
      put(this.place(0, half, 0), top, u0, 0.5, 0.6);
      put(at(i, cap, half), top, u0 + cap / SHEET_LENGTH, 0.5 - share / 2, 0.6);
      put(at(i + 1, cap, half), top, u0 + cap / SHEET_LENGTH, 0.5 + share / 2, 0.6);
    }
  }

  /** One sawn board, its grain along `along` (0 x, 1 y, 2 z). */
  board(lo: [number, number, number], hi: [number, number, number], along: 0 | 1 | 2): void {
    const u0 = this.rand.range(0, 1);
    const row = Math.floor(this.rand.range(0, SHEET_ROWS - 1e-6));
    const tone = this.rand.range(0.78, 1.08);
    const warm = this.rand.range(0.96, 1.05);
    for (let axis = 0; axis < 3; axis++) {
      const a = (axis + 1) % 3;
      const b = (axis + 2) % 3;
      // A sawn end is darker than a face, and shows none of its length.
      const end = axis === along ? 0.62 : 1;
      for (const side of [0, 1]) {
        const corner = (i: number, j: number): [number, number, number] => {
          const p: [number, number, number] = [0, 0, 0];
          p[axis] = (side ? hi : lo)[axis] as number;
          p[a] = (i ? hi : lo)[a] as number;
          p[b] = (j ? hi : lo)[b] as number;
          return p;
        };
        const quad = side ? [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)] : [corner(0, 0), corner(0, 1), corner(1, 1), corner(1, 0)];
        const placed = quad.map((p) => this.place(p[0], p[1], p[2]));
        const n = this.turn(axis === 0 ? (side ? 1 : -1) : 0, axis === 1 ? (side ? 1 : -1) : 0, axis === 2 ? (side ? 1 : -1) : 0);
        const across = axis === along ? a : a === along ? b : a;
        // One board of the photograph across one board here, never past its edge; a thin side shows a slice.
        const width = (hi[across] as number) - (lo[across] as number);
        const share = Math.min(1, width / (BOARD * 0.8));
        for (const k of [0, 1, 2, 0, 2, 3]) {
          const p = quad[k] as [number, number, number];
          const w = placed[k] as THREE.Vector3;
          this.positions.push3(w.x, w.y, w.z);
          this.normals.push3(n.x, n.y, n.z);
          const t = 0.04 + 0.92 * share * (((p[across] as number) - (lo[across] as number)) / width);
          this.uvs.push2(u0 + (axis === along ? (p[b] as number) : (p[along] as number)) / SHEET_LENGTH, (row + t) / SHEET_ROWS);
          this.colors.push3(tone * end * warm, tone * end, (tone * end) / warm);
        }
      }
    }
  }
}

/** Boards across [lo, hi] at the board's width, as near as a whole number of them comes. */
function courses(lo: number, hi: number): [number, number][] {
  const n = Math.max(1, Math.round((hi - lo) / BOARD));
  const w = (hi - lo) / n;
  return Array.from({ length: n }, (_, i) => [lo + i * w + (i === 0 ? 0 : GAP / 2), lo + (i + 1) * w - (i === n - 1 ? 0 : GAP / 2)]);
}

/** Every timber box as one mesh of boards, every post with them, and what is under the roofs among a map's `iron`, in world coordinates. */
export function timberGeometry(boxes: readonly BoxCollider[], seed: number, posts: readonly CylinderCollider[] = [], iron: readonly BoxCollider[] = []): THREE.BufferGeometry {
  const all = new Boards();
  const { positions, normals, uvs, colors } = all;
  boxes.forEach((box, index) => {
    const rand = new Rand((seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0);
    const s = Math.sin(box.yaw);
    const c = Math.cos(box.yaw);
    const turn = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x * c + z * s, y, -x * s + z * c);
    const j = new Joinery(all, rand, (x, y, z) => turn(x, y, z).add(new THREE.Vector3(box.center.x, box.center.y, box.center.z)), turn);
    const { x: hx, y: hy, z: hz } = box.half;
    if (hy > 2 * Math.max(hx, hz) && Math.min(hx, hz) < 0.2) {
      // A post or a ladder's side: one timber standing up, not a stack of short ones.
      j.run([-hx, -hy, -hz], [hx, hy, hz], 1);
    } else if (hy * 2 <= DECK_HEIGHT) {
      // Boards the long way, on bearers across under them.
      const thick = Math.min(hy * 2, 0.06 + hy * 0.3);
      const long: 0 | 2 = hx >= hz ? 0 : 2;
      const wide = long === 0 ? hz : hx;
      const length = long === 0 ? hx : hz;
      for (const [a, b] of courses(-wide, wide)) {
        const drop = rand.range(0, SINK);
        const lo: [number, number, number] = [-hx, hy - thick, -hz];
        const hi: [number, number, number] = [hx, hy - drop, hz];
        lo[2 - long] = a;
        hi[2 - long] = b;
        j.run(lo, hi, long);
      }
      if (hy * 2 - thick > 0.03) {
        const bearers = Math.max(2, Math.round((length * 2) / 1.4) + 1);
        for (let i = 0; i < bearers; i++) {
          const at = -length + 0.09 + ((length * 2 - 0.18) * i) / (bearers - 1);
          const lo: [number, number, number] = [-hx * 0.97, -hy, -hz * 0.97];
          const hi: [number, number, number] = [hx * 0.97, hy - thick, hz * 0.97];
          lo[long] = at - 0.055;
          hi[long] = at + 0.055;
          j.board(lo, hi, (2 - long) as 0 | 2);
        }
      }
    } else {
      // A post at each corner, boards nailed between them, and a deck on top.
      const post = Math.min(0.13, hx * 0.4, hz * 0.4);
      const cap = 0.05;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          j.board([sx > 0 ? hx - post : -hx, -hy, sz > 0 ? hz - post : -hz], [sx > 0 ? hx : -hx + post, hy - cap, sz > 0 ? hz : -hz + post], 1);
        }
      }
      for (const [a, b] of courses(-hy, hy - cap)) {
        const inset = 0.008 + rand.range(0, SINK * 0.6);
        for (const side of [-1, 1]) {
          const x0 = side > 0 ? hx - SIDING : -hx + inset;
          const z0 = side > 0 ? hz - SIDING : -hz + inset;
          j.run([-hx + post, a, z0], [hx - post, b, side > 0 ? hz - inset : -hz + SIDING], 0);
          j.run([x0, a, -hz + post], [side > 0 ? hx - inset : -hx + SIDING, b, hz - post], 2);
        }
      }
      for (const [a, b] of courses(-hz, hz)) j.run([-hx, hy - cap, a], [hx, hy - rand.range(0, SINK * 0.5), b], 0);
    }
  });
  posts.forEach((c, index) => {
    const turn = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
    const j = new Joinery(all, new Rand((seed ^ Math.imul(index + 1, 0x85ebca6b)) >>> 0), (x, y, z) => turn(x + c.center.x, y + c.center.y, z + c.center.z), turn);
    j.post(c.radius, c.halfHeight);
  });
  ironRoofs(iron).forEach((roof, index) => {
    const turn = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
    const j = new Joinery(all, new Rand((seed ^ Math.imul(index + 1, 0xc2b2ae35)) >>> 0), (x, y, z) => turn(x + roof.center.x, y + roof.center.y, z + roof.center.z), turn);
    for (const beam of roofFrame(roof)) j.run(beam.lo, beam.hi, beam.along);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', positions.attribute(3));
  g.setAttribute('normal', normals.attribute(3));
  g.setAttribute('uv', uvs.attribute(2));
  g.setAttribute('color', colors.attribute(3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

const TIMBERED: ReadonlySet<string> = new Set(['jungle-world', 'glacier-world', 'outback-station']);

/**
 * What a map's boards are drawn with: the photographed ones that belong there (painted once and worn in the
 * forest, bleached silver in the desert, grey with frost on the ice), and drawn grain until they are here.
 */
export function timberMaterial(levelId: string, normals: boolean): { material: THREE.MeshStandardMaterial; dispose(): void } {
  const grain = grainTextures();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, map: grain.map, ...(normals ? { normalMap: grain.normalMap } : {}) });
  let gone = false;
  if (TIMBERED.has(levelId)) {
    const from = `/textures/timber/${levelId}`;
    void Promise.all([loadScan(`${from}_color.ktx2`, 'color', { anisotropy: 8 }), normals ? loadScan(`${from}_normal.ktx2`, 'normal', { anisotropy: 4 }) : null]).then(([map, normalMap]) => {
      if (gone || !map) return;
      material.map = map;
      // Darker than the light they were taken in: boards in shade.
      if (levelId === 'outback-station') material.color.setRGB(2, 1.78, 1.5);
      else material.color.setScalar(1.55);
      if (normalMap) {
        material.normalMap = normalMap;
        // A squeezed picture's first row is its top, so its green points the other way.
        material.normalScale.set(1.2, -1.2);
      }
    });
  }
  return {
    material,
    dispose: () => {
      gone = true;
      material.dispose();
      grain.map.dispose();
      grain.normalMap.dispose();
    },
  };
}

function paintGrain(size: number): { data: Uint8Array; normal: Uint8Array | Uint8ClampedArray } {
  const height = new Float32Array(size * size);
  const data = new Uint8Array(size * size * 4);
  const knots = [[0.23, 0.31, 0.03], [0.71, 0.78, 0.024], [0.55, 0.12, 0.018]] as const;
  const wanders = fbmField(size, { frequency: 2, octaves: 3, lacunarity: 2, gain: 0.5 }, 11);
  const rings = fbmField(size, { frequency: 3, octaves: 2, lacunarity: 2, gain: 0.5 }, 5);
  const fibres = fbmField(size, { frequency: 4, octaves: 2, lacunarity: 2, gain: 0.5 }, 23);
  const wrap = (d: number): number => d - Math.round(d);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Grain bends round a knot rather than running through it.
      let bend = 0;
      let knot = 0;
      for (const [ku, kv, r] of knots) {
        const du = wrap(u - ku) / 3;
        const dv = wrap(v - kv);
        const d = Math.hypot(du, dv);
        bend += Math.sign(dv) * r * 0.9 * Math.exp(-((d / (r * 2.2)) ** 2));
        knot = Math.max(knot, 1 - Math.min(1, d / r));
      }
      const wander = ((wanders[y * size + x] as number) - 0.5) * 0.05;
      const across = v + wander - bend;
      const ring = 0.5 + 0.5 * Math.sin(across * Math.PI * 2 * 9 + (rings[y * size + x] as number) * 5);
      const fibre = (fibres[y * size + x] as number) * 0.4 + fibreAt(u, across, size) * 0.6;
      const h = 0.3 * ring ** 0.7 + 0.25 + 0.45 * fibre - knot * 0.35;
      height[y * size + x] = h;
      // Weathered: silver where it stands proud, brown in the grooves.
      const t = Math.min(1, Math.max(0, h));
      const i = (y * size + x) * 4;
      data[i] = 92 + 88 * t - knot * 60;
      data[i + 1] = 66 + 80 * t - knot * 50;
      data[i + 2] = 44 + 66 * t - knot * 36;
      data[i + 3] = 255;
    }
  }
  return { data, normal: heightToNormal(height, size, 1.3) };
}

const grains = new Map<number, ReturnType<typeof paintGrain>>();
/** Sawn, weathered softwood: grain along u, a knot or two, tileable both ways. */
export function grainTextures(size = 256): { map: THREE.DataTexture; normalMap: THREE.DataTexture } {
  let grain = grains.get(size);
  if (!grain) grains.set(size, (grain = paintGrain(size)));
  const make = (pixels: Uint8Array | Uint8ClampedArray, srgb: boolean): THREE.DataTexture => {
    const texture = new THREE.DataTexture(new Uint8Array(pixels), size, size, THREE.RGBAFormat);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  };
  return { map: make(grain.data, true), normalMap: make(grain.normal, false) };
}

/** Fibres: noise a hair wide and a hand long. Whole numbers of them each way, so the tile closes. */
function fibreAt(u: number, v: number, size: number): number {
  const row = Math.floor((((v % 1) + 1) % 1) * size * 0.5);
  const cells = 6;
  const points = fibrePoints(row, cells);
  const at = u * cells + (points[cells] as number) * cells;
  const i = Math.floor(at);
  const f = at - i;
  const mix = f * f * (3 - 2 * f);
  return (points[i % cells] as number) * (1 - mix) + (points[(i + 1) % cells] as number) * mix;
}

const fibreRows: Float64Array[] = [];
/** How light one row of fibre is at each of its points, and last how far along it starts. */
function fibrePoints(row: number, cells: number): Float64Array {
  const hash = (n: number): number => {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return s - Math.floor(s);
  };
  return (fibreRows[row] ??= Float64Array.from({ length: cells + 1 }, (_, c) => (c === cells ? hash(row) : hash(row * 31.7 + c))));
}
