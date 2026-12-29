#!/usr/bin/env node
/**
 * Pictures of a map from fixed cameras, through the game's own renderer (packages/client/look.html).
 *
 *   node scripts/look.mjs serve <port>                                 serve this working copy until stopped
 *   PORT=<port> node scripts/look.mjs <out prefix> <level id> '<shots>' [low|medium|high] [extra query]
 *
 *   PORT=<port> node scripts/look.mjs crate <out prefix> '<openings>' [full|lite] [width]x[height]x[ratio]
 *   PORT=<port> node scripts/look.mjs shop <out prefix> '[{"wear":{"hat":"hat_crown"},"turn":0,"eye":…}]' [full|lite] [size]
 *
 * `SIZE=2560x1440x1` changes the size of a map's pictures, and `&cast=[…]` puts kangaroos in them (look.html).
 * Openings are `{"rarity","id","coins","t","reduced","eye":[[camera],[look-at]]}` (look-crate.html). Shots are `[[camera xyz],[look-at xyz],seconds,darkness 0-1]`. What a headset sees is
 * `medium '&plat=vr'` with the camera 0.6-0.8 m over the ground. Writes <prefix>-0.png, -1.png …
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const client = path.join(path.dirname(fileURLToPath(import.meta.url)), '../packages/client');
const [first, second, shots, tier = 'high', extra = ''] = process.argv.slice(2);
const crate = first === 'crate' || first === 'shop';

if (first === 'serve') {
  const { createServer } = await import('vite');
  const port = Number(second ?? 5199);
  const server = await createServer({
    configFile: path.join(client, 'vite.config.ts'),
    cacheDir: `/tmp/vite-cache-${port}`,
    logLevel: 'warn',
    server: { port, strictPort: true, host: '127.0.0.1', hmr: false, fs: { strict: false } },
  });
  await server.listen();
  console.log(`serving ${client} on ${port}`);
} else {
  const { chromium } = await import('playwright');
  const known = process.env.PLAYWRIGHT_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
  const browser = await chromium.launch({
    ...(existsSync(known) ? { executablePath: known } : {}),
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  try {
    const [width, height, ratio] = (crate && extra ? extra : (process.env.SIZE ?? '1280x720x1')).split('x').map(Number);
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: ratio });
    page.setDefaultTimeout(110_000);
    page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
    page.on('console', (m) => m.type() === 'error' && console.log('console', m.text().slice(0, 600)));
    const at = crate ? `look-${first}.html?detail=${tier === 'high' ? 'full' : tier}` : `look.html?level=${second}&tier=${tier}${extra}`;
    await page.goto(`http://127.0.0.1:${process.env.PORT ?? 5199}/${at}`);
    await page.waitForFunction(() => document.title.startsWith('ready'));
    if (crate) console.log(await page.title());
    await page.waitForLoadState('networkidle');
    for (const [i, shot] of JSON.parse(shots).entries()) {
      // The page reads its picture in the turn it was drawn: the canvas keeps nothing after that.
      const drawn = await page.evaluate(async (s) => {
        if (!Array.isArray(s)) return window.shoot(s);
        window.shoot(...s);
        return { url: document.querySelector('canvas').toDataURL('image/png') };
      }, shot);
      const out = crate ? second : first;
      mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      writeFileSync(`${out}-${i}.png`, Buffer.from(drawn.url.split(',')[1], 'base64'));
      if (crate) console.log(`${out}-${i}.png  ${drawn.calls} calls  ${drawn.triangles} triangles`);
    }
  } finally {
    await browser.close();
  }
}
