import { makeRaycastResult } from '@kc/core';
import type { PhysicsWorld } from '@kc/core';

/**
 * The picture behind the first screen: the player's own kangaroo, standing in the map, with the land
 * going away behind it. It used to be whatever a player who had not started yet happened to face,
 * which was as often as not a wall.
 */
export interface TitleShot {
  /** The way the kangaroo faces, which is towards the camera and a little past it. */
  facing: number;
  /** From the kangaroo to the camera. */
  toCamera: number;
  /** How good a place this is, against others in the same map. */
  score: number;
}

/** Where the camera stands, m from the kangaroo, and how high above its feet. */
export const TITLE_DISTANCE = 4.6;
export const TITLE_HEIGHT = 0.95;
export const TITLE_FOV = 34;
/** The signs are on the left of the screen, so the kangaroo stands this far right of the middle, m. */
const ASIDE = 0.95;
const FAR = 80;

const _ray = makeRaycastResult();

/**
 * The way round to look at somebody whose chest is here: nothing between, the furthest view behind
 * them, and the sun (`sun`, from the ground towards it) on the side the camera sees.
 */
export function titleShot(world: PhysicsWorld, chest: { x: number; y: number; z: number }, sun: { x: number; z: number }): TitleShot {
  let best = 0;
  let most = -Infinity;
  const sunLong = Math.hypot(sun.x, sun.z) || 1;
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const [x, z] = [Math.sin(angle), Math.cos(angle)];
    const clear = (dx: number, dz: number, far: number): number => {
      world.raycast(_ray, chest, { x: dx, y: 0, z: dz }, far);
      return _ray.hit ? _ray.distance : far;
    };
    const room = clear(x, z, TITLE_DISTANCE + 0.6);
    // Behind them, and to either side of behind: one gap between two rocks is not a view.
    let view = 0;
    for (const turn of [-0.35, 0, 0.35]) view += Math.min(FAR, clear(-Math.sin(angle + turn), -Math.cos(angle + turn), FAR)) / FAR / 3;
    const lit = (x * sun.x + z * sun.z) / sunLong;
    const score = (room < TITLE_DISTANCE + 0.5 ? -4 + room / TITLE_DISTANCE : 0) + view * 1.6 + lit * 0.45;
    if (score > most) {
      most = score;
      best = angle;
    }
  }
  return { toCamera: best, facing: best + 0.55, score: most };
}

/** Where the camera is and what it looks at, for somebody whose feet are here. `narrow` is a screen held upright. */
export function titleCamera(shot: TitleShot, feet: { x: number; y: number; z: number }, narrow: boolean): { eye: [number, number, number]; look: [number, number, number] } {
  const [sin, cos] = [Math.sin(shot.toCamera), Math.cos(shot.toCamera)];
  const distance = narrow ? TITLE_DISTANCE * 1.25 : TITLE_DISTANCE;
  // The camera looks back along -toCamera, so its right is (cos, 0, -sin) of that: aim left to stand them right.
  const aside = narrow ? 0 : ASIDE;
  return {
    eye: [feet.x + sin * distance, feet.y + TITLE_HEIGHT, feet.z + cos * distance],
    look: [feet.x - cos * aside, feet.y + (narrow ? 0.2 : 0.9), feet.z + sin * aside],
  };
}
