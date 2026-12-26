// Tests the three-game app against a stand-in StoreKit (the native plugin is replaced, so this checks the game's side only).
//   node DerinlikUcleme/test_app.mjs <menu|gate|packs|modes|rtl> [folder for pictures]      (after python3 DerinlikUcleme/make.py)
import { createRequire } from 'module'; import fs from 'fs'; import http from 'http'; import path from 'path';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = new URL('.', import.meta.url).pathname, web = here + 'www', part = process.argv[2], shots = process.argv[3]; if (shots) fs.mkdirSync(shots, { recursive: true });
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, r) => { let f = path.join(web, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html'; if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
await new Promise((r) => srv.once('listening', r)); const URL0 = `http://localhost:${srv.address().port}/`;
let bad = 0, n = 0; const errs = [], ok = (c, m) => { n++; if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
// the stand-in for ios/App/App/DerinlikPlugin.swift; what is owned lives in localStorage under a key that is not the game's
const NATIVE = `(() => { const S = () => JSON.parse(localStorage.getItem('fake') || '{"ids":[],"mode":"purchased","log":[],"backup":null}'), put = (o) => localStorage.setItem('fake', JSON.stringify({ ...S(), ...o }));
  window.__fake = { get: S, set: put, fire: null };
  window.Capacitor = { isNativePlatform: () => true, addListener: (p, e, cb) => { window.__fake.fire = cb; }, nativePromise: async (plugin, method, o = {}) => { const s = S(); if (method !== 'backup' && method !== 'haptic') put({ log: [...s.log, method + (o.id ? ':' + o.id : '')] });
    if (method === 'owned') return { ids: S().ids }; if (method === 'products') return { items: o.ids.map((id) => ({ id, title: id, currency: 'USD', value: '0.99' })) };
    if (method === 'buy') { if (S().mode === 'purchased') put({ ids: [...new Set([...S().ids, o.id])] }); return { state: S().mode }; }
    if (method === 'backup') { put({ backup: o.data }); return {}; } if (method === 'restoreBackup') return { data: S().backup }; if (method === 'haptic') { window.__hap = (window.__hap || 0) + 1; return {}; } return {}; } }; })();`;
async function page({ w = 932, h = 430, touch = true, set = {}, lang = 'tr', url = '' } = {}) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch }), p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.addInitScript(NATIVE); await p.addInitScript(`if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i', 1); for (const [k, v] of Object.entries(${JSON.stringify({ 'derinlik.lang': lang, ...set })})) localStorage.setItem(k, v); }`);
  await p.goto(URL0 + url, { waitUntil: 'load', timeout: 60000 }); return p;
}
const until = (p, f, a, ms = 45000) => p.waitForFunction(f, a, { timeout: ms, polling: 200 }).then(() => true, () => false), ev = (p, f, a) => p.evaluate(f, a), shot = async (p, name) => { if (shots) await p.screenshot({ path: `${shots}/${part}_${name}.png`, timeout: 60000 }); };
const game = async (p) => { ok(await until(p, () => window.__derinlik && window.__passes), 'the game page opens');  };
const play = async (p, btn = 'startBtn') => { await ev(p, (id) => document.getElementById(id).click(), btn); ok(await until(p, () => window.__derinlik.player.enabled), 'playing'); };
const owned = (...ids) => ({ fake: JSON.stringify({ ids, mode: 'purchased', log: [], backup: null }) });
const PARTS = {
  async menu() {
    const p = await page(); ok(await until(p, () => /0,99|0\.99/.test(document.getElementById('fullBtn').textContent)), 'the price comes from the store'); await shot(p, '1_locked');
    ok(await ev(p, () => document.querySelectorAll('.door.shut').length) === 2, 'the second and third game are locked');
    ok(await ev(p, () => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight + 1), 'the menu fits a phone on its side');
    await p.click('.door:nth-child(3)'); ok(await ev(p, () => document.getElementById('store').open), 'a locked door opens the store'); await shot(p, '2_store');
    ok(await ev(p, () => document.querySelectorAll('#sList .buy').length) === 6, 'six things to buy');
    await ev(p, () => window.__fake.set({ mode: 'userCancelled' })); await p.click('#sList .full .buy'); await p.waitForTimeout(300); ok(await ev(p, () => !JSON.parse(localStorage.getItem('derinlik.full.v1') || 'null')), 'a cancelled payment unlocks nothing');
    await ev(p, () => window.__fake.set({ mode: 'purchased' })); await p.click('#sList .full .buy'); await until(p, () => !document.querySelector('.door.shut')); ok(await ev(p, () => !document.querySelector('.door.shut') && document.getElementById('offer').hidden), 'one purchase opens all three games');
    await ev(p, () => document.querySelector('#store [data-close]').click()); await shot(p, '3_open'); await p.click('.door:nth-child(3)'); ok(await ev(p, () => document.querySelectorAll('#gList .it').length) === 7, 'the third game lists seven chapters'); await shot(p, '4_chapters');
    await ev(p, () => { document.querySelector('#game [data-close]').click(); document.getElementById('badgesBtn').click(); }); ok(await ev(p, () => document.querySelectorAll('#bList .it').length) === 10, 'ten achievements'); await shot(p, '5_badges');
    await ev(p, () => { window.__fake.set({ ids: [] }); window.__fake.fire(); }); await until(p, () => document.querySelector('.door.shut')); ok(await ev(p, () => document.querySelectorAll('.door.shut').length) === 2, 'a refund locks them again');
    await ev(p, () => { window.__fake.set({ ids: ['derinlik_full'] }); document.getElementById('restoreBtn').click(); }); ok(await until(p, () => !document.querySelector('.door.shut')), 'restoring purchases opens them');
    ok(await ev(p, () => window.__fake.get().log.includes('restore')), 'restore asks the store');
    await ev(p, () => { localStorage.setItem('derinlik.save.v2', '{"v":2,"chapter":0}'); }); await p.waitForTimeout(1100); ok(await ev(p, () => /derinlik\.save\.v2/.test(window.__fake.get().backup || '')), 'the save is copied outside the web view');
    const s = await page({ w: 1376, h: 1032 }); await s.waitForTimeout(500); await shot(s, '6_ipad'); ok(await ev(s, () => document.documentElement.scrollHeight <= innerHeight + 1), 'the menu fits an iPad');
  },
  async gate() {
    const p = await page({ url: 'g1.html' }); await game(p); await play(p); await shot(p, '1_play'); await ev(p, () => window.__derinlik.goChapter(1)); ok(await until(p, () => !document.getElementById('end').hidden), 'the free chapter ends on the end screen'); await p.waitForTimeout(400); await shot(p, '2_end');
    ok(await ev(p, () => window.__derinlik.state.chapter === 0 && !document.getElementById('shopBtn').hidden && /0,99|0\.99/.test(document.getElementById('endStats').textContent)), 'with the offer and the store price');
    ok(await ev(p, () => !/Meta|Quest|Steam|Horizon/.test(document.body.innerText)), 'no other platform is named');
    await Promise.all([p.waitForNavigation({ timeout: 45000 }), ev(p, () => document.getElementById('shopBtn').click())]); ok(await until(p, () => window.__derinlik && !document.getElementById('continueBtn').hidden), 'bought: the run waits on Continue'); await play(p, 'continueBtn'); ok(await ev(p, () => window.__derinlik.state.chapter) === 1, 'chapter two');
    for (const g of ['g2.html', 'g3.html']) { const q = await page({ url: g }); await q.waitForURL(/index\.html$/, { timeout: 45000 }).catch(() => {}); ok(/index\.html$/.test(q.url()), `${g} without the full version goes back to the menu`); await q.context().close(); }
  },
  async packs() {
    const p = await page({ url: 'g3.html', set: owned('derinlik_full', 'derinlik_gear', 'derinlik_mood', 'derinlik_photo') }); await game(p); await play(p); ok(await ev(p, () => window.__passes.packs.owned.size === 3), 'the store says what is owned');
    ok(await ev(p, () => { const a = window.__passes; const c = () => window.__derinlik.torch.color.getHexString(); const x = c(); a.setLook('light', 3); const y = c(); a.setLook('light', 0); return x !== y && c() === x; }), 'the torch changes colour and back');
    await ev(p, () => { window.__passes.setLook('mood', 1); window.__passes.setLook('body', 2); window.__passes.setLook('view', 2); }); await p.waitForTimeout(600); await shot(p, '1_red'); await ev(p, () => { window.__passes.setLook('mood', 0); document.querySelector('#tbtns [data-k=pause]').click(); }); await p.waitForTimeout(300); ok(await ev(p, () => !document.getElementById('paused').hidden), 'pause'); await shot(p, '2_pause');
    ok(await ev(p, () => { const s = document.getElementById('paused'); return s.scrollWidth <= innerWidth + 1; }), 'the pause menu is not wider than the screen'); await ev(p, () => document.getElementById('packs').scrollIntoView()); await shot(p, '3_packs');
    await ev(p, () => document.querySelector('[data-buy=derinlik_trial]').click()); ok(await until(p, () => window.__passes.packs.owned.has('derinlik_trial')), 'a pack is bought from the pause menu');
    await ev(p, () => window.__passes.photoMode(true)); await p.waitForTimeout(300); await ev(p, () => window.__passes.photoFilter(3)); await p.waitForTimeout(300); await shot(p, '4_photo'); ok(await ev(p, () => { const c = window.__passes.photoShot(); return c.width > 300; }), 'a photograph');
    await ev(p, () => window.__passes.photoMode(false)); ok(await ev(p, () => !document.getElementById('paused').hidden && !window.__passes.photo.on), 'back to the pause menu');
  },
  async modes() {
    const p = await page({ url: 'g1.html', set: owned('derinlik_full', 'derinlik_nightmare', 'derinlik_trial') }); await game(p); await play(p);
    await ev(p, () => { window.__passes.setLook('nightmare', true); window.__passes.setLook('trial', true); }); ok(await ev(p, () => window.__passes.nightmare() && window.__passes.trial()), 'both modes are on'); await p.waitForTimeout(500); ok(await ev(p, () => !document.getElementById('trial').hidden && /\d:\d\d/.test(document.getElementById('trial').textContent)), 'the clock runs'); await shot(p, '1_trial');
    await ev(p, () => window.__derinlik.goChapter(1)); ok(await until(p, () => window.__derinlik.state.chapter === 1 && window.__derinlik.player.enabled), 'chapter two'); ok(await ev(p, () => { const k = JSON.parse(localStorage.getItem('derinlik.badges.v1')); return k.door && k.nightmare && JSON.parse(localStorage.getItem('derinlik.best.v1'))[0] > 0; }), 'the record and the achievements are kept');
    await ev(p, () => { const s = window.__derinlik.state; s.evidence.add('probe'); window.__derinlik.respawn ? window.__derinlik.respawn('') : window.__derinlik.FX.emit('respawn'); }); await p.waitForTimeout(1500); ok(await ev(p, () => !window.__derinlik.state.evidence.has('probe')), 'nightmare: caught, the chapter starts as it was entered');
    await ev(p, () => window.__passes.setLook('explore', true)); ok(await ev(p, () => !window.__passes.nightmare()), 'explore mode switches nightmare off');
    const q = await page({ url: 'g2.html?chapter=0', set: { ...owned('derinlik_full'), 'derinlik2.chapters.v1': JSON.stringify({ 0: { v: 2, chapter: 0, evidence: [], seals: [], echo: 0, time: 0, choices: {} } }) } }); await game(q); ok(await ev(q, () => !document.getElementById('continueBtn').hidden), 'a chapter picked on the menu'); await play(q, 'continueBtn'); await shot(q, '2_second');
  },
  async rtl() {
    for (const lang of ['ar', 'de', 'ja']) { const p = await page({ lang }); await p.waitForTimeout(500); await shot(p, lang); ok(await ev(p, () => document.documentElement.scrollWidth <= innerWidth + 1 && document.documentElement.scrollHeight <= innerHeight + 1), `${lang}: the menu fits`); if (lang === 'ar') ok(await ev(p, () => document.documentElement.dir === 'rtl'), 'right to left');
      if (lang !== 'ja') { const g = await page({ lang, url: 'g1.html' }); await game(g); await shot(g, `${lang}_title`); await play(g); await p.waitForTimeout(500); await shot(g, `${lang}_play`); await g.context().close(); } await p.context().close(); }
  },
};
const t0 = Date.now(); try { await PARTS[part](); } catch (e) { ok(false, `${part}: ${e.message.split('\n')[0]}`); }
ok(!errs.length, `no page errors ${[...new Set(errs)].slice(0, 4).join(' | ')}`); console.log(`${bad ? 'FAIL' : 'PASS'} ${n - bad}/${n} ${Math.round((Date.now() - t0) / 1000)}s`); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
