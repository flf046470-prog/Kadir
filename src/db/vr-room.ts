import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "./client";
import { matches, users, virtualDateInvites as invites, virtualDateUsage } from "./schema";
import { advisoryLockKey } from "./advisory-lock";
import { tierOf, virtualDateAllowance } from "./entitlements";
import { environmentFor } from "@/lib/virtual-dates/environments";

/** Both ids come from independently authenticated sockets. Only the relay calls start. */
export async function authorizeRoom(inviteId: string, members: string[], start = false, now = new Date()) {
  return db.transaction(async tx => {
    const [room] = await tx.select({ invite: invites }).from(invites)
      .innerJoin(matches, and(eq(matches.id, invites.matchId), isNull(matches.closedAt)))
      .where(and(eq(invites.id, inviteId), eq(invites.status, "accepted"))).for("update");
    if (!room) return null;
    const i = room.invite;
    const pair = [i.fromUserId, i.toUserId].sort();
    if (!members.length || members.some(id => !pair.includes(id)) ||
        (start && (new Set(members).size !== 2 || members.length !== 2))) return null;
    const anchor = i.scheduledFor ?? i.respondedAt;
    if (!anchor || now < anchor || now.getTime() - anchor.getTime() >= (i.scheduledFor ? 2 : 24) * 3600000) return null;
    if (!["basic_cafe", "sunset_beach"].includes(i.environment ?? "")) return null;
    const adults = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, pair),
      isNull(users.suspendedAt), isNull(users.deletedAt), sql`${users.birthdate} <= current_date - interval '18 years'`));
    if (adults.length !== 2) return null;
    if (!environmentFor(i.environment, await tierOf(i.fromUserId, now, tx)).ok) return null;
    if (start && !i.roomStartedAt) {
      for (const id of pair) await tx.execute(sql`select pg_advisory_xact_lock(${advisoryLockKey('vdate:' + id)})`);
      for (const id of pair) if (!(await virtualDateAllowance(id, now, tx)).allowed) return null;
      await tx.insert(virtualDateUsage).values(pair.map(userId => ({
        userId, matchId: i.matchId, environment: i.environment, startedAt: now, platform: "quest"
      })));
      await tx.update(invites).set({ roomStartedAt: now }).where(eq(invites.id, inviteId));
    }
    return { environment: i.environment, seat: members[0] === i.fromUserId ? 0 : 1,
      partnerId: members[0] === i.fromUserId ? i.toUserId : i.fromUserId };
  });
}
