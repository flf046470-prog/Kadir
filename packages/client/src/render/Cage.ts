import * as THREE from 'three';
import { CAGE_APRON, CAGE_FLOOR } from '@kc/core';
import type { ArenaDef, BoxCollider } from '@kc/core';

import { fbm, heightToNormal } from './noise.js';

/** The chain-link's diamond, in metres across, and the wire's share of it. */
export const CHAIN_LINK_CELL = 0.22;
const WIRE = 0.16;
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
  /** A padded tube along the top of each panel and a thinner one along its foot. */
  rails: THREE.InstancedMesh;
  dispose(): void;
}

/**
 * A fight cage's fence (`LevelBuilder.cage`, `drawAs: 'cage'`), drawn as chain-link you can see the
 * fight through, with a padded top rail and a bar at the foot so the octagon reads at a distance.
 *
 * Each panel is a plane through the middle of its box, placed by the same `matrixOf` the solid
 * boxes use, so the wire a player sees is where the fence stops them. Two draw calls for the whole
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
    metalness: 0.7,
    roughness: 0.42,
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

  // A tube along X, a unit long and a unit across, so a box-shaped matrix lays it along a panel.
  const bar = new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 1).rotateZ(Math.PI / 2);
  const railMaterial = new THREE.MeshStandardMaterial({ color: 0x1d1f24, metalness: 0.2, roughness: 0.65 });
  const rails = new THREE.InstancedMesh(bar, railMaterial, panels.length * 2);
  rails.userData.kind = 'cage-rail';
  rails.castShadow = shadows;
  rails.receiveShadow = shadows;

  const matrix = new THREE.Matrix4();
  panels.forEach((panel, i) => {
    fence.setMatrixAt(i, matrixOf(panel, matrix).premultiply(toLocal));
    const top = panel.center.y + panel.half.y;
    const bottom = panel.center.y - panel.half.y;
    const rail = (y: number, size: number): BoxCollider => ({
      ...panel,
      center: { x: panel.center.x, y, z: panel.center.z },
      half: { x: panel.half.x + 0.04, y: size / 2, z: size / 2 },
    });
    rails.setMatrixAt(i * 2, matrixOf(rail(top - 0.06, 0.2), matrix));
    rails.setMatrixAt(i * 2 + 1, matrixOf(rail(bottom + 0.05, 0.1), matrix));
  });
  fence.instanceMatrix.needsUpdate = true;
  rails.instanceMatrix.needsUpdate = true;

  return {
    fence,
    rails,
    dispose() {
      plane.dispose();
      bar.dispose();
      texture.dispose();
      normals.dispose();
      fenceMaterial.dispose();
      railMaterial.dispose();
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
  const data = new Uint8Array(CANVAS_SIZE * CANVAS_SIZE * 4);
  const c = new THREE.Color();
  const ink = new THREE.Color();
  const cloth = new THREE.Color(0xb4ae9f);
  for (let py = 0; py < CANVAS_SIZE; py++) {
    for (let px = 0; px < CANVAS_SIZE; px++) {
      const u = (px + 0.5) / CANVAS_SIZE;
      const v = (py + 0.5) / CANVAS_SIZE;
      const x = (u * 2 - 1) * half;
      const z = (v * 2 - 1) * half;
      // Distance to the nearest fence panel: the octagon's flats face 0, 45, 90… degrees.
      let edge = Infinity;
      for (let i = 0; i < 8; i++) edge = Math.min(edge, radius - (x * Math.sin((i * Math.PI) / 4) + z * Math.cos((i * Math.PI) / 4)));
      const stain = fbm(u, v, { octaves: 4, frequency: 6, lacunarity: 2, gain: 0.55 }, 5);
      if (edge < 0) {
        c.set(BLACK).multiplyScalar(0.85 + stain * 0.4);
      } else {
        c.copy(cloth).multiplyScalar(0.84 + stain * 0.2);
        // Sewn from strips; the seams run one way.
        if (Math.abs(((x + 60) % 2.4) - 1.2) < 0.018) c.multiplyScalar(0.8);
        const paint = (color: number, strength: number): void => {
          c.lerp(ink.set(color), strength * (0.72 + stain * 0.3));
        };
        const r = Math.hypot(x, z);
        if (Math.abs(r - 1.9) < 0.07 || Math.abs(r - 1.72) < 0.025) paint(0x1d3b2a, 0.95);
        if (paw(x, z)) paint(0x1d3b2a, 0.92);
        // The corners stand where the red and the blue team do, on Z.
        if (Math.abs(z) > radius * 0.72) paint(z > 0 ? BLUE : RED, 0.85);
        // Scuffed dark by feet, most of all round the middle.
        c.multiplyScalar(1 - 0.5 * Math.max(0, fbm(u, v, { octaves: 5, frequency: 11, lacunarity: 2, gain: 0.55 }, 9) - 0.45) * (r < 4.5 ? 3 : 1.4));
        if (edge < 0.3) c.set(BLACK);
      }
      c.convertLinearToSRGB();
      const i = (py * CANVAS_SIZE + px) * 4;
      data[i] = Math.round(THREE.MathUtils.clamp(c.r, 0, 1) * 255);
      data[i + 1] = Math.round(THREE.MathUtils.clamp(c.g, 0, 1) * 255);
      data[i + 2] = Math.round(THREE.MathUtils.clamp(c.b, 0, 1) * 255);
      data[i + 3] = 255;
    }
  }
  const texture = tiling(data, CANVAS_SIZE);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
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
  pads: THREE.InstancedMesh;
  dispose(): void;
}

/**
 * What a cage wears over the boards and posts that stop you: the canvas with its skirt, and padding
 * on the posts, a red and a blue corner among the black. Two draw calls. Nothing here is solid; the
 * pads stand 6 cm proud of their posts, as padding does.
 */
export function buildCageDressing(arena: ArenaDef, shadows: boolean): CageDressing {
  const half = arena.radius + CAGE_APRON;
  const texture = canvasTexture(arena.radius, half);
  const { x, y, z } = arena.center;

  // A lid: its top carries the canvas, its sides the texture's own black border.
  const lid = new THREE.BoxGeometry(half * 2 + 0.03, CAGE_FLOOR + CANVAS_LIFT, half * 2 + 0.03);
  const normal = lid.getAttribute('normal');
  const at = lid.getAttribute('position');
  const uv = lid.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    if (normal.getY(i) > 0.5) uv.setXY(i, at.getX(i) / (half * 2) + 0.5, at.getZ(i) / (half * 2) + 0.5);
    else uv.setXY(i, 0.01 + uv.getX(i) * 0.03, 0.01 + uv.getY(i) * 0.03);
  }
  const canvas = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.93, metalness: 0 });
  const floor = new THREE.Mesh(lid, canvas);
  floor.position.set(x, y + CANVAS_LIFT - (CAGE_FLOOR + CANVAS_LIFT) / 2, z);
  floor.receiveShadow = shadows;
  floor.userData.kind = 'cage-floor';

  const height = arena.fenceHeight - 0.1;
  const pad = new THREE.CapsuleGeometry(POST_PAD, height - POST_PAD * 2, 3, 12);
  const vinyl = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0 });
  const pads = new THREE.InstancedMesh(pad, vinyl, 8);
  pads.userData.kind = 'cage-pad';
  pads.castShadow = shadows;
  pads.receiveShadow = shadows;
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const reach = arena.radius / Math.cos(Math.PI / 8);
  for (let i = 0; i < 8; i++) {
    const corner = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const dz = Math.cos(corner) * reach;
    pads.setMatrixAt(i, matrix.makeTranslation(x + Math.sin(corner) * reach, y + 0.05 + height / 2, z + dz));
    pads.setColorAt(i, color.set(dz > arena.radius * 0.7 ? BLUE : dz < -arena.radius * 0.7 ? RED : BLACK));
  }
  pads.instanceMatrix.needsUpdate = true;
  return {
    floor,
    pads,
    dispose() {
      lid.dispose();
      texture.dispose();
      canvas.dispose();
      pad.dispose();
      vinyl.dispose();
      pads.dispose();
    },
  };
}
