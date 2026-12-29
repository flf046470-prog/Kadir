import * as THREE from 'three';
import { WIND } from './wind.js';
import { Rand, SurfaceFlags, fractalNoise2, hashString, heightfieldHeight, heightfieldMaxX, heightfieldMaxZ } from '@kc/core';
import type { BoxCollider, Collider, CylinderCollider, HeightfieldCollider, LevelDef, PropInstance } from '@kc/core';
import { Corners, Floats } from './grow.js';
import { LEAF_ALPHA_TEST, leafTexture } from './leafTexture.js';
import type { TreeSpecies } from './leafTexture.js';
import { loadScan } from './scan.js';

/**
 * The trees: trunk, boughs, limbs and crown.
 *
 * A tree to the physics is a vertical cylinder with a few boxes sticking out of it, and it was drawn
 * as that: a straight post, a few pegs, and one small green rosette on the flat top. It is built
 * here instead, tree by tree from the level's own colliders, into two meshes for the whole map — one
 * of wood and one of leaves — so a forest is two draw calls however many trees are in it, and every
 * tree in it is a different one.
 *
 * **The collider is what is drawn.** Players climb these, in a headset at arm's length:
 *
 *   * The trunk keeps to its cylinder. Bark relief is cut inwards by at most `BARK_CARVE`, and
 *     nothing on the shaft stands further out than `BARK_PROUD` (a creeper's stem, half sunk in the
 *     bark). Its top is the cylinder's top, because players stand on it. Only the foot flares into
 *     roots, below `FLARE_TOP` and by no more than `FLARE_REACH`: a hand there is at ankle height.
 *   * A bough lies in its box with its spine along the box's top, so what is stood on is what is
 *     seen. Past the box's end it only thins out into twigs.
 *   * Everything with no collider — limbs, twigs, leaves — is above the trunk's top, or past a
 *     bough's end, or too thin to be taken for a hold. The leaves also keep out of `keepClear`: the
 *     air over a trunk top, a bough or a platform, where somebody stands.
 *
 * It is all arithmetic over the level's seed, so there is nothing to download: the trees are there
 * in the first frame, and with no art installed they are the same trees.
 */

export type { TreeSpecies } from './leafTexture.js';

/** Deepest the bark is cut into the trunk. */
export const BARK_CARVE = 0.05;
/** Furthest anything drawn on the climbable shaft stands out of the trunk's cylinder. */
export const BARK_PROUD = 0.045;
/** How far the roots reach out from the cylinder, and the height they are gone by. */
export const FLARE_REACH = 0.34;
export const FLARE_TOP = 1.5;
/** How far the foot is cut in between two roots, on top of the bark's own relief. */
export const FOOT_CARVE = 0.08;
/** How far a bough is drawn back into its trunk, so its root meets the bark all round. */
export const BOUGH_ROOT = 0.25;
/** The most a bough's spine dips under its box's top before the box ends. */
export const BOUGH_DIP = 0.03;

/** How much is spent on each tree. `lite` is for the tiers and headsets with a thinned foliage budget. */
export type TreeDetail = 'full' | 'lite';

interface DetailSpec {
  trunkSides: number;
  /** Metres between the shaft's rings. */
  trunkStep: number;
  creepers: boolean;
  boughSides: number;
  boughRings: number;
  limbSides: number;
  limbRings: number;
  /** Shoots off each limb, each with leaves at its end. */
  forks: number;
  /** Cards on a clump of radius 1 m, and how large each is. */
  cards: number;
  cardSize: number;
  /** Fold each card along its rib: twice the triangles, and it has no edge-on view to vanish in. */
  folded: boolean;
  /** Cards in each bush. */
  bushCards: number;
  texture: number;
}

const DETAIL: Record<TreeDetail, DetailSpec> = {
  full: {
    trunkSides: 24,
    trunkStep: 1.8,
    creepers: true,
    boughSides: 8,
    boughRings: 5,
    limbSides: 6,
    limbRings: 4,
    forks: 2,
    cards: 14,
    cardSize: 1.7,
    folded: true,
    bushCards: 20,
    texture: 1024,
  },
  lite: {
    trunkSides: 12,
    trunkStep: 3,
    creepers: false,
    boughSides: 6,
    boughRings: 4,
    limbSides: 4,
    limbRings: 3,
    forks: 1,
    cards: 13,
    cardSize: 2.1,
    folded: false,
    bushCards: 16,
    texture: 512,
  },
};

/** The full trees at the medium tier's foliage budget and above; the light ones below it. */
export function treeDetailFor(foliageBudget: number): TreeDetail {
  return foliageBudget >= 160 ? 'full' : 'lite';
}

const SPECIES: Record<string, TreeSpecies> = { 'outback-station': 'eucalypt' };

export function treeSpeciesFor(levelId: string): TreeSpecies {
  return SPECIES[levelId] ?? 'broadleaf';
}

export interface TreeSite {
  trunk: CylinderCollider;
  boughs: BoxCollider[];
  /** The `tree` prop on this trunk; a village post has none, and grows no crown. */
  crown: { yaw: number; tint: number } | null;
}

export const isTrunk = (c: Collider): c is CylinderCollider & { drawAs: 'trunk' } => c.kind === 'cylinder' && c.drawAs === 'trunk';
export const isBough = (c: Collider): c is BoxCollider & { drawAs: 'branch' } => c.kind === 'box' && c.drawAs === 'branch';

/** Every trunk on the map with the boughs that grow out of it and the crown that goes on it. */
export function treeSites(level: Pick<LevelDef, 'colliders' | 'props'>): TreeSite[] {
  const sites: TreeSite[] = level.colliders.filter(isTrunk).map((trunk) => {
    const prop = level.props.find((p) => p.kind === 'tree' && Math.hypot(p.position.x - trunk.center.x, p.position.z - trunk.center.z) < 0.01);
    return { trunk, boughs: [], crown: prop ? { yaw: prop.yaw, tint: prop.tint } : null };
  });
  for (const bough of level.colliders.filter(isBough)) {
    // Local +Z points out of the trunk (`LevelBuilder.tree`), so the root is the other end.
    const rootX = bough.center.x - Math.sin(bough.yaw) * bough.half.z;
    const rootZ = bough.center.z - Math.cos(bough.yaw) * bough.half.z;
    let best: TreeSite | null = null;
    let nearest = Infinity;
    for (const site of sites) {
      const d = Math.hypot(site.trunk.center.x - rootX, site.trunk.center.z - rootZ) - site.trunk.radius;
      if (d < nearest) {
        nearest = d;
        best = site;
      }
    }
    if (best) best.boughs.push(bough);
  }
  return sites;
}

/** Air somebody stands in, over a place they can stand: leaves stay out of it. */
interface ClearSpace {
  x: number;
  y0: number;
  y1: number;
  z: number;
  halfX: number;
  halfZ: number;
  yaw: number;
}

const HEADROOM = 2.1;

function keepClear(colliders: readonly Collider[]): ClearSpace[] {
  const out: ClearSpace[] = [];
  for (const c of colliders) {
    if (isTrunk(c)) {
      const top = c.center.y + c.halfHeight;
      out.push({ x: c.center.x, z: c.center.z, y0: top - 0.4, y1: top + HEADROOM, halfX: c.radius + 0.7, halfZ: c.radius + 0.7, yaw: 0 });
    } else if (c.kind === 'box' && (isBough(c) || c.surface.flags & SurfaceFlags.OneWay)) {
      const top = c.center.y + c.half.y;
      out.push({ x: c.center.x, z: c.center.z, y0: top, y1: top + HEADROOM, halfX: c.half.x + 0.3, halfZ: c.half.z, yaw: c.yaw });
    }
  }
  return out;
}

function isClear(spaces: readonly ClearSpace[], x: number, y: number, z: number, margin: number): boolean {
  for (const s of spaces) {
    if (y < s.y0 - margin || y > s.y1 + margin) continue;
    const dx = x - s.x;
    const dz = z - s.z;
    // Past its corner whichever way it is turned.
    const past = s.halfX + s.halfZ + 2 * margin;
    if (Math.abs(dx) > past || Math.abs(dz) > past) continue;
    const c = Math.cos(s.yaw);
    const n = Math.sin(s.yaw);
    if (Math.abs(dx * c - dz * n) < s.halfX + margin && Math.abs(dx * n + dz * c) < s.halfZ + margin) return false;
  }
  return true;
}

type Tint = [number, number, number];

/** A growing mesh of tubes. Rings are shared between their quads, so smooth normals close round them. */
class WoodMesh {
  readonly positions = new Floats();
  readonly colors = new Floats();
  readonly indices = new Corners();

  /** Skin `rings` (all the same length, each going round from side to up) in order. */
  skin(rings: THREE.Vector3[][], tint: (p: THREE.Vector3, ring: number, side: number) => Tint): void {
    const start = this.positions.length / 3;
    const sides = (rings[0] as THREE.Vector3[]).length;
    rings.forEach((ring, r) =>
      ring.forEach((p, s) => {
        this.positions.push3(p.x, p.y, p.z);
        this.colors.push3(...tint(p, r, s));
      }),
    );
    for (let r = 0; r < rings.length - 1; r++) {
      for (let s = 0; s < sides; s++) {
        const a = start + r * sides + s;
        const b = start + r * sides + ((s + 1) % sides);
        this.indices.push(a, b, a + sides);
        this.indices.push(b, b + sides, a + sides);
      }
    }
  }

  /** A flat disc over `ring`, with vertices of its own so its edge stays an edge. */
  cap(ring: THREE.Vector3[], centre: THREE.Vector3, tint: Tint): void {
    const start = this.positions.length / 3;
    for (const p of [centre, ...ring]) {
      this.positions.push3(p.x, p.y, p.z);
      this.colors.push3(...tint);
    }
    for (let s = 0; s < ring.length; s++) this.indices.push(start, start + 1 + s, start + 1 + ((s + 1) % ring.length));
  }

  /** A round tube along `points`, `radii` at each. Open at both ends: they are inside something, or too thin to see. */
  tube(points: THREE.Vector3[], radii: number[], sides: number, tint: Tint): void {
    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();
    const up = new THREE.Vector3();
    const hint = new THREE.Vector3();
    const rings = points.map((p, i) => {
      tangent.copy(points[Math.min(i + 1, points.length - 1)] as THREE.Vector3).sub(points[Math.max(i - 1, 0)] as THREE.Vector3).normalize();
      if (i === 0) hint.set(Math.abs(tangent.y) > 0.9 ? 1 : 0, Math.abs(tangent.y) > 0.9 ? 0 : 1, 0);
      // side × up = tangent, and `up` is carried from ring to ring so the tube does not twist.
      side.crossVectors(hint, tangent).normalize();
      up.crossVectors(tangent, side).normalize();
      hint.copy(up);
      const r = radii[i] as number;
      return Array.from({ length: sides }, (_, s) => {
        const a = (s / sides) * Math.PI * 2;
        return p.clone().addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r);
      });
    });
    this.skin(rings, () => tint);
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.positions.attribute(3));
    geometry.setAttribute('color', this.colors.attribute(3));
    geometry.setIndex(this.indices.attribute());
    geometry.computeVertexNormals();
    return geometry;
  }
}

/** A growing mesh of leaf cards. */
export class LeafMesh {
  readonly positions = new Floats();
  readonly normals = new Floats();
  readonly uvs = new Floats();
  readonly colors = new Floats();
  readonly sway = new Floats();
  readonly indices = new Corners();

  /**
   * One spray: its stem at `stem`, growing along `along`, facing `face`. `normal` is what it is lit
   * by, which is not the way the card faces: see `buildCrown`.
   */
  card(stem: THREE.Vector3, along: THREE.Vector3, face: THREE.Vector3, size: number, cell: number, normal: THREE.Vector3, tint: Tint, folded: boolean): void {
    const start = this.positions.length / 3;
    const across = new THREE.Vector3().crossVectors(along, face).normalize();
    const u0 = (cell % 2) * 0.5;
    const v0 = Math.floor(cell / 2) * 0.5;
    const columns = folded ? [-0.5, 0, 0.5] : [-0.5, 0.5];
    const p = new THREE.Vector3();
    for (const v of [0, 1]) {
      for (const u of columns) {
        p.copy(stem).addScaledVector(along, v * size).addScaledVector(across, u * size);
        // Folded forward at the rib, and drooping at the tip.
        if (folded) p.addScaledVector(face, (u === 0 ? 0.16 : -0.06) * size);
        p.y -= v * size * 0.12;
        this.positions.push3(p.x, p.y, p.z);
        this.normals.push3(normal.x, normal.y, normal.z);
        this.uvs.push2(u0 + (u + 0.5) * 0.5, v0 + v * 0.5);
        // Darker at the stem, deep in the clump, than at the tips in the light.
        const depth = v === 0 ? 0.62 : 1;
        this.colors.push3(tint[0] * depth, tint[1] * depth, tint[2] * depth);
        this.sway.push(v === 0 ? 0.25 : 1);
      }
    }
    const n = columns.length;
    for (let c = 0; c < n - 1; c++) {
      const a = start + c;
      this.indices.push(a, a + 1, a + n);
      this.indices.push(a + 1, a + n + 1, a + n);
    }
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.positions.attribute(3));
    geometry.setAttribute('normal', this.normals.attribute(3));
    geometry.setAttribute('uv', this.uvs.attribute(2));
    geometry.setAttribute('color', this.colors.attribute(3));
    geometry.setAttribute(SWAY_ATTRIBUTE, this.sway.attribute(1));
    geometry.setIndex(this.indices.attribute());
    return geometry;
  }
}

export const SWAY_ATTRIBUTE = 'sway';

/** Greens, linear, that the leaf pictures is multiplied by. One a tree, varied clump by clump. */
const LEAF_TINTS: Record<TreeSpecies, number[]> = {
  broadleaf: [0xa9b098, 0x8f9f8c, 0xbdb890],
  eucalypt: [0xb2b496, 0xa3ac98, 0xbdb592],
};

export interface TreeGeometry {
  wood: THREE.BufferGeometry;
  leaves: THREE.BufferGeometry | null;
}

/** How far a root stands out of the ground beside the tree, at the most, and further out: a hand feels the ground, not the root. */
export const ROOT_PROUD = 0.17;
const ROOT_LOW = 0.05;

/** Height of the ground at a place, where it is terrain; null anywhere else. */
type GroundAt = (x: number, z: number) => number | null;

/** The height of the ground: terrain, and with `flats` the tops of the wide earth floors as well. */
function groundOf(colliders: readonly Collider[], flats = false): GroundAt {
  const floors = flats ? colliders.filter((c): c is BoxCollider => c.kind === 'box' && c.yaw === 0 && !c.drawAs && (c.surface.material === 'redEarth' || c.surface.material === 'dirt') && c.half.x * c.half.z > 60) : [];
  const fields = colliders.filter((c): c is HeightfieldCollider => c.kind === 'heightfield');
  return (x, z) => {
    let top: number | null = null;
    for (const hf of fields) {
      if (x < hf.minX || z < hf.minZ || x > heightfieldMaxX(hf) || z > heightfieldMaxZ(hf)) continue;
      top = Math.max(top ?? -Infinity, heightfieldHeight(hf, x, z));
    }
    for (const { center, half } of floors) {
      if (Math.abs(x - center.x) <= half.x && Math.abs(z - center.z) <= half.z) top = Math.max(top ?? -Infinity, center.y + half.y);
    }
    return top;
  };
}

/**
 * The roots of a tree, running out from its foot over the ground and into it. Mostly buried, so
 * that nothing solid is missing where they are drawn; they stop where the ground falls away.
 */
function buildRoots(wood: WoodMesh, trunk: CylinderCollider, spec: DetailSpec, rand: Rand, ground: GroundAt): void {
  const base = trunk.center.y - trunk.halfHeight;
  const { x, z } = trunk.center;
  const here = ground(x, z);
  // A post on a deck, or one standing in a pool, has none.
  if (here === null || Math.abs(here - base) > 0.6 || trunk.radius < 0.3) return;
  const count = spec.creepers ? rand.int(6, 9) : rand.int(5, 7);
  const turn = rand.range(0, Math.PI * 2);
  const grown = Math.min(1.35, trunk.radius / 0.55);
  /** One root from a place on the ground, `long` metres, and where it was half way. */
  const run = (from: { x: number; z: number }, heading: number, long: number, thick: number, wave: number, rise: number, steps: number, sides: number): { x: number; z: number; heading: number } | null => {
    let [px, pz, last] = [from.x, from.z, ground(from.x, from.z) ?? here];
    let half: { x: number; z: number; heading: number } | null = null;
    const bend = rand.range(-0.5, 0.5);
    const points: THREE.Vector3[] = [];
    const radii: number[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const y = ground(px, pz);
      if (y === null || Math.abs(y - last) > 0.22) break;
      last = y;
      const r = thick * (1 - 0.74 * t);
      // Highest at the tree, where it comes out of the foot, rising and sinking on the way, and gone at the end.
      const proud = Math.min(ROOT_LOW + (ROOT_PROUD - ROOT_LOW) * (1 - t) ** 1.6 * (rise > 0 ? 1 : 0.4), r * 1.35) * (t > 0.99 ? -1 : 0.74 + 0.26 * Math.cos(t * 9 + wave)) + (s === 0 ? rise : 0);
      points.push(new THREE.Vector3(px, y + proud - r, pz));
      radii.push(r);
      if (s === Math.floor(steps / 2)) half = { x: px, z: pz, heading };
      heading += ((bend * 1.4 + rand.range(-0.5, 0.5)) / steps) * 2;
      px += (Math.cos(heading) * long) / steps;
      pz += (Math.sin(heading) * long) / steps;
    }
    if (points.length > 2) wood.tube(points, radii, sides, [0.78, 0.76, 0.66]);
    return points.length > steps / 2 + 1 ? half : null;
  };
  for (let k = 0; k < count; k++) {
    const heading = turn + ((k + rand.range(-0.3, 0.3)) / count) * Math.PI * 2;
    const thick = rand.range(0.13, 0.22) * grown;
    // From inside the trunk, so that no cut end shows.
    const from = { x: x + Math.cos(heading) * trunk.radius * 0.5, z: z + Math.sin(heading) * trunk.radius * 0.5 };
    const half = run(from, heading, rand.range(2, 3.8) * grown, thick, k, 0.24, 6, spec.creepers ? 6 : 5);
    // Every other one parts in two on the way.
    if (half && k % 2 === 0) run(half, half.heading + rand.range(0.5, 0.9) * (rand.bool() ? 1 : -1), rand.range(0.7, 1.4), thick * 0.55, k + 2, 0, 3, 4);
  }
}

/**
 * Every tree on the map, as one mesh of wood and one of leaves, in world coordinates; and up to
 * `bushes` of its bushes, which are the same leaves growing out of the ground and cost no draw call.
 */
export function buildTrees(level: Pick<LevelDef, 'colliders' | 'props' | 'seed'>, species: TreeSpecies, detail: TreeDetail, bushes = 0): TreeGeometry {
  const spec = DETAIL[detail];
  const wood = new WoodMesh();
  const leaves = new LeafMesh();
  const spaces = keepClear(level.colliders);
  // A bough's leaves are past its own end, but may hang over a neighbour's trunk, and players stand there.
  const trunkTops = keepClear(level.colliders.filter(isTrunk));
  const ground = groundOf(level.colliders, species === 'eucalypt');
  treeSites(level).forEach((site, i) => {
    // Its own stream, from the trunk's id: a tree does not change because another one was moved.
    const rand = new Rand((level.seed ^ Math.imul(site.trunk.id + 1, 0x9e3779b1)) >>> 0);
    const tint = new THREE.Color(LEAF_TINTS[species][(site.crown?.tint ?? i) % 3] as number);
    tint.multiplyScalar(rand.range(0.85, 1.15));
    buildTrunk(wood, leaves, site.trunk, species, spec, rand, tint);
    // A stream of their own: the leaves, and the light baked through them, stay where they are.
    buildRoots(wood, site.trunk, spec, new Rand((level.seed ^ Math.imul(site.trunk.id + 1, 0x85ebca6b)) >>> 0), ground);
    for (const bough of site.boughs) buildBough(wood, leaves, bough, species, spec, rand, tint, trunkTops, spaces);
    if (site.crown) buildCrown(wood, leaves, site, species, spec, rand, tint, spaces);
  });
  for (const bush of level.props.filter((p) => p.kind === 'bush').slice(0, bushes)) buildBush(leaves, bush, species, spec);
  return { wood: wood.geometry(), leaves: leaves.indices.length > 0 ? leaves.geometry() : null };
}

/** Bark reads darker in its furrows and greener near the damp ground; multiplied into the bark texture. */
function barkTint(species: TreeSpecies, height: number, furrow: number, x: number, z: number): Tint {
  const shade = 1 - furrow * 0.45;
  // The foot stands in its own shadow.
  const ground = 0.62 + 0.38 * Math.min(1, Math.max(0, height) / 0.9);
  const k = shade * ground;
  if (species === 'eucalypt') return [k, k, k];
  const damp = Math.max(0, 1 - height / 5) * Math.max(0, fractalNoise2(x * 1.3 + 40, z * 1.3 + height * 0.5, 7, 2)) * 1.6;
  const moss = Math.min(0.75, damp);
  // Old wet bark is grey and greened over, paler where lichen has it.
  const lichen = Math.max(0, fractalNoise2(x * 0.9 + 9, z * 0.9 + height * 0.35, 31, 2)) * 0.7;
  const pale = k * (1 + lichen * 0.5);
  return [pale * (1 - moss * 0.45), pale * 1.02 * (1 + moss * 0.1), pale * 0.98 * (1 - moss * 0.4)];
}

function buildTrunk(wood: WoodMesh, leaves: LeafMesh, trunk: CylinderCollider, species: TreeSpecies, spec: DetailSpec, rand: Rand, tint: THREE.Color): void {
  const { x, z } = trunk.center;
  const base = trunk.center.y - trunk.halfHeight;
  const top = trunk.center.y + trunk.halfHeight;
  const sides = spec.trunkSides;
  const R = trunk.radius;

  // Roots stand at whole sides, so each has a vertex along its ridge.
  const roots = Array.from({ length: sides }, () => 0);
  const count = species === 'eucalypt' ? 4 : 5;
  const turn = rand.int(0, sides);
  for (let k = 0; k < count; k++) {
    const s = (turn + Math.round((k / count) * sides) + rand.int(0, 2)) % sides;
    const size = rand.range(0.7, 1);
    roots[s] = Math.max(roots[s] as number, size);
    for (const d of [-1, 1]) {
      const n = (s + d + sides) % sides;
      roots[n] = Math.max(roots[n] as number, size * 0.22);
    }
  }
  const reach = FLARE_REACH * (species === 'eucalypt' ? 0.4 : 1);

  const heights = [base - 0.5, base, base + 0.18, base + 0.5, base + 0.95, base + FLARE_TOP];
  const shaft = Math.max(1, Math.round((top - 0.05 - (heights[5] as number)) / spec.trunkStep));
  for (let r = 1; r <= shaft; r++) heights.push((heights[5] as number) + ((top - 0.05 - (heights[5] as number)) * r) / shaft);
  heights.push(top);

  const phase = rand.range(0, 100);
  const furrows = new Map<THREE.Vector3, number>();
  const rings = heights.map((y, r) =>
    Array.from({ length: sides }, (_, s) => {
      const a = (s / sides) * Math.PI * 2;
      const up = y - base;
      // Hollows that wander up the trunk, running on from the gaps between the roots.
      const hollow = Math.max(0, fractalNoise2(phase + Math.cos(a) * 1.4, Math.sin(a) * 1.4 + up * 0.16, 11, 2) * 1.5 + 0.35 - (roots[s] as number) * 0.6 * Math.max(0, 1 - up / 4));
      let radius = R - Math.min(1, hollow) * BARK_CARVE;
      const flare = Math.max(0, 1 - Math.max(0, up) / FLARE_TOP);
      radius += (roots[s] as number) * reach * Math.pow(flare, 2.2);
      // Between two roots the foot is cut in, which is what makes them stand out as roots.
      radius -= (1 - (roots[s] as number)) * FOOT_CARVE * flare;
      // A worn lip, not a sawn edge, and no more: the cap is what a player stands on.
      if (r === heights.length - 1) radius = R - 0.05;
      // side × up = +Y, the way `skin` wants its rings: x, then −z.
      const p = new THREE.Vector3(x + Math.cos(a) * radius, y, z - Math.sin(a) * radius);
      furrows.set(p, Math.min(1, hollow));
      return p;
    }),
  );
  wood.skin(rings, (p) => barkTint(species, p.y - base, furrows.get(p) ?? 0, p.x, p.z));
  wood.cap(rings[rings.length - 1] as THREE.Vector3[], new THREE.Vector3(x, top, z), [0.9, 0.86, 0.78]);

  if (species === 'eucalypt') return;
  // Creepers up the bark, their stems half sunk in it: the one thing that breaks a straight outline
  // without moving what is climbed.
  const creepers = spec.creepers ? rand.int(2, 5) : rand.int(0, 3);
  for (let k = 0; k < creepers; k++) {
    const stem = rand.range(0.03, 0.05);
    const climb = Math.min(top - base - 0.4, rand.range(5, 14));
    const twist = rand.range(0.12, 0.4) * (rand.bool() ? 1 : -1);
    const from = rand.range(0, Math.PI * 2);
    const steps = Math.ceil(climb / 0.7);
    const points: THREE.Vector3[] = [];
    const radii: number[] = [];
    for (let s = 0; s <= steps; s++) {
      const up = (s / steps) * climb;
      const a = from + twist * up + Math.sin(up * 1.3 + from) * 0.2;
      const r = stem * (1 - (s / steps) * 0.55);
      const out = R - r + BARK_PROUD - 0.01;
      points.push(new THREE.Vector3(x + Math.cos(a) * out, base + up - 0.05, z + Math.sin(a) * out));
      radii.push(r);
    }
    if (spec.creepers) wood.tube(points, radii, 4, [0.62, 0.6, 0.5]);
    // Its leaves, flat against the bark and over nobody's head.
    const every = spec.creepers ? 1 : 2;
    for (let s = rand.int(0, every); s < points.length; s += every) {
      const p = points[s] as THREE.Vector3;
      if (p.y - Math.max(base, 0) < 3.6 || p.y > top - 1) continue;
      const out = new THREE.Vector3(p.x - x, 0, p.z - z).normalize();
      const across = new THREE.Vector3(out.z, 0, -out.x);
      const along = across.multiplyScalar(rand.range(-0.7, 0.7)).add(new THREE.Vector3(0, rand.bool() ? 1 : -1, 0)).addScaledVector(out, 0.22).normalize();
      const face = out.clone().addScaledVector(along, -out.dot(along)).normalize();
      const l = rand.range(0.5, 0.85);
      leaves.card(p.clone().addScaledVector(out, 0.05), along, face, rand.range(0.7, 1.25), rand.int(0, 4), out.clone().add(new THREE.Vector3(0, 0.4, 0)).normalize(), [tint.r * l, tint.g * l, tint.b * l], spec.folded);
    }
  }
}

/** A frame for one branch box: its long axis out of the trunk, its side, and up. */
function boughFrame(bough: BoxCollider): { side: THREE.Vector3; out: THREE.Vector3; at: (s: number, y: number, z: number) => THREE.Vector3 } {
  const side = new THREE.Vector3(Math.cos(bough.yaw), 0, -Math.sin(bough.yaw));
  const out = new THREE.Vector3(Math.sin(bough.yaw), 0, Math.cos(bough.yaw));
  const at = (s: number, y: number, z: number): THREE.Vector3 =>
    new THREE.Vector3(bough.center.x, bough.center.y + y, bough.center.z).addScaledVector(side, s).addScaledVector(out, z);
  return { side, out, at };
}

function buildBough(wood: WoodMesh, leaves: LeafMesh, bough: BoxCollider, species: TreeSpecies, spec: DetailSpec, rand: Rand, leafTint: THREE.Color, trunkTops: readonly ClearSpace[], keepOff: readonly ClearSpace[]): void {
  const { half } = bough;
  const { side, out, at } = boughFrame(bough);
  const sides = spec.boughSides;
  const phase = rand.range(0, Math.PI * 2);
  const bends = rand.range(0.8, 1.6);
  const from = -half.z - BOUGH_ROOT;

  const rings: THREE.Vector3[][] = [];
  const knots: number[] = [];
  for (let r = 0; r < spec.boughRings; r++) {
    const t = r / (spec.boughRings - 1);
    const z = from + (half.z - from) * t;
    // Thick at the trunk, thinner and knuckled further out.
    const knot = r === 0 || r === spec.boughRings - 1 ? 0 : rand.range(-0.02, 0.025);
    const wide = Math.min(half.x, half.x * (1 - t * 0.6) + knot);
    const tall = half.y * (1 - t * 0.55);
    // It bends from side to side as far as its box leaves it room; its spine stays on the box's top.
    const sway = (half.x - wide) * Math.sin(phase + t * Math.PI * 2 * bends);
    const spine = half.y - (r === 0 ? 0 : t * BOUGH_DIP * 0.8);
    knots.push(knot);
    rings.push(
      Array.from({ length: sides }, (_, s) => {
        // Starting a quarter turn on, so the first vertex of every ring is its top.
        const a = (s / sides) * Math.PI * 2 + Math.PI / 2;
        return at(sway + Math.cos(a) * wide, spine - tall + Math.sin(a) * tall, z);
      }),
    );
  }
  // Past the box it closes down to the thickness of a twig.
  const lastSway = (half.x - half.x * 0.4) * Math.sin(phase + Math.PI * 2 * bends);
  const end = at(lastSway, half.y - BOUGH_DIP - half.y * 0.45, half.z + 0.22);
  rings.push(
    Array.from({ length: sides }, (_, s) => {
      const a = (s / sides) * Math.PI * 2 + Math.PI / 2;
      return end.clone().addScaledVector(side, Math.cos(a) * 0.05).add(new THREE.Vector3(0, Math.sin(a) * 0.05, 0));
    }),
  );
  wood.skin(rings, (p, r, s) => {
    // The underside is in the bough's own shade, and moss lies along the top of a jungle one.
    const under = Math.max(0, -Math.sin((s / sides) * Math.PI * 2 + Math.PI / 2));
    const k = (0.95 - under * 0.4) * (1 - Math.max(0, -(knots[r] ?? 0)) * 8);
    if (species === 'eucalypt') return [k, k, k];
    const moss = Math.max(0, 1 - under * 3) * Math.max(0, fractalNoise2(p.x * 1.1, p.z * 1.1, 23, 2) + 0.1);
    return [k * (1 - moss * 0.4), k * (1 + moss * 0.2), k * (1 - moss * 0.3)];
  });

  // Sprays off its sides, out of the way of anybody on top of it.
  for (const sign of [1, -1]) {
    const tip = at(sign * (half.x + rand.range(0.4, 0.8)), rand.range(-0.35, 0.1), half.z * (2 * rand.range(0.5, 0.9) - 1));
    leafClump(leaves, tip, 0.6, tip.clone().addScaledVector(side, -sign), species, spec, rand, leafTint, keepOff, 0.7);
  }

  // The end forks into twigs with a spray on each. They are past where anybody stands.
  const forks = spec.folded ? 3 : 2;
  const barkTone: Tint = [0.85, 0.85, 0.8];
  for (let f = 0; f < forks; f++) {
    const spread = (f / (forks - 1)) * 2 - 1;
    const length = rand.range(0.6, 1.1);
    const heading = out.clone().addScaledVector(side, spread * 0.8).normalize();
    const rise = species === 'eucalypt' ? rand.range(-0.1, 0.15) : rand.range(0.05, 0.45);
    const tip = end.clone().addScaledVector(heading, length).add(new THREE.Vector3(0, rise * length, 0));
    const mid = end.clone().lerp(tip, 0.5).add(new THREE.Vector3(0, 0.06, 0));
    wood.tube([end.clone().addScaledVector(out, -0.08), mid, tip], [0.045, 0.03, 0.012], spec.folded ? 4 : 3, barkTone);
    const clump = species === 'eucalypt' ? 0.62 : 0.72;
    leafClump(leaves, tip, clump, tip.clone().addScaledVector(out, -1), species, spec, rand, leafTint, trunkTops, 0.8);
  }
}

/**
 * The limbs and leaves above a trunk's top.
 *
 * A vase: limbs leave the trunk just under its top, rise, and spread, each forking into shoots with
 * a clump of leaves on the end. So the crown is held up by wood you can follow, the top of the
 * trunk is an open crotch with a roof over it rather than a bush to stand in, and nothing hangs
 * below the last bough.
 */
function buildCrown(wood: WoodMesh, leaves: LeafMesh, site: TreeSite, species: TreeSpecies, spec: DetailSpec, rand: Rand, tint: THREE.Color, spaces: readonly ClearSpace[]): void {
  const { trunk } = site;
  const height = trunk.halfHeight * 2;
  const top = trunk.center.y + trunk.halfHeight;
  const gum = species === 'eucalypt';
  const spread = Math.min(gum ? 5.4 : 7.6, Math.max(gum ? 3.2 : 4, height * (gum ? 0.27 : 0.36)));
  const rise = spread * (gum ? 0.95 : 0.62);
  const limbs = gum ? 5 : 6;
  const centre = new THREE.Vector3(trunk.center.x, top + rise * 0.55, trunk.center.z);
  const tone: Tint = gum ? [1.05, 1.03, 1] : [0.82, 0.84, 0.76];

  for (let l = 0; l < limbs; l++) {
    // The last goes up rather than out, and closes the middle of the roof.
    const leader = l === limbs - 1;
    const angle = (site.crown?.yaw ?? 0) + (l / (limbs - 1)) * Math.PI * 2 + rand.range(-0.25, 0.25);
    const dir = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
    const reach = leader ? spread * 0.22 : spread * rand.range(0.62, 0.84);
    const lift = leader ? rise * 1.25 : rise * rand.range(0.7, 1.05);
    const root = top - rand.range(0.35, gum ? 1.1 : 0.8);
    const wander = rand.range(-0.35, 0.35);
    const across = new THREE.Vector3(dir.z, 0, -dir.x);
    const thick = trunk.radius * (gum ? 0.3 : 0.34);
    const at = (t: number): THREE.Vector3 =>
      new THREE.Vector3(trunk.center.x, root, trunk.center.z)
        .addScaledVector(dir, trunk.radius * 0.55 + reach * Math.pow(t, 0.85))
        .addScaledVector(across, Math.sin(t * Math.PI * 1.5) * wander)
        .add(new THREE.Vector3(0, (top - root + lift) * Math.pow(t, gum ? 1 : 0.9), 0));
    const points = Array.from({ length: spec.limbRings }, (_, r) => at(r / (spec.limbRings - 1)));
    wood.tube(points, points.map((_, r) => thick * (1 - (r / (spec.limbRings - 1)) * 0.78)), spec.limbSides, tone);

    const clump = spread * (gum ? 0.27 : 0.33);
    const ends: { p: THREE.Vector3; r: number }[] = [{ p: at(1), r: clump }];
    const shoots = spec.forks + (gum ? 1 : 0);
    for (let f = 0; f < shoots; f++) {
      const t = 0.5 + (f / shoots) * 0.35;
      const from = at(t);
      const turn = angle + (f % 2 === 0 ? 1 : -1) * rand.range(0.6, 1.1);
      const length = spread * rand.range(0.3, 0.42);
      const tip = from.clone().add(new THREE.Vector3(Math.sin(turn) * length, length * rand.range(0.25, 0.75), Math.cos(turn) * length));
      const mid = from.clone().lerp(tip, 0.55).add(new THREE.Vector3(0, length * 0.08, 0));
      wood.tube([from, mid, tip], [thick * 0.42, thick * 0.28, thick * 0.1], Math.max(3, spec.limbSides - 2), tone);
      ends.push({ p: tip, r: clump * rand.range(0.72, 0.95) });
    }
    for (const end of ends) leafClump(leaves, end.p, end.r, centre, species, spec, rand, tint, spaces, 1);
  }
}

/**
 * A clump of sprays round `centre`.
 *
 * Each card is lit by a normal bent outwards from the clump and from the crown, not by the way it
 * happens to face. A few hundred flat cards lit by their own faces are a few hundred different
 * brightnesses, which reads as confetti; lit as the outside of the mass they make up, they read as
 * foliage with a bright top and a shaded underside.
 */
function leafClump(
  leaves: LeafMesh,
  centre: THREE.Vector3,
  radius: number,
  crown: THREE.Vector3,
  species: TreeSpecies,
  spec: DetailSpec,
  rand: Rand,
  tint: THREE.Color,
  spaces: readonly ClearSpace[],
  density: number,
): void {
  const gum = species === 'eucalypt';
  const count = Math.max(3, Math.round(spec.cards * density * (gum ? 3 : 1) * Math.pow(radius, 1.3)));
  const hue = rand.range(-0.08, 0.08);
  const outward = new THREE.Vector3();
  const along = new THREE.Vector3();
  const face = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const stem = new THREE.Vector3();
  const middle = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    // Evenly round the clump (a golden spiral), so a few big cards leave no bald side.
    const y = 1 - ((i + 0.5) / count) * 1.7;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.399963 + hue * 40;
    outward.set(Math.cos(a) * ring, y, Math.sin(a) * ring);
    const size = spec.cardSize * rand.range(0.8, 1.15) * Math.min(1, 0.55 + radius * 0.4) * (gum ? 0.85 : 1);
    // A spray grows outwards and a little along the clump; a gum's hangs.
    along.set(outward.x + rand.range(-0.5, 0.5), outward.y * 0.55 + (gum ? -1.35 : 0.1) + rand.range(-0.25, 0.25), outward.z + rand.range(-0.5, 0.5));
    if (along.lengthSq() < 0.04) along.set(1, 0, 0);
    along.normalize();
    face.set(rand.range(-0.6, 0.6), gum ? 0.3 : 0.9, rand.range(-0.6, 0.6)).addScaledVector(outward, 0.7);
    face.addScaledVector(along, -face.dot(along));
    if (face.lengthSq() < 0.01) face.set(along.z, 0, -along.x);
    face.normalize();
    stem.copy(centre).addScaledVector(outward, radius * rand.range(0.15, 0.55));
    stem.y -= outward.y * radius * 0.25;
    middle.copy(stem).addScaledVector(along, size * 0.5);
    const spin = rand.int(0, 4);
    if (!isClear(spaces, middle.x, middle.y, middle.z, size * 0.42)) continue;

    normal.copy(middle).sub(crown).normalize().multiplyScalar(0.7).addScaledVector(outward, 0.8);
    normal.y += 0.35;
    normal.normalize();
    // The clump shades its own underside.
    const light = (0.62 + 0.38 * Math.min(1, Math.max(0, outward.y * 0.7 + 0.55))) * rand.range(0.88, 1.12);
    leaves.card(stem, along, face, size, spin, normal, [tint.r * light * (1 + hue), tint.g * light, tint.b * light * (1 - hue)], spec.folded);
  }
}

/** A bush: sprays fanned out of one spot on the ground, about as big as the model it replaced. */
function buildBush(leaves: LeafMesh, bush: PropInstance, species: TreeSpecies, spec: DetailSpec): void {
  const rand = new Rand(hashString(`${bush.position.x.toFixed(2)},${bush.position.z.toFixed(2)}`));
  const tint = new THREE.Color(LEAF_TINTS[species][bush.tint % 3] as number).multiplyScalar(rand.range(0.55, 0.85));
  const root = new THREE.Vector3(bush.position.x, bush.position.y - 0.04, bush.position.z);
  const along = new THREE.Vector3();
  const face = new THREE.Vector3();
  const normal = new THREE.Vector3();
  for (let i = 0; i < spec.bushCards; i++) {
    const a = bush.yaw + i * 2.399963;
    // The first few stand up in the middle, the rest lean out round them.
    const lean = 0.25 + 0.95 * Math.sqrt(i / spec.bushCards);
    along.set(Math.sin(a) * Math.sin(lean), Math.cos(lean), Math.cos(a) * Math.sin(lean));
    // Facing up and in, so a spray shows its leaves to somebody looking down at it.
    face.set(-Math.sin(a) * Math.cos(lean), Math.sin(lean), -Math.cos(a) * Math.cos(lean));
    face.addScaledVector(new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)), rand.range(-0.5, 0.5)).normalize();
    normal.set(along.x * 0.7, 1, along.z * 0.7).normalize();
    const size = bush.scale * rand.range(0.7, 1.1);
    const light = rand.range(0.8, 1.1);
    // Several stems, not one.
    const from = root.clone().add(new THREE.Vector3(Math.sin(a) * 0.22 * lean * bush.scale, 0, Math.cos(a) * 0.22 * lean * bush.scale));
    leaves.card(from, along, face, size, rand.int(0, 4), normal, [tint.r * light, tint.g * light, tint.b * light], spec.folded);
  }
}

/** Average brightness of the bark's photograph, linear. */
const BARK_MEAN = 0.084;

/**
 * Bark from as near as a palm is laid on it. Its photograph is metres across and a blur at arm's length,
 * so the same one is read again four times as small, and only by pixels that are near: a ridge of bark
 * is ridged itself. It gives the grain and the cracks.
 */
function barkByHand(material: THREE.MeshStandardMaterial): void {
  const previous = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `float byHand = 1.0 - smoothstep( 1.4, 4.5, distance( vTriWorld, cameraPosition ) );
         float ridge = 1.0;
         if ( byHand > 0.0 ) {
           ridge = dot( triSample( map, triWeights(), uTriplanarScale * 3.7 ).rgb, vec3( 0.3333 ) ) / ${BARK_MEAN};
           float crack = smoothstep( 0.35, 0.95, ridge );
           diffuseColor.rgb *= mix( 1.0, ( 0.35 + 0.65 * crack ) * ( 0.62 + 0.42 * min( ridge, 1.9 ) ), byHand );
         }
         #include <color_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `${key}:hand`;
}

/** Which way moss grows thickest: the side the morning sun does not reach. */
const MOSS_SIDE = new THREE.Vector3(-0.32, 0, -0.95);

/**
 * An old oak's bark with moss on it, in the place of the plain one every map has: it climbs from the wet
 * ground on the side away from the sun, and lies along the top of whatever is level.
 */
function mossOnBark(material: THREE.MeshStandardMaterial): void {
  const from = '/textures/bark/oak';
  void Promise.all([loadScan(`${from}_color.ktx2`, 'color'), loadScan(`${from}_orm.ktx2`, 'data'), material.normalMap ? loadScan(`${from}_normal.ktx2`, 'normal') : null]).then(([color, orm, normal]) => {
    if (!color || !orm || (material.normalMap && !normal)) return;
    material.map = color;
    material.roughnessMap = material.metalnessMap = material.aoMap = orm;
    if (normal) material.normalMap = normal;
  });
  const previous = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      // The second reading that hides the tile is laid turned, and bark runs one way: up.
      .replace('mat2( 0.788, 0.616, -0.616, 0.788 )', 'mat2( 1.0, 0.0, 0.0, 1.0 )')
      .replace('mat2( 0.423, -0.906, 0.906, 0.423 ) * 0.29', 'mat2( 0.29, 0.0, 0.0, 0.29 )')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float barkMoss = 0.0;
         {
           float bark = dot( diffuseColor.rgb, vec3( 0.3333 ) );
           float away = dot( vTriNormal, vec3( ${MOSS_SIDE.x.toFixed(2)}, 0.0, ${MOSS_SIDE.z.toFixed(2)} ) );
           vec2 at = vec2( vTriWorld.x * 0.8 + vTriWorld.z * 0.6, vTriWorld.y * 0.55 );
           float patches = triNoise( at * 1.7 + 4.0 ) * 0.65 + triNoise( at * 6.1 ) * 0.35;
           float low = 1.0 - smoothstep( 0.2, 5.5, vTriWorld.y );
           barkMoss = smoothstep( 0.62, 0.86, patches * 0.62 + away * 0.16 + low * 0.3 + max( vTriNormal.y, 0.0 ) * 0.42 );
           // Thick in the cracks first, and lit by its own soft pile.
           barkMoss *= 1.0 - 0.55 * smoothstep( 0.1, 0.3, bark );
           diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.075, 0.105, 0.018 ) * ( 0.55 + 7.0 * bark ), barkMoss );
         }`,
      )
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n roughnessFactor = mix( roughnessFactor, 0.95, barkMoss );');
  };
  material.customProgramCacheKey = () => `${key}:moss`;
}

/** Wood: the level's own bark, tinted by the vertex colours, paled into patches on a gum, and an old oak's under moss where it is `mossy`. */
export function barkMaterial(material: THREE.MeshStandardMaterial, species: TreeSpecies, mossy = false): THREE.MeshStandardMaterial {
  const byHand = material.map !== null;
  if (byHand) barkByHand(material);
  if (species !== 'eucalypt') {
    if (byHand && mossy) mossOnBark(material);
    return material;
  }
  const previous = material.onBeforeCompile.bind(material);
  const previousKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n varying vec3 vBark;')
      // The mesh is in world coordinates and is never moved.
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vBark = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vBark;
         float barkHash( vec3 p ) {
           p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
           p += dot( p, p.yxz + 33.33 );
           return fract( ( p.x + p.y ) * p.z );
         }
         float barkNoise( vec3 p ) {
           vec3 i = floor( p );
           vec3 f = fract( p );
           f = f * f * ( 3.0 - 2.0 * f );
           return mix(
             mix( mix( barkHash( i ), barkHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( barkHash( i + vec3( 0, 1, 0 ) ), barkHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
             mix( mix( barkHash( i + vec3( 0, 0, 1 ) ), barkHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( barkHash( i + vec3( 0, 1, 1 ) ), barkHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
             f.z );
         }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         {
           // A river red gum: rough brown bark at the foot, shed above it in long plates that leave
           // smooth cream, grey and tan. The bark texture's own grain stays, much softened.
           float grain = dot( diffuseColor.rgb, vec3( 0.3, 0.5, 0.2 ) );
           float plates = barkNoise( vBark * vec3( 2.6, 0.75, 2.6 ) ) * 0.7 + barkNoise( vBark * vec3( 7.0, 2.2, 7.0 ) ) * 0.3;
           vec3 smoothBark = mix( vec3( 0.50, 0.38, 0.25 ), vec3( 0.36, 0.31, 0.24 ), smoothstep( 0.46, 0.5, plates ) );
           smoothBark = mix( smoothBark, vec3( 0.30, 0.17, 0.09 ), smoothstep( 0.62, 0.66, plates ) );
           smoothBark *= 0.7 + min( grain * 2.4, 0.5 );
           // Skin, not bark: next to none of the grain a hand finds lower down. The low tier has no photograph to find it in.
           ${byHand ? 'smoothBark *= mix( 1.0, 0.94 + 0.06 * min( ridge, 1.6 ), byHand );' : ''}
           #ifdef USE_COLOR
             smoothBark *= vColor;
           #endif
           float shed = smoothstep( 1.6, 2.4, vBark.y + ( plates - 0.5 ) * 4.5 );
           diffuseColor.rgb = mix( diffuseColor.rgb, smoothBark, shed );
         }`,
      );
  };
  material.customProgramCacheKey = () => `${previousKey()}:gum`;
  return material;
}

/** Leaves, with the wind's clock on `userData.wind`. */
export function leafMaterial(species: TreeSpecies, detail: TreeDetail, antialias: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    map: leafTexture(species, DETAIL[detail].texture),
    alphaTest: LEAF_ALPHA_TEST,
    // Smooths the cut edge where the picture is multisampled, and only there: with no samples to
    // cover it writes the part-transparent edge pixel as it is, and every leaf on the low tier had
    // a white outline.
    alphaToCoverage: antialias,
    // Colour replaced, alpha left as it was. The leaf's own alpha is there to choose samples and has no
    // business in the picture: kept, it came out of the high tier's post-processing as a white
    // outline round every leaf.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.ZeroFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.8,
    metalness: 0,
  });
  // Photographed leaves in the drawn ones' place, when they are here.
  void loadScan(`/textures/plants/${species}.ktx2`, 'color', { repeat: false }).then((scan) => {
    if (scan) material.map = scan;
  });
  const wind = { value: 0 };
  material.userData.wind = wind;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = wind;
    shader.uniforms.uGale = WIND.gale;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n attribute float ${SWAY_ATTRIBUTE};\n uniform float uWind;\n uniform float uGale;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND_GLSL}`);
    if (species === 'eucalypt') {
      // A gum's leaf is grey with wax, both sides of it, and the crown is silver where it turns in the wind.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         {
           float wax = dot( diffuseColor.rgb, vec3( 0.25, 0.6, 0.15 ) );
           diffuseColor.rgb = mix( diffuseColor.rgb, wax * vec3( 1.02, 1.08, 0.98 ), 0.62 ) * ( gl_FrontFacing ? 1.32 : 1.65 );
         }`,
      );
    }
    shader.fragmentShader = shader.fragmentShader
      // Lit by the normal of the crown it belongs to, from either side: a double-sided material turns
      // the normal round on a back face, and half the cards would be lit as the inside of the tree.
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize( vNormal );')
      // Sun through the leaf: the side away from it glows a warmer green, most of all looking into it.
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
         // The sky's reflection is taken from the crown's normal, not the leaf's, so most of it is false:
         // left whole it laid a pale blue film over every tree.
         reflectedLight.indirectSpecular *= 0.2;
         reflectedLight.directSpecular *= 0.12;
         #if NUM_DIR_LIGHTS > 0
         {
           vec3 toSun = directionalLights[ 0 ].direction;
           float behind = max( 0.0, -dot( normal, toSun ) );
           float into = pow( max( 0.0, dot( normalize( vViewPosition ), -toSun ) ), 3.0 );
           float through = behind * 0.14 + into * 0.16;
           #ifdef PLACE_LIT
             if ( placed ) through *= ( 0.15 + 0.85 * place.sun ) * place.clear;
           #endif
           reflectedLight.directDiffuse += directionalLights[ 0 ].color * diffuseColor.rgb * vec3( 0.95, 1.2, 0.3 ) * through;
         }
         #endif`,
      );
  };
  material.customProgramCacheKey = () => `leaves:${species}`;
  return material;
}

/**
 * The wind, in the vertex shader: a slow lean that crosses the map as a gust, and a quick flutter
 * that differs from card to card. Weighted by `sway`, so a spray moves at its tips and holds at its
 * stem; wood has no such attribute and does not move, which matters on something being climbed.
 */
const WIND_GLSL = `
  {
    float gust = uGale * ( 0.55 + 0.45 * sin( uWind * 0.37 + position.x * 0.045 + position.z * 0.06 ) );
    float lean = sin( uWind * 1.15 + position.x * 0.31 + position.z * 0.23 );
    float flutter = sin( uWind * 3.7 + position.x * 2.1 + position.y * 2.9 + position.z * 1.7 );
    transformed.x += ${SWAY_ATTRIBUTE} * gust * ( lean * 0.09 + flutter * 0.025 );
    transformed.z += ${SWAY_ATTRIBUTE} * gust * ( lean * 0.05 - flutter * 0.02 );
    transformed.y += ${SWAY_ATTRIBUTE} * gust * flutter * 0.03;
  }`;
