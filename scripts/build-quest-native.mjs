#!/usr/bin/env node
/**
 * The Quest app without a browser: an APK with the game's engine in it (`docs/NATIVE.md`). Not a PWA, so the store lets it have a price.
 *
 *   npm run build && node scripts/build-quest-native.mjs --version-name 1.0.0 --version-code 26122901 [--online https://…]
 *
 * Needs ANDROID_HOME (platform 34, build-tools 34 or newer), ANDROID_NDK, and KC_NATIVE_LIBS: a folder with
 *   libnode/include/node, libnode/libnode.so    Node 18 for Android (nodejs-mobile, MIT)
 *   libopenxr_loader.so                          Khronos' loader for Android (Apache-2.0)
 *   libkccanvas.so                               @napi-rs/canvas-android-arm64's skia.android-arm64.node, renamed (MIT)
 * and patchelf on the path.
 * Signed when KC_KEYSTORE, KC_KEY_ALIAS and KC_KEYSTORE_PASSWORD are set. An update has to be signed with the key the last one was.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const at = (...p) => path.join(root, ...p);
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const need = (value, what) => { if (!value) { console.error(`build:quest-native — ${what}`); process.exit(1); } return value; };
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options });

const sdk = need(process.env.ANDROID_HOME, 'ANDROID_HOME is not set');
const ndk = need(process.env.ANDROID_NDK, 'ANDROID_NDK is not set');
const libs = need(process.env.KC_NATIVE_LIBS, 'KC_NATIVE_LIBS is not set');
const versionName = need(arg('version-name'), '--version-name is missing'), versionCode = need(arg('version-code'), '--version-code is missing');
const online = arg('online', '');
if (!/^\d+$/.test(versionCode)) need(null, `--version-code ${versionCode} is not a whole number`);
if (online && !/^https:\/\/[a-z0-9.-]+$/.test(online)) need(null, `--online ${online} has to be an https origin`);
need(fs.existsSync(at('dist/client/index.html')), 'dist/client is not built: npm run build');
const tools = path.join(sdk, 'build-tools', fs.readdirSync(path.join(sdk, 'build-tools')).sort().at(-1));
const platform = path.join(sdk, 'platforms/android-34/android.jar');
const out = at('packages/native/out/quest');
fs.rmSync(out, { recursive: true, force: true });
for (const d of ['lib/arm64-v8a', 'assets/game', 'res']) fs.mkdirSync(path.join(out, d), { recursive: true });

// ---- the game, in one file, and its pictures and sounds
run('node', [at('scripts/build-native.mjs'), path.join(out, 'assets/game.js'), '--minify']);
fs.renameSync(path.join(out, 'assets/game.js.map'), at('packages/native/out/game.js.map'));
// What only a page has use for stays out: its own script, the pages, the service worker, the icons.
const PAGE_ONLY = /^assets(\/|$)|^icons\/icon-|\.(html|webmanifest)$|^(sw\.js|precache\.json)$/;
fs.cpSync(at('dist/client'), path.join(out, 'assets/game'), { recursive: true, filter: (from) => !PAGE_ONLY.test(path.relative(at('dist/client'), from)) });

// ---- the engine
const bin = path.join(ndk, 'toolchains/llvm/prebuilt/linux-x86_64/bin'), lib = path.join(out, 'lib/arm64-v8a');
run('bash', [at('packages/native/fetch.sh')]);
run('python3', [at('packages/native/addon/gen.py'), at('node_modules/typescript/lib/lib.dom.d.ts')]);
// The Khronos headers only: the rest of /usr/include is another machine's.
fs.mkdirSync(path.join(out, 'include'), { recursive: true }); fs.cpSync(process.env.OPENXR_INCLUDE ?? '/usr/include/openxr', path.join(out, 'include/openxr'), { recursive: true });
fs.copyFileSync(path.join(libs, 'libopenxr_loader.so'), path.join(lib, 'libopenxr_loader.so'));
fs.copyFileSync(path.join(libs, 'libkccanvas.so'), path.join(lib, 'libkccanvas.so'));
fs.copyFileSync(path.join(libs, 'libnode/libnode.so'), path.join(lib, 'libnode.so'));
fs.copyFileSync(path.join(ndk, 'toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android/libc++_shared.so'), path.join(lib, 'libc++_shared.so'));
run(path.join(bin, 'aarch64-linux-android32-clang++'), ['-shared', '-O2', '-fPIC', '-std=c++17', '-w', '-fvisibility=default', '-Wl,-soname,libkangaroo.so', '-Wl,--no-undefined', '-Wl,-z,max-page-size=16384',
  `-DKC_BUILD="${versionCode}"`, `-DKC_ONLINE_ORIGIN="${online}"`, '-I', path.join(libs, 'libnode/include/node'), '-I', path.join(out, 'include'),
  ...['addon/gl.cc', 'addon/xr.cc', 'addon/audio.cc', 'addon/system.cc', 'android/activity.cc'].map((f) => at('packages/native', f)),
  '-o', path.join(lib, 'libkangaroo.so'), '-L', lib, '-lnode', '-lopenxr_loader', '-lEGL', '-lGLESv3', '-landroid', '-llog', '-lOpenSLES', '-lm', '-ldl']);
for (const f of fs.readdirSync(lib)) run(path.join(bin, 'llvm-strip'), ['--strip-unneeded', path.join(lib, f)]);
// It takes Node's functions from whoever loaded it, and on Android nobody hands them on: it has to name the library itself.
run('patchelf', ['--add-needed', 'libnode.so', path.join(lib, 'libkccanvas.so')]);

// ---- the package
for (const [size, name] of [[48, 'mdpi'], [72, 'hdpi'], [96, 'xhdpi'], [144, 'xxhdpi'], [192, 'xxxhdpi']]) {
  fs.mkdirSync(path.join(out, `res/mipmap-${name}`), { recursive: true });
  await sharp(at('dist/client/icons/icon-1024.png')).resize(size, size).png().toFile(path.join(out, `res/mipmap-${name}/icon.png`));
}
const aapt = path.join(tools, 'aapt2'), raw = path.join(out, 'raw.apk');
run(aapt, ['compile', '--dir', path.join(out, 'res'), '-o', path.join(out, 'res.zip')]);
run(aapt, ['link', '-I', platform, '--manifest', at('packages/native/android/AndroidManifest.xml'), '--version-code', versionCode, '--version-name', versionName, '-o', raw, path.join(out, 'res.zip')]);
// Pictures and sounds are packed already: stored as they are, they are read without unpacking.
run('zip', ['-q', '-r', '-n', '.ktx2:.webp:.mp3:.png:.jpg:.woff2:.glb', raw, 'assets', 'lib'], { cwd: out });
const unsigned = path.join(at('packages/native/out'), `kangaroo-chase-quest-${versionName}-unsigned.apk`);
run(path.join(tools, 'zipalign'), ['-f', '-p', '4', raw, unsigned]);
console.log(`${path.relative(root, unsigned)}  ${(fs.statSync(unsigned).size / 1e6).toFixed(1)} MB`);
if (process.env.KC_KEYSTORE) {
  const signed = unsigned.replace('-unsigned', '');
  run(path.join(tools, 'apksigner'), ['sign', '--ks', process.env.KC_KEYSTORE, '--ks-key-alias', need(process.env.KC_KEY_ALIAS, 'KC_KEY_ALIAS is not set'), '--ks-pass', 'env:KC_KEYSTORE_PASSWORD', '--out', signed, unsigned]);
  run(path.join(tools, 'apksigner'), ['verify', '--min-sdk-version', '32', signed]);
  console.log(`${path.relative(root, signed)}  signed`);
}
