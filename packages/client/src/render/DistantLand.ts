import * as THREE from 'three';
import { colliderReach, colliderTop } from '@kc/core';
import type { LevelDef } from '@kc/core';

/**
 * The land beyond the map: a ring of hills, peaks or mesas standing behind the edge cliffs.
 *
 * Every map is a rectangle walled by `LevelBuilder.enclose`, and above those walls there used to be
 * nothing but sky — a pure-sky photograph has no ground in it — so each world read as a yard with a
 * fence round it rather than a place in a landscape. This draws the landscape: one mesh, vertex
 * coloured, detailed by its shader (`LAND_GLSL`), no textures, no shadows, no colliders (nobody can reach it; the cliffs are in the way).
 *
 * Budget: `SEGMENTS × RINGS × 2` triangles (≈5.6k) in one draw call, which a headset draws twice.
 * The one real cost is the far plane, which has to reach it — see `reach`.
 */

const SEGMENTS = 176;
const RINGS = 16;
/** Metres from the map's corner to the ring's inner edge. */
const GAP = 20;
/** How far the land runs out from there. */
const DEPTH = 420;
/** Where across the ring (0 inner, 1 horizon) the land is highest. */
const PEAK_T = 0.45;
/**
 * The ring is fogged at a fraction of the scene's density. At the map's own density it vanished:
 * exp2 fog of 0.011 (the glacier) is 93 % opaque at 150 m, so hills past the walls came out as sky.
 * Distant land should read as hazy, not as absent — aerial perspective, not a curtain.
 */
export const DISTANT_LAND_FOG_SCALE = 0.35;

export interface DistantLandStyle {
  shape: 'hills' | 'peaks' | 'mesas';
  /** Tallest point, in metres above the map's floor. */
  height: number;
  low: number;
  mid: number;
  high: number;
}

/** Per map. Colours sit with each map's own palette (`MATERIAL_COLORS`) so the land matches the ground. */
export const DISTANT_LAND_STYLES: Readonly<Record<string, DistantLandStyle>> = {
  // Rolling forest: dark canopy, lighter ridges, bare rock only on the highest shoulders.
  'jungle-world': { shape: 'hills', height: 80, low: 0x2c4a28, mid: 0x3f6232, high: 0x6f7568 },
  // Grey rock under snow: the glacier sits in a basin of peaks.
  'glacier-world': { shape: 'peaks', height: 120, low: 0x4f5864, mid: 0x7d8792, high: 0xe4ecf2 },
  // Red mesas and buttes on a flat plain, the outback's one landform.
  'outback-station': { shape: 'mesas', height: 70, low: 0xb06437, mid: 0x8a5539, high: 0xc98a52 },
};

const FALLBACK: DistantLandStyle = DISTANT_LAND_STYLES['jungle-world'] as DistantLandStyle;

export interface DistantLandFrame {
  centreX: number;
  centreZ: number;
  floorY: number;
  inner: number;
  /**
   * The least peak height that clears the map's own walls, seen from its middle.
   *
   * The walls `enclose` builds are as tall as the tallest thing near them — 15 m on the outback,
   * 36 m round the jungle — and they hide everything below the angle they subtend. A fixed height
   * put the outback's mesas and the jungle's hills entirely behind them in a real game frame,
   * though both rendered fine on their own.
   */
  minPeak: number;
}

/** How far above the walls' angle the peaks should stand, seen from the middle of the map. */
const CLEARANCE_ANGLE = (10 * Math.PI) / 180;
const MAX_PEAK = 230;

/** Where the ring goes: round the map's bounding rectangle, on its floor. */
export function distantLandFrame(level: LevelDef): DistantLandFrame {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of level.colliders) {
    const hx = colliderReach(c);
    minX = Math.min(minX, c.center.x - hx);
    maxX = Math.max(maxX, c.center.x + hx);
    minZ = Math.min(minZ, c.center.z - hx);
    maxZ = Math.max(maxZ, c.center.z + hx);
  }
  if (!Number.isFinite(minX)) {
    minX = minZ = -50;
    maxX = maxZ = 50;
  }
  const ys = level.spawns.map((s) => s.position.y).sort((a, b) => a - b);
  const floorY = ys.length > 0 ? (ys[Math.floor(ys.length / 2)] as number) - 1 : 0;
  const centreX = (minX + maxX) / 2;
  const centreZ = (minZ + maxZ) / 2;
  const inner = Math.hypot(maxX - minX, maxZ - minZ) / 2 + GAP;
  // The steepest wall, as an angle above the horizon from the middle of the map. Edge cliffs when
  // the map has them; otherwise anything, so a hand-made map without `enclose` still gets land.
  const edges = level.colliders.filter((c) => c.zone === 'edge');
  let wallAngle = 0;
  for (const c of edges.length > 0 ? edges : level.colliders) {
    const top = colliderTop(c) - floorY;
    const distance = Math.max(1, Math.hypot(c.center.x - centreX, c.center.z - centreZ));
    wallAngle = Math.max(wallAngle, Math.atan2(top, distance));
  }
  const peakRadius = inner + DEPTH * PEAK_T * PEAK_T;
  const minPeak = Math.min(MAX_PEAK, Math.tan(Math.min(1.3, wallAngle + CLEARANCE_ANGLE)) * peakRadius);
  return { centreX, centreZ, floorY, inner, minPeak };
}

/** Deterministic lattice noise in [0, 1], smooth, so the same map always has the same skyline. */
function lattice(x: number, y: number, seed: number): number {
  const hash = (ix: number, iy: number): number => {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0);
  const b = hash(x0 + 1, y0);
  const c = hash(x0, y0 + 1);
  const d = hash(x0 + 1, y0 + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(x: number, y: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < 4; o++) {
    sum += lattice(x * freq, y * freq, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

function seedFor(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Height above the floor at a ring position: `t` 0 at the inner edge, 1 at the far horizon. */
export function distantLandHeight(style: DistantLandStyle, x: number, z: number, t: number, seed: number): number {
  // Low at the foot of the cliffs so the join hides behind them, highest a little under half way
  // out, easing off towards the horizon so the silhouette has depth rather than being one wall.
  // Peaking nearer made the glacier's range loom over the rink like a painted flat.
  const rise = Math.min(1, t / PEAK_T) ** 1.5 * (1 - 0.35 * Math.max(0, (t - 0.65) / 0.35));
  const n = fbm(x / 140, z / 140, seed);
  switch (style.shape) {
    case 'peaks': {
      const ridge = 1 - Math.abs(fbm(x / 90, z / 90, seed + 7) * 2 - 1);
      return style.height * rise * (0.25 + 0.75 * (0.5 * n + 0.5 * ridge ** 2));
    }
    case 'mesas': {
      // Flat tops and steep sides: the noise quantised into steps, softened just enough at the
      // treads that no triangle stands exactly vertical.
      // Thresholded low enough that buttes stand in most directions: at 1.6n − 0.45 the fbm's
      // narrow range left whole quarters of the horizon as bare plain.
      const v = Math.max(0, n * 2.2 - 0.62);
      const step = Math.floor(v * 3);
      const frac = v * 3 - step;
      const tread = Math.min(3, step + Math.min(1, Math.max(0, (frac - 0.8) / 0.2)));
      return style.height * rise * (tread / 3);
    }
    default:
      return style.height * rise * (0.35 + 0.65 * n);
  }
}

/** The ring mesh, coloured by height (and, for peaks, snow on what is high and not too steep). */
export function distantLandGeometry(frame: DistantLandFrame, style: DistantLandStyle, seed: number): THREE.BufferGeometry {
  const positions = new Float32Array(SEGMENTS * (RINGS + 1) * 3);
  const colours = new Float32Array(SEGMENTS * (RINGS + 1) * 3);
  const low = new THREE.Color(style.low);
  const mid = new THREE.Color(style.mid);
  const high = new THREE.Color(style.high);
  const c = new THREE.Color();
  for (let s = 0; s < SEGMENTS; s++) {
    const angle = (s / SEGMENTS) * Math.PI * 2;
    for (let r = 0; r <= RINGS; r++) {
      const t = r / RINGS;
      // Rings bunch up near the inner edge, where the land is closest and its shape is seen.
      const radius = frame.inner + DEPTH * t * t;
      const x = frame.centreX + Math.sin(angle) * radius;
      const z = frame.centreZ + Math.cos(angle) * radius;
      const h = distantLandHeight(style, x, z, t, seed);
      const i = (s * (RINGS + 1) + r) * 3;
      positions[i] = x;
      positions[i + 1] = frame.floorY + h;
      positions[i + 2] = z;
      const k = style.height > 0 ? h / style.height : 0;
      if (k < 0.45) c.copy(low).lerp(mid, k / 0.45);
      else c.copy(mid).lerp(high, Math.min(1, (k - 0.45) / 0.3));
      colours[i] = c.r;
      colours[i + 1] = c.g;
      colours[i + 2] = c.b;
    }
  }
  const index: number[] = [];
  for (let s = 0; s < SEGMENTS; s++) {
    const next = (s + 1) % SEGMENTS;
    for (let r = 0; r < RINGS; r++) {
      const a = s * (RINGS + 1) + r;
      const b = next * (RINGS + 1) + r;
      // Wound so the faces look inwards, at the map.
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // Snow does not lie on a cliff: steep faces show the rock under it, which is what gives a
  // snowfield its shape from a distance. All-white slopes read as a sheet of card.
  const normals = geometry.getAttribute('normal');
  for (let v = 0; v < normals.count; v++) {
    const steep = Math.min(1, Math.max(0, (0.82 - normals.getY(v)) / 0.2));
    if (steep <= 0) continue;
    c.setRGB(colours[v * 3] as number, colours[v * 3 + 1] as number, colours[v * 3 + 2] as number).lerp(mid, steep * 0.8);
    colours[v * 3] = c.r;
    colours[v * 3 + 1] = c.g;
    colours[v * 3 + 2] = c.b;
  }
  geometry.computeBoundingSphere();
  return geometry;
}

const LAND_DEFINE: Record<DistantLandStyle['shape'], string> = { hills: 'LAND_FOREST', peaks: 'LAND_SNOW', mesas: 'LAND_STRATA' };

/**
 * What is on the land. Coloured by vertex alone, thirty metres apart, the jungle's hills were smooth
 * green felt and the outback's mesas folded card. This is worked out from where a point is, so it
 * costs no texture and no triangle, and it fades as it shrinks to a pixel, so nothing shimmers.
 *
 * `landDetail` recolours the point and returns how far to lean its normal, in the world.
 */
const LAND_GLSL = /* glsl */ `
  varying vec3 vLand;
  varying vec3 vLandNormal;
  float landHash( vec2 p ) {
    p = fract( p * vec2( 123.34, 456.21 ) );
    p += dot( p, p + 45.32 );
    return fract( p.x * p.y );
  }
  float landNoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( landHash( i ), landHash( i + vec2( 1.0, 0.0 ) ), f.x ),
                mix( landHash( i + vec2( 0.0, 1.0 ) ), landHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
  }
  /** Noise at three sizes at once, for anything with an edge that has to look grown or broken. */
  float landRough( vec2 p ) {
    #ifdef LAND_LITE
      return landNoise( p );
    #endif
    return landNoise( p ) * 0.55 + landNoise( p * 2.3 + 4.7 ) * 0.29 + landNoise( p * 5.1 + 9.2 ) * 0.16;
  }
  vec3 landDetail( inout vec3 color ) {
    vec3 lean = vec3( 0.0 );
    #ifdef LAND_FOREST
      // Crowns: the nearest of a scattered set of treetops, lit on top and shaded underneath. Laid
      // out round the ring and up the slope, the way the hill is looked at: laid on the plan, every
      // crown on a steep side was drawn out into a scale.
      float radius = length( vLand.xz );
      vec2 p = vec2( atan( vLand.x, vLand.z ) * 190.0, vLand.y * 1.3 + radius * 0.75 ) / 7.5;
      float seen = 1.0 - smoothstep( 0.4, 1.3, length( vec2( length( dFdx( vLand ) ), length( dFdy( vLand ) ) ) ) / 7.5 );
      // Branches and leaves, so that no crown has a clean edge: without them the hills were tiled.
      p += ( vec2( landRough( p * 1.3 ), landRough( p * 1.3 + 31.0 ) ) - 0.5 ) * 1.5;
      vec2 cell = floor( p );
      float nearest = 9.0;
      vec2 toward = vec2( 0.0 );
      float who = 0.5;
      for ( int y = -1; y <= 1; y++ ) for ( int x = -1; x <= 1; x++ ) {
        vec2 c = cell + vec2( float( x ), float( y ) );
        float h = landHash( c );
        vec2 d = c + vec2( h, landHash( c + 17.3 ) ) - p;
        // Trees are not all one size.
        float reach = dot( d, d ) / ( 0.3 + 1.2 * landHash( c + 5.1 ) );
        if ( reach < nearest ) { nearest = reach; toward = d; who = h; }
      }
      float crown = 1.0 - smoothstep( 0.02, 0.6, nearest );
      float lit = smoothstep( -0.7, 0.6, -toward.y );
      float leaves = landRough( p * 4.0 );
      // Gaps in the canopy, where it is dark to the ground, and stands of older and younger trees.
      float gap = smoothstep( 0.58, 0.8, landRough( p * 0.55 + 7.0 ) );
      float stand = landNoise( vLand.xz / 55.0 ) * 0.6 + landNoise( vLand.xz / 19.0 ) * 0.4;
      vec3 leaf = color * mix( vec3( 0.7, 0.84, 0.72 ), vec3( 1.3, 1.12, 0.78 ), fract( who * 7.7 ) );
      leaf *= mix( 0.62, 1.08, crown ) * mix( 0.78, 1.14, lit ) * mix( 0.5, 1.5, leaves ) * mix( 1.0, 0.5, gap );
      color = mix( color * 0.84, leaf, seen ) * mix( 0.68, 1.16, stand );
      lean = vec3( toward.x, 0.0, -toward.x ) * 0.35 * seen;
    #endif
    #ifdef LAND_SNOW
      // Snow lies in the gullies and on the ledges; the ribs between them are bare rock, broken by
      // ledges that run across. Both are bent by a slower noise, or they hang in straight drips.
      float around = atan( vLand.x, vLand.z ) * 190.0;
      vec2 f = vec2( around, vLand.y );
      vec2 bend = vec2( landRough( f / 34.0 ), landRough( f / 34.0 + 9.0 ) ) - 0.5;
      // A little: bent as far as a rib is wide, the ribs curl round on themselves and it is marble.
      f += bend * 9.0;
      // Ribs within ribs: one size of them, however bent, is the pattern of a zebra.
      float rib = 0.0;
      float share = 0.5;
      vec2 r = vec2( ( f.x + f.y * 0.35 * clamp( ( landNoise( vec2( around / 70.0, 2.0 ) ) - 0.5 ) * 4.0, -1.0, 1.0 ) ) / 13.0, f.y / 52.0 );
      for ( int i = 0; i < 4; i++ ) {
        rib += ( 1.0 - abs( landNoise( r ) * 2.0 - 1.0 ) ) * share;
        share *= 0.52;
        r = r * 2.17 + 3.1;
      }
      float ledge = landRough( vec2( f.x / 17.0, f.y / 2.4 ) );
      float grit = landRough( f / 1.6 );
      float flatness = normalize( vLandNormal ).y;
      float bare = rib * 0.72 + ledge * 0.26 + grit * 0.34 - flatness * 0.5 + ( landNoise( vLand.xz / 60.0 ) - 0.5 ) * 0.3;
      float snow = 1.0 - smoothstep( 0.46, 0.6, bare );
      vec3 rock = vec3( 0.15, 0.165, 0.19 ) * mix( 0.6, 1.5, ledge ) * mix( 0.75, 1.25, grit );
      color = mix( rock, vec3( 0.72, 0.79, 0.88 ) * mix( 1.06, 0.8, rib ), snow );
      lean = vec3( rib - 0.5, 0.0, 0.5 - rib ) * 0.7;
    #endif
    #ifdef LAND_STRATA
      // Beds of red and cream on what is steep, wandering a little; scrub on what is not.
      float wander = landNoise( vLand.xz / 38.0 ) * 5.0;
      float y = vLand.y + wander;
      float bed = landNoise( vec2( y / 3.4, 3.7 ) ) * 0.6 + landNoise( vec2( y / 1.1, 9.1 ) ) * 0.4;
      float steep = 1.0 - smoothstep( 0.72, 0.93, normalize( vLandNormal ).y );
      float gully = landNoise( vec2( atan( vLand.x, vLand.z ) * 70.0, vLand.y / 30.0 ) );
      vec3 wall = color * mix( vec3( 0.55, 0.46, 0.42 ), vec3( 1.4, 1.3, 1.16 ), bed ) * mix( 0.62, 1.1, gully );
      float near = 1.0 - smoothstep( 0.4, 1.4, length( fwidth( vLand.xz / 5.0 ) ) );
      float scrub = smoothstep( 0.62, 0.74, landNoise( vLand.xz / 5.0 ) ) * near;
      vec3 plain = mix( color * mix( 0.86, 1.08, landNoise( vLand.xz / 24.0 ) ), vec3( 0.12, 0.13, 0.065 ), scrub * 0.75 );
      color = mix( plain, wall, steep );
      lean = vec3( gully - 0.5, 0.0, 0.5 - gully ) * 0.6 * steep;
    #endif
    return lean;
  }`;

export class DistantLand {
  readonly mesh: THREE.Mesh;
  /** How far the camera must see to show the whole ring from anywhere on the map. */
  readonly reach: number;

  /** `lite` gives each edge one size of noise instead of three: what a headset draws, twice a frame. */
  constructor(level: LevelDef, lite = false) {
    const frame = distantLandFrame(level);
    const base = DISTANT_LAND_STYLES[level.id] ?? FALLBACK;
    const style = { ...base, height: Math.max(base.height, frame.minPeak) };
    const geometry = distantLandGeometry(frame, style, seedFor(level.id));
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
    material.onBeforeCompile = (shader) => {
      shader.defines = { ...shader.defines, [LAND_DEFINE[style.shape]]: '', ...(lite ? { LAND_LITE: '' } : {}) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vLand;\nvarying vec3 vLandNormal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLand = position;\nvLandNormal = normal;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${LAND_GLSL}`)
        .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 landLean = landDetail( diffuseColor.rgb );')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize( normal + mat3( viewMatrix ) * landLean );');
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <fog_fragment>',
        /* glsl */ `
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            float distantFog = fogDensity * ${DISTANT_LAND_FOG_SCALE.toFixed(3)};
            float fogFactor = 1.0 - exp( - distantFog * distantFog * vFogDepth * vFogDepth );
          #else
            float fogFactor = smoothstep( fogNear, fogFar / ${DISTANT_LAND_FOG_SCALE.toFixed(3)}, vFogDepth );
          #endif
          gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
        #endif`,
      );
    };
    material.customProgramCacheKey = () => `distant-land:${style.shape}:${lite}`;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'distant-land';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    // Outer radius from the centre plus the furthest a camera can stand from it.
    this.reach = frame.inner + DEPTH + frame.inner - GAP;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
