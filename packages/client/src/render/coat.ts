import * as THREE from 'three';

import { CREST } from './hides.js';
import type { Glow, Marks } from './hides.js';
import { fbm, valueNoise } from './noise.js';
import { loadScan } from './scan.js';

/**
 * What a body is covered in: fur, or the crocodile's scales.
 *
 * The sculpts carry a handful of flat colours and nothing else, so a kangaroo was painted plastic,
 * and close to — which is where tag is played — plastic is all it looked like. The kangaroo and its hands
 * wear a picture of their own hair (`pelt`), laid on by the texture coordinates `characters.py` and `paw.py`
 * cut for them. Anything else has none, and its coat is laid on by where a point is on the body *at rest*
 * (the bind pose, before the bones move it), which carries it along with the skin through every stride.
 */
export type Coat = 'fur' | 'scales';

/** How each coat is laid: metres a tile covers, how deep its shading and relief are, and its fuzz. */
const LAY: Readonly<Record<Coat, { tile: number; shade: number; relief: number; fuzz: number; roughness: number }>> = {
  fur: { tile: 0.3, shade: 0.4, relief: 0.0024, fuzz: 0.7, roughness: 0.92 },
  scales: { tile: 0.2, shade: 0.2, relief: 0.0014, fuzz: 0.08, roughness: 0.55 },
};

export const COAT_SIZE = 256;

/** One tile of a coat as a height, 0..1, wrapping at its edges. V runs the way the hair lies. */
export function coatHeight(coat: Coat, u: number, v: number): number {
  switch (coat) {
    case 'fur': {
      // Strands, fine across and short along, in tufts: each tuft leans its own way and ends in a
      // point of its own, and that is the difference between fur and wood grain.
      const tuft = fbm(u, v, { octaves: 2, frequency: 9, lacunarity: 2, gain: 0.5 }, 3);
      const x = u + (tuft - 0.5) * 0.02;
      const y = v + tuft * 0.12;
      const strand = lattice(x, y, 150, 14, 1) * 0.5 + lattice(x, y, 74, 9, 2) * 0.5;
      return strand * 0.8 + tuft * 0.2;
    }
    case 'scales':
      return overlapping(u, v, 14, 0.62);
  }
}

/** Value noise with its own number of cells each way, so it can be long and thin and still wrap. */
function lattice(u: number, v: number, across: number, along: number, seed: number): number {
  const x = u * across;
  const y = v * along;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const cell = (cx: number, cy: number): number => valueNoise(((cx % across) + across) % across, ((cy % along) + along) % along, 4096, seed);
  const ease = (t: number): number => t * t * (3 - 2 * t);
  const fx = ease(x - x0);
  const fy = ease(y - y0);
  const near = cell(x0, y0) + (cell(x0 + 1, y0) - cell(x0, y0)) * fx;
  const far = cell(x0, y0 + 1) + (cell(x0 + 1, y0 + 1) - cell(x0, y0 + 1)) * fx;
  return near + (far - near) * fy;
}

/** Rows (an even number, or the tile's edge misses by half a plate) of rounded plates, each row half a plate along from the last and lying over the next. */
function overlapping(u: number, v: number, rows: number, length: number): number {
  let top = 0;
  const y = v * rows;
  for (let k = 0; k < 2; k++) {
    const row = Math.floor(y) - k;
    const x = u * rows + ((((row % 2) + 2) % 2) === 0 ? 0 : 0.5);
    const across = (x - Math.floor(x) - 0.5) * 2;
    const down = (y - row) / (1 + length * 0.55);
    // Inside a plate: a rounded tip at the bottom, straight sides above it.
    const tip = down > 0.5 ? Math.hypot(across, (down - 0.5) * 2) : Math.abs(across);
    if (tip < 1) top = Math.max(top, k === 0 ? 0.35 + 0.3 * down * (1 - tip * tip * 0.5) : 0.5 + 0.5 * down * Math.sqrt(1 - tip * tip * 0.8));
  }
  return top;
}

const textures = new Map<Coat, THREE.DataTexture>();

/** A coat's tile, built once and shared by every animal that wears it. */
export function coatTexture(coat: Coat): THREE.DataTexture {
  const hit = textures.get(coat);
  if (hit) return hit;
  const data = new Uint8Array(COAT_SIZE * COAT_SIZE * 4);
  for (let y = 0; y < COAT_SIZE; y++) {
    for (let x = 0; x < COAT_SIZE; x++) {
      const h = Math.round(THREE.MathUtils.clamp(coatHeight(coat, x / COAT_SIZE, y / COAT_SIZE), 0, 1) * 255);
      data.fill(h, (y * COAT_SIZE + x) * 4, (y * COAT_SIZE + x) * 4 + 3);
      data[(y * COAT_SIZE + x) * 4 + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, COAT_SIZE, COAT_SIZE, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  textures.set(coat, texture);
  return texture;
}

export interface CoatOptions {
  limb?: boolean;
  /** Bands across the body, darkest along the back: metres from one to the next, and their colour. */
  stripe?: { every: number; colour: THREE.Color } | undefined;
  /** The geometry says a point's own: `aHide` is hair in metres, bareness and how striped it is. */
  hide?: boolean;
  /** Marks too fine to paint point by point, drawn on the skin itself. */
  marks?: Marks | undefined;
  /** Light moving in the coat, on its own clock (`COAT_TIME`). */
  glow?: Glow | undefined;
  /** 0..1: how much of the coat is metal. */
  metal?: number;
  /** Hair standing off the skin: the same surface drawn `SHELLS` times, each further out and thinner. */
  shell?: boolean;
  /** A picture of this body's own hair, grey, on its texture coordinates (`tools/blender/pelt.py`). */
  pelt?: string | undefined;
}

/** The middle of a pelt's picture is 0.6; this brings what it covers back to the coat's own colour. */
const PELT_GAIN = 1.35;

/** Seconds, one clock for every coat with light in it. `GameClient` moves it. */
export const COAT_TIME = { value: 0 };

const GLOW_NOISE = /* glsl */ `
  uniform float uCoatTime;
  float glowHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
  float glowNoise( vec3 p ) {
    vec3 i = floor( p ); vec3 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( mix( glowHash( i ), glowHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( glowHash( i + vec3( 0, 1, 0 ) ), glowHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
      mix( mix( glowHash( i + vec3( 0, 0, 1 ) ), glowHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( glowHash( i + vec3( 0, 1, 1 ) ), glowHash( i + 1.0 ), f.x ), f.y ), f.z );
  }`;

/**
 * Where a coat's own pattern lies, `MARKED` of the way: 0 on the belly. The painter colours points of the
 * sculpt, which are centimetres apart, and a spot three centimetres across came out as a shard.
 */
const MARKS: Readonly<Record<Marks, string>> = {
  // White spots, one to a cell of a grid in space, some large and some not there.
  quoll: /* glsl */ `
  {
    vec3 g = vCoatPos * vec3( 11.0, 10.0, 11.0 );
    vec3 cell = floor( g );
    float spot = 0.0;
    for ( int i = 0; i < 8; i ++ ) {
      vec3 c = cell + vec3( float( i & 1 ), float( ( i >> 1 ) & 1 ), float( i >> 2 ) ) - step( fract( g ), vec3( 0.5 ) );
      vec3 h = fract( sin( vec3( dot( c, vec3( 127.1, 311.7, 74.7 ) ), dot( c, vec3( 269.5, 183.3, 246.1 ) ), dot( c, vec3( 113.5, 271.9, 124.6 ) ) ) ) * 43758.5453 );
      float r = 0.16 + 0.24 * fract( h.x * 7.0 + h.y );
      spot = max( spot, smoothstep( r + 0.05, r - 0.04, length( g - c - 0.3 - h * 0.4 ) + ( coatHeight - 0.55 ) * 0.12 ) );
    }
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.9, 0.85, 0.77 ) * ( 0.55 + coatHeight * 0.65 ), spot * MARKED * smoothstep( 1.62, 1.35, vCoatPos.y ) );
  }`,
  // Cream bars over the back, closing up towards a black rump.
  numbat: /* glsl */ `
  {
    float down = vCoatPos.y - vCoatPos.z * 0.45;
    float back = MARKED * smoothstep( 1.36, 1.2, down ) * smoothstep( 0.42, 0.6, vCoatPos.y );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.012, 0.007, 0.006 ), back * smoothstep( 1.22, 0.9, down ) * 0.93 );
    float bar = sin( down * 62.0 + sin( vCoatPos.x * 13.0 ) * 0.5 + ( coatHeight - 0.5 ) * 0.7 );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.86, 0.76, 0.6 ) * ( 0.55 + coatHeight * 0.65 ), back * smoothstep( 0.62, 0.78, bar ) );
  }`,
  // Coloured tubes: hoops round the limbs and tail, two lines down the back, and a mask.
  neon: /* glsl */ `
  {
    vec3 q = vCoatPos;
    float trunk = smoothstep( 0.55, 0.62, q.y ) * smoothstep( 1.36, 1.3, q.y );
    float w = max( fwidth( q.y ), 0.0015 );
    float spine = abs( abs( q.x ) - 0.07 - 0.02 * sin( q.y * 15.0 ) );
    float rib = abs( fract( ( q.y + q.z * 0.55 ) * 6.5 ) - 0.5 ) / 6.5;
    vec3 tube = vec3( 0.02, 0.9, 0.58 ) * smoothstep( 0.0085 + w, 0.0085 - w, spine ) * smoothstep( 0.1, -0.25, normalize( vCoatNormal ).z ) * trunk;
    tube += vec3( 1.0, 0.05, 0.4 ) * smoothstep( 0.0075 + w, 0.0075 - w, rib ) * smoothstep( 0.09, 0.12, abs( q.x ) ) * trunk;
    float hoop = abs( fract( ( q.y - q.z * 0.7 ) * 8.0 ) - 0.5 ) / 8.0;
    tube += vec3( 0.05, 0.28, 1.0 ) * smoothstep( 0.0085 + w, 0.0085 - w, hoop ) * smoothstep( 0.6, 0.55, q.y );
    float brow = abs( q.y - 1.585 - abs( q.x ) * 0.45 );
    float cheek = abs( q.y - 1.47 + ( q.z - 0.45 ) * 0.22 );
    float face = smoothstep( 1.34, 1.4, q.y ) * smoothstep( 0.2, 0.3, q.z );
    tube += face * ( vec3( 1.0, 0.05, 0.4 ) * smoothstep( 0.0065 + w, 0.0065 - w, brow ) + vec3( 0.02, 0.9, 0.58 ) * smoothstep( 0.0065 + w, 0.0065 - w, cheek ) );
    float lit = clamp( max( max( tube.r, tube.g ), tube.b ), 0.0, 1.0 );
    diffuseColor.rgb = mix( diffuseColor.rgb, tube, lit );
  }`,
  // The skeleton, where it lies: ribs from the spine to a breastbone, a string of vertebrae down the back and
  // tail. The skull is painted (`hides.ts`).
  bones: /* glsl */ `
  {
    vec3 q = vCoatPos;
    vec3 out_ = normalize( vCoatNormal );
    float side = abs( q.x );
    float trunk = smoothstep( 0.72, 0.78, q.y ) * smoothstep( 1.34, 1.28, q.y );
    float turn = ( q.y + q.z * 0.5 ) * 10.0;
    float rib = abs( fract( turn ) - 0.5 );
    float bone = smoothstep( 0.23, 0.17, rib ) * smoothstep( 0.86, 0.94, q.y ) * trunk * smoothstep( 0.02, 0.035, side );
    // Open below the breastbone, as ribs are.
    bone *= 1.0 - smoothstep( 0.2, 0.5, out_.z ) * smoothstep( 0.1, 0.02, side - ( 1.12 - q.y ) * 0.35 ) * step( q.y, 1.12 );
    float front = smoothstep( 0.2, 0.5, out_.z ) * smoothstep( 0.022, 0.016, side ) * smoothstep( 1.08, 1.1, q.y ) * trunk;
    float link = smoothstep( 0.36, 0.28, abs( fract( ( q.y - q.z * 0.8 ) * 15.0 ) - 0.5 ) );
    float spine = smoothstep( 0.3, 0.0, out_.z ) * smoothstep( 0.03 , 0.024, side * ( 1.0 + 0.5 * link ) ) * ( 0.25 + 0.75 * link ) * smoothstep( 1.4, 1.34, q.y );
    float tail = smoothstep( 0.55, 0.5, q.y ) * smoothstep( 0.42, 0.34, abs( fract( ( q.y - q.z * 0.8 ) * 11.0 ) - 0.5 ) );
    float white = clamp( max( max( bone, front ), max( spine, tail ) ), 0.0, 1.0 ) * MARKED;
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.84, 0.79, 0.67 ) * ( 0.72 + coatHeight * 0.4 ), white );
  }`,
  // Broken rings of dark on grey, one to a cell, small and solid towards the head and hands.
  snow: /* glsl */ `
  {
    vec3 g = vCoatPos * vec3( 8.5, 8.0, 8.5 );
    vec3 cell = floor( g );
    float ring = 0.0;
    float inside = 0.0;
    float small = smoothstep( 1.25, 1.42, vCoatPos.y );
    for ( int i = 0; i < 8; i ++ ) {
      vec3 c = cell + vec3( float( i & 1 ), float( ( i >> 1 ) & 1 ), float( i >> 2 ) ) - step( fract( g ), vec3( 0.5 ) );
      vec3 h = fract( sin( vec3( dot( c, vec3( 127.1, 311.7, 74.7 ) ), dot( c, vec3( 269.5, 183.3, 246.1 ) ), dot( c, vec3( 113.5, 271.9, 124.6 ) ) ) ) * 43758.5453 );
      vec3 to = g - c - 0.35 - h * 0.3;
      float d = length( to ) + ( coatHeight - 0.55 ) * 0.1;
      float r = mix( 0.33 + 0.1 * h.x, 0.14, small );
      float gap = 0.55 + 0.45 * sin( atan( to.y, to.x + to.z ) * 3.0 + h.y * 6.28 );
      ring = max( ring, smoothstep( 0.1, 0.05, abs( d - r ) ) * mix( smoothstep( 0.1, 0.35, gap ), 1.0, small ) );
      inside = max( inside, smoothstep( r, r - 0.08, d ) );
    }
    float back = MARKED * smoothstep( 0.75, 0.1, normalize( vCoatNormal ).z ) * smoothstep( 1.62, 1.5, vCoatPos.y );
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.74, 0.72, 0.7 ), inside * back * 0.6 );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.022, 0.022, 0.026 ) * ( 0.6 + coatHeight ), ring * back * 0.88 );
  }`,
};

/** Curtains climbing the body; rock with fire in its cracks; cloud and stars that twinkle. */
const GLOW: Readonly<Record<Glow, string>> = {
  aurora: /* glsl */ `
  {
    vec3 q = vCoatPos;
    float fold = glowNoise( vec3( q.x * 3.0, q.y * 1.2 - uCoatTime * 0.16, q.z * 3.0 ) );
    float curtain = pow( 0.5 + 0.5 * sin( q.z * 9.0 + q.x * 6.0 + fold * 7.0 + uCoatTime * 0.5 ), 3.0 );
    float reach = 0.35 + 0.65 * glowNoise( vec3( q.z * 5.0 + uCoatTime * 0.25, q.y * 2.0, 3.0 ) );
    vec3 sky = mix( vec3( 0.05, 0.95, 0.55 ), vec3( 0.12, 0.45, 1.0 ), smoothstep( 0.5, 1.1, q.y + fold * 0.3 ) );
    sky = mix( sky, vec3( 0.75, 0.2, 0.95 ), smoothstep( 1.1, 1.65, q.y + fold * 0.25 ) );
    totalEmissiveRadiance += sky * curtain * reach * ( 0.45 + 0.75 * coatHeight );
  }`,
  magma: /* glsl */ `
  {
    vec3 q = vCoatPos * 9.0;
    float warp = glowNoise( q * 0.6 );
    float vein = 1.0 - abs( glowNoise( q + warp * 2.0 ) - 0.5 ) * 2.0;
    vein = max( pow( vein, 12.0 ), 0.7 * pow( 1.0 - abs( glowNoise( q * 2.1 + 7.0 ) - 0.5 ) * 2.0, 16.0 ) );
    float beat = 0.65 + 0.35 * sin( uCoatTime * 1.7 + glowNoise( vCoatPos * 2.0 ) * 8.0 );
    float heat = vein * beat;
    totalEmissiveRadiance += mix( vec3( 1.0, 0.13, 0.01 ), vec3( 1.0, 0.72, 0.22 ), heat * heat ) * heat * 1.9;
  }`,
  nebula: /* glsl */ `
  {
    vec3 q = vCoatPos * 3.2 + vec3( 0.0, uCoatTime * 0.05, uCoatTime * 0.03 );
    float cloud = glowNoise( q ) * 0.6 + glowNoise( q * 2.3 + 4.0 ) * 0.4;
    float dust = glowNoise( q * 1.4 + 11.0 );
    vec3 gas = mix( vec3( 0.1, 0.16, 0.85 ), vec3( 0.95, 0.16, 0.62 ), smoothstep( 0.35, 0.7, dust ) );
    totalEmissiveRadiance += gas * smoothstep( 0.42, 0.8, cloud ) * 0.75;
    vec3 grid = vCoatPos * 42.0;
    float star = step( 0.965, glowHash( floor( grid ) ) ) * smoothstep( 0.42, 0.08, length( fract( grid ) - 0.5 ) );
    totalEmissiveRadiance += vec3( 0.85, 0.92, 1.0 ) * star * ( 1.2 + 1.1 * sin( uCoatTime * 3.0 + glowHash( floor( grid ) + 5.0 ) * 40.0 ) );
  }`,
  // Black, broken and mended with gold, a light going along the mends; and a medal on the breast.
  founder: /* glsl */ `
  {
    vec3 gold = vec3( 1.0, 0.62, 0.16 );
    vec3 q = vCoatPos * 6.5;
    float warp = glowNoise( q * 0.7 );
    float mend = pow( 1.0 - abs( glowNoise( q + warp * 2.4 ) - 0.5 ) * 2.0, 26.0 );
    float passing = pow( 0.5 + 0.5 * sin( vCoatPos.y * 4.0 + vCoatPos.z * 3.0 - uCoatTime * 1.4 ), 18.0 );
    vec2 at = ( vCoatPos.xy - vec2( 0.0, CREST_Y ) ) / CREST_R;
    float far = length( at );
    float front = step( 0.05, vCoatPos.z ) * smoothstep( 0.0, 0.2, vCoatNormal.z );
    mend *= 1.0 - front * smoothstep( 1.5, 1.1, far );
    totalEmissiveRadiance += gold * mend * ( 0.45 + 1.8 * passing );
    if ( front > 0.0 && far < 1.45 ) {
      float turn = atan( at.y, at.x );
      float rays = step( far, 1.12 + 0.2 * pow( 0.5 + 0.5 * cos( turn * 16.0 ), 2.0 ) );
      float rim = smoothstep( 0.1, 0.05, abs( far - 0.94 ) );
      float star = crestStar( at, 0.72, 0.45 );
      float facet = 0.55 + 0.45 * step( 0.0, sin( ( turn - 1.5708 ) * 5.0 ) );
      float raised = max( rim, smoothstep( 0.02, -0.02, star ) * facet );
      float field = step( far, 0.9 );
      vec3 plate = mix( vec3( 0.72, 0.42, 0.08 ), vec3( 0.02, 0.05, 0.16 ), field );
      plate = mix( plate, vec3( 1.0, 0.74, 0.26 ), raised );
      float on = rays * front;
      diffuseColor.rgb = mix( diffuseColor.rgb, plate, on );
      metalnessFactor = mix( metalnessFactor, 0.55 + 0.35 * raised, on );
      roughnessFactor = mix( roughnessFactor, 0.3, on );
      float glint = pow( 0.5 + 0.5 * sin( at.x * 1.6 + at.y * 1.1 - uCoatTime * 1.6 ), 30.0 );
      totalEmissiveRadiance += on * gold * ( raised * 0.28 + ( 1.0 - field ) * 0.1 + glint * ( 0.25 + raised ) );
    }
  }`.replace('CREST_Y', CREST.y.toFixed(3)).replace('CREST_R', CREST.radius.toFixed(3)),
};

/** A star of five points, as far as it is from here: under 0 is inside. */
const CREST_GLSL = /* glsl */ `
  float crestStar( vec2 p, float r, float waist ) {
    const vec2 k1 = vec2( 0.809016994, -0.587785252 );
    const vec2 k2 = vec2( -k1.x, k1.y );
    p.x = abs( p.x );
    p -= 2.0 * max( dot( k1, p ), 0.0 ) * k1;
    p -= 2.0 * max( dot( k2, p ), 0.0 ) * k2;
    p.x = abs( p.x );
    p.y -= r;
    vec2 ba = waist * vec2( -k1.y, k1.x ) - vec2( 0.0, 1.0 );
    float h = clamp( dot( p, ba ) / dot( ba, ba ), 0.0, r );
    return length( p - ba * h ) * sign( p.y * ba.x - p.x * ba.y );
  }`;

/** Layers of hair, and hairs to the metre: about one to five millimetres, a tuft and not a strand. */
export const SHELLS = 14;
const HAIRS = 430;

/**
 * Put a coat on a standard material. `coatPos` and `coatNormal` are the bind pose's, so it moves with
 * the skin; relief comes from the height's own screen derivatives, which needs no tangents. A `limb`
 * is modelled along Z, and its hair lies along it rather than down it.
 */
export function wearCoat(material: THREE.MeshStandardMaterial, coat: Coat, { limb = false, stripe, marks, hide = false, shell = false, glow, metal = 0, pelt }: CoatOptions = {}): void {
  const lay = LAY[coat];
  material.metalness = metal;
  material.roughness = metal > 0 ? 0.42 : lay.roughness;
  // The tile stands in until the picture is here, and for good if it never comes.
  const picture = { value: coatTexture(coat) as THREE.Texture };
  const repeat = { value: 9 };
  if (pelt) {
    void loadScan(pelt, 'data', { repeat: false }).then((loaded) => {
      if (loaded) [picture.value, repeat.value] = [loaded, 1];
    });
  }
  material.onBeforeCompile = (shader) => {
    if (pelt) Object.assign(shader.uniforms, { uPelt: picture, uPeltRepeat: repeat });
    Object.assign(shader.uniforms, {
      uCoat: { value: coatTexture(coat) },
      uCoatLay: { value: new THREE.Vector4(1 / lay.tile, lay.shade, lay.relief, lay.fuzz) },
    });
    if (glow) shader.uniforms.uCoatTime = COAT_TIME;
    if (stripe) {
      shader.uniforms.uStripe = { value: new THREE.Vector4(...stripe.colour.toArray(), (Math.PI * 2) / stripe.every) };
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vCoatPos;\nvarying vec3 vCoatNormal;${hide ? '\nattribute vec3 aHide;\nvarying vec3 vHide;' : ''}${shell ? '\nattribute float aShell;\nvarying float vShell;' : ''}${pelt ? '\nvarying vec2 vPeltAt;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvCoatPos = ${limb ? 'position.xzy' : 'position'};\nvCoatNormal = ${limb ? 'normal.xzy' : 'normal'};${hide ? '\nvHide = aHide;' : ''}${pelt ? '\nvPeltAt = uv;' : ''}${shell ? SHELL_VERTEX : ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCoatPos;
        varying vec3 vCoatNormal;
        uniform sampler2D uCoat;
        uniform vec4 uCoatLay;
        ${hide ? 'varying vec3 vHide;' : ''}
        ${shell ? 'varying float vShell;\nfloat furHash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }' : ''}
        ${stripe ? 'uniform vec4 uStripe;' : ''}
        ${glow ? GLOW_NOISE : ''}${glow === 'founder' ? CREST_GLSL : ''}
        ${pelt ? 'varying vec2 vPeltAt;\nuniform sampler2D uPelt;\nuniform float uPeltRepeat;\nvec2 coatSlope;' : ''}
        float coatHeight;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
${pelt ? PELT_FRAGMENT : TILE_FRAGMENT(hide)}
          ${stripe ? STRIPE_GLSL.replace('STRIPED', hide ? 'vHide.z' : '1.0') : ''}
          ${marks ? MARKS[marks].replaceAll('MARKED', hide ? 'vHide.z' : '1.0') : ''}
          ${shell ? SHELL_FRAGMENT : ''}
        }`,
      )
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${glow ? GLOW[glow] : ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>${hide ? '\nroughnessFactor = mix( roughnessFactor, mix( 0.36, 0.13, smoothstep( 0.58, 0.63, vCoatPos.z ) ), vHide.y ); // a nose is wet, a paw is not' : ''}`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 sx = dFdx( - vViewPosition );
          vec3 sy = dFdy( - vViewPosition );
          vec3 rx = cross( sy, normal );
          vec3 ry = cross( normal, sx );
          float det = dot( sx, rx );
          ${pelt ? '' : 'vec2 coatSlope = vec2( dFdx( coatHeight ), dFdy( coatHeight ) );'}
          vec3 grad = sign( det ) * ( coatSlope.x * rx + coatSlope.y * ry ) * uCoatLay.z;
          normal = normalize( abs( det ) * normal - grad );
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          // Light caught in the hair along the outline. Taken from the light already falling here, so
          // it is not a glow: in a dark cave there is none.
          float rim = pow( 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ), 3.0 );
          #if defined( PLACE_LIT ) && NUM_DIR_LIGHTS > 0
            // And the sun behind it: each hair on the outline is lit through.
            float behind = max( 0.0, dot( normalize( vViewPosition ), - directionalLights[ 0 ].direction ) );
            outgoingLight += diffuseColor.rgb * directionalLights[ 0 ].color * ( placed ? place.sun * place.clear : 1.0 ) * rim * behind * behind * uCoatLay.w * 0.9${hide ? ' * ( 1.0 - vHide.y )' : ''};
          #endif
          outgoingLight += ( reflectedLight.indirectDiffuse + reflectedLight.directDiffuse * 0.5 ) * rim * uCoatLay.w * ( 0.5 + coatHeight )${hide ? ' * ( 1.0 - vHide.y )' : ''};
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `coat${limb ? '-limb' : ''}${stripe ? '-striped' : ''}${marks ? `-${marks}` : ''}${hide ? '-hide' : ''}${shell ? '-shell' : ''}${glow ? `-${glow}` : ''}${pelt ? '-pelt' : ''}`;
}

/** The tile, where there is no picture to read. */
const TILE_FRAGMENT = (hide: boolean): string => /* glsl */ `
          // Hair lies down the sides and back along the top, so each axis reads the tile its own way.
          vec3 w = pow( abs( normalize( vCoatNormal ) ), vec3( 4.0 ) );
          w /= w.x + w.y + w.z;
          vec3 p = vCoatPos * uCoatLay.x;
          coatHeight = texture2D( uCoat, vec2( p.z, -p.y ) ).r * w.x
            + texture2D( uCoat, vec2( p.x, -p.z ) ).r * w.y
            + texture2D( uCoat, vec2( p.x, -p.y ) ).r * w.z;
          // No animal is one colour all over: broad patches a little darker and lighter.
          float patches = texture2D( uCoat, p.zy * 0.13 + p.xx * 0.07 ).r - 0.5;
          ${hide ? 'coatHeight = mix( coatHeight, 0.55, vHide.y );' : ''}
          diffuseColor.rgb *= 1.0 + ( coatHeight - 0.55 ) * 2.0 * uCoatLay.y + patches * 0.22;`;

/**
 * The picture is how high the hair stands and how much light gets into it, so it is the shade as well as
 * the shape. Between locks a coat is darker and redder: light there has been through other hairs. Read
 * three times, here and one pixel along each way, which gives the slope without the blocks that
 * differences of one reading have.
 */
const PELT_FRAGMENT = /* glsl */ `
          vec2 peltAt = vPeltAt * uPeltRepeat;
          coatHeight = texture2D( uPelt, peltAt ).r;
          coatSlope = vec2( texture2D( uPelt, peltAt + dFdx( peltAt ) ).r, texture2D( uPelt, peltAt + dFdy( peltAt ) ).r ) - coatHeight;
          diffuseColor.rgb *= mix( vec3( 1.0, 0.84, 0.7 ), vec3( 1.0 ), smoothstep( 0.25, 0.8, coatHeight ) ) * coatHeight * ${PELT_GAIN.toFixed(2)};`;

/** Out along the skin's own normal, and laid over: back along the body and down with its weight. */
const SHELL_VERTEX = /* glsl */ `
  vShell = aShell;
  {
    vec3 lie = vec3( 0.0, -0.55, -0.85 );
    lie -= normal * dot( lie, normal );
    transformed += ( normal * aShell * 0.8 + lie * aShell * aShell * 0.75 ) * aHide.x;
  }`;

/**
 * Each hair is a cell of a grid laid on the skin: a height of its own, and thinner the further out.
 * Dark at the root, where no light gets in, and pale at the tip.
 */
const SHELL_FRAGMENT = /* glsl */ `
  if ( vHide.x < 0.0015 ) discard;
  vec3 facing = abs( vCoatNormal );
  vec2 on = facing.x > facing.y && facing.x > facing.z ? vec2( vCoatPos.y * 0.84 - vCoatPos.z * 0.54, vCoatPos.z * 0.84 + vCoatPos.y * 0.54 ) : facing.y > facing.z ? vCoatPos.xz : vCoatPos.xy;
  // Longer the way it lies than it is wide, so it reads as strokes and not as a towel's loops.
  float lock = texture2D( uCoat, on * vec2( 1.6, 0.5 ) ).r - 0.5;
  on = on * vec2( ${HAIRS.toFixed(1)}, ${(HAIRS * 0.24).toFixed(1)} ) + ( texture2D( uCoat, on * 2.3 ).rg - 0.5 ) * 2.2;
  vec2 cell = floor( on );
  float hair = furHash( cell );
  vec2 root = fract( on ) - 0.5 - ( vec2( furHash( cell + 7.1 ), furHash( cell + 3.7 ) ) - 0.5 ) * 0.4;
  float tall = 0.45 + 0.55 * hair;
  float thick = 0.62 * ( 1.0 - vShell / tall );
  // Hairs finer than a pixel: as many of them as cover it, instead of a crawl of dots.
  float blur = clamp( length( fwidth( on ) ) * 0.7, 0.0, 1.0 );
  if ( vShell > tall || length( root ) > mix( thick, 0.75 * step( furHash( cell + floor( vShell * 14.0 ) ), 1.0 - vShell * 1.15 ), blur * blur ) ) discard;
  diffuseColor.rgb *= mix( 0.58, 1.12, smoothstep( 0.0, 0.75, vShell ) ) * ( 1.0 + lock * 0.5 + ( furHash( cell + 1.9 ) - 0.5 ) * 0.3 * ( 1.0 - blur ) );`;

/** Bands that wander, fork and taper to points down the flanks, and leave the underside alone. */
const STRIPE_GLSL = /* glsl */ `
  float wander = texture2D( uCoat, vCoatPos.yx * 0.9 + 0.31 ).r - 0.5;
  float band = sin( vCoatPos.z * uStripe.w + wander * 2.6 + vCoatPos.y * 7.0 * sign( vCoatPos.z ) );
  float flank = smoothstep( -0.75, 0.55, normalize( vCoatNormal ).y );
  float edge = mix( 1.0, 0.45, flank ) + ( coatHeight - 0.5 ) * 0.35;
  diffuseColor.rgb = mix( diffuseColor.rgb, uStripe.rgb, 0.93 * STRIPED * smoothstep( edge - 0.12, edge + 0.12, band ) );`;
