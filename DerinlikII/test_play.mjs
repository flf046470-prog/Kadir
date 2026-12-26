// Plays DERİNLİK II from the title screen to an ending in headless Chromium. Ekin really walks (KeyW held, the core's own
// collisions), so a blocked door or corridor fails the run; decisions are made with the game's own two presses.
// Usage (repository root, after python3 DerinlikII/make.py --offline):
//   node DerinlikII/test_play.mjs                       all the scenarios below, two at a time (JOBS=n)
//   node DerinlikII/test_play.mjs nobetci [shots dir]   one scenario (or several, comma-separated), with screenshots; SHOTS=^2 only those of chapter 2
import fs from 'fs'; import http from 'http'; import path from 'path'; import { createRequire } from 'module'; import { fileURLToPath } from 'url'; import { execSync } from 'child_process';
let chromium; try { ({ chromium } = await import('playwright')); } catch (_) { ({ chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright')); }
const here = path.dirname(fileURLToPath(import.meta.url));
// ending: [fuel, name, chief, companion, film the companion?, source, the first game's ending ('' = none, 'q' = answer the three questions), language]
const RUNS = {   // muhur starts beyond the gate; cozulme_yeni meets the leaks
  nobetci: ['generator', 'given', 'tape', 'kept', false, 'seal', 'tanik', 'tr'],
  muhur: ['lift', 'silent', 'thaw', 'sent', false, 'seal', 'bekci', 'tr'],
  muhur_film: ['generator', 'silent', 'tape', 'kept', true, 'seal', 'geri', 'tr'],
  kayit01: ['generator', 'given', 'tape', 'sent', false, 'carry', 'kanit', 'en'],
  cozulme: ['lift', 'given', 'thaw', 'kept', false, 'carry', '', 'tr'],
  adsiz: ['generator', 'silent', 'tape', 'sent', false, 'enter', 'q', 'tr'],
  cozulme_yeni: ['generator', 'given', 'thaw', 'kept', false, 'carry', 'yeni', 'en'],
  dogum: ['lift', 'given', 'thaw', 'sent', false, 'enter', 'eve', 'en'],
};
const [,, only = '', shots = ''] = process.argv;
if (only && !only.split(',').every((k) => RUNS[k])) throw new Error(`unknown scenario ${only}: ${Object.keys(RUNS).join(', ')}`);
// without screenshots the baked textures are swapped for one white pixel: the runs test the logic, and stay small in memory
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
let html = fs.readFileSync(process.env.PAGE || path.join(here, 'dist/index.html'), 'utf8'); if (!shots) html = html.replace(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g, PIXEL);
const server = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(html); }).listen(0);

const texts = (l) => Object.assign({}, ...['../DerinlikWeb/i18n', 'i18n'].map((d) => JSON.parse(fs.readFileSync(path.join(here, d, `${l}.json`), 'utf8'))));

async function play(id) {
  const [fuel, name, chief, companion, film, source, legacy, own] = RUNS[id], lang = process.env.GAME_LANG || own, want = id.split('_')[0], log = [], t0 = Date.now();
  const check = (what, ok, extra = '') => log.push(`${ok ? 'ok  ' : 'FAIL'} ${String(Math.round((Date.now() - t0) / 1000)).padStart(3)}s ${what} ${extra}`);
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: shots ? { width: 960, height: 540 } : { width: 320, height: 180 } });
  const errors = []; page.on('pageerror', (e) => { if (!/AudioContext/.test(e.message)) errors.push(e.message); }); page.on('console', (m) => { if (m.type() === 'error' && !/AudioContext|favicon/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(([lg, ln, q]) => {
    localStorage.setItem('derinlik.quality', q); localStorage.setItem('derinlik.lang', ln);
    // every text the player is shown, to look for Turkish left in another language
    window.__shown = new Set(); addEventListener('DOMContentLoaded', () => new MutationObserver(() => { for (const s of ['#subs p', '#toast', '#objText', '#objChapter', '#prompt', '#cardText', '#readerTitle', '#readerText', '#endTitle', '#endText', '#endStats']) { const e = document.querySelector(s); if (e && e.textContent.trim()) window.__shown.add(e.textContent.trim()); } }).observe(document.body, { subtree: true, childList: true, characterData: true }));
    if (lg && lg !== 'q') localStorage.setItem('derinlik.legacy.v1', JSON.stringify({ ending: lg, choices: {}, time: 0 }));
  }, [legacy, lang, shots ? 'medium' : 'low']);
  const url = `http://127.0.0.1:${server.address().port}/`, ev = (fn, a) => page.evaluate(fn, a);
  const boot = async (btn) => {
    await page.goto(url, { timeout: 180000 }); await page.waitForFunction(() => window.__derinlik && window.__derinlik.renderer.info.render.frame > 0, null, { timeout: 180000 });
    await ev(() => { window.__derinlik.DEBUG.manual = true; window.__derinlik.DEBUG.enemyOff = true; const d = window.__derinlik, real = d.renderer.render, post = d.FX.render;
      // frames are drawn only for the screenshots; in between only the positions are brought up to date
      window.__still = (on) => { d.renderer.render = on ? real : (sc) => sc.updateMatrixWorld(); d.FX.render = on ? post : null; }; window.__still(false); });
    await ev((b) => document.getElementById(b).click(), btn);
  };
  const run = async (sec) => { for (let k = 0; k < sec; k += 2) await ev((dt) => window.__derinlik.advance(dt), Math.min(2, sec - k)); };
  const until = async (fn, max = 40, a) => { for (let k = 0; k < max; k++) { if (await ev(fn, a)) return true; await run(1); } return ev(fn, a); };
  const ready = () => until(() => window.__derinlik.player.enabled && !window.__derinlik.state.transit);
  const shot = async (n) => { if (!shots || !new RegExp(process.env.SHOTS || '.').test(n)) return; fs.mkdirSync(shots, { recursive: true }); await ev(() => { window.__still(true); const d = window.__derinlik, gl = d.renderer.getContext(); d.FX.emit('draw', 3); d.draw(1 / 30); /* 3 s: the screen pulses of the undrawn time are over */ gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }); await page.screenshot({ path: path.join(shots, `${n}.png`), timeout: 90000 }); await ev(() => window.__still(false)); };
  // hold W towards each point in turn; false if Ekin does not get there
  const walk = async (points, what) => {
    const stuck = await ev((pts) => {
      const d = window.__derinlik, key = (t) => dispatchEvent(new KeyboardEvent(t, { code: 'KeyW', key: 'w', bubbles: true }));
      d.toggleArchive(false); if (d.state.reading) d.closeReader(); window.__derinlik2.body.cold = 0; window.__derinlik2.body.battery = 100;
      const ch = d.state.chapter;
      for (const [x, z] of pts) {
        let n = 0; const far = () => Math.hypot(d.player.x - x, d.player.z - z);
        while (far() > .15) { if (d.state.chapter !== ch || d.state.transit) { key('keyup'); return null; } d.face(x, z, d.player.eye); key('keydown'); d.step(1 / 30); if (++n > 1500) { key('keyup'); return [x, z, +d.player.x.toFixed(2), +d.player.z.toFixed(2)]; } }
      }
      key('keyup'); d.advance(.1); return null;
    }, points);
    check(`walk: ${what}`, !stuck, stuck ? `stuck at ${stuck.slice(2)} on the way to ${stuck.slice(0, 2)}` : '');
  };
  const use = async (lx, ly, lz, what, twice = false) => {
    const p = await ev(([lx, ly, lz, twice]) => { const d = window.__derinlik; d.face(lx, lz, ly); d.advance(1 / 30); const p = d.state.focus ? d.state.focus.prompt : null; d.doInteract(); if (twice) { d.advance(.2); d.doInteract(); } if (d.state.reading) d.closeReader(); return p; }, [lx, ly, lz, twice]);
    check(`use: ${what}`, p !== null, p || 'no prompt'); await run(.5);
  };
  const shoot = async (lx, ly, lz, sec) => { await ev(([x, y, z]) => { const d = window.__derinlik; d.face(x, z, y); if (!d.state.camRaised) d.toggleCam(); }, [lx, ly, lz]); await run(sec); };
  const camDown = () => ev(() => { const d = window.__derinlik; if (d.state.camRaised) d.toggleCam(); });
  const has = (k) => ev((k) => window.__derinlik.state.evidence.has(k), k);
  const chapter = (n) => until((n) => window.__derinlik.state.chapter === n && window.__derinlik.player.enabled, 30, n);
  const look = (x, y, z) => ev(([x, y, z]) => { const d = window.__derinlik; d.face(x, z, y); if (!d.torch.visible) d.torch.visible = true; d.advance(.5); }, [x, y, z]);
  try {
    // title, the three questions
    await boot('startBtn');
    if (legacy === '' || legacy === 'q') {
      await page.waitForSelector('#past button'); await shot('00_past');
      const press = (v) => page.click(`#past button[data-v="${v}"]`);
      if (legacy === '') await press('skip'); else { await press('erase'); await press('together'); await press('carried'); }
      check('backstory from the questions', (await ev(() => (window.__derinlik2.legacy() || {}).ending ?? null)) === (legacy === 'q' ? 'tanik' : null));
    }
    await page.waitForFunction(() => window.__derinlik.state.started, null, { timeout: 60000 }); await run(6); check('the story so far opens', await ev(() => window.__derinlik.state.reading)); await shot('05_so_far'); await ev(() => window.__derinlik.closeReader()); check('control', await ready());
    if (legacy === 'bekci') {   // the keeper starts on the other side of the gate
      check('starts beyond the gate', await ev(() => window.__derinlik.player.x > 30)); await look(40, 1.3, -4); await shot('09_other_side'); await shoot(41.75, 1.2, -16.4, .5); await shot('09_other_side_cam'); await camDown();
      await walk([[40, -12]], 'under the ice'); await run(5); await walk([[40, -5.4]], 'the gate'); await shot('09_gate'); await walk([[40, -4]], 'through the ring'); await run(4); check('comes out in the hut', await ev(() => Math.abs(window.__derinlik.player.x) < 1)); check('control again', await ready());
    } else check('starts in the hut', await ev(() => window.__derinlik.player.x < 1));
    const leakCount = () => ev(() => window.__derinlik.W.hiddenOnly.filter((o) => o.userData.leak).length); check('leaks only after Yeni Dünya', (await leakCount() > 0) === (legacy === 'yeni'));
    // 1 İSTASYON
    await look(0, 1.4, 6); await shot('10_hut'); await walk([[.9, 3.1]], 'hut table'); await use(2, .78, 3.1, 'station log'); await walk([[0, 5.6]], 'airlock'); await use(0, 1.1, 7.1, 'airlock door'); await run(1.5);
    await walk([[0, 7.9]], 'outside'); await look(1.2, .2, 10); await shot('10_tracks'); await walk([[0, 9], [1.2, 12], [1.2, 15]], 'round the container'); await look(.6, 0, 12.6); await shot('10_own_prints'); await shoot(3.4, 1.2, 17.6, 2); await shot('11_storm_cam'); if (legacy === 'yeni') { await shoot(-2.2, 1.1, 17.4, 1.5); await shot('11_leak_cam'); check('a leak is noticed', await ev(() => window.__derinlik.state.flags.leak === true)); } await camDown(); check('whiteout', await has('whiteout'));
    await walk([[.4, 17], [.3, 20.6]], 'the rope'); await use(.1, 1.1, 21.9, 'hall door'); await run(1.5);
    await walk([[0, 23.4], [.8, 26.2], [2.4, 26.2]], 'the hall'); await look(3.5, 1.3, 26.2); await shot('12_hartmann'); await use(3.5, 1.3, 26.2, 'Hartmann'); await walk([[0, 28.6], [-2.3, 28.8], [-2.4, 30.6]], 'the drum'); await use(-3.2, .5, 30.8, 'drum');
    if (fuel === 'generator') { await walk([[-1.0, 28.6], [-1, 25.4]], 'the generator'); await use(-1.88, .8, 25.4, 'fuel', true); } else { await walk([[-1.3, 28.9], [.7, 28.9], [.7, 30.7]], 'the motor'); await use(1.48, .6, 30.7, 'fuel', true); }
    await run(2); await walk([[0, 28.6], [0, 30.5]], 'the lift'); await use(-1.01, 1.3, 30.5, 'lift');
    // 2 ESKİ KAMP
    check('chapter 2', await chapter(1)); await look(0, 1.4, 12); await shot('60_camp'); await walk([[0, 6], [0, 10], [2.2, 10]], 'the mess'); await look(3.9, 1, 10); await shot('61_mess'); await use(2.9, .775, 10.05, 'camp rules'); await walk([[2.1, 11.7]], 'the clock'); await look(3.9, 1.65, 12.9); await shot('62_clock');
    await shoot(3.9, 1.65, 12.9, 1.8); await shot('62_clock_cam'); await camDown(); check('clock', await has('campClock'));
    await walk([[2.1, 10], [0, 10], [-2.2, 10], [-4.3, 10]], 'the bunks'); await look(-6, 1.2, 11); await shot('63_bunks'); await shoot(-5.45, 1.25, 10, 1.6); await shot('63_plate_cam'); await camDown(); await run(2); await walk([[-4.5, 11.3]], 'the locker'); await look(-6, 1.2, 11.6); await shot('64_locker'); await use(-5.62, 1, 11.62, 'locker'); check('coat', await has('eighthCoat'));
    await walk([[-4.3, 10], [0, 10], [0, 19], [2.2, 19], [4.5, 18.4]], 'the radio room'); await look(5.7, 1, 18.6); await shot('65_radio'); for (let i = 0; i < 3; i++) await use(5.68, 1, 18.38, 'tune'); await run(5); check('the lie is no evidence', !(await has('lateVoice'))); for (let i = 0; i < 5; i++) await use(5.68, 1, 18.38, 'tune'); await run(6); check('your own voice', await has('lateVoice'));
    await walk([[2.2, 19], [0, 19], [-2.2, 19], [-5.2, 19.5]], 'the darkroom'); await look(-6.3, 1.5, 19.5); await shot('66_darkroom'); const print = (i) => use(-6.33, 1.52, 17.9 + i * .8, 'print'); await print(1); await print(2); check('a wrong print starts again', !(await has('candles'))); for (const i of [1, 3, 0, 4, 2]) await print(i); check('prints', await has('candles')); await look(-5.6, 1.5, 21.9); await shot('67_last_print');
    await run(6); await walk([[-2.2, 19], [0, 19], [0, 24.7]], 'the door'); await look(0, 1.3, 26); await shot('68_door'); for (const [x, n] of [[.32, 7], [0, 2], [-.32, 4]]) for (let i = 0; i < n; i++) await use(x, 1.3, 25.98, 'wheel'); await run(3.5); await walk([[0, 27.4], [0, 30.5]], 'the second lift'); await use(-1.01, 1.3, 30.5, 'second lift');
    // 3 KUYU
    check('chapter 3', await chapter(2)); await look(0, 1.5, 9); await shot('20_well'); await run(12); await walk([[.6, 3.2], [.6, 4.6]], 'the telephone'); await look(1.9, .9, 4.6); await shot('21_phone');
    await use(1.6, 1.0, name === 'given' ? 4.25 : 4.95, 'name', true); check('name', (await ev(() => window.__derinlik.state.choices.name)) === name);
    await run(6); await walk([[0, 5.6], [0, 9]], 'the ice corridor'); await ev(() => { const e = window.__derinlik.enemy; e.x = .6; e.z = 11.4; e.heading = 0; }); await run(2); await look(-3.6, 1.3, 11.2); await shot('22_reflection');
    await shoot(.6, 1.2, 11.4, 1.6); await shot('23_reflection_cam'); await camDown(); check('yansima', await has('yansima'));
    await walk([[0, 11], [1.9, 11]], 'first niche'); await use(2.25, 0, 11.5, 'well log'); await walk([[0, 11], [0, 19], [1.9, 19]], 'second niche'); await look(2.6, .3, 18.9); await shot('24_niche'); await use(2.5, .15, 18.4, 'the cage'); check('still caged', await ev(() => window.__derinlik.state.focus?.prompt === 'Kafes kilitli')); await walk([[0, 19], [-.8, 18.1]], 'before the ice plate'); await look(-2.2, .2, 18.1); await shot('24_plates'); await run(2.2); await walk([[-.8, 20.9]], 'the near plate'); await run(1); await walk([[0, 19.4], [1.9, 19]], 'back to the battery'); await use(2.5, .15, 18.4, 'battery'); check('the late reflection opened it', await ev(() => !window.__derinlik.state.focus));
    await walk([[0, 19], [0, 25], [0, 29]], 'the crew'); await look(-3, 1.4, 34); await shot('25_crew'); await walk([[-1.4, 31.4]], 'a frozen man'); await shoot(-4.2, 1.2, 31.4, 1.8); await shot('26_crew_cam'); await camDown(); check('crew1977', await has('crew1977'));
    await walk([[1.6, 33.2], [2.2, 34.5]], 'the empty block'); await look(4.2, 1.2, 34.5); await shot('26_hollow'); await shoot(3.55, 1.2, 34.5, 1.6); await shot('26_hollow_cam'); await camDown(); check('hollow', await has('hollow'));
    await walk([[1.4, 34.4]], 'the big heater'); await use(.35, .7, 34.5, 'plug in'); await run(3);
    if (chief === 'tape') { await walk([[1.65, 36.1]], 'the recorder'); await use(1.65, .9, 37.15, 'chief', true); } else { await walk([[1.2, 32.4], [-1.7, 32.6], [-1.7, 34.3]], 'the chief'); await use(-1.7, 1.1, 35.45, 'chief', true); }
    await run(3.5); await look(chief === 'tape' ? 1.65 : -1.7, 1, 37); await shot('27_after'); await run(14); if (chief === 'thaw') await walk([[-1.7, 32.6], [1.4, 32.6]], 'back round the heater');
    await walk([[1.6, 35.4], [3.4, 36.8], [3.4, 40], [3.4, 46]], 'the hatch');
    // 4 GÖL
    check('chapter 4', await chapter(3)); await look(0, 1.8, 20); await shot('30_shore'); await walk([[4.8, 6.8]], 'the crate'); await use(6, .56, 6.8, 'the photograph'); check('photo', await has('shorePhoto')); await walk([[-2.4, 7.2], [-3.2, 8.4]], 'the camp'); await use(-4.2, .74, 7.6, 'plan'); await walk([[-2, 9], [0, 11], [0, 15]], 'the causeway');
    await shoot(-5, 1, 18, 1.8); await shot('31_lake_cam'); await camDown(); check('lakeFolk', await has('lakeFolk')); await walk([[0, 25], [0, 29]], 'the structure'); await look(0, 1.6, 36); await shot('32_structure');
    await walk([[0, 32.4]], 'the ring'); await use(0, 1.35, 33.8, 'listen'); await run(.6); await shot('33_song'); await run(5);
    const POST = { kola: [2.9, 30.4], sakarya: [-2.9, 38.2], paris: [2.9, 38.2], nevsehir: [-2.9, 30.4] };
    const strike = async (pid, via) => { await walk([...via, POST[pid]], pid); const at = await ev((p) => window.__derinlik2.PILLARS[p].at, pid); await use(at[0], 1.4, at[1], pid); };
    await strike('nevsehir', []); await strike('kola', [[0, 30.4]]); await strike('sakarya', [[2.9, 36.4], [-2.4, 36.4]]); await strike('paris', []); await strike('nevsehir', [[2.4, 36.4], [2.9, 32], [0, 31]]);
    check('fifth seal', await ev(() => window.__derinlik.state.seals.has('besinci'))); await run(5); await walk([[-2.9, 36.6], [0, 40], [0, 43.4]], 'the inner chamber'); await run(18); await look(1.5, 1.4, 47); await shot('34_friend');
    if (companion === 'sent') { await walk([[-1.6, 45.2]], 'the hoist'); await use(-2, 1.1, 46.3, 'companion', true); await run(9); } else { await walk([[1.4, 45.4]], 'the companion'); await use(1.5, .95, 46.7, 'companion', true); await run(8); }
    await look(0, 1.4, 49.2); await shot('35_gate'); await run(3); check('companion', (await ev(() => window.__derinlik.state.choices.companion)) === companion); await walk([[0, 46], [0, 48.9]], 'the gate');
    // 5 KAYNAK; continue from the save on the way in
    check('chapter 5', await chapter(4)); await boot('continueBtn'); await run(4); check('continue: chapter 5', await chapter(4)); check('continue: decisions', await ev((c) => window.__derinlik.state.choices.companion === c, companion));
    await look(0, 1.4, 9); await shot('40_wall'); await walk([[0, 6.6]], 'the bricked way'); const n0 = await ev(() => window.__derinlik.state.evidence.size); await shoot(0, 1.4, 9, 2); await camDown(); check('evidence is erased', (await ev(() => window.__derinlik.state.evidence.size)) === n0 - 1); await run(2);
    await walk([[0, 9.6], [0, 14.6]], 'through the wall'); await look(0, 1.3, 17.6); await shot('41_unborn'); for (const x of [-.62, 0, .62]) { await shoot(x, 1, 17.55, 1.8); await camDown(); await run(.5); } check('unborn', await has('unborn'));
    await walk([[0, 18.3], [0, 21]], 'the hall'); await look(0, 1.4, 28); await shot('42_hall'); await walk([[.3, 24.5], [.4, 28.4], [0, 30.5], [0, 34]], 'to the source'); await run(16); await look(0, 2.6, 43.4); await shot('43_source');
    await shoot(4.5, 1.6, 45.6, .6); await shot('44_source_cam'); await camDown();
    if (companion === 'kept') { await walk([[1.2, 33.6]], 'beside the companion'); await look(1.8, 1.3, 35.4); await shot('45_companion'); if (film) { await shoot(1.8, .9, 35.4, 3); await camDown(); check('companion erased', await ev(() => window.__derinlik.state.choices.film === 'erased')); } }
    const wrong = film ? [35.2, 34] : [34, 36.4];   // muhur_film answers wrongly
    await walk([[0, 33.8], [-5, 35.2]], 'the three names'); await run(5); await look(-7.6, 1.2, 35.2); await shot('46_names'); for (const z of wrong) { await shoot(-7.55, .95, z, 1.8); await camDown(); await run(.3); } check('the eighth', (await ev(() => window.__derinlik.state.choices.eighth)) === (film ? 'unborn' : 'ekin')); await walk([[-3, 34]], 'back');
    if (source === 'seal') { await walk([[0, 35.6], [-4, 36.6]], 'the seal'); await use(-4, .7, 38.12, 'source', true); } else if (source === 'carry') { await walk([[0, 34.2], [4, 34.4], [4, 36.6]], 'the recorder'); await use(4, .7, 38.12, 'source', true); } else { await walk([[0, 36], [0, 40.4]], 'the core'); await use(0, 1.7, 42, 'source', true); }
    await until(() => !document.getElementById('end').hidden, 20); await shot('50_end');
    const end = await ev(() => ({ title: document.getElementById('endTitle').textContent, text: document.getElementById('endText').textContent, stats: document.getElementById('endStats').textContent, want: null }));
    const title = await ev(([k, l]) => { const s = window.__derinlik2.ENDINGS2[k][1]; return l === 'tr' ? s : null; }, [want, lang]);
    check('ending', title ? end.title === title : end.title && !/[ığşİĞŞ]/.test(end.title), end.title); check('ending text filled in', end.text.length > (/^(zh|ja|ko)/.test(lang) ? 50 : 80) && !/\{\d\}/.test(end.text)); if (lang === 'en') check('English to the end', !/[ığşİĞŞ]/.test((end.text + end.stats).replaceAll('Yalın', '')), end.stats);
    check(`the page is in ${lang}`, await ev((l) => document.documentElement.lang === l && (l === 'tr') === (window.__derinlik2.tr('KUYU') === 'KUYU'), lang));
    if (lang !== 'tr') { const d = texts(lang), keys = Object.keys(d).filter((k) => k.length > 5 && /[çğıöşüÇĞİÖŞÜ ]/.test(k) && d[k] !== k), left = (await ev(() => [...window.__shown])).filter((s) => keys.some((k) => s.includes(k))); check(`no Turkish left (${lang})`, !left.length, left.slice(0, 3).join(' | ')); }
    check('the first game\'s storage untouched', await ev((lg) => localStorage.getItem('derinlik.save.v2') === null && (localStorage.getItem('derinlik.legacy.v1') === null) === (lg === '' || lg === 'q'), legacy)); check('the ending is kept for the third game', await ev(() => { const l = JSON.parse(localStorage.getItem('derinlik2.legacy.v1')); return !!l.ending && 'eighth' in l.choices; })); check('the next tape', await ev(() => /02/.test(document.getElementById('endNext').textContent))); check('save cleared', await ev(() => localStorage.getItem('derinlik2.save.v1') === null));
  } catch (e) { check('run', false, String(e.message).split('\n')[0]); }
  check('page errors', !errors.length, errors.slice(0, 3).join(' | '));
  await browser.close(); return log;
}
const queue = only ? only.split(',') : Object.keys(RUNS); let failed = 0;
await Promise.all(Array.from({ length: Math.min(+process.env.JOBS || 2, queue.length) }, async () => { for (let id; (id = queue.shift());) { const log = await play(id), bad = log.filter((l) => l.startsWith('FAIL')); failed += bad.length; console.log(`${bad.length ? 'FAIL' : 'PASS'} ${id}: ${log.length - bad.length}/${log.length}${bad.length || only ? '\n  ' + (only ? log : bad).join('\n  ') : ''}`); } }));
server.close(); process.exit(failed ? 1 : 0);
