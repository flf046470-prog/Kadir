import type * as THREE from 'three';
import { fractalNoise2 } from '@kc/core';
import type { BoxCollider, LevelDef } from '@kc/core';
import { rockBoxes } from './rockBoxes.js';
import type { RockDetail } from './rockBoxes.js';
import { ease } from './rockFace.js';

/**
 * The walls round the edge of every map, drawn as rock.
 *
 * `LevelBuilder.enclose` walls each edge that drops to the kill plane with a run of thin boxes, each
 * 8–14 m long with its own height — which is right for physics and was drawn literally: a flat slab
 * of stone with a crenellated top, a castle wall round a jungle, a glacier and the outback. It was
 * the most artificial thing on every map, and it is in view from almost everywhere.
 *
 * Three rules keep the drawing honest about what you collide with:
 *
 *  - **Carved, never built out, as far up as anybody can reach**: `REACH` over the highest place there is
 *    to stand near it. Over that the wall may lean out by `BULGE`: buttresses, and what hangs over.
 *  - **Never lower than the wall.** The crest only rises above the box top. The top is out of reach
 *    by `CLIFF_CLEARANCE`, so rock drawn above it costs nothing, and rock drawn below it would leave
 *    an invisible wall over the visible one.
 *  - **Everything is a function of the place** and the level's seed (`rockBoxes.ts`), so two walls that
 *    meet show no seam and every client draws the same rock.
 *
 * The crest follows the tallest wall nearby and falls away from it by `SKYLINE_FALL` on the whole, in
 * ledges, with a broken edge on top and a crag here and there.
 */

/** How steeply the crest may fall from a taller wall towards a shorter one: rise over run (35°). */
export const SKYLINE_FALL = 0.7;
/** The ragged edge above the smoothed crest, metres. */
export const CREST = 2.5;
/** How high a crag may stand over that, in the few places there is one. */
export const CRAG = 6;
/** How far a map's skyline is broken: against mesas ten times as high, or over treetops, a metre or two is a fence. */
const RISE: Record<string, number> = { 'outback-station': 2.2, 'jungle-world': 1.7 };
export const crestRise = (levelId: string): number => RISE[levelId] ?? 1;
/** Height of the ledges a slope of the crest breaks into, metres. */
const LEDGE = 3.6;
const CREST_SALT = 0x63726573;

interface Footprint {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  top: number;
}

function footprint(c: BoxCollider): Footprint {
  return {
    minX: c.center.x - c.half.x,
    maxX: c.center.x + c.half.x,
    minZ: c.center.z - c.half.z,
    maxZ: c.center.z + c.half.z,
    top: c.center.y + c.half.y,
  };
}

/**
 * The crest's height at (x, z): the tallest wall's top less `SKYLINE_FALL` per metre away from it,
 * plus a ragged edge that only ever adds, `rise` times as high as elsewhere. At a point on a wall's own top this is at least that top.
 */
export function cliffCrest(walls: readonly BoxCollider[], seed: number, rise = 1): (x: number, z: number) => number {
  // The highest first: once one stands lower than the crest already is, so does every one after it.
  const prints = walls.map(footprint).sort((a, b) => b.top - a.top);
  return (x, z) => {
    let best = -Infinity;
    for (const f of prints) {
      if (f.top <= best) break;
      const dx = Math.max(f.minX - x, 0, x - f.maxX);
      const dz = Math.max(f.minZ - z, 0, z - f.maxZ);
      if (f.top - SKYLINE_FALL * Math.max(dx, dz) <= best) continue;
      best = Math.max(best, f.top - SKYLINE_FALL * Math.sqrt(dx * dx + dz * dz));
    }
    // A fall as straight as a roof's is a roof's. It goes down in ledges, none level with the next one's.
    const lift = 3 * fractalNoise2(seed ^ CREST_SALT ^ 7, x, z, 23, 2, 0.5);
    const t = (best + lift) / LEDGE;
    const step = t - Math.floor(t);
    const ledge = (Math.max(step, ease(step / 0.45)) - step) * LEDGE;
    const ragged = 0.5 + 0.5 * fractalNoise2(seed ^ CREST_SALT, x, z, 9, 3, 0.62);
    // Here and there a crag, with a lot of low wall between them: evenly broken is a fence too.
    const crag = ease((fractalNoise2(seed ^ CREST_SALT ^ 3, x, z, 21, 2, 0.45) - 0.08) / 0.42);
    return best + ledge + rise * (CREST * Math.min(1, Math.max(0, ragged)) + CRAG * crag * (0.55 + 0.45 * ragged));
  };
}

/** One mesh of every wall. */
export function cliffGeometry(level: LevelDef, walls: readonly BoxCollider[], detail: RockDetail): THREE.BufferGeometry {
  return rockBoxes(level, walls, { detail, crest: cliffCrest(walls, level.seed, crestRise(level.id)) }).build();
}
