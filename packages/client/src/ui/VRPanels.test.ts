import { stanceEyeHeight } from '@kc/core';
import { describe, expect, it } from 'vitest';

import { HAND_ORDER, PANEL_ORDER } from '../render/order.js';
import { panelHeight } from './VRPanels.js';

/** Half of a panel's height, m, as it is drawn. */
const HALF = 0.675;

describe('a panel in a headset', () => {
  it('stands clear of the ground, whoever is looking at it', () => {
    // The ground is brought up to the arms, and at one height for everybody the lowest rows were in it.
    for (const eye of [1.1, 1.2, 1.4, 1.634, 1.77, 1.9]) {
      const ground = eye - stanceEyeHeight(eye);
      expect(panelHeight(ground) - HALF, `eyes at ${eye} m`).toBeGreaterThan(ground);
      // And is not looked up at: its middle is no more than a hand over the eyes.
      expect(panelHeight(ground) - eye, `eyes at ${eye} m`).toBeLessThan(0.26);
    }
  });

  it('is behind the hands that point at it, and over all the rest', () => {
    expect(PANEL_ORDER).toBeGreaterThan(1000); // the sky's, which is the last of the world
    expect(HAND_ORDER).toBeGreaterThan(PANEL_ORDER);
  });
});
