import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MOVEMENT, MemorySaveStore } from '@kc/core';
import type { ServerMessage } from '@kc/net';
import { AccountService } from './accounts.js';
import { Leaderboard } from './leaderboard.js';
import { MemoryLeaderboardStore } from './leaderboard-store.js';
import { RoomManager } from './rooms.js';
import { BOT_WAIT_SECONDS } from './room.js';
import type { ClientSocket, Room } from './room.js';
import type { ServerConfig } from './config.js';

const CONFIG: ServerConfig = {
  port: 0,
  host: '127.0.0.1',
  tickRate: 60,
  snapshotRate: 20,
  maxRooms: 20,
  maxPlayersPerRoom: 8,
  botFill: 6,
  dataDir: 'data-test',
  sessionSecret: 'bots-secret',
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
};

function harness(overrides: Partial<ServerConfig> = {}) {
  const config = { ...CONFIG, ...overrides };
  const accounts = new AccountService(new MemorySaveStore(), config.sessionSecret);
  const rooms = new RoomManager(config, accounts, new Leaderboard(new MemoryLeaderboardStore()));
  const enter = async (room: Room, id: string) => {
    const json: ServerMessage[] = [];
    const socket: ClientSocket = { sendJson: (m) => json.push(m), sendBinary() {}, close() {} };
    room.join(socket, await accounts.loadOrCreate(id, id), 'pc', {}, true);
    return {
      json,
      all: <T extends ServerMessage['t']>(type: T) => json.filter((m): m is Extract<ServerMessage, { t: T }> => m.t === type),
      last: <T extends ServerMessage['t']>(type: T) => json.filter((m): m is Extract<ServerMessage, { t: T }> => m.t === type).at(-1),
    };
  };
  return { rooms, enter, open: (modeId = 'kangaroo-chase') => rooms.matchmake({ modeId }).room! };
}

const run = (room: Room, seconds: number): void => {
  for (let i = 0; i < seconds * 60; i++) room.tick();
};
const phase = (room: Room): string => room.simulation.mode.state().phase;

afterEach(() => vi.useRealTimers());

describe('a public round with too few people in it', () => {
  it('waits for people first, then is made up with bots that say what they are', async () => {
    const { open, enter } = harness();
    const room = open();
    const me = await enter(room, 'ayse');
    run(room, BOT_WAIT_SECONDS - 1);
    expect([phase(room), room.botCount]).toEqual(['waiting', 0]);
    run(room, 2);
    expect([phase(room), room.botCount]).toEqual(['countdown', 5]);
    run(room, 6);
    expect(phase(room)).toBe('playing');

    const joined = me.all('joined').map((m) => m.player);
    expect(joined).toHaveLength(5);
    for (const player of joined) expect(player).toMatchObject({ bot: true, name: expect.stringMatching(/ \(bot\)$/) });
    // A snapshot names nobody but by slot: two in one would be one kangaroo in two places.
    const slots = [me.last('welcome')!.players[0]!.slot, ...joined.map((p) => p.slot)];
    expect(new Set(slots).size).toBe(6);
    expect(me.last('room')).toMatchObject({ playerCount: 1, bots: 5, players: [{ id: 'ayse' }] });
    expect(room.playerCount).toBe(1);
  });

  it('is played by them, not stood about in', async () => {
    const { open, enter } = harness();
    const room = open();
    await enter(room, 'ayse');
    run(room, BOT_WAIT_SECONDS + 6);
    const bots = () => [...room.simulation.players.values()].filter((p) => p.id.startsWith('bot:'));
    const from = bots().map((p) => ({ ...p.position }));
    // Long enough for one who begins behind a rock, which is playing too, to come out again.
    const moved = from.map(() => 0);
    for (let second = 0; second < 15; second++) {
      run(room, 1);
      bots().forEach((p, i) => (moved[i] = Math.max(moved[i]!, Math.hypot(p.position.x - from[i]!.x, p.position.z - from[i]!.z))));
    }
    expect(moved.filter((m) => m > 3).length).toBeGreaterThanOrEqual(4);
  });

  it('starts at once where one is enough, with company', async () => {
    const { open, enter } = harness();
    const room = open('parkour');
    await enter(room, 'ayse');
    run(room, 1);
    expect([phase(room), room.botCount]).toEqual(['countdown', 5]);
  });

  it('is told about by the first message to whoever comes later', async () => {
    const { open, enter } = harness();
    const room = open();
    await enter(room, 'ayse');
    run(room, BOT_WAIT_SECONDS + 1);
    const late = await enter(room, 'kerem');
    const roster = late.last('welcome')!;
    expect(roster.players.filter((p) => p.bot)).toHaveLength(5);
    for (const player of roster.players) expect(roster.slots).toContainEqual([player.id, player.slot]);
  });

  it('has none in a private room, in the Training Room, or where they are turned off', async () => {
    const { rooms, open, enter } = harness();
    const quiet = harness({ botFill: 0 });
    const friends = rooms.matchmake({ createPrivate: true }).room!;
    const training = open('training');
    const off = quiet.open();
    await enter(friends, 'ayse');
    await enter(training, 'kerem');
    await quiet.enter(off, 'deniz');
    for (const room of [friends, training, off]) {
      run(room, BOT_WAIT_SECONDS + 5);
      expect(room.botCount).toBe(0);
    }
    expect(phase(friends)).toBe('waiting');
  });
});

describe('a private room that asked for something', () => {
  const ask = (roomRules: unknown) => ({ createPrivate: true, roomRules });

  it('has bots, as good as was asked for, and a friend takes the place of one', async () => {
    const { rooms, enter } = harness();
    const room = rooms.matchmake(ask({ bots: 'easy' })).room!;
    await enter(room, 'ayse');
    run(room, BOT_WAIT_SECONDS + 1);
    expect(room.botCount).toBe(5);
    expect(phase(room)).not.toBe('waiting');
    await enter(room, 'kerem');
    room.startNextRound();
    expect(room.botCount).toBe(4);
  });

  it('has none where the server has them turned off, and a public room takes no notice of any of it', async () => {
    const quiet = harness({ botFill: 0 });
    const off = quiet.rooms.matchmake(ask({ bots: 'hard' })).room!;
    await quiet.enter(off, 'deniz');
    run(off, BOT_WAIT_SECONDS + 1);
    expect(off.botCount).toBe(0);
    const { rooms, enter } = harness();
    const open = rooms.matchmake({ roomRules: { gravity: 'moon', speed: 'faster' } }).room!;
    const ayse = await enter(open, 'ayse');
    expect(ayse.last('welcome')!.roomRules).toBeUndefined();
    expect(open.simulation.players.get('ayse')!.config).toEqual(DEFAULT_MOVEMENT);
  });

  it('tells everybody how bodies move there, keeps it for the next round, and pays nothing for it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { rooms, enter } = harness();
    const paid = rooms.matchmake(ask({ bots: 'medium' })).room!;
    const moon = rooms.matchmake(ask({ bots: 'medium', gravity: 'moon' })).room!;
    const here = await enter(paid, 'kerem');
    const ayse = await enter(moon, 'ayse');
    expect(here.last('welcome')!.roomRules).toBeUndefined();
    expect(ayse.last('welcome')!.roomRules).toEqual({ bots: 'medium', gravity: 'moon', speed: 'normal' });
    const falls = (): number => moon.simulation.players.get('ayse')!.config.gravity;
    expect(falls()).toBeCloseTo(DEFAULT_MOVEMENT.gravity * 0.35);
    for (const [room, who] of [[paid, here], [moon, ayse]] as const)
      for (let s = 0; s < 400 && !who.last('results'); s++) {
        // Still here: nobody who says nothing for half a minute is.
        for (const client of room.clients.values()) client.lastIntentAt = Date.now();
        run(room, 1);
      }
    expect(Object.keys(here.last('results')!.rewards)).toEqual(['kerem']);
    expect(ayse.last('results')!.rewards).toEqual({});
    moon.startNextRound();
    expect(falls()).toBeCloseTo(DEFAULT_MOVEMENT.gravity * 0.35);
  }, 60_000);
});

describe('a bot is only keeping a place', () => {
  it('gives it up at the next round, not in the middle of this one', async () => {
    const { open, enter } = harness();
    const room = open();
    await enter(room, 'ayse');
    run(room, BOT_WAIT_SECONDS + 6);
    const kerem = await enter(room, 'kerem');
    run(room, 1);
    expect([room.botCount, room.simulation.players.size]).toEqual([5, 7]);
    room.startNextRound();
    run(room, 1);
    expect([room.botCount, room.simulation.players.size]).toEqual([4, 6]);
    expect(kerem.all('left')).toHaveLength(1);
    // Nobody is waited for: there were people and bots here a moment ago.
    expect(phase(room)).toBe('countdown');
  });

  it('gives it up on the spot where a person would not fit', async () => {
    const { open, enter } = harness({ maxPlayersPerRoom: 6 });
    const room = open();
    await enter(room, 'p0');
    run(room, BOT_WAIT_SECONDS + 6);
    for (let i = 1; i < 6; i++) {
      expect(room.isFull).toBe(false);
      await enter(room, `p${i}`);
      expect([room.botCount, room.simulation.players.size]).toEqual([5 - i, 6]);
    }
    expect(room.isFull).toBe(true);
  });

  it('goes home with the last person, and whoever comes next has a round of their own', async () => {
    const { open, enter } = harness();
    const room = open();
    await enter(room, 'ayse');
    run(room, BOT_WAIT_SECONDS + 30);
    expect(phase(room)).toBe('playing');
    room.leave('ayse');
    expect([room.botCount, room.simulation.players.size]).toEqual([0, 0]);
    run(room, 10);
    const next = await enter(room, 'kerem');
    expect(phase(room)).toBe('waiting');
    expect(next.last('welcome')!.players).toHaveLength(1);
    run(room, BOT_WAIT_SECONDS + 6);
    expect([phase(room), room.botCount]).toEqual(['playing', 5]);
  });

  it('is not taken along to the Training Room by a vote', async () => {
    const { open, enter } = harness();
    const room = open();
    await enter(room, 'ayse');
    run(room, BOT_WAIT_SECONDS + 1);
    room.handleVote('ayse', 'training');
    room.startNextRound();
    expect([room.currentModeId, room.botCount, room.simulation.players.size]).toEqual(['training', 0, 1]);
  });

  it('is paid nothing, while the person it played with is', async () => {
    const { open, enter } = harness();
    const room = open();
    const me = await enter(room, 'ayse');
    run(room, BOT_WAIT_SECONDS + 6 + 50);
    room.simulation.endRound('test');
    run(room, 1);
    await vi.waitFor(() => expect(me.last('results')).toBeDefined());
    const { result, rewards } = me.last('results')!;
    expect(result.players).toHaveLength(6);
    expect(Object.keys(rewards)).toEqual(['ayse']);
    expect(rewards.ayse!.coins).toBeGreaterThan(0);
    expect(room.playerProfile('ayse')!.crates.rounds).toBe(1);
  });

  it('leaves a round that somebody new has started alone when the last one’s results run out', async () => {
    const { open, enter } = harness();
    const room = open();
    const me = await enter(room, 'ayse');
    run(room, BOT_WAIT_SECONDS + 10);
    vi.useFakeTimers();
    room.simulation.endRound('test');
    run(room, 1);
    await vi.waitFor(() => expect(me.last('results')).toBeDefined());
    room.leave('ayse');
    await enter(room, 'kerem');
    const theirs = room.simulation;
    vi.advanceTimersByTime(20_000);
    expect(room.simulation).toBe(theirs);
  });
});
