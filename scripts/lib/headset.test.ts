import { describe, expect, it } from 'vitest';
// @ts-expect-error — a plain script module
import { judder, stoppedFrames, worstVerticalJolt } from './headset.mjs';

const walk = (n: number, at: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ x: at(i), y: 0, z: 0 }));

describe('how evenly the view moves', () => {
  it('reads a steady walk as glass and one drawn at 60 Hz on a 72 Hz display as juddering', () => {
    const steady = walk(72, (i) => (7 * i) / 72);
    expect(judder(steady)).toBeLessThan(1e-9);
    expect(stoppedFrames(steady)).toBe(0);
    // The last whole 60 Hz tick at each 72 Hz frame.
    const ticked = walk(72, (i) => (7 * Math.floor((i * 60) / 72 + 1e-9)) / 60);
    expect(judder(ticked)).toBeGreaterThan(0.3);
    expect(stoppedFrames(ticked)).toBeGreaterThan(9);
  });

  it('does not call a respawn or a landing a jolt, and does call a stair one', () => {
    expect(worstVerticalJolt([0, 0, 0, 20, 20, 20].map((y) => ({ x: 0, y, z: 0 })))).toBe(0);
    expect(worstVerticalJolt([3, 2.9, 2.8, 2.7, 2.7, 2.7].map((y) => ({ x: 0, y, z: 0 })))).toBeCloseTo(0);
    expect(worstVerticalJolt([0, 0, 0.3, 0.3].map((y) => ({ x: 0, y, z: 0 })))).toBeCloseTo(0.3);
  });
});
