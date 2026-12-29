/** One file of JavaScript for the native app: the host around the client, and the client, from the same source as the web build. */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const at = (p) => path.join(root, p);
const out = process.argv[2] ?? at('packages/native/out/game.cjs');
const skia = {
  // @napi-rs/canvas finds its library by the machine it is on, which it does not know here: it is handed over.
  name: 'skia', setup(b) { b.onResolve({ filter: /\.\/js-binding$/ }, () => ({ path: 'skia-binding', namespace: 'kc' })); b.onLoad({ filter: /^skia-binding$/, namespace: 'kc' }, () => ({ contents: 'module.exports = globalThis.kcSkiaBinding;' })); },
};
const result = await build({
  stdin: { contents: `globalThis.kcSkia = (b) => { if (b.createCanvas) return b; globalThis.kcSkiaBinding = b; return require('@napi-rs/canvas'); };\nrequire('./packages/native/host/start.cjs');`, resolveDir: root, loader: 'js' },
  bundle: true, platform: 'node', format: 'cjs', target: 'node18', minify: process.argv.includes('--minify'), outfile: out, sourcemap: 'external', legalComments: 'none', metafile: true, logLevel: 'warning',
  alias: { '@kc/client/main': at('packages/client/src/main.ts'), '@kc/core': at('packages/core/src'), '@kc/net': at('packages/net/src') },
  define: { 'import.meta.env.BASE_URL': '"/"', 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'import.meta.env.MODE': '"production"', 'import.meta.env': '{"BASE_URL":"/","DEV":false,"PROD":true}', 'import.meta.url': '"https://kangaroo.app/assets/game.js"' },
  external: ['canvas'], plugins: [skia],
});
console.log(`${path.relative(root, out)}  ${(Object.values(result.metafile.outputs).find((o) => o.entryPoint || o.bytes > 1e6)?.bytes / 1e6).toFixed(1)} MB`);
