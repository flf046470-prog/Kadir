import { requireVerifiedUser, isUnauthorized, apiError } from "@/auth/guard";
import { grantVrDevice } from "@/db/vr-grants";
import { isMetaOwner, metaConfiguration, verifyMetaOwner } from "@/lib/billing/meta";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  const auth = await requireVerifiedUser();
  if (isUnauthorized(auth)) return auth.response;
  if (!checkRateLimit("vr-device:"+auth.user.id,{max:12,windowMs:60000}).allowed) return apiError("rate_limited",429);
  const cfg = metaConfiguration();
  if (!cfg) return apiError("store_unconfigured",503);
  const body = await request.json().catch(()=>null);
  if (!isMetaOwner(body?.ownerId) || typeof body.nonce !== "string" || !body.nonce || body.nonce.length>4096) return apiError("invalid_body",400);
  try {
    if (!await verifyMetaOwner(cfg,body.ownerId,body.nonce)) return apiError("invalid_proof",403);
    if (!await grantVrDevice(auth.user.id,body.ownerId)) return apiError("account_conflict",409);
    return Response.json({ok:true},{headers:{"Cache-Control":"no-store"}});
  } catch { return apiError("verification_unavailable",503); }
}
