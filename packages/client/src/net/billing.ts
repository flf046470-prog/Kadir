import { FULL_GAME } from '@kc/core';

/**
 * Paying for opals and for the game, through the store the game was installed from.
 *
 * A page never decides what was paid: `buy` ends in a receipt, the server asks the store about it, and only
 * then are there opals. Nothing here knows a card or an address, which are the store's.
 */
export interface Billing {
  /** What each pack costs here, in the player's own money and words, or null where nothing can be bought. */
  prices(ids: string[]): Promise<Map<string, string> | null>;
  /** The store's own window. Null where the player closed it. */
  buy(id: string): Promise<string | null>;
  /** What the store says this player has that the server may not know of: paid for and never granted, or on a new account. */
  unspent(): Promise<{ id: string; receipt: string }[]>;
}

const META = 'https://quest.meta.com/billing';

interface DigitalGoods {
  getDetails(ids: string[]): Promise<{ itemId: string; price?: { currency: string; value: string } }[]>;
  listPurchases(): Promise<{ itemId: string }[]>;
  getLoggedInUserId?(): Promise<string | number>;
}

/** Only what is used of the page, so a test can stand in for it. */
export interface BillingPage {
  getDigitalGoodsService?: (provider: string) => Promise<DigitalGoods>;
  PaymentRequest?: new (methods: unknown[], details: unknown) => { show(): Promise<{ complete(result: string): Promise<void> }> };
}

/** Meta's, on a headset, in the game as the Horizon Store installs it. Anywhere else there is none. */
export class MetaBilling implements Billing {
  private service: Promise<{ goods: DigitalGoods; user: string } | null> | null = null;

  constructor(private readonly page: BillingPage = globalThis as unknown as BillingPage) {}

  private open(): Promise<{ goods: DigitalGoods; user: string } | null> {
    this.service ??= (async () => {
      if (!this.page.getDigitalGoodsService || !this.page.PaymentRequest) return null;
      const goods = await this.page.getDigitalGoodsService(META);
      // The receipt the server checks is "does this person own this": without the person there is none.
      const user = String((await goods.getLoggedInUserId?.()) ?? '0');
      return /^[1-9][0-9]*$/.test(user) ? { goods, user } : null;
    })().catch(() => null);
    return this.service;
  }

  async prices(ids: string[]): Promise<Map<string, string> | null> {
    const store = await this.open();
    if (!store) return null;
    try {
      const out = new Map<string, string>();
      for (const { itemId, price } of await store.goods.getDetails(ids)) {
        if (price) out.set(itemId, new Intl.NumberFormat(undefined, { style: 'currency', currency: price.currency }).format(Number(price.value)));
      }
      return out.size > 0 ? out : null;
    } catch {
      return null;
    }
  }

  async buy(id: string): Promise<string | null> {
    const store = await this.open();
    if (!store || !this.page.PaymentRequest) return null;
    const request = new this.page.PaymentRequest([{ supportedMethods: META, data: { sku: id } }], { total: { label: 'Total', amount: { currency: 'USD', value: '0' } } });
    let response;
    try {
      response = await request.show();
    } catch (error) {
      if ((error as Error).name === 'AbortError') return null;
      throw error;
    }
    // At once: until it is said, the browser takes no other input. What was paid for is on the player's
    // account whatever comes next, and `unspent` finds it.
    await response.complete('success');
    return `meta:${store.user}`;
  }

  async unspent(): Promise<{ id: string; receipt: string }[]> {
    const store = await this.open();
    if (!store) return [];
    const bought = await store.goods.listPurchases().catch(() => []);
    return bought.filter((p) => p.itemId.startsWith('opals_') || p.itemId === FULL_GAME).map((p) => ({ id: p.itemId, receipt: `meta:${store.user}` }));
  }
}

/** A server that is not a real one says yes to these (`DevReceiptVerifier`); a real one has never heard of them. */
export class PretendBilling implements Billing {
  prices(ids: string[]): Promise<Map<string, string>> {
    return Promise.resolve(new Map(ids.map((id) => [id, 'Pretend'])));
  }
  buy(id: string): Promise<string> {
    return Promise.resolve(`dev:${id}:${crypto.randomUUID()}`);
  }
  unspent(): Promise<[]> {
    return Promise.resolve([]);
  }
}

/**
 * The PC build. Steam sold the game before it ever started, so there is nothing to buy; Steam's client says who
 * is playing (`packaging/steam/main.cjs`), and the server asks Steam whether they have it.
 */
export class SteamBilling implements Billing {
  constructor(private readonly ticket: () => Promise<string | null>) {}
  prices(): Promise<null> {
    return Promise.resolve(null);
  }
  buy(): Promise<null> {
    return Promise.resolve(null);
  }
  async unspent(): Promise<{ id: string; receipt: string }[]> {
    const ticket = await this.ticket().catch(() => null);
    return ticket ? [{ id: FULL_GAME, receipt: `steam:ticket.${ticket}` }] : [];
  }
}

/** Where the launcher left Steam's ticket: a bridge in its own window, or the address of the browser it opened for VR. */
export function steamTicket(page: { kcSteam?: { ticket(): Promise<string | null> }; location?: { hash: string } } = globalThis as never): (() => Promise<string | null>) | null {
  if (page.kcSteam) return () => page.kcSteam!.ticket();
  const given = /[#&]steam=([0-9a-f]+)/i.exec(page.location?.hash ?? '')?.[1];
  return given ? () => Promise.resolve(given) : null;
}

/** The one that can be used here, by what this server can check and what this page can open. */
export function billingFor(platforms: readonly string[], page?: BillingPage): Billing | null {
  const ticket = platforms.includes('steam') ? steamTicket() : null;
  if (ticket) return new SteamBilling(ticket);
  if (platforms.includes('meta')) return new MetaBilling(page);
  return platforms.includes('dev') ? new PretendBilling() : null;
}
