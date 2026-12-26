import { TICK_DT, WALK_LIMIT, stanceEyeHeight } from '@kc/core';
import type { InputIntent } from '@kc/core';

/** How long the head is watched before its height is believed, and how long it has to be higher to be believed again. */
const SETTLE = 0.6;
/** An adult's eyes standing up over the same adult's sitting down (1.634 m, 1.2 m). */
const SEATED = 1.634 / 1.2;
/** Eyes this much of the way down from standing are a crouch. */
const CROUCHED = 0.72;
/** How long the body takes to come under a head that has moved off it. */
const FOLLOW = 0.05;

/**
 * Where a player's room is in the game.
 *
 * Two things. How high: nobody's hands reach the ground they stand on, so the ground is brought up to
 * them (`stanceEyeHeight`), and the floor of the room is `drop` metres under it. And where: the body
 * goes with the head (`walkAbout`), so `root` is the spot in the room that is under the body, and
 * the rig is put so that it is.
 */
export class Stance {
  /** Eyes over the floor when this player is up, as they really are. */
  private standing = 0;
  private higher = 0;
  private higherFor = 0;
  /** How far the room's floor is under the ground, eased when the measure changes. */
  drop = 0;
  readonly root = { x: 0, z: 0 };
  private readonly before = { x: 0, z: 0 };
  /** The head over the floor of the room, and whether it is down. */
  private head = { x: 0, z: 0 };
  crouched = false;

  /** Measure again, from now: a new session, or somebody asked to be recentred. */
  reset(): void {
    this.standing = this.higher = this.higherFor = 0;
    this.placed = false;
  }
  private placed = false;

  /** The head in the room this frame. `real` is a height the player has set, or 0 to measure it. */
  track(head: { x: number; y: number; z: number }, dt: number, seated: boolean, real: number): void {
    this.head.x = head.x;
    this.head.z = head.z;
    if (!this.placed) {
      // Wherever in the room they start is the middle of it.
      this.placed = true;
      this.root.x = this.before.x = head.x;
      this.root.z = this.before.z = head.z;
    }
    if (real > 0) this.standing = real;
    else if (this.standing === 0) this.standing = head.y;
    else if (head.y > this.standing + 0.03) {
      // Stood up since, or the headset was still on its way to a face. Held, not a jump for joy.
      this.higher = this.higherFor === 0 ? head.y : Math.min(this.higher, head.y);
      this.higherFor += dt;
      if (this.higherFor >= SETTLE) {
        this.standing = this.higher;
        this.higherFor = 0;
      }
    } else this.higherFor = 0;
    const eyes = stanceEyeHeight(this.standing * (seated ? SEATED : 1));
    const drop = Math.max(0, this.standing - eyes);
    this.drop = this.drop === 0 ? drop : this.drop + (drop - this.drop) * Math.min(1, dt * 6);
    this.crouched = head.y < this.standing * CROUCHED;
  }

  /**
   * An input for one tick, from a sample whose hands are measured from the middle of the room: the
   * walk that brings the body under the head, and the hands from where the body will be after it.
   */
  forTick(intent: InputIntent, turn: number): void {
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const lx = this.head.x - this.root.x;
    const lz = this.head.z - this.root.z;
    const away = Math.hypot(lx, lz);
    const speed = Math.min(WALK_LIMIT, away / FOLLOW);
    const k = away > 1e-4 ? speed / away : 0;
    const vx = (lx * cos + lz * sin) * k;
    const vz = (lz * cos - lx * sin) * k;
    const s = Math.sin(intent.lookYaw);
    const c = Math.cos(intent.lookYaw);
    intent.walkX = vz * s - vx * c;
    intent.walkZ = vx * s + vz * c;
    this.fromBody(intent, this.root.x, this.root.z, turn, intent.walkX * TICK_DT, intent.walkZ * TICK_DT);
  }

  /** After the tick: how far the body did go, in the world. */
  tookStep(walked: { x: number; z: number }, turn: number): void {
    this.before.x = this.root.x;
    this.before.z = this.root.z;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    this.root.x += walked.x * cos - walked.z * sin;
    this.root.z += walked.x * sin + walked.z * cos;
  }

  /** The hands of a sample measured from the body as it is drawn, `alpha` of the way through the last tick. */
  drawn(intent: InputIntent, turn: number, alpha: number): void {
    this.fromBody(intent, this.at('x', alpha), this.at('z', alpha), turn, 0, 0);
  }

  /** Where the room goes for the body to be drawn at (`x`, `y`, `z`). */
  rig(out: { x: number; y: number; z: number }, x: number, y: number, z: number, turn: number, alpha: number): void {
    const rx = this.at('x', alpha);
    const rz = this.at('z', alpha);
    out.x = x - (rx * Math.cos(turn) + rz * Math.sin(turn));
    out.y = y - this.drop;
    out.z = z - (rz * Math.cos(turn) - rx * Math.sin(turn));
  }

  private at(axis: 'x' | 'z', alpha: number): number {
    return this.before[axis] + (this.root[axis] - this.before[axis]) * alpha;
  }

  private fromBody(intent: InputIntent, rx: number, rz: number, turn: number, aheadX: number, aheadZ: number): void {
    const wx = rx * Math.cos(turn) + rz * Math.sin(turn);
    const wz = rz * Math.cos(turn) - rx * Math.sin(turn);
    const s = Math.sin(intent.lookYaw);
    const c = Math.cos(intent.lookYaw);
    for (const hand of intent.hands ?? []) {
      if (!hand.tracked) continue;
      hand.pos.x -= wz * s - wx * c + aheadX;
      hand.pos.z -= wx * s + wz * c + aheadZ;
    }
  }
}
