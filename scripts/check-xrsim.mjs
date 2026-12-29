#!/usr/bin/env node
/**
 * The desktop VR simulator, driven in a real browser, and the two ways the VR path can fail.
 *
 * Unit tests cover what each key means (`desktopXr.test.ts`). This covers whether a key pressed on
 * the page reaches the simulation: through IWER's emulated headset, WebXR, three.js, `VRInput`
 * and the intent, into the player the simulation holds (`__kcSelf`, webdriver only, read only).
 * A screenshot cannot say a grip closed the left hand; `__kcSelf` can.
 *
 * Three pages:
 * 1. `?xrsim`: boots as VR, enters an emulated session, and every control moves what it should.
 * 2. A browser that says it can present but refuses the session (a PC with an OpenXR runtime and
 *    the headset off): the failure is on screen, and "Play on desktop" gives a playable page.
 * 3. `?xrsim` beside a real headset: the simulator stays off and says so.
 *
 * Zero console errors is a pass condition. Playwright is not a declared dependency, so this skips
 * cleanly without it, as check:smoke does.
 *
 * Usage: npm run build && npm run check:xrsim
 */

import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('check:xrsim — playwright is not installed; skipping.');
  process.exit(0);
}

const PORT = 8874;
const PUBLIC_DIR = path.resolve('dist/client');
const ART_INSTALLED =
  existsSync(path.join(PUBLIC_DIR, 'models')) &&
  readdirSync(path.join(PUBLIC_DIR, 'models'), { recursive: true }).some((f) => String(f).endsWith('.glb'));
const server = spawn(process.execPath, ['dist/server/main.js'], {
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', KC_DATA_DIR: '/tmp/kc-xrsim', KC_PUBLIC_DIR: PUBLIC_DIR },
  stdio: ['ignore', 'pipe', 'pipe'],
});
/** The same game where it is sold (`KC_SELL_FULL_GAME`), and nothing of it is played for nothing. */
const SOLD_PORT = PORT + 1;
const shopServer = spawn(process.execPath, ['dist/server/main.js'], {
  env: { ...process.env, PORT: String(SOLD_PORT), HOST: '127.0.0.1', KC_DATA_DIR: '/tmp/kc-xrsim-sold', KC_PUBLIC_DIR: PUBLIC_DIR, KC_SELL_FULL_GAME: 'all' },
  stdio: 'ignore',
});
process.on('exit', () => shopServer.kill());
const serverLog = [];
server.stdout.on('data', (d) => serverLog.push(String(d)));
server.stderr.on('data', (d) => serverLog.push(String(d)));
const stopServer = () => {
  if (!server.killed) server.kill();
};
process.on('exit', stopServer);
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 80; i++) {
  try {
    if ((await fetch(base)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 150));
}

// The full browser in its new headless mode, not Playwright's default headless shell. Under pointer
// lock the shell reports each mouse move as a jump to the page's origin and back (+860 then -860 px
// for a 20 px move, measured), which turned the emulated head 9 rad and threw a hand 1.08 m the
// wrong way in CI. The full browser reports the 20 px.
const launch = { channel: 'chromium', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] };
if (process.env.PLAYWRIGHT_CHROMIUM_PATH) {
  delete launch.channel;
  launch.executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
}
const browser = await chromium.launch(launch);

const results = [];
/** Where to leave pictures for somebody to look at, if anywhere. */
const shots = process.env.KC_SHOTS;
const errors = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The game's own bits (`Buttons` in @kc/core), written out so this script needs no TypeScript.
const BIT = { Jump: 1, Sprint: 2, Emote: 64, UseGadget: 512, CycleGadget: 1024, Shop: 2048, Talk: 4096 };
const LEFT = 0;
const RIGHT = 1;

/** A fresh page on the game, and nothing pressed. */
async function openPage(label, query, { initScript, settings, fresh = false, at = base } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript((seed) => {
    // Lowest graphics: swiftshader draws a frame a second at the default tier.
    localStorage.setItem(
      'kc.settings.v1',
      JSON.stringify({
        graphics: { quality: 'low', shadows: false, postProcessing: false, renderScale: 0.5, sceneryDetail: 0.25 },
        ...seed,
      }),
    );
  }, settings ?? {});
  // Past the half minute of moves, which a first launch starts with; one that asks for it has its own check.
  if (!fresh) await context.addInitScript(() => localStorage.setItem('kc.drill.v1', '1'));
  if (initScript) await context.addInitScript(initScript);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on('console', (m) => {
    if (m.type() !== 'error' || /Failed to load resource/.test(m.text())) return;
    errors.push(`[${label}] ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() < 400) return;
    const at = new URL(r.url()).pathname;
    if (at.startsWith('/.well-known/appspecific/')) return;
    if (!ART_INSTALLED && at.startsWith('/models/')) return;
    errors.push(`[${label}] ${r.status()} ${at}`);
  });
  page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
  await page.goto(`${at}/${query}`, { waitUntil: 'load' });
  return { page, context };
}

/** …through the name screen and the tutorial to the main menu. */
async function openGame(label, query, options) {
  const { page, context } = await openPage(label, query, options);
  await page.locator('input[type=text]').first().fill('XrSimTester');
  await page.locator('button', { hasText: 'Start' }).first().click();
  await page.locator('button', { hasText: 'Got it' }).first().click();
  await page.locator('button', { hasText: 'Practice with bots' }).first().waitFor();
  return { page, context };
}

const self = (page) => page.evaluate(() => window.__kcSelf?.() ?? null);
/** Hold `press` until `test(self)` holds or `ms` passes; true if it held. */
async function holdUntil(page, press, release, test, ms = 4000) {
  await press();
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end) {
    last = await self(page);
    if (last && test(last)) break;
    await wait(80);
  }
  await release();
  return last && test(last) ? last : null;
}

/** Points at the rows of a headset's panel with the emulated head. */
function pointer(page) {
  // The page draws a frame or two a second, and what the ray is on is only known once one is drawn.
  const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return {
    /** Face the panel and tilt down its rows, a frame at a time, until the ray is on the one asked for. */
    aimAt: (id, sides = null) =>
      page.evaluate(async ([id, sides]) => {
        // Straight ahead; the panels to its right and left; and where the shop's goes when its room has arrived.
        const own = ['wardrobe', 'shop', 'crates'].includes(id);
        for (const yaw of sides ?? (window.__kcVr?.()?.shopRoom ? [-0.8, 0] : own ? [-0.6, -0.7] : [0, -0.6, 0.6])) {
          // The lowest row of a list stands 0.07 rad high; the rows of the picker of cards, 0.04.
          for (let pitch = 0.6; pitch > -0.6; pitch -= sides ? 0.03 : 0.05) {
            Object.assign(window.__kcXrSim, { yaw, pitch });
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            if (window.__kcVr?.()?.hovered === id) return true;
          }
        }
        return false;
      }, [id, sides]),
    async pull() {
      await page.mouse.down();
      await wait(250);
      await frame();
      await page.mouse.up();
      await frame();
    },
  };
}

try {
  // ── The icon on a headset ─────────────────────────────────────────────────────────────────────
  // Installed from the Horizon Store there is no page to press anything on: a new player's first
  // launch has to end in VR, with a name, on its own.
  {
    const { page, context } = await openPage('launch', '?xrsim', { fresh: true, initScript: () => { window.getDigitalGoodsService = async () => { throw new Error('no store here'); }; } });
    const inside = await page.waitForFunction(() => window.__kcVr?.()?.drill === true, null, { timeout: 60000 }).then(() => true, () => false);
    const name = await page.evaluate(() => localStorage.getItem('kc.name.v1') ?? Object.entries(localStorage).find(([k]) => /name/.test(k))?.[1] ?? '');
    const presenting = /In VR/.test((await page.locator('#kc-xrsim').textContent().catch(() => '')) ?? '');
    check('started from its icon it goes into VR by itself, with a name', inside && presenting && /Roo\d{4}/.test(name), `lesson ${inside}, presenting ${presenting}, name ${name}`);
    // The lesson is to its left, and can be left.
    await page.locator('canvas').first().click({ position: { x: 640, y: 360 } });
    const { aimAt, pull } = pointer(page);
    if (process.env.KC_XRSIM_SHOTS) await page.screenshot({ path: path.join(process.env.KC_XRSIM_SHOTS, 'vr-drill.png') });
    const aimed = await aimAt('skip', [0.65, 0.55, 0.75]);
    if (aimed) await pull();
    const after = await page.evaluate(() => [window.__kcVr?.()?.menu, window.__kcVr?.()?.drill, localStorage['kc.drill.v1']]);
    check('…to a lesson of the moves, which one press leaves for the menu, for good', aimed && after.join() === 'true,false,1', `aimed ${aimed}: ${after.join(' ')}`);
    await context.close();
  }
  if (process.argv.includes('--launch')) throw null;
  // ── 0. The opal shop ──────────────────────────────────────────────────────────────────────────
  // Before any round: the first panel, the shop, a page of it, a costume, bought and worn. A headset
  // has no other way to it.
  {
    const { page, context } = await openGame('shop', '?xrsim');
    await page.locator('button', { hasText: 'Enter VR' }).first().click();
    await page.waitForFunction(() => window.__kcVr?.()?.menu === true, null, { timeout: 30000 }).catch(() => undefined);
    await page.locator('canvas').first().click({ position: { x: 640, y: 360 } });
    const { aimAt, pull } = pointer(page);
    const way = [];
    for (const id of ['shop', 'page:costumes', 'item:costume_patrol']) {
      if (!(await aimAt(id))) break;
      await pull();
      way.push(id);
    }
    const buy = way.length === 3 && (await aimAt('buy:costume_patrol'));
    check('the opal shop is reached and a costume chosen by pointing', buy, `${way.join(' → ')}${buy ? '' : ` ✗ ${JSON.stringify(await page.evaluate(() => window.__kcVr?.()))}`}`);
    if (shots) await page.screenshot({ path: `${shots}/vr-shop.png` });
    if (buy) {
      await pull();
      await wait(800);
      check('…and is theirs to wear once bought', await aimAt('wear:costume_patrol'));
      for (let i = 0; i < 3 && (await page.evaluate(() => window.__kcVr?.()?.shop)); i++) if (await aimAt('back')) await pull();
      const wardrobe = [];
      for (const id of ['wardrobe', 'slot:hat', 'item:hat_patrol']) {
        if (!(await aimAt(id))) break;
        await pull();
        wardrobe.push(id);
      }
      await wait(600);
      // Pressed once it is on, and the panel says so by offering to take it off.
      check('…and the wardrobe puts it on', wardrobe.length === 3 && (await aimAt('none')), wardrobe.join(' → '));
    }
    await context.close();
  }
  // The settings, which were on the flat page only; and how to play, read to the end.
  {
    const { page, context } = await openGame('settings', '?xrsim');
    await page.locator('button', { hasText: 'Enter VR' }).first().click();
    await page.waitForFunction(() => /In VR/.test(document.getElementById('kc-xrsim')?.textContent ?? ''), null, { timeout: 15000 });
    await wait(1500);
    await page.locator('canvas').first().click();
    await wait(500);
    const { aimAt, pull } = pointer(page);
    const dark = () => page.evaluate(() => JSON.parse(localStorage['kc.settings.v1'] ?? '{}').comfort?.vignette ?? null);
    const pressed = [];
    for (const id of ['settings', 'page:comfort', 'vignette']) {
      if (!(await aimAt(id))) break;
      await pull();
      pressed.push(id);
    }
    const first = await dark();
    if (pressed.length === 3) await pull();
    const second = await dark();
    check('a comfort setting is found and changed without taking the headset off', pressed.length === 3 && first !== null && first !== second, `${pressed.join(' → ')}: ${first} → ${second}`);
    if (process.env.KC_XRSIM_SHOTS) await page.screenshot({ path: path.join(process.env.KC_XRSIM_SHOTS, 'xrsim-settings.png') });
    for (let i = 0; i < 2; i++) if (await aimAt('back')) await pull();
    let cards = 0;
    if (await aimAt('lessons')) {
      await pull();
      if (process.env.KC_XRSIM_SHOTS) await page.screenshot({ path: path.join(process.env.KC_XRSIM_SHOTS, 'xrsim-lessons.png') });
      for (; cards < 30 && (await page.evaluate(() => window.__kcVr?.()?.lessons)); cards++) {
        if (cards === 0 && !(await aimAt('next'))) break;
        await pull();
      }
    }
    check('how to play is read a card at a time, to the end', cards > 5 && (await page.evaluate(() => window.__kcVr?.()?.menu)), `${cards} cards`);
    // The cards a game is chosen from: turned to their second page, one chosen with a map, and Play says so.
    // The panel is broad: how far to the side the head turns for each.
    const picked = [];
    for (const [id, sides] of [['modes', [0]], ['next', [0, -0.1]], ['mode:cage-fight', [0]], ['map:outback-station', [-0.15, -0.25, -0.05]], ['back', [0.2, 0.28, 0.12, 0.36, 0.44, 0.52]]]) {
      if (!(await aimAt(id, sides))) break;
      await pull();
      picked.push(id);
      if (shots && id === 'map:outback-station') await page.screenshot({ path: `${shots}/vr-modes.png` });
    }
    const kept = await page.evaluate(() => [window.__kcVr?.()?.play, localStorage['kc.choice.v1']]);
    check('a mode and a map are chosen from their cards, and kept', picked.length === 5 && kept[0] === 'Cage Fight \u2013 Outback Station' && kept[1] === '{"modeId":"cage-fight","mapId":"outback-station"}', `${picked.join(' → ')}: ${kept.join(' ')}`);
    // A room for friends, which only the page could make: with bots, and with a gravity of its own that is said on the way in.
    const opened = [];
    for (const id of ['room', 'gravity', 'open']) {
      if (!(await aimAt(id))) break;
      if (shots && id === 'open') await page.screenshot({ path: `${shots}/vr-room.png` });
      await pull();
      opened.push(id);
    }
    const said = await page.waitForFunction(() => /low gravity/.test(window.__kcVr?.()?.toast ?? '') && window.__kcVr().toast, null, { timeout: 30000 }).then((h) => h.jsonValue(), () => '');
    check('a private room with a gravity of its own is opened from the headset', opened.length === 3 && Boolean(said), `${opened.join(' → ')}: ${said}`);
    await context.close();
  }
  // ── The game where it is sold ─────────────────────────────────────────────────────────────────
  {
    const { page, context } = await openGame('sold', '?xrsim', { at: `http://127.0.0.1:${SOLD_PORT}` });
    await page.locator('button', { hasText: 'Enter VR' }).first().click();
    await page.waitForFunction(() => window.__kcVr?.()?.menu === true, null, { timeout: 30000 }).catch(() => undefined);
    await page.locator('canvas').first().click({ position: { x: 640, y: 360 } });
    const { aimAt, pull } = pointer(page);
    const offered = () => page.evaluate(() => window.__kcVr?.()?.fullGame === true);
    if (await aimAt('play')) await pull();
    const stopped = await offered();
    const bought = stopped && (await aimAt('buy'));
    if (shots) await page.screenshot({ path: `${shots}/vr-full.png` });
    if (bought) await pull();
    await page.waitForFunction(() => window.__kcVr?.()?.menu === true, null, { timeout: 15000 }).catch(() => undefined);
    const open = bought && !(await offered());
    if (open && (await aimAt('play'))) await pull();
    const playing = await page.waitForFunction(() => !window.__kcVr?.()?.menu && !window.__kcVr?.()?.fullGame && window.__kcSelf?.(), null, { timeout: 30000 }).then(() => true, () => false);
    check('where the game is sold, Play offers it, and starts once it is bought', stopped && open && playing, `offered ${stopped}, bought ${bought}, playing ${playing}`);
    await context.close();
  }
  if (process.argv.includes('--menus')) throw null;
  // ── 1. The simulator ──────────────────────────────────────────────────────────────────────────
  {
    // Assisted movement, so the sticks and the hop are live; arms-first takes both away by design.
    const { page } = await openGame('xrsim', '?xrsim', { settings: { comfort: { vrLocomotion: 'assisted' } } });
    const emulated = await page.evaluate(() => Boolean(document.getElementById('kc-xrsim')) && Boolean(navigator.xr));
    check('?xrsim installs the emulated runtime and its controls', emulated);
    const enter = page.locator('button', { hasText: 'Enter VR' });
    check('the page booted as VR (an "Enter VR" button)', (await enter.count()) > 0);

    await page.locator('button', { hasText: 'Practice with bots' }).first().click();
    await wait(1500);
    await enter.first().click();
    await page.waitForFunction(() => /In VR/.test(document.getElementById('kc-xrsim')?.textContent ?? ''), null, { timeout: 15000 });
    check('Enter VR starts an emulated session', true);
    const start = await page.waitForFunction(() => {
      const view = window.__kcSelf?.();
      return view && view.hands[0].tracked && view.hands[1].tracked ? view : null;
    }, null, { timeout: 15000 }).then((h) => h.jsonValue()).catch(() => null);
    check('both controllers reach the simulation as tracked hands', Boolean(start));

    // The picture: an emulated session that drew nothing is the black screen this exists to catch.
    await wait(1500);
    const shot = await page.screenshot({ path: path.join(process.env.KC_XRSIM_SHOTS ?? '/tmp', 'xrsim-session.png') });
    const lit = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 36;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, 64, 36);
      const d = g.getImageData(0, 0, 64, 36).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      return sum / (d.length / 4);
    }, shot.toString('base64'));
    check('the emulated session draws the world, not a black screen', lit > 25, `mean luminance ${lit.toFixed(1)}`);

    // Look.
    let mouseX = 640;
    await page.mouse.move(mouseX, 360);
    const before = await self(page);
    for (let x = mouseX + 20; x <= mouseX + 200; x += 20) await page.mouse.move(x, 360);
    mouseX += 200;
    const turned = await holdUntil(page, async () => {}, async () => {}, (s) => s.yaw - before.yaw < -0.25, 6000);
    const after = turned ?? (await self(page));
    check('moving the mouse right turns the head right', Boolean(turned), `yaw ${before.yaw.toFixed(2)} → ${after.yaw.toFixed(2)}`);

    // Grips, each on its own hand. The sim's hands[0] is its LEFT hand.
    const rightGrip = await holdUntil(page, () => page.mouse.down({ button: 'right' }), () => page.mouse.up({ button: 'right' }), (s) => s.hands[RIGHT].gripHeld);
    check('right mouse closes the right hand, and only it', Boolean(rightGrip) && !rightGrip.hands[LEFT].gripHeld);
    const leftGrip = await holdUntil(page, () => page.keyboard.down('KeyE'), () => page.keyboard.up('KeyE'), (s) => s.hands[LEFT].gripHeld);
    check('E closes the left hand, and only it', Boolean(leftGrip) && !leftGrip.hands[RIGHT].gripHeld);

    // Buttons, through VR_BINDINGS into the intent.
    const button = async (name, bit, press, release) => {
      const got = await holdUntil(page, press, release, (s) => (s.buttons & bit) !== 0);
      check(`${name}`, Boolean(got));
    };
    await button('left mouse is the right trigger (Use gadget)', BIT.UseGadget, () => page.mouse.down(), () => page.mouse.up());
    await button('Q is the left trigger (Next gadget)', BIT.CycleGadget, () => page.keyboard.down('KeyQ'), () => page.keyboard.up('KeyQ'));
    await button('Space is A (Hop)', BIT.Jump, () => page.keyboard.down('Space'), () => page.keyboard.up('Space'));
    await button('F is X (Shop / board)', BIT.Shop, () => page.keyboard.down('KeyF'), () => page.keyboard.up('KeyF'));
    await button('R is B (Emote)', BIT.Emote, () => page.keyboard.down('KeyR'), () => page.keyboard.up('KeyR'));
    await button('Shift is the right stick press (Sprint)', BIT.Sprint, () => page.keyboard.down('ShiftLeft'), () => page.keyboard.up('ShiftLeft'));
    await button('V is the left stick press (Talk)', BIT.Talk, () => page.keyboard.down('KeyV'), () => page.keyboard.up('KeyV'));

    // Moving with the left stick. Polled, not timed: under swiftshader a session draws about two
    // frames a second and each frame steps at most 100 ms of game, so wall time says little.
    const from = (await self(page)).position;
    const walkedTo = await holdUntil(
      page,
      () => page.keyboard.down('KeyW'),
      () => page.keyboard.up('KeyW'),
      (s) => Math.hypot(s.position.x - from.x, s.position.z - from.z) > 1,
      15000,
    );
    const walked = walkedTo ? Math.hypot(walkedTo.position.x - from.x, walkedTo.position.z - from.z) : 0;
    check('W walks with the left thumbstick', walked > 1, `${walked.toFixed(2)} m`);
    // Which way. The simulator's head looks down -z turned by its yaw, and nothing has snap-turned
    // the rig yet, so that is the view in the world. The body used to face the other way: -1.00.
    if (walkedTo) {
      const headYaw = await page.evaluate(() => window.__kcXrSim.yaw);
      const view = [-Math.sin(headYaw), -Math.cos(headYaw)];
      const along = ((walkedTo.position.x - from.x) * view[0] + (walkedTo.position.z - from.z) * view[1]) / walked;
      check('…the way the head is looking', along > 0.9, `${along.toFixed(2)} along the view`);
    }

    // Turning with the right stick (a snap turn by default).
    const yaw0 = (await self(page)).yaw;
    const snapped = await holdUntil(page, () => page.keyboard.down('ArrowRight'), () => page.keyboard.up('ArrowRight'), (s) => Math.abs(s.yaw - yaw0) > 0.3);
    check('→ turns with the right thumbstick', Boolean(snapped), snapped ? `yaw ${yaw0.toFixed(2)} → ${snapped.yaw.toFixed(2)}` : '');

    // A hand moved on its own: the mouse is where the look test left it, so move on from there.
    // Leaving it to jump back to the middle first moved the hand 200 px the wrong way.
    // Measured in the world, against the view's own right: the player stands still, so the hand's
    // world position moves only because the mouse moved it.
    const viewRight = async () => {
      const headYaw = await page.evaluate(() => window.__kcXrSim.yaw);
      const turn = (await self(page)).yaw - Math.atan2(Math.sin(headYaw + Math.PI), Math.cos(headYaw + Math.PI));
      const yaw = headYaw + turn;
      // Looking down -z turned by `yaw`, a viewer's right is +x turned by the same.
      return [Math.cos(yaw), -Math.sin(yaw)];
    };
    const right = await viewRight();
    const handBefore = (await self(page)).hands[RIGHT].world;
    const sideways = (s) => (s.hands[RIGHT].world.x - handBefore.x) * right[0] + (s.hands[RIGHT].world.z - handBefore.z) * right[1];
    await page.keyboard.down('Digit2');
    for (let x = mouseX + 20; x <= mouseX + 120; x += 20) await page.mouse.move(x, 360);
    mouseX += 120;
    const handMoved = await holdUntil(page, async () => {}, async () => {}, (s) => sideways(s) > 0.12, 6000);
    await page.keyboard.up('Digit2');
    const moved = sideways(handMoved ?? (await self(page)));
    check('holding 2 moves the right hand with the mouse, to the right', Boolean(handMoved), `${moved.toFixed(2)} m to the view's right`);

    // A hand pushed out in front of the body with 2 and the wheel. (The J/K jab is one frame long
    // at the two frames a second this draws here; its 6–12 m/s profile is asserted at a real frame
    // rate in desktopXr.test.ts instead.) In front means forward of the body, which is the half-turn
    // fix again: before it, a hand in front of the face was behind the body.
    await page.keyboard.press('KeyX');
    const restZ = (await holdUntil(page, async () => {}, async () => {}, (s) => s.hands[RIGHT].local.z > 0.2, 6000))?.hands[RIGHT].local.z;
    check('a hand at rest is in front of the body', restZ !== undefined, restZ !== undefined ? `${restZ.toFixed(2)} m forward` : '');
    await page.keyboard.down('Digit2');
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
    const pushed = await holdUntil(page, async () => {}, async () => {}, (s) => s.hands[RIGHT].local.z - (restZ ?? 0) > 0.25, 6000);
    await page.keyboard.up('Digit2');
    check('2 + the wheel pushes the right hand forward', Boolean(pushed), pushed ? `${pushed.hands[RIGHT].local.z.toFixed(2)} m forward` : '');
    await page.keyboard.press('KeyX');

    // Y on the left controller (G) snaps the fingers: the little menu of maps and games over that hand.
    const panels = () => page.evaluate(() => window.__kcVr());
    const snapUntil = async (want) => {
      await page.keyboard.down('KeyG');
      await page.waitForFunction((w) => window.__kcVr().snap === w, want, { timeout: 15000 }).catch(() => {});
      await page.keyboard.up('KeyG');
      return (await panels()).snap === want;
    };
    check('Y snaps the fingers and opens the menu of maps and games', await snapUntil(true));
    if (shots) await page.screenshot({ path: `${shots}/snap.png` });
    check('…a second snap puts it away', await snapUntil(false));

    // Bare hands (Y, since T is the game's chat key): IWER swaps the controllers for joint-tracked hands, as a Quest does when the
    // controllers are put down. three.js leaves the grip space alone for a hand, so a hand read from
    // it sat at the player's feet; it is read from the palm's joints now.
    await page.keyboard.press('KeyY');
    const bare = await holdUntil(page, async () => {}, async () => {}, (s) => s.hands[RIGHT].tracked && s.hands[RIGHT].world.y - s.position.y > 0.2, 8000);
    const bareNow = bare ?? (await self(page));
    check('Y switches to bare hands, tracked where the hand is rather than at the feet', Boolean(bare), `right hand ${(bareNow.hands[RIGHT].world.y - bareNow.position.y).toFixed(2)} m above the feet`);
    const bareFrom = bareNow.hands[RIGHT].world;
    await page.keyboard.down('Digit2');
    for (let x = mouseX + 20; x <= mouseX + 120; x += 20) await page.mouse.move(x, 360);
    mouseX += 120;
    const bareMoved = await holdUntil(page, async () => {}, async () => {}, (s) => Math.hypot(s.hands[RIGHT].world.x - bareFrom.x, s.hands[RIGHT].world.z - bareFrom.z) > 0.12, 6000);
    await page.keyboard.up('Digit2');
    check('a bare hand follows the hand, not a grip space left behind', Boolean(bareMoved));
    const barePinch = await holdUntil(page, () => page.keyboard.down('KeyE'), () => page.keyboard.up('KeyE'), (s) => s.hands[LEFT].gripHeld, 6000);
    check('a bare hand closes on a pinch', Boolean(barePinch));
    const bareGadget = await holdUntil(page, () => page.mouse.down({ button: 'right' }), () => page.mouse.up({ button: 'right' }), (s) => (s.buttons & BIT.UseGadget) !== 0, 2500);
    check('…and a pinch does not fire the gadget', !bareGadget);
    await page.keyboard.press('KeyY');
    await page.keyboard.press('KeyX');

    // Leaning into a wall: a real head goes past where the body stops, and the eye must not be
    // shown what is behind the wall (`eyeCoverFor`). Walk forward until something stops the body,
    // then lean the head into it.
    const open = await self(page);
    check('in the open the view is not darkened', open.eye.cover === 0, `eye ${open.eye.clearance.toFixed(2)} m from the nearest wall`);
    await page.keyboard.down('KeyW');
    let lastPos = open.position;
    let still = 0;
    const walkEnd = Date.now() + 120_000;
    while (Date.now() < walkEnd && still < 5) {
      await wait(500);
      const s = await self(page);
      still = Math.hypot(s.position.x - lastPos.x, s.position.z - lastPos.z) < 0.03 ? still + 1 : 0;
      lastPos = s.position;
    }
    await page.keyboard.up('KeyW');
    const atWall = await self(page);
    const leaned = await holdUntil(page, () => page.keyboard.down('KeyL'), () => page.keyboard.up('KeyL'), (s) => s.eye.cover >= 0.99, 15000);
    check(
      'leaning the head into the wall it walked to blacks the view out',
      Boolean(leaned),
      leaned
        ? `eye ${leaned.eye.clearance.toFixed(2)} m (inside is negative), cover ${leaned.eye.cover.toFixed(2)}`
        : `stopped=${still >= 5}, eye ${atWall.eye.clearance.toFixed(2)} m before leaning`,
    );
    const cleared = await holdUntil(page, async () => {}, async () => {}, (s) => s.eye.cover === 0, 10000);
    check('…and straightening up clears it', Boolean(cleared));

    // Ducking.
    const ducked = await holdUntil(page, () => page.keyboard.down('KeyC'), () => page.keyboard.up('KeyC'), (s) => s.headHeight < 1.15, 8000);
    const standing = (await self(page)).headHeight;
    check('holding C ducks the head below the crouch line', Boolean(ducked), ducked ? `${ducked.headHeight.toFixed(2)} m` : `still ${standing.toFixed(2)} m`);

    // The headset's system menu (M, the Meta button): Meta's VRC.Quest.Functional.2 pauses a
    // single-player round, and VRC.Quest.Input.4 hides our hands and ignores input.
    await page.keyboard.press('KeyM');
    const blurred = await page.waitForFunction(() => {
      const v = window.__kcSelf?.();
      return v && v.paused ? v : null;
    }, null, { timeout: 15000 }).then((h) => h.jsonValue()).catch(() => null);
    check('the system menu pauses a practice round', Boolean(blurred));
    if (blurred) {
      await wait(1500);
      const later = await self(page);
      check('…the simulation stands still while it is open', later.tick === blurred.tick, `tick ${blurred.tick} → ${later.tick}`);
      check('…our hands are not drawn', later.handsDrawn === false);
      await page.keyboard.down('Space');
      await wait(600);
      const pressed = await self(page);
      await page.keyboard.up('Space');
      check('…and a button pressed meanwhile reaches nothing', (pressed.buttons & BIT.Jump) === 0);
    }
    await page.keyboard.press('KeyM');
    const back = await page.waitForFunction((t0) => {
      const v = window.__kcSelf?.();
      return v && !v.paused && v.tick > t0 + 2 && v.handsDrawn ? v : null;
    }, blurred?.tick ?? 0, { timeout: 15000 }).then((h) => h.jsonValue()).catch(() => null);
    check('closing the system menu resumes the round with the hands back', Boolean(back));

    // The end of a round. The flat results screen is DOM, which a headset never draws: the round
    // used to end on nothing, with the wrist HUD hidden for good. The round is ended on demand
    // (`__kcEndRound`), because a practice round lasts minutes and this runs at a frame or two a
    // second; what follows is the headset's own way on.
    const vr = () => page.evaluate(() => window.__kcVr?.() ?? null);
    const inRound = await vr();
    check('the wrist HUD is strapped on and shown during a round', Boolean(inRound?.wrist?.visible && inRound.wrist.attached), JSON.stringify(inRound?.wrist));
    // Being caught, in words a headset can see: the page's own toast is not drawn in one.
    const caught = await page.evaluate(() => (window.__kcToast?.("You're IT!", 'bad'), window.__kcVr?.()?.toast));
    check('a catch is written up in the room, in front of the player', caught === "You're IT!", String(caught));
    if (process.env.KC_SHOTS) {
      await wait(1200);
      await page.screenshot({ path: path.join(process.env.KC_SHOTS, 'vr-toast.png') });
    }
    // It is counted in frames drawn, of which a loaded CI machine manages one in a second or two.
    const tookDown = await page.waitForFunction(() => window.__kcVr?.()?.toast === '', null, { timeout: 120000 }).then(() => true).catch(() => false);
    check('…and gone again by itself', tookDown);
    await page.evaluate(() => window.__kcEndRound?.());
    await page.waitForFunction(() => window.__kcVr?.()?.results === true, null, { timeout: 30000 }).catch(() => undefined);
    const ended = await vr();
    check('a round that ends shows a results panel in the headset', Boolean(ended?.results), JSON.stringify(ended));
    check('…and the wrist HUD steps aside for it', ended?.wrist?.visible === false);
    // Aim at "Play again" as a player would: face the panel, then tilt down the rows.
    const { aimAt, pull } = pointer(page);
    const aimed = await aimAt('again');
    check('the controller ray can point at "Play again"', aimed, aimed ? '' : JSON.stringify(await vr()));
    if (aimed) {
      await pull();
      await page.waitForFunction(() => window.__kcVr?.()?.results === false, null, { timeout: 30000 }).catch(() => undefined);
      const again = await vr();
      check('pulling the trigger on it starts the next round, with the wrist HUD back', again?.results === false && again?.wrist?.visible === true, JSON.stringify(again));
    }
    await page.evaluate(() => window.__kcXrSim.reset());

    // Out again. A captured mouse sends every click to the view, so let it go first, as a tester
    // presses Esc (which the browser keeps for itself and a page cannot press).
    await page.evaluate(() => document.exitPointerLock?.());
    await page.locator('#kc-xrsim button', { hasText: 'Exit VR' }).click();
    await page.waitForFunction(() => /No headset needed/.test(document.getElementById('kc-xrsim')?.textContent ?? ''), null, { timeout: 15000 });
    // In a match the menu that comes back is the pause menu.
    const menuBack = await page.locator('button', { hasText: 'Resume' }).first().isVisible().catch(() => false);
    check('Exit VR ends the session and brings the menu back', menuBack);
  }

  // ── 2. A VR start that fails ─────────────────────────────────────────────────────────────────
  {
    const refuses = () => {
      // What a PC with an OpenXR runtime and the headset off looks like to a page.
      const xr = {
        isSessionSupported: async (mode) => mode === 'immersive-vr',
        requestSession: async () => {
          throw new DOMException('The VR headset is not connected.', 'NotSupportedError');
        },
        addEventListener() {},
        removeEventListener() {},
      };
      Object.defineProperty(navigator, 'xr', { value: xr, configurable: true });
    };
    const { page } = await openGame('fallback', '', { initScript: refuses });
    await page.locator('button', { hasText: 'Enter VR' }).first().click();
    const notice = page.locator('#kc-vr-failed');
    await notice.waitFor({ timeout: 10000 }).catch(() => undefined);
    const text = (await notice.textContent().catch(() => '')) ?? '';
    check('a refused VR session is said on screen, with the reason', text.includes('VR could not start') && text.includes('not connected'));
    await page.locator('#kc-vr-failed button', { hasText: 'Play on desktop' }).click();
    await page.waitForURL(/platform=pc/, { timeout: 15000 });
    await page.locator('button', { hasText: 'Practice with bots' }).first().waitFor();
    const enterGone = (await page.locator('button', { hasText: 'Enter VR' }).count()) === 0;
    const back = await page.locator('button', { hasText: 'Back to VR' }).isVisible().catch(() => false);
    check('"Play on desktop" reloads as the desktop game, with a way back to VR', enterGone && back);
    await page.locator('button', { hasText: 'Practice with bots' }).first().click();
    await wait(1500);
    const flat = await self(page);
    const fromPc = flat?.position;
    const toPc = fromPc
      ? (await holdUntil(page, () => page.keyboard.down('KeyW'), () => page.keyboard.up('KeyW'), (s) => Math.hypot(s.position.x - fromPc.x, s.position.z - fromPc.z) > 1, 15000))?.position
      : null;
    const moved = fromPc && toPc ? Math.hypot(toPc.x - fromPc.x, toPc.z - fromPc.z) : 0;
    check('…and that page is played with the keyboard', Boolean(flat) && !flat.hands[0].tracked && moved > 1, `${moved.toFixed(2)} m`);
    // Right as the drawn camera has it, not as the game's yaw arithmetic does: that arithmetic had
    // left and right swapped on every platform, and D walked the player -1.00 along the screen.
    // From a standstill: W's run is still coasting, and its forward drift is not D's doing.
    let before = await self(page);
    for (let i = 0; i < 40 && before; i++) {
      await wait(250);
      const now = await self(page);
      const still = now && Math.hypot(now.position.x - before.position.x, now.position.z - before.position.z) < 0.01;
      before = now;
      if (still) break;
    }
    const stepped = before
      ? await holdUntil(page, () => page.keyboard.down('KeyD'), () => page.keyboard.up('KeyD'), (s) => Math.hypot(s.position.x - before.position.x, s.position.z - before.position.z) > 1, 15000)
      : null;
    const sx = stepped ? stepped.position.x - before.position.x : 0;
    const sz = stepped ? stepped.position.z - before.position.z : 0;
    const right = before ? (sx * before.screenRight.x + sz * before.screenRight.z) / (Math.hypot(sx, sz) || 1) : 0;
    check('…where D steps to the right of the screen', right > 0.9, `${right.toFixed(2)} along the camera's right`);
  }

  // ── 3. Beside a real headset ─────────────────────────────────────────────────────────────────
  {
    const presents = () => {
      Object.defineProperty(navigator, 'xr', {
        value: { isSessionSupported: async (mode) => mode === 'immersive-vr', requestSession: async () => { throw new Error('not in this check'); }, addEventListener() {}, removeEventListener() {} },
        configurable: true,
      });
    };
    // Read straight after loading: the notice fades after 12 s, and the name screen takes longer.
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.addInitScript(presents);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`[headset] pageerror: ${e.message}`));
    await page.goto(`${base}/?xrsim`, { waitUntil: 'load' });
    const notice = (await page.locator('#kc-xrsim-notice').textContent({ timeout: 10000 }).catch(() => '')) ?? '';
    const overlay = await page.locator('#kc-xrsim').count();
    check('?xrsim beside a real headset stays off and says so', overlay === 0 && notice.includes('can already enter VR'));
  }
} catch (error) {
  if (error !== null) check('the check ran to the end', false, String(error?.stack ?? error));
} finally {
  await browser.close();
  stopServer();
}

check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
const failed = results.filter((r) => !r.ok);
console.log(`\ncheck:xrsim — ${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  if (serverLog.length) console.log(serverLog.slice(-20).join(''));
  process.exit(1);
}
