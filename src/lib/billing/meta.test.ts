import { describe, expect, it, vi, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import { fetchMetaState, metaWebhookOwners, selectMetaState, validMetaSignature, verifyMetaOwner } from "./meta";

const owner = "54321", cfg = {appId: "12345", secret: "test-only"};
const now = new Date("2026-11-01");
const plus = {owner:{id:owner}, sku:"fiore_plus_annual", current_price_term:{term:"ANNUAL"},
  is_active:true, period_end_time:"2027-01-02T00:00:00+0000"};
const vip = {...plus, sku:"fiore_vip_annual:SUBSCRIPTION__ANNUAL"};
const json = (x: unknown) => Response.json(x);
afterEach(() => vi.unstubAllGlobals());

describe("Meta annual entitlement", () => {
  it("accepts a verified annual term and keeps canceled access until its store expiry", () => {
    expect(selectMetaState([plus], owner, now).tier).toBe("plus");
    expect(selectMetaState([{...vip,cancellation_time:"2026-06-12"}],owner,now)).toMatchObject({tier:"vip",status:"canceled"});
    expect(selectMetaState([vip],owner,new Date("2027-01-02")).tier).toBe("free");
  });
  it("never grants an inactive, unrelated or nonannual plan", () => {
    for (const row of [{...vip,is_active:false},{...plus,sku:"unknown"},{...plus,current_price_term:{term:"MONTHLY"}}]) {
      expect(selectMetaState([row],owner,now).tier).toBe("free");
    }
    expect(selectMetaState([plus,vip],owner,now).tier).toBe("vip");
    expect(selectMetaState([vip,plus],owner,now).tier).toBe("vip");
  });
  it("grants monthly plans only for matching product and billing terms", () => {
    const monthly = {...plus,sku:"fiore_plus_monthly:SUBSCRIPTION__MONTHLY",current_price_term:{term:"MONTHLY"}};
    expect(selectMetaState([monthly],owner,now).tier).toBe("plus");
    expect(selectMetaState([{...monthly,sku:"fiore_vip_monthly"}],owner,now).tier).toBe("vip");
    expect(selectMetaState([{...monthly,sku:"fiore_plus_monthly:SUBSCRIPTION__ANNUAL"}],owner,now).tier).toBe("free");
  });
  it("refuses incomplete records or a response for a different owner", () => {
    for (const row of [{...plus,period_end_time:"invalid"},{...plus,is_active:null},{...plus,owner:{id:"98765"}}]) {
      expect(() => selectMetaState([row],owner,now)).toThrow();
    }
  });
  it("uses a one-use proof for the exact app and owner", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({is_valid:true})).mockResolvedValueOnce(json({is_valid:false}));
    vi.stubGlobal("fetch",f);
    expect(await verifyMetaOwner(cfg,owner,"one")).toBe(true);
    expect(await verifyMetaOwner(cfg,owner,"one")).toBe(false);
    expect(f.mock.calls[0][0].href).toBe("https://graph.oculus.com/user_nonce_validate");
    expect(Object.fromEntries(f.mock.calls[0][1].body)).toEqual({user_id:owner,nonce:"one",access_token:"OC|12345|test-only"});
  });
  it("rebuilds pagination from the cursor on the trusted owner-scoped endpoint", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: URL) => {
      calls.push(url.href);
      return calls.length === 1 ? json({data:[plus],paging:{next:"https://example.test",cursors:{after:"abc"}}})
        : json({data:[{...vip,period_end_time:"2099-12-31T00:00:00Z"}]});
    });
    expect((await fetchMetaState(cfg,owner)).tier).toBe("vip");
    expect(calls.every(x => x.startsWith("https://graph.oculus.com/application/subscriptions?"))).toBe(true);
    expect(new URL(calls[1]).searchParams.get("owner_id")).toBe(owner);
    expect(new URL(calls[1]).searchParams.get("after")).toBe("abc");
  });
  it("does not expire a subscription on store or pagination failure", async () => {
    vi.stubGlobal("fetch", async()=>json({data:[],paging:{next:"x",cursors:{after:"again"}}}));
    await expect(fetchMetaState(cfg,owner)).rejects.toThrow();
    vi.stubGlobal("fetch", async()=>new Response(null,{status:503}));
    await expect(fetchMetaState(cfg,owner)).rejects.toThrow();
  });
  it("authenticates the raw webhook and selects distinct owners solely from this app", () => {
    const changes = [{field:"order_status",value:{user_id:owner}},{field:"subscription_expired",value:{owner_id:owner}}];
    const payload = {object:"application",entry:[{id:cfg.appId,changes},{id:"other",changes}]};
    const body = Buffer.from(JSON.stringify(payload));
    const signature = "sha256="+createHmac("sha256",cfg.secret).update(body).digest("hex");
    expect(validMetaSignature(body,signature,cfg.secret)).toBe(true);
    expect(validMetaSignature(Buffer.from("{}"),signature,cfg.secret)).toBe(false);
    expect(validMetaSignature(body,null,cfg.secret)).toBe(false);
    expect(metaWebhookOwners(payload,cfg.appId)).toEqual([owner]);
    expect(metaWebhookOwners(payload,"unused")).toEqual([]);
  });
});
