import type * as THREE from 'three';
import { fractalNoise2 } from '@kc/core';
import type { BoxCollider, LevelDef } from '@kc/core';
import { rockBoxes } from './rockBoxes.js';
import type { RockDetail } from './rockBoxes.js';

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
 * The crest follows the tallest wall nearby and falls away from it no steeper than `SKYLINE_FALL`, with
 * a broken edge on top.
 */

/** How steeply the crest may fall from a taller wall towards a shorter one: rise over run (35°). */
export const SKYLINE_FALL = 0.7;
/** The ragged edge above the smoothed crest, metres. */
export const CREST = 2.5;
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
 * plus a ragged edge that only ever adds. At a point on a wall's own top this is at least that top.
 */
export function cliffCrest(walls: readonly BoxCollider[], seed: number): (x: number, z: number) => number {
  const prints = walls.map(footprint);
  return (x, z) => {
    let best = -Infinity;
    for (const f of prints) {
      const dx = Math.max(f.minX - x, 0, x - f.maxX);
      const dz = Math.max(f.minZ - z, 0, z - f.maxZ);
      best = Math.max(best, f.top - SKYLINE_FALL * Math.hypot(dx, dz));
    }
    const ragged = 0.5 + 0.5 * fractalNoise2(seed ^ CREST_SALT, x, z, 9, 3, 0.62);
    return best + CREST * Math.min(1, Math.max(0, ragged));
  };
}

/** One mesh of every wall. */
export function cliffGeometry(level: LevelDef, walls: readonly BoxCollider[], detail: RockDetail): THREE.BufferGeometry {
  return rockBoxes(level, walls, { detail, crest: cliffCrest(walls, level.seed) }).build();
}
