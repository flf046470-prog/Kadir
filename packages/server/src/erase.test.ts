import { createServer } from 'node:http';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { AccountService } from './accounts.js';
import { loadConfig } from './config.js';
import { createHttpHandler } from './http.js';
import { FileLeaderboardStore } from './leaderboard-store.js';
import { Leaderboard } from './leaderboard.js';
import { FileSaveStore } from './persistence.js';
import { DevReceiptVerifier, PurchaseService } from './purchases.js';
import type { ClientSocket } from './room.js';
import { RoomManager } from './rooms.js';

const closing: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

/** A server over real files, because a file that comes back is what this is about. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'kc-erase-'));
  closing.push(() => rm(dir, { recursive: true, force: true }));
  const config = { ...loadConfig(), dataDir: dir, botFill: 0 };
  const store = new FileSaveStore(dir);
  const accounts = new AccountService(store, 'erase-test');
  const leaderboard = new Leaderboard(new FileLeaderboardStore(dir));
  const rooms = new RoomManager(config, accounts, leaderboard);
  const handler = createHttpHandler({ config, accounts, rooms, leaderboard, purchases: new PurchaseService(new DevReceiptVerifier(true)) });
  const http = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  closing.push(() => void http.close());
  const base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const erase = (token: string, body: unknown = { confirm: 'delete' }) =>
    fetch(`${base}/api/profile/delete`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const profile = (token: string) => fetch(`${base}/api/profile`, { headers: { authorization: `Bearer ${token}` } });
  return { dir, store, accounts, leaderboard, rooms, erase, profile };
}

function socket(): ClientSocket & { code?: number } {
  const s: ClientSocket & { code?: number } = { sendJson() {}, sendBinary() {}, close: (code) => void (s.code = code) };
  return s;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('erasing an account', () => {
  it('leaves no file, though its player was in a round and the room saves whoever leaves it', async () => {
    const s = await setup();
    const ann = await s.accounts.createGuest('Ann');
    const wire = socket();
    s.rooms.matchmake({ playerId: ann.playerId }).room!.join(wire, (await s.accounts.find(ann.playerId))!, 'pc', {}, true);
    expect((await s.erase(ann.token)).status).toBe(200);
    await settle();
    expect(wire.code).toBe(4012);
    expect(await s.store.load(ann.playerId)).toBeNull();
    expect((await readdir(s.dir, { recursive: true })).filter((f) => f.includes(ann.playerId))).toEqual([]);
    // Nor does anything that was still holding the profile and saves it late,
    await s.accounts.save(ann.profile);
    expect(await s.store.load(ann.playerId)).toBeNull();
    // nor the key that is still out there, which would make a new one under the same number.
    expect((await s.profile(ann.token)).status).toBe(401);
    expect(await s.store.load(ann.playerId)).toBeNull();
  });

  it('goes from its friends’ lists and off the record boards', async () => {
    const s = await setup();
    const [ann, bo, cy] = await Promise.all(['Ann', 'Bo', 'Cy'].map((n) => s.accounts.createGuest(n)));
    await s.rooms.social.requestFriend(ann!.playerId, bo!.playerId);
    await s.rooms.social.acceptFriend(bo!.playerId, ann!.playerId);
    await s.rooms.social.requestFriend(cy!.playerId, ann!.playerId);
    const time = (playerId: string, ticks: number) => s.leaderboard.submit('jungle-world', { playerId, name: 'x', animalId: 'kangaroo', ticks, at: 1 });
    await time(ann!.playerId, 100);
    await time(bo!.playerId, 200);

    expect((await s.erase(ann!.token)).status).toBe(200);
    expect((await s.accounts.find(bo!.playerId))?.friendIds).toEqual([]);
    expect((await s.accounts.find(cy!.playerId))?.friendRequestsOut).toEqual([]);
    expect((await new Leaderboard(new FileLeaderboardStore(s.dir)).top('jungle-world')).map((e) => e.playerId)).toEqual([bo!.playerId]);
  });

  it('does not lift a ban, and keeps nothing else beside it', async () => {
    const s = await setup();
    const ann = await s.accounts.createGuest('Ann');
    const until = Date.now() + 3_600_000;
    await s.accounts.save({ ...(await s.accounts.find(ann.playerId))!, banUntil: until, sanctionReason: 'slurs', coins: 900 });
    expect((await s.erase(ann.token)).status).toBe(200);
    const left = await s.store.load(ann.playerId);
    expect(left).toMatchObject({ banUntil: until, sanctionReason: 'slurs', name: 'Roo' });
    expect(left?.coins).not.toBe(900);
  });

  it('is not done by a request that does not say so, and can be asked for again if it fails', async () => {
    const s = await setup();
    const ann = await s.accounts.createGuest('Ann');
    expect((await s.erase(ann.token, {})).status).toBe(400);
    expect(await s.store.load(ann.playerId)).not.toBeNull();

    const real = s.store.delete.bind(s.store);
    s.store.delete = () => Promise.reject(new Error('disk'));
    expect((await s.erase(ann.token)).ok).toBe(false);
    s.store.delete = real;
    expect((await s.erase(ann.token)).status).toBe(200);
    expect(await s.store.load(ann.playerId)).toBeNull();
  });
});
