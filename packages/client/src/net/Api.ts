import { listAnimals, listCosmetics, listLevels, listModes, listStoreItems } from '@kc/core';
import type { AchievementDef, AnimalDef, CosmeticDef, CrateDraw, CrateState, EventProgress, GameModeDef, PlayerProfile, Rank, Reward, SeasonDef, Selling, StoreItem } from '@kc/core';
import type { SocialActionResult, SocialView } from '@kc/net';

export interface ProfileBundle {
  profile: PlayerProfile;
  daily: { index: number; reward: { kind: string; amount?: number; contentId?: string }; claimable: boolean }[];
  /**
   * Season progress, exactly as `getSeasonProgress` returns it.
   *
   * `season` carries the whole definition including the reward track, so the pass screen reads the
   * track from here rather than from the content bundle: which rewards exist is part of the same
   * answer as which of them this player has already claimed, and splitting the two across two
   * fetches is how a screen ends up showing a track with the wrong ticks on it.
   *
   * `claimable` was `unknown[]`, which typechecked and told the UI nothing — a list whose length
   * was the only thing anyone could read off it.
   */
  season: {
    season?: SeasonDef;
    level: number;
    xp: number;
    xpIntoLevel: number;
    xpPerLevel: number;
    premiumOwned: boolean;
    claimable: { level: number; track: 'free' | 'premium'; reward: Reward }[];
  };
  /** What this account is to the server: the wardrobe shows a moderator their coats, and the founder theirs. */
  rank?: Rank;
  /** A fresh token for a session that has been going a while: the old one runs out. */
  token?: string;
  /** What was paid for earlier and has only now arrived. */
  recovered?: string[];
  /** The stores whose receipts the server can check: empty where opals cannot be bought. */
  payments?: string[];
  /** The game is sold on this server; `profile.fullGame` is whether this player has it. */
  selling?: Selling;
  achievements: { def: AchievementDef; value: number; done: boolean }[];
  /**
   * The running events (or the next one), with this player's progress — `eventProgress` on the
   * server. Optional because a server older than the challenges screen does not send it.
   */
  events?: EventProgress[];
}

export interface ContentBundle {
  animals: AnimalDef[];
  cosmetics: CosmeticDef[];
  store: StoreItem[];
  modes: GameModeDef[];
  /**
   * The maps, without their geometry.
   *
   * Only id, name and description travel: a level is generated from a seed on both sides, so the
   * catalogue's job here is to let a menu name the places, not to describe them.
   */
  levels: { id: string; name: string; description: string }[];
}

/**
 * The catalogue the client can serve itself, with no server involved.
 *
 * Every launch catalogue — animals, cosmetics, store, modes — registers itself when its module
 * is imported, so a browser running this build already holds all of it. `/api/content` exists so
 * the catalogue can be updated without shipping a new client, not because the client would
 * otherwise be empty.
 *
 * That distinction was lost at the call site: when the fetch failed the menus were simply never
 * given anything, and Game modes and Customise rendered as a title and a Back button. A player
 * with no connection saw a game that looked broken rather than one that looked offline.
 */
export function localContent(): ContentBundle {
  return {
    animals: listAnimals(),
    cosmetics: listCosmetics(),
    store: listStoreItems(),
    modes: listModes(),
    levels: listLevels().map((l) => ({ id: l.id, name: l.name, description: l.description })),
  };
}

export interface LeaderboardEntry {
  playerId: string;
  name: string;
  animalId: string;
  ticks: number;
}

/**
 * HTTP client for everything transactional: identity, profile, purchases, dailies, leaderboards.
 * Kept separate from the game socket because these operations must be authenticated per request
 * and are safe to retry — unlike gameplay intents, which are fire-and-forget.
 */
export class Api {
  private token: string | null = null;

  constructor(private readonly baseUrl = '') {}

  setToken(token: string | null): void {
    this.token = token;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/json');
    if (this.token) headers.set('authorization', `Bearer ${this.token}`);

    const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const text = await response.text();
    const body = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string });
    if (!response.ok) {
      throw new ApiError(body.error ?? `${response.status}`, response.status, body);
    }
    return body;
  }

  createGuest(name: string): Promise<{ playerId: string; token: string; profile: PlayerProfile }> {
    return this.request('/api/guest', { method: 'POST', body: JSON.stringify({ name }) });
  }

  /** Called with a session's new token, which is to be kept in place of the old one. */
  onToken: ((token: string) => void) | null = null;

  async getProfile(): Promise<ProfileBundle> {
    const bundle = await this.request<ProfileBundle>('/api/profile');
    if (bundle.token) {
      this.token = bundle.token;
      this.onToken?.(bundle.token);
    }
    return bundle;
  }

  setName(name: string): Promise<{ profile: PlayerProfile }> {
    return this.request('/api/profile/name', { method: 'POST', body: JSON.stringify({ name }) });
  }

  /** Erase this account on the server. There is no way back. */
  deleteAccount(): Promise<{ deleted: boolean }> {
    return this.request('/api/profile/delete', { method: 'POST', body: JSON.stringify({ confirm: 'delete' }) });
  }

  /** Mix a coat (`#rrggbb`) and put it on. */
  setColour(colour: string): Promise<{ equipped: PlayerProfile['equipped'] }> {
    return this.request('/api/profile/colour', { method: 'POST', body: JSON.stringify({ colour }) });
  }

  getContent(): Promise<ContentBundle> {
    return this.request('/api/content');
  }

  equipCosmetic(slot: string, cosmeticId: string | null): Promise<{ equipped: PlayerProfile['equipped'] }> {
    return this.request('/api/equip', { method: 'POST', body: JSON.stringify({ slot, cosmeticId }) });
  }

  purchase(itemId: string, receipt: string): Promise<{ granted: string[]; coins: number }> {
    return this.request('/api/purchase', { method: 'POST', body: JSON.stringify({ itemId, receipt }) });
  }

  purchaseWithCoins(itemId: string): Promise<{ granted: string[]; coins: number }> {
    return this.request('/api/purchase/coins', { method: 'POST', body: JSON.stringify({ itemId }) });
  }

  purchaseWithOpals(itemId: string): Promise<{ granted: string[]; opals: number }> {
    return this.request('/api/purchase/opals', { method: 'POST', body: JSON.stringify({ itemId }) });
  }

  buyCrate(): Promise<{ crates: CrateState; coins: number }> {
    return this.request('/api/crates/buy', { method: 'POST' });
  }

  openCrate(): Promise<{ draw: CrateDraw; crates: CrateState; coins: number }> {
    return this.request('/api/crates/open', { method: 'POST' });
  }

  claimDaily(): Promise<{ claim: { ok: boolean; streak: number; reward?: { kind: string; amount?: number }; opals?: number }; coins: number }> {
    return this.request('/api/daily/claim', { method: 'POST' });
  }

  claimSeason(): Promise<{ claimed: { claimed: unknown[] } }> {
    return this.request('/api/season/claim', { method: 'POST' });
  }

  leaderboard(levelId: string): Promise<{ entries: LeaderboardEntry[] }> {
    return this.request(`/api/leaderboard/${encodeURIComponent(levelId)}`);
  }

  rooms(): Promise<{ rooms: { code: string; modeId: string; players: number; max: number }[] }> {
    return this.request('/api/rooms');
  }

  social(): Promise<SocialView> {
    return this.request('/api/social');
  }

  /**
   * A friend or party action. A refusal (409) still carries the server's message and the state
   * afterwards, so it is returned rather than thrown: "your request is still waiting" is an answer,
   * not a failure.
   */
  async socialAction(action: SocialActionPath, body: { playerId?: string; partyId?: string } = {}): Promise<SocialActionResult> {
    try {
      return await this.request<SocialActionResult>(`/api/${action}`, { method: 'POST', body: JSON.stringify(body) });
    } catch (error) {
      if (error instanceof ApiError && error.body && typeof error.body === 'object' && 'view' in error.body) {
        return error.body as SocialActionResult;
      }
      throw error;
    }
  }
}

export type SocialActionPath =
  | 'friends/request'
  | 'friends/accept'
  | 'friends/remove'
  | 'party/invite'
  | 'party/accept'
  | 'party/decline'
  | 'party/leave'
  | 'party/kick';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The parsed response body, for endpoints whose refusals still say something useful. */
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
