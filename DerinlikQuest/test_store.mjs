// Tests the Quest build's free demo + full-game add-on (game.html LOCK) against a stand-in Meta store:
// window.getDigitalGoodsService and PaymentRequest are replaced, so this checks the game's side of the flow, not Meta's.
//   browser tab (no store)         -> Sakarya ends on the end screen pointing to the Store, no buy button
//   installed, flat, not owned     -> end screen with the buy button; buying carries the run into chapter 2 after a reload
//   installed, in VR, not owned    -> the offer on the panel; a cancelled payment keeps it; buying goes on to chapter 2
//   installed, in VR, declined     -> the end screen with the buy button
//   installed, already owned       -> chapter 2 opens with no offer
// Usage: python3 DerinlikQuest/make_quest.py && node DerinlikQuest/test_store.mjs [web dir]
import { chromium } from 'playwright'; import fs from 'fs'; import http from 'http'; import path from 'path';
const here = new URL('.', import.meta.url).pathname, web = process.argv[2] || here + 'web';
const iwer = fs.readFileSync(here + 'node_modules/iwer/build/iwer.min.js', 'utf8');
const types = { '.html': 'text/html; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };
const srv = http.createServer((q, r) => { let f = path.join(web, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f)); }).listen(8771);
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errs = [];
// the stand-in store; its state lives in sessionStorage so it survives the reload after a purchase
const STORE = `(() => {
  const S = () => JSON.parse(sessionStorage.getItem('fakeStore') || '{"owned":false,"mode":"ok","calls":0}');
  const put = (s) => sessionStorage.setItem('fakeStore', JSON.stringify(s));
  window.__store = { get: S, set: (o) => put({ ...S(), ...o }) };
  window.getDigitalGoodsService = async (url) => {
    if (url !== 'https://quest.meta.com/billing') throw new Error('unknown billing url ' + url);
    return { listPurchases: async () => (S().owned ? [{ itemId: 'derinlik_full', purchaseToken: 'tok' }] : []),
             getDetails: async (ids) => ids.map((id) => ({ itemId: id, title: 'Full game', price: { currency: 'USD', value: '0.99' } })) };
  };
  window.PaymentRequest = class { constructor(m) { this.m = m; }
    async show() { const s = S(); s.calls++; s.method = this.m[0].supportedMethods; s.sku = this.m[0].data.sku; put(s);
      if (s.mode !== 'ok') throw new DOMException('cancelled', 'AbortError');
      put({ ...S(), owned: true }); return { details: { purchaseToken: 'tok' }, complete: async () => { put({ ...S(), completed: true }); } }; } };
})();`;
async function open({ store, vr, preset }) {
  const ctx = await b.newContext({ viewport: { width: 960, height: 540 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  if (preset) await p.addInitScript(`sessionStorage.getItem('fakeStore') || sessionStorage.setItem('fakeStore', ${JSON.stringify(JSON.stringify(preset))});`);
  if (store) await p.addInitScript(STORE);
  if (vr) await p.addInitScript(iwer + `;window.__dev=new IWER.XRDevice(IWER.metaQuest3);__dev.installRuntime({forceInstall:true});__dev.position.set(0,1.6,0);`);
  await p.goto('http://localhost:8771/', { waitUntil: 'commit', timeout: 120000 });
  await p.waitForFunction(() => window.__derinlik, null, { timeout: 120000 });
  return { p, ctx };
}
const G = (p, f, a) => p.evaluate(f, a);
const until = (p, f, ms = 60000) => p.waitForFunction(f, null, { timeout: ms });
async function play(p) { // start a run (the installed app in a headset starts on its own) and leave the basement
  await until(p, () => !!window.__derinlik.state, 60000);
  await p.waitForTimeout(1500);
  await G(p, () => { const d = window.__derinlik; if (!d.state.started) d.begin(null); });
  await until(p, () => window.__derinlik.player.enabled, 60000);
  await G(p, () => window.__derinlik.goChapter(1));
}

{ // 1. browser tab
  const { p, ctx } = await open({ store: false });
  await play(p);
  await until(p, () => !document.getElementById('end').hidden);
  const r = await G(p, () => ({ ch: window.__derinlik.state.chapter, stats: document.getElementById('endStats').textContent, btn: document.getElementById('shopBtn').hidden }));
  ok(r.ch === 0 && /Meta Horizon Store/.test(r.stats) && r.btn, `browser tab: demo ends in Sakarya, "${r.stats}", no buy button`);
  await ctx.close();
}
{ // 2. installed, flat (no headset), not owned: the end screen sells it
  const { p, ctx } = await open({ store: true });
  await play(p);
  await until(p, () => !document.getElementById('end').hidden);
  const r = await G(p, () => ({ stats: document.getElementById('endStats').textContent, btn: document.getElementById('shopBtn').hidden }));
  ok(!r.btn && /0[.,]99/.test(r.stats), `installed, flat: end screen with buy button and the store's price, "${r.stats}"`);
  await Promise.all([p.waitForNavigation({ timeout: 60000 }), p.click('#shopBtn')]);
  await p.waitForFunction(() => window.__derinlik, null, { timeout: 120000 });
  const s = await G(p, () => ({ store: window.__store.get(), save: window.__derinlik.loadSave(), owned: localStorage.getItem('derinlik.full.v1') }));
  ok(s.store.calls === 1 && s.store.sku === 'derinlik_full' && s.store.method === 'https://quest.meta.com/billing' && s.store.completed, 'payment asked once for derinlik_full and completed');
  ok(s.save && s.save.chapter === 1 && s.owned === '1', `after the reload the save continues in chapter 2 (save chapter ${s.save && s.save.chapter}) and ownership is kept`);
  await ctx.close();
}
{ // 3. installed, in VR, not owned: cancel once, then buy
  const { p, ctx } = await open({ store: true, vr: true, preset: { owned: false, mode: 'cancel', calls: 0 } });
  await until(p, () => window.__derinlik.state.started && window.__derinlik.FX.xr.on, 120000);
  ok(true, 'installed app entered the headset by itself');
  await until(p, () => window.__derinlik.player.enabled, 60000);
  await until(p, () => window.__derinlik.shop.price !== '', 30000);
  await G(p, () => window.__derinlik.goChapter(1));
  await until(p, () => window.__derinlik.shop.offer);
  await p.waitForTimeout(500);
  const t1 = await G(p, () => ({ toast: document.getElementById('toast').innerText, end: document.getElementById('end').hidden, xr: window.__derinlik.FX.xr.on, panel: window.__derinlik.FX.xr.parts.panel.visible }));
  ok(t1.end && t1.xr && t1.panel && /DEMO SONU|END OF DEMO/.test(t1.toast) && /0[.,]99/.test(t1.toast), `VR: the offer is on the panel, still in the headset: "${t1.toast}"`);
  await G(p, () => window.__derinlik.shopBuy());
  const t2 = await G(p, () => ({ offer: window.__derinlik.shop.offer, toast: document.getElementById('toast').innerText, ch: window.__derinlik.state.chapter }));
  ok(t2.offer && /tamamlanmadı|not completed/.test(t2.toast) && t2.ch === 0, 'VR: a cancelled payment keeps the offer and stays in Sakarya');
  await G(p, () => { window.__store.set({ mode: 'ok' }); return window.__derinlik.shopBuy(); });
  await until(p, () => window.__derinlik.state.chapter === 1 && window.__derinlik.player.enabled, 60000);
  ok(await G(p, () => window.__derinlik.shop.owned && window.__derinlik.FX.xr.on), 'VR: bought, chapter 2 (Nevşehir) opens in the headset');
  await ctx.close();
}
{ // 4. installed, in VR, declined
  const { p, ctx } = await open({ store: true, vr: true });
  await until(p, () => window.__derinlik.state.started && window.__derinlik.FX.xr.on && window.__derinlik.player.enabled, 120000);
  await G(p, () => window.__derinlik.goChapter(1));
  await until(p, () => window.__derinlik.shop.offer);
  await G(p, () => window.__derinlik.shopDecline());
  await until(p, () => !document.getElementById('end').hidden, 60000);
  ok(await G(p, () => !document.getElementById('shopBtn').hidden && window.__store.get().calls === 0), 'VR: declining ends the demo on the end screen with the buy button, nothing charged');
  await ctx.close();
}
{ // 5. already owned
  const { p, ctx } = await open({ store: true, preset: { owned: true, mode: 'ok', calls: 0 } });
  await until(p, () => window.__derinlik.shop.owned, 30000);
  await play(p);
  await until(p, () => window.__derinlik.state.chapter === 1 && window.__derinlik.player.enabled, 60000);
  ok(await G(p, () => !window.__derinlik.shop.offer && document.getElementById('end').hidden && window.__store.get().calls === 0), 'owner: chapter 2 opens with no offer');
  await ctx.close();
}
console.log('ERRORS', errs.length); errs.slice(0, 8).forEach((e) => console.log('  ', e.slice(0, 200)));
if (errs.length) process.exitCode = 1;
await b.close(); srv.close();
