#!/usr/bin/env node
/**
 * The game as a headset runs it, one frame at a time: both eyes, 72 frames a second, every map and
 * the skies that cost the most.
 *
 * There is no headset here, so this does not say what a Quest's frame rate is. It says what each
 * frame would hand one: draw calls and triangles over both eyes, and how evenly the view moves, which
 * are the two things a player feels as heat and as nausea. The page runs on a held clock
 * (`timeControlSource`), so a frame is 1/72 s of game however long this machine takes over it.
 *
 * Usage: npm run build:client && npm run check:headset [-- --shots <dir>] [-- --hz 90] [-- --only <text>]
 */

import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { drawCounterSource, judder, quantile, stoppedFrames, worstVerticalJolt } from './lib/headset.mjs';
import { enterMatch, rollPastCountdown } from './lib/listing.mjs';
import { timeControlSource } from './lib/trailer.mjs';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('check:headset — playwright is not installed; skipping.');
  process.exit(0);
}

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? null : process.argv[i + 1];
};
const HZ = Number(arg('hz') ?? 72);
const SHOTS = arg('shots');
const ONLY = arg('only');

/**
 * What a frame may cost, over both eyes together. The triangles are the low end of the 750k-1M this
 * project holds a Quest 2 to (CLAUDE.md, "The frame budget"); the calls are a tenth over the most any
 * scene here makes, so that a feature which adds a draw per object is noticed when it is added.
 */
const MAX_CALLS = 265;
const MAX_TRIANGLES = 750_000;
/** The eye's speed may change by this share of itself between frames of a steady walk. */
const MAX_JUDDER = 0.1;
/** Metres the eye may jump up or down in one frame beyond its motion. A step is eased to under this. */
const MAX_JOLT = 0.05;

const SCENES = [
  { name: 'jungle, day', map: 'Jungle World', mode: 'Kangaroo Chase', sky: 'day' },
  { name: 'jungle, a shower', map: 'Jungle World', mode: 'Kangaroo Chase', sky: 'shower' },
  { name: 'jungle, rain', map: 'Jungle World', mode: 'Kangaroo Chase', sky: 'rain' },
  { name: 'glacier, snow', map: 'Glacier World', mode: 'Kangaroo Chase', sky: 'snow' },
  { name: 'outback, sunset', map: 'Outback Station', mode: 'Kangaroo Chase', sky: 'sunset' },
  { name: 'outback, night haul', map: 'Outback Station', mode: 'Night Haul', sky: 'night' },
  { name: 'jungle, croc crossing', map: 'Jungle World', mode: 'Croc Crossing', sky: 'day' },
  { name: 'jungle, cage fight', map: 'Jungle World', mode: 'Cage Fight', sky: 'day', watch: true },
  { name: 'crate opening', map: 'Jungle World', mode: 'Kangaroo Chase', sky: 'day', crate: { rarity: 'legendary', coins: 0, cosmeticId: 'skin_gold' } },
  { name: 'crate of coins', map: 'Jungle World', mode: 'Kangaroo Chase', sky: 'day', crate: { rarity: 'common', coins: 150 } },
  { name: 'opal shop', map: 'Jungle World', mode: 'Kangaroo Chase', sky: 'day', shop: true },
].filter((s) => !ONLY || s.name.includes(ONLY));

const ROOT = path.resolve('dist/client');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = createServer((req, res) => {
  const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!file.startsWith(ROOT) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/?xrsim=stereo`;

const launch = { channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] };
if (process.env.PLAYWRIGHT_CHROMIUM_PATH) {
  delete launch.channel;
  launch.executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
}
const browser = await chromium.launch(launch);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} — ${detail}`);
};

/** Step `frames` headset frames with nothing drawn, turning the head by `turn` radians in all. */
const run = (page, frames, turn = 0) =>
  page.evaluate(
    ([n, ms, by]) => {
      const gl = window.__kcGl;
      gl.draw = false;
      const out = [];
      for (let i = 0; i < n; i++) {
        window.__kcXrSim.yaw += by / n;
        gl.calls = 0;
        gl.triangles = 0;
        const t = gl.now();
        window.__kcTime.step(ms);
        const cpu = gl.now() - t;
        const s = window.__kcSelf();
        out.push({ calls: gl.calls, triangles: gl.triangles, cpu, x: s.eye.x, y: s.eye.y, z: s.eye.z });
      }
      return out;
    },
    [frames, 1000 / HZ, turn],
  );

const shoot = async (page, file) => {
  const jpeg = await page.evaluate((ms) => {
    window.__kcGl.draw = true;
    return window.__kcTime.step(ms, true);
  }, 1000 / HZ);
  writeFileSync(path.join(SHOTS, `${file}.jpg`), Buffer.from(jpeg.split(',')[1], 'base64'));
};

async function scene({ name, map, mode, sky, crate, shop, watch }) {
  // A Quest's browser reports eight cores, which is what `suggestQuality` reads: the tier a real
  // headset starts at.
  const context = await browser.newContext({ viewport: { width: 1280, height: 640 } });
  const errors = [];
  await context.addInitScript(drawCounterSource());
  await context.addInitScript(timeControlSource());
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
    localStorage.setItem('kc.settings.v1', JSON.stringify({ comfort: { vrLocomotion: 'assisted' } }));
    localStorage.setItem('kc.drill.v1', '1');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (e) => errors.push(e.message));
  // A shader that does not compile draws nothing, costs nothing and throws nothing: every number here
  // passed with the whole ground missing. three.js says so on the console and nowhere else.
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text().replaceAll(/\s+/g, ' ').slice(0, 400));
  });
  try {
    await enterMatch(page, base, mode, (m) => errors.push(m), map, { held: true });
    await page.evaluate((s) => window.__kcSky(s), sky);
    await page.locator('button', { hasText: 'Enter VR' }).first().click();
    await page.evaluate(() => (window.__kcGl.draw = false));
    for (let i = 0; i < 100 && !(await page.evaluate(() => { window.__kcTime.step(50); return window.__kcSelf()?.hands[0].tracked; })); i++) await page.waitForTimeout(100);
    if (!(await rollPastCountdown(page))) errors.push('the round never started');
    // The models and photographed textures arrive over real time.
    await page.waitForTimeout(4000);
    await run(page, 20);

    if (shop) {
      // The shop round the player, looked at all the way round: the room is drawn, and the map is not.
      await page.evaluate(() => window.__kcShowShop());
      await page.waitForTimeout(1500);
      const seen = [];
      for (let i = 0; i < 4; i++) {
        if (SHOTS) await shoot(page, `${name.replaceAll(/[ ,]+/g, '-')}-${i}`);
        seen.push(...(await run(page, Math.round(HZ / 2), Math.PI / 2)));
      }
      const calls = Math.max(...seen.map((f) => f.calls));
      const triangles = Math.max(...seen.map((f) => f.triangles));
      console.log(`\n${name}: ${seen.length} frames at ${HZ} Hz`);
      check('in the shop', await page.evaluate(() => window.__kcScene().getObjectByName('shop-goods') !== undefined), 'its shelves are round the player');
      check('draw calls, both eyes', calls <= MAX_CALLS, `${calls} at most (budget ${MAX_CALLS})`);
      check('triangles, both eyes', triangles <= MAX_TRIANGLES, `${Math.round(triangles / 1000)}k at most (budget ${MAX_TRIANGLES / 1000}k)`);
      check('no errors', errors.length === 0, errors.join(' | ') || 'none');
      return;
    }

    if (crate) {
      // The whole opening, looked at where it is: the hut and the chest are drawn, and the map is not.
      await page.evaluate((d) => window.__kcShowCrate(d), crate);
      await page.waitForTimeout(1500);
      const seen = [];
      for (let i = 0; i < 6; i++) {
        seen.push(...(await run(page, HZ)));
        if (SHOTS) await shoot(page, `${name.replaceAll(/[ ,]+/g, '-')}-${i}`);
      }
      const calls = Math.max(...seen.map((f) => f.calls));
      const triangles = Math.max(...seen.map((f) => f.triangles));
      console.log(`\n${name}: ${seen.length} frames at ${HZ} Hz`);
      check('it opened', (await page.evaluate(() => window.__kcVr().crate)) === 'open', 'the lid is up and the prize is out');
      check('in the hut', await page.evaluate(() => window.__kcScene().getObjectByName('hut-room') !== undefined), 'the chest did not have to be opened out in the map');
      check('draw calls, both eyes', calls <= MAX_CALLS, `${calls} at most (budget ${MAX_CALLS})`);
      check('triangles, both eyes', triangles <= MAX_TRIANGLES, `${Math.round(triangles / 1000)}k at most (budget ${MAX_TRIANGLES / 1000}k)`);
      check('no errors', errors.length === 0, errors.join(' | ') || 'none');
      return;
    }

    const still = await run(page, HZ, Math.PI * 2);
    if (SHOTS) for (let i = 0; i < 4; i++) {
      await shoot(page, `${name.replaceAll(/[ ,]+/g, '-')}-${i}`);
      await run(page, 8, Math.PI / 2);
    }
    await page.keyboard.down('KeyW');
    await run(page, Math.round(HZ * 0.5));
    const walk = await run(page, HZ * 3);
    await page.keyboard.up('KeyW');

    const all = [...still, ...walk];
    const calls = Math.max(...all.map((f) => f.calls));
    const triangles = Math.max(...all.map((f) => f.triangles));
    const moved = Math.hypot(walk.at(-1).x - walk[0].x, walk.at(-1).z - walk[0].z);
    console.log(`\n${name}: ${all.length} frames at ${HZ} Hz, walked ${moved.toFixed(1)} m, script ${quantile(all.map((f) => f.cpu), 0.5).toFixed(1)} ms a frame here (median)`);
    check('draw calls, both eyes', calls <= MAX_CALLS, `${calls} at most (budget ${MAX_CALLS})`);
    check('triangles, both eyes', triangles <= MAX_TRIANGLES, `${Math.round(triangles / 1000)}k at most (budget ${MAX_TRIANGLES / 1000}k)`);
    // Cageside there is a floor to walk into and nowhere to go.
    if (!watch) check('the view moves evenly', judder(walk) <= MAX_JUDDER, `speed changes ${(judder(walk) * 100).toFixed(1)}% a frame, ${stoppedFrames(walk)} frames stood still`);
    check('no jolt up or down', worstVerticalJolt(all) <= MAX_JOLT, `${(worstVerticalJolt(all) * 100).toFixed(1)} cm at most`);
    check('no errors', errors.length === 0, errors.join(' | ') || 'none');
  } catch (error) {
    check(name, false, `${error.message.split('\n').slice(0, 12).join(' ')} ${errors.join(' | ')}`);
  } finally {
    await context.close();
  }
}

const queue = [...SCENES];
await Promise.all([0, 1, 2].map(async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await scene(next);
}));
await browser.close();
server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nEvery headset frame is within its budget.');
process.exit(failed ? 1 : 0);
