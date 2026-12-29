import { describe, expect, it, beforeEach, vi } from 'vitest';
import { MemorySaveStore, buildJungleWorld, createIntent, Buttons, eventProgress, listLevels } from '@kc/core';
import type { PlayerSnapshot, PlayerState } from '@kc/core';
import { NEW_PRIVATE_ROOM, SlotTable, decodeSnapshot, encodeIntent } from '@kc/net';
import type { ServerMessage } from '@kc/net';
import { AccountService } from './accounts.js';
import { Leaderboard } from './leaderboard.js';
import { MemoryLeaderboardStore } from './leaderboard-store.js';
import { RoomManager } from './rooms.js';
import { Room, reportLog } from './room.js';
import type { ClientSocket } from './room.js';
import { DevReceiptVerifier, PurchaseService } from './purchases.js';
import type { ServerConfig } from './config.js';

const level = buildJungleWorld();

function testConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    tickRate: 60,
    snapshotRate: 20,
    maxRooms: 10,
    maxPlayersPerRoom: 4,
    botFill: 0,
    dataDir: 'data-test',
    sessionSecret: 'test-secret',
    clientTimeoutSeconds: 30,
    messageRateLimit: 90,
    allowedOrigins: [],
    onlineOrigin: '',
    publicDir: 'dist/client',
    assetLinksFile: '',
    stores: { metaAppId: '', metaAppSecret: '', steamAppId: '', steamWebApiKey: '', playPackageName: '' },
    allowDevPurchases: true,
    databaseUrl: '',
    ice: { servers: [], turnUrls: [], turnSecret: '', turnTtlSeconds: 43200 },
    moderators: new Set<string>(),
    owners: new Set<string>(),
    ...overrides,
  };
}

class FakeSocket implements ClientSocket {
  json: ServerMessage[] = [];
  binary: Uint8Array[] = [];
  closed: { code?: number; reason?: string } | null = null;

  sendJson(message: ServerMessage): void {
    this.json.push(message);
  }

  sendBinary(data: Uint8Array): void {
    this.binary.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }

  last<T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }> | undefined {
    for (let i = this.json.length - 1; i >= 0; i--) {
      const message = this.json[i];
      if (message?.t === type) return message as Extract<ServerMessage, { t: T }>;
    }
    return undefined;
  }
}

async function makeHarness(config = testConfig()) {
  const store = new MemorySaveStore();
  const accounts = new AccountService(store, config.sessionSecret);
  const leaderboard = new Leaderboard(new MemoryLeaderboardStore());
  const rooms = new RoomManager(config, accounts, leaderboard);
  return { store, accounts, leaderboard, rooms, config };
}

async function joinPlayer(accounts: AccountService, room: Room, id: string, platform: 'pc' | 'mobile' | 'vr' = 'pc') {
  const profile = await accounts.loadOrCreate(id, id);
  const socket = new FakeSocket();
  room.join(socket, profile, platform, {}, true);
  return { socket, profile };
}

describe('starting up', () => {
  it('leaves the maps until the server is listening, and builds each of them once', async () => {
    const builds = listLevels().map((entry) => vi.spyOn(entry, 'build'));
    const total = () => builds.map((build) => build.mock.calls.length);
    try {
      const { rooms } = await makeHarness();
      // A sleeping host answers nobody until this returns.
      expect(total()).toEqual([0, 0, 0]);

      rooms.warmUp(0);
      // Somebody quicker than that has their map built for them, and it is the one kept.
      const { room } = rooms.matchmake({ createPrivate: true, levelId: 'outback-station' });
      expect(room?.level.id).toBe('outback-station');
      await vi.waitFor(() => expect(total()).toEqual([1, 1, 1]));
      expect(rooms.matchmake({ createPrivate: true, levelId: 'outback-station' }).room?.level).toBe(room?.level);
      expect(total()).toEqual([1, 1, 1]);
    } finally {
      for (const build of builds) build.mockRestore();
    }
  });

  it('builds nothing more once it is stopped', async () => {
    const { rooms } = await makeHarness();
    const build = vi.spyOn(listLevels()[0]!, 'build');
    try {
      rooms.warmUp(5);
      rooms.stop();
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(build).not.toHaveBeenCalled();
    } finally {
      build.mockRestore();
    }
  });
});

describe('AccountService', () => {
  it('issues and verifies session tokens', async () => {
    const { accounts } = await makeHarness();
    const guest = await accounts.createGuest('Roo');
    expect(accounts.verifyToken(guest.token)).toBe(guest.playerId);
    expect(accounts.verifyToken('garbage')).toBeNull();
    expect(accounts.verifyToken(`${guest.playerId}.1.badsig`)).toBeNull();
  });

  it('rejects expired and tampered tokens', async () => {
    const { accounts } = await makeHarness();
    const token = accounts.issueToken('p1', Date.now() - 366 * 24 * 3600 * 1000);
    expect(accounts.verifyToken(token)).toBeNull();

    const valid = accounts.issueToken('p1');
    const parts = valid.split('.');
    const tampered = `p2.${parts[1]}.${parts[2]}`;
    expect(accounts.verifyToken(tampered)).toBeNull();
  });
});

describe('matchmaking', () => {
  it('creates a public room and fills it before opening another', async () => {
    const { rooms, accounts } = await makeHarness(testConfig({ maxPlayersPerRoom: 2 }));
    const first = rooms.matchmake({ modeId: 'kangaroo-chase' }).room as Room;
    await joinPlayer(accounts, first, 'a');
    const second = rooms.matchmake({ modeId: 'kangaroo-chase' }).room as Room;
    expect(second.code).toBe(first.code);

    await joinPlayer(accounts, second, 'b');
    const third = rooms.matchmake({ modeId: 'kangaroo-chase' }).room as Room;
    expect(third.code).not.toBe(first.code);
  });

  it('supports private rooms joined by code', async () => {
    const { rooms, accounts } = await makeHarness();
    const priv = rooms.matchmake({ modeId: 'infection', createPrivate: true }).room as Room;
    expect(priv.isPrivate).toBe(true);
    expect(priv.code).toMatch(/^KANG-[2-9A-HJ-NP-Z]{4}$/);

    await joinPlayer(accounts, priv, 'host');
    const joined = rooms.matchmake({ roomCode: priv.code });
    expect(joined.room?.code).toBe(priv.code);

    // Private rooms are never handed out by matchmaking.
    const publicMatch = rooms.matchmake({ modeId: 'infection' }).room as Room;
    expect(publicMatch.code).not.toBe(priv.code);
  });

  /**
   * The sentinel a client sends to *create* a private room, tested as a client sends it.
   *
   * Every other test here calls `matchmake({ createPrivate: true })`, which is the shape the
   * function takes internally and not the shape anything on the wire produces. Under that gap
   * the feature shipped broken: the client asked for a private room by putting the sentinel in
   * `roomCode`, and the sentinel was checked in one place and then passed to the room-code
   * validator in another, which refused it as malformed. Creating a room with your own rules —
   * the whole point of player-authored modes — failed every time, and every test passed.
   *
   * So this asserts the sentinel alone is enough. A caller that has already said which room it
   * wants must not also have to set a flag saying the same thing; that redundancy is what let
   * the two sides drift apart.
   */
  it('creates a private room from the sentinel a client actually sends', async () => {
    const { rooms } = await makeHarness();
    const result = rooms.matchmake({ roomCode: NEW_PRIVATE_ROOM, modeId: 'infection' });
    expect(result.error).toBeUndefined();
    expect(result.room?.isPrivate).toBe(true);
    expect(result.room?.code).toMatch(/^KANG-[2-9A-HJ-NP-Z]{4}$/);
    // The sentinel must never become the room's own code, or it would be joinable by name.
    expect(result.room?.code).not.toBe(NEW_PRIVATE_ROOM);

    // A second request makes a second room rather than matching into the first: private means
    // private, however it was asked for.
    const again = rooms.matchmake({ roomCode: NEW_PRIVATE_ROOM, modeId: 'infection' });
    expect(again.room?.code).not.toBe(result.room?.code);
  });

  it('honours house rules sent with the create-private sentinel', async () => {
    const { rooms } = await makeHarness();
    // House rules are only sanitised on the private-create path, so if the sentinel is not
    // recognised they are silently dropped even when a room does come back.
    const room = rooms.matchmake({
      roomCode: NEW_PRIVATE_ROOM,
      modeId: 'kangaroo-chase',
      modeConfig: { name: 'Sixty Seconds', roundSeconds: 60 },
    }).room as Room;
    expect(room.isPrivate).toBe(true);
    // `houseRules` is null for a room running a shipped mode, so a non-null summary that names
    // the author's round length proves the config survived the trip rather than being dropped.
    expect(room.houseRules).toBeTruthy();
    expect(room.houseRules).toContain('1 min');
  });

  it('gives a private room the map its host asked for', async () => {
    const { rooms } = await makeHarness();
    const room = rooms.matchmake({
      roomCode: NEW_PRIVATE_ROOM,
      modeId: 'kangaroo-chase',
      levelId: 'glacier-world',
    }).room as Room;
    expect(room.level.id).toBe('glacier-world');
  });

  it('ignores a map id it does not recognise instead of failing the join', async () => {
    /**
     * The id arrives from a client, so it can be anything — an older build's map name, a typo, or
     * someone poking at the socket. None of those are worth refusing a player over: falling back
     * puts them in a real room on a real map, which is recoverable, where an error closes the
     * connection over a preference.
     */
    const { rooms } = await makeHarness();
    const room = rooms.matchmake({
      roomCode: NEW_PRIVATE_ROOM,
      modeId: 'kangaroo-chase',
      levelId: 'atlantis',
    }).room as Room;
    expect(listLevels().some((l) => l.id === room.level.id)).toBe(true);
  });

  it('will not move a room someone is already playing in', async () => {
    /**
     * A map choice belongs to room *creation*. If joining could apply it, the second player
     * through the door would teleport everyone already inside to a different world — and since
     * the level is what the simulation reads, they would be predicting against geometry the
     * server no longer has.
     */
    const { rooms } = await makeHarness();
    const created = rooms.matchmake({ roomCode: NEW_PRIVATE_ROOM, modeId: 'kangaroo-chase', levelId: 'jungle-world' })
      .room as Room;
    const joined = rooms.matchmake({ roomCode: created.code, levelId: 'glacier-world' }).room as Room;
    expect(joined).toBe(created);
    expect(joined.level.id).toBe('jungle-world');
  });

  it('sends public rooms round the whole rotation, so no map is unreachable', async () => {
    /**
     * Quick Play is how nearly everyone starts a session. With a fixed default the glacier would
     * have shipped as content only a player who knew to open the private-room screen could ever
     * see.
     */
    const { rooms } = await makeHarness(testConfig({ maxRooms: 8, maxPlayersPerRoom: 1 }));
    const seen = new Set<string>();
    for (let i = 0; i < listLevels().length * 2; i++) {
      const room = rooms.matchmake({ modeId: 'kangaroo-chase', createPrivate: true }).room as Room;
      seen.add(room.level.id);
    }
    expect(seen.size).toBe(listLevels().length);
  });

  it('reports useful errors for bad codes', async () => {
    const { rooms } = await makeHarness();
    expect(rooms.matchmake({ roomCode: 'nope' }).error).toBe('bad-code');
    expect(rooms.matchmake({ roomCode: 'KANG-2345' }).error).toBe('not-found');
    expect(rooms.matchmake({ modeId: 'does-not-exist' }).error).toBe('unknown-mode');
  });

  it('refuses to exceed the room cap', async () => {
    const { rooms, accounts } = await makeHarness(testConfig({ maxRooms: 1, maxPlayersPerRoom: 1 }));
    const room = rooms.matchmake({ modeId: 'kangaroo-chase' }).room as Room;
    await joinPlayer(accounts, room, 'a');
    expect(rooms.matchmake({ modeId: 'kangaroo-chase' }).error).toBe('no-capacity');
  });
});

describe('Room', () => {
  let harness: Awaited<ReturnType<typeof makeHarness>>;
  let room: Room;

  beforeEach(async () => {
    harness = await makeHarness();
    room = harness.rooms.createRoom('kangaroo-chase', false);
  });

  it('welcomes a joining player with everything needed to build the world', async () => {
    const { socket } = await joinPlayer(harness.accounts, room, 'a');
    const welcome = socket.last('welcome');
    expect(welcome?.levelId).toBe(level.id);
    expect(welcome?.levelSeed).toBe(level.seed);
    expect(welcome?.levelFingerprint).toBeTruthy();
    expect(welcome?.tickRate).toBe(60);
    expect(welcome?.slots.length).toBe(1);
  });

  it('tells existing players about a new arrival', async () => {
    const a = await joinPlayer(harness.accounts, room, 'a');
    await joinPlayer(harness.accounts, room, 'b', 'vr');
    expect(a.socket.last('joined')?.player.id).toBe('b');
    expect(a.socket.last('joined')?.player.platform).toBe('vr');
    expect(a.socket.last('room')?.playerCount).toBe(2);
  });

  it('broadcasts decodable snapshots at the snapshot rate', async () => {
    const { socket } = await joinPlayer(harness.accounts, room, 'a');
    for (let i = 0; i < 60; i++) room.tick();
    expect(socket.binary.length).toBe(20); // 60 ticks / 3-tick interval

    const slots = new SlotTable();
    slots.assign('a');
    const decoded = decodeSnapshot(socket.binary[0] as Uint8Array, slots, new Map());
    expect(decoded.players).toHaveLength(1);
    expect(Number.isFinite((decoded.players[0] as PlayerSnapshot).x)).toBe(true);
  });

  it('applies binary intents from clients to the simulation', async () => {
    await joinPlayer(harness.accounts, room, 'a');
    const player = room.playerState('a') as PlayerState;
    for (let i = 0; i < 30; i++) room.tick();
    const startZ = player.position.z;

    const intent = createIntent();
    intent.moveZ = 1;
    intent.buttons = Buttons.Sprint;
    for (let i = 0; i < 60; i++) {
      room.handleIntent('a', encodeIntent(intent));
      room.tick();
    }
    expect(player.position.z).toBeGreaterThan(startZ + 1);
  });

  it('ignores malformed intent frames without dropping the client', async () => {
    const { socket } = await joinPlayer(harness.accounts, room, 'a');
    room.handleIntent('a', new Uint8Array([9, 9, 9]));
    room.tick();
    expect(socket.closed).toBeNull();
  });

  it('relays chat but respects mutes and blocks', async () => {
    await joinPlayer(harness.accounts, room, 'a');
    const b = await joinPlayer(harness.accounts, room, 'b');
    room.handleChat('a', 'hello jungle');
    expect(b.socket.last('chat')?.text).toBe('hello jungle');

    room.handleModeration('b', 'block', 'a');
    b.socket.json.length = 0;
    room.handleChat('a', 'still here?');
    expect(b.socket.last('chat')).toBeUndefined();
    expect(b.profile.blockedPlayerIds).toContain('a');
  });

  it('relays voice signalling without inspecting it, and not between blocked players', async () => {
    const a = await joinPlayer(harness.accounts, room, 'a');
    const b = await joinPlayer(harness.accounts, room, 'b');
    room.handleVoiceSignal('a', 'b', 'sdp-payload', 'offer');
    expect(b.socket.last('voice')?.payload).toBe('sdp-payload');
    expect(b.socket.last('voice')?.fromId).toBe('a');

    room.handleModeration('b', 'block', 'a');
    b.socket.json.length = 0;
    room.handleVoiceSignal('a', 'b', 'sdp-2', 'offer');
    expect(b.socket.last('voice')).toBeUndefined();
    expect(a.socket.closed).toBeNull();
  });

  it('rate limits reports', async () => {
    await joinPlayer(harness.accounts, room, 'a');
    await joinPlayer(harness.accounts, room, 'b');
    reportLog.length = 0;
    expect(room.handleReport('a', 'b', 'griefing')).toBe(true);
    expect(room.handleReport('a', 'b', 'griefing')).toBe(false); // cooldown
    expect(reportLog).toHaveLength(1);
  });

  it('cleans up when a player leaves', async () => {
    const a = await joinPlayer(harness.accounts, room, 'a');
    await joinPlayer(harness.accounts, room, 'b');
    room.leave('b');
    expect(room.playerCount).toBe(1);
    expect(a.socket.last('left')?.playerId).toBe('b');
    expect(room.playerState('b')).toBeUndefined();
  });

  it('counts mode votes and rotates on the next round', async () => {
    await joinPlayer(harness.accounts, room, 'a');
    await joinPlayer(harness.accounts, room, 'b');
    room.handleVote('a', 'parkour');
    room.handleVote('b', 'parkour');
    room.startNextRound();
    expect(room.currentModeId).toBe('parkour');
    expect(room.playerCount).toBe(2);
  });

  it('puts everybody in a round under one sky, and another over a later one', async () => {
    const a = await joinPlayer(harness.accounts, room, 'a');
    const seen = new Set<string | undefined>();
    for (let i = 0; i < 5; i++) {
      room.startNextRound();
      seen.add(a.socket.last('room')?.sky);
    }
    expect(seen.size).toBeGreaterThan(1);
    expect(seen.has(undefined)).toBe(false);
    const late = await joinPlayer(harness.accounts, room, 'late');
    expect(late.socket.last('welcome')?.sky).toBe(a.socket.last('room')?.sky);
  });
});

describe('server-authoritative progression', () => {
  it('pays out a finished round and persists it', async () => {
    const harness = await makeHarness();
    const room = harness.rooms.createRoom('parkour', false);
    const racer = await joinPlayer(harness.accounts, room, 'racer');
    const coinsBefore = racer.profile.coins;

    // Run the countdown, then walk the racer through every checkpoint.
    for (let i = 0; i < 60 * 6; i++) room.tick();
    const player = room.playerState('racer') as PlayerState;
    for (const cp of level.checkpoints) {
      player.position.x = cp.position.x;
      player.position.y = cp.position.y + 0.2;
      player.position.z = cp.position.z;
      player.velocity.x = 0;
      player.velocity.y = 0;
      player.velocity.z = 0;
      room.tick();
      room.tick();
    }
    room.tick();

    await new Promise((resolve) => setTimeout(resolve, 10));
    const results = racer.socket.last('results');
    expect(results?.result.modeId).toBe('parkour');
    expect(results?.rewards.racer?.coins).toBeGreaterThan(0);
    expect(racer.profile.coins).toBeGreaterThan(coinsBefore);
    expect(racer.profile.stats.parkourFinishes).toBe(1);

    // The lap made the leaderboard, submitted by the room and never by the client.
    expect((await harness.leaderboard.best(level.id))?.playerId).toBe('racer');

    const persisted = await harness.store.load('racer');
    expect(persisted?.coins).toBe(racer.profile.coins);
  });
});

describe('events, counted by the room', () => {
  /** One parkour lap, run by the server's own simulation, as the payout test above does. */
  async function runLap(harness: Awaited<ReturnType<typeof makeHarness>>, id: string, before?: (profile: import('@kc/core').PlayerProfile) => void) {
    // Pinned to the jungle: rooms rotate maps, and the checkpoints walked below are the room's own.
    const room = harness.rooms.createRoom('parkour', false, undefined, level.id);
    const racer = await joinPlayer(harness.accounts, room, id);
    before?.(racer.profile);
    for (let i = 0; i < 60 * 6; i++) room.tick();
    const player = room.playerState(id) as PlayerState;
    for (const cp of room.level.checkpoints) {
      player.position.x = cp.position.x;
      player.position.y = cp.position.y + 0.2;
      player.position.z = cp.position.z;
      player.velocity.x = 0;
      player.velocity.y = 0;
      player.velocity.z = 0;
      room.tick();
      room.tick();
    }
    room.tick();
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { ...racer, room };
  }

  it('counts the round that joins an event, and pays a challenge by name', async () => {
    // The Jungle Festival: five parkour finishes pays 500.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-05T12:00:00Z'));
    try {
      const harness = await makeHarness();
      // A veteran: 100 laps before the festival, none of which may count towards it.
      const first = await runLap(harness, 'veteran', (profile) => {
        profile.stats.parkourFinishes = 100;
      });
      expect(first.profile.stats.parkourFinishes).toBe(101);
      const festival = eventProgress(first.profile, Date.now()).find((e) => e.id === 'jungle-festival');
      // 1, not 0: the round that first touches the event is counted, because the room joins the
      // event *before* it applies the round's stats. And not 101.
      expect(festival?.challenges.find((c) => c.challenge.id === 'festival_laps')?.value).toBe(1);
      expect(first.socket.last('results')?.rewards.veteran?.challenges).toEqual([]);

      // Leaving saves the profile, event record included; the next room loads it back.
      first.room.leave('veteran');
      await new Promise((resolve) => setTimeout(resolve, 10));
      let coins = 0;
      const second = await runLap(harness, 'veteran', (profile) => {
        expect(Object.keys(profile.events)).toContain('jungle-festival@2026');
        profile.stats.parkourFinishes += 3; // three more festival laps
        coins = profile.coins;
      });
      const reward = second.socket.last('results')?.rewards.veteran;
      expect(reward?.challenges).toEqual(['festival_laps']);
      expect(second.profile.coins).toBe(coins + (reward?.coins ?? 0) + 500);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('purchases', () => {
  it('gives opals only for a receipt the store vouches for, and once', async () => {
    const harness = await makeHarness();
    const purchases = new PurchaseService(new DevReceiptVerifier(true));
    const profile = await harness.accounts.loadOrCreate('buyer', 'Buyer');
    const before = profile.opals;

    expect((await purchases.purchase(profile, 'opals_100', 'forged')).ok).toBe(false);
    expect(profile.opals).toBe(before);

    expect((await purchases.purchase(profile, 'opals_100', 'dev:opals_100:1')).ok).toBe(true);
    expect(profile.opals).toBe(before + 100);

    const replay = await purchases.purchase(profile, 'opals_100', 'dev:opals_100:1');
    expect(replay.granted).toEqual([]);
    expect(profile.opals).toBe(before + 100);
    expect(profile.purchases).toHaveLength(1);

    // The same pack, paid for again, is another hundred.
    await purchases.purchase(profile, 'opals_100', 'dev:opals_100:2');
    expect(profile.opals).toBe(before + 200);
  });

  it('spends a payment on one account, however many send it', async () => {
    const harness = await makeHarness();
    const purchases = new PurchaseService(new DevReceiptVerifier(true));
    const [one, two] = [await harness.accounts.loadOrCreate('one', 'One'), await harness.accounts.loadOrCreate('two', 'Two')];
    await purchases.purchase(one, 'opals_625', 'dev:opals_625:x');
    const before = two.opals;
    expect(await purchases.purchase(two, 'opals_625', 'dev:opals_625:x')).toEqual({ ok: false, error: 'already-redeemed', granted: [] });
    expect(two.opals).toBe(before);
  });

  it('takes no receipt for what is not sold for money', async () => {
    const harness = await makeHarness();
    const purchases = new PurchaseService(new DevReceiptVerifier(true));
    const profile = await harness.accounts.loadOrCreate('buyer', 'Buyer');
    expect((await purchases.purchase(profile, 'pass_club', 'dev:pass_club:1')).error).toBe('unknown-item');
    expect(profile.passes).toEqual([]);
  });

  it('refuses every receipt when the dev verifier is disabled (production posture)', async () => {
    const harness = await makeHarness();
    const purchases = new PurchaseService(new DevReceiptVerifier(false));
    const profile = await harness.accounts.loadOrCreate('buyer', 'Buyer');
    const before = profile.opals;

    const outcome = await purchases.purchase(profile, 'opals_100', 'dev:opals_100:1');

    expect(outcome.ok).toBe(false);
    expect(profile.opals).toBe(before);
  });
});

describe('leaderboard', () => {
  it('keeps only improvements and ranks by time', async () => {
    const board = new Leaderboard(new MemoryLeaderboardStore());
    expect(await board.submit('jungle-world', { playerId: 'a', name: 'A', animalId: 'kangaroo', ticks: 6000, at: 1 })).toBe(1);
    expect(await board.submit('jungle-world', { playerId: 'b', name: 'B', animalId: 'fox', ticks: 5000, at: 2 })).toBe(1);
    expect(await board.submit('jungle-world', { playerId: 'a', name: 'A', animalId: 'kangaroo', ticks: 7000, at: 3 })).toBe(-1);
    expect(await board.submit('jungle-world', { playerId: 'a', name: 'A', animalId: 'kangaroo', ticks: 4000, at: 4 })).toBe(1);
    expect((await board.top('jungle-world')).map((e) => e.playerId)).toEqual(['a', 'b']);
    expect(await board.submit('jungle-world', { playerId: 'c', name: 'C', animalId: 'fox', ticks: -5, at: 5 })).toBe(-1);
  });
});
