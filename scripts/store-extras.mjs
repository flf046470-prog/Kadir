#!/usr/bin/env node
/**
 * What Meta's store page takes besides what it must have: the picture somebody stands inside of, the name
 * with nothing behind it, and the icon in two layers, one of which comes forward.
 *
 *   node scripts/store-extras.mjs [panorama] [logo] [layers]
 *
 * Sizes and rules: developers.meta.com, "Asset design guidelines" (December 2026).
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

import { encodePngRGB } from './lib/png.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = path.join(root, 'packaging', 'meta-quest', 'listing');
const PORT = 5196;
const wanted = process.argv.slice(2);
const wants = (name) => wanted.length === 0 || wanted.includes(name);
const bytesOf = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');

/** Where the picture is taken: nothing within the ten metres Meta asks for (raycast), eyes higher than 1.67 m. */
const [LEVEL, X, Y, Z] = (process.env.KC_PANO ?? 'jungle-world,9,4,27').split(',').map((v, i) => (i ? Number(v) : v));
const FACE = Number(process.env.KC_PANO_FACE ?? 2048);
/** +x, -x, up, down, +z, -z. */
const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
/** The least Meta takes. */
const [WIDE, HIGH] = [7680, 3840];

const server = spawn(process.execPath, [path.join(root, 'scripts/look.mjs'), 'serve', String(PORT)], { stdio: 'inherit' });
process.on('exit', () => server.kill());
for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${PORT}/look.html`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 200));
const known = process.env.PLAYWRIGHT_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
const browser = await chromium.launch({
  ...(existsSync(known) ? { executablePath: known } : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
mkdirSync(OUT, { recursive: true });

async function look(size, tier, query, level = 'jungle-world') {
  const page = await browser.newPage({ viewport: size });
  page.setDefaultTimeout(240_000);
  page.on('pageerror', (e) => console.error(e.message));
  await page.goto(`http://127.0.0.1:${PORT}/look.html?level=${level}&tier=${tier}${query}`);
  await page.waitForFunction(() => document.title.startsWith('ready'));
  await page.waitForLoadState('networkidle');
  return page;
}

/** One picture all the way round, laid out by longitude and latitude: unlike a strip of six, it cannot be put together wrong. */
async function panorama() {
  // The high tier's bloom is worked out a face at a time, and showed where each one ends.
  const page = await look({ width: FACE, height: FACE }, 'medium', '', LEVEL);
  const faces = [];
  for (const [x, y, z] of FACES) {
    faces.push(await page.evaluate((shot) => {
      window.shoot(...shot);
      return document.querySelector('canvas').toDataURL('image/png');
    }, [[X, Y, Z], [X + x * 10, Y + y * 10, Z + z * 10], 2, 0, 90]));
  }
  const made = await page.evaluate(async ([urls, W, H]) => {
    const sides = [];
    for (const url of urls) {
      const image = await createImageBitmap(await (await fetch(url)).blob());
      const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(image, 0, 0);
      sides.push(g.getImageData(0, 0, c.width, c.height));
    }
    const n = sides[0].width;
    const out = new ImageData(W, H);
    for (let j = 0; j < H; j++) {
      const lat = Math.PI / 2 - ((j + 0.5) / H) * Math.PI;
      const [dy, flat] = [Math.sin(lat), Math.cos(lat)];
      for (let i = 0; i < W; i++) {
        // The middle of the picture looks along +z, and right of it is -x, as it is for whoever stands there.
        const lon = ((i + 0.5) / W - 0.5) * 2 * Math.PI;
        const [dx, dz] = [-Math.sin(lon) * flat, Math.cos(lon) * flat];
        const [ax, ay, az] = [Math.abs(dx), Math.abs(dy), Math.abs(dz)];
        let face, u, v, m;
        if (ax >= ay && ax >= az) [face, m, u, v] = dx > 0 ? [0, ax, dz, dy] : [1, ax, -dz, dy];
        else if (ay >= az) [face, m, u, v] = dy > 0 ? [2, ay, -dx, -dz] : [3, ay, -dx, dz];
        else [face, m, u, v] = dz > 0 ? [4, az, -dx, dy] : [5, az, dx, dy];
        const x = Math.min(n - 1.001, Math.max(0, ((u / m + 1) / 2) * n - 0.5));
        const y = Math.min(n - 1.001, Math.max(0, ((1 - v / m) / 2) * n - 0.5));
        const [x0, y0] = [x | 0, y | 0];
        const [fx, fy] = [x - x0, y - y0];
        const d = sides[face].data;
        const p = (y0 * n + x0) * 4;
        const o = (j * W + i) * 4;
        for (let k = 0; k < 3; k++) out.data[o + k] = (d[p + k] * (1 - fx) + d[p + 4 + k] * fx) * (1 - fy) + (d[p + n * 4 + k] * (1 - fx) + d[p + n * 4 + 4 + k] * fx) * fy;
        out.data[o + 3] = 255;
      }
    }
    const whole = Object.assign(document.createElement('canvas'), { width: W, height: H });
    whole.getContext('2d').putImageData(out, 0, 0);
    return whole.toDataURL('image/png');
  }, [faces, WIDE, HIGH]);
  // Meta takes 2.3 MB and no less than quality 80: what has to give for that is worked out next door.
  const whole = path.join(tmpdir(), `kc-panorama-${process.pid}.png`);
  writeFileSync(whole, bytesOf(made));
  execFileSync('python3', [path.join(root, 'scripts/pack-panorama.py'), whole, path.join(OUT, `Preview360-${WIDE}x${HIGH}.jpg`)], { stdio: 'inherit' });
  rmSync(whole);
  await page.close();
}

/** Two pictures of the same thing, on black and on white, into one with its edges as solid as they were. */
async function matte(page, black, white, size, safe, name) {
  const url = await page.evaluate(async ([b, w, side, room]) => {
    const pixels = async (src) => {
      const image = await createImageBitmap(await (await fetch(src)).blob());
      const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(image, 0, 0);
      return g.getImageData(0, 0, c.width, c.height);
    };
    const [on, off] = [await pixels(b), await pixels(w)];
    // What a plain white and a plain black came out as, once the picture's own exposure had been at them.
    const top = off.data[1];
    const low = on.data[1];
    let [x0, y0, x1, y1] = [on.width, on.height, 0, 0];
    for (let i = 0; i < on.data.length; i += 4) {
      const alpha = Math.min(1, Math.max(0, 1 - (off.data[i + 1] - on.data[i + 1]) / Math.max(1, top - low)));
      for (let k = 0; k < 3; k++) on.data[i + k] = alpha > 0.02 ? Math.min(255, (on.data[i + k] - low * (1 - alpha)) / alpha) : 0;
      on.data[i + 3] = alpha * 255;
      if (alpha > 0.1) {
        const p = i / 4;
        const [x, y] = [p % on.width, Math.floor(p / on.width)];
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
    }
    const cut = Object.assign(document.createElement('canvas'), { width: on.width, height: on.height });
    cut.getContext('2d').putImageData(on, 0, 0);
    const out = Object.assign(document.createElement('canvas'), { width: side, height: side });
    const g = out.getContext('2d');
    g.imageSmoothingQuality = 'high';
    const scale = room / Math.max(x1 - x0, y1 - y0);
    g.drawImage(cut, x0, y0, x1 - x0, y1 - y0, (side - (x1 - x0) * scale) / 2, (side - (y1 - y0) * scale) / 2, (x1 - x0) * scale, (y1 - y0) * scale);
    return out.toDataURL('image/png');
  }, [black, white, size, safe]);
  writeFileSync(path.join(OUT, name), bytesOf(url));
  console.log(name);
}

async function layers() {
  // The same kangaroo as the icon, standing in nothing.
  const cast = [{ x: 26, z: 6, yaw: 1.07, legs: 1, t: 1 }];
  const page = await look({ width: 1400, height: 1400 }, 'medium', `&cast=${encodeURIComponent(JSON.stringify(cast))}`);
  const f = [Math.sin(1.07), Math.cos(1.07)];
  const at = (a, b) => [26 + f[0] * a - f[1] * b, 6 + f[1] * a + f[0] * b];
  const shot = [[at(3.4, -1.9)[0], 1.15, at(3.4, -1.9)[1]], [at(-0.15, 0)[0], 0.86, at(-0.15, 0)[1]], 2, 0, 34];
  const [black, white] = await page.evaluate((s) => window.alone(s, ['#000000', '#ffffff']), shot);
  await matte(page, black, white, 512, 388, 'IconForeground-512x512.png');
  await matte(page, black, white, 180, 136, 'IconForeground-180x180.png');
  await page.close();
  // Behind it, the jungle it stands in, soft, with nobody in it.
  const behind = await look({ width: 1024, height: 1024 }, 'high', '');
  const scene = await behind.evaluate((s) => {
    window.shoot(...s);
    return document.querySelector('canvas').toDataURL('image/png');
  }, [[30, 1.5, 9], [18, 3.2, 2], 2, 0, 55]);
  for (const side of [512, 180]) {
    const pixels = await behind.evaluate(async ([src, n]) => {
      const c = Object.assign(document.createElement('canvas'), { width: n, height: n });
      const g = c.getContext('2d');
      g.filter = `blur(${n / 128}px)`;
      g.drawImage(await createImageBitmap(await (await fetch(src)).blob()), -n * 0.03, -n * 0.03, n * 1.06, n * 1.06);
      return [...g.getImageData(0, 0, n, n).data];
    }, [scene, side]);
    // Meta wants this one with no layer for see-through at all, and a canvas always writes one.
    writeFileSync(path.join(OUT, `IconBackground-${side}x${side}.png`), encodePngRGB({ width: side, height: side, data: Buffer.from(pixels) }));
    console.log(`IconBackground-${side}x${side}.png`);
  }
  await behind.close();
}

async function logo() {
  const font = (await readFile(path.join(root, 'packages/client/public/fonts/overpass-latin.woff2'))).toString('base64');
  const page = await browser.newPage({ viewport: { width: 4200, height: 900 } });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    @font-face { font-family: Overpass; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 100 900; }
    html, body { margin: 0; background: transparent; }
    .sign { display: inline-block; margin: 30px; background: #0b5d3b; color: #fff; font: 900 560px/0.98 Overpass, sans-serif; white-space: nowrap;
      padding: .3em .42em .16em; border-radius: .16em; border: .035em solid #0b5d3b; box-shadow: inset 0 0 0 .045em #fff; }
  </style><div class="sign">Kangaroo Chase</div>`);
  await page.evaluate(() => document.fonts.ready);
  const box = await page.locator('.sign').boundingBox();
  await page.setViewportSize({ width: Math.ceil(box.width + 60), height: Math.ceil(box.height + 60) });
  const file = path.join(OUT, 'Logo-transparent.png');
  await page.locator('.sign').screenshot({ path: file, omitBackground: true });
  console.log(`Logo-transparent.png  ${Math.round(box.width)}x${Math.round(box.height)}`);
  await page.close();
}

try {
  if (wants('logo')) await logo();
  if (wants('layers')) await layers();
  if (wants('panorama')) await panorama();
} finally {
  await browser.close();
  server.kill();
}
