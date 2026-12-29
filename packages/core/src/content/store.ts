import { getAnimal } from './animals.js';
import { SEASON_ONE_COSMETICS, getCosmetic } from './cosmetics.js';
import { getGadget } from '../gadgets/catalog.js';
import { FULL_GAME } from './fullGame.js';
import { COSTUMES, OPAL_PACKS, PASSES, SHOP_COSMETICS, costumePrice, getPass, shopPrice } from './shop.js';

/**
 * The storefront.
 *
 * Nothing that gives an edge is sold: every gadget is owned from the moment an account exists. Money buys opals
 * (`OPAL_PACKS`) and, where the game is sold at all, the rest of its modes and maps (`fullGame.ts`); opals buy the shop's looks and
 * passes; coins, which are earned and never sold, buy a season's looks and crates. `validateCatalog()` is what
 * holds those walls, and the server will not boot if one is down.
 */
/** The prices in money there may be. */
export const PRICE_POINTS: readonly number[] = [99, 149, 199, 299, 499];

export type StoreItemKind = 'animal' | 'cosmetic' | 'bundle' | 'season' | 'gadget' | 'opals' | 'pass' | 'game';

export interface StoreItem {
  id: string;
  kind: StoreItemKind;
  name: string;
  description: string;
  priceCents: number;
  /** Content ids granted on purchase. */
  grants: string[];
  /** Optional soft-currency price; -1 when the item is real-money only. */
  priceCoins: number;
  /** Price in opals; absent when opals do not buy it. */
  priceOpals?: number;
  /** The number Steam knows it by. */
  steamItemId?: number;
  /** Marketing tag for the shelf ("new", "popular", "season"). */
  tag?: string;
  seasonId?: string;
}

const catalog = new Map<string, StoreItem>();

export function registerStoreItems(items: StoreItem[]): void {
  for (const item of items) catalog.set(item.id, item);
}

export function getStoreItem(id: string): StoreItem | undefined {
  return catalog.get(id);
}

export function listStoreItems(): StoreItem[] {
  return [...catalog.values()];
}

export interface CatalogProblem {
  itemId: string;
  problem: string;
}

/** Run at boot on the server: a bad catalog must never reach players. */
export function validateCatalog(items: StoreItem[] = listStoreItems()): CatalogProblem[] {
  const problems: CatalogProblem[] = [];
  for (const item of items) {
    // Money buys opals and the game itself, at an agreed price, and opals are bought with money and nothing else.
    const opals = item.grants.some((grant) => grant.startsWith('opals:'));
    const game = item.id === FULL_GAME && item.kind === 'game' && item.grants.join() === 'game:full';
    if (item.priceCents !== 0 && !game && !(item.kind === 'opals' && item.grants.every((grant) => /^opals:[1-9]\d*$/.test(grant)))) {
      problems.push({ itemId: item.id, problem: `costs ${item.priceCents} cents; only opals and the game are sold for money` });
    }
    if (item.priceCents !== 0 && !PRICE_POINTS.includes(item.priceCents)) {
      problems.push({ itemId: item.id, problem: `costs ${item.priceCents} cents, which is not a price point` });
    }
    if (opals && item.priceCents <= 0) problems.push({ itemId: item.id, problem: 'gives opals for nothing' });
    if (item.priceOpals !== undefined && !(Number.isInteger(item.priceOpals) && item.priceOpals > 0)) {
      problems.push({ itemId: item.id, problem: `costs ${item.priceOpals} opals` });
    }
    if (item.grants.length === 0) {
      problems.push({ itemId: item.id, problem: 'grants nothing' });
    }
    for (const grant of item.grants) {
      const known = getAnimal(grant) ?? getCosmetic(grant) ?? getGadget(grant);
      if (!known && !grant.startsWith('season:') && !grant.startsWith('coins:') && !grant.startsWith('opals:') && grant !== 'game:full' && !getPass(grant.replace(/^pass:/, ''))) {
        problems.push({ itemId: item.id, problem: `grants unknown content "${grant}"` });
      }
      // Opals can be paid for, so they may buy only a look somebody chose or a pass: no coins, which buy
      // crates, and nothing a player already has or can only earn.
      if (item.priceOpals !== undefined) {
        const passes = item.kind === 'pass' && grant.startsWith('pass:');
        if (!passes && getCosmetic(grant)?.unlock !== 'shop') {
          problems.push({ itemId: item.id, problem: `sells "${grant}" for opals, and only the shop's own looks may be` });
        }
      }
      // Coins may buy only what is left to earn: a season's own cosmetics. A coin price on anything
      // every account already owns — an animal, a gadget, a starter cosmetic — would be a price on
      // something the player has had since their account existed, and on a gadget it would be a
      // price on play.
      if (item.priceCoins > 0) {
        const cosmetic = getCosmetic(grant);
        if (!cosmetic || cosmetic.unlock !== 'season') {
          problems.push({ itemId: item.id, problem: `sells "${grant}" for coins, and only a season cosmetic may be` });
        }
      }
    }
  }
  return problems;
}

/** The rest of the game, once and for good. The price a player sees is the store's; this one is where it starts. */
export const FULL_GAME_ITEM: StoreItem = {
  id: FULL_GAME,
  kind: 'game',
  name: 'Full game',
  description: 'Every mode and every map, for good',
  priceCents: 499,
  grants: ['game:full'],
  priceCoins: -1,
};

/** Opals, for money. A pack is granted only on a receipt the store it came from has vouched for. */
export const OPAL_STORE: StoreItem[] = OPAL_PACKS.map((pack) => ({
  id: pack.id,
  steamItemId: pack.steamItemId,
  kind: 'opals' as const,
  name: pack.name,
  description: `${pack.opals} opals`,
  priceCents: pack.priceCents,
  grants: [`opals:${pack.opals}`],
  priceCoins: -1,
}));

/** Costumes, the pieces they are made of, coats and passes, for opals. */
export const OPAL_SHELF: StoreItem[] = [
  ...PASSES.map((pass) => ({ id: `pass_${pass.id}`, kind: 'pass' as const, name: pass.name, description: pass.perks.join('. '), priceCents: 0, grants: [`pass:${pass.id}`], priceCoins: -1, priceOpals: pass.priceOpals })),
  ...COSTUMES.map((costume) => ({ id: costume.id, kind: 'bundle' as const, name: costume.name, description: costume.description, priceCents: 0, grants: [...costume.pieces], priceCoins: -1, priceOpals: costumePrice(costume) })),
  ...SHOP_COSMETICS.map((c) => ({ id: `shop_${c.id}`, kind: 'cosmetic' as const, name: c.name, description: c.slot, priceCents: 0, grants: [c.id], priceCoins: -1, priceOpals: shopPrice(c) })),
];

/**
 * The coin shelf: each of a season's own cosmetics, for coins won in matches.
 *
 * Its reward track is one way to earn them and this is the other, so a player who joins late or
 * skips a week can still have the whole season — and the coins that every round, daily reward and
 * season level pay out finally buy something. Never money: `validateCatalog` refuses any price in
 * cents, and refuses a coin price on anything but a season cosmetic.
 */
export const SEASON_SHELF: StoreItem[] = SEASON_ONE_COSMETICS.map((cosmetic) => ({
  id: `shelf_${cosmetic.id}`,
  kind: 'cosmetic' as const,
  name: cosmetic.name,
  description: `Season 1 · ${cosmetic.slot}`,
  priceCents: 0,
  grants: [cosmetic.id],
  priceCoins: cosmetic.priceCoins,
  tag: 'season',
  ...(cosmetic.seasonId ? { seasonId: cosmetic.seasonId } : {}),
}));

registerStoreItems([FULL_GAME_ITEM]);
registerStoreItems(OPAL_STORE);
registerStoreItems(OPAL_SHELF);
registerStoreItems(SEASON_SHELF);
