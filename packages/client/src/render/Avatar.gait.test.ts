import { describe, expect, it } from 'vitest';

import {
  GAIT_FLIGHT,
  PLANTED_RUN_RAMP,
  PLANTED_WALK_FULL,
  WALK_CADENCE_MAX,
  WALK_FULL,
  WALK_START,
  plantedBlend,
  plantedRate,
  plantedRunStart,
} from './Avatar.js';
import type { GaitCycle } from './Avatar.js';

/** The blend and the clock of a gait that walks. The kangaroo's run is a bound (`Avatar.bound.test.ts`). */

describe('the planted blend and its clock', () => {
  it('walks almost at once, and turns to the run over a short ramp where the animal says', () => {
    for (const v of [0, 0.3, 0.6, 0.8, 1.5, 2.6, 3.0, 9]) {
      const w = plantedBlend(v, 1.8);
      expect(w.idle + w.walk + w.run, `${v} m/s`).toBeCloseTo(1, 9);
    }
    expect(plantedBlend(WALK_START).idle).toBe(1);
    expect(plantedBlend(PLANTED_WALK_FULL).walk).toBe(1);
    expect(plantedBlend(1.8, 1.8)).toEqual({ idle: 0, walk: 1, run: 0 });
    expect(plantedBlend(1.8 + PLANTED_RUN_RAMP / 2, 1.8).run).toBeCloseTo(0.5, 9);
    expect(plantedBlend(1.8 + PLANTED_RUN_RAMP, 1.8)).toEqual({ idle: 0, walk: 0, run: 1 });
    expect(plantedBlend(Number.NaN).idle).toBe(1);
  });

  it('breaks into a run where the walk would step faster than a walk does, within the walk band', () => {
    // A penguin's walk covers 0.18 m a stride: walking to 2.4 m/s would be fourteen steps a second.
    expect(plantedRunStart(0.18, 0.94)).toBe(PLANTED_WALK_FULL);
    expect(plantedRunStart(0.7, 1)).toBeCloseTo(WALK_CADENCE_MAX * 0.7, 9);
    expect(plantedRunStart(2, 1)).toBe(WALK_FULL);
    expect(plantedRunStart(0, 1)).toBe(WALK_FULL);
  });

  it('moves a blended planted foot back exactly as fast as the body goes', () => {
    const walk: GaitCycle = { distance: 0.7, airborne: [] };
    const run: GaitCycle = { distance: 1.6, airborne: [[0.33, 0.5], [0.83, 1]] };
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const weights = { idle: 0, walk: 1 - t, run: t };
      const v = 3;
      // While both gaits have the foot down, it is drawn back by their strides weighted as drawn.
      const rate = plantedRate(0.1, v, weights, walk, run, 1.1);
      const footBack = rate * ((1 - t) * walk.distance + t * run.distance) * 1.1;
      expect(footBack, `run weight ${t}`).toBeCloseTo(v, 9);
    }
  });

  it("goes through the run's flights by time once the run is most of what is drawn", () => {
    const walk: GaitCycle = { distance: 0.7, airborne: [] };
    const run: GaitCycle = { distance: 1.6, airborne: [[0.33, 0.5], [0.83, 1]] };
    const runOnly = { idle: 0, walk: 0, run: 1 };
    expect(plantedRate(0.4, 7, runOnly, walk, run, 1)).toBeCloseTo(0.17 / GAIT_FLIGHT, 9);
    expect(plantedRate(0.9, 2, runOnly, walk, run, 1)).toBeCloseTo(0.17 / GAIT_FLIGHT, 9);
    expect(plantedRate(0.4, 7, { idle: 0, walk: 0.7, run: 0.3 }, walk, run, 1)).toBeCloseTo(7 / (0.7 * 0.7 + 0.3 * 1.6), 9);
    expect(plantedRate(0.4, 0, runOnly, walk, run, 1)).toBe(0);
    expect(plantedRate(0.4, Number.NaN, runOnly, walk, run, 1)).toBe(0);
  });
});
