import * as THREE from 'three';
import { RIPPLE_GLSL, RippleField } from './WaterSurface.js';

/**
 * Moving water: two layers of ripples running along the channel, deep in the middle, clear and
 * foaming at the banks, and a mirror at a glancing angle.
 *
 * It was the same shader as rock with a wet texture in it: one flat blue at one opacity from bank to
 * bank, a single ripple map sliding across it, so a river looked like a sheet of coloured glass. What
 * the eye reads as water is none of the texture. It is that you see into it where it is shallow and
 * near your feet and the sky in it further off, and that it breaks white where it meets something.
 *
 * All of it is worked out from where a point is on its pool: the pools are boxes, so the distance to
 * the bank is arithmetic and nothing has to read the depth buffer, which a headset cannot afford.
 */

export const WATER_NORMAL_SIZE = 256;

/**
 * A tileable normal map of small waves: a sum of sines whose frequencies are whole numbers, so every
 * one of them closes on itself at the tile's edge.
 */
export function waterNormalData(size = WATER_NORMAL_SIZE): Uint8Array {
  const waves: { fx: number; fy: number; amp: number; phase: number }[] = [];
  // A fixed spread of directions and lengths; a golden-angle walk keeps any two from lining up.
  for (let i = 0; i < 26; i++) {
    const angle = i * 2.399963;
    const k = 2 + Math.pow(i / 25, 1.4) * 17;
    const fx = Math.round(Math.cos(angle) * k);
    const fy = Math.round(Math.sin(angle) * k);
    const f = Math.hypot(fx, fy);
    if (f > 0) waves.push({ fx, fy, amp: 1 / Math.pow(f, 1.15), phase: (i * 1.7) % (Math.PI * 2) });
  }
  const slope = waves.reduce((s, w) => s + (w.amp * Math.hypot(w.fx, w.fy)) ** 2 / 2, 0) ** 0.5;
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dy = 0;
      for (const w of waves) {
        const c = Math.cos(((x * w.fx + y * w.fy) / size) * Math.PI * 2 + w.phase) * w.amp;
        dx += c * w.fx;
        dy += c * w.fy;
      }
      const nx = (-dx / slope) * 0.32;
      const ny = (-dy / slope) * 0.32;
      const l = Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      out[i] = Math.round((nx / l) * 127.5 + 127.5);
      out[i + 1] = Math.round((ny / l) * 127.5 + 127.5);
      out[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
      out[i + 3] = 255;
    }
  }
  return out;
}

const VERTEX_HEAD = /* glsl */ `
varying vec3 vWaterWorld;
varying vec2 vWaterAt;
varying vec2 vWaterHalf;
varying float vWaterUp;`;

const VERTEX_BODY = /* glsl */ `
{
  mat4 waterModel = modelMatrix;
  #ifdef USE_INSTANCING
    waterModel = modelMatrix * instanceMatrix;
  #endif
  vWaterWorld = ( waterModel * vec4( transformed, 1.0 ) ).xyz;
  // The pool is a unit box stretched to size: its columns' lengths are its sides in metres.
  vWaterHalf = 0.5 * vec2( length( waterModel[ 0 ].xyz ), length( waterModel[ 2 ].xyz ) );
  vWaterAt = transformed.xz * 2.0 * vWaterHalf;
  vWaterUp = normal.y;
}`;

const FRAGMENT_HEAD = /* glsl */ `
varying vec3 vWaterWorld;
varying vec2 vWaterAt;
varying vec2 vWaterHalf;
varying float vWaterUp;
uniform sampler2D uWaterNormal;
uniform float uWaterTime;
uniform vec3 uWaterDeep;
uniform float uWaterRain;
float waterFoam;
${RIPPLE_GLSL}
// Rain on it: a ring opening in every cell of two grids, each on its own beat.
vec2 rainRipple( vec2 p ) {
  vec2 sum = vec2( 0.0 );
  for ( int k = 0; k < 2; k++ ) {
    vec2 q = p * ( k == 0 ? 2.3 : 3.1 ) + float( k ) * 7.7;
    vec2 cell = floor( q );
    vec3 h = fract( sin( vec3( dot( cell, vec2( 127.1, 311.7 ) ), dot( cell, vec2( 269.5, 183.3 ) ), dot( cell, vec2( 419.2, 371.9 ) ) ) ) * 43758.5 );
    float beat = uWaterTime * 1.7 + h.z * 9.0;
    vec2 drop = 0.3 + 0.4 * fract( h.xy + floor( beat ) * vec2( 0.37, 0.71 ) );
    vec2 off = fract( q ) - drop;
    float d = length( off );
    float age = fract( beat );
    float front = d - age * 0.34;
    sum += off / max( d, 0.02 ) * sin( front * 52.0 ) * exp( -front * front * 380.0 ) * ( 1.0 - age );
  }
  return sum;
}
vec3 waterRipple( vec2 p ) {
  // Along the channel, whichever way it runs, and a slower cross layer so the two never settle into
  // one pattern sliding by.
  vec2 along = vWaterHalf.x > vWaterHalf.y ? vec2( 1.0, 0.0 ) : vec2( 0.0, 1.0 );
  vec2 a = texture2D( uWaterNormal, p * 0.21 - along * uWaterTime * 0.11 ).xy * 2.0 - 1.0;
  vec2 q = vec2( p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8 );
  vec2 b = texture2D( uWaterNormal, q * 0.53 - along * uWaterTime * 0.17 + 0.37 ).xy * 2.0 - 1.0;
  return vec3( ( a + b ) * 0.42, a.x * b.y );
}`;

const FRAGMENT_COLOR = /* glsl */ `
vec3 ripple = waterRipple( vWaterWorld.xz );
vec3 rings = vWaterUp > 0.5 ? bodyRipples( vWaterWorld.xz ) : vec3( 0.0 );
float chop = length( ripple.xy );
ripple.xy += rings.xy;
if ( uWaterRain > 0.0 && vWaterUp > 0.5 ) ripple.xy += rainRipple( vWaterWorld.xz ) * uWaterRain * 0.55;
{
  vec2 toBank = vWaterHalf - abs( vWaterAt );
  // The bank wanders by the ripples, so no foam line is ruled straight.
  float bank = min( toBank.x, toBank.y ) + ripple.x * 0.8;
  float depth = smoothstep( 0.0, 3.2, bank );
  diffuseColor.rgb = mix( diffuseColor.rgb, uWaterDeep, depth );
  diffuseColor.a = mix( 0.42, 0.86, depth );
  float lace = texture2D( uWaterNormal, vWaterWorld.xz * 0.9 + ripple.xy * 0.05 + uWaterTime * 0.02 ).x;
  waterFoam = vWaterUp > 0.5 ? smoothstep( 0.55, 0.0, bank ) * smoothstep( 0.42, 0.62, lace ) : 0.0;
  // And a crest of it on the steepest of the open water, thinly.
  waterFoam = max( waterFoam, vWaterUp > 0.5 ? 0.35 * smoothstep( 0.4, 0.55, chop ) : 0.0 );
  // Foam a body beat up: broken by the same lace, so it opens into holes as it thins.
  waterFoam = max( waterFoam, clamp( rings.z, 0.0, 1.0 ) * smoothstep( 0.62 - rings.z * 0.5, 0.75, lace ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.93, 0.97, 0.98 ), waterFoam );
  diffuseColor.a = max( diffuseColor.a, waterFoam * 0.92 );
}`;

const FRAGMENT_NORMAL = /* glsl */ `
if ( vWaterUp > 0.5 ) {
  // Calmer with distance: a ripple smaller than a pixel is noise, and noise on a mirror glitters.
  float calm = 1.0 / ( 1.0 + length( vViewPosition ) * 0.035 );
  normal = normalize( ( viewMatrix * vec4( ripple.x * calm, 1.0, ripple.y * calm, 0.0 ) ).xyz );
  // Schlick for water: two parts in a hundred straight down, all of it at a grazing angle.
  float glance = pow( 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ), 5.0 );
  diffuseColor.a = mix( diffuseColor.a, 0.97, 0.02 + 0.98 * glance );
}`;

/** How hard it is raining, 0..1, on every water there is. */
export const RAIN_ON_WATER = { value: 0 };

export interface WaterOptions {
  shallow: THREE.ColorRepresentation;
  deep: THREE.ColorRepresentation;
  opacity: number;
  /** The rings bodies leave on it. */
  ripples?: RippleField;
}

/** The water of one level. `userData.waterTime` is its clock (`LevelRenderer.animate`). */
export function createWaterMaterial({ shallow, deep, opacity, ripples = new RippleField() }: WaterOptions): THREE.MeshStandardMaterial {
  const texture = new THREE.DataTexture(waterNormalData(), WATER_NORMAL_SIZE, WATER_NORMAL_SIZE, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  const material = new THREE.MeshStandardMaterial({ color: shallow, roughness: 0.08, metalness: 0, transparent: true, opacity });
  // Made here rather than in `onBeforeCompile`, so the clock exists before the first frame does.
  const time = { value: 0 };
  material.userData.waterTime = time;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uWaterNormal: { value: texture },
      uWaterTime: time,
      uRipples: { value: ripples.uniform },
      uRippleCount: ripples.count,
      uWaterRain: RAIN_ON_WATER,
      uWaterDeep: { value: new THREE.Color(deep) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace('#include <project_vertex>', `#include <project_vertex>${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${FRAGMENT_COLOR}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.75, waterFoam );')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${FRAGMENT_NORMAL}`);
  };
  material.customProgramCacheKey = () => 'water';
  material.addEventListener('dispose', () => texture.dispose());
  return material;
}
