import type { NextRequest } from "next/server";
import { syncMetaMembership } from "@/db/meta-memberships";
import { fetchMetaState, metaConfiguration, metaWebhookOwners, validMetaSignature } from "@/lib/billing/meta";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const token = process.env.META_WEBHOOK_VERIFY_TOKEN;
  if (!token || q.get("hub.mode") !== "subscribe" || q.get("hub.verify_token") !== token || !q.get("hub.challenge")) {
    return new Response(null, { status: 403 });
  }
  return new Response(q.get("hub.challenge"), { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const cfg = metaConfiguration();
  if (!cfg) return new Response(null, { status: 503 });
  const raw = Buffer.from(await request.arrayBuffer());
  if (!validMetaSignature(raw, request.headers.get("x-hub-signature-256"), cfg.secret)) return new Response(null, { status: 403 });
  let owners: string[];
  try { owners = metaWebhookOwners(JSON.parse(raw.toString("utf8")), cfg.appId); }
  catch { return new Response(null, { status: 400 }); }
  try {
    for (const owner of owners) await syncMetaMembership(owner, null, false, () => fetchMetaState(cfg, owner));
  } catch { return new Response(null, { status: 503 }); }
  return new Response(null, { status: 200 });
}
