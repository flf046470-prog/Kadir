import { and, eq, gt } from "drizzle-orm";
import { db } from "./client";
import { vrDeviceGrants } from "./schema";

export async function grantVrDevice(userId: string, ownerId: string) {
  const expiresAt = new Date(Date.now() + 2 * 3600000);
  return db.transaction(async tx => {
    await tx.insert(vrDeviceGrants).values({userId,ownerId,expiresAt}).onConflictDoNothing();
    const updated = await tx.update(vrDeviceGrants).set({expiresAt})
      .where(and(eq(vrDeviceGrants.userId,userId),eq(vrDeviceGrants.ownerId,ownerId)))
      .returning({userId:vrDeviceGrants.userId});
    return updated.length === 1;
  });
}
export async function hasVrDevice(userId: string) {
  const active = await db.select({userId:vrDeviceGrants.userId}).from(vrDeviceGrants)
    .where(and(eq(vrDeviceGrants.userId,userId),gt(vrDeviceGrants.expiresAt,new Date())));
  return active.length === 1;
}
