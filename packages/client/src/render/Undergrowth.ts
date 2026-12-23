import * as THREE from 'three';
import { Rand, SurfaceFlags, colliderBottom, colliderTop, fractalNoise2, heightfieldHeight, heightfieldMaxX, heightfieldMaxZ, heightfieldNormal, vec3 } from '@kc/core';
import type { BoxCollider, Collider, HeightfieldCollider, LevelDef, SurfaceMaterial } from '@kc/core';
import { loadScan } from './scan.js';
import type { PerformanceProfile } from '../platform/Platform.js';
import { UNDERGROWTH_ATLAS } from './undergrowthAtlas.js';
import type { AtlasCell } from './undergrowthAtlas.js';

/**
 * What grows and lies on the ground: ferns, seedlings, tufts, moss, dead leaves, sticks.
 *
 * A player on all fours has their eyes 60 cm over it. Every picture is a photographed plant
 * (`tools/blender/plants.py`), one atlas a map; every plant is put together here from cards and bent
 * strips of it, cut to the outline the atlas gives, so no two are alike and little empty card is drawn.
 *
 *   * **Nobody can hide in it.** It has no collider, so nothing of it stands higher than
 *     `UNDERGROWTH_TALLEST` over the ground it grows from.
 *   * **It stands on the ground that collides.** Heights come from the floors themselves, and it keeps off
 *     whatever stands or lies on them.
 *   * **It is thick where feet do not go**: against trunks, rocks and walls, in clumps in the open, thin
 *     along the ways between places, gone where something happens (`bareSpots`).
 *
 * All of it is arithmetic on the level's seed: the same plants for everybody. Two layers, because what is
 * a few centimetres high is only worth drawing close by. Without its atlas nothing is drawn.
 */

/** Nothing here reaches higher over the ground than this, in metres. */
export const UNDERGROWTH_TALLEST = 0.34;

export type Biome = keyof typeof UNDERGROWTH_ATLAS;

const BIOMES: Readonly<Record<string, Biome>> = { 'jungle-world': 'jungle', 'outback-station': 'outback', 'glacier-world': 'glacier' };
export const biomeFor = (levelId: string): Biome | null => BIOMES[levelId] ?? null;

type LayerName = 'low' | 'tall';

interface LayerSpec {
  /** Metres between the places something may grow. */
  step: number;
  /** Gone by this far off, starting to go at three quarters of it. */
  until: number;
  /** Side of the squares it is cut into, for drawing only what is in view. */
  square: number;
}

const LAYERS: Readonly<Record<LayerName, LayerSpec>> = {
  low: { step: 0.62, until: 13, square: 6 },
  tall: { step: 0.85, until: 27, square: 7 },
};

/** How much of it there is: a headset and the low tiers have the least. 0 is none. */
export function undergrowthShare(profile: Pick<PerformanceProfile, 'foliageBudget' | 'textureDetail'>): number {
  if (profile.textureDetail === 'none') return 0;
  return Math.min(1, 0.45 + profile.foliageBudget / 400);
}

// --- the ground -----------------------------------------------------------------------------------

interface Floor {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  material: SurfaceMaterial;
  collider: Collider;
  height(x: number, z: number): number;
}

/** What grows on each kind of ground, as a share of what grows on soil. */
const FERTILE: Partial<Record<SurfaceMaterial, number>> = { dirt: 1, foliage: 1, redEarth: 1, sand: 0.35, rock: 0.4, stone: 0.4, redRock: 0.4, snow: 0.5 };

/** Ground wide enough to be ground: terrain, and the tops of the big flat boxes. */
function floorsOf(level: LevelDef): Floor[] {
  const floors: Floor[] = [];
  for (const c of level.colliders) {
    if (FERTILE[c.surface.material] === undefined || (c.surface.flags & SurfaceFlags.Bouncy) !== 0) continue;
    if (c.kind === 'heightfield') {
      floors.push({ minX: c.minX, maxX: heightfieldMaxX(c), minZ: c.minZ, maxZ: heightfieldMaxZ(c), material: c.surface.material, collider: c, height: (x, z) => heightfieldHeight(c, x, z) });
    } else if (c.kind === 'box' && c.yaw === 0 && !c.drawAs && c.half.x * c.half.z > 60 && c.half.y < Math.min(c.half.x, c.half.z)) {
      const top = c.center.y + c.half.y;
      // A slab above head height is a roof or a wall's top.
      if (top > 1) continue;
      floors.push({ minX: c.center.x - c.half.x, maxX: c.center.x + c.half.x, minZ: c.center.z - c.half.z, maxZ: c.center.z + c.half.z, material: c.surface.material, collider: c, height: () => top });
    }
  }
  return floors;
}

export interface BareSpot {
  x: number;
  y: number;
  z: number;
  radius: number;
}

/** Where something happens on the ground, and nothing may grow in its way or over it. */
export function bareSpots(level: LevelDef): BareSpot[] {
  const spots: BareSpot[] = [];
  const add = (p: { x: number; y: number; z: number }, radius: number): void => void spots.push({ x: p.x, y: p.y, z: p.z, radius });
  for (const s of level.spawns) add(s.position, 1.6);
  for (const c of level.checkpoints) add(c.position, Math.min(c.radius, 2.5));
  for (const b of level.bodies ?? []) add(b.position, 0.8);
  for (const a of level.arenas ?? []) add(a.center, a.radius * 1.42 + 1);
  for (const b of level.boards ?? []) add(b.foot, 1.5);
  for (const z of level.zones) for (const e of z.exits ?? []) for (const p of [e.foot, e.top]) add(p, 2);
  for (const s of level.secrets ?? []) add(s.position, 0.6);
  if (level.crossing) {
    const { banks, bankHalf } = level.crossing;
    for (const t of [0, 0.25, 0.5, 0.75, 1]) add(vec3(banks[0].x + (banks[1].x - banks[0].x) * t, banks[0].y, banks[0].z + (banks[1].z - banks[0].z) * t), bankHalf.across + 1.5);
  }
  return spots;
}

/** Cells of the maps below, in metres. */
const GRID = 0.5;
/** How far from a wall or a trunk anything still knows it is there. */
const NEAR = 3;

/**
 * For one floor: how far each place on it is from the nearest thing standing on it (0 inside), and how
 * worn it is (0–1), both on a half-metre grid.
 */
class FloorMap {
  private readonly cols: number;
  private readonly rows: number;
  private readonly away: Float32Array;
  private readonly wear: Float32Array;

  constructor(
    private readonly floor: Floor,
    level: LevelDef,
    spots: readonly BareSpot[],
  ) {
    this.cols = Math.ceil((floor.maxX - floor.minX) / GRID) + 1;
    this.rows = Math.ceil((floor.maxZ - floor.minZ) / GRID) + 1;
    this.away = new Float32Array(this.cols * this.rows).fill(NEAR);
    this.wear = new Float32Array(this.cols * this.rows);
    for (const c of level.colliders) if (c !== floor.collider) this.standing(c);
    for (const p of level.pools ?? []) {
      const [x, z] = [(p.minX + p.maxX) / 2, (p.minZ + p.maxZ) / 2];
      this.stamp(p.minX, p.maxX, p.minZ, p.maxZ, (px, pz) => Math.hypot(Math.max(0, Math.abs(px - x) - (p.maxX - p.minX) / 2), Math.max(0, Math.abs(pz - z) - (p.maxZ - p.minZ) / 2)), p.bottomY - 1, p.surfaceY + 0.1);
    }
    this.trodden(level, spots);
  }

  /** `reach` past a rectangle, every grid point's distance from what is in it, where it meets this floor. */
  private stamp(minX: number, maxX: number, minZ: number, maxZ: number, distance: (x: number, z: number) => number, bottom: number, top: number): void {
    const { floor } = this;
    const i0 = Math.max(0, Math.ceil((minX - NEAR - floor.minX) / GRID));
    const i1 = Math.min(this.cols - 1, Math.floor((maxX + NEAR - floor.minX) / GRID));
    const j0 = Math.max(0, Math.ceil((minZ - NEAR - floor.minZ) / GRID));
    const j1 = Math.min(this.rows - 1, Math.floor((maxZ + NEAR - floor.minZ) / GRID));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = floor.minX + i * GRID;
        const z = floor.minZ + j * GRID;
        const at = j * this.cols + i;
        const d = distance(x, z);
        if (d >= (this.away[at] as number)) continue;
        const ground = floor.height(Math.min(floor.maxX, x), Math.min(floor.maxZ, z));
        // Clear overhead, or buried: not in the way of anything 30 cm tall.
        if (top < ground + 0.03 || bottom > ground + 0.6) continue;
        this.away[at] = d;
      }
    }
  }

  private standing(c: Collider): void {
    const bottom = colliderBottom(c);
    const top = colliderTop(c);
    if (c.kind === 'heightfield') {
      // Two pieces of ground meet along an edge; neither stands on the other.
      return;
    }
    const { x, y, z } = c.center;
    if (c.kind === 'cylinder') {
      this.stamp(x - c.radius, x + c.radius, z - c.radius, z + c.radius, (px, pz) => Math.max(0, Math.hypot(px - x, pz - z) - c.radius), bottom, top);
    } else if (c.kind === 'sphere') {
      // Its outline where it comes out of the ground, not at its waist.
      const ground = this.floor.height(Math.min(this.floor.maxX, Math.max(this.floor.minX, x)), Math.min(this.floor.maxZ, Math.max(this.floor.minZ, z)));
      const cut = Math.sqrt(Math.max(0, c.radius ** 2 - Math.max(0, y - ground) ** 2));
      this.stamp(x - cut, x + cut, z - cut, z + cut, (px, pz) => Math.max(0, Math.hypot(px - x, pz - z) - cut), bottom, top);
    } else {
      const s = Math.sin(c.yaw);
      const k = Math.cos(c.yaw);
      const ex = Math.abs(k) * c.half.x + Math.abs(s) * c.half.z;
      const ez = Math.abs(s) * c.half.x + Math.abs(k) * c.half.z;
      const box: BoxCollider = c;
      this.stamp(x - ex, x + ex, z - ez, z + ez, (px, pz) => {
        const dx = px - x;
        const dz = pz - z;
        return Math.hypot(Math.max(0, Math.abs(dx * k - dz * s) - box.half.x), Math.max(0, Math.abs(dx * s + dz * k) - box.half.z));
      }, bottom, top);
    }
  }

  /** The ways between places, trodden thin, and the places themselves, bare. */
  private trodden(level: LevelDef, spots: readonly BareSpot[]): void {
    const { floor } = this;
    const mark = (ax: number, az: number, bx: number, bz: number, bare: number, fade: number, most: number): void => {
      const reach = bare + fade;
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach - floor.minX) / GRID));
      const i1 = Math.min(this.cols - 1, Math.floor((Math.max(ax, bx) + reach - floor.minX) / GRID));
      const j0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach - floor.minZ) / GRID));
      const j1 = Math.min(this.rows - 1, Math.floor((Math.max(az, bz) + reach - floor.minZ) / GRID));
      const dx = bx - ax;
      const dz = bz - az;
      const long = dx * dx + dz * dz;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = floor.minX + i * GRID;
          const z = floor.minZ + j * GRID;
          const t = long === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / long));
          const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
          const w = most * Math.min(1, Math.max(0, 1 - (d - bare) / fade));
          const at = j * this.cols + i;
          if (w > (this.wear[at] as number)) this.wear[at] = w;
        }
      }
    };
    const near = level.spawns.filter((s) => s.position.x > floor.minX && s.position.x < floor.maxX && s.position.z > floor.minZ && s.position.z < floor.maxZ && Math.abs(s.position.y - floor.height(s.position.x, s.position.z)) < 2);
    for (const a of near) {
      const others = near.filter((b) => b !== a).sort((p, q) => Math.hypot(p.position.x - a.position.x, p.position.z - a.position.z) - Math.hypot(q.position.x - a.position.x, q.position.z - a.position.z));
      for (const b of others.slice(0, 2)) mark(a.position.x, a.position.z, b.position.x, b.position.z, 0.5, 1.6, 0.8);
    }
    for (const s of spots) {
      if (s.x < floor.minX - 9 || s.x > floor.maxX + 9 || s.z < floor.minZ - 9 || s.z > floor.maxZ + 9) continue;
      const ground = floor.height(Math.min(floor.maxX, Math.max(floor.minX, s.x)), Math.min(floor.maxZ, Math.max(floor.minZ, s.z)));
      if (Math.abs(s.y - ground) > 2.5) continue;
      mark(s.x, s.z, s.x, s.z, s.radius, 1.2, 1);
    }
  }

  private read(map: Float32Array, x: number, z: number): number {
    const gx = Math.min(this.cols - 1.001, Math.max(0, (x - this.floor.minX) / GRID));
    const gz = Math.min(this.rows - 1.001, Math.max(0, (z - this.floor.minZ) / GRID));
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const at = j * this.cols + i;
    const u = gx - i;
    const v = gz - j;
    return ((map[at] as number) * (1 - u) + (map[at + 1] as number) * u) * (1 - v) + ((map[at + this.cols] as number) * (1 - u) + (map[at + this.cols + 1] as number) * u) * v;
  }

  distance(x: number, z: number): number {
    return this.read(this.away, x, z);
  }

  worn(x: number, z: number): number {
    return this.read(this.wear, x, z);
  }
}

// --- the plants -----------------------------------------------------------------------------------

/** Everything one square of one layer is made of. Local to `x`, `y`, `z`. */
class Patchwork {
  readonly at: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  /** Tint in the first three, how far the wind takes it in the fourth. */
  readonly grows: number[] = [];
  /** Height over its own root, for sinking into the ground with distance. */
  readonly rises: number[] = [];
  readonly index: number[] = [];

  constructor(
    readonly x: number,
    readonly y: number,
    readonly z: number,
  ) {}

  vertex(x: number, y: number, z: number, u: number, v: number, n: Vec, tint: Tint, light: number, sway: number, rise: number): number {
    this.at.push(x - this.x, y - this.y, z - this.z);
    this.normals.push(n[0] * 127, n[1] * 127, n[2] * 127, 0);
    this.uvs.push(u * 65535, v * 65535);
    this.grows.push(Math.min(255, tint[0] * light * 170), Math.min(255, tint[1] * light * 170), Math.min(255, tint[2] * light * 170), sway * 255);
    this.rises.push(Math.max(0, Math.min(255, (rise / UNDERGROWTH_TALLEST) * 255)));
    return this.at.length / 3 - 1;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.at), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.normals), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(this.uvs), 2, true));
    g.setAttribute('grow', new THREE.BufferAttribute(new Uint8Array(this.grows), 4, true));
    g.setAttribute('rise', new THREE.BufferAttribute(new Uint8Array(this.rises), 1, true));
    g.setIndex(this.index);
    return g;
  }
}

type Vec = [number, number, number];
type Tint = readonly [number, number, number];

interface Spot {
  into: Patchwork;
  rand: Rand;
  x: number;
  y: number;
  z: number;
  /** The ground's own normal here. */
  up: Vec;
  /** The ground anywhere near. */
  ground(x: number, z: number): number;
  tint: Tint;
  /** 0 in the open to 1 against something: less sky reaches it. */
  shade: number;
}

/** The outline between two heights (0–1 of the picture), as far left and right as anything in it reaches. */
function reach(cell: AtlasCell, from: number, to: number): [number, number] {
  let left = 1;
  let right = 0;
  const n = cell.hull.length;
  for (let b = Math.max(0, Math.floor(from * n + 1e-6)); b < Math.min(n, Math.ceil(to * n - 1e-6)); b++) {
    const [l, r] = cell.hull[b] as readonly [number, number];
    left = Math.min(left, l);
    right = Math.max(right, r);
  }
  return left > right ? [0.5, 0.5] : [left, right];
}

/** The outline a strip of `n` pieces is cut to: never inside the picture at any of its joints. */
const outlines = new Map<AtlasCell, [number, number][][]>();
function outline(cell: AtlasCell, n: number): [number, number][] {
  let all = outlines.get(cell);
  if (!all) outlines.set(cell, (all = []));
  let cut = all[n];
  if (!cut) {
    cut = [];
    for (let k = 0; k <= n; k++) cut.push(reach(cell, Math.max(0, (k - 1) / n), Math.min(1, (k + 1) / n)));
    all[n] = cut;
  }
  return cut;
}

/**
 * A picture along a line of points, foot first: a leaf, a frond, a stick, a card of grass. `side` is which
 * way it is wide, `tilt` how much of its lighting normal is its own rather than the ground's.
 */
function strip(spot: Spot, cell: AtlasCell, line: readonly Vec[], side: Vec, wide: number, own: Vec, dark = 0.5, sway = 0.5, mirrored = false): void {
  const { into, up, tint } = spot;
  const n = line.length - 1;
  const cut = outline(cell, n);
  const normal: Vec = [up[0] * 0.75 + own[0] * 0.55, up[1] * 0.75 + own[1] * 0.55, up[2] * 0.75 + own[2] * 0.55];
  const long = Math.hypot(...normal) || 1;
  normal[0] /= long;
  normal[1] /= long;
  normal[2] /= long;
  const foot = spot.y;
  let last = -1;
  for (let k = 0; k <= n; k++) {
    const p = line[k] as Vec;
    const t = k / n;
    const light = (dark + (1 - dark) * Math.min(1, t * 1.5)) * (1 - spot.shade * 0.3);
    const v = cell.v[1] + (cell.v[0] - cell.v[1]) * t;
    const [l, r] = cut[k] as [number, number];
    const a = into.index;
    let first = -1;
    for (const edge of [l, r]) {
      const across = (mirrored ? 0.5 - edge : edge - 0.5) * wide;
      const id = into.vertex(p[0] + side[0] * across, p[1] + side[1] * across, p[2] + side[2] * across, cell.u[0] + (cell.u[1] - cell.u[0]) * edge, v, normal, tint, light, sway * t * t, p[1] - foot);
      if (first < 0) first = id;
    }
    if (last >= 0) a.push(last, last + 1, first, last + 1, first + 1, first);
    last = first;
  }
}

const TAU = Math.PI * 2;

/** A picture lying on the ground, seen from above: eight sided, following the ground, humped by `hump`. */
function lying(spot: Spot, cell: AtlasCell, size: number, lift: number, hump: number): void {
  const { into, rand, x, z, up, tint } = spot;
  const turn = rand.range(0, TAU);
  const [ku, kv] = [Math.cos(turn), Math.sin(turn)];
  const wide = cell.wide * size;
  const tall = cell.tall * size;
  const light = 1 - spot.shade * 0.3;
  const put = (a: number, b: number, h: number, l: number): number => {
    const px = x + (a - 0.5) * wide * ku + (b - 0.5) * tall * kv;
    const pz = z - (a - 0.5) * wide * kv + (b - 0.5) * tall * ku;
    const g = spot.ground(px, pz);
    return into.vertex(px, g + h, pz, cell.u[0] + (cell.u[1] - cell.u[0]) * a, cell.v[0] + (cell.v[1] - cell.v[0]) * b, up, tint, light * l, 0, h);
  };
  const middle = put(0.5, 0.5, lift + hump, 1);
  let first = -1;
  let last = -1;
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * TAU;
    const id = put(0.5 + Math.cos(a) * 0.541, 0.5 + Math.sin(a) * 0.541, lift, 1);
    if (first < 0) first = id;
    // Wound to face up, whichever way it is turned.
    if (last >= 0) into.index.push(middle, id, last);
    last = id;
  }
  into.index.push(middle, first, last);
}

/** `count` leaves out of one root: `long` metres each, rising at `rise` and bending over by `bend`. */
function rosette(spot: Spot, cells: readonly AtlasCell[], count: number, long: number, rise: number, bend: number, pieces: number, foot = 0, sway = 0.4): void {
  const { rand, x, y, z } = spot;
  const start = rand.range(0, TAU);
  for (let i = 0; i < count; i++) {
    const cell = rand.pick(cells);
    const a = start + (i / count) * TAU + rand.range(-0.35, 0.35);
    const l = long * rand.range(0.7, 1.1);
    const [s, c] = [Math.sin(a), Math.cos(a)];
    const up = rise * rand.range(0.75, 1.25);
    const line: Vec[] = [];
    let r = 0.004;
    let h = foot;
    let e = up;
    line.push([x + s * r, y + h, z + c * r]);
    for (let k = 1; k <= pieces; k++) {
      r += (Math.cos(e) * l) / pieces;
      h += (Math.sin(e) * l) / pieces;
      const px = x + s * r;
      const pz = z + c * r;
      const g = spot.ground(px, pz);
      line.push([px, Math.min(spot.y + UNDERGROWTH_TALLEST, g + UNDERGROWTH_TALLEST, Math.max(g + 0.012, y + h)), pz]);
      e -= bend / pieces;
    }
    // Rolled a little about its own length, so its two halves catch the light differently.
    const roll = rand.range(-0.45, 0.45);
    const side: Vec = [c * Math.cos(roll), Math.sin(roll), -s * Math.cos(roll)];
    strip(spot, cell, line, side, (cell.wide / cell.tall) * l, [s * 0.6, 0.4, c * 0.6], 0.5, sway, rand.bool());
  }
}

/** Upright pictures crossed through one root, each leaning its own way. */
function crossed(spot: Spot, cells: readonly AtlasCell[], count: number, size: number, sway = 0.7, dark = 0.42): void {
  const { rand, x, y, z } = spot;
  const start = rand.range(0, Math.PI);
  for (let i = 0; i < count; i++) {
    const cell = rand.pick(cells);
    const a = start + (i / count) * Math.PI + rand.range(-0.25, 0.25);
    const [s, c] = [Math.sin(a), Math.cos(a)];
    const grown = Math.min(size * rand.range(0.8, 1.15), (UNDERGROWTH_TALLEST - 0.02) / cell.tall);
    const h = cell.tall * grown;
    const lean = rand.range(-0.3, 0.3) * h;
    const off = rand.range(-0.03, 0.03);
    // Its foot is a hand's breadth wide and the ground slopes: sunk in by a centimetre.
    const at = (t: number, push: number): Vec => [x + c * (off + push), y - 0.012 + h * t, z - s * (off + push)];
    strip(spot, cell, [at(0, 0), at(0.55, lean * 0.35), at(1, lean)], [s, 0, c], cell.wide * grown, [c * Math.sign(lean || 1) * 0.5, 0.3, -s * Math.sign(lean || 1) * 0.5], dark, sway, rand.bool());
  }
}

/** Single leaves lying about, each its own way up. */
function strewn(spot: Spot, cells: readonly AtlasCell[], count: number, spread: number, size: number, lift: number): void {
  const { rand } = spot;
  for (let i = 0; i < count; i++) {
    const cell = rand.pick(cells);
    const a = rand.range(0, TAU);
    const r = spread * Math.sqrt(rand.next());
    const x = spot.x + Math.sin(a) * r;
    const z = spot.z + Math.cos(a) * r;
    const turn = rand.range(0, TAU);
    const l = cell.tall * size * rand.range(0.7, 1.2);
    const [s, c] = [Math.sin(turn), Math.cos(turn)];
    const low = lift * rand.range(0.4, 1);
    const end: Vec = [x + s * l, 0, z + c * l];
    end[1] = spot.ground(end[0], end[2]) + low + rand.range(0, 0.35) * l * (lift > 0.02 ? 0.4 : 1);
    const roll = rand.range(-0.35, 0.35);
    strip(spot, cell, [[x, spot.ground(x, z) + low, z], end], [c, roll, -s], (cell.wide / cell.tall) * l, [0, 1, 0], 0.85, 0.05, rand.bool());
  }
}

/** A stick on the ground, propped a finger's breadth off it here and there. */
function stick(spot: Spot, cell: AtlasCell, long: number): void {
  const { rand } = spot;
  const a = rand.range(0, TAU);
  const [s, c] = [Math.sin(a), Math.cos(a)];
  const line: Vec[] = [];
  for (const t of [-0.5, 0, 0.5]) {
    const x = spot.x + s * long * t;
    const z = spot.z + c * long * t;
    line.push([x, spot.ground(x, z) + 0.012 + rand.range(0, 0.02), z]);
  }
  strip(spot, cell, line, [c, 0, -s], (cell.wide / cell.tall) * long, [0, 1, 0], 0.95, 0, rand.bool());
}

type Grow = (spot: Spot, lush: number) => void;

interface Kind {
  layer: LayerName;
  /** How common it is on open ground, and beside something. */
  open: number;
  near: number;
  /** How large its clumps are, in metres, and how much of the ground they leave out (−1 to 1). */
  clump: number;
  gap: number;
  /** Clear ground it needs round its root. */
  room: number;
  grow: Grow;
}

const J = UNDERGROWTH_ATLAS.jungle;
const O = UNDERGROWTH_ATLAS.outback;
const G = UNDERGROWTH_ATLAS.glacier;

const KINDS: Readonly<Record<Biome, readonly Kind[]>> = {
  jungle: [
    { layer: 'low', open: 0.5, near: 1.3, clump: 9, gap: -0.25, room: 0.05, grow: (s) => lying(s, s.rand.pick([J.litter0, J.litter1]), s.rand.range(0.7, 1.35), 0.012, 0.03) },
    { layer: 'low', open: 0.3, near: 0.9, clump: 6, gap: 0.05, room: 0.02, grow: (s) => lying(s, s.rand.pick([J.moss0, J.moss1]), s.rand.range(0.8, 2), 0.01, 0.025) },
    { layer: 'low', open: 0.4, near: 0.4, clump: 12, gap: -0.6, room: 0.1, grow: (s) => strewn(s, [J.dead0, J.dead1, J.dead2, J.dockDry], s.rand.int(2, 6), 0.45, 0.85, 0.01) },
    { layer: 'low', open: 0.45, near: 0.7, clump: 5, gap: 0.05, room: 0.08, grow: (s) => strewn(s, [J.trefoil0, J.trefoil1], s.rand.int(7, 13), 0.2, 1.15, 0.05) },
    { layer: 'low', open: 0.35, near: 0.6, clump: 7, gap: 0, room: 0.06, grow: (s) => rosette(s, [J.lion0, J.lion1], s.rand.int(4, 7), 0.15, 0.35, 0.5, 2) },
    { layer: 'low', open: 0.45, near: 0.5, clump: 6, gap: -0.1, room: 0.04, grow: (s) => crossed(s, [J.tuft0, J.tuft1, J.tuft2], 2, s.rand.range(0.55, 0.95)) },
    { layer: 'low', open: 0.18, near: 0.3, clump: 5, gap: 0.1, room: 0.05, grow: (s) => crossed(s, [J.celandine0, J.celandine1, J.sorrel], 2, s.rand.range(0.7, 1)) },
    { layer: 'low', open: 0.16, near: 0.35, clump: 14, gap: -0.8, room: 0.1, grow: (s) => stick(s, s.rand.pick([J.stick0, J.stick1, J.stick2, J.bark1]), s.rand.range(0.25, 0.7)) },
    { layer: 'tall', open: 0.5, near: 1.1, clump: 10, gap: 0, room: 0.12, grow: (s, lush) => rosette(s, [J.fern0, J.fern1, J.fern2, J.fern3], Math.round(4 + lush * 4), s.rand.range(0.32, 0.56), 1, 1.75, 3, 0, 0.6) },
    { layer: 'tall', open: 0.4, near: 0.8, clump: 8, gap: 0, room: 0.08, grow: (s, lush) => rosette(s, [J.dock0, J.dock1, J.dock2, J.dock3, J.dockDry], Math.round(3 + lush * 3), s.rand.range(0.16, 0.27), 0.95, 1.1, 2) },
    { layer: 'tall', open: 0.35, near: 0.35, clump: 9, gap: 0.05, room: 0.06, grow: (s) => seedling(s, [J.oval0, J.oval1, J.oval2], J.stick1) },
    { layer: 'tall', open: 0.6, near: 0.4, clump: 8, gap: 0, room: 0.05, grow: (s, lush) => crossed(s, [J.tuft0, J.tuft1, J.tuft2, J.tuft0, J.blades1], Math.round(2 + lush), s.rand.range(0.95, 1.5)) },
    { layer: 'tall', open: 0.14, near: 0.4, clump: 6, gap: 0.1, room: 0.06, grow: (s) => crossed(s, [J.nettle0, J.nettle1], 2, s.rand.range(0.9, 1.4)) },
    { layer: 'tall', open: 0.15, near: 0.1, clump: 7, gap: 0.1, room: 0.05, grow: (s) => crossed(s, [J.blades0, J.blades1], 2, s.rand.range(0.8, 1.1), 1) },
  ],
  outback: [
    { layer: 'low', open: 0.1, near: 0.6, clump: 9, gap: 0.05, room: 0.05, grow: (s) => lying(s, s.rand.pick([O.litter0, O.litter1]), s.rand.range(0.6, 1.15), 0.012, 0.02) },
    { layer: 'low', open: 0.35, near: 0.6, clump: 10, gap: -0.3, room: 0.1, grow: (s) => strewn(s, [O.gum0, O.gum1, O.gum3], s.rand.int(2, 6), 0.45, 0.95, 0.008) },
    { layer: 'low', open: 0.16, near: 0.4, clump: 12, gap: -0.5, room: 0.1, grow: (s) => stick(s, s.rand.pick([O.stick0, O.stick1, O.stick2, O.bark0, O.bark1]), s.rand.range(0.2, 0.7)) },
    { layer: 'low', open: 0.3, near: 0.5, clump: 7, gap: 0, room: 0.04, grow: (s) => crossed(s, [O.straw1, O.straw2, O.straw3], 2, s.rand.range(0.4, 0.75)) },
    { layer: 'tall', open: 0.75, near: 0.7, clump: 13, gap: 0, room: 0.08, grow: (s, lush) => crossed(s, [O.tussock0, O.tussock1, O.straw1, O.straw0], Math.round(3 + lush), s.rand.range(0.75, 1.3)) },
    { layer: 'tall', open: 0.35, near: 0.6, clump: 8, gap: 0, room: 0.05, grow: (s) => crossed(s, [O.straw0, O.straw1, O.straw2], 2, s.rand.range(0.7, 1.1)) },
    { layer: 'tall', open: 0.12, near: 0.35, clump: 11, gap: 0.05, room: 0.1, grow: (s, lush) => crossed(s, [O.rooibos0, O.rooibos1], Math.round(2 + lush), s.rand.range(0.75, 1.1), 0.4) },
    { layer: 'tall', open: 0.06, near: 0.22, clump: 9, gap: 0.05, room: 0.08, grow: (s) => crossed(s, [O.searsia0], 2, s.rand.range(0.35, 0.5), 0.4) },
  ],
  glacier: [
    { layer: 'low', open: 0.02, near: 0.1, clump: 8, gap: 0, room: 0.05, grow: (s) => stick(s, s.rand.pick([G.stick0, G.stick1]), s.rand.range(0.2, 0.5)) },
    { layer: 'tall', open: 0.05, near: 0.3, clump: 7, gap: 0.05, room: 0.05, grow: (s) => crossed(s, [G.straw0, G.straw1, G.straw2, G.straw3], 2, s.rand.range(0.5, 0.9)) },
    { layer: 'tall', open: 0.01, near: 0.08, clump: 9, gap: 0.05, room: 0.08, grow: (s) => crossed(s, [G.rooibos1], 2, s.rand.range(0.6, 1), 0.3) },
  ],
};

/** A tree a hand high: a stem and a few leaves round the top of it. */
function seedling(spot: Spot, leaves: readonly AtlasCell[], stem: AtlasCell): void {
  const { rand, x, y, z } = spot;
  const h = rand.range(0.07, 0.2);
  const a = rand.range(0, TAU);
  const wide = 0.05;
  strip(spot, stem, [[x, y - 0.01, z], [x, y + h, z]], [Math.sin(a), 0, Math.cos(a)], wide, [0, 0, 0], 0.5, 0.2);
  if (h > 0.13) rosette(spot, leaves, 3, 0.075, 0.5, 0.7, 1, h * 0.55, 0.2);
  rosette(spot, leaves, rand.int(4, 6), 0.095, 0.45, 0.8, 1, h, 0.3);
}

/** How light and how warm each plant is: neighbours are cousins, not copies. */
const TINTS: Readonly<Record<Biome, readonly Tint[]>> = {
  jungle: [[1, 1, 1], [0.86, 0.94, 0.82], [1.12, 1.06, 0.86], [0.78, 0.84, 0.78], [1.04, 0.98, 0.9]],
  outback: [[1, 1, 1], [1.12, 1.06, 0.96], [0.86, 0.8, 0.72], [0.96, 0.86, 0.72], [1.06, 1.02, 0.98]],
  glacier: [[1, 1, 1], [0.8, 0.8, 0.82], [0.9, 0.86, 0.82]],
};

export interface Undergrowth {
  layer: LayerName;
  geometry: THREE.BufferGeometry;
  position: THREE.Vector3;
}

/**
 * Everything that grows on a map, as one piece of geometry for each square of ground and layer.
 * `share` thins it: 1 is all of it.
 */
export function growUndergrowth(level: LevelDef, biome: Biome, share: number): Undergrowth[] {
  if (share <= 0) return [];
  const squares = new Map<string, { layer: LayerName; bed: Patchwork }>();
  const kinds = KINDS[biome];
  const tints = TINTS[biome];
  const spots = bareSpots(level);
  const up = vec3(0, 1, 0);
  floorsOf(level).forEach((floor, f) => {
    const map = new FloorMap(floor, level, spots);
    const fertile = FERTILE[floor.material] ?? 0;
    const rand = new Rand((level.seed ^ Math.imul(f + 1, 0x9e3779b1)) >>> 0);
    const ground = (x: number, z: number): number => floor.height(Math.min(floor.maxX, Math.max(floor.minX, x)), Math.min(floor.maxZ, Math.max(floor.minZ, z)));
    for (const layer of ['low', 'tall'] as const) {
      const spec = LAYERS[layer];
      const mine = kinds.map((kind, k) => ({ kind, k })).filter(({ kind }) => kind.layer === layer);
      const chances = mine.map(() => 0);
      for (let gz = floor.minZ + spec.step / 2; gz < floor.maxZ; gz += spec.step) {
        for (let gx = floor.minX + spec.step / 2; gx < floor.maxX; gx += spec.step) {
          const x = gx + rand.range(-0.5, 0.5) * spec.step;
          const z = gz + rand.range(-0.5, 0.5) * spec.step;
          const dice = rand.next();
          // Nobody gets this far out, and it is a long way round.
          if (Math.hypot(x, z) > level.playRadius * 1.35) continue;
          if (x < floor.minX + 0.2 || x > floor.maxX - 0.2 || z < floor.minZ + 0.2 || z > floor.maxZ - 0.2) continue;
          const away = map.distance(x, z);
          if (away < 0.04) continue;
          const wear = map.worn(x, z);
          if (wear > 0.95) continue;
          const beside = Math.max(0, 1 - away / 1.6) ** 1.5;
          const kept = share * fertile * (1 - wear) ** 1.4;
          if (dice > kept * 2.4) continue;
          let sum = 0;
          mine.forEach(({ kind, k }, i) => {
            let c = 0;
            if (away >= kind.room) {
              const n = fractalNoise2(level.seed + 71 * k, x, z, kind.clump, 2);
              const lush = Math.min(1, Math.max(0, (n - kind.gap) * 3 + 0.12));
              c = (kind.open + (kind.near - kind.open) * beside) * (lush + beside * 0.35);
            }
            chances[i] = c;
            sum += c;
          });
          // Several kinds that like a place do not make it several times as full.
          const full = sum / (1 + 0.45 * sum);
          if (sum <= 0 || dice >= full * kept) continue;
          let pick = rand.next() * sum;
          let chosen = 0;
          while (chosen < mine.length - 1 && (pick -= chances[chosen] as number) > 0) chosen++;
          const y = ground(x, z);
          if (floor.collider.kind === 'heightfield') heightfieldNormal(up, floor.collider as HeightfieldCollider, x, z);
          const key = `${layer}:${Math.floor(x / spec.square)}:${Math.floor(z / spec.square)}:${Math.round(y / 4)}`;
          let square = squares.get(key);
          if (!square) {
            // Two metres in from its own corner, so nothing leans over the line `pack.ts` cuts along.
            square = { layer, bed: new Patchwork(Math.floor(x / spec.square) * spec.square - 2, y, Math.floor(z / spec.square) * spec.square - 2) };
            squares.set(key, square);
          }
          const t = tints[rand.int(0, tints.length)] as Tint;
          const l = rand.range(0.82, 1.12);
          const spot: Spot = { into: square.bed, rand, x, y, z, up: [up.x, up.y, up.z], ground, tint: [t[0] * l, t[1] * l, t[2] * l], shade: beside };
          (mine[chosen] as { kind: Kind }).kind.grow(spot, share * rand.range(0.4, 1));
        }
      }
    }
  });
  return [...squares.values()].map(({ layer, bed }) => ({ layer, geometry: bed.geometry(), position: new THREE.Vector3(bed.x, bed.y, bed.z) }));
}

// --- drawing it -----------------------------------------------------------------------------------

const ALPHA_TEST = 0.45;

/** One texture read a pixel. The wind's clock is the page's own, so nobody has to hand it one. */
function undergrowthMaterial(layer: LayerName, profile: Pick<PerformanceProfile, 'antialias'>, size: number): THREE.MeshStandardMaterial {
  const blank = new THREE.DataTexture(new Uint8Array([90, 90, 60, 0]), 1, 1);
  blank.colorSpace = THREE.SRGBColorSpace;
  blank.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({
    map: blank,
    alphaTest: ALPHA_TEST,
    alphaToCoverage: profile.antialias,
    // As the trees' leaves: a leaf's alpha chooses samples and has no business in the picture.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.ZeroFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0,
  });
  // Litter lies a centimetre off the ground, which is nothing thirty metres away.
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -2;
  material.visible = false;
  const until = LAYERS[layer].until;
  const wind = { get value() { return performance.now() / 1000; } };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = wind;
    shader.uniforms.uUntil = { value: until };
    shader.uniforms.uAtlas = { value: size };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute vec4 grow;
         attribute float rise;
         uniform float uWind;
         uniform float uUntil;
         varying vec3 vGrow;
         varying float vThere;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         {
           vGrow = grow.rgb * 1.5;
           vec4 stands = vec4( position, 1.0 );
           #ifdef USE_BATCHING
             stands = batchingMatrix * stands;
           #endif
           stands = modelMatrix * stands;
           vThere = 1.0 - smoothstep( uUntil * 0.75, uUntil, distance( stands.xyz, cameraPosition ) );
           float gust = 0.55 + 0.45 * sin( uWind * 0.41 + stands.x * 0.09 + stands.z * 0.12 );
           float lean = sin( uWind * 1.5 + stands.x * 0.7 + stands.z * 0.5 );
           float flutter = sin( uWind * 4.3 + stands.x * 7.1 + stands.z * 6.3 );
           transformed.x += grow.a * gust * ( lean * 0.022 + flutter * 0.006 );
           transformed.z += grow.a * gust * ( lean * 0.013 - flutter * 0.006 );
           // Sinks into the ground as it is left behind, rather than going out like a light.
           transformed.y -= rise * ${UNDERGROWTH_TALLEST.toFixed(2)} * ( 1.0 - vThere );
         }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uAtlas;
         varying vec3 vGrow;
         varying float vThere;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         diffuseColor.rgb *= vGrow;
         {
           // A blade of grass is averaged away in the smaller pictures of it: made up for as they come in.
           vec2 texel = fwidth( vMapUv ) * uAtlas;
           diffuseColor.a *= 1.0 + 0.3 * clamp( log2( max( texel.x, texel.y ) + 1e-4 ), 0.0, 4.0 );
           vec2 grain = floor( vMapUv * 640.0 );
           diffuseColor.a *= step( fract( sin( dot( grain, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ), vThere * 1.02 );
         }`,
      )
      // Lit by the ground it covers more than by which way a card happens to face, from either side.
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize( vNormal );')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
         reflectedLight.indirectSpecular *= 0.25;
         reflectedLight.directSpecular *= 0.5;
         #if NUM_DIR_LIGHTS > 0
         {
           float into = pow( max( 0.0, dot( normalize( vViewPosition ), -directionalLights[ 0 ].direction ) ), 3.0 );
           reflectedLight.directDiffuse += directionalLights[ 0 ].color * diffuseColor.rgb * vec3( 1.1, 1.15, 0.5 ) * into * 0.2;
         }
         #endif`,
      );
  };
  material.customProgramCacheKey = () => 'undergrowth';
  return material;
}

/** Atlas widths in pixels, for the size of a texel. */
const ATLAS_SIZE: Readonly<Record<Biome, number>> = { jungle: 2048, outback: 2048, glacier: 1024 };

/**
 * Puts the undergrowth into a level's group and returns what has to be let go of with it. It is drawn from
 * when the world is packed (`pack.ts`): until then it is hundreds of small meshes, so it waits in a
 * hidden group.
 */
export function plantUndergrowth(group: THREE.Group, level: LevelDef, profile: PerformanceProfile): (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] {
  const biome = biomeFor(level.id);
  const share = undergrowthShare(profile);
  if (!biome || share <= 0) return [];
  const beds = growUndergrowth(level, biome, share);
  const waiting = new THREE.Group();
  waiting.visible = false;
  waiting.name = 'undergrowth';
  const materials = { low: undergrowthMaterial('low', profile, ATLAS_SIZE[biome]), tall: undergrowthMaterial('tall', profile, ATLAS_SIZE[biome]) };
  const blanks = Object.values(materials).map((m) => m.map as THREE.Texture);
  for (const { layer, geometry, position } of beds) {
    const mesh = new THREE.Mesh(geometry, materials[layer]);
    mesh.position.copy(position);
    mesh.receiveShadow = true;
    mesh.userData.kind = `undergrowth-${layer}`;
    // Measured from the square's corner, and its far side is still in sight.
    mesh.userData.until = LAYERS[layer].until + (LAYERS[layer].square + 2) * Math.SQRT2;
    waiting.add(mesh);
  }
  group.add(waiting);
  void loadScan(`/textures/plants/${biome}.ktx2`, 'color', { repeat: false }).then((atlas) => {
    if (!atlas) return;
    for (const m of Object.values(materials)) {
      m.map = atlas;
      m.visible = true;
    }
  });
  return [...beds.map((b) => b.geometry), ...Object.values(materials), ...blanks];
}
