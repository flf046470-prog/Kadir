import { describe, expect, it, vi } from 'vitest';
import { MetaBilling, PretendBilling, SteamBilling, billingFor, steamTicket } from './billing.js';
import type { BillingPage } from './billing.js';

function headset(over: { user?: string | number; show?: () => Promise<never>; owned?: string[] } = {}) {
  const complete = vi.fn(async () => undefined);
  const asked: unknown[] = [];
  const page: BillingPage = {
    getDigitalGoodsService: async (provider) => {
      asked.push(provider);
      return {
        getDetails: async (ids) => ids.map((itemId) => ({ itemId, price: { currency: 'USD', value: '1.99' } })),
        listPurchases: async () => (over.owned ?? []).map((itemId) => ({ itemId })),
        getLoggedInUserId: async () => over.user ?? '123456',
      };
    },
    PaymentRequest: class {
      constructor(methods: unknown[]) {
        asked.push(methods);
      }
      show = over.show ?? (async () => ({ complete }));
    } as unknown as NonNullable<BillingPage['PaymentRequest']>,
  };
  return { page, complete, asked };
}

describe('a game bought on Steam', () => {
  it('is shown to the server by the ticket the launcher left, in its window or in the browser opened for VR', async () => {
    const inWindow = steamTicket({ kcSteam: { ticket: async () => 'ab12' }, location: { hash: '' } })!;
    const inBrowser = steamTicket({ location: { hash: '#steam=cd34' } })!;
    expect(await new SteamBilling(inWindow).unspent()).toEqual([{ id: 'full_game', receipt: 'steam:ticket.ab12' }]);
    expect(await new SteamBilling(inBrowser).unspent()).toEqual([{ id: 'full_game', receipt: 'steam:ticket.cd34' }]);
    expect(steamTicket({ location: { hash: '#room=KANG' } })).toBeNull();
    expect(await new SteamBilling(async () => null).unspent()).toEqual([]);
  });
});

describe('paying on a headset', () => {
  it('finds a game bought before, which the store keeps', async () => {
    expect(await new MetaBilling(headset({ owned: ['full_game', 'other'] }).page).unspent()).toEqual([{ id: 'full_game', receipt: 'meta:123456' }]);
  });

  it('opens the store on the pack that was pressed, and brings back a receipt the server can check', async () => {
    const { page, complete, asked } = headset();
    expect(await new MetaBilling(page).buy('opals_220')).toBe('meta:123456');
    expect(asked).toEqual(['https://quest.meta.com/billing', [{ supportedMethods: 'https://quest.meta.com/billing', data: { sku: 'opals_220' } }]]);
    expect(complete).toHaveBeenCalledWith('success');
  });

  it('shows the store’s own price', async () => {
    expect((await new MetaBilling(headset().page).prices(['opals_100']))?.get('opals_100')).toMatch(/1[.,]99/);
  });

  it('treats a closed window as a change of mind, and anything else as a fault', async () => {
    const closed = headset({ show: () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })) });
    expect(await new MetaBilling(closed.page).buy('opals_100')).toBeNull();
    const broken = headset({ show: () => Promise.reject(new Error('offline')) });
    await expect(new MetaBilling(broken.page).buy('opals_100')).rejects.toThrow('offline');
  });

  it('finds what was paid for and never handed over', async () => {
    expect(await new MetaBilling(headset({ owned: ['opals_350', 'something_else'] }).page).unspent()).toEqual([{ id: 'opals_350', receipt: 'meta:123456' }]);
  });

  it('offers nothing where nothing can be paid: a browser, or nobody signed in', async () => {
    expect(await new MetaBilling({}).prices(['opals_100'])).toBeNull();
    expect(await new MetaBilling(headset({ user: 0 }).page).prices(['opals_100'])).toBeNull();
    expect(await new MetaBilling({}).unspent()).toEqual([]);
  });

  it('goes by what the server can check', () => {
    expect(billingFor([])).toBeNull();
    expect(billingFor(['steam'])).toBeNull();
    expect(billingFor(['dev', 'meta'])).toBeInstanceOf(MetaBilling);
    expect(billingFor(['dev'])).toBeInstanceOf(PretendBilling);
  });
});
