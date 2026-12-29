import * as THREE from 'three';

import type { Lie } from './wearCloth.js';
import type { BodyForm } from './wearForm.js';

/**
 * The trunk and the tail as a tailor measures them: how far the skin is from a line up the middle, one
 * place every few degrees and every centimetre. The first skin met is the one kept, so an arm hanging in
 * front of the chest is not in the way of a strap that goes behind it.
 */

export type Skin = readonly [readonly number[], readonly number[]];

const ROUND = 96;
const STEP = 0.01;

export class Column {
  private readonly into: THREE.Matrix4;
  private readonly out: THREE.Matrix4;
  private readonly rows: number;
  private readonly radii: Float32Array;
  private readonly met: Int32Array;
  private readonly skins = new Map<number, Skin>();

  constructor(
    private readonly form: BodyForm,
    readonly low: number,
    readonly high: number,
    /** Where the middle line is at a height. */
    readonly axis: (y: number) => { x: number; z: number },
    keep: (triangle: readonly [number, number, number]) => boolean = () => true,
    /** From the body's metres into its own, for one that does not stand upright. */
    into = new THREE.Matrix4(),
  ) {
    this.into = into;
    this.out = into.clone().invert();
    this.rows = Math.round((high - low) / STEP) + 1;
    this.radii = new Float32Array(this.rows * ROUND);
    this.met = new Int32Array(this.rows * ROUND).fill(-1);
    const { triangles } = form.surface;
    const points = form.surface.points.map((p) => p.clone().applyMatrix4(into));
    const middles = Array.from({ length: this.rows }, (_, v) => axis(low + v * STEP));
    const cross: number[] = [];
    triangles.forEach((corners, t) => {
      const [a, b, c] = [points[corners[0]]!, points[corners[1]]!, points[corners[2]]!];
      const top = Math.max(a.y, b.y, c.y);
      const bottom = Math.min(a.y, b.y, c.y);
      if (top < low || bottom > high || !keep(corners)) return;
      for (let v = Math.max(0, Math.ceil((bottom - low) / STEP)); v < this.rows && low + v * STEP <= top; v++) {
        const y = low + v * STEP;
        const m = middles[v]!;
        cross.length = 0;
        for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
          if ((p.y - y) * (q.y - y) > 0 || p.y === q.y) continue;
          const k = (y - p.y) / (q.y - p.y);
          cross.push(p.x + (q.x - p.x) * k - m.x, p.z + (q.z - p.z) * k - m.z);
        }
        if (cross.length < 4) continue;
        const [x0, z0, x1, z1] = cross as [number, number, number, number];
        let [from, to] = [Math.atan2(x0, z0), Math.atan2(x1, z1)];
        if (from > to) [from, to] = [to, from];
        if (to - from > Math.PI) [from, to] = [to, from + Math.PI * 2];
        for (let u = Math.ceil((from / (Math.PI * 2)) * ROUND); u <= Math.floor((to / (Math.PI * 2)) * ROUND); u++) {
          const angle = (u / ROUND) * Math.PI * 2;
          const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
          const d = sin * (z1 - z0) - cos * (x1 - x0);
          if (Math.abs(d) < 1e-9) continue;
          const r = (x0 * (z1 - z0) - z0 * (x1 - x0)) / d;
          const at = v * ROUND + ((u + ROUND * 2) % ROUND);
          if (r <= 0.004 || (this.radii[at]! > 0 && this.radii[at]! <= r)) continue;
          this.radii[at] = r;
          this.met[at] = t;
        }
      }
    });
    // Places no triangle crossed take their neighbours' skin.
    for (let pass = 0; pass < 40; pass++) {
      const open = [...this.radii.keys()].filter((i) => this.radii[i] === 0);
      if (open.length === 0) break;
      for (const i of open) {
        const near = this.beside(i).filter((k) => this.radii[k]! > 0);
        if (near.length === 0) continue;
        this.radii[i] = near.reduce((s, k) => s + this.radii[k]!, 0) / near.length;
        this.met[i] = this.met[near[0]!]!;
      }
    }
  }

  private beside(i: number): number[] {
    const [v, u] = [Math.floor(i / ROUND), i % ROUND];
    return [[v, u + 1], [v, u - 1], [v + 1, u], [v - 1, u]].filter(([r]) => r! >= 0 && r! < this.rows).map(([r, c]) => r! * ROUND + ((c! + ROUND) % ROUND));
  }

  radius(angle: number, y: number): number {
    const u = ((angle / (Math.PI * 2)) * ROUND + ROUND * 4) % ROUND;
    const v = THREE.MathUtils.clamp((y - this.low) / STEP, 0, this.rows - 1.001);
    const [u0, v0] = [Math.floor(u), Math.floor(v)];
    const [fu, fv] = [u - u0, v - v0];
    const at = (dv: number, du: number): number => this.radii[(v0 + dv) * ROUND + ((u0 + du) % ROUND)]!;
    return (at(0, 0) * (1 - fu) + at(0, 1) * fu) * (1 - fv) + (at(1, 0) * (1 - fu) + at(1, 1) * fu) * fv;
  }

  private place(angle: number, y: number): THREE.Vector3 {
    const [m, r] = [this.axis(y), this.radius(angle, y)];
    return new THREE.Vector3(m.x + Math.sin(angle) * r, y, m.z + Math.cos(angle) * r);
  }

  /** On the skin, or `off` metres over it, and which way it faces there. */
  at(angle: number, y: number, off = 0): Lie {
    const [da, dy] = [0.09, 0.014];
    const round = this.place(angle + da, y).sub(this.place(angle - da, y));
    const up = this.place(angle, Math.min(this.high, y + dy)).sub(this.place(angle, Math.max(this.low, y - dy)));
    const n = round.cross(up).normalize().negate();
    if (n.dot(new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle))) < 0) n.negate();
    return { p: this.place(angle, y).addScaledVector(n, off).applyMatrix4(this.out), n: n.transformDirection(this.out) };
  }

  /** The angle a place is at round the middle line. */
  angle(p: THREE.Vector3): number {
    const q = p.clone().applyMatrix4(this.into);
    const m = this.axis(q.y);
    return Math.atan2(q.x - m.x, q.z - m.z);
  }

  /** The skin beside a place. */
  beneath(p: THREE.Vector3, off = 0): Lie {
    return this.at(this.angle(p), p.clone().applyMatrix4(this.into).y, off);
  }

  /** The bones that carry the skin beside a place, and how much each does. */
  skin(p: THREE.Vector3): Skin {
    const u = Math.round(((this.angle(p) / (Math.PI * 2)) * ROUND + ROUND)) % ROUND;
    const v = THREE.MathUtils.clamp(Math.round((p.clone().applyMatrix4(this.into).y - this.low) / STEP), 0, this.rows - 1);
    const at = v * ROUND + u;
    let skin = this.skins.get(at);
    if (!skin) {
      const corners = this.form.surface.triangles[Math.max(0, this.met[at]!)]!;
      const { points } = this.form.surface;
      const m = this.axis(this.low + v * STEP);
      const place = new THREE.Vector3(m.x + Math.sin((u / ROUND) * Math.PI * 2) * this.radii[at]!, this.low + v * STEP, m.z + Math.cos((u / ROUND) * Math.PI * 2) * this.radii[at]!).applyMatrix4(this.out);
      const near = corners.map((c) => 1 / (points[c]!.distanceTo(place) + 1e-4));
      const sum = near[0]! + near[1]! + near[2]!;
      skin = this.form.bonesAt({ point: place, normal: place, corners, near: [near[0]! / sum, near[1]! / sum, near[2]! / sum] });
      this.skins.set(at, skin);
    }
    return skin;
  }
}

/** The plane a pack hangs against, and the back's own shape over it. */
export interface Back {
  /** From across, up the back and out from it, in metres, to the body's own. */
  matrix: THREE.Matrix4;
  /** How far the skin stands over the plane at a place on it. */
  skin(across: number, up: number): number;
  /** The most the skin stands over the plane anywhere within a box. */
  swell(wide: number, high: number, up?: number): number;
}

export interface Trunk {
  body: Column;
  tail: Column;
  back: Back;
  /**
   * The paws: the middle of each palm, a turn that has +Z down the fingers and +Y out of the back of the
   * hand, and its size beside the hand gloves are cut to (`HandRig`). `wrist` is how far the skin of the
   * forearm is from that line where a cuff ends, round from the back of the hand, in a glove's own metres.
   */
  paws: { at: THREE.Vector3; turn: THREE.Quaternion; size: number; wrist: (angle: number) => number }[];
}

const measured = new WeakMap<BodyForm, Trunk>();

/** Everything below the head, measured the first time something is worn on it. */
export function trunkOf(form: BodyForm): Trunk {
  let trunk = measured.get(form);
  if (trunk) return trunk;
  // A line inside every slice of the trunk, from between the hips to the root of the neck.
  const body = new Column(form, 0.82, 1.42, (y) => ({ x: 0, z: 0.02 + (y - 0.86) * 0.54 }));
  trunk = { body, tail: tailOf(form), back: backOf(form), paws: [1, -1].map((side) => pawOf(form, side)) };
  measured.set(form, trunk);
  return trunk;
}

function weightOn(form: BodyForm, i: number, part: string): number {
  let sum = 0;
  for (let k = 0; k < 4; k++) if (form.names[form.surface.bones[i]![k]!]?.startsWith(part)) sum += form.surface.weights[i]![k]!;
  return sum;
}

const TAIL_TOP = 0.53;
const TAIL_LOW = 0.1;
/** It leaves the rump backwards: a height on it is measured back along that, from where it starts. */
const TAIL_ROOT = new THREE.Vector3(0, 0.56, -0.17);
const TAIL_WAY = new THREE.Vector3(0, 0.405, 0.43).normalize();

function tailOf(form: BodyForm): Column {
  const into = new THREE.Matrix4()
    .makeTranslation(TAIL_ROOT)
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(TAIL_WAY, new THREE.Vector3(0, 1, 0))))
    .multiply(new THREE.Matrix4().makeTranslation(TAIL_ROOT.clone().negate()));
  const points = form.surface.points.map((p) => p.clone().applyMatrix4(into));
  const isTail = points.map((_, i) => weightOn(form, i, 'tail') > 0.45);
  const slices = Array.from({ length: 10 }, (_, k) => {
    const y = TAIL_LOW + ((TAIL_TOP - TAIL_LOW) * k) / 9;
    const box = new THREE.Box3();
    points.forEach((p, i) => isTail[i] && Math.abs(p.y - y) < 0.035 && box.expandByPoint(p));
    return box.isEmpty() ? new THREE.Vector3(0, y, -0.16) : box.getCenter(new THREE.Vector3());
  });
  const axis = (y: number): { x: number; z: number } => {
    const at = THREE.MathUtils.clamp(((y - TAIL_LOW) / (TAIL_TOP - TAIL_LOW)) * 9, 0, 8.999);
    const [a, b, k] = [slices[Math.floor(at)]!, slices[Math.floor(at) + 1]!, at % 1];
    return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
  };
  return new Column(form, TAIL_LOW, TAIL_TOP, axis, ([a, b, c]) => isTail[a]! || isTail[b]! || isTail[c]!, into);
}

const [ACROSS, UP, GRID] = [0.24, 0.26, 0.01];

function backOf(form: BodyForm): Back {
  const { points, triangles } = form.surface;
  // The plane leans as the back does between the loins and the shoulders.
  const behind = (y: number): number => points.reduce((z, p) => (Math.abs(p.y - y) < 0.03 && Math.abs(p.x) < 0.04 ? Math.min(z, p.z) : z), 0.3);
  const [low, high] = [new THREE.Vector3(0, 1.02, behind(1.02)), new THREE.Vector3(0, 1.27, behind(1.27))];
  const up = high.clone().sub(low).normalize();
  const across = new THREE.Vector3(-1, 0, 0);
  const matrix = new THREE.Matrix4().makeBasis(across, up, across.clone().cross(up)).setPosition(low.clone().lerp(high, 0.5));
  const into = matrix.clone().invert();
  const [W, H] = [Math.round((ACROSS * 2) / GRID) + 1, Math.round((UP * 2) / GRID) + 1];
  const height = new Float32Array(W * H).fill(-0.16);
  const local = points.map((p) => p.clone().applyMatrix4(into));
  for (const [i, j, k] of triangles) {
    const [a, b, c] = [local[i]!, local[j]!, local[k]!];
    if (Math.max(a.z, b.z, c.z) < -0.16) continue;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-10) continue;
    const span = (axis: 'x' | 'y', half: number, n: number): [number, number] => [
      Math.max(0, Math.ceil((Math.min(a[axis], b[axis], c[axis]) + half) / GRID)),
      Math.min(n - 1, Math.floor((Math.max(a[axis], b[axis], c[axis]) + half) / GRID)),
    ];
    const [x0, x1] = span('x', ACROSS, W);
    const [y0, y1] = span('y', UP, H);
    for (let v = y0; v <= y1; v++) {
      for (let u = x0; u <= x1; u++) {
        const [x, y] = [u * GRID - ACROSS, v * GRID - UP];
        const s = ((x - a.x) * (c.y - a.y) - (c.x - a.x) * (y - a.y)) / area;
        const t = ((b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y)) / area;
        if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
        const z = a.z + (b.z - a.z) * s + (c.z - a.z) * t;
        if (z > height[v * W + u]!) height[v * W + u] = z;
      }
    }
  }
  const skin = (x: number, y: number): number => {
    const u = THREE.MathUtils.clamp((x + ACROSS) / GRID, 0, W - 1.001);
    const v = THREE.MathUtils.clamp((y + UP) / GRID, 0, H - 1.001);
    const [u0, v0] = [Math.floor(u), Math.floor(v)];
    const at = (dv: number, du: number): number => height[(v0 + dv) * W + u0 + du]!;
    return (at(0, 0) * (1 - u + u0) + at(0, 1) * (u - u0)) * (1 - v + v0) + (at(1, 0) * (1 - u + u0) + at(1, 1) * (u - u0)) * (v - v0);
  };
  return {
    matrix,
    skin,
    swell(wide, tall, at = 0) {
      let most = -1;
      for (let i = 0; i <= 8; i++) for (let k = 0; k <= 8; k++) most = Math.max(most, skin((i / 8 - 0.5) * wide, at + (k / 8 - 0.5) * tall));
      return most;
    },
  };
}

/** Where a cuff ends, back from the palm, and how thick a tracked player's own arm is there. */
export const CUFF = -0.145;
export const WRIST = 0.047;

function pawOf(form: BodyForm, side: number): Trunk['paws'][number] {
  const { points } = form.surface;
  const arm = points.filter((p, i) => p.x * side > 0 && weightOn(form, i, side > 0 ? 'armR' : 'armL') > 0.8);
  const low = arm.reduce((y, p) => Math.min(y, p.y), Infinity);
  const slice = (from: number, to: number): THREE.Box3 => new THREE.Box3().setFromPoints(arm.filter((p) => p.y >= low + from && p.y <= low + to));
  const [fist, wrist] = [slice(0, 0.05), slice(0.095, 0.13)];
  if (fist.isEmpty() || wrist.isEmpty()) return { at: new THREE.Vector3(0.07 * side, 0.87, 0.37), turn: new THREE.Quaternion(), size: 0.6, wrist: () => WRIST };
  const [end, start] = [fist.getCenter(new THREE.Vector3()), wrist.getCenter(new THREE.Vector3())];
  const ahead = end.clone().sub(start).normalize();
  // The back of a hand that hangs in front of the belly looks forward and a little out.
  const out = new THREE.Vector3(side * 0.35, 0, 1);
  const across = out.cross(ahead).normalize();
  const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(across, ahead.clone().cross(across), ahead));
  // Held a little apart, or two padded gloves would be in one another: turned out about the wrist.
  const splay = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), side * 0.06);
  turn.premultiply(splay);
  end.sub(start).applyQuaternion(splay).add(start);
  ahead.applyQuaternion(splay);
  const size = slice(0.06, 0.1).getSize(new THREE.Vector3());
  // The wrist inside a tracked hand's cuff is 47 mm through at its half.
  end.addScaledVector(ahead, -0.006);
  const k = THREE.MathUtils.clamp(Math.max(size.x, size.z) / 2 / 0.052, 0.5, 0.75);
  const into = new THREE.Matrix4().compose(end, turn, new THREE.Vector3().setScalar(k)).invert();
  const N = 16;
  const radii = new Float32Array(N);
  for (const corners of form.surface.triangles) {
    if (!corners.every((i) => points[i]!.x * side > 0 && weightOn(form, i, side > 0 ? 'armR' : 'armL') > 0.8)) continue;
    const [a, b, c] = corners.map((i) => points[i]!.clone().applyMatrix4(into)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    for (let u = 0; u <= 8; u++) for (let v = 0; v <= 8 - u; v++) {
      const p = a.clone().multiplyScalar(1 - (u + v) / 8).addScaledVector(b, u / 8).addScaledVector(c, v / 8);
      if (Math.abs(p.z - CUFF) > 0.012) continue;
      const i = Math.round((Math.atan2(p.x, p.y) / (Math.PI * 2) + 1) * N) % N;
      radii[i] = Math.max(radii[i]!, Math.hypot(p.x, p.y));
    }
  }
  for (let i = 0; i < N; i++) radii[i] ||= Math.max(radii[(i + 1) % N]!, radii[(i + N - 1) % N]!) || WRIST;
  return {
    at: end,
    turn,
    size: k,
    wrist: (angle) => {
      const at = ((angle / (Math.PI * 2)) * N + N * 2) % N;
      return THREE.MathUtils.lerp(radii[Math.floor(at)]!, radii[Math.ceil(at) % N]!, at % 1);
    },
  };
}
