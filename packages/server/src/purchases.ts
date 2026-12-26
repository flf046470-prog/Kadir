import type { PlayerProfile } from '@kc/core';
import { applyVerifiedPurchase, getStoreItem, purchaseWithCoins, purchaseWithOpals } from '@kc/core';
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
  /** Resolve to a stable transaction id, or null when the receipt is not valid. */
  verify(itemId: string, receipt: string): Promise<string | null>;
}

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
  /** Take a payment for a player. False where another player has had it. */
  claim(transactionId: string, playerId: string): Promise<boolean>;
}

export class MemoryLedger implements RedemptionLedger {
  private readonly taken = new Map<string, string>();

  async claim(transactionId: string, playerId: string): Promise<boolean> {
    const holder = this.taken.get(transactionId) ?? playerId;
    this.taken.set(transactionId, holder);
    return holder === playerId;
  }
}

export class PurchaseService {
  constructor(
    private readonly verifier: ReceiptVerifier & { platforms?: string[] },
    private readonly ledger: RedemptionLedger = new MemoryLedger(),
  ) {}

  /** The stores whose receipts this server can check, so a page offers only what can be paid for. */
  get platforms(): string[] {
    return this.verifier.platforms ?? [this.verifier.name];
  }

  async purchase(profile: PlayerProfile, itemId: string, receipt: string): Promise<PurchaseOutcome> {
    const item = getStoreItem(itemId);
    if (!item || item.priceCents <= 0) return { ok: false, error: 'unknown-item', granted: [] };
    const transactionId = await this.verifier.verify(itemId, receipt);
    if (!transactionId) return { ok: false, error: 'invalid-receipt', granted: [] };
    // The store has been told it is spent by now. If this process dies before the save, this line is what
    // somebody answering "I paid and got nothing" has to go by.
    console.log(`[purchase] ${itemId} for ${profile.playerId}: ${transactionId}`);
    if (!(await this.ledger.claim(transactionId, profile.playerId))) return { ok: false, error: 'already-redeemed', granted: [] };
    return applyVerifiedPurchase(profile, itemId, transactionId);
  }

  purchaseWithOpals(profile: PlayerProfile, itemId: string): PurchaseOutcome {
    return purchaseWithOpals(profile, itemId);
  }

  purchaseWithCoins(profile: PlayerProfile, itemId: string): PurchaseOutcome {
    return purchaseWithCoins(profile, itemId);
  }
}
