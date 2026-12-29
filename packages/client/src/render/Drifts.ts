import * as THREE from 'three';
import { fractalNoise2 } from '@kc/core';
import type { Collider, LevelDef } from '@kc/core';
import { bareSpots, biomeFor } from './Undergrowth.js';

/**
 * Snow blown against the foot of whatever stands on the ice, where rock and ice met along a ruled line.
 *
 * Deep on the lee side, scoured to nothing on the other, and never up to a kangaroo's knee: nobody is
 * hidden by it, nothing collides with it, and where something happens on the ground there is none.
 */

export const DRIFT_TALLEST = 0.3;
/** Furthest a drift runs out from what it lies against. */
export const DRIFT_REACH = 1.5;
/** How far into the rock it starts: what is drawn there is cut back from the solid. */
const UNDER = 0.45;
const SALT = 0x736e6f77;
/** The way the wind blows. */
const WIND_WAY = [0.86, 0.5] as const;

interface Foot { x: number; z: number; nx: number; nz: number }

/** Points round what stands there, at the ground, with the way out from it; closed. */
function footOf(c: Collider, floor: number, step: number): Foot[] {
  if (c.kind === 'heightfield') return [];
  const { x, y, z } = c.center;
  if (c.kind === 'box') {
    if (c.yaw !== 0 && c.drawAs !== 'serac') return [];
    const [s, k] = [Math.sin(c.yaw), Math.cos(c.yaw)];
    const round: Foot[] = [];
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
    corners.forEach(([ax, az], i) => {
      const [bx, bz] = corners[(i + 1) % 4] as readonly [number, number];
      const long = Math.abs(bx - ax) * c.half.x + Math.abs(bz - az) * c.half.z;
      const n = Math.max(1, Math.round(long / step));
      for (let j = 0; j < n; j++) {
        const t = j / n;
        const [lx, lz] = [(ax + (bx - ax) * t) * c.half.x, (az + (bz - az) * t) * c.half.z];
        // Outwards from the side, and from both at a corner.
        let [ox, oz] = [az === bz ? 0 : ax, az === bz ? az : 0];
        if (j === 0) [ox, oz] = [ax * Math.SQRT1_2, az * Math.SQRT1_2];
        round.push({ x: x + lx * k + lz * s, z: z - lx * s + lz * k, nx: ox * k + oz * s, nz: -ox * s + oz * k });
      }
    });
    return round;
  }
  const r = c.kind === 'sphere' ? Math.sqrt(Math.max(0, c.radius ** 2 - (y - floor) ** 2)) : c.radius;
  if (r < 0.45) return [];
  const n = Math.max(8, Math.round((r * Math.PI * 2) / step));
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { x: x + Math.cos(a) * r, z: z + Math.sin(a) * r, nx: Math.cos(a), nz: Math.sin(a) };
  });
}

const bottomOf = (c: Collider): number => (c.kind === 'heightfield' ? Infinity : c.center.y - (c.kind === 'box' ? c.half.y : c.kind === 'sphere' ? c.radius : c.halfHeight));
const topOf = (c: Collider): number => (c.kind === 'heightfield' ? -Infinity : 2 * c.center.y - bottomOf(c));

export function driftGeometry(level: LevelDef, detail: 'full' | 'lite'): THREE.BufferGeometry | null {
  if (biomeFor(level.id) !== 'glacier') return null;
  const floors = level.colliders.filter((c) => c.kind === 'box' && c.yaw === 0 && !c.drawAs && (c.surface.material === 'ice' || c.surface.material === 'snow') && c.half.x * c.half.z > 60);
  const spots = bareSpots(level);
  const step = detail === 'full' ? 0.7 : 1.4;
  /** Across a drift, from under the rock to where it is gone: how far out, and how high. */
  const across = detail === 'full' ? [[0, 1], [0.3, 0.72], [0.65, 0.24], [1, 0]] as const : [[0, 1], [0.45, 0.5], [1, 0]] as const;
  const at: number[] = [];
  const index: number[] = [];
  const seed = level.seed ^ SALT;
  const walls = level.colliders.filter((c) => c.kind === 'box' && c.yaw === 0);
  for (const floor of floors) {
    if (floor.kind !== 'box') continue;
    const y = floor.center.y + floor.half.y;
    const on = (x: number, z: number): boolean => Math.abs(x - floor.center.x) <= floor.half.x && Math.abs(z - floor.center.z) <= floor.half.z;
    for (const c of level.colliders) {
      if (c === floor || !['rock', 'ice'].includes(c.surface.material) || floors.includes(c) || bottomOf(c) > y - 0.01 || topOf(c) < y + 0.5) continue;
      const foot = footOf(c, y, step);
      const rows = foot.map(({ x, z, nx, nz }) => {
        const lee = 0.5 + 0.5 * (nx * WIND_WAY[0] + nz * WIND_WAY[1]);
        const vary = 0.5 + 0.9 * fractalNoise2(seed, x, z, 5, 2, 0.5);
        let much = Math.min(1, Math.max(0, (0.25 + 0.75 * lee) * (0.45 + vary)));
        const [ex, ez] = [x + nx * DRIFT_REACH, z + nz * DRIFT_REACH];
        // None over an edge, into the next rock, or where somebody lands.
        if (!on(ex, ez) || walls.some((w) => w.kind === 'box' && w !== c && w !== floor && Math.abs(x + nx * 0.1 - w.center.x) < w.half.x && Math.abs(z + nz * 0.1 - w.center.z) < w.half.z && w.center.y + w.half.y > y + 0.02 && w.center.y - w.half.y < y + 0.6)) much = 0;
        for (const s of spots) if (Math.abs(s.y - y) < 2.5) much *= Math.min(1, Math.max(0, (Math.hypot(s.x - x, s.z - z) - s.radius) / 1.5));
        return much;
      });
      const width = across.length;
      const first = at.length / 3;
      foot.forEach(({ x, z, nx, nz }, i) => {
        const much = rows[i] as number;
        const reach = UNDER + 0.35 + (DRIFT_REACH - 0.35) * much;
        for (const [out, high] of across) at.push(x + nx * (out * reach - UNDER), y + high * DRIFT_TALLEST * much - (out === 1 || much === 0 ? 0.03 : 0), z + nz * (out * reach - UNDER));
      });
      foot.forEach((_, i) => {
        const j = (i + 1) % foot.length;
        if ((rows[i] as number) < 0.06 && (rows[j] as number) < 0.06) return;
        for (let k = 0; k + 1 < width; k++) {
          const [a, b, p, q] = [first + i * width + k, first + j * width + k, first + i * width + k + 1, first + j * width + k + 1];
          index.push(a, b, p, b, q, p);
        }
      });
    }
  }
  if (index.length === 0) return null;
  const flat = new THREE.BufferGeometry();
  flat.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  flat.setIndex(index);
  flat.computeVertexNormals();
  const uv = new Float32Array((at.length / 3) * 2);
  for (let i = 0; i < at.length / 3; i++) [uv[i * 2], uv[i * 2 + 1]] = [at[i * 3] as number, at[i * 3 + 2] as number];
  flat.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return flat;
}
