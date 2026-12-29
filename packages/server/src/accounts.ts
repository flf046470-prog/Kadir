import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PlayerProfile, SaveStore } from '@kc/core';
import { createProfile, sanitizeName } from '@kc/core';

/** How long a profile handed out is the one the next to ask is given, too. */
const HELD_MS = 60_000;
const RETRY_MS = 5_000;

/**
 * Minimal account service.
 *
 * A session token is `playerId.expiry.signature`. It is not an identity provider — it exists so
 * that the *server* decides which profile a socket may touch, and so a client can never claim
 * someone else's inventory by sending a different id. Swapping in a real IdP later means
 * replacing `verifyToken` only.
 */
export class AccountService {
  /** Erased while this server has been up. A room or a request still holding the profile must not write it back. */
  private readonly erased = new Set<string>();

  constructor(
    private readonly store: SaveStore,
    private readonly secret: string,
    private readonly ttlMs = 365 * 24 * 3600 * 1000,
  ) {}

  /**
   * The profiles handed out in the last minute, by id. Two requests at once, or a request and a room being
   * joined, each used to load a copy and save it over the other's: opals bought while "Play" was being
   * pressed were saved, and then written over by a copy from before them.
   */
  private readonly held = new Map<string, { profile: PlayerProfile; until: number }>();
  private readonly loading = new Map<string, Promise<PlayerProfile | null>>();

  private hold(profile: PlayerProfile, now = Date.now()): void {
    if (this.held.size > 500) for (const [id, h] of this.held) if (h.until < now) this.held.delete(id);
    this.held.set(profile.playerId, { profile, until: now + HELD_MS });
  }

  private load(playerId: string): Promise<PlayerProfile | null> {
    const held = this.held.get(playerId);
    if (held && held.until > Date.now()) return Promise.resolve(held.profile);
    const already = this.loading.get(playerId);
    if (already) return already;
    const loading = this.store
      .load(playerId)
      .then((profile) => {
        if (profile) this.hold(profile);
        return profile;
      })
      .finally(() => this.loading.delete(playerId));
    this.loading.set(playerId, loading);
    return loading;
  }

  /**
   * A new token for a session past the first tenth of its life, or null. The token is all a guest has to say
   * who they are: one that ran out took the name, the coins and everything bought with it, and it ran out
   * thirty days after the account was made however often they played.
   */
  renew(token: string, now = Date.now()): string | null {
    const playerId = this.verifyToken(token, now);
    if (!playerId) return null;
    const left = Number(token.split('.')[1]) - now;
    return left < this.ttlMs * 0.9 ? this.issueToken(playerId, now) : null;
  }

  issueToken(playerId: string, now = Date.now()): string {
    const expiry = now + this.ttlMs;
    const payload = `${playerId}.${expiry}`;
    return `${payload}.${this.sign(payload)}`;
  }

  verifyToken(token: string, now = Date.now()): string | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [playerId, expiryRaw, signature] = parts as [string, string, string];
    const expiry = Number.parseInt(expiryRaw, 10);
    if (!Number.isFinite(expiry) || expiry < now) return null;
    const expected = this.sign(`${playerId}.${expiryRaw}`);
    if (!safeEqual(expected, signature)) return null;
    if (this.erased.has(playerId)) return null;
    return playerId;
  }

  /** Create a fresh guest account. Guests are real profiles; nothing is lost if they upgrade. */
  async createGuest(name: string): Promise<{ playerId: string; token: string; profile: PlayerProfile }> {
    const playerId = `g_${randomBytes(9).toString('base64url')}`;
    const profile = createProfile(playerId, sanitizeName(name));
    await this.store.save(profile);
    return { playerId, token: this.issueToken(playerId), profile };
  }

  async loadOrCreate(playerId: string, name = 'Roo'): Promise<PlayerProfile> {
    const existing = await this.load(playerId);
    if (existing) return existing;
    const made = this.held.get(playerId);
    if (made) return made.profile; // by whoever else was waiting for the same answer
    const profile = createProfile(playerId, sanitizeName(name));
    this.hold(profile);
    await this.store.save(profile);
    return profile;
  }

  /** An existing account, or null. Unlike `loadOrCreate`, naming an id nobody owns creates nothing. */
  find(playerId: string): Promise<PlayerProfile | null> {
    return this.load(playerId);
  }

  async save(profile: PlayerProfile): Promise<void> {
    if (this.erased.has(profile.playerId)) return;
    this.hold(profile);
    await this.store.save(profile);
  }

  /**
   * Save without waiting, for a room: a round does not stop for a database, and a write that failed is tried
   * again until it is in. Unheard, the refusal ended the process and every room in it.
   */
  saveSoon(profile: PlayerProfile): void {
    this.unsaved.set(profile.playerId, profile);
    void this.flush();
  }

  private readonly unsaved = new Map<string, PlayerProfile>();
  private flushing: Promise<void> | null = null;
  private again: ReturnType<typeof setTimeout> | null = null;

  /** Everything `saveSoon` was given. Resolves when it is written, or has been tried. */
  flush(): Promise<void> {
    this.flushing ??= this.writeAll().finally(() => {
      this.flushing = null;
      if (this.unsaved.size === 0 || this.again) return;
      this.again = setTimeout(() => {
        this.again = null;
        void this.flush();
      }, RETRY_MS);
      this.again.unref?.();
    });
    return this.flushing;
  }

  private async writeAll(): Promise<void> {
    const failed = new Map<string, PlayerProfile>();
    while (this.unsaved.size > 0) {
      const batch = [...this.unsaved.values()];
      this.unsaved.clear();
      await Promise.all(
        batch.map((profile) =>
          this.save(profile).catch((error: unknown) => {
            failed.set(profile.playerId, profile);
            console.warn(`[accounts] could not save ${profile.playerId}, trying again:`, (error as Error).message);
          }),
        ),
      );
    }
    for (const [id, profile] of failed) this.unsaved.set(id, profile);
  }

  /** From here on nothing is saved under this id and its sessions are no good. */
  close(playerId: string): void {
    this.erased.add(playerId);
    this.held.delete(playerId);
    this.unsaved.delete(playerId);
  }

  /** It could not be erased after all, and is theirs as before. */
  reopen(playerId: string): void {
    this.erased.delete(playerId);
  }

  /**
   * Erase an account. A ban or a mute still running is kept, with nothing else about the player:
   * erasing would otherwise be how it is lifted.
   */
  async erase(profile: PlayerProfile, now = Date.now()): Promise<void> {
    this.close(profile.playerId);
    if (!this.store.delete) throw new Error('this store cannot delete an account');
    const { playerId, banUntil = 0, muteUntil = 0, sanctionReason } = profile;
    if (Math.max(banUntil, muteUntil) <= now) return this.store.delete(playerId);
    await this.store.save({ ...createProfile(playerId, 'Roo'), banUntil, muteUntil, ...(sanctionReason ? { sanctionReason } : {}) });
  }

  private sign(payload: string): string {
    return createHmac('sha256', this.secret).update(payload).digest('base64url');
  }
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
