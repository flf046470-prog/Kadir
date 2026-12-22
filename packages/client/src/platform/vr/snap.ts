/** A finger snap: thumb and middle finger pressed together, and then all at once not. */

/** Together, in metres between the tips of an adult's hand… */
const PRESSED = 0.022;
/** …for this long, or it is two fingers passing. */
const PRESSED_FOR = 0.06;
/** Apart by this much… */
const FLOWN = 0.055;
/** …this soon after, or the hand was only opened. */
const WITHIN = 0.14;
/** Between one snap and the next. */
const REST = 0.45;

export class SnapDetector {
  private pressed = 0;
  private sinceLetGo = Infinity;
  private rest = 0;

  /**
   * @param gap Thumb tip to middle finger tip, m, for an adult hand; null while either is out of sight.
   * @param pinch Thumb tip to index finger tip. Pinching is how a bare hand grabs and points, so a hand
   *   doing that is not snapping.
   */
  update(gap: number | null, pinch: number, dt: number): boolean {
    this.rest = Math.max(0, this.rest - dt);
    if (gap === null) {
      this.pressed = 0;
      this.sinceLetGo = Infinity;
      return false;
    }
    if (gap < PRESSED && pinch > PRESSED) {
      this.pressed += dt;
      this.sinceLetGo = Infinity;
      return false;
    }
    if (this.pressed > 0) {
      this.sinceLetGo = this.pressed >= PRESSED_FOR ? 0 : Infinity;
      this.pressed = 0;
    }
    this.sinceLetGo += dt;
    if (gap < FLOWN || this.sinceLetGo > WITHIN || this.rest > 0) return false;
    this.sinceLetGo = Infinity;
    this.rest = REST;
    return true;
  }
}

/** How long the fingers of a hand holding a controller take to snap, s: closed on each other, then through. */
export const SNAP_SECONDS = 0.22;

/** Thumb and middle finger curl, `t` seconds into a snap drawn for a hand on a controller. */
export function snapCurl(t: number): { thumb: number; middle: number } {
  const closing = Math.min(1, t / (SNAP_SECONDS * 0.4));
  const through = Math.max(0, Math.min(1, (t - SNAP_SECONDS * 0.4) / (SNAP_SECONDS * 0.2)));
  return { thumb: 0.65 * closing - 0.4 * through, middle: 0.55 * closing + 0.45 * through };
}
