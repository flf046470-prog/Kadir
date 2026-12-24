import { DEFAULT_LOADOUT, freeGadgetIds, getGadget } from '../gadgets/catalog.js';
import { getAnimal, listAnimals } from '../content/animals.js';
import { COSMETIC_SLOTS, getCosmetic, isStarterCosmetic, listCosmetics } from '../content/cosmetics.js';
import { START_OPALS, getPass } from '../content/shop.js';
import type { PlayerProfile } from '../progression/profile.js';
import { SAVE_VERSION, createProfile, emptyStats, levelForXp } from '../progression/profile.js';

/**
 * Versioned save handling.
 *
 * A commercial game changes its profile shape constantly; migrations run on load so a player
 * who last played months ago never loses their inventory. Unknown fields are dropped, missing
 * fields are filled — a corrupt save degrades to a valid one rather than crashing the client.
 */
export type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

export const MIGRATIONS: Record<number, Migration> = {
  // 0 → 1: the first shipped schema. Older test builds stored a flat coin count only.
  0: (raw) => ({
    ...raw,
    version: 1,
    ownedAnimals: Array.isArray(raw.ownedAnimals) ? raw.ownedAnimals : ['kangaroo'],
    equipped: raw.equipped ?? { animalId: 'kangaroo', cosmetics: {} },
  }),
  // 1 → 2: gadgets exist. Grant the loadout so an old account is not dropped into Hunt
  // empty-handed.
  1: (raw) => ({
    ...raw,
    version: 2,
    ownedGadgets: Array.isArray(raw.ownedGadgets) ? raw.ownedGadgets : freeGadgetIds(),
    equipped: {
      ...((raw.equipped as Record<string, unknown>) ?? { animalId: 'kangaroo', cosmetics: {} }),
      gadgets: (raw.equipped as { gadgets?: unknown })?.gadgets ?? { ...DEFAULT_LOADOUT },
    },
  }),
  // 2 → 3: the game became free. Every existing account is granted everything, including the
  // animals and cosmetics it never bought — the alternative is a returning player finding a
  // locked roster in a game that no longer has locks.
  2: (raw) => ({
    ...raw,
    version: 3,
    ownedAnimals: listAnimals().map((animal) => animal.id),
    // Starter cosmetics only: a season's own were never granted by this migration's decision, and
    // granting them here would hand every returning account a reward nobody else could earn.
    ownedCosmetics: listCosmetics().filter(isStarterCosmetic).map((cosmetic) => cosmetic.id),
    ownedGadgets: freeGadgetIds(),
    season: { ...(raw.season as Record<string, unknown>), premiumOwned: true },
  }),
};

export function migrateProfile(input: unknown, playerId: string, name = 'Roo'): PlayerProfile {
  const fallback = createProfile(playerId, name);
  if (!input || typeof input !== 'object') return fallback;

  let raw = { ...(input as Record<string, unknown>) };
  let version = typeof raw.version === 'number' ? raw.version : 0;
  while (version < SAVE_VERSION) {
    const migration = MIGRATIONS[version];
    if (!migration) break;
    raw = migration(raw);
    version = typeof raw.version === 'number' ? raw.version : version + 1;
  }

  const profile: PlayerProfile = {
    ...fallback,
    ...(raw as Partial<PlayerProfile>),
    version: SAVE_VERSION,
    playerId,
    stats: { ...emptyStats(), ...(raw.stats as PlayerProfile['stats']) },
    equipped: {
      animalId: (raw.equipped as PlayerProfile['equipped'])?.animalId ?? 'kangaroo',
      cosmetics: (raw.equipped as PlayerProfile['equipped'])?.cosmetics ?? {},
      gadgets: (raw.equipped as PlayerProfile['equipped'])?.gadgets ?? {},
    },
    daily: { ...fallback.daily, ...(raw.daily as PlayerProfile['daily']) },
    season: { ...fallback.season, ...(raw.season as PlayerProfile['season']) },
    achievements: (raw.achievements as PlayerProfile['achievements']) ?? {},
    ownedAnimals: uniqueStrings(raw.ownedAnimals, ['kangaroo']),
    ownedCosmetics: uniqueStrings(raw.ownedCosmetics, []),
    ownedGadgets: uniqueStrings(raw.ownedGadgets, freeGadgetIds()),
    purchases: Array.isArray(raw.purchases) ? (raw.purchases as PlayerProfile['purchases']) : [],
    // Absent before the shop.
    passes: uniqueStrings(raw.passes, []).filter((id) => getPass(id) !== undefined),
    mutedPlayerIds: uniqueStrings(raw.mutedPlayerIds, []),
    blockedPlayerIds: uniqueStrings(raw.blockedPlayerIds, []),
    // Absent on every save written before friends existed; filled rather than migrated, because
    // an empty list is the correct value for all of them and needs no version bump.
    friendIds: uniqueStrings(raw.friendIds, []),
    friendRequestsIn: uniqueStrings(raw.friendRequestsIn, []),
    friendRequestsOut: uniqueStrings(raw.friendRequestsOut, []),
    // Absent before easter eggs; an empty list is right for every older save.
    secretsFound: uniqueStrings(raw.secretsFound, []),
    crates: crateState(raw.crates),
    events: eventRecords(raw.events),
  };

  profile.coins = safeNumber(profile.coins, 0);
  profile.opals = Math.max(0, Math.floor(safeNumber(raw.opals, START_OPALS)));
  profile.xp = safeNumber(profile.xp, 0);
  profile.level = levelForXp(profile.xp);
  // The list is the record; the stat is only its length, so a hand-edited stat cannot unlock anything.
  profile.stats.secretsFound = profile.secretsFound.length;
  // Re-granted on every load rather than only on migration: content added after this save was
  // written is free too, and a player should not have to wait for a migration bump to see it.
  for (const animal of listAnimals()) if (!profile.ownedAnimals.includes(animal.id)) profile.ownedAnimals.push(animal.id);
  for (const item of listCosmetics()) if (isStarterCosmetic(item) && !profile.ownedCosmetics.includes(item.id)) profile.ownedCosmetics.push(item.id);
  for (const id of freeGadgetIds()) if (!profile.ownedGadgets.includes(id)) profile.ownedGadgets.push(id);
  // What a pass gives can grow after it was bought.
  for (const pass of profile.passes) for (const id of getPass(pass)!.gives()) if (!profile.ownedCosmetics.includes(id)) profile.ownedCosmetics.push(id);
  // An animal the game no longer has is owned by nobody: a player wearing one was a stand-in body.
  profile.ownedAnimals = profile.ownedAnimals.filter((id) => getAnimal(id) !== undefined);
  if (!profile.ownedAnimals.includes(profile.equipped.animalId)) profile.equipped.animalId = 'kangaroo';
  // A moderator's coat is worn by leave of the server's list and is never anybody's; a cosmetic the game
  // no longer has is nobody's either, and neither is left on.
  profile.ownedCosmetics = profile.ownedCosmetics.filter((id) => (getCosmetic(id)?.unlock ?? 'moderator') !== 'moderator');
  for (const slot of COSMETIC_SLOTS) {
    const id = profile.equipped.cosmetics[slot];
    if (id && !getCosmetic(id)) delete profile.equipped.cosmetics[slot];
  }
  // Content removed from the catalog since this save was written would otherwise sit in the
  // inventory forever, silently occupying a slot the player cannot fill.
  profile.ownedGadgets = profile.ownedGadgets.filter((id) => getGadget(id) !== undefined);
  return profile;
}

/** Absent on every save written before crates; a count that is not one is none. */
function crateState(value: unknown): PlayerProfile['crates'] {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const count = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  return { unopened: count(raw.unopened), rounds: count(raw.rounds), opened: count(raw.opened), dry: count(raw.dry) };
}

/**
 * Event progress from an untrusted save: only records with a numeric end, a numeric baseline and a
 * list of paid challenge ids survive. A corrupt record is dropped rather than repaired — the next round rejoins
 * the event with a fresh baseline, which is the same as never having played it.
 */
function eventRecords(value: unknown): PlayerProfile['events'] {
  const out: PlayerProfile['events'] = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (id === '__proto__' || id === 'constructor' || id === 'prototype') continue;
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as { endsAt?: unknown; baseline?: unknown; done?: unknown };
    if (typeof record.endsAt !== 'number' || !Number.isFinite(record.endsAt)) continue;
    if (!record.baseline || typeof record.baseline !== 'object') continue;
    const baseline: Record<string, number> = {};
    for (const [metric, n] of Object.entries(record.baseline as Record<string, unknown>)) {
      if (typeof n === 'number' && Number.isFinite(n) && metric in emptyStats()) baseline[metric] = n;
    }
    out[id] = { endsAt: record.endsAt, baseline, done: uniqueStrings(record.done, []) };
  }
  return out;
}

function uniqueStrings(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return [...fallback];
  return [...new Set(value.filter((v): v is string => typeof v === 'string'))];
}

function safeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function serializeProfile(profile: PlayerProfile): string {
  return JSON.stringify(profile);
}

export function parseProfile(json: string, playerId: string): PlayerProfile {
  try {
    return migrateProfile(JSON.parse(json), playerId);
  } catch {
    return createProfile(playerId, 'Roo');
  }
}

/** Storage abstraction: memory in tests, files on the server, IndexedDB/localStorage offline. */
export interface SaveStore {
  load(playerId: string): Promise<PlayerProfile | null>;
  save(profile: PlayerProfile): Promise<void>;
  delete?(playerId: string): Promise<void>;
}

export class MemorySaveStore implements SaveStore {
  private map = new Map<string, string>();

  async load(playerId: string): Promise<PlayerProfile | null> {
    const raw = this.map.get(playerId);
    return raw ? parseProfile(raw, playerId) : null;
  }

  async save(profile: PlayerProfile): Promise<void> {
    this.map.set(profile.playerId, serializeProfile(profile));
  }

  async delete(playerId: string): Promise<void> {
    this.map.delete(playerId);
  }

  get size(): number {
    return this.map.size;
  }
}
