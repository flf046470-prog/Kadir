import * as THREE from 'three';

import { cloth, cord, dye, flattenBy, stitches, strap, stuffMaterial, thread, tone, type Lie, type Tint } from './wearCloth.js';
import { dyed, shade, type Fitted, type Kit } from './wearKit.js';
import { trunkOf, type Back, type Trunk } from './wearTrunk.js';

/**
 * What is carried on the back. Everything rigid is built against the plane of the back (`Back`: across,
 * up and out) and stood off by as much as the back swells there; everything soft, the pad behind it and
 * the straps that hold it, is laid on the skin and moves with it.
 */

const { lerp, smoothstep, clamp } = THREE.MathUtils;
const TURN = Math.PI * 2;
const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const v2 = (x: number, y: number): THREE.Vector2 => new THREE.Vector2(x, y);

/** Metres between the skin and the underside of a strap: the thickness of flattened hair. */
const LIE = 0.0025;

/** Places over the skin joined by a taut line, `count` steps of it. */
function lay(trunk: Trunk, places: readonly THREE.Vector3[], count: number, { off = LIE, closed = false }: { off?: number; closed?: boolean } = {}): Lie[] {
  const run = thread(places.map((p) => trunk.body.beneath(p).p), count, closed);
  const n = run.length;
  const beside = (i: number, by: number): number => (closed ? (i + by + n) % n : clamp(i + by, 0, n - 1));
  // Leather is pulled straight over a hollow, and is never under the skin.
  const line = run.map((p, i) => {
    const taut = run[beside(i, -1)]!.clone().add(run[beside(i, 1)]!).add(p).add(p).multiplyScalar(0.25);
    const lie = trunk.body.beneath(taut);
    return { p: taut.addScaledVector(lie.n, off + Math.max(0, lie.p.clone().sub(taut).dot(lie.n))), n: lie.n };
  });
  return line.map(({ p, n: out }, i) => {
    const [a, b] = [line[beside(i, -1)]!, line[beside(i, 1)]!];
    return { p, n: out.clone().multiplyScalar(2).add(a.n).add(b.n).normalize() };
  });
}

/**
 * Bend what was cut along a line down to the skin across its width as well, each point as high over the
 * skin as it was over the line: a flat strap stands off a round flank at both its edges.
 */
function drape(trunk: Trunk, line: readonly Lie[], parts: readonly THREE.BufferGeometry[]): void {
  const gaps = line.map(({ p }) => {
    const lie = trunk.body.beneath(p);
    return clamp(p.clone().sub(lie.p).dot(lie.n), 0, 0.0025);
  });
  const p = v3(0, 0, 0);
  for (const g of parts) {
    const at = g.getAttribute('position');
    let k = 0;
    for (let i = 0; i < at.count; i++) {
      p.fromBufferAttribute(at, i);
      line.forEach((l, j) => l.p.distanceToSquared(p) < line[k]!.p.distanceToSquared(p) && (k = j));
      const high = p.clone().sub(line[k]!.p).dot(line[k]!.n);
      const lie = trunk.body.beneath(p);
      const now = p.clone().sub(lie.p).dot(lie.n);
      p.addScaledVector(lie.n, clamp(high + gaps[k]! - now, -0.016, 0.016));
      at.setXYZ(i, p.x, p.y, p.z);
    }
  }
}

/** From behind the shoulder, over it, down inside the arm, under it and round to the small of the back. */
const SHOULDER = [[0.06, 1.2, -0.06], [0.08, 1.26, 0.01], [0.1, 1.305, 0.1], [0.125, 1.325, 0.21], [0.13, 1.28, 0.33], [0.105, 1.17, 0.37], [0.125, 1.085, 0.3], [0.17, 1.065, 0.18], [0.185, 1.065, 0.04], [0.15, 1.075, -0.08], [0.06, 1.1, -0.12]] as const;
/** Over one shoulder, across the chest, under the other arm and up across the back. */
const SASH = [[0.02, 1.16, -0.1], [0.075, 1.25, 0], [0.12, 1.32, 0.14], [0.13, 1.3, 0.3], [0.06, 1.2, 0.4], [-0.06, 1.1, 0.35], [-0.145, 1.05, 0.25], [-0.185, 1.01, 0.1], [-0.17, 1.0, -0.05], [-0.09, 1.055, -0.17]] as const;

const placed = (places: readonly (readonly [number, number, number])[], side = 1): THREE.Vector3[] => places.map(([x, y, z]) => v3(x * side, y, z));

interface Webbing {
  /** Goes with the leather or cloth of the straps. */
  parts: THREE.BufferGeometry[];
  /** Goes with the metal. */
  metal: THREE.BufferGeometry[];
}

/** The two straps every pack hangs by. */
function shoulderStraps(trunk: Trunk, { wide = 0.034, thick = 0.0045, tint = 1, thread: stitch, high = false }: { wide?: number; thick?: number; tint?: number | Tint; thread?: number | Tint; high?: boolean } = {}): Webbing {
  const [parts, metal]: [THREE.BufferGeometry[], THREE.BufferGeometry[]] = [[], []];
  for (const side of [1, -1]) {
    // Brought up to a pack that rides high on the back.
    const from = parts.length;
    const line = lay(trunk, placed(high ? [...SHOULDER, [0.055, 1.15, -0.09], [0.055, 1.19, -0.07]] : SHOULDER, side), 34);
    // Padded over the shoulder, and only webbing from the buckle down.
    const width = (t: number): number => wide * lerp(1, 0.62, smoothstep(t, 0.44, 0.5));
    parts.push(strap(line, width, thick, { plain: true, tint: () => tint, wear: (u, v) => (v === 0 || v === 1 ? 0.3 : 0) + 0.12 * Math.sin(u * 40) }));
    if (stitch !== undefined) for (const s of [-1, 1]) parts.push(stitches(beside(line.slice(0, 16), s * wide * 0.36, thick + 0.0004), { length: 0.008, gap: 0.011, tint: stitch }));
    drape(trunk, line, parts.slice(from));
    metal.push(...buckle(line[16]!, line[17]!, wide * 0.86, thick));
  }
  return { parts, metal };
}

/** One strap that goes the whole way round, over a shoulder and under the other arm. */
function sash(trunk: Trunk, { wide = 0.03, thick = 0.004, side = 1, tint = 1, stitch, buckled = true }: { wide?: number; thick?: number; side?: number; tint?: number | Tint; stitch?: number | Tint; buckled?: boolean } = {}): Webbing & { line: Lie[] } {
  const line = lay(trunk, placed(SASH, side), 56, { closed: true });
  const parts = [strap(line, wide, thick, { closed: true, plain: true, tint: () => tint, wear: (u, v) => (v === 0 || v === 1 ? 0.32 : 0) + 0.12 * Math.sin(u * 60) })];
  if (stitch !== undefined) for (const s of [-1, 1]) parts.push(stitches(beside(line, s * wide * 0.37, thick + 0.0004), { length: 0.009, gap: 0.013, closed: true, tint: stitch }));
  drape(trunk, line, parts);
  return { parts, metal: buckled ? buckle(line[24]!, line[25]!, wide * 1.12, thick) : [], line };
}

/** A line moved sideways along the face of the strap it runs on. */
function beside(line: readonly Lie[], by: number, up: number): Lie[] {
  return line.map(({ p, n }, i) => {
    const ahead = line[Math.min(line.length - 1, i + 1)]!.p.clone().sub(line[Math.max(0, i - 1)]!.p);
    return { p: p.clone().addScaledVector(ahead.cross(n).normalize(), by).addScaledVector(n, up), n };
  });
}

/** A hose through places in the body's metres, nowhere nearer the skin than `off`, in the plane of the back. */
function hose(trunk: Trunk, places: readonly THREE.Vector3[], count: number, off: number): THREE.Vector3[] {
  const into = trunk.back.matrix.clone().invert();
  return thread(places, count).map((p) => {
    const lie = trunk.body.beneath(p);
    return p.addScaledVector(lie.n, Math.max(0, off - p.clone().sub(lie.p).dot(lie.n))).applyMatrix4(into);
  });
}

/** A square buckle with its tongue, sitting on a strap at `at` and running towards `next`. */
function buckle(at: Lie, next: Lie, wide: number, thick: number): THREE.BufferGeometry[] {
  const ahead = next.p.clone().sub(at.p).normalize();
  const m = new THREE.Matrix4().makeBasis(ahead.clone().cross(at.n).normalize(), ahead, at.n).setPosition(at.p.clone().addScaledVector(at.n, thick));
  const [w, h] = [wide / 2, wide * 0.36];
  const frame = thread([v3(-w, -h, 0), v3(w, -h, 0), v3(w, h, 0), v3(-w, h, 0)].flatMap((p, i, all) => [p.clone().lerp(all[(i + 3) % 4]!, 0.12), p.clone().lerp(all[(i + 1) % 4]!, 0.12)]), 16, true);
  return [cord(frame, 0.0019, { closed: true }), cord([v3(0, -h, 0.001), v3(0, 0, 0.0025), v3(0, h, 0.001)], 0.0013)].map((g) => g.applyMatrix4(m));
}

/**
 * A pad between the back and something flat: its near face is the back's own shape, its far face is flat
 * at `out`. In the plane's own metres, a rounded box `wide` by `high` standing `at` metres up.
 */
function pad(back: Back, wide: number, high: number, out: number, { at = 0, round = 4, bulge = 0.004, ...cut }: { at?: number; round?: number; bulge?: number; tint?: () => number | Tint } = {}): THREE.BufferGeometry {
  const rows = [[1, 0], [1.015, 0.35], [1.015, 0.72], [0.97, 1], [0.6, 1], [0.0001, 1]] as const;
  return cloth(
    26,
    rows.length - 1,
    (u, v) => {
      const [k, deep] = rows[Math.round(v * (rows.length - 1))]!;
      const a = -u * TURN;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const r = (Math.abs(c) ** round + Math.abs(s) ** round) ** (-1 / round);
      const [x, y] = [c * r * k * wide * 0.5, at + s * r * k * high * 0.5];
      const near = back.skin(x, y) + 0.001;
      return v3(x, y, lerp(near, Math.max(near + 0.004, out), deep) + (k < 0.9 ? bulge : 0));
    },
    { ...cut, closed: true, flip: true },
  );
}

/** A thing turned round an upright line, from `[radius, height]` places. */
const lathe = (profile: readonly (readonly [number, number])[], round = 16): THREE.BufferGeometry =>
  cloth(round, profile.length - 1, (u, v) => {
    const [r, y] = profile[Math.round(v * (profile.length - 1))]!;
    return v3(Math.sin(u * TURN) * r, y, Math.cos(u * TURN) * r);
  }, { closed: true });

/** A box with its edges taken off, standing on z = 0. */
function slab(shape: THREE.Shape, deep: number, bevel = 0.003, curve = 3): THREE.BufferGeometry {
  return new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.0005, deep - bevel * 2), bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: curve }).translate(0, 0, bevel);
}

function rounded(w: number, h: number, r: number): THREE.Shape {
  const [x, y] = [w / 2 - r, h / 2 - r];
  return new THREE.Shape().absarc(x, y, r, 0, Math.PI / 2, false).absarc(-x, y, r, Math.PI / 2, Math.PI, false).absarc(-x, -y, r, Math.PI, Math.PI * 1.5, false).absarc(x, -y, r, Math.PI * 1.5, TURN, false);
}

function star(outer: number, inner: number, points = 5): THREE.Shape {
  return new THREE.Shape(Array.from({ length: points * 2 }, (_, i) => {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / (points * 2)) * TURN;
    return v2(Math.sin(a) * r, Math.cos(a) * r);
  }));
}

/** Give each point of a part a colour from where it is. */
function paint(g: THREE.BufferGeometry, of: (p: THREE.Vector3) => Tint | number, wear?: (p: THREE.Vector3) => number): THREE.BufferGeometry {
  const at = g.getAttribute('position');
  const [color, worn] = [new Float32Array(at.count * 3), new Float32Array(at.count)];
  const p = v3(0, 0, 0);
  for (let i = 0; i < at.count; i++) {
    const t = of(p.fromBufferAttribute(at, i));
    color.set(typeof t === 'number' ? [t, t, t] : t, i * 3);
    worn[i] = wear?.(p) ?? 0;
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('aWear', new THREE.BufferAttribute(worn, 1));
  return g;
}

const hung = (back: Back, ...parts: THREE.Object3D[]): THREE.Group => {
  const group = new THREE.Group();
  group.applyMatrix4(back.matrix);
  return group.add(...parts);
};

const brass = (kit: Kit): THREE.Material => kit.own(stuffMaterial('metal', 0xc49a52, { roughness: 0.32 }));
const steel = (kit: Kit, colour = 0xb4b9bd): THREE.Material => kit.own(stuffMaterial('metal', colour, { roughness: 0.34, grain: 0.5 }));

// ---------------------------------------------------------------------------------------------
// Packs on two straps.
// ---------------------------------------------------------------------------------------------

/** A canvas rucksack the forest has started on. */
const vine: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const out = back.swell(0.2, 0.22) + 0.01;
  const canvas = tone(dyed(0x7d7a4c, 0.8, 0.9));
  const straps = shoulderStraps(trunk, { tint: tone(0x5b3c22) });
  const DEEP = 0.12;
  const at = (a: number, h: number, swell = 0): THREE.Vector3 => {
    // A sack: square at the back, round in front, drawn in at the neck, and sagging.
    const [s, k] = [Math.sin(a), Math.cos(a)];
    const belly = (1 - Math.abs(h * 1.72 - 0.86) ** 3.4) ** 0.42 * (1.02 - 0.12 * h);
    const r = (Math.abs(s) ** 3 + Math.abs(k) ** 3) ** (-1 / 3);
    const fold = 1 + 0.018 * Math.sin(a * 9 + h * 7) * (0.4 + h) + 0.02 * Math.sin(a * 4 - h * 9);
    return v3(s * r * (0.098 * belly * fold + swell), lerp(-0.13, 0.115, h) - 0.01 * (1 - k), out + DEEP * 0.5 + k * r * ((DEEP * 0.5 - (k < 0 ? 0 : 0.004)) * belly * fold + swell));
  };
  const parts: THREE.BufferGeometry[] = [];
  parts.push(cloth(24, 11, (u, v) => (v < 0.04 ? v3(0, -0.13, out + DEEP / 2) : at(u * TURN, (v - 0.04) / 0.96)), { closed: true, tint: (u, v) => canvas.map((n) => n * (0.72 + 0.34 * v + 0.05 * Math.sin(u * 50))) as unknown as Tint, wear: (_, v) => 0.5 * (1 - smoothstep(v, 0.05, 0.3)) }));
  // Its lid, buckled down over the front.
  const lid = (u: number, v: number): THREE.Vector3 => {
    const x = (u * 2 - 1) * 0.098;
    const corner = 1 - 0.16 * Math.abs(u * 2 - 1) ** 4;
    const t = v * corner;
    if (t < 0.55) return v3(x * (0.86 + 0.16 * t), 0.118 + 0.014 * Math.sin((t / 0.55) * Math.PI * 0.6) - 0.16 * x * x * 10 * 0.1, lerp(out + 0.004, out + DEEP + 0.004, t / 0.55));
    return v3(x * 0.98, 0.127 - (t - 0.55) * 0.21, out + DEEP + 0.005 + 0.014 * Math.sin(((t - 0.55) / 0.45) * 1.6) - x * x * 1.2);
  };
  parts.push(cloth(10, 10, (u, v) => lid(1 - u, v), { tint: () => tone(0x55391f), wear: (u, v) => 0.4 * Math.max(Math.abs(u * 2 - 1) ** 8, v ** 10) }));
  const hem = Array.from({ length: 24 }, (_, i): Lie => ({ p: lid(i / 23, 0.955), n: v3(0, 0.1, 1) }));
  parts.push(stitches(hem, { length: 0.007, gap: 0.005, tint: tone(0xd8c79a) }));
  for (const x of [-0.045, 0.045]) {
    const u = x / 0.196 + 0.5;
    const line = [0.5, 0.62, 0.74, 0.86, 0.97].map((v): Lie => ({ p: lid(u, v), n: v < 0.6 ? v3(0, 0.8, 0.6) : v3(0, 0.1, 1) }));
    line.push({ p: v3(x, 0.0, out + DEEP + 0.007), n: v3(0, 0, 1) });
    parts.push(strap(line, 0.017, 0.004, { plain: true, tint: () => tone(0x8a5c31) }));
  }
  // The vine: two stems wound round it, and leaves where they have found the light.
  const stems = [0, 1].map((k) => thread(Array.from({ length: 15 }, (_, i) => {
    const t = i / 14;
    return at(k * 2.4 + t * TURN * (k ? 1.25 : -1.5), 0.08 + t * (k ? 0.74 : 0.84) + 0.05 * Math.sin(t * 17), 0.005);
  }), 40));
  const bark = tone(dyed(shade(c.main, -0.1), 0.45, 0.8));
  for (const [k, line] of stems.entries()) parts.push(cord(line, 0.0042 - k * 0.0008, { sides: 5, tint: () => bark }));
  stems.forEach((line, k) => {
    for (let i = 3; i < line.length - 1; i += 3) {
      const p = line[i]!;
      const n = v3(p.x, 0.35 * Math.sin(i * 2.3), (p.z - out - DEEP / 2) * 1.2).normalize();
      // None between the sack and the back.
      if (n.z < 0.05) continue;
      const along = line[i + 1]!.clone().sub(line[i - 1]!).applyAxisAngle(n, (i % 8 ? 1 : -1) * 1.05).normalize();
      const size = 0.032 + 0.016 * Math.abs(Math.sin(i * 1.7 + k));
      parts.push(leaf(p, along, n, size, tone(dyed(shade(c.main, 0.06 * Math.sin(i * 3.1)), 0.75, 0.9))));
    }
  });
  const soft = kit.cling([...straps.parts, pad(back, 0.2, 0.25, out, { tint: () => tone(0x4b4630) }).applyMatrix4(back.matrix)], stuffMaterial('canvas', 0xffffff), trunk.body);
  return {
    parts: [hung(back, kit.sew(parts, stuffMaterial('canvas', 0xffffff, { side: THREE.DoubleSide }))), soft, kit.cling(straps.metal, brass(kit), trunk.body)],
    hair: flattenBy([soft.geometry]),
  };
};

/** One leaf: folded along its rib, drooping at the tip. */
function leaf(root: THREE.Vector3, along: THREE.Vector3, up: THREE.Vector3, size: number, tint: Tint): THREE.BufferGeometry {
  const across = along.clone().cross(up).normalize();
  const n = across.clone().cross(along).normalize();
  return cloth(2, 5, (u, v) => {
    const half = Math.sin(Math.PI * Math.min(1, v * 0.94 + 0.04)) ** 0.8 * (1 - v * 0.35) * 0.42;
    const x = (u * 2 - 1) * half;
    return root.clone().addScaledVector(along, v * size).addScaledVector(across, x * size).addScaledVector(n, (Math.abs(x) * 0.5 + 0.16 * Math.sin(v * 2.4) - 0.26 * v * v + 0.06) * size);
  }, { tint: (u, v) => tint.map((t) => t * (0.78 + 0.3 * Math.abs(u * 2 - 1) + 0.12 * v)) as unknown as Tint });
}

/** Two painted tanks, a frame, and a flame that flares in the air. */
const jet: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const out = back.swell(0.2, 0.26) + 0.012;
  const [R, Z] = [0.052, out + 0.014 + 0.052];
  const paintwork: THREE.BufferGeometry[] = [];
  const bare: THREE.BufferGeometry[] = [];
  const main = tone(dyed(c.main, 0.62, 0.68));
  const cream = tone(0xe9e2cf);
  for (const side of [-1, 1]) {
    const x = side * 0.062;
    const profile = [[0.012, 0.176], [0.034, 0.167], [R, 0.13], [R, 0.075], [R, 0.07], [R, 0.035], [R, 0.03], [R, -0.12], [0.036, -0.15]] as const;
    const tank = lathe(profile.toReversed(), 18).translate(x, 0, Z);
    paintwork.push(paint(tank, (p) => (p.y > 0.032 && p.y < 0.073 ? cream : main), (p) => (p.y > 0.12 || p.y < -0.12 ? 0.42 : 0.16) + 0.14 * Math.sin(p.x * 90 + p.y * 60)));
    // The nose, the throat and the bell of each.
    bare.push(lathe([[0.0145, 0.168], [0.0145, 0.186], [0.0001, 0.199]], 12).translate(x, 0, Z));
    bare.push(lathe([[0.028, -0.232], [0.04, -0.228], [0.043, -0.222], [0.035, -0.19], [0.024, -0.166], [0.026, -0.15], [0.04, -0.142]], 14).translate(x, 0, Z));
    bare.push(lathe([[0.0001, -0.17], [0.024, -0.172], [0.037, -0.222], [0.041, -0.2225]].toReversed() as [number, number][], 16).translate(x, 0, Z));
    for (const y of [0.1, -0.075]) bare.push(lathe([[R + 0.0005, y - 0.008], [R + 0.003, y - 0.006], [R + 0.003, y + 0.006], [R + 0.0005, y + 0.008]], 14).translate(x, 0, Z));
  }
  // A frame between them with two pressure gauges, and pipes from each tank to its bell.
  paintwork.push(paint(slab(rounded(0.066, 0.17, 0.014), 0.05).translate(0, 0.01, out + 0.01), () => tone(dyed(c.accent, 0.6, 0.8)), (p) => 0.2 + 0.2 * Math.sin(p.y * 70)));
  for (const y of [0.055, 0.005]) {
    bare.push(new THREE.CylinderGeometry(0.0185, 0.02, 0.012, 12).rotateX(Math.PI / 2).translate(0, y, out + 0.062));
    paintwork.push(dye(new THREE.CircleGeometry(0.0155, 18).translate(0, y, out + 0.0686), cream), dye(new THREE.BoxGeometry(0.002, 0.013, 0.001).rotateZ(y * 14 - 1).translate(-0.002, y + 0.003, out + 0.0692), tone(0xb3261e)));
  }
  for (const side of [-1, 1]) bare.push(cord(thread([v3(side * 0.012, -0.05, out + 0.058), v3(side * 0.014, -0.1, out + 0.082), v3(side * 0.03, -0.14, out + 0.09), v3(side * 0.045, -0.165, out + 0.075)], 12), 0.0048, { sides: 6 }));
  const straps = shoulderStraps(trunk, { tint: tone(0x3c2618) });
  const soft = kit.cling([...straps.parts, pad(back, 0.19, 0.27, out + 0.012, { tint: () => tone(0x46301f) }).applyMatrix4(back.matrix)], stuffMaterial('leather', 0xffffff), trunk.body);

  const { flames, light } = fire(kit, [-0.062, 0.062].map((x) => v3(x, -0.205, Z)), 0.034);
  return {
    parts: [
      hung(back, kit.sew(paintwork, stuffMaterial('metal', 0xffffff, { metalness: 0.15, roughness: 0.34, worn: 0x8d9296, grain: 0.4 })), kit.sew(bare, steel(kit)), flames),
      soft,
      kit.cling(straps.metal, brass(kit), trunk.body),
    ],
    hair: flattenBy([soft.geometry]),
    animate: ({ time, grounded }) => light(time, grounded ? 0.4 : 1.2),
  };
};

/** Burning gas from a nozzle: bright at the throat, blue at its edge, and gone at its tip. Light only. */
function fire(kit: Kit, from: readonly THREE.Vector3[], wide: number): { flames: THREE.Group; light: (time: number, long: number) => void } {
  const g = kit.geo(new THREE.BufferGeometry());
  const [position, color, index]: number[][] = [[], [], []] as unknown as number[][];
  const glow = new THREE.Color();
  // Three skins, one inside another, added together: thickest in the middle, as a flame is.
  for (const [k, [r, long, hue]] of ([[1, 1, 0x1a2f8a], [0.72, 0.8, 0xc2470d], [0.4, 0.5, 0xffc36b]] as const).entries()) {
    const [U, V] = [9, 5];
    const start = position!.length / 3;
    for (let i = 0; i <= U; i++) {
      for (let j = 0; j <= V; j++) {
        const t = j / V;
        const across = r * wide * (0.75 + 0.6 * t) * (1 - t) ** 0.75;
        position!.push(Math.sin((i / U) * TURN) * across, -t * long * 0.17, Math.cos((i / U) * TURN) * across);
        glow.set(hue).multiplyScalar((1 - t) ** 1.4 * (k === 2 ? 1 : 0.75));
        color!.push(glow.r, glow.g, glow.b);
        if (i < U && j < V) index!.push(start + i * (V + 1) + j, start + (i + 1) * (V + 1) + j, start + i * (V + 1) + j + 1, start + i * (V + 1) + j + 1, start + (i + 1) * (V + 1) + j, start + (i + 1) * (V + 1) + j + 1);
      }
    }
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(position!, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color!, 3));
  g.setIndex(index!);
  const gas = kit.basic({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const flames = new THREE.Group();
  for (const p of from) {
    const mesh = new THREE.Mesh(g, gas);
    mesh.position.copy(p);
    flames.add(mesh);
  }
  return {
    flames,
    light: (time, long) => {
      flames.children.forEach((f, i) => {
        const flicker = 0.86 + 0.1 * Math.sin(time * 47 + i * 2.1) + 0.07 * Math.sin(time * 83 + i);
        f.scale.set(0.94 + 0.08 * Math.sin(time * 61 + i), long * flicker, 1);
      });
    },
  };
}

/** Blankets rolled in oiled canvas, two leather straps, and a billy hung underneath. */
const swag: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const [R, Y] = [0.078, 0.05];
  const out = back.swell(0.3, 0.1, Y) + 0.008;
  const Z = out + R;
  const straps = [-0.115, 0.115];
  const pinch = (x: number): number => straps.reduce((most, s) => Math.max(most, Math.exp(-(((x - s) / 0.026) ** 2))), 0);
  const roll = (x: number, a: number): number => R * (1 - 0.13 * pinch(x) + 0.022 * Math.sin(x * 37 + a * 3) + 0.014 * Math.sin(a * 7 - x * 23)) * (1 - 0.06 * smoothstep(Math.abs(x), 0.2, 0.235));
  const L = 0.225;
  const canvas = tone(dyed(c.main, 0.9, 0.85));
  const cloths = [
    cloth(20, 14, (u, v) => {
      const [a, x] = [u * TURN, (v * 2 - 1) * L];
      const r = roll(x, a);
      return v3(x, Y + Math.sin(a) * r, Z + Math.cos(a) * r);
    }, { closed: true, tint: (u, v) => canvas.map((t) => t * (0.86 + 0.14 * Math.sin(u * TURN) - 0.25 * pinch((v * 2 - 1) * L))) as unknown as Tint, wear: (u, v) => 0.4 * Math.abs(v * 2 - 1) ** 14 + 0.16 * Math.sin(u * 30 + v * 40) }),
    // The loose edge of the canvas, along the outside of the roll.
    cloth(18, 3, (u, v) => {
      const [x, a] = [(u * 2 - 1) * (L - 0.004), 0.62 - v * 0.55];
      const r = roll(x, a) + 0.0045 * (1 - v * 0.6);
      return v3(x, Y + Math.sin(a) * r, Z + Math.cos(a) * r);
    }, { tint: () => canvas.map((t) => t * 1.08) as unknown as Tint, flip: true }),
  ];
  cloths.push(stitches(Array.from({ length: 24 }, (_, i): Lie => {
    const x = ((i / 23) * 2 - 1) * (L - 0.01);
    const r = roll(x, 0.55) + 0.0052;
    return { p: v3(x, Y + Math.sin(0.55) * r, Z + Math.cos(0.55) * r), n: v3(0, Math.sin(0.55), Math.cos(0.55)) };
  }), { length: 0.008, gap: 0.006, tint: tone(0xd9cfae) }));
  // The ends: wool and canvas wound round one another.
  for (const side of [-1, 1]) {
    const turns = 3.6;
    const spiral = Array.from({ length: 40 }, (_, i) => {
      const t = i / 39;
      const [a, r] = [t * turns * TURN * side, lerp(0.006, R * 0.88, t)];
      return v3(side * (L - 0.006 + 0.004 * Math.sin(t * 40)), Y + Math.sin(a) * r, Z + Math.cos(a) * r);
    });
    cloths.push(cord(spiral, 0.0098, { sides: 4, tint: (u) => (Math.sin(u * 60) > 0.4 ? tone(0x8a3b2a) : tone(0xb7a680)) }));
  }
  const leathers: THREE.BufferGeometry[] = [];
  const metal: THREE.BufferGeometry[] = [];
  for (const x of straps) {
    const ring = Array.from({ length: 28 }, (_, i): Lie => {
      const a = (i / 28) * TURN;
      const r = roll(x, a) + 0.001;
      return { p: v3(x, Y + Math.sin(a) * r, Z + Math.cos(a) * r), n: v3(0, Math.sin(a), Math.cos(a)) };
    });
    leathers.push(strap(ring, 0.022, 0.004, { closed: true, plain: true, wear: (_, v) => (v === 0 || v === 1 ? 0.4 : 0) }));
    metal.push(...buckle(ring[1]!, ring[2]!, 0.027, 0.004));
  }
  const harness = shoulderStraps(trunk, { tint: 1, high: true });
  const soft = kit.cling([...harness.parts, pad(back, 0.26, 0.09, out + 0.014, { at: Y, round: 5 }).applyMatrix4(back.matrix)], stuffMaterial('leather', dyed(c.accent, 0.9, 0.9), { worn: 0xa97c4a }), trunk.body);

  // The billy: soot below, bare tin above, and a wire to hang it by.
  const billy = new THREE.Group();
  billy.position.set(0.1, Y - R * 0.8, Math.max(Z - 0.03, back.skin(0.1, Y - R * 0.8 - 0.05) + 0.05));
  const tin = paint(lathe([[0.0001, -0.105], [0.038, -0.105], [0.042, -0.1], [0.0425, -0.034], [0.0445, -0.031], [0.0425, -0.029], [0.0405, -0.033], [0.0405, -0.09], [0.0001, -0.092]], 20), () => 1, (p) => 0.75 - smoothstep(p.y, -0.105, -0.05) * 0.7);
  billy.add(kit.sew([tin, cord(Array.from({ length: 13 }, (_, i) => v3(Math.cos((i / 12) * Math.PI) * 0.043, -0.035 + Math.sin((i / 12) * Math.PI) * 0.036, 0)), 0.0015)], stuffMaterial('metal', 0x9a9d9f, { worn: 0x15130f, side: THREE.DoubleSide })));
  return {
    parts: [hung(back, kit.sew(cloths, stuffMaterial('canvas', 0xffffff, { side: THREE.DoubleSide })), kit.sew(leathers, soft.material as THREE.Material), kit.sew(metal, brass(kit)), billy), soft, kit.cling(harness.metal, kit.materials.at(-1)!, trunk.body)],
    hair: flattenBy([soft.geometry]),
    animate: ({ time, speed }) => billy.rotation.set(Math.min(0.5, speed * 0.05), 0, Math.sin(time * 6) * Math.min(0.35, 0.03 + speed * 0.04)),
  };
};

/** A short board in a canvas sling, nose up, three fins and a stripe down its deck. */
const surfboard: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const LENGTH = 0.92;
  const tilt = 0.2;
  const turn = new THREE.Matrix4().makeRotationZ(-tilt);
  const outline = (t: number): number => 0.118 * Math.max(0, Math.sin(Math.PI * Math.min(1, 0.06 + t * 0.9) ** 1.15)) ** 0.62 * (1 - 0.15 * t);
  // Its belly to the back it is carried on, its deck and the wax on it outward.
  const out = back.swell(0.2, 0.3, 0.02) + 0.014;
  const Z = out + 0.02;
  const [deck, stripe, rail] = [tone(c.main), tone(c.accent), tone(shade(c.accent, -0.12))];
  const surface = (a: number, t: number, off = 0): THREE.Vector3 => {
    const wide = outline(t);
    const thick = 0.02 * Math.min(1, Math.sin(Math.PI * clamp(t, 0.03, 0.97)) * 2.2);
    return v3(Math.sin(a) * (wide + off), (t - 0.5) * LENGTH, Z + Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.8 * (thick + off) + 0.05 * t ** 4 + 0.012 * (1 - t) ** 4);
  };
  // Two rows a hair apart at each edge of a stripe, so that it has one.
  const BANDS = [0.66, 0.715, 0.745, 0.8];
  const rows = [...Array.from({ length: 19 }, (_, i) => i / 18).filter((t) => BANDS.every((b) => Math.abs(t - b) > 0.012)), ...BANDS.flatMap((b) => [b - 0.0015, b + 0.0015])].toSorted((a, b) => a - b);
  const row = (v: number): number => rows[Math.round(v * (rows.length - 1))]!;
  const board = cloth(20, rows.length - 1, (u, v) => surface(u * TURN, row(v)), {
    closed: true,
    tint: (u, down, p) => {
      const v = row(down);
      const front = Math.cos(u * TURN) > 0;
      if (Math.abs(Math.sin(u * TURN)) > 0.965) return rail;
      if (Math.abs(p.x) < 0.0055) return tone(0x8a5b2e);
      if (front && v > 0.12 && v < 0.6) return tone(c.main, 0.93);
      return (v > 0.66 && v < 0.715) || (v > 0.745 && v < 0.8) ? stripe : deck;
    },
  });
  const fin = (x: number, y: number, cant: number): THREE.BufferGeometry => slab(new THREE.Shape([v2(0, 0), v2(0.06, 0), v2(0.052, 0.022), v2(0.026, 0.052), v2(-0.006, 0.07), v2(0.004, 0.038)]), 0.0055, 0.002, 2).translate(0, 0, -0.0027).rotateY(Math.PI / 2).rotateX(-Math.PI / 2).rotateY(cant).translate(x, y, Z - 0.005);
  const parts = [board, ...[[0, -0.42, 0], [-0.055, -0.35, 0.12], [0.055, -0.35, -0.12]].map(([x, y, k]) => dye(fin(x!, y!, k!), tone(0x17191c)))];
  // Wax, in rings, where feet go.
  const gloss = kit.own(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide }));
  const slings: THREE.BufferGeometry[] = [];
  const rings: Lie[][] = [];
  for (const y of [-0.12, 0.1]) {
    const t = y / LENGTH + 0.5;
    const ring = Array.from({ length: 32 }, (_, i): Lie => {
      const a = (i / 32) * TURN;
      const [p, q] = [surface(a, t, 0.001), surface(a, t, 0.02)];
      return { p, n: q.sub(p).normalize() };
    });
    rings.push(ring);
    slings.push(strap(ring, 0.034, 0.003, { closed: true, plain: true }));
    slings.push(...[-1, 1].map((s) => stitches(beside([...ring.slice(26), ...ring.slice(0, 7)], s * 0.012, 0.0034), { length: 0.007, gap: 0.005, tint: 2.4 })));
  }
  const harness = shoulderStraps(trunk, { thread: 2.4 });
  const colour = dyed(shade(c.accent, -0.12), 0.6, 0.8);
  const soft = kit.cling([...harness.parts, pad(back, 0.17, 0.28, out + 0.004).applyMatrix4(back.matrix)], stuffMaterial('canvas', colour), trunk.body);
  const slung = kit.sew(parts, gloss);
  const sling = kit.sew(slings, soft.material as THREE.Material);
  for (const m of [slung, sling]) m.applyMatrix4(turn);
  const metal = steel(kit);
  const clips = kit.sew(rings.flatMap((ring) => buckle(ring[2]!, ring[3]!, 0.04, 0.003)), metal);
  clips.applyMatrix4(turn);
  return { parts: [hung(back, slung, sling, clips), soft, kit.cling(harness.metal, metal, trunk.body)], hair: flattenBy([soft.geometry]) };
};

/** A white cloth-covered case, as those who walked on the moon wore, with hoses to the chest. */
const lifesupport: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const out = back.swell(0.24, 0.32) + 0.012;
  const DEEP = 0.105;
  const [W, H] = [0.13, 0.17];
  const white = tone(c.main);
  const face = (x: number, y: number): number => out + DEEP + 0.012 * (1 - (x / W) ** 4) * (1 - (y / H) ** 4);
  // A quilted cover over a hard case: rounded edges, and drawn in along its seams.
  const shell = cloth(28, 11, (u, v) => {
    const a = -u * TURN;
    const [cx, sy] = [Math.cos(a), Math.sin(a)];
    const r = (Math.abs(cx) ** 6 + Math.abs(sy) ** 6) ** (-1 / 6);
    const [k, z] = ([[0.96, out], [1, out + 0.012], [1, out + 0.045], [1, out + DEEP - 0.03], [0.985, out + DEEP - 0.012], [0.945, out + DEEP - 0.002], [0.88, 0], [0.7, 0], [0.5, 0], [0.32, 0], [0.16, 0], [0.0001, 0]] as const)[Math.round(v * 11)]!;
    const [x, y] = [cx * r * k * W, sy * r * k * H];
    const seam = 0.0035 * (Math.exp(-(((y - 0.045) / 0.006) ** 2)) + Math.exp(-(((y + 0.075) / 0.006) ** 2)));
    return v3(x, y, (z || face(x, y)) - (z ? 0 : seam));
  }, { closed: true, flip: true, tint: (_, v) => white.map((t) => t * (v < 0.12 ? 0.78 : 1)) as unknown as Tint, wear: (u, v) => (v > 0.3 && v < 0.55 ? 0.24 : 0.05) + 0.08 * Math.sin(u * 60) });
  const soft: THREE.BufferGeometry[] = [shell];
  const line = (y: number, by: number): Lie[] => Array.from({ length: 20 }, (_, i) => {
    const x = ((i / 19) * 2 - 1) * W * 0.9;
    return { p: v3(x, y + by, face(x, y + by) + 0.0004), n: v3(0, 0, 1) };
  });
  for (const y of [0.045, -0.075]) for (const by of [0.009, -0.009]) soft.push(stitches(line(y, by), { length: 0.006, gap: 0.004, tint: tone(0x8d959c) }));
  const orange = tone(dyed(c.accent, 0.9, 0.9));
  soft.push(strap(line(-0.015, 0).map(({ p, n }) => ({ p: p.addScaledVector(n, 0.0005), n })), 0.02, 0.002, { tint: () => orange }));
  // A flap over the controls, and a patch.
  soft.push(paint(slab(rounded(0.15, 0.078, 0.012), 0.012, 0.004).translate(0, 0.106, face(0, 0.106) - 0.004), () => white.map((t) => t * 0.94) as unknown as Tint));
  soft.push(dye(slab(rounded(0.04, 0.026, 0.004), 0.003, 0.001).translate(-0.045, 0.108, face(0.045, 0.108) + 0.008), orange));
  const hard: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) hard.push(dye(new THREE.BoxGeometry(0.13, 0.006, 0.006).translate(0, -0.14 + i * 0.0105, face(0.05, -0.14 + i * 0.0105) - 0.0005), tone(0x3a3f44)));
  for (const x of [0.02, 0.045]) hard.push(dye(new THREE.CylinderGeometry(0.0095, 0.0105, 0.012, 16).rotateX(Math.PI / 2).translate(x, 0.108, face(x, 0.108) + 0.012), x > 0.03 ? orange : tone(0x9aa1a7)));
  // Hoses, ribbed, from the top of the case over each shoulder to a ring on the strap.
  const harness = shoulderStraps(trunk, { wide: 0.036, tint: tone(0xd6dadd) });
  for (const side of [1, -1]) {
    const chest = trunk.body.beneath(v3(side * 0.1, 1.2, 0.4), 0.022);
    const over = [[0.105, 1.35, 0.14], [0.135, 1.34, 0.26], [0.125, 1.27, 0.36]].map(([x, y, z]) => trunk.body.beneath(v3(x! * side, y!, z!), 0.024).p);
    const top = [v3(side * -0.07, H - 0.01, out + 0.055), v3(side * -0.075, H + 0.045, out + 0.045)].map((p) => p.applyMatrix4(back.matrix));
    const run = hose(trunk, [...top, ...over, chest.p], 30, 0.013);
    hard.push(cord(run, 0.0098, { sides: 5, tint: (u) => orange.map((t) => t * (Math.round(u * 30) % 2 ? 0.72 : 1.05)) as unknown as Tint }));
    const [end, was] = [run.at(-1)!, run.at(-4)!];
    hard.push(dye(new THREE.CylinderGeometry(0.0145, 0.016, 0.022, 16).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), was.clone().sub(end).normalize())).translate(end.x, end.y, end.z), tone(0x9aa1a7)));
    hard.push(dye(new THREE.CylinderGeometry(0.0145, 0.0165, 0.02, 16).translate(side * -0.07, H - 0.004, out + 0.055), tone(0x9aa1a7)));
  }
  const lamp = kit.mat(0x6dff9a, { flatShading: false, emissive: 0x39ff7a, emissiveIntensity: 1.2 });
  const light = kit.sew([new THREE.SphereGeometry(0.0055, 6, 4).translate(0.045, 0.125, face(0.045, 0.125) + 0.008)], lamp);
  const cover = stuffMaterial('canvas', 0xffffff, { worn: 0x9b9a94, grain: 0.6 });
  const straps = kit.cling([...harness.parts, pad(back, 0.23, 0.31, out + 0.004, { round: 6, tint: () => tone(0xb4b9bd) }).applyMatrix4(back.matrix)], cover, trunk.body);
  const metal = steel(kit);
  return {
    parts: [hung(back, kit.sew(soft, cover), kit.sew(hard, kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.15 }))), light), straps, kit.cling(harness.metal, metal, trunk.body)],
    hair: flattenBy([straps.geometry]),
    animate: ({ time }) => void (lamp.emissiveIntensity = 0.5 + 1.1 * (Math.sin(time * 3) > 0 ? 1 : 0)),
  };
};

/** A steel tank on a moulded plate, its valve and first stage, and a hose to the regulator on the chest. */
const scuba: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const out = back.swell(0.14, 0.3) + 0.012;
  const R = 0.066;
  const Z = out + 0.012 + R;
  const yellow = tone(dyed(c.main, 0.95, 0.95));
  const profile = [[0.0001, -0.2], [0.04, -0.197], [0.06, -0.182], [R, -0.16], [R, -0.12], [R, 0.07], [R, 0.078], [R, 0.12], [0.062, 0.145], [0.046, 0.166], [0.026, 0.178], [0.021, 0.182], [0.02, 0.196]] as const;
  const tank = [paint(lathe(profile, 28).translate(0, 0, Z), (p) => (p.y > 0.074 ? tone(0xdfe3e5) : yellow), (p) => 0.16 + 0.2 * Math.sin(p.y * 44 + p.x * 70) + (p.y > 0.13 ? 0.15 : 0))];
  const black: THREE.BufferGeometry[] = [lathe([[0.0001, -0.208], [0.062, -0.207], [0.0705, -0.2], [0.0705, -0.158], [0.067, -0.154]], 28).translate(0, 0, Z)];
  const metal: THREE.BufferGeometry[] = [];
  for (const y of [-0.07, 0.045]) {
    const ring = Array.from({ length: 30 }, (_, i): Lie => {
      const a = (i / 30) * TURN;
      return { p: v3(Math.sin(a) * (R + 0.0005), y, Z + Math.cos(a) * (R + 0.0005)), n: v3(Math.sin(a), 0, Math.cos(a)) };
    });
    black.push(strap(ring, 0.03, 0.0035, { closed: true, plain: true }));
    metal.push(slab(rounded(0.03, 0.036, 0.004), 0.007, 0.002).rotateY(0.55).translate(Math.sin(0.55) * (R + 0.003), y, Z + Math.cos(0.55) * (R + 0.003)));
  }
  // The valve: a post, a knob, a yoke round it and the round first stage behind.
  metal.push(new THREE.CylinderGeometry(0.0145, 0.0165, 0.045, 16).translate(0, 0.214, Z), new THREE.CylinderGeometry(0.009, 0.009, 0.06, 12).rotateZ(Math.PI / 2).translate(0.02, 0.222, Z));
  metal.push(lathe([[0.0001, -0.024], [0.019, -0.022], [0.021, -0.016], [0.021, 0.014], [0.014, 0.022], [0.0001, 0.024]], 18).rotateX(Math.PI / 2).translate(0, 0.226, Z - 0.034));
  black.push(lathe([[0.0001, -0.01], [0.015, -0.01], [0.0175, -0.006], [0.0175, 0.006], [0.015, 0.01], [0.0001, 0.01]], 9).rotateZ(Math.PI / 2).translate(0.056, 0.222, Z));
  const harness = shoulderStraps(trunk, { wide: 0.04, tint: 1 });
  const into = back.matrix.clone().invert();
  const mouth = trunk.body.beneath(v3(-0.1, 1.19, 0.4), 0.03);
  const top = [v3(0.02, 0.226, Z - 0.04), v3(0.075, 0.262, Z - 0.05)].map((p) => p.applyMatrix4(back.matrix));
  const over = [[-0.125, 1.35, 0.13], [-0.145, 1.33, 0.27], [-0.13, 1.26, 0.36]].map(([x, y, z]) => trunk.body.beneath(v3(x!, y!, z!), 0.022).p);
  black.push(cord(hose(trunk, [...top, ...over, mouth.p], 30, 0.01), 0.0062, { sides: 5 }));
  // The regulator, clipped to the strap over the heart.
  const face = new THREE.Matrix4().multiplyMatrices(into, new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), mouth.n)).setPosition(mouth.p));
  black.push(lathe([[0.03, -0.016], [0.033, -0.008], [0.033, 0.004], [0.028, 0.012], [0.02, 0.013]], 20).rotateX(Math.PI / 2).applyMatrix4(face));
  tank.push(paint(lathe([[0.021, 0.0125], [0.012, 0.0155], [0.0001, 0.0165]], 20).rotateX(Math.PI / 2).applyMatrix4(face), () => yellow));
  const plate = pad(back, 0.17, 0.3, out + 0.012, { tint: () => 1.25 });
  const soft = kit.cling([...harness.parts, plate.applyMatrix4(back.matrix)], stuffMaterial('canvas', dyed(shade(c.accent, 0.05), 0.5, 1)), trunk.body);
  const bright = steel(kit);
  return {
    parts: [
      hung(back, kit.sew(tank, stuffMaterial('metal', 0xffffff, { metalness: 0.1, roughness: 0.3, worn: 0x8d9296, grain: 0.4 })), kit.sew(black, kit.mat(0x202428, { flatShading: false, roughness: 0.62 })), kit.sew(metal, bright)),
      soft,
      kit.cling(harness.metal, bright, trunk.body),
    ],
    hair: flattenBy([soft.geometry]),
  };
};

// ---------------------------------------------------------------------------------------------
// Things on one strap.
// ---------------------------------------------------------------------------------------------

/** A returning boomerang under a strap: a bent wing, thin at its edges, painted in bands and dots. */
const boomerang: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const [SPAN, THICK] = [0.185, 0.0085];
  const spine = (t: number): THREE.Vector2 => {
    // A bent line, rounded at the elbow.
    const x = (t * 2 - 1) * SPAN;
    return v2(x, 0.085 - Math.hypot(x, 0.028) * 0.86);
  };
  const out = back.swell(0.3, 0.16, 0.03) + 0.008;
  const accent = tone(dyed(c.accent, 0.8, 0.95));
  const [red, black] = [tone(0x7c2a16), tone(0x1c1713)];
  const wood = tone(dyed(c.main, 0.75, 1));
  const wing = cloth(40, 13, (u, v) => {
    const p = spine(u);
    const ahead = spine(Math.min(1, u + 0.01)).sub(spine(Math.max(0, u - 0.01))).normalize();
    const end = Math.min(1, Math.min(u, 1 - u) / 0.05);
    const wide = 0.034 * Math.sqrt(end * (2 - end)) * (1 + 0.16 * Math.exp(-(((u - 0.5) / 0.12) ** 2)));
    const a = v * TURN;
    const [side, up] = [-Math.cos(a), Math.sin(a)];
    // Flat beneath, curved above, the thicker edge leading.
    const lift = up > 0 ? up * (1 - 0.35 * side) * THICK : up * THICK * 0.25;
    return v3(p.x - ahead.y * side * wide, p.y + ahead.x * side * wide + 0.02, out + THICK * 0.4 + lift);
  }, {
    tint: (u, v) => {
      const t = Math.abs(u * 2 - 1);
      const side = -Math.cos(v * TURN);
      if (t > 0.9) return black;
      if ((t > 0.62 && t < 0.655) || (t > 0.85 && t < 0.88)) return accent;
      if (t > 0.655 && t < 0.85) return Math.hypot((((t - 0.655) / 0.0488) % 1) - 0.5, ((side * 2 + 4) % 1) - 0.5) < 0.3 ? accent : red;
      return wood;
    },
    wear: (_, v) => 0.5 * Math.abs(Math.cos(v * TURN)) ** 12,
  });
  const belt = sash(trunk, { wide: 0.026, stitch: 2 });
  const holds = [-0.052, 0.052].map((x) => {
    const [t, line] = [x / (SPAN * 2) + 0.5, [] as Lie[]];
    const p = spine(t);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TURN;
      line.push({ p: v3(p.x - Math.sign(x) * Math.sin(a) * 0.022, p.y + 0.02 + Math.sin(a) * 0.036, out + THICK * 0.45 + Math.cos(a) * 0.0115), n: v3(0, Math.sin(a), Math.cos(a) * 1.4).normalize() });
    }
    return strap(line, 0.017, 0.003, { closed: true, plain: true });
  });
  const hide = stuffMaterial('leather', 0x5a3820, { worn: 0xa97c4a });
  const soft = kit.cling([...belt.parts, pad(back, 0.15, 0.1, out - 0.001, { at: 0.035 }).applyMatrix4(back.matrix)], hide, trunk.body);
  return { parts: [hung(back, kit.sew([wing], stuffMaterial('wood', 0xffffff, { worn: dyed(c.main, 0.6, 1.3), roughness: 0.5 })), kit.sew(holds, hide)), soft, kit.cling(belt.metal, brass(kit), trunk.body)], hair: flattenBy([soft.geometry]) };
};

/** A championship belt worn as a sash: leather all the way round, and the plates on the back. */
const belt: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const band = sash(trunk, { wide: 0.074, thick: 0.0045, stitch: tone(0xe5c98a, 3), buckled: false });
  const soft = kit.cling(band.parts, stuffMaterial('leather', dyed(c.main, 0.9, 1.1), { roughness: 0.42 }), trunk.body);
  const gold: THREE.BufferGeometry[] = [];
  const total = band.line.length;
  const seat = (i: number): THREE.Matrix4 => {
    const { p, n } = band.line[(i + total) % total]!;
    const ahead = band.line[(i + 1 + total) % total]!.p.clone().sub(band.line[(i - 1 + total) % total]!.p).normalize();
    // Along the belt, and its top towards the higher edge of it.
    const up = n.clone().cross(ahead).normalize();
    return new THREE.Matrix4().makeBasis(ahead, up, n).setPosition(p.clone().addScaledVector(n, 0.005));
  };
  const plate = (r: number, points: number): THREE.BufferGeometry[] => {
    // Dished a little, so that it sits on a round back.
    const dish = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
      const at = g.getAttribute('position');
      for (let i = 0; i < at.count; i++) at.setZ(i, at.getZ(i) - at.getX(i) ** 2 * 1.9 - at.getY(i) ** 2 * 1.3);
      return g;
    };
    const rays = cloth(points * 2, 4, (u, v) => {
      const a = -u * TURN;
      const ridge = Math.abs(((u * points) % 1) * 2 - 1);
      const [k, h] = ([[1, 0], [1, 0.004], [0.8, 0.007], [0.56, 0.005], [0.54, 0.0085]] as const)[Math.round(v * 4)]!;
      const at = r * k * (k > 0.7 ? 1 - 0.1 * ridge : 1);
      return v3(Math.cos(a) * at, Math.sin(a) * at, h + (k > 0.7 && k < 1 ? 0.0025 * (1 - ridge) : 0));
    }, { closed: true, flip: true, wear: (_, v) => (Math.round(v * 4) === 3 ? 0.42 : 0) });
    const middle = new THREE.CircleGeometry(r * 0.545, 26).translate(0, 0, 0.0083);
    const charge = slab(star(r * 0.46, r * 0.2), 0.0075, 0.0025, 1).translate(0, 0, 0.0075);
    const ring = cord(Array.from({ length: 24 }, (_, i) => v3(Math.cos((i / 24) * TURN) * r * 0.55, Math.sin((i / 24) * TURN) * r * 0.55, 0.009)), 0.0026, { closed: true });
    return [rays, middle, charge, ring].map(dish);
  };
  // Place 0 is in the middle of the back, near enough: found, because the line is not even.
  let mid = 0;
  band.line.forEach(({ n }, i) => n.z < band.line[mid]!.n.z && (mid = i));
  for (const [i, r, points] of [[mid, 0.075, 16], [mid - 7, 0.036, 10], [mid + 7, 0.036, 10], [mid + 27, 0.036, 10]] as const) for (const g of plate(r, points)) gold.push(g.applyMatrix4(seat(i)));
  const studs = band.line.filter((_, i) => i % 4 === 2 && Math.min(Math.abs(i - mid), total - Math.abs(i - mid)) > 9).flatMap(({ p, n }) => new THREE.SphereGeometry(0.0055, 6, 3).scale(1, 1, 0.6).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), n)).translate(p.x + n.x * 0.0065, p.y + n.y * 0.0065, p.z + n.z * 0.0065));
  // The plates bend round the flank with the leather they are riveted to.
  drape(trunk, band.line, gold);
  return { parts: [soft, kit.cling([...gold, ...studs], stuffMaterial('metal', c.accent, { roughness: 0.24, grain: 0.5, worn: 0x5a3a12 }), trunk.body)], hair: flattenBy([soft.geometry]) };
};

/** A heater shield on its strap: boards under painted hide, an iron rim, a star and its studs. */
const shield: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const [W, H] = [0.15, 0.19];
  const edge = (a: number, grow = 0): THREE.Vector2 => {
    // Flat across the top, straight down the sides, and drawn to a point.
    const [s, k] = [Math.sin(a), Math.cos(a)];
    const r = (Math.abs(s) ** 7 + Math.abs(k) ** 7) ** (-1 / 7);
    const [x, y] = [s * r, k * r];
    return v2(x * (W + grow) * (y < 0 ? (1 - (-y) ** 2.3 * 0.97) : 1), y * (H + grow) * (y < 0 ? 1.12 : 0.88 + 0.04 * (1 - x * x)));
  };
  // Bowed as the back is, less than the back is.
  const bow = (x: number): number => -x * x * 1.5;
  let out = -1;
  for (let i = 0; i <= 10; i++) for (let k = 0; k <= 8; k++) out = Math.max(out, back.skin((i / 5 - 1) * W, (k / 4 - 1) * H * 0.9) - bow((i / 5 - 1) * W));
  out += 0.009;
  const [red, dark] = [tone(dyed(c.main, 0.9, 1)), tone(0x18171b)];
  const field = cloth(36, 9, (u, v) => {
    const row = Math.round(v * 9);
    const p = edge(-u * TURN).multiplyScalar(row === 0 ? 1 : 1 - (row - 1) / 8 + 0.0001);
    return v3(p.x, p.y, out + bow(p.x) + (row === 0 ? 0 : 0.011));
  }, {
    closed: true,
    // Quartered.
    tint: (_, v, p) => (v < 0.05 ? tone(0x6b4a2a) : p.x > 0 === p.y > 0.02 ? red : dark),
    wear: (u, v) => 0.62 * smoothstep(1 - v, 0.8, 1) + 0.24 * Math.sin(u * 71 + v * 19) * Math.sin(v * 31 + u * 11),
  });
  // Backed with bare boards, seen from beside.
  const boards = cloth(36, 2, (u, v) => {
    const p = edge(-u * TURN).multiplyScalar(1 - v * 0.9999);
    return v3(p.x, p.y, out + bow(p.x));
  }, { closed: true, flip: true, tint: () => tone(0x5b3c22) });
  const rim = cord(thread(Array.from({ length: 60 }, (_, i) => {
    const p = edge((i / 60) * TURN, 0.002);
    return v3(p.x, p.y, out + bow(p.x) + 0.006);
  }), 46, true), 0.0078, { closed: true, sides: 5 });
  const lies = (p: THREE.Vector2, up: number): THREE.Vector3 => v3(p.x, p.y, out + bow(p.x) + up);
  const charge = slab(star(0.07, 0.031), 0.012, 0.0045, 1).translate(0, 0.02, 0);
  const at = charge.getAttribute('position');
  for (let i = 0; i < at.count; i++) at.setZ(i, at.getZ(i) + out + 0.0105 + bow(at.getX(i)));
  const iron = [rim, charge];
  for (let i = 0; i < 16; i++) {
    const p = lies(edge(((i + 0.5) / 16) * TURN).multiplyScalar(0.9), 0.0118);
    iron.push(new THREE.SphereGeometry(0.0058, 6, 3).scale(1, 1, 0.55).translate(p.x, p.y, p.z));
  }
  const strapped = sash(trunk, { stitch: 2 });
  const soft = kit.cling([...strapped.parts, pad(back, 0.15, 0.17, out).applyMatrix4(back.matrix)], stuffMaterial('leather', 0x4c301c, { worn: 0x9a6f42 }), trunk.body);
  const gold = stuffMaterial('metal', c.accent, { roughness: 0.33 });
  return { parts: [hung(back, kit.sew([field, boards], stuffMaterial('leather', 0xffffff, { worn: 0x7a5936, roughness: 0.5 })), kit.sew(iron, gold)), soft, kit.cling(strapped.metal, gold, trunk.body)], hair: flattenBy([soft.geometry]) };
};

/** A miner's pick through two leather loops, and the opal it found in a string net. */
const pickaxe: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const out = back.swell(0.24, 0.3) + 0.012;
  const lean = new THREE.Matrix4().makeRotationZ(0.62).setPosition(0, 0.02, out + 0.016);
  const oval = (y: number): number => 0.0135 + 0.0035 * smoothstep(-y, 0.1, 0.3) + 0.004 * smoothstep(y, 0.14, 0.25);
  const handle = cloth(10, 14, (u, v) => {
    const y = lerp(-0.33, 0.25, v);
    const r = oval(y) * (v === 0 ? 0.6 : 1);
    return v3(Math.sin(u * TURN) * r * 1.3, y, Math.cos(u * TURN) * r + 0.006 * Math.sin(y * 9));
  }, { closed: true, wear: (_, v) => 0.5 * (1 - smoothstep(v, 0, 0.08)) + 0.3 * smoothstep(v, 0.86, 0.95), tint: (u, v) => 0.92 + 0.1 * Math.sin(u * 9 + v * 40) }).applyMatrix4(lean);
  const curve = new THREE.QuadraticBezierCurve3(v3(-0.2, 0.165, 0), v3(0, 0.3, 0), v3(0.2, 0.165, 0));
  const head = cloth(8, 26, (u, v) => {
    // Forged: eight sides, thick round the eye, to a point at one end and an edge at the other.
    const t = v;
    const p = curve.getPoint(t);
    const ahead = curve.getTangent(t);
    const side = v3(-ahead.y, ahead.x, 0);
    const mid = Math.max(0, 1 - Math.abs(t - 0.5) * 2);
    const thick = 0.0035 + 0.019 * mid ** 0.7;
    const wide = t > 0.5 ? lerp(thick, 0.024, smoothstep(t, 0.62, 1)) : thick;
    const flat = t > 0.5 ? lerp(thick, 0.0025, smoothstep(t, 0.6, 1)) : thick;
    const a = u * TURN + Math.PI / 8;
    return p.addScaledVector(side, Math.cos(a) * flat * 1.08).add(v3(0, 0, Math.sin(a) * wide * 1.08));
  }, { closed: true, wear: (u, v) => 0.6 - 0.75 * Math.abs(v - 0.5) * 2 + 0.16 * Math.sin(u * 30 + v * 25) });
  const cap = (t: number, s: number): THREE.BufferGeometry => new THREE.SphereGeometry(0.0037, 6, 4).translate(...(curve.getPoint(t).add(v3(0, 0, s)).toArray() as [number, number, number]));
  const iron = [head, cap(0, 0), new THREE.CylinderGeometry(0.0215, 0.0195, 0.034, 14).scale(1.2, 1, 1).translate(0, 0.232, 0.004)].map((g) => g.applyMatrix4(lean));
  // The stone: brown rock broken open on a vein of colour.
  const Y = -0.07;
  const at = v3(-0.045, Y, out + 0.05);
  const lump = (n: THREE.Vector3): number => 0.052 * (1 + 0.1 * Math.sin(n.x * 5 + n.y * 3) * Math.cos(n.z * 4) + 0.06 * Math.sin(n.y * 11 + n.x * 7));
  const rock = new THREE.IcosahedronGeometry(1, 4);
  const found = v3(-0.3, 0.25, 1).normalize();
  const hue = new THREE.Color();
  paintedStone(rock, (n) => {
    const open = n.dot(found);
    const r = lump(n) * (open > 0.62 ? 0.62 / open + 0.02 : 1);
    if (open < 0.66) return { r, tint: tone(open < 0.72 && open > 0.6 ? 0x3d2817 : 0x7a563a, 0.85 + 0.25 * Math.sin(n.x * 21 + n.y * 17)) };
    // Fire: patches that change hue across the face of it.
    hue.setHSL((0.5 + 0.3 * Math.sin(n.x * 9 + n.y * 14) + 0.12 * Math.sin(n.y * 31 - n.x * 23) + 1) % 1, 0.85, 0.5).lerp(new THREE.Color(c.accent), 0.25);
    return { r: r + 0.0015, tint: [hue.r, hue.g, hue.b] };
  });
  rock.scale(1.05, 0.95, 0.8).translate(at.x, at.y, at.z);
  const fire = kit.own(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.24, clearcoat: 0.8, clearcoatRoughness: 0.1, emissive: new THREE.Color(c.accent), emissiveIntensity: 0.05 }));
  const strings = [0, 1, 2].map((k) => {
    const axis = [v3(0, 1, 0), v3(0.87, 0.5, 0), v3(-0.87, 0.5, 0)][k]!;
    const first = v3(0, 0, 1).cross(axis).normalize();
    const other = axis.clone().cross(first);
    return cord(Array.from({ length: 22 }, (_, i) => {
      const n = first.clone().multiplyScalar(Math.cos((i / 22) * TURN)).addScaledVector(other, Math.sin((i / 22) * TURN));
      return n.multiplyScalar(lump(n) + 0.002).multiply(v3(1.05, 0.95, 0.8)).add(at);
    }), 0.0017, { closed: true, tint: () => 3.2 });
  });
  const loops = [-0.12, 0.09].map((y) => strap(Array.from({ length: 18 }, (_, i): Lie => {
    const a = (i / 18) * TURN;
    return { p: v3(Math.sin(a) * (oval(y) * 1.3 + 0.001), y, Math.cos(a) * (oval(y) + 0.001) + 0.006 * Math.sin(y * 9)).applyMatrix4(lean), n: v3(Math.sin(a), 0, Math.cos(a)).transformDirection(lean) };
  }), 0.026, 0.0035, { closed: true }));
  const tie = cord(thread([at.clone().add(v3(0, 0.05, 0)), v3(-0.045, 0.0, out + 0.036), v3(-0.052, 0.045, out + 0.016)], 8), 0.0018, { tint: () => 3.2 });
  const band = sash(trunk, { stitch: 2 });
  const hide = stuffMaterial('leather', 0x5a3820, { worn: 0xa97c4a });
  const soft = kit.cling([...band.parts, pad(back, 0.15, 0.22, out).applyMatrix4(back.matrix)], hide, trunk.body);
  const metal = steel(kit, 0x9aa0a5);
  return {
    parts: [
      hung(back, kit.sew([handle], stuffMaterial('wood', dyed(c.main, 0.8, 1.2), { worn: 0x3b2a1b })), kit.sew(iron, metal), kit.sew([rock], fire), kit.sew([...loops, ...strings, tie], hide)),
      soft,
      kit.cling(band.metal, metal, trunk.body),
    ],
    hair: flattenBy([soft.geometry]),
    animate: ({ time }) => void (fire.emissiveIntensity = 0.05 + 0.03 * Math.sin(time * 1.8)),
  };
};

function paintedStone(g: THREE.BufferGeometry, of: (n: THREE.Vector3) => { r: number; tint: Tint }): void {
  const at = g.getAttribute('position');
  const color: number[] = [];
  const n = v3(0, 0, 0);
  for (let i = 0; i < at.count; i++) {
    n.fromBufferAttribute(at, i).normalize();
    const { r, tint } = of(n);
    at.setXYZ(i, n.x * r, n.y * r, n.z * r);
    color.push(...tint);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.computeVertexNormals();
}

/** An electric guitar slung across the back by its own strap. */
const guitar: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const out = back.swell(0.26, 0.28) + 0.01;
  const hang = new THREE.Matrix4().makeRotationZ(-0.62).setPosition(-0.03, -0.055, out);
  const outline = new THREE.Shape();
  outline.moveTo(0.028, 0.075);
  outline.bezierCurveTo(0.03, 0.12, 0.052, 0.16, 0.088, 0.15);
  outline.bezierCurveTo(0.1, 0.12, 0.075, 0.07, 0.092, 0.03);
  outline.bezierCurveTo(0.105, -0.01, 0.14, -0.05, 0.12, -0.12);
  outline.bezierCurveTo(0.1, -0.185, -0.1, -0.185, -0.12, -0.12);
  outline.bezierCurveTo(-0.14, -0.05, -0.105, 0, -0.092, 0.04);
  outline.bezierCurveTo(-0.08, 0.09, -0.12, 0.14, -0.105, 0.175);
  outline.bezierCurveTo(-0.07, 0.185, -0.035, 0.13, -0.028, 0.075);
  outline.closePath();
  const [burst, edge] = [tone(dyed(c.main, 1, 1)), tone(dyed(shade(c.main, -0.3), 1, 0.5))];
  // A sunburst: near black at the rim of the body, its own colour in the middle.
  const body = paint(slab(outline, 0.036, 0.008, 7), (p) => {
    const k = smoothstep(Math.hypot(p.x * 1.05, p.y + 0.03), 0.075, 0.135) * (p.z > 0.02 ? 1 : 0.9);
    return burst.map((t, i) => lerp(t, edge[i]!, k)) as unknown as Tint;
  });
  const guard = new THREE.Shape();
  guard.moveTo(-0.028, 0.07);
  guard.bezierCurveTo(-0.07, 0.09, -0.085, 0.03, -0.07, -0.01);
  guard.bezierCurveTo(-0.08, -0.08, -0.03, -0.1, 0.06, -0.12);
  guard.bezierCurveTo(0.1, -0.09, 0.08, -0.03, 0.062, 0.02);
  guard.bezierCurveTo(0.06, 0.05, 0.04, 0.07, 0.028, 0.07);
  guard.closePath();
  const cream = tone(dyed(c.accent, 0.8, 0.95));
  const plastic: THREE.BufferGeometry[] = [body, dye(slab(guard, 0.003, 0.001, 5).translate(0, 0, 0.0355), cream)];
  for (const y of [0.045, 0, -0.05]) plastic.push(dye(slab(rounded(0.064, 0.014, 0.006), 0.007, 0.002, 3).translate(0, y, 0.037), tone(0xf3efe2)));
  const neckTone = tone(0xb98a4e);
  const headstock = new THREE.Shape([[-0.02, 0], [0.02, 0], [0.026, 0.03], [0.036, 0.1], [0.01, 0.118], [-0.022, 0.09], [-0.026, 0.04]].map(([x, y]) => v2(x!, y!)));
  const neck = cloth(8, 8, (u, v) => {
    const a = u * Math.PI;
    const w = lerp(0.0225, 0.0185, v);
    return v3(-Math.cos(a) * w, lerp(0.06, 0.465, v), 0.037 - Math.sin(a) * 0.018);
  }, { tint: () => neckTone, flip: true });
  plastic.push(neck, dye(slab(headstock, 0.014, 0.003, 3).translate(0, 0.458, 0.018), neckTone));
  const board = cloth(1, 1, (u, v) => v3((u * 2 - 1) * lerp(0.0225, 0.0185, v), lerp(0.06, 0.462, v), 0.0385), { tint: () => tone(0x2c1a12) });
  const dots = [3, 5, 7, 9, 12, 15].map((f) => dye(new THREE.CircleGeometry(0.0034, 10).translate(0, 0.45 - 0.42 * (1 - 0.944 ** (f - 0.5)), 0.0388), tone(0xe9e4d4)));
  plastic.push(board, ...dots);
  const metal: THREE.BufferGeometry[] = [slab(rounded(0.07, 0.026, 0.004), 0.011, 0.002, 3).translate(0, -0.092, 0.037)];
  for (let i = 0; i < 6; i++) {
    metal.push(new THREE.BoxGeometry(0.0011, 0.57, 0.0011).translate(-0.0145 + i * 0.0058, 0.193, 0.0455));
    metal.push(new THREE.CylinderGeometry(0.0045, 0.0045, 0.02, 8).rotateZ(Math.PI / 2).translate(-0.036, 0.478 + i * 0.0125, 0.026));
  }
  for (let i = 0; i < 18; i++) metal.push(new THREE.BoxGeometry(0.041, 0.0016, 0.0022).translate(0, 0.45 - 0.42 * (1 - 0.944 ** i), 0.0392));
  for (const [x, y] of [[0.075, -0.075], [0.09, -0.105], [0.072, -0.125]] as const) metal.push(new THREE.CylinderGeometry(0.0085, 0.0105, 0.012, 14).rotateX(Math.PI / 2).translate(x, y, 0.042));
  for (const g of [...plastic, ...metal]) g.applyMatrix4(hang);
  // The strap is pinned to the horn and to the foot of the body, and goes round the player between them.
  const band = sash(trunk, { wide: 0.042, side: -1, stitch: 2.2, buckled: false });
  const soft = kit.cling([...band.parts, pad(back, 0.15, 0.2, out, { at: -0.01 }).applyMatrix4(back.matrix)], stuffMaterial('leather', 0x2a1c14, { worn: 0x7a5636 }), trunk.body);
  const lacquer = kit.own(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide }));
  return { parts: [hung(back, kit.sew(plastic, lacquer), kit.sew(metal, steel(kit, 0xc9cdd2))), soft], hair: flattenBy([soft.geometry]) };
};

// ---------------------------------------------------------------------------------------------
// Feathers.
// ---------------------------------------------------------------------------------------------

interface Quill {
  root: THREE.Vector3;
  /** Down the feather, and out of its face. */
  along: THREE.Vector3;
  out: THREE.Vector3;
  long: number;
  wide: number;
  tint: Tint;
  /** How much it bends away from its face at the tip. */
  bend?: number;
}

/** A feather: a vane either side of a shaft, folded a little along it, darker towards the root. */
function quill({ root, along, out, long, wide, tint, bend = 0.12 }: Quill): THREE.BufferGeometry {
  const across = along.clone().cross(out).normalize();
  return cloth(2, 4, (u, v) => {
    const s = u * 2 - 1;
    const half = (0.32 + 0.68 * smoothstep(v, 0, 0.3)) * Math.sqrt(Math.max(0.0004, 1 - (Math.max(0, v - 0.72) / 0.29) ** 2));
    return root.clone().addScaledVector(along, long * (v - 0.03 * Math.abs(s) * v)).addScaledVector(across, s * wide * half * 0.5).addScaledVector(out, (0.1 * wide * (1 - Math.abs(s) * 1.6) - bend * long * v * v));
  }, {
    // Every barb is a line, and the shaft a pale one.
    tint: (u, v) => {
      const s = Math.abs(u * 2 - 1);
      const k = (s < 0.1 ? 1.06 : 0.9 + 0.08 * s) * (0.72 + 0.28 * smoothstep(v, 0, 0.25)) + 0.03 * Math.sin(v * 37 + s * 9);
      return tint.map((t) => t * k) as unknown as Tint;
    },
  });
}

/** A cockatoo's wings: folded down the back on the ground, open in the air. */
const wings: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  const { back } = trunk;
  const [white, yellow] = [tone(c.main), tone(dyed(c.accent, 0.85, 1.05))];
  const down = kit.own(stuffMaterial('felt', 0xffffff, { side: THREE.DoubleSide, grain: 0.35, roughness: 0.8 }));
  const groups = [-1, 1].map((side) => {
    // Hung from the shoulder blade, its arm reaching out and down.
    const root = v3(side * 0.045, 0.1, back.skin(side * 0.045, 0.1) + 0.012);
    const wing = new THREE.Group();
    wing.position.copy(root);
    const parts: THREE.BufferGeometry[] = [];
    const arm = (t: number): THREE.Vector3 => v3(side * (0.005 + 0.165 * t), 0.045 * Math.sin(t * 2.6) + 0.03 * t, 0.01 + 0.012 * Math.sin(t * 3));
    const row = (count: number, from: number, to: number, long: (t: number) => number, wide: number, lift: number, colour: (i: number) => Tint): void => {
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        // The inner ones hang straight down, the outer ones fan away from the body.
        const a = 0.04 + 0.98 * t ** 1.4;
        const k = lerp(from, to, t);
        parts.push(quill({ root: arm(k).add(v3(0, -0.006, lift - i * 0.0006)), along: v3(side * Math.sin(a), -Math.cos(a), -0.06 - 0.05 * t).normalize(), out: v3(side * 0.12, 0.05, 1).normalize(), long: long(t), wide, tint: colour(i), bend: 0.07 }));
      }
    };
    row(15, 0.02, 1, (t) => 0.27 + 0.15 * Math.sin(t * 2.2), 0.056, 0, (i) => (i % 2 ? white : (white.map((x) => x * 0.95) as unknown as Tint)));
    // The yellow a cockatoo keeps under its wing.
    row(9, 0.1, 0.96, (t) => 0.2 + 0.09 * Math.sin(t * 2.4), 0.056, -0.006, () => yellow);
    row(13, 0, 0.98, (t) => 0.165 + 0.05 * t, 0.048, 0.006, () => white);
    row(12, 0, 0.98, () => 0.1, 0.042, 0.011, (i) => white.map((x) => x * (0.97 + 0.03 * (i % 2))) as unknown as Tint);
    row(12, 0.02, 0.98, () => 0.055, 0.036, 0.0155, () => white);
    // The arm itself, under small feathers.
    parts.push(cord(thread([0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => arm(t).add(v3(0, 0, 0.006))), 14), 0.0145, { sides: 7, tint: () => white }));
    wing.add(kit.sew(parts, down));
    return wing;
  });
  const harness = shoulderStraps(trunk, { wide: 0.02, thick: 0.004 });
  // Tufts where the wings go into the coat.
  const tufts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 22; i++) {
    const [x, y] = [((i % 11) / 5 - 1) * 0.075, i < 11 ? 0.115 : 0.085];
    tufts.push(quill({ root: v3(x, y, back.skin(x, y) + 0.004), along: v3(x * 2, -1, 0.12).normalize(), out: v3(x * 3, 0.1, 1).normalize(), long: 0.06, wide: 0.034, tint: white, bend: 0.1 }));
  }
  const soft = kit.cling(harness.parts, stuffMaterial('leather', 0xb9a888, { worn: 0x6d5a40 }), trunk.body);
  return {
    parts: [hung(back, ...groups, kit.sew(tufts, down)), soft, kit.cling(harness.metal, brass(kit), trunk.body)],
    hair: flattenBy([soft.geometry]),
    animate: ({ time, grounded, dt }) => {
      for (const [i, wing] of groups.entries()) {
        const side = i === 0 ? -1 : 1;
        const open = grounded ? -0.12 + Math.sin(time * 1.6) * 0.02 : 0.8 + Math.sin(time * 14) * 0.32;
        wing.rotation.z = lerp(wing.rotation.z * side, open, Math.min(1, dt * 9)) * side;
        // Folded, it lies round the back's own curve.
        wing.rotation.y = side * lerp(0.5, 0.12, clamp(wing.rotation.z * side, 0, 1));
      }
    },
  };
};

/** A rainbow lorikeet that has decided your shoulder is a branch. */
const lorikeet: Fitted = (kit, c, form) => {
  const trunk = trunkOf(form);
  // On the body's right shoulder, between the neck and the arm.
  const seat = trunk.body.beneath(v3(-0.135, 1.31, 0.2), 0.001);
  const node = new THREE.Group();
  node.position.copy(seat.p);
  const bird = new THREE.Group();
  node.add(bird);
  const [green, blue, orange, red, lime] = [tone(dyed(c.main, 0.95, 0.85)), tone(dyed(c.accent, 0.95, 0.95)), tone(0xf07a14), tone(0xd9300f), tone(0xb4cf35)];
  // Along the back from the crown to the vent: a place, how thick, and how deep.
  const spine: [number, number, number][] = [[0.158, 0.046, 0.002], [0.156, 0.043, 0.012], [0.15, 0.037, 0.0205], [0.137, 0.029, 0.0245], [0.12, 0.021, 0.024], [0.108, 0.017, 0.0255], [0.09, 0.015, 0.032], [0.068, 0.01, 0.0365], [0.045, 0.001, 0.0345], [0.026, -0.011, 0.0265], [0.012, -0.022, 0.016], [0.004, -0.03, 0.004]];
  const hue = (p: THREE.Vector3): Tint => {
    const ragged = 0.004 * Math.sin(p.x * 420 + p.y * 300);
    if (p.y > 0.119 + ragged) return blue;
    if (p.y > 0.106 + ragged) return p.z < 0.026 ? lime : blue;
    if (p.z > 0.012 + ragged) return p.y > 0.07 + ragged ? (p.z + p.y * 0.35 > 0.066 ? orange : red) : p.y > 0.035 + ragged * 2 ? blue : green;
    return green;
  };
  const body = cloth(16, spine.length - 1, (u, v) => {
    const [y, z, r] = spine[spine.length - 1 - Math.round(v * (spine.length - 1))]!;
    return v3(Math.sin(u * TURN) * r * 0.9, y - Math.cos(u * TURN) * r * 0.18, z + Math.cos(u * TURN) * r);
  }, { closed: true, tint: (_u, _v, p) => hue(p) });
  // Small feathers over all of it, laid like tiles from the tail up.
  const plumage: THREE.BufferGeometry[] = [];
  const headParts: THREE.BufferGeometry[] = [];
  for (let row = 0; row < 9; row++) {
    const at = 10 - row;
    const [y, z, r] = spine[at]!;
    const [ny, nz] = spine[at + 1] ?? spine[at]!;
    const count = row < 7 ? 9 : 7;
    if (y > 0.125) break;
    for (let i = 0; i < count; i++) {
      const a = ((i + (row % 2) / 2) / count) * TURN;
      const root = v3(Math.sin(a) * r * 0.9, y - Math.cos(a) * r * 0.18, z + Math.cos(a) * r);
      const out = v3(Math.sin(a), 0.15, Math.cos(a)).normalize();
      const along = v3(Math.sin(a) * 0.16, ny - y, (nz - z) + Math.cos(a) * 0.004).normalize();
      plumage.push(cloth(2, 2, (u, v) => {
        const s = (u * 2 - 1) * (v > 0.9 ? 0.3 : 1);
        return root.clone().addScaledVector(along, v * 0.019).addScaledVector(along.clone().cross(out).normalize(), s * 0.0075).addScaledVector(out, 0.0012 + 0.002 * v - 0.002 * s * s);
      }, { tint: (_u, v, p) => hue(p).map((t) => t * (0.82 + 0.26 * v)) as unknown as Tint }));
    }
  }
  const tail = [-1, 0, 1].map((k) => quill({ root: v3(k * 0.004, 0.014, -0.026), along: v3(k * 0.1, -0.86, -0.5).normalize(), out: v3(0, 0.5, -0.86), long: 0.115 - Math.abs(k) * 0.02, wide: 0.02, tint: k ? lime : green, bend: 0.03 }));
  // The head turns by itself, so it is its own piece: crown, bill and eyes.
  const head = new THREE.Group();
  const pivot = v3(0, 0.122, 0.022);
  head.position.copy(pivot);
  headParts.push(cloth(16, 6, (u, v) => {
    const a = lerp(2.3, 0.02, v);
    const n = v3(Math.sin(u * TURN) * Math.sin(a), Math.cos(a), Math.cos(u * TURN) * Math.sin(a));
    return v3(n.x * 0.0238, 0.012 + n.y * 0.024, 0.006 + n.z * 0.0272);
  }, { closed: true, tint: (u, v) => blue.map((t) => t * (0.86 + 0.2 * Math.abs(Math.sin(u * 60 + Math.round(v * 6))))) as unknown as Tint }));
  const bill = cloth(8, 6, (u, v) => {
    // Hooked: out, over and down to a point.
    const a = v * 1.9;
    const r = 0.0098 * (1 - v) ** 0.7 + 0.0006;
    const on = v3(0, 0.0095 - 0.013 * (1 - Math.cos(a)), 0.028 + 0.0135 * Math.sin(a));
    return on.add(v3(Math.sin(u * TURN) * r * 0.8, Math.cos(u * TURN) * r * Math.cos(a * 0.6), -Math.cos(u * TURN) * r * Math.sin(a * 0.6) * -1));
  }, { closed: true, tint: () => tone(0xe04a1e) });
  const lower = new THREE.SphereGeometry(0.006, 8, 6).scale(0.9, 0.8, 1).translate(0, -0.0025, 0.0295);
  const gloss = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28 }));
  const eyes = [-1, 1].flatMap((side) => [dye(new THREE.SphereGeometry(0.0046, 10, 8).translate(side * 0.0196, 0.0165, 0.0165), tone(0x8f1a0c)), dye(new THREE.SphereGeometry(0.0027, 8, 6).translate(side * 0.0229, 0.0167, 0.0176), tone(0x080606))]);
  const plume = kit.own(stuffMaterial('felt', 0xffffff, { side: THREE.DoubleSide, grain: 0.3, roughness: 0.72 }));
  head.add(kit.sew(headParts, plume), kit.sew([bill, dye(lower, tone(0xb93512)), ...eyes], gloss));
  const flight = [-1, 1].map((side) => {
    const wing = new THREE.Group();
    wing.position.set(side * 0.03, 0.088, 0.008);
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) parts.push(quill({ root: v3(side * (0.003 + 0.0004 * i), 0.004 - i * 0.003, 0.012 - i * 0.0045), along: v3(-side * 0.1, -0.86, -0.42 - i * 0.02).normalize(), out: v3(side, 0.1, 0.05).normalize(), long: 0.062 + i * 0.006, wide: 0.017, tint: green.map((t) => t * (0.8 + 0.05 * i)) as unknown as Tint, bend: -0.04 }));
    for (let i = 0; i < 5; i++) parts.push(quill({ root: v3(side * 0.0055, 0.008 - i * 0.003, 0.014 - i * 0.006), along: v3(-side * 0.04, -0.9, -0.35).normalize(), out: v3(side, 0.1, 0.05).normalize(), long: 0.036, wide: 0.017, tint: green, bend: -0.03 }));
    wing.add(kit.sew(parts, plume));
    return wing;
  });
  // Toes, two before and two behind, holding on.
  const toes: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const heel = v3(side * 0.011, 0.012, 0.0);
    for (const [x, z] of [[-0.005, 0.02], [0.006, 0.019], [-0.004, -0.014], [0.005, -0.014]] as const) {
      const place = (k: number, up: number): THREE.Vector3 => {
        const p = heel.clone().add(v3(x * k, 0, z * k));
        return trunk.body.beneath(p.clone().add(seat.p), up).p.sub(seat.p).setX(p.x).lerp(p.setY(0.004), 0.4);
      };
      toes.push(cord([heel, place(0.5, 0.006), place(1, 0.0025)], 0.0031, { sides: 4, tint: () => tone(0x55504d) }));
    }
  }
  bird.add(kit.sew([body, ...plumage, ...tail], plume), head, ...flight);
  node.add(kit.sew(toes, gloss));
  return {
    parts: [node],
    // It looks about, bobs, and beats its wings to stay on when you leave the ground.
    animate: ({ time, grounded, dt }) => {
      const glance = Math.sin(time * 0.7) + Math.sin(time * 1.9) * 0.6;
      head.rotation.y += (Math.round(glance) * 0.75 - head.rotation.y) * Math.min(1, dt * 14);
      head.rotation.z = Math.sin(time * 1.1) * 0.12;
      bird.position.y = Math.max(0, Math.sin(time * 2.6)) * 0.003;
      for (const [i, wing] of flight.entries()) wing.rotation.z = (i === 0 ? -1 : 1) * (grounded ? 0.04 : 1.2 + Math.sin(time * 38) * 0.55);
    },
  };
};

export const PACKS: Record<string, Fitted> = { vine, jet, swag, surfboard, lifesupport, scuba, boomerang, belt, shield, pickaxe, guitar, wings, lorikeet };
