import * as THREE from 'three';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';

import { bindEars, cloth, cord, cutEars, dye, flattenUnder, onto, restOn, ringOf, stitches, strap, stuffMaterial, thread, tone, turned, type Cut, type Lie, type Rest, type Tint, type Turn } from './wearCloth.js';
import type { BodyForm } from './wearForm.js';
import { dyed, type Fitted } from './wearKit.js';

/**
 * Hats, each cut to the skull it is worn on: its band is the skull's own oval where it rests, and the
 * ears come out through bound holes. Angles go round from straight ahead, towards +X.
 */

const TURN = Math.PI * 2;
const { smoothstep, clamp, lerp } = THREE.MathUtils;
const bump = (x: number, wide: number): number => Math.exp(-((x / wide) ** 2));

/** The seam round the inside of a brim, over its edge and up to the middle of the crown. */
function feltOutline(brim: number, crown: readonly Turn[]): Turn[] {
  return [
    { out: 0, up: 0.012 },
    { out: 0.0005, up: 0 },
    { out: brim * 0.5, up: -0.0015 },
    { out: brim, up: -0.0015 },
    { out: brim + 0.0015, up: 0.0005 },
    { out: brim, up: 0.0025 },
    { out: brim * 0.5, up: 0.0025 },
    { out: 0.009, up: 0.003 },
    { out: 0.0035, up: 0.008 },
    ...crown,
  ];
}

/** Where a place on a hat's brim lies between its crown, 0, and its edge, 1. */
const brimShare = (p: THREE.Vector3, a: number, rest: Rest, brim: number): number => clamp((Math.hypot(p.x, p.z - rest.z) - rest.radius(a)) / brim, 0, 1);

interface Shell {
  /** Metres clear of the skin, from the band, 0, to the top, 1. */
  off: (v: number, a: number) => number;
  top?: number;
  low?: (a: number) => number;
}

/** A place on a shell over the skull, `a` round it and `v` of the way from its band to its top. */
function shellAt(form: BodyForm, rest: Rest, { off, top = 0, low }: Shell, a: number, v: number): THREE.Vector3 {
  const peak = form.crown.y + top;
  const [k, h] = [Math.cos(v * Math.PI * 0.5), Math.sin(v * Math.PI * 0.5)];
  const foot = rest.at(a);
  if (low) foot.y = low(a);
  const p = form.onSkull(new THREE.Vector3(foot.x * k, lerp(foot.y, peak, h), lerp(form.middle.z + 0.005, foot.z, k)), off(v, a));
  // Drawn tight between the ears, and not up them.
  return p.setY(Math.min(p.y, peak + off(v, a) + 0.004));
}

function shell(form: BodyForm, rest: Rest, off: Shell['off'], { round = 40, down = 10, top, low, ...cut }: Cut & Omit<Shell, 'off'> & { round?: number; down?: number } = {}): THREE.BufferGeometry {
  return cloth(round, down, (u, v) => shellAt(form, rest, { off, top, low }, u * TURN, v), { ...cut, closed: true });
}

/** The top of a shell between the ears, `off` clear of the skin as it is there. */
const summit = (form: BodyForm, off: number, top = 0): THREE.Vector3 => {
  const p = form.onSkull(new THREE.Vector3(0, form.crown.y + top, form.middle.z + 0.005), off);
  return p.setY(Math.min(p.y, form.crown.y + top + off + 0.004));
};

/** A buckle's frame and tongue, standing on what it is on. */
function buckle({ p, n }: Lie, ahead: THREE.Vector3, wide: number, tint: Tint): THREE.BufferGeometry[] {
  const side = ahead.clone().cross(n).normalize();
  const at = (x: number, y: number): THREE.Vector3 => p.clone().addScaledVector(side, x * wide).addScaledVector(ahead, y * wide * 0.8).addScaledVector(n, 0.0035);
  const frame = [[-0.62, -0.5], [0, -0.52], [0.62, -0.5], [0.62, 0.5], [0, 0.52], [-0.62, 0.5]].map(([x, y]) => at(x!, y!));
  return [cord(thread(frame, 18, true), 0.0014, { closed: true, sides: 5, tint: () => tint }), cord([at(0, -0.5), at(0, 0.55)], 0.001, { sides: 4, tint: () => tint })];
}

const heading = (line: readonly Lie[], i: number): THREE.Vector3 => new THREE.Vector3().subVectors(line[(i + 1) % line.length]!.p, line[i]!.p).normalize();
/** The place on a ring nearest an angle. */
const nearest = (line: readonly Lie[], a: number): number => Math.round((((a / TURN) % 1) + 1) * line.length) % line.length;

/** Everything on a hat that must not run through an ear, cut and bound. */
const earholes = (parts: THREE.BufferGeometry[], form: BodyForm, tint: number | Tint = 0.62): THREE.BufferGeometry[] => bindEars(parts, form, 0.0024, { tint: () => tint });

/** Leaves broad enough to keep the rain off, laid round one another and tied with a creeper. */
const leaf: Fitted = (kit, c, form) => {
  const rest = restOn(form);
  const greens = [0x2b3416, 0x394220, 0x51562c].map((green) => tone(new THREE.Color(green).lerp(new THREE.Color(c.main), 0.06).getHex()));
  const parts: THREE.BufferGeometry[] = [];
  const top = new THREE.Vector3(0, form.crown.y + 0.034, rest.z);
  for (const [count, long, lift, turn] of [[9, 0.098, 0, 0], [7, 0.044, 0.006, 0.35]] as const) {
    for (let i = 0; i < count; i++) {
      const a0 = (i / count) * TURN + turn;
      const wide = (TURN / count) * (count === 9 ? 1.02 : 0.95);
      const green = greens[(i * 2 + count) % 3]!;
      const fresh = 0.85 + 0.3 * ((i * 0.618) % 1);
      const g = cloth(
        6,
        8,
        (u, v) => {
          // From the stalk at the top, over the band and out to a drooping tip.
          const across = u * 2 - 1;
          const shape = v < 0.62 ? 0.35 + 0.65 * smoothstep(v, 0, 0.5) : (1 - (v - 0.62) / 0.38) ** 0.62;
          const a = a0 + across * wide * 0.5 * shape;
          const r0 = rest.radius(a) + 0.007 + lift;
          const rim = v < 0.5 ? Math.sin(v * Math.PI) : 1;
          const past = Math.max(0, v - 0.5) * 2;
          const r = r0 * rim + long * past;
          const y = lerp(top.y + lift, rest.height(a) + 0.01 + lift, v < 0.5 ? 1 - Math.cos(v * Math.PI) : 1) - past * past * (count === 9 ? 0.03 : 0.012) + Math.sin(i * 5.1) * 0.006 * past;
          // Folded along its rib, and its edge not quite flat.
          const fold = Math.abs(across) * 0.007 * (0.3 + past) + 0.0025 * Math.sin(v * 17 + across * 2 + i) * Math.abs(across);
          return new THREE.Vector3(Math.sin(a) * r, y + fold, rest.z + Math.cos(a) * r);
        },
        {
          tint: (u, v) => {
            const across = Math.abs(u * 2 - 1);
            const rib = 0.4 * bump(across, 0.07) + 0.12 * Math.max(0, Math.cos((v * 9 - across * 2.2) * TURN)) ** 6 * (1 - across);
            const dry = smoothstep(v, 0.9, 1) * 0.6 + smoothstep(across, 0.8, 1) * 0.3 + 0.22 * Math.max(0, Math.sin(v * 13 + i * 2.4) * Math.sin(u * 7 + i)) ** 2;
            return green.map((x, k) => (x * (1 + rib * 0.9) + [0.05, 0.05, 0.01][k]! * rib) * fresh * (1 - dry) + [0.11, 0.055, 0.018][k]! * dry) as unknown as Tint;
          },
          flip: true,
        },
      );
      cutEars(g, form.ears, 0.0025);
      parts.push(g);
    }
  }
  const creeper = [0, 1, 2].map((k) =>
    cord(Array.from({ length: 54 }, (_, i) => {
      const [a, w] = [(i / 54) * TURN, (i / 54) * TURN * 9 + (k * TURN) / 3];
      const r = rest.radius(a) + 0.0125 + 0.0028 * Math.cos(w);
      return new THREE.Vector3(Math.sin(a) * r, rest.height(a) + 0.015 + 0.0028 * Math.sin(w), rest.z + Math.cos(a) * r);
    }), 0.0024, { closed: true, sides: 4, tint: () => tone(k === 1 ? 0x6b5a34 : 0x4b3c22, 0.8) }));
  for (const vine of creeper) cutEars(vine, form.ears, 0.001);
  // Plaited grass on the skin inside, which is what stays on in a wind.
  const grass = strap(ringOf(rest, { up: 0.006 }, { count: 36 }), 0.012, 0.0045, { closed: true, tint: (u) => tone(Math.floor(u * 36) % 2 ? 0x8a7a45 : 0x6a5c34, 0.9) });
  cutEars(grass, form.ears, 0.001);
  const stalk = cord([top.clone().setY(top.y - 0.004), top.clone().add(new THREE.Vector3(0.004, 0.018, -0.003)), top.clone().add(new THREE.Vector3(0.013, 0.034, -0.008))], 0.0032, { sides: 6, tint: () => tone(0x6b5a34, 0.8) });
  const green = stuffMaterial('leather', 0xffffff, { side: THREE.DoubleSide, roughness: 0.8, grain: 0.9 });
  return { parts: [kit.sew([...parts, ...creeper, grass, stalk], green)], hair: flattenUnder(form, rest) };
};

/** A felt hat with a pinched crown: the hat of anybody who digs things up. */
const brim: Fitted = (kit, c, form) => {
  const rest = restOn(form);
  const WIDE = 0.062;
  const crease = (p: THREE.Vector3, a: number): void => {
    const up = p.y - rest.height(a);
    const t = brimShare(p, a, rest, WIDE);
    if (up < 0.03 && t > 0) p.y += t * t * (0.02 * Math.sin(a) ** 2 - 0.012 * Math.max(0, Math.cos(a)) - 0.004);
    const high = smoothstep(up, 0.045, 0.095);
    // A crease along the top, and two dents where fingers take hold of it.
    p.y -= high * (0.02 * bump(p.x, 0.024) - 0.006 * Math.cos(a));
    p.x *= 1 - high * 0.24 * smoothstep(Math.cos(a), 0.1, 0.8);
  };
  const crown: Turn[] = [{ k: 0.99, up: 0.03 }, { k: 0.95, up: 0.06 }, { k: 0.9, up: 0.085 }, { k: 0.8, up: 0.1 }, { k: 0.62, up: 0.107 }, { k: 0.34, up: 0.108 }, { k: 0, up: 0.108 }];
  const rough = (_u: number, _v: number, p: THREE.Vector3): number => 0.92 + 0.07 * Math.sin(p.x * 61 + p.z * 47) * Math.sin(p.y * 71 + p.z * 23);
  const felt = turned(rest, feltOutline(WIDE, crown), { round: 34, shape: crease, tint: rough });
  const edge = ringOf(rest, { out: WIDE - 0.004, up: 0.0032 }, { count: 60, tilt: Math.PI / 2, shape: crease });
  const ribbon = ringOf(rest, { out: 0.003, up: 0.019 }, { count: 32, tilt: 0.1 });
  const band = strap(ribbon, 0.021, 0.003, { closed: true, tint: (_, v) => (v > 0.1 && v < 0.9 ? 1 : 0.75) });
  const at = nearest(ribbon, 1.05);
  const holes = earholes([felt, band], form);
  const clasp = buckle(ribbon[at]!, heading(ribbon, at), 0.024, [1, 1, 1]);
  return {
    parts: [
      kit.sew([felt, stitches(edge, { closed: true, tint: 1.5, length: 0.007, gap: 0.005 }), ...holes], stuffMaterial('felt', new THREE.Color(0x4a3820).lerp(new THREE.Color(c.main), 0.12).getHex())),
      kit.sew([band], stuffMaterial('leather', 0x2b1a10)),
      kit.sew(clasp, stuffMaterial('metal', 0xc9a058, { roughness: 0.35 })),
    ],
    hair: flattenUnder(form, rest),
  };
};

/** A drover's hat in oiled leather: creased crown, brim rolled up at the sides, plaited band. */
const stockman: Fitted = (kit, c, form) => {
  const rest = restOn(form);
  const WIDE = 0.088;
  const roll = (p: THREE.Vector3, a: number): void => {
    const up = p.y - rest.height(a);
    const t = brimShare(p, a, rest, WIDE);
    if (up < 0.03 && t > 0) {
      const side = Math.sin(a) ** 2;
      p.y += t ** 1.9 * (0.052 * side - 0.026 * Math.max(0, Math.cos(a)) - 0.016 * Math.max(0, -Math.cos(a)));
      p.x *= 1 - 0.17 * side * t * t;
    }
    const high = smoothstep(up, 0.05, 0.1);
    p.y -= high * (0.026 * bump(p.x, 0.02) - 0.007 * Math.cos(a));
    p.x *= 1 - high * 0.3 * smoothstep(Math.cos(a), 0, 0.85);
  };
  const crown: Turn[] = [{ k: 0.99, up: 0.03 }, { k: 0.96, up: 0.062 }, { k: 0.93, up: 0.09 }, { k: 0.84, up: 0.108 }, { k: 0.66, up: 0.115 }, { k: 0.36, up: 0.116 }, { k: 0, up: 0.116 }];
  const hide = turned(rest, feltOutline(WIDE, crown), {
    round: 34,
    shape: roll,
    tint: (_, v, p) => 0.9 + 0.12 * Math.sin(p.x * 43 + 1) * Math.sin(p.z * 37 + p.y * 51) - (v > 0.8 ? 0.1 * bump(p.x, 0.012) : 0),
    wear: (_, v) => (Math.abs(v - 0.25) < 0.05 ? 0.5 : 0),
  });
  const edge = ringOf(rest, { out: WIDE - 0.005, up: 0.0032 }, { count: 100, tilt: Math.PI / 2, shape: roll });
  const plait = [0, 1, 2].map((k) =>
    cord(Array.from({ length: 64 }, (_, i) => {
      const [a, w] = [(i / 64) * TURN, (i / 64) * TURN * 11 + (k * TURN) / 3];
      const r = rest.radius(a) + 0.0055 + 0.0018 * Math.cos(w * 2);
      return new THREE.Vector3(Math.sin(a) * r, rest.height(a) + 0.017 + 0.0052 * Math.sin(w), rest.z + Math.cos(a) * r);
    }), 0.0026, { closed: true, sides: 3, tint: () => tone(k === 1 ? 0x6b4a2a : 0x3a2413) }));
  const holes = earholes([hide], form, tone(dyed(c.main, 0.9, 0.6)));
  for (const strand of plait) cutEars(strand, form.ears);
  const own = tone(dyed(c.main, 0.95, 1.15));
  const paint = hide.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < paint.count; i++) paint.setXYZ(i, paint.getX(i) * own[0], paint.getY(i) * own[1], paint.getZ(i) * own[2]);
  // Three crocodile teeth on the front of the band.
  const teeth = [-0.3, 0, 0.3].map((a) => {
    const foot = new THREE.Vector3(Math.sin(a) * (rest.radius(a) + 0.009), rest.height(a) + 0.018, rest.z + Math.cos(a) * (rest.radius(a) + 0.009));
    return dye(new THREE.ConeGeometry(0.0042, 0.022, 7).rotateX(Math.PI - 0.12).rotateY(a).translate(foot.x, foot.y - 0.002, foot.z), tone(0xe6dcc0));
  });
  return {
    parts: [kit.sew([hide, stitches(edge, { closed: true, length: 0.009, gap: 0.006, tint: tone(c.accent, 0.7) }), ...plait, ...holes, ...teeth], stuffMaterial('leather', 0xffffff, { worn: 0x8a6038 }))],
    hair: flattenUnder(form, rest),
  };
};

/** Three sides of a wide felt brim turned up against the crown, bound in gold lace, with a cockade. */
const tricorn: Fitted = (kit, c, form) => {
  const rest = restOn(form);
  const WIDE = 0.088;
  const cock = (p: THREE.Vector3, a: number): void => {
    const t = brimShare(p, a, rest, WIDE);
    if (t <= 0 || p.y - rest.height(a) > 0.03) return;
    // Flat out at the three points, and up where it is turned.
    const up = smoothstep((1 - Math.cos(a * 3)) / 2, 0.02, 0.75);
    const bow = t * up * 1.32;
    const [r, thick] = [rest.radius(a), p.y - rest.height(a)];
    const reach = t * WIDE * (1.12 - 0.12 * up);
    const out = bow > 0.01 ? (reach * Math.sin(bow)) / bow : reach;
    const high = bow > 0.01 ? (reach * (1 - Math.cos(bow))) / bow : 0;
    const l = r + out + 0.006 * up * t - thick * Math.sin(bow);
    p.set(Math.sin(a) * l, rest.height(a) + high * 1.25 + thick * Math.cos(bow) - (1 - up) * t * t * 0.008, rest.z + Math.cos(a) * l);
  };
  const crown: Turn[] = [{ k: 0.99, up: 0.025 }, { k: 0.96, up: 0.048 }, { k: 0.86, up: 0.066 }, { k: 0.55, up: 0.077 }, { k: 0, up: 0.08 }];
  const felt = turned(rest, feltOutline(WIDE, crown), { round: 48, shape: cock });
  const line = (out: number, up: number, count = 60): Lie[] => ringOf(rest, { out, up }, { count, shape: cock });
  const holes = earholes([felt], form);
  const lace = cord(line(WIDE, 0.0005).map(({ p }) => p), 0.0032, { closed: true, sides: 5 });
  const inner = cord(line(WIDE * 0.88, -0.003).map(({ p }) => p), 0.0013, { closed: true, sides: 4 });
  for (const g of [lace, inner]) cutEars(g, form.ears);
  // The cockade, on the turned-up brim over the wearer's left eye.
  const a = 0.86;
  const [at, up, along] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()].map((_, i) => {
    const p = new THREE.Vector3(Math.sin(a + (i === 2 ? 0.05 : 0)) * (rest.radius(a) + WIDE * (i === 1 ? 0.8 : 0.62)), rest.height(a) - 0.003, 0);
    p.z = rest.z + Math.cos(a + (i === 2 ? 0.05 : 0)) * (rest.radius(a) + WIDE * (i === 1 ? 0.8 : 0.62));
    cock(p, a + (i === 2 ? 0.05 : 0));
    return p;
  }) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const [y, x] = [up.sub(at).normalize(), along.sub(at).normalize()];
  const n = x.clone().cross(y).normalize();
  const face = new THREE.Matrix4().makeBasis(y.clone().cross(n).normalize(), y, n).setPosition(at);
  const rosette = [0.017, 0.0115].map((r, k) =>
    cloth(24, 2, (u, v) => new THREE.Vector3(Math.cos(u * TURN) * r * (1 - v * 0.7), Math.sin(u * TURN) * r * (1 - v * 0.7), 0.002 + k * 0.002 + 0.002 * v + 0.0012 * (Math.round(u * 24) % 2)).applyMatrix4(face), { closed: true, tint: () => (k ? tone(0xd9d2c0) : tone(0x8a1c1c)) }));
  const button = new THREE.SphereGeometry(0.0045, 10, 6).scale(1, 1, 0.6).translate(0, 0, 0.0065).applyMatrix4(face);
  const black = tone(dyed(c.main, 1, 0.95));
  dye(felt, black);
  for (const h of holes) dye(h, tone(0x0c0b0e));
  return {
    parts: [kit.sew([felt, ...holes, ...rosette], stuffMaterial('felt', 0xffffff)), kit.sew([lace, inner, button], stuffMaterial('metal', dyed(c.accent, 0.8, 1.05), { roughness: 0.42 }))],
    hair: flattenUnder(form, rest),
  };
};

/** The quartered cloth cap of a surf patrol, tied under the chin. */
const patrol: Fitted = (kit, c, form) => {
  const rest = restOn(form, { front: 0.044, back: 0.012 });
  const [red, yellow] = [tone(dyed(c.main, 0.9, 0.85)), tone(dyed(c.accent, 0.85, 0.9))];
  const off = (v: number, a: number): number => 0.0045 + 0.004 * Math.sin(v * Math.PI * 0.9) + 0.0012 * Math.sin(a * 17) * (1 - v) ** 3;
  const cap = panelled(shell(form, rest, off, { round: 36, down: 8 }), rest, (a) => (Math.sin(a) > 0 === Math.cos(a) > 0 ? yellow : red));
  const white = tone(0xe9e5da);
  const hem = strap(ringOf(rest, { out: 0.0005, up: 0.004 }, { count: 36 }), 0.011, 0.0018, { closed: true, tint: () => white });
  const ribs = [0, Math.PI / 2].map((a) => {
    const line: Lie[] = Array.from({ length: 15 }, (_, i) => {
      const t = (i / 14) * 2 - 1;
      const foot = rest.at(t < 0 ? a : a + Math.PI);
      const k = Math.sin(Math.abs(t) * Math.PI * 0.5);
      const p = new THREE.Vector3(foot.x * k, lerp(form.crown.y, foot.y, 1 - Math.cos(Math.abs(t) * Math.PI * 0.5)), lerp(form.middle.z + 0.005, foot.z, k));
      return { p: form.onSkull(p, off(1 - Math.abs(t), 0) + 0.0008), n: form.headNormal(p) };
    });
    return strap(line, 0.005, 0.0014, { tint: () => white });
  });
  // The ties, down both cheeks to a bow under the jaw.
  const ties = [-1, 1].map((side) => {
    const down = Array.from({ length: 9 }, (_, i) => {
      const t = i / 8;
      const p = new THREE.Vector3(side * lerp(0.09, 0.0, t ** 2.2), lerp(rest.height(side * 1.35) + 0.002, 1.36, t), lerp(form.middle.z + 0.012, form.middle.z + 0.035, t));
      const q = form.onHead(p, 0.004);
      return { p: q, n: form.headNormal(q) };
    });
    return strap(down, 0.006, 0.0014, { tint: () => white });
  });
  const knot = form.onHead(new THREE.Vector3(0, 1.36, form.middle.z + 0.035), 0.006);
  const bow = [-1, 1].flatMap((side) => {
    const loop = [[0, 0, 0], [0.014, 0.006, 0.006], [0.026, 0.001, 0.008], [0.016, -0.007, 0.006], [0, 0, 0.002]].map(([x, y, z]) => new THREE.Vector3(knot.x + side * x!, knot.y + y!, knot.z + z!));
    const end = [[0, 0, 0.002], [0.009, -0.014, 0.008], [0.013, -0.032, 0.007]].map(([x, y, z]) => new THREE.Vector3(knot.x + side * x!, knot.y + y!, knot.z + z!));
    return [cord(thread(loop, 10), 0.0021, { sides: 4, tint: () => white }), cord(thread(end, 5), 0.0021, { sides: 4, tint: () => white })];
  });
  const holes = earholes([cap, ...ribs, hem], form, white);
  return { parts: [kit.sew([cap, hem, ...ribs, ...holes, ...ties, ...bow], stuffMaterial('canvas', 0xffffff, { side: THREE.DoubleSide }))], hair: flattenUnder(form, rest) };
};

/** A glass bowl for the whole head, ears and all: hard shell behind, a gold sun visor pushed up. */
const dome: Fitted = (kit, c, form) => {
  const tips = form.ears.map((ear) => ear.tip);
  // Room for the nose, the ears and the back of the skull, whatever the head.
  const middle = new THREE.Vector3(0, tips.length ? (tips[0]!.y + form.nose.y) / 2 - 0.022 : form.middle.y + 0.05, (form.nose.z + form.middle.z - 0.1) / 2 + 0.01);
  const R = Math.max(...[form.nose, ...tips].map((p) => p.distanceTo(middle)), 0.2) + 0.024;
  const neck = new THREE.Vector3(0, -0.86, -0.51);
  const [w, ahead] = [new THREE.Vector3(1, 0, 0), new THREE.Vector3().crossVectors(new THREE.Vector3(1, 0, 0), neck).normalize()];
  if (ahead.z < 0) ahead.negate();
  const open = 0.54;
  /** On the bowl: `t` from the neck ring, 0, to the crown opposite it, 1; `a` round it from the front. */
  const at = (a: number, t: number, r = R): THREE.Vector3 => {
    const down = open + t * (Math.PI - open);
    return middle
      .clone()
      .addScaledVector(neck, Math.cos(down) * r)
      .addScaledVector(ahead, Math.sin(down) * Math.cos(a) * r)
      .addScaledVector(w, Math.sin(down) * Math.sin(a) * r);
  };
  // The seam between glass and shell is a plane through the top, leaning with the head.
  const SEAM = 1.72;
  const white = tone(dyed(c.main, 0.5, 0.93));
  const hard = cloth(18, 10, (u, v) => at(SEAM + u * (TURN - SEAM * 2), v), { tint: () => white });
  const inside = cloth(12, 7, (u, v) => at(SEAM + u * (TURN - SEAM * 2), v, R - 0.004), { flip: true, tint: () => tone(0x8d9196) });
  const glass = kit.own(new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false, clearcoat: 1, envMapIntensity: 1.5 }));
  const bowl = new THREE.Mesh(kit.geo(cloth(20, 12, (u, v) => at(-SEAM + u * SEAM * 2, v))), glass);
  const visor = cloth(18, 5, (u, v) => at(-1.45 + u * 2.9, 0.72 + v * 0.22, R + 0.007), {});
  const gold = kit.own(new THREE.MeshStandardMaterial({ color: 0xff9d3d, roughness: 0.2, metalness: 1, side: THREE.DoubleSide }));
  const rim = (t: number, r: number, thick: number, from = 0, to = TURN, count = 40): THREE.BufferGeometry => cord(Array.from({ length: count }, (_, i) => at(from + ((to - from) * i) / (count - (to - from < 6.2 ? 1 : 0)), t, r)), thick, { closed: to - from > 6.2, sides: 6 });
  const seam = [SEAM, -SEAM].map((a) => cord(Array.from({ length: 18 }, (_, i) => at(a, i / 17, R + 0.002)), 0.0045, { sides: 6 }));
  const steel: THREE.BufferGeometry[] = [rim(0, R, 0.0085), rim(0.72, R + 0.008, 0.003, -1.45, 1.45, 24), ...seam];
  for (const side of [1, -1]) {
    const out = at(side * SEAM * 0.98, 0.52, R);
    const turn = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), out.clone().sub(middle).normalize())).setPosition(out);
    steel.push(new THREE.CylinderGeometry(0.026, 0.031, 0.014, 20).applyMatrix4(turn), new THREE.CylinderGeometry(0.012, 0.014, 0.022, 12).applyMatrix4(turn));
    if (side < 0) steel.push(new THREE.CylinderGeometry(0.0016, 0.0022, 0.12, 5).translate(out.x - 0.01, out.y + 0.06, out.z), new THREE.SphereGeometry(0.0045, 8, 6).translate(out.x - 0.01, out.y + 0.122, out.z));
  }
  // A padded collar between the ring and the neck.
  const collar = cloth(40, 5, (u, v) => {
    const ring = at(u * TURN, 0);
    const inner = middle.clone().addScaledVector(neck, Math.cos(open) * R + 0.034);
    return ring.lerp(form.meets(ring, inner), v * 0.985).addScaledVector(neck, Math.sin(v * Math.PI) * 0.014);
  }, { closed: true, flip: true, tint: (_, v) => 1 - 0.35 * v + 0.15 * Math.cos(v * 31) });
  bowl.renderOrder = 2;
  return {
    parts: [
      kit.sew([hard, inside], stuffMaterial('leather', 0xffffff, { roughness: 0.3, grain: 0.25 })),
      kit.sew(steel, stuffMaterial('metal', 0xb9b2a6, { roughness: 0.32 })),
      kit.sew([collar], stuffMaterial('canvas', 0x4a4d52, { side: THREE.DoubleSide })),
      kit.sew([visor], gold),
      bowl,
    ],
  };
};

/** A knight's helmet, forged and used: ridge, riveted skirt, visor thrown up, and a plume. */
const helm: Fitted = (kit, c, form) => {
  const rest = restOn(form, { front: 0.036, back: -0.04, off: 0.008 });
  const eyes = form.eyes[0]?.at ?? form.middle;
  // Open over the face as far as the corner of the eye, then down past the cheeks and the nape.
  const low = (a: number): number => lerp(eyes.y + 0.036, form.middle.y - 0.056 - 0.026 * Math.sin(a) ** 2, smoothstep(Math.abs(a > Math.PI ? a - TURN : a), 0.75, 1.35));
  const ridge = (p: THREE.Vector3): number => 0.009 * bump(p.x, 0.012) * smoothstep(p.y, form.middle.y + 0.02, form.crown.y);
  const off = (v: number, a: number): number => 0.0082 + 0.015 * v + 0.006 * (1 - v) ** 6 * smoothstep(Math.abs(Math.sin(a / 2)), 0.55, 0.9);
  const bowl = shell(form, rest, off, {
    round: 40,
    down: 9,
    low,
    top: 0.004,
    wear: (_, v, p) => 0.55 * (1 - v) ** 5 + 0.5 * bump(p.y - form.middle.y - 0.03, 0.005) * (Math.abs(p.x) > 0.05 ? 1 : 0),
    tint: (_, v, p) => 0.86 + 0.1 * Math.sin(p.x * 97) * Math.sin(p.z * 83 + p.y * 71) + 0.06 * v,
  });
  const position = bowl.getAttribute('position') as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    p.addScaledVector(form.headNormal(p), ridge(p));
    position.setXYZ(i, p.x, p.y, p.z);
  }
  bowl.computeVertexNormals();
  const plate = { off, low, top: 0.004 };
  const hem = cord(Array.from({ length: 44 }, (_, i) => shellAt(form, rest, plate, (i / 44) * TURN, 0)), 0.0032, { closed: true, sides: 5, wear: () => 0.2 });
  // The visor turns on two pivots at the temples, and is up.
  const pivot = new THREE.Vector3(0, form.middle.y + 0.018, form.middle.z - 0.004);
  const half = Math.abs(form.round(Math.PI / 2, pivot.y, 0, pivot.z).x) + 0.02;
  const snout = (a: number, h: number): THREE.Vector3 => {
    const point = Math.max(0, Math.cos(a)) ** 6;
    const r = half + 0.004 + 0.032 * Math.max(0, Math.cos(a)) ** 1.5 + point * 0.03 * (1 - Math.abs(h - 0.35) * 1.2);
    return new THREE.Vector3(Math.sin(a) * (half + 0.002), lerp(-0.045, 0.034, h) * (0.35 + 0.65 * Math.max(0, Math.cos(a)) ** 0.6), Math.cos(a) * r);
  };
  const raised = new THREE.Matrix4().makeRotationX(-1.02).setPosition(pivot);
  const slit = (a: number, h: number): boolean => Math.abs(a) > 0.12 && Math.abs(a) < 0.72 && Math.abs(h - 0.72) < 0.1;
  const visor = cloth(26, 10, (u, v) => snout((u - 0.5) * Math.PI, v).applyMatrix4(raised), {
    tint: (u, v) => (slit((u - 0.5) * Math.PI, v) ? 0.03 : 0.9 + 0.08 * Math.sin(u * 40) * Math.sin(v * 19)),
    wear: (u, v) => 0.5 * (Math.abs(v - 0.5) > 0.46 ? 1 : 0) * Math.abs(Math.sin(u * 23)),
  });
  const holes: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) for (const [a, h] of [[0.3, 0.3], [0.42, 0.3], [0.54, 0.3], [0.36, 0.16], [0.48, 0.16]] as const) {
    const at = snout(side * a, h).multiplyScalar(1.004).applyMatrix4(raised);
    holes.push(dye(new THREE.OctahedronGeometry(0.003).translate(at.x, at.y, at.z), 0.02));
  }
  const lips = [0, 1].map((h) => cord(Array.from({ length: 25 }, (_, i) => snout((i / 24 - 0.5) * Math.PI, h).applyMatrix4(raised)), 0.0024, { sides: 4 }));
  const cut = earholes([bowl], form, 0.8);
  for (const g of [visor, ...lips, hem]) cutEars(g, form.ears);
  const brass = [-1, 1].flatMap((side) => [
    new THREE.CylinderGeometry(0.0115, 0.0135, 0.006, 18).rotateZ(Math.PI / 2).translate(side * (half + 0.004), pivot.y, pivot.z),
    new THREE.SphereGeometry(0.0055, 10, 6).translate(side * (half + 0.007), pivot.y, pivot.z),
  ]);
  for (let i = 0; i < 13; i++) {
    const a = 1.35 + (i / 12) * (TURN - 2.7);
    const at = shellAt(form, rest, plate, a, 0.09);
    brass.push(new THREE.SphereGeometry(0.003, 5, 3).translate(at.x, at.y, at.z));
  }
  // The plume, from a socket on the ridge, over and down behind: barbs off a bent quill.
  const root = form.onHead(form.crown.clone().add(new THREE.Vector3(0, 0, -0.012)), 0.03);
  const quill = thread([root, root.clone().add(new THREE.Vector3(0, 0.055, -0.03)), root.clone().add(new THREE.Vector3(0, 0.055, -0.1)), root.clone().add(new THREE.Vector3(0, -0.02, -0.165)), root.clone().add(new THREE.Vector3(0, -0.115, -0.185))], 20);
  const barbs: THREE.BufferGeometry[] = [];
  quill.forEach((q, i) => {
    if (i === 0) return;
    const ahead = q.clone().sub(quill[i - 1]!).normalize();
    const back = new THREE.Vector3(1, 0, 0).cross(ahead).normalize();
    const t = i / 20;
    for (let k = 0; k < 5; k++) {
      const spin = (k / 5) * TURN + i * 1.1;
      const out = new THREE.Vector3(1, 0, 0).multiplyScalar(Math.cos(spin)).addScaledVector(back, Math.sin(spin));
      const long = 0.034 * (0.5 + Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5) * 0.7) * (1 - 0.45 * t ** 4);
      const side = ahead.clone().cross(out).multiplyScalar(0.0085);
      barbs.push(cloth(1, 2, (u, v) => q.clone().addScaledVector(out, long * v).addScaledVector(ahead, long * 0.75 * v * v).addScaledVector(side, (u * 2 - 1) * Math.sin(0.25 + v * 2.6)).add(new THREE.Vector3(0, -0.012 * v * v, 0)), { tint: (_, v) => 0.5 + 0.75 * v + 0.1 * Math.sin(i * 3 + k) }));
    }
  });
  const plume = kit.sew(barbs, stuffMaterial('felt', dyed(c.accent, 0.95, 0.95), { side: THREE.DoubleSide }));
  brass.push(new THREE.CylinderGeometry(0.006, 0.0085, 0.02, 10).translate(root.x, root.y - 0.004, root.z));
  return {
    parts: [kit.sew([bowl, hem, visor, ...lips, ...holes, ...cut], stuffMaterial('metal', new THREE.Color(0x9c8d78).lerp(new THREE.Color(c.main), 0.35).getHex(), { side: THREE.DoubleSide, roughness: 0.4 })), kit.sew(brass, stuffMaterial('metal', 0xb98f45, { roughness: 0.4 })), plume],
    hair: (q) => Math.min(1, smoothstep(low(Math.atan2(q.x, q.z - rest.z)) - q.y, -0.002, 0.012) + (form.ears.some((ear) => ear.outside(q) < 0.001 && q.y > form.crown.y + 0.02) ? 1 : 0)),
  };
};

/** Out from a hat's axis until it is clear of the ears, for what goes round them and not through. */
function roundEars(form: BodyForm, rest: Rest, p: THREE.Vector3, room = 0.003): THREE.Vector3 {
  const out = new THREE.Vector3(p.x, 0, p.z - rest.z).normalize();
  for (let i = 0; i < 40 && form.ears.some((ear) => ear.outside(p) < room); i++) p.addScaledVector(out, 0.002);
  return p;
}

/** A king's crown: beaten sheet gold to the skull's own oval, stones, and a velvet cap inside it. */
const crown: Fitted = (kit, c, form) => {
  const rest = restOn(form, { off: 0.003 });
  const POINTS = 8;
  const height = (a: number): number => {
    const t = (a / TURN) * POINTS;
    const near = Math.abs(t - Math.round(t)) * 2;
    return 0.034 + (Math.round(t) % 2 === 0 ? 0.05 : 0.026) * (1 - near) ** 1.8;
  };
  const wall = [[0, 0], [0, 0.35], [0, 0.7], [0, 1], [0.0022, 1], [0.0035, 0.6], [0.0035, 0]] as const;
  // How far each side leans out to go round the ears, eased round the ring.
  const lean = Array.from({ length: 80 }, (_, i) => {
    const a = (i / 80) * TURN;
    const p = rest.at(a, 0.004).setY(rest.height(a) + 0.034);
    return roundEars(form, rest, p).distanceTo(rest.at(a, 0.004).setY(p.y));
  });
  const eased = lean.map((_, i) => Math.max(...[-3, -2, -1, 0, 1, 2, 3].map((k) => lean[(i + k + 80) % 80]!)));
  const on = (a: number, y: number, more = 0): THREE.Vector3 => {
    const i = (((a / TURN) % 1) + 1) * 80;
    const l = lerp(eased[Math.floor(i) % 80]!, eased[Math.ceil(i) % 80]!, i % 1);
    const r = rest.radius(a) + y * 0.12 + l * smoothstep(y, 0.006, 0.036) + Math.max(0, y - 0.036) * (l > 0 ? 0.45 : 0.2) + more;
    return new THREE.Vector3(Math.sin(a) * r, rest.height(a) + y, rest.z + Math.cos(a) * r);
  };
  const sheet = cloth(80, wall.length - 1, (u, v) => {
    const a = u * TURN;
    const k = Math.round(v * (wall.length - 1));
    const [inward, up] = wall[k]!;
    return on(a, height(a) * up, 0.0035 - inward + 0.0006 * Math.sin(u * 190 + k * 1.7) * Math.cos(u * 71 - k * 2.3));
  }, { closed: true, flip: false, tint: (_, v) => (v < 0.5 ? 1 : 0.7) });
  const ring = (y: number, thick: number): THREE.BufferGeometry => cord(Array.from({ length: 48 }, (_, i) => on((i / 48) * TURN, y, 0.0035)), thick, { closed: true, sides: 5, tint: () => 0.8 });
  const gold: THREE.BufferGeometry[] = [sheet, ring(0.002, 0.0026), ring(0.03, 0.002)];
  const stones: THREE.BufferGeometry[] = [];
  const cut = (r: number): THREE.BufferGeometry => new THREE.LatheGeometry([[0.0001, -0.35], [1, 0], [0.98, 0.12], [0.6, 0.5], [0.0001, 0.5]].map(([x, y]) => new THREE.Vector2(x! * r, y! * r)), 8).toNonIndexed();
  for (let i = 0; i < POINTS; i++) {
    const a = (i / POINTS) * TURN;
    const tall = i % 2 === 0;
    const size = tall ? 0.0088 : 0.006;
    const at = on(a, 0.016, 0.0045);
    const place = new THREE.Matrix4().makeRotationY(a).setPosition(at);
    const gem = cut(size).rotateX(Math.PI / 2).scale(1, tall ? 1.25 : 1, 1).applyMatrix4(place);
    gem.computeVertexNormals();
    stones.push(dye(gem, tall ? tone(0x04552e) : tone(0x7d0718)));
    gold.push(dye(new THREE.TorusGeometry(size * 1.05, 0.0015, 3, 12).scale(1, tall ? 1.25 : 1, 1).applyMatrix4(place), 0.85));
    const tip = on(a, height(a) + 0.003, 0.002);
    gold.push(new THREE.SphereGeometry(tall ? 0.0058 : 0.0042, 8, 5).translate(tip.x, tip.y, tip.z));
    for (const k of [0.3, 0.7]) {
      const bead = on(a + (k * TURN) / POINTS, 0.016, 0.0045);
      gold.push(new THREE.OctahedronGeometry(0.0025, 0).translate(bead.x, bead.y, bead.z));
    }
  }
  const velvet = shell(form, rest, (v, a) => 0.001 + 0.012 * Math.sin(v * Math.PI * 0.8) + 0.0025 * Math.abs(Math.sin(a * 4)) * Math.sin(v * Math.PI), { round: 24, down: 4 });
  cutEars(velvet, form.ears, 0.001);
  const metal = new THREE.Color(0xffcf78).lerp(new THREE.Color(c.main), 0.35).getHex();
  return {
    parts: [
      kit.sew(gold, stuffMaterial('metal', metal, { roughness: 0.3, side: THREE.DoubleSide, worn: 0x6a4312 })),
      kit.sew(stones, kit.own(new THREE.MeshStandardMaterial({ roughness: 0.05, vertexColors: true, envMapIntensity: 1.4 }))),
      kit.sew([velvet], stuffMaterial('felt', 0x4a0d16)),
    ],
    hair: flattenUnder(form, rest),
  };
};

/** The swagman's fly hat: corks on strings all round, except where they would knock on the eyes. */
const cork: Fitted = (kit, c, form) => {
  const rest = restOn(form);
  const WIDE = 0.08;
  const sag = (p: THREE.Vector3, a: number): void => {
    const t = brimShare(p, a, rest, WIDE);
    const up = p.y - rest.height(a);
    if (up < 0.03) p.y -= t * t * (0.008 + 0.004 * Math.sin(a * 5 + 1) + 0.006 * Math.cos(a * 2));
    p.y -= smoothstep(up, 0.05, 0.08) * 0.012 * bump(Math.hypot(p.x, (p.z - rest.z) * 0.7), 0.03);
  };
  const crownOf: Turn[] = [{ k: 0.99, up: 0.03 }, { k: 0.95, up: 0.055 }, { k: 0.85, up: 0.077 }, { k: 0.65, up: 0.09 }, { k: 0.35, up: 0.094 }, { k: 0, up: 0.094 }];
  // Dust on what faces up, and years of thumbs along the edge.
  const felt = turned(rest, feltOutline(WIDE, crownOf), { round: 34, shape: sag, tint: (_, v, p) => 0.95 + 0.14 * Math.sin(p.x * 53 + 2) * Math.sin(p.z * 41 + p.y * 37) - 0.25 * bump(v - 0.29, 0.03), wear: (u, v) => 0.44 * bump(v - 0.29, 0.03) * (0.6 + 0.4 * Math.sin(u * 40)) });
  const cordage = [0, 1].map((k) => cord(Array.from({ length: 60 }, (_, i) => {
    const [a, w] = [(i / 60) * TURN, (i / 60) * TURN * 14 + k * Math.PI];
    const r = rest.radius(a) + 0.007 + 0.0016 * Math.cos(w);
    return new THREE.Vector3(Math.sin(a) * r, rest.height(a) + 0.012 + 0.0016 * Math.sin(w), rest.z + Math.cos(a) * r);
  }), 0.0022, { closed: true, sides: 4, tint: () => tone(0xb09a72) }));
  const holes = earholes([felt], form);
  for (const g of cordage) cutEars(g, form.ears);
  const hue = tone(dyed(c.main, 0.9, 0.85));
  const paint = felt.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < paint.count; i++) paint.setXYZ(i, paint.getX(i) * hue[0], paint.getY(i) * hue[1], paint.getZ(i) * hue[2]);
  for (const h of holes) dye(h, tone(0x3d2c1d));
  const hung = kit.sew([
    cord([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.0006, -0.018, 0), new THREE.Vector3(0, -0.036, 0)], 0.0008, { sides: 3, tint: () => tone(0xcfc4ae) }),
    dye(new THREE.CylinderGeometry(0.0062, 0.0075, 0.02, 7, 1).translate(0, -0.046, 0), tone(c.accent, 0.8)),
  ], stuffMaterial('wood', 0xffffff, { roughness: 0.9, grain: 1.6 }));
  const COUNT = 11;
  const places = Array.from({ length: COUNT }, (_, i) => {
    // None where it would hang before an eye.
    const a = 1.25 + (i / (COUNT - 1)) * (TURN - 2.5);
    const p = rest.at(a, WIDE - 0.002);
    sag(p, a);
    return p.setY(p.y - 0.001);
  });
  const corks = new THREE.InstancedMesh(hung.geometry, hung.material, COUNT);
  corks.frustumCulled = false;
  corks.castShadow = true;
  const [turn, at, q, one] = [new THREE.Euler(), new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)];
  const swing = (time: number, speed: number): void => {
    const much = 0.05 + Math.min(0.45, speed * 0.05);
    places.forEach((p, i) => corks.setMatrixAt(i, at.compose(p, q.setFromEuler(turn.set(Math.sin(time * 6.2 + i * 1.9) * much + Math.min(0.35, speed * 0.03), i, Math.cos(time * 5.1 + i * 2.3) * much * 0.7)), one)));
    corks.instanceMatrix.needsUpdate = true;
  };
  swing(0, 0);
  return { parts: [kit.sew([felt, ...cordage, ...holes], stuffMaterial('felt', 0xffffff, { worn: 0x1d140c })), corks], hair: flattenUnder(form, rest), animate: ({ time, speed }) => swing(time, speed) };
};

/** A school beanie of six panels with a propeller on a short stem, far enough forward to spin clear of the ears. */
const propeller: Fitted = (kit, c, form) => {
  const rest = restOn(form, { front: 0.05, back: 0.024 });
  const [red, yellow] = [tone(dyed(c.main, 0.85, 0.55)), tone(dyed(c.accent, 0.9, 0.75))];
  const off = (v: number, a: number): number => 0.005 + 0.007 * Math.sin(v * Math.PI * 0.85) - 0.0016 * bump(Math.abs(((a / TURN) * 6) % 1) - 0.5, 0.06) * Math.cos(v * 1.4);
  const cap = panelled(shell(form, rest, off, { round: 36, down: 8 }), rest, (a) => (Math.floor((a / TURN) * 6 + 6) % 2 ? red : yellow));
  const cuff = strap(ringOf(rest, { out: 0.001, up: 0.007 }, { count: 36 }), 0.015, 0.0045, { closed: true, tint: () => red });
  const holes = earholes([cap, cuff], form, red);
  const [height, REACH] = [0.034, 0.052];
  const root = summit(form, off(1, 0));
  const swept = (z: number): number => Math.min(...form.ears.flatMap((ear) => Array.from({ length: 12 }, (_, i) => ear.outside(new THREE.Vector3(root.x + Math.sin((i / 12) * TURN) * REACH, root.y + height, z + Math.cos((i / 12) * TURN) * REACH)))), 1);
  for (let i = 0; i < 40 && swept(root.z) < 0.006; i++) root.z += 0.002;
  root.y = onto(cap, new THREE.Vector3(root.x, root.y + 0.1, root.z), new THREE.Vector3(0, -1, 0))?.y ?? root.y;
  const steel = [
    cord([root.clone().setY(root.y - 0.006), root.clone().setY(root.y + height * 0.5), root.clone().setY(root.y + height)], 0.0026, { sides: 6 }),
    new THREE.CylinderGeometry(0.0075, 0.0105, 0.007, 16).translate(root.x, root.y + 0.001, root.z),
  ];
  const blades = [0, 1, 2].flatMap((k) =>
    [1, -1].map((face) => cloth(6, 4, (u, v) => {
      const r = 0.007 + u * (REACH - 0.007);
      const w = (v - 0.5) * 0.026 * Math.sin(0.35 + u * 2.35) ** 0.6;
      const tilt = 0.75 - u * 0.45;
      return new THREE.Vector3(r, w * Math.sin(tilt) + face * 0.0006, w * Math.cos(tilt)).applyAxisAngle(new THREE.Vector3(0, 1, 0), (k / 3) * TURN);
    }, { flip: face > 0, tint: () => (k === 0 ? yellow : k === 1 ? red : tone(0x2560a8)) })));
  const rotor = kit.sew([...blades, dye(new THREE.SphereGeometry(0.0075, 12, 8), yellow), dye(new THREE.CylinderGeometry(0.0045, 0.0045, 0.012, 10), 0.3)], kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28 })));
  rotor.position.set(root.x, root.y + height, root.z);
  return {
    parts: [kit.sew([cap, cuff, ...holes], stuffMaterial('felt', 0xffffff)), kit.sew(steel, stuffMaterial('metal', 0xb9b2a6, { roughness: 0.3 })), rotor],
    hair: flattenUnder(form, rest),
    animate: ({ dt, speed, grounded }) => (rotor.rotation.y += dt * (grounded ? 2 + speed * 1.5 : 22)),
  };
};

/** Colour a shell by its panels: every triangle on points of its own, so that a panel ends at its seam. */
function panelled(from: THREE.BufferGeometry, rest: Rest, colour: (a: number) => Tint): THREE.BufferGeometry {
  const g = from.toNonIndexed();
  g.userData = from.userData;
  from.dispose();
  const [at, paint] = [g.getAttribute('position'), g.getAttribute('color') as THREE.BufferAttribute];
  for (let i = 0; i < at.count; i += 3) {
    const x = (at.getX(i) + at.getX(i + 1) + at.getX(i + 2)) / 3;
    const z = (at.getZ(i) + at.getZ(i + 1) + at.getZ(i + 2)) / 3 - rest.z;
    const hue = colour(Math.atan2(x, z));
    for (let k = i; k < i + 3; k++) paint.setXYZ(k, hue[0] * paint.getX(k), hue[1] * paint.getY(k), hue[2] * paint.getZ(k));
  }
  g.setIndex([...Array(at.count).keys()]);
  return g;
}

/** A ball cap: six panels, a stiff peak with rows of stitching, and the club's star in gold thread. */
const clubcap: Fitted = (kit, c, form) => {
  const rest = restOn(form, { front: 0.046, back: 0.026 });
  const near = (a: number): number => Math.abs((((a / TURN) * 6 + 6.5) % 1) - 0.5);
  const off = (v: number, a: number): number => 0.0045 + 0.017 * Math.sin(v * Math.PI * 0.78) - 0.0016 * bump(near(a), 0.05) * (1 - v * v);
  const cap = shell(form, rest, off, { round: 36, down: 8, top: 0.004, tint: (u, v) => 1 - 0.3 * bump(near(u * TURN), 0.04) * (1 - v) });
  const HALF = 0.98;
  const peak = (u: number, t: number, lift = 0): THREE.Vector3 => {
    const a = (u * 2 - 1) * HALF;
    const foot = rest.at(a, 0.001);
    const long = 0.074 * Math.cos((u * 2 - 1) * 1.45) ** 0.55;
    const p = new THREE.Vector3(foot.x, foot.y + 0.002, foot.z + long * t);
    p.y -= (p.x / 0.09) ** 2 * 0.024 * t + t * t * 0.012;
    // At its ends it comes in along the temples, and lies on them.
    p.x *= 1 + 0.08 * t;
    if (form.offHead(p) < 0.006) form.onHead(p, 0.006);
    p.y += lift;
    return p;
  };
  const top = cloth(18, 5, (u, v) => peak(u, v, 0.0014), { flip: true });
  const under = cloth(18, 5, (u, v) => peak(u, v, -0.0014), { tint: () => 0.7 });
  const lip = cord(Array.from({ length: 30 }, (_, i) => peak(i / 29, 1)), 0.0019, { sides: 5 });
  const rows = [0.45, 0.68, 0.9].map((t) => stitches(Array.from({ length: 26 }, (_, i) => ({ p: peak(0.04 + (i / 25) * 0.92, t, 0.0016), n: new THREE.Vector3(0, 1, 0) })), { tint: 2.4, length: 0.004, gap: 0.004, wide: 0.0012 }));
  const holes = earholes([cap], form, 0.7);
  const button = summit(form, off(1, 0), 0.004);
  // The badge, sewn on the front panel and lying on its curve.
  const heart = new THREE.Vector3(0, lerp(rest.height(0), form.crown.y + 0.012, 0.52), form.middle.z);
  const laid = (x: number, y: number, up: number): THREE.Vector3 => {
    const p = onto(cap, heart, new THREE.Vector3(x / 0.09, y / 0.09, 1).normalize()) ?? heart.clone();
    return p.addScaledVector(p.clone().sub(heart).normalize(), up);
  };
  const star = Array.from({ length: 11 }, (_, i) => {
    const [a, r] = [(i / 10) * TURN, i % 2 ? 0.0062 : 0.0142];
    return [Math.sin(a) * r, Math.cos(a) * r] as const;
  });
  const badge = [
    cloth(10, 2, (u, v) => laid(star[Math.round(u * 10)]![0] * (1 - v), star[Math.round(u * 10)]![1] * (1 - v), 0.0008 + 0.0018 * v), { flip: true }),
    cord(Array.from({ length: 30 }, (_, i) => laid(Math.sin((i / 30) * TURN) * 0.0195, Math.cos((i / 30) * TURN) * 0.0195, 0.0012)), 0.0014, { closed: true, sides: 5, twist: 0.8 }),
  ];
  return {
    parts: [
      kit.sew([cap, top, under, lip, ...rows, ...holes, new THREE.SphereGeometry(0.0055, 10, 6).scale(1, 0.6, 1).translate(button.x, button.y, button.z)], stuffMaterial('canvas', dyed(c.main, 0.75, 0.95))),
      kit.sew(badge, stuffMaterial('canvas', dyed(c.accent, 0.95, 1), { roughness: 0.45, metalness: 0.35, side: THREE.DoubleSide })),
    ],
    hair: flattenUnder(form, rest),
  };
};

/** A miner's helmet: ribbed fibre shell, scuffed at the edge, with a lamp on a leather strap. */
const hardhat: Fitted = (kit, c, form) => {
  const rest = restOn(form, { front: 0.05, back: 0.034, off: 0.007 });
  const off = (v: number): number => 0.009 + 0.03 * Math.sin(v * Math.PI * 0.6);
  const scuff = (_: number, v: number, p: THREE.Vector3): number => 0.94 + 0.1 * Math.sin(p.x * 67 + p.y * 31) * Math.sin(p.z * 59) - 0.12 * (1 - v) ** 4;
  const bowl = shell(form, rest, off, { round: 36, down: 9, top: 0.018, tint: scuff });
  const position = bowl.getAttribute('position') as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const rib = (0.005 * bump(p.x, 0.008) + 0.003 * bump(Math.abs(p.x) - 0.026, 0.006)) * smoothstep(p.y - rest.height(0), 0.012, 0.03);
    position.setY(i, p.y + rib);
  }
  bowl.computeVertexNormals();
  const WIDE = 0.024;
  const droop = (q: THREE.Vector3, a: number): void => {
    const t = brimShare(q, a, rest, WIDE);
    q.z += t * 0.016 * Math.max(0, Math.cos(a)) ** 2;
    q.y -= t * 0.007;
  };
  const eave = turned(rest, [{ out: 0.002, up: -0.001 }, { out: WIDE, up: -0.002 }, { out: WIDE + 0.0018, up: 0.0005 }, { out: WIDE, up: 0.003 }, { out: 0.003, up: 0.004 }, { out: 0.001, up: 0.009 }], { round: 36, shape: droop, tint: () => 0.92, wear: (u, v) => (Math.abs(v - 0.4) < 0.15 ? 0.36 + 0.14 * Math.sin(u * 50) : 0) });
  const band = strap(Array.from({ length: 32 }, (_, i) => {
    const a = (i / 32) * TURN;
    const q = form.round(a, rest.height(a) + 0.02, off(0.3) + 0.003);
    return { p: q, n: form.headNormal(q) };
  }), 0.012, 0.0022, { closed: true, tint: () => tone(0x241a12) });
  const holes = earholes([bowl, eave, band], form, tone(0x2a2622));
  // The lamp, square on the front, a finger clear of the brim.
  const seat = form.round(0, rest.height(0) + 0.026, off(0.36) + 0.002);
  const aim = new THREE.Matrix4().makeRotationX(-0.12).setPosition(seat);
  const lamp = [
    dye(new THREE.CylinderGeometry(0.0195, 0.0165, 0.018, 22).rotateX(Math.PI / 2).translate(0, 0, 0.008).applyMatrix4(aim), tone(0x1a1a1c)),
    dye(new THREE.BoxGeometry(0.022, 0.026, 0.006).applyMatrix4(aim), tone(0x1a1a1c)),
  ];
  const bezel = [new THREE.TorusGeometry(0.0178, 0.0025, 6, 26).translate(0, 0, 0.0175).applyMatrix4(aim), new THREE.CylinderGeometry(0.0022, 0.0022, 0.009, 8).translate(0, 0.0235, 0.007).applyMatrix4(aim)];
  const lens = kit.own(new THREE.MeshStandardMaterial({ color: c.accent, roughness: 0.12, emissive: c.accent, emissiveIntensity: 2.2 }));
  const light = new THREE.Mesh(kit.geo(new THREE.SphereGeometry(0.0165, 18, 6, 0, TURN, 0, Math.PI / 2).scale(1, 0.32, 1).rotateX(Math.PI / 2).translate(0, 0, 0.0172).applyMatrix4(aim)), lens);
  const hue = tone(dyed(c.main, 0.85, 0.88));
  for (const g of [bowl, eave]) {
    const paint = g.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < paint.count; i++) paint.setXYZ(i, paint.getX(i) * hue[0], paint.getY(i) * hue[1], paint.getZ(i) * hue[2]);
  }
  return {
    parts: [kit.sew([bowl, eave, band, ...holes, ...lamp], stuffMaterial('leather', 0xffffff, { roughness: 0.42, grain: 0.45, worn: 0x7d6a45, side: THREE.DoubleSide })), kit.sew(bezel, stuffMaterial('metal', 0xb9b2a6, { roughness: 0.28 })), light],
    hair: flattenUnder(form, rest),
  };
};

/** Hollowed out and pulled down to the brow: ribs, a stalk, and a candle behind the grin. */
const pumpkin: Fitted = (kit, c, form) => {
  const rest = restOn(form, { front: 0.046, back: 0.03, off: 0.003 });
  const outline: Turn[] = [{ out: 0, up: 0.012 }, { out: 0.0005, up: 0 }, { out: 0.012, up: -0.004 }, { out: 0.03, up: 0.004 }, { out: 0.043, up: 0.022 }, { out: 0.048, up: 0.045 }, { out: 0.045, up: 0.068 }, { out: 0.034, up: 0.09 }, { out: 0.014, up: 0.106 }, { k: 0.72, up: 0.112 }, { k: 0.4, up: 0.107 }, { k: 0.12, up: 0.099 }, { k: 0, up: 0.097 }];
  const ribbed = (p: THREE.Vector3, a: number, step: number): void => {
    const deep = 0.0085 * Math.abs(Math.cos(a * 5.5)) ** 6 * smoothstep(step, 2, 5);
    const r = Math.hypot(p.x, p.z - rest.z) || 1;
    p.x -= (p.x / r) * Math.min(r, deep);
    p.z -= ((p.z - rest.z) / r) * Math.min(r, deep);
  };
  const flesh = turned(rest, outline, {
    round: 55,
    shape: ribbed,
    tint: (u, v, p) => 1 - 0.38 * Math.abs(Math.cos(u * TURN * 5.5)) ** 5 - 0.12 * smoothstep(v, 0.8, 1) + 0.06 * Math.sin(p.x * 120 + p.y * 60) * Math.sin(p.z * 90),
    wear: (u, v) => (v > 0.9 ? 0.3 : 0) + 0.25 * bump(Math.sin(u * 77) + Math.sin(v * 31 + u * 13), 0.12),
  });
  const holes = earholes([flesh], form, 0.5);
  /** On the rind in front: across and up from the middle of the face, in metres. */
  const rind = (x: number, y: number, over: number): THREE.Vector3 => {
    const up = 0.045 + y;
    let k = 3;
    while (k < 8 && outline[k + 1]!.up < up) k++;
    const [lo, hi] = [outline[k]!, outline[k + 1]!];
    const out = lerp(lo.out!, hi.out!, clamp((up - lo.up) / (hi.up - lo.up), 0, 1));
    const a = x / (rest.radius(0) + out);
    const r = rest.radius(a) + out + over;
    const p = new THREE.Vector3(Math.sin(a) * r, rest.height(a) + up, rest.z + Math.cos(a) * r);
    ribbed(p, a, 5);
    return p;
  };
  const grin = [[-0.05, 0.006], [-0.034, -0.006], [-0.026, 0.001], [-0.017, -0.012], [0.017, -0.012], [0.026, 0.001], [0.034, -0.006], [0.05, 0.006], [0.03, -0.026], [0.012, -0.031], [0.007, -0.023], [-0.007, -0.023], [-0.012, -0.031], [-0.03, -0.026]] as const;
  const cuts = [[[-0.046, 0.017], [-0.013, 0.017], [-0.026, 0.041]], [[0.013, 0.017], [0.046, 0.017], [0.026, 0.041]], [[-0.007, 0.006], [0.007, 0.006], [0, 0.0165]], grin].map((points) => {
    const g = new TessellateModifier(0.009, 4).modify(new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y! - 0.004)))));
    const at = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < at.count; i++) at.setXYZ(i, ...rind(at.getX(i), at.getY(i), 0.0012).toArray());
    g.computeVertexNormals();
    return g;
  });
  // The cut edge, pale and wet.
  const edges = [[[-0.046, 0.017], [-0.013, 0.017], [-0.026, 0.041]], [[0.013, 0.017], [0.046, 0.017], [0.026, 0.041]], grin].map((points) => {
    const line = points.flatMap(([x, y], i) => {
      const [x2, y2] = points[(i + 1) % points.length]!;
      return [0, 1, 2].map((k) => rind(lerp(x!, x2!, k / 3), lerp(y!, y2!, k / 3) - 0.004, 0.0012));
    });
    return cord(line, 0.0013, { closed: true, sides: 4, tint: () => tone(0xd98a2e) });
  });
  const lit = kit.own(new THREE.MeshStandardMaterial({ color: 0x2a1000, emissive: c.accent, emissiveIntensity: 2 }));
  const top = new THREE.Vector3(0, rest.height(0) - 0.004 + 0.092, rest.z);
  const stalk = cloth(10, 5, (u, v) => {
    const [a, t] = [u * TURN, v];
    const r = lerp(0.0175, 0.0075, t ** 0.5) * (1 + 0.18 * Math.cos(a * 5)) * (v === 1 ? 0.6 : 1);
    return new THREE.Vector3(Math.sin(a) * r + 0.012 * t * t, top.y + t * 0.038, top.z + Math.cos(a) * r - 0.006 * t);
  }, { closed: true, tint: (u, v) => tone(0x5d6632, 0.8 + 0.3 * Math.cos(u * TURN * 5) + 0.2 * v) });
  const cap = dye(new THREE.CylinderGeometry(0.0055, 0.0055, 0.001, 10).translate(top.x + 0.012, top.y + 0.038, top.z - 0.006), tone(0xa89a62));
  const hue = tone(dyed(c.main, 0.95, 0.9));
  const paint = flesh.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < paint.count; i++) paint.setXYZ(i, paint.getX(i) * hue[0], paint.getY(i) * hue[1], paint.getZ(i) * hue[2]);
  for (const h of holes) dye(h, tone(0xa35a1c));
  return {
    parts: [kit.sew([flesh, ...holes, ...edges, stalk, cap], stuffMaterial('leather', 0xffffff, { roughness: 0.4, grain: 0.35, worn: 0x8a5a20 })), kit.sew(cuts, lit)],
    hair: flattenUnder(form, rest),
    animate: ({ time }) => (lit.emissiveIntensity = 1.7 + 0.35 * Math.sin(time * 9) + 0.25 * Math.sin(time * 23.7)),
  };
};

/** Knitted: a folded cuff, stripes, and a bobble of cut wool between the ears. */
const beanie: Fitted = (kit, c, form) => {
  const rest = restOn(form, { front: 0.044, back: 0.012 });
  const [wool, pale] = [tone(dyed(c.main, 0.85, 0.8)), tone(dyed(c.accent, 0.6, 0.86))];
  const rib = (a: number): number => Math.cos(a * 24);
  const [front, back] = [rest.height(0), rest.height(Math.PI)];
  const level = (z: number): number => lerp(back, front, (z - rest.z + rest.radius(Math.PI)) / (rest.radius(0) + rest.radius(Math.PI)));
  const peak = summit(form, 0.012, 0.006);
  const tall = peak.y - level(peak.z);
  const cap = shell(form, rest, (v, a) => 0.007 + 0.013 * Math.sin(v * Math.PI * 0.8) + 0.0008 * rib(a) * (1 - v), {
    round: 36, down: 20, top: 0.006,
    // Knitted level, whatever the ears push it into: by how high a place is over the plane of the band.
    tint: (_, v, p) => {
      const h = (p.y - level(p.z)) / tall;
      const stripe = Math.min(1, Math.max(0, 1 - (Math.min(Math.abs(h - 0.47), Math.abs(h - 0.75)) - 0.055) / 0.02));
      return wool.map((w, k) => lerp(w, pale[k]!, v > 0.96 ? 0 : stripe)) as unknown as Tint;
    },
  });
  const cuff = turned(rest, [{ out: 0.001, up: -0.002 }, { out: 0.006, up: -0.0035 }, { out: 0.0095, up: 0.002 }, { out: 0.0105, up: 0.012 }, { out: 0.0085, up: 0.021 }, { out: 0.003, up: 0.023 }], { round: 48, shape: (p, a, step) => {
    const r = Math.hypot(p.x, p.z - rest.z);
    const k = 1 + (0.0013 * rib(a) * (step > 0 && step < 5 ? 1 : 0)) / r;
    p.x *= k;
    p.z = rest.z + (p.z - rest.z) * k;
  }, tint: (u) => pale.map((x) => x * (0.88 + 0.12 * rib(u * TURN))) as unknown as Tint });
  const holes = earholes([cap, cuff], form, wool);
  const at = summit(form, 0.018, 0.006).add(new THREE.Vector3(0, 0.02, 0.012));
  const bobble = kit.sew([
    dye(new THREE.IcosahedronGeometry(0.019, 1), pale),
    ...Array.from({ length: 70 }, (_, i) => {
      const y = 1 - ((i + 0.5) / 70) * 2;
      const a = i * 2.39996;
      const out = new THREE.Vector3(Math.sin(a) * Math.sqrt(1 - y * y), y, Math.cos(a) * Math.sqrt(1 - y * y));
      return dye(new THREE.ConeGeometry(0.0042, 0.0125, 3, 1, true).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), out)).translate(out.x * 0.0225, out.y * 0.0225, out.z * 0.0225), pale.map((x) => x * (0.82 + 0.3 * ((i * 0.618) % 1))) as unknown as Tint);
    }),
  ], stuffMaterial('felt', 0xffffff, { roughness: 1 }));
  bobble.position.copy(at);
  return {
    parts: [kit.sew([cap, cuff, ...holes], stuffMaterial('knit', 0xffffff)), bobble],
    hair: flattenUnder(form, rest),
    animate: ({ time, speed }) => bobble.rotation.set(Math.sin(time * 8) * Math.min(0.3, speed * 0.04), 0, Math.cos(time * 6.3) * Math.min(0.2, speed * 0.03)),
  };
};

/** One flower, facing +Z at the origin: cupped petals, darker at the throat, pale and ruffled at the edge. */
function bloom({ petals, size, hue, throat, cup, ruffle = 0, fine = 3, spin = 0 }: { petals: number; size: number; hue: Tint; throat: Tint; cup: number; ruffle?: number; fine?: number; spin?: number }): THREE.BufferGeometry[] {
  return Array.from({ length: petals }, (_, k) => {
    const turn = new THREE.Matrix4().makeRotationZ((k / petals) * TURN + spin);
    return cloth(fine + 1, fine, (u, v) => {
      const across = u * 2 - 1;
      const wide = (Math.PI / petals) * 1.25 * Math.sin(0.25 + v * 2.1) ** 0.7;
      const long = size * (v * (1 - 0.14 * across * across * v));
      const lift = cup * size * v * v + ruffle * size * Math.sin(across * 7 + k) * v * v + 0.03 * size * (k % 2);
      return new THREE.Vector3(Math.sin(across * wide) * long, Math.cos(across * wide) * long, lift + 0.12 * size * across * across * v).applyMatrix4(turn);
    }, {
      flip: true,
      tint: (u, v) => {
        const vein = 1 - 0.14 * Math.abs(Math.sin((u * 2 - 1) * 9)) * v;
        const t = smoothstep(v, 0.08, 0.42);
        return throat.map((x, i) => lerp(x, hue[i]! * (0.82 + 0.4 * v), t) * vein) as unknown as Tint;
      },
    });
  });
}

/** A leaf lying along +Y from the origin, folded on its rib. */
const sprig = (long: number, wide: number, green: Tint): THREE.BufferGeometry =>
  cloth(2, 4, (u, v) => new THREE.Vector3((u * 2 - 1) * wide * Math.sin(0.12 + v * 2.95) ** 0.8, v * long, Math.abs(u * 2 - 1) * wide * 0.4 - long * 0.35 * v * v), { flip: true, tint: (u, v) => green.map((x) => x * (u === 0.5 ? 1.35 : 0.9) * (0.8 + 0.35 * v)) as unknown as Tint });

/** Stems wound round one another and round the ears, on the skull. */
function wreath(form: BodyForm, rest: Rest, strands: number, thick: number, tints: readonly Tint[]): { on: (a: number, out?: number, up?: number) => THREE.Matrix4; stems: THREE.BufferGeometry[] } {
  const line = (a: number, out: number, up: number): THREE.Vector3 => roundEars(form, rest, rest.at(a, out).setY(rest.height(a) + up), 0.003 + out * 0.6);
  return {
    on: (a, out = 0.008, up = 0.006) => new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationX(-0.3)).setPosition(line(a, out, up)),
    stems: Array.from({ length: strands }, (_, k) =>
      cord(thread(Array.from({ length: 48 }, (__, i) => {
        const [a, w] = [(i / 48) * TURN, (i / 48) * TURN * 8 + (k * TURN) / strands];
        return line(a, 0.0045 + 0.0032 * Math.cos(w), 0.006 + 0.0035 * Math.sin(w));
      }), 56, true), thick, { closed: true, sides: 4, tint: () => tints[k % tints.length]! })),
  };
}

/** Hibiscus on a plaited vine. */
const flowers: Fitted = (kit, c, form) => {
  const rest = restOn(form, { off: 0.0025 });
  const { on, stems } = wreath(form, rest, 3, 0.0021, [tone(0x4c5a2a), tone(0x6b5a34, 0.8)]);
  const parts: THREE.BufferGeometry[] = [...stems];
  const hues = [tone(dyed(c.main, 0.95, 0.8)), tone(dyed(0xf2734a, 0.95, 0.85)), tone(dyed(c.main, 0.75, 1.1))];
  const COUNT = 7;
  for (let i = 0; i < COUNT; i++) {
    const a = (i / COUNT) * TURN;
    const size = i === 0 ? 0.034 : 0.027 + 0.004 * ((i * 0.618) % 1);
    const place = on(a, 0.013, 0.012);
    for (const g of bloom({ petals: 5, size, hue: hues[i % 3]!, throat: tone(0x5c0a1c), cup: 0.42, ruffle: 0.05, fine: 3, spin: i })) parts.push(g.applyMatrix4(place));
    // The hibiscus's long pistil, dusted with pollen.
    parts.push(cord([new THREE.Vector3(), new THREE.Vector3(0, 0.002, size * 0.6), new THREE.Vector3(0, 0.006, size * 1.05)], 0.0011, { sides: 4, tint: () => tone(0xe8b0a0) }).applyMatrix4(place));
    for (let k = 0; k < 7; k++) parts.push(dye(new THREE.OctahedronGeometry(0.0017).translate(Math.sin(k * 2.4) * 0.0028, 0.004 + Math.cos(k * 2.4) * 0.0028, size * (0.7 + k * 0.05)).applyMatrix4(place), tone(c.accent, 0.95)));
    for (const side of [-1, 1]) parts.push(sprig(0.034, 0.0095, tone(0x2f5a24)).applyMatrix4(on(a + side * 0.3, 0.008, 0.006).multiply(new THREE.Matrix4().makeRotationZ(side * -1.25))));
  }
  return { parts: [kit.sew(parts, stuffMaterial('leather', 0xffffff, { side: THREE.DoubleSide, roughness: 0.6, grain: 0.35 }))], hair: flattenUnder(form, rest) };
};

/** Spring flowers of four kinds, woven in with their leaves, the biggest over the brow. */
const garland: Fitted = (kit, c, form) => {
  const rest = restOn(form, { off: 0.0025 });
  const green = tone(dyed(c.main, 0.8, 0.85));
  const { on, stems } = wreath(form, rest, 3, 0.0016, [green, tone(0x556b33)]);
  const parts: THREE.BufferGeometry[] = [...stems];
  const hues = [tone(dyed(c.accent, 0.8, 0.9)), tone(0xece6d8), tone(dyed(0xf2c14e, 0.9, 0.95)), tone(dyed(0xa884cf, 0.75, 0.9))];
  const COUNT = 15;
  for (let i = 0; i < COUNT; i++) {
    const a = (i / COUNT) * TURN;
    const size = 0.0125 + 0.007 * Math.max(0, Math.cos(a)) + 0.003 * ((i * 0.618) % 1);
    const place = on(a, 0.009, 0.006 + 0.005 * Math.sin(i * 2.3));
    const kind = (i * 7) % 4;
    for (const g of bloom({ petals: kind === 1 ? 8 : 5, size, hue: hues[kind]!, throat: kind === 3 ? tone(0x4c2370) : tone(0xb98a2a), cup: 0.3 + 0.1 * (i % 3), fine: 2, spin: i })) parts.push(g.applyMatrix4(place));
    parts.push(dye(new THREE.SphereGeometry(size * 0.2, 7, 4).scale(1, 1, 0.6).translate(0, 0, size * 0.1).applyMatrix4(place), tone(0xd39a1e)));
    parts.push(sprig(0.022, 0.0062, green).applyMatrix4(on(a + 0.18, 0.006, 0.005).multiply(new THREE.Matrix4().makeRotationZ(Math.sin(i * 1.7) * 1.5 + (i % 2 ? Math.PI : 0)))));
  }
  return { parts: [kit.sew(parts, stuffMaterial('leather', 0xffffff, { side: THREE.DoubleSide, roughness: 0.65, grain: 0.35 }))], hair: flattenUnder(form, rest) };
};

export const HATS: Record<string, Fitted> = { leaf, brim, stockman, tricorn, patrol, dome, helm, crown, cork, propeller, clubcap, hardhat, pumpkin, beanie, flowers, garland };
