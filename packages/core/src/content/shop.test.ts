import { describe, expect, it } from 'vitest';
import { claimDaily, dailyOpals } from '../progression/daily.js';
import { mayWear, opalPrice, purchaseWithCoins, purchaseWithOpals, verifiedCosmetics } from '../progression/inventory.js';
import { createProfile } from '../progression/profile.js';
import { migrateProfile } from '../save/index.js';
import { getCosmetic, listCosmetics, registerCosmetics } from './cosmetics.js';
import { COSTUMES, DAILY_OPALS, OPAL_PACKS, PASSES, SHOP_COSMETICS, START_OPALS, costumePrice, shopPrice } from './shop.js';
import { OPAL_SHELF, PRICE_POINTS, getStoreItem, listStoreItems, validateCatalog } from './store.js';
import type { StoreItem } from './store.js';

const item = (over: Partial<StoreItem>): StoreItem => ({ id: 'x', kind: 'cosmetic', name: 'X', description: '', priceCents: 0, priceCoins: -1, grants: ['hat_stockman'], ...over });
const problems = (over: Partial<StoreItem>): string => validateCatalog([item(over)]).map((p) => p.problem).join(' ');

describe('what money can buy', () => {
  it('is opals and the game itself, and nothing else', () => {
    const priced = listStoreItems().filter((i) => i.priceCents !== 0 && i.id !== 'full_game');
    expect(priced.map((i) => i.id)).toEqual(OPAL_PACKS.map((p) => p.id));
    expect(listStoreItems().find((i) => i.id === 'full_game')?.grants).toEqual(['game:full']);
    for (const i of priced) {
      expect(i.grants).toEqual([expect.stringMatching(/^opals:\d+$/)]);
      expect(PRICE_POINTS).toContain(i.priceCents);
    }
    expect(validateCatalog()).toEqual([]);
  });

  it('is refused by the catalogue where it is anything else', () => {
    expect(problems({ priceCents: 199 })).toContain('only opals and the game are sold for money');
    expect(problems({ kind: 'opals', priceCents: 199, grants: ['opals:100', 'coins:5'] })).toContain('only opals');
    expect(problems({ kind: 'opals', priceCents: 1999, grants: ['opals:5000'] })).toContain('not a price point');
    expect(problems({ kind: 'opals', priceCents: 0, grants: ['opals:100'] })).toContain('for nothing');
  });

  it('is never a crate or a coin, by any road: opals would buy chances then', () => {
    for (const grant of ['coins:500', 'skin_opal', 'hat_propeller', 'hat_leaf', 'skin_aurora', 'freeze_gun', 'opals:5']) {
      expect(problems({ priceOpals: 50, grants: [grant] }), grant).not.toBe('');
    }
    for (const i of OPAL_SHELF) for (const g of i.grants) expect(g).not.toMatch(/^(coins|opals):/);
    for (const pass of PASSES) for (const id of pass.gives()) expect(['shop', 'pass'], id).toContain(getCosmetic(id)?.unlock);
  });

  it('gives more for a dearer pack', () => {
    const rate = OPAL_PACKS.map((p) => p.opals / p.priceCents);
    expect(rate).toEqual([...rate].sort((a, b) => a - b));
  });
});

describe('prices anybody can pay', () => {
  it('starts everybody with enough for a pass and a costume’s worth', () => {
    const dearest = Math.max(...PASSES.map((p) => p.priceOpals));
    expect(Math.min(...PASSES.map((p) => p.priceOpals))).toBeLessThanOrEqual(START_OPALS);
    // The dearest of all is one $2.99 pack, or under three weeks of nothing but turning up.
    expect(dearest).toBeLessThanOrEqual(OPAL_PACKS.find((p) => p.priceCents === 299)!.opals);
    expect((dearest - START_OPALS) / DAILY_OPALS).toBeLessThan(21);
  });

  it('charges less for a costume than its pieces, and only for the ones missing', () => {
    for (const costume of COSTUMES) {
      const each = costume.pieces.map((id) => shopPrice(getCosmetic(id)!));
      expect(costumePrice(costume)).toBeLessThan(each.reduce((a, b) => a + b));
      expect(costumePrice(costume, costume.pieces.slice(0, 2))).toBeLessThanOrEqual(each[2]!);
    }
  });
});

describe('buying with opals', () => {
  it('takes the price once and gives what was bought', () => {
    const p = createProfile('p', 'P');
    p.opals = 200;
    expect(purchaseWithOpals(p, 'costume_patrol').granted).toEqual(COSTUMES[1]!.pieces);
    expect(p.opals).toBe(200 - getStoreItem('costume_patrol')!.priceOpals!);
    const left = p.opals;
    expect(purchaseWithOpals(p, 'costume_patrol').error).toBe('already-owned');
    expect(p.opals).toBe(left);
  });

  it('sells the rest of a costume to somebody with a piece of it for less', () => {
    const p = createProfile('p', 'P');
    purchaseWithOpals(p, 'shop_hat_patrol');
    const costume = getStoreItem('costume_patrol')!;
    const [price, before] = [opalPrice(p, costume), p.opals];
    expect(price).toBeLessThan(costume.priceOpals!);
    p.opals = before + 100;
    purchaseWithOpals(p, costume.id);
    expect(p.opals).toBe(before + 100 - price);
  });

  it('refuses without the opals, and refuses what opals do not buy', () => {
    const p = createProfile('p', 'P');
    p.opals = 10;
    expect(purchaseWithOpals(p, 'pass_club').error).toBe('insufficient-opals');
    expect(purchaseWithOpals(p, 'opals_100').error).toBe('not-opal-purchasable');
    expect(purchaseWithOpals(p, 'shelf_hat_propeller').error).toBe('not-opal-purchasable');
    expect(purchaseWithCoins(p, 'pass_club').error).toBe('not-coin-purchasable');
    expect(p.opals).toBe(10);
    expect(p.passes).toEqual([]);
  });
});

describe('passes', () => {
  it('give what they say, for good', () => {
    for (const pass of PASSES) {
      const p = createProfile('p', 'P');
      p.opals = pass.priceOpals;
      expect(purchaseWithOpals(p, `pass_${pass.id}`).ok, pass.id).toBe(true);
      const back = migrateProfile(JSON.parse(JSON.stringify(p)), 'p');
      expect(back.passes).toEqual([pass.id]);
      expect(back.opals).toBe(0);
      expect(pass.gives().length).toBeGreaterThan(0);
      for (const id of pass.gives()) expect(mayWear(getCosmetic(id)!, back, 'player'), id).toBe(true);
    }
  });

  it('hands the whole wardrobe what the shop gets later', () => {
    const p = createProfile('p', 'P');
    p.passes = ['wardrobe'];
    registerCosmetics([{ ...getCosmetic('hat_stockman')!, id: 'hat_later' }]);
    expect(migrateProfile(p, 'p').ownedCosmetics).toContain('hat_later');
  });

  it('adds the club’s opals to the day’s', () => {
    const [plain, club] = [createProfile('a', 'A'), createProfile('b', 'B')];
    club.passes = ['club'];
    expect(claimDaily(plain).opals).toBe(DAILY_OPALS);
    expect(plain.opals).toBe(START_OPALS + DAILY_OPALS);
    expect(claimDaily(plain).ok).toBe(false);
    expect(plain.opals).toBe(START_OPALS + DAILY_OPALS);
    expect(claimDaily(club).opals).toBe(dailyOpals(club));
    expect(dailyOpals(club)).toBeGreaterThan(DAILY_OPALS);
  });
});

describe('who may wear it', () => {
  it('is nobody until they have it, whatever their client says', () => {
    const p = createProfile('p', 'P');
    for (const c of listCosmetics().filter((x) => x.unlock === 'shop' || x.unlock === 'pass')) {
      expect(p.ownedCosmetics, c.id).not.toContain(c.id);
      expect(verifiedCosmetics({ [c.slot]: c.id }, p), c.id).toEqual({});
    }
    expect(SHOP_COSMETICS.length).toBeGreaterThan(10);
  });

  it('starts an older save with the opals a new one gets, and drops a pass there is not', () => {
    const { opals: _, passes: __, ...old } = createProfile('p', 'P');
    expect(migrateProfile(old, 'p')).toMatchObject({ opals: START_OPALS, passes: [] });
    expect(migrateProfile({ ...old, opals: -5, passes: ['club', 'free_everything'] }, 'p')).toMatchObject({ opals: 0, passes: ['club'] });
  });
});
