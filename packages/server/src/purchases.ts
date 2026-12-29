import type { PlayerProfile } from '@kc/core';
import { FULL_GAME, applyVerifiedPurchase, getStoreItem, purchaseWithCoins, purchaseWithOpals } from '@kc/core';
import type { PurchaseOutcome } from '@kc/core';

/**
 * Store receipt verification.
 *
 * This is the integration point for Google Play / App Store / Meta Horizon receipt validation.
 * The important property — enforced here rather than in the client — is that content is only
 * granted after a verifier says the receipt is genuine, and that a receipt is consumed once.
 */
export interface ReceiptVerifier {
  readonly name: string;
  /**
   * Resolve to a stable transaction id, or null when the store says the receipt is not good. Takes nothing.
   * Throws `StoreSilent` when the store did not say.
   */
  verify(itemId: string, receipt: string): Promise<string | null>;
  /**
   * Tell the store it is used up, for a pack that can be bought again. True once it is. Throws
   * `StoreSilent` when that cannot be known.
   */
  consume?(itemId: string, receipt: string): Promise<boolean>;
}

/** The store gave no answer, which is not the same as a no. */
export class StoreSilent extends Error {}

/**
 * Development verifier: accepts receipts of the form `dev:<itemId>:<nonce>` and refuses to run
 * when NODE_ENV is production, so a real deployment cannot accidentally ship free purchases.
 */
export class DevReceiptVerifier implements ReceiptVerifier {
  readonly name = 'dev';

  constructor(private readonly allow: boolean) {}

  async verify(itemId: string, receipt: string): Promise<string | null> {
    if (!this.allow) return null;
    const parts = receipt.split(':');
    if (parts.length !== 3 || parts[0] !== 'dev' || parts[1] !== itemId) return null;
    return `dev-${itemId}-${parts[2]}`;
  }
}

/**
 * Which player each payment was spent by. A profile knows its own purchases and no other's, so without
 * this one paid receipt was worth its opals to every account it was sent from.
 */
export interface RedemptionLedger {
  /**
   * Take a payment for a player, and keep it open until it is settled. False where another player has had it.
   */
  claim(payment: Payment, playerId: string): Promise<boolean>;
  /** The payments of a player that were taken and never seen through to a saved profile. */
  open(playerId: string): Promise<Payment[]>;
  /** Give something kept for good to the player who asks now. Returns who had it, where that was somebody else. */
  move(transactionId: string, playerId: string): Promise<string | null>;
  /** What was paid for is in the player's saved profile. */
  settle(transactionId: string, playerId: string): Promise<void>;
}

export interface Payment {
  transactionId: string;
  itemId: string;
  receipt: string;
}

export class MemoryLedger implements RedemptionLedger {
  private readonly taken = new Map<string, string>();
  private readonly unsettled = new Map<string, Payment & { playerId: string }>();

  async claim(payment: Payment, playerId: string): Promise<boolean> {
    const holder = this.taken.get(payment.transactionId) ?? playerId;
    this.taken.set(payment.transactionId, holder);
    if (holder !== playerId) return false;
    this.unsettled.set(payment.transactionId, { ...payment, playerId });
    return true;
  }

  async move(transactionId: string, playerId: string): Promise<string | null> {
    const holder = this.taken.get(transactionId) ?? playerId;
    this.taken.set(transactionId, playerId);
    return holder === playerId ? null : holder;
  }

  async open(playerId: string): Promise<Payment[]> {
    return [...this.unsettled.values()].filter((p) => p.playerId === playerId);
  }

  async settle(transactionId: string): Promise<void> {
    this.unsettled.delete(transactionId);
  }
}

/** Where the player's profile is by the time the store has answered, and how it is kept. */
export interface ProfileKeeper {
  current(playerId: string): Promise<PlayerProfile>;
  save(profile: PlayerProfile): Promise<void>;
}

/**
 * Money into opals, once.
 *
 * Four things happen in four places: the store says it was paid, this server writes down whose it is, the
 * store is told it is used up, and the opals are saved. A process can die, and an answer can be lost, between
 * any two of them. So the payment is written down as open *before* the store is told, and is settled only
 * once the opals are saved; whatever is still open is seen through the next time the player is heard of
 * (`recover`). What stops it paying twice is the profile's own list of transactions.
 */
export class PurchaseService {
  /** One at a time for each player: the same payment sent twice at once would be asked about twice. */
  private readonly queue = new Map<string, Promise<unknown>>();

  constructor(
    private readonly verifier: ReceiptVerifier & { platforms?: string[] },
    private readonly ledger: RedemptionLedger = new MemoryLedger(),
    private readonly keeper: ProfileKeeper | null = null,
  ) {}

  /** The stores whose receipts this server can check, so a page offers only what can be paid for. */
  get platforms(): string[] {
    return this.verifier.platforms ?? [this.verifier.name];
  }

  purchase(profile: PlayerProfile, itemId: string, receipt: string): Promise<PurchaseOutcome> {
    return this.inTurn(profile.playerId, () => this.redeem(profile, itemId, receipt));
  }

  private async redeem(profile: PlayerProfile, itemId: string, receipt: string): Promise<PurchaseOutcome> {
    const item = getStoreItem(itemId);
    if (!item || item.priceCents <= 0) return { ok: false, error: 'unknown-item', granted: [] };
    try {
      const transactionId = await this.verifier.verify(itemId, receipt);
      if (!transactionId) {
        // Used up already, perhaps by us, and the answer was what got lost.
        const granted = await this.finishOpen(profile, itemId);
        return granted.length > 0 ? { ok: true, granted } : { ok: false, error: 'invalid-receipt', granted: [] };
      }
      const payment = { transactionId, itemId, receipt };
      if (itemId === FULL_GAME) return await this.hold(profile, payment);
      if (!(await this.ledger.claim(payment, profile.playerId))) return { ok: false, error: 'already-redeemed', granted: [] };
      console.log(`[purchase] ${itemId} for ${profile.playerId}: ${transactionId}`);
      if (this.verifier.consume && !(await this.verifier.consume(itemId, receipt))) throw new StoreSilent('not consumed');
      return await this.grant(profile, payment);
    } catch (error) {
      if (!(error instanceof StoreSilent)) throw error;
      return { ok: false, error: 'store-unavailable', granted: [] };
    }
  }

  /**
   * The game, kept for good and never used up. Somebody who starts over on another account has it there too, and
   * the account it came from no longer does: one copy bought is one played, not one for everybody it is shown to.
   */
  private async hold(profile: PlayerProfile, payment: Payment): Promise<PurchaseOutcome> {
    const before = await this.ledger.move(payment.transactionId, profile.playerId);
    if (before && this.keeper) {
      const other = await this.keeper.current(before);
      other.fullGame = false;
      other.purchases = other.purchases.filter((p) => p.transactionId !== payment.transactionId);
      await this.keeper.save(other);
    }
    return this.grant(profile, payment);
  }

  /**
   * See through what a player paid for and never got. Returns what they were given. Asked each time a
   * profile is opened, so it never throws: a store that is down is asked again next time.
   */
  async recover(profile: PlayerProfile): Promise<string[]> {
    try {
      if ((await this.ledger.open(profile.playerId)).length === 0) return [];
      return await this.inTurn(profile.playerId, () => this.finishOpen(profile));
    } catch (error) {
      console.warn(`[purchase] could not finish a payment for ${profile.playerId}:`, (error as Error).message);
      return [];
    }
  }

  private async finishOpen(profile: PlayerProfile, itemId?: string): Promise<string[]> {
    const granted: string[] = [];
    for (const payment of await this.ledger.open(profile.playerId)) {
      if (itemId && payment.itemId !== itemId) continue;
      if (this.verifier.consume) {
        // Still there to be used: the store was never told, or did not hear. Not there: it was, and this
        // server is the only one that tells it. A later purchase of the same pack is another payment.
        const now = await this.verifier.verify(payment.itemId, payment.receipt);
        if (now === payment.transactionId && !(await this.verifier.consume(payment.itemId, payment.receipt))) throw new StoreSilent('not consumed');
      }
      granted.push(...(await this.grant(profile, payment)).granted);
    }
    return granted;
  }

  /** Into the profile, saved, and only then settled. */
  private async grant(asked: PlayerProfile, { transactionId, itemId }: Payment): Promise<PurchaseOutcome> {
    // The store took its time to answer, and the player may have gone into a room meanwhile.
    const profile = this.keeper ? await this.keeper.current(asked.playerId) : asked;
    const outcome = applyVerifiedPurchase(profile, itemId, transactionId);
    if (!outcome.ok) return outcome;
    await this.keeper?.save(profile);
    await this.ledger.settle(transactionId, profile.playerId);
    return outcome;
  }

  private inTurn<T>(playerId: string, run: () => Promise<T>): Promise<T> {
    const before = this.queue.get(playerId) ?? Promise.resolve();
    const mine = before.then(run, run);
    const over = mine.catch(() => undefined).then(() => {
      if (this.queue.get(playerId) === over) this.queue.delete(playerId);
    });
    this.queue.set(playerId, over);
    return mine;
  }

  purchaseWithOpals(profile: PlayerProfile, itemId: string): PurchaseOutcome {
    return purchaseWithOpals(profile, itemId);
  }

  purchaseWithCoins(profile: PlayerProfile, itemId: string): PurchaseOutcome {
    return purchaseWithCoins(profile, itemId);
  }
}
