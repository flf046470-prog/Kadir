import * as THREE from 'three';
import { Rand, makeRaycastResult } from '@kc/core';
import type { LevelDef, SkyMoment } from '@kc/core';
import { worldOf } from './solids.js';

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
  // Wrapped about the eye, so the box travels without its drops being seen to.
  p = uEye + mod( p - uEye, span ) - span * 0.5;
  vec3 toEye = cameraPosition - p;
  float far = length( toEye );
  vec3 side = normalize( cross( vec3( 0.0, 1.0, 0.0 ), toEye ) );
  vec3 along = uFall.w > 0.0 ? normalize( cross( toEye, side ) ) : vec3( 0.0, 1.0, 0.0 );
  // Never thinner than about a pixel, and paler for it instead.
  float width = max( uFall.y, far * 0.0011 );
  vFade = min( 1.0, uFall.y / width * 1.6 ) * smoothstep( ${(SPAN / 2).toFixed(1)}, ${(SPAN / 3).toFixed(1)}, far ) * smoothstep( 0.35, 1.1, far );
  vAt = position.xy;
  if ( p.y < roofAt( p.xz ) ) vFade = 0.0;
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
  bool hidden = abs( y - uEye.y ) > 7.0 || y > uEye.y;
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

/** Flies over a jungle at night. */
export const FIREFLIES = 300;

export class WeatherView {
  readonly group = new THREE.Group();
  private readonly time = { value: 0 };
  private readonly eye = { value: new THREE.Vector3() };
  private readonly disposables: { dispose(): void }[] = [];
  private roof: Roof | null = null;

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
    if (moment === 'rain' || moment === 'snow') {
      const roof = this.measure();
      const rain = moment === 'rain';
      this.add(this.quads(Math.round((rain ? 4200 : 2400) * this.density)), FALL_VERTEX, FALL_FRAGMENT, roof, {
        uFall: { value: rain ? new THREE.Vector4(9.5, 0.0045, 0.2, 0) : new THREE.Vector4(1.1, 0.02, 0.02, 0.5) },
        uColour: { value: rain ? new THREE.Vector4(0.72, 0.78, 0.82, 0.42) : new THREE.Vector4(0.95, 0.97, 1, 0.9) },
        uRound: { value: rain ? 0 : 1 },
      });
      if (rain) this.add(this.quads(Math.round(420 * this.density)), HIT_VERTEX, HIT_FRAGMENT, roof, { uColour: { value: new THREE.Vector4(0.8, 0.86, 0.9, 1) } });
    }
    if (moment === 'night' && this.level.id === 'jungle-world') this.add(this.flies(this.measure()), FLY_VERTEX, FLY_FRAGMENT, null, {}, true);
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
      uniforms: { ...uniforms, uTime: this.time, uEye: this.eye },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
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
