#!/usr/bin/env node
/**
 * The pictures on the shop's cards and the wardrobe's, taken of the game's own kangaroo in its own shop:
 * `public/shop/<item id>.webp` for what is sold, and `wear-<cosmetic id>.webp` for each thing by itself.
 *
 *   node scripts/look.mjs serve <port>                  # in another shell
 *   PORT=<port> npm run shop:pictures [-- <id> …]       # all of them, or these
 *
 * Needs Pillow for `python3`, to pack them.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OPAL_SHELF, getCosmetic, getPass, listCosmetics } from '@kc/core';

const root = path.resolve(import.meta.dirname, '..');
const only = process.argv.slice(2);
/** Where to stand for each place on the body, the kangaroo turned so that it is seen. */
const HEAD = { eye: [[0.44, 1.8, 1.28], [0.0, 1.69, 0.3]], fov: 36, turn: 0 };
const BODY = { eye: [[0.35, 1.45, 2.95], [0, 1.02, 0.05]], fov: 40, turn: 0 };
const BACK = { eye: [[0.35, 1.6, 2.35], [0, 1.2, 0]], fov: 40, turn: 2.5 };
const VIEWS = {
  skin: BODY, hat: HEAD, mask: HEAD, glasses: HEAD, backpack: BACK,
  pouch: { eye: [[0.25, 1.25, 1.75], [0, 0.98, 0.1]], fov: 38, turn: 0 },
  hands: { eye: [[0.1, 1.5, 2.2], [0.12, 1.02, 0.1]], fov: 42, turn: 0 },
  tail: { eye: [[0.5, 1.1, 2.3], [0, 0.55, 0.1]], fov: 44, turn: 2.6 },
  effect: { eye: [[0.35, 1.5, 3.1], [0, 1.28, 0.05]], fov: 47, turn: 0 },
  trail: { eye: [[-0.2, 1.45, 3.2], [-0.2, 1.0, 0]], fov: 46, turn: 0, t: 2.4 },
  emote: BODY,
};
/** What to wear for a pass that is more than its own pieces. */
const DRESSED = { pass_wardrobe: { skin: 'skin_numbat', hat: 'hat_tricorn', glasses: 'glasses_aviator', backpack: 'backpack_surfboard' } };
const FROM_BEHIND = new Set(['pass_champion', 'pass_knight', 'pass_miner']);

const jobs = [
  ...OPAL_SHELF.map((item) => {
    const ids = item.kind === 'pass' ? getPass(item.grants[0].slice(5)).gives() : item.grants;
    const wear = DRESSED[item.id] ?? Object.fromEntries(ids.map((id) => [getCosmetic(id).slot, id]));
    const slots = Object.keys(wear);
    return { name: item.id, size: 384, wear, ...(FROM_BEHIND.has(item.id) ? BACK : slots.length === 1 ? VIEWS[slots[0]] : BODY) };
  }),
  ...listCosmetics().map((c) => ({ name: `wear-${c.id}`, size: 256, wear: { [c.slot]: c.id }, ...VIEWS[c.slot] })),
].filter((job) => only.length === 0 || only.some((id) => job.name === id || job.name === `wear-${id}`));

const out = path.join(root, 'packages/client/public/shop');
mkdirSync(out, { recursive: true });
const temp = mkdtempSync(path.join(os.tmpdir(), 'shop-'));
const pack = `
import sys
from PIL import Image
for a in sys.argv[2:]:
    n, size, name = a.split('=')
    Image.open(f'{sys.argv[1]}/s-{n}.png').convert('RGB').resize((int(size), int(size)), Image.LANCZOS).save(name, quality=80, method=6)
`;
try {
  // A few at a time: each is a room built and thrown away, in one page.
  for (let i = 0; i < jobs.length; i += 12) {
    const some = jobs.slice(i, i + 12);
    execFileSync('node', [path.join(root, 'scripts/look.mjs'), 'shop', path.join(temp, 's'), JSON.stringify(some.map(({ wear, eye, fov, turn, t }) => ({ wear, eye, fov, turn, ...(t ? { t } : {}) }))), 'full', '640x640x1'], { stdio: ['ignore', 'ignore', 'inherit'], cwd: root });
    execFileSync('python3', ['-c', pack, temp, ...some.map((job, k) => `${k}=${job.size}=${path.join(out, `${job.name}.webp`)}`)], { stdio: 'inherit' });
    console.log(`${Math.min(jobs.length, i + 12)} of ${jobs.length}`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
