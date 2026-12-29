import { PLAIN_RULES, Rand, isValidRoomCode, listModes, needsFullGame, sanitiseModeConfig, sanitiseRoomRules } from '@kc/core';
import type { LevelDef, ModeConfig, PlayerProfile, RoomRules } from '@kc/core';
import { buildLevel, defaultLevelId, listLevels } from '@kc/core';
import { NEW_PRIVATE_ROOM } from '@kc/net';
import type { AccountService } from './accounts.js';
import type { Leaderboard } from './leaderboard.js';
import { Room } from './room.js';
import { iceServersFor } from './ice.js';
import { ModerationService } from './moderation.js';
import { SocialService } from './social.js';
import type { ServerConfig } from './config.js';

export interface MatchmakeRequest {
  modeId?: string;
  roomCode?: string;
  createPrivate?: boolean;
  /**
   * House rules for a player-authored variant. Only honoured with `createPrivate`: a custom mode
   * in a public room would drop strangers into a match whose rules they never agreed to, and it
   * would break the "join the fullest room running this mode" assumption matchmaking is built on.
   */
  modeConfig?: unknown;
  /** Bots, gravity and speed for a room of friends (`RoomRules`). Only honoured with `createPrivate`, for the same reason. */
  roomRules?: unknown;
  /** Whether whoever asks has the whole game. Asked only where it is sold, and never of somebody joining a room by its code. */
  fullGame?: boolean;
  /** Who is asking — so a player kicked from a room is kept out of it for a few minutes. */
  playerId?: string;
  /**
   * A map by name. Honoured for a room being created; ignored when joining an existing one, which
   * is already playing whatever it is playing.
   */
  levelId?: string;
  /**
   * How many players must fit, counting the one asking. A party leader asks for the whole party,
   * so quick play does not put them in the one room with a single free slot and leave the rest of
   * the party to bounce off it as they follow.
   */
  seats?: number;
}

export type MatchmakeError = 'not-found' | 'full' | 'bad-code' | 'no-capacity' | 'unknown-mode' | 'kicked' | 'full-game';

export interface MatchmakeResult {
  room?: Room;
  error?: MatchmakeError;
}

/**
 * Room lifecycle and matchmaking.
 *
 * One shared tick loop drives every room: a single 60 Hz timer with accumulator-based catch-up
 * is far cheaper than one timer per room, and it keeps all rooms on the same clock, which makes
 * server-side timing bugs reproducible.
 */
export class RoomManager {
  private rooms = new Map<string, Room>();
  readonly moderation: ModerationService;
  readonly social: SocialService;
  /** Which room each connected player is in. Friends lists ask this once per friend per poll. */
  private where = new Map<string, Room>();
  private lastSweepAt = 0;
  private rand = new Rand(Date.now() >>> 0);
  private timer: NodeJS.Timeout | null = null;
  private warming: NodeJS.Timeout | null = null;
  private accumulator = 0;
  private lastTickAt = 0;
  /**
   * One built level per id, shared by every room playing it.
   *
   * Rooms never mutate their level — it is the immutable input the simulation reads — so building
   * each map once and handing the same object out is both correct and what the server already did
   * when there was only one map to build.
   */
  private levels = new Map<string, LevelDef>();
  /** Which map the next public room gets, so both maps actually get played. */
  private nextLevelIndex = 0;

  constructor(
    private readonly config: ServerConfig,
    private readonly accounts: AccountService,
    private readonly leaderboard: Leaderboard,
  ) {
    this.moderation = new ModerationService(config.moderators, accounts, config.owners);
    this.moderation.attach({
      find: (playerId) => {
        const room = this.roomOf(playerId);
        const name = room?.playerName(playerId);
        return room && name ? { name, roomCode: room.code, roomSize: room.playerCount } : null;
      },
      send: (playerId, message) => this.roomOf(playerId)?.sendTo(playerId, message),
      disconnect: (playerId, code, reason) => this.roomOf(playerId)?.disconnect(playerId, code, reason),
      silenceVoice: (playerId) => this.roomOf(playerId)?.silenceVoice(playerId),
      liveProfile: (playerId) => this.liveProfile(playerId),
      partyOf: (playerId) => this.social.partyIdOf(playerId),
      strike: (playerId) => this.roomOf(playerId)?.strike(playerId),
      redress: (playerId) => this.roomOf(playerId)?.redress(playerId),
    });
    this.social = new SocialService(accounts);
    this.social.attach({
      liveProfile: (playerId) => this.liveProfile(playerId),
      roomOf: (playerId) => {
        const room = this.roomOf(playerId);
        return room
          ? { code: room.code, modeId: room.currentModeId, players: room.playerCount, max: room.capacity, isPrivate: room.isPrivate }
          : null;
      },
    });
  }

  /**
   * Build the maps nobody has asked for yet, one at a time with a breath between them.
   *
   * After the server is listening, not before. They are nearly all of what starting costs (0.9 of 1.0
   * CPU-seconds), which on the 0.15 of a core a free host gives was 16 of the 23 seconds somebody
   * waited for a sleeping server to answer at all; the page can be on its way meanwhile. The first join
   * still finds its map built, and one that throws still takes the server down while it is starting
   * rather than under a player.
   */
  warmUp(pauseMs = 1500): void {
    const next = listLevels().find((entry) => !this.levels.has(entry.id));
    if (!next) return;
    this.warming = setTimeout(() => {
      this.levelFor(next.id);
      this.warmUp(pauseMs);
    }, pauseMs);
    this.warming.unref?.();
  }

  private levelFor(id: string): LevelDef {
    const existing = this.levels.get(id);
    if (existing) return existing;
    const built = buildLevel(id);
    this.levels.set(built.id, built);
    return built;
  }

  /**
   * Which map a new room plays.
   *
   * A private room may ask for one by name — that is the point of a private room. A public room
   * takes the next in rotation, because a map nobody is ever sent to is a map that does not exist:
   * with quick play always building the same world, the glacier would have shipped unreachable
   * unless a player knew to go and ask for it.
   */
  private pickLevelId(requested?: string): string {
    const all = listLevels();
    if (requested && all.some((entry) => entry.id === requested)) return requested;
    if (all.length === 0) return defaultLevelId();
    const entry = all[this.nextLevelIndex % all.length];
    this.nextLevelIndex = (this.nextLevelIndex + 1) % all.length;
    return entry?.id ?? defaultLevelId();
  }

  roomOf(playerId: string): Room | null {
    return this.where.get(playerId) ?? null;
  }

  /**
   * The profile object a connected player's room holds, or null when they are in no room.
   *
   * Anything that edits a profile must edit *this* object when there is one. The room saves it when
   * the player leaves, so a copy loaded from the store and saved separately is overwritten a moment
   * later — measured: an animal equipped from the in-match Customise screen was saved, then undone
   * when the player left the round.
   */
  liveProfile(playerId: string): PlayerProfile | null {
    return this.roomOf(playerId)?.playerProfile(playerId) ?? null;
  }

  /** Erase an account and everything kept under it. What is left, and why, is in `public/privacy.html`. */
  async eraseAccount(profile: PlayerProfile): Promise<void> {
    const { playerId } = profile;
    // Closed first: leaving a room saves the profile, and would put back what is about to go.
    this.accounts.close(playerId);
    this.roomOf(playerId)?.disconnect(playerId, 4012, 'account deleted');
    try {
      await this.social.forget(profile);
      await this.leaderboard.remove(playerId);
      await this.accounts.erase(profile);
    } catch (error) {
      // Left closed, whoever asked could not ask again.
      this.accounts.reopen(playerId);
      throw error;
    }
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  list(): { code: string; modeId: string; players: number; max: number; isPrivate: boolean; rules?: string }[] {
    return [...this.rooms.values()].map((room) => ({
      code: room.code,
      modeId: room.currentModeId,
      players: room.playerCount,
      max: room.maxPlayers,
      isPrivate: room.isPrivate,
      ...(room.houseRules ? { rules: room.houseRules } : {}),
    }));
  }

  matchmake(request: MatchmakeRequest): MatchmakeResult {
    // "Create me a private room" arrives in the same field as "join this room code", because on
    // the wire there is only one field. Resolve that here rather than at each caller: the one
    // caller that tried to resolve it itself set `createPrivate` correctly and *also* forwarded
    // the sentinel as a code, so every attempt to create a private room was validated as a room
    // code and refused with `bad-code`.
    const wantsNewPrivate = request.roomCode === NEW_PRIVATE_ROOM;
    if (request.roomCode && !wantsNewPrivate) {
      const code = request.roomCode.toUpperCase();
      if (!isValidRoomCode(code)) return { error: 'bad-code' };
      const room = this.rooms.get(code);
      if (!room) return { error: 'not-found' };
      if (request.playerId && this.moderation.isKickedFrom(code, request.playerId)) return { error: 'kicked' };
      if (room.isFull) return { error: 'full' };
      // A friend's room is open to somebody without the game, unless the game is not played at all without it.
      if (this.config.selling === 'all' && !request.fullGame) return { error: 'full-game' };
      return { room };
    }

    // The sentinel is sufficient by itself. Requiring a caller to *also* set `createPrivate` is
    // what let the two drift apart in the first place, and a caller that says which room it wants
    // should not have to say it twice.
    const createPrivate = request.createPrivate === true || wantsNewPrivate;

    const modeId = request.modeId ?? 'kangaroo-chase';
    if (!listModes().some((m) => m.id === modeId)) return { error: 'unknown-mode' };

    // Sanitised here rather than at the HTTP edge, so every path into a room goes through it.
    const modeConfig =
      createPrivate && request.modeConfig !== undefined ? sanitiseModeConfig(request.modeConfig) : undefined;

    // A house rule names its own mode, and it is that one that is played.
    const selling = this.config.selling ?? 'no';
    if (!request.fullGame && [modeId, modeConfig?.base ?? modeId].some((id) => needsFullGame(selling, id, request.levelId))) return { error: 'full-game' };

    if (!createPrivate) {
      // Prefer the fullest room that still has space: players want a busy lobby, not an empty one.
      let best: Room | null = null;
      for (const room of this.rooms.values()) {
        if (room.isPrivate || !room.hasRoomFor(request.seats ?? 1) || room.currentModeId !== modeId) continue;
        if (request.levelId && room.currentLevelId !== request.levelId) continue;
        if (request.playerId && this.moderation.isKickedFrom(room.code, request.playerId)) continue;
        if (!best || room.playerCount > best.playerCount) best = room;
      }
      if (best) return { room: best };
    }

    if (this.rooms.size >= this.config.maxRooms) return { error: 'no-capacity' };
    return { room: this.createRoom(modeId, createPrivate, modeConfig, request.levelId, createPrivate ? sanitiseRoomRules(request.roomRules) : PLAIN_RULES) };
  }

  createRoom(modeId: string, isPrivate: boolean, modeConfig?: ModeConfig, levelId?: string, rules: RoomRules = PLAIN_RULES): Room {
    let code = Room.newCode(this.rand);
    let guard = 0;
    while (this.rooms.has(code) && guard++ < 50) code = Room.newCode(this.rand);

    const room = new Room({
      code,
      modeId,
      isPrivate,
      maxPlayers: this.config.maxPlayersPerRoom,
      // Friends who took a room of their own asked for each other, unless they asked for bots as well.
      botFill: isPrivate && rules.bots === 'off' ? 0 : this.config.botFill,
      rules,
      selling: this.config.selling,
      snapshotIntervalTicks: Math.max(1, Math.round(this.config.tickRate / this.config.snapshotRate)),
      accounts: this.accounts,
      leaderboard: this.leaderboard,
      level: this.levelFor(this.pickLevelId(levelId)),
      seed: this.rand.int(0, 2 ** 30),
      ...(modeConfig ? { modeConfig } : {}),
      iceServersFor: (playerId) => iceServersFor(this.config.ice, playerId),
      moderation: this.moderation,
      hooks: {
        joined: (playerId, joinedRoom, profile) => {
          this.where.set(playerId, joinedRoom);
          this.social.remember(profile);
          this.social.enteredRoom(playerId, joinedRoom.code);
        },
        left: (playerId, leftRoom) => {
          if (this.where.get(playerId) === leftRoom) this.where.delete(playerId);
          this.social.leftRoom(playerId, leftRoom.code);
        },
        blocked: (playerId, targetId) => {
          this.social.blocked(playerId, targetId).catch((error: unknown) => {
            console.error(`social: block follow-up failed: ${String((error as Error)?.message ?? error)}`);
          });
        },
      },
    });
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  start(): void {
    if (this.timer) return;
    const stepMs = 1000 / this.config.tickRate;
    this.lastTickAt = Date.now();
    this.timer = setInterval(() => this.update(Date.now(), stepMs), stepMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.warming) clearTimeout(this.warming);
    this.warming = null;
  }

  /** Every player in every room, before the process goes. */
  saveAll(): void {
    for (const room of this.rooms.values()) room.saveAll();
  }

  /** Exposed so tests can drive the loop deterministically. */
  update(now: number, stepMs: number): void {
    const elapsed = now - this.lastTickAt;
    this.lastTickAt = now;
    this.accumulator += elapsed;
    // Cap catch-up: after a long stall we drop time rather than spiral into a death loop.
    const maxSteps = 6;
    let steps = 0;
    while (this.accumulator >= stepMs && steps < maxSteps) {
      this.accumulator -= stepMs;
      steps++;
      for (const room of this.rooms.values()) room.tick(now);
    }
    if (steps === maxSteps) this.accumulator = 0;

    if (steps > 0) this.reap(now);
    if (now - this.lastSweepAt > 30_000) {
      this.lastSweepAt = now;
      this.social.sweep(now);
    }
  }

  private reap(now: number): void {
    for (const [code, room] of this.rooms) {
      if (room.playerCount === 0 && room.emptyForMs(now) > 60_000) {
        this.rooms.delete(code);
      }
    }
  }
}
