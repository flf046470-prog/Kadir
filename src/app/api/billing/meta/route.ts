import { NextResponse, type NextRequest } from "next/server";
import { requireUser, isUnauthorized, apiError } from "@/auth/guard";
import { tierOf } from "@/db/entitlements";
import { syncMetaMembership } from "@/db/meta-memberships";
import { fetchMetaState, isMetaOwner, metaConfiguration, verifyMetaOwner } from "@/lib/billing/meta";
import { checkRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  const auth = await requireUser();
  if (isUnauthorized(auth)) return auth.response;
  const cfg = metaConfiguration();
  if (!cfg) return apiError("store_unconfigured", 503);
  if (!checkRateLimit(`meta-billing:${auth.user.id}`, { max: 40, windowMs: 60_000 }).allowed) return apiError("rate_limited", 429);
  const body = await request.json().catch(() => null);
  if (!isMetaOwner(body?.ownerId) || typeof body.nonce !== "string" || !body.nonce || body.nonce.length > 4096 ||
      !["check", "restore", "buy"].includes(body.action)) return apiError("invalid_body", 400);
  try {
    if (!await verifyMetaOwner(cfg, body.ownerId, body.nonce)) return apiError("invalid_proof", 403);
    const result = await syncMetaMembership(body.ownerId, auth.user.id, body.action !== "check", () => fetchMetaState(cfg, body.ownerId));
    if (result.kind === "conflict") return apiError("account_conflict", 409);
    const { tier, status, currentPeriodEnd } = result.state;
    return NextResponse.json({
      tier, status, periodEnd: tier === "free" ? null : currentPeriodEnd.toISOString(),
      memberTier: await tierOf(auth.user.id), account: auth.user.displayName
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return apiError("verification_unavailable", 503);
  }
}
