#!/usr/bin/env node
/**
 * The founder's hammer, from the menu to the ban, between two real players.
 *
 * The rules have tests of their own. This is the part none of them can see: that whoever `KC_OWNERS` names
 * finds the coat and the hammer in the game, that swinging it into somebody asks what for, and that the
 * answer throws them out and keeps them out. The founder is a browser page; the other is a socket that
 * walks up and stands in front of them.
 *
 * Usage: npm run build && npm run check:founder
 */
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { createIntent } from '@kc/core';
import { PROTOCOL_VERSION, SlotTable, decodeSnapshot, encodeIntent } from '@kc/net';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('check:founder — playwright is not installed; skipping.');
  process.exit(0);
}

const PORT = 8898;
const DATA = '/tmp/kc-founder';
const base = `http://127.0.0.1:${PORT}`;
rmSync(DATA, { recursive: true, force: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server = null;
process.on('exit', () => server?.kill());
async function serve(owners) {
  const before = server;
  if (before) {
    const gone = new Promise((r) => before.on('exit', r));
    before.kill();
    await gone;
  }
  server = spawn(process.execPath, ['dist/server/main.js'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', KC_DATA_DIR: DATA, KC_SESSION_SECRET: 'check-founder-only-not-a-real-secret', KC_OWNERS: owners, KC_PUBLIC_DIR: path.resolve('dist/client') },
    stdio: 'ignore',
  });
  for (let i = 0; i < 80; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return;
    await sleep(150);
  }
  throw new Error('the server never came up');
}
const session = (name) => fetch(`${base}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) }).then((r) => r.json());

let failed = 0;
let run = 0;
const check = (what, ok, detail = '') => {
  run++;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? ` — ${detail}` : ''}`);
};

await serve('');
const founder = await session('Founder');
const other = await session('Other');
await serve(founder.playerId);

const launch = { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };
if (process.env.PLAYWRIGHT_CHROMIUM_PATH) launch.executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const browser = await chromium.launch(launch);
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1024, height: 640 } });
  await context.addInitScript((saved) => {
    localStorage.setItem('kc.session.v1', saved);
    localStorage.setItem('kc.name.v1', 'Founder');
    localStorage.setItem('kc.settings.v1', JSON.stringify({ graphics: { quality: 'low', shadows: false, postProcessing: false, renderScale: 0.5, sceneryDetail: 0.25 } }));
  }, JSON.stringify(founder));
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base, { waitUntil: 'load' });
  const press = (name) => page.locator('button', { hasText: name }).first().click();
  // A player who has been here before goes straight to the menu.
  await page.locator('button', { hasText: /^(Founder|Got it)$/ }).first().waitFor();
  if (await page.locator('button', { hasText: 'Got it' }).count()) await press('Got it');
  await press('Founder');
  await press('Founder coat');
  await press('Ban hammer');
  await page.locator('button', { hasText: 'In your hand' }).waitFor();
  const { equipped } = (await fetch(`${base}/api/profile`, { headers: { authorization: `Bearer ${founder.token}` } }).then((r) => r.json())).profile;
  check('the founder takes the coat and the hammer from the menu', equipped.cosmetics.hands === 'hands_hammer' && equipped.cosmetics.skin === 'skin_founder');
  const refused = await fetch(`${base}/api/equip`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${other.token}` }, body: JSON.stringify({ slot: 'hands', cosmeticId: 'hands_hammer' }) });
  check('nobody else can', refused.status === 400, `HTTP ${refused.status}`);

  // The Training Room puts everybody on one spot.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await press('Game modes');
  await page.locator('.kc-card', { hasText: 'Training Room' }).locator('button').first().click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await press('Private room');
  await press('Create a private room');
  const code = await page.waitForFunction(() => document.body.innerText.match(/KANG-[A-Z0-9]{4}/)?.[0]).then((h) => h.jsonValue());

  const join = () => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    ws.binaryType = 'arraybuffer';
    const state = { ws, heard: [], closed: null, seen: new Map() };
    const slots = new SlotTable();
    ws.addEventListener('message', (e) => {
      if (typeof e.data !== 'string') {
        for (const p of decodeSnapshot(new Uint8Array(e.data), slots, state.seen, new Map()).players) state.seen.set(p.id, p);
        return;
      }
      const message = JSON.parse(e.data);
      state.heard.push(message);
      if (message.t === 'welcome') for (const [id, slot] of message.slots) slots.setSlot(id, slot);
    });
    ws.addEventListener('close', (e) => (state.closed = `${e.code} ${e.reason}`));
    ws.addEventListener('open', () => ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, name: 'Other', animalId: 'kangaroo', cosmetics: {}, platform: 'pc', crossPlay: true, token: other.token, roomCode: code })));
    return state;
  };
  const victim = join();
  // Walks to just in front of the founder, going by what the server tells it of them both.
  const intent = createIntent();
  let tick = 0;
  let where = null;
  const walking = setInterval(() => {
    if (victim.ws.readyState !== 1) return;
    intent.tick = ++tick;
    victim.ws.send(encodeIntent(intent));
  }, 1000 / 60);
  const until = Date.now() + 40_000;
  await page.locator('canvas').first().click({ position: { x: 512, y: 320 } }).catch(() => undefined);
  let asked = false;
  while (!asked && Date.now() < until && !victim.closed) {
    const [me, them] = [victim.seen.get(other.playerId), victim.seen.get(founder.playerId)];
    where = me && them ? { me: [me.x, me.z], them: [them.x, them.z], yaw: them.yaw } : null;
    if (me && them) {
      const [x, z] = [them.x + Math.sin(them.yaw) * 0.75 - me.x, them.z + Math.cos(them.yaw) * 0.75 - me.z];
      intent.lookYaw = Math.atan2(x, z);
      intent.moveZ = Math.hypot(x, z) > 0.3 ? Math.min(1, Math.hypot(x, z) * 0.5) : 0;
    }
    await page.mouse.down();
    await sleep(120);
    await page.mouse.up();
    asked = await page.locator('h1', { hasText: 'Other' }).isVisible().catch(() => false);
  }
  clearInterval(walking);
  check('the hammer coming down on somebody asks what for', asked, asked ? '' : `${JSON.stringify(where)} · heard ${victim.heard.map((m) => m.t).join(' ').slice(0, 200)}`);
  check('and nothing has happened to them yet', victim.closed === null, victim.closed ?? '');
  if (asked) {
    await page.locator('button', { hasText: 'Ban · for ever' }).click();
    for (let i = 0; i < 40 && !victim.closed; i++) await sleep(100);
    check('the bolt is seen by everybody, and they are out', victim.heard.some((m) => m.t === 'struck') && victim.closed?.startsWith('4011'), victim.closed ?? 'still in');
    const again = join();
    for (let i = 0; i < 40 && !again.closed; i++) await sleep(100);
    check('and stay out', again.closed !== null, again.closed ?? 'let back in');
  }
  check('no errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  server?.kill();
}
console.log(`check:founder — ${run - failed}/${run} passed`);
process.exit(failed ? 1 : 0);
