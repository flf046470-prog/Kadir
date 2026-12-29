import * as THREE from 'three';
import { WIND } from './wind.js';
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
  low: { step: 0.45, until: 13, square: 6 },
  tall: { step: 0.6, until: 27, square: 7 },
};

/** How much of it there is: a headset and the low tiers have the least. 0 is none. */
export function undergrowthShare(profile: Pick<PerformanceProfile, 'foliageBudget' | 'textureDetail'>): number {
  if (profile.textureDetail === 'none') return 0;
  return Math.min(1, 0.42 + profile.foliageBudget / 400);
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
const FERTILE: Partial<Record<SurfaceMaterial, number>> = { dirt: 1, foliage: 1, redEarth: 1, sand: 0.35, rock: 0.4, stone: 0.4, redRock: 0.4, snow: 0.5, ice: 0.5 };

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

/** How high fallen leaves are heaped against the foot of a tree. */
const HEAP = 0.24;

/** Cells of the maps below, in metres. */
const GRID = 0.5;
/** Cells of the noise that decides what grows where, in metres: its smallest feature is three of them. */
const DRIFT = 1.5;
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
  private readonly driftCols: number;
  /** How rich the ground is, and which of its kinds like it here: three smooth noises, −1 to 1. */
  private readonly drifts: Float32Array[];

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
    // A pool's banks inside its own rectangle are steep, and what grew there would hang in the water.
    for (const p of level.pools ?? []) {
      const [x, z] = [(p.minX + p.maxX) / 2, (p.minZ + p.maxZ) / 2];
      this.stamp(p.minX, p.maxX, p.minZ, p.maxZ, (px, pz) => Math.hypot(Math.max(0, Math.abs(px - x) - (p.maxX - p.minX) / 2), Math.max(0, Math.abs(pz - z) - (p.maxZ - p.minZ) / 2)), p.bottomY - 1, p.surfaceY + 0.8);
    }
    this.trodden(level, spots);
    this.driftCols = Math.ceil((floor.maxX - floor.minX) / DRIFT) + 2;
    const rows = Math.ceil((floor.maxZ - floor.minZ) / DRIFT) + 2;
    this.drifts = [11, 9, 8].map((size, k) => {
      const map = new Float32Array(this.driftCols * rows);
      for (let j = 0; j < rows; j++) for (let i = 0; i < this.driftCols; i++) map[j * this.driftCols + i] = fractalNoise2(level.seed + 71 * k, floor.minX + i * DRIFT, floor.minZ + j * DRIFT, size, 2);
      return map;
    });
  }

  drift(which: 0 | 1 | 2, x: number, z: number): number {
    return this.sample(this.drifts[which] as Float32Array, this.driftCols, (x - this.floor.minX) / DRIFT, (z - this.floor.minZ) / DRIFT);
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
        const ax = Math.max(0, Math.abs(dx * k - dz * s) - box.half.x);
        const az = Math.max(0, Math.abs(dx * s + dz * k) - box.half.z);
        return Math.sqrt(ax * ax + az * az);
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
    return this.sample(map, this.cols, Math.min(this.cols - 1.001, Math.max(0, (x - this.floor.minX) / GRID)), Math.min(this.rows - 1.001, Math.max(0, (z - this.floor.minZ) / GRID)));
  }

  private sample(map: Float32Array, cols: number, gx: number, gz: number): number {
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const at = j * cols + i;
    const u = gx - i;
    const v = gz - j;
    return ((map[at] as number) * (1 - u) + (map[at + 1] as number) * u) * (1 - v) + ((map[at + cols] as number) * (1 - u) + (map[at + cols + 1] as number) * u) * v;
  }

  distance(x: number, z: number): number {
    return this.read(this.away, x, z);
  }

  worn(x: number, z: number): number {
    return this.read(this.wear, x, z);
  }
}

/** What the ground is like for grass at a place: its height, its slope, and how likely any is there (0–1). */
export type GrassGround = (x: number, z: number) => { y: number; up: Vec; grows: number } | null;

/**
 * The ground as grass finds it: thick where it is rich, thin where it is trodden, none in the way of
 * anything. In the red canyon it grows in clumps with bare earth between; on the ice, only what the snow
 * has not buried in the shelter of a rock.
 */
export function grassGround(level: LevelDef): GrassGround {
  const spots = bareSpots(level);
  const floors = floorsOf(level);
  const biome = biomeFor(level.id);
  const maps = floors.filter((f) => biome !== 'jungle' || f.collider.kind === 'heightfield').map((floor) => ({ floor, map: new FloorMap(floor, level, spots) }));
  const up = vec3(0, 1, 0);
  return (x, z) => {
    for (const { floor, map } of maps) {
      if (x < floor.minX + 0.1 || x > floor.maxX - 0.1 || z < floor.minZ + 0.1 || z > floor.maxZ - 0.1) continue;
      const away = map.distance(x, z);
      if (away < 0.12) return null;
      const y = floor.height(x, z);
      if (overEdge(floor, floors, x, z, y)) return null;
      if (floor.collider.kind === 'heightfield') heightfieldNormal(up, floor.collider, x, z);
      else [up.x, up.y, up.z] = [0, 1, 0];
      if (up.y < 0.75) return null;
      const rich = Math.min(1, Math.max(0, map.drift(0, x, z) * 2.4 + 0.5 + map.drift(2, x, z) * 1.2));
      if (biome === 'outback') {
        const clump = Math.min(1, Math.max(0, (rich - 0.42) * 2.2 + 0.3 * Math.max(0, 1 - away)));
        return { y, up: [up.x, up.y, up.z], grows: 0.62 * clump * (FERTILE[floor.material] ?? 0) * (1 - map.worn(x, z)) ** 1.4 };
      }
      if (biome === 'glacier') return { y, up: [up.x, up.y, up.z], grows: 0.9 * rich * Math.max(0, 1 - away / 1.1) * (1 - map.worn(x, z)) ** 1.4 };
      return { y, up: [up.x, up.y, up.z], grows: (0.26 + 0.6 * rich) * Math.min(1, 0.25 + away * 0.75) * (1 - map.worn(x, z)) ** 1.4 };
    }
    return null;
  };
}

// --- the plants -----------------------------------------------------------------------------------

/** One plant, standing at the origin on level ground, to be stamped wherever it grows. */
class Pattern {
  readonly at: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  /** How light it is here, and how far the wind takes it. */
  readonly lights: number[] = [];
  readonly sways: number[] = [];
  readonly index: number[] = [];
  tallest = 0;

  vertex(x: number, y: number, z: number, u: number, v: number, n: Vec, light: number, sway: number): number {
    this.at.push(x, y, z);
    this.normals.push(n[0], n[1], n[2]);
    this.uvs.push(u * 65535, v * 65535);
    this.lights.push(light);
    this.sways.push(sway * 255);
    this.tallest = Math.max(this.tallest, y);
    return this.lights.length - 1;
  }
}

/** Where a plant is stamped: turned by `turn`, `size` times as large. */
interface Place {
  x: number;
  y: number;
  z: number;
  turn: number;
  size: number;
  /** The ground's own normal here. */
  up: Vec;
  /** The ground anywhere near, for what lies on it rather than stands on one spot of it. */
  ground: ((x: number, z: number) => number) | null;
  tint: Tint;
}

/** Vertices a square starts with room for. Most hold a few plants, and there are a thousand squares on a map. */
const FIRST = 384;

/** Everything one square of one layer is made of. Local to `x`, `y`, `z`. */
class Patchwork {
  private at = new Float32Array(FIRST * 3);
  private normals = new Int8Array(FIRST * 4);
  private uvs = new Uint16Array(FIRST * 2);
  /** Tint in the first three, how far the wind takes it in the fourth. */
  private grows = new Uint8ClampedArray(FIRST * 4);
  /** Height over its own root, for sinking into the ground with distance. */
  private rises = new Uint8ClampedArray(FIRST);
  private index = new Uint32Array(FIRST * 2);
  private vertices = 0;
  private corners = 0;

  constructor(
    readonly x: number,
    readonly y: number,
    readonly z: number,
  ) {}

  stamp(p: Pattern, to: Place): void {
    const n = p.lights.length;
    this.room(n, p.index.length);
    const base = this.vertices;
    const [s, c] = [Math.sin(to.turn), Math.cos(to.turn)];
    const { size, up, tint, ground } = to;
    const [slopeX, slopeZ] = [-up[0] / up[1], -up[2] / up[1]];
    for (let i = 0; i < n; i++) {
      const lx = p.at[i * 3] as number;
      const ly = (p.at[i * 3 + 1] as number) * size;
      const lz = p.at[i * 3 + 2] as number;
      const dx = (lx * c + lz * s) * size;
      const dz = (lz * c - lx * s) * size;
      const v = base + i;
      this.at[v * 3] = to.x + dx - this.x;
      this.at[v * 3 + 1] = (ground ? ground(to.x + dx, to.z + dz) : to.y + dx * slopeX + dz * slopeZ) + ly - this.y;
      this.at[v * 3 + 2] = to.z + dz - this.z;
      const nx = p.normals[i * 3] as number;
      const nz = p.normals[i * 3 + 2] as number;
      const wx = nx * c + nz * s + up[0];
      const wy = (p.normals[i * 3 + 1] as number) + up[1] - 1;
      const wz = nz * c - nx * s + up[2];
      const long = 127 / Math.sqrt(wx * wx + wy * wy + wz * wz);
      this.normals[v * 4] = wx * long;
      this.normals[v * 4 + 1] = wy * long;
      this.normals[v * 4 + 2] = wz * long;
      this.uvs[v * 2] = p.uvs[i * 2] as number;
      this.uvs[v * 2 + 1] = p.uvs[i * 2 + 1] as number;
      const light = (p.lights[i] as number) * 170;
      this.grows[v * 4] = tint[0] * light;
      this.grows[v * 4 + 1] = tint[1] * light;
      this.grows[v * 4 + 2] = tint[2] * light;
      this.grows[v * 4 + 3] = p.sways[i] as number;
      this.rises[v] = (ly / UNDERGROWTH_TALLEST) * 255;
    }
    for (let i = 0; i < p.index.length; i++) this.index[this.corners + i] = base + (p.index[i] as number);
    this.vertices += n;
    this.corners += p.index.length;
  }

  private room(vertices: number, corners: number): void {
    const more = <T extends Float32Array | Int8Array | Uint16Array | Uint8ClampedArray | Uint32Array>(old: T, used: number, needed: number): T => {
      if (used + needed <= old.length) return old;
      const next = new (old.constructor as new (n: number) => T)(Math.max(used + needed, old.length * 2));
      next.set(old);
      return next;
    };
    this.at = more(this.at, this.vertices * 3, vertices * 3);
    this.normals = more(this.normals, this.vertices * 4, vertices * 4);
    this.uvs = more(this.uvs, this.vertices * 2, vertices * 2);
    this.grows = more(this.grows, this.vertices * 4, vertices * 4);
    this.rises = more(this.rises, this.vertices, vertices);
    this.index = more(this.index, this.corners, corners);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const n = this.vertices;
    g.setAttribute('position', new THREE.BufferAttribute(this.at.slice(0, n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.normals.slice(0, n * 4), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uvs.slice(0, n * 2), 2, true));
    g.setAttribute('grow', new THREE.BufferAttribute(new Uint8Array(this.grows.subarray(0, n * 4)), 4, true));
    g.setAttribute('rise', new THREE.BufferAttribute(new Uint8Array(this.rises.subarray(0, n)), 1, true));
    g.setIndex(new THREE.BufferAttribute(this.index.slice(0, this.corners), 1));
    return g;
  }
}

type Vec = [number, number, number];
type Tint = readonly [number, number, number];

interface Spot {
  into: Pattern;
  rand: Rand;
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
 * way it is wide, `own` which way it faces: it is lit half by that and half as the ground is.
 */
function strip(spot: Spot, cell: AtlasCell, line: readonly Vec[], side: Vec, wide: number, own: Vec, dark = 0.5, sway = 0.5, mirrored = false): void {
  const { into } = spot;
  const n = line.length - 1;
  const cut = outline(cell, n);
  const normal: Vec = [own[0] * 0.55, 0.75 + own[1] * 0.55, own[2] * 0.55];
  const long = Math.hypot(...normal) || 1;
  normal[0] /= long;
  normal[1] /= long;
  normal[2] /= long;
  let last = -1;
  for (let k = 0; k <= n; k++) {
    const p = line[k] as Vec;
    const t = k / n;
    const light = dark + (1 - dark) * Math.min(1, t * 1.5);
    const v = cell.v[1] + (cell.v[0] - cell.v[1]) * t;
    const [l, r] = cut[k] as [number, number];
    let first = -1;
    for (const edge of [l, r]) {
      const across = (mirrored ? 0.5 - edge : edge - 0.5) * wide;
      const id = into.vertex(p[0] + side[0] * across, p[1] + side[1] * across, p[2] + side[2] * across, cell.u[0] + (cell.u[1] - cell.u[0]) * edge, v, normal, light, sway * t * t);
      if (first < 0) first = id;
    }
    if (last >= 0) into.index.push(last, last + 1, first, last + 1, first + 1, first);
    last = first;
  }
}

const TAU = Math.PI * 2;

/** A picture lying on the ground, seen from above: eight sided, humped by `hump`, its middle at (x, z). */
function lying(spot: Spot, cell: AtlasCell, size: number, lift: number, hump: number, x = 0, z = 0): void {
  const { into, rand } = spot;
  const turn = rand.range(0, TAU);
  const [ku, kv] = [Math.cos(turn), Math.sin(turn)];
  const wide = cell.wide * size;
  const tall = cell.tall * size;
  const put = (a: number, b: number, h: number): number => {
    const px = x + (a - 0.5) * wide * ku + (b - 0.5) * tall * kv;
    const pz = z - (a - 0.5) * wide * kv + (b - 0.5) * tall * ku;
    return into.vertex(px, h, pz, cell.u[0] + (cell.u[1] - cell.u[0]) * a, cell.v[0] + (cell.v[1] - cell.v[0]) * b, [0, 1, 0], 1, 0);
  };
  const middle = put(0.5, 0.5, lift + hump);
  let first = -1;
  let last = -1;
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * TAU;
    const id = put(0.5 + Math.cos(a) * 0.541, 0.5 + Math.sin(a) * 0.541, lift);
    if (first < 0) first = id;
    // Wound to face up, whichever way it is turned.
    if (last >= 0) into.index.push(middle, id, last);
    last = id;
  }
  into.index.push(middle, first, last);
}

/** Fallen leaves drifted together, thinning out into single ones round the edge. */
function drifted(spot: Spot, beds: readonly AtlasCell[], leaves: readonly AtlasCell[], size: number, loose: number): void {
  const { rand } = spot;
  const bed = rand.pick(beds);
  lying(spot, bed, size, 0.012, 0.03);
  strewn(spot, leaves, loose, bed.wide * size * 0.75, 0.8, 0.014, bed.wide * size * 0.38);
}

/** `count` leaves out of one root: `long` metres each, rising at `rise` and bending over by `bend`. */
function rosette(spot: Spot, cells: readonly AtlasCell[], count: number, long: number, rise: number, bend: number, pieces: number, foot = 0, sway = 0.4): void {
  const { rand } = spot;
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
    line.push([s * r, h, c * r]);
    for (let k = 1; k <= pieces; k++) {
      r += (Math.cos(e) * l) / pieces;
      h += (Math.sin(e) * l) / pieces;
      line.push([s * r, Math.min(UNDERGROWTH_TALLEST, Math.max(0.012, h)), c * r]);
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
  const { rand } = spot;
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
    const at = (t: number, push: number): Vec => [c * (off + push), h * t - 0.012, -s * (off + push)];
    strip(spot, cell, [at(0, 0), at(0.55, lean * 0.35), at(1, lean)], [s, 0, c], cell.wide * grown, [c * Math.sign(lean || 1) * 0.5, 0.3, -s * Math.sign(lean || 1) * 0.5], dark, sway, rand.bool());
  }
}

/**
 * Plants grown into one another: a patch of them from above, and `count` pictures of them from the front
 * standing round it, leaning outwards, so there is something of it from every side and from over it.
 */
function banked(spot: Spot, under: readonly AtlasCell[], cells: readonly AtlasCell[], count: number, size: number): void {
  const { rand } = spot;
  lying(spot, rand.pick(under), size * rand.range(0.8, 1), 0.015, 0.05);
  const start = rand.range(0, TAU);
  for (let i = 0; i < count; i++) {
    const cell = rand.pick(cells);
    const a = start + (i / count) * TAU + rand.range(-0.4, 0.4);
    const [s, c] = [Math.sin(a), Math.cos(a)];
    const grown = Math.min(size * rand.range(0.8, 1.1), UNDERGROWTH_TALLEST / cell.tall);
    const h = cell.tall * grown;
    const out = rand.range(0.02, 0.2) * size;
    const along = rand.range(-0.15, 0.15) * size;
    const lean = h * rand.range(0.25, 0.7);
    const at = (t: number, push: number): Vec => [s * (out + push) + c * along, h * t - 0.012, c * (out + push) - s * along];
    strip(spot, cell, [at(0, 0), at(0.55, lean * 0.4), at(0.96, lean)], [c, 0, -s], cell.wide * grown, [s * 0.5, 0.3, c * 0.5], 0.5, 0.5, rand.bool());
  }
}

/** Single leaves lying about, each its own way up, from `inner` to `spread` metres out. */
function strewn(spot: Spot, cells: readonly AtlasCell[], count: number, spread: number, size: number, lift: number, inner = 0): void {
  const { rand } = spot;
  for (let i = 0; i < count; i++) {
    const cell = rand.pick(cells);
    const a = rand.range(0, TAU);
    const r = inner + (spread - inner) * Math.sqrt(rand.next());
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r;
    const turn = rand.range(0, TAU);
    const l = cell.tall * size * rand.range(0.7, 1.2);
    const [s, c] = [Math.sin(turn), Math.cos(turn)];
    const low = lift * rand.range(0.4, 1);
    const end = low + rand.range(0, 0.35) * l * (lift > 0.02 ? 0.4 : 1);
    const roll = rand.range(-0.35, 0.35);
    strip(spot, cell, [[x, low, z], [x + s * l, end, z + c * l]], [c, roll, -s], (cell.wide / cell.tall) * l, [0, 1, 0], 0.85, 0.05, rand.bool());
  }
}

/** A stick on the ground, propped a finger's breadth off it here and there. */
function stick(spot: Spot, cell: AtlasCell, long: number): void {
  const { rand } = spot;
  strip(spot, cell, [-0.5, 0, 0.5].map((t): Vec => [0, 0.012 + rand.range(0, 0.02), long * t]), [1, 0, 0], (cell.wide / cell.tall) * long, [0, 1, 0], 0.95, 0, rand.bool());
}

/** A tree a hand high: a stem and a few leaves round the top of it. */
function seedling(spot: Spot, leaves: readonly AtlasCell[], stem: AtlasCell): void {
  const { rand } = spot;
  const h = rand.range(0.07, 0.2);
  strip(spot, stem, [[0, -0.01, 0], [0, h, 0]], [1, 0, 0], 0.05, [0, 0, 0], 0.5, 0.2);
  if (h > 0.13) rosette(spot, leaves, 3, 0.075, 0.5, 0.7, 1, h * 0.55, 0.2);
  rosette(spot, leaves, rand.int(4, 6), 0.095, 0.45, 0.8, 1, h, 0.3);
}

interface Kind {
  layer: LayerName;
  /** Its chance at one place: on poor open ground, on rich ground, and how much more against something. */
  open: number;
  rich: number;
  near: number;
  /** Where it is at home in the two noises that sort one kind from another. */
  home: readonly [number, number];
  /** Clear ground it needs round its root. */
  room: number;
  /** Lies on the ground, following it, rather than standing on one spot of it. */
  lies?: boolean;
  /** `full` is 0 for the poorest of its kind to 1 for the best grown. */
  grow: (spot: Spot, full: number) => void;
}

const J = UNDERGROWTH_ATLAS.jungle;
const O = UNDERGROWTH_ATLAS.outback;
const G = UNDERGROWTH_ATLAS.glacier;

const DEAD = [J.dead0, J.dead1, J.dead2, J.dockDry];
const GUM = [O.gum0, O.gum1, O.gum3];

const KINDS: Readonly<Record<Biome, readonly Kind[]>> = {
  jungle: [
    { layer: 'tall', open: 0.02, rich: 0.3, near: 0.14, home: [0.1, 0.1], room: 0.2, grow: (s, full) => banked(s, [J.cover0, J.cover1], [J.bank0, J.bank1], 3, 0.75 + full * 0.4) },
    { layer: 'tall', open: 0.03, rich: 0.14, near: 0.04, home: [0, 0.3], room: 0.2, lies: true, grow: (s) => lying(s, s.rand.pick([J.cover0, J.cover1]), s.rand.range(0.8, 1.4), 0.012, 0.045) },
    { layer: 'low', open: 0.06, rich: 0.05, near: 0.14, home: [-0.4, 0.1], room: 0.05, lies: true, grow: (s, full) => drifted(s, [J.litter0, J.litter1], DEAD, s.rand.range(0.7, 1.3), Math.round(5 + full * 7)) },
    { layer: 'low', open: 0.02, rich: 0.06, near: 0.12, home: [0.3, -0.3], room: 0.02, lies: true, grow: (s) => moss(s, [J.moss0, J.moss1]) },
    { layer: 'low', open: 0.06, rich: 0.05, near: 0.04, home: [0, 0], room: 0.1, lies: true, grow: (s, full) => strewn(s, DEAD, Math.round(2 + full * 4), 0.45, 0.85, 0.01) },
    { layer: 'low', open: 0.01, rich: 0.06, near: 0.04, home: [0.3, 0.3], room: 0.08, lies: true, grow: (s, full) => strewn(s, [J.trefoil0, J.trefoil1], Math.round(6 + full * 6), 0.2, 1.15, 0.05) },
    { layer: 'low', open: 0.02, rich: 0.06, near: 0.03, home: [-0.2, -0.3], room: 0.06, grow: (s, full) => rosette(s, [J.lion0, J.lion1], Math.round(4 + full * 3), 0.15, 0.35, 0.5, 2) },
    { layer: 'low', open: 0.05, rich: 0.3, near: 0.12, home: [-0.1, 0.4], room: 0.04, grow: (s) => crossed(s, [J.tuft0, J.tuft1, J.tuft2], 2, s.rand.range(0.55, 0.95)) },
    { layer: 'low', open: 0.01, rich: 0.08, near: 0.04, home: [0.1, 0], room: 0.05, grow: (s) => crossed(s, [J.celandine0, J.celandine1, J.sorrel], 2, s.rand.range(0.7, 1)) },
    { layer: 'low', open: 0.02, rich: 0.015, near: 0.03, home: [-0.3, 0], room: 0.1, lies: true, grow: (s) => stick(s, s.rand.pick([J.stick0, J.stick1, J.stick2, J.bark1]), s.rand.range(0.25, 0.7)) },
    { layer: 'tall', open: 0.012, rich: 0.1, near: 0.12, home: [0.2, 0.1], room: 0.12, grow: (s, full) => rosette(s, [J.fern0, J.fern1, J.fern2, J.fern3], Math.round(6 + full * 4), s.rand.range(0.34, 0.58), 1.05, 1.7, 3, 0, 0.6) },
    { layer: 'tall', open: 0.015, rich: 0.09, near: 0.08, home: [0.1, -0.3], room: 0.08, grow: (s, full) => rosette(s, [J.dock0, J.dock1, J.dock2, J.dock3, J.dockDry], Math.round(4 + full * 3), s.rand.range(0.18, 0.29), 0.95, 1.1, 2) },
    { layer: 'tall', open: 0.012, rich: 0.04, near: 0.02, home: [-0.2, -0.1], room: 0.06, grow: (s) => seedling(s, [J.oval0, J.oval1, J.oval2], J.stick1) },
    { layer: 'tall', open: 0.02, rich: 0.2, near: 0.09, home: [-0.2, 0.4], room: 0.05, grow: (s, full) => crossed(s, [J.tuft0, J.tuft1, J.tuft2, J.tuft0, J.blades1], full > 0.6 ? 3 : 2, s.rand.range(0.95, 1.5)) },
    { layer: 'tall', open: 0.003, rich: 0.06, near: 0.08, home: [0.4, 0.1], room: 0.06, grow: (s) => crossed(s, [J.nettle0, J.nettle1], 2, s.rand.range(0.9, 1.4)) },
    { layer: 'tall', open: 0.01, rich: 0.08, near: 0.02, home: [-0.1, 0.1], room: 0.05, grow: (s) => crossed(s, [J.blades0, J.blades1], 2, s.rand.range(0.8, 1.1), 1) },
  ],
  outback: [
    { layer: 'tall', open: 0.006, rich: 0.14, near: 0.05, home: [-0.1, 0.1], room: 0.2, grow: (s, full) => banked(s, [O.thatch], [O.bank0, O.bank1], 3, 0.7 + full * 0.4) },
    { layer: 'tall', open: 0.004, rich: 0.04, near: 0.04, home: [0.1, 0.2], room: 0.2, lies: true, grow: (s) => lying(s, O.thatch, s.rand.range(0.7, 1.3), 0.012, 0.03) },
    { layer: 'low', open: 0.006, rich: 0.02, near: 0.08, home: [0, -0.2], room: 0.05, lies: true, grow: (s, full) => drifted(s, [O.litter0, O.litter1], GUM, s.rand.range(0.6, 1.1), Math.round(4 + full * 6)) },
    { layer: 'low', open: 0.035, rich: 0.05, near: 0.05, home: [0, 0], room: 0.1, lies: true, grow: (s, full) => strewn(s, GUM, Math.round(2 + full * 4), 0.45, 0.95, 0.008) },
    { layer: 'low', open: 0.015, rich: 0.02, near: 0.03, home: [0.2, -0.2], room: 0.1, lies: true, grow: (s) => stick(s, s.rand.pick([O.stick0, O.stick1, O.stick2, O.bark0, O.bark1]), s.rand.range(0.2, 0.7)) },
    { layer: 'low', open: 0.04, rich: 0.22, near: 0.1, home: [-0.1, 0.2], room: 0.04, grow: (s) => crossed(s, [O.straw1, O.straw2, O.straw3], 2, s.rand.range(0.4, 0.75)) },
    { layer: 'tall', open: 0.05, rich: 0.45, near: 0.16, home: [-0.1, 0.2], room: 0.08, grow: (s, full) => crossed(s, [O.tussock0, O.tussock1, O.straw1, O.straw0], Math.round(3 + full), s.rand.range(0.75, 1.3)) },
    { layer: 'tall', open: 0.03, rich: 0.16, near: 0.1, home: [0.2, 0.1], room: 0.05, grow: (s) => crossed(s, [O.straw0, O.straw1, O.straw2], 2, s.rand.range(0.7, 1.1)) },
    { layer: 'tall', open: 0.004, rich: 0.05, near: 0.05, home: [0.2, -0.3], room: 0.1, grow: (s, full) => crossed(s, [O.rooibos0, O.rooibos1], Math.round(2 + full), s.rand.range(0.75, 1.1), 0.4) },
    { layer: 'tall', open: 0.002, rich: 0.015, near: 0.03, home: [-0.3, -0.3], room: 0.08, grow: (s) => crossed(s, [O.searsia0], 2, s.rand.range(0.35, 0.5), 0.4) },
  ],
  glacier: [
    { layer: 'low', open: 0.0003, rich: 0.02, near: 0.05, home: [0.2, 0], room: 0.1, lies: true, grow: (s) => stick(s, s.rand.pick([G.stick0, G.stick1]), s.rand.range(0.2, 0.5)) },
    { layer: 'tall', open: 0, rich: 0.16, near: 0.4, home: [0, 0.1], room: 0.1, grow: (s) => crossed(s, [G.straw0, G.straw1, G.straw2, G.straw3], 2, s.rand.range(0.5, 0.9)) },
    { layer: 'tall', open: 0, rich: 0.03, near: 0.12, home: [0.2, -0.2], room: 0.12, grow: (s) => crossed(s, [G.rooibos1], 2, s.rand.range(0.6, 1), 0.3) },
  ],
};

/** Two or three cushions grown into one another. */
function moss(spot: Spot, cells: readonly AtlasCell[]): void {
  const { rand } = spot;
  const size = rand.range(0.7, 1.4);
  lying(spot, rand.pick(cells), size, 0.01, 0.025);
  for (let i = rand.int(1, 3); i > 0; i--) {
    const a = rand.range(0, TAU);
    const r = size * rand.range(0.2, 0.4);
    lying(spot, rand.pick(cells), size * rand.range(0.3, 0.7), 0.013 + i * 0.002, 0.02, Math.sin(a) * r, Math.cos(a) * r);
  }
}

/** Every kind is grown this many times over and stamped, turned and sized, from then on. */
const VARIANTS = 10;
const patterns = new Map<Kind, Pattern[]>();
function patternsOf(kind: Kind): Pattern[] {
  let all = patterns.get(kind);
  if (!all) {
    const rand = new Rand(9176);
    all = Array.from({ length: VARIANTS }, (_, i) => {
      const into = new Pattern();
      kind.grow({ into, rand }, i / (VARIANTS - 1));
      return into;
    });
    patterns.set(kind, all);
  }
  return all;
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

/** Whether a place this near the edge of its floor looks out over a drop, or over more of the same ground. */
function overEdge(floor: Floor, floors: readonly Floor[], x: number, z: number, y: number): boolean {
  const M = 0.7;
  if (x - M >= floor.minX && x + M <= floor.maxX && z - M >= floor.minZ && z + M <= floor.maxZ) return false;
  for (const [dx, dz] of [[-M, 0], [M, 0], [0, -M], [0, M]] as const) {
    const [px, pz] = [x + dx, z + dz];
    if (px >= floor.minX && px <= floor.maxX && pz >= floor.minZ && pz <= floor.maxZ) continue;
    if (!floors.some((o) => o !== floor && px >= o.minX && px <= o.maxX && pz >= o.minZ && pz <= o.maxZ && Math.abs(o.height(px, pz) - y) < 0.15)) return true;
  }
  return false;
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
  const floors = floorsOf(level);
  floors.forEach((floor, f) => {
    const map = new FloorMap(floor, level, spots);
    const most = share * (FERTILE[floor.material] ?? 0);
    const rand = new Rand((level.seed ^ Math.imul(f + 1, 0x9e3779b1)) >>> 0);
    const uneven = floor.collider.kind === 'heightfield';
    const ground = (x: number, z: number): number => floor.height(Math.min(floor.maxX, Math.max(floor.minX, x)), Math.min(floor.maxZ, Math.max(floor.minZ, z)));
    for (const layer of ['low', 'tall'] as const) {
      const spec = LAYERS[layer];
      const mine = kinds.filter((kind) => kind.layer === layer);
      const chances = mine.map(() => 0);
      const [opens, riches, nears] = [mine.reduce((n, k) => n + k.open, 0), mine.reduce((n, k) => n + k.rich, 0), mine.reduce((n, k) => n + k.near, 0)];
      for (let gz = floor.minZ + spec.step / 2; gz < floor.maxZ; gz += spec.step) {
        for (let gx = floor.minX + spec.step / 2; gx < floor.maxX; gx += spec.step) {
          const x = gx + rand.range(-0.5, 0.5) * spec.step;
          const z = gz + rand.range(-0.5, 0.5) * spec.step;
          const dice = rand.next();
          if (dice >= most) continue;
          // Thinner out where hardly anybody goes, and it is a long way round.
          const out = Math.sqrt(x * x + z * z) / level.playRadius;
          const kept = most * (out < 0.95 ? 1 : out > 1.4 ? 0 : 0.4);
          if (dice >= kept) continue;
          if (x < floor.minX + 0.05 || x > floor.maxX - 0.05 || z < floor.minZ + 0.05 || z > floor.maxZ - 0.05) continue;
          const away = map.distance(x, z);
          if (away < 0.04) continue;
          const bare = (1 - map.worn(x, z)) ** 1.4;
          if (dice >= kept * bare || bare < 0.02) continue;
          const beside = Math.max(0, 1 - away / 1.4) ** 1.5;
          // Nothing grows out in the open on ice, only blown in against what stands there.
          const rich = floor.material === 'ice' ? 0 : Math.min(1, Math.max(0, map.drift(0, x, z) * 3.2 + 0.35 + beside * 0.4));
          // No spot is so much to every kind's liking that more could come up here than this.
          if (dice >= Math.min(1, (opens + (riches - opens) * rich + nears * beside) * 2.16) * kept * bare) continue;
          const a = map.drift(1, x, z);
          const b = map.drift(2, x, z);
          let sum = 0;
          for (let i = 0; i < mine.length; i++) {
            const kind = mine[i] as Kind;
            let c = 0;
            if (away >= kind.room) {
              const [da, db] = [a - kind.home[0], b - kind.home[1]];
              const far = da * da + db * db;
              c = (kind.open + (kind.rich - kind.open) * rich + kind.near * beside) * (0.25 + 1.9 / (1 + far * 14));
            }
            chances[i] = c;
            sum += c;
          }
          if (dice >= Math.min(1, sum) * kept * bare) continue;
          let pick = rand.next() * sum;
          let chosen = 0;
          while (chosen < mine.length - 1 && (pick -= chances[chosen] as number) > 0) chosen++;
          const kind = mine[chosen] as Kind;
          const y = ground(x, z);
          if (overEdge(floor, floors, x, z, y)) continue;
          if (uneven) heightfieldNormal(up, floor.collider as HeightfieldCollider, x, z);
          const key = `${layer}:${Math.floor(x / spec.square)}:${Math.floor(z / spec.square)}:${Math.round(y / 4)}`;
          let square = squares.get(key);
          if (!square) {
            // Two metres in from its own corner, so nothing leans over the line `pack.ts` cuts along.
            square = { layer, bed: new Patchwork(Math.floor(x / spec.square) * spec.square - 2, y, Math.floor(z / spec.square) * spec.square - 2) };
            squares.set(key, square);
          }
          const t = tints[rand.int(0, tints.length)] as Tint;
          const l = rand.range(0.82, 1.12) * (1 - beside * 0.3);
          const pattern = patternsOf(kind)[rand.int(0, Math.ceil(VARIANTS * (0.4 + 0.6 * share)))] as Pattern;
          const size = Math.min(rand.range(0.85, 1.15), UNDERGROWTH_TALLEST / Math.max(0.01, pattern.tallest));
          square.bed.stamp(pattern, { x, y, z, turn: rand.range(0, TAU), size, up: [up.x, up.y, up.z], ground: kind.lies && uneven ? ground : null, tint: [t[0] * l, t[1] * l, t[2] * l] });
        }
      }
    }
  });
  if (biome !== 'glacier') {
    // What comes down stays where the roots catch it: leaves heaped against the foot of every tree, and
    // cushions of moss on the side the sun never reaches. Under a gum, its own leaves and bark.
    const [leaves, cushions] = [kinds.filter((k) => k.layer === 'low' && k.lies)[0] as Kind, kinds.filter((k) => k.layer === 'low' && k.lies)[1] as Kind];
    const field = floors.filter((f) => biome === 'outback' || f.collider.kind === 'heightfield');
    for (const trunk of level.colliders) {
      if (trunk.kind !== 'cylinder' || trunk.drawAs !== 'trunk') continue;
      const { x: tx, z: tz } = trunk.center;
      const floor = field.find((f) => tx > f.minX + 2 && tx < f.maxX - 2 && tz > f.minZ + 2 && tz < f.maxZ - 2);
      if (!floor || Math.abs(floor.height(tx, tz) - (trunk.center.y - trunk.halfHeight)) > 0.6) continue;
      const rand = new Rand((level.seed ^ Math.imul(trunk.id + 1, 0x27d4eb2f)) >>> 0);
      // Deeper on one side than the other, as the wind left it.
      const lee = rand.range(0, TAU);
      const heap = (x: number, z: number): number => {
        const [dx, dz] = [x - tx, z - tz];
        const out = Math.max(0, 1 - Math.max(0, Math.hypot(dx, dz) - trunk.radius) / 0.85);
        return floor.height(Math.min(floor.maxX, Math.max(floor.minX, x)), Math.min(floor.maxZ, Math.max(floor.minZ, z))) + HEAP * out * out * (0.6 + 0.4 * Math.cos(Math.atan2(dz, dx) - lee));
      };
      const count = Math.round(5 + 5 * share);
      for (let i = 0; i < count; i++) {
        const a = lee + ((i + rand.range(-0.3, 0.3)) / count) * TAU;
        const out = trunk.radius + rand.range(0.25, 0.75);
        const [x, z] = [tx + Math.cos(a) * out, tz + Math.sin(a) * out];
        const y = floor.height(x, z);
        if (overEdge(floor, floors, x, z, y) || spots.some((s) => Math.hypot(s.x - x, s.z - z) < s.radius && Math.abs(s.y - y) < 2.5) || (level.pools ?? []).some((p) => x > p.minX - 0.6 && x < p.maxX + 0.6 && z > p.minZ - 0.6 && z < p.maxZ + 0.6)) continue;
        const { square } = LAYERS.low;
        const key = `low:${Math.floor(x / square)}:${Math.floor(z / square)}:${Math.round(y / 4)}`;
        let there = squares.get(key);
        if (!there) squares.set(key, (there = { layer: 'low', bed: new Patchwork(Math.floor(x / square) * square - 2, y, Math.floor(z / square) * square - 2) }));
        const kind = i % 4 === 3 ? cushions : leaves;
        const t = tints[rand.int(0, tints.length)] as Tint;
        const l = rand.range(0.8, 1.05);
        there.bed.stamp(patternsOf(kind)[rand.int(0, VARIANTS)] as Pattern, { x, y, z, turn: rand.range(0, TAU), size: rand.range(0.85, 1.25), up: [0, 1, 0], ground: heap, tint: [t[0] * l, t[1] * l, t[2] * l] });
      }
    }
  }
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
  material.visible = false;
  const until = LAYERS[layer].until;
  const wind = { get value() { return performance.now() / 1000; } };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = wind;
    shader.uniforms.uGale = WIND.gale;
    shader.uniforms.uUntil = { value: until };
    shader.uniforms.uAtlas = { value: size };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute vec4 grow;
         attribute float rise;
         uniform float uWind;
         uniform float uGale;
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
           float gust = uGale * ( 0.55 + 0.45 * sin( uWind * 0.41 + stands.x * 0.09 + stands.z * 0.12 ) );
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
         reflectedLight.directSpecular *= 0.08;
         #if NUM_DIR_LIGHTS > 0
         {
           float into = pow( max( 0.0, dot( normalize( vViewPosition ), -directionalLights[ 0 ].direction ) ), 3.0 );
           #ifdef PLACE_LIT
             if ( placed ) into *= place.sun * place.clear;
           #endif
           reflectedLight.directDiffuse += directionalLights[ 0 ].color * diffuseColor.rgb * vec3( 0.75, 1.15, 0.3 ) * into * 0.12;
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
