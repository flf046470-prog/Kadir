import * as THREE from 'three';
import { PhysicsWorld, fractalNoise2, makeRaycastResult, valueNoise2 } from '@kc/core';
import type { BoxCollider, Collider, CylinderCollider, LevelDef, SurfaceMaterial } from '@kc/core';

/**
 * The rock inside a map: cave walls, canyon walls, gorges, ledges and the slabs under them.
 *
 * They are boxes to the physics and were drawn as boxes: planes sixty metres long meeting at edges
 * like cut card, with one photograph of rock on them. Real rock is laid down in beds, and every bed
 * weathers back by its own amount, so a rock face is a stack of ledges with a line of shade under
 * each. That is what is built here, out of the box, by three rules:
 *
 *  - **Carved, never built out**, and by no more than a hand's width or two (`BED_DEPTH`): these walls
 *    are climbed, and a hold has to be where the rock is.
 *  - **The top is the box's top.** It is stood on. Only its rim is worn.
 *  - **A slab is not a sheet.** The roof of a cave is worn up into pockets and hung with dripstone; a floor
 *    big enough to cross keeps its level and gets what a floor gathers: silt, damp, and shade by the walls.
 *  - **Everything is a function of the place, not of the box.** Two boxes that make one wall are cut by
 *    the same beds at the same depth and show no join, and a side against another solid is not cut.
 */

/** The most a bed is set back into its wall, metres. */
export const BED_DEPTH = 0.3;
/** How far a bed's line wanders up and down along a wall, metres. Dead level, a cliff is masonry. */
const WANDER = 0.55;
/** How far a worn rim is drawn in from the edge of a top or an overhang, and down it. */
const RIM = 0.12;
const RIM_DROP = 0.2;
/** How far off a face a solid may be and still count as lying against it. */
const TOUCH = 0.15;

const BED_SALT = 0x62656473;
const FACE_SALT = 0x66616365;
const STAIN_SALT = 0x7374616e;
const MOSS_SALT = 0x6d6f7373;
const SILT_SALT = 0x73696c74;
const DRIP_SALT = 0x64726970;

/** A top or an underside of at least this many square metres is drawn as a floor or a roof. */
const SLAB = 60;
/** How far from a wall or a boulder the floor is still shaded by it. */
const FOOT = 2.4;
/** Air left under dripstone: nothing collides with it, so nobody on the ground may reach it. */
export const DRIP_CLEAR = 5;

export type RockDetail = 'full' | 'lite';
const DETAIL: Record<RockDetail, { column: number; thin: number; thick: number }> = {
  full: { column: 1.8, thin: 0.6, thick: 2.1 },
  // A headset draws it twice, and its walls are seen from as near: fewer beds, not flatter ones.
  lite: { column: 3.2, thin: 1.1, thick: 3.2 },
};

const ROCK: ReadonlySet<SurfaceMaterial> = new Set<SurfaceMaterial>(['rock', 'stone', 'redRock']);

/** A box drawn here: bare rock that nothing else draws as something in particular. */
export function isBedrock(c: Collider): c is BoxCollider {
  return c.kind === 'box' && !c.drawAs && ROCK.has(c.surface.material);
}

/** A column of rock standing in a cave: a plain cylinder to the physics. */
export function isRockColumn(c: Collider): c is CylinderCollider {
  return c.kind === 'cylinder' && !c.drawAs && ROCK.has(c.surface.material);
}

/** A number in 0..1 that is always the same for the same bed. */
function bedHash(seed: number, bed: number, salt = 0): number {
  return 0.5 + 0.5 * Math.max(-1, Math.min(1, valueNoise2((seed ^ BED_SALT) + salt, bed * 17 + 0.5, bed * 5 + 0.5) * 1.6));
}

/** How far from its own height a bed's line is at a place: the same for every wall that passes there. */
export function bedWander(seed: number, x: number, z: number): number {
  return WANDER * Math.max(-1, Math.min(1, 1.5 * fractalNoise2(seed ^ BED_SALT, x, z, 13, 2, 0.5)));
}

/** Where the beds of a whole map meet, from the bottom up: one list, so every wall is cut alike. */
export function bedLines(seed: number, bottom: number, top: number, detail: RockDetail): number[] {
  const { thin, thick } = DETAIL[detail];
  const lines: number[] = [];
  // From a fixed depth, so a deeper pit somewhere does not move the beds of every wall above it.
  for (let y = -60, i = 0; y < top; i++) {
    y += thin + (thick - thin) * bedHash(seed, i, 71);
    if (y > bottom) lines.push(y);
  }
  return lines;
}

export interface RockPalette {
  /** How far apart the beds are in brightness, and how far that goes to the red or away from it. */
  banding: number;
  warmth: number;
  /** Moss and lichen on what faces up and where water runs, 0..1. */
  moss: number;
  /** What gathers on a floor, as a tint of the rock's own photograph. */
  silt: readonly [number, number, number];
}

export function rockPalette(levelId: string): RockPalette {
  switch (levelId) {
    case 'outback-station':
      return { banding: 0.24, warmth: 0.16, moss: 0, silt: [1.3, 1.12, 0.92] };
    case 'glacier-world':
      return { banding: 0.12, warmth: 0, moss: 0, silt: [1.35, 1.42, 1.5] };
    default:
      return { banding: 0.12, warmth: 0.03, moss: 0.75, silt: [0.86, 0.68, 0.46] };
  }
}

/**
 * The colour the rock's photograph is multiplied by at a point of a face. `up` is 1 on a top, `under`
 * is how far the bed above hangs over the point, 0..1: the line of shade that shows a bed is there.
 */
export function rockTint(out: THREE.Color, seed: number, p: RockPalette, bed: number, x: number, y: number, z: number, recess: number, under: number, up: number): THREE.Color {
  const band = 1 + p.banding * (bedHash(seed, bed, 13) * 2 - 1);
  // Water runs down a face and leaves its marks: noise drawn out eight times as long as it is wide.
  const stain = 0.5 + 0.5 * fractalNoise2(seed ^ STAIN_SALT, (x + z) * 1, y / 8, 2.6, 2, 0.5);
  const shade = up > 0 ? 1 : (1 - (recess / BED_DEPTH) * 0.38) * (0.66 + 0.5 * stain) * (1 - 0.5 * under);
  const warm = p.warmth * (bedHash(seed, bed, 29) * 2 - 1) * (1 - up);
  out.setRGB(band * shade * (1 + warm * 0.4), band * shade * (1 - warm * 0.35), band * shade * (1 - warm));
  if (p.moss > 0) {
    const field = 0.5 + 0.5 * fractalNoise2(seed ^ MOSS_SALT, x + y * 0.4, z - y * 0.4, 6.5, 3, 0.55);
    const grows = Math.min(1, Math.max(0, (field - (up > 0 ? 0.52 : 0.55)) / 0.2)) * p.moss * (up > 0 ? 0.6 : 0.8);
    out.r *= 1 - 0.42 * grows;
    out.g *= 1 - 0.1 * grows;
    out.b *= 1 - 0.55 * grows;
  }
  return out;
}

/**
 * What a floor has gathered at a point, over the rock's own tint: silt in drifts and along the foot of
 * the walls, damp dark hollows, and the shade of whatever stands there. `wall` is metres to it.
 */
export function floorTint(out: THREE.Color, seed: number, p: RockPalette, x: number, z: number, wall: number): THREE.Color {
  const near = Math.max(0, 1 - Math.max(0, wall) / FOOT);
  const drift = 0.5 + 0.5 * fractalNoise2(seed ^ SILT_SALT, x, z, 11, 4, 0.55) + near * 0.16;
  const silt = smooth((drift - 0.46) / 0.16);
  const damp = smooth((0.4 - drift) / 0.14);
  const grain = 1 + 0.16 * fractalNoise2(seed ^ SILT_SALT, x + 91, z - 37, 2.7, 2, 0.6);
  const shade = grain * (1 - 0.42 * damp) * (1 - 0.5 * near * near);
  out.r = (out.r + (p.silt[0] - out.r) * silt * 0.8) * shade;
  out.g = (out.g + (p.silt[1] - out.g) * silt * 0.8) * shade;
  out.b = (out.b + (p.silt[2] - out.b) * silt * 0.8) * shade;
  return out;
}

const smooth = (t: number): number => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

interface Corner {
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

/** How many pieces each side of a box is cut into. */
function divisions(hx: number, hz: number, spacing: number): [number, number] {
  return [Math.max(1, Math.round((2 * hx) / spacing)), Math.max(1, Math.round((2 * hz) / spacing))];
}

/** Points round the plan of a box, in the order that puts its outside on the right. */
function outline(hx: number, hz: number, spacing: number): Corner[] {
  const points: Corner[] = [];
  const [nx, nz] = divisions(hx, hz, spacing);
  const side = (fromX: number, fromZ: number, toX: number, toZ: number, s: number): void => {
    const n = s % 2 === 0 ? nx : nz;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      points.push({ x: fromX + (toX - fromX) * t, z: fromZ + (toZ - fromZ) * t, sides: i === 0 ? [(s + 3) % 4, s] : [s] });
    }
  };
  side(-hx, -hz, hx, -hz, 0);
  side(hx, -hz, hx, hz, 1);
  side(hx, hz, -hx, hz, 2);
  side(-hx, hz, -hx, -hz, 3);
  return points;
}

/** Every rock box of a map as one mesh, coloured by vertex. */
export function bedrockGeometry(level: LevelDef, boxes: readonly BoxCollider[], detail: RockDetail): THREE.BufferGeometry {
  const { seed } = level;
  const world = new PhysicsWorld(level.colliders);
  const palette = rockPalette(level.id);
  const { column } = DETAIL[detail];
  const lowest = Math.min(...boxes.map((b) => b.center.y - b.half.y));
  const highest = Math.max(...boxes.map((b) => b.center.y + b.half.y));
  const lines = bedLines(seed, lowest, highest + 1, detail);
  const positions: number[] = [];
  const colors: number[] = [];
  const tint = new THREE.Color();
  const probe = { x: 0, y: 0, z: 0 };
  const solidAt = (x: number, y: number, z: number): boolean => {
    probe.x = x;
    probe.y = y;
    probe.z = z;
    return world.solidClearance(probe, TOUCH) < 0;
  };

  for (const box of boxes) {
    const { half, center } = box;
    const cos = Math.cos(box.yaw);
    const sin = Math.sin(box.yaw);
    const bottom = center.y - half.y;
    const top = center.y + half.y;
    const plan = outline(half.x, half.z, column);
    const wx = (x: number, z: number): number => center.x + x * cos + z * sin;
    const wz = (x: number, z: number): number => center.z - x * sin + z * cos;

    // Rows: the edges, their worn rims, both sides of every line between two beds, and one a little
    // under it, so that the shade there is a line and not a gradient down the whole bed.
    const rows: { y: number; bed: number; rim: number; line?: boolean }[] = [];
    const drop = Math.min(RIM_DROP, half.y * 0.5);
    let first = lines.findIndex((y) => y > bottom);
    if (first < 0) first = lines.length;
    rows.push({ y: bottom, bed: first, rim: -1 }, { y: bottom + drop, bed: first, rim: 0 });
    for (let i = first; i < lines.length && (lines[i] as number) < top; i++) {
      const y = lines[i] as number;
      if (y - 0.05 < bottom + drop || y + 0.05 > top - drop) continue;
      if (y - 0.4 > (rows.at(-1)?.y ?? 0) + 0.1) rows.push({ y: y - 0.4, bed: i, rim: 0, line: true });
      rows.push({ y: y - 0.05, bed: i, rim: 0, line: true }, { y: y + 0.05, bed: i + 1, rim: 0, line: true });
    }
    const last = rows.at(-1)?.bed ?? first;
    rows.push({ y: top - drop, bed: last, rim: 0 }, { y: top, bed: last, rim: 1 });

    // Each row's ring of points, carved, with whether anything stands against each side there.
    const rings = rows.map((row) => {
      const setBack = 0.55 * bedHash(seed, row.bed);
      return plan.map((p) => {
        const x = wx(p.x, p.z);
        const z = wz(p.x, p.z);
        const rowY = row.line ? Math.min(top - drop, Math.max(bottom + drop, row.y + bedWander(seed, x, z))) : row.y;
        // Drawn out upwards, as rock cracks: a bed is worn into buttresses rather than dented.
        const rough = Math.min(1, Math.max(0, 0.5 + 0.8 * fractalNoise2(seed ^ FACE_SALT, x + z * 0.7, (rowY - z * 0.7) / 3, 3.6, 2, 0.6)));
        const depth = BED_DEPTH * Math.min(1, setBack + 0.45 * rough);
        // Just inside the row's own edge of the box, so a floor flush with the bottom is not a wall.
        const y = Math.min(top - 0.02, Math.max(bottom + 0.02, rowY));
        const covered = [false, false, false, false];
        let dx = 0;
        let dz = 0;
        let cut = 0;
        for (const s of p.sides) {
          const [ix, iz] = INWARD[s] as readonly [number, number];
          // At a corner, asked from a little way along the side: a box that carries this wall on ends
          // exactly at the corner's own plane, and a point on a surface is inside nothing.
          const other = p.sides.length === 2 ? (INWARD[p.sides.find((o) => o !== s) as number] as readonly [number, number]) : ([0, 0] as const);
          const ox = p.x - ix * TOUCH + other[0] * 0.05;
          const oz = p.z - iz * TOUCH + other[1] * 0.05;
          covered[s] = solidAt(wx(ox, oz), y, wz(ox, oz));
          if (covered[s]) continue;
          const limit = (s % 2 === 0 ? half.z : half.x) / 3;
          // A rim with rock on it is not a rim: the wall goes on up.
          const worn = row.rim !== 0 && !solidAt(wx(ox + ix * (TOUCH + RIM), oz + iz * (TOUCH + RIM)), row.y + row.rim * TOUCH, wz(ox + ix * (TOUCH + RIM), oz + iz * (TOUCH + RIM)));
          const d = Math.min(limit, depth + (worn ? RIM : 0));
          dx += ix * d;
          dz += iz * d;
          cut = Math.max(cut, Math.min(limit, depth));
        }
        const lx = p.x + dx;
        const lz = p.z + dz;
        return { x: wx(lx, lz), y: rowY, z: wz(lx, lz), covered, cut, under: 0, bed: row.bed };
      });
    });
    type Point = (typeof rings)[number][number];
    for (let k = 1; k + 1 < rings.length; k++) {
      const hangs = rings[k + 1] as Point[];
      if (hangs[0]?.bed === (rings[k] as Point[])[0]?.bed) continue;
      (rings[k] as Point[]).forEach((p, i) => {
        p.under = 0.35 + 0.65 * Math.min(1, Math.max(0, (p.cut - (hangs[i] as Point).cut) / (BED_DEPTH * 0.5)));
      });
    }
    let floor = false;
    const put = (p: Point, up: number): void => {
      positions.push(p.x, p.y, p.z);
      rockTint(tint, seed, palette, p.bed, p.x, p.y, p.z, p.cut, p.under, up);
      if (floor) floorTint(tint, seed, palette, p.x, p.z, world.solidClearance({ x: p.x, y: p.y + 0.7, z: p.z }, FOOT));
      colors.push(tint.r, tint.g, tint.b);
    };
    const triangle = (a: Point, b: Point, c: Point, up = 0): void => {
      put(a, up);
      put(b, up);
      put(c, up);
    };

    for (let r = 0; r + 1 < rings.length; r++) {
      const below = rings[r] as Point[];
      const above = rings[r + 1] as Point[];
      for (let i = 0; i < plan.length; i++) {
        const j = (i + 1) % plan.length;
        const s = (plan[i] as Corner).sides.at(-1) as number;
        const [a, b, c, d] = [below[i], below[j], above[j], above[i]] as [Point, Point, Point, Point];
        // Against another solid from corner to corner: nobody can ever see it.
        if (a.covered[s] && b.covered[s] && c.covered[s] && d.covered[s]) continue;
        triangle(a, d, c);
        triangle(a, c, b);
      }
    }
    const shape = (ring: Point[]): number[][] => THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p.x, p.z)), []);
    for (const facing of [1, -1] as const) {
      const ring = (facing > 0 ? rings.at(-1) : rings[0]) as Point[];
      const open = !solidAt(center.x, (facing > 0 ? top : bottom) + facing * 0.6, center.z);
      if (open && half.x * half.z * 4 >= SLAB && Math.min(half.x, half.z) > 3) slab(ring, facing);
      // `triangulateShape` keeps the outline's turn, which on (x, z) seen from above is face down.
      else for (const [a, b, c] of shape(ring) as [number, number, number][]) up(ring, a, b, c, facing);
    }
    /** A floor or a roof: the same outline, filled with a grid instead of the fewest triangles. */
    function slab(ring: Point[], facing: 1 | -1): void {
      const [nx, nz] = divisions(half.x, half.z, column);
      const at = (i: number, j: number): Point => {
        // The outline's own points where the grid meets it, so the two share every vertex there.
        if (j === 0 && i < nx) return ring[i] as Point;
        if (i === nx && j < nz) return ring[nx + j] as Point;
        if (j === nz && i > 0) return ring[nx + nz + (nx - i)] as Point;
        if (i === 0 && j > 0) return ring[2 * nx + nz + (nz - j)] as Point;
        const lx = -half.x + (2 * half.x * i) / nx;
        const lz = -half.z + (2 * half.z * j) / nz;
        const x = wx(lx, lz);
        const z = wz(lx, lz);
        const pocket = facing > 0 ? 0 : BED_DEPTH * smooth(0.5 + 0.95 * fractalNoise2(seed ^ FACE_SALT, x, z, 5.5, 3, 0.6));
        return { x, y: facing > 0 ? top : bottom + pocket, z, covered: [], cut: pocket, under: pocket / BED_DEPTH, bed: (ring[0] as Point).bed };
      };
      const points = Array.from({ length: (nx + 1) * (nz + 1) }, (_, k) => at(k % (nx + 1), Math.floor(k / (nx + 1))));
      floor = facing > 0;
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const k = j * (nx + 1) + i;
          up(points, k, k + 1, k + nx + 2, facing);
          up(points, k, k + nx + 2, k + nx + 1, facing);
        }
      }
      floor = false;
    }
    function up(ring: Point[], a: number, b: number, c: number, facing: 1 | -1): void {
      const [p, q, r] = [ring[a], ring[b], ring[c]] as [Point, Point, Point];
      const turn = (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
      if (turn < 0 === facing > 0) triangle(p, q, r, facing > 0 ? 1 : 0);
      else triangle(p, r, q, facing > 0 ? 1 : 0);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Columns of rock, for the same mesh as the walls round them. Drawn as the cylinders they are they
 * were lengths of pipe. Waisted, ribbed and worn, inwards only and by no more than a wall is, so a
 * hold is where the rock is and the top is the top that is stood on.
 */
export function columnGeometry(level: LevelDef, columns: readonly CylinderCollider[], detail: RockDetail): THREE.BufferGeometry | null {
  if (columns.length === 0) return null;
  const { seed } = level;
  const palette = rockPalette(level.id);
  const lines = bedLines(seed, -60, 60, detail);
  const sides = detail === 'full' ? 16 : 9;
  const positions: number[] = [];
  const colors: number[] = [];
  const tint = new THREE.Color();
  type Point = { x: number; y: number; z: number; cut: number };
  for (const c of columns) {
    const rows = Math.max(3, Math.round((c.halfHeight * 2) / (detail === 'full' ? 0.4 : 1)));
    const most = Math.min(BED_DEPTH, c.radius * 0.34);
    const rings = Array.from({ length: rows + 1 }, (_, r) => {
      const t = r / rows;
      const y = c.center.y - c.halfHeight + t * c.halfHeight * 2;
      return Array.from({ length: sides }, (__, s): Point => {
        const a = (s / sides) * Math.PI * 2;
        const [ux, uz] = [Math.cos(a), Math.sin(a)];
        const [px, pz] = [c.center.x + ux * c.radius, c.center.z + uz * c.radius];
        const waist = 0.4 * Math.sin(Math.PI * Math.min(1, t * 1.15)) ** 2;
        const ribs = 0.5 + 0.5 * fractalNoise2(seed ^ FACE_SALT, px * 2.1 + y * 0.25, pz * 2.1 - y * 0.25, 1.1, 2, 0.6);
        const lumps = 0.5 + 0.5 * fractalNoise2(seed ^ DRIP_SALT, px + y * 0.9, pz - y * 0.9, 1.3, 2, 0.5);
        const cut = most * Math.min(1, waist + 0.4 * ribs + 0.35 * lumps);
        const at = c.radius - Math.min(most + RIM * 0.5, cut + (r === rows ? RIM * 0.5 : 0));
        return { x: c.center.x + ux * at, y: r === rows ? y : y + (r === 0 ? 0 : (lumps - 0.5) * 0.1), z: c.center.z + uz * at, cut };
      });
    });
    const put = (p: Point, up: number): void => {
      positions.push(p.x, p.y, p.z);
      let bed = lines.findIndex((line) => line > p.y);
      if (bed < 0) bed = lines.length;
      rockTint(tint, seed, palette, bed, p.x, p.y, p.z, p.cut, 0, up);
      // The foot stands in its own shade and in what the floor has gathered against it.
      if (up === 0) tint.multiplyScalar(0.55 + 0.45 * smooth((p.y - c.center.y + c.halfHeight) / 0.7));
      tint.toArray(colors, colors.length);
    };
    const top = rings.at(-1) as Point[];
    const middle: Point = { x: c.center.x, y: c.center.y + c.halfHeight, z: c.center.z, cut: 0 };
    for (let s = 0; s < sides; s++) {
      const n = (s + 1) % sides;
      for (let r = 0; r < rows; r++) {
        const [a, b, d, e] = [rings[r]![s], rings[r]![n], rings[r + 1]![n], rings[r + 1]![s]] as [Point, Point, Point, Point];
        for (const v of [a, e, d, a, d, b]) put(v, 0);
      }
      for (const v of [middle, top[n] as Point, top[s] as Point]) put(v, 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Dripstone under the roofs of a map's caves, for the same mesh as the rock it hangs from; null where
 * there is no roof high enough. It hangs in clusters, as water finds the same cracks, and only where
 * nobody can stand under it closer than `DRIP_CLEAR`: it is not in the physics.
 */
export function dripstoneGeometry(level: LevelDef, boxes: readonly BoxCollider[], detail: RockDetail): THREE.BufferGeometry | null {
  const { seed } = level;
  const world = new PhysicsWorld(level.colliders);
  const palette = rockPalette(level.id);
  const ray = makeRaycastResult();
  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const tint = new THREE.Color();
  const step = detail === 'full' ? 1.7 : 2.4;
  const sides = detail === 'full' ? 7 : 5;
  const profile = detail === 'full' ? [1, 0.52, 0.27, 0.13] : [1, 0.36];
  for (const box of boxes) {
    const { center, half } = box;
    if (half.x * half.z * 4 < SLAB || Math.min(half.x, half.z) <= 3 || box.yaw !== 0) continue;
    const bottom = center.y - half.y;
    for (let gx = -half.x + 2; gx < half.x - 2; gx += step) {
      for (let gz = -half.z + 2; gz < half.z - 2; gz += step) {
        const cell = (salt: number): number => 0.5 + 0.5 * Math.max(-1, Math.min(1, 1.6 * valueNoise2((seed ^ DRIP_SALT) + salt, (center.x + gx) * 9.7 + 0.5, (center.z + gz) * 9.7 + 0.5)));
        const cluster = fractalNoise2(seed ^ DRIP_SALT, center.x + gx, center.z + gz, 7, 2, 0.5);
        if (cluster < 0.1 || cell(1) < 0.35) continue;
        const x = center.x + gx + (cell(2) - 0.5) * step;
        const z = center.z + gz + (cell(3) - 0.5) * step;
        // Asked at the edges of the widest root as well: a ledge may stand beside its middle.
        let air = 60;
        for (const [ox, oz] of [[0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]] as const) {
          world.raycast(ray, { x: x + ox, y: bottom - 0.05, z: z + oz }, { x: 0, y: -1, z: 0 }, 60);
          air = Math.min(air, ray.hit ? ray.distance : 0);
        }
        const length = Math.min((0.5 + 6 * cell(4) * cell(5) * cell(5)) * (0.7 + cluster), air - DRIP_CLEAR);
        if (length < 0.3) continue;
        const radius = 0.16 + length * 0.15;
        // Clear of the walls by its own width: half a cone in a wall reads as a mistake.
        if (world.solidClearance({ x, y: bottom - 1.2, z }, 1.5) < Math.min(1.1, radius * 1.2 + 0.1)) continue;
        const spin = cell(6) * 6;
        const point = (r: number, s: number): [number, number, number, number, number] => {
          const t = r / profile.length;
          const a = spin + (s / sides) * Math.PI * 2;
          const wide = r === profile.length ? 0 : (profile[r] as number) * radius * (0.8 + 0.4 * Math.abs(Math.sin(a * 2.3 + spin)));
          // Rooted in the pockets of the roof, which go up by as much as a bed.
          return [x + Math.cos(a) * wide, r === 0 ? bottom + BED_DEPTH : bottom - length * t, z + Math.sin(a) * wide, t, a];
        };
        const put = (v: [number, number, number, number, number]): void => {
          positions.push(v[0], v[1], v[2]);
          // Round, not faceted: it is made by running water.
          normals.push(Math.cos(v[4]) * 0.97, -0.24, Math.sin(v[4]) * 0.97);
          rockTint(tint, seed, palette, 0, v[0], v[1] * 0.2, v[2], 0, 0, 0);
          // Wet and pale at the tip, where it is growing.
          tint.multiplyScalar(0.45 + 0.6 * v[3]).toArray(colors, colors.length);
        };
        for (let r = 0; r < profile.length; r++) {
          for (let s = 0; s < sides; s++) {
            const [a, b, c, d] = [point(r, s), point(r, s + 1), point(r + 1, s + 1), point(r + 1, s)];
            for (const v of r + 1 < profile.length ? [a, b, c, a, c, d] : [a, b, c]) put(v);
          }
        }
      }
    }
  }
  if (positions.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

/** The same beds, stains and moss on rock drawn by something else: the walls round the map. */
export function stainRock(geometry: THREE.BufferGeometry, level: LevelDef): void {
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  geometry.computeBoundingBox();
  const { max } = geometry.boundingBox as THREE.Box3;
  const lines = bedLines(level.seed, -60, max.y + 1, 'lite');
  const palette = rockPalette(level.id);
  const tint = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const level0 = y - bedWander(level.seed, x, z);
    let bed = lines.findIndex((line) => line > level0);
    if (bed < 0) bed = lines.length;
    rockTint(tint, level.seed, palette, bed, x, y, z, 0, 0, 0).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

export function isRock(material: SurfaceMaterial): boolean {
  return ROCK.has(material);
}
