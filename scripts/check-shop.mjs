#!/usr/bin/env node
/**
 * The opal shop, used as a player uses it: the day's free opals, a costume bought and worn, a pack paid for,
 * a pass, and all of it still there after a reload. The server is a development one, whose "store" says yes to
 * anything (`DevReceiptVerifier`); the same page against a production server must have no pack to press.
 *
 * Usage: npm run build && npm run check:shop   [-- --shots <dir>]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('check:shop — playwright is not installed; skipping.');
  process.exit(0);
}
const at = process.argv.indexOf('--shots');
const shots = at > 0 ? process.argv[at + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });

const servers = [];
process.on('exit', () => servers.forEach((s) => s.kill()));
async function serve(port, env) {
  const data = `/tmp/kc-shop-${port}`;
  rmSync(data, { recursive: true, force: true });
  servers.push(spawn(process.execPath, ['dist/server/main.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', KC_DATA_DIR: data, KC_PUBLIC_DIR: path.resolve('dist/client'), ...env }, stdio: 'ignore' }));
  for (let i = 0; i < 80; i++) {
    if (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false)) return `http://127.0.0.1:${port}`;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`no server on ${port}`);
}

let failed = 0;
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const [play, real] = await Promise.all([serve(8911, { NODE_ENV: 'development' }), serve(8912, { NODE_ENV: 'production', KC_SESSION_SECRET: 'check-shop' })]);
const browser = await chromium.launch({
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
});
const errors = [];
async function open(base) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 800 }, deviceScaleFactor: shots ? 2 : 1 });
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('kc.settings.v1', JSON.stringify({ graphics: { quality: 'low', autoAdjust: false } })));
  await page.goto(`${base}/?platform=pc`);
  await page.getByRole('textbox').first().fill('Shopper');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Got it' }).click();
  await page.getByRole('button', { name: 'Opal shop' }).click();
  return page;
}
const tokenOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('kc.session.v1') ?? 'null')?.token ?? null);
const opals = async (page) => Number((await page.locator('.kc-opal-shop').innerText()).match(/You have (\d+) opals/)?.[1]);
const shot = (page, name) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : null);
const card = (page, name) => page.locator('.kc-shop-card', { has: page.getByRole('heading', { name, exact: true }) });

const page = await open(play);
check('a new player has opals', (await opals(page)) === 100, `${await opals(page)}`);
const pictures = await page.evaluate(async () => {
  const images = [...document.querySelectorAll('.kc-shop-picture')];
  images.forEach((i) => (i.loading = 'eager'));
  await Promise.all(images.map((i) => i.decode().catch(() => undefined)));
  return { all: images.length, drawn: images.filter((i) => i.naturalWidth > 0).length };
});
check('everything on the shelf has its picture', pictures.all > 20 && pictures.all === pictures.drawn, `${pictures.drawn} of ${pictures.all}`);
await shot(page, 'shop');

await page.getByRole('button', { name: /Take today/ }).click();
await page.waitForFunction(() => /You have 120 opals/.test(document.body.innerText));
check('the day’s opals are free', true, '100 → 120');

await card(page, 'Surf Patrol').getByRole('button', { name: 'Try on' }).click();
check('a picture is pressed to try it on', (await card(page, 'Surf Patrol').locator('.kc-shop-try').getAttribute('aria-pressed')) === 'true' && (await page.locator('.kc-shop-stage canvas').count()) === 1);
await page.waitForTimeout(shots ? 6000 : 0);
await shot(page, 'trying');
await card(page, 'Surf Patrol').locator('.kc-btn').click();
await shot(page, 'confirm');
check('one press buys nothing', await page.getByRole('button', { name: /^Buy for/ }).isVisible());
await page.getByRole('button', { name: /^Buy for/ }).click();
await card(page, 'Surf Patrol').getByRole('button', { name: 'Wear it' }).click();
await page.getByText('You are wearing Surf Patrol.').waitFor();
check('a costume is bought and put on', (await opals(page)) === 20, `${await opals(page)} opals left`);

await card(page, 'Boomer Club').locator('.kc-btn').click();
check('what cannot be paid for is not taken', /opals short/.test(await page.locator('.kc-opal-shop').innerText()));
await page.locator('.kc-shop-card', { hasText: 'Pouch of Opals' }).locator('.kc-btn').click();
await page.waitForFunction(() => /You have 370 opals/.test(document.body.innerText));
check('a pack adds its opals once', true, '20 → 370');
await page.locator('.kc-shop-card', { hasText: 'Pouch of Opals' }).scrollIntoViewIfNeeded();
await shot(page, 'packs');
await card(page, 'Boomer Club').locator('.kc-btn').click();
await page.getByRole('button', { name: /^Buy for/ }).click();
await page.getByText('Boomer Club is yours.').waitFor();

await page.reload();
await page.getByRole('button', { name: 'Opal shop' }).click();
const kept = await page.evaluate(async () => {
  const token = JSON.parse(localStorage.getItem('kc.session.v1')).token;
  return (await (await fetch('/api/profile', { headers: { authorization: `Bearer ${token}` } })).json()).profile;
});
check('all of it is there after a reload', kept.opals === 170 && kept.passes.includes('club') && kept.equipped.cosmetics.hat === 'hat_patrol' && kept.ownedCosmetics.includes('skin_midnight'), `${kept.opals} opals, passes ${kept.passes}, wearing ${kept.equipped.cosmetics.hat}`);
// And all of it goes, when that is asked for: Meta wants the way to it easy to find.
await page.getByRole('button', { name: 'Back' }).click();
await page.getByRole('button', { name: 'Settings' }).click();
await shot(page, 'settings');
const old = await tokenOf(page);
await page.getByRole('button', { name: 'Delete my account' }).click();
check('one press deletes nothing', (await tokenOf(page)) === old && /do not come back/.test(await page.locator('.kc-notice').innerText()));
await shot(page, 'delete');
// The page starts again by itself.
await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Yes, delete it for good' }).click()]);
await page.getByRole('button', { name: 'Start' }).waitFor();
const refused = (await fetch(`${play}/api/profile`, { headers: { authorization: `Bearer ${old}` } })).status;
check('a deleted account is gone, and the game asks for a name', (await tokenOf(page)) === null && refused === 401, `its key gets HTTP ${refused}, kept here: ${await tokenOf(page)}`);
await page.goto(`${play}/privacy`);
check('the privacy policy says how', /Delete my account/.test(await page.locator('main').innerText()));
await shot(page, 'privacy');
await page.close();

const live = await open(real);
const pays = await live.locator('.kc-shop-card', { hasText: 'of Opals' }).locator('.kc-btn').evaluateAll((all) => all.map((b) => b.disabled));
check('a real server with no store behind it sells no packs', pays.length === 4 && pays.every(Boolean), 'and says so');
const forged = await live.evaluate(async () => {
  const token = JSON.parse(localStorage.getItem('kc.session.v1')).token;
  return (await fetch('/api/purchase', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ itemId: 'opals_625', receipt: 'dev:opals_625:1' }) })).status;
});
check('nor takes a made-up receipt', forged === 400, `HTTP ${forged}`);
check('no errors', errors.length === 0, errors[0] ?? 'none');
await browser.close();
console.log(`check:shop — ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
