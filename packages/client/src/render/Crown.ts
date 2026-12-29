import * as THREE from 'three';
import { fractalNoise2 } from '@kc/core';
import type { BoxCollider, Collider, LevelDef } from '@kc/core';
import { isBedrock } from './Bedrock.js';
import { RockSink, bedLines, rockPalette, rockTint } from './rockBoxes.js';
import type { RockDetail } from './rockBoxes.js';
import { ease, rockHash, rockLook } from './rockFace.js';

/**
 * What stands on the high walls inside a map: broken rock along the top of each, with gaps where a joint
 * runs through it, blocks that hang over the edge and a crag here and there. A box ends in a ruled line, and
 * the canyon's and the cave's walls stood ruled against the sky over half the forest.
 *
 * Drawn only. Where somebody can get up on a wall it is a low broken lip along the edge and nothing hangs out;
 * where nobody can, it stands as high as the walls round the map are broken.
 */

/** A wall at least this tall and no thicker than this has a crown, metres. */
const TALL_ENOUGH = 18;
const THICK_AT_MOST = 9;
/** What a leap clears with something over, and how far across to a wall it carries. */
const LEAP = 5.3;
const LEAP_ACROSS = 4;
/** The highest a crown is on a wall somebody can stand on, and how wide a lip of it lies along the edge. */
export const LIP = 0.4;
/** The furthest a block hangs out over the edge, and the most of it under the wall's top. */
export const OVERHANG = 1.8;
const CELL: Record<RockDetail, number> = { full: 1.5, lite: 1.7 };
const SALT = 0x63726f77;

const top = (c: Collider): number => c.center.y + (c.kind === 'box' ? c.half.y : c.kind === 'cylinder' ? c.halfHeight : c.kind === 'sphere' ? c.radius : -Infinity);
const across = (c: Collider): number => (c.kind === 'box' ? Math.max(c.half.x, c.half.z) : c.kind === 'heightfield' ? 0 : c.radius);

/** How far apart two boxes, or a box and something round, are on the plan. */
function apart(b: BoxCollider, c: Collider): number {
  const [hx, hz] = c.kind === 'box' && c.yaw === 0 ? [c.half.x, c.half.z] : [across(c), across(c)];
  return Math.hypot(Math.max(0, Math.abs(b.center.x - c.center.x) - b.half.x - hx), Math.max(0, Math.abs(b.center.z - c.center.z) - b.half.z - hz));
}

/** The walls that get a crown, and whether anybody could ever stand on each. */
export function crownedWalls(level: Pick<LevelDef, 'colliders'>): { wall: BoxCollider; stood: boolean }[] {
  const walls = level.colliders.filter((c): c is BoxCollider => isBedrock(c) && c.yaw === 0 && c.half.y * 2 >= TALL_ENOUGH && Math.min(c.half.x, c.half.z) * 2 <= THICK_AT_MOST)
    // Not one with more rock on top of it.
    .filter((w) => !level.colliders.some((c) => c !== w && c.kind === 'box' && !c.drawAs && top(c) > top(w) + 0.3 && c.center.y - c.half.y < top(w) + 1.5 && apart(w, c) < 0.1));
  const set = new Set<Collider>(walls);
  const found = walls.map((wall) => ({
    wall,
    stood: level.colliders.some((c) => c.kind !== 'heightfield' && !set.has(c) && !(c.kind === 'box' && c.drawAs === 'cliff') && top(c) > top(wall) - LEAP && !(isBedrock(c) && Math.abs(top(c) - top(wall)) < 0.05) && apart(wall, c) < LEAP_ACROSS),
  }));
  // From one wall to the next against it, as high.
  for (let more = true; more; ) {
    more = false;
    for (const a of found) {
      if (a.stood || !found.some((b) => b.stood && top(b.wall) > top(a.wall) - LEAP && apart(a.wall, b.wall) < LEAP_ACROSS)) continue;
      a.stood = more = true;
    }
  }
  return found;
}

/** How high the rock stands over a wall's top at a place, metres: runs of it, gaps down to nothing, a crag now and then. */
export function crownHeight(seed: number, x: number, z: number): number {
  const s = seed ^ SALT;
  // Each block has a height of its own: sloping from one to the next, it is a dune.
  const long = Math.abs(fractalNoise2(s ^ 9, x, z, 6, 1, 0.5)) * 6 + (x + z) / 4.4;
  const block = rockHash(s, Math.floor(long), 3);
  const ragged = 0.5 + 0.5 * fractalNoise2(s, x, z, 6, 3, 0.62);
  const run = ease((fractalNoise2(s ^ 3, x, z, 15, 2, 0.5) + 0.22) / 0.4);
  const crag = ease((fractalNoise2(s ^ 5, x, z, 22, 2, 0.45) - 0.02) / 0.35);
  return 0.15 + Math.max(0, ragged - 0.2) + 0.9 * block * block + run * (0.3 + 0.9 * Math.max(0, ragged) + 1.3 * block) + 5.2 * crag * (0.35 + 0.35 * ragged + 0.3 * block);
}

interface Spot {
  x: number;
  y: number;
  z: number;
  /** Metres along the wall, and round it from one foot of the crown to the other: where the photograph lies. */
  u: number;
  v: number;
}

export function crownGeometry(level: LevelDef, detail: RockDetail): THREE.BufferGeometry | null {
  const sink = new RockSink();
  const { seed } = level;
  const palette = rockPalette(level.id);
  const { tile } = rockLook(level.id);
  const lines = bedLines(seed, -60, 80);
  const tint = new THREE.Color();
  const n = new THREE.Vector3();
  const [e, f] = [new THREE.Vector3(), new THREE.Vector3()];
  for (const { wall, stood } of crownedWalls(level)) {
    const longX = wall.half.x >= wall.half.z;
    const [long, thick] = longX ? [wall.half.x, wall.half.z] : [wall.half.z, wall.half.x];
    const y0 = top(wall);
    const at = (s: number, o: number): [number, number] => (longX ? [wall.center.x + s, wall.center.z + o] : [wall.center.x + o, wall.center.z + s]);
    const steps = Math.max(4, Math.round((long * 2) / CELL[detail]));
    const sections: Spot[][] = [];
    for (let i = 0; i <= steps; i++) {
      // Unevenly far apart: blocks, not courses.
      const s = i === 0 ? -long : i === steps ? long : -long + ((i + 0.55 * (rockHash(seed ^ SALT, wall.id, i) - 0.5)) * long * 2) / steps;
      const end = ease((long - Math.abs(s)) / 2.2);
      const side = (way: -1 | 1): Spot[] => {
        const [ex, ez] = at(s, way * thick);
        const noise = 0.5 + 0.5 * fractalNoise2(seed ^ SALT ^ 11, ex + way * 40, ez, 5, 2, 0.6);
        const high = (stood ? Math.min(LIP, 0.45 * crownHeight(seed, ex, ez)) : crownHeight(seed, ex, ez)) * (0.15 + 0.85 * end);
        const hang = stood ? -0.12 : OVERHANG * ease((noise - 0.35) / 0.4) * end - 0.1;
        // Under the edge, out past it, up its face, over the brow. `off` is measured in from the wall's face.
        const profile: [number, number][] = stood
          ? [[0.72, -1.1], [0.1, -0.35 - 0.3 * noise], [0.16, high * 0.7], [0.75, high], [1.5, 0.02]]
          : [[0.75, -1.5 - noise], [-hang, -0.7 - 0.9 * noise], [-hang * 0.75 + 0.05, high * 0.35], [0.35 + 0.5 * noise, high * 0.85], [Math.max(1, thick * 0.55), high]];
        return profile.map(([off, up]) => {
          const [x, z] = at(s, way * (thick - Math.min(off, thick)));
          return { x, y: y0 + up, z, u: longX ? x : z, v: 0 };
        });
      };
      const [near, far] = [side(-1), side(1).reverse()];
      const [mx, mz] = at(s, 0);
      const ring = [...near, { x: mx, y: y0 + (stood ? 0.01 : crownHeight(seed, mx, mz) * (0.15 + 0.85 * end)), z: mz, u: longX ? mx : mz, v: 0 }, ...far];
      for (let k = 1; k < ring.length; k++) {
        const [a, b] = [ring[k - 1] as Spot, ring[k] as Spot];
        b.v = a.v + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      }
      sections.push(ring);
    }
    const face = (points: readonly Spot[]): void => {
      const [a, b, c] = points as [Spot, Spot, Spot];
      const d = points.at(-1) as Spot;
      n.crossVectors(e.set(c.x - a.x, c.y - a.y, c.z - a.z), points.length > 3 ? f.set(d.x - b.x, d.y - b.y, d.z - b.z) : f.set(b.x - a.x, b.y - a.y, b.z - a.z).negate()).normalize();
      // Each block by itself, flat: a crown rounded off is a loaf.
      const ids = points.map((p) => {
        let bed = lines.findIndex((line) => line > p.y);
        if (bed < 0) bed = lines.length;
        const up = n.y > 0.6 ? 1 : 0;
        const cover = rockTint(tint, seed, palette, { x: p.x, y: p.y, z: p.z, bed, hollow: p.y < y0 ? 0.1 : -0.05, under: n.y < -0.2 ? 0.8 : 0, up, foot: 9, open: true });
        // Rain keeps it clean of earth.
        return sink.corner(p.x, p.y, p.z, n.x, n.y, n.z, p.u / tile, p.v / tile, tint, [cover[0], 0]);
      });
      for (let k = 2; k < ids.length; k++) sink.triangle(ids[0] as number, ids[k - 1] as number, ids[k] as number);
    };
    for (let i = 0; i < steps; i++) {
      const [a, b] = [sections[i] as Spot[], sections[i + 1] as Spot[]];
      for (let k = 0; k + 1 < a.length; k++) {
        const quad = [a[k], a[k + 1], b[k + 1], b[k]] as Spot[];
        face(longX ? quad.reverse() : quad);
      }
    }
    // The two ends, closed.
    for (const [ring, first] of [[sections[0], true], [sections.at(-1), false]] as [Spot[], boolean][]) {
      const cap = ring.map((p) => ({ ...p, u: longX ? p.z : p.x, v: p.y }));
      for (let k = 1; k + 1 < cap.length; k++) {
        const tri = [cap[0], cap[k], cap[k + 1]] as Spot[];
        face(first === longX ? tri : tri.reverse());
      }
    }
  }
  return sink.empty ? null : sink.build();
}
