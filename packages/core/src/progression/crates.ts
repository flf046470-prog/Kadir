import { CRATE_COINS, CRATE_GUARANTEE, CRATE_ODDS, CRATE_PRICE_COINS, CRATE_RARITIES, CRATE_ROUND_SECONDS, ROUNDS_PER_CRATE, crateItems } from '../content/crates.js';
import type { CrateRarity } from '../content/crates.js';
import { spendCoins } from './economy.js';
import { grantContent } from './inventory.js';
import type { PlayerProfile } from './profile.js';

/** What a profile keeps about its crates. */
export interface CrateState {
  unopened: number;
  /** Rounds finished towards the next one, 0 .. `ROUNDS_PER_CRATE - 1`. */
  rounds: number;
  opened: number;
  /** Opened since the last legendary. */
  dry: number;
}

export const emptyCrates = (): CrateState => ({ unopened: 0, rounds: 0, opened: 0, dry: 0 });

export interface CrateDraw {
  rarity: CrateRarity;
  /** The cosmetic, or nothing where the draw paid coins. */
  cosmeticId?: string;
  coins: number;
}

/** A finished round, counted by the server. True where it earned a crate. */
export function countRoundForCrate(profile: PlayerProfile, seconds: number): boolean {
  if (!(seconds >= CRATE_ROUND_SECONDS)) return false;
  profile.crates.rounds += 1;
  if (profile.crates.rounds < ROUNDS_PER_CRATE) return false;
  profile.crates.rounds = 0;
  profile.crates.unopened += 1;
  return true;
}

export function buyCrate(profile: PlayerProfile): boolean {
  if (!spendCoins(profile, CRATE_PRICE_COINS)) return false;
  profile.crates.unopened += 1;
  return true;
}

/** Which rarity a number in [0, 1) falls on. */
export function crateRarityAt(roll: number): CrateRarity {
  let left = roll * CRATE_RARITIES.reduce((sum, r) => sum + CRATE_ODDS[r], 0);
  for (const rarity of CRATE_RARITIES) {
    left -= CRATE_ODDS[rarity];
    if (left < 0) return rarity;
  }
  return 'legendary';
}

/**
 * Open one, or null where there is none to open. `random` gives numbers in [0, 1) and is the server's:
 * nothing about a draw comes from the client, which learns of it when it has happened.
 *
 * A rarity gives something the player does not have while there is any; only then does it pay coins.
 */
export function openCrate(profile: PlayerProfile, random: () => number, now = Date.now()): CrateDraw | null {
  const state = profile.crates;
  if (state.unopened < 1) return null;
  state.unopened -= 1;
  state.opened += 1;
  state.dry += 1;
  const rarity = state.dry >= CRATE_GUARANTEE ? 'legendary' : crateRarityAt(random());
  if (rarity === 'legendary') state.dry = 0;
  profile.updatedAt = now;

  const fresh = crateItems(rarity).filter((c) => !profile.ownedCosmetics.includes(c.id));
  const won = fresh[Math.floor(random() * fresh.length)];
  if (won) {
    grantContent(profile, [won.id]);
    return { rarity, cosmeticId: won.id, coins: 0 };
  }
  profile.coins += CRATE_COINS[rarity];
  return { rarity, coins: CRATE_COINS[rarity] };
}
