import type { CosmeticDef, CosmeticSlot } from './cosmetics.js';
import { cosmetic, getCosmetic, listCosmetics, registerCosmetics } from './cosmetics.js';

/**
 * What opals buy: costumes, coats and passes.
 *
 * The owner put money in the game on 2026-12-24: it is free to download and play, and opals can be bought.
 * What was promised before still holds. Money buys opals and nothing else; opals buy looks a player picks
 * for themselves, never a crate, never the coins that buy one, and never anything that changes how anybody
 * plays. `validateCatalog` refuses a catalogue that says otherwise, and the server will not start with one.
 */
export const START_OPALS = 100;
/** Given with the daily reward, to everybody. */
export const DAILY_OPALS = 20;
const CLUB_OPALS = 5;

/** An opal pack: the only thing in the game with a price in money. */
export interface OpalPack {
  /** Also the SKU in the Meta dashboard. */
  id: string;
  /** Steam wants a number. */
  steamItemId: number;
  name: string;
  opals: number;
  priceCents: number;
}

/** Each a little better value than the last, and none dearer than $4.99. */
export const OPAL_PACKS: readonly OpalPack[] = [
  { id: 'opals_100', steamItemId: 1001, name: 'Pinch of Opals', opals: 100, priceCents: 99 },
  { id: 'opals_220', steamItemId: 1002, name: 'Handful of Opals', opals: 220, priceCents: 199 },
  { id: 'opals_350', steamItemId: 1003, name: 'Pouch of Opals', opals: 350, priceCents: 299 },
  { id: 'opals_625', steamItemId: 1005, name: 'Chest of Opals', opals: 625, priceCents: 499 },
];

const sold = (id: string, name: string, slot: CosmeticSlot, rarity: 'rare' | 'epic', shape: string, color: number, accent: number): CosmeticDef =>
  cosmetic(id, name, slot, rarity, shape, color, { unlock: 'shop', priceCoins: -1, visual: { color, accent, shape } });
const passOnly = (id: string, name: string, slot: CosmeticSlot, shape: string, color: number, accent: number): CosmeticDef =>
  cosmetic(id, name, slot, 'epic', shape, color, { unlock: 'pass', priceCoins: -1, visual: { color, accent, shape } });

export const SHOP_COSMETICS: CosmeticDef[] = [
  sold('hat_stockman', 'Stockman Hat', 'hat', 'rare', 'stockman', 0x4a2f1c, 0xc9a25a),
  sold('mask_bandana', 'Dust Bandana', 'mask', 'rare', 'bandana', 0x8e1f1c, 0xf0e6d2),
  sold('backpack_swag', 'Swag Roll', 'backpack', 'rare', 'swag', 0x5f6846, 0x5a371f),
  sold('hat_patrol', 'Patrol Cap', 'hat', 'rare', 'patrol', 0xd6231f, 0xf6c91c),
  sold('glasses_aviator', 'Aviators', 'glasses', 'rare', 'aviator', 0x2d3a2a, 0xd8b45a),
  sold('backpack_surfboard', 'Surfboard', 'backpack', 'rare', 'surfboard', 0xf3ead6, 0x1a8fa8),
  sold('hat_tricorn', 'Tricorn', 'hat', 'rare', 'tricorn', 0x1b1a20, 0xd1a546),
  sold('mask_eyepatch', 'Eyepatch', 'mask', 'rare', 'eyepatch', 0x141214, 0x4a2c1a),
  sold('backpack_lorikeet', 'Lorikeet', 'backpack', 'rare', 'lorikeet', 0x2f9e44, 0x2446b8),
  sold('hat_dome', 'Space Helmet', 'hat', 'epic', 'dome', 0xe9ecef, 0xe4b04a),
  sold('backpack_lifesupport', 'Life Support', 'backpack', 'rare', 'lifesupport', 0xe3e6e8, 0xd9531e),
  sold('hands_space', 'Moon Gloves', 'hands', 'rare', 'spacegloves', 0xe9ecef, 0x2a62b8),
  // Two real Australians, as they are.
  sold('skin_quoll', 'Spotted Quoll', 'skin', 'epic', 'quoll', 0x7a4f30, 0xf2ece0),
  sold('skin_numbat', 'Numbat', 'skin', 'epic', 'numbat', 0x9a4f28, 0xf0e6d4),
];

export const PASS_COSMETICS: CosmeticDef[] = [
  passOnly('skin_midnight', 'Midnight', 'skin', 'midnight', 0x1a2340, 0xc9a24a),
  passOnly('hat_club', 'Club Cap', 'hat', 'clubcap', 0x1a2340, 0xd6ac4e),
  passOnly('effect_fireflies', 'Fireflies', 'effect', 'fireflies', 0xd8ff7a, 0x6b8f2a),
  passOnly('trail_comet', 'Comet Trail', 'trail', 'comet', 0x7fd4ff, 0xffffff),
  passOnly('hands_champion', 'Golden Gloves', 'hands', 'goldgloves', 0xc8932f, 0x1a1412),
  passOnly('backpack_belt', 'Champion’s Belt', 'backpack', 'belt', 0x5a1512, 0xe0b04a),
  passOnly('effect_raincloud', 'My Own Weather', 'effect', 'raincloud', 0x8d97a3, 0x6fb4e8),
  passOnly('trail_frost', 'Frost Prints', 'trail', 'frostprints', 0xd8f0ff, 0x7fb8e0),
  passOnly('effect_confetti', 'Confetti', 'effect', 'confetti', 0xff4d6d, 0xffd23f),
  passOnly('trail_petals', 'Blossom Trail', 'trail', 'petals', 0xf6a5c0, 0xfff1f5),
  passOnly('skin_neon', 'Neon', 'skin', 'neon', 0x14161f, 0x29f3c3),
  passOnly('glasses_visor', 'Neon Visor', 'glasses', 'visor', 0x29f3c3, 0xff3fa4),
  passOnly('backpack_scuba', 'Reef Tank', 'backpack', 'scuba', 0xf2b705, 0x1b1f24),
  passOnly('effect_bubbles', 'Bubbles', 'effect', 'bubbles', 0xbfeaff, 0xffffff),
  passOnly('hat_helm', 'Knight’s Helm', 'hat', 'helm', 0xb9c0c8, 0xa3161e),
  passOnly('backpack_shield', 'Shield', 'backpack', 'shield', 0x8e1420, 0xe0b04a),
  passOnly('hat_hardhat', 'Miner’s Lamp', 'hat', 'hardhat', 0xf0a511, 0xfff0c2),
  passOnly('backpack_pickaxe', 'Pick and Opal', 'backpack', 'pickaxe', 0x7a5230, 0x59d6c4),
  passOnly('skin_bones', 'Bare Bones', 'skin', 'bones', 0x0c0c10, 0xeee6d3),
  passOnly('hat_pumpkin', 'Pumpkin', 'hat', 'pumpkin', 0xd9650f, 0xffc23d),
  passOnly('effect_bats', 'Bats', 'effect', 'bats', 0x17131c, 0x40304c),
  passOnly('hat_garland', 'Flower Crown', 'hat', 'garland', 0x3f7a34, 0xf4a3bf),
  passOnly('effect_butterflies', 'Butterflies', 'effect', 'butterflies', 0x2f7ff0, 0xf5a524),
  passOnly('backpack_guitar', 'Electric Guitar', 'backpack', 'guitar', 0xc01822, 0xf3ead6),
  passOnly('trail_notes', 'Music Notes', 'trail', 'notes', 0xff5fa8, 0x5fd0ff),
  passOnly('skin_snow', 'Snow Leopard', 'skin', 'snow', 0xd9dbe0, 0x2a2b30),
  passOnly('hat_beanie', 'Bobble Hat', 'hat', 'beanie', 0xb3202c, 0xf4efe4),
];

registerCosmetics(SHOP_COSMETICS);
registerCosmetics(PASS_COSMETICS);

/** What one piece costs alone. */
export const SHOP_PRICE = { rare: 40, epic: 60 } as const;

export function shopPrice(def: CosmeticDef): number {
  return def.unlock === 'shop' ? SHOP_PRICE[def.rarity as keyof typeof SHOP_PRICE] : -1;
}

/** Three pieces made to be worn together, for less than the three. */
export interface Costume {
  id: string;
  name: string;
  description: string;
  pieces: readonly string[];
}

export const COSTUMES: readonly Costume[] = [
  { id: 'costume_bushranger', name: 'Bushranger', description: 'Stockman hat, dust bandana and a swag roll.', pieces: ['hat_stockman', 'mask_bandana', 'backpack_swag'] },
  { id: 'costume_patrol', name: 'Surf Patrol', description: 'Patrol cap, aviators and a board on your back.', pieces: ['hat_patrol', 'glasses_aviator', 'backpack_surfboard'] },
  { id: 'costume_buccaneer', name: 'Buccaneer', description: 'Tricorn, eyepatch and a lorikeet that will not leave.', pieces: ['hat_tricorn', 'mask_eyepatch', 'backpack_lorikeet'] },
  { id: 'costume_moonwalker', name: 'Moonwalker', description: 'Space helmet, life support and moon gloves.', pieces: ['hat_dome', 'backpack_lifesupport', 'hands_space'] },
];

/** A costume is a fifth off its pieces, and a player who has some of them pays for the others only. */
export function costumePrice(costume: Costume, owned: readonly string[] = []): number {
  const missing = costume.pieces.filter((id) => !owned.includes(id));
  const sum = missing.reduce((total, id) => total + shopPrice(getCosmetic(id)!), 0);
  return Math.ceil((sum * 0.8) / 5) * 5;
}

/**
 * A pass is bought once and kept for good. Priced so that anybody can (owner, 2026-12-24): the opals a new
 * player starts with buy the first, and the dearest is a $2.99 pack or eighteen days of free ones.
 */
export interface PassDef {
  id: string;
  name: string;
  priceOpals: number;
  /** What the player reads. */
  perks: readonly string[];
  /** Cosmetics it gives, read each time so that one can cover things added later. */
  gives(): string[];
  /** Added to the daily opals. */
  dailyOpals: number;
  /** Shown to everybody else on the name tag. */
  tag?: string;
}

export const PASSES: readonly PassDef[] = [
  {
    id: 'club',
    name: 'Boomer Club',
    priceOpals: 200,
    perks: ['A gold name over your head', 'The Midnight coat and the Club Cap', `${CLUB_OPALS} more opals every day`],
    gives: () => ['skin_midnight', 'hat_club'],
    dailyOpals: CLUB_OPALS,
    tag: 'CLUB',
  },
  {
    id: 'lights',
    name: 'Light Show',
    priceOpals: 100,
    perks: ['Fireflies round you', 'A comet trail behind you'],
    gives: () => ['effect_fireflies', 'trail_comet'],
    dailyOpals: 0,
  },
  {
    id: 'champion',
    name: 'Champion',
    priceOpals: 100,
    perks: ['Golden boxing gloves', 'A champion’s belt over your shoulder'],
    gives: () => ['hands_champion', 'backpack_belt'],
    dailyOpals: 0,
  },
  {
    id: 'festival',
    name: 'Festival',
    priceOpals: 100,
    perks: ['Confetti wherever you go', 'Blossom falling behind you'],
    gives: () => ['effect_confetti', 'trail_petals'],
    dailyOpals: 0,
  },
  {
    id: 'weather',
    name: 'Weather Maker',
    priceOpals: 100,
    perks: ['A small cloud of your own, and its rain', 'Frost where you ran'],
    gives: () => ['effect_raincloud', 'trail_frost'],
    dailyOpals: 0,
  },
  {
    id: 'reef',
    name: 'Reef Diver',
    priceOpals: 150,
    perks: ['A tank on your back', 'Bubbles rising round you'],
    gives: () => ['backpack_scuba', 'effect_bubbles'],
    dailyOpals: 0,
  },
  {
    id: 'neon',
    name: 'Neon Nights',
    priceOpals: 150,
    perks: ['The Neon coat', 'The Neon visor'],
    gives: () => ['skin_neon', 'glasses_visor'],
    dailyOpals: 0,
  },
  {
    id: 'knight',
    name: 'Knight',
    priceOpals: 100,
    perks: ['A steel helm with a plume', 'A shield on your back'],
    gives: () => ['hat_helm', 'backpack_shield'],
    dailyOpals: 0,
  },
  {
    id: 'miner',
    name: 'Opal Miner',
    priceOpals: 100,
    perks: ['A hard hat with a lamp on it', 'A pick, and an opal still in the rock'],
    gives: () => ['hat_hardhat', 'backpack_pickaxe'],
    dailyOpals: 0,
  },
  {
    id: 'garden',
    name: 'In Bloom',
    priceOpals: 100,
    perks: ['A crown of flowers', 'Butterflies that follow you'],
    gives: () => ['hat_garland', 'effect_butterflies'],
    dailyOpals: 0,
  },
  {
    id: 'rock',
    name: 'Rock Star',
    priceOpals: 100,
    perks: ['An electric guitar on your back', 'Music notes behind you'],
    gives: () => ['backpack_guitar', 'trail_notes'],
    dailyOpals: 0,
  },
  {
    id: 'spooky',
    name: 'Fright Night',
    priceOpals: 150,
    perks: ['A coat with your bones on it', 'A carved pumpkin to wear', 'Bats round your head'],
    gives: () => ['skin_bones', 'hat_pumpkin', 'effect_bats'],
    dailyOpals: 0,
  },
  {
    id: 'snow',
    name: 'Snow Day',
    priceOpals: 150,
    perks: ['The Snow Leopard coat', 'A knitted bobble hat'],
    gives: () => ['skin_snow', 'hat_beanie'],
    dailyOpals: 0,
  },
  {
    id: 'wardrobe',
    name: 'Whole Wardrobe',
    priceOpals: 350,
    perks: ['Every costume and coat the shop sells', 'And every one it gets later, the day it comes'],
    gives: () => listCosmetics().filter((c) => c.unlock === 'shop').map((c) => c.id),
    dailyOpals: 0,
  },
];

export function getPass(id: string): PassDef | undefined {
  return PASSES.find((pass) => pass.id === id);
}
