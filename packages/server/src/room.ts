import type { Selling } from '@kc/core';
import {
  Bot,
  Simulation,
  TICK_DT,
  botLook,
  botName,
  PLAIN_RULES,
  botLevelSkill,
  botSkill,
  movementFor,
  movesAsUsual,
  needsFullGame,
  buildJungleWorld,
  generateRoomCode,
  levelFingerprint,
  sanitizeName,
  Rand,
  hashString,
  computeMatchAward,
  countRoundForCrate,
  grantAward,
  applyMatchStats,
  recordSecret,
  evaluateAchievements,
  getModeDef,
  createModerationState,
  ChatGuard,
  describeModeConfig,
  explainRejection,
  MemorySanctionStore,
  ReportLimiter,
  getCosmetic,
  resolveEquippedEmote,
  resolveLoadout,
  verifiedCosmetics,
  enterActiveEvents,
  evaluateEvents,
  concealedFrom,
  showerStart,
  skyAt,
} from '@kc/core';
import type {
  InputIntent,
  LevelDef,
  MatchResult,
  ModerationState,
  ModeConfig,
  RoomRules,
  PlayerProfile,
  PlayerState,
  PlayerSnapshot,
  SanctionStore,
  SimEvent,
  SkyMoment,
  Snapshot,
} from '@kc/core';
import {
  FAR_SNAPSHOT_DIVISOR,
  NEAR_DISTANCE,
  PROTOCOL_VERSION,
  SlotTable,
  InputQueue,
  encodeSnapshot,
} from '@kc/net';
import type { IceServerConfig, LobbyPlayer, Platform, RosterEntry, RoundRewards, ServerMessage } from '@kc/net';
import type { AccountService } from './accounts.js';
import type { ModerationService } from './moderation.js';
import type { Leaderboard } from './leaderboard.js';

export interface ClientSocket {
  sendJson(message: ServerMessage): void;
  sendBinary(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export interface RoomClient {
  playerId: string;
  socket: ClientSocket;
  profile: PlayerProfile;
  platform: Platform;
  cosmetics: Record<string, string>;
  crossPlay: boolean;
  moderation: ModerationState;
  /** Last snapshot sent to this client — the delta baseline. WebSocket is ordered and reliable, so what we sent is what they have. */
  baseline: Snapshot | null;
  /** What this client has sent and the simulation has not used yet. */
  inputs: InputQueue;
  slot: number;
  lastIntentAt: number;
  messageBudget: number;
  votedMode: string | null;
  ready: boolean;
  /**
   * Opponents this client is not being sent, as of the last snapshot (`sim/concealment.ts`).
   * Empty except in a mode about hiding. Events about these players are withheld too: every hop
   * is a `jump` and a `land` with a position on it, so hiding the snapshot alone hid nothing.
   */
  concealed: Set<string>;
}

export interface RoomOptions {
  code: string;
  modeId: string;
  isPrivate: boolean;
  maxPlayers: number;
  snapshotIntervalTicks: number;
  accounts: AccountService;
  leaderboard: Leaderboard;
  /** Shared across rooms so a mute follows a player who rejoins somewhere else. */
  sanctions?: SanctionStore;
  level?: LevelDef;
  seed?: number;
  /** House rules for a private room. Sanitised by the caller before it gets here. */
  modeConfig?: ModeConfig;
  /** ICE servers for one player's voice chat, sent in their `welcome`. */
  iceServersFor?: (playerId: string) => IceServerConfig[];
  /** Server-wide moderation: shared sanctions, the report queue, who is a moderator. */
  moderation?: ModerationService;
  /** Told when players come and go and when one blocks another — the room manager's index and the party system listen. */
  hooks?: RoomHooks;
  /** How many kangaroos a round is made up to with bots when fewer people than that are here. 0, the default, is none. */
  botFill?: number;
  /** What a room of friends does differently. Sanitised by the caller. */
  rules?: RoomRules;
  /** The game is sold on this server: only whoever has it can take a room to a mode that is. */
  selling?: Selling;
}

/** A kangaroo the server plays while too few people are here. */
interface RoomBot {
  index: number;
  /** A new one every round: what it was chasing belongs to the round before. */
  brain: Bot;
  entry: RosterEntry;
}

/** How long somebody waits for people to turn up before bots take the empty places. */
export const BOT_WAIT_SECONDS = 5;

export interface RoomHooks {
  joined(playerId: string, room: Room, profile: PlayerProfile): void;
  left(playerId: string, room: Room): void;
  blocked?(playerId: string, targetId: string): void;
}

/**
 * One authoritative match.
 *
 * The room owns the only trustworthy copy of the world. Clients send intents; the room
 * simulates, decides every tag, punch and score, and broadcasts delta snapshots. Rewards are
 * computed here from the room's own `MatchResult` and written straight to the profile store —
 * a match result never travels up from a client.
 */
export class Room {
  readonly code: string;
  readonly isPrivate: boolean;
  readonly maxPlayers: number;
  readonly level: LevelDef;
  readonly clients = new Map<string, RoomClient>();

  private sim: Simulation;
  private slots = new SlotTable();
  private snapshotIntervalTicks: number;
  private accounts: AccountService;
  private leaderboard: Leaderboard;
  private readonly taken: InputIntent[] = [];
  private reports = new ReportLimiter();
  private chat = new ChatGuard();
  private sanctions: SanctionStore;
  private readonly iceServersFor: ((playerId: string) => IceServerConfig[]) | undefined;
  private readonly moderationService: ModerationService | undefined;
  private readonly hooks: RoomHooks | undefined;
  private resultsSent = false;
  /** Rounds played, from somewhere in the cycle, so that not every room opens on the same sky. */
  private round: number;
  private modeId: string;
  /** Non-null only in a room running player-authored house rules. */
  private modeConfig: ModeConfig | null;
  private emptySince: number | null = Date.now();
  private readonly bots = new Map<string, RoomBot>();
  private readonly botFill: number;
  private readonly rules: RoomRules;
  private readonly selling: Selling;
  /** Ticks this round has spent waiting for players with somebody here. */
  private waited = 0;

  constructor(options: RoomOptions) {
    this.code = options.code;
    this.round = hashString(options.code) % 5;
    this.botFill = options.botFill ?? 0;
    this.rules = options.rules ?? PLAIN_RULES;
    this.selling = options.selling ?? 'no';
    this.isPrivate = options.isPrivate;
    this.maxPlayers = options.maxPlayers;
    this.snapshotIntervalTicks = options.snapshotIntervalTicks;
    this.accounts = options.accounts;
    this.leaderboard = options.leaderboard;
    this.moderationService = options.moderation;
    this.hooks = options.hooks;
    // One store for the whole server when there is a moderation service: a store per room meant a
    // mute ended the moment its target walked into another room.
    this.sanctions = options.sanctions ?? options.moderation?.sanctions ?? new MemorySanctionStore();
    this.iceServersFor = options.iceServersFor;
    this.level = options.level ?? buildJungleWorld();
    this.modeId = options.modeId;
    this.modeConfig = options.modeConfig ?? null;
    this.sim = new Simulation({
      level: this.level,
      modeId: options.modeId,
      seed: options.seed,
      movement: movementFor(this.rules),
      ...(this.modeConfig ? { modeConfig: this.modeConfig } : {}),
    });
  }

  /** People. Bots are not counted: matchmaking, the friends list and the room list all ask who is here to play with. */
  get playerCount(): number {
    return this.clients.size;
  }

  get botCount(): number {
    return this.bots.size;
  }

  /**
   * The room's own cap and the mode's, whichever is lower. The mode's `maxPlayers` used to be
   * read only by the menu that prints "2-8 players", so a boxing ring built for eight filled to
   * the server's sixteen.
   */
  get isFull(): boolean {
    return !this.hasRoomFor(1);
  }

  /** The most players this room will hold: its own cap or its mode's, whichever is lower. */
  get capacity(): number {
    return Math.min(this.maxPlayers, this.sim.mode.def.maxPlayers);
  }

  /** Whether `seats` more players fit — a party leader's matchmaking asks for the whole party. */
  hasRoomFor(seats: number): boolean {
    return this.clients.size + Math.max(1, seats) <= this.capacity;
  }

  get currentLevelId(): string {
    return this.level.id;
  }

  get currentModeId(): string {
    return this.modeId;
  }

  /** A one-line summary of this room's house rules, or null when it runs a shipped mode. */
  get houseRules(): string | null {
    return this.modeConfig ? describeModeConfig(this.modeConfig) : null;
  }

  /** How long the room has been empty, in ms. Used by the manager to reap idle rooms. */
  emptyForMs(now = Date.now()): number {
    return this.emptySince === null ? 0 : now - this.emptySince;
  }

  join(socket: ClientSocket, profile: PlayerProfile, platform: Platform, cosmetics: Record<string, string>, crossPlay: boolean): RoomClient {
    // Whoever walks into an empty room starts a round, rather than the rest of one everybody left.
    if (this.clients.size === 0 && this.sim.mode.def.roundSeconds > 0 && this.sim.mode.state().phase !== 'waiting') this.newRound(this.modeId);
    const slot = this.slots.assign(profile.playerId);
    const client: RoomClient = {
      playerId: profile.playerId,
      socket,
      profile,
      platform,
      // Shown to everyone in the room, so only what this account owns: a season's cosmetics are
      // earned, and a client naming one it has not earned must not wear it.
      cosmetics: verifiedCosmetics(cosmetics, profile, this.moderationService?.rankOf(profile.playerId)),
      crossPlay,
      moderation: createModerationState(profile.mutedPlayerIds, profile.blockedPlayerIds),
      baseline: null,
      inputs: new InputQueue(),
      slot,
      lastIntentAt: Date.now(),
      messageBudget: 0,
      votedMode: null,
      ready: false,
      concealed: new Set(),
    };
    this.clients.set(profile.playerId, client);
    this.emptySince = null;
    // A bot keeps its place until the round is over, unless a person needs it.
    while (this.bots.size > 0 && this.clients.size + this.bots.size > this.capacity) this.dropBot([...this.bots.keys()].at(-1)!);

    this.sim.addPlayer({
      id: profile.playerId,
      name: sanitizeName(profile.name),
      animalId: profile.equipped.animalId,
      // Re-validated here rather than trusted from the profile: the loadout was saved at some
      // earlier moment, and a refund or a catalog change since then must not put a gadget the
      // player no longer owns into a live round.
      loadout: resolveLoadout(profile.equipped.gadgets, profile.ownedGadgets).applied,
      // Same treatment, same reason: a cosmetic decides which animation the emote button plays,
      // and a client that could name its own would be a client that grants itself items.
      equippedEmote: resolveEquippedEmote(profile.equipped.cosmetics, profile.ownedCosmetics, getCosmetic),
    });

    socket.sendJson({
      t: 'welcome',
      sky: this.sky,
      shower: this.shower,
      playerId: profile.playerId,
      roomCode: this.code,
      isPrivate: this.isPrivate,
      levelId: this.level.id,
      levelSeed: this.level.seed,
      levelFingerprint: levelFingerprint(this.level),
      ...(movesAsUsual(this.rules) ? {} : { roomRules: this.rules }),
      modeId: this.modeId,
      tickRate: 1 / TICK_DT,
      serverTick: this.sim.tick,
      slots: this.slots.entries(),
      players: [...[...this.clients.values()].map((c) => this.rosterEntry(c)), ...[...this.bots.values()].map((b) => b.entry)],
      ...(this.iceServersFor ? { iceServers: this.iceServersFor(profile.playerId) } : {}),
      ...(this.moderationService?.isModerator(profile.playerId) ? { isModerator: true } : {}),
      ...(this.moderationService?.isOwner(profile.playerId) ? { isOwner: true } : {}),
    });
    this.moderationService?.moderatorOnline(profile.playerId, true);
    this.hooks?.joined(profile.playerId, this, profile);

    this.broadcast({ t: 'joined', player: this.rosterEntry(client) }, profile.playerId);
    this.broadcastRoomState();
    return client;
  }

  /** A player changed what they wear while they are here: everybody in the room sees it now, not next time. */
  redress(playerId: string): void {
    const client = this.clients.get(playerId);
    if (!client) return;
    client.cosmetics = verifiedCosmetics(client.profile.equipped.cosmetics, client.profile, this.moderationService?.rankOf(playerId));
    const player = this.sim.players.get(playerId);
    if (player) player.name = sanitizeName(client.profile.name);
    this.broadcast({ t: 'joined', player: this.rosterEntry(client) }, playerId);
  }

  /** Everybody here, as they are now. */
  saveAll(): void {
    for (const client of this.clients.values()) this.accounts.saveSoon(client.profile);
  }

  leave(playerId: string): void {
    const client = this.clients.get(playerId);
    if (!client) return;
    this.accounts.saveSoon(client.profile);
    this.moderationService?.moderatorOnline(playerId, false);
    this.clients.delete(playerId);
    this.slots.release(playerId);
    this.chat.forget(playerId);
    this.sim.removePlayer(playerId);
    this.hooks?.left(playerId, this);
    this.broadcast({ t: 'left', playerId });
    if (this.clients.size === 0) {
      this.emptySince = Date.now();
      this.waited = 0;
      for (const id of this.bots.keys()) this.dropBot(id);
    }
    this.broadcastRoomState();
  }

  /** How many bots this round is short of. None for an empty room, or a mode that has no round to fill. */
  private get botsWanted(): number {
    if (this.clients.size === 0 || this.sim.mode.def.roundSeconds <= 0) return 0;
    return Math.max(0, Math.min(this.botFill, this.capacity) - this.clients.size);
  }

  /**
   * Make a round up with bots, or send home the ones people have come for.
   *
   * Only before a round starts: a round that is running keeps who it has (`join` makes the one
   * exception), and people get `BOT_WAIT_SECONDS` to turn up first. A person alone in a public room
   * was told "Waiting for players (1/2)" for as long as they cared to look at it.
   */
  private seatBots(ticks: number): void {
    if (this.botFill === 0 || this.clients.size === 0) return;
    const { phase } = this.sim.mode.state();
    if (phase === 'waiting') {
      this.waited += ticks;
      if (this.waited < BOT_WAIT_SECONDS / TICK_DT) return;
    } else if (phase !== 'countdown') return;

    const wanted = this.botsWanted;
    if (wanted === this.bots.size) return;
    for (const id of [...this.bots.keys()].slice(wanted)) this.dropBot(id);
    for (let index = 0; this.bots.size < wanted; index++) {
      const id = `bot:${index}`;
      if (this.bots.has(id)) continue;
      const entry: RosterEntry = {
        id,
        // Said in the name, which is all most of the game shows of anybody: nobody here is a person in disguise.
        name: `${botName(index)} (bot)`,
        animalId: 'kangaroo',
        cosmetics: botLook(index),
        platform: 'pc',
        slot: this.slots.assign(id),
        bot: true,
      };
      this.bots.set(id, this.seatBot(index, entry));
      this.broadcast({ t: 'joined', player: entry });
    }
    this.broadcastRoomState();
  }

  /** Put a bot into the round being played, with a head that knows nothing of the last one. */
  private seatBot(index: number, entry: RosterEntry): RoomBot {
    this.sim.addPlayer({ id: entry.id, name: entry.name });
    const seed = hashString(`${this.code}:${this.round}:${index}`);
    const { bots } = this.rules;
    const skill = bots === 'off' ? botSkill(index) : botLevelSkill(bots, index);
    return { index, entry, brain: new Bot(entry.id, { skill, seed, arms: true }) };
  }

  private dropBot(id: string): void {
    if (!this.bots.delete(id)) return;
    this.slots.release(id);
    if (this.sim.players.has(id)) this.sim.removePlayer(id);
    this.broadcast({ t: 'left', playerId: id });
  }

  handleIntent(playerId: string, data: Uint8Array, now = Date.now()): void {
    const client = this.clients.get(playerId);
    if (!client) return;
    try {
      client.inputs.push(data);
    } catch {
      return; // malformed frame: ignore rather than disconnect (mobile networks corrupt things)
    }
    client.lastIntentAt = now;
  }

  /**
   * Text chat.
   *
   * Every message passes the server's rate limit and filter — there is no client-side path that
   * skips them. A rejection is answered to the sender alone; the rest of the room sees nothing,
   * because "X's message was blocked" is still a message from X.
   */
  handleChat(playerId: string, text: string, channel: 'room' | 'team' = 'room'): void {
    const client = this.clients.get(playerId);
    if (!client) return;

    const sanction = this.sanctions.active(playerId, Date.now(), 'mute');
    if (sanction) {
      client.socket.sendJson({ t: 'chat-rejected', reason: 'muted', message: explainRejection('muted') });
      return;
    }

    const verdict = this.chat.check(playerId, text);
    if (!verdict.ok || !verdict.text) {
      const reason = verdict.reason ?? 'empty';
      client.socket.sendJson({ t: 'chat-rejected', reason, message: explainRejection(reason) });
      return;
    }

    const senderRole = this.sim.players.get(playerId)?.role;
    for (const other of this.clients.values()) {
      // Mute and block are the listener's decision and apply instantly, without a round trip.
      if (other.moderation.blocked.has(playerId) || other.moderation.muted.has(playerId)) continue;
      if (channel === 'team') {
        // Team chat reaches players on your side only. Sent by role because that *is* the team
        // in every mode here — chasers, survivors, humans — and a separate team id would be a
        // second source of truth for the same thing.
        const role = this.sim.players.get(other.playerId)?.role;
        if (role !== senderRole) continue;
      }
      other.socket.sendJson({
        t: 'chat',
        playerId,
        name: client.profile.name,
        text: verdict.text,
        channel,
      });
    }
  }

  handleVoiceSignal(fromId: string, targetId: string, payload: string, kind: 'offer' | 'answer' | 'ice' | 'leave'): void {
    const target = this.clients.get(targetId);
    const from = this.clients.get(fromId);
    if (!target || !from) return;
    // The server never inspects or stores voice data — it only introduces the two peers.
    if (target.moderation.blocked.has(fromId) || from.moderation.blocked.has(targetId)) return;
    // A muted player cannot place or answer a call: the offer, answer and candidates that would
    // carry their voice are not relayed. `leave` still is, so hanging up always works.
    if (kind !== 'leave' && this.sanctions.active(fromId, Date.now(), 'mute')) return;
    if (payload.length > 8000) return;
    target.socket.sendJson({ t: 'voice', fromId, payload, kind });
  }

  handleModeration(playerId: string, action: 'mute' | 'unmute' | 'block' | 'unblock', targetId: string): void {
    const client = this.clients.get(playerId);
    if (!client || targetId === playerId) return;
    const { moderation, profile } = client;
    switch (action) {
      case 'mute':
        moderation.muted.add(targetId);
        break;
      case 'unmute':
        moderation.muted.delete(targetId);
        break;
      case 'block':
        moderation.blocked.add(targetId);
        moderation.muted.add(targetId);
        break;
      case 'unblock':
        moderation.blocked.delete(targetId);
        moderation.muted.delete(targetId);
        break;
    }
    profile.mutedPlayerIds = [...moderation.muted];
    profile.blockedPlayerIds = [...moderation.blocked];
    this.accounts.saveSoon(profile);
    // A block also ends a friendship and a shared party; the social service owns both.
    if (action === 'block') this.hooks?.blocked?.(playerId, targetId);
  }

  handleReport(playerId: string, targetId: string, reason: string): boolean {
    if (!this.clients.has(targetId)) return false;
    if (targetId === playerId || !this.reports.allow(playerId)) return false;
    reportLog.push({ reporterId: playerId, targetId, reason, roomCode: this.code, at: Date.now() });
    if (reportLog.length > 5000) reportLog.shift();
    // Queued for moderators, pushed to any who are online, and counted towards an automatic mute.
    this.moderationService?.report(playerId, targetId, reason);
    return true;
  }

  hasPlayer(playerId: string): boolean {
    return this.clients.has(playerId);
  }

  playerName(playerId: string): string | null {
    return this.clients.get(playerId)?.profile.name ?? null;
  }

  playerProfile(playerId: string): PlayerProfile | null {
    return this.clients.get(playerId)?.profile ?? null;
  }

  sendTo(playerId: string, message: ServerMessage): void {
    this.clients.get(playerId)?.socket.sendJson(message);
  }

  /** Remove a player on a moderator's word: close their socket and take them out of the room. */
  disconnect(playerId: string, code: number, reason: string): void {
    const client = this.clients.get(playerId);
    if (!client) return;
    this.leave(playerId);
    client.socket.close(code, reason);
  }

  /**
   * End every voice call to and from a muted player, now. Refusing new signals is not enough on
   * its own: a call already connected is peer-to-peer and never touches the server again, so both
   * ends are told to hang up, exactly as if the other had.
   */
  strike(playerId: string): void {
    this.broadcast({ t: 'struck', playerId });
  }

  silenceVoice(playerId: string): void {
    if (!this.clients.has(playerId)) return;
    for (const other of this.clients.values()) {
      if (other.playerId === playerId) continue;
      other.socket.sendJson({ t: 'voice', fromId: playerId, payload: '', kind: 'leave' });
      this.clients.get(playerId)?.socket.sendJson({ t: 'voice', fromId: other.playerId, payload: '', kind: 'leave' });
    }
  }

  handleVote(playerId: string, modeId: string): void {
    const client = this.clients.get(playerId);
    if (!client || !getModeDef(modeId)) return;
    if (!client.profile.fullGame && needsFullGame(this.selling, modeId)) return;
    client.votedMode = modeId;
    this.broadcastRoomState();
  }

  handleReady(playerId: string, ready: boolean): void {
    const client = this.clients.get(playerId);
    if (!client || client.ready === ready) return;
    client.ready = ready;
    // Told to everyone, which is the entire point of a ready flag. Without this the value was
    // stored and never left the server, so pressing Ready changed nothing anybody could observe.
    this.broadcastRoomState();
  }

  /**
   * In-round purchase.
   *
   * The mode owns round cash, so the mode decides — the server only routes. A refused buy is
   * answered with the player's unchanged gear rather than an error, because the usual cause is a
   * double tap on a button whose cooldown the client has not seen yet.
   */
  handleShop(playerId: string, gadgetId: string): void {
    const client = this.clients.get(playerId);
    const player = this.sim.players.get(playerId);
    if (!client || !player) return;
    this.sim.purchase(playerId, gadgetId);
    this.sendGear(client);
  }

  private sendGear(client: RoomClient): void {
    const player = this.sim.players.get(client.playerId);
    if (!player) return;
    client.socket.sendJson({
      t: 'gear',
      cash: player.gadgets.cash,
      slots: [...player.gadgets.slots],
      selected: player.gadgets.selected,
      charges: { ...player.gadgets.charges },
      shop: this.sim.shopStock(),
    });
  }

  /** Advance the simulation by one tick and broadcast when due. */
  tick(now = Date.now()): void {
    if (this.sim.tick % 30 === 0) this.seatBots(30);
    for (const [id, bot] of this.bots) {
      const self = this.sim.players.get(id);
      if (!self) continue;
      this.sim.setIntent(id, bot.brain.think(self, this.sim.players.values(), this.level, TICK_DT, this.sim.mode.objectiveFor?.(self) ?? null), false);
    }
    for (const client of this.clients.values()) {
      const inputs = client.inputs.take(this.taken);
      // Copied: every client's are taken before any is used. The simulation clamps axes, angles and hand
      // poses before they touch physics.
      if (inputs) this.sim.queueIntents(client.playerId, [...inputs]);
    }
    this.sim.step();

    const events = this.sim.events.drain();
    for (const event of events) if (event.type === 'secret') this.creditSecret(event.playerId, String(event.data ?? ''));
    if (events.length > 0) {
      if (this.sim.mode.conceals) this.sendEventsInSight(events);
      else this.broadcast({ t: 'events', events });
    }

    if (this.sim.tick % this.snapshotIntervalTicks === 0) {
      this.broadcastSnapshots();
    }
    if (this.sim.tick % 30 === 0) {
      this.broadcast({ t: 'mode', state: this.sim.mode.state() });
      // Gear is per-player, so it cannot ride the broadcast. Twice a second is enough for a
      // cash counter and cheap enough not to matter beside the snapshot stream.
      for (const client of this.clients.values()) this.sendGear(client);
      this.dropTimedOutClients(now);
    }

    if (this.sim.finished() && !this.resultsSent) {
      this.resultsSent = true;
      void this.finishRound();
    }
  }

  private broadcastSnapshots(): void {
    const snapshot = this.sim.snapshot();
    const farPhase = Math.floor(this.sim.tick / this.snapshotIntervalTicks) % FAR_SNAPSHOT_DIVISOR !== 0;

    for (const client of this.clients.values()) {
      const skip = new Set<string>();
      const viewerState = this.sim.players.get(client.playerId);
      if (this.sim.mode.conceals && viewerState) {
        concealedFrom(viewerState, this.sim.players.values(), this.sim.world, this.sim.mode, client.concealed);
        for (const id of client.concealed) skip.add(id);
      }
      if (farPhase) {
        const viewer = snapshot.players.find((p) => p.id === client.playerId);
        if (viewer) {
          for (const other of snapshot.players) {
            if (other.id === client.playerId) continue;
            const distance = Math.hypot(other.x - viewer.x, other.y - viewer.y, other.z - viewer.z);
            // Distant players update at a quarter rate — the single biggest bandwidth win.
            if (distance > NEAR_DISTANCE) skip.add(other.id);
          }
        }
      }
      const bytes = encodeSnapshot(snapshot, this.slots, {
        baseline: client.baseline,
        viewerId: client.playerId,
        nearDistance: NEAR_DISTANCE,
        skip,
        ack: client.inputs.ack,
      });
      client.socket.sendBinary(bytes);
      client.baseline = mergeBaseline(client.baseline, snapshot, skip);
    }
  }

  /**
   * Events, less the ones about an opponent this client is not being sent. An event that
   * involves the client — the shot that hit them — still arrives: they know where it came from.
   */
  private sendEventsInSight(events: SimEvent[]): void {
    for (const client of this.clients.values()) {
      const visible =
        client.concealed.size === 0
          ? events
          : events.filter((e) => !client.concealed.has(e.playerId) || e.otherId === client.playerId);
      if (visible.length > 0) client.socket.sendJson({ t: 'events', events: visible });
    }
  }

  private dropTimedOutClients(now: number): void {
    // Collect first, then drop: `leave` mutates the client map.
    const stale: RoomClient[] = [];
    for (const client of this.clients.values()) {
      if (now - client.lastIntentAt > 30_000) stale.push(client);
    }
    for (const client of stale) {
      client.socket.close(4000, 'timeout');
      this.leave(client.playerId);
    }
  }

  /**
   * A golden boomerang goes on the finder's profile the tick it is found, not at the end of the
   * round: the lobby never ends one, and a player who leaves mid-round never sees the results.
   */
  private creditSecret(playerId: string, id: string): void {
    const client = this.clients.get(playerId);
    if (!client || !id || !movesAsUsual(this.rules)) return;
    if (!recordSecret(client.profile, this.level.id, id)) return;
    evaluateAchievements(client.profile);
    client.profile.updatedAt = Date.now();
    this.accounts.saveSoon(client.profile);
  }

  /** Round over: compute rewards from the server's own result and persist everything. */
  private async finishRound(): Promise<void> {
    const result = this.sim.results();
    const rewards: Record<string, RoundRewards> = {};
    const now = Date.now();

    // Under a gravity or a speed of their own a round is for fun: a lap on the moon is no record, and nothing is earned.
    for (const client of movesAsUsual(this.rules) ? this.clients.values() : []) {
      const award = computeMatchAward(result, client.playerId);
      grantAward(client.profile, award);
      // Before the stats: the round that first touches a running event counts towards it.
      enterActiveEvents(client.profile, now);
      applyMatchStats(client.profile, result, client.playerId);
      const unlocked = evaluateAchievements(client.profile);
      const challenges = evaluateEvents(client.profile, now);
      rewards[client.playerId] = {
        coins: award.coins,
        xp: award.xp,
        achievements: unlocked.map((u) => u.def.id),
        challenges: challenges.map((c) => c.challenge.id),
        ...(countRoundForCrate(client.profile, result.durationTicks / 60) ? { crate: true } : {}),
      };
      this.submitLeaderboard(result, client);
      this.accounts.saveSoon(client.profile);
    }

    this.broadcast({ t: 'results', result, rewards });
    // Unless a round has started since: everybody left, and somebody new came in.
    const { sim } = this;
    setTimeout(() => {
      if (this.sim === sim) this.startNextRound();
    }, 8000).unref?.();
  }

  private submitLeaderboard(result: MatchResult, client: RoomClient): void {
    if (result.modeId !== 'parkour') return;
    const entry = result.players.find((p) => p.playerId === client.playerId);
    if (!entry || entry.bestLapTicks <= 0) return;
    // Not awaited: this runs on the round-end path and a slow datastore must not stall the
    // room. A failure costs one leaderboard entry, so it is logged rather than thrown.
    void this.leaderboard
      .submit(this.level.id, {
        playerId: client.playerId,
        name: client.profile.name,
        animalId: client.profile.equipped.animalId,
        ticks: entry.bestLapTicks,
        at: Date.now(),
      })
      .catch((error: unknown) => {
        console.error('[leaderboard] submit failed:', error);
      });
  }

  private get shower(): number | undefined {
    return showerStart(this.level.id, this.round, this.modeId) ?? undefined;
  }

  private get sky(): SkyMoment {
    return skyAt(this.level.id, this.round, this.modeId);
  }

  /** Rotate to the most-voted mode and rebuild the simulation for a fresh round. */
  startNextRound(): void {
    // A room with house rules keeps them: a vote there would be a vote to leave the variant the
    // host set up, which is not what "next round" means in a private room.
    this.newRound(this.modeConfig ? this.modeId : (this.winningVote() ?? this.modeId));
    this.broadcastRoomState();
  }

  /** A fresh simulation with everybody who is here in it. */
  private newRound(modeId: string): void {
    this.modeId = modeId;
    this.round++;
    this.resultsSent = false;
    this.waited = 0;
    this.sim = new Simulation({
      level: this.level,
      modeId,
      seed: new Rand(hashString(`${this.code}:${Date.now()}`)).int(0, 2 ** 30),
      movement: movementFor(this.rules),
      ...(this.modeConfig ? { modeConfig: this.modeConfig } : {}),
    });
    for (const client of this.clients.values()) {
      client.baseline = null;
      client.votedMode = null;
      this.sim.addPlayer({
        id: client.playerId,
        name: sanitizeName(client.profile.name),
        animalId: client.profile.equipped.animalId,
        loadout: resolveLoadout(client.profile.equipped.gadgets, client.profile.ownedGadgets).applied,
        equippedEmote: resolveEquippedEmote(
          client.profile.equipped.cosmetics,
          client.profile.ownedCosmetics,
          getCosmetic,
        ),
      });
    }
    // Before anything is counted down: a vote may have taken the room somewhere bots have no business.
    for (const id of [...this.bots.keys()].slice(this.botsWanted)) this.dropBot(id);
    for (const [id, bot] of this.bots) this.bots.set(id, this.seatBot(bot.index, bot.entry));
  }

  private winningVote(): string | null {
    const tally = new Map<string, number>();
    for (const client of this.clients.values()) {
      if (!client.votedMode) continue;
      tally.set(client.votedMode, (tally.get(client.votedMode) ?? 0) + 1);
    }
    let best: string | null = null;
    let bestCount = 0;
    for (const [mode, count] of tally) {
      if (count > bestCount) {
        best = mode;
        bestCount = count;
      }
    }
    return best;
  }

  private rosterEntry(client: RoomClient): RosterEntry {
    return {
      id: client.playerId,
      name: client.profile.name,
      animalId: client.profile.equipped.animalId,
      cosmetics: client.cosmetics,
      platform: client.platform,
      slot: client.slot,
      ...(this.moderationService?.isModerator(client.playerId) ? { moderator: true } : {}),
      ...(this.moderationService?.isOwner(client.playerId) ? { founder: true } : {}),
      ...(client.profile.passes.includes('club') ? { club: true } : {}),
    };
  }

  broadcast(message: ServerMessage, exceptPlayerId?: string): void {
    for (const client of this.clients.values()) {
      if (client.playerId === exceptPlayerId) continue;
      client.socket.sendJson(message);
    }
  }

  broadcastRoomState(): void {
    const votes: Record<string, number> = {};
    const players: LobbyPlayer[] = [];
    for (const client of this.clients.values()) {
      if (client.votedMode) votes[client.votedMode] = (votes[client.votedMode] ?? 0) + 1;
      players.push({
        id: client.playerId,
        // The server's own copy of the name, which went through `sanitizeName` on the way in. The
        // client is never asked what anyone else is called.
        name: client.profile.name,
        animalId: client.profile.equipped.animalId,
        ready: client.ready,
      });
    }
    this.broadcast({
      t: 'room',
      sky: this.sky,
      shower: this.shower,
      roomCode: this.code,
      isPrivate: this.isPrivate,
      modeId: this.modeId,
      playerCount: this.clients.size,
      bots: this.bots.size,
      maxPlayers: this.maxPlayers,
      votes,
      players,
    });
  }

  /** Exposed for tests and admin tooling. */
  get simulation(): Simulation {
    return this.sim;
  }

  playerState(playerId: string): PlayerState | undefined {
    return this.sim.players.get(playerId);
  }

  static newCode(rand: Rand): string {
    return generateRoomCode(rand);
  }

  static get protocolVersion(): number {
    return PROTOCOL_VERSION;
  }
}

/** Skipped players keep their previous baseline entry so the next delta is still correct. */
function mergeBaseline(previous: Snapshot | null, next: Snapshot, skipped: Set<string>): Snapshot {
  if (skipped.size === 0) return next;
  // A skipped player keeps what the client last had — and a player the client has never been
  // sent is left out entirely, so their first appearance is a full record. Recording `next` for
  // them claimed the client knew a position it had never received, and the delta after it would
  // have been decoded against nothing. Rare while only far players were skipped (one quarter-rate
  // frame); routine once concealment withholds an opponent from the moment they spawn.
  const players: PlayerSnapshot[] = [];
  for (const player of next.players) {
    if (!skipped.has(player.id)) players.push(player);
    else {
      const known = previous?.players.find((p) => p.id === player.id);
      if (known) players.push(known);
    }
  }
  // Entities are never delta-encoded, so the baseline just carries the newest set forward.
  return { tick: next.tick, players, entities: next.entities, mode: next.mode };
}

/** In-memory report log. A real deployment ships these to a moderation queue. */
export const reportLog: { reporterId: string; targetId: string; reason: string; roomCode: string; at: number }[] = [];
