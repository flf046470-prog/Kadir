import * as THREE from 'three';

import { heightToNormal, worley } from './noise.js';

/**
 * Boxing gloves: a padded fist with a tucked thumb, a laced cuff, seams and grained leather.
 *
 * They were a red ball with a smaller ball on it and a white drum behind. In first person a glove
 * fills a quarter of the screen and in Boxing it is what everybody is looking at, so it is modelled
 * the way it is stuffed: pads that run into one another (`distance`, a smooth union of a few
 * ellipsoids), with the creases between them left where two pads meet. The surface is found by
 * walking in from outside along each direction of a sphere, which gives a clean closed skin with
 * even quads and a natural map for the leather.
 *
 * The frame is the hand's: +Z out of the knuckles, +Y out of the back of the hand, the palm at the
 * origin; modelled as a right hand (thumb on +X) and mirrored for the left.
 */

const SEGMENTS = 40;
const RINGS = 26;
/** Where the skin is walked in to: inside the thickest part of the fist. */
const CORE = new THREE.Vector3(0, 0.004, 0.035);

function smoothMin(a: number, b: number, k: number): number {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** An ellipsoid's distance, near enough for surfaces this round. */
function ellipsoid(x: number, y: number, z: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): number {
  const px = (x - cx) / rx;
  const py = (y - cy) / ry;
  const pz = (z - cz) / rz;
  const l = Math.hypot(px, py, pz);
  return ((l - 1) * l) / Math.max(1e-6, Math.hypot(px / rx, py / ry, pz / rz));
}

function capsule(x: number, y: number, z: number, a: readonly number[], b: readonly number[], r: number): number {
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  const dz = b[2]! - a[2]!;
  const t = Math.min(1, Math.max(0, ((x - a[0]!) * dx + (y - a[1]!) * dy + (z - a[2]!) * dz) / (dx * dx + dy * dy + dz * dz)));
  return Math.hypot(x - a[0]! - dx * t, y - a[1]! - dy * t, z - a[2]! - dz * t) - r;
}

/** How far a point is from the skin of a right glove, in metres; negative inside. */
export function gloveDistance(x: number, y: number, z: number): number {
  // The big pad over the back of the hand and the knuckles, then the roll the fingers curl into.
  let d = ellipsoid(x, y, z, 0, 0.02, 0.055, 0.083, 0.062, 0.092);
  d = smoothMin(d, ellipsoid(x, y, z, -0.003, -0.022, 0.092, 0.076, 0.052, 0.056), 0.03);
  // The heel of the palm, and the wrist it narrows to.
  d = smoothMin(d, ellipsoid(x, y, z, 0, -0.022, -0.01, 0.062, 0.042, 0.056), 0.035);
  d = smoothMin(d, capsule(x, y, z, [0, 0.002, -0.09], [0, 0.004, 0], 0.05), 0.04);
  // The fold across the palm, where the finger roll meets the heel.
  d = Math.max(d, -capsule(x, y, z, [-0.09, -0.083, 0.036], [0.07, -0.083, 0.036], 0.026));
  // The thumb last and barely blended, so a crease runs all the way round it.
  return smoothMin(d, capsule(x, y, z, [0.066, -0.006, -0.012], [0.082, -0.022, 0.07], 0.031), 0.012);
}

/** The skin, as a grid of quads over a sphere of directions. `left` mirrors it. */
export function gloveGeometry(left: boolean, scale = 1): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const mirror = left ? -1 : 1;
  const e = 0.0015;
  for (let j = 0; j <= RINGS; j++) {
    const polar = (j / RINGS) * Math.PI;
    for (let i = 0; i <= SEGMENTS; i++) {
      const around = (i / SEGMENTS) * Math.PI * 2;
      const dx = Math.sin(polar) * Math.cos(around);
      const dy = Math.sin(polar) * Math.sin(around);
      const dz = Math.cos(polar);
      // From outside in: the first skin met is the one seen, even where the thumb stands off.
      let r = 0.2;
      for (let step = 0; step < 48; step++) {
        const d = gloveDistance(CORE.x + dx * r, CORE.y + dy * r, CORE.z + dz * r);
        if (d < 2e-4) break;
        r -= d * 0.7;
      }
      const x = CORE.x + dx * r;
      const y = CORE.y + dy * r;
      const z = CORE.z + dz * r;
      const n = new THREE.Vector3(
        gloveDistance(x + e, y, z) - gloveDistance(x - e, y, z),
        gloveDistance(x, y + e, z) - gloveDistance(x, y - e, z),
        gloveDistance(x, y, z + e) - gloveDistance(x, y, z - e),
      ).normalize();
      positions.push(x * mirror * scale, y * scale, z * scale);
      normals.push(n.x * mirror, n.y, n.z);
      uvs.push(i / SEGMENTS, j / RINGS);
    }
  }
  const row = SEGMENTS + 1;
  for (let j = 0; j < RINGS; j++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const a = j * row + i;
      const quad = [a, a + row, a + 1, a + 1, a + row, a + row + 1];
      // Mirroring turns every face inside out; turn it back.
      if (left) quad.reverse();
      index.push(...quad);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

/** The cuff: a rolled edge, a tapering sleeve and a strap round the wrist. Along +Z, like the hand. */
export function cuffGeometry(scale = 1): THREE.BufferGeometry {
  const profile = [
    [0.036, -0.165], [0.05, -0.172], [0.058, -0.168], [0.0605, -0.16], [0.058, -0.151],
    [0.0555, -0.146], [0.054, -0.118], [0.0555, -0.115], [0.0575, -0.112], [0.0575, -0.084], [0.0555, -0.081], [0.052, -0.074], [0.047, -0.06],
  ].map(([r, z]) => new THREE.Vector2(r! * scale, z! * scale));
  return new THREE.LatheGeometry(profile, 28).rotateX(Math.PI / 2);
}

/** Laces: short bars crossing the inside of the wrist, as one geometry. */
export function laceGeometry(scale = 1): THREE.BufferGeometry {
  const at = (x: number, z: number): THREE.Vector3 => {
    // On the palm side of the cuff, just proud of it.
    const r = 0.0585;
    return new THREE.Vector3(x, -Math.sqrt(r * r - x * x), z).multiplyScalar(scale);
  };
  const zigzag: THREE.Vector3[] = [];
  for (let i = 0; i < 7; i++) zigzag.push(at(i % 2 === 0 ? -0.017 : 0.017, -0.145 + i * 0.013));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(zigzag, false, 'catmullrom', 0.2), 42, 0.0028 * scale, 5);
}

const LEATHER_WIDTH = 512;
let leather: { map: THREE.DataTexture; normalMap: THREE.DataTexture } | null = null;

/**
 * Leather over the glove's own map: fine pebbled grain, a welt along each side where the palm is
 * sewn to the back, and the stitches beside it. Built once for every glove in the game.
 */
export function leatherTextures(): { map: THREE.DataTexture; normalMap: THREE.DataTexture } {
  if (leather) return leather;
  const size = LEATHER_WIDTH;
  const height = new Float32Array(size * size);
  const colour = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grain = Math.min(1, worley(u, v, 64, 11) * 1.6);
      // The side seams run fore and aft at u = 0 (the thumb's side) and u = 0.5.
      const side = Math.min(Math.abs(u - 0.5), u, 1 - u);
      const welt = Math.exp(-((side / 0.0055) ** 2));
      const stitch = Math.abs(side - 0.014) < 0.0022 && (v * 90) % 1 < 0.6 ? 1 : 0;
      height[y * size + x] = grain * 0.35 + welt * 1.6 + stitch * 0.8;
      // Dirt lies in the grain and beside the welt; the stitches are pale thread.
      const wear = 0.86 + grain * 0.14 - Math.exp(-(((side - 0.008) / 0.004) ** 2)) * 0.28;
      const i = (y * size + x) * 4;
      const shade = Math.round(255 * Math.min(1, wear));
      colour[i] = stitch ? 250 : shade;
      colour[i + 1] = stitch ? 235 : shade;
      colour[i + 2] = stitch ? 215 : shade;
      colour[i + 3] = 255;
    }
  }
  const make = (data: Uint8Array): THREE.DataTexture => {
    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    return texture;
  };
  const map = make(colour);
  map.colorSpace = THREE.SRGBColorSpace;
  leather = { map, normalMap: make(new Uint8Array(heightToNormal(height, size, 1.4))) };
  return leather;
}
