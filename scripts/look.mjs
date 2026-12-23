#!/usr/bin/env node
/**
 * Pictures of a map from fixed cameras, through the game's own renderer (packages/client/look.html).
 *
 *   node scripts/look.mjs serve <port>                                 serve this working copy until stopped
 *   PORT=<port> node scripts/look.mjs <out prefix> <level id> '<shots>' [low|medium|high] [extra query]
 *
 * Shots are `[[camera xyz],[look-at xyz],seconds,darkness 0-1]`. What a headset sees is
 * `medium '&plat=vr'` with the camera 0.6-0.8 m over the ground. Writes <prefix>-0.png, -1.png …
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const client = path.join(path.dirname(fileURLToPath(import.meta.url)), '../packages/client');
const [first, second, shots, tier = 'high', extra = ''] = process.argv.slice(2);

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
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.setDefaultTimeout(110_000);
    page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
    page.on('console', (m) => m.type() === 'error' && console.log('console', m.text().slice(0, 600)));
    await page.goto(`http://127.0.0.1:${process.env.PORT ?? 5199}/look.html?level=${second}&tier=${tier}${extra}`);
    await page.waitForFunction(() => document.title === 'ready');
    await page.waitForLoadState('networkidle');
    for (const [i, shot] of JSON.parse(shots).entries()) {
      // The page reads its picture in the turn it was drawn: the canvas keeps nothing after that.
      const url = await page.evaluate((s) => {
        window.shoot(...s);
        return document.querySelector('canvas').toDataURL('image/png');
      }, shot);
      const { writeFileSync, mkdirSync } = await import('node:fs');
      mkdirSync(path.dirname(path.resolve(first)), { recursive: true });
      writeFileSync(`${first}-${i}.png`, Buffer.from(url.split(',')[1], 'base64'));
    }
  } finally {
    await browser.close();
  }
}
