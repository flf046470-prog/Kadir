import * as THREE from 'three';
import type { BoxCollider, Collider, CylinderCollider } from '@kc/core';
import { Corners, Floats } from './grow.js';
import { WETNESS } from './surfaces.js';

/**
 * Things built out of corrugated iron: a shed's roof, a water tank, the walls of a yard.
 *
 * Rolled sheets lapped over one another, each weathered by itself, nailed down in rows, rusted at the laps
 * and at the foot. The ribs are light and no shape: they are three centimetres deep and a wall of them would
 * be a hundred thousand triangles. Each corner says which way they run and where its sheet is, and the shader
 * reads no picture at all.
 */

/** From one rib to the next, and the width and length of a sheet. Metres. */
const RIB = 0.1;
const SHEET = 0.8;
const LENGTH = 2.4;
/** How far a roof's iron is above the underside you collide with, and how deep its rafters are. */
export const ROOF_HOLLOW = 0.42;
const RAFTER = 0.26;

/** Which way the ribs come one after another; nothing where there are none. */
const RIB_WAY = 'ribWay';
/** Metres across the ribs, metres along them, and how far gone it is with rust, 0..1. */
const SHEET_AT = 'sheetAt';

export const isIron = (c: Collider): c is BoxCollider & { drawAs?: undefined } => c.kind === 'box' && c.surface.material === 'metal' && c.drawAs === undefined;
export const isIronTank = (c: Collider): c is CylinderCollider & { drawAs?: undefined } => c.kind === 'cylinder' && c.surface.material === 'metal' && c.drawAs === undefined && c.radius > 1;

/** A wide thin slab over open air is a roof: iron on a frame, seen from below. */
const isRoof = (box: BoxCollider): boolean => box.yaw === 0 && box.half.y < 0.5 && box.half.y * 2 > ROOF_HOLLOW + 0.1 && Math.min(box.half.x, box.half.z) > 2;

/** The roofs among a map's iron, those that run into each other as one. */
export function ironRoofs(boxes: readonly BoxCollider[]): BoxCollider[] {
  const roofs: BoxCollider[] = [];
  for (const box of boxes.filter(isRoof)) {
    const { center: c, half: h } = box;
    const at = roofs.findIndex((r) => r.center.y === c.y && r.half.y === h.y && r.center.z === c.z && r.half.z === h.z && Math.abs(r.center.x - c.x) <= r.half.x + h.x);
    if (at < 0) {
      roofs.push(box);
      continue;
    }
    const r = roofs[at] as BoxCollider;
    const [lo, hi] = [Math.min(r.center.x - r.half.x, c.x - h.x), Math.max(r.center.x + r.half.x, c.x + h.x)];
    roofs[at] = { ...r, center: { ...r.center, x: (lo + hi) / 2 }, half: { ...r.half, x: (hi - lo) / 2 } };
  }
  return roofs;
}

type Point = [number, number, number];
/** One timber, from corner to corner, and which way its grain runs. */
export interface Beam {
  lo: Point;
  hi: Point;
  along: 0 | 1 | 2;
}

/** What holds a roof up, relative to its middle: rafters the way the iron runs, purlins over them, a board round the edge. */
export function roofFrame(roof: BoxCollider): Beam[] {
  const { x, y, z } = roof.half;
  const beams: Beam[] = [];
  const edge = 0.05;
  const rafters = Math.max(2, Math.round((z * 2) / 2.2) + 1);
  for (let i = 0; i < rafters; i++) {
    const at = -z + edge + 0.06 + ((z * 2 - edge * 2 - 0.12) * i) / (rafters - 1);
    beams.push({ lo: [-x + edge, -y, at - 0.05], hi: [x - edge, -y + RAFTER, at + 0.05], along: 0 });
  }
  const purlins = Math.max(2, Math.round((x * 2) / 1.7) + 1);
  for (let i = 0; i < purlins; i++) {
    const at = -x + edge + 0.05 + ((x * 2 - edge * 2 - 0.1) * i) / (purlins - 1);
    beams.push({ lo: [at - 0.045, -y + RAFTER, -z + edge], hi: [at + 0.045, -y + ROOF_HOLLOW, z - edge], along: 2 });
  }
  for (const side of [-1, 1]) {
    const [near, far] = side < 0 ? [-1, -1 + edge / x] : [1 - edge / x, 1];
    beams.push({ lo: [near * x, -y + 0.06, -z], hi: [far * x, y - 0.05, z], along: 2 });
    const [a, b] = side < 0 ? [-z, -z + edge] : [z - edge, z];
    beams.push({ lo: [-x + edge, -y + 0.06, a], hi: [x - edge, y - 0.05, b], along: 0 });
  }
  return beams;
}

class Sheets {
  readonly position = new Floats();
  readonly normal = new Floats();
  readonly way = new Floats();
  readonly at = new Floats();
  readonly index = new Corners();

  corner(p: Point, n: Point, way: Point, across: number, along: number, rust: number): number {
    this.position.push3(...p);
    this.normal.push3(...n);
    this.way.push3(...way);
    this.at.push3(across, along, rust);
    return this.position.length / 3 - 1;
  }

  /** A flat piece from `o` along `u` and `v`, seen from the side u x v points to, in rows across `v` at the heights and the rust given. */
  piece(o: Point, u: Point, v: Point, normal: Point, ribs: 'u' | 'v' | null, from: number, rows: readonly (readonly [number, number])[]): void {
    const long = Math.hypot(...u);
    const tall = Math.hypot(...v);
    const way = ribs === null ? ([0, 0, 0] as Point) : ribs === 'u' ? (u.map((k) => k / long) as Point) : (v.map((k) => k / tall) as Point);
    let below: [number, number] | null = null;
    for (const [t, rust] of rows) {
      const row = [0, 1].map((s) => {
        const p = o.map((k, i) => k + (u[i] as number) * s + (v[i] as number) * t) as Point;
        const [a, b] = [from + s * long, t * tall];
        return this.corner(p, normal, way, ribs === 'v' ? b : a, ribs === 'v' ? a : b, rust);
      }) as [number, number];
      if (below) {
        this.index.push(below[0], below[1], row[1]);
        this.index.push(below[0], row[1], row[0]);
      }
      below = row;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.position.attribute(3));
    g.setAttribute('normal', this.normal.attribute(3));
    g.setAttribute(RIB_WAY, this.way.attribute(3));
    g.setAttribute(SHEET_AT, this.at.attribute(3));
    g.setIndex(this.index.attribute());
    return g;
  }
}

/** Every sheet of a map's iron as one mesh. A roof's rafters are timber: `roofFrame`. */
export function ironGeometry(boxes: readonly BoxCollider[], tanks: readonly CylinderCollider[], detail: 'full' | 'lite'): THREE.BufferGeometry {
  const all = new Sheets();
  const roofs = ironRoofs(boxes);
  boxes.filter((b) => !isRoof(b)).forEach((box, i) => {
    const { center: c, half: h } = box;
    const [s, k] = [Math.sin(box.yaw), Math.cos(box.yaw)];
    const turn = (x: number, y: number, z: number): Point => [x * k + z * s, y, -x * s + z * k];
    const place = (x: number, y: number, z: number): Point => turn(x, y, z).map((v, a) => v + [c.x, c.y, c.z][a]!) as Point;
    const rows: [number, number][] = [[0, 1], [Math.min(0.45, 0.3 / (h.y * 2)), 0.45], [1, 0.12]];
    const from = i * 37;
    all.piece(place(-h.x, -h.y, h.z), turn(h.x * 2, 0, 0), [0, h.y * 2, 0], turn(0, 0, 1), 'u', from, rows);
    all.piece(place(h.x, -h.y, -h.z), turn(-h.x * 2, 0, 0), [0, h.y * 2, 0], turn(0, 0, -1), 'u', from + 5, rows);
    all.piece(place(h.x, -h.y, h.z), turn(0, 0, -h.z * 2), [0, h.y * 2, 0], turn(1, 0, 0), 'u', from + 11, rows);
    all.piece(place(-h.x, -h.y, -h.z), turn(0, 0, h.z * 2), [0, h.y * 2, 0], turn(-1, 0, 0), 'u', from + 17, rows);
    // Folded over the top the short way.
    const long = h.x >= h.z;
    if (long) all.piece(place(-h.x, h.y, h.z), turn(h.x * 2, 0, 0), turn(0, 0, -h.z * 2), [0, 1, 0], null, from, [[0, 0.35], [0.5, 0.15], [1, 0.35]]);
    else all.piece(place(h.x, h.y, h.z), turn(0, 0, -h.z * 2), turn(-h.x * 2, 0, 0), [0, 1, 0], null, from, [[0, 0.35], [0.5, 0.15], [1, 0.35]]);
    all.piece(place(-h.x, -h.y, -h.z), turn(h.x * 2, 0, 0), turn(0, 0, h.z * 2), [0, -1, 0], null, from, [[0, 1], [1, 1]]);
  });
  for (const roof of roofs) {
    const { center: c, half: h } = roof;
    const [x0, x1, z0, z1] = [c.x - h.x, c.x + h.x, c.z - h.z, c.z + h.z];
    const top = c.y + h.y;
    const under = c.y - h.y + ROOF_HOLLOW;
    const eaves: [number, number][] = [[0, 0.75], [0.12, 0.3], [0.5, 0.4], [0.88, 0.3], [1, 0.75]];
    all.piece([x0, top, z0], [0, 0, z1 - z0], [x1 - x0, 0, 0], [0, 1, 0], 'u', 0, eaves.map(([t, r]) => [t, r] as const));
    all.piece([x0, under, z1], [0, 0, z0 - z1], [x1 - x0, 0, 0], [0, -1, 0], 'u', 0, [[0, 0.7], [0.12, 0.42], [0.5, 0.6], [0.88, 0.42], [1, 0.7]]);
    // The sheet's own edge, out over the board that carries it.
    const lip = 0.05;
    all.piece([x0, top - lip, z1], [x1 - x0, 0, 0], [0, lip, 0], [0, 0, 1], null, 0, [[0, 0.8], [1, 0.4]]);
    all.piece([x1, top - lip, z0], [x0 - x1, 0, 0], [0, lip, 0], [0, 0, -1], null, 0, [[0, 0.8], [1, 0.4]]);
    all.piece([x1, top - lip, z1], [0, 0, z0 - z1], [0, lip, 0], [1, 0, 0], 'u', 0, [[0, 0.8], [1, 0.4]]);
    all.piece([x0, top - lip, z0], [0, 0, z1 - z0], [0, lip, 0], [-1, 0, 0], 'u', 0, [[0, 0.8], [1, 0.4]]);
  }
  for (const { center: c, radius, halfHeight } of tanks) {
    const sides = detail === 'full' ? 56 : 32;
    const tall = halfHeight * 2;
    // Ribs lie round a tank, and it rusts from the ground, under its rim, and where the water stands.
    const rows = [[0, 1], [0.05, 0.6], [0.16, 0.22], [0.62, 0.12], [0.72, 0.35], [0.95, 0.2], [1, 0.6]] as const;
    const rings = rows.map(([t, rust]) =>
      Array.from({ length: sides + 1 }, (_, s) => {
        const a = (s / sides) * Math.PI * 2;
        const n: Point = [Math.sin(a), 0, Math.cos(a)];
        return all.corner([c.x + n[0] * radius, c.y - halfHeight + tall * t, c.z + n[2] * radius], n, [0, 1, 0], tall * t, a * radius, rust);
      }),
    );
    for (let r = 1; r < rings.length; r++) {
      const [lo, hi] = [rings[r - 1]!, rings[r]!];
      for (let s = 0; s < sides; s++) {
        all.index.push(lo[s]!, lo[s + 1]!, hi[s + 1]!);
        all.index.push(lo[s]!, hi[s + 1]!, hi[s]!);
      }
    }
    // The lid: sheets side by side across it, dished with rust at the rim.
    const hub = all.corner([c.x, c.y + halfHeight, c.z], [0, 1, 0], [1, 0, 0], 0, 0, 0.3);
    const rim = Array.from({ length: sides + 1 }, (_, s) => {
      const a = (s / sides) * Math.PI * 2;
      const [x, z] = [Math.sin(a) * radius, Math.cos(a) * radius];
      return all.corner([c.x + x, c.y + halfHeight, c.z + z], [0, 1, 0], [1, 0, 0], x, z, 0.55);
    });
    for (let s = 0; s < sides; s++) all.index.push(hub, rim[s]!, rim[s + 1]!);
  }
  return all.build();
}

/** Zinc gone dull, red oxide where it has worn through. Nothing is read from a picture, so it is the same on every tier. */
export function ironMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.35 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = WETNESS;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute vec3 ${RIB_WAY};
         attribute vec3 ${SHEET_AT};
         varying vec3 vRibWay;
         varying vec3 vSheet;
         varying float vUnder;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vRibWay = normalMatrix * ${RIB_WAY};
         vSheet = ${SHEET_AT};
         vUnder = -normal.y;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uWet;
         varying vec3 vRibWay;
         varying vec3 vSheet;
         varying float vUnder;
         float ironRust = 0.0;
         float ironRib = 0.0;
         float ironHash( vec2 p ) {
           p = fract( p * vec2( 0.1031, 0.1130 ) );
           p += dot( p, p.yx + 33.33 );
           return fract( ( p.x + p.y ) * p.x );
         }
         float ironNoise( vec2 p ) {
           vec2 i = floor( p );
           vec2 f = p - i;
           f = f * f * ( 3.0 - 2.0 * f );
           return mix( mix( ironHash( i ), ironHash( i + vec2( 1.0, 0.0 ) ), f.x ),
             mix( ironHash( i + vec2( 0.0, 1.0 ) ), ironHash( i + 1.0 ), f.x ), f.y );
         }`,
      )
      .replace(
        '#include <map_fragment>',
        `{
           vec2 at = vSheet.xy;
           float wide = max( fwidth( at.x ), fwidth( at.y ) );
           float has = step( 0.25, dot( vRibWay, vRibWay ) );
           // Ribs that a pixel is wider than are not there: they would crawl.
           ironRib = has * ( 1.0 - smoothstep( 0.2, 0.5, fwidth( at.x ) / ${RIB} ) );
           float column = floor( at.x / ${SHEET} );
           float down = at.y / ${LENGTH} + ironHash( vec2( column, 3.0 ) ) * 0.4 * has;
           vec2 sheet = vec2( column, floor( down ) );
           float own = ironHash( sheet + 7.0 );
           // Stains run the way the water does, along the ribs.
           float streak = ironNoise( vec2( at.x * 5.0, at.y * 0.7 ) );
           float blotch = ironNoise( at * 1.3 + own * 17.0 );
           float grain = mix( 0.5, ironNoise( at * 38.0 ), 1.0 - smoothstep( 0.008, 0.03, wide ) );
           // Over the edge of the next sheet: a dark line, and rust that started in it.
           float side = fract( at.x / ${SHEET} ) * ${SHEET};
           float end = fract( down ) * ${LENGTH};
           float lap = has * ( 1.0 - smoothstep( 0.0, 0.012 + wide, side ) ) * min( 1.0, 0.03 / wide );
           float seam = has * ( 1.0 - smoothstep( 0.0, 0.014 + wide, end ) ) * min( 1.0, 0.03 / wide );
           float creep = has * ( exp( -side * 16.0 ) * 0.22 + exp( -end * 5.0 ) * 0.34 * streak );
           ironRust = smoothstep( 0.5, 0.86, vSheet.z * 0.62 + streak * 0.34 + blotch * 0.26 + ( grain - 0.5 ) * 0.3 + creep + ( own - 0.5 ) * 0.3 );
           vec3 zinc = mix( vec3( 0.17, 0.175, 0.17 ), vec3( 0.3, 0.295, 0.275 ), own ) * ( 0.8 + 0.3 * blotch + 0.14 * ( grain - 0.5 ) );
           vec3 oxide = mix( vec3( 0.15, 0.052, 0.022 ), vec3( 0.36, 0.145, 0.06 ), streak * 0.6 + grain * 0.4 );
           vec3 iron = mix( zinc, oxide, ironRust * 0.92 );
           // Dirt lies in the grooves.
           iron *= 1.0 - ironRib * 0.3 * ( 0.5 - 0.5 * cos( at.x * ${(Math.PI * 2) / RIB} ) );
           iron *= 1.0 - 0.6 * max( lap, seam );
           // Nails, a row to a batten, on every other rib.
           vec2 nail = vec2( fract( at.x / ${RIB * 2} ) * ${RIB * 2}, fract( at.y / 0.8 + 0.3 ) * 0.8 ) - vec2( ${RIB}, 0.4 );
           float head = 1.0 - smoothstep( 0.007, 0.011 + wide, length( nail ) );
           iron = mix( iron, oxide * 0.55, head * has * ( 1.0 - smoothstep( 0.006, 0.02, wide ) ) );
           // Red dust on everything that has stood out here, and none of the sky on the side that faces down.
           iron = mix( iron, vec3( 0.33, 0.15, 0.08 ), 0.12 + 0.14 * blotch );
           diffuseColor.rgb *= iron * ( 1.0 - 0.3 * uWet ) * mix( 1.0, 0.75, smoothstep( 0.5, 0.9, vUnder ) );
         }`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.5, 0.95, ironRust ) * ( 1.0 - 0.45 * uWet );')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mix( 0.4, 0.0, ironRust );')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         normal = normalize( normal + vRibWay * ( ironRib * 0.62 * sin( vSheet.x * ${(Math.PI * 2) / RIB} ) ) );`,
      );
  };
  material.customProgramCacheKey = () => 'iron';
  return material;
}
