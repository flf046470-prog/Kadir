// Opens the packed Linux app and starts the game (needs xvfb-run without a screen).  xvfb-run -a node DerinlikII/desktop/test_app.mjs [shots-dir]
import path from 'path'; import fs from 'fs'; import os from 'os'; import { fileURLToPath } from 'url'; import { createRequire } from 'module'; import { execSync } from 'child_process';
const { _electron } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); const here = path.dirname(fileURLToPath(import.meta.url)), shots = process.argv[2];
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-')), errors = []; let bad = 0; const ok = (n, v, x = '') => { if (!v) bad++; console.log(`${v ? 'ok  ' : 'FAIL'} ${n} ${x}`); };
const app = await _electron.launch({ executablePath: path.join(here, 'release/linux-unpacked/DerinlikII'), args: ['--windowed', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--user-data-dir=${home}`] });
const page = await app.firstWindow(); page.on('pageerror', (e) => errors.push(e.message));
await page.waitForFunction(() => window.__derinlik?.renderer.info.render.frame > 0, null, { timeout: 60000 });
ok('title', (await page.title()).includes('II'), await page.title()); ok('app name', (await app.evaluate(({ app }) => app.getName())) === 'DERINLIK II');
ok('quit button', await page.evaluate(() => [...document.querySelectorAll('.quit')].some((b) => !b.hidden)));
ok('no network', await page.evaluate(() => fetch('https://example.com/').then(() => false, () => true)));
if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'app_title.png') }); }
await page.click('#startBtn'); await page.click('#past button[data-v="skip"]'); await page.waitForFunction(() => window.__derinlik.state.started, null, { timeout: 60000 });
ok('the game starts', await page.evaluate(() => window.__derinlik.state.chapter === 0)); ok('its own save', await page.evaluate(() => !!localStorage.getItem('derinlik2.save.v1')));
ok('no page errors', !errors.length, errors.join(' | '));
const closed = app.waitForEvent('close', { timeout: 15000 }).then(() => true, () => false); await page.evaluate(() => window.derinlikDesktop.quit()).catch(() => {}); ok('quit closes it', await closed);
fs.rmSync(home, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
