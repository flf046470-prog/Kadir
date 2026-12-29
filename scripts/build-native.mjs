/** One file of JavaScript for the native app: the host around the client, and the client, from the same source as the web build. */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const at = (p) => path.join(root, p);
const out = process.argv[2] ?? at('packages/native/out/game.cjs');
const skia = {
  // @napi-rs/canvas finds its library by the machine it is on, which it does not know here: it is handed over.
  name: 'skia', setup(b) { b.onResolve({ filter: /\.\/js-binding$/ }, () => ({ path: 'skia-binding', namespace: 'kc' })); b.onLoad({ filter: /^skia-binding$/, namespace: 'kc' }, () => ({ contents: 'module.exports = globalThis.kcSkiaBinding;' })); },
};
/**
 * The Node inside the package knows no letters beyond English: it is built without ICU's tables, and one `\\p{L}` stops the
 * whole game from being read. Each is written out here as the ranges it stands for, by the full Node that builds.
 */
const ranges = {};
const rangesOf = (name) => ranges[name] ??= (() => {
  const is = new RegExp(`\\p{${name}}`, 'u'), found = [];
  for (let c = 0, from = -1; c <= 0x110000; c++) { const yes = c < 0x110000 && !(c >= 0xd800 && c < 0xe000) && is.test(String.fromCodePoint(c)); if (yes && from < 0) from = c; if (!yes && from >= 0) { found.push([from, c - 1]); from = -1; } }
  return found;
})();
const letters = {
  name: 'letters', setup(b) {
    b.onLoad({ filter: /packages[\\/](client|core|net)[\\/]src[\\/].*\.ts$/ }, ({ path: file }) => {
      const source = fs.readFileSync(file, 'utf8'); if (!source.includes('\\p{')) return null;
      return { loader: 'ts', contents: source.replace(/(\[[^\]\n]*)?(\\+)p\{(\w+)\}/g, function whole(_, open = '', slash, name) {
        const inside = open ? open.replace(/(\\+)p\{(\w+)\}/g, (_m, s, n) => written(s, n)) : '';
        return open ? inside + written(slash, name) : `[${written(slash, name)}]`;
      }) };
    });
  },
};
const written = (slash, name) => rangesOf(name).map(([a, z]) => `${slash}u{${a.toString(16)}}${z > a ? `-${slash}u{${z.toString(16)}}` : ''}`).join('');
const result = await build({
  stdin: { contents: `globalThis.kcSkia = (b) => { if (b.createCanvas) return b; globalThis.kcSkiaBinding = b; return require('@napi-rs/canvas'); };\nrequire('./packages/native/host/start.cjs');`, resolveDir: root, loader: 'js' },
  bundle: true, platform: 'node', format: 'cjs', target: 'node18', minify: process.argv.includes('--minify'), outfile: out, sourcemap: 'external', legalComments: 'none', metafile: true, logLevel: 'warning',
  alias: { '@kc/client/main': at('packages/client/src/main.ts'), '@kc/core': at('packages/core/src'), '@kc/net': at('packages/net/src') },
  define: { 'import.meta.env.BASE_URL': '"/"', 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'import.meta.env.MODE': '"production"', 'import.meta.env': '{"BASE_URL":"/","DEV":false,"PROD":true}', 'import.meta.url': '"https://kangaroo.app/assets/game.js"' },
  external: ['canvas'], plugins: [skia, letters],
});
if (/\\p\{/.test(fs.readFileSync(out, 'utf8'))) { console.error('build:native — a \\p{…} is left in the game, and the Node on the headset cannot read it'); process.exit(1); }
console.log(`${path.relative(root, out)}  ${(Object.values(result.metafile.outputs).find((o) => o.entryPoint || o.bytes > 1e6)?.bytes / 1e6).toFixed(1)} MB`);
