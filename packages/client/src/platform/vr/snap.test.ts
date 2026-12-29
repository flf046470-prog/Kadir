import { describe, expect, it } from 'vitest';

import { SNAP_SECONDS, SnapDetector, snapCurl } from './snap.js';

const DT = 1 / 72;
/** Play a list of [thumb to middle, thumb to index, seconds] and count the snaps. */
function snaps(...moves: [number | null, number, number][]): number {
  const detector = new SnapDetector();
  let count = 0;
  for (const [gap, pinch, seconds] of moves) for (let t = 0; t < seconds; t += DT) if (detector.update(gap, pinch, DT)) count++;
  return count;
}

describe('a finger snap', () => {
  it('is a press and a sudden release', () => {
    expect(snaps([0.09, 0.1, 0.3], [0.015, 0.06, 0.15], [0.035, 0.06, 0.03], [0.08, 0.1, 0.3])).toBe(1);
    // Twice is twice, with a breath between.
    expect(snaps([0.015, 0.06, 0.15], [0.08, 0.1, 0.5], [0.015, 0.06, 0.15], [0.08, 0.1, 0.5])).toBe(2);
  });

  it('is not a hand opening slowly, a pinch, a fist opening, fingers brushing, or a hand lost', () => {
    expect(snaps([0.015, 0.06, 0.2], [0.035, 0.07, 0.3], [0.09, 0.1, 0.3])).toBe(0);
    expect(snaps([0.018, 0.01, 0.3], [0.09, 0.1, 0.3])).toBe(0);
    expect(snaps([0.03, 0.03, 0.5], [0.1, 0.1, 0.3])).toBe(0);
    expect(snaps([0.015, 0.06, 0.02], [0.09, 0.1, 0.3])).toBe(0);
    expect(snaps([0.015, 0.06, 0.2], [null, 0, 0.05], [0.09, 0.1, 0.3])).toBe(0);
  });

  it('is drawn as the middle finger coming down past the thumb', () => {
    const met = snapCurl(SNAP_SECONDS * 0.4);
    const done = snapCurl(SNAP_SECONDS);
    expect(met.thumb).toBeGreaterThan(0.6);
    expect(done.middle).toBeCloseTo(1, 6);
    expect(done.thumb).toBeLessThan(met.thumb);
  });
});
