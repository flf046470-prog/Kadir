import { createHmac, timingSafeEqual } from "node:crypto";
import type { Tier } from "./tiers";

const GRAPH = "https://graph.oculus.com";
const PAID_SKUS = new Map<string, "plus" | "vip">([
  ["fiore_plus_monthly", "plus"],
  ["fiore_vip_monthly", "vip"],
  ["fiore_plus_annual", "plus"],
  ["fiore_vip_annual", "vip"]
]);
export const isMetaOwner = (v: unknown): v is string => typeof v === "string" && /^[1-9]\d{0,23}$/.test(v);
export type MetaState = { tier: Tier; status: "active" | "canceled" | "expired"; currentPeriodEnd: Date };
export function emptyMetaState(): MetaState {
  return { tier: "free", status: "expired", currentPeriodEnd: new Date(0) };
}
type Obj = Record<string, unknown>;
function object(v: unknown): Obj {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("Unexpected Meta response");
  return v as Obj;
}

export function metaConfiguration() {
  const appId = process.env.META_APP_ID;
  const secret = process.env.META_APP_SECRET;
  if (!isMetaOwner(appId) || !secret) return null;
  return { appId, secret };
}
export type MetaConfig = NonNullable<ReturnType<typeof metaConfiguration>>;

async function graph(url: URL, options: RequestInit) {
  const r = await fetch(url, { ...options, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(7000) });
  if (!r.ok) throw new Error("Meta service unavailable");
  return object(await r.json());
}
export async function verifyMetaOwner(config: MetaConfig, owner: string, nonce: string) {
  const result = await graph(new URL("/user_nonce_validate", GRAPH), {
    method: "POST",
    body: new URLSearchParams({ access_token: `OC|${config.appId}|${config.secret}`, user_id: owner, nonce })
  });
  if (typeof result.is_valid !== "boolean") throw new Error("Incomplete proof result");
  return result.is_valid;
}

export function selectMetaState(rows: unknown[], owner: string, now: Date): MetaState {
  let best = emptyMetaState();
  for (const value of rows) {
    const row = object(value);
    if (object(row.owner).id !== owner) throw new Error("Unexpected subscription owner");
    if (typeof row.sku !== "string") throw new Error("Missing subscription SKU");
    const [baseSku, suffix, extra] = row.sku.split(":");
    const term = baseSku.endsWith("_monthly") ? "MONTHLY" : "ANNUAL";
    if (extra !== undefined || (suffix !== undefined && suffix !== "SUBSCRIPTION__" + term)) continue;
    const tier = PAID_SKUS.get(baseSku);
    if (!tier) continue;
    if (typeof row.is_active !== "boolean") throw new Error("Missing subscription status");
    if (!row.is_active) continue;
    if (object(row.current_price_term).term !== term) continue;
    const end = typeof row.period_end_time === "string" ? new Date(row.period_end_time) : new Date(NaN);
    if (Number.isNaN(end.getTime())) throw new Error("Missing subscription period");
    if (end <= now || (best.tier === "vip" && tier !== "vip")) continue;
    if (best.tier === tier && best.currentPeriodEnd >= end) continue;
    best = { tier, status: row.cancellation_time ? "canceled" : "active", currentPeriodEnd: end };
  }
  return best;
}

// Follow only the opaque cursor and rebuild the trusted URL on each page.
export async function fetchMetaState(config: MetaConfig, owner: string): Promise<MetaState> {
  const url = new URL("/application/subscriptions", GRAPH);
  url.searchParams.set("owner_id", owner);
  url.searchParams.set("fields", "id,sku,owner{id},is_active,period_end_time,cancellation_time,current_price_term{term}");
  const rows: unknown[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < 12; page++) {
    const result = await graph(url, { headers: { Authorization: `Bearer OC|${config.appId}|${config.secret}` } });
    if (!Array.isArray(result.data)) throw new Error("Incomplete subscription list");
    rows.push(...result.data);
    const paging = result.paging ? object(result.paging) : null;
    if (!paging?.next) return selectMetaState(rows, owner, new Date());
    const cursor = object(paging.cursors).after;
    if (typeof cursor !== "string" || !cursor || seen.has(cursor)) throw new Error("Invalid Meta cursor");
    seen.add(cursor);
    url.searchParams.set("after", cursor);
  }
  throw new Error("Incomplete Meta pagination");
}

export function validMetaSignature(body: Buffer, signature: string | null, secret: string) {
  if (!signature || !/^sha256=[a-f\d]{64}$/i.test(signature)) return false;
  const want = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(want, Buffer.from(signature.slice(7), "hex"));
}

export function metaWebhookOwners(payload: unknown, appId: string): string[] {
  const doc = object(payload);
  const owners = new Set<string>();
  if (doc.object !== "application" || !Array.isArray(doc.entry)) throw new Error("Invalid envelope");
  for (const entry of doc.entry) {
    const e = object(entry);
    if (e.id !== appId) continue;
    if (!Array.isArray(e.changes)) throw new Error("Missing webhook changes");
    for (const item of e.changes) {
      const change = object(item);
      const field = String(change.field);
      if (!field.startsWith("subscription_") && field !== "order_status") continue;
      const value = object(change.value);
      const owner = field.startsWith("subscription_") ? value.owner_id : value.user_id;
      if (!isMetaOwner(owner)) throw new Error("Missing owner");
      owners.add(owner);
    }
  }
  return [...owners];
}
