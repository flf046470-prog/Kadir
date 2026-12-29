import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MemorySaveStore } from '@kc/core';
import type { PlayerProfile } from '@kc/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountService } from './accounts.js';
import { FileLedger } from './persistence.js';
import { MemoryLedger, PurchaseService, StoreSilent } from './purchases.js';
import type { RedemptionLedger } from './purchases.js';
import { MetaHorizonVerifier } from './receipts.js';
import type { HttpClient } from './receipts.js';

/** Meta's side of it: who has bought what and not used it up, and where the line goes dead. */
class Shop implements HttpClient {
  owned = new Map<string, number>();
  clock = 1000;
  asked = 0;
  /** `heard`: the store does as it is told and the answer is lost. `unheard`: it never gets there. */
  fail: { url: 'verify' | 'consume'; how: 'heard' | 'unheard' } | null = null;

  pay(sku: string, user = '7'): string {
    this.owned.set(`${user}/${sku}`, ++this.clock);
    return `meta:${user}`;
  }

  async postForm(url: string, body: Record<string, string>) {
    this.asked++;
    await Promise.resolve();
    const act = url.endsWith('/consume_entitlement') ? 'consume' : 'verify';
    const fails = this.fail?.url === act ? this.fail : null;
    if (fails?.how === 'unheard') throw new StoreSilent('no line');
    const key = `${body.user_id}/${body.sku}`;
    const at = this.owned.get(key);
    if (act === 'consume') this.owned.delete(key);
    if (fails) throw new StoreSilent('no answer');
    return { status: 200, body: at === undefined ? { success: false } : { success: true, grant_time: at } };
  }

  getJson(): never {
    throw new Error('not asked for');
  }
}

/** A server: everything it holds in memory is new, and what it reads and writes is not. */
function server(shop: Shop, disk: { saves: MemorySaveStore; ledger: RedemptionLedger }) {
  const accounts = new AccountService(disk.saves, 'secret');
  const service = new PurchaseService(new MetaHorizonVerifier('app', 's', shop), disk.ledger, {
    current: (id) => accounts.loadOrCreate(id),
    save: (p) => accounts.save(p),
  });
  return { accounts, service, me: () => accounts.loadOrCreate('me') };
}

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe.each(['memory', 'files'])('paying for opals, the payments kept in %s', (kind) => {
  async function setUp() {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let ledger: RedemptionLedger = new MemoryLedger();
    if (kind === 'files') {
      const dir = await mkdtemp(path.join(tmpdir(), 'kc-pay-'));
      dirs.push(dir);
      ledger = new FileLedger(dir);
    }
    const disk = { saves: new MemorySaveStore(), ledger };
    const shop = new Shop();
    const before = (await server(shop, disk).me()).opals;
    const stored = async (): Promise<number> => ((await disk.saves.load('me')) as PlayerProfile).opals - before;
    return { disk, shop, stored };
  }

  it('gives them once, and once more for a second pack', async () => {
    const { disk, shop, stored } = await setUp();
    const { service, me } = server(shop, disk);
    const receipt = shop.pay('opals_100');
    expect(await service.purchase(await me(), 'opals_100', receipt)).toEqual({ ok: true, granted: expect.any(Array) });
    expect((await service.purchase(await me(), 'opals_100', receipt)).ok).toBe(false);
    expect(await stored()).toBe(100);
    shop.pay('opals_100');
    await service.purchase(await me(), 'opals_100', receipt);
    expect(await stored()).toBe(200);
    expect(await disk.ledger.open('me')).toEqual([]);
  });

  it('gives them once to the same receipt sent ten times at the same moment', async () => {
    const { disk, shop, stored } = await setUp();
    const { service, me } = server(shop, disk);
    const receipt = shop.pay('opals_100');
    await Promise.all(Array.from({ length: 10 }, async () => service.purchase(await me(), 'opals_100', receipt)));
    expect(await stored()).toBe(100);
  });

  it.each([
    ['verify', 'heard'],
    ['verify', 'unheard'],
    ['consume', 'heard'],
    ['consume', 'unheard'],
  ] as const)('says so when the store goes quiet (%s, %s), and gives them later', async (url, how) => {
    const { disk, shop, stored } = await setUp();
    const { service, me } = server(shop, disk);
    const receipt = shop.pay('opals_100');
    shop.fail = { url, how };
    expect(await service.purchase(await me(), 'opals_100', receipt)).toEqual({ ok: false, error: 'store-unavailable', granted: [] });
    expect(await stored()).toBe(0);
    // A line that is dead both ways gives nothing. One that only loses the last answer can already be asked.
    const early = await service.recover(await me());
    expect(early.length > 0).toBe(url === 'consume' && how === 'heard');
    shop.fail = null;
    // Pressed again by the player, or found by a server that has been restarted since.
    const other = server(shop, disk);
    if (url === 'consume') await other.service.recover(await other.me());
    else expect((await other.service.purchase(await other.me(), 'opals_100', receipt)).ok).toBe(true);
    expect(await stored()).toBe(100);
    expect(await other.service.recover(await other.me())).toEqual([]);
    expect((await other.service.purchase(await other.me(), 'opals_100', receipt)).ok).toBe(false);
    expect(await stored()).toBe(100);
  });

  it.each(['claim', 'save', 'settle'] as const)('dies at %s, comes back, and gives them exactly once', async (step) => {
    const { disk, shop, stored } = await setUp();
    const receipt = shop.pay('opals_100');
    const dying = server(shop, disk);
    await dying.me();
    const on = step === 'save' ? disk.saves : disk.ledger;
    const real = (on as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[step]!.bind(on);
    const spy = vi.spyOn(on as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>, step).mockImplementation(async (...args) => {
      // The write lands and the process goes before it hears so; a save is lost altogether.
      if (step !== 'save') await real(...args);
      throw new Error('killed');
    });
    await expect(dying.service.purchase(await dying.me(), 'opals_100', receipt)).rejects.toThrow('killed');
    spy.mockRestore();

    const back = server(shop, disk);
    await back.service.recover(await back.me());
    await back.service.purchase(await back.me(), 'opals_100', receipt);
    await back.service.recover(await back.me());
    expect(await stored()).toBe(100);
    expect(shop.owned.size).toBe(0);
    expect(await disk.ledger.open('me')).toEqual([]);
  });

  it('does not take a second pack for the first one, left open', async () => {
    const { disk, shop, stored } = await setUp();
    const first = server(shop, disk);
    const receipt = shop.pay('opals_100');
    shop.fail = { url: 'consume', how: 'heard' };
    await first.service.purchase(await first.me(), 'opals_100', receipt);
    shop.fail = null;
    shop.pay('opals_100');
    const back = server(shop, disk);
    await back.service.recover(await back.me());
    expect(await stored()).toBe(100);
    await back.service.purchase(await back.me(), 'opals_100', receipt);
    expect(await stored()).toBe(200);
  });

  it('gives them to the profile as it is when the store has answered', async () => {
    const { disk, shop, stored } = await setUp();
    const accounts = new AccountService(disk.saves, 'secret');
    const early = await accounts.loadOrCreate('me');
    // The player went into a room while the store was thinking, and the room holds another copy, 40 coins on.
    const inRoom = { ...structuredClone(early), coins: early.coins + 40 };
    const service = new PurchaseService(new MetaHorizonVerifier('app', 's', shop), disk.ledger, {
      current: () => Promise.resolve(inRoom),
      save: (p) => accounts.save(p),
    });
    await service.purchase(early, 'opals_100', shop.pay('opals_100'));
    expect(await stored()).toBe(100);
    expect(((await disk.saves.load('me')) as PlayerProfile).coins).toBe(early.coins + 40);
  });

  it('is not told a big pack was bought because a small one was left open', async () => {
    const { disk, shop } = await setUp();
    const { service, me } = server(shop, disk);
    const receipt = shop.pay('opals_100');
    shop.fail = { url: 'consume', how: 'unheard' };
    await service.purchase(await me(), 'opals_100', receipt);
    shop.fail = null;
    // Asked for one that was never paid for: no, and the small one is still to come.
    expect((await service.purchase(await me(), 'opals_625', receipt)).ok).toBe(false);
    expect(await disk.ledger.open('me')).toHaveLength(1);
  });

  it('has the game for good, never used up, on one account at a time', async () => {
    const { disk, shop } = await setUp();
    const { service, accounts, me } = server(shop, disk);
    const receipt = shop.pay('full_game');
    expect(await service.purchase(await me(), 'full_game', receipt)).toEqual({ ok: true, granted: ['game:full'] });
    expect(shop.owned.size).toBe(1);
    // The headset was wiped: a new account, and the store still knows them.
    const again = await accounts.loadOrCreate('again');
    expect((await service.purchase(again, 'full_game', receipt)).granted).toEqual(['game:full']);
    expect([(await accounts.loadOrCreate('again')).fullGame, (await me()).fullGame]).toEqual([true, false]);
    // And back, as often as they like.
    expect((await service.purchase(await me(), 'full_game', receipt)).granted).toEqual(['game:full']);
    expect([(await accounts.loadOrCreate('again')).fullGame, (await me()).fullGame]).toEqual([false, true]);
    expect((await service.purchase(await me(), 'full_game', 'meta:8')).error).toBe('invalid-receipt');
  });

  it('asks the store nothing for a player with nothing open', async () => {
    const { disk, shop } = await setUp();
    const { service, me } = server(shop, disk);
    expect(await service.recover(await me())).toEqual([]);
    expect(shop.asked).toBe(0);
  });
});
