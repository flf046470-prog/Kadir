#!/usr/bin/env node
/**
 * Everything Meta's submission form asks for, and what it only offers to take, in one zip whose folders are in
 * the order of the form, with a guide in Turkish for whoever fills it in.
 *
 *   npm run pack:meta:kit [-- --apk <file>]     # dist/store-kit/kangaroo-chase-meta-kit.zip
 *
 * It makes nothing: pictures are `pack:meta:listing`, `pack-shorts.mjs --stills` and `store-extras.mjs`, the film
 * is `edit-shorts.mjs`, English copy is `docs/META_LISTING.md` and the rest `assets/store/meta/`. It refuses a
 * missing file, a picture of the wrong size or kind, and a text over Meta's limit. The signing key never goes in.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseListing } from './lib/copy.mjs';
import { findFfmpeg } from './lib/trailer.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const ART = path.join(root, 'packaging/meta-quest/listing');
const TEXT = path.join(root, 'assets/store/meta');
const OUT = path.join(root, 'dist/store-kit');
const NAME = 'kangaroo-chase-meta';
const DIR = path.join(OUT, NAME);
const apk = process.argv.includes('--apk') ? process.argv[process.argv.indexOf('--apk') + 1] : null;
const problems = [];

/** Kit path, where it comes from, its size, and whether it may be see-through. */
const PICTURES = [
  ['3-gorseller/zorunlu/HeroCover-3000x900.png', 'HeroCover-3000x900.png', 3000, 900, false],
  ['3-gorseller/zorunlu/CoverLandscape-2560x1440.png', 'CoverLandscape-2560x1440.png', 2560, 1440, false],
  ['3-gorseller/zorunlu/CoverSquare-1440x1440.png', 'CoverSquare-1440x1440.png', 1440, 1440, false],
  ['3-gorseller/zorunlu/CoverPortrait-1008x1440.png', 'CoverPortrait-1008x1440.png', 1008, 1440, false],
  ['3-gorseller/zorunlu/CoverMini-1080x360.png', 'CoverMini-1080x360.png', 1080, 360, false],
  ['3-gorseller/zorunlu/AppIcon-512x512.png', 'AppIcon-512x512.png', 512, 512, false],
  ['3-gorseller/istege-bagli/Logo-transparent.png', 'Logo-transparent.png', null, null, true],
  ['3-gorseller/istege-bagli/IconBackground-512x512.png', 'IconBackground-512x512.png', 512, 512, false],
  ['3-gorseller/istege-bagli/IconForeground-512x512.png', 'IconForeground-512x512.png', 512, 512, true],
  ['3-gorseller/istege-bagli/IconBackground-180x180.png', 'IconBackground-180x180.png', 180, 180, false],
  ['3-gorseller/istege-bagli/IconForeground-180x180.png', 'IconForeground-180x180.png', 180, 180, true],
  ['5-tanitim-filmi/TrailerCover-2560x1440.png', 'TrailerCover-2560x1440.png', 2560, 1440, false],
  ...['01-kangaroo-chase', '02-the-hunt', '03-roo-ball', '04-king-of-the-hill', '05-cage-fight'].map((n) => [`4-ekran-goruntuleri/${n}.png`, `${n}.png`, 2560, 1440, false]),
];
const LIMITS = { name: 40, 'short-description': 500, 'long-description': 1500 };
const FORMS = {
  'specs.txt': '2-yazilar/ozellikler-ve-ayrintilar.txt',
  'keywords.txt': '2-yazilar/anahtar-kelimeler.txt',
  'release-notes.txt': '1-paket/surum-notu.txt',
  'iarc-answers.txt': '7-formlar/1-yas-derecelendirmesi-IARC.txt',
  'age-group.txt': '7-formlar/2-yas-grubu.txt',
  'data-use-checkup.txt': '7-formlar/3-veri-kullanimi.txt',
  'review-notes.txt': '7-formlar/4-inceleme-ekibine-not.txt',
  'add-ons.txt': '8-opal-paketleri/dort-urun.txt',
};

const place = async (from, to) => {
  await mkdir(path.dirname(path.join(DIR, to)), { recursive: true });
  await copyFile(from, path.join(DIR, to)).catch(() => problems.push(`${path.relative(root, from)} is missing`));
};
const write = async (to, text) => {
  await mkdir(path.dirname(path.join(DIR, to)), { recursive: true });
  await writeFile(path.join(DIR, to), `${text.trim()}\n`);
};

await rm(DIR, { recursive: true, force: true });

for (const [to, from, width, height, clear] of PICTURES) {
  const bytes = await readFile(path.join(ART, from)).catch(() => null);
  if (!bytes) {
    problems.push(`${from} is missing`);
    continue;
  }
  const [w, h, kind] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20), bytes[25]];
  if (width && (w !== width || h !== height)) problems.push(`${from} is ${w}x${h}`);
  // 2 is colour and nothing else, 6 has an alpha layer: Meta's "24-bit" and "32-bit".
  if (kind !== (clear ? 6 : 2)) problems.push(`${from} is ${kind === 6 ? 'see-through' : `of kind ${kind}`}`);
  await place(path.join(ART, from), to);
}
const round = 'Preview360-7680x3840.jpg';
if (((await stat(path.join(ART, round)).catch(() => null))?.size ?? Infinity) > 2_300_000) problems.push(`${round} is over 2.3 MB or missing`);
await place(path.join(ART, round), `6-360-onizleme/${round}`);

const film = path.join(root, 'dist/videos/kangaroo-chase-cinema-en.mp4');
const probe = spawnSync(findFfmpeg(), ['-hide_banner', '-i', film], { encoding: 'utf8' }).stderr ?? '';
const [, h = 0, m = 0, s = 0] = probe.match(/Duration: (\d+):(\d+):([\d.]+)/) ?? [];
const long = Number(h) * 3600 + Number(m) * 60 + Number(s);
if (!(long >= 30 && long <= 120) || !/h264/.test(probe) || !/1920x1080/.test(probe) || !/aac/.test(probe)) problems.push(`the film is not 30 to 120 s of 1080p H.264 and AAC (${long} s)`);
await place(film, '5-tanitim-filmi/kangaroo-chase-trailer.mp4');

const blocks = new Map(parseListing(await readFile(path.join(root, 'docs/META_LISTING.md'), 'utf8')).map((b) => [b.heading, b.text]));
const copy = { 'App name': 'name', 'Short description': 'short-description', 'Long description': 'long-description' };
for (const [heading, name] of Object.entries(copy)) {
  const both = { ingilizce: blocks.get(heading) ?? '', turkce: await readFile(path.join(TEXT, `${name}.tr.txt`), 'utf8') };
  for (const [language, text] of Object.entries(both)) {
    const length = text.trim().replace(/\n/g, '\r\n').length;
    if (length === 0 || length > LIMITS[name]) problems.push(`${name} (${language}) is ${length} of ${LIMITS[name]} characters`);
    await write(`2-yazilar/${language}/${name}.txt`, text);
  }
}
for (const [from, to] of Object.entries(FORMS)) await write(to, await readFile(path.join(TEXT, from), 'utf8'));
await place(path.join(TEXT, 'rehber.html'), '00-REHBER.html');
if (apk) await place(path.resolve(apk), '1-paket/kangaroo-chase-meta-0.1.0.apk');

if (problems.length > 0) {
  for (const p of problems) console.error(`pack:meta:kit — ${p}`);
  process.exit(1);
}
const zip = path.join(OUT, `${NAME}-kit.zip`);
await rm(zip, { force: true });
execFileSync('zip', ['-r', '-q', '-n', '.png:.jpg:.mp4:.apk', zip, NAME], { cwd: OUT });
console.log(`${path.relative(root, zip)}  ${((await stat(zip)).size / 1e6).toFixed(1)} MB, film ${long.toFixed(0)} s`);
