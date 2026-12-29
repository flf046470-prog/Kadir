#!/usr/bin/env node
/**
 * Being bothered in a headset, and being asked to a party in one, against a real server.
 *
 * Meta wants whoever is bothering a player out of their way at once. The unit suite holds the panel's rules
 * (`people.test.ts`) and the server's (`moderation.test.ts`); neither says that two pulls of a trigger in VR
 * reach the server. Here a player in the emulated headset snaps their fingers, points and pulls, and a moderator
 * on another socket says what arrived.
 *
 * Usage: npm run build && npm run check:people
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('check:people — playwright is not installed; skipping.');
  process.exit(0);
}

// A free one: a run left over from before would otherwise be the server this one talks to.
const PORT = await new Promise((resolve) => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});
const SECRET = 'check-people';
const base = `http://127.0.0.1:${PORT}`;
const PROTOCOL = Number(/PROTOCOL_VERSION = (\d+)/.exec(readFileSync('packages/net/src/constants.ts', 'utf8'))[1]);
const DATA = mkdtempSync(path.join(tmpdir(), 'kc-people-'));
const server = spawn(process.execPath, ['dist/server/main.js'], {
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', KC_DATA_DIR: DATA, KC_PUBLIC_DIR: path.resolve('dist/client'), KC_SESSION_SECRET: SECRET, KC_MODERATORS: 'the-moderator' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const log = [];
server.stdout.on('data', (d) => log.push(String(d)));
server.stderr.on('data', (d) => log.push(String(d)));
process.on('exit', () => {
  server.kill();
  rmSync(DATA, { recursive: true, force: true, maxRetries: 5 });
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 80 && !(await fetch(base).then((r) => r.ok, () => false)); i++) await wait(150);

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
async function until(test, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    const got = await test();
    if (got) return got;
  }
  return null;
}

const token = (id) => {
  const payload = `${id}.${Date.now() + 3_600_000}`;
  return `${payload}.${createHmac('sha256', SECRET).update(payload).digest('base64url')}`;
};
const api = async (id, at, body) =>
  (await fetch(`${base}/api/${at}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token(id)}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json();

// Standing still is still said: a client the server hears nothing from for 30 s has left.
const STILL = Buffer.from(
  execFileSync('node_modules/.bin/tsx', ['-e', "const { createIntent } = require('@kc/core'); const { encodeIntent } = require('@kc/net'); process.stdout.write(Buffer.from(encodeIntent(createIntent())).toString('hex'))"], { encoding: 'utf8' }),
  'hex',
);

/** Somebody else, on a socket of their own. */
async function join(id, name, roomCode) {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const heard = [];
  socket.addEventListener('message', (e) => typeof e.data === 'string' && heard.push(JSON.parse(e.data)));
  await new Promise((r) => socket.addEventListener('open', r));
  socket.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL, name, animalId: 'kangaroo', cosmetics: {}, platform: 'vr', crossPlay: true, token: token(id), roomCode }));
  await until(() => heard.some((m) => m.t === 'welcome'));
  const still = setInterval(() => socket.readyState === 1 && socket.send(STILL), 1000);
  socket.addEventListener('close', () => clearInterval(still));
  return { socket, heard, joined: heard.some((m) => m.t === 'welcome') };
}

const errors = [];
const browser = await chromium.launch({
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : { channel: 'chromium' }),
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(() => {
    localStorage.setItem('kc.settings.v1', JSON.stringify({ graphics: { quality: 'low', shadows: false, postProcessing: false, renderScale: 0.5, sceneryDetail: 0.25 } }));
    localStorage.setItem('kc.drill.v1', '1');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/?xrsim`, { waitUntil: 'load' });
  await page.locator('input[type=text]').first().fill('Headset');
  await page.locator('button', { hasText: 'Start' }).first().click();
  await page.locator('button', { hasText: 'Got it' }).first().click();
  await page.locator('button', { hasText: 'Private room' }).first().click();
  await page.locator('button', { hasText: 'Create a private room' }).first().click();
  const code = await until(async () => (/KANG-[A-Z0-9]{4}/.exec(await page.evaluate(() => document.body.innerText)) ?? [])[0]);
  check('a room is made', Boolean(code), code ?? '');
  const bother = await join('the-bother', 'Bother', code);
  const moderator = await join('the-moderator', 'Moderator', code);
  check('two others come in', bother.joined && moderator.joined);
  await page.locator('button', { hasText: 'Enter VR' }).first().click();
  await page.waitForFunction(() => /In VR/.test(document.querySelector('#kc-xrsim')?.textContent ?? '') && window.__kcVr?.()?.wrist);

  // The first click only takes the mouse. Pressed by hand: `locator.click` waits on the page between its steps, and
  // gave up after 30 s on a CI machine that draws a headset's frame in seconds.
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await wait(300);
  await page.mouse.up();
  const vr = () => page.evaluate(() => window.__kcVr());
  // The page draws a frame or two a second here, and a press between two frames is no press.
  const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // Only the hand that points at a row can press it: the mouse is the right trigger, Q the left.
  let left = false;
  const pull = async () => {
    await (left ? page.keyboard.down('KeyQ') : page.mouse.down());
    await wait(300);
    await frames();
    await (left ? page.keyboard.up('KeyQ') : page.mouse.up());
    await frames();
    await wait(350); // a second press inside 300 ms is not one
  };
  /** Look about until a hand is on the row asked for, where it should be first. */
  const aim = async (id, yaws = [0, 0.15, -0.15]) => {
    const on = await page.evaluate(async ([id, yaws]) => {
      const seen = new Set();
      for (const yaw of yaws)
        for (let pitch = 0.8; pitch > -0.6; pitch -= 0.045) {
          Object.assign(window.__kcXrSim, { yaw, pitch });
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const { hands } = window.__kcVr();
          for (const on of hands) if (on) seen.add(on);
          if (hands.includes(id)) return hands.indexOf(id);
        }
      return [...seen].join(' ') || 'nothing';
    }, [id, yaws]);
    left = on === 0;
    return typeof on === 'number' || on;
  };
  // Held until the menu is as wanted, and let go long enough to be seen: how long a key has to be down for one frame to catch
  // it is up to the machine, and CI draws less than one a second.
  const snapTo = async (wanted) => {
    // A slow machine is here for longer than a round lasts, and a snap opens nothing while its results are up.
    if ((await vr()).results) {
      await aim('again', [0, 0.15, -0.15, 0.3, -0.3]);
      await pull();
    }
    for (let i = 0; i < 3 && (await vr()).snap !== wanted; i++) {
      await page.keyboard.down('KeyG');
      await until(async () => (await vr()).snap === wanted);
      await page.keyboard.up('KeyG');
      await page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r)); });
    }
    return (await vr()).snap === wanted;
  };
  const snap = async () => {
    await page.evaluate(() => Object.assign(window.__kcXrSim, { yaw: 0, pitch: 0 }));
    await wait(300);
    await snapTo(false);
    return snapTo(true);
  };

  check('a snap of the fingers opens the menu', Boolean(await snap()));
  const row = await aim('people');
  check('"Players here" is on it', row === true, String(row));
  await pull();
  const names = await until(async () => (await vr()).people);
  check('one pull opens the names', Boolean(names), names ? '' : JSON.stringify(await vr()));
  const block = await aim('block:the-bother', [-0.1, 0, -0.2, 0.1]);
  await pull();
  check('the second pull blocks them', block === true && (await aim('unblock:the-bother', [-0.1, 0, -0.2, 0.1])) === true, String(block));
  const report = await aim('report:the-bother', [-0.3, -0.2, -0.1, 0]);
  await pull();
  // Asked what it was for, they walk away from the question: it goes all the same (and after 8 s if they stay).
  await snap();
  const told = await until(() => moderator.heard.find((m) => m.t === 'mod-report')?.report, 60_000);
  check('and so does Report, with nothing more asked', report === true && told?.targetId === 'the-bother', told ? `${told.targetName}: ${told.reason}` : `${report}, nothing came`);

  // Asked to a party, in the headset: words in the room, and the first row of the same menu.
  // The one who is neither of the others.
  const me = bother.heard.find((m) => m.t === 'welcome').players.map((p) => p.id).find((id) => id !== 'the-bother' && id !== 'the-moderator');
  await api('the-moderator', 'friends/request', { playerId: me });
  await page.evaluate(async (from) => {
    const token = Object.values(localStorage).map((v) => /[\w-]+\.\d{13}\.[\w-]+/.exec(v)?.[0]).find(Boolean);
    await fetch('/api/friends/accept', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ playerId: from }) });
  }, 'the-moderator');
  const asked = await api('the-moderator', 'party/invite', { playerId: me });
  check('a friend asks them to a party', asked.ok === true, asked.message);
  const words = await until(async () => /party/.test((await vr()).toast) && (await vr()).toast, 20_000);
  check('it is said in the headset', Boolean(words), words ?? '');
  // The menu of a moment ago is still up, from before the invitation: one snap shuts it, the next opens it afresh.
  await snap();
  const joinRow = await aim('join');
  await pull();
  const party = await until(async () => ((await api('the-moderator', 'social')).party?.members ?? []).some((m) => (m.playerId ?? m.id) === me));
  check('and one pull says yes', joinRow === true && Boolean(party), `${joinRow}${joinRow === true ? '' : ` ${JSON.stringify(await vr())}`}`);
} catch (error) {
  check('the check ran to the end', false, String(error?.stack ?? error));
} finally {
  await browser.close();
}
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(`\ncheck:people — ${results.filter(Boolean).length}/${results.length} passed`);
if (results.includes(false)) console.log(log.slice(-10).join(''));
process.exit(results.includes(false) ? 1 : 0);
