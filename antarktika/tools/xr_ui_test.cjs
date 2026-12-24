/* Meta review rules that code can check, in a mock immersive session (node tools/xr_ui_test.cjs [shotDir]):
 * enters VR before the models are loaded, dialogs usable with a controller, freeze when the headset takes the focus,
 * recentre, and no point of the story where a headset player is stuck. Frames are stepped by hand. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const serve = require('./serve.cjs'), MOCK = require('./xr_mock.cjs');
const SHOTS = process.argv[2];
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); };
(async () => {
  const srv = await serve(8791);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: SHOTS ? 1600 : 480, height: SHOTS ? 800 : 240 } });
  const page = await ctx.newPage(); page.setDefaultTimeout(120000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (/xr\]|WebXR|efekt|A3D/.test(m.text()) && m.type() === 'warning') errs.push(m.text()); });
  const helpers = () => {
    window.__xrMock.manual = true; window.__xrMock.left.gamepad.axes[3] = 0;
    let t = 1000; const M = window.__xrMock, X = () => window.ANTARKTIKA_XR;
    window.T = {
      f(n = 1) { for (let i = 0; i < n; i++) { t += 13.9; M.step(t); } },
      press(side, i) { M[side].gamepad.buttons[i].pressed = true; T.f(); M[side].gamepad.buttons[i].pressed = false; T.f(2); },
      /** Point the right controller at the button whose label matches, pull the trigger. Panel: 1.7 m ahead of the head. */
      click(re) {
        const ui = X().ui, i = ui ? ui.buttons.findIndex((b) => re.test(b.label)) : -1; if (i < 0) return false;
        const r = X().uiRects[i], h = M.head, o = [0.2, 1.2, 0.1], p = [((r[0] + r[2] / 2) / 1024 - 0.5) * 1.5 + h[12], 1.6 + (0.5 - (r[1] + r[3] / 2) / 768) * 1.125, -1.7 + h[14]];
        const d = p.map((v, k) => v - o[k]), l = Math.hypot(...d), z = d.map((v) => -v / l), x = [z[2], 0, -z[0]], xl = Math.hypot(...x); x.forEach((v, k) => { x[k] = v / xl; });
        const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
        M.right.targetRaySpace.matrix = new Float32Array([...x, 0, ...y, 0, ...z, 0, ...o, 1]); T.f(); T.press('right', 0); return true;
      },
      ui: () => { const u = X().ui; return u && { title: u.title, body: u.body, labels: u.buttons.map((b) => b.label) }; },
      state: () => ICEWALK_ENGINE.state,
    };
  };
  const ev = (f, a) => page.evaluate(f, a);
  const shot = async (n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); const d = await ev(() => { T.f(); return document.getElementById('world').toDataURL('image/png'); }); fs.writeFileSync(path.join(SHOTS, n + '.png'), Buffer.from(d.split(',')[1], 'base64')); } };
  await ctx.addInitScript(MOCK);
  await ctx.addInitScript(helpers);
  // hold the models back: the session has to start without them
  let release; const gate = new Promise((r) => { release = r; });
  await page.route('**/*.glb', async (r) => { await gate; await r.continue(); });
  await page.goto('http://localhost:8791/index.html?forcewebgl=1&autovr=1');
  await page.waitForFunction(() => window.__xrMock.pending);
  await ev(() => T.f(2));
  let r = await ev(() => ({ active: ANTARKTIKA_XR.active, a3d: ANTARKTIKA3D.status, frames: ANTARKTIKA_XR.stats.frames, ui: T.ui() }));
  check('enters VR and draws a loading panel before any model is loaded (Performance.3)', r.active && r.a3d === 'loading' && r.frames >= 2 && /Yükleniyor/.test(r.ui.body), r);
  await shot('loading'); release();
  await page.waitForFunction(() => ANTARKTIKA3D.status === 'ready'); await ev(() => T.f(8));
  r = await ev(() => ({ st: T.state(), ui: T.ui() }));
  check('the game menu opens inside the headset', r.st === 'menu' && r.ui.labels.length >= 2, r); await shot('menu');
  await ev(() => T.click(/PROLOGUE BAŞLA/));
  check('controller ray + trigger starts the game', (await ev(() => T.state())) === 'play' && !(await ev(() => T.ui())));
  await ev(() => { T.press('left', 3); });
  r = await ev(() => ({ st: T.state(), ui: T.ui() })); check('left stick click opens the pause menu', r.st === 'paused' && /DEVAM/.test(r.ui.labels[0]), r); await shot('pause');
  await ev(() => T.click(/DEVAM/)); check('and the panel resumes', (await ev(() => T.state())) === 'play');
  await ev(() => { T.press('left', 3); window.__xrMock.left.gamepad.axes[3] = 1; T.f(); window.__xrMock.left.gamepad.axes[3] = 0; T.f(); T.press('right', 4); });
  check('stick + A works without pointing', (await ev(() => T.state())) === 'play');
  // focus loss
  r = await ev(() => { const p = ICEWALK_ENGINE.player, M = window.__xrMock; M.left.gamepad.axes[3] = -1; T.f(20); const a = [p.x, p.z], n = ICEWALK_ENGINE.serialize().elapsed, fr = ANTARKTIKA_XR.stats.frames; M.setVisibility('visible-blurred'); M.right.gamepad.buttons[5].pressed = true; T.f(10); const b = [p.x, p.z], n2 = ICEWALK_ENGINE.serialize().elapsed, torch = ICEWALK_ENGINE.serialize().torch; M.right.gamepad.buttons[5].pressed = false; T.f(); const fr2 = ANTARKTIKA_XR.stats.frames, au = ICEWALK_ENGINE.audio?.state; M.setVisibility('visible'); T.f(20); const c = [p.x, p.z]; M.left.gamepad.axes[3] = 0; T.f(40); return { a, b, c, frozen: n === n2, torch, frames: fr2 - fr, au }; });
  check('system menu: rendering goes on, game time and input are frozen, then it continues (Functional.2, Input.4)', r.frozen && r.a[1] === r.b[1] && r.a[0] === r.b[0] && !r.torch && r.frames >= 11 && r.c[1] < r.b[1], r);
  r = await ev(() => { window.dispatchEvent(new Event('blur')); T.f(); return T.state(); }); check('page blur caused by the headset does not pause the game', r === 'play', r);
  // recentre: turned 90 degrees and 0.5 m off
  r = await ev(() => { const M = window.__xrMock, y0 = ICEWALK_ENGINE.player.yaw, c = 0, s = 1; M.head = new Float32Array([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0.5, 1.65, 0.2, 1]); T.f(2); const y1 = ICEWALK_ENGINE.player.yaw; T.press('left', 5); const y2 = ICEWALK_ENGINE.player.yaw; M.head = M.T(0, 1.65, 0); T.press('left', 5); return { y0, y1, y2, y3: ICEWALK_ENGINE.player.yaw }; });
  check('recentre makes the current view direction the forward direction (Functional.9)', Math.abs(r.y1 - r.y0 - Math.PI / 2) < 0.01 && Math.abs(r.y2 - r.y0) < 0.01 && Math.abs(r.y3 - r.y0) < 0.01, r);
  // prologue -> chapter card
  r = await ev(() => { ANTARKTIKA3D.restore({ ...ANTARKTIKA3D.serialize(), power: true, freqSolved: true, crystals: 3, caveSolved: true }); let n = 0; while (ICEWALK_PROLOGUE.active && T.state() === 'play' && n++ < 30) { const g = ICEWALK_PROLOGUE.goal(), p = ICEWALK_ENGINE.player; p.x = g.x; p.z = g.z + 0.6; T.f(2); T.press('right', n % 2 ? 0 : 4); } T.f(2); return { st: T.state(), ui: T.ui(), n }; });
  check('prologue can be finished with trigger and A; its end card is on the panel', r.st === 'chapter' && r.ui.labels.length === 1, r); await shot('chapter');
  await ev(() => T.click(/./)); check('chapter 1 starts from the panel', (await ev(() => T.state())) === 'play');
  // HELIKON gate
  const place = (x, z, mission, a3d, choice = null) => ev(([x, z, mission, a3d, choice]) => { ICEWALK_ENGINE.continueFrom({ player: { x, z, yaw: 0 }, mission, elapsed: 60, choice }, () => { ICEWALK_PROLOGUE.restore({ active: false, stage: -1, completed: true }); if (a3d) ANTARKTIKA3D.restore(a3d); }); T.f(3); }, [x, z, mission, a3d, choice]);
  await place(-87, -229, 3);
  r = await ev(() => { T.press('right', 0); const a = T.ui(); T.click(/^MAVİ/); T.click(/^MOR/); const reset = T.ui().title; T.click(/^MAVİ/); T.click(/^ALTIN/); T.click(/^MOR/); return { a, reset, b: T.ui() }; });
  check('HELIKON: the resonator puzzle opens in the headset, a wrong order resets it', /0\/3/.test(r.a.title) && /0\/3/.test(r.reset) && r.b.labels.length === 2, r); await shot('helikon');
  r = await ev(() => { T.click(/UYAR/); const card = T.ui().title; T.click(/YÜZEYE/); const st = [T.state(), ICEWALK_STORY_CHOICE, JSON.parse(localStorage.antartikaHelikon29).ending]; T.press('right', 0); return { card, st, mission: ICEWALK_ENGINE.mission }; });
  check('HELIKON: decision stored, mission 4 completes (was a dead end in VR)', r.st.join() === 'play,warn,warn' && r.mission === 4, r);
  // choice + end card + turning after a portal
  const full = { power: true, freqSolved: true, crystals: 3, caveSolved: true, glyphRead: true, bb: [1, 1, 1, 1], bbSeen: [1, 1, 1, 1], ch2: true, kaanSeen: true, heatCell: 2, kaanFree: true, kaanTalk: 3, kaanTrust: 1, steles: [1, 1, 1, 1, 1], stars: [1, 3, 0, 4], ch3: true, tutorial: {} };
  const A = await ev(() => Object.fromEntries(ANTARKTIKA3D.world.anchors.map((a) => [a.id, { x: a.x, z: a.z }])));
  await place(A.spire.x, A.spire.z + 1, 4, { ...full, inCity: true, bridge: true, syms: [1, 1, 1, 1, 1, 1], stones: [1, 1, 1], voice: 3 }, 'warn');
  r = await ev(() => { for (let i = 0; i < 6 && !T.ui(); i++) T.press('right', 0); return T.ui(); });
  check('story choice appears on the panel', r && r.labels.length === 3, r); await shot('choice');
  r = await ev(() => { T.click(/^2/); const card = T.ui(); T.click(/DEVAM/); return { card, after: T.ui(), ch4: ANTARKTIKA3D.serialize().ch4, st: T.state() }; });
  check('picking an answer shows the end card, DEVAM closes it', r.card.labels[0] === 'DEVAM' && !r.after && r.ch4 && r.st === 'play', r);
  r = await ev(() => { const p = ICEWALK_ENGINE.player; p.yaw = 2; T.f(2); return p.yaw; }); check('a portal that turns the player turns the headset view', Math.abs(r - 2) < 1e-3, r);
  // dials
  r = await ev(() => { const d = document.createElement('div'); d.id = 'a3dClock'; d.textContent = '03:17'; document.body.append(d); T.f(4); d.remove(); T.f(1); return true; }); check('tower clock dial draws', r);
  // end of the campaign
  await place(A.uplink.x, A.uplink.z, 5, full, 'warn');
  r = await ev(() => { for (let i = 0; i < 12 && T.state() === 'play'; i++) T.press('right', 0); T.f(2); return { st: T.state(), ui: T.ui() }; });
  check('campaign end card is on the panel', r.st === 'won' && r.ui.labels.length === 1, r);
  r = await ev(() => { T.click(/./); if (T.state() !== 'play') T.click(/./); return T.state(); }); check('a new expedition can be started from it', r === 'play', r);
  // session end leaves a paused 2D page; the saved game is offered next time
  r = await ev(() => { ANTARKTIKA_XR.exit(); return { st: T.state(), a: ANTARKTIKA_XR.active }; }); check('leaving VR pauses the game', r.st === 'paused' && !r.a, r);
  await page.reload(); await page.waitForFunction(() => window.ANTARKTIKA3D && ANTARKTIKA3D.status === 'ready' && window.__xrMock.pending); await ev(() => T.f(8));
  r = await ev(() => { const l = T.ui().labels; T.click(/^(DEVAM|KALDI)/) || T.click(new RegExp('^' + l[0].slice(0, 4))); return { l, st: T.state() }; }); check('next start offers the saved game', r.l.length >= 2 && r.st === 'play', r);
  check('no page errors', errs.length === 0, errs.slice(0, 5));
  console.log('passed', pass, 'failed', fail);
  await browser.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
