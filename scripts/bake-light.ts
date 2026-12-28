#!/usr/bin/env tsx
/**
 * Works out where the sky and the sun reach on each map and writes `packages/client/public/light/<id>.light`.
 *
 *   node_modules/.bin/tsx scripts/bake-light.ts [level id…]
 *
 * Run it whenever a map's solids change: `lightVolume.test.ts` fails until it has been.
 *
 * The sun is traced against the solids themselves, by the physics' own rays, and the leaf cards the game draws, a
 * ray to each texel. The sky takes tens of millions of rays, so those run through the same solids cut
 * into half-metre blocks, with the leaves as a mist that thins the light by how much leaf is in a block.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLevel, closestPointOnCollider, colliderAabb, makeAabb, rayCollider } from '../packages/core/src/index.js';
import type { Collider, LevelDef } from '../packages/core/src/index.js';
import { buildTrees, treeSpeciesFor } from '../packages/client/src/render/Trees.js';
import { LEAF_ALPHA_TEST, leafPixels } from '../packages/client/src/render/leafTexture.js';
import { skyLook } from '../packages/client/src/render/moments.js';
import {
  BOUNCE_RANGE,
  LIGHT_FORMAT,
  SUNS,
  SUN_DEPTH_STEPS,
  SUN_MAP_HEIGHT,
  SUN_MAP_WIDTH,
  lightFingerprint,
  stopsLight,
  writeLight,
} from '../packages/client/src/render/lightFile.js';
import type { SunFrame, SunName } from '../packages/client/src/render/lightFile.js';

type V3 = [number, number, number];

const BLOCK = 0.5;
const STEP: V3 = [2, 1.5, 2];
const RAYS = 128;
const PASSES = 4;
/** Direct sun on a surface facing it, against 1 for the whole sky on level ground: a clear day. */
const SUN: V3 = [3.4, 3.0, 2.4];
const SKY: V3 = [0.8, 0.95, 1.2];
/** What each surface sends back of the light on it, linear. */
const ALBEDO: Record<string, V3> = {
  dirt: [0.17, 0.115, 0.07],
  rock: [0.2, 0.2, 0.18],
  stone: [0.24, 0.23, 0.21],
  wood: [0.17, 0.11, 0.07],
  foliage: [0.1, 0.17, 0.06],
  metal: [0.25, 0.25, 0.25],
  sand: [0.42, 0.34, 0.22],
  ice: [0.42, 0.56, 0.62],
  snow: [0.78, 0.8, 0.84],
  redEarth: [0.4, 0.17, 0.08],
  redRock: [0.3, 0.14, 0.08],
};
const LEAF: V3 = [0.07, 0.12, 0.03];
const MATERIALS = Object.keys(ALBEDO);

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../packages/client/public/light');
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => a.map((v) => v / Math.hypot(...a)) as V3;

/** The box the light is worked out for: where players go. The outback's empty apron is left in the open. */
function playSpace(level: LevelDef): { lo: V3; hi: V3 } {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const c of level.colliders) {
    if (!stopsLight(c) || (c.kind === 'box' && c.drawAs === 'cliff') || (c.kind === 'heightfield' && c.cols * c.cellSize > 140)) continue;
    const box = colliderAabb(makeAabb(), c);
    [box.minX, box.minY, box.minZ].forEach((v, i) => (lo[i] = Math.min(lo[i] as number, v)));
    [box.maxX, box.maxY, box.maxZ].forEach((v, i) => (hi[i] = Math.max(hi[i] as number, v)));
  }
  // A step past the walls, and air over the crowns; nobody sees below the lowest floor.
  return { lo: [lo[0] - 4, lo[1] + 0.5, lo[2] - 4], hi: [hi[0] + 4, hi[1] + 4, hi[2] + 4] };
}

interface Leaves {
  position: ArrayLike<number>;
  uv: ArrayLike<number>;
  index: ArrayLike<number>;
}

function leavesOf(level: LevelDef): Leaves | null {
  const trees = buildTrees(level, treeSpeciesFor(level.id), 'full', 0).leaves;
  if (!trees?.index) return null;
  return { position: trees.getAttribute('position').array, uv: trees.getAttribute('uv').array, index: trees.index.array };
}

/** A sun's view of the box, a depth to every texel: rays against the solids, then the leaf cards drawn over. */
function bakeSun(id: string, name: SunName, colliders: readonly Collider[], leaves: Leaves | null, pixels: Uint8Array | null, lo: V3, hi: V3): { frame: SunFrame; depth: Uint16Array<ArrayBuffer> } {
  const at = skyLook(id, name).light;
  const along = unit([-at.x, -at.y, -at.z]);
  const across = unit(cross(along, [0, 1, 0]));
  const up = cross(across, along);
  const from: V3 = [Infinity, Infinity, Infinity];
  const to: V3 = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < 8; k++) {
    const p: V3 = [k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]];
    [across, up, along].forEach((axis, i) => {
      from[i] = Math.min(from[i] as number, dot(p, axis));
      to[i] = Math.max(to[i] as number, dot(p, axis));
    });
  }
  // The edge walls past the box stand in the sun's way too.
  from[2] -= 60;
  const size: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const frame: SunFrame = { across, up, along, from, size };
  const depth = new Uint16Array(SUN_MAP_WIDTH * SUN_MAP_HEIGHT);
  const origin = { x: 0, y: 0, z: 0 };
  const normal = { x: 0, y: 0, z: 0 };
  const dir = { x: along[0], y: along[1], z: along[2] };
  // Each solid's own patch of the map, so a square of texels asks only the solids that can be over it.
  const patches = colliders.map((c) => {
    const box = colliderAabb(makeAabb(), c);
    const patch = { c, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, nearest: Infinity };
    for (let k = 0; k < 8; k++) {
      const p: V3 = [k & 1 ? box.maxX : box.minX, k & 2 ? box.maxY : box.minY, k & 4 ? box.maxZ : box.minZ];
      const x = ((dot(p, across) - from[0]) / size[0]) * SUN_MAP_WIDTH;
      const y = ((dot(p, up) - from[1]) / size[1]) * SUN_MAP_HEIGHT;
      patch.x0 = Math.min(patch.x0, x);
      patch.x1 = Math.max(patch.x1, x);
      patch.y0 = Math.min(patch.y0, y);
      patch.y1 = Math.max(patch.y1, y);
      patch.nearest = Math.min(patch.nearest, dot(p, along) - from[2]);
    }
    return patch;
  }).sort((a, b) => a.nearest - b.nearest);
  const TILE = 16;
  for (let ty = 0; ty < SUN_MAP_HEIGHT; ty += TILE) {
    for (let tx = 0; tx < SUN_MAP_WIDTH; tx += TILE) {
      const over = patches.filter((p) => p.x1 >= tx && p.x0 <= tx + TILE && p.y1 >= ty && p.y0 <= ty + TILE);
      for (let y = ty; y < ty + TILE; y++) {
        for (let x = tx; x < tx + TILE; x++) {
          const a = from[0] + ((x + 0.5) / SUN_MAP_WIDTH) * size[0];
          const b = from[1] + ((y + 0.5) / SUN_MAP_HEIGHT) * size[1];
          origin.x = across[0] * a + up[0] * b + along[0] * from[2];
          origin.y = across[1] * a + up[1] * b + along[1] * from[2];
          origin.z = across[2] * a + up[2] * b + along[2] * from[2];
          let first = size[2];
          for (const p of over) {
            if (p.nearest > first) break;
            const d = rayCollider(origin, dir, first, p.c, normal);
            if (d >= 0 && d < first) first = d;
          }
          depth[y * SUN_MAP_WIDTH + x] = first < size[2] ? Math.round((first / size[2]) * SUN_DEPTH_STEPS) : SUN_DEPTH_STEPS + 1;
        }
      }
    }
  }
  if (leaves && pixels) drawLeaves(depth, leaves, pixels, frame);
  return { frame, depth };
}

function drawLeaves(depth: Uint16Array, leaves: Leaves, pixels: Uint8Array, frame: SunFrame): void {
  const side = Math.sqrt(pixels.length / 4);
  const corner = (i: number): V3 & { u: number; v: number } => {
    const p: V3 = [leaves.position[i * 3] as number, leaves.position[i * 3 + 1] as number, leaves.position[i * 3 + 2] as number];
    const q: V3 = [
      ((dot(p, frame.across) - frame.from[0]) / frame.size[0]) * SUN_MAP_WIDTH,
      ((dot(p, frame.up) - frame.from[1]) / frame.size[1]) * SUN_MAP_HEIGHT,
      ((dot(p, frame.along) - frame.from[2]) / frame.size[2]) * SUN_DEPTH_STEPS,
    ];
    return Object.assign(q, { u: leaves.uv[i * 2] as number, v: leaves.uv[i * 2 + 1] as number });
  };
  for (let t = 0; t < leaves.index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => corner(leaves.index[t + k] as number)) as [ReturnType<typeof corner>, ReturnType<typeof corner>, ReturnType<typeof corner>];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y <= Math.min(SUN_MAP_HEIGHT - 1, Math.max(a[1], b[1], c[1])); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(SUN_MAP_WIDTH - 1, Math.max(a[0], b[0], c[0])); x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const wb = ((px - a[0]) * (c[1] - a[1]) - (py - a[1]) * (c[0] - a[0])) / area;
        const wc = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) / area;
        const wa = 1 - wb - wc;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const u = Math.min(side - 1, Math.floor((a.u * wa + b.u * wb + c.u * wc) * side));
        const v = Math.min(side - 1, Math.floor((a.v * wa + b.v * wb + c.v * wc) * side));
        if ((pixels[(v * side + u) * 4 + 3] as number) < LEAF_ALPHA_TEST * 255) continue;
        const i = y * SUN_MAP_WIDTH + x;
        depth[i] = Math.min(depth[i] as number, Math.max(0, a[2] * wa + b[2] * wb + c[2] * wc));
      }
    }
  }
}

/** Is the sun on this point? The nearest texel, with `slack` metres of give. */
function lit(sun: { frame: SunFrame; depth: Uint16Array }, x: number, y: number, z: number, slack = 0.4): number {
  const { frame, depth } = sun;
  const p: V3 = [x, y, z];
  const u = Math.floor(((dot(p, frame.across) - frame.from[0]) / frame.size[0]) * SUN_MAP_WIDTH);
  const v = Math.floor(((dot(p, frame.up) - frame.from[1]) / frame.size[1]) * SUN_MAP_HEIGHT);
  if (u < 0 || v < 0 || u >= SUN_MAP_WIDTH || v >= SUN_MAP_HEIGHT) return 1;
  const d = ((dot(p, frame.along) - frame.from[2] - slack) / frame.size[2]) * SUN_DEPTH_STEPS;
  return (depth[v * SUN_MAP_WIDTH + u] as number) >= d ? 1 : 0;
}

interface Blocks {
  lo: V3;
  n: V3;
  /** 0 for air, else one more than the material's place in `MATERIALS`. */
  solid: Uint8Array;
  /** Leaf area facing any way, per metre travelled. */
  mist: Float32Array;
}

function cut(colliders: readonly Collider[], leaves: Leaves | null, cover: number, lo: V3, hi: V3): Blocks {
  const n = lo.map((v, i) => Math.ceil(((hi[i] as number) - v) / BLOCK)) as V3;
  const solid = new Uint8Array(n[0] * n[1] * n[2]);
  const mist = new Float32Array(solid.length);
  const point = { x: 0, y: 0, z: 0 };
  const near = { x: 0, y: 0, z: 0 };
  const normal = { x: 0, y: 0, z: 0 };
  for (const c of colliders) {
    const box = colliderAabb(makeAabb(), c);
    const a = [box.minX, box.minY, box.minZ].map((v, i) => Math.max(0, Math.floor((v - (lo[i] as number)) / BLOCK - 0.5)));
    const b = [box.maxX, box.maxY, box.maxZ].map((v, i) => Math.min((n[i] as number) - 1, Math.ceil((v - (lo[i] as number)) / BLOCK)));
    const material = Math.max(1, MATERIALS.indexOf(c.surface.material) + 1);
    for (let z = a[2] as number; z <= (b[2] as number); z++) {
      for (let y = a[1] as number; y <= (b[1] as number); y++) {
        for (let x = a[0] as number; x <= (b[0] as number); x++) {
          point.x = lo[0] + (x + 0.5) * BLOCK;
          point.y = lo[1] + (y + 0.5) * BLOCK;
          point.z = lo[2] + (z + 0.5) * BLOCK;
          const inside = closestPointOnCollider(near, normal, point, c);
          // A shelf thinner than a block still fills the one it is mostly in.
          if (inside || Math.hypot(point.x - near.x, point.y - near.y, point.z - near.z) <= 0.2) solid[x + n[0] * (y + n[1] * z)] = material;
        }
      }
    }
  }
  if (leaves) {
    const p = (i: number): V3 => [leaves.position[i * 3] as number, leaves.position[i * 3 + 1] as number, leaves.position[i * 3 + 2] as number];
    for (let t = 0; t < leaves.index.length; t += 3) {
      const [a, b, c] = [p(leaves.index[t] as number), p(leaves.index[t + 1] as number), p(leaves.index[t + 2] as number)];
      const normal3 = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
      const area = Math.hypot(...normal3) / 2;
      const at = [0, 1, 2].map((i) => Math.floor((((a[i] as number) + (b[i] as number) + (c[i] as number)) / 3 - (lo[i] as number)) / BLOCK)) as V3;
      if (at.some((v, i) => v < 0 || v >= (n[i] as number))) continue;
      const k = at[0] + n[0] * (at[1] + n[1] * at[2]);
      // A leaf turned any which way hides half its area.
      mist[k] = Math.min(4, (mist[k] as number) + (area * cover * 0.5) / BLOCK ** 3);
    }
  }
  return { lo, n, solid, mist };
}

/** Even directions over the whole sphere, turned so none runs along an axis. */
const DIRECTIONS: V3[] = Array.from({ length: RAYS }, (_, i) => {
  const y = 1 - (2 * i + 1) / RAYS;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.399963 + 0.4;
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});

async function bake(id: string): Promise<void> {
  const started = performance.now();
  const say = (what: string): void => console.log(`  ${((performance.now() - started) / 1000).toFixed(1)} s ${what}`);
  const level = buildLevel(id);
  if (level.id !== id) throw new Error(`there is no level called ${id}`);
  console.log(id);
  const colliders = level.colliders.filter(stopsLight);
  const { lo, hi } = playSpace(level);
  const leaves = leavesOf(level);
  const pixels = leaves ? leafPixels(treeSpeciesFor(id), 256) : null;
  let cover = 0;
  if (pixels) for (let i = 3; i < pixels.length; i += 4) cover += (pixels[i] as number) >= LEAF_ALPHA_TEST * 255 ? 1 : 0;
  cover /= (pixels?.length ?? 4) / 4;

  const suns = {} as Record<SunName, ReturnType<typeof bakeSun>>;
  for (const name of SUNS) {
    suns[name] = bakeSun(id, name, colliders, leaves, pixels, lo, hi);
    say(`${name} sun, ${((suns[name].frame.size[0] / SUN_MAP_WIDTH) * 100).toFixed(0)} × ${((suns[name].frame.size[1] / SUN_MAP_HEIGHT) * 100).toFixed(0)} cm`);
  }

  const roof: V3 = [hi[0], Math.max(hi[1], 30), hi[2]];
  const blocks = cut(colliders, leaves, cover, lo, roof);
  say(`${blocks.n.join(' × ')} blocks`);

  const count = lo.map((v, i) => Math.ceil(((hi[i] as number) - v) / (STEP[i] as number)) + 1) as V3;
  const total = count[0] * count[1] * count[2];
  const { n, solid, mist } = blocks;
  const at = (x: number, y: number, z: number): number => x + n[0] * (y + n[1] * z);
  const probes = new Float32Array(total * 3);
  const valid = new Uint8Array(total);
  // A point that falls in something solid moves to the nearest air within half a step of it.
  const reach = [2, 1, 2] as const;
  for (let i = 0; i < total; i++) {
    const g: V3 = [i % count[0], Math.floor(i / count[0]) % count[1], Math.floor(i / (count[0] * count[1]))];
    const want = g.map((v, k) => (lo[k] as number) + v * (STEP[k] as number)) as V3;
    let best = Infinity;
    for (let dz = -reach[2]; dz <= reach[2]; dz++) {
      for (let dy = -reach[1]; dy <= reach[1]; dy++) {
        for (let dx = -reach[0]; dx <= reach[0]; dx++) {
          const b = [Math.floor((want[0] - lo[0]) / BLOCK) + dx, Math.floor((want[1] - lo[1]) / BLOCK) + dy, Math.floor((want[2] - lo[2]) / BLOCK) + dz] as V3;
          if (b.some((v, k) => v < 0 || v >= (n[k] as number)) || solid[at(...b)]) continue;
          const c = b.map((v, k) => (lo[k] as number) + (v + 0.5) * BLOCK) as V3;
          const d = Math.hypot(c[0] - want[0], c[1] - want[1], c[2] - want[2]);
          if (d < best) {
            best = d;
            probes.set(c, i * 3);
            valid[i] = 1;
          }
        }
      }
    }
  }

  // Sky, and where every ray ended, kept so that each further bounce is a sum and not another trace.
  const sky = new Float32Array(total * 4);
  const ends = new Int32Array(total * RAYS).fill(-1);
  const faces = new Uint8Array(total * RAYS);
  const thin = new Uint8Array(total * RAYS);
  for (let i = 0; i < total; i++) {
    if (!valid[i]) continue;
    for (let r = 0; r < RAYS; r++) {
      const d = DIRECTIONS[r] as V3;
      const p = [0, 1, 2].map((k) => ((probes[i * 3 + k] as number) - (lo[k] as number)) / BLOCK) as V3;
      let x = Math.floor(p[0]);
      let y = Math.floor(p[1]);
      let z = Math.floor(p[2]);
      const sx = d[0] > 0 ? 1 : -1;
      const sy = d[1] > 0 ? 1 : -1;
      const sz = d[2] > 0 ? 1 : -1;
      const ix = Math.abs(1 / d[0]);
      const iy = Math.abs(1 / d[1]);
      const iz = Math.abs(1 / d[2]);
      let tx = (d[0] > 0 ? x + 1 - p[0] : p[0] - x) * ix;
      let ty = (d[1] > 0 ? y + 1 - p[1] : p[1] - y) * iy;
      let tz = (d[2] > 0 ? z + 1 - p[2] : p[2] - z) * iz;
      let t = 0;
      let optical = 0;
      let axis = 1;
      let k = at(x, y, z);
      let end = -1;
      for (;;) {
        const next = tx < ty ? (tx < tz ? tx : tz) : ty < tz ? ty : tz;
        optical += (mist[k] as number) * (next - t) * BLOCK;
        t = next;
        if (tx <= ty && tx <= tz) {
          x += sx;
          tx += ix;
          axis = 0;
          if (x < 0 || x >= n[0]) break;
        } else if (ty <= tz) {
          y += sy;
          ty += iy;
          axis = 1;
          if (y < 0 || y >= n[1]) break;
        } else {
          z += sz;
          tz += iz;
          axis = 2;
          if (z < 0 || z >= n[2]) break;
        }
        k = at(x, y, z);
        if (solid[k]) {
          end = k;
          break;
        }
      }
      const through = Math.exp(-optical);
      thin[i * RAYS + r] = Math.round(through * 255);
      // A ray that leaves by the bottom or low through a side has the ground out there at the end of it.
      if (end < 0 && d[1] > 0) {
        sky[i * 4] = (sky[i * 4] as number) + through / RAYS;
        for (let a = 0; a < 3; a++) sky[i * 4 + 1 + a] = (sky[i * 4 + 1 + a] as number) + (through * (d[a] as number)) / RAYS;
      }
      ends[i * RAYS + r] = end;
      faces[i * RAYS + r] = axis * 2 + ((d[axis] as number) > 0 ? 1 : 0);
    }
  }
  say(`${total} points, ${RAYS} rays each`);

  /** Light on a face, from the pass before: the sun, the sky and what the walls round it gave. */
  let bounce = new Float32Array(total * 4);
  const nearest = (x: number, y: number, z: number): number => {
    const g = [x, y, z].map((v, k) => Math.min((count[k] as number) - 1, Math.max(0, Math.round((v - (lo[k] as number)) / (STEP[k] as number))))) as V3;
    let i = g[0] + count[0] * (g[1] + count[1] * g[2]);
    if (!valid[i] && g[1] + 1 < count[1]) i += count[0];
    return valid[i] ? i : -1;
  };
  const toSun = suns.day.frame.along.map((v) => -v) as V3;
  const cached = new Map<number, V3>();
  const lightOn = (block: number, face: number): V3 => {
    const key = block * 6 + face;
    const known = cached.get(key);
    if (known) return known;
    const axis = face >> 1;
    const normal: V3 = [0, 0, 0];
    normal[axis] = face & 1 ? -1 : 1;
    const c = [block % n[0], Math.floor(block / n[0]) % n[1], Math.floor(block / (n[0] * n[1]))].map((v, k) => (lo[k] as number) + (v + 0.5 + (normal[k] as number) * 0.55) * BLOCK) as V3;
    const direct = Math.max(0, dot(normal, toSun)) * lit(suns.day, ...c);
    const i = nearest(c[0] + normal[0], c[1] + normal[1] * 0.75, c[2] + normal[2]);
    const open = i < 0 ? 0 : Math.max(0, (sky[i * 4] as number) + 2 * dot(normal, [sky[i * 4 + 1] as number, sky[i * 4 + 2] as number, sky[i * 4 + 3] as number]));
    const lean = i < 0 ? 0 : 1 + normal[1] * (bounce[i * 4 + 3] as number);
    const albedo = ALBEDO[MATERIALS[(solid[block] as number) - 1] as string] as V3;
    const light = [0, 1, 2].map((k) => (albedo[k] as number) * (direct * (SUN[k] as number) + open * (SKY[k] as number) + (i < 0 ? 0 : (bounce[i * 4 + k] as number) * lean))) as V3;
    cached.set(key, light);
    return light;
  };
  const beyond = ALBEDO[(colliders.find((c) => c.kind === 'heightfield') ?? colliders[0])?.surface.material ?? 'rock'] as V3;
  const far = beyond.map((a, k) => a * ((SUN[k] as number) * toSun[1] + (SKY[k] as number)) * 0.6) as V3;
  for (let pass = 0; pass < PASSES; pass++) {
    cached.clear();
    const next = new Float32Array(total * 4);
    for (let i = 0; i < total; i++) {
      if (!valid[i]) continue;
      let r0 = 0;
      let g0 = 0;
      let b0 = 0;
      let rise = 0;
      for (let r = 0; r < RAYS; r++) {
        const d = DIRECTIONS[r] as V3;
        const end = ends[i * RAYS + r] as number;
        const clear = (thin[i * RAYS + r] as number) / 255;
        const light = end >= 0 ? lightOn(end, faces[i * RAYS + r] as number) : d[1] <= 0 ? far : null;
        // Leaves on the way glow with the sun that is on the crown.
        const glow = (1 - clear) * 1.6;
        const lr = (light ? light[0] * clear : 0) + LEAF[0] * glow;
        const lg = (light ? light[1] * clear : 0) + LEAF[1] * glow;
        const lb = (light ? light[2] * clear : 0) + LEAF[2] * glow;
        r0 += lr;
        g0 += lg;
        b0 += lb;
        rise += (lr + lg + lb) * d[1];
      }
      const sum = r0 + g0 + b0;
      next[i * 4] = r0 / RAYS;
      next[i * 4 + 1] = g0 / RAYS;
      next[i * 4 + 2] = b0 / RAYS;
      // As the sky's: light on a face looking up is the mean × (1 + lean), one looking down × (1 − lean).
      next[i * 4 + 3] = sum > 0 ? Math.max(-1, Math.min(1, (2 * rise) / sum)) : 0;
    }
    bounce = next;
  }
  say(`${PASSES} bounces`);

  // Points in the rock take their neighbours' light, so a lookup beside a wall is not pulled down by it.
  const filled = Uint8Array.from(valid);
  for (let round = 0; round < 3; round++) {
    const was = Uint8Array.from(filled);
    for (let i = 0; i < total; i++) {
      if (was[i]) continue;
      const g: V3 = [i % count[0], Math.floor(i / count[0]) % count[1], Math.floor(i / (count[0] * count[1]))];
      const sumSky = [0, 0, 0, 0];
      const sumBounce = [0, 0, 0, 0];
      let weight = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const q = [g[0] + dx, g[1] + dy, g[2] + dz] as V3;
            if (q.some((v, k) => v < 0 || v >= (count[k] as number))) continue;
            const j = q[0] + count[0] * (q[1] + count[1] * q[2]);
            if (!was[j]) continue;
            const w = 1 / (dx * dx + dy * dy + dz * dz);
            weight += w;
            for (let k = 0; k < 4; k++) {
              sumSky[k] = (sumSky[k] as number) + w * (sky[j * 4 + k] as number);
              sumBounce[k] = (sumBounce[k] as number) + w * (bounce[j * 4 + k] as number);
            }
          }
        }
      }
      if (weight === 0) continue;
      filled[i] = 1;
      for (let k = 0; k < 4; k++) {
        sky[i * 4 + k] = (sumSky[k] as number) / weight;
        bounce[i * 4 + k] = (sumBounce[k] as number) / weight;
      }
    }
  }

  const byte = (v: number): number => Math.round(Math.max(0, Math.min(1, v)) * 255);
  const skyBytes = new Uint8Array(total * 4);
  const bounceBytes = new Uint8Array(total * 4);
  for (let i = 0; i < total; i++) {
    const s = sky[i * 4] as number;
    skyBytes[i * 4] = byte(Math.sqrt(2 * s));
    for (let k = 1; k < 4; k++) skyBytes[i * 4 + k] = byte(s > 1e-4 ? ((sky[i * 4 + k] as number) / s) * 0.5 + 0.5 : 0.5);
    for (let k = 0; k < 3; k++) bounceBytes[i * 4 + k] = byte(Math.sqrt((bounce[i * 4 + k] as number) / BOUNCE_RANGE));
    bounceBytes[i * 4 + 3] = byte((bounce[i * 4 + 3] as number) * 0.5 + 0.5);
  }

  const packed = await writeLight({
    header: {
      format: LIGHT_FORMAT,
      level: id,
      fingerprint: lightFingerprint(level),
      origin: lo,
      step: STEP,
      count,
      suns: { day: suns.day.frame, sunset: suns.sunset.frame },
    },
    sky: skyBytes,
    bounce: bounceBytes,
    suns: { day: suns.day.depth, sunset: suns.sunset.depth },
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, `${id}.light`), packed);
  say(`${(packed.length / 1024).toFixed(0)} KB, ${count.join(' × ')} points`);
}

const asked = process.argv.slice(2);
for (const id of asked.length > 0 ? asked : ['jungle-world', 'glacier-world', 'outback-station']) await bake(id);
