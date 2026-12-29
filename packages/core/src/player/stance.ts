import { clamp } from '../math/scalar.js';

/**
 * How high the game puts a player's eyes, given how high they really are over the floor they are on.
 *
 * Everybody gets about by pushing on the ground, and nobody's arms reach the ground: standing, an
 * adult's palms stop 0.77 m over it. So the ground is brought up to the arms — the body in the game
 * is short, and the floor of the room is some way under the grass. At 0.47 of the way up, straight
 * arms reach a little into the ground under the shoulders and just touch it 38° ahead and behind,
 * which is a stride. It is a share because arms are: children and tall adults both came out running
 * at the speed of their hands, and so did an adult sitting down (`human.test.ts`).
 */
export function stanceEyeHeight(realEyeHeight: number): number {
  return clamp(realEyeHeight * STANCE, MIN_EYE, MAX_EYE);
}

const STANCE = 0.47;
/** Lower than this the view is mostly grass, and a headset lying on a sofa is not a player. */
const MIN_EYE = 0.5;
/** Higher, and the tallest player would be the easiest to see. */
const MAX_EYE = 0.8;

/** The eyes of a player whose arms the game moves for them: an adult's, stood the same way. */
export const ARM_EYE_HEIGHT = stanceEyeHeight(1.634);
