#!/usr/bin/env node
/**
 * The shop's pictures, taken of the game's own kangaroo wearing what is sold (public/shop/<item id>.webp).
 *
 *   node scripts/look.mjs serve <port>   # in another shell
 *   PORT=<port> npm run shop:pictures    # or with item ids after `--`
 *
 * Needs Pillow for `python3`, to cut and pack them.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OPAL_SHELF, getCosmetic, getPass } from '@kc/core';

const root = path.resolve(import.meta.dirname, '..');
const only = process.argv.slice(2);
const items = OPAL_SHELF.filter((i) => only.length === 0 || only.includes(i.id)).sort((a, b) => Number(a.id === 'pass_lights') - Number(b.id === 'pass_lights'));
/** What to wear for a pass that is more than its own pieces. */
const DRESSED = { pass_wardrobe: { skin: 'skin_numbat', hat: 'hat_tricorn', glasses: 'glasses_aviator', backpack: 'backpack_surfboard' } };
/** Things worn behind are seen from behind; trails, running, from the side. */
const VIEWS = {
  front: { cam: [0.72, 1.6, 1.95], at: [0, 1.18, 0.1], fov: 42, t: 1.4 },
  back: { cam: [-1.15, 1.5, -1.75], at: [0, 1.12, -0.05], fov: 42, t: 1.4 },
  around: { cam: [0.9, 1.5, 2.9], at: [0, 1.05, 0.1], fov: 46, t: 2 },
  trail: { cam: [2.5, 1.55, 1.75], at: [0, 1.0, -0.5], fov: 52, t: 2, speed: 5 },
};
/** Fireflies are for the night; it is asked for last, as every picture after it would be in the dark too. */
const EXTRA = { pass_champion: VIEWS.back, pass_knight: VIEWS.back, pass_miner: VIEWS.back, pass_lights: { sky: 'night', wait: 4000 } };
const shots = items.map((item) => {
  const ids = item.kind === 'pass' ? getPass(item.grants[0].slice(5)).gives() : item.grants;
  const wear = DRESSED[item.id] ?? Object.fromEntries(ids.map((id) => [getCosmetic(id).slot, id]));
  const one = Object.keys(wear).length === 1 ? Object.keys(wear)[0] : null;
  const view = wear.trail ? 'trail' : wear.effect ? 'around' : one === 'backpack' ? 'back' : 'front';
  return { ...VIEWS[view], wear, ...EXTRA[item.id] };
});
const temp = mkdtempSync(path.join(os.tmpdir(), 'shop-'));
try {
  execFileSync('node', [path.join(root, 'scripts/look-kangaroo.mjs'), path.join(temp, 's'), JSON.stringify(shots), 'high', '&plat=pc'], { stdio: 'inherit', cwd: root });
  const out = path.join(root, 'packages/client/public/shop');
  mkdirSync(out, { recursive: true });
  const pack = `
import sys
from PIL import Image
for a in sys.argv[2:]:
    n, name = a.split('=')
    im = Image.open(f'{sys.argv[1]}/s-{n}.png').convert('RGB')
    s = min(im.size)
    x = (im.width - s) // 2
    im.crop((x, 0, x + s, s)).resize((384, 384), Image.LANCZOS).save(name, quality=82, method=6)
`;
  execFileSync('python3', ['-c', pack, temp, ...items.map((item, i) => `${i}=${path.join(out, `${item.id}.webp`)}`)], { stdio: 'inherit' });
  console.log(`${items.length} pictures in ${path.relative(root, out)}`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
