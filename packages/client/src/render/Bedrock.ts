import * as THREE from 'three';
import { PhysicsWorld, fractalNoise2, valueNoise2 } from '@kc/core';
import type { BoxCollider, Collider, LevelDef, SurfaceMaterial } from '@kc/core';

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
}

export function rockPalette(levelId: string): RockPalette {
  switch (levelId) {
    case 'outback-station':
      return { banding: 0.24, warmth: 0.16, moss: 0 };
    case 'glacier-world':
      return { banding: 0.12, warmth: 0, moss: 0 };
    default:
      return { banding: 0.12, warmth: 0.03, moss: 0.75 };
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

/** Points round the plan of a box, in the order that puts its outside on the right. */
function outline(hx: number, hz: number, spacing: number): Corner[] {
  const points: Corner[] = [];
  const side = (fromX: number, fromZ: number, toX: number, toZ: number, s: number): void => {
    const n = Math.max(1, Math.round(Math.hypot(toX - fromX, toZ - fromZ) / spacing));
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
    const put = (p: Point, up: number): void => {
      positions.push(p.x, p.y, p.z);
      rockTint(tint, seed, palette, p.bed, p.x, p.y, p.z, p.cut, p.under, up);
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
    const cap = rings.at(-1) as Point[];
    // `triangulateShape` keeps the outline's turn, which on (x, z) seen from above is face down.
    for (const [a, b, c] of shape(cap) as [number, number, number][]) up(cap, a, b, c, 1);
    const base = rings[0] as Point[];
    for (const [a, b, c] of shape(base) as [number, number, number][]) up(base, a, b, c, -1);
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
