/* Full-game purchase gate with a mock Digital Goods service: node tools/iap_test.cjs */
const { chromium } = require('playwright');
const serve = require('./serve.cjs');
let fail = 0; const check = (n, ok, d) => { if (!ok) fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); };
(async () => {
  const srv = await serve(8792), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const run = async (mode, fn) => {
    const ctx = await browser.newContext({ viewport: { width: 480, height: 240 } }), page = await ctx.newPage(); page.setDefaultTimeout(100000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await ctx.addInitScript((mode) => {
      if (mode !== 'other') window.ANTARKTIKA_IAP = { sku: 'tam_oyun' };
      window.__m = { bought: false, pay: 'cancel', sku: null };
      if (mode === 'store' || mode === 'unlisted') window.getDigitalGoodsService = async () => ({ listPurchases: async () => (window.__m.bought ? [{ itemId: 'tam_oyun', purchaseToken: 't' }] : []), getDetails: async () => (mode === 'store' ? [{ itemId: 'tam_oyun', price: { currency: 'USD', value: '9.99' } }] : []) });
      window.PaymentRequest = class { constructor(m) { window.__m.sku = m[0].data.sku; } async show() { if (window.__m.pay === 'cancel') throw new DOMException('cancel', 'AbortError'); window.__m.bought = true; return { details: { purchaseToken: 't' }, complete: async (r) => { window.__m.done = r; } }; } };
    }, mode);
    await page.goto('http://localhost:8792/index.html?forcewebgl=1');
    await page.waitForFunction(() => window.ANTARKTIKA3D && ANTARKTIKA3D.status === 'ready');
    await page.evaluate(() => { window.go = () => { const a = ANTARKTIKA3D.world.anchors.find((q) => q.id === 'glyph'); ICEWALK_ENGINE.continueFrom({ player: { x: a.x, z: a.z }, mission: 4, choice: 'warn' }, () => { ICEWALK_PROLOGUE.restore({ active: false, stage: -1, completed: true }); ANTARKTIKA3D.restore({ power: true, freqSolved: true, crystals: 3, caveSolved: true, glyphRead: true, ch2: true, tutorial: {} }); }); ANTARKTIKA3D.interact(a.x, a.z); return look(); };
      window.look = () => ({ hall: ANTARKTIKA3D.serialize().inHall, buttons: [...document.querySelectorAll('#a3dChoice button')].map((b) => b.textContent), toast: document.getElementById('notice').textContent });
      window.pick = async (i) => { document.querySelectorAll('#a3dChoice button')[i].click(); await new Promise((r) => setTimeout(r, 100)); return look(); }; });
    await fn(page, (f, a) => page.evaluate(f, a)); check(mode + ': no page errors', !errs.length, errs); await ctx.close();
  };
  await run('store', async (page, ev) => {
    let r = await ev(() => go()); check('chapter 3 door shows the offer with the store price', !r.hall && r.buttons.length === 3 && /9[.,]99/.test(r.buttons[0]), r);
    r = await ev(() => pick(0)); check('cancelled payment: still locked, player told', !r.hall && /TAMAMLANMADI/.test(r.toast), r);
    await ev(() => go()); r = await ev(() => pick(1)); check('restore without a purchase', !r.hall && /BULUNAMADI/.test(r.toast), r);
    await ev(() => go()); r = await ev(() => pick(2)); check('"later" just closes', !r.hall && !r.buttons.length);
    await ev(() => { window.__m.pay = 'ok'; go(); }); r = await ev(() => pick(0)); const m = await ev(() => window.__m); check('payment opens chapter 3', r.hall && m.sku === 'tam_oyun' && m.done === 'success', { r, m });
    check('no second offer', (await ev(() => go())).hall);
    await ev(() => { window.__m.bought = false; localStorage.removeItem('antarktika.full.v1'); ANTARKTIKA_STORE.owned = false; }); await ev(() => go()); await ev(() => { window.__m.bought = true; }); check('restore finds an earlier purchase', (await ev(() => pick(1))).hall);
  });
  await run('unlisted', async (p, ev) => check('add-on not created yet: nothing is locked', (await ev(() => go())).hall));
  await run('offline', async (p, ev) => { let r = await ev(() => go()); r = await ev(() => pick(0)); check('store unreachable: clear message', !r.hall && /ULAŞILAMADI/.test(r.toast), r); });
  await run('other', async (p, ev) => check('iOS / Steam builds have no purchase gate', (await ev(() => go())).hall));
  await browser.close(); srv.close(); console.log('failed', fail); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
