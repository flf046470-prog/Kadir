import { SurfaceFlags, makeRaycastResult, respawnPlayer } from '@kc/core';
import type { PhysicsWorld, PlayerState } from '@kc/core';

import type { VrButton } from '../ui/VRPanels.js';

/** What a new player is shown, in the order they need it. */
export type DrillStep = 'walk' | 'climb' | 'catch' | 'done';

/** Metres along the ground, and metres up from it with a hand on something. */
export const DRILL_WALK = 4;
export const DRILL_RISE = 1;
/** Seconds the last words stand before the menu comes. */
export const DRILL_ENDS = 2.5;
/** Who is there to be caught. */
export const DRILL_TARGET = 'bot0';
export const DRILL_TARGET_AWAY = 5;

export interface DrillFrame {
  x: number;
  y: number;
  z: number;
  grounded: boolean;
  grabbing: boolean;
  /** A hand, or the body, is on the one to be caught. */
  touching: boolean;
}

const SAYS: Record<DrillStep, { title: string; body: string }> = {
  walk: { title: 'Walk', body: 'Reach out, put your open hands on the ground and push it behind you.' },
  climb: { title: 'Climb', body: 'Press a palm to a tree or a wall and pull down, then the other hand.' },
  catch: { title: 'Catch', body: 'There is a kangaroo in front of you. Get to it and touch it.' },
  done: { title: 'You are ready', body: 'Now choose a game and press Play.' },
};
const ORDER: readonly DrillStep[] = ['walk', 'climb', 'catch'];

/**
 * The first half minute in a headset: walk, climb, catch. Each is over when it has been done, not when
 * it has been read, and all of it can be left at any moment.
 */
export class Drill {
  private at = 0;
  private walked = 0;
  private last: { x: number; z: number } | null = null;
  private low = Infinity;
  private ended = 0;

  get step(): DrillStep {
    return ORDER[this.at] ?? 'done';
  }

  /** True once the last words have stood long enough. */
  get over(): boolean {
    return this.ended >= DRILL_ENDS;
  }

  /** One step of the game, `dt` seconds after the last. True if there is something new to say. */
  update(frame: DrillFrame, dt: number): boolean {
    switch (this.step) {
      case 'walk': {
        // A leap from one tick to the next is being put somewhere, not walking there.
        const moved = this.last ? Math.hypot(frame.x - this.last.x, frame.z - this.last.z) : 0;
        if (moved < 1) this.walked += moved;
        this.last = { x: frame.x, z: frame.z };
        return this.walked >= DRILL_WALK && this.next();
      }
      case 'climb':
        // Up from where they last stood: a hill is walked up, and a hop has no hand on anything.
        if (frame.grounded || this.low === Infinity) this.low = frame.y;
        this.low = Math.min(this.low, frame.y);
        return frame.grabbing && !frame.grounded && frame.y - this.low >= DRILL_RISE && this.next();
      case 'catch':
        return frame.touching && this.next();
      case 'done':
        this.ended += dt;
        return false;
    }
  }

  private next(): true {
    this.at++;
    return true;
  }

  content(): { title: string; subtitle: string; body: string; buttons: VrButton[] } {
    const done = this.step === 'done';
    return {
      ...SAYS[this.step],
      subtitle: done ? 'That is all of it' : `Step ${this.at + 1} of ${ORDER.length}`,
      buttons: [done ? { id: 'skip', label: 'To the menu', sign: 'go' } : { id: 'skip', label: 'Skip the lesson' }],
    };
  }
}

const _ray = makeRaycastResult();
const DOWN = { x: 0, y: -1, z: 0 };

/** Puts the one to be caught ahead of the player, facing them, on dry ground, as near ahead as there is any. */
export function placeTarget(world: PhysicsWorld, me: PlayerState, target: PlayerState, tick: number): boolean {
  const { x: mx, y: my, z: mz } = me.position;
  for (const aside of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.4, -2.4, Math.PI]) {
    const yaw = me.yaw + aside;
    const [x, z] = [mx + Math.sin(yaw) * DRILL_TARGET_AWAY, mz + Math.cos(yaw) * DRILL_TARGET_AWAY];
    // From just over the player's head: whoever has climbed a tree looks for ground, not for its crown.
    world.raycast(_ray, { x, y: my + 2.5, z }, DOWN, 12);
    if (!_ray.hit || _ray.distance < 0.1 || _ray.normal.y < 0.7 || (_ray.surface.flags & SurfaceFlags.Water) !== 0) continue;
    respawnPlayer(target, { ..._ray.point }, tick);
    target.yaw = yaw + Math.PI;
    return true;
  }
  return false;
}
