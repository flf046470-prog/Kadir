import { NextResponse } from "next/server";
import { metaConfiguration } from "@/lib/billing/meta";

export const dynamic = "force-dynamic";
// No member session is required at headset startup. The only public field is the Horizon app ID.
export function GET() {
  const config = metaConfiguration();
  return config
    ? NextResponse.json({ appId: config.appId }, { headers: { "Cache-Control": "no-store" } })
    : NextResponse.json({ error: "store_unconfigured" }, { status: 503, headers: { "Cache-Control": "no-store" } });
}
