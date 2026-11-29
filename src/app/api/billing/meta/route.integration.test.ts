import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { createTestUser, resetDatabase } from "@/db/test-helpers";
import { tierOf, tiersOf } from "@/db/entitlements";
import { db } from "@/db/client";
import { subscriptions } from "@/db/schema";
import { GET as challenge, POST as webhook } from "./webhook/route";
import { POST as sync } from "./route";
import * as guard from "@/auth/guard";

const owner = "52341", secret = "test-secret";
function request(action: string, nonce = "verified") {
  return new NextRequest("https://example.test/api/billing/meta", {method:"POST", body:JSON.stringify({ownerId:owner, nonce, action})});
}
function member(id: string) {
  vi.spyOn(guard,"requireUser").mockResolvedValue({user:{id,displayName:"Deniz",email:"d@example.test",locale:"tr"}});
}
let active: boolean;
let available: boolean;
let end: string;
beforeEach(async() => {
  await resetDatabase();
  active = true; available = true; end = "2090-01-02T00:00:00Z";
  vi.stubEnv("META_APP_ID","12345"); vi.stubEnv("META_APP_SECRET",secret);
  vi.stubGlobal("fetch",async (url: URL, opts: RequestInit) => {
    if (url.pathname === "/user_nonce_validate") return Response.json({is_valid:(opts.body as URLSearchParams).get("nonce")==="verified"});
    if (!available) return new Response(null,{status:503});
    return Response.json({data:[{owner:{id:owner},sku:"fiore_plus_annual",is_active:active,
      period_end_time:end,current_price_term:{term:"ANNUAL"}}]});
  });
});
afterEach(()=>{vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();});
describe("Quest billing routes with PostgreSQL", () => {
  it("requires a session and a fresh valid Meta proof before writing access", async()=>{
    vi.spyOn(guard,"requireUser").mockResolvedValue({response:guard.apiError("unauthorized",401)});
    expect((await sync(request("buy"))).status).toBe(401);
    const user = await createTestUser(); member(user);
    expect((await sync(request("buy","invalid"))).status).toBe(403);
    expect(await tierOf(user)).toBe("free");
  });
  it("restores idempotently, protects ownership and combines purchases from different stores",async()=>{
    const one=await createTestUser(), two=await createTestUser(); member(one);
    expect((await (await sync(request("check"))).json()).tier).toBe("free");
    expect((await (await sync(request("buy"))).json()).tier).toBe("plus");
    expect((await (await sync(request("restore"))).json()).tier).toBe("plus");
    expect((await tiersOf([one,two])).get(one)).toBe("plus");
    member(two); expect((await sync(request("restore"))).status).toBe(409);
    member(one);
    await db.insert(subscriptions).values({userId:one,tier:"vip",status:"active",currentPeriodEnd:new Date(end)});
    active=false;
    expect((await (await sync(request("restore"))).json())).toMatchObject({tier:"free",memberTier:"vip"});
    expect(await tierOf(two)).toBe("free");
  });
  it("reconciles signed renewals and revocations while the headset is closed",async()=>{
    const user=await createTestUser(); member(user);
    await sync(request("restore"));
    function notify(sig = true) {
      const body=JSON.stringify({object:"application",entry:[{id:"12345",changes:[{field:"subscription_expired",value:{owner_id:owner}}]}]});
      const signature=createHmac("sha256",secret).update(body).digest("hex");
      return webhook(new NextRequest("https://example.test/hook",{method:"POST",body,headers:{"x-hub-signature-256":sig?"sha256="+signature:"invalid"}}));
    }
    expect((await notify(false)).status).toBe(403);
    available=false; expect((await notify()).status).toBe(503); expect(await tierOf(user)).toBe("plus");
    available=true; active=false; expect((await notify()).status).toBe(200); expect(await tierOf(user)).toBe("free");
    active=true; end="2091-01-02T00:00:00Z"; await notify(); await notify(); expect(await tierOf(user)).toBe("plus");
    expect(await tierOf(user,new Date(end))).toBe("free");
  });
  it("answers the dashboard challenge only with the configured verification token",async()=>{
    vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN","test-verify");
    const url="https://example.test/hook?hub.mode=subscribe&hub.challenge=abc&hub.verify_token=";
    expect((await challenge(new NextRequest(url+"wrong"))).status).toBe(403);
    expect(await (await challenge(new NextRequest(url+"test-verify"))).text()).toBe("abc");
  });
});
