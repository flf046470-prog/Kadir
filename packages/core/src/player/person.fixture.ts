import { createHandIntent, createIntent } from '../input/intent.js';
import type { InputIntent } from '../input/intent.js';
import { stanceEyeHeight } from './stance.js';

/**
 * A person, for the tests that ask whether a person can play this.
 *
 * Every test of a tracked hand used to put it wherever the case needed, and so none of them noticed
 * that no arm reaches there: standing in the shipped game an adult's palms stopped 0.77 m over the
 * floor, half a metre above anything they could hold. These hands go where an arm can put them.
 */
export interface Person {
  name: string;
  /** Eyes over the floor they stand or sit on, in metres. */
  eye: number;
  /** From the eyes down to the shoulders, from the shoulder to the palm, and half the shoulders' width. */
  toShoulder: number;
  arm: number;
  half: number;
}

/** The proportions of a 1.75 m adult, scaled to `height`. */
export function person(name: string, height: number, seated = false): Person {
  const k = height / 1.75;
  return { name, eye: (seated ? 1.2 : 1.634) * k, toShoulder: 0.205 * k, arm: 0.655 * k, half: 0.18 * k };
}

export const ADULT = person('an adult', 1.75);
export const PEOPLE: readonly Person[] = [ADULT, person('a tall adult', 1.9), person('a child', 1.3), person('a seated adult', 1.75, true)];

/** This person's head and hands as the game has them: standing the way a headset stands them, arms at rest. */
export function standing(who: Person): InputIntent {
  const intent = createIntent();
  intent.headHeight = stanceEyeHeight(who.eye);
  intent.hands = [createHandIntent(), createHandIntent()];
  for (const [i, hand] of intent.hands.entries()) {
    hand.tracked = true;
    hand.pos.x = (i === 0 ? -1 : 1) * who.half;
    hand.pos.y = 0.35;
    hand.pos.z = 0.25;
  }
  return intent;
}

export interface Stroke {
  /** How fast the palm goes along its arc, m/s. */
  speed: number;
  /** How far under the ground the lowest of the arc is, m: how hard they press. */
  press?: number;
  /** Both hands at once, a gallop, instead of one after the other. */
  together?: boolean;
  /** How far the elbow bends to bring the hand back, as a share of the arm. */
  bend?: number;
}

/**
 * Put both hands where this person's arms have them `seconds` into running: straight arms swung about the
 * shoulder, 38° ahead to 38° behind with the palm at `speed`, then brought back bent.
 */
export function runningArms(intent: InputIntent, who: Person, stroke: Stroke, seconds: number): void {
  const shoulder = intent.headHeight - who.toShoulder;
  const length = Math.min(who.arm, shoulder + (stroke.press ?? 0.05));
  const swing = (38 * Math.PI) / 180;
  const pull = (2 * swing * length) / stroke.speed;
  const back = Math.max(0.16, pull);
  for (const [i, hand] of (intent.hands ?? []).entries()) {
    const t = (seconds + (i === 1 && !stroke.together ? (pull + back) / 2 : 0)) % (pull + back);
    const returning = t > pull ? (t - pull) / back : 0;
    const angle = t < pull ? swing - (2 * swing * t) / pull : -swing + 2 * swing * returning;
    const reach = length * (1 - (stroke.bend ?? 0.3) * Math.sin(Math.PI * returning));
    hand.pos.x = (i === 0 ? -1 : 1) * who.half;
    hand.pos.y = shoulder - reach * Math.cos(angle);
    hand.pos.z = reach * Math.sin(angle);
  }
}
