import { FREE_MAP, FULL_GAME_ITEM, MemorySaveStore, listStoreItems, registerStoreItems, validateCatalog } from '@kc/core';
import type { Selling } from '@kc/core';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountService } from './accounts.js';
import { loadConfig } from './config.js';
import { Leaderboard } from './leaderboard.js';
import { MemoryLeaderboardStore } from './leaderboard-store.js';
import { RoomManager } from './rooms.js';

function server(selling: Selling) {
  const accounts = new AccountService(new MemorySaveStore(), 'secret');
  return { accounts, rooms: new RoomManager({ ...loadConfig(), selling }, accounts, new Leaderboard(new MemoryLeaderboardStore())) };
}

afterEach(() => delete process.env.KC_SELL_FULL_GAME);

describe('the game, where it is sold', () => {
  it('is not, until the server is told so', () => {
    expect(loadConfig().selling).toBe('no');
    process.env.KC_SELL_FULL_GAME = 'yes please';
    expect(loadConfig().selling).toBe('no');
    process.env.KC_SELL_FULL_GAME = 'all';
    expect(loadConfig().selling).toBe('all');
    expect(server('no').rooms.matchmake({ modeId: 'bunyip', levelId: 'glacier-world' }).room).toBeDefined();
  });

  it('keeps some games on one map for everybody, and the rest for whoever has it', () => {
    const { rooms } = server('part');
    expect(rooms.matchmake({ modeId: 'freeze-tag', levelId: FREE_MAP }).room).toBeDefined();
    expect(rooms.matchmake({ modeId: 'freeze-tag', levelId: 'glacier-world' }).error).toBe('full-game');
    expect(rooms.matchmake({ modeId: 'bunyip' }).error).toBe('full-game');
    expect(rooms.matchmake({ modeId: 'bunyip', createPrivate: true }).error).toBe('full-game');
    // House rules on a free game do not name another one.
    expect(rooms.matchmake({ modeId: 'boxing', createPrivate: true, modeConfig: { base: 'infection' } }).error).toBe('full-game');
    expect(rooms.matchmake({ modeId: 'bunyip', fullGame: true }).room).toBeDefined();
  });

  it('lets a friend into the room of somebody who has it, unless nothing is played without', () => {
    const part = server('part').rooms;
    const room = part.matchmake({ modeId: 'bunyip', createPrivate: true, fullGame: true }).room!;
    expect(part.matchmake({ roomCode: room.code }).room).toBe(room);

    const all = server('all').rooms;
    const sold = all.matchmake({ createPrivate: true, fullGame: true }).room!;
    expect(all.matchmake({ roomCode: sold.code }).error).toBe('full-game');
    expect(all.matchmake({ modeId: 'training', levelId: FREE_MAP }).error).toBe('full-game');
    expect(all.matchmake({ roomCode: sold.code, fullGame: true }).room).toBe(sold);
  });

  it('cannot be voted into by somebody without it', async () => {
    const { rooms, accounts } = server('part');
    const room = rooms.matchmake({ modeId: 'boxing' }).room!;
    const voted = async (id: string, fullGame: boolean, modeId: string) => {
      const said: { t: string; votes?: Record<string, number> }[] = [];
      room.join({ sendJson: (m) => said.push(m as never), sendBinary() {}, close() {} }, Object.assign(await accounts.loadOrCreate(id), { fullGame }), 'pc', {}, true);
      room.handleVote(id, modeId);
      return JSON.stringify(said.at(-1));
    };
    expect(await voted('free', false, 'bunyip')).not.toContain('"bunyip":1');
    expect(await voted('free2', false, 'freeze-tag')).toContain('"freeze-tag":1');
    expect(await voted('has', true, 'bunyip')).toContain('"bunyip":1');
  });

  it('is the one thing but opals that may cost money', () => {
    expect(listStoreItems().find((i) => i.id === 'full_game')).toEqual(FULL_GAME_ITEM);
    expect(validateCatalog()).toEqual([]);
    try {
      registerStoreItems([{ ...FULL_GAME_ITEM, grants: ['game:full', 'coins:5000'] }]);
      expect(validateCatalog()).not.toEqual([]);
    } finally {
      registerStoreItems([FULL_GAME_ITEM]);
    }
  });
});
