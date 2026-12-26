// Films the trilogy's trailers and stills from the built app (DerinlikUcleme/www), frame by frame: every frame advances the game
// by exactly 1/30 s, so a slow machine gives the same film. Nothing is drawn that the game does not draw, except captions and cards.
// Usage: node film.mjs <cut of cuts.mjs> <out dir> [--part 0/2] [--every N] [--quality high]
import fs from 'fs'; import http from 'http'; import path from 'path'; import { createRequire } from 'module'; import { fileURLToPath } from 'url'; import { execSync } from 'child_process'; import { CUTS } from './cuts.mjs';
let chromium; try { ({ chromium } = await import('playwright')); } catch (_) { ({ chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright')); }
const [, , name, out, ...rest] = process.argv, opt = (k, d) => (rest.includes(k) ? rest[rest.indexOf(k) + 1] : d), cut = CUTS[name], FPS = 30, [part, parts] = opt('--part', '0/1').split('/').map(Number), every = +opt('--every', 1), quality = opt('--quality', 'high');
const here = path.dirname(fileURLToPath(import.meta.url)), www = process.env.WWW || path.join(here, '../www'), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg' }; fs.mkdirSync(out, { recursive: true });
const srv = http.createServer((q, r) => { const f = path.join(www, q.url.split('?')[0]); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f)); }).listen(0);
let at = 0; const plan = cut.shots.map((s, i) => { const n = Math.round(s.dur * FPS), p = { ...s, i, from: at, n }; at += n; return p; });
if (!cut.stills) fs.writeFileSync(path.join(out, 'timeline.json'), JSON.stringify({ fps: FPS, frames: at, shots: plan.map((s) => ({ start: s.from / FPS, dur: s.n / FPS, kind: s.card ? 'card' : s.end ? 'end' : s.kind || (s.behind ? 'behind' : s.cam ? 'cam' : 'shot'), camAt: s.camAt ? (s.from + s.camAt * s.n) / FPS : null, name: s.name || s.card || 'end', g: s.g || 0 })) }, null, 1));
// a shot goes to the part with the least work so far; shots of one game stay in story order
const load = Array(parts).fill(0), mine = plan.filter((s) => { const k = load.indexOf(Math.min(...load)); load[k] += s.n; return k === part; });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), [w, h] = cut.size;
const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: cut.scale, hasTouch: !!cut.touch, isMobile: !!cut.touch }), pages = {};
await ctx.addInitScript((q) => {  const L = localStorage; L.setItem('derinlik.quality', q); L.setItem('derinlik.lang', 'en'); L.setItem('derinlik.full.v1', '1'); L.setItem('derinlik.legacy.v1', JSON.stringify({ ending: 'tanik', choices: { camille: 'ally' } })); L.setItem('derinlik2.legacy.v1', JSON.stringify({ ending: 'kayit01', past: 'tanik', choices: { eighth: 'ekin' } })); }, quality);
const errors = [];
async function pageOf(g) {
  if (pages[g]) return pages[g]; for (const k in pages) { await pages[k].close(); delete pages[k]; }   // one game in memory at a time
  const p = pages[g] = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`http://127.0.0.1:${srv.address().port}/g${g}.html`);
  await p.waitForFunction(() => window.__derinlik?.renderer.info.render.frame > 0, null, { timeout: 120000 }); await p.evaluate(() => document.fonts.ready); await p.evaluate(() => document.getElementById('startBtn').click()); await p.waitForFunction(() => window.__derinlik.state.started, null, { timeout: 60000 });
  await p.evaluate((hud) => {
    const d = window.__derinlik; d.DEBUG.manual = true; d.DEBUG.enemyOff = true; const real = d.renderer.render, post = d.FX.render; window.__still = (on) => { d.renderer.render = on ? real : (s) => s.updateMatrixWorld(); d.FX.render = on ? post : null; }; window.__still(false); d.advance(8); if (d.state.reading) d.closeReader(); d.advance(1);
    const css = document.createElement('style'); css.textContent = `#fade,#card,#toast,#prompt,#subs,#objective{visibility:hidden!important}${hud ? '' : '#hud,#touch{visibility:hidden!important}'}
      #cap{position:fixed;inset:auto 0 ${hud ? '7%' : '9%'};z-index:97;text-align:center;font:400 ${hud ? 22 : 46}px/1.2 "IBM Plex Sans Condensed",sans-serif;letter-spacing:.04em;color:#f0e9dc;text-shadow:0 0 14px #000,0 2px 4px #000;pointer-events:none;opacity:0}
      #tl{position:fixed;inset:0;z-index:99;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#000;color:#e4ded2;font-family:"IBM Plex Sans Condensed",sans-serif;pointer-events:none;opacity:0}
      #tl .t{text-align:center;font-weight:300;font-size:9.2vh;letter-spacing:.24em;margin-right:-.24em}#tl .o{font:26vh/1 VT323,monospace;color:#ffb03a;text-shadow:0 0 .5em rgba(255,176,58,.5)}
      #tl .name{font-weight:300;font-size:19vh;letter-spacing:.2em;margin-right:-.2em;line-height:1}#tl .lamps{display:flex;gap:2.4vh;margin:3.4vh 0 3vh}#tl .lamps i{width:1.7vh;height:1.7vh;border-radius:50%;background:#ffb03a;box-shadow:0 0 2.4vh #ffb03a}#tl .cs{font-size:4.6vh;letter-spacing:.3em;margin-right:-.3em;color:#d8d0c1}#tl .fr{font:5.4vh/1 VT323,monospace;color:#ffb03a;letter-spacing:.12em;margin-top:3.4vh}
      #cut{position:fixed;inset:0;z-index:98;background:#000;pointer-events:none;opacity:0}#tbtns button.hit{background:rgba(255,176,58,.75);color:#000}`; document.head.append(css);
    for (const id of ['cap', 'tl', 'cut']) { const e = document.createElement('div'); e.id = id; document.body.append(e); }
  }, cut.hud);
  return p;
}
const ease = (t) => t * t * (3 - 2 * t);
for (const s of mine) {
  const g = s.g || cut.shots.slice(s.i).find((x) => x.g)?.g || cut.shots.slice(0, s.i).reverse().find((x) => x.g)?.g || 1, p = await pageOf(g), still = cut.stills, t0 = Date.now();
  await p.evaluate(() => { document.getElementById('tl').style.opacity = 0; document.getElementById('cap').style.opacity = 0; });
  if (s.g) await p.evaluate(([s, hud]) => {
    const d = window.__derinlik; window.__still(false); for (const k of ['KeyR']) dispatchEvent(new KeyboardEvent('keyup', { code: k })); if (d.state.camRaised) d.toggleCam(); d.state.reading = false; for (const k of Object.keys(d.choices)) delete d.choices[k]; Object.assign(d.choices, s.choices || {}); d.buildChapter(s.ch); d.player.enabled = true; d.DEBUG.enemyOff = true;
    const go = (x, z) => { d.player.x = x; d.player.z = z; d.player.eye = 1.64; }; const a = s.k[0];
    const torch = (on) => { if (d.torch.visible !== on) { d.torch.visible = on; d.FX.emit('torch', on); } };
    if (s.at) go(...s.at); else go(a[0], a[1]); d.face(a[2], a[3], a[4]); torch(!!s.torch); for (let t = 0; t < (s.warm || .3); t += .25) d.advance(.25);
    if (s.prep) new Function('d', s.prep)(d); go(a[0], a[1]); d.face(a[2], a[3], a[4]); torch(!!s.torch); if (d.state.reading) d.closeReader(); d.player.enabled = true; if (window.__derinlik2) { window.__derinlik2.body.cold = 0; window.__derinlik2.body.battery = 100; }
    if (s.cam && !s.camAt) { if (!d.state.camRaised) d.toggleCam(); d.advance(.4); } for (const c of s.keys || []) dispatchEvent(new KeyboardEvent('keydown', { code: c }));
    if (hud) { document.getElementById('hud').hidden = false; if (matchMedia('(pointer: coarse)').matches) document.getElementById('touch').hidden = false; }
    window.__yaw0 = [d.player.yaw, d.player.pitch]; window.__behind = false; if (!window.__hook) { window.__hook = true; d.FX.on('behind', () => { window.__behind = true; }); } document.getElementById('cap').textContent = s.cap || '';
  }, [s, cut.hud]);
  else await p.evaluate((s) => { document.getElementById('tl').innerHTML = s.end ? `<div class="name">DERİNLİK</div><div class="lamps">${'<i></i>'.repeat(5)}</div><div class="cs">${s.end}</div><div class="fr">${s.sub}</div>` : `<div class="${s.osd ? 'o' : 't'}">${s.card}</div>`; }, s);
  for (let i = 0; i < s.n; i++) {
    const last = still ? i === Math.round((s.at01 ?? .6) * s.n) : (s.from + i) % every === 0, u = s.n > 1 ? i / (s.n - 1) : 0;
    const skip = !last && !still && every > 1 && !s.g; if (skip) continue;
    await p.evaluate(([s, i, u, e, draw, still]) => {
      const d = window.__derinlik, N = s.n, cut = document.getElementById('cut'), tl = document.getElementById('tl'), cap = document.getElementById('cap');
      if (!s.g) { tl.style.opacity = 1; [...tl.children].forEach((c, k) => { c.style.opacity = s.end ? Math.max(0, Math.min(1, (i - k * 9) / 14)) : Math.min(1, i / 6, (N - 1 - i) / 6); }); if (!s.end) tl.firstChild.style.letterSpacing = s.osd ? '' : `${.24 + .05 * u}em`; for (const [k, l] of [...tl.querySelectorAll('.lamps i')].entries()) l.style.opacity = i > 14 + k * 5 ? 1 : .12; cut.style.opacity = 0; return; }
      const [a, b] = [s.k[0], s.k.at(-1)], v = a.map((x, j) => x + (b[j] - x) * e); d.player.enabled = true; d.player.x = v[0]; d.player.z = v[1]; d.player.eye = 1.64; d.face(v[2], v[3], v[4]);
      if (s.turn) { const q = Math.min(1, Math.max(0, (i / N - s.turn[0]) / s.turn[1])); d.setLook(window.__yaw0[0] + Math.PI * q * q * (3 - 2 * q), window.__yaw0[1]); }
      if (s.camAt && i === Math.round(s.camAt * N) && !d.state.camRaised) d.toggleCam();
      if (s.during) new Function('d', 'u', s.during)(d, u);
      const knob = document.querySelector('#stick b'); if (knob) knob.style.transform = s.push ? `translate(${Math.sin(i / 9) * .3}rem, -2.3rem)` : ''; const btn = s.tap && document.querySelector(`[data-act=${s.tap}]`); if (btn) btn.classList.toggle('hit', Math.abs(i - s.camAt * N) < 5);
      window.__still(draw); d.step(1 / 30); if (s.during) new Function('d', 'u', s.during)(d, u); d.draw(1 / 30); if (draw) { const gl = d.renderer.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }
      cap.style.opacity = still ? 0 : Math.min(1, Math.max(0, (i - 8) / 8), Math.max(0, (N - 6 - i) / 6)); cut.style.opacity = still || s.kind === 'pulse' || s.kind === 'step' ? 0 : s.turn ? Math.max(0, 1 - i / 5) : Math.max(0, 1 - Math.min(i / 5, (N - 1 - i) / 5));
    }, [s, i, u, s.kind === 'pulse' ? u : ease(u), last, !!still]);
    if (last) await p.screenshot({ path: path.join(out, still ? `${s.file}.jpg` : `${String(s.from + i + 1).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 93, timeout: 120000 });
    if (still && last) break;
  }
  if (s.behind) console.log('behind', await p.evaluate(() => window.__behind)); console.log(`${s.name || s.card || 'end'}: ${s.n} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
console.log(errors.length ? `page errors: ${[...new Set(errors)].join(' | ')}` : 'page errors: 0'); await browser.close(); srv.close();
