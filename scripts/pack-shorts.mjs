#!/usr/bin/env node
/**
 * Promo videos of the real game: upright ones for Shorts, and the shots of the film that introduces it.
 *
 *   npm run build:client && node scripts/pack-shorts.mjs [--only <shot>,<shot>] [--wide] [--test]
 *
 * Every frame is the built game in a practice round, played at its own speed (`timeControlSource`); the camera
 * is free, as in photo mode, and nothing it films is staged. Shots go to `dist/shorts/<shot>-<shape>.mp4` clean, without a word on
 * them, so that captions in another language need no filming. `--test` keeps one frame in fifteen.
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { enterMatch, growTo, hideInterface, pinStoreQuality, serveDist } from './lib/listing.mjs';
import { director } from './lib/shorts.mjs';
import { findFfmpeg, timeControlSource } from './lib/trailer.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = path.join(root, 'dist', 'shorts');
const FPS = 30;
const flag = (name) => process.argv.includes(name);
const value = (name) => (flag(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
// A tenth more than is wanted: the medium tier draws at 0.9 of the window.
const SHAPE = flag('--wide') ? { name: 'wide', width: 2134, height: 1200 } : { name: 'tall', width: 800, height: 1422 };
const STRIDE = flag('--test') ? 15 : 1;
const LIMIT = Number(value('--frames') ?? Infinity);
const ONLY = value('--only')?.split(',') ?? null;

const { chromium } = await import('playwright');
const ffmpeg = findFfmpeg();
const shots = JSON.parse(await readFile(path.join(root, 'assets', 'trailer', 'shots.json'), 'utf8')).filter((s) => !ONLY || ONLY.includes(s.id));
await mkdir(OUT, { recursive: true });
const server = await serveDist(process.env.KC_DIST ?? path.join(root, 'dist', 'client'));
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {});

/** Frames as they come, into a file of the size a video is watched at. */
function reel(id) {
  const file = path.join(OUT, `${id}-${SHAPE.name}${STRIDE > 1 ? '-test' : ''}.mp4`);
  const size = SHAPE.name === 'tall' ? '1080:1920' : '1920:1080';
  const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS / STRIDE), '-c:v', 'mjpeg', '-i', '-', '-vf', `scale=${size}:flags=lanczos`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-pix_fmt', 'yuv420p', '-r', String(FPS), file], { stdio: ['pipe', 'inherit', 'inherit'] });
  child.stdin.on('error', () => {}); // What ffmpeg had to say is said by its exit.
  const closed = new Promise((resolve, reject) => child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`)))));
  return {
    async add(url, f) {
      if (!url) return;
      const jpg = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
      if (STRIDE > 1) await writeFile(path.join(OUT, `${id}-${String(f).padStart(3, '0')}.jpg`), jpg);
      if (!child.stdin.write(jpg)) await new Promise((r) => child.stdin.once('drain', r));
    },
    end() {
      child.stdin.end();
      return closed;
    },
  };
}

/** A round of the game, from the moment `shot.at`. */
async function round(shot) {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  await pinStoreQuality(context, 'third');
  // The medium tier: measured, 0.8 s a frame against 2.0, for a picture hard to tell from it once it moves.
  await context.addInitScript((q) => {
    const kept = JSON.parse(localStorage.getItem('kc.settings.v1'));
    kept.graphics = { ...kept.graphics, quality: q, postProcessing: q === 'high' };
    localStorage.setItem('kc.settings.v1', JSON.stringify(kept));
  }, process.env.KC_TIER ?? 'medium');
  await context.addInitScript(timeControlSource());
  // The round is read as it is made, and has to know that it is a film's before that.
  await context.addInitScript(`window.__kcRound = ${shot.round}; Object.defineProperty(window, '__kcFilm', { configurable: true, set(v) { Object.defineProperty(window, '__kcFilm', { value: v, writable: true }); v.on(); } });`);
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  const problems = [];
  await enterMatch(page, server.base, shot.mode, (m) => problems.push(m), shot.map, { held: true });
  if (problems.length > 0) throw new Error(problems.join('; '));
  await hideInterface(page);
  if (shot.sky) await page.evaluate((sky) => window.__kcSky(sky), shot.sky);
  await page.evaluate((to) => {
    let tick = window.__kcFilm.skip(1);
    while (tick < to) tick = window.__kcFilm.skip(Math.min(300, to - tick));
  }, shot.at - 20);
  await page.evaluate(director, shot);
  await growTo(page, SHAPE);
  for (let i = 0; i < 8; i++) await page.evaluate(() => window.__kcTime.step(1000 / 30));
  return {
    context,
    next: (seconds, keep) =>
      page.evaluate(([ms, on]) => {
        window.__kcFilm.draw(on);
        return window.__kcTime.step(ms, on);
      }, [seconds * 1000, keep]),
  };
}

/** A crate being opened, in its hut (look-crate.html: the game's own opening, on a page of its own). */
async function opening(shot) {
  const context = await browser.newContext({ viewport: { width: SHAPE.width, height: SHAPE.height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  await page.goto(`http://127.0.0.1:${LOOK}/look-crate.html?detail=full`);
  await page.waitForFunction(() => document.title.startsWith('ready'));
  await page.evaluate((draw) => window.begin(draw), shot.crate);
  return { context, next: (seconds, keep) => page.evaluate(([dt, on]) => window.next(dt, on), [seconds, keep]) };
}

async function film(shot) {
  const started = Date.now();
  let from = null;
  try {
    from = await (shot.crate ? opening(shot) : round(shot));
    const frames = Math.min(LIMIT, Math.round(shot.seconds * FPS));
    const out = reel(shot.id);
    const slow = (t) => shot.slow && t >= shot.slow[0] && t < shot.slow[1];
    for (let f = 0; f < frames; f++) await out.add(await from.next((slow(f / FPS) ? 0.35 : 1) / FPS, f % STRIDE === 0), f);
    await out.end();
    console.log(`${shot.id}: ${frames} frames, ${Math.round((Date.now() - started) / 1000)} s`);
  } catch (error) {
    console.log(`${shot.id}: ${String(error).split('\n')[0]}`);
    process.exitCode = 1;
  } finally {
    await from?.context.close();
  }
}

const LOOK = 5195;
const look = shots.some((s) => s.crate) ? spawn(process.execPath, [path.join(root, 'scripts/look.mjs'), 'serve', String(LOOK)], { stdio: 'inherit' }) : null;
process.on('exit', () => look?.kill());
for (let i = 0; look && i < 100 && !(await fetch(`http://127.0.0.1:${LOOK}/look-crate.html`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 200));

const queue = [...shots];
await Promise.all([0, 1].map(async () => {
  while (queue.length > 0) await film(queue.shift());
}));
await browser.close();
await server.close();
look?.kill();
