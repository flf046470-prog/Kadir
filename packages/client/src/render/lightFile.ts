import type { Collider, LevelDef } from '@kc/core';

/**
 * The light baked for a map (`scripts/bake-light.ts`), as a file: written there, read by `lightVolume.ts`.
 *
 * Two things are in it. A grid of points through the air, each holding how much of the sky reaches it
 * and from which side, and the light the ground and walls round it throw back. And, for each of two
 * suns, how far that sun's light gets before something stops it, laid out as the sun sees the map.
 *
 * The body is what is left when each number has been taken off what its neighbours say it should be,
 * gzipped: most of a map is flat, so most of that is nought.
 */

export const LIGHT_FORMAT = 1;
/** Every sun map is this size, so one texture serves every map a page visits. */
export const SUN_MAP_WIDTH = 1280;
export const SUN_MAP_HEIGHT = 1024;
/** Depth steps a sun map counts in: 15 bits, and one over for "nothing in the way". */
export const SUN_DEPTH_STEPS = 32767;
export const SUNS = ['day', 'sunset'] as const;
export type SunName = (typeof SUNS)[number];

/** Where a sun map lies: `across`, `up` and `along` are unit vectors, along being the way the light travels. */
export interface SunFrame {
  across: [number, number, number];
  up: [number, number, number];
  along: [number, number, number];
  /** The low corner on the three axes, and how far the map reaches from it, in metres. */
  from: [number, number, number];
  size: [number, number, number];
}

export interface LightHeader {
  format: number;
  level: string;
  fingerprint: string;
  /** The first point of the grid, the metres between points, and how many there are, on x, y and z. */
  origin: [number, number, number];
  step: [number, number, number];
  count: [number, number, number];
  suns: Record<SunName, SunFrame>;
}

export interface LightFile {
  header: LightHeader;
  /** RGBA per point, x fastest, then y, then z. Red: sky, as `sqrt(2 × share of the whole sphere)`. Green, blue and alpha: which way it comes from. */
  sky: Uint8Array<ArrayBuffer>;
  /** RGBA per point. Colour: light off the surroundings, `sqrt(light / BOUNCE_RANGE)`. Alpha: from above or from below. */
  bounce: Uint8Array<ArrayBuffer>;
  /** How far each sun's light gets, row by row, in `SUN_DEPTH_STEPS`ths of the frame's depth. */
  suns: Record<SunName, Uint16Array<ArrayBuffer>>;
}

/** The most light the surroundings can throw, against an open sky's 1. */
export const BOUNCE_RANGE = 4;

/** Does this solid stay where it is and stop light? Water lets it through, a fence nearly does, and a raft moves. */
export function stopsLight(c: Collider): boolean {
  if (c.surface.material === 'water') return false;
  return !(c.kind === 'box' && (c.drawAs === 'mover' || c.drawAs === 'cage'));
}

/** Everything about a map that its light depends on. Unlike `levelFingerprint` it counts sizes and turns. */
export function lightFingerprint(level: Pick<LevelDef, 'id' | 'colliders'>): string {
  let hash = 2166136261 >>> 0;
  const mix = (n: number): void => {
    hash ^= Math.round(n * 100) | 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  };
  for (const c of level.colliders) {
    if (!stopsLight(c)) continue;
    mix(c.center.x);
    mix(c.center.y);
    mix(c.center.z);
    if (c.kind === 'box') [c.half.x, c.half.y, c.half.z, c.yaw].forEach(mix);
    else if (c.kind === 'heightfield') {
      mix(c.minX);
      mix(c.minZ);
      c.heights.forEach(mix);
    } else {
      mix(c.radius);
      if (c.kind === 'cylinder') mix(c.halfHeight);
    }
  }
  return `${level.id}:${(hash >>> 0).toString(36)}`;
}

/** Points of the grid are told from the one before in their row; sun maps from the plane through three neighbours. */
function pointDelta(data: Uint8Array, row: number, undo: boolean): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(data.length);
  const known = undo ? out : data;
  for (let i = 0; i < data.length; i++) {
    const texel = i >> 2;
    const guess = texel % row > 0 ? (known[i - 4] as number) : texel >= row ? (known[i - row * 4] as number) : 0;
    out[i] = (data[i] as number) + (undo ? guess : -guess);
  }
  return out;
}

function planeGuess(d: Uint16Array, i: number): number {
  const x = i % SUN_MAP_WIDTH;
  if (i < SUN_MAP_WIDTH) return x > 0 ? (d[i - 1] as number) : 0;
  const above = d[i - SUN_MAP_WIDTH] as number;
  return x > 0 ? (d[i - 1] as number) + above - (d[i - SUN_MAP_WIDTH - 1] as number) : above;
}

/** Whether a sun map counts in coarser steps than its numbers can hold; they are written already divided. */
const DEPTH_GRAIN = 4;

function packDepth(d: Uint16Array): Uint8Array {
  const coarse = Uint16Array.from(d, (v) => Math.round(v / DEPTH_GRAIN));
  const out = new Uint8Array(d.length * 2);
  for (let i = 0; i < d.length; i++) {
    const delta = ((coarse[i] as number) - planeGuess(coarse, i)) & 0xffff;
    // Small steps either way become small numbers, so the high half is nearly all noughts.
    const zigzag = delta & 0x8000 ? ((0xffff - delta) << 1) | 1 : delta << 1;
    out[i] = zigzag & 0xff;
    out[d.length + i] = (zigzag >> 8) & 0xff;
  }
  return out;
}

function unpackDepth(bytes: Uint8Array): Uint16Array<ArrayBuffer> {
  const n = bytes.length / 2;
  const coarse = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const zigzag = (bytes[i] as number) | ((bytes[n + i] as number) << 8);
    const delta = zigzag & 1 ? 0xffff - (zigzag >> 1) : zigzag >> 1;
    coarse[i] = planeGuess(coarse, i) + delta;
  }
  for (let i = 0; i < n; i++) coarse[i] = (coarse[i] as number) * DEPTH_GRAIN;
  return coarse;
}

async function through(bytes: Uint8Array<ArrayBuffer>, stream: GenericTransformStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function writeLight(file: LightFile): Promise<Uint8Array<ArrayBuffer>> {
  const head = new TextEncoder().encode(JSON.stringify(file.header));
  const parts = [
    new Uint8Array(new Uint32Array([head.length]).buffer),
    head,
    pointDelta(file.sky, file.header.count[0], false),
    pointDelta(file.bounce, file.header.count[0], false),
    ...SUNS.map((s) => packDepth(file.suns[s])),
  ];
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return through(all, new CompressionStream('gzip'));
}

export async function readLight(packed: Uint8Array<ArrayBuffer>): Promise<LightFile> {
  const all = await through(packed, new DecompressionStream('gzip'));
  const length = new DataView(all.buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + length))) as LightHeader;
  if (header.format !== LIGHT_FORMAT) throw new Error(`light file is format ${header.format}, this build reads ${LIGHT_FORMAT}`);
  let at = 4 + length;
  const take = (n: number): Uint8Array => {
    if (at + n > all.length) throw new Error('light file is cut short');
    at += n;
    return all.subarray(at - n, at);
  };
  const grid = header.count[0] * header.count[1] * header.count[2] * 4;
  const texels = SUN_MAP_WIDTH * SUN_MAP_HEIGHT * 2;
  return {
    header,
    sky: pointDelta(take(grid), header.count[0], true),
    bounce: pointDelta(take(grid), header.count[0], true),
    suns: { day: unpackDepth(take(texels)), sunset: unpackDepth(take(texels)) },
  };
}
