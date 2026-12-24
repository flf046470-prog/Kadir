/* VR frame-load comparison per zone (headless, SwiftShader, mock XR session).
 *   node tools/xr_bench.cjs [out.json] [shotDir]
 * Per zone and perf level 0: GL draw calls, triangles, buffer uploads per stereo frame, JS time of the frame callback and
 * total time of a rendered frame. SwiftShader is a CPU renderer: the times only compare two versions of the
 * code on the same machine, they are NOT headset frame times. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const serve = require('./serve.cjs'), MOCK = require('./xr_mock.cjs');
const full = { power: true, freqSolved: true, crystals: 3, caveSolved: true, glyphRead: true, bb: [1, 1, 1, 1], bbSeen: [1, 1, 1, 1], ch2: true, inHall: false, kaanSeen: true, heatCell: 2, kaanFree: true, kaanTalk: 3, kaanTrust: 1, steles: [1, 1, 1, 1, 1], stars: [1, 3, 0, 4], ch3: true, tutorial: {} };
const ZONES = [
  ['start', { x: 0, z: 35 }, {}, 0], ['station_out', { x: -2, z: 33 }, {}, 1.2], ['storm_field', { x: 0, z: -120 }, {}, 0], ['mountains', { x: 60, z: -150 }, {}, 1.57],
  ['indoor', 'freq', full, 0], ['cave', 'a1core', {}, 0], ['hall', 'hall_spawn', { ...full, inHall: true }, 0], ['city', 'city_spawn', { ...full, inCity: true }, 0],
  ['grid', 'grid_spawn', { ...full, ch4: true, ending4: 'cevap', inGrid: true }, 0], ['camp', 'camp_spawn', { ...full, ch4: true, ch5: true, ending4: 'cevap', inCamp: true }, 0],
];
(async () => {
  const srv = await serve(8790), shots = process.argv[3];
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 800 } });
  page.setDefaultTimeout(300000);
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.addInitScript(() => { let s = 12345; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; });
  await page.addInitScript(MOCK);
  await page.addInitScript(() => {
    const p = WebGLRenderingContext.prototype, C = (window.__gl = { draws: 0, tris: 0, up: 0 });
    const de = p.drawElements, da = p.drawArrays, bd = p.bufferData, ti = p.texImage2D;
    p.drawElements = function (m, n, ...r) { C.draws++; if (m === 4) C.tris += n / 3; return de.call(this, m, n, ...r); };
    p.drawArrays = function (m, f, n) { C.draws++; if (m === 4) C.tris += n / 3; return da.call(this, m, f, n); };
    p.bufferData = function (...a) { C.up++; return bd.apply(this, a); };
    p.texImage2D = function (...a) { C.up++; return ti.apply(this, a); };
  });
  await page.goto('http://localhost:8790/index.html?forcewebgl=1');
  await page.waitForFunction(() => window.ANTARKTIKA3D && ANTARKTIKA3D.status === 'ready' && document.getElementById('vrBtn'));
  await page.evaluate(() => { document.getElementById('skipPrologue').click(); window.__xrMock.manual = true; });
  await page.evaluate(() => ANTARKTIKA_XR.enter());
  await page.evaluate(() => { window.__t = 1000; for (let i = 0; i < 8; i++) window.__xrMock.step((window.__t += 13.9)); });   // loading panel, shader compiles
  const out = {};
  for (const [name, at, st, yaw] of ZONES) {
    out[name] = await page.evaluate(async ([at, st, yaw]) => {
      const M = window.__xrMock, a = typeof at === 'string' ? ANTARKTIKA3D.world.anchors.find((q) => q.id === at) : at;
      if (!a) return null;
      const y0 = ICEWALK_ENGINE.player.yaw;   // the game turns the headset view with player.yaw: keep it out of the comparison
      ICEWALK_ENGINE.continueFrom({ player: { x: a.x, z: a.z + (typeof at === 'string' && !/spawn/.test(at) ? 1.5 : 0), yaw: 0, pitch: 0 }, mission: 3, elapsed: 60, torch: true, choice: 'warn' }, () => { ICEWALK_PROLOGUE.restore({ active: false, stage: -1, completed: true }); ANTARKTIKA3D.resetState(); ANTARKTIKA3D.restore(st); });
      ICEWALK_ENGINE.player.yaw = y0;
      const c = Math.cos(yaw), s = Math.sin(yaw); M.head = new Float32Array([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 1.65, 0, 1]);
      M.left.gamepad.axes[3] = 0;
      ANTARKTIKA_XR.level = 0;
      const gl = document.getElementById('world').getContext('webgl'), px = new Uint8Array(4);
      let t = (window.__t = (window.__t || 1000)); const frame = () => { t += 13.9; M.step(t); }; const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (let i = 0; i < 4; i++) { frame(); sync(); }
      const C = window.__gl; C.draws = C.tris = C.up = 0;
      const N = 4; let js = [], tot = [];
      for (let i = 0; i < N; i++) { const t0 = performance.now(); frame(); const t1 = performance.now(); sync(); js.push(t1 - t0); tot.push(performance.now() - t0); }
      window.__t = t; const med = (v) => { v.sort((x, y) => x - y); const h = v.length >> 1; return +((v[h - 1] + v[h]) / 2).toFixed(1); };
      return { zone: ANTARKTIKA3D.zone, draws: Math.round(C.draws / N), tris: Math.round(C.tris / N), uploads: +(C.up / N).toFixed(1), jsMs: med(js), frameMs: med(tot), items: ANTARKTIKA3D.stats.draws };
    }, [at, st, yaw]);
    console.log(name.padEnd(12), JSON.stringify(out[name]));
    if (shots) { fs.mkdirSync(shots, { recursive: true }); const d = await page.evaluate(() => { const c = document.getElementById('world'); window.__t += 13.9; window.__xrMock.step(window.__t); return c.toDataURL('image/png'); }); fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(d.split(',')[1], 'base64')); }
  }
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
  await browser.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
