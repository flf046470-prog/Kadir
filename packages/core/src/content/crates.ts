import type { CosmeticDef } from './cosmetics.js';
import { cosmetic, registerCosmetics } from './cosmetics.js';

/**
 * Crates: earned by playing, opened for a look, never sold.
 *
 * The owner asked for rare things to come out of crates at published odds (2026-12-22). What the game
 * promised before still holds, and is what makes these different from the ones people hate: no money
 * buys a crate, or the coins that buy one, or opals, which money does buy, turned into either
 * (`validateCatalog`); nothing in one
 * changes how anybody plays; the odds are on the screen it is opened from; and the draw is the server's
 * (`openCrate`).
 */
export type CrateRarity = 'common' | 'rare' | 'epic' | 'legendary';

/** Out of a thousand. A common is coins; the others are one of the crate's own cosmetics. */
export const CRATE_ODDS: Readonly<Record<CrateRarity, number>> = { common: 700, rare: 245, epic: 50, legendary: 5 };

export const CRATE_RARITIES: readonly CrateRarity[] = ['common', 'rare', 'epic', 'legendary'];

/** What a common pays, and what a rarity pays a player who has everything in it already. */
export const CRATE_COINS: Readonly<Record<CrateRarity, number>> = { common: 150, rare: 250, epic: 800, legendary: 3000 };

/** One for every so many rounds finished, or for this many of the coins those rounds paid. */
export const ROUNDS_PER_CRATE = 3;
/** A round over sooner than this counts for nothing: house rules can make one last seconds. */
export const CRATE_ROUND_SECONDS = 45;
export const CRATE_PRICE_COINS = 500;

/** Nobody opens more than this many without a legendary: the last of them is one. */
export const CRATE_GUARANTEE = 200;

const crate = (id: string, name: string, slot: CosmeticDef['slot'], rarity: 'rare' | 'epic' | 'legendary', shape: string, color: number, accent: number): CosmeticDef =>
  cosmetic(id, name, slot, rarity, shape, color, { unlock: 'crate', priceCoins: -1, visual: { color, accent, shape } });

/** Out of a crate and from nowhere else. */
export const CRATE_COSMETICS: CosmeticDef[] = [
  crate('skin_brindle', 'Brindle', 'skin', 'rare', 'brindle', 0x8a5a34, 0x1c120c),
  crate('hat_cork', 'Cork Hat', 'hat', 'rare', 'cork', 0x7a5a3a, 0xd9b98c),
  crate('trail_ember', 'Ember Trail', 'trail', 'rare', 'ember', 0xff7a2a, 0x2a120a),
  crate('skin_zebra', 'Zebra Stripe', 'skin', 'epic', 'zebra', 0xf0ece4, 0x141210),
  crate('skin_galah', 'Galah', 'skin', 'epic', 'galah', 0xe38aa0, 0x9aa0a8),
  crate('backpack_wings', 'Cockatoo Wings', 'backpack', 'epic', 'wings', 0xf6f2e8, 0xf5d04a),
  crate('skin_opal', 'Black Opal', 'skin', 'legendary', 'opal', 0x2a6f8f, 0xe0703a),
  crate('hat_halo', 'Southern Cross', 'hat', 'legendary', 'cross', 0x9cc8ff, 0xffc94a),
];

registerCosmetics(CRATE_COSMETICS);

/** What a rarity can hold. */
export function crateItems(rarity: CrateRarity): CosmeticDef[] {
  return CRATE_COSMETICS.filter((c) => c.rarity === rarity);
}

/** A rarity's odds as a person reads them: "24.5%". */
export function crateOddsLabel(rarity: CrateRarity): string {
  return `${CRATE_ODDS[rarity] / 10}%`;
}
