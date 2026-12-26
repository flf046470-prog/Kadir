import { CRATE_PRICE_COINS, CRATE_RARITIES, createProfile } from '@kc/core';
import { describe, expect, it } from 'vitest';

import { drawWords } from './crateWords.js';
import { MAX_BUTTONS } from './VRPanels.js';
import { vrCratesContent } from './vrCrates.js';

const profile = (unopened: number, coins: number) => {
  const p = createProfile('p', 'P');
  p.crates.unopened = unopened;
  p.coins = coins;
  return p;
};
const enabled = (c: ReturnType<typeof vrCratesContent>) => c.buttons.filter((b) => !b.disabled).map((b) => b.id);

describe('the crates panel in a headset', () => {
  it('shows every rarity with its odds, and fits', () => {
    const c = vrCratesContent(profile(1, 0), { rarity: 'epic', cosmeticId: 'skin_zebra', coins: 0 }, false);
    expect(c.buttons.filter((b) => b.id.startsWith('odds:')).map((b) => b.value)).toEqual(['70%', '24.5%', '5%', '0.5%']);
    expect(c.buttons.length).toBeLessThanOrEqual(MAX_BUTTONS);
    expect(CRATE_RARITIES).toHaveLength(4);
  });

  it('offers only what can be done now, and nothing while one is opening', () => {
    expect(enabled(vrCratesContent(profile(0, 0), null, false))).toEqual(['back']);
    expect(enabled(vrCratesContent(profile(2, CRATE_PRICE_COINS), null, false))).toEqual(['open', 'buy', 'back']);
    expect(enabled(vrCratesContent(profile(1, 0), { rarity: 'rare', cosmeticId: 'hat_cork', coins: 0 }, false))).toEqual(['wear', 'open', 'back']);
    expect(enabled(vrCratesContent(profile(1, 0), { rarity: 'common', coins: 150 }, false))).toEqual(['open', 'back']);
    expect(enabled(vrCratesContent(profile(2, 9999), null, true))).toEqual([]);
  });

  it('names what came out, and says why coins came out of a rare one', () => {
    expect(drawWords({ rarity: 'legendary', cosmeticId: 'skin_opal', coins: 0 })).toEqual({ title: 'Black Opal', line: 'legendary · 0.5%' });
    expect(drawWords({ rarity: 'common', coins: 150 })).toEqual({ title: '150 coins', line: 'common · 70%' });
    expect(drawWords({ rarity: 'epic', coins: 800 }).line).toContain('you have every one');
  });
});
