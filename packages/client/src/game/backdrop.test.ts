import { describe, expect, it } from 'vitest';

import { BACKDROP_EVERY, BackdropPace, TITLE_EVERY } from './backdrop.js';

/** Runs the page: a frame that draws takes `cost` ms and one that does not takes 16. */
function run(cost: number, seconds: number, title: boolean): { drawn: number; frames: number; busy: number } {
  const pace = new BackdropPace();
  let [now, drawn, frames, busy] = [0, 0, 0, 0];
  while (now < seconds * 1000) {
    const draw = pace.draws(now, true, false, title);
    frames++;
    if (draw) {
      drawn++;
      busy += cost;
    }
    now += draw ? cost : 16;
  }
  return { drawn, frames, busy: busy / now };
}

describe('drawing the world behind a menu', () => {
  it('draws every frame of play, and every frame of a headset whatever is up', () => {
    const pace = new BackdropPace();
    for (let i = 0; i < 20; i++) {
      expect(pace.draws(i * 500, false, false)).toBe(true);
      expect(pace.draws(i * 500 + 1, true, true)).toBe(true);
    }
  });

  it('draws one in four behind a menu, and every other behind the first screen, where that is cheap', () => {
    const menu = run(16, 10, false);
    expect(menu.drawn / menu.frames).toBeCloseTo(1 / BACKDROP_EVERY, 2);
    const title = run(16, 10, true);
    expect(title.drawn / title.frames).toBeCloseTo(1 / TITLE_EVERY, 2);
  });

  it('leaves most of the time to the page on a machine that takes seconds over a picture', () => {
    // What a press of a button waits for is a handful of frames that draw nothing.
    for (const cost of [300, 2500]) expect(run(cost, 60, true).busy, `${cost} ms`).toBeLessThan(0.4);
    expect(run(2500, 60, true).drawn).toBeGreaterThan(3);
  });

  it('draws the first frame under a new menu at once', () => {
    const pace = new BackdropPace();
    pace.draws(0, true, false);
    pace.draws(3000, true, false);
    pace.draws(3016, false, false);
    expect(pace.draws(3032, true, false)).toBe(true);
  });
});
