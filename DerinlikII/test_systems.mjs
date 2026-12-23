// The dangers of DERİNLİK II, with the enemies on: the cold, the battery, the reflection, the hunter, the never-born, the
// question skip and a damaged save. test_play.mjs plays the story with the enemies off.  node DerinlikII/test_systems.mjs
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module'; import { fileURLToPath } from 'url'; import { execSync } from 'child_process'; import http from 'http';
let chromium; try { ({ chromium } = await import('playwright')); } catch (_) { ({ chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright')); }
const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist/index.html'), 'utf8').replace(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=');
const server = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(html); }).listen(0);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), page = await browser.newPage({ viewport: { width: 320, height: 180 } });
const errors = []; page.on('pageerror', (e) => { if (!/AudioContext/.test(e.message)) errors.push(e.message); });
await page.addInitScript(() => { localStorage.setItem('derinlik.quality', 'low'); localStorage.setItem('derinlik.lang', 'tr'); if (!sessionStorage.bad) { sessionStorage.bad = 1; localStorage.setItem('derinlik2.save.v1', '{"v":2,"chapter":9}'); } });
await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForFunction(() => window.__derinlik?.renderer.info.render.frame > 0, null, { timeout: 60000 });
const out = await page.evaluate(() => {
  const d = window.__derinlik, b = window.__derinlik2.body, P = d.player, R = [], ok = (n, v, x = '') => R.push([!!v, n, String(x)]);
  ok('a damaged save is ignored', document.getElementById('continueBtn').hidden);
  d.DEBUG.manual = true; d.renderer.render = (s) => s.updateMatrixWorld(); d.FX.render = null; d.begin(null); const run = (s) => { for (let t = 0; t < s; t += 1 / 30) d.step(1 / 30); };
  let respawns = 0; d.FX.on('respawn', () => respawns++); let caught = 0; d.FX.on('catch', () => caught++);
  const at = (c, x, z, choices = {}) => { Object.assign(d.state.choices, choices); d.buildChapter(c, { persist: false }); P.enabled = true; P.x = x; P.z = z; respawns = caught = 0; d.torch.visible = false; };
  run(8);
  // the cold
  d.DEBUG.enemyOff = true; at(1, 0, 16, { fuel: 'generator', name: 'silent' }); run(60); ok('the cold grows', b.cold > .4 && b.cold < .7, b.cold.toFixed(2)); P.x = 2.6; P.z = 19; run(6); ok('a heater warms', b.cold < .05, b.cold.toFixed(2)); P.x = 0; P.z = 16; run(112); ok('the cold drags you back', respawns === 1 && P.z < 6, P.z.toFixed(1));
  // the battery
  at(1, 0, 3.2); d.torch.visible = true; run(60); ok('the torch drains', b.battery < 90 && b.battery > 70, b.battery.toFixed(0)); b.battery = 4; b.cold = 0; d.toggleCam(); run(8); ok('an empty battery puts out both', !d.torch.visible && !d.state.camRaised); b.cold = 0; run(10); ok('it recovers in the dark', b.battery > 5, b.battery.toFixed(0)); P.x = -1.2; P.z = 4.9; run(12); ok('a heater charges', b.battery > 90, b.battery.toFixed(0));
  // the reflection: out of sight to the eye, seen by the camcorder, avoided in a dark niche, fatal in the open
  d.DEBUG.enemyOff = false; at(1, 0, 16); const e = d.enemy; P.z = 7.6; run(.1); ok('it wakes when you enter the corridor', !e.frozen); P.z = 16; const shown = () => e.fig.children.filter((c) => c.visible && c.material?.visible !== false).length; ok('invisible to the eye', shown() === 0); d.toggleCam(); ok('visible to the camcorder', shown() === 1); d.toggleCam();
  P.x = 2.8; P.z = 11; P.crouched = true; let far = 0, back = 0; for (let i = 0; i < 60; i++) { run(1); if (e.z > 29) far = 1; if (far && e.z < 13) back = 1; } ok('a dark niche hides you', caught === 0); ok('it patrols to the hall and back', back); P.crouched = false; P.x = 0; P.z = 14; d.torch.visible = true; run(40); ok('it catches you in the open', caught >= 1 && respawns >= 1);
  at(1, 0, 7.6); run(.1); d.enemy.reset(); Object.assign(d.enemy, { x: 4, z: 33 }); P.x = 2.8; P.z = 19; P.crouched = true; let home = 0; for (let i = 0; i < 60; i++) { run(1); if (d.enemy.z < 14) home = 1; } ok('it finds its way back from the hall', home); P.crouched = false;
  at(1, 0, 16, { fuel: 'lift' }); run(20); ok('after the silent lift it sleeps', d.enemy.frozen && !caught); d.state.choices.fuel = 'generator';
  // the lake: the hunter, and the thawed chief beside it
  at(2, 0, 28.4, { chief: 'thaw' }); d.torch.visible = true; run(60); ok('the hunter catches you', caught >= 1, d.enemy.name); ok('the chief hunts too', !!d.enemy.second);
  // the never-born: they come, stop for the camcorder, and touching ends you
  at(3, 0, 21); const near = () => Math.min(...d.W.figures.map((f) => f.group.position).filter((p) => p.z > 18.6 && p.z < 32).map((p) => Math.hypot(p.x - P.x, p.z - P.z))); const n0 = near(); run(2); const n1 = near(); ok('they come', n1 < n0 - 1, `${n0.toFixed(1)}→${n1.toFixed(1)}`); d.toggleCam(); d.setLook(0, 0); run(3); ok('they stop while filming', Math.abs(near() - n1) < .01); d.toggleCam(); run(14); ok('their touch ends you', caught >= 1);
  return R;
});
for (const [v, n, x] of out) console.log(`${v ? 'ok  ' : 'FAIL'} ${n} ${x}`); console.log('page errors:', errors.length, errors.join(' | '));
await browser.close(); server.close(); process.exit(out.some((r) => !r[0]) || errors.length ? 1 : 0);
