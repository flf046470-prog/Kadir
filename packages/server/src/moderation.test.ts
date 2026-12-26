import { describe, expect, it } from 'vitest';
import { AUTO_MUTE_MIN_REPORTERS, FOUNDER_COSMETICS, MODERATOR_COSMETICS, MemorySaveStore, autoMuteThreshold, equipCosmetic, grantContent, migrateProfile, verifiedCosmetics, wearColour } from '@kc/core';
import type { ServerMessage } from '@kc/net';
import { AccountService } from './accounts.js';
import { Leaderboard } from './leaderboard.js';
import { MemoryLeaderboardStore } from './leaderboard-store.js';
import { RoomManager } from './rooms.js';
import type { ClientSocket, Room } from './room.js';
import type { ServerConfig } from './config.js';
import { PERMANENT } from './moderation.js';

const CONFIG: ServerConfig = {
  port: 0,
  host: '127.0.0.1',
  tickRate: 60,
  snapshotRate: 20,
  maxRooms: 20,
  maxPlayersPerRoom: 16,
  botFill: 0,
  dataDir: 'data-test',
  sessionSecret: 'mod-secret',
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
  moderators: new Set(['mod']),
  owners: new Set<string>(),
};

class FakeSocket implements ClientSocket {
  json: ServerMessage[] = [];
  closed: { code?: number; reason?: string } | null = null;
  sendJson(message: ServerMessage): void {
    this.json.push(message);
  }
  sendBinary(): void {}
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  all<T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }>[] {
    return this.json.filter((m) => m.t === type) as Extract<ServerMessage, { t: T }>[];
  }
}

async function setup(ids: string[], owners: string[] = []) {
  const store = new MemorySaveStore();
  const accounts = new AccountService(store, CONFIG.sessionSecret);
  const rooms = new RoomManager({ ...CONFIG, owners: new Set(owners) }, accounts, new Leaderboard(new MemoryLeaderboardStore()));
  const room = rooms.matchmake({ modeId: 'kangaroo-chase' }).room as Room;
  const sockets = new Map<string, FakeSocket>();
  for (const id of ids) {
    const profile = await accounts.loadOrCreate(id, id);
    const socket = new FakeSocket();
    sockets.set(id, socket);
    room.join(socket, profile, 'pc', {}, true);
  }
  return { rooms, room, accounts, sockets, socket: (id: string) => sockets.get(id) as FakeSocket };
}

describe('moderators', () => {
  it('are decided by the server, shown with a badge, and told so in welcome', async () => {
    const { socket } = await setup(['mod', 'ayse']);
    expect(socket('mod').all('welcome')[0]?.isModerator).toBe(true);
    expect(socket('ayse').all('welcome')[0]?.isModerator).toBeUndefined();
    const roster = socket('ayse').all('welcome')[0]?.players ?? [];
    expect(roster.find((p) => p.id === 'mod')?.moderator).toBe(true);
  });

  it('refuses every action from a player who is not a moderator', async () => {
    const { rooms, socket } = await setup(['mod', 'ayse', 'kerem']);
    for (const action of ['kick', 'mute', 'ban'] as const) {
      const result = await rooms.moderation.act('ayse', action, 'kerem', 10);
      expect(result.ok).toBe(false);
    }
    expect(socket('kerem').closed).toBeNull();
  });

  it('kick: removes the player and keeps them out of that room for a while', async () => {
    const { rooms, room, socket } = await setup(['mod', 'ayse', 'kerem']);
    const result = await rooms.moderation.act('mod', 'kick', 'kerem');
    expect(result.ok).toBe(true);
    expect(socket('kerem').closed?.code).toBe(4010);
    expect(socket('kerem').all('sanctioned')[0]?.kind).toBe('kick');
    expect(room.hasPlayer('kerem')).toBe(false);
    expect(rooms.matchmake({ roomCode: room.code, playerId: 'kerem' }).error).toBe('kicked');
    // Public matchmaking sends them somewhere else rather than back in.
    expect(rooms.matchmake({ modeId: 'kangaroo-chase', playerId: 'kerem' }).room?.code).not.toBe(room.code);
    // Everyone else can still join.
    expect(rooms.matchmake({ roomCode: room.code, playerId: 'someone' }).room?.code).toBe(room.code);
  });

  it('ban: survives on the profile, refuses login, and lifts', async () => {
    const { rooms, accounts, socket } = await setup(['mod', 'kerem']);
    await rooms.moderation.act('mod', 'ban', 'kerem', 0, 'slurs');
    expect(socket('kerem').closed?.code).toBe(4011);
    const profile = await accounts.loadOrCreate('kerem');
    expect(profile.banUntil).toBe(PERMANENT);
    expect(rooms.moderation.admit(profile)).toMatch(/banned/);
    await rooms.moderation.act('mod', 'unban', 'kerem');
    expect(rooms.moderation.admit(await accounts.loadOrCreate('kerem'))).toBeNull();
  });

  it('a timed ban expires on its own', async () => {
    const { rooms, accounts } = await setup(['mod', 'kerem']);
    const now = Date.now();
    await rooms.moderation.act('mod', 'ban', 'kerem', 60, 'spamming the voice channel', now);
    const profile = await accounts.loadOrCreate('kerem');
    // When it ends and why, both: a timed ban used to give only the time.
    expect(rooms.moderation.admit(profile, now + 30 * 60_000)).toMatch(/until .*Reason: spamming the voice channel/);
    expect(rooms.moderation.admit(profile, now + 61 * 60_000)).toBeNull();
  });

  it('mute: stops chat, refuses call signalling, hangs up live calls — and unmutes', async () => {
    const { rooms, room, socket } = await setup(['mod', 'ayse', 'kerem']);
    await rooms.moderation.act('mod', 'mute', 'kerem', 10);
    // Live calls end on both sides.
    expect(socket('ayse').all('voice').some((v) => v.fromId === 'kerem' && v.kind === 'leave')).toBe(true);
    expect(socket('kerem').all('voice').some((v) => v.fromId === 'ayse' && v.kind === 'leave')).toBe(true);
    // No new call.
    const before = socket('ayse').all('voice').length;
    room.handleVoiceSignal('kerem', 'ayse', '{"type":"offer"}', 'offer');
    expect(socket('ayse').all('voice').length).toBe(before);
    // No chat.
    room.handleChat('kerem', 'hello');
    expect(socket('kerem').all('chat-rejected').length).toBe(1);
    expect(socket('ayse').all('chat').length).toBe(0);
    await rooms.moderation.act('mod', 'unmute', 'kerem');
    room.handleVoiceSignal('kerem', 'ayse', '{"type":"offer"}', 'offer');
    expect(socket('ayse').all('voice').length).toBe(before + 1);
  });

  it('moderators cannot sanction each other or themselves', async () => {
    const { rooms } = await setup(['mod']);
    expect((await rooms.moderation.act('mod', 'ban', 'mod')).ok).toBe(false);
  });
});

describe('reports', () => {
  it('reach online moderators at once, with names', async () => {
    const { room, socket } = await setup(['mod', 'ayse', 'kerem']);
    expect(room.handleReport('ayse', 'kerem', 'voice-abuse')).toBe(true);
    const pushed = socket('mod').all('mod-report')[0]?.report;
    expect(pushed?.targetName).toBe('kerem');
    expect(pushed?.reporterName).toBe('ayse');
    expect(socket('ayse').all('mod-report')).toHaveLength(0);
  });

  it('auto-mute: needs several different reporters, not one loud one', async () => {
    const ids = ['a', 'b', 'c', 'd', 'target'];
    const { room, rooms } = await setup(ids);
    expect(autoMuteThreshold(ids.length)).toBe(AUTO_MUTE_MIN_REPORTERS);
    // One player reporting over and over is one reporter (and the limiter refuses the repeats).
    for (let i = 0; i < 5; i++) room.handleReport('a', 'target', 'harassment');
    expect(rooms.moderation.isMuted('target')).toBe(false);
    room.handleReport('b', 'target', 'harassment');
    expect(rooms.moderation.isMuted('target')).toBe(false);
    room.handleReport('c', 'target', 'harassment');
    expect(rooms.moderation.isMuted('target')).toBe(true);
  });

  it('in a big room, a few friends cannot mute a stranger by themselves', () => {
    expect(autoMuteThreshold(32)).toBeGreaterThanOrEqual(10);
  });

  it('auto-mute: a party is one reporter, however many of its members report', async () => {
    // In a room this small the threshold is three, so before this a party of three could mute
    // anyone in it — the mass reporting the Meta store reviews of Yeeps and Gym Class describe.
    const ids = ['a', 'b', 'c', 'd', 'e', 'target'];
    const { room, rooms } = await setup(ids);
    for (const id of ['b', 'c']) {
      await rooms.social.requestFriend('a', id);
      await rooms.social.acceptFriend(id, 'a');
      await rooms.social.invite('a', id);
      await rooms.social.acceptInvite(id, rooms.social.partyIdOf('a') as string);
    }
    expect(rooms.social.partyIdOf('c')).toBe(rooms.social.partyIdOf('a'));
    for (const id of ['a', 'b', 'c']) room.handleReport(id, 'target', 'harassment');
    expect(rooms.moderation.isMuted('target')).toBe(false);
    // Two players outside the party make three groups, which is the threshold.
    room.handleReport('d', 'target', 'harassment');
    expect(rooms.moderation.isMuted('target')).toBe(false);
    room.handleReport('e', 'target', 'harassment');
    expect(rooms.moderation.isMuted('target')).toBe(true);
  });
});

describe('a moderator’s coat', () => {
  const coats = MODERATOR_COSMETICS.map((c) => c.id);

  it('is put on by a moderator, and is seen on them', async () => {
    const { room, accounts, socket } = await setup(['ayse']);
    const mod = await accounts.loadOrCreate('mod', 'mod');
    for (const id of coats) expect(equipCosmetic(mod, 'skin', id, 'moderator').ok, id).toBe(true);
    room.join(new FakeSocket(), mod, 'pc', mod.equipped.cosmetics as Record<string, string>, true);
    expect(socket('ayse').all('joined').at(-1)?.player.cosmetics).toEqual({ skin: coats.at(-1) });
  });

  it('is refused to everybody else, however they ask', async () => {
    const { room, accounts, socket } = await setup(['mod']);
    const ayse = await accounts.loadOrCreate('ayse', 'ayse');
    for (const id of coats) {
      expect(equipCosmetic(ayse, 'skin', id).error, id).toBe('not-owned');
      expect(grantContent(ayse, [id]), id).toEqual([]);
      // An id written straight into the save is still not leave to wear it.
      ayse.ownedCosmetics.push(id);
      expect(equipCosmetic(ayse, 'skin', id).error, id).toBe('not-owned');
      room.join(new FakeSocket(), ayse, 'pc', { skin: id }, true);
      expect(socket('mod').all('joined').at(-1)?.player.cosmetics, id).toEqual({});
      room.leave('ayse');
    }
    expect(migrateProfile({ ...ayse }, 'ayse').ownedCosmetics.filter((id) => coats.includes(id))).toEqual([]);
  });

  it('comes off at the next door when they are a moderator no longer', async () => {
    const { rooms, room, accounts, socket } = await setup(['ayse']);
    const kerem = await accounts.loadOrCreate('kerem', 'kerem');
    equipCosmetic(kerem, 'skin', coats[0]!, 'moderator');
    room.join(new FakeSocket(), kerem, 'pc', kerem.equipped.cosmetics as Record<string, string>, true);
    expect(rooms.moderation.isModerator('kerem')).toBe(false);
    expect(socket('ayse').all('joined').at(-1)?.player.cosmetics).toEqual({});
  });
});

describe('a coat changed in the middle of a round', () => {
  it('is seen by the others at once, and only if it may be worn', async () => {
    const { room, socket } = await setup(['ayse', 'kerem']);
    const kerem = room.playerProfile('kerem')!;
    equipCosmetic(kerem, 'skin', 'skin_grey');
    room.redress('kerem');
    expect(socket('ayse').all('joined').at(-1)?.player).toMatchObject({ id: 'kerem', cosmetics: { skin: 'skin_grey' } });
    kerem.equipped.cosmetics.skin = 'skin_gold';
    room.redress('kerem');
    expect(socket('ayse').all('joined').at(-1)?.player.cosmetics).toEqual({});
  });
});

describe('the owner of the server', () => {
  it('makes a moderator from inside the game, who then has the three coats, and unmakes one', async () => {
    const { rooms, room, accounts, socket } = await setup(['boss', 'ayse', 'kerem'], ['boss']);
    const { moderation } = rooms;
    expect(socket('boss').all('welcome')[0]).toMatchObject({ isOwner: true, isModerator: true });
    expect(socket('ayse').all('welcome')[0]?.isOwner).toBeUndefined();
    const live = room.playerProfile('ayse')!;
    const coat = MODERATOR_COSMETICS[0]!.id;
    expect(equipCosmetic(live, 'skin', coat, moderation.rankOf('ayse')).ok).toBe(false);

    expect((await moderation.act('boss', 'appoint', 'ayse')).ok).toBe(true);
    expect(moderation.isModerator('ayse')).toBe(true);
    expect(socket('ayse').all('sanctioned')[0]?.kind).toBe('moderator');
    expect(socket('kerem').all('joined').at(-1)?.player).toMatchObject({ id: 'ayse', moderator: true });
    expect(equipCosmetic(live, 'skin', coat, moderation.rankOf('ayse')).ok).toBe(true);
    room.redress('ayse');
    expect(socket('kerem').all('joined').at(-1)?.player.cosmetics.skin).toBe(coat);

    // Kept on the profile: another server, started later, knows it from there.
    const later = new RoomManager(CONFIG, accounts, new Leaderboard(new MemoryLeaderboardStore()));
    expect(later.moderation.isModerator('ayse')).toBe(false);
    later.moderation.admit(await accounts.loadOrCreate('ayse'));
    expect(later.moderation.isModerator('ayse')).toBe(true);
    expect(migrateProfile(JSON.parse(JSON.stringify(await accounts.loadOrCreate('ayse'))), 'ayse').moderator).toBe(true);

    expect((await moderation.act('boss', 'dismiss', 'ayse')).ok).toBe(true);
    expect(moderation.isModerator('ayse')).toBe(false);
    expect(socket('kerem').all('joined').at(-1)?.player.cosmetics.skin).toBeUndefined();
  });

  it('is the only one who can', async () => {
    const { rooms } = await setup(['boss', 'mod', 'ayse'], ['boss']);
    for (const who of ['mod', 'ayse']) expect((await rooms.moderation.act(who, 'appoint', who === 'ayse' ? 'mod' : 'ayse')).ok, who).toBe(false);
    expect(rooms.moderation.isModerator('ayse')).toBe(false);
    expect((await rooms.moderation.act('boss', 'appoint', 'nobody')).ok).toBe(false);
    expect((await rooms.moderation.act('mod', 'ban', 'boss', 0)).ok).toBe(false);
  });
});

describe('the founder’s own things', () => {
  it('are worn by the founder and by nobody else, a moderator included', async () => {
    const { rooms, room, accounts, socket } = await setup(['ayse'], ['boss']);
    const boss = await accounts.loadOrCreate('boss', 'boss');
    const mod = await accounts.loadOrCreate('mod', 'mod');
    expect([rooms.moderation.rankOf('boss'), rooms.moderation.rankOf('mod'), rooms.moderation.rankOf('ayse')]).toEqual(['founder', 'moderator', 'player']);
    for (const { id, slot } of FOUNDER_COSMETICS) {
      expect(equipCosmetic(boss, slot, id, 'founder').ok, id).toBe(true);
      expect(equipCosmetic(mod, slot, id, 'moderator').error, id).toBe('not-owned');
      expect(grantContent(mod, [id]), id).toEqual([]);
      mod.ownedCosmetics.push(id);
      expect(verifiedCosmetics({ [slot]: id }, mod, 'moderator'), id).toEqual({});
    }
    room.join(new FakeSocket(), boss, 'pc', boss.equipped.cosmetics as Record<string, string>, true);
    expect(socket('ayse').all('joined').at(-1)?.player).toMatchObject({ founder: true, cosmetics: { skin: 'skin_founder', hands: 'hands_hammer' } });
  });

  it('strike before everybody, and a moderator’s ban does not', async () => {
    const { rooms, socket } = await setup(['boss', 'mod', 'ayse', 'kerem'], ['boss']);
    await rooms.moderation.act('mod', 'kick', 'kerem');
    expect(socket('ayse').all('struck')).toHaveLength(0);
    await rooms.moderation.act('boss', 'ban', 'ayse', 0);
    expect(socket('mod').all('struck')).toEqual([{ t: 'struck', playerId: 'ayse' }]);
  });
});

describe('a colour of their own', () => {
  it('is worn as the player mixed it, whatever their client says it is', async () => {
    const { room, socket } = await setup(['ayse', 'kerem']);
    const profile = room.playerProfile('ayse')!;
    for (const bad of ['red', '#12345', '#zzzzzz', '#123456;', 7, null]) expect(wearColour(profile, bad).ok, String(bad)).toBe(false);
    expect(wearColour(profile, '#3A7FD0').ok).toBe(true);
    room.redress('ayse');
    expect(socket('kerem').all('joined').at(-1)?.player.cosmetics).toMatchObject({ skin: 'skin_own', colour: '#3a7fd0' });
    expect(verifiedCosmetics({ skin: 'skin_own', colour: 'url(x)' }, profile).colour).toBe('#3a7fd0');
    expect(verifiedCosmetics({ skin: 'skin_red', colour: '#ffffff' }, profile).colour).toBeUndefined();
  });

  it('and a new name reaches the room at once', async () => {
    const { room, socket } = await setup(['ayse', 'kerem']);
    room.playerProfile('ayse')!.name = 'Zıpzıp';
    room.redress('ayse');
    expect(socket('kerem').all('joined').at(-1)?.player.name).toBe('Zıpzıp');
  });
});
