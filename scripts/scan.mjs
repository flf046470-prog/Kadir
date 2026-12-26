#!/usr/bin/env node
/**
 * A photograph as a texture the graphics chip reads squeezed (KTX2, Basis Universal); see
 * `packages/client/src/render/scan.ts`.
 *
 *   node scripts/scan.mjs <picture> <out.ktx2> --kind color|normal|data [--size 1024] [--flip]
 *                         [--quality 1-255] [--uastc] [--mean r,g,b] [--mean-strength 0-1]
 *
 * --kind     color: sRGB (albedo). normal: tangent-space, OpenGL (`nor_gl`). data: occlusion, roughness
 *            and metalness in red, green and blue, which is how Poly Haven packs its `arm` files.
 * --flip     for the world's triplanar surfaces; leave it off for a model with its own UVs.
 * --uastc    four times the file and half as much again in memory, for something held up to the eyes.
 * --mean     move the picture's average colour (0-255 each) onto a map's palette, keeping its detail.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';

const args = process.argv.slice(2);
const files = [];
const flags = {};
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('--')) files.push(args[i]);
  else if (['--flip', '--uastc'].includes(args[i])) flags[args[i].slice(2)] = true;
  else flags[args[i].slice(2)] = args[++i];
}
const [source, out] = files;
const { kind } = flags;
if (!source || !out || !['color', 'normal', 'data'].includes(kind)) {
  console.error('usage: node scripts/scan.mjs <picture> <out.ktx2> --kind color|normal|data [--size 1024] [--flip] [--quality 1-255] [--uastc] [--mean r,g,b]');
  process.exit(1);
}

let picture = sharp(readFileSync(source)).ensureAlpha();
if (flags.size) picture = picture.resize(Number(flags.size), Number(flags.size), { fit: 'fill', kernel: 'lanczos3' });
if (flags.flip) picture = picture.flip();
const { data, info } = await picture.raw().toBuffer({ resolveWithObject: true });
if (flags.mean) {
  const want = flags.mean.split(',').map(Number);
  const strength = Number(flags['mean-strength'] ?? 1);
  const pixels = data.length / 4;
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += data[i + k];
  const gain = sum.map((s, k) => 1 + (want[k] / Math.max(1, s / pixels) - 1) * strength);
  for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) data[i + k] = Math.min(255, Math.round(data[i + k] * gain[k]));
}

// The encoder reports every mip level it squeezes.
const say = console.log;
console.log = () => {};
const started = Date.now();
const bytes = await encodeToKTX2(new Uint8Array(1), {
  imageDecoder: async () => ({ data: new Uint8Array(data), width: info.width, height: info.height }),
  generateMipmap: true,
  isKTX2File: true,
  isPerceptual: kind === 'color',
  isSetKTX2SRGBTransferFunc: kind === 'color',
  isNormalMap: kind === 'normal',
  ...(flags.uastc
    ? { isUASTC: true, needSupercompression: true, uastcLDRQualityLevel: 2, enableRDO: true, rdoQualityLevel: 1 }
    : { isUASTC: false, qualityLevel: Number(flags.quality ?? (kind === 'normal' ? 230 : 190)), compressionLevel: 2 }),
});
console.log = say;
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, bytes);
console.log(`${out}  ${info.width}x${info.height} ${flags.uastc ? 'UASTC' : 'ETC1S'}  ${(bytes.length / 1024).toFixed(0)} kB  ${((Date.now() - started) / 1000).toFixed(1)} s`);
