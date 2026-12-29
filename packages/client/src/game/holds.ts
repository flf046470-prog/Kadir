import type { PhysicsWorld, SurfaceMaterial, SurfaceQueryResult, Vec3 } from '@kc/core';
import { makeRaycastResult, makeSurfaceQueryResult } from '@kc/core';

/**
 * What a hand has taken hold of, for how it feels and sounds. Every hold carries the same weight, by the
 * rule that nothing in a map is stronger in one player's hands: the difference is what the hand is told.
 */
export const HOLD_KINDS = ['branch', 'vine', 'rock', 'ledge', 'root'] as const;
export type HoldKind = (typeof HOLD_KINDS)[number];

/** Steeper than this is climbed; flatter is stood on. As `DEFAULT_MOVE_PARAMS.minGroundNormalY`. */
const STANDS = 0.6;
/** A hand this near the top of a wall has the edge of it: the next pull is up and over. */
const EDGE = 0.45;
/** Wood this near the ground is a root or the foot of a trunk. */
const ROOT = 0.7;

const _surface: SurfaceQueryResult = makeSurfaceQueryResult();
const _ray = makeRaycastResult();
const DOWN = { x: 0, y: -1, z: 0 };

/**
 * What is at `at`, or null for the ground: a palm on the floor is a step, not a hold. Asked of the world
 * itself, since a map says what its things are made of and not which of them is an edge.
 */
export function holdAt(world: PhysicsWorld, at: Readonly<Vec3>, material: SurfaceMaterial | undefined): HoldKind | null {
  world.closestSurface(_surface, at, 0.3);
  if (!_surface.hit) return null;
  const n = _surface.normal;
  const { x, y, z } = _surface.point;
  const wood = material === 'wood';
  if (n.y > STANDS) {
    // The top of a branch is held like one, and a hand over the edge of a drop has the edge. The rest is floor.
    if (wood && drops(world, x, y, z, 0.45, 0.5) >= 2) return 'branch';
    return drops(world, x, y, z, 0.22, 1) > 0 ? 'ledge' : null;
  }
  if (material === 'foliage') return 'vine';
  if (n.y > -STANDS) {
    // Up past the edge and a little in from it, looking down: is there a top to get onto?
    world.raycast(_ray, { x: x - n.x * 0.12, y: y + EDGE, z: z - n.z * 0.12 }, DOWN, EDGE);
    if (_ray.hit && _ray.distance > 1e-3 && _ray.normal.y > STANDS) return 'ledge';
  }
  if (!wood) return 'rock';
  const out = Math.max(Math.hypot(n.x, n.z), 1e-6);
  world.raycast(_ray, { x: x + (n.x / out) * 0.35, y: y + 0.05, z: z + (n.z / out) * 0.35 }, DOWN, ROOT);
  return _ray.hit ? 'root' : 'branch';
}

/** On how many of four sides there is nothing for `deep` below, `reach` away. */
function drops(world: PhysicsWorld, x: number, y: number, z: number, reach: number, deep: number): number {
  let open = 0;
  for (let i = 0; i < 4; i++) {
    const s = i < 2 ? reach : -reach;
    world.raycast(_ray, { x: x + (i % 2 ? s : 0), y: y + 0.1, z: z + (i % 2 ? 0 : s) }, DOWN, deep);
    if (!_ray.hit) open++;
  }
  return open;
}

interface SoundPart {
  kind: 'noise' | 'sine' | 'triangle';
  at: number;
  attack: number;
  decay: number;
  level: number;
  from: number;
  to: number;
  q?: number;
}

/** The hand's own sound on each: the give of wood, the rustle of a creeper, grit, a slap on an edge, a dull knock. */
export const HOLD_SOUNDS: Readonly<Record<HoldKind, readonly SoundPart[]>> = {
  branch: [
    { kind: 'noise', at: 0, attack: 0.002, decay: 0.05, level: 0.3, from: 900, to: 500, q: 1.2 },
    { kind: 'triangle', at: 0.03, attack: 0.03, decay: 0.16, level: 0.07, from: 210, to: 150 },
  ],
  vine: [
    { kind: 'noise', at: 0, attack: 0.02, decay: 0.12, level: 0.2, from: 5200, to: 2600, q: 0.7 },
    { kind: 'noise', at: 0.09, attack: 0.02, decay: 0.14, level: 0.12, from: 3600, to: 1800, q: 0.8 },
  ],
  rock: [
    { kind: 'noise', at: 0, attack: 0.001, decay: 0.03, level: 0.34, from: 2600, to: 1500, q: 1.1 },
    { kind: 'noise', at: 0.035, attack: 0.004, decay: 0.09, level: 0.1, from: 4800, to: 3000, q: 1.6 },
  ],
  ledge: [
    { kind: 'noise', at: 0, attack: 0.001, decay: 0.06, level: 0.42, from: 1700, to: 700, q: 0.8 },
    { kind: 'sine', at: 0, attack: 0.002, decay: 0.11, level: 0.26, from: 170, to: 85 },
  ],
  root: [
    { kind: 'sine', at: 0, attack: 0.003, decay: 0.14, level: 0.3, from: 130, to: 62 },
    { kind: 'noise', at: 0, attack: 0.004, decay: 0.08, level: 0.16, from: 480, to: 220, q: 0.8 },
  ],
};
