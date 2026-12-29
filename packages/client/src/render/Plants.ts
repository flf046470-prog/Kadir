import * as THREE from 'three';
import { Rand, SurfaceFlags } from '@kc/core';
import type { Collider, CylinderCollider, PropInstance } from '@kc/core';

/**
 * The small things on the ground — toadstools, wildflowers, crystals, stalagmites — and the giant
 * toadstools players bounce on.
 *
 * They were sculpts cut down to a few hundred flat triangles in one bright colour each, and beside
 * photographed ground and real bark they read as folded paper. The bounce pads were worse: the bare
 * collider, a green drum half a metre high with one small mushroom standing in the middle of it.
 *
 * Each is built here from its own shape, so there is nothing to download and the curved ones are
 * smooth. Every kind is `PLANT_VARIANTS` geometries dealt out between the instances, so a map pays
 * the same draw calls it paid for the sculpts, for fewer triangles.
 */
export const PLANT_VARIANTS = 3;
export const PLANT_KINDS = ['mushroom', 'flower', 'crystal', 'stalagmite'] as const;
export type PlantKind = (typeof PLANT_KINDS)[number];

/** A flat-topped pad: the giant toadstool drawn over a bouncy cylinder. */
export const isBouncePad = (c: Collider): c is CylinderCollider => c.kind === 'cylinder' && (c.surface.flags & SurfaceFlags.Bouncy) !== 0;

export const isPlantKind = (kind: string): kind is PlantKind => (PLANT_KINDS as readonly string[]).includes(kind);

/** The small mushroom `LevelBuilder.mushroom` stands on each pad: the pad is the mushroom now. */
export function standsOnPad(prop: PropInstance, pads: readonly CylinderCollider[]): boolean {
  return prop.kind === 'mushroom' && pads.some((p) => Math.hypot(p.center.x - prop.position.x, p.center.z - prop.position.z) < p.radius);
}

type Rgb = readonly [number, number, number];
type Place = (v: THREE.Vector3) => THREE.Vector3;

const rgb = (hex: number): Rgb => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const shade = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];

interface Station {
  r: number;
  y: number;
  color: Rgb;
}

/** Triangles with shared vertices, so `computeVertexNormals` rounds what should be round. */
class Sculpt {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];

  vertex(p: THREE.Vector3, c: Rgb): number {
    this.positions.push(p.x, p.y, p.z);
    this.colors.push(c[0], c[1], c[2]);
    return this.positions.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  /**
   * A solid of revolution, bottom station first or last as given: outward is to the right of the
   * direction the stations run in, so a stem runs upwards. A station of radius 0 is one point.
   * `wobble` scales the radius, `tone` the colour, by the vertex's place round the ring.
   */
  revolve(stations: readonly Station[], segments: number, place: Place, wobble?: (ring: number, seg: number) => number, tone?: (ring: number, seg: number) => number): void {
    let below: number[] | null = null;
    stations.forEach((s, ring) => {
      const row: number[] = [];
      const count = s.r === 0 ? 1 : segments;
      for (let i = 0; i < count; i++) {
        const a = (i / segments) * Math.PI * 2;
        const r = s.r * (wobble?.(ring, i) ?? 1);
        row.push(this.vertex(place(new THREE.Vector3(Math.sin(a) * r, s.y, Math.cos(a) * r)), shade(s.color, tone?.(ring, i) ?? 1)));
      }
      if (below) {
        for (let i = 0; i < segments; i++) {
          const j = (i + 1) % segments;
          const [a, b] = below.length === 1 ? [below[0], below[0]] : [below[i], below[j]];
          const [c, d] = row.length === 1 ? [row[0], row[0]] : [row[i], row[j]];
          if (a !== b) this.triangle(a as number, b as number, c as number);
          if (c !== d) this.triangle(b as number, d as number, c as number);
        }
      }
      below = row;
    });
  }

  build(flat = false): THREE.BufferGeometry {
    const indexed = new THREE.BufferGeometry();
    indexed.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    indexed.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    indexed.setIndex(this.indices);
    const geometry = flat ? indexed.toNonIndexed() : indexed;
    if (flat) indexed.dispose();
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Moves a part to where it grows: leaning `tilt` towards `yaw`, from `at`. */
function growing(at: THREE.Vector3, yaw: number, tilt: number, scale: number): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), tilt);
  return new THREE.Matrix4().compose(at, q, new THREE.Vector3(scale, scale, scale));
}

interface Toadstool {
  /** The cap's own colours: crown, shoulder, rim. */
  crown: Rgb;
  shoulder: Rgb;
  rim: Rgb;
  gills: Rgb;
  stem: Rgb;
  foot: Rgb;
  warts: number;
  /** Cap height over its radius: a button is 1, an old open one 0.4. */
  dome: number;
}

const TOADSTOOLS: readonly Toadstool[] = [
  // Fly agaric.
  { crown: rgb(0xb02a16), shoulder: rgb(0xb5331a), rim: rgb(0xc8683a), gills: rgb(0xe6dcc4), stem: rgb(0xded4bc), foot: rgb(0x8f7d5e), warts: 11, dome: 0.62 },
  // Penny bun.
  { crown: rgb(0x6b3d1c), shoulder: rgb(0x7d4a24), rim: rgb(0xb98d58), gills: rgb(0xcdbd84), stem: rgb(0xcbb48c), foot: rgb(0x8a7350), warts: 0, dome: 0.8 },
  // Field mushroom.
  { crown: rgb(0xcbb795), shoulder: rgb(0xd6c8aa), rim: rgb(0xe2d8c0), gills: rgb(0x7a5546), stem: rgb(0xd9cfb8), foot: rgb(0x8f7d5e), warts: 0, dome: 0.5 },
];

/** Height of the cap's skin over its rim, for a cap of radius 1. */
const capHeight = (kind: Toadstool, r: number): number => kind.dome * Math.pow(Math.max(0, 1 - r * r), 0.6);

function toadstool(sculpt: Sculpt, kind: Toadstool, rand: Rand, segments: number, height: number, cap: number, place: Place): void {
  const stem = cap * rand.range(0.2, 0.28);
  sculpt.revolve(
    [
      { r: stem * 1.7, y: -0.05, color: kind.foot },
      { r: stem * 1.45, y: height * 0.12, color: mix(kind.foot, kind.stem, 0.6) },
      { r: stem, y: height * 0.45, color: kind.stem },
      { r: stem * 0.92, y: height * 0.95, color: kind.stem },
    ],
    Math.max(6, segments >> 1),
    place,
  );
  const on = (r: number, color: Rgb): Station => ({ r: cap * r, y: height + cap * capHeight(kind, r), color });
  // Gills: every other vertex round the underside is darker, which at this size is the fan of blades.
  sculpt.revolve(
    [
      { r: stem * 0.9, y: height * 0.93, color: shade(kind.gills, 0.55) },
      { r: cap * 0.92, y: height - cap * 0.06, color: kind.gills },
      { r: cap, y: height, color: kind.rim },
      on(0.93, mix(kind.rim, kind.shoulder, 0.6)),
      on(0.72, kind.shoulder),
      on(0.4, kind.crown),
      { r: 0, y: height + cap * kind.dome, color: kind.crown },
    ],
    segments,
    place,
    (ring, i) => (ring >= 1 ? 1 + Math.sin((i / segments) * Math.PI * 2 * 3 + ring) * 0.025 : 1),
    (ring, i) => (ring <= 1 ? (i % 2 === 0 ? 1 : 0.72) : 1),
  );
  for (let i = 0; i < kind.warts; i++) wart(sculpt, kind, rand, cap, height, Math.sqrt((i + 0.4) / kind.warts) * 0.9, i * 2.4, cap * rand.range(0.05, 0.1), place);
}

/** One torn scrap of the veil, lying on the cap. */
function wart(sculpt: Sculpt, kind: Toadstool, rand: Rand, cap: number, height: number, r: number, angle: number, size: number, place: Place): void {
  const at = (x: number, z: number, lift: number): THREE.Vector3 => {
    const q = Math.min(1, Math.hypot(x, z) / cap);
    return place(new THREE.Vector3(x, height + cap * capHeight(kind, q) + lift, z));
  };
  const cx = Math.sin(angle) * r * cap;
  const cz = Math.cos(angle) * r * cap;
  const colour = rgb(0xe9dfc6);
  const middle = sculpt.vertex(at(cx, cz, size * 0.5), colour);
  const ring: number[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const d = size * rand.range(0.75, 1.25);
    ring.push(sculpt.vertex(at(cx + Math.sin(a) * d, cz + Math.cos(a) * d, size * 0.06), shade(colour, 0.82)));
  }
  for (let i = 0; i < 6; i++) sculpt.triangle(ring[i] as number, ring[(i + 1) % 6] as number, middle);
}

function mushrooms(variant: number, lite: boolean): THREE.BufferGeometry {
  const rand = new Rand(9100 + variant);
  const kind = TOADSTOOLS[variant % TOADSTOOLS.length] as Toadstool;
  const sculpt = new Sculpt();
  const count = lite ? 2 : 4;
  for (let i = 0; i < count; i++) {
    const size = i === 0 ? 1 : rand.range(0.4, 0.75);
    const angle = i * 2.4 + variant;
    const out = i === 0 ? 0 : rand.range(0.17, 0.26);
    // Young ones are still closed: a taller, narrower cap on a shorter stem.
    const young = { ...kind, dome: kind.dome * (i === 0 ? 1 : 1.35), warts: Math.min(kind.warts, i > 0 || lite ? 5 : 99) };
    const m = growing(new THREE.Vector3(Math.sin(angle) * out, 0, Math.cos(angle) * out), angle, i === 0 ? 0.06 : 0.22, size);
    toadstool(sculpt, young, rand, lite ? 8 : i === 0 ? 12 : 10, 0.32, i === 0 ? 0.21 : 0.17, (v) => v.applyMatrix4(m));
  }
  return sculpt.build();
}

interface Bloom {
  petal: Rgb;
  base: Rgb;
  centre: Rgb;
  petals: number;
  /** How far the petals lift off flat, radians. */
  cup: number;
}

const BLOOMS: readonly Bloom[] = [
  { petal: rgb(0xc76a94), base: rgb(0x7c2450), centre: rgb(0xb58a2a), petals: 7, cup: 0.35 },
  { petal: rgb(0xe8e2d2), base: rgb(0xd8cf9a), centre: rgb(0xc08a1c), petals: 9, cup: 0.12 },
  { petal: rgb(0x6d62b4), base: rgb(0x39307a), centre: rgb(0xd9cc86), petals: 5, cup: 0.55 },
];

const LEAF = rgb(0x3d5a22);
const LEAF_TIP = rgb(0x64803a);

/** A blade: a strip from `root`, three wide-points long, folded a little along its middle. */
function blade(sculpt: Sculpt, m: THREE.Matrix4, length: number, width: number, droop: number, from: Rgb, to: Rgb): void {
  const row = (t: number, w: number): [number, number] => {
    const z = length * t;
    const y = -droop * t * t;
    const c = mix(from, to, t);
    return [
      sculpt.vertex(new THREE.Vector3(-w, y + w * 0.35, z).applyMatrix4(m), c),
      sculpt.vertex(new THREE.Vector3(w, y + w * 0.35, z).applyMatrix4(m), shade(c, 0.88)),
    ];
  };
  let last = row(0, width * 0.25);
  for (const [t, w] of [[0.35, 0.85], [0.72, 1]] as const) {
    const next = row(t, width * w);
    sculpt.triangle(last[0], next[0], last[1]);
    sculpt.triangle(last[1], next[0], next[1]);
    last = next;
  }
  const tip = sculpt.vertex(new THREE.Vector3(0, -droop, length).applyMatrix4(m), to);
  sculpt.triangle(last[0], tip, last[1]);
}

function flowers(variant: number, lite: boolean): THREE.BufferGeometry {
  const rand = new Rand(9200 + variant);
  const bloom = BLOOMS[variant % BLOOMS.length] as Bloom;
  const sculpt = new Sculpt();
  const stems = lite ? 3 : 7;
  for (let i = 0; i < stems; i++) {
    const angle = i * 2.4 + variant;
    const out = Math.sqrt((i + 0.3) / stems) * 0.2;
    const height = rand.range(0.24, 0.46) * (1 - out * 0.8);
    const lean = rand.range(0.05, 0.12) + out * 0.5;
    const root = new THREE.Vector3(Math.sin(angle) * out, -0.02, Math.cos(angle) * out);
    // The stem bows outwards: more lean the higher it goes.
    const bow: Place = (v) => {
      const t = v.y / height;
      return new THREE.Vector3(root.x + v.x + Math.sin(angle) * lean * t * t, root.y + v.y, root.z + v.z + Math.cos(angle) * lean * t * t);
    };
    sculpt.revolve(
      [0, 0.5, 1].map((t) => ({ r: 0.0065 - t * 0.002, y: height * t, color: mix(LEAF, LEAF_TIP, t * 0.5) })),
      3,
      bow,
    );
    const head = bow(new THREE.Vector3(0, height, 0));
    const size = rand.range(0.05, 0.075);
    const face = growing(head, angle, 0.35 + rand.range(0, 0.5), 1);
    for (let p = 0; p < bloom.petals; p++) {
      const turn = new THREE.Matrix4().makeRotationY((p / bloom.petals) * Math.PI * 2 + rand.range(-0.08, 0.08));
      const lift = new THREE.Matrix4().makeRotationX(-bloom.cup - rand.range(-0.1, 0.1));
      blade(sculpt, face.clone().multiply(turn).multiply(lift), size, (size * 2.1) / bloom.petals, size * 0.12, bloom.base, shade(bloom.petal, rand.range(0.88, 1.06)));
    }
    sculpt.revolve(
      [
        { r: size * 0.24, y: 0, color: shade(bloom.centre, 0.6) },
        { r: size * 0.17, y: size * 0.13, color: bloom.centre },
        { r: 0, y: size * 0.17, color: bloom.centre },
      ],
      6,
      (v) => v.applyMatrix4(face),
    );
  }
  const leaves = lite ? 6 : 14;
  for (let i = 0; i < leaves; i++) {
    const angle = i * 2.4;
    const out = rand.range(0.02, 0.14);
    const m = new THREE.Matrix4()
      .makeTranslation(Math.sin(angle) * out, 0, Math.cos(angle) * out)
      .multiply(new THREE.Matrix4().makeRotationY(angle + rand.range(-0.3, 0.3)))
      .multiply(new THREE.Matrix4().makeRotationX(-rand.range(0.5, 1.15)));
    const length = rand.range(0.14, 0.26);
    blade(sculpt, m, length, 0.018, length * 0.45, shade(LEAF, 0.7), LEAF_TIP);
  }
  return sculpt.build();
}

/** Quartz: six-sided prisms ending in a point that is never quite central. */
function crystals(variant: number, lite: boolean): THREE.BufferGeometry {
  const rand = new Rand(9300 + variant);
  const sculpt = new Sculpt();
  const root = rgb(0x3b4a50);
  const body = rgb(0x7fa9b6);
  const tip = rgb(0xd6e8ec);
  const count = lite ? 6 : 11;
  for (let i = 0; i < count; i++) {
    const first = i < 2;
    const angle = i * 2.4 + variant;
    const out = first ? 0.04 * i : rand.range(0.1, 0.42);
    const length = first ? rand.range(0.5, 0.68) : rand.range(0.16, 0.42) * (1.1 - out);
    const r = length * rand.range(0.15, 0.22);
    const m = growing(new THREE.Vector3(Math.sin(angle) * out, -0.06, Math.cos(angle) * out), angle, first ? 0.12 : 0.25 + out * 1.3, 1);
    const spin = rand.range(0, Math.PI);
    const point = new THREE.Vector3(r * rand.range(-0.35, 0.35), length + r * 1.3, r * rand.range(-0.35, 0.35)).applyMatrix4(m);
    const shoulder = Array.from({ length: 6 }, () => rand.range(-0.35, 0.25) * r);
    const ring = (y: (k: number) => number, scale: number, c: Rgb): number[] =>
      Array.from({ length: 6 }, (_, k) => {
        const a = spin + (k / 6) * Math.PI * 2;
        return sculpt.vertex(new THREE.Vector3(Math.sin(a) * r * scale, y(k), Math.cos(a) * r * scale).applyMatrix4(m), c);
      });
    const low = ring(() => 0, 0.9, root);
    const high = ring((k) => length + (shoulder[k] as number), 1, body);
    const top = sculpt.vertex(point, tip);
    for (let k = 0; k < 6; k++) {
      const n = (k + 1) % 6;
      sculpt.triangle(low[k] as number, low[n] as number, high[k] as number);
      sculpt.triangle(low[n] as number, high[n] as number, high[k] as number);
      sculpt.triangle(high[k] as number, high[n] as number, top);
    }
  }
  return sculpt.build(true);
}

/**
 * Dripstone grown up from a floor. Each has stood under a drip that came and went: swollen in some places
 * and starved in others, never plumb, and rounded off where the drop lands. Smaller ones stand round it.
 */
function stalagmites(variant: number, lite: boolean): THREE.BufferGeometry {
  const rand = new Rand(9400 + variant);
  const sculpt = new Sculpt();
  // Slim and tall, a squat one with a flat splashed top, and a pair grown side by side.
  const [height, radius, blunt] = [[1.85, 0.27, 0.16], [1.55, 0.44, 0.42], [1.8, 0.33, 0.24]][variant % 3] as [number, number, number];
  const turn = rand.range(0, 6);
  const spires = [
    { at: 0, angle: 0, height, r: radius, blunt },
    { at: radius * 1.15, angle: turn, height: height * [0.34, 0.24, 0.72][variant % 3]!, r: radius * 0.68, blunt: 0.2 },
    { at: radius * 1.6, angle: turn + rand.range(1.7, 2.6), height: rand.range(0.22, 0.4), r: radius * 0.5, blunt: 0.3 },
    ...(lite ? [] : [{ at: radius * 1.9, angle: turn + rand.range(3.6, 4.4), height: rand.range(0.14, 0.3), r: radius * 0.42, blunt: 0.3 }]),
  ];
  for (const [n, spire] of spires.entries()) {
    // A headset has the small ones at its foot in fewer: a knee-high knob needs no eight rings.
    const [segments, rings] = lite ? (n === 0 ? [7, 8] : [5, 4]) : [11, 11];
    const swell = Array.from({ length: rings + 1 }, () => rand.range(0.84, 1.14));
    const lobes = Array.from({ length: segments }, () => rand.range(0.88, 1.1));
    const lean = [rand.range(-0.045, 0.045), rand.range(-0.045, 0.045)] as const;
    const stations: Station[] = [];
    for (let k = 0; k <= rings; k++) {
      const t = k / rings;
      // Spread over the floor at the foot, near enough a post above that, and domed.
      const post = spire.blunt + (1 - spire.blunt) * (1 - t) ** 1.25;
      const dome = Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.86) / 0.14) ** 2));
      const foot = 1 + 0.75 * Math.max(0, 1 - t * 9) ** 2;
      stations.push({ r: k === rings ? 0 : spire.r * post * dome * foot * (swell[k] as number), y: spire.height * t - (k === 0 ? 0.08 : 0), color: [1, 1, 1] });
    }
    const [x, z] = [Math.sin(spire.angle) * spire.at, Math.cos(spire.angle) * spire.at];
    sculpt.revolve(
      stations,
      segments,
      (v) => v.add(new THREE.Vector3(x + lean[0] * v.y * v.y, 0, z + lean[1] * v.y * v.y)),
      (ring, i) => 1 + ((lobes[i] as number) - 1) * (1.2 + 0.5 * Math.sin(ring * 1.9 + i)),
    );
  }
  return sculpt.build();
}

const BUILDERS: Record<PlantKind, (variant: number, lite: boolean) => THREE.BufferGeometry> = {
  mushroom: mushrooms,
  flower: flowers,
  crystal: crystals,
  stalagmite: stalagmites,
};

/** One plant, standing on y = 0, the size of the prop at scale 1. */
export function plantGeometry(kind: PlantKind, variant: number, lite: boolean): THREE.BufferGeometry {
  return BUILDERS[kind](variant, lite);
}

/** Termite mounds: the outback's waist-high cover (`LevelBuilder.mound`). */
export const isMound = (c: Collider): c is CylinderCollider & { drawAs: 'mound' } => c.kind === 'cylinder' && c.drawAs === 'mound';

/**
 * A termite mound filling a cylinder of radius 1 and half-height 1: earth carried up a mouthful at a time,
 * so buttresses of different widths, knuckled where each season was added, on a foot the rain has washed
 * smooth. Carved only inwards, and the crown is the cylinder's top, because it is stood on and hidden behind.
 */
export function moundGeometry(variant: number, lite: boolean): THREE.BufferGeometry {
  const rand = new Rand(9600 + variant);
  const sculpt = new Sculpt();
  const segments = lite ? 16 : 32;
  const buttresses = 5 + variant;
  const phase = rand.range(0, 6);
  const profile: [number, number][] = [[1, -1], [1, -0.96], [0.97, -0.86], [0.96, -0.55], [0.95, -0.2], [0.94, 0.15], [0.91, 0.45], [0.86, 0.7], [0.72, 0.88], [0.42, 0.97], [0, 1]];
  const rough = Array.from({ length: segments * profile.length }, () => rand.range(0, 1));
  const deep = Array.from({ length: buttresses }, () => rand.range(0.55, 1));
  sculpt.revolve(
    profile.map(([r, y]) => ({ r, y, color: [1, 1, 1] })),
    segments,
    (v) => v,
    (ring, i) => {
      const turns = ((i / segments) * buttresses + phase + ring * 0.05 + buttresses) % buttresses;
      const groove = Math.pow(0.5 - 0.5 * Math.cos(turns * Math.PI * 2), 2.2) * (deep[Math.floor(turns)] as number);
      const knuckle = 0.5 + 0.5 * Math.sin(ring * 2.3 + Math.floor(turns) * 1.7);
      const foot = ring < 2;
      return 1 - groove * (foot ? 0.03 : 0.14) - (1 - groove) * knuckle * 0.05 - (rough[ring * segments + i] as number) * (foot ? 0.05 : 0.045);
    },
  );
  return sculpt.build();
}

/** The pad's own size in metres while it is modelled; the instance stretches it to its collider. */
const PAD_RADIUS = 1.5;
const PAD_HEIGHT = 0.7;
/** How far below the collider's top the crown lies: the warts stand up to it. */
const PAD_SKIN = 0.025;

/**
 * The giant toadstool, filling a cylinder of radius 1 and half-height 1.
 *
 * Nothing stands outside the cylinder, and the cap is as flat as a cap can be: its top is what a
 * player lands on, so it stays within a few centimetres of the collider's top until it rolls over
 * at the rim. `frost` is a glacier's: the same shape with snow lying on it.
 */
export function bouncePadGeometry(lite: boolean, frost: boolean): THREE.BufferGeometry {
  const rand = new Rand(9500);
  const kind = TOADSTOOLS[0] as Toadstool;
  const sculpt = new Sculpt();
  const segments = lite ? 24 : 48;
  const R = PAD_RADIUS;
  const top = PAD_HEIGHT - PAD_SKIN;
  const snow = rgb(0xe9f1f6);
  const skin = (r: number): number => top - 0.36 * Math.pow(r, 7);
  const at = (r: number, color: Rgb, white: number): Station => ({ r: R * r, y: skin(r), color: frost ? mix(color, snow, white) : color });
  const place: Place = (v) => new THREE.Vector3(v.x / R, (v.y / PAD_HEIGHT) * 2 - 1, v.z / R);
  sculpt.revolve(
    [
      { r: R * 0.46, y: 0, color: kind.foot },
      { r: R * 0.4, y: 0.07, color: mix(kind.foot, kind.stem, 0.7) },
      { r: R * 0.34, y: 0.2, color: kind.stem },
      { r: R * 0.34, y: 0.3, color: kind.stem },
    ],
    segments >> 1,
    place,
    (_, i) => 1 - 0.05 * ((i * 7) % 5) * 0.25,
  );
  const mottle = Array.from({ length: segments }, () => rand.range(0.9, 1.08));
  sculpt.revolve(
    [
      { r: R * 0.33, y: 0.33, color: shade(kind.gills, 0.45) },
      { r: R * 0.65, y: 0.26, color: shade(kind.gills, 0.85) },
      { r: R * 0.95, y: 0.22, color: kind.gills },
      { r: R * 0.992, y: 0.26, color: kind.rim },
      at(0.995, kind.rim, 0),
      at(0.95, kind.shoulder, 0.25),
      at(0.84, kind.shoulder, 0.85),
      at(0.62, kind.crown, 1),
      at(0.32, kind.crown, 1),
      { r: 0, y: top, color: frost ? snow : kind.crown },
    ],
    segments,
    place,
    undefined,
    (ring, i) => (ring <= 2 ? (i % 2 === 0 ? 1 : 0.6) : ring === 9 ? 1 : (mottle[(i + ring * 5) % segments] as number)),
  );
  const cream = rgb(0xe9dfc6);
  const warts = lite ? 14 : 30;
  for (let i = 0; i < warts; i++) {
    const r = Math.sqrt((i + 0.5) / warts) * 0.88;
    const angle = i * 2.39996;
    const size = rand.range(0.05, 0.12) * (1.15 - r * 0.5);
    const c = { x: Math.sin(angle) * r * R, z: Math.cos(angle) * r * R };
    const on = (x: number, z: number, lift: number): THREE.Vector3 => place(new THREE.Vector3(x, Math.min(PAD_HEIGHT, skin(Math.min(1, Math.hypot(x, z) / R)) + lift), z));
    const colour = frost ? snow : cream;
    const rows = [1.05, 0.7].map((k, row) =>
      Array.from({ length: 8 }, (_, j) => {
        const a = (j / 8) * Math.PI * 2;
        const d = size * k * (0.85 + ((j * 5 + i * 3) % 7) * 0.05);
        return sculpt.vertex(on(c.x + Math.sin(a) * d, c.z + Math.cos(a) * d, row === 0 ? -0.004 : PAD_SKIN * 0.8), shade(colour, row === 0 ? 0.68 : 0.92));
      }),
    );
    const middle = sculpt.vertex(on(c.x, c.z, PAD_SKIN), colour);
    const [low, high] = rows as [number[], number[]];
    for (let j = 0; j < 8; j++) {
      const n = (j + 1) % 8;
      sculpt.triangle(low[j] as number, low[n] as number, high[j] as number);
      sculpt.triangle(low[n] as number, high[n] as number, high[j] as number);
      sculpt.triangle(high[j] as number, high[n] as number, middle);
    }
  }
  return sculpt.build();
}

/** Tone and wetness that change across a skin, in the plant's own space so it turns with the plant. */
const GRAIN_NOISE = `
  varying vec3 vPlant;
  float plantHash( vec3 p ) {
    p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
    p += dot( p, p.yxz + 33.33 );
    return fract( ( p.x + p.y ) * p.z );
  }
  float plantNoise( vec3 p ) {
    vec3 i = floor( p );
    vec3 f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( mix( plantHash( i ), plantHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( plantHash( i + vec3( 0, 1, 0 ) ), plantHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
      mix( mix( plantHash( i + vec3( 0, 0, 1 ) ), plantHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( plantHash( i + vec3( 0, 1, 1 ) ), plantHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
      f.z );
  }`;

/** Blotches, and streaks that run down from the crown as a cap's fibres do. */
const SKIN_GRAIN = `
  {
    float around = atan( vPlant.x, vPlant.z );
    float out_ = length( vPlant.xz );
    float blotch = plantNoise( vPlant * PLANT_SCALE );
    float fibre = plantNoise( vec3( around * 26.0, out_ * PLANT_SCALE * 0.6, vPlant.y * PLANT_SCALE ) );
    // Finer than a pixel it can only shimmer, so the pores go as they shrink.
    vec3 fine = vPlant * PLANT_SCALE * 9.0;
    float seen = 1.0 - smoothstep( 0.35, 1.0, length( fwidth( fine ) ) );
    float pores = mix( 0.5, plantNoise( fine ), seen );
    plantGrain = blotch * 0.45 + fibre * 0.35 + pores * 0.2;
    diffuseColor.rgb *= 0.62 + plantGrain * 0.72;
  }`;

/** Veils and flaws inside the stone: cloudy where they are, clear and dark where they are not. */
const CRYSTAL_GRAIN = `
  {
    float veil = plantNoise( vPlant * vec3( 9.0, 4.0, 9.0 ) + 3.0 );
    float flaw = plantNoise( vPlant * vec3( 31.0, 13.0, 31.0 ) );
    plantGrain = veil * 0.65 + flaw * 0.35;
    float cloudy = smoothstep( 0.38, 0.72, plantGrain );
    diffuseColor.rgb = mix( diffuseColor.rgb * 0.5, mix( diffuseColor.rgb, vec3( 0.82, 0.88, 0.9 ), 0.35 ), cloudy );
  }`;

function grained(material: THREE.MeshStandardMaterial, grain: string, roughness: string, key: string, scale = 1): THREE.MeshStandardMaterial {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n varying vec3 vPlant;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vPlant = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n#define PLANT_SCALE ${scale.toFixed(1)}\n${GRAIN_NOISE}\n float plantGrain = 0.5;`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${grain}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n ${roughness}`);
  };
  material.customProgramCacheKey = () => `plant:${key}:${scale}`;
  return material;
}

/**
 * Skin, petal and crystal: colour from the vertices, and a grain laid over it by the shader. Stone
 * is not here: a stalagmite wears the level's own rock.
 */
export function plantMaterial(kind: Exclude<PlantKind, 'stalagmite'> | 'pad'): THREE.MeshStandardMaterial {
  if (kind === 'crystal') {
    // Glass takes nearly all its look from what it reflects; the little light of its own keeps it
    // from going black in a cave, where there is almost nothing to reflect.
    const glass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0, envMapIntensity: 1.7, emissive: 0x08161c, flatShading: true });
    return grained(glass, CRYSTAL_GRAIN, 'roughnessFactor += plantGrain * 0.22;', 'crystal');
  }
  if (kind === 'flower') return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
  const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0 });
  // A pad's geometry is a unit cylinder over a metre and a half across; a small cap is 0.2 m.
  return grained(skin, SKIN_GRAIN, 'roughnessFactor = clamp( roughnessFactor + ( 0.55 - plantGrain ) * 0.7, 0.22, 0.95 );', 'skin', kind === 'pad' ? 7 : 28);
}
