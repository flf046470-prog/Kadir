import * as THREE from 'three';
import { valueNoise2 } from '@kc/core';
import type { PerformanceProfile } from '../platform/Platform.js';
import { ROCK_HEIGHTS, ROCK_HEIGHTS_SIZE } from './rockScans.js';
import { loadScan } from './scan.js';
import { WETNESS, surfaceQualityFor } from './surfaces.js';
import { surfaceTextureData } from './textures.js';

/**
 * What every rock face of a map is made of: which cliff was photographed, how the wall is broken up by
 * it, and the material that draws it.
 *
 * A face carries its own texture coordinates in metres along the wall and up it, so a photograph is
 * read once and not from three sides, and the chip can afford two of them with their relief: the
 * cliff, a few metres to the tile, and the stone it is made of, for the two metres in front of a hand.
 *
 * A wall is broken into stretches at upright joints, and each stretch takes its own part of the
 * photograph. The change falls in the joint, where the rock is cracked right through, so eighty metres
 * of wall never show the same block twice.
 */
export interface RockLook {
  scan: keyof typeof ROCK_HEIGHTS;
  /** Metres one picture of the cliff covers, and one of the stone. */
  tile: number;
  near: number;
  /** The average colour both pictures were graded to, sRGB: what is drawn without them. */
  mean: number;
  /** What lies or grows on the rock: moss, blown sand, snow. Linear colour, how rough it is. */
  cover: readonly [number, number, number];
  coverRough: number;
  /** How much a slope facing up decides where the cover lies, and how much it hides of the relief. */
  cling: number;
  hides: number;
  /** What gathers on floors and at the foot of walls, linear. */
  silt: readonly [number, number, number];
  /** Roughness of the darkest and of the palest rock: a forest cliff is wet in its hollows. */
  rough: readonly [number, number];
  relief: number;
  /** Rock laid down in level beds: they run on across a joint, and only what is along the wall is shifted. */
  layered?: boolean;
  /** How much paler the walls round the map are over everybody's reach, where the sun has bleached them. */
  /** How much brighter than its photograph it is drawn. */
  lift?: number;
  bleached?: readonly [number, number, number];
}

const LOOKS: Record<string, RockLook> = {
  'outback-station': {
    scan: 'outback', tile: 8.5, near: 2.1, mean: 0x8f553a,
    cover: [0.36, 0.14, 0.06], coverRough: 1, cling: 0.6, hides: 0.6,
    silt: [0.33, 0.12, 0.05], rough: [0.9, 1], relief: 1.25, layered: true, bleached: [1.42, 1.3, 1.16],
  },
  'glacier-world': {
    scan: 'glacier', tile: 7.5, near: 1.9, mean: 0x54575c,
    cover: [0.78, 0.82, 0.88], coverRough: 0.88, cling: 0.85, hides: 0.8,
    silt: [0.74, 0.78, 0.84], rough: [0.6, 0.92], relief: 1.4,
  },
};
const FOREST: RockLook = {
  scan: 'jungle', tile: 8, near: 2, mean: 0x58564b,
  cover: [0.05, 0.075, 0.016], coverRough: 1, cling: 0.35, hides: 0.35,
  silt: [0.115, 0.08, 0.048], rough: [0.5, 0.92], relief: 1.25, lift: 1.3,
};

export const rockLook = (levelId: string): RockLook => LOOKS[levelId] ?? FOREST;

/** Average length of a stretch of wall between two joints, metres. */
const STRETCH = 7;
const JOINT_SALT = 0x6a6f696e;
/** How far from a joint the rock is still broken by it. */
const JOINT_REACH = 0.8;

const clamp = (t: number): number => Math.min(1, Math.max(0, t));
export const ease = (t: number): number => {
  const c = clamp(t);
  return c * c * (3 - 2 * c);
};

/** 0..1, always the same for the same three whole numbers. */
export function rockHash(a: number, b: number, c = 0): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function decode(text: string): Uint8Array {
  const raw = atob(text);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/**
 * How a map's rock is broken, as functions of where on a wall a point is and never of which box it
 * belongs to. `axis` says which way the wall runs, `a` is metres along it, `turn` is +1 or -1: which
 * way round the photograph has to lie to read left to right from in front.
 */
export class RockBreaks {
  private readonly heights: Uint8Array;
  /** Average length of a stretch here: far off, beds that stop every seven metres are a paling. */
  private readonly long: number;
  constructor(
    private readonly seed: number,
    readonly look: RockLook,
    /** For the walls round a map, seen all at once and from far off: stretches and joints that differ in size. */
    private readonly uneven = false,
  ) {
    this.heights = decode(ROCK_HEIGHTS[look.scan]);
    this.long = STRETCH * (uneven && look.layered ? 2.3 : 1);
  }

  /** Where joint `k` stands. */
  joint(axis: number, k: number): number {
    return (k + 0.7 * (rockHash(this.seed ^ JOINT_SALT, axis, k) - 0.5)) * this.long;
  }

  /** 1 for a column that stands on a joint. */
  isJoint(axis: number, a: number): 0 | 1 {
    return Math.abs(a - this.joint(axis, Math.round(a / this.long))) < 1e-3 ? 1 : 0;
  }

  /** The stretch a point is in: from its own joint up to the next. */
  stretch(axis: number, a: number): number {
    const k = Math.round(a / this.long);
    return a >= this.joint(axis, k) ? k : k - 1;
  }

  /**
   * Which part of the photograph a stretch takes, metres. Every second bed takes another: a wall three
   * pictures high shows the same block three times over itself, and the step between beds hides the change.
   */
  shift(axis: number, stretch: number, turn: number, bed: number): [number, number] {
    const { tile, layered } = this.look;
    if (layered) return [rockHash(this.seed, axis * 31 + turn, stretch) * tile, 0];
    const part = stretch * 64 + (bed >> 1);
    return [rockHash(this.seed, axis * 31 + turn, part) * tile, rockHash(this.seed ^ 77, axis * 31 + turn, part) * tile];
  }

  /** How large the photograph is laid on a stretch: at one size, its cracks are courses of masonry. */
  scale(axis: number, stretch: number): number {
    if (this.look.layered) return this.uneven ? 1.3 : 1;
    return this.uneven ? 0.95 + 0.75 * rockHash(this.seed ^ 191, axis, stretch) : 1;
  }

  /** How open a joint is, 0 to 1. Most are only a line; every one a black slot, they are a colonnade. */
  opening(axis: number, a: number): number {
    const h = rockHash(this.seed ^ 223, axis, Math.round(a / this.long));
    if (!this.uneven && !this.look.layered) return this.isJoint(axis, a);
    return this.isJoint(axis, a) * (h < (this.look.layered ? 0.75 : 0.45) ? 0.35 * h : 0.55 + 0.45 * h);
  }

  /** The columns a wall from `from` to `to` is built on, both ends included: joints and what is between. */
  columns(axis: number, from: number, to: number, cell: number): number[] {
    const list = [from];
    const worn = Math.min(0.25, (to - from) / 6);
    if (to - from > 1.6) list.push(from + worn);
    for (let k = this.stretch(axis, from); this.joint(axis, k) < to; k++) {
      const [start, end] = [this.joint(axis, k), this.joint(axis, k + 1)];
      const n = Math.max(1, Math.round((end - start) / cell));
      for (let i = 0; i < n; i++) {
        const a = start + ((end - start) * i) / n;
        if (a > (list.at(-1) as number) + cell * 0.35 && a < to - worn - cell * 0.35) list.push(a);
      }
    }
    if (to - from > 1.6) list.push(to - worn);
    list.push(to);
    return list;
  }

  private height(u: number, v: number): number {
    const n = ROCK_HEIGHTS_SIZE;
    const x = (u - Math.floor(u)) * n - 0.5;
    const y = (Math.ceil(v) - v) * n - 0.5;
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const at = (p: number, q: number): number => this.heights[((q + n) % n) * n + ((p + n) % n)] as number;
    const [fx, fy] = [x - i, y - j];
    const row = (q: number): number => at(i, q) * (1 - fx) + at(i + 1, q) * fx;
    return (row(j) * (1 - fy) + row(j + 1) * fy) / 255;
  }

  /** How far back the rock is at a point of a wall, 0 at the face of the wall to 1 at its deepest. */
  depth(axis: number, turn: number, a: number, y: number, bed: number): number {
    const k = this.stretch(axis, a);
    const start = a - this.joint(axis, k);
    const end = this.joint(axis, k + 1) - a;
    const whole = ease(Math.min(start, end) / JOINT_REACH);
    const [du, dv] = this.shift(axis, k, turn, bed);
    const tile = this.look.tile * this.scale(axis, k);
    const face = 0.6 + (this.height((turn * a + du) / tile, (y + dv) / tile) - 0.6) * whole;
    // A bed is worn back by its own amount, and in some stretches by another: a block is missing.
    const all = rockHash(this.seed, bed, 5);
    const back = all + (rockHash(this.seed + axis, bed, k + 1000) - all) * whole * (this.look.layered ? 1 : 0.8);
    const gully = 0.5 + 0.75 * valueNoise2(this.seed ^ JOINT_SALT, a / 8 + axis * 40, y / 24);
    const crack = (1 - whole) * rockHash(this.seed ^ 5, axis, start < end ? k : k + 1);
    return clamp(0.34 * back * back + 0.52 * (1 - face) + 0.3 * gully + 0.45 * crack - 0.17);
  }
}

const NEAR_FADE = [5, 14] as const;

/** One pixel, for a picture that has not come yet. */
function pixel(r: number, g: number, b: number, srgb: boolean): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The rock of one map. Four texture reads and no more: the cliff and its relief, the stone and its
 * relief. `aCover` on the geometry says where moss, sand or snow lies (x), where silt does (y), and how near a joint
 * is (z): 1 in it, 0 at the next corner along.
 *
 * Built with what can be made on the spot, so a face is never missing; each photograph takes its
 * place as it arrives.
 */
export function rockFaceMaterial(levelId: string, profile: PerformanceProfile): THREE.MeshStandardMaterial {
  const look = rockLook(levelId);
  if (!surfaceQualityFor(profile).textures) return new THREE.MeshStandardMaterial({ color: look.mean, vertexColors: true, roughness: 0.9 });

  const mean = new THREE.Color(look.mean);
  const size = 128;
  const made = surfaceTextureData('rock', size);
  const paint = new Uint8Array(size * size * 4);
  const own = [0, 1, 2].map((k) => made.albedo.reduce((s, v, i) => (i % 4 === k ? s + v : s), 0) / (size * size));
  const wanted = [(look.mean >> 16) & 255, (look.mean >> 8) & 255, look.mean & 255];
  for (let i = 0; i < paint.length; i++) paint[i] = i % 4 === 3 ? 255 : Math.min(255, ((made.albedo[i] as number) * (wanted[i % 4] as number)) / (own[i % 4] as number));
  const wrap = (data: Uint8Array): THREE.DataTexture => {
    const texture = new THREE.DataTexture(data, size, size);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
  };
  const map = wrap(paint);
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = wrap(new Uint8Array(made.normal));
  const near = pixel(wanted[0] as number, wanted[1] as number, wanted[2] as number, true);
  const nearNormal = pixel(128, 128, 255, false);

  const material = new THREE.MeshStandardMaterial({ map, normalMap, vertexColors: true, roughness: 1, metalness: 0 });
  material.color.setScalar(look.lift ?? 1);
  material.normalScale.setScalar(look.relief);
  const uniforms = {
    uStone: { value: near as THREE.Texture },
    uStoneNormal: { value: nearNormal as THREE.Texture },
    uStoneScale: { value: look.tile / look.near },
    uStoneMean: { value: mean },
    uCover: { value: new THREE.Vector4(...look.cover, look.coverRough) },
    uSilt: { value: new THREE.Vector3(...look.silt) },
    uCling: { value: new THREE.Vector2(look.cling, look.hides) },
    uRockRough: { value: new THREE.Vector2(...look.rough) },
    uWet: WETNESS,
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aCover;\nvarying vec3 vCover;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCover = aCover;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform sampler2D uStone;
         uniform sampler2D uStoneNormal;
         uniform float uStoneScale;
         uniform vec3 uStoneMean;
         uniform vec4 uCover;
         uniform vec3 uSilt;
         uniform vec2 uCling;
         uniform vec2 uRockRough;
         uniform float uWet;
         varying vec3 vCover;`,
      )
      .replace(
        '#include <map_fragment>',
        `// The stone itself, for as far as its grain can be told apart.
         float stoneNear = 1.0 - smoothstep( ${NEAR_FADE[0].toFixed(1)}, ${NEAR_FADE[1].toFixed(1)}, length( vViewPosition ) );
         vec2 stoneUv = vMapUv * uStoneScale;
         vec3 stoneGrain = texture2D( uStone, stoneUv ).rgb / uStoneMean;
         vec3 rockColor = texture2D( map, vMapUv ).rgb * mix( vec3( 1.0 ), stoneGrain, 0.8 * stoneNear );
         float rockLight = dot( rockColor / uStoneMean, vec3( 0.3333 ) );
         // The joint itself: a crack as wide as the rock beside it lets it be.
         float fissure = smoothstep( 0.84, 0.985, vCover.z + ( 1.0 - rockLight ) * 0.12 );
         diffuseColor.rgb *= rockColor * ( 1.0 - 0.75 * fissure );`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( uRockRough.x, uRockRough.y, clamp( rockLight * 0.8, 0.0, 1.0 ) );')
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 rockBare = normal;
         vec3 rockN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
         vec2 stoneN = ( texture2D( uStoneNormal, stoneUv ).xy * 2.0 - 1.0 ) * 1.1 * stoneNear;
         rockN.xy = rockN.xy * normalScale + stoneN;
         normal = normalize( tbn * rockN );
         {
           // What lies on rock lies where the rock itself is flat enough: every ledge in the
           // photograph catches it, and it stops at the lip of every crack.
           float up = dot( normal, viewMatrix[ 1 ].xyz );
           float grain = ( rockLight - 1.0 ) * 0.14;
           float lies = smoothstep( 0.38, 0.62, vCover.x * ( 1.0 - uCling.x + 2.0 * uCling.x * max( up, 0.0 ) ) + grain );
           float silt = smoothstep( 0.42, 0.66, vCover.y + 0.16 * up - grain );
           float soft = 0.72 + 0.28 * min( rockLight, 1.6 );
           vec3 tint = vColor.rgb;
           diffuseColor.rgb = mix( diffuseColor.rgb, uSilt * tint * mix( 1.0, 0.45 + 0.55 * dot( stoneGrain, vec3( 0.3333 ) ), stoneNear ), silt );
           diffuseColor.rgb = mix( diffuseColor.rgb, uCover.rgb * soft * mix( vec3( 1.0 ), tint, 0.7 ), lies );
           roughnessFactor = mix( mix( roughnessFactor, 0.96, silt ), uCover.a, lies );
           // Earth has a grain of its own and none of the rock's cracks.
           normal = normalize( mix( normal, tbn * vec3( stoneN * 1.4, 1.0 ), silt * 0.92 ) );
           normal = normalize( mix( normal, rockBare, lies * uCling.y ) );
           float wet = uWet * ( 0.45 + 0.55 * clamp( up, 0.0, 1.0 ) );
           diffuseColor.rgb *= 1.0 - 0.34 * wet;
           roughnessFactor *= 1.0 - 0.5 * wet;
         }`,
      )
      // The bottom of a crack is seen by hardly any sky: without this every one of them has a white lip.
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n#if defined( RE_IndirectSpecular )\n  radiance *= smoothstep( 0.12, 0.85, rockLight * min( vColor.g, 1.0 ) );\n#endif');
  };
  material.customProgramCacheKey = () => 'rock-face';

  let gone = false;
  material.addEventListener('dispose', () => {
    gone = true;
    for (const texture of [map, normalMap, near, nearNormal]) texture.dispose();
  });
  const file = (name: string): string => `/textures/rock/${look.scan}_${name}.ktx2`;
  const put = (name: string, kind: 'color' | 'normal', take: (texture: THREE.Texture) => void): void => {
    void loadScan(file(name), kind).then((texture) => {
      if (texture && !gone) take(texture);
    });
  };
  put('far_color', 'color', (t) => (material.map = t));
  put('far_normal', 'normal', (t) => (material.normalMap = t));
  put('near_color', 'color', (t) => (uniforms.uStone.value = t));
  put('near_normal', 'normal', (t) => (uniforms.uStoneNormal.value = t));
  return material;
}
