import { VINE_HOLD_HEIGHT, onVine } from '@kc/core';
import type { HandSnapshot, PlayerState } from '@kc/core';
import { GRIP_FORWARD } from '../render/Vines.js';

/** Where a hand with nothing to do rests in a first-person view: right, up and forward of the eye. */
const REST = { side: 0.23, up: -0.21, forward: 0.44 };
/** Seconds for a hand to leave its rest for where the simulation has it, and to come back. */
const TAKE = 0.05;
const RETURN = 0.2;

/**
 * The hands a first-person player without a headset sees, relative to the body, as a snapshot
 * carries tracked hands.
 *
 * PC and mobile players have hands too: `locomotion.ts` places them, throws them for a punch,
 * raises them for a guard and reaches them out to grab, and `combat.ts` resolves hits from exactly
 * those positions. While a hand is doing any of that, that is where it is drawn, so what the player
 * sees land is what the server lands. The rest of the time the simulation parks it at the chest,
 * below the view, where nothing is decided by it — and a player who only ever saw their hands while
 * punching was a camera on a stick. Idle, it is drawn up in the corner of the view instead.
 */
export class ViewHands {
  /** How far each hand has gone from its rest to where the simulation has it, 0..1. */
  private readonly busy: [number, number] = [0, 0];
  private stride = 0;

  update(player: PlayerState, yaw: number, pitch: number, dt: number): [HandSnapshot, HandSnapshot] {
    const speed = player.grounded ? Math.hypot(player.velocity.x, player.velocity.z) : 0;
    this.stride += dt * speed * 1.7;
    const sway = Math.min(1, speed / 6);
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const flat = Math.cos(pitch);
    const rise = Math.sin(pitch);
    return [this.hand(0, player), this.hand(1, player)].map((at, i) => {
      const side = i === 0 ? -1 : 1;
      const phase = Math.sin(this.stride + (i === 0 ? 0 : Math.PI));
      const forward = REST.forward + phase * 0.05 * sway;
      const up = REST.up + Math.abs(phase) * 0.025 * sway;
      // The camera's axes: right (-cos, 0, sin), forward (sin·flat, rise, cos·flat).
      const along = forward * flat - up * rise;
      const rest = {
        x: player.head.x - player.position.x - cos * side * REST.side + sin * along,
        y: player.head.y - player.position.y + forward * rise + up * flat,
        z: player.head.z - player.position.z + sin * side * REST.side + cos * along,
      };
      const busy = working(player, i as 0 | 1);
      const step = dt / (busy ? TAKE : RETURN);
      const t = (this.busy[i] = Math.min(1, Math.max(0, (this.busy[i] ?? 0) + (busy ? step : -step))));
      return {
        x: rest.x + (at.x - rest.x) * t,
        y: rest.y + (at.y - rest.y) * t,
        z: rest.z + (at.z - rest.z) * t,
      };
    }) as [HandSnapshot, HandSnapshot];
  }

  private hand(i: 0 | 1, player: PlayerState): HandSnapshot {
    if (onVine(player)) {
      // Round the rope, one over the other, where `render/Vines.ts` draws it held.
      return {
        x: Math.sin(player.yaw) * GRIP_FORWARD,
        y: VINE_HOLD_HEIGHT + (i === 0 ? 0.07 : -0.07),
        z: Math.cos(player.yaw) * GRIP_FORWARD,
      };
    }
    const { world } = player.hands[i];
    return { x: world.x - player.position.x, y: world.y - player.position.y, z: world.z - player.position.z };
  }
}

/** Whether the simulation is using this hand: a throw, a guard, a hold. */
function working(player: PlayerState, i: 0 | 1): boolean {
  const hand = player.hands[i];
  return hand.punchThrow > 0 || hand.gripHeld || hand.anchored || player.guarding;
}

/** How closed a placed hand is: a fist while it works, loose at rest. */
export function placedHandClosed(player: PlayerState, i: 0 | 1): number {
  return working(player, i) ? 1 : 0.35;
}
