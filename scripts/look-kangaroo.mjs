#!/usr/bin/env node
/**
 * Pictures of the kangaroo and its hands, through the game's own Avatar and Renderer
 * (packages/client/look-kangaroo.html). Serve the working copy first: `node scripts/look.mjs serve <port>`.
 *
 *   PORT=<port> node scripts/look-kangaroo.mjs <out prefix> '<shots>|all' [low|medium|high] [extra query]
 *
 * A shot: `{"cam":[x,y,z],"at":[x,y,z]}`, and any of `fov`, `yaw`, `head` (eye height), `hands`
 * (`[[left xyz],[right xyz]]` from the feet), `palm` (euler of an open right hand, mirrored for the left),
 * `curl`, `closed`, `wear` (slot → cosmetic id), `first` (a player's own view), `speed`, `t` (seconds).
 * The kangaroo stands at the origin facing +Z. `all` is the standard set, or name some of it: `face,hands`.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Palms on the ground, eyes at 0.7 m: how everybody in a headset gets about.
const onArms = { head: 0.7, hands: [[0.28, 0.06, 0.42], [-0.26, 0.06, 0.3]], palm: [0, 0, 0] };
const own = { first: true, head: 0.75, cam: [0, 0.75, 0.08], at: [0, 0.42, 0.6], fov: 80 };
const SHOTS = {
  face: { cam: [0.3, 1.55, 1.38], at: [0, 1.47, 0.42], fov: 38 },
  side: { cam: [1.05, 1.5, 0.45], at: [0, 1.48, 0.42], fov: 42 },
  front: { cam: [0.5, 1.2, 2.5], at: [0, 1.0, 0.1], fov: 46 },
  quarter: { cam: [1.9, 1.2, 1.7], at: [0, 0.95, 0], fov: 46 },
  back: { cam: [-1.2, 1.3, -2.0], at: [0, 0.95, 0], fov: 50 },
  far: { cam: [2.5, 1.0, 5.4], at: [0, 0.9, 0], fov: 40 },
  arms: { ...onArms, cam: [1.0, 0.75, 1.7], at: [0, 0.45, 0.1], fov: 50 },
  armside: { ...onArms, cam: [2.0, 0.7, 0.2], at: [0, 0.45, 0], fov: 50 },
  own: { ...own, hands: [[0.17, 0.45, 0.42], [-0.17, 0.45, 0.42]], palm: [0, 0, 0] },
  palms: { ...own, hands: [[0.15, 0.55, 0.36], [-0.15, 0.55, 0.36]], palm: [-1.1, 0, 3.14] },
  hand: { ...own, hands: [[0.3, 0.45, 0.4], [-0.06, 0.52, 0.34]], palm: [0.1, 0.25, 0.1], fov: 40, at: [-0.05, 0.5, 0.42] },
  fists: { ...own, hands: [[0.14, 0.6, 0.38], [-0.14, 0.6, 0.38]], palm: [0, 0, 0], curl: [0.9, 1, 1, 1, 1] },
};

const [prefix, which = 'all', tier = 'medium', extra = '&plat=vr'] = process.argv.slice(2);
const names = which === 'all' ? Object.keys(SHOTS) : which.split(',');
const shots = which.startsWith('[') ? JSON.parse(which).map((s, i) => [String(i), s]) : names.map((n) => [n, SHOTS[n]]);
const { chromium } = await import('playwright');
const known = process.env.PLAYWRIGHT_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
const browser = await chromium.launch({
  ...(existsSync(known) ? { executablePath: known } : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 720 } });
  page.setDefaultTimeout(110_000);
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('console', m.text().slice(0, 900)));
  await page.goto(`http://127.0.0.1:${process.env.PORT ?? 5216}/look-kangaroo.html?tier=${tier}${extra}`);
  await page.waitForFunction(() => document.title === 'ready');
  await page.waitForLoadState('networkidle');
  mkdirSync(path.dirname(path.resolve(prefix)), { recursive: true });
  for (const [name, shot] of shots) {
    const url = await page.evaluate((s) => window.shoot(s), { ...shot, ...JSON.parse(process.env.WITH ?? '{}') });
    writeFileSync(`${prefix}-${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
  }
} finally {
  await browser.close();
}
