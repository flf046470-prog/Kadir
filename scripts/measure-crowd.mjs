#!/usr/bin/env node
/**
 * A full room at the dearest place of each map, as a headset would be handed it: twelve players in
 * view, every spawn and zone looked at all the way round, both eyes counted. Prints the worst view's
 * draw calls and triangles, what they went on, and what the scene holds in graphics memory.
 *
 * It says what a Quest would be asked for, not how fast it answers: there is no headset here.
 *
 * Usage: npm run build:client && npm run measure:crowd [-- --players 12] [-- --only glacier] [-- --dist dir] [-- --shots dir]
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { drawCounterSource } from './lib/headset.mjs';
import { enterMatch, rollPastCountdown } from './lib/listing.mjs';
import { timeControlSource } from './lib/trailer.mjs';

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? null : process.argv[i + 1];
};
const PLAYERS = Number(arg('players') ?? 12);
const MAPS = ['Jungle World', 'Glacier World', 'Outback Station'].filter((m) => !arg('only') || m.toLowerCase().includes(arg('only')));
const TURNS = 8;

const ROOT = path.resolve(arg('dist') ?? 'dist/client');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = createServer((req, res) => {
  const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!file.startsWith(ROOT) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/?xrsim=stereo`;
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : { channel: 'chromium' }),
});

/** In the page: go round every place, then draw the worst view once more and say what it was spent on. */
const survey = ([places, turns]) => {
  const gl = window.__kcGl;
  gl.draw = false;
  const spent = new Map();
  const look = (spot, yaw) => {
    if (!window.__kcCrowd.at(spot, yaw)) return null;
    window.__kcXrSim.yaw = 0;
    window.__kcTime.step(20); // the tick that carries them there
    spent.clear();
    window.__kcCrowd.at(spot, yaw);
    gl.calls = gl.triangles = 0;
    window.__kcTime.step(4); // drawn, before another tick moves anyone
    return { spot, yaw, calls: gl.calls, triangles: gl.triangles };
  };
  const views = [];
  for (let spot = 0; spot < places; spot++) for (let t = 0; t < turns; t++) views.push(look(spot, (t / turns) * Math.PI * 2));
  const seen = views.filter(Boolean);
  const worst = seen.reduce((a, b) => (b.triangles > a.triangles ? b : a));
  const undo = [];
  const label = (o) => {
    return o.name || o.material?.name || o.parent?.name || `${o.type} of ${o.parent?.parent?.name || o.parent?.type}, ${o.geometry.type}`;
  };
  window.__kcScene().traverse((o) => {
    if (!o.isMesh && !o.isPoints && !o.isLine) return;
    const [before, after] = [o.onBeforeRender, o.onAfterRender];
    let at = 0;
    let calls = 0;
    o.onBeforeRender = function (...a) { before.apply(this, a); at = gl.triangles; calls = gl.calls; };
    o.onAfterRender = function (...a) {
      after.apply(this, a);
      const key = label(o);
      const row = spent.get(key) ?? { triangles: 0, calls: 0 };
      row.triangles += gl.triangles - at;
      row.calls += gl.calls - calls;
      spent.set(key, row);
    };
    undo.push(() => Object.assign(o, { onBeforeRender: before, onAfterRender: after }));
  });
  const again = look(worst.spot, worst.yaw);
  for (const f of undo) f();
  // What the scene holds: every buffer and every texture once, with its mip levels.
  const buffers = new Set();
  const textures = new Map();
  const texture = (t) => {
    if (!t?.isTexture || textures.has(t.source?.uuid ?? t.uuid)) return;
    const { width = 0, height = 0, depth = 1 } = t.image ?? {};
    const levels = (t.mipmaps ?? []).reduce((n, m) => n + (m.data?.byteLength ?? 0), 0);
    const plain = width * height * (depth || 1) * 4 * (t.generateMipmaps ? 4 / 3 : 1);
    textures.set(t.source?.uuid ?? t.uuid, { name: t.name || t.userData?.name || `${width}x${height}${depth > 1 ? `x${depth}` : ''}`, bytes: levels || plain });
  };
  window.__kcScene().traverse((o) => {
    const g = o.geometry;
    if (g) for (const a of [...Object.values(g.attributes), g.index]) if (a?.array ?? a?.data?.array) buffers.add((a.array ?? a.data.array).buffer);
    if (o.instanceMatrix) buffers.add(o.instanceMatrix.array.buffer);
    for (const m of [o.material].flat()) if (m) {
      for (const v of Object.values(m)) texture(v);
      for (const u of Object.values(m.uniforms ?? {})) texture(u?.value);
      for (const u of Object.values(m.userData ?? {})) texture(u?.value ?? u);
    }
  });
  let geometry = 0;
  for (const b of buffers) geometry += b.byteLength;
  const held = [...textures.values()].sort((a, b) => b.bytes - a.bytes);
  return {
    views: seen.length,
    worst,
    again,
    mostCalls: Math.max(...seen.map((v) => v.calls)),
    middle: seen.map((v) => v.triangles).sort((a, b) => a - b)[seen.length >> 1],
    spent: [...spent].map(([name, row]) => ({ name, ...row })).sort((a, b) => b.triangles - a.triangles),
    geometry,
    textures: held.reduce((n, t) => n + t.bytes, 0),
    held: held.slice(0, 5),
  };
};

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
await Promise.all(MAPS.map(async (map) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 640 } });
  await context.addInitScript(drawCounterSource());
  await context.addInitScript(timeControlSource());
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
    localStorage.setItem('kc.drill.v1', '1');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  let sent = 0;
  page.on('response', async (r) => { sent += (await r.body().catch(() => '')).length; });
  await enterMatch(page, base, 'Kangaroo Chase', (m) => console.log(`${map}: ${m}`), map, { held: true });
  await page.locator('button', { hasText: 'Enter VR' }).first().click();
  await page.evaluate(() => (window.__kcGl.draw = false));
  for (let i = 0; i < 100 && !(await page.evaluate(() => { window.__kcTime.step(50); return window.__kcSelf()?.hands[0].tracked; })); i++) await page.waitForTimeout(100);
  const places = await page.evaluate((n) => window.__kcCrowd.fill(n), PLAYERS);
  await rollPastCountdown(page);
  await page.waitForTimeout(6000); // models and photographs arrive over real time
  await page.evaluate(() => { for (let i = 0; i < 30; i++) window.__kcTime.step(20); });
  const r = await page.evaluate(survey, [places, TURNS]);
  const lines = [
    `\n${map}, ${PLAYERS} players, ${r.views} views (both eyes together)`,
    `  worst view      ${Math.round(r.worst.triangles / 1000)}k triangles, ${r.worst.calls} calls (place ${r.worst.spot}, ${Math.round((r.worst.yaw * 180) / Math.PI)}°); middle view ${Math.round(r.middle / 1000)}k; most calls ${r.mostCalls}`,
    `  graphics memory ${mb(r.geometry)} of shapes, ${mb(r.textures)} of pictures; ${mb(sent)} downloaded to get here`,
    `  dearest pictures ${r.held.map((t) => `${t.name} ${mb(t.bytes)}`).join(', ')}`,
    ...r.spent.slice(0, Number(arg('rows') ?? 14)).map((s) => `    ${String(Math.round(s.triangles / 100) / 10).padStart(7)}k  ${String(s.calls).padStart(3)} calls  ${s.name}`),
  ];
  console.log(lines.join('\n'));
  if (arg('shots')) {
    const png = await page.evaluate(([spot, yaw]) => {
      window.__kcCrowd.at(spot, yaw);
      for (let i = 0; i < 40; i++) window.__kcTime.step(20); // a view that was moved is dark for a moment
      window.__kcGl.draw = true;
      window.__kcTime.step(4);
      const url = document.querySelector('canvas').toDataURL('image/png');
      window.__kcGl.draw = false;
      return url;
    }, [r.worst.spot, r.worst.yaw]);
    mkdirSync(arg('shots'), { recursive: true });
    writeFileSync(path.join(arg('shots'), `${map.split(' ')[0].toLowerCase()}.png`), Buffer.from(png.split(',')[1], 'base64'));
  }
  await context.close();
}));
await browser.close();
server.close();
