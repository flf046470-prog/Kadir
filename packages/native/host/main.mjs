/**
 * The game without a browser: this runs in Node inside the app, puts what the client needs around it, and then runs
 * the client itself, the same source the web build is made from. See `docs/NATIVE.md`.
 */
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { installAudio } from './webaudio.mjs';
import { createContext } from './gl.mjs';
import { installPage } from './page.mjs';
import { useSkia } from './pictures.mjs';
import { createXr } from './webxr.mjs';

const env = process.env;
const load = (file) => { const module = { exports: {} }; process.dlopen(module, file); return module.exports; };
const native = globalThis.kcAddon ?? load(env.KC_ADDON);
if (native.android) for (const level of ['log', 'info', 'warn', 'error', 'debug']) console[level] = (...all) => native.log(all.map((x) => (typeof x === 'string' ? x : x instanceof Error ? x.stack : JSON.stringify(x))).join(' '));
process.on('uncaughtException', (error) => console.error('[app]', error?.stack ?? String(error)));
process.on('unhandledRejection', (error) => console.error('[app]', error?.stack ?? String(error)));

// Skia, drawing the sign lettering: the game's one font is its own file.
const skia = globalThis.kcSkia(env.KC_CANVAS ? load(env.KC_CANVAS) : createRequire(env.KC_ROOT)('@napi-rs/canvas'));
useSkia(skia);

const files = env.KC_FILES;
const keep = path.join(files, 'kept.json');
const read = native.android
  ? (name) => native.readAsset(`game/${name}`) ?? null
  : (name) => { try { const b = fs.readFileSync(path.join(env.KC_GAME, name)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } catch { return null; } };
const font = read('fonts/overpass-latin.woff2');
if (font) skia.GlobalFonts.register(Buffer.from(font), 'Overpass');

globalThis.kcNative = { platform: native.android ? 'quest' : 'test' };
globalThis.kcQuiet = env.KC_QUIET === '1';
installAudio(native);
const xr = createXr(native, () => performance.now());
let gl = null;
const page = installPage({
  read, xr, search: env.KC_SEARCH ?? '', online: env.KC_ONLINE_ORIGIN || null, cores: 8, checked: env.KC_CHECK === '1',
  webgl: (canvas) => (gl ??= createContext(native, canvas)),
  // Written beside and moved over: a headset taken off mid-write leaves the last good one.
  store: { load: () => { try { return fs.readFileSync(keep, 'utf8'); } catch { return null; } }, save: (text) => { fs.writeFileSync(`${keep}.new`, text); fs.renameSync(`${keep}.new`, keep); } },
  quit: (why) => leave(why),
});
let leaving = false;
function leave(why) { if (leaving) return; leaving = true; console.log(`[app] leaving: ${why}`); page.flush(); setTimeout(() => process.exit(0), 50); }

/** A frame, then whatever has come in, then a frame. `step` waits for the headset, so nothing here has to. */
function turn() {
  const { session } = xr;
  if (session && !session.over) { if (!session.step()) { leave('the headset asked'); return; } }
  if (session && session.visibilityState !== 'hidden') setImmediate(turn); else setTimeout(turn, session ? 40 : 8);
}
turn();
globalThis.kcTest?.({ native, xr, get gl() { return gl; }, leave });
void import('@kc/client/main').catch((error) => { console.error('[app] could not start', error?.stack ?? error); process.exit(1); });
