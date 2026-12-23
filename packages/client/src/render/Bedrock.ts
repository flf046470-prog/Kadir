import * as THREE from 'three';
import { PhysicsWorld, fractalNoise2, makeRaycastResult, valueNoise2 } from '@kc/core';
import type { BoxCollider, Collider, CylinderCollider, LevelDef, SurfaceMaterial } from '@kc/core';
import { BED_DEPTH, RIM, RockSink, SLAB, bedLines, rockBoxes, rockPalette, rockTint } from './rockBoxes.js';
import type { RockDetail } from './rockBoxes.js';
import { rockLook } from './rockFace.js';

export { BED_DEPTH } from './rockBoxes.js';

/**
 * The rock inside a map: cave walls, canyon walls, gorges, ledges and the slabs under them, their
 * columns, and the dripstone under their roofs. How a box becomes rock is `rockBoxes.ts`; what the
 * rock is made of, and the material that draws it, is `rockFace.ts`.
 */

const FACE_SALT = 0x66616365;
const DRIP_SALT = 0x64726970;
/** Air left under dripstone: nothing collides with it, so nobody on the ground may reach it. */
export const DRIP_CLEAR = 5;

const ROCK: ReadonlySet<SurfaceMaterial> = new Set<SurfaceMaterial>(['rock', 'stone', 'redRock']);

/** A box drawn here: bare rock that nothing else draws as something in particular. */
export function isBedrock(c: Collider): c is BoxCollider {
  return c.kind === 'box' && !c.drawAs && ROCK.has(c.surface.material);
}

/** A column of rock standing in a cave: a plain cylinder to the physics. */
export function isRockColumn(c: Collider): c is CylinderCollider {
  return c.kind === 'cylinder' && !c.drawAs && ROCK.has(c.surface.material);
}

/** Every rock box of a map as one mesh. */
export function bedrockGeometry(level: LevelDef, boxes: readonly BoxCollider[], detail: RockDetail): THREE.BufferGeometry {
  return rockBoxes(level, boxes, { detail }).build();
}

/**
 * Columns of rock, for the same mesh as the walls round them. Drawn as the cylinders they are they
 * were lengths of pipe. Waisted, ribbed and worn, inwards only and by no more than a wall is, so a
 * hold is where the rock is and the top is the top that is stood on.
 */
export function columnGeometry(level: LevelDef, columns: readonly CylinderCollider[], detail: RockDetail): THREE.BufferGeometry | null {
  if (columns.length === 0) return null;
  const { seed } = level;
  const palette = rockPalette(level.id);
  const lines = bedLines(seed, -60, 60);
  const sides = detail === 'full' ? 16 : 9;
  const sink = new RockSink();
  const { tile } = rockLook(level.id);
  const tint = new THREE.Color();
  type Point = { x: number; y: number; z: number; cut: number };
  for (const c of columns) {
    const rows = Math.max(3, Math.round((c.halfHeight * 2) / (detail === 'full' ? 0.4 : 1)));
    const most = Math.min(BED_DEPTH, c.radius * 0.34);
    const rings = Array.from({ length: rows + 1 }, (_, r) => {
      const t = r / rows;
      const y = c.center.y - c.halfHeight + t * c.halfHeight * 2;
      return Array.from({ length: sides }, (__, s): Point => {
        const a = (s / sides) * Math.PI * 2;
        const [ux, uz] = [Math.cos(a), Math.sin(a)];
        const [px, pz] = [c.center.x + ux * c.radius, c.center.z + uz * c.radius];
        const waist = 0.4 * Math.sin(Math.PI * Math.min(1, t * 1.15)) ** 2;
        const ribs = 0.5 + 0.5 * fractalNoise2(seed ^ FACE_SALT, px * 2.1 + y * 0.25, pz * 2.1 - y * 0.25, 1.1, 2, 0.6);
        const lumps = 0.5 + 0.5 * fractalNoise2(seed ^ DRIP_SALT, px + y * 0.9, pz - y * 0.9, 1.3, 2, 0.5);
        const cut = most * Math.min(1, waist + 0.4 * ribs + 0.35 * lumps);
        const at = c.radius - Math.min(most + RIM * 0.5, cut + (r === rows ? RIM * 0.5 : 0));
        return { x: c.center.x + ux * at, y: r === rows ? y : y + (r === 0 ? 0 : (lumps - 0.5) * 0.1), z: c.center.z + uz * at, cut };
      });
    });
    const foot = c.center.y - c.halfHeight;
    const corner = (p: Point, normal: readonly [number, number, number], u: number, v: number, up: 0 | 1): number => {
      let bed = lines.findIndex((line) => line > p.y);
      if (bed < 0) bed = lines.length;
      const cover = rockTint(tint, seed, palette, { x: p.x, y: p.y, z: p.z, bed, hollow: up ? 0 : (p.cut - most * 0.6) * 0.5, under: 0, up, foot: up ? 9 : p.y - foot, open: false });
      return sink.corner(p.x, p.y, p.z, normal[0], normal[1], normal[2], u / tile, v / tile, tint, cover);
    };
    const round = 2 * Math.PI * c.radius;
    // One column of corners more than there are sides: the photograph has to end where it began.
    const skin = rings.map((ring, r) =>
      Array.from({ length: sides + 1 }, (_, s) => {
        const p = ring[s % sides] as Point;
        const [before, after] = [ring[(s + sides - 1) % sides] as Point, ring[(s + 1) % sides] as Point];
        const [low, high] = [rings[Math.max(0, r - 1)]![s % sides] as Point, rings[Math.min(rows, r + 1)]![s % sides] as Point];
        const [ax, az] = [after.x - before.x, after.z - before.z];
        const [bx, by, bz] = [high.x - low.x, high.y - low.y, high.z - low.z];
        const n = new THREE.Vector3(-az * by, az * bx - ax * bz, ax * by).negate().normalize();
        if (n.x * (p.x - c.center.x) + n.z * (p.z - c.center.z) < 0) n.negate();
        return corner(p, [n.x, n.y, n.z], (-s / sides) * round + c.center.x * 3, p.y + c.center.z, 0);
      }),
    );
    for (let r = 0; r < rows; r++) {
      for (let s = 0; s < sides; s++) {
        const [p, q, t, u] = [skin[r]![s], skin[r]![s + 1], skin[r + 1]![s + 1], skin[r + 1]![s]] as [number, number, number, number];
        sink.triangle(p, u, t);
        sink.triangle(p, t, q);
      }
    }
    const up = [0, 1, 0] as const;
    const middle = corner({ x: c.center.x, y: c.center.y + c.halfHeight, z: c.center.z, cut: 0 }, up, c.center.x, -c.center.z, 1);
    const rim = (rings.at(-1) as Point[]).map((p) => corner(p, up, p.x, -p.z, 1));
    for (let s = 0; s < sides; s++) sink.triangle(middle, rim[(s + 1) % sides] as number, rim[s] as number);
  }
  return sink.build();
}

/**
 * Dripstone under the roofs of a map's caves, for the same mesh as the rock it hangs from; null where
 * there is no roof high enough. It hangs in clusters, as water finds the same cracks, and only where
 * nobody can stand under it closer than `DRIP_CLEAR`: it is not in the physics.
 */
export function dripstoneGeometry(level: LevelDef, boxes: readonly BoxCollider[], detail: RockDetail): THREE.BufferGeometry | null {
  const { seed } = level;
  const world = new PhysicsWorld(level.colliders);
  const palette = rockPalette(level.id);
  const ray = makeRaycastResult();
  const sink = new RockSink();
  const { tile } = rockLook(level.id);
  const tint = new THREE.Color();
  const step = detail === 'full' ? 1.7 : 2.4;
  const sides = detail === 'full' ? 7 : 5;
  const profile = detail === 'full' ? [1, 0.52, 0.27, 0.13] : [1, 0.36];
  for (const box of boxes) {
    const { center, half } = box;
    if (half.x * half.z * 4 < SLAB || Math.min(half.x, half.z) <= 3 || box.yaw !== 0) continue;
    const bottom = center.y - half.y;
    for (let gx = -half.x + 2; gx < half.x - 2; gx += step) {
      for (let gz = -half.z + 2; gz < half.z - 2; gz += step) {
        const cell = (salt: number): number => 0.5 + 0.5 * Math.max(-1, Math.min(1, 1.6 * valueNoise2((seed ^ DRIP_SALT) + salt, (center.x + gx) * 9.7 + 0.5, (center.z + gz) * 9.7 + 0.5)));
        const cluster = fractalNoise2(seed ^ DRIP_SALT, center.x + gx, center.z + gz, 7, 2, 0.5);
        if (cluster < 0.1 || cell(1) < 0.35) continue;
        const x = center.x + gx + (cell(2) - 0.5) * step;
        const z = center.z + gz + (cell(3) - 0.5) * step;
        // Asked at the edges of the widest root as well: a ledge may stand beside its middle.
        let air = 60;
        for (const [ox, oz] of [[0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]] as const) {
          world.raycast(ray, { x: x + ox, y: bottom - 0.05, z: z + oz }, { x: 0, y: -1, z: 0 }, 60);
          air = Math.min(air, ray.hit ? ray.distance : 0);
        }
        const length = Math.min((0.5 + 6 * cell(4) * cell(5) * cell(5)) * (0.7 + cluster), air - DRIP_CLEAR);
        if (length < 0.3) continue;
        const radius = 0.16 + length * 0.15;
        // Clear of the walls by its own width: half a cone in a wall reads as a mistake.
        if (world.solidClearance({ x, y: bottom - 1.2, z }, 1.5) < Math.min(1.1, radius * 1.2 + 0.1)) continue;
        const spin = cell(6) * 6;
        const point = (r: number, s: number): [number, number, number, number, number] => {
          const t = r / profile.length;
          const a = spin + (s / sides) * Math.PI * 2;
          const wide = r === profile.length ? 0 : (profile[r] as number) * radius * (0.8 + 0.4 * Math.abs(Math.sin(a * 2.3 + spin)));
          // Rooted in the pockets of the roof, which go up by as much as a bed.
          return [x + Math.cos(a) * wide, r === 0 ? bottom + BED_DEPTH : bottom - length * t, z + Math.sin(a) * wide, t, a];
        };
        const put = (v: [number, number, number, number, number], s: number): number => {
          rockTint(tint, seed, palette, { x: v[0], y: v[1] * 0.2, z: v[2], bed: 0, hollow: 0, under: 0, up: 0, foot: 9, open: false });
          // Wet and pale at the tip, where it is growing. Round, not faceted: running water made it.
          tint.multiplyScalar(0.5 + 0.7 * v[3]);
          return sink.corner(v[0], v[1], v[2], Math.cos(v[4]) * 0.97, -0.24, Math.sin(v[4]) * 0.97, (-s / sides) * radius * 6 / tile, v[1] / tile, tint, [0, 0]);
        };
        for (let r = 0; r < profile.length; r++) {
          for (let s = 0; s < sides; s++) {
            const [a, b, c] = [put(point(r, s), s), put(point(r, s + 1), s + 1), put(point(r + 1, s + 1), s + 1)];
            sink.triangle(a, b, c);
            if (r + 1 < profile.length) sink.triangle(a, c, put(point(r + 1, s), s));
          }
        }
      }
    }
  }
  return sink.empty ? null : sink.build();
}

export function isRock(material: SurfaceMaterial): boolean {
  return ROCK.has(material);
}
