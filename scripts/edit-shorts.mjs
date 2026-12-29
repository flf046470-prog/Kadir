#!/usr/bin/env node
/**
 * The videos, cut from the shots `pack-shorts.mjs` films: words on the game's own road signs, its own music, and
 * its name at the end.
 *
 *   node scripts/edit-shorts.mjs [--lang en|tr] [--only <cut>,<cut>]     # assets/trailer/cuts.json -> dist/videos
 *
 * No recorded sound goes in: the game's recorded effects are not licensed for advertising (see
 * `lib/trailer-audio.ts`), and the score and the hits are made here.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { findFfmpeg } from './lib/trailer.mjs';

const run = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const SHOTS = path.join(root, 'dist', 'shorts');
const OUT = path.join(root, 'dist', 'videos');
const WORK = path.join(OUT, 'work');
const FPS = 30;
/** How long the name is up at the end, and how long one picture goes over into it. */
const END = 2.2;
const FADE = 0.25;
const value = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const lang = value('--lang') ?? 'en';
const only = value('--only')?.split(',') ?? null;
const SOON = { en: 'Free. Coming soon', tr: 'Ücretsiz. Çok yakında' };

const cuts = JSON.parse(await readFile(path.join(root, 'assets/trailer/cuts.json'), 'utf8')).filter((c) => !only || only.includes(c.id));
const lengths = Object.fromEntries(JSON.parse(await readFile(path.join(root, 'assets/trailer/shots.json'), 'utf8')).map((s) => [s.id, s.seconds]));
await mkdir(WORK, { recursive: true });
const ffmpeg = findFfmpeg();
const { chromium } = await import('playwright');
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {});
const latin = async (name) => (await readFile(path.join(root, 'packages/client/public/fonts', name))).toString('base64');
const FONT = `@font-face { font-family: Overpass; src: url(data:font/woff2;base64,${await latin('overpass-latin.woff2')}) format('woff2'); font-weight: 100 900; }
  @font-face { font-family: OverpassExt; src: url(data:font/woff2;base64,${await latin('overpass-latin-ext.woff2').catch(() => latin('overpass-latin.woff2'))}) format('woff2'); font-weight: 100 900; }`;
const SIGN = 'font-family: Overpass, OverpassExt, sans-serif; box-sizing: border-box; border-radius: .16em; white-space: pre-line; text-align: center; font-weight: 900; line-height: 1.02;';

async function picture(file, wide, html, transparent) {
  const page = await browser.newPage({ viewport: wide ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 } });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${FONT} html, body { margin: 0; height: 100%; overflow: hidden; }</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file, omitBackground: transparent });
  await page.close();
}

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** A yellow plate, as a warning on a road is, where neither a phone's buttons nor a player's bar cover it. */
const caption = (text, wide, note) => `${note ? `<div style="position: absolute; right: 60px; bottom: 60px; font: 600 30px Overpass, OverpassExt, sans-serif; color: #fff; text-shadow: 0 1px 6px #000, 0 0 2px #000;">${escape(note)}</div>` : ''}${text ? `<div style="position: absolute; ${wide ? 'left: 90px; bottom: 90px; max-width: 1500px;' : 'left: 50%; top: 250px; transform: translateX(-50%); width: max-content; max-width: 900px;'}">
  <div style="${SIGN} font-size: ${wide ? 66 : 84}px; background: #ffcd00; color: #16130a; padding: .34em .5em .2em; box-shadow: inset 0 0 0 .05em #ffcd00, inset 0 0 0 .1em #16130a, 0 .06em .4em rgba(0,0,0,.5); text-wrap: balance;">${escape(text)}</div></div>` : ''}`;

/** `plain` leaves out that it is coming soon: on the store's own page it will have come. */
const ending = async (wide, plain) => {
  const scene = (await readFile(path.join(root, `assets/brand/scene-${wide ? 'wide' : 'tall'}.jpg`))).toString('base64');
  return `<div style="position: absolute; inset: 0; background: url(data:image/jpeg;base64,${scene}) center / cover"></div>
  <div style="position: absolute; left: 50%; top: ${wide ? '7%' : '9%'}; transform: translateX(-50%); display: grid; justify-items: center; gap: 26px;">
    <div style="${SIGN} font-size: ${wide ? 150 : 176}px; background: #0b5d3b; color: #fff; padding: .3em .42em .16em; box-shadow: inset 0 0 0 .035em #0b5d3b, inset 0 0 0 .08em #fff, 0 .05em .3em rgba(0,0,0,.45);">Kangaroo${wide ? '\u00a0' : '\n'}Chase</div>
    ${plain ? '' : `<div style="${SIGN} font-size: ${wide ? 54 : 62}px; background: #fff; color: #16130a; padding: .36em .6em .2em; box-shadow: inset 0 0 0 .05em #fff, inset 0 0 0 .1em #16130a, 0 .06em .4em rgba(0,0,0,.45);">${SOON[lang]}</div>`}
  </div>`;
};

const bundle = (await build({ entryPoints: [path.join(root, 'scripts/lib/trailer-audio.ts')], bundle: true, format: 'iife', platform: 'browser', target: 'es2022', write: false })).outputFiles[0].text;
async function music(file, cut, seconds) {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle });
  const end = seconds - END;
  const plan = { moods: [{ mood: cut.mood, until: end - 0.6 }, { mood: 'victory', until: seconds }], scoreFrom: 0.02, ...(cut.real ? { scoreFrom: cut.hit, outdoors: { until: cut.hit - 0.1, fade: 0.25, level: 0.2 }, blows: cut.real.blows, drums: cut.real.cuts } : {}), ...(cut.hit ? { transform: { start: Math.max(0.05, cut.hit - (cut.real ? 1.5 : 0.9)), at: cut.hit } } : {}) };
  const pcm = Buffer.from(await page.evaluate(([p, s]) => window.__renderSoundtrack(p, s, 48000), [plan, seconds]), 'base64');
  await page.close();
  await writeFile(file, pcm);
}

async function edit(cut) {
  const wide = Boolean(cut.wide);
  const shape = wide ? 'wide' : 'tall';
  const at = (name) => path.join(WORK, `${cut.id}-${lang}-${name}`);
  const inputs = [];
  const filters = [];
  const joined = [];
  let seconds = 0;
  for (const [i, part] of cut.parts.entries()) {
    const from = part.from ?? 0;
    const long = Math.min(part.for ?? Infinity, (lengths[part.shot] ?? part.seconds) - from);
    inputs.push('-i', path.join(SHOTS, `${part.shot}-${shape}.mp4`));
    const n = inputs.filter((x) => x === '-i').length - 1;
    // The night is as dark in the game, on a screen in a dark room; on a phone in daylight it would be black.
    let chain = `[${n}:v]trim=start=${from}:duration=${long},setpts=PTS-STARTPTS,setsar=1${part.shot === 'haul' ? ',eq=gamma=1.35:saturation=1.1' : ''}[p${i}]`;
    if (part[lang] || part.note) {
      await picture(at(`${i}.png`), wide, caption(part[lang] ?? '', wide, part.note?.[lang]), true);
      inputs.push('-loop', '1', '-framerate', String(FPS), '-t', String(long), '-i', at(`${i}.png`));
      const off = Math.min(long - 0.1, part[lang] ? 2.6 : long);
      chain += `;[${n + 1}:v]format=rgba,fade=t=in:st=0.05:d=0.12:alpha=1,fade=t=out:st=${off - 0.15}:d=0.15:alpha=1[c${i}];[p${i}][c${i}]overlay=0:0:eof_action=pass,format=yuv420p[v${i}]`;
    } else chain += `;[p${i}]format=yuv420p[v${i}]`;
    filters.push(chain);
    joined.push(`[v${i}]`);
    seconds += long;
  }
  await picture(at('end.png'), wide, await ending(wide, cut.plainEnd && lang === 'en'), false);
  inputs.push('-loop', '1', '-framerate', String(FPS), '-t', String(END + FADE), '-i', at('end.png'));
  const last = inputs.filter((x) => x === '-i').length - 1;
  const [w, h] = wide ? [1920, 1080] : [1080, 1920];
  filters.push(`${joined.join('')}concat=n=${joined.length}:v=1,fps=${FPS},settb=1/${FPS}[film]`);
  filters.push(`[${last}:v]scale=${w}:${h},setsar=1,fps=${FPS},settb=1/${FPS},format=yuv420p[end]`, `[film]setsar=1[a];[a][end]xfade=transition=fade:duration=${FADE}:offset=${(seconds - FADE).toFixed(3)}[v]`);
  const total = seconds + END;
  await music(at('score.pcm'), cut, total);
  // Levelled as it goes, a quiet opening comes up as loud as the blow it leads to: that one is turned up as a whole.
  let level = 'loudnorm=I=-15:TP=-1.5';
  if (cut.real) {
    const heard = (await run(ffmpeg, ['-hide_banner', '-f', 's16le', '-ar', '48000', '-ac', '1', '-i', at('score.pcm'), '-af', 'ebur128', '-f', 'null', '-'])).stderr;
    level = `volume=${(-15.5 - Number(heard.match(/Summary:[\s\S]*?I:\s*(-[\d.]+)/)[1])).toFixed(2)}dB,alimiter=limit=0.84:level=false`;
  }
  const out = path.join(OUT, `kangaroo-chase-${cut.id}-${lang}.mp4`);
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-f', 's16le', '-ar', '48000', '-ac', '1', '-i', at('score.pcm'), '-filter_complex', `${filters.join(';')};[${last + 1}:a]${level},afade=t=out:st=${(total - 0.7).toFixed(2)}:d=0.7,aresample=48000[s]`, '-map', '[v]', '-map', '[s]', '-t', total.toFixed(3), '-c:v', 'libx264', '-preset', 'medium', '-crf', wide ? '17' : '19', '-maxrate', wide ? '13M' : '22M', '-bufsize', wide ? '26M' : '44M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart', out], { maxBuffer: 1 << 26 });
  console.log(`${path.basename(out)}  ${total.toFixed(1)} s`);
}

try {
  for (const cut of cuts) await edit(cut).catch((error) => {
    console.log(`${cut.id}: ${String(error.stderr || error).slice(-400)}`);
    process.exitCode = 1;
  });
} finally {
  await browser.close();
  await rm(WORK, { recursive: true, force: true });
}
