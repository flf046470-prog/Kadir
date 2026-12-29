import { describe, expect, it } from 'vitest';

import { CRATE_COINS, CRATE_COSMETICS, CRATE_GUARANTEE, CRATE_ODDS, CRATE_PRICE_COINS, CRATE_RARITIES, ROUNDS_PER_CRATE, crateItems, crateOddsLabel } from '../content/crates.js';
import { getCosmetic, listCosmetics } from '../content/cosmetics.js';
import { validateCatalog } from '../content/store.js';
import { Rand } from '../math/rand.js';
import { migrateProfile } from '../save/index.js';
import { buyCrate, countRoundForCrate, crateRarityAt, openCrate } from './crates.js';
import { createProfile } from './profile.js';

const withCrates = (unopened: number) => {
  const profile = createProfile('p1', 'Roo');
  profile.crates.unopened = unopened;
  return profile;
};

describe('the odds', () => {
  it('are what the screen says, and add up', () => {
    expect(Object.values(CRATE_ODDS).reduce((a, b) => a + b)).toBe(1000);
    expect(CRATE_RARITIES.map(crateOddsLabel)).toEqual(['70%', '24.5%', '5%', '0.5%']);
    // The roll's own edges: each rarity starts exactly where the last one's share ends.
    expect(crateRarityAt(0)).toBe('common');
    expect(crateRarityAt(0.6999)).toBe('common');
    expect(crateRarityAt(0.7001)).toBe('rare');
    expect(crateRarityAt(0.9449)).toBe('rare');
    expect(crateRarityAt(0.9451)).toBe('epic');
    expect(crateRarityAt(0.9949)).toBe('epic');
    expect(crateRarityAt(0.9951)).toBe('legendary');
    expect(crateRarityAt(0.999999)).toBe('legendary');
  });

  it('come out of a hundred thousand draws as published', () => {
    const rand = new Rand(5);
    const seen = { common: 0, rare: 0, epic: 0, legendary: 0 };
    for (let i = 0; i < 100_000; i++) seen[crateRarityAt(rand.next())]++;
    for (const rarity of CRATE_RARITIES) {
      const p = CRATE_ODDS[rarity] / 1000;
      expect(Math.abs(seen[rarity] / 100_000 - p), rarity).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / 100_000));
    }
  });
});

describe('opening a crate', () => {
  it('needs one, and uses it up', () => {
    const profile = withCrates(1);
    expect(openCrate(profile, () => 0)).toEqual({ rarity: 'common', coins: CRATE_COINS.common });
    expect(profile.coins).toBe(250 + CRATE_COINS.common);
    expect(openCrate(profile, () => 0.999)).toBeNull();
    expect(profile.crates).toMatchObject({ unopened: 0, opened: 1 });
  });

  it('gives what the player has not got until they have it all, and coins after that', () => {
    const profile = withCrates(20);
    const rares = crateItems('rare');
    const won = rares.map(() => openCrate(profile, () => 0.8)?.cosmeticId);
    expect(new Set(won)).toEqual(new Set(rares.map((c) => c.id)));
    for (const id of won) expect(profile.ownedCosmetics).toContain(id);
    const coins = profile.coins;
    expect(openCrate(profile, () => 0.8)).toEqual({ rarity: 'rare', coins: CRATE_COINS.rare });
    expect(profile.coins).toBe(coins + CRATE_COINS.rare);
  });

  it('is a legendary by the guarantee, and counts again from there', () => {
    const profile = withCrates(CRATE_GUARANTEE + 1);
    for (let i = 1; i < CRATE_GUARANTEE; i++) expect(openCrate(profile, () => 0)?.rarity, `${i}`).toBe('common');
    expect(openCrate(profile, () => 0)?.rarity).toBe('legendary');
    expect(openCrate(profile, () => 0)?.rarity).toBe('common');
    // One that came by luck starts the count over as well.
    profile.crates = { unopened: 2, rounds: 0, opened: 0, dry: 150 };
    openCrate(profile, () => 0.999);
    expect(profile.crates.dry).toBe(0);
  });

  it('never holds a moderator’s coat, a season’s own, or anything a new player has', () => {
    for (const c of CRATE_COSMETICS) expect(getCosmetic(c.id)?.unlock, c.id).toBe('crate');
    const held = new Set(CRATE_RARITIES.flatMap((r) => crateItems(r).map((c) => c.id)));
    expect(held.size).toBe(CRATE_COSMETICS.length);
    for (const c of listCosmetics()) if (c.unlock !== 'crate') expect(held.has(c.id), c.id).toBe(false);
    const fresh = createProfile('p', 'P').ownedCosmetics;
    for (const id of held) expect(fresh, id).not.toContain(id);
    for (const r of ['rare', 'epic', 'legendary'] as const) expect(crateItems(r).length, r).toBeGreaterThan(0);
  });
});

describe('getting a crate', () => {
  it('takes three finished rounds', () => {
    const profile = createProfile('p1', 'Roo');
    const earned = Array.from({ length: ROUNDS_PER_CRATE * 2 }, () => countRoundForCrate(profile, 120));
    expect(countRoundForCrate(profile, 10)).toBe(false);
    expect(profile.crates.rounds).toBe(0);
    expect(earned).toEqual([false, false, true, false, false, true]);
    expect(profile.crates.unopened).toBe(2);
  });

  it('or coins won in play, and never money', () => {
    const profile = createProfile('p1', 'Roo');
    profile.coins = CRATE_PRICE_COINS - 1;
    expect(buyCrate(profile)).toBe(false);
    profile.coins = CRATE_PRICE_COINS;
    expect(buyCrate(profile)).toBe(true);
    expect(profile).toMatchObject({ coins: 0, crates: { unopened: 1 } });
    // The store refuses to boot with one for sale, in cents or straight for coins.
    const item = { id: 'x', kind: 'cosmetic' as const, name: 'Opal', description: '', grants: ['skin_opal'] };
    expect(validateCatalog([{ ...item, priceCents: 99, priceCoins: -1 }])).not.toEqual([]);
    expect(validateCatalog([{ ...item, priceCents: 0, priceCoins: 500 }])).not.toEqual([]);
  });

  it('never pays its way: a player with everything loses coins on every crate they buy', () => {
    const back = CRATE_RARITIES.reduce((sum, r) => sum + (CRATE_ODDS[r] / 1000) * CRATE_COINS[r], 0);
    expect(back).toBeLessThan(CRATE_PRICE_COINS * 0.7);
  });
});

describe('a saved profile', () => {
  it('keeps its crates, gets none it never had, and a broken count is no crates', () => {
    const profile = withCrates(3);
    profile.crates.dry = 42;
    expect(migrateProfile(JSON.parse(JSON.stringify(profile)), 'p1').crates).toEqual(profile.crates);
    expect(migrateProfile({ version: 3 }, 'p1').crates).toEqual({ unopened: 0, rounds: 0, opened: 0, dry: 0 });
    for (const crates of ['many', { unopened: -4, rounds: 'x', opened: Infinity, dry: 2.5 }, null]) {
      expect(migrateProfile({ version: 3, crates }, 'p1').crates, JSON.stringify(crates)).toMatchObject({ unopened: 0, rounds: 0, opened: 0 });
    }
  });
});
