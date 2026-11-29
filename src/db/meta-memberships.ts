import { eq, or } from "drizzle-orm";
import { db } from "./client";
import { metaMemberships } from "./schema";
import { emptyMetaState, type MetaState } from "@/lib/billing/meta";

// Lock before contacting Meta so a delayed status read cannot overwrite a newer renewal or refund.
export async function syncMetaMembership(
  ownerId: string, userId: string | null, claim: boolean, readState: () => Promise<MetaState>
) {
  return db.transaction(async tx => {
    if (userId && claim) {
      await tx.insert(metaMemberships).values({ ownerId, userId }).onConflictDoNothing();
    }
    const byOwner = eq(metaMemberships.ownerId, ownerId);
    const rows = await tx.select().from(metaMemberships)
      .where(userId ? or(byOwner, eq(metaMemberships.userId, userId)) : byOwner)
      .orderBy(metaMemberships.ownerId).for("update");
    if (!rows.length) return { kind: "unlinked" as const, state: emptyMetaState() };
    if (rows.length !== 1 || rows[0].ownerId !== ownerId || (userId && rows[0].userId !== userId)) {
      return { kind: "conflict" as const };
    }
    const state = await readState();
    await tx.update(metaMemberships).set(state).where(byOwner);
    return { kind: "linked" as const, state };
  });
}
