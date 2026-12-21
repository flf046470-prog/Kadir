import { VINE_HOLD_HEIGHT, onVine } from '@kc/core';
import type { HandSnapshot, PlayerState } from '@kc/core';
import { GRIP_FORWARD } from '../render/Vines.js';

/**
 * The simulation's own hands for a player who has no tracked ones, relative to the body, as a
 * snapshot carries tracked hands.
 *
 * PC and mobile players have hands too: `locomotion.ts` places them at the chest, throws them for
 * a punch and raises them for a guard, and `combat.ts` resolves hits from exactly these positions.
 * A first-person view draws them, so what the player sees land is what the server lands. On a vine
 * they are drawn round the rope, one over the other, where `render/Vines.ts` draws it held.
 */
export function placedHands(player: PlayerState): [HandSnapshot, HandSnapshot] {
  const [left, right] = player.hands;
  if (onVine(player)) {
    const x = Math.sin(player.yaw) * GRIP_FORWARD;
    const z = Math.cos(player.yaw) * GRIP_FORWARD;
    return [
      { x, y: VINE_HOLD_HEIGHT + 0.07, z },
      { x, y: VINE_HOLD_HEIGHT - 0.07, z },
    ];
  }
  return [
    { x: left.world.x - player.position.x, y: left.world.y - player.position.y, z: left.world.z - player.position.z },
    { x: right.world.x - player.position.x, y: right.world.y - player.position.y, z: right.world.z - player.position.z },
  ];
}
