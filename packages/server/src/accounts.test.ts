import { MemorySaveStore } from '@kc/core';
import { describe, expect, it, vi } from 'vitest';
import { AccountService } from './accounts.js';

const DAY = 24 * 3600 * 1000;

describe('a session', () => {
  it('goes on for as long as somebody keeps playing', () => {
    const accounts = new AccountService(new MemorySaveStore(), 's');
    let token = accounts.issueToken('g_1', 0);
    let renewals = 0;
    // Once a week for three years.
    for (let day = 0; day < 3 * 365; day += 7) {
      expect(accounts.verifyToken(token, day * DAY)).toBe('g_1');
      const next = accounts.renew(token, day * DAY);
      if (next) renewals++;
      token = next ?? token;
    }
    expect(renewals).toBeGreaterThan(10);
    expect(renewals).toBeLessThan(40); // and not a new one each time
    expect(accounts.renew(`${token}x`, 3 * 365 * DAY)).toBeNull();
    expect(accounts.renew(token, 5 * 365 * DAY)).toBeNull();
  });
});

describe('a profile two things ask for at once', () => {
  it('is one profile, so neither writes over the other', async () => {
    const store = new MemorySaveStore();
    await new AccountService(store, 's').loadOrCreate('p');
    const accounts = new AccountService(store, 's');
    const [shop, room] = await Promise.all([accounts.loadOrCreate('p'), accounts.loadOrCreate('p')]);
    shop.opals += 100;
    await accounts.save(shop);
    room.coins += 5;
    await accounts.save(room);
    const kept = await store.load('p');
    expect(kept?.opals).toBe(shop.opals);
    expect(kept?.coins).toBe(room.coins);
  });

  it('is made once for somebody new', async () => {
    const accounts = new AccountService(new MemorySaveStore(), 's');
    const [a, b] = await Promise.all([accounts.loadOrCreate('new'), accounts.loadOrCreate('new')]);
    expect(a).toBe(b);
  });
});

describe('a save a room does not wait for', () => {
  it('is tried again until the store takes it', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const store = new MemorySaveStore();
      const accounts = new AccountService(store, 's');
      const profile = await accounts.loadOrCreate('p');
      const down = vi.spyOn(store, 'save').mockRejectedValue(new Error('no database'));
      profile.coins += 50;
      accounts.saveSoon(profile);
      await accounts.flush();
      expect((await store.load('p'))?.coins).toBe(profile.coins - 50);
      down.mockRestore();
      await vi.advanceTimersByTimeAsync(6000);
      expect((await store.load('p'))?.coins).toBe(profile.coins);
    } finally {
      vi.useRealTimers();
    }
  });
});
