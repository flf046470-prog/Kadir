/**
 * How often the world is drawn while a menu covers it.
 *
 * Every menu screen is a `.kc-screen`, whose background is 86–95 % opaque, so behind a menu the
 * world is a faint tint through it. It was still drawn every frame at full cost: measured in
 * swiftshader on the jungle, two seconds a frame on the main menu, the same as in play. A phone
 * sitting on the menu spent its battery on pixels nobody could make out, and a Playwright click,
 * which waits on about ten of the page's frames, took 22 s of a 30 s limit there and timed out in
 * CI once a spawn facing turned the backdrop towards the busier middle of the map.
 *
 * The simulation, the camera and the sound keep running every frame; only the draw is skipped. A
 * headset is never thinned: an XR frame that is not drawn is a frame the compositor reprojects,
 * and the menu there is a panel in the world rather than a screen over it.
 */
export const BACKDROP_EVERY = 4;
/** Behind the first screen the world is not covered but looked at, and stands still: half the frames are enough. */
export const TITLE_EVERY = 2;

/** A frame slower than this was slow because of what was drawn in it, ms. */
const SLOW_MS = 60;
/** After a slow one, this many times as long is left to the page before the next, ms at most. */
const REST = 8;
const LONGEST_REST = 5000;

/**
 * Whether each frame draws the world behind a menu.
 *
 * Every other frame, or one in four, where drawing is cheap. Where it is not, a count of frames is no limit:
 * on a machine with no graphics card a drawn frame of the first screen takes seconds, every other one of them
 * left no time for anything else, and a press of a button there was not answered in thirty. So a slow frame
 * is paid back in time, during which the page is only a page.
 */
export class BackdropPace {
  private frames = 0;
  private last: number | null = null;
  private restUntil = 0;

  /** `now` is the frame's own time, ms. The first frame under a new menu is always drawn: no stale picture. */
  draws(now: number, covered: boolean, presenting: boolean, title = false): boolean {
    if (!covered || presenting) {
      this.frames = 0;
      this.last = null;
      this.restUntil = 0;
      return true;
    }
    // Any long frame, and not only the one after a drawn one: a browser hands the drawing on, and it is as
    // often the frame after next that waits for it.
    const took = this.last === null ? 0 : now - this.last;
    this.last = now;
    if (took > SLOW_MS) {
      this.restUntil = now + Math.min(LONGEST_REST, took * REST);
      // The first after the rest is one that draws.
      this.frames = 0;
    }
    if (now < this.restUntil) return false;
    return this.frames++ % (title ? TITLE_EVERY : BACKDROP_EVERY) === 0;
  }
}
