import * as THREE from 'three';
import type { SurfaceMaterial } from '@kc/core';
import { loadScan } from './scan.js';
import type { ScanKind } from './scan.js';
import { surfaceTextureData } from './textures.js';

/**
 * The ground: photographs of real ground, two kinds of it on every floor.
 *
 * A headset player's face is half a metre over the ground and their hands are on it, so this is the
 * surface that has to be a photograph from closest. It is also nearly always one plane, seen square on,
 * so one side is read where the rest of the world reads three, and what that frees buys the second
 * ground, a normal map and a finer grain under the hands.
 *
 * A kind of ground is two pictures (`tools/ground/pack.py` makes them): colour with height in alpha,
 * and the normal's x and y with roughness and occlusion. The height is what lets two grounds meet the
 * way they do: leaves lie on the mud and stones stand out of the sand, rather than one fading over the
 * other.
 */
interface Scan {
  /** Metres one tile covers: what the photograph measured, or a little more. */
  metres: number;
  /** Mean colour of the picture, 8-bit sRGB. The stand-in is made in it, so its arrival is not a flash. */
  mean: readonly [number, number, number];
  /** The generated surface shown until the photograph has come, and for good if it never does. */
  standIn: SurfaceMaterial;
}

export const GROUND_SCANS = {
  litter: { metres: 2.3, mean: [78, 67, 46], standIn: 'dirt' },
  mud: { metres: 2.35, mean: [70, 54, 38], standIn: 'dirt' },
  /** Its colour and height alone: moss is soft, and what relief it has is its height's. */
  moss: { metres: 2.6, mean: [70, 82, 36], standIn: 'foliage' },
  beach: { metres: 2, mean: [158, 136, 102], standIn: 'sand' },
  redsoil: { metres: 2.2, mean: [150, 84, 51], standIn: 'redEarth' },
  gravel: { metres: 1.7, mean: [142, 84, 56], standIn: 'redEarth' },
  snow: { metres: 3, mean: [232, 236, 241], standIn: 'snow' },
  crust: { metres: 3.4, mean: [222, 229, 237], standIn: 'snow' },
} as const satisfies Record<string, Scan>;
export type GroundScan = keyof typeof GROUND_SCANS;

/** What one floor is made of: `under` shows where the ground is worn, steep or `share` says so. */
export interface GroundRecipe {
  over: GroundScan;
  under: GroundScan;
  /** About how much of the level ground is `under`, 0..1. */
  share: number;
  /**
   * Multiplied into the colour. The photographs are at the ground's own measured brightness; this is how
   * bright a floor has to be under a map's sky and exposure for a player to read what is on it.
   */
  tint: readonly [number, number, number];
  /** About how much of it lies under moss, 0..1; more against trunks and walls. */
  moss?: number;
  /** How wet it is on a dry day, 0..1: water standing in the low places, and mud that shines. */
  damp?: number;
}

type Recipes = Partial<Record<SurfaceMaterial, GroundRecipe>>;
const EVERYWHERE: Recipes = {
  dirt: { over: 'litter', under: 'mud', share: 0.32, tint: [1.62, 1.5, 1.32] },
  sand: { over: 'beach', under: 'mud', share: 0.12, tint: [1.15, 1.15, 1.15] },
  redEarth: { over: 'redsoil', under: 'gravel', share: 0.45, tint: [1.42, 1.4, 1.2] },
  snow: { over: 'snow', under: 'crust', share: 0.5, tint: [1, 1, 1] },
};
/** Maps where a surface is another ground than usual. */
const BY_MAP: Record<string, Recipes> = {
  // Under trees that never let it dry: dark wet earth, moss creeping over it from every trunk.
  'jungle-world': { dirt: { over: 'litter', under: 'mud', share: 0.36, tint: [1.4, 1.34, 1.2], moss: 0.42, damp: 0.5 } },
  // The station yard: the same red country driven over and swept, stony and duller.
  'outback-station': { dirt: { over: 'gravel', under: 'redsoil', share: 0.3, tint: [1.08, 1.18, 1.2] } },
};
/** Maps where snow lies on whatever ice faces up, and how much of it is covered. */
const SNOW_ON_ICE: Record<string, number> = { 'glacier-world': 0.5 };

let map = '';
/** Which map's ground is asked for from now on. Called before a map's materials are made. */
export function layGround(levelId: string): void {
  map = levelId;
}

export function groundRecipe(material: SurfaceMaterial, levelId = map): GroundRecipe | null {
  return BY_MAP[levelId]?.[material] ?? EVERYWHERE[material] ?? null;
}

/** How much of this map's level ice lies under snow; 0 where none does. */
export function snowOnIce(levelId = map): number {
  return SNOW_ON_ICE[levelId] ?? 0;
}

export function groundUrls(scan: GroundScan): { ch: string; nr: string } {
  return { ch: `/textures/ground/${scan}_ch.ktx2`, nr: `/textures/ground/${scan}_nr.ktx2` };
}

/** Which of a scan's two pictures are drawn from: of moss, one. */
export function groundPictures(scan: GroundScan): string[] {
  const { ch, nr } = groundUrls(scan);
  return scan === 'moss' ? [ch] : [ch, nr];
}

/** The two pictures of a scan as uniforms: every material holds these same objects, so one swap is seen by all. */
interface Layer {
  ch: { value: THREE.Texture };
  nr: { value: THREE.Texture };
}

type Fetch = (url: string, kind: ScanKind, options: { anisotropy: number }) => Promise<THREE.Texture | null>;
let fetchScan: Fetch = loadScan;
const layers = new Map<GroundScan, Layer>();
let arriving: Promise<unknown>[] = [];

/** Replace the fetcher (tests); null puts the real one back. */
export function setGroundLoader(fetch: Fetch | null): void {
  fetchScan = fetch ?? loadScan;
}

export async function groundSettled(): Promise<void> {
  await Promise.all(arriving);
}

/** Drop the stand-ins. The photographs belong to `scan.ts`. */
export function disposeGround(): void {
  for (const { ch, nr } of layers.values()) {
    for (const { value } of [ch, nr]) if (value instanceof THREE.DataTexture) value.dispose();
  }
  layers.clear();
  arriving = [];
}

/** Finer than the photograph would look odd for a second; coarser flashes. */
const STAND_IN_SIZE = 128;

/** The generated surface in the photograph's packing and at its mean colour. */
export function standInPixels(scan: GroundScan, size = STAND_IN_SIZE): { ch: Uint8Array; nr: Uint8Array } {
  const { mean, standIn } = GROUND_SCANS[scan];
  const { albedo, normal, orm } = surfaceTextureData(standIn, size);
  const sum = [0, 0, 0];
  for (let i = 0; i < albedo.length; i += 4) for (let k = 0; k < 3; k++) sum[k] = (sum[k] as number) + (albedo[i + k] as number);
  const gain = mean.map((want, k) => want / Math.max(1, (sum[k] as number) / (size * size)));
  const ch = new Uint8Array(albedo.length);
  const nr = new Uint8Array(albedo.length);
  for (let i = 0; i < albedo.length; i += 4) {
    for (let k = 0; k < 3; k++) ch[i + k] = Math.min(255, Math.round((albedo[i + k] as number) * (gain[k] as number)));
    // Occlusion is the height these are generated from, near enough: deep places are the dark ones.
    ch[i + 3] = orm[i] as number;
    nr[i] = normal[i] as number;
    nr[i + 1] = normal[i + 1] as number;
    nr[i + 2] = orm[i + 1] as number;
    nr[i + 3] = orm[i] as number;
  }
  return { ch, nr };
}

function layer(scan: GroundScan, anisotropy: number): Layer {
  const known = layers.get(scan);
  if (known) return known;
  const pixels = standInPixels(scan);
  const make = (bytes: Uint8Array, srgb: boolean): THREE.DataTexture => {
    const texture = new THREE.DataTexture(bytes, STAND_IN_SIZE, STAND_IN_SIZE, THREE.RGBAFormat);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  };
  const made: Layer = { ch: { value: make(pixels.ch, true) }, nr: { value: make(pixels.nr, false) } };
  layers.set(scan, made);
  const urls = groundUrls(scan);
  arriving.push(
    // Both or neither: a photograph's colour over a generated relief is neither ground.
    Promise.all([fetchScan(urls.ch, 'color', { anisotropy }), scan === 'moss' ? made.nr.value : fetchScan(urls.nr, 'data', { anisotropy })])
      .then(([ch, nr]) => {
        if (!ch || !nr || layers.get(scan) !== made) return;
        made.ch.value.dispose();
        if (nr !== made.nr.value) made.nr.value.dispose();
        made.ch.value = ch;
        made.nr.value = nr;
      })
      .catch(() => undefined),
  );
  return made;
}

/** World-space noise, shared by everything the world is drawn with. */
export const NOISE_GLSL = /* glsl */ `
  float triHash( vec2 p ) {
    p = fract( p * vec2( 123.34, 456.21 ) );
    p += dot( p, p + 45.32 );
    return fract( p.x * p.y );
  }
  float triNoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 k = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( triHash( i ), triHash( i + vec2( 1.0, 0.0 ) ), k.x ),
      mix( triHash( i + vec2( 0.0, 1.0 ) ), triHash( i + vec2( 1.0, 1.0 ) ), k.x ),
      k.y
    );
  }`;

/**
 * The most texture reads one pixel of ground makes, whatever the tier: two grounds of two pictures,
 * moss, and either the grain (near) or the far look (away), never both. Most pixels make three.
 */
export const GROUND_READS = 6;
/** One more within ten metres on a machine at the top tier: how high the ground stands, to see round it. */
export const GROUND_DEEP_READS = 1;

/** Where the grain under the hands is gone, and where the far look begins, metres. */
export const GRAIN_UNTIL = 4;
export const FAR_FROM = 12;

const GROUND_COMMON = /* glsl */ `
  uniform sampler2D uOverCh;
  uniform sampler2D uOverNr;
  uniform sampler2D uUnderCh;
  uniform sampler2D uUnderNr;
  uniform sampler2D uMossCh;
  uniform vec3 uMoss; // tiles to the metre, how much of the ground, and how damp the ground is
  uniform vec2 uGroundScale;
  uniform float uGroundDeep; // how thick the layer of leaves is, in metres; 0 for flat
  uniform float uGroundShare;
  uniform vec3 uGroundTint;
  uniform vec3 uGroundMean;
  uniform float uWet;
  varying vec3 vTriWorld;
  varying vec3 vTriNormal;
  float triWet() { return uWet * smoothstep( 0.2, 0.8, vTriNormal.y ); }
  ${NOISE_GLSL}

  // How much of a pixel is the ground underneath, 0..1. Whatever stands higher is what shows, so the
  // edge between two grounds runs round leaves and stones.
  float groundWeight( float want, float over, float under ) {
    return smoothstep( -0.14, 0.14, want - 0.5 + ( under - over ) * 0.42 );
  }

  // Set where the colour is worked out, read by roughness, relief and occlusion further down.
  float gRough = 1.0;
  float gOcclusion = 1.0;
  vec3 gNormal = vec3( 0.0, 1.0, 0.0 );
`;

/**
 * Every read is given its slopes: they are taken in branches, and off a side that changes between two
 * neighbouring pixels at a corner, where the chip would take the jump for a slope.
 */
const GROUND_COLOUR = /* glsl */ `
  {
    vec3 n = normalize( vTriNormal );
    vec3 side = abs( n );
    vec3 slopeX = dFdx( vTriWorld );
    vec3 slopeY = dFdy( vTriWorld );
    vec2 at, atX, atY;
    if ( side.y >= side.x && side.y >= side.z ) { at = vTriWorld.xz; atX = slopeX.xz; atY = slopeY.xz; }
    else if ( side.x > side.z ) { at = vTriWorld.zy; atX = slopeX.zy; atY = slopeY.zy; }
    else { at = vTriWorld.xy; atX = slopeX.xy; atY = slopeY.xy; }

    float away = distance( vTriWorld, cameraPosition );
    float broad = triNoise( at / 13.0 + 3.1 );
    float patchy = triNoise( at / 3.7 + 9.7 );
    float small = triNoise( at / 1.1 + 5.3 );
    // Worn where it is steep, and in patches with ragged edges.
    float want = uGroundShare + ( broad - 0.5 ) * 0.9 + ( patchy - 0.5 ) * 0.7 + ( small - 0.5 ) * 0.25
      + smoothstep( 0.03, 0.3, 1.0 - n.y ) * 0.6;

    if ( uGroundDeep > 0.0 && away < 10.0 && side.y >= side.x && side.y >= side.z ) {
      // Looked at from low down, a leaf that stands up is seen further back than the ground under it: without
      // this the picture lay flat, drawn out along the way it was looked at.
      vec3 look = normalize( vTriWorld - cameraPosition );
      float stands = textureGrad( uOverCh, at * uGroundScale.x, atX * uGroundScale.x, atY * uGroundScale.x ).a - 0.55;
      at -= look.xz / max( 0.3, - dot( look, n ) ) * stands * uGroundDeep * ( 1.0 - smoothstep( 6.0, 10.0, away ) );
    }

    // The second ground lies turned, so the two tiles never keep step.
    mat2 turn = mat2( 0.788, 0.616, -0.616, 0.788 );
    vec2 overAt = at * uGroundScale.x;
    vec2 underAt = turn * at * uGroundScale.y;
    vec2 overX = atX * uGroundScale.x, overY = atY * uGroundScale.x;
    vec2 underX = turn * atX * uGroundScale.y, underY = turn * atY * uGroundScale.y;

    // Past these no height could bring the other one up.
    bool hasOver = want < 1.06;
    bool hasUnder = want > -0.06;
    vec4 over = vec4( 0.0 ), under = vec4( 0.0 );
    if ( hasOver ) over = textureGrad( uOverCh, overAt, overX, overY );
    if ( hasUnder ) under = textureGrad( uUnderCh, underAt, underX, underY );
    float w = hasOver ? ( hasUnder ? groundWeight( want, over.a, under.a ) : 0.0 ) : 1.0;
    // All but gone is gone: that ground's second picture is then not read, and the shares still make one.
    w = w < 0.01 ? 0.0 : w > 0.99 ? 1.0 : w;
    vec3 colour = mix( over.rgb, under.rgb, w );
    float height = mix( over.a, under.a, w );

    vec4 nr = vec4( 0.0 );
    if ( w < 1.0 ) nr += ( 1.0 - w ) * ( textureGrad( uOverNr, overAt, overX, overY ) * vec4( 2.0, 2.0, 1.0, 1.0 ) - vec4( 1.0, 1.0, 0.0, 0.0 ) );
    if ( w > 0.0 ) {
      vec4 lower = textureGrad( uUnderNr, underAt, underX, underY ) * vec4( 2.0, 2.0, 1.0, 1.0 ) - vec4( 1.0, 1.0, 0.0, 0.0 );
      lower.xy = lower.xy * turn;
      nr += w * lower;
    }

    float mossy = 0.0;
    if ( uMoss.y > 0.0 && away < 60.0 ) {
      // In rounded patches that run into one another, and closing up round whatever keeps the sun off.
      float shade = 0.0;
      #ifdef GROUND_AO_HERE
        shade = 1.0 - vGroundAo;
      #endif
      float grows = uMoss.y - 0.5 + ( triNoise( at / 5.3 + 21.0 ) - 0.5 ) * 1.1 + ( small - 0.5 ) * 0.5 + shade * 1.3 - w * 0.25 - smoothstep( 40.0, 60.0, away );
      if ( grows > -0.12 ) {
        vec4 moss = textureGrad( uMossCh, turn * at * uMoss.x, turn * atX * uMoss.x, turn * atY * uMoss.x );
        // Leaves lie on it as well: what stands high of the ground below stays out.
        mossy = smoothstep( -0.1, 0.12, grows + ( moss.a - height ) * 0.3 );
        colour = mix( colour, moss.rgb * ( 0.62 + 0.6 * moss.a ), mossy );
        nr.xy *= 1.0 - 0.55 * mossy;
        nr.ba = mix( nr.ba, vec2( 0.93, 0.55 + 0.45 * moss.a ), mossy );
        height = mix( height, 0.7 + 0.3 * moss.a, mossy );
      }
    }

    if ( away < ${GRAIN_UNTIL.toFixed(1)} ) {
      // The same ground again, five times finer: sand between the stones, crumbs between the leaves.
      float grain = 1.0 - smoothstep( ${(GRAIN_UNTIL * 0.45).toFixed(1)}, ${GRAIN_UNTIL.toFixed(1)}, away );
      vec4 fine = textureGrad( uUnderNr, underAt * 5.3 + 0.37, underX * 5.3, underY * 5.3 );
      nr.xy += ( ( fine.xy * 2.0 - 1.0 ) * turn ) * 0.55 * grain;
      colour *= 1.0 + ( fine.a - 0.8 ) * 0.7 * grain;
    } else if ( away > ${FAR_FROM.toFixed(1)} ) {
      // Far off a tile is a few pixels and repeats; its larger shapes, spread wide, do not.
      mat2 wide = mat2( 0.423, -0.906, 0.906, 0.423 ) * uGroundScale.x * 0.17;
      vec3 far = textureGrad( uOverCh, wide * at + 0.53, wide * atX, wide * atY ).rgb;
      colour *= mix( vec3( 1.0 ), far / uGroundMean, 0.6 * smoothstep( ${FAR_FROM.toFixed(1)}, 40.0, away ) );
    }

    // Broad swells of light and dark: drier here, damper there, trodden there.
    colour *= mix( 0.74, 1.2, broad * 0.6 + triNoise( at / 41.0 + 7.3 ) * 0.4 );
    // Deep between the leaves the sun does not reach either, and the occlusion below is the sky's alone.
    colour *= mix( 0.84, 1.0, nr.a );

    gRough = nr.b;
    gOcclusion = nr.a;
    // Each side's x and y laid over the way the ground already leans.
    float up = sqrt( max( 0.05, 1.0 - dot( nr.xy, nr.xy ) ) );
    if ( side.y >= side.x && side.y >= side.z ) gNormal = vec3( nr.x + n.x, up * n.y, nr.y + n.z );
    else if ( side.x > side.z ) gNormal = vec3( up * n.x, nr.y + n.y, nr.x + n.z );
    else gNormal = vec3( nr.x + n.x, nr.y + n.y, up * n.z );
    gNormal = normalize( gNormal );

    diffuseColor.rgb *= colour * uGroundTint;
    // Water fills the pores that scattered the light: wet ground is darker before it is shinier. It
    // stands in the low places and leaves the high ones damp.
    // Moss drinks it, and a tree keeps the rain off its own foot.
    float damp = uMoss.z * ( 1.0 - 0.75 * mossy ) * ( 0.35 + 0.65 * w ) * smoothstep( 0.8, 0.98, n.y );
    float wet = max( triWet(), damp );
    // After a night's dew it stands only in the lowest of them; the rest is mud that shines a little.
    float dry = 1.0 - smoothstep( 0.0, 0.5, triWet() );
    float pool = wet * smoothstep( 0.44 + 0.15 * dry, 0.62 + 0.1 * dry, patchy * 0.7 + broad * 0.3 + ( 0.5 - height ) * 0.35 ) * smoothstep( 0.93, 0.985, n.y );
    diffuseColor.rgb *= 1.0 - 0.4 * wet - 0.16 * pool;
    gRough = mix( gRough * ( 1.0 - 0.42 * wet ), 0.06, pool );
    gNormal = normalize( mix( gNormal, n, pool * 0.92 ) );
  }
`;

/** The material for one kind of ground, or null where this surface has no photographs of ground. */
export function createGroundMaterial(
  surface: SurfaceMaterial,
  full: boolean,
  vertexColors: boolean,
  placed: (shader: THREE.WebGLProgramParametersWithUniforms) => void,
  wet: { value: number },
): THREE.MeshStandardMaterial | null {
  const recipe = groundRecipe(surface);
  if (!recipe) return null;
  // Seen edge on from eyes at a kangaroo's height, which is what the sharper pictures are for.
  const anisotropy = full ? 16 : 8;
  const over = layer(recipe.over, anisotropy);
  const under = layer(recipe.under, anisotropy);
  // The chip wants a picture there whether it is read or not.
  const moss = recipe.moss ? layer('moss', anisotropy) : over;
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, vertexColors });
  material.userData.ground = recipe;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uOverCh: over.ch,
      uOverNr: over.nr,
      uUnderCh: under.ch,
      uUnderNr: under.nr,
      uMossCh: moss.ch,
      uMoss: { value: new THREE.Vector3(1 / GROUND_SCANS.moss.metres, recipe.moss ?? 0, recipe.damp ?? 0) },
      uGroundScale: { value: new THREE.Vector2(1 / GROUND_SCANS[recipe.over].metres, 1 / GROUND_SCANS[recipe.under].metres) },
      uGroundShare: { value: recipe.share },
      uGroundMean: { value: new THREE.Color().setRGB(...(GROUND_SCANS[recipe.over].mean.map((v) => v / 255) as [number, number, number]), THREE.SRGBColorSpace) },
      uGroundTint: { value: new THREE.Vector3(...recipe.tint) },
      uWet: wet,
      uGroundDeep: { value: full ? 0.035 : 0 },
    });
    placed(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GROUND_COMMON}`)
      .replace('#include <map_fragment>', GROUND_COLOUR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * gRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( gNormal, 0.0 ) ).xyz );')
      .replace(
        '#include <aomap_fragment>',
        `reflectedLight.indirectDiffuse *= gOcclusion;
         reflectedLight.indirectSpecular *= gOcclusion;`,
      );
  };
  // Which ground it is lies in the uniforms, so every ground is one program.
  material.customProgramCacheKey = () => 'ground';
  return material;
}

/** Snow lying on ice: what `surfaces.ts` lays over the ice of a cold map, in two reads. */
export function snowUniforms(full: boolean): Record<string, THREE.IUniform> {
  const snow = layer('snow', full ? 8 : 4);
  return { uSnowCh: snow.ch, uSnowNr: snow.nr, uSnowScale: { value: 1 / GROUND_SCANS.snow.metres }, uSnowShare: { value: snowOnIce() } };
}
