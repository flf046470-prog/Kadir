#!/usr/bin/env node
/**
 * The native app's game (`docs/NATIVE.md`), played in a simulated headset on this machine: alone, and on a server.
 *
 * What it covers: the client running in Node on the addon's GL, OpenXR and sound, from the same script the APK carries.
 * What it does not: the APK, a headset's own driver and runtime, and how fast it is there. The controllers are made up
 * above OpenXR (`packages/native/check.cjs`), so the bindings in `addon/xr.cc` are not covered either.
 *
 * Usage: npm run build && npm run check:native. Needs Monado, EGL and the OpenXR loader; skips where they are not.
 * KC_NODE is the Node to run it in: the app has 18.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (spawnSync('which', ['monado-service']).status !== 0 || !existsSync('/usr/include/openxr/openxr.h')) { console.log('check:native — no Monado here; skipping.'); process.exit(0); }
execFileSync('bash', ['packages/native/build-linux.sh'], { stdio: 'inherit' });
execFileSync('node', ['scripts/build-native.mjs', 'packages/native/out/game.cjs', '--minify'], { stdio: 'inherit' });
const PORT = 8893, origin = `http://127.0.0.1:${PORT}`, data = mkdtempSync(path.join(tmpdir(), 'kc-native-'));
const server = spawn('node', ['dist/server/main.js'], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', KC_DATA_DIR: data, KC_PUBLIC_DIR: path.resolve('dist/client') }, stdio: 'ignore' });
let failed = 0;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${origin}/api/health`)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }
  for (const [name, online] of [['alone', ''], ['on a server', origin]]) {
    console.log(`── ${name}`);
    const r = spawnSync('scripts/run-native.sh', ['400'], { env: { ...process.env, KC_CHECK: '1', KC_EYES: process.env.KC_EYES ?? '512x512', KC_SCRIPT: path.resolve('packages/native/check.cjs'), KC_ONLINE_ORIGIN: online }, encoding: 'utf8', maxBuffer: 1 << 26 });
    console.log(r.stdout.split('\n').filter((l) => /^(PASS|FAIL|check:| {6}a frame)/.test(l)).join('\n'));
    if (r.status !== 0) { failed++; console.log(r.stderr.split('\n').filter((l) => !l.startsWith('\t')).slice(-30).join('\n')); }
  }
} finally { server.kill(); rmSync(data, { recursive: true, force: true }); }
console.log(`check:native — ${failed ? 'FAILED' : 'both passed'}`);
process.exit(failed ? 1 : 0);
