import { getAnimal } from '../content/animals.js';
import { byRank, getCosmetic, outranks } from '../content/cosmetics.js';
import type { CosmeticDef, CosmeticSlot, Rank } from '../content/cosmetics.js';
import { getGadget } from '../gadgets/catalog.js';
import { resolveLoadout } from '../gadgets/loadout.js';
import type { LoadoutOutcome, LoadoutRequest } from '../gadgets/loadout.js';
import { COSTUMES, costumePrice, getPass } from '../content/shop.js';
import { getStoreItem } from '../content/store.js';
import type { StoreItem } from '../content/store.js';
import type { PlayerProfile, PurchaseRecord } from './profile.js';
import { spendCoins } from './economy.js';

export type PurchaseError =
  | 'unknown-item'
  | 'already-owned'
  | 'insufficient-coins'
  | 'insufficient-opals'
  | 'not-coin-purchasable'
  | 'not-opal-purchasable'
  | 'already-redeemed'
  | 'store-unavailable'
  | 'invalid-receipt';

export interface PurchaseOutcome {
  ok: boolean;
  error?: PurchaseError;
  granted: string[];
}

/** Grant content ids to a profile, ignoring duplicates. Also handles season/coin grants. */
export function grantContent(profile: PlayerProfile, ids: string[]): string[] {
  const granted: string[] = [];
  for (const id of ids) {
    if (id.startsWith('coins:')) {
      profile.coins += Number.parseInt(id.slice(6), 10) || 0;
      granted.push(id);
      continue;
    }
    if (id.startsWith('opals:')) {
      profile.opals += Number.parseInt(id.slice(6), 10) || 0;
      granted.push(id);
      continue;
    }
    if (id.startsWith('pass:')) {
      const pass = getPass(id.slice(5));
      if (!pass || profile.passes.includes(pass.id)) continue;
      profile.passes.push(pass.id);
      granted.push(id, ...grantContent(profile, pass.gives()));
      continue;
    }
    if (id === 'game:full') {
      if (!profile.fullGame) granted.push(id);
      profile.fullGame = true;
      continue;
    }
    if (id.startsWith('season:')) {
      const seasonId = id.slice(7);
      if (profile.season.seasonId === seasonId) profile.season.premiumOwned = true;
      granted.push(id);
      continue;
    }
    if (getAnimal(id)) {
      if (!profile.ownedAnimals.includes(id)) {
        profile.ownedAnimals.push(id);
        granted.push(id);
      }
      continue;
    }
    const cosmetic = getCosmetic(id);
    if (cosmetic) {
      if (!byRank(cosmetic.unlock) && !profile.ownedCosmetics.includes(id)) {
        profile.ownedCosmetics.push(id);
        granted.push(id);
      }
      continue;
    }
    if (getGadget(id)) {
      if (!profile.ownedGadgets.includes(id)) {
        profile.ownedGadgets.push(id);
        granted.push(id);
      }
    }
  }
  profile.updatedAt = Date.now();
  return granted;
}

/**
 * Real-money purchase. `verifiedTransactionId` must come from a *server-side verified* store
 * receipt — this function trusts its caller to have done that, and records it for auditing.
 */
export function applyVerifiedPurchase(
  profile: PlayerProfile,
  itemId: string,
  verifiedTransactionId: string,
  now = Date.now(),
): PurchaseOutcome {
  const item = getStoreItem(itemId);
  if (!item) return { ok: false, error: 'unknown-item', granted: [] };
  if (!verifiedTransactionId) return { ok: false, error: 'invalid-receipt', granted: [] };
  if (profile.purchases.some((p) => p.transactionId === verifiedTransactionId)) {
    // Idempotent: replaying a receipt must never double-grant or double-charge.
    return { ok: true, granted: [] };
  }

  const granted = grantContent(profile, item.grants);
  const record: PurchaseRecord = {
    itemId,
    priceCents: item.priceCents,
    transactionId: verifiedTransactionId,
    at: now,
  };
  profile.purchases.push(record);
  return { ok: true, granted };
}

/** Soft-currency purchase — the free path to most cosmetics. */
export function purchaseWithCoins(profile: PlayerProfile, itemId: string, now = Date.now()): PurchaseOutcome {
  const item = getStoreItem(itemId);
  if (!item) return { ok: false, error: 'unknown-item', granted: [] };
  if (item.priceCoins < 0) return { ok: false, error: 'not-coin-purchasable', granted: [] };
  if (ownsAll(profile, item.grants)) return { ok: false, error: 'already-owned', granted: [] };
  if (!spendCoins(profile, item.priceCoins)) return { ok: false, error: 'insufficient-coins', granted: [] };

  const granted = grantContent(profile, item.grants);
  profile.purchases.push({ itemId, priceCents: 0, transactionId: `coins:${now}`, at: now });
  return { ok: true, granted };
}

/** What an opal item costs this player: a costume is cheaper by the pieces they have. */
export function opalPrice(profile: Pick<PlayerProfile, 'ownedCosmetics'>, item: StoreItem): number {
  const costume = COSTUMES.find((c) => c.id === item.id);
  return costume ? costumePrice(costume, profile.ownedCosmetics) : (item.priceOpals ?? -1);
}

/** Bought inside the game with opals the server is holding: nothing here touches money. */
export function purchaseWithOpals(profile: PlayerProfile, itemId: string, now = Date.now()): PurchaseOutcome {
  const item = getStoreItem(itemId);
  if (!item) return { ok: false, error: 'unknown-item', granted: [] };
  if (item.priceOpals === undefined) return { ok: false, error: 'not-opal-purchasable', granted: [] };
  if (ownsAll(profile, item.grants)) return { ok: false, error: 'already-owned', granted: [] };
  const price = opalPrice(profile, item);
  if (!(price > 0) || profile.opals < price) return { ok: false, error: 'insufficient-opals', granted: [] };
  profile.opals -= price;
  const granted = grantContent(profile, item.grants);
  profile.purchases.push({ itemId, priceCents: 0, transactionId: `opals:${price}:${now}`, at: now });
  return { ok: true, granted };
}

export function ownsAll(profile: PlayerProfile, ids: string[]): boolean {
  return ids.every(
    (id) =>
      profile.ownedAnimals.includes(id) ||
      profile.ownedCosmetics.includes(id) ||
      profile.ownedGadgets.includes(id) ||
      (id.startsWith('pass:') && profile.passes.includes(id.slice(5))) ||
      (id === 'game:full' && profile.fullGame === true) ||
      (id.startsWith('season:') && profile.season.premiumOwned),
  );
}

/**
 * Save a chosen loadout, keeping only what the profile actually owns.
 *
 * Returns the outcome so the client can show *why* a slot came back empty. This is the write
 * path; the room revalidates on join anyway, because a profile can lose a gadget between the
 * two (a refund, a catalog change) and the round is what matters.
 */
export function equipGadgets(profile: PlayerProfile, request: LoadoutRequest): LoadoutOutcome {
  const outcome = resolveLoadout(request, profile.ownedGadgets);
  profile.equipped.gadgets = {};
  for (const [slot, gadgetId] of Object.entries(outcome.applied)) {
    if (gadgetId) profile.equipped.gadgets[slot as keyof typeof profile.equipped.gadgets] = gadgetId;
  }
  profile.updatedAt = Date.now();
  return outcome;
}

export type EquipError = 'unknown' | 'not-owned' | 'wrong-slot';

export interface EquipOutcome {
  ok: boolean;
  error?: EquipError;
}

/** Equip requests come from the client and are always validated against the owned inventory. */
export function equipAnimal(profile: PlayerProfile, animalId: string): EquipOutcome {
  if (!getAnimal(animalId)) return { ok: false, error: 'unknown' };
  if (!profile.ownedAnimals.includes(animalId)) return { ok: false, error: 'not-owned' };
  profile.equipped.animalId = animalId;
  profile.updatedAt = Date.now();
  return { ok: true };
}

/**
 * Whether this player may wear this. A moderator's coat goes by the server's list of moderators and
 * never by the profile: a profile is written by many hands, and an id slipped into it is still not one.
 */
export function mayWear(def: CosmeticDef, profile: PlayerProfile, rank: Rank): boolean {
  return byRank(def.unlock) ? outranks(rank, def.unlock) : profile.ownedCosmetics.includes(def.id);
}

/**
 * The cosmetics a player may be shown wearing: what they claimed, cut down to what they own, each in
 * its own slot.
 *
 * The claim arrives in `hello` from the client and is echoed to every other player in the room.
 * While every cosmetic was owned by every account that did not matter; with a season's cosmetics
 * earned, an unchecked claim is a client dressing itself in a reward it never earned — the same
 * "never trust the client" rule the server already applies to the emote a cosmetic plays.
 */
export function verifiedCosmetics(claimed: Record<string, string>, profile: PlayerProfile, rank: Rank = 'player'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slot, id] of Object.entries(claimed)) {
    const def = getCosmetic(id);
    if (!def || def.slot !== slot || !mayWear(def, profile, rank)) continue;
    out[slot] = id;
  }
  // From the profile and not the claim: it goes with the coat, and it is checked where it is set.
  if (out.skin === OWN_COLOUR_SKIN) out.colour = profile.equipped.colour ?? DEFAULT_COLOUR;
  return out;
}

export const OWN_COLOUR_SKIN = 'skin_own';
export const DEFAULT_COLOUR = '#a8714a';

/** Mix a coat and put it on. Any colour there is: the server only insists that it is one. */
export function wearColour(profile: PlayerProfile, colour: unknown): EquipOutcome {
  if (typeof colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(colour)) return { ok: false, error: 'unknown' };
  profile.equipped.colour = colour.toLowerCase();
  profile.equipped.cosmetics.skin = OWN_COLOUR_SKIN;
  profile.updatedAt = Date.now();
  return { ok: true };
}

export function equipCosmetic(profile: PlayerProfile, slot: CosmeticSlot, cosmeticId: string | null, rank: Rank = 'player'): EquipOutcome {
  if (cosmeticId === null) {
    delete profile.equipped.cosmetics[slot];
    profile.updatedAt = Date.now();
    return { ok: true };
  }
  const def = getCosmetic(cosmeticId);
  if (!def) return { ok: false, error: 'unknown' };
  if (def.slot !== slot) return { ok: false, error: 'wrong-slot' };
  if (!mayWear(def, profile, rank)) return { ok: false, error: 'not-owned' };
  profile.equipped.cosmetics[slot] = cosmeticId;
  profile.updatedAt = Date.now();
  return { ok: true };
}
