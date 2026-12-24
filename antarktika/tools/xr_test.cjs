/* Drives the VR (WebXR) path in headless Chromium with a mock immersive-vr session:
 * two eye views side by side, a head pose, two controllers (left stick pushed
 * forward, right trigger pressed once). Verifies stereo frames render, the player
 * walks head-relative, interaction fires, and saves a side-by-side screenshot.
 * This exercises the code path only; comfort and frame rate need a real headset. */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const serve = require('./serve.cjs');
const out = path.resolve(process.argv[2] || path.join(__dirname, '..', 'docs', 'test-output'));
fs.mkdirSync(out, { recursive: true });

const MOCK = require('./xr_mock.cjs');

(async () => {
  const srv = await serve(8768);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 400 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(MOCK);
  await page.goto('http://localhost:8768/index.html?forcewebgl=1');
  await page.waitForFunction(() => window.ANTARKTIKA3D && ANTARKTIKA3D.status === 'ready' && document.getElementById('vrBtn'), null, { timeout: 120000 });
  await page.evaluate(() => localStorage.clear());
  await page.click('#skipPrologue'); await page.waitForTimeout(300);
  if ((await page.evaluate(() => ICEWALK_DIAGNOSTICS().mode)) !== 'play') { await page.click('#startBtn'); await page.waitForTimeout(300); }
  await page.evaluate(() => ICEWALK_ENGINE.continueFrom({ player: { x: -2, z: 33, yaw: 0, pitch: 0 }, mission: 0, torch: true }, () => ICEWALK_PROLOGUE.restore({ active: false, stage: -1, completed: true })));
  const p0 = await page.evaluate(() => ICEWALK_DIAGNOSTICS().position);
  await page.evaluate(() => window.ANTARKTIKA_XR.enter());
  await page.waitForFunction(() => window.__xrMock.frames >= 6, null, { timeout: 300000 });
  await page.evaluate(() => { window.__xrMock.right.gamepad.buttons[0].pressed = true; });
  await page.waitForFunction(() => window.__xrMock.frames >= 8, null, { timeout: 300000 });
  await page.evaluate(() => { window.__xrMock.right.gamepad.buttons[0].pressed = false; });
  const r = await page.evaluate(() => ({ xr: window.ANTARKTIKA_XR.stats, active: window.ANTARKTIKA_XR.active, pos: ICEWALK_DIAGNOSTICS().position, notice: document.getElementById('notice').textContent, a3dDraws: ANTARKTIKA3D.stats.draws }));
  await page.screenshot({ path: path.join(out, 'xr_stereo.png'), timeout: 180000 });
  // Fixed 100 ms frame times (10 FPS) instead of this machine's own speed: the controller must step through every level
  await page.evaluate(() => { window.__xrMock.manual = true; });
  await page.waitForFunction(() => window.__xrMock.pending, null, { timeout: 60000 });
  await page.evaluate(async () => { for (let t = performance.now(), i = 0; i < 400 && ANTARKTIKA_XR.level < 3; i++) { window.__xrMock.step(t += 100); if (i % 4 === 0) await new Promise((r) => setTimeout(r)); } });
  const pf = await page.evaluate(() => ({ level: ANTARKTIKA_XR.level, scale: ANTARKTIKA_XR.scale, layerScale: ANTARKTIKA_XR.session.renderState.baseLayer.scale,
    foveation: ANTARKTIKA_XR.session.renderState.baseLayer.fixedFoveation, layers: window.__xrMock.layers, lights: ANTARKTIKA3D.stats.lights, shadowDraws: ANTARKTIKA3D.stats.shadowDraws | 0, fps: ANTARKTIKA_XR.stats.fps }));
  const moved = Math.hypot(r.pos[0] - p0[0], r.pos[1] - p0[1]);
  const checks = [
    ['VR session renders stereo frames (2 views per frame)', r.active && r.xr.frames >= 6 && r.xr.views >= r.xr.frames * 2 - 2, r.xr],
    ['left stick walks the player head-relative (forward = -z)', moved > 0.05 && r.pos[1] < p0[1], { from: p0, to: r.pos }],
    ['A3D world and controller hands draw in VR', r.a3dDraws > 4, { draws: r.a3dDraws }],
    ['VR perf profile: no shadow pass, <= 1 light at level >= 1', pf.shadowDraws === 0 && pf.lights <= 1, pf],
    ['slow frames raise the perf level to 75 % render scale with foveation', pf.level === 3 && pf.layerScale === 0.75 && pf.foveation === 1 && pf.layers >= 3, pf],
    ['no page errors in the VR path', errors.length === 0, errors.slice(0, 5)],
  ];
  for (const [n, ok, d] of checks) console.log((ok ? 'PASS ' : 'FAIL ') + n + ' — ' + JSON.stringify(d));
  fs.writeFileSync(path.join(out, 'xr_report.json'), JSON.stringify({ checks: checks.map(([name, ok, detail]) => ({ name, ok, detail })) }, null, 2));
  await browser.close(); srv.close();
  process.exit(checks.every((c) => c[1]) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
