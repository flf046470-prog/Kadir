import * as THREE from 'three';
import { Rand, makeRaycastResult } from '@kc/core';
import type { LevelDef, SkyMoment } from '@kc/core';
import { worldOf } from './solids.js';
import { WIND, WIND_WAY } from './wind.js';

/**
 * Rain, snow, and fireflies on a jungle night.
 *
 * The falling is all in the vertex shader, from a clock: a box of drops that goes with the eye and
 * wraps, so there is never a drop that is not near enough to see. What makes it weather rather than a
 * filter is the roof: the top of everything is measured once into a small map, every drop ends at it,
 * and so it rains on the forest and not in the cave, and rings break where drops land.
 */

/** Metres of a cell of the roof map. */
const CELL = 1.5;
/** The box the drops fall in: across, and up and down, metres. */
const SPAN = 26;
const RISE = 16;

export interface Roof {
  minX: number;
  minZ: number;
  cols: number;
  rows: number;
  /** Highest solid (or water) of each cell. */
  heights: Float32Array;
}

/** The top of everything on a map, cell by cell. */
export function roofOf(level: LevelDef, reach = 100): Roof {
  const world = worldOf(level);
  const n = Math.ceil((reach * 2) / CELL);
  const roof: Roof = { minX: -reach, minZ: -reach, cols: n, rows: n, heights: new Float32Array(n * n) };
  const hit = makeRaycastResult();
  const down = { x: 0, y: -1, z: 0 };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = roof.minX + (i + 0.5) * CELL;
      const z = roof.minZ + (j + 0.5) * CELL;
      world.raycast(hit, { x, y: 90, z }, down, 180);
      let y = hit.hit ? hit.point.y : -90;
      for (const p of level.pools ?? []) if (x > p.minX && x < p.maxX && z > p.minZ && z < p.maxZ) y = Math.max(y, p.surfaceY);
      roof.heights[j * n + i] = y;
    }
  }
  return roof;
}

export function roofAt(roof: Roof, x: number, z: number): number {
  const i = Math.floor((x - roof.minX) / CELL);
  const j = Math.floor((z - roof.minZ) / CELL);
  if (i < 0 || j < 0 || i >= roof.cols || j >= roof.rows) return -90;
  return roof.heights[j * roof.cols + i] as number;
}

const ROOF_GLSL = /* glsl */ `
uniform sampler2D uRoof;
uniform vec4 uRoofAt;
float roofAt( vec2 p ) {
  vec2 uv = ( p - uRoofAt.xy ) * uRoofAt.zw;
  if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) return -90.0;
  return texture2D( uRoof, uv ).r;
}`;

const FALL_VERTEX = /* glsl */ `
attribute vec3 seed;
uniform float uTime;
uniform vec3 uEye;
uniform vec4 uFall; // speed, half width, half length, sway
uniform float uAmount;
uniform float uGone;
uniform float uGust;
varying vec2 vAt;
varying float vFade;
${ROOF_GLSL}
void main() {
  vec3 span = vec3( ${SPAN.toFixed(1)}, ${RISE.toFixed(1)}, ${SPAN.toFixed(1)} );
  vec3 p = seed * span;
  float pace = uFall.x * ( 0.85 + 0.3 * fract( seed.x * 91.7 ) );
  p.y -= uTime * pace;
  p.x += sin( uTime * ( 0.6 + seed.y ) + seed.z * 40.0 ) * uFall.w;
  p.z += cos( uTime * ( 0.5 + seed.x ) + seed.y * 40.0 ) * uFall.w;
  // The wind takes it along, and what falls fast leans no further than it is taken.
  vec2 way = vec2( ${WIND_WAY.x}, ${WIND_WAY.z} );
  p.xz += way * uGone * 0.4;
  vec3 falling = normalize( vec3( -way * ( 0.2 + 2.6 * uGust ), uFall.x ).xzy );
  // Wrapped about the eye, so the box travels without its drops being seen to.
  p = uEye + mod( p - uEye, span ) - span * 0.5;
  vec3 toEye = cameraPosition - p;
  float far = length( toEye );
  vec3 side = normalize( cross( vec3( 0.0, 1.0, 0.0 ), toEye ) );
  vec3 along = uFall.w > 0.0 ? normalize( cross( toEye, side ) ) : falling;
  // Never thinner than about a pixel, and paler for it instead.
  float width = max( uFall.y, far * 0.0011 );
  vFade = min( 1.0, uFall.y / width * 1.6 ) * smoothstep( ${(SPAN / 2).toFixed(1)}, ${(SPAN / 3).toFixed(1)}, far ) * smoothstep( 0.35, 1.1, far );
  vAt = position.xy;
  if ( p.y < roofAt( p.xz ) || fract( seed.z * 57.31 ) > uAmount ) vFade = 0.0;
  vec3 at = p + side * position.x * width + along * position.y * uFall.z;
  gl_Position = vFade <= 0.0 ? vec4( 2.0, 2.0, 2.0, 1.0 ) : projectionMatrix * viewMatrix * vec4( at, 1.0 );
}`;

const FALL_FRAGMENT = /* glsl */ `
uniform vec4 uColour;
uniform float uRound;
varying vec2 vAt;
varying float vFade;
void main() {
  float soft = uRound > 0.5 ? smoothstep( 1.0, 0.3, length( vAt ) ) : ( 1.0 - abs( vAt.x ) ) * ( 1.0 - vAt.y * vAt.y );
  gl_FragColor = vec4( uColour.rgb, uColour.a * soft * vFade );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Where drops land: a ring that opens and is gone, somewhere else each time. */
const HIT_VERTEX = /* glsl */ `
attribute vec3 seed;
uniform float uTime;
uniform vec3 uEye;
uniform float uAmount;
varying vec2 vAt;
varying float vAge;
${ROOF_GLSL}
void main() {
  float beat = uTime / 0.38 + seed.z * 7.0;
  float turn = floor( beat );
  vAge = fract( beat );
  vec2 jump = fract( sin( ( seed.xy + turn * 0.137 ) * vec2( 127.1, 311.7 ) ) * 43758.5 );
  vec2 p = uEye.xz + ( jump - 0.5 ) * 15.0;
  float y = roofAt( p ) + 0.02;
  vAt = position.xy;
  float size = mix( 0.02, 0.11, vAge );
  vec3 at = vec3( p.x + position.x * size, y, p.y + position.y * size );
  bool hidden = abs( y - uEye.y ) > 7.0 || y > uEye.y || fract( seed.z * 57.31 ) > uAmount;
  gl_Position = hidden ? vec4( 2.0, 2.0, 2.0, 1.0 ) : projectionMatrix * viewMatrix * vec4( at, 1.0 );
}`;

const HIT_FRAGMENT = /* glsl */ `
uniform vec4 uColour;
varying vec2 vAt;
varying float vAge;
void main() {
  float d = length( vAt );
  float ring = smoothstep( 0.55, 0.8, d ) * smoothstep( 1.0, 0.85, d );
  gl_FragColor = vec4( uColour.rgb, ring * ( 1.0 - vAge ) * 0.5 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const FLY_VERTEX = /* glsl */ `
attribute vec3 seed;
attribute vec3 home;
uniform float uTime;
varying vec2 vAt;
varying float vGlow;
void main() {
  float t = uTime * ( 0.25 + seed.x * 0.3 );
  vec3 p = home + vec3( sin( t + seed.y * 20.0 ) + 0.5 * sin( t * 2.3 + seed.z * 9.0 ), 0.35 * sin( t * 1.7 + seed.x * 30.0 ), cos( t * 0.9 + seed.z * 20.0 ) + 0.5 * cos( t * 2.1 + seed.y * 9.0 ) ) * 0.8;
  // Lit about a third of the time, coming up faster than it goes: how a firefly signals.
  float beat = fract( uTime * ( 0.16 + seed.z * 0.12 ) + seed.y );
  vGlow = smoothstep( 0.0, 0.05, beat ) * smoothstep( 0.42, 0.1, beat );
  vAt = position.xy;
  vec4 view = viewMatrix * vec4( p, 1.0 );
  // A point of light is never less than a couple of pixels, near or far.
  float size = max( 0.055, -view.z * 0.007 );
  view.xy += position.xy * size;
  gl_Position = vGlow <= 0.01 ? vec4( 2.0, 2.0, 2.0, 1.0 ) : projectionMatrix * view;
}`;

const FLY_FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying float vGlow;
void main() {
  float d = length( vAt );
  float core = smoothstep( 0.28, 0.05, d );
  float halo = pow( max( 0.0, 1.0 - d ), 2.5 ) * 0.5;
  gl_FragColor = vec4( ( vec3( 1.0, 1.0, 0.7 ) * core + vec3( 0.62, 0.95, 0.25 ) * halo ) * vGlow, 1.0 );
}`;

/**
 * What a gust picks up: leaves in the jungle, dust on the flat, loose snow on the ice. It lies still in a
 * lull and is seen only while the wind is up, further and more of it the harder it blows.
 */
const BLOWN_VERTEX = /* glsl */ `
attribute vec3 seed;
uniform float uTime;
uniform vec3 uEye;
uniform float uGone;
uniform float uGust;
uniform vec4 uBlown; // half size, how much bigger some are, metres off the ground at most, 1 to tumble
varying vec2 vAt;
varying float vFade;
varying float vKind;
${ROOF_GLSL}
void main() {
  vec2 way = vec2( ${WIND_WAY.x}, ${WIND_WAY.z} );
  vec2 q = seed.xy * 34.0 + way * uGone * ( 0.7 + 0.6 * seed.z );
  q += vec2( -way.y, way.x ) * sin( uTime * ( 0.7 + seed.x ) + seed.y * 40.0 ) * 0.9;
  q = uEye.xz + mod( q - uEye.xz, 34.0 ) - 17.0;
  float ground = roofAt( q );
  float hop = abs( sin( uGone * ( 0.35 + 0.4 * seed.y ) + seed.x * 30.0 ) );
  float size = uBlown.x * ( 1.0 + uBlown.y * seed.z );
  vec3 p = vec3( q.x, ground + size * 0.6 + uBlown.z * seed.y * seed.y * ( 0.35 + 0.65 * hop ), q.y );
  float far = distance( p, cameraPosition );
  float up = smoothstep( 0.18 + 0.5 * fract( seed.x * 71.3 ), 0.4 + 0.5 * fract( seed.x * 71.3 ), uGust );
  vFade = up * smoothstep( 17.0, 12.0, far ) * smoothstep( uBlown.x * 2.0, uBlown.x * 2.0 + 1.2, far );
  if ( abs( p.y - uEye.y ) > 7.0 ) vFade = 0.0;
  float turn = uTime * ( 2.0 + 5.0 * seed.y ) * uBlown.w + seed.x * 6.28;
  vec2 corner = position.xy;
  corner.y *= mix( 1.0, 0.25 + 0.75 * abs( sin( turn * 1.3 + seed.z * 9.0 ) ), uBlown.w );
  corner = mat2( cos( turn ), sin( turn ), -sin( turn ), cos( turn ) ) * corner;
  vAt = position.xy;
  vKind = fract( seed.z * 13.7 );
  vec4 view = viewMatrix * vec4( p, 1.0 );
  view.xy += corner * size;
  gl_Position = vFade <= 0.01 ? vec4( 2.0, 2.0, 2.0, 1.0 ) : projectionMatrix * view;
}`;

const BLOWN_FRAGMENT = /* glsl */ `
uniform vec3 uFirst;
uniform vec3 uSecond;
uniform float uSolid;
uniform float uThick;
varying vec2 vAt;
varying float vFade;
varying float vKind;
void main() {
  float d = length( vAt );
  // A leaf: two arcs meeting at a point, with a vein. Dust and snow: a puff.
  float leaf = step( abs( vAt.y ), 0.62 * ( 1.0 - vAt.x * vAt.x ) );
  float puff = pow( max( 0.0, 1.0 - d ), 1.6 );
  float a = mix( puff, leaf, uSolid ) * uThick * vFade;
  if ( a < 0.004 ) discard;
  vec3 color = mix( uFirst, uSecond, vKind ) * mix( 1.0, 0.75 + 0.35 * step( 0.05, abs( vAt.y ) ), uSolid );
  gl_FragColor = vec4( color, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** A whirl of dust that gets up on the flat now and then, crosses some of it and is gone. */
const WHIRL_VERTEX = /* glsl */ `
attribute vec3 seed;
uniform float uTime;
varying vec2 vAt;
varying float vFade;
varying float vKind;
${ROOF_GLSL}
void main() {
  const float EVERY = 80.0;
  float turn = floor( uTime / EVERY );
  float t = fract( uTime / EVERY ) * EVERY;
  float there = smoothstep( 0.0, 5.0, t ) * smoothstep( 27.0, 20.0, t );
  float from = turn * 2.4;
  vec2 foot = vec2( sin( from ), cos( from ) ) * 34.0 + vec2( ${WIND_WAY.x}, ${WIND_WAY.z} ) * ( t - 13.0 ) * 1.7 + vec2( sin( t * 0.7 ), cos( t * 0.53 ) ) * 1.6;
  float rise = fract( seed.y + uTime * ( 0.1 + 0.08 * seed.x ) );
  float wide = 0.35 + 2.1 * rise * rise + 0.5 * seed.z;
  float a = seed.x * 6.2832 + uTime * ( 5.5 - 3.2 * rise );
  vec3 p = vec3( foot.x + cos( a ) * wide + rise * rise * 1.4, roofAt( foot ) + rise * 11.0, foot.y + sin( a ) * wide );
  vFade = there * smoothstep( 0.0, 0.08, rise ) * smoothstep( 1.0, 0.45, rise );
  vKind = seed.z;
  vAt = position.xy;
  vec4 view = viewMatrix * vec4( p, 1.0 );
  view.xy += position.xy * ( 0.55 + 1.5 * rise );
  gl_Position = vFade <= 0.01 ? vec4( 2.0, 2.0, 2.0, 1.0 ) : projectionMatrix * view;
}`;

/** Birds going round, a long way up. */
const BIRD_VERTEX = /* glsl */ `
attribute vec3 seed;
uniform float uTime;
uniform vec4 uBird; // half a wing's span, height, radius, beats a second (0 soars)
varying vec2 vAt;
varying float vFade;
varying float vKind;
void main() {
  float round_ = uTime * 5.5 / uBird.z + ( seed.x - 0.5 ) * 0.5;
  float r = uBird.z * ( 1.0 + 0.16 * sin( uTime * 0.05 ) + 0.2 * ( seed.y - 0.5 ) );
  vec3 p = vec3( cos( round_ ) * r, uBird.y + 9.0 * ( seed.z - 0.5 ) + 3.0 * sin( uTime * 0.13 + seed.x * 6.0 ), sin( round_ ) * r );
  vec3 ahead = vec3( -sin( round_ ), 0.0, cos( round_ ) );
  vec3 out_ = vec3( cos( round_ ), 0.0, sin( round_ ) );
  // It leans into the turn, and beats in spells with a glide between.
  vec3 side = normalize( out_ + vec3( 0.0, 0.28, 0.0 ) );
  float spell = smoothstep( -0.2, 0.3, sin( uTime * 0.5 + seed.y * 20.0 ) );
  float beat = uBird.w > 0.0 ? sin( uTime * uBird.w * 6.2832 + seed.x * 30.0 ) * spell : 0.0;
  vec3 at = p + side * position.x * uBird.x + ahead * position.y * uBird.x + vec3( 0.0, 1.0, 0.0 ) * abs( position.x ) * uBird.x * ( 0.16 + 0.55 * beat );
  vAt = vec2( 0.0 );
  vFade = 1.0;
  vKind = abs( position.x );
  gl_Position = projectionMatrix * viewMatrix * vec4( at, 1.0 );
}`;

const BIRD_FRAGMENT = /* glsl */ `
uniform vec3 uFirst;
uniform vec3 uSecond;
varying float vKind;
void main() {
  gl_FragColor = vec4( mix( uFirst, uSecond, smoothstep( 0.45, 0.9, vKind ) ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** What the wind picks up on each map: `blown` as the shader has it, two colours, how solid, how thick, how many. */
const BLOWN: Readonly<Record<string, { shape: [number, number, number, number]; first: number; second: number; solid: number; thick: number; count: number }>> = {
  'jungle-world': { shape: [0.045, 0.9, 3.2, 1], first: 0x6f7a2c, second: 0x8a5a26, solid: 1, thick: 1, count: 110 },
  'outback-station': { shape: [0.5, 1.4, 1.1, 0], first: 0xb8693f, second: 0xcf8f63, solid: 0, thick: 0.2, count: 70 },
  'glacier-world': { shape: [0.35, 1.6, 0.9, 0], first: 0xe8f1f8, second: 0xffffff, solid: 0, thick: 0.2, count: 80 },
};

/** Cockatoos over the forest, terns over the ice, and a pair of eagles that hardly beat a wing over the flat. */
const BIRDS: Readonly<Record<string, { shape: [number, number, number, number]; first: number; second: number; count: number }>> = {
  'jungle-world': { shape: [0.55, 34, 58, 2.4], first: 0xf2efe6, second: 0xe9e2c0, count: 9 },
  'outback-station': { shape: [1.15, 46, 44, 0], first: 0x2b2019, second: 0x15100d, count: 2 },
  'glacier-world': { shape: [0.5, 26, 46, 2.9], first: 0xdfe5ea, second: 0x30363c, count: 7 },
};

/** Flies over a jungle at night. */
export const FIREFLIES = 300;

export class WeatherView {
  readonly group = new THREE.Group();
  private readonly time = { value: 0 };
  private readonly eye = { value: new THREE.Vector3() };
  private readonly disposables: { dispose(): void }[] = [];
  private roof: Roof | null = null;
  private readonly amount = { value: 1 };
  private moment: SkyMoment = 'day';
  private showering = false;

  constructor(
    private readonly level: LevelDef,
    /** Share of the drops drawn: fewer where a headset or a small machine has to draw them. */
    private readonly density: number,
  ) {}

  /** Whether there is a roof over a point: rain sounds different under one. */
  covered(x: number, y: number, z: number): boolean {
    return this.roof !== null && roofAt(this.roof, x, z) > y + 0.4;
  }

  set(moment: SkyMoment): void {
    this.clear();
    this.moment = moment;
    this.showering = false;
    this.amount.value = 1;
    if (moment === 'rain' || moment === 'snow') this.fall(moment === 'rain');
    if (moment === 'day' || moment === 'sunset') this.air(moment === 'day');
    if (moment === 'night' && this.level.id === 'jungle-world') this.add(this.flies(this.measure()), FLY_VERTEX, FLY_FRAGMENT, null, {}, true);
  }

  /** How much of a shower is overhead by day, 0..1: its first drops, then all of it, then none. */
  setShower(amount: number): void {
    if (this.moment !== 'day') return;
    // The clouds are over before anything falls out of them.
    const falling = Math.min(1, Math.max(0, (amount - 0.45) / 0.5));
    if (falling > 0 && !this.showering) {
      this.showering = true;
      this.fall(this.level.id !== 'glacier-world');
    }
    this.amount.value = falling;
    for (const mesh of this.group.children) if (mesh.name === 'fall') mesh.visible = falling > 0;
  }

  /** What a shower is dropping and how much of it, or null while nothing falls out of a day. */
  get falling(): { kind: 'rain' | 'snow'; amount: number } | null {
    if (!this.showering || this.amount.value <= 0) return null;
    return { kind: this.level.id === 'glacier-world' ? 'snow' : 'rain', amount: this.amount.value };
  }

  private fall(rain: boolean): void {
    const roof = this.measure();
    this.add(this.quads(Math.round((rain ? 4200 : 2400) * this.density)), FALL_VERTEX, FALL_FRAGMENT, roof, {
      uFall: { value: rain ? new THREE.Vector4(9.5, 0.0045, 0.2, 0) : new THREE.Vector4(1.1, 0.02, 0.02, 0.5) },
      uColour: { value: rain ? new THREE.Vector4(0.72, 0.78, 0.82, 0.42) : new THREE.Vector4(0.95, 0.97, 1, 0.9) },
      uRound: { value: rain ? 0 : 1 },
    });
    if (rain) this.add(this.quads(Math.round(420 * this.density)), HIT_VERTEX, HIT_FRAGMENT, roof, { uColour: { value: new THREE.Vector4(0.8, 0.86, 0.9, 1) } });
  }

  /** What is in the air on a dry day: what the wind picks up, birds, and on the flat a whirl of dust. */
  private air(birds: boolean): void {
    const blown = BLOWN[this.level.id];
    const colours = (of: { first: number; second: number }): Record<string, THREE.IUniform> => ({ uFirst: { value: new THREE.Color(of.first) }, uSecond: { value: new THREE.Color(of.second) } });
    if (blown) {
      this.add(this.quads(Math.round(blown.count * this.density)), BLOWN_VERTEX, BLOWN_FRAGMENT, this.measure(), {
        ...colours(blown), uBlown: { value: new THREE.Vector4(...blown.shape) }, uSolid: { value: blown.solid }, uThick: { value: blown.thick },
      });
      if (this.level.id === 'outback-station') {
        this.add(this.quads(Math.round(110 * this.density)), WHIRL_VERTEX, BLOWN_FRAGMENT, this.measure(), { ...colours(blown), uSolid: { value: 0 }, uThick: { value: 0.2 } });
      }
    }
    const flock = BIRDS[this.level.id];
    if (!birds || !flock) return;
    const g = this.quads(flock.count);
    // Two wings bent at the wrist, a body and a tail: x out along a wing, y ahead, in half spans.
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.34, 0, 0, -0.42, 0, 0.5, 0.2, 0, 0.45, -0.1, 0, 1, -0.12, 0, -0.5, 0.2, 0, -0.45, -0.1, 0, -1, -0.12, 0], 3));
    g.setIndex([0, 1, 3, 0, 3, 2, 2, 3, 4, 0, 6, 1, 0, 5, 6, 5, 7, 6]);
    this.add(g, BIRD_VERTEX, BIRD_FRAGMENT, null, { ...colours(flock), uBird: { value: new THREE.Vector4(...flock.shape) } });
  }

  update(eye: THREE.Vector3, time: number): void {
    // Wrapped, or an hour in, a drop's place is more than a float has digits for.
    this.time.value = time % 1800;
    this.eye.value.copy(eye);
  }

  private measure(): Roof {
    return (this.roof ??= roofOf(this.level));
  }

  private quads(count: number): THREE.InstancedBufferGeometry {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = count;
    const rand = new Rand(this.level.seed ^ 0x7261696e);
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 3 }, () => rand.next()), 3));
    return g;
  }

  /** Low over open ground and the river's edge, not up in the crowns or down in the cave. */
  private flies(roof: Roof): THREE.InstancedBufferGeometry {
    const g = this.quads(FIREFLIES);
    const rand = new Rand(this.level.seed ^ 0x666c79);
    const homes: number[] = [];
    for (let tries = 0; homes.length < FIREFLIES * 3 && tries < 20000; tries++) {
      const [x, z] = [rand.range(-60, 60), rand.range(-60, 60)];
      const y = roofAt(roof, x, z);
      if (y < -1 || y > 2) continue;
      homes.push(x, y + rand.range(0.4, 2.4), z);
    }
    g.setAttribute('home', new THREE.InstancedBufferAttribute(new Float32Array(homes), 3));
    g.instanceCount = homes.length / 3;
    return g;
  }

  private add(geometry: THREE.InstancedBufferGeometry, vertexShader: string, fragmentShader: string, roof: Roof | null, uniforms: Record<string, THREE.IUniform>, glow = false): void {
    if (roof) {
      const texture = new THREE.DataTexture(roof.heights, roof.cols, roof.rows, THREE.RedFormat, THREE.FloatType);
      texture.needsUpdate = true;
      this.disposables.push(texture);
      uniforms.uRoof = { value: texture };
      uniforms.uRoofAt = { value: new THREE.Vector4(roof.minX, roof.minZ, 1 / (roof.cols * CELL), 1 / (roof.rows * CELL)) };
    }
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { ...uniforms, uTime: this.time, uEye: this.eye, uAmount: this.amount, uGone: WIND.gone, uGust: WIND.gust },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    if (vertexShader === FALL_VERTEX || vertexShader === HIT_VERTEX) mesh.name = 'fall';
    this.disposables.push(geometry, material);
    this.group.add(mesh);
  }

  private clear(): void {
    this.group.clear();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
  }
}
