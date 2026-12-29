#!/usr/bin/env node
/**
 * The pictures on the headset's game cards, on one squeezed sheet (`packages/client/public/textures/cards.ktx2`).
 *
 *   npm run build:client && node scripts/pack-shorts.mjs --cards && node scripts/pack-cards.mjs
 *
 * The first films `assets/trailer/cards.json` in the built game, a frame a mode, into `dist/shorts`; this lays them
 * out in that file's order, which is the order of the `tile`s in `src/ui/modeCards.ts`.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
/** `CARD_SHEET` in `src/ui/VRPanels.ts`. */
const [ACROSS, DOWN] = [5, 4];
const [W, H] = [400, 256];
const cards = JSON.parse(readFileSync(path.join(root, 'assets/trailer/cards.json'), 'utf8'));
/** A night is brought up until it can be read at the size of a card: this bright on average, 0-255, or as it is. */
const DARKEST = 66;
async function picture(id) {
  const { data, info } = await sharp(path.join(root, 'dist/shorts', `card-${id}.png`)).removeAlpha().resize(W, H, { kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
  const mean = data.reduce((sum, v) => sum + v, 0) / data.length;
  const gamma = mean < DARKEST ? Math.max(0.4, Math.log(DARKEST / 255) / Math.log(mean / 255)) : 1;
  const brought = data.map((v) => Math.round(255 * (v / 255) ** gamma));
  return sharp(brought, { raw: { width: info.width, height: info.height, channels: 3 } }).modulate({ saturation: 1.12 }).sharpen(0.6).png().toBuffer();
}
const pictures = await Promise.all(
  cards.map(async ({ id }, i) => ({
    input: await picture(id),
    left: (i % ACROSS) * W,
    top: Math.floor(i / ACROSS) * H,
  })),
);
const sheet = path.join(root, 'dist/shorts/cards.png');
await sharp({ create: { width: ACROSS * W, height: DOWN * H, channels: 3, background: '#2a2926' } }).composite(pictures).png().toFile(sheet);
const out = path.join(root, 'packages/client/public/textures/cards.ktx2');
process.exit(spawnSync(process.execPath, [path.join(root, 'scripts/scan.mjs'), sheet, out, '--kind', 'color', '--quality', '200'], { stdio: 'inherit' }).status ?? 1);
