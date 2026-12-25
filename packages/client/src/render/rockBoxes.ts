import * as THREE from 'three';
import { fractalNoise2, makeRaycastResult, valueNoise2 } from '@kc/core';
import type { BoxCollider, LevelDef } from '@kc/core';
import { Corners, Floats } from './grow.js';
import { Solids, worldOf } from './solids.js';
import { RockBreaks, ease, rockHash, rockLook } from './rockFace.js';

/**
 * Boxes of the physics as rock: every wall, floor and roof of rock on a map is built here.
 *
 *  - **Carved, never built out**, by no more than `BED_DEPTH`, wherever a hand can get to: a hold has to
 *    be where the rock is. Only a wall round the map (`crest`) bulges, and only out of everybody's reach.
 *  - **The top is the box's top.** It is stood on. Only its rim is worn.
 *  - **Everything is a function of the place, not of the box** (`RockBreaks`). Two boxes that make one
 *    wall are cut alike and show no join, and a side against another solid is not cut.
 */

/** The most rock is set back into its box, metres. */
export const BED_DEPTH = 0.45;
/** How far a worn rim is drawn in from the edge of a top or an overhang, and down it. */
export const RIM = 0.12;
const RIM_DROP = 0.2;
/** How much further down a rim's wear runs in places, on a wall tall enough to have beds. */
const RIM_RUN = 0.8;
/** How far off a face a solid may be and still count as lying against it. */
export const TOUCH = 0.15;
/** How far a bed's line wanders up and down along a wall, metres. Dead level, a cliff is masonry. */
const WANDER = 0.55;
/** How far a joint leans off the upright. */
const LEAN = 0.8;
/** The most a wall round the map stands out of its box, and how far over a head that begins. */
export const BULGE = 2.4;
export const REACH = 3;
/** How far under the floor in front of it `LevelBuilder.enclose` starts a wall, metres. */
const SUNK = 8;
/** A top or an underside of at least this many square metres is drawn as a floor or a roof. */
export const SLAB = 60;
/** How far from a wall or a boulder the floor is still shaded by it. */
const FOOT = 2.4;

const BED_SALT = 0x62656473;
const FACE_SALT = 0x66616365;
const STAIN_SALT = 0x7374616e;
const MOSS_SALT = 0x6d6f7373;
const SILT_SALT = 0x73696c74;
const RIM_SALT = 0x72696d73;
/** From this half-height up a box is a cliff, whichever side of the map it stands on. */
export const TALL = 12;
const PATCH_SALT = 0x70617463;
const JOINT = 0x6a6e74;

/** How bitten off the edge of a top is at a place, 0..1: whole for a stretch, then gone. */
export function rimBite(seed: number, x: number, z: number): number {
  return ease(0.42 + 1.15 * fractalNoise2(seed ^ RIM_SALT, x, z, 4.2, 3, 0.65));
}

export type RockDetail = 'full' | 'lite';
/** Metres between columns and rows; `far` is for a wall round the map, `floor` for a slab. */
const CELL: Record<RockDetail, { near: number; far: number; floor: number }> = {
  full: { near: 0.8, far: 1.3, floor: 1.8 },
  lite: { near: 1.9, far: 2.9, floor: 5 },
};
/** The thinnest and the thickest bed, metres. */
const THIN = 1.3;
const THICK = 4.2;

/** How far from its own height a bed's line is at a place: the same for every wall that passes there. */
export function bedWander(seed: number, x: number, z: number): number {
  return WANDER * Math.max(-1, Math.min(1, 1.7 * fractalNoise2(seed ^ BED_SALT, x, z, 11, 3, 0.68)));
}

/** Where the beds of a whole map meet, from the bottom up: one list, so every wall is cut alike. */
export function bedLines(seed: number, bottom: number, top: number): number[] {
  const lines: number[] = [];
  // From a fixed depth, so a deeper pit somewhere does not move the beds of every wall above it.
  for (let y = -60, i = 0; y < top; i++) {
    y += THIN + (THICK - THIN) * rockHash(seed ^ BED_SALT, i, 71);
    if (y > bottom) lines.push(y);
  }
  return lines;
}

export interface RockPalette {
  /** How far apart the beds are in brightness. */
  banding: number;
  /** How readily moss, sand or snow lies on walls and on what is out in the open and level, 0..1. */
  wall: number;
  top: number;
  /** How much of that is left under a roof: moss does without the sky, sand and snow do not. */
  sheltered: number;
  /** How much of a floor silt covers, 0..1. */
  silt: number;
}

export function rockPalette(levelId: string): RockPalette {
  switch (levelId) {
    case 'outback-station':
      return { banding: 0.13, wall: 0.3, top: 0.2, sheltered: 0, silt: 0.66 };
    case 'glacier-world':
      return { banding: 0.1, wall: 0.8, top: 0.8, sheltered: 0, silt: 0.5 };
    default:
      return { banding: 0.1, wall: 0.5, top: 0.42, sheltered: 0.45, silt: 0.66 };
  }
}

/** A point of rock: everything its colour and what lies on it are worked out from. */
export interface RockPoint {
  x: number;
  y: number;
  z: number;
  bed: number;
  /** How much deeper it lies than the rock round it, metres; negative on an edge. */
  hollow: number;
  /** How far the bed above hangs over it, 0..1. */
  under: number;
  /** 1 on a top, 0 on a wall, -1 on a roof. */
  up: number;
  /** Metres over the floor in front of the wall, or to the nearest wall on a floor. */
  foot: number;
  /** False under a roof. */
  open: boolean;
}

/** Brightness and tint (`out`), and what covers the rock: x for moss, sand or snow, y for silt. */
export function rockTint(out: THREE.Color, seed: number, p: RockPalette, at: RockPoint): [number, number] {
  const { x, y, z, up } = at;
  const band = 1 + p.banding * (rockHash(seed ^ BED_SALT, at.bed, 13) * 2 - 1);
  // Water runs down a face and leaves its marks: noise drawn out eight times as long as it is wide.
  const stain = up > 0 ? 0.6 : 0.5 + 0.5 * fractalNoise2(seed ^ STAIN_SALT, x + z, y / 8, 2.6, 2, 0.5);
  const broad = 1 + 0.22 * valueNoise2(seed ^ STAIN_SALT, (x + z * 0.6) / 17, (y + z * 0.4) / 13);
  const hollow = Math.min(1, Math.max(-0.35, at.hollow / 0.24));
  const near = Math.max(0, 1 - Math.max(0, at.foot) / (up > 0 ? FOOT : 0.9));
  const shade = band * broad * (0.74 + 0.4 * stain) * (1 - 0.36 * hollow) * (1 - 0.45 * at.under) * (1 - 0.42 * near * near);
  out.setRGB(shade * (1 + 0.05 * stain), shade, shade * (1.03 - 0.06 * stain));
  const sky = at.open ? 1 : p.sheltered;
  const field = sky === 0 ? 0 : 0.5 + 0.5 * fractalNoise2(seed ^ MOSS_SALT, x + y * 0.4, z - y * 0.4, 6.5, 3, 0.6);
  const cover = up > 0 ? p.top * sky * (0.2 + 1.2 * field) : p.wall * sky * (0.25 + 1.5 * field) * (1 - 0.4 * at.under);
  // Only a floor and the foot of a wall have silt on them.
  const drift = up > 0 || (up === 0 && at.foot < 1) ? 0.5 + 0.5 * fractalNoise2(seed ^ SILT_SALT, x, z, 9, 4, 0.55) : 0;
  const silt = up > 0 ? drift * 0.75 + near * 0.35 + (p.silt - 0.5) : up < 0 ? 0 : Math.max(0, 1 - at.foot / (0.25 + 0.75 * drift)) * 0.75;
  return [Math.max(0, cover), Math.max(0, silt)];
}

interface Column {
  /** On the box's plan, in its own frame. */
  x: number;
  z: number;
  /** The one side it lies on, or the two at a corner (0 -z, 1 +x, 2 +z, 3 -x). */
  sides: number[];
}

const INWARD = [
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 0],
] as const;
/** Which way round the photograph lies on each side, so that it reads left to right from in front. */
const TURN = [-1, -1, 1, 1] as const;

/** Everything a rock geometry has, filled a corner at a time. */
export class RockSink {
  private readonly position = new Floats();
  private readonly normal = new Floats();
  private readonly uv = new Floats();
  private readonly color = new Floats();
  private readonly cover = new Floats();
  private readonly index = new Corners();

  corner(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, tint: THREE.Color, cover: readonly [number, number], joint = 0): number {
    this.position.push3(x, y, z);
    this.normal.push3(nx, ny, nz);
    this.uv.push2(u, v);
    this.color.push3(tint.r, tint.g, tint.b);
    this.cover.push3(cover[0], cover[1], joint);
    return this.position.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.index.push(a, b, c);
  }

  get empty(): boolean {
    return this.index.length === 0;
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.position.attribute(3));
    geometry.setAttribute('normal', this.normal.attribute(3));
    geometry.setAttribute('uv', this.uv.attribute(2));
    geometry.setAttribute('color', this.color.attribute(3));
    geometry.setAttribute('aCover', this.cover.attribute(3));
    geometry.setIndex(this.index.attribute());
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

interface Node extends RockPoint {
  cut: number;
  /** The sides (as bits) something solid lies against here. */
  covered: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface RockBoxOptions {
  detail: RockDetail;
  /** For the walls round a map: how high the rock goes at a place. Without it a box ends at its top. */
  crest?: (x: number, z: number) => number;
}

/**
 * Each side of an outline is cut back by itself, so near a corner a column of one side can be left standing
 * out past the other: the outline crosses itself, and the top of the rock has a hole in it. Nothing stands out
 * past the side it runs into, and the corner is no further in than what runs into it. Local to the box.
 */
export function square(nodes: { x: number; z: number }[], plan: readonly { x: number; z: number }[], corners: readonly number[]): void {
  const n = nodes.length;
  corners.forEach((c, k) => {
    const corner = nodes[c] as { x: number; z: number };
    // The side before a corner and the one after it: which way each runs, and how many columns to its other end.
    const sides = [
      { along: k % 2 ? 'x' : 'z', across: k % 2 ? 'z' : 'x', step: -1, length: (c - (corners[(k + 3) % 4] as number) + n) % n },
      { along: k % 2 ? 'z' : 'x', across: k % 2 ? 'x' : 'z', step: 1, length: ((corners[(k + 1) % 4] as number) - c + n) % n },
    ] as const;
    sides.forEach((side, i) => {
      const other = sides[1 - i] as (typeof sides)[number];
      const sign = Math.sign((plan[c] as { x: number; z: number })[side.along]);
      // Where the other side has been cut back to, near the corner.
      let limit = Infinity;
      for (let j = 1; j < other.length && j <= 3; j++) limit = Math.min(limit, sign * (nodes[(c + other.step * j + n) % n] as { x: number; z: number })[side.along]);
      for (let j = 1; j < side.length; j++) {
        const at = (c + side.step * j + n) % n;
        const node = nodes[at] as { x: number; z: number };
        if (sign * node[side.along] > limit) node[side.along] = sign * limit;
        else if (sign * (plan[at] as { x: number; z: number })[side.along] < limit - 1) break;
      }
      const first = side.length > 1 ? sign * (nodes[(c + side.step + n) % n] as { x: number; z: number })[side.along] : -Infinity;
      if (sign * corner[side.along] < first) corner[side.along] = sign * first;
    });
  });
}

/** Boxes as one mesh of broken rock. */
export function rockBoxes(level: LevelDef, boxes: readonly BoxCollider[], { detail, crest }: RockBoxOptions): RockSink {
  const { seed } = level;
  const sink = new RockSink();
  const look = rockLook(level.id);
  const breaks = new RockBreaks(seed, look, !!crest);
  const world = worldOf(level);
  const solids = new Solids(level.colliders);
  /** The walls round the map by themselves. */
  const walls = crest ? new Solids(boxes) : null;
  const palette = rockPalette(level.id);
  const ray = makeRaycastResult();
  const cell = crest ? CELL[detail].far : CELL[detail].near;
  const highest = Math.max(...boxes.map((b) => b.center.y + b.half.y)) + 12;
  const lines = bedLines(seed, -60, highest);
  const tint = new THREE.Color();
  const down = { x: 0, y: -1, z: 0 };
  /** The height of whatever is under a point, or null over nothing or inside something. */
  const under = (x: number, y: number, z: number, far: number): number | null => {
    world.raycast(ray, { x, y, z }, down, far);
    return ray.hit && ray.distance > 0.01 ? y - ray.distance : null;
  };
  const roofed = (x: number, y: number, z: number): boolean => {
    world.raycast(ray, { x, y: y + 0.3, z }, { x: 0, y: 1, z: 0 }, 40);
    return ray.hit;
  };

  for (const box of boxes) {
    const { half, center } = box;
    const cos = Math.cos(box.yaw);
    const sin = Math.sin(box.yaw);
    const wx = (x: number, z: number): number => center.x + x * cos + z * sin;
    const wz = (x: number, z: number): number => center.z - x * sin + z * cos;
    const boxTop = center.y + half.y;
    let bottom = center.y - half.y;
    // How far along the two ways a wall can run the box's middle is, in the world: what every wall
    // running that way measures itself by, whichever box it is part of.
    const alongX = center.x * cos - center.z * sin;
    const alongZ = center.x * sin + center.z * cos;
    const heading = Math.round(box.yaw * 40);
    const axes = [heading * 2, heading * 2 + 1] as const;
    const columnsX = breaks.columns(axes[0], alongX - half.x, alongX + half.x, cell).map((a) => a - alongX);
    const columnsZ = breaks.columns(axes[1], alongZ - half.z, alongZ + half.z, cell).map((a) => a - alongZ);
    const slab = !crest && half.x * half.z * 4 >= SLAB && Math.min(half.x, half.z) > 3;
    const [nx, nz] = [columnsX.length - 1, columnsZ.length - 1];

    // Round the plan, in the order that puts the outside on the right.
    const plan: Column[] = [];
    for (let i = 0; i < nx; i++) plan.push({ x: columnsX[i] as number, z: -half.z, sides: i ? [0] : [3, 0] });
    for (let i = 0; i < nz; i++) plan.push({ x: half.x, z: columnsZ[i] as number, sides: i ? [1] : [0, 1] });
    for (let i = nx; i > 0; i--) plan.push({ x: columnsX[i] as number, z: half.z, sides: i < nx ? [2] : [1, 2] });
    for (let i = nz; i > 0; i--) plan.push({ x: -half.x, z: columnsZ[i] as number, sides: i < nz ? [3] : [2, 3] });

    // What is in front of each column: the floor there, and for a wall round the map how high
    // somebody could stand near it, and whether there is anything on that side at all.
    const fronts = plan.map((p) => {
      let foot = -Infinity;
      let stand = -Infinity;
      for (const s of p.sides) {
        const [ix, iz] = INWARD[s] as readonly [number, number];
        for (const out of crest ? [0.4, 1.4, 2.6] : [0.4]) {
          const [x, z] = [p.x - ix * out, p.z - iz * out];
          const y = under(wx(x, z), boxTop - 0.05, wz(x, z), 80);
          if (y === null) continue;
          if (out === 0.4) foot = Math.max(foot, y);
          stand = Math.max(stand, y);
        }
      }
      return { foot, stand };
    });
    /** A side of a wall round the map with nothing in front of it all along: nobody is ever there. */
    const nobody = [0, 1, 2, 3].map((s) => !!crest && plan.every((p, i) => !p.sides.includes(s) || p.sides.length > 1 || (fronts[i] as { stand: number }).stand === -Infinity));
    if (crest) {
      // `enclose` sinks every wall `SUNK` under the floor it stands on; the rock starts a little under it.
      bottom += SUNK - 0.6;
    }
    const tops = plan.map((p) => (crest ? crest(wx(p.x, p.z), wz(p.x, p.z)) : boxTop));
    const top = Math.max(...tops);

    // Rows: the edges, their worn rims, and the beds: a line between two of them is two rows close
    // together, so that the step from one to the next is a step, and what is thick is cut between.
    const rows: { y: number; bed: number; rim: number }[] = [];
    const drop = Math.min(RIM_DROP, half.y * 0.5);
    const runs = !crest && half.y > 1.5 ? RIM_RUN : 0;
    let first = lines.findIndex((y) => y > bottom);
    if (first < 0) first = lines.length;
    rows.push({ y: bottom, bed: first, rim: -1 }, { y: bottom + drop, bed: first, rim: 0 });
    const last = (): number => (rows.at(-1) as { y: number }).y;
    const add = (y: number, bed: number): void => {
      if (y > last() + 0.08 && y < top - drop - 0.08) rows.push({ y, bed, rim: 0 });
    };
    for (let i = first; i <= lines.length; i++) {
      const [from, to] = [lines[i - 1] ?? -60, lines[i] ?? highest];
      const n = Math.max(1, Math.round((to - from - 0.14) / cell));
      for (let k = 0; k <= n; k++) add(from + 0.07 + ((to - from - 0.14) * k) / n, i);
      if (to >= top) break;
    }
    const lastBed = (rows.at(-1) as { bed: number }).bed;
    rows.push({ y: top - drop, bed: lastBed, rim: 0 }, { y: top, bed: lastBed, rim: 1 });

    /** Whether another solid lies against side `s` at a place on the plan. */
    const against = (s: number, x: number, z: number, y: number): boolean => {
      // Just inside the box's own edge, so a floor flush with the bottom is not a wall.
      const asked = Math.min(boxTop - 0.02, Math.max(center.y - half.y + 0.02, y));
      if (solids.inside(wx(x, z), asked, wz(x, z))) return true;
      // The next wall along covers an end of this one all the way up, however low its own box is: at a
      // place the two share, the crest is one height.
      return !!walls && (s % 2 === 1) === half.x >= half.z && walls.inside(wx(x, z), Math.min(asked, bottom + 1.5), wz(x, z));
    };

    // What is the same all the way up a column.
    const uprights = plan.map((p) => {
      const [x, z] = [wx(p.x, p.z), wz(p.x, p.z)];
      return {
        // Round a whole map the beds dip and rise by metres: level for eighty of them, they are courses.
        dip: crest ? 3.2 * fractalNoise2(seed ^ BED_SALT ^ 9, x, z, 47, 2, 0.5) : 0,
        wander: bedWander(seed, x, z),
        // The worn edge is a hand deep here and a metre there: at one depth it is a coping stone.
        bite: crest ? 0 : rimBite(seed, x, z),
      };
    });
    const rings = rows.map((row, r): Node[] => {
      const nodes = plan.map((p, i): Node => {
        const { dip, wander, bite } = uprights[i] as (typeof uprights)[number];
        const colTop = tops[i] as number;
        const inner = r > 1 && r < rows.length - 2;
        const lip = top - drop - runs * bite;
        const line = inner ? Math.min(lip, Math.max(bottom + drop, row.y + dip + wander)) : r === rows.length - 2 ? lip : row.y;
        const y = Math.min(line, colTop);
        let covered = 0;
        let [dx, dz, cut] = [0, 0, 0];
        for (const s of p.sides) {
          const [ix, iz] = INWARD[s] as readonly [number, number];
          // At a corner, asked from a little way along the side: a box that carries this wall on ends
          // exactly at the corner's own plane, and a point on a surface is inside nothing.
          const other = p.sides.length === 2 ? (INWARD[p.sides.find((o) => o !== s) as number] as readonly [number, number]) : ([0, 0] as const);
          const ox = p.x - ix * TOUCH + other[0] * 0.05;
          const oz = p.z - iz * TOUCH + other[1] * 0.05;
          if (against(s, ox, oz, y)) {
            covered |= 1 << s;
            continue;
          }
          const across = s % 2;
          const limit = across ? half.x : half.z;
          const a = across ? alongZ + p.z : alongX + p.x;
          const depth = BED_DEPTH * breaks.depth(axes[across] as number, TURN[s] as number, a, y, row.bed);
          // A rim with rock on it is not a rim: the wall goes on up.
          const worn =
            !crest &&
            row.rim !== 0 &&
            !solids.inside(wx(ox + ix * (TOUCH + RIM), oz + iz * (TOUCH + RIM)), row.y + row.rim * TOUCH, wz(ox + ix * (TOUCH + RIM), oz + iz * (TOUCH + RIM)));
          // A stair's riser is a hand high: broken back as far as a cliff is, the treads stand over slots.
          const { foot } = fronts[i] as { foot: number };
          const low = crest || foot === -Infinity ? Infinity : Math.max(0.1, (boxTop - foot) * 0.3);
          // The end of a short wall keeps its length: what stands over the wall has to have rock under it.
          const share = crest && (across === 1) === half.x >= half.z ? 0.18 : 0.5;
          const wear = !worn ? 0 : row.rim > 0 ? Math.min(RIM + BED_DEPTH * bite, low + RIM, limit * 0.3) : Math.min(RIM, limit * 0.2);
          let d = Math.min(BED_DEPTH + RIM, Math.min(limit * share, low, depth) + wear);
          if (crest && p.sides.length === 1) {
            // Over everybody's head the wall may lean out: buttresses, and what hangs between them.
            const { stand } = fronts[i] as { stand: number };
            const over = ease((y - stand - REACH) / 3);
            const end = ease(Math.min((across ? half.z : half.x) - Math.abs(across ? p.z : p.x), 2.5) / 2.5);
            if (over > 0 && stand > -Infinity) {
              const lump = 0.5 + 0.9 * fractalNoise2(seed ^ FACE_SALT, a + across * 300, y * 0.45, 13, 2, 0.5);
              d -= over * end * BULGE * Math.min(1, Math.max(0, lump));
            }
          }
          dx += ix * d;
          dz += iz * d;
          cut = Math.abs(d) > Math.abs(cut) ? d : cut;
        }
        if (inner && p.sides.length === 1) {
          const across = (p.sides[0] as number) % 2;
          const [at, reach] = across ? [p.z, half.z] : [p.x, half.x];
          const lean = LEAN * valueNoise2(seed ^ FACE_SALT, (across ? alongZ + at : alongX + at) / 5.5, y / 5.5) * ease((reach - Math.abs(at)) / 2.5);
          if (across) dz += lean;
          else dx += lean;
        }
        const [lx, lz] = [p.x + dx, p.z + dz];
        const { foot } = fronts[i] as { foot: number };
        return { x: lx, y, z: lz, covered, cut, bed: row.bed, hollow: 0, under: 0, up: 0, foot: foot === -Infinity || y < foot ? 9 : y - foot, open: true, nx: 0, ny: 0, nz: 0 };
      });
      if (!crest) square(nodes, plan, [0, nx, nx + nz, 2 * nx + nz]);
      for (const n of nodes) {
        const { x, z } = n;
        n.x = wx(x, z);
        n.z = wz(x, z);
      }
      return nodes;
    });

    const ringSize = plan.length;
    const node = (r: number, i: number): Node => (rings[r] as Node[])[(i + ringSize) % ringSize] as Node;
    const open = plan.map((p, i) => {
      if (p.sides.length === 2) return true;
      const [ix, iz] = INWARD[p.sides[0] as number] as readonly [number, number];
      return i % 3 !== 0 || !roofed(wx(p.x - ix * 0.5, p.z - iz * 0.5), boxTop - 0.3, wz(p.x - ix * 0.5, p.z - iz * 0.5));
    });
    for (let r = 0; r < rings.length; r++) {
      for (let i = 0; i < ringSize; i++) {
        const n = node(r, i);
        const above = node(Math.min(r + 1, rings.length - 1), i);
        const below = node(Math.max(r - 1, 0), i);
        n.hollow = n.cut - (above.cut + below.cut + node(r, i - 1).cut + node(r, i + 1).cut) / 4;
        if (above.bed !== n.bed) n.under = Math.min(1, Math.max(0, (n.cut - above.cut) / 0.2));
        n.open = open[i - (i % 3)] as boolean;
      }
    }
    const lean = (a: Node, b: Node, c: Node): void => {
      const [ux, uy, uz] = [b.x - a.x, b.y - a.y, b.z - a.z];
      const [vx, vy, vz] = [c.x - a.x, c.y - a.y, c.z - a.z];
      const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      for (const n of [a, b, c]) {
        n.nx += x;
        n.ny += y;
        n.nz += z;
      }
    };
    /**
     * Covered between two columns as well, where a gap as narrow as an arch may stand, and for as far
     * past them as the rock that covers this may be cut back: else the corner of two walls is a slit.
     */
    const hidden = (s: number, i: number, y: number): boolean => {
      const [p, q] = [plan[i] as Column, plan[(i + 1) % ringSize] as Column];
      const [ix, iz] = INWARD[s] as readonly [number, number];
      const long = Math.hypot(q.x - p.x, q.z - p.z);
      const past = (BED_DEPTH + TOUCH) / long;
      for (let k = 0; k < 5; k++) {
        const t = k === 0 ? 0.5 : k === 1 ? 0.25 : k === 2 ? 0.75 : k === 3 ? -past : 1 + past;
        const x = Math.min(half.x - 0.05, Math.max(0.05 - half.x, p.x + (q.x - p.x) * t));
        const z = Math.min(half.z - 0.05, Math.max(0.05 - half.z, p.z + (q.z - p.z) * t));
        if (!against(s, s % 2 ? p.x - ix * TOUCH : x, s % 2 ? z : p.z - iz * TOUCH, y)) return false;
      }
      return true;
    };
    const seen: [number, number, number][] = [];
    for (let i = 0; i < ringSize; i++) {
      const s = (plan[i] as Column).sides.at(-1) as number;
      if (nobody[s]) {
        // The far side of a wall round the map, over the void: closed, and nothing more.
        const [a, b, c, d] = [node(0, i), node(0, i + 1), node(rings.length - 1, i + 1), node(rings.length - 1, i)];
        lean(a, d, c);
        lean(a, c, b);
        seen.push([i, 0, rings.length - 1]);
        continue;
      }
      for (let r = 0; r + 1 < rings.length; r++) {
        const [a, b, c, d] = [node(r, i), node(r, i + 1), node(r + 1, i + 1), node(r + 1, i)];
        // Against another solid from corner to corner: nobody can ever see it.
        if ((a.covered & b.covered & c.covered & d.covered & (1 << s)) !== 0 && hidden(s, i, (a.y + b.y + c.y + d.y) / 4)) continue;
        // Nothing between them: over the crest, or a wandering row laid flat on the bottom one.
        if (d.y - a.y < 1e-4 && c.y - b.y < 1e-4) continue;
        lean(a, d, c);
        lean(a, c, b);
        seen.push([i, r, r + 1]);
      }
    }
    const put = (n: Node, u: number, v: number, joint = 0): number => {
      const l = Math.sqrt(n.nx * n.nx + n.ny * n.ny + n.nz * n.nz) || 1;
      const cover = rockTint(tint, seed, palette, n);
      if (crest || half.y > TALL) {
        // Seen whole from far off, a wall is patches: old rock black with lichen, pale scars where some of
        // it fell away, and dark runs under every place water comes over the top.
        const along = (n.x + n.z) * 0.8;
        const patch = fractalNoise2(seed ^ PATCH_SALT, along, n.y * 0.8, 17, 3, 0.55);
        const run = ease((valueNoise2(seed ^ PATCH_SALT, along / 2.3, n.y / 31) - 0.25) / 0.4) * ease((n.y - 1) / 8);
        tint.multiplyScalar((1 + 0.75 * patch * (look.bleached ? 0.45 : 1)) * (1 - (look.bleached ? 0.25 : 0.5) * run));
      }
      if (crest && look.bleached) {
        const pale = ease((n.foot === 9 ? 6 : n.foot) / 6);
        const [r, g, b] = look.bleached;
        tint.setRGB(tint.r * (1 + (r - 1) * pale), tint.g * (1 + (g - 1) * pale), tint.b * (1 + (b - 1) * pale));
      }
      return sink.corner(n.x, n.y, n.z, n.nx / l, n.ny / l, n.nz / l, u, v, tint, cover, joint);
    };
    const { tile } = look;
    const joints = plan.map((p) => (p.sides.length === 2 ? 0 : (p.sides[0] as number) % 2 ? breaks.opening(axes[1], alongZ + p.z) : breaks.opening(axes[0], alongX + p.x)));
    let run = '';
    // Which corner each place already is in this part of the wall, one more than its number.
    const ids = new Int32Array(rings.length * (ringSize + 1));
    for (const [i, r0, r1] of seen) {
      const s = (plan[i] as Column).sides.at(-1) as number;
      const next = plan[(i + 1) % ringSize] as Column;
      const at = plan[i] as Column;
      const across = s % 2;
      const middle = across ? alongZ + (at.z + next.z) / 2 : alongX + (at.x + next.x) / 2;
      const stretch = breaks.stretch(axes[across] as number, middle);
      const bed = (rows[r1] as { bed: number }).bed;
      const part = `${s}:${stretch}:${look.layered ? 0 : bed >> 1}`;
      if (run !== part) {
        run = part;
        ids.fill(0);
      }
      const turn = TURN[s] as number;
      const [du, dv] = breaks.shift(axes[across] as number, stretch, turn, bed);
      const size = tile * breaks.scale(axes[across] as number, stretch);
      const id = (r: number, k: number): number => {
        const key = r * (ringSize + 1) + k;
        let found = (ids[key] as number) - 1;
        if (found < 0) {
          const n = node(r, k);
          const a = across ? n.x * sin + n.z * cos : n.x * cos - n.z * sin;
          found = put(n, (turn * a + du) / size, (n.y + dv) / size, (joints[k % ringSize] as number) * (0.8 + 0.2 * rockHash(seed ^ JOINT, k + ringSize * 7, r)));
          ids[key] = found + 1;
        }
        return found;
      };
      const [a, b, c, d] = [id(r0, i), id(r0, i + 1), id(r1, i + 1), id(r1, i)];
      sink.triangle(a, d, c);
      sink.triangle(a, c, b);
    }

    /** A cap: its own corners, because its edge is an edge. `faces` turn counter-clockwise from outside. */
    const cap = (points: Node[], faces: [number, number, number][], facing: 1 | -1): void => {
      const own = points.map((p) => ({ ...p, nx: 0, ny: 0, nz: 0 }));
      const turned = faces.map(([a, b, c]): [number, number, number] => {
        const [p, q, r] = [own[a], own[b], own[c]] as [Node, Node, Node];
        const flips = (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x) < 0 !== facing > 0;
        const face: [number, number, number] = flips ? [a, c, b] : [a, b, c];
        lean(own[face[0]] as Node, own[face[1]] as Node, own[face[2]] as Node);
        return face;
      });
      // A floor is read at a coarser scale than a wall: it is seen all at once and from low down.
      const scale = tile * (slab ? 1.4 : 1);
      const at = own.map((p) => put(p, p.x / scale, (-facing * p.z) / scale));
      for (const [a, b, c] of turned) sink.triangle(at[a] as number, at[b] as number, at[c] as number);
    };
    const onCap = (n: Node, facing: 1 | -1, sky: boolean): Node => ({ ...n, up: facing, under: 0, hollow: 0, open: sky, foot: facing > 0 ? world.solidClearance({ x: n.x, y: n.y + 0.7, z: n.z }, FOOT) : 9 });

    if (crest) {
      // Across the wall's thickness, column to column: its two long sides have the same ones.
      const upper = (rings.at(-1) as Node[]).map((n) => onCap(n, 1, true));
      const faces: [number, number, number][] = [];
      const wide = half.x >= half.z;
      const [n, from] = wide ? [nx, 0] : [nz, nx];
      const back = wide ? 2 * nx + nz : 2 * nx + 2 * nz;
      for (let i = 0; i < n; i++) {
        const [a, b, c, d] = [from + i, from + i + 1, back - i - 1, back - i].map((k) => k % ringSize) as [number, number, number, number];
        faces.push([a, b, c], [a, c, d]);
      }
      // The ends have columns of their own.
      const [m, ends] = wide ? [nz, [nx, 2 * nx + nz]] : [nx, [0, nx + nz]];
      for (const e of ends as number[]) for (let k = 1; k < m; k++) faces.push([e, e + k, (e + k + 1) % ringSize]);
      cap(upper, faces, 1);
      continue;
    }
    for (const facing of [1, -1] as const) {
      const ring = (facing > 0 ? rings.at(-1) : rings[0]) as Node[];
      const level0 = facing > 0 ? boxTop : bottom;
      const clear = !solids.inside(center.x, level0 + facing * 0.6, center.z);
      const sky = facing > 0 && !roofed(center.x, boxTop, center.z);
      if (!(clear && slab)) {
        const faces = THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p.x, p.z)), []) as [number, number, number][];
        cap(ring.map((n) => onCap(n, facing, sky)), faces, facing);
        continue;
      }
      // A floor or a roof: the same outline, filled with a grid instead of the fewest triangles.
      const every = Math.max(1, Math.round(CELL[detail].floor / cell));
      const pick = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => i).filter((i) => i % every === 0 || i === n || i === 1 || i === n - 1);
      const [is, js] = [pick(nx), pick(nz)];
      const points: Node[] = [];
      const faces: [number, number, number][] = [];
      const inside = is.map((i) => js.map((j) => {
        if (i === 0 || j === 0 || i === nx || j === nz) return -1;
        const [x, z] = [wx(columnsX[i] as number, columnsZ[j] as number), wz(columnsX[i] as number, columnsZ[j] as number)];
        const pocket = facing > 0 ? 0 : BED_DEPTH * ease(0.5 + 0.95 * fractalNoise2(seed ^ FACE_SALT, x, z, 5.5, 3, 0.6));
        const n: Node = { ...(ring[0] as Node), x, z, y: level0 + pocket, covered: 0, cut: pocket };
        points.push(onCap(n, facing, sky));
        const made = points.at(-1) as Node;
        made.hollow = facing > 0 ? 0 : pocket - BED_DEPTH / 2;
        return points.length - 1;
      }));
      const edge = points.length;
      points.push(...ring.map((n) => onCap(n, facing, sky)));
      for (let i = 1; i + 2 < is.length; i++) {
        for (let j = 1; j + 2 < js.length; j++) {
          const [a, b, c, d] = [inside[i]![j], inside[i + 1]![j], inside[i + 1]![j + 1], inside[i]![j + 1]] as [number, number, number, number];
          faces.push([a, b, c], [a, c, d]);
        }
      }
      // The strip between the grid and the outline, which has columns the grid left out: zipped.
      const rim = (outer: number[], inner: number[], along: (n: Node) => number): void => {
        let [o, k] = [0, 0];
        const at = (list: number[], n: number): number => Math.abs(along(points[list[n] as number] as Node) - along(points[outer[0] as number] as Node));
        while (o + 1 < outer.length || k + 1 < inner.length) {
          const outerNext = o + 1 < outer.length && (k + 1 >= inner.length || at(outer, o + 1) <= at(inner, k + 1));
          if (outerNext) faces.push([outer[o] as number, outer[o + 1] as number, inner[k] as number]);
          else faces.push([outer[o] as number, inner[k + 1] as number, inner[k] as number]);
          if (outerNext) o++;
          else k++;
        }
      };
      const ringRun = (from: number, count: number): number[] => Array.from({ length: count + 1 }, (_, i) => edge + ((from + i) % ringSize));
      const [im, jm] = [is.length - 2, js.length - 2];
      const line = (n: number, take: (i: number) => number): number[] => Array.from({ length: n }, (_, i) => take(i + 1));
      const alongLocalX = (n: Node): number => (n.x - center.x) * cos - (n.z - center.z) * sin;
      const alongLocalZ = (n: Node): number => (n.x - center.x) * sin + (n.z - center.z) * cos;
      rim(ringRun(0, nx), line(im, (i) => inside[i]![1] as number), alongLocalX);
      rim(ringRun(nx, nz), line(jm, (j) => inside[im]![j] as number), alongLocalZ);
      rim(ringRun(nx + nz, nx), line(im, (i) => inside[is.length - 1 - i]![jm] as number), alongLocalX);
      rim(ringRun(2 * nx + nz, nz), line(jm, (j) => inside[1]![js.length - 1 - j] as number), alongLocalZ);
      cap(points, faces, facing);
    }
  }
  return sink;
}
