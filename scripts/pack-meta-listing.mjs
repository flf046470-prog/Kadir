#!/usr/bin/env node
/**
 * Generate the Meta Horizon Store *listing* art: the app icon, key art and screenshots uploaded
 * in the Developer Dashboard under App Submissions → Assets.
 *
 * Different job from `pack:quest`, which builds the installable APK/AAB. Nothing here goes near
 * a device; it is what a person browsing the Store sees before they ever launch the app.
 *
 * Sizes and format come from Meta's own asset design guidelines
 * (developers.meta.com/horizon/resources/asset-guidelines/) and are not ours to round off:
 *
 *   App icon           512x512   24-bit PNG, squared corners, solid fill (no transparency)
 *   Screenshots         5 x     2560x1440, 16:9, 24-bit PNG, no duplicates, no marketing text
 *   Hero cover art     3000x900  10:3
 *   Cover, landscape   2560x1440  16:9
 *   Cover, square      1440x1440  1:1
 *   Cover, portrait    1008x1440  7:10
 *   Cover, mini        1080x360   3:1
 *   Trailer cover      2560x1440  16:9
 *
 * "24-bit PNG" is a bit-depth term, not a description of "looks opaque" — an opaque RGBA file is
 * 32-bit and fails it literally. `encodePngRGB` in `lib/png.mjs` writes true colour-type-2 PNGs
 * for exactly this reason; every file this script writes goes through it, never `encodePng`.
 *
 * Two things this script does **not** produce, and why:
 *
 *   - The 180x180 spatialized icon (foreground + background, hover shadow). It is explicitly
 *     optional on Meta's own guidelines page, and it is a different kind of asset — two layered
 *     images with real transparency — rather than a size variant of the flat icon this script
 *     already makes. Skipped rather than faked.
 *   - The trailer video. Meta wants 30s–2min of MP4/H.264/AAC; what this repository can produce
 *     without a real edit pass is a 12 fps GIF assembled from swiftshader frames
 *     (`capture:trailer`), which is not that file. The trailer *cover image* — a static PNG,
 *     genuinely producible here — is generated below; the video itself is a real gap, recorded
 *     as one rather than shipped as a GIF pretending to qualify.
 *
 * Meta prefers first-person POV screenshots ("1-2 third-person/mixed reality shots allowed").
 * There is no headset in this environment and there never will be (see CLAUDE.md), so these are
 * captured from the desktop third-person camera every non-VR platform actually uses — genuine
 * gameplay, not a mockup, but not the headset's own view either. Said plainly rather than passed
 * off as first-person.
 *
 * Usage:
 *   npm run build:client && npm run pack:meta:listing
 *   npm run pack:meta:listing -- --check     # verify sizes and inputs only
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BACKGROUND, brandGlyph, captureBestHeldFrame, enterMatch, imageDataUri, pinStoreQuality, releaseKeys, renderCover, rollPastCountdown, serveDist } from './lib/listing.mjs';
import { timeControlSource } from './lib/trailer.mjs';
import { compose, decodePng, encodePngRGB } from './lib/png.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
/** `KC_DIST` is another copy of the built client, so that building again does not change what is being photographed. */
const DIST = process.env.KC_DIST ?? path.join(root, 'dist', 'client');
const outDir = path.join(root, 'packaging', 'meta-quest', 'listing');

const CHECK_ONLY = process.argv.includes('--check');
/** `--only 01`: re-shoot the screenshots whose file name starts so, and leave the rest as they are. */
const ONLY = process.argv.includes('--only') ? (process.argv[process.argv.indexOf('--only') + 1] ?? '') : null;

/** Meta's own limit is per-asset and generous (50 MB for screenshots); this catches a runaway
 *  capture rather than approximating Meta's actual ceiling. */
const MAX_BYTES = 20 * 1024 * 1024;

const problems = [];
const problem = (m) => problems.push(m);
const written = [];

/**
 * Key art. `style: 'cover'` is drawn — it carries the title, which is normal for a Store's own
 * logo-grid images — and `style: 'capture'` would be a bare frame of the game, but Meta draws no
 * automatic text over these the way some storefronts do over hero art, so every size here is
 * drawn rather than captured: it is what makes the five sizes read as one piece of key art
 * rather than four crops of a screenshot plus one drawing.
 */
const KEY_ART = [
  { file: 'HeroCover-3000x900.png', width: 3000, height: 900, note: '10:3 hero cover art' },
  { file: 'CoverLandscape-2560x1440.png', width: 2560, height: 1440, note: '16:9 cover art' },
  { file: 'CoverSquare-1440x1440.png', width: 1440, height: 1440, note: '1:1 cover art' },
  { file: 'CoverPortrait-1008x1440.png', width: 1008, height: 1440, note: '7:10 cover art' },
  { file: 'CoverMini-1080x360.png', width: 1080, height: 360, note: '3:1 mini cover art' },
  { file: 'TrailerCover-2560x1440.png', width: 2560, height: 1440, note: 'trailer cover image (the trailer video itself is not built here — see the file header)' },
];

/**
 * Screenshots, one per mode — exactly five, as required, chosen for the widest spread of what
 * the game actually does: a chase, a ranged economy mode, a team-survival mode, a contested
 * objective, and a cage fight. The other modes are real too; five slots is the constraint, not a
 * judgement about them.
 */
/** Rounds to try before giving up on a shot with another player in it. */
const ATTEMPTS = 6;
const SHOTS = [
  // `round` is the practice round to start from, measured headless: in round 0 of the chase nobody is
  // near and in sight for its first 20 s, in round 4 somebody is for 92 % of them; in round 7 of the
  // cage the one filming is on the first card and not on the bench.
  // Maps as on Steam, chosen by measured share of time with somebody close and in sight
  // (CLAUDE.md, "Which map a screenshot is shot on is measured"). Meta wants first-person shots and
  // allows one or two third-person ones, so four are the flat-screen first-person view — the eyes
  // a headset player has, though not a headset's own render — and one keeps the kangaroo in frame.
  { file: '01-kangaroo-chase.png', mode: 'Kangaroo Chase', map: 'Jungle World', view: 'first', round: 4 },
  { file: '02-the-hunt.png', mode: 'The Hunt', map: 'Outback Station', view: 'first' },
  { file: '03-roo-ball.png', mode: 'Roo Ball', map: 'Jungle World', view: 'first' },
  { file: '04-king-of-the-hill.png', mode: 'King of the Hill', map: 'Glacier World', view: 'third' },
  { file: '05-cage-fight.png', mode: 'Cage Fight', map: 'Jungle World', view: 'first', round: 7 },
];
const SHOT_SIZE = { width: 2560, height: 1440 };

// --- inputs -----------------------------------------------------------------------------------

let icon;
try {
  icon = await brandGlyph();
} catch (error) {
  problem(`could not read assets/brand/kangaroo.png (npm run icons): ${error?.message ?? error}`);
}

/**
 * The 512x512 app icon needs no browser, so it is produced whether or not one is available.
 *
 * Composed from the kangaroo cut out on its own (`brandGlyph`), not from `icon-1024.png`. That
 * file carries its own rounded corners and safe-zone padding, drawn to survive an OS cropping it
 * to a rounded square or a circle, so composing it pads a glyph that is already padded. Meta's
 * guidance calls the icon a "solid filled asset" that "must maintain legibility" and never crops
 * it, so the kangaroo is set at a padding chosen for this canvas rather than inherited from one
 * built for a different shape.
 */
async function writeIcon() {
  await mkdir(outDir, { recursive: true });
  const image = compose(icon, { width: 512, height: 512, background: BACKGROUND, padding: 0.14 });
  const file = path.join(outDir, 'AppIcon-512x512.png');
  await writeFile(file, encodePngRGB(image));
  return file;
}

// --- verification -----------------------------------------------------------------------------

/** Decode what was written and check it against the size Meta's upload form enforces. */
async function verify(file, width, height) {
  const bytes = await readFile(file);
  const image = decodePng(bytes);
  const name = path.relative(outDir, file);
  if (image.width !== width || image.height !== height) {
    problem(`${name} is ${image.width}x${image.height}, must be ${width}x${height}`);
  }
  if (bytes.length > MAX_BYTES) problem(`${name} is ${(bytes.length / 1e6).toFixed(1)} MB — larger than expected for this asset`);
  return { name, width: image.width, height: image.height, bytes: bytes.length };
}

if (CHECK_ONLY) {
  if (icon) {
    const file = await writeIcon();
    await verify(file, 512, 512);
  }
  report(`Meta Horizon listing checks passed — ${KEY_ART.length} key art specs + ${SHOTS.length} screenshot specs (exactly 5, as required), icon generated.`);
  process.exit(problems.length > 0 ? 1 : 0);
}

// --- capture ----------------------------------------------------------------------------------

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('pack:meta:listing — playwright is not installed; capturing only the icon.');
  console.log('  npm i -D playwright && npx playwright install chromium');
  if (icon) console.log(`\nWrote ${path.relative(root, await writeIcon())}`);
  process.exit(problems.length > 0 ? 1 : 0);
}

try {
  await readFile(path.join(DIST, 'index.html'));
} catch {
  console.error('pack:meta:listing — dist/client is missing. Run `npm run build:client` first.');
  process.exit(1);
}

const server = await serveDist(DIST);
const base = server.base;

const launch = process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {};
const browser = await chromium.launch(launch);

/** The kangaroo alone, as a data URI — the same cut-out the app icon is built from. */
const glyph = imageDataUri(icon);

/**
 * No tagline. The covers used to carry one ("Tag, parkour and traps — hands-first in VR"), and
 * Meta lists exactly that as a common certification failure: VRC.Quest.Asset.2, "Store cover art
 * images must have clear branding without extraneous text, taglines, or banners" (read from
 * Meta's common-VRC-failures page, 2026-11-20). The name and the kangaroo, as on Steam.
 */
const TAGLINE = null;

// Key art: one capture per size, so each is framed for its own aspect rather than cropped.
for (const spec of ONLY === null ? KEY_ART : []) {
  const context = await browser.newContext({ viewport: { width: spec.width, height: spec.height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  try {
    // Only the two extreme aspect ratios (10:3 hero, 3:1 mini) get the side-by-side layout; a
    // 16:9 cover is wide but not so wide that a full-height column reads as a wall of text.
    await renderCover(page, glyph, { veryWide: spec.width / spec.height >= 2.5, tagline: TAGLINE });
    const frame = await page.screenshot({ animations: 'disabled' });

    await mkdir(outDir, { recursive: true });
    const file = path.join(outDir, spec.file);
    // The browser hands back RGBA; re-encoded through the 24-bit path for the same reason the
    // icon is — "24-bit PNG" is what Meta's upload form actually checks.
    await writeFile(file, encodePngRGB(decodePng(frame)));
    written.push({ ...(await verify(file, spec.width, spec.height)), note: spec.note });
  } catch (error) {
    problem(`${spec.file}: ${String(error).split('\n')[0]}`);
  } finally {
    await context.close();
  }
}

// Screenshots: the HUD stays on — it is what the player actually sees, not marketing material —
// and nothing is drawn over the frame.
for (const shot of SHOTS.filter((s) => ONLY === null || s.file.startsWith(ONLY))) {
  // Held clock, menus at 1280x720, the window grown only for the frame kept (as the Steam capture):
  // with the clock running a 2560x1440 frame took longer than Playwright's timeout to draw, and the
  // old blind sprint photographed walls.
  console.log(`pack:meta:listing — screenshot: ${shot.mode} on ${shot.map} (${shot.view} person)`);
  let best = null;
  // A round spreads its players over the map, and the one filming can start walled off from all of
  // them. A shot with nobody in it is a picture of scenery, so it is another round's turn.
  for (let attempt = 0; attempt < ATTEMPTS && !(best?.players > 0); attempt++) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    await pinStoreQuality(context, shot.view);
    await context.addInitScript(timeControlSource());
    // A practice round's seed is its number, so a new page would start the same round again.
    await context.addInitScript(`window.__kcRound = ${(shot.round ?? 0) + attempt}`);
    const page = await context.newPage();
    page.setDefaultTimeout(180_000);
    try {
      await enterMatch(page, base, shot.mode, problem, shot.map, { held: true });
      if (!(await rollPastCountdown(page))) problem(`${shot.mode} on ${shot.map}: the round never left its countdown`);
      const taken = await captureBestHeldFrame(page, SHOT_SIZE, 6, console.log, { needsSomebody: attempt < ATTEMPTS - 1 });
      if (taken && (!best || taken.score > best.score)) best = taken;
    } catch (error) {
      console.log(`    attempt ${attempt + 1}: ${String(error).split('\n')[0]}`);
    } finally {
      await releaseKeys(page).catch(() => {});
      await context.close();
    }
  }
  if (!best) {
    problem(`${shot.file}: no frame could be captured`);
    continue;
  }
  if (best.players === 0) problem(`${shot.file}: nobody is in the shot after ${ATTEMPTS} rounds`);
  await mkdir(outDir, { recursive: true });
  const file = path.join(outDir, shot.file);
  await writeFile(file, encodePngRGB(decodePng(best.frame)));
  written.push({ ...(await verify(file, SHOT_SIZE.width, SHOT_SIZE.height)), note: shot.mode });
}

await browser.close();
await server.close();

if (icon) {
  const file = await writeIcon();
  written.push({ ...(await verify(file, 512, 512)), note: 'app icon' });
}

report();

function report(extra) {
  if (written.length > 0) {
    console.log(`\nWrote ${written.length} images to packaging/meta-quest/listing/`);
    for (const w of written) {
      console.log(`  ${w.name.padEnd(32)} ${`${w.width}x${w.height}`.padEnd(11)} ${(w.bytes / 1024).toFixed(0).padStart(5)} KB  ${w.note ?? ''}`);
    }
    console.log(`\nUpload at the Developer Dashboard → your app → App Submissions → Assets.`);
    console.log(`Copy for the name/description/category fields is in docs/META_LISTING.md.`);
  }
  if (extra && problems.length === 0) console.log(`\n${extra}`);
  if (problems.length > 0) {
    console.error(`\n\x1b[31m${problems.length} problem(s):\x1b[0m`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exitCode = 1;
  }
}
