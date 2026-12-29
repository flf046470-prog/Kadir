import { Buttons, createHandIntent } from '../input/intent.js';
import type { HandIntent, InputIntent } from '../input/intent.js';
import type { PlayerState } from '../player/state.js';
import { ARM_EYE_HEIGHT } from '../player/stance.js';
import { onVine } from '../player/vine.js';

/** An adult's, as `person.fixture.ts` measures one: eyes to shoulder, shoulder to palm, half the shoulders' width. */
const TO_SHOULDER = 0.205;
const ARM = 0.655;
const HALF = 0.18;
/** How far a swing goes ahead of the shoulder and behind it, and how far under the ground its lowest is meant to be. */
const SWING = (38 * Math.PI) / 180;
const PRESS = 0.05;
/** The elbow bends this share of the arm to bring a hand forward again, which takes no less than this long. */
const BEND = 0.3;
const RETURN_MIN = 0.16;
/** Palms at this speed: somebody new to it, and what practice adds. People stroke at 3-6 m/s (`human.test.ts`). */
const NOVICE = 3.4;
const PRACTICE = 2.6;
/** In a hurry. */
const HURRY = 1.15;
/** What arms cannot do, legs do for this long: get up a wall, out of water, over something waist high. */
const LEGS_SECONDS = 0.9;
const CLIMB = Buttons.GrabLeft | Buttons.GrabRight;
/** How far the stick is pushed by a bot with gold in its hand. */
const CARRYING = 0.65;

/**
 * A bot's arms.
 *
 * A bot decides like a flat-screen player — a heading, forward, jump, grab — and on those legs it ran at
 * 7-10 m/s beside people who, on their arms, do 3-6. So where there is ground to run on, the heading is
 * run the way a headset player runs it: straight arms swung about the shoulder, palms on the ground, one
 * after the other, through the same physics, at the speed of somebody of its skill. Where it wants to
 * climb, swim or box, it goes on as before.
 */
export class BotArms {
  private readonly hands: [HandIntent, HandIntent] = [createHandIntent(), createHandIntent()];
  /** Seconds into each hand's stroke, and the heading it was begun on: a stroke is in the world, however the body turns. */
  private readonly time = [0, 0];
  private readonly heading = [0, 0];
  private legs = 0;
  private running = false;

  constructor(private readonly skill: number) {}

  /** `intent`, on arms if this is something arms do; `stair` when it is going up one, which is not. */
  drive(intent: InputIntent, self: PlayerState, dt: number, stair = false): InputIntent {
    this.legs = Math.max(0, this.legs - dt);
    const climb = (intent.buttons & CLIMB) !== 0;
    const over = self.touchingWall && (intent.buttons & Buttons.Jump) !== 0;
    if (stair || over || self.swimming || self.climbing || onVine(self)) this.legs = LEGS_SECONDS;
    if (climb || this.legs > 0) {
      this.running = false;
      // A hand shut on something it is carrying is no hand to run on: on its legs, but no faster than the others.
      if ((intent.buttons & CLIMB) === Buttons.GrabRight) {
        intent.moveZ = Math.min(intent.moveZ, CARRYING);
        intent.buttons &= ~Buttons.Sprint;
      }
      return intent;
    }
    const wanted = Math.min(1, Math.max(0, intent.moveZ));
    const hurry = intent.buttons & Buttons.Sprint ? HURRY : 1;
    const speed = (NOVICE + PRACTICE * this.skill) * hurry * wanted;
    intent.headHeight = ARM_EYE_HEIGHT;
    intent.moveX = intent.moveZ = 0;
    intent.buttons &= ~(Buttons.Jump | Buttons.Sprint);
    intent.hands = this.hands;

    const shoulder = ARM_EYE_HEIGHT - TO_SHOULDER;
    const length = Math.min(ARM, shoulder + PRESS);
    const pull = speed > 0.3 ? (2 * SWING * length) / speed : 0;
    const cycle = pull + Math.max(RETURN_MIN, pull);
    if (!this.running) {
      this.running = true;
      this.time[0] = 0;
      this.time[1] = cycle / 2;
      this.heading.fill(intent.lookYaw);
    }
    for (const [i, hand] of this.hands.entries()) {
      const side = i === 0 ? -HALF : HALF;
      let angle = 0;
      let reach = length;
      if (pull > 0) {
        let t = (this.time[i] as number) + dt;
        if (t >= cycle) {
          t %= cycle;
          this.heading[i] = intent.lookYaw;
        }
        this.time[i] = t;
        const back = t > pull ? (t - pull) / (cycle - pull) : 0;
        // Coming forward, the arm swings round to where the bot is heading now.
        if (back > 0) this.heading[i] = intent.lookYaw;
        angle = t < pull ? SWING - (2 * SWING * t) / pull : -SWING + 2 * SWING * back;
        reach = length * (1 - BEND * Math.sin(Math.PI * back));
      }
      const off = (this.heading[i] as number) - intent.lookYaw;
      const ahead = reach * Math.sin(angle);
      hand.tracked = true;
      hand.grip = 0;
      hand.pos.x = side * Math.cos(off) - ahead * Math.sin(off);
      hand.pos.y = shoulder - reach * Math.cos(angle);
      hand.pos.z = side * Math.sin(off) + ahead * Math.cos(off);
    }
    return intent;
  }
}
