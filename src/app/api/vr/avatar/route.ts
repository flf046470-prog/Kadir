import { eq } from "drizzle-orm";
import { requireUser, isUnauthorized, apiError } from "@/auth/guard";
import { db } from "@/db/client";
import { profiles } from "@/db/schema";

export async function GET() {
  const auth = await requireUser();
  if (isUnauthorized(auth)) return auth.response;
  const [profile] = await db.select({ style: profiles.avatarStyle }).from(profiles).where(eq(profiles.userId, auth.user.id));
  return Response.json(profile ?? { style: 0 }, { headers: { "Cache-Control": "private, no-store" } });
}
export async function PUT(request: Request) {
  const auth = await requireUser();
  if (isUnauthorized(auth)) return auth.response;
  const style = (await request.json().catch(() => null))?.style;
  if (!Number.isInteger(style) || style < 0 || style > 255) return apiError("invalid_style", 400);
  await db.update(profiles).set({ avatarStyle: style }).where(eq(profiles.userId, auth.user.id));
  return Response.json({ style });
}
