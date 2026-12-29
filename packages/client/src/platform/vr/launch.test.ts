import { sanitizeName } from '@kc/core';
import { describe, expect, it } from 'vitest';
import { isNative, launchedAsApp, starterName } from './launch.js';

describe('started from its icon on a headset', () => {
  const store = { getDigitalGoodsService: async () => ({}) };

  it('is told from the same page open in a browser', () => {
    expect(launchedAsApp('vr', store)).toBe(true);
    expect(launchedAsApp('vr', {})).toBe(false);
    // A phone's app has the service too, and has a screen.
    expect(launchedAsApp('mobile', store)).toBe(false);
  });

  it('has a name to give that the server takes as it is', () => {
    for (const roll of [0, 0.5, 0.99999]) expect(sanitizeName(starterName(() => roll))).toBe(starterName(() => roll));
    expect(starterName(() => 0)).not.toBe(starterName(() => 0.5));
  });

  it('is the native app, which has no page to press anything on', () => {
    expect(launchedAsApp('vr', { kcNative: {} })).toBe(true);
    expect(launchedAsApp('desktop', { kcNative: {} })).toBe(false);
    expect(isNative({})).toBe(false);
  });
});
