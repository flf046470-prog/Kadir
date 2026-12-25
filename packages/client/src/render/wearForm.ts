import * as THREE from 'three';

import type { Surface } from './refine.js';

/**
 * The body as something to be dressed: where its skin is, so that what is worn can be cut to it.
 *
 * Hats were sized for a head 17 cm in radius and hung on a socket; the sculpt's skull is 15 cm across and
 * 19 long, so every one of them floated round it. Nothing here is a table of offsets: the skull is
 * measured from the sculpt that is drawn, once, and an item asks for the skin under each of its own points.
 *
 * Everything is in the body's own metres as it was sculpted: feet at the origin, +Y up, +Z ahead.
 */

/** Three corners of a triangle and how near each a place on it is. */
export interface OnSkin {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  corners: readonly [number, number, number];
  near: readonly [number, number, number];
}

export interface Ear {
  /** 1 for the ear at +X, −1 for the other. */
  side: number;
  /** Metres outside the ear as though it were filled in, from its cup to its back; negative inside. */
  outside(p: THREE.Vector3): number;
  tip: THREE.Vector3;
}

export interface FormEye {
  at: THREE.Vector3;
  radius: number;
}

const ROUND = 144;
const DOWN = 72;
const CELL = 0.05;
const FAR = 0.3;

const heldBy = (surface: Surface, names: readonly string[], i: number, starts: readonly string[]): number => {
  let sum = 0;
  for (let k = 0; k < 4; k++) if (starts.some((s) => names[surface.bones[i]![k]!]?.startsWith(s))) sum += surface.weights[i]![k]!;
  return sum;
};

export class BodyForm {
  readonly ears: Ear[] = [];
  /** The middle of the skull: between the eyes and as far behind them as the skull is half long. */
  readonly middle: THREE.Vector3;
  /** The top of the skull between the ears. */
  readonly crown: THREE.Vector3;
  readonly nose: THREE.Vector3;
  /** Where the slots' sockets stand on this body at rest. */
  readonly sockets = new Map<string, THREE.Matrix4>();

  private readonly radii = new Float32Array(ROUND * (DOWN + 1));
  /** The same without the roots of the ears: the plain round of a skull. */
  private readonly bare = new Float32Array(ROUND * (DOWN + 1));
  private readonly cells = new Map<string, number[]>();
  private readonly trunk: number[] = [];

  constructor(
    readonly surface: Surface,
    readonly names: readonly string[],
    readonly eyes: readonly FormEye[],
  ) {
    const { points, triangles } = surface;
    const between = eyes.reduce((v, e) => v.add(e.at), new THREE.Vector3()).divideScalar(Math.max(1, eyes.length)).setX(0);
    this.middle = between.clone().add(new THREE.Vector3(0, 0, -0.09));
    const isHead = points.map((_, i) => heldBy(surface, names, i, ['head', 'jaw']) > 0.5);
    this.crown = between.clone();
    this.nose = between.clone();
    points.forEach((p, i) => {
      if (!isHead[i]) return;
      if (Math.abs(p.x) < 0.012 && p.z < between.z - 0.04 && p.y > this.crown.y) this.crown.copy(p);
      if (Math.abs(p.x) < 0.03 && p.z > this.nose.z) this.nose.copy(p).setX(0);
    });
    // The ears grow out of the top of the skull, and a skull with them on it is not what a hat sits on.
    const isEar = points.map((p, i) => isHead[i]! && p.y > this.crown.y - 0.05 && p.z < between.z - 0.065 && Math.abs(p.x) > 0.016);
    for (const side of [1, -1]) {
      const ear = points.filter((p, i) => isEar[i] && p.x * side > 0 && p.y > this.crown.y - 0.03);
      if (ear.length > 8) this.ears.push(earOf(ear, side));
    }
    // The root of an ear is part of the head; what stands up from it is not.
    this.measureSkull(isEar.map((ear, i) => ear && points[i]!.y > this.crown.y - 0.036), this.radii);
    this.measureSkull(isEar, this.bare);
    // One ear's root starts further forward than the other's; the skull under them is even.
    for (const [i, r] of this.bare.entries()) this.bare[i] = Math.min(r, this.bare[i - (i % ROUND) + ((ROUND - (i % ROUND)) % ROUND)]!);
    triangles.forEach((corners, t) => {
      const worn = Math.max(...corners.map((c) => heldBy(surface, names, c, ['head', 'jaw', 'arm'])));
      if (worn < 0.55) this.trunk.push(t);
    });
    this.sortTrunk();
  }

  /** How far out from the skull's middle the skin is, one place a direction. */
  private measureSkull(isEar: boolean[], radii: Float32Array): void {
    const { points, triangles } = this.surface;
    const [a, b, c, dir] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const ray = new THREE.Ray(this.middle);
    const hit = new THREE.Vector3();
    for (const [i, j, k] of triangles) {
      if (isEar[i] || isEar[j] || isEar[k]) continue;
      a.subVectors(points[i]!, this.middle);
      if (a.lengthSq() > (FAR + 0.05) ** 2) continue;
      b.subVectors(points[j]!, this.middle);
      c.subVectors(points[k]!, this.middle);
      const angles = [a, b, c].map((v) => [Math.atan2(v.x, v.z), Math.acos(THREE.MathUtils.clamp(v.y / v.length(), -1, 1))] as const);
      let [low, high] = [Math.min(...angles.map((q) => q[0])), Math.max(...angles.map((q) => q[0]))];
      const [top, bottom] = [Math.min(...angles.map((q) => q[1])), Math.max(...angles.map((q) => q[1]))];
      // Across the back, where the angle goes round from half a turn to minus half; or over a pole.
      if (high - low > Math.PI) {
        const turned = angles.map((q) => (q[0] < 0 ? q[0] + Math.PI * 2 : q[0]));
        [low, high] = [Math.min(...turned), Math.max(...turned)];
      }
      if (top < 0.15 || bottom > Math.PI - 0.15) [low, high] = [-Math.PI, Math.PI];
      const slack = top < 0.6 || bottom > 2.5 ? 6 : 1;
      for (let v = Math.max(0, Math.floor((top / Math.PI) * DOWN) - 1); v <= Math.min(DOWN, Math.ceil((bottom / Math.PI) * DOWN) + 1); v++) {
        for (let u = Math.floor((low / (Math.PI * 2)) * ROUND) - slack; u <= Math.ceil((high / (Math.PI * 2)) * ROUND) + slack; u++) {
          along((u / ROUND) * Math.PI * 2, (v / DOWN) * Math.PI, dir);
          ray.direction.copy(dir);
          if (!ray.intersectTriangle(points[i]!, points[j]!, points[k]!, false, hit)) continue;
          const at = v * ROUND + (((u % ROUND) + ROUND) % ROUND);
          radii[at] = Math.min(FAR, Math.max(radii[at]!, hit.distanceTo(this.middle)));
        }
      }
    }
    // Under the ears, carried over from the skin round them.
    const open = [...radii.keys()].filter((i) => radii[i] === 0);
    const mean = radii.reduce((s, r) => s + r, 0) / Math.max(1, radii.length - open.length);
    for (const i of open) radii[i] = mean;
    for (let round = 0; round < 160; round++) {
      for (const i of open) radii[i] = this.mean(i, radii);
    }
    // A hair's breadth of smoothing: what lies on the skin bridges its smallest hollows.
    const rough = radii.slice();
    for (let i = 0; i < rough.length; i++) radii[i] = Math.max(rough[i]!, (rough[i]! + this.mean(i, radii)) / 2);
  }

  private mean(i: number, radii: Float32Array): number {
    const [v, u] = [Math.floor(i / ROUND), i % ROUND];
    const at = (dv: number, du: number): number => radii[THREE.MathUtils.clamp(v + dv, 0, DOWN) * ROUND + ((u + du + ROUND) % ROUND)]!;
    return (at(1, 0) + at(-1, 0) + at(0, 1) + at(0, -1)) / 4;
  }

  /** From the skull's middle to the skin of the head, ears left off, along `dir`. */
  reach(dir: THREE.Vector3, radii = this.radii): number {
    const u = ((Math.atan2(dir.x, dir.z) / (Math.PI * 2)) * ROUND + ROUND * 2) % ROUND;
    const v = (Math.acos(THREE.MathUtils.clamp(dir.y / dir.length(), -1, 1)) / Math.PI) * DOWN;
    const [u0, v0] = [Math.floor(u), Math.min(DOWN - 1, Math.floor(v))];
    const [fu, fv] = [u - u0, v - v0];
    const at = (dv: number, du: number): number => radii[(v0 + dv) * ROUND + ((u0 + du) % ROUND)]!;
    return (at(0, 0) * (1 - fu) + at(0, 1) * fu) * (1 - fv) + (at(1, 0) * (1 - fu) + at(1, 1) * fu) * fv;
  }

  /** Metres outside the head's skin, seen from its middle; negative inside. */
  offHead(p: THREE.Vector3): number {
    const d = SCRATCH.subVectors(p, this.middle);
    return d.length() - this.reach(d);
  }

  /** Bring a point in or out to `off` metres over the head's skin. */
  onHead(p: THREE.Vector3, off = 0): THREE.Vector3 {
    const d = new THREE.Vector3().subVectors(p, this.middle);
    return d.setLength(this.reach(d) + off).add(this.middle);
  }

  /** Where a straight line first meets the skin, ears and all; its far end if it does not. */
  meets(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 {
    const { points, triangles } = this.surface;
    const ray = new THREE.Ray(from, to.clone().sub(from).normalize());
    let best = from.distanceTo(to);
    const [hit, met] = [new THREE.Vector3(), to.clone()];
    for (const [a, b, c] of triangles) {
      if (!ray.intersectTriangle(points[a]!, points[b]!, points[c]!, false, hit)) continue;
      const d = hit.distanceTo(from);
      if (d >= best) continue;
      best = d;
      met.copy(hit);
    }
    return met;
  }

  /** The same on the round of the skull, for a cap to lie on: it swells over the roots of the ears only behind them. */
  onSkull(p: THREE.Vector3, off = 0): THREE.Vector3 {
    const d = new THREE.Vector3().subVectors(p, this.middle);
    const behind = THREE.MathUtils.smoothstep(this.crown.z - p.z, 0.005, 0.04);
    return d.setLength(THREE.MathUtils.lerp(this.reach(d, this.bare), this.reach(d), behind) + off).add(this.middle);
  }

  /** Straight out from the upright line through the skull's middle, at a height, to `off` over the skin. */
  round(angle: number, y: number, off = 0, z = this.middle.z): THREE.Vector3 {
    const [x, ahead] = [Math.sin(angle), Math.cos(angle)];
    const p = new THREE.Vector3();
    // From well outside in, so that the skin met is the outer one.
    let [out, step] = [0.24, 0.24];
    for (let i = 0; i < 26; i++) {
      step /= i < 6 ? 1.6 : 2;
      out += this.offHead(p.set(x * out, y, z + ahead * out)) > off ? -step : step;
    }
    return p.set(x * out, y, z + ahead * out);
  }

  /** Which way the head's skin faces at a point near it. */
  headNormal(p: THREE.Vector3): THREE.Vector3 {
    const e = 0.006;
    const q = new THREE.Vector3();
    const slope = (x: number, y: number, z: number): number => this.offHead(q.set(p.x + x, p.y + y, p.z + z)) - this.offHead(q.set(p.x - x, p.y - y, p.z - z));
    return new THREE.Vector3(slope(e, 0, 0), slope(0, e, 0), slope(0, 0, e)).normalize();
  }

  private sortTrunk(): void {
    const { points, triangles } = this.surface;
    const box = new THREE.Box3();
    for (const t of this.trunk) {
      box.setFromPoints(triangles[t]!.map((c) => points[c]!));
      for (let x = Math.floor(box.min.x / CELL); x <= Math.floor(box.max.x / CELL); x++) {
        for (let y = Math.floor(box.min.y / CELL); y <= Math.floor(box.max.y / CELL); y++) {
          for (let z = Math.floor(box.min.z / CELL); z <= Math.floor(box.max.z / CELL); z++) {
            const key = `${x},${y},${z}`;
            const cell = this.cells.get(key);
            if (cell) cell.push(t);
            else this.cells.set(key, [t]);
          }
        }
      }
    }
  }

  /** The nearest place on the trunk and tail: head and arms are left out, because they move over it. */
  onBody(p: THREE.Vector3, off = 0): OnSkin {
    const { points, normals, triangles } = this.surface;
    const face = new THREE.Triangle();
    const near = new THREE.Vector3();
    const [cx, cy, cz] = [Math.floor(p.x / CELL), Math.floor(p.y / CELL), Math.floor(p.z / CELL)];
    let best = Infinity;
    let found = this.trunk[0] ?? 0;
    const point = new THREE.Vector3();
    for (let ring = 0; ring < 12 && (ring - 1) * CELL < best; ring++) {
      for (let x = -ring; x <= ring; x++) {
        for (let y = -ring; y <= ring; y++) {
          for (let z = -ring; z <= ring; z++) {
            if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== ring) continue;
            for (const t of this.cells.get(`${cx + x},${cy + y},${cz + z}`) ?? []) {
              const [a, b, c] = triangles[t]!;
              face.set(points[a]!, points[b]!, points[c]!).closestPointToPoint(p, near);
              const d = near.distanceTo(p);
              if (d >= best) continue;
              best = d;
              found = t;
              point.copy(near);
            }
          }
        }
      }
    }
    const corners = triangles[found]!;
    const share = face.set(points[corners[0]]!, points[corners[1]]!, points[corners[2]]!).getBarycoord(point, near) ?? near.set(1, 0, 0);
    const weights = [share.x, share.y, share.z] as const;
    const normal = new THREE.Vector3();
    corners.forEach((c, k) => normal.addScaledVector(normals[c]!, weights[k]!));
    normal.normalize();
    return { point: point.addScaledVector(normal, off), normal, corners, near: weights };
  }

  /** The four bones that carry a place on the skin, heaviest first, and how much each does. */
  bonesAt({ corners, near }: OnSkin): [number[], number[]] {
    const total = new Map<number, number>();
    corners.forEach((c, k) => {
      for (let i = 0; i < 4; i++) {
        const bone = this.surface.bones[c]![i]!;
        total.set(bone, (total.get(bone) ?? 0) + this.surface.weights[c]![i]! * near[k]!);
      }
    });
    const best = [...total].toSorted((x, y) => y[1] - x[1]).slice(0, 4);
    while (best.length < 4) best.push([0, 0]);
    const sum = best.reduce((s, [, w]) => s + w, 0) || 1;
    return [best.map(([i]) => i), best.map(([, w]) => w / sum)];
  }
}

const SCRATCH = new THREE.Vector3();

function along(round: number, down: number, to: THREE.Vector3): THREE.Vector3 {
  return to.set(Math.sin(round) * Math.sin(down), Math.cos(down), Math.cos(round) * Math.sin(down));
}

const LOOKS = (() => {
  const at = new THREE.IcosahedronGeometry(1, 3).getAttribute('position');
  const seen = new Map<string, THREE.Vector3>();
  for (let i = 0; i < at.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(at, i).normalize();
    seen.set(v.toArray().map((n) => n.toFixed(3)).join(), v);
  }
  return [...seen.values()];
})();

/** An ear with its cup filled in: the planes that hold all of it, one a direction. */
function earOf(points: THREE.Vector3[], side: number): Ear {
  const holds = LOOKS.map((n) => points.reduce((most, p) => Math.max(most, n.dot(p)), -Infinity));
  return {
    side,
    tip: points.reduce((top, p) => (p.y > top.y ? p : top)).clone(),
    outside: (p) => LOOKS.reduce((most, n, k) => Math.max(most, n.dot(p) - holds[k]!), -Infinity),
  };
}

let blank: BodyForm | null = null;

/**
 * Something the sculpt's size for the seconds before it has arrived, and for a test without one: a skull,
 * a muzzle, a trunk and a tail out of round shapes, with no ears for anything to be cut round.
 */
export function plainForm(): BodyForm {
  if (blank) return blank;
  const points: THREE.Vector3[] = [];
  const normals: THREE.Vector3[] = [];
  const triangles: [number, number, number][] = [];
  const bones: Uint16Array[] = [];
  const weights: Float32Array[] = [];
  const names = ['head', 'spine', 'tail1'];
  const add = (bone: number, [x, y, z]: [number, number, number], size: [number, number, number], tip = 0): void => {
    const g = new THREE.SphereGeometry(1, 28, 18).scale(...size).rotateX(tip).translate(x, y, z);
    const start = points.length;
    const [at, up, index] = [g.getAttribute('position'), g.getAttribute('normal'), g.getIndex()!];
    for (let i = 0; i < at.count; i++) {
      points.push(new THREE.Vector3().fromBufferAttribute(at, i));
      normals.push(new THREE.Vector3().fromBufferAttribute(up, i));
      bones.push(Uint16Array.of(bone, 0, 0, 0));
      weights.push(Float32Array.of(1, 0, 0, 0));
    }
    for (let i = 0; i < index.count; i += 3) triangles.push([index.getX(i) + start, index.getX(i + 1) + start, index.getX(i + 2) + start]);
    g.dispose();
  };
  add(0, [0, 1.52, 0.445], [0.077, 0.105, 0.105]);
  add(0, [0, 1.485, 0.57], [0.052, 0.055, 0.1]);
  add(1, [0, 0.98, 0.09], [0.19, 0.4, 0.24], 0.45);
  add(2, [0, 0.35, -0.16], [0.07, 0.4, 0.09]);
  const eyes = [-0.052, 0.052].map((x) => ({ at: new THREE.Vector3(x, 1.527, 0.53), radius: 0.022 }));
  blank = new BodyForm({ points, normals, triangles, bones, weights, extra: [], uvs: [] }, names, eyes);
  blank.sockets.set('head', new THREE.Matrix4().makeTranslation(0, 1.6, 0.44));
  blank.sockets.set('face', new THREE.Matrix4().makeTranslation(0, 1.53, 0.56));
  blank.sockets.set('back', new THREE.Matrix4().makeTranslation(0, 1.08, -0.13));
  blank.sockets.set('tail', new THREE.Matrix4().makeRotationZ(Math.PI).setPosition(0, 0.56, -0.17));
  return blank;
}
