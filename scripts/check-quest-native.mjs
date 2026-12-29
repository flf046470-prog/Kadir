#!/usr/bin/env node
/**
 * The Quest package's own files, run: its ARM libraries, its Node and its script, on Android's own linker and C library, on a
 * made-up processor (qemu). Its entry is called as the system calls it, and `packages/native/check.cjs` plays a round.
 *
 * `check:native` plays the same game in this machine's Node, which has letters the headset's has not and finds functions the
 * headset's linker does not: both kept the package from starting once, and neither could be seen there (`docs/NATIVE.md`).
 *
 * What it does not cover: a headset's OpenXR runtime, its graphics driver (both made up in `packages/native/arm`), speed, sound.
 *
 *   npm run build:quest-native -- …; npm run check:quest-native
 *
 * Needs qemu-aarch64-static, ANDROID_NDK, and KC_ANDROID_ROOT: a folder with linker64, libc.so, libm.so and libdl.so out of
 * com.android.runtime.apex of an arm64 Android 12L image. Skips where they are not.
 */
import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

const quest = path.resolve('packages/native/out/quest'), from = path.resolve('packages/native/arm'), ndk = process.env.ANDROID_NDK, android = process.env.KC_ANDROID_ROOT;
if (!ndk || !android) { console.log('check:quest-native — no ANDROID_NDK or KC_ANDROID_ROOT; skipping.'); process.exit(0); }
if (!fs.existsSync(path.join(quest, 'lib/arm64-v8a/libkangaroo.so'))) { console.error('check:quest-native — there is no package: npm run build:quest-native'); process.exit(1); }
const root = fs.mkdtempSync(path.join(process.env.KC_TMP ?? tmpdir(), 'kc-quest-')), lib = path.join(root, 'lib');
fs.mkdirSync(lib); fs.mkdirSync(path.join(root, 'system/bin'), { recursive: true });
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
const cc = (file, out, ...more) => execFileSync(path.join(ndk, `toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android29-clang${file.endsWith('.cc') ? '++' : ''}`), ['-w', '-fno-builtin', path.join(from, file), '-o', path.join(root, out), ...(out.endsWith('.so') ? ['-shared', '-fPIC', `-Wl,-soname,${path.basename(out)}`] : []), ...(file.endsWith('.cc') ? ['-static-libstdc++'] : []), ...more], { stdio: 'inherit' });
cc('gl.c', 'lib/libGLESv3.so'); cc('egl.c', 'lib/libEGL.so'); cc('log.c', 'lib/liblog.so'); cc('android.c', 'lib/libandroid.so'); cc('sound.c', 'lib/libOpenSLES.so');
cc('xr.cc', 'lib/libopenxr_loader.so', '-I', path.join(quest, 'include'), '-L', lib, '-lGLESv3'); cc('host.cc', 'system/bin/host');
for (const f of ['libkangaroo.so', 'libnode.so', 'libkccanvas.so', 'libc++_shared.so']) fs.copyFileSync(path.join(quest, 'lib/arm64-v8a', f), path.join(lib, f));
for (const f of ['libc.so', 'libm.so', 'libdl.so']) fs.copyFileSync(path.join(android, f), path.join(lib, f));
fs.copyFileSync(path.join(android, 'linker64'), path.join(root, 'system/bin/linker64')); fs.chmodSync(path.join(root, 'system/bin/linker64'), 0o755);

const PORT = 8894, origin = `http://127.0.0.1:${PORT}`;
fs.mkdirSync(path.join(root, 'server'));
const server = spawn('node', ['dist/server/main.js'], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', KC_DATA_DIR: path.join(root, 'server'), KC_PUBLIC_DIR: path.resolve('dist/client') }, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${origin}/api/health`)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }

/** One start of the package. Both go at once: each is mostly one processor's work, and takes minutes. */
const play = (name, online) => new Promise((done) => {
  const data = path.join(root, name.replace(/\W/g, '-')); fs.mkdirSync(data);
  const run = spawn('timeout', ['900', 'qemu-aarch64-static', '-L', root, path.join(root, 'system/bin/host')], { cwd: root, env: { PATH: process.env.PATH, KC_DATA: data, KC_ASSETS: path.join(quest, 'assets'), LD_LIBRARY_PATH: lib, NODE_OPTIONS: `--require ${path.join(from, 'start.cjs')}`, KC_ARM_ORIGIN: online, KC_QUIET: '1', KC_NO_PICTURE: '1', KC_EYE: '256' } });
  let said = ''; for (const s of [run.stdout, run.stderr]) s.on('data', (d) => (said += d));
  run.on('close', (code) => {
    if (process.env.KC_LOG) fs.writeFileSync(`${process.env.KC_LOG}-${name.replace(/\W/g, '-')}.log`, said);
    const lines = said.split('\n').map((l) => l.slice(0, 300)), wrong = [...new Set(lines.filter((l) => /WRONG|\[image\]|did not load/.test(l)))];
    console.log(`── ${name}\n${lines.filter((l) => /^(PASS|FAIL|check:)/.test(l)).join('\n')}`);
    const pictures = lines.reduce((most, l) => Math.max(most, Number(/(\d+) squeezed/.exec(l)?.[1] ?? 0)), 0);
    console.log(`${wrong.length ? 'FAIL' : 'PASS'}  the headset and its chip were asked for nothing they would refuse${wrong.length ? ` — ${wrong.slice(0, 5).join(' | ')}` : ''}`);
    console.log(`${pictures ? 'PASS' : 'FAIL'}  the squeezed pictures reached the chip — ${pictures}`);
    if (code !== 0) console.log(lines.filter((l) => l.trim()).slice(-25).join('\n'));
    done(code === 0 && !wrong.length && pictures > 0);
  });
});
const went = await Promise.all([play('alone', ''), play('on a server', origin)]);
if (server.exitCode !== null || server.signalCode) console.log(`FAIL  the server went away by itself (${server.exitCode ?? server.signalCode})`);
server.kill();
console.log(`check:quest-native — ${went.every(Boolean) ? 'both passed' : 'FAILED'}`);
process.exit(went.every(Boolean) ? 0 : 1);
