#!/usr/bin/env node
/**
 * The scenes behind the store covers: three kangaroos running at whoever is looking, in the jungle, through
 * the game's own renderer (`packages/client/look.html`). One picture a shape, framed for it, because a wide
 * cover cropped out of a square one has nobody in it.
 *
 *   node scripts/key-art.mjs [<name> …]      # writes assets/brand/scene-<name>.jpg
 *
 * They are kept in the repository: they need the source served and minutes of drawing, and the store scripts
 * (`renderCover`) only lay the name over them. Make them again when the kangaroo or the jungle looks different.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = path.join(root, 'assets', 'brand');
const PORT = 5197;

/** Where the one in front is and which way it runs: into the sun, so that its face is lit. */
const [X, Z, YAW] = [26, 6, 1.07];
const forward = [Math.sin(YAW), Math.cos(YAW)];
const right = [-forward[1], forward[0]];
/** `a` metres on from it and `b` to its right. */
const at = (a, b) => [X + forward[0] * a + right[0] * b, Z + forward[1] * a + right[1] * b];
const one = (a, b, t, more = {}) => ({ x: at(a, b)[0], z: at(a, b)[1], yaw: YAW, speed: 7.2, legs: 1, t, ...more });
const CAST = [
  one(0, 0, 1.136),
  one(-2.3, -0.42, 1.1, { wear: { skin: 'skin_grey' } }),
  one(-3.4, -1.75, 1.16, { wear: { skin: 'skin_midnight' } }),
];
/** Camera and what it looks at, both in metres from the one in front, then the lens. */
const view = (a, b, high, toA, toB, toHigh, fov) => [[at(a, b)[0], high, at(a, b)[1]], [at(toA, toB)[0], toHigh, at(toA, toB)[1]], 2, 0, fov];

const SCENES = {
  wide: { width: 2560, height: 1440, shot: view(3.3, -2.5, 0.5, -1.2, 0.0, 1.95, 46) },
  hero: { width: 3000, height: 900, shot: view(3.3, -2.5, 0.6, -1.4, 1.25, 1.12, 36) },
  square: { width: 1440, height: 1440, shot: view(3.4, -2.0, 0.5, -1.2, -0.45, 2.15, 52) },
  tall: { width: 1008, height: 1440, shot: view(3.5, -1.8, 0.5, -1.2, -0.45, 2.1, 58) },
  /** The app's icon, on every store and on a home screen: its face, near enough to know at 48 pixels. */
  icon: { width: 1024, height: 1024, shot: view(1.75, -1.05, 1.5, 0.3, 0.16, 1.64, 24) },
};

const wanted = process.argv.slice(2);
const known = process.env.PLAYWRIGHT_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
const server = spawn(process.execPath, [path.join(root, 'scripts/look.mjs'), 'serve', String(PORT)], { stdio: 'inherit' });
process.on('exit', () => server.kill());
for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${PORT}/look.html`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 200));

const browser = await chromium.launch({
  ...(existsSync(known) ? { executablePath: known } : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
mkdirSync(OUT, { recursive: true });
try {
  const queue = Object.entries(SCENES).filter(([n]) => wanted.length === 0 || wanted.includes(n));
  const draw = async ([name, { width, height, shot }]) => {
    const page = await browser.newPage({ viewport: { width, height } });
    page.setDefaultTimeout(180_000);
    page.on('pageerror', (e) => console.error(`${name}: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/look.html?level=jungle-world&tier=high&cast=${encodeURIComponent(JSON.stringify(CAST))}`);
    await page.waitForFunction(() => document.title.startsWith('ready'));
    await page.waitForLoadState('networkidle');
    // Read in the turn it was drawn: the canvas keeps nothing after that.
    const url = await page.evaluate((s) => {
      window.shoot(...s);
      return document.querySelector('canvas').toDataURL('image/jpeg', 0.92);
    }, shot);
    writeFileSync(path.join(OUT, `scene-${name}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
    console.log(`key-art — scene-${name}.jpg ${width}x${height}`);
    if (name === 'icon') {
      // The store wants 512 of them, and its script has no browser to shrink a picture with.
      const small = await page.evaluate(async (src) => {
        const image = await createImageBitmap(await (await fetch(src)).blob(), { resizeWidth: 512, resizeHeight: 512, resizeQuality: 'high' });
        const canvas = Object.assign(document.createElement('canvas'), { width: 512, height: 512 });
        canvas.getContext('2d').drawImage(image, 0, 0);
        return canvas.toDataURL('image/png');
      }, url);
      writeFileSync(path.join(OUT, 'icon-512.png'), Buffer.from(small.split(',')[1], 'base64'));
    }
    await page.close();
  };
  // Two at a time: each draws on every core it can get.
  await Promise.all([0, 1].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await draw(next);
  }));
} finally {
  await browser.close();
  server.kill();
}
