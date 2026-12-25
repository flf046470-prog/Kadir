import * as THREE from 'three';
import { loadScan } from './scan.js';
import type { ScanKind } from './scan.js';
import { NOISE_GLSL, snowOnIce, snowUniforms } from './ground.js';

/**
 * Glacier ice: something you look into, with snow blown over it.
 *
 * One picture (`tools/ice/make.py`) holds what is on the surface, what hangs just under it and what lies
 * deep. The two below are read where the bent line of sight meets their depth, so bubbles slide under
 * fractures as a head moves: that is what ice has and paint does not. Clear ice is dark and blue, because
 * light has gone a long way through it; bubbles and breaks are white, because it has not.
 *
 * Its reads are fewer than an ordinary surface makes in a headset: see `ICE_READS`.
 */
export const ICE_URL = '/textures/ice/ice.ktx2';
const METRES = 4;
/** How far under the surface each layer lies, metres. */
export const ICE_DEPTH = { fractures: 0.05, bubbles: 0.34 } as const;
/** Texture reads on a flat side, snow and all: the surface with its fractures, the deep, the far look, the snow's two. */
export const ICE_READS = 5;
/** Set on tower models: how far a point is cut back from the tower's face, 0 to 1. Nothing else has it, and reads 0. */
export const HOLLOW_ATTRIBUTE = 'hollow';
/** Added to `hollow` on water frozen as it ran (`FrozenFalls.ts`): it has streaks, and none of a glacier's bands. */
export const FALL = 2;

type Fetch = (url: string, kind: ScanKind, options: { anisotropy: number }) => Promise<THREE.Texture | null>;

let inside: { value: THREE.Texture } | null = null;
let arriving: Promise<unknown> = Promise.resolve();

/** Clear ice with a little milk in it, until the picture is here: the same means, so nothing changes colour. */
function standIn(): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array([2, 6, 38, 255]), 1, 1);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

function insideOfIce(full: boolean, fetch: Fetch): { value: THREE.Texture } {
  if (inside) return inside;
  const made = { value: standIn() as THREE.Texture };
  inside = made;
  arriving = fetch(ICE_URL, 'data', { anisotropy: full ? 8 : 4 }).then((texture) => {
    if (!texture || inside !== made) return;
    made.value.dispose();
    made.value = texture;
  });
  return made;
}

export const iceSettled = (): Promise<unknown> => arriving;

/** Drop the stand-in. The picture itself belongs to `scan.ts`. */
export function disposeIce(): void {
  if (inside && inside.value instanceof THREE.DataTexture) inside.value.dispose();
  inside = null;
}

const ICE_COMMON = /* glsl */ `
  uniform sampler2D uIce;
  uniform float uWet;
  varying vec3 vTriWorld;
  varying vec3 vTriNormal;
  varying float vHollow;
  #ifdef ICE_SNOW
    uniform sampler2D uSnowCh;
    uniform sampler2D uSnowNr;
    uniform float uSnowScale;
    uniform float uSnowShare;
  #endif
  ${NOISE_GLSL}

  vec3 iceNormal;
  float iceRough;
  float iceAo;

  // The picture as it lies on each side of the world. A flat side reads it once; only round a column
  // do two meet. Slopes are the surface's own: a point deep down moves with the eye, not the pixel.
  vec3 iceSide( vec3 w, vec3 p, vec3 dx, vec3 dy ) {
    vec3 sum = vec3( 0.0 );
    if ( w.x > 0.0 ) sum += w.x * textureGrad( uIce, p.zy, dx.zy, dy.zy ).rgb;
    if ( w.y > 0.0 ) sum += w.y * textureGrad( uIce, p.xz, dx.xz, dy.xz ).rgb;
    if ( w.z > 0.0 ) sum += w.z * textureGrad( uIce, p.xy, dx.xy, dy.xy ).rgb;
    return sum;
  }
  // A height in metres as a slope, from the pixels beside this one.
  vec3 iceBump( vec3 n, float h ) {
    vec3 px = dFdx( vTriWorld ), py = dFdy( vTriWorld );
    vec3 r1 = cross( py, n ), r2 = cross( n, px );
    float det = dot( px, r1 );
    vec3 slope = sign( det ) * ( dFdx( h ) * r1 + dFdy( h ) * r2 );
    return normalize( abs( det ) * n - slope * 0.8 );
  }
`;

const ICE_COLOUR = /* glsl */ `
  {
    vec3 n = normalize( vTriNormal );
    float up = smoothstep( 0.4, 0.8, n.y );
    vec3 w = max( pow( abs( n ), vec3( 8.0 ) ) - 0.03, 0.0 );
    w /= max( w.x + w.y + w.z, 1e-4 );
    vec3 look = normalize( vTriWorld - cameraPosition );
    float facing = clamp( -dot( look, n ), 0.0, 1.0 );
    float away = distance( vTriWorld, cameraPosition );
    vec3 into = refract( look, n, 0.763 );
    into /= max( -dot( into, n ), 0.3 );

    // Where on the ground, or along the wall and up it.
    vec2 at = mix( vec2( vTriWorld.x + vTriWorld.z, vTriWorld.y ), vTriWorld.xz, step( 0.6, abs( n.y ) ) );
    float broad = triNoise( at / 11.0 + 7.3 );
    float patchy = triNoise( at / 2.9 + 2.1 );

    vec3 p = vTriWorld / ${METRES.toFixed(1)};
    vec3 dx = dFdx( p ), dy = dFdy( p );
    vec3 near = iceSide( w, p + into * ${(ICE_DEPTH.fractures / METRES).toFixed(5)}, dx, dy );
    // The deep is read larger and from elsewhere in the picture, so its period is not the surface's.
    vec3 deepAt = ( p + into * ${(ICE_DEPTH.bubbles / METRES).toFixed(5)} ) * 0.73 + 0.31;
    vec3 deep = iceSide( w, deepAt, dx * 0.73, dy * 0.73 );
    // And the great fractures, metres across: what is left of a rink from its far side.
    vec3 wide = iceSide( w, p.zyx * 0.137 + 0.17, dx.zyx * 0.137, dy.zyx * 0.137 );

    // Old snow pressed into ice is grey-white; where its air has gone it is clear, and blue.
    float milk = deep.b * 0.85 + wide.b * 0.5 + ( broad - 0.5 ) * 0.55 + ( patchy - 0.5 ) * 0.22;
    milk += 0.22 * ( 1.0 - facing ) * ( 1.0 - facing );
    vec3 body = mix( vec3( 0.022, 0.095, 0.15 ), vec3( 0.29, 0.42, 0.50 ), smoothstep( -0.12, 0.85, milk ) );
    float broken = near.g * 1.1 + deep.g * 0.3 + wide.g * 0.55;
    float open = near.r * 1.5 + wide.r * 0.8;

    float side = 1.0 - smoothstep( 0.45, 0.7, abs( n.y ) );
    float runs = 0.0;
    if ( vHollow > ${(FALL - 0.5).toFixed(1)} ) {
      // Run down and frozen in threads: clear and deep blue in the grooves, white where it froze fast
      // and full of air, and the light comes through whatever is thin.
      float cut = clamp( vHollow - ${FALL.toFixed(1)}, 0.0, 1.0 );
      at.x += ( triNoise( at * vec2( 1.7, 0.8 ) ) - 0.5 ) * 0.3 + ( triNoise( at * vec2( 6.0, 3.1 ) ) - 0.5 ) * 0.05;
      float thread = triNoise( vec2( ( at.x + ( broad - 0.5 ) * 0.5 ) * 7.0, vTriWorld.y * 0.42 ) );
      float fine = triNoise( vec2( at.x * 23.0, vTriWorld.y * 1.1 + 5.0 ) ) * 0.6 + triNoise( vec2( at.x * 61.0, vTriWorld.y * 3.0 ) ) * 0.4;
      float air = clamp( thread * 0.6 + fine * 0.25 + deep.b * 0.45 + ( broad - 0.5 ) * 0.7 - cut * 0.55, 0.0, 1.0 );
      body = mix( vec3( 0.025, 0.105, 0.16 ), vec3( 0.17, 0.33, 0.41 ), smoothstep( 0.05, 0.4, air ) );
      body = mix( body, vec3( 0.58, 0.68, 0.73 ), smoothstep( 0.36, 0.74, air ) );
      body = mix( body, vec3( 0.32, 0.50, 0.58 ), 0.45 * pow( 1.0 - facing, 2.5 ) );
      iceRough = mix( 0.12, 0.5, smoothstep( 0.35, 0.7, air ) );
      broken *= 0.35;
      open *= 0.3;
      iceAo = 1.0 - 0.4 * cut;
      // Threads stand out, and every one of them is ringed where the water waited.
      runs = 0.03 * thread + 0.02 * fine + 0.02 * triNoise( vec2( at.x * 5.0, vTriWorld.y * 14.0 ) );
    } else if ( side > 0.0 ) {
      // A cut through the glacier: a summer and a winter to a band, bent by the way it flowed, with a
      // line of grit between some of them.
      float level = vTriWorld.y + ( triNoise( at / 7.0 ) - 0.5 ) * 1.6 + ( patchy - 0.5 ) * 0.25 + vTriWorld.x * 0.06;
      float band = triNoise( vec2( level * 1.35, 3.7 ) ) * 0.65 + triNoise( vec2( level * 4.1, 9.1 ) ) * 0.35;
      float line = triNoise( vec2( level * 2.3, 21.0 ) );
      body = mix( body, vec3( 0.47, 0.60, 0.67 ), side * smoothstep( 0.45, 0.8, band ) * 0.75 );
      body *= 1.0 - side * 0.45 * smoothstep( 0.025, 0.0, abs( line - 0.36 ) ) * smoothstep( 0.35, 0.6, patchy );
      // Thin at its edges, where the light comes through it, and bluest down in its cracks.
      body = mix( body, vec3( 0.36, 0.57, 0.65 ), side * 0.5 * pow( 1.0 - facing, 3.0 ) );
      body = mix( body, vec3( 0.018, 0.115, 0.20 ), side * smoothstep( 0.1, 0.8, vHollow + ( patchy - 0.5 ) * 0.25 ) * 0.88 );
      // The outside weathers to a white rind that comes away in sheets.
      float rind = smoothstep( 0.5, 0.66, patchy * 0.5 + broad * 0.3 + deep.b * 0.35 + band * 0.12 ) * ( 1.0 - smoothstep( 0.05, 0.3, vHollow ) );
      body = mix( body, vec3( 0.60, 0.69, 0.74 ), side * rind * 0.8 );
      iceRough = mix( 0.2, 0.62, rind );
    } else iceRough = 0.13;
    body = mix( body, vec3( 0.70, 0.79, 0.84 ), clamp( ( broken + open ) * ( 1.0 - 0.45 * side ), 0.0, 1.0 ) * 0.9 );
    iceRough += open * 0.5 + ( broad - 0.4 ) * 0.12;
    if ( vHollow < 1.5 ) iceAo = 1.0 - 0.45 * side * vHollow;

    // It froze, thawed and froze: nowhere is it flat enough to be a mirror.
    vec2 e = vec2( 0.09, 0.0 );
    vec2 q = at / 0.62;
    float swell = triNoise( q ) + triNoise( at / 2.2 ) * 2.0;
    vec2 tilt = vec2( triNoise( q + e ) + triNoise( ( at + e * 0.62 ) / 2.2 ) * 2.0, triNoise( q + e.yx ) + triNoise( ( at + e.yx * 0.62 ) / 2.2 ) * 2.0 ) - swell;
    tilt *= 0.24 / ( 1.0 + away * 0.05 );
    iceNormal = normalize( n + mix( vec3( tilt.x * n.z, tilt.y, -tilt.x * n.x ), vec3( tilt.x, 0.0, tilt.y ), up ) );

    if ( runs > 0.0 ) iceNormal = normalize( mix( iceBump( n, runs ), n, smoothstep( 6.0, 16.0, away ) ) );

    #ifdef ICE_SNOW
      if ( n.y > 0.5 ) {
        // Snow the wind has packed: long tongues down the wind, cut under on their windward side, and
        // a dust of it streaming over the ice between them.
        vec2 wind = vec2( dot( at, vec2( 0.86, 0.51 ) ), dot( at, vec2( -0.51, 0.86 ) ) );
        wind.y += ( triNoise( vec2( wind.x / 3.1, 4.0 ) ) - 0.5 ) * 1.5;
        vec2 sd = at * uSnowScale, sdx = dFdx( at ) * uSnowScale, sdy = dFdy( at ) * uSnowScale;
        vec4 snow = textureGrad( uSnowCh, sd, sdx, sdy );
        vec4 nr = textureGrad( uSnowNr, sd, sdx, sdy );
        float ridge = triNoise( wind / vec2( 1.7, 0.36 ) );
        float lies = uSnowShare - 0.5 + ( triNoise( at / 15.0 + 3.7 ) - 0.5 ) * 1.25 + ( triNoise( wind / vec2( 6.5, 1.8 ) + 1.1 ) - 0.5 ) * 0.95
          + ( ridge - 0.5 ) * 0.34 + ( triNoise( wind / vec2( 0.5, 0.13 ) ) - 0.5 ) * 0.13 + ( snow.a - 0.5 ) * 0.3;
        // Lying against something it is banked up, and there is always some on a small top.
        float cover = smoothstep( 0.0, 0.045, lies ) * smoothstep( 0.5, 0.8, n.y );
        float dust = smoothstep( -0.42, 0.05, lies ) * smoothstep( 0.42, 0.85, ridge * 0.55 + snow.a * 0.3 + patchy * 0.25 ) * 0.55;
        vec3 white = snow.rgb * mix( vec3( 0.80, 0.87, 0.94 ), vec3( 1.0 ), smoothstep( 0.1, 0.7, snow.a ) );
        white *= 0.82 + 0.12 * ridge;
        // Its foot is thin, and the blue comes through.
        white = mix( white * vec3( 0.70, 0.84, 0.93 ), white, smoothstep( 0.0, 0.16, lies ) );
        body = mix( body, white, max( cover, dust ) );
        iceRough = mix( iceRough, nr.b, max( cover, dust * 0.8 ) );
        float thick = smoothstep( -0.01, 0.13, lies ) * 0.05 + cover * ridge * 0.035;
        vec3 crust = normalize( vec3( nr.x * 2.0 - 1.0, 0.9, nr.y * 2.0 - 1.0 ) );
        vec3 lying = mix( iceNormal, crust, cover );
        iceNormal = normalize( mix( iceBump( lying, thick ), lying, smoothstep( 9.0, 30.0, away ) ) );
      }
    #endif
    iceRough = clamp( iceRough, 0.07, 1.0 ) * ( 1.0 - 0.45 * uWet * up );
    diffuseColor.rgb *= body;
  }
`;

/** The one material all ice wears. `placed` hands a shader the world place and normal of its pixels. */
export function createIceMaterial(
  full: boolean,
  placed: (shader: THREE.WebGLProgramParametersWithUniforms) => void,
  wet: { value: number },
  fetch: Fetch = loadScan,
): THREE.MeshStandardMaterial {
  const picture = insideOfIce(full, fetch);
  const snowed = snowOnIce() > 0;
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  material.userData.ice = true;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uIce = picture;
    shader.uniforms.uWet = wet;
    if (snowed) {
      shader.defines = { ...shader.defines, ICE_SNOW: '' };
      Object.assign(shader.uniforms, snowUniforms(full));
    }
    placed(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float ${HOLLOW_ATTRIBUTE};\nvarying float vHollow;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvHollow = ${HOLLOW_ATTRIBUTE};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${ICE_COMMON}`)
      .replace('#include <map_fragment>', ICE_COLOUR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * iceRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( iceNormal, 0.0 ) ).xyz );')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= iceAo;\nreflectedLight.indirectSpecular *= iceAo;');
  };
  material.customProgramCacheKey = () => `ice:${snowed ? 1 : 0}`;
  return material;
}
