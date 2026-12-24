/**
 * Paying for opals, through the store the game was installed from.
 *
 * A page never decides what was paid: `buy` ends in a receipt, the server asks the store about it, and only
 * then are there opals. Nothing here knows a card or an address, which are the store's.
 */
export interface Billing {
  /** What each pack costs here, in the player's own money and words, or null where nothing can be bought. */
  prices(ids: string[]): Promise<Map<string, string> | null>;
  /** The store's own window. Null where the player closed it. */
  buy(id: string): Promise<string | null>;
  /** Paid for and never granted: the page went away in between, or the server did. */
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
    return bought.filter((p) => p.itemId.startsWith('opals_')).map((p) => ({ id: p.itemId, receipt: `meta:${store.user}` }));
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

/** The one that can be used here, by what this server can check and what this page can open. */
export function billingFor(platforms: readonly string[], page?: BillingPage): Billing | null {
  if (platforms.includes('meta')) return new MetaBilling(page);
  return platforms.includes('dev') ? new PretendBilling() : null;
}
