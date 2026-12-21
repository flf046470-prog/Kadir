import * as THREE from 'three';
import { Rand } from '@kc/core';

/**
 * The leaves a tree's crown is made of, drawn here rather than downloaded.
 *
 * A crown is a few hundred cards, each showing one spray: a twig with two or three dozen leaves on
 * it. The texture holds four different sprays in a 2 × 2 grid, painted leaf by leaf — an outline, a
 * midrib, side veins, and a shadow on whatever it overlaps — so nothing here is anyone else's
 * photograph and there is no file to fetch. The paint is pale and nearly neutral: the green comes
 * from the vertex colours, which is what lets two trees sharing one texture be different greens.
 */

export type TreeSpecies = 'broadleaf' | 'eucalypt';

/** Below this alpha a leaf pixel is not drawn. */
export const LEAF_ALPHA_TEST = 0.42;

interface Leaf {
  /** Stem end and tip, in cell units (0–1, y up from the spray's own stem). */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Half width at the widest, in cell units. */
  width: number;
  /** Sideways bow of the midrib, in cell units: a gum leaf is a sickle. */
  bow: number;
  shade: number;
}

interface Twig {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
}

/** One spray's twigs and leaves. The stem enters at the bottom middle of the cell. */
function spray(species: TreeSpecies, rand: Rand): { twigs: Twig[]; leaves: Leaf[] } {
  const twigs: Twig[] = [];
  const leaves: Leaf[] = [];
  const eucalypt = species === 'eucalypt';
  const shoots = eucalypt ? 6 : 7;
  for (let s = 0; s < shoots; s++) {
    // A fan of shoots off the stem, the middle ones longest.
    const spread = (s / (shoots - 1)) * 2 - 1;
    const angle = spread * (eucalypt ? 0.85 : 1.25) + rand.range(-0.12, 0.12);
    const from = 0.03 + (1 - Math.abs(spread)) * rand.range(0.02, 0.2);
    const reach = (eucalypt ? 0.62 : 0.56) * (1 - Math.abs(spread) * 0.28) * rand.range(0.85, 1.05);
    const x0 = 0.5;
    const y0 = from;
    const x1 = x0 + Math.sin(angle) * reach * 0.72;
    const y1 = Math.min(0.8, y0 + Math.cos(angle) * reach + 0.06);
    twigs.push({ x0, y0, x1, y1, width: 0.006 });
    const pairs = eucalypt ? 5 : 5;
    for (let p = 0; p < pairs; p++) {
      const t = 0.25 + (p / (pairs - 1)) * 0.75;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      const tip = p === pairs - 1;
      for (const side of tip ? [0, -1, 1] : [-1, 1]) {
        const turn = eucalypt ? rand.range(0.25, 0.75) : rand.range(0.7, 1.15);
        const a = angle + side * (tip ? 0.55 : turn) + rand.range(-0.12, 0.12);
        const length = (eucalypt ? rand.range(0.17, 0.25) : rand.range(0.13, 0.19)) * (tip ? 1.05 : 1);
        const lx = Math.min(0.985, Math.max(0.015, px + Math.sin(a) * length));
        const ly = Math.min(0.985, Math.max(0.015, py + Math.cos(a) * length));
        leaves.push({
          x0: px,
          y0: py,
          x1: lx,
          y1: ly,
          width: length * (eucalypt ? 0.085 : 0.27),
          bow: eucalypt ? length * rand.range(-0.16, 0.16) : length * rand.range(-0.05, 0.05),
          shade: rand.range(0.72, 1),
        });
      }
    }
  }
  rand.shuffle(leaves);
  return { twigs, leaves };
}

/** Half the leaf's width at `t` along it, as a share of its widest. A drip tip, not an oval. */
function outline(species: TreeSpecies, t: number): number {
  if (t <= 0 || t >= 1) return 0;
  const s = Math.sin(Math.PI * Math.pow(t, species === 'eucalypt' ? 0.72 : 0.78));
  return Math.pow(s, 0.85);
}

/** The share of a level's pixels a leaf is drawn on at `threshold`. */
export function leafCoverage(data: Uint8Array<ArrayBuffer>, threshold = LEAF_ALPHA_TEST): number {
  let on = 0;
  for (let i = 3; i < data.length; i += 4) if ((data[i] as number) >= threshold * 255) on++;
  return on / (data.length / 4);
}

const painted = new Map<string, Uint8Array<ArrayBuffer>>();

/**
 * The four sprays, RGBA with the colour in sRGB. Kept once painted: it is the same picture for every
 * map with these trees, and a quality change rebuilds the world.
 *
 * The GPU's own mip chain is enough. An alpha-tested card usually empties with distance as its holes
 * are averaged in (the fight cage's fence did), but these sprays are 30–47 % leaf in pieces much
 * larger than a pixel, and measured down to 8 × 8 the averaged levels keep between 0.95 and 1.19 of
 * the full size's cover.
 */
export function leafPixels(species: TreeSpecies, size: number): Uint8Array<ArrayBuffer> {
  const key = `${species}:${size}`;
  const hit = painted.get(key);
  if (hit) return hit;
  const data = new Uint8Array(size * size * 4);
  // Holes carry the leaves' own colour, so filtering at an edge never pulls in black.
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 150;
    data[i + 1] = 154;
    data[i + 2] = 130;
  }
  const cell = size / 2;
  const rand = new Rand(species === 'eucalypt' ? 0x6e1f : 0x51ab);
  for (let c = 0; c < 4; c++) {
    const ox = (c % 2) * cell;
    const oy = Math.floor(c / 2) * cell;
    const { twigs, leaves } = spray(species, rand);
    for (const twig of twigs) paintTwig(data, size, ox, oy, cell, twig);
    for (const leaf of leaves) paintLeaf(data, size, ox, oy, cell, leaf, species);
  }

  painted.set(key, data);
  return data;
}

function paintTwig(data: Uint8Array<ArrayBuffer>, size: number, ox: number, oy: number, cell: number, twig: Twig): void {
  const steps = Math.ceil(cell);
  const r = Math.max(0.9, twig.width * cell);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = (twig.x0 + (twig.x1 - twig.x0) * t) * cell;
    const cy = (twig.y0 + (twig.y1 - twig.y0) * t) * cell;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= cell || y >= cell) continue;
        const i = ((oy + y) * size + ox + x) * 4;
        data[i] = 122;
        data[i + 1] = 104;
        data[i + 2] = 82;
        data[i + 3] = 255;
      }
    }
  }
}

function paintLeaf(data: Uint8Array<ArrayBuffer>, size: number, ox: number, oy: number, cell: number, leaf: Leaf, species: TreeSpecies): void {
  const ax = leaf.x0 * cell;
  const ay = leaf.y0 * cell;
  const dx = (leaf.x1 - leaf.x0) * cell;
  const dy = (leaf.y1 - leaf.y0) * cell;
  const length = Math.hypot(dx, dy);
  if (length < 1) return;
  const ux = dx / length;
  const uy = dy / length;
  const width = leaf.width * cell;
  const bow = leaf.bow * cell;
  const pad = width + Math.abs(bow) + 4;
  const minX = Math.max(0, Math.floor(Math.min(ax, ax + dx) - pad));
  const maxX = Math.min(cell - 1, Math.ceil(Math.max(ax, ax + dx) + pad));
  const minY = Math.max(0, Math.floor(Math.min(ay, ay + dy) - pad));
  const maxY = Math.min(cell - 1, Math.ceil(Math.max(ay, ay + dy) + pad));
  const shadow = Math.max(2, cell * 0.012);
  const profile = Float32Array.from({ length: 257 }, (_, k) => outline(species, k / 256));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const rx = x + 0.5 - ax;
      const ry = y + 0.5 - ay;
      const t = (rx * ux + ry * uy) / length;
      if (t < -0.02 || t > 1.02) continue;
      const v = -rx * uy + ry * ux - bow * 4 * t * (1 - t);
      if (Math.abs(v) > width + shadow) continue;
      const half = (profile[Math.round(Math.min(1, Math.max(0, t)) * 256)] as number) * width;
      const inside = half - Math.abs(v);
      const i = ((oy + y) * size + ox + x) * 4;
      if (inside < 0.5) {
        // The shadow this leaf throws on whatever it lies over: without it a spray is one flat blob.
        if (inside > -shadow && (data[i + 3] as number) > 0) {
          const k = 0.62 + 0.38 * Math.min(1, -inside / shadow);
          data[i] = (data[i] as number) * k;
          data[i + 1] = (data[i + 1] as number) * k;
          data[i + 2] = (data[i + 2] as number) * k;
        }
        if (inside < -0.5) continue;
      }
      const across = half > 0 ? v / half : 0;
      const rib = Math.max(0, 1 - Math.abs(v) / Math.max(1, width * 0.09));
      // Side veins run out from the midrib towards the tip.
      const vein = Math.max(0, Math.sin((t * (species === 'eucalypt' ? 9 : 8) - Math.abs(across) * 0.55) * Math.PI * 2)) ** 6;
      // One half of a leaf faces the light a little more than the other, folded at the rib.
      const light = leaf.shade * (0.86 + (across > 0 ? 0.1 : -0.04) - Math.abs(across) ** 3 * 0.1) + rib * 0.16 + vein * 0.05;
      const cover = Math.min(1, Math.max(0, inside + 0.5));
      const r = Math.min(255, 214 * light + rib * 14);
      const g = Math.min(255, 222 * light + rib * 10);
      const b = Math.min(255, 188 * light);
      data[i] = (data[i] as number) + (r - (data[i] as number)) * cover;
      data[i + 1] = (data[i + 1] as number) + (g - (data[i + 1] as number)) * cover;
      data[i + 2] = (data[i + 2] as number) + (b - (data[i + 2] as number)) * cover;
      data[i + 3] = Math.max(data[i + 3] as number, cover * 255);
    }
  }
}

export function leafTexture(species: TreeSpecies, size: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(leafPixels(species, size), size, size, THREE.RGBAFormat);
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
