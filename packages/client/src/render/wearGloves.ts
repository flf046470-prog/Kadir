import * as THREE from 'three';

import { gloveDistance, gloveGeometry, laceGeometry, leatherTextures } from './gloves.js';
import { cloth, cord, dye, stitches, stuffMaterial, tone, type Lie, type Tint } from './wearCloth.js';
import type { BodyForm } from './wearForm.js';
import { dyed, shade, type Colors, type Kit } from './wearKit.js';
import { CUFF, trunkOf, WRIST } from './wearTrunk.js';

/**
 * What is worn on the hands, one object a hand, in the hand's own frame (`gloves.ts`). Cut to the hands
 * a tracked player is drawn with (`HandRig`); a paw is smaller, and `Avatar` hangs them on it by its measure.
 */
export type Pair = (kit: Kit, colors: Colors, hands: number, form: BodyForm) => { node: THREE.Object3D; handNodes: THREE.Object3D[] };

const TURN = Math.PI * 2;
const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** Metres round the arm at an angle from the back of the hand, for a cuff `r` wide on a round wrist. */
type Wrist = (r: number, z: number, angle: number) => number;

const pair = (hands: number, form: BodyForm, one: (left: boolean, wrist: Wrist) => THREE.Object3D[]): ReturnType<Pair> => ({
  node: new THREE.Group(),
  handNodes: Array.from({ length: hands }, (_, i) => {
    // Let out to the arm it closes on, and never tighter than a tracked player's own; its lip goes to the skin.
    const { wrist } = trunkOf(form).paws[i === 0 ? 0 : 1]!;
    return new THREE.Group().add(...one(i === 0, (r, z, angle) => r + (1 - THREE.MathUtils.smoothstep(z, CUFF, -0.09)) * (r < 0.04 ? wrist(angle) - 0.002 - r : Math.max(wrist(angle), WRIST - 0.004) - 0.052)));
  }),
});

/** The stuffed hand, its cloth measured in metres and coloured from where each point is. */
function hand(left: boolean, scale: number, tint: (p: THREE.Vector3) => Tint, wear: (p: THREE.Vector3) => number = () => 0): THREE.BufferGeometry {
  const g = gloveGeometry(left, scale);
  const [at, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
  const [color, worn] = [new Float32Array(at.count * 3), new Float32Array(at.count)];
  const p = v3(0, 0, 0);
  for (let i = 0; i < at.count; i++) {
    uv.setXY(i, uv.getX(i) * 0.42 * scale, uv.getY(i) * -0.36 * scale);
    p.fromBufferAttribute(at, i).divideScalar(scale);
    color.set(tint(p), i * 3);
    worn[i] = wear(p);
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('aWear', new THREE.BufferAttribute(worn, 1));
  g.userData.metres = true;
  return g;
}

/** A sleeve round the wrist from `[radius, along]` places: as wide as the arm however small the hand, and as long as `scale` says. */
function sleeve(profile: readonly (readonly [number, number])[], wrist: Wrist, scale: number, tint: (u: number, v: number) => Tint, { round = 30, rib = 0 }: { round?: number; rib?: number } = {}): THREE.BufferGeometry {
  return cloth(round, profile.length - 1, (u, v) => {
    const [r, z] = profile[Math.round(v * (profile.length - 1))]!;
    const k = wrist(r, z * scale, -u * TURN) + (rib && r > 0.045 ? (Math.round(u * round) % 2) * rib : 0);
    return v3(-Math.sin(u * TURN) * k, Math.cos(u * TURN) * k, z * scale);
  }, { closed: true, tint });
}

/** Where the skin of a glove is on the palm's side of a place, and which way it faces. */
function palm(x: number, z: number): Lie {
  let y = -0.12;
  for (let i = 0; i < 40; i++) y += Math.max(0, gloveDistance(x, y, z)) * 0.8;
  const e = 0.002;
  const n = v3(gloveDistance(x + e, y, z) - gloveDistance(x - e, y, z), gloveDistance(x, y + e, z) - gloveDistance(x, y - e, z), gloveDistance(x, y, z + e) - gloveDistance(x, y, z - e)).normalize();
  return { p: v3(x, y, z), n };
}

const ROLLED = [[0.036, -0.165], [0.05, -0.172], [0.058, -0.168], [0.0605, -0.16], [0.058, -0.151], [0.0555, -0.146], [0.054, -0.118], [0.0555, -0.115], [0.0575, -0.112], [0.0575, -0.084], [0.0555, -0.081], [0.052, -0.074], [0.047, -0.06]] as const;

/** Knitted mitts with a ribbed cuff, and rows of rubber dots on the palm. */
const gloves: Pair = (kit, c, hands, form) => {
  const S = 0.78;
  const [wool, rib] = [tone(dyed(c.main, 0.85, 0.8)), tone(dyed(c.accent, 0.8, 0.7))];
  const knit = stuffMaterial('knit', 0xffffff);
  const rubber = kit.mat(0x2a2d31, { flatShading: false, roughness: 0.6 });
  const dots: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 24; i++) {
    const [x, z] = [((i % 5) - 2) * 0.023 + (Math.floor(i / 5) % 2) * 0.011 - 0.006, -0.02 + Math.floor(i / 5) * 0.026];
    const { p, n } = palm(x, z);
    if (n.y < -0.35) dots.push(new THREE.SphereGeometry(0.0055, 5, 3).scale(1, 1, 0.5).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), n)).translate(p.x, p.y, p.z).scale(S, S, S));
  }
  const cuff = [[0.036, -0.139], [0.05, -0.145], [0.056, -0.139], [0.057, -0.112], [0.056, -0.076], [0.054, -0.046], [0.044, -0.032]] as const;
  return pair(hands, form, (left, wrist) => {
    const made = kit.sew([hand(left, S, () => wool), sleeve(cuff, wrist, 1, (u) => rib.map((t) => t * (Math.round(u * 56) % 2 ? 1.05 : 0.68)) as unknown as Tint, { round: 56, rib: 0.0024 })], knit);
    return [made, kit.sew(dots.map((d) => (left ? d.clone().scale(-1, 1, 1) : d.clone())).map((d) => (left ? turnedOut(d) : d)), rubber)];
  });
};

/** A mirrored part's faces look inwards until they are turned. */
function turnedOut(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.index!.array.reverse();
  return g;
}

/** The laces drawn down onto the cuff they close. */
function laced(wrist: Wrist): THREE.BufferGeometry {
  const g = laceGeometry().scale(1, 1, 0.843);
  const at = g.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const r = Math.hypot(x, y);
    const k = wrist(r, z, Math.atan2(x, y)) / r;
    at.setXY(i, x * k, y * k);
  }
  return g;
}

/** A padded glove of the ring: grained hide, a wrapped cuff and its laces. */
function ring(kit: Kit, hands: number, form: BodyForm, hide: THREE.Material, wrap: Tint, lace: Tint): ReturnType<Pair> {
  const leather = stuffMaterial('leather', 0xffffff, { roughness: 0.5, worn: 0x8b7a63 });
  const LONG = 0.843;
  return pair(hands, form, (left, wrist) => {
    // Stitched round where the cuff's strap is sewn down, and a tab on the inside of the wrist.
    const round = (z: number): Lie[] => Array.from({ length: 32 }, (_, i) => {
      const a = (i / 32) * TURN;
      const r = wrist(0.0578, z * LONG, a);
      return { p: v3(Math.sin(a) * r, Math.cos(a) * r, z * LONG), n: v3(Math.sin(a), Math.cos(a), 0) };
    });
    const parts = [
      sleeve(ROLLED, wrist, LONG, (_, v) => (v < 0.4 ? wrap : (wrap.map((t) => t * 0.93) as unknown as Tint))),
      stitches(round(-0.108), { length: 0.009, gap: 0.006, closed: true, tint: lace }),
      stitches(round(-0.088), { length: 0.009, gap: 0.006, closed: true, tint: lace }),
      dye(laced(wrist), lace),
    ];
    return [kit.mesh(kit.geo(gloveGeometry(left)), hide), kit.sew(parts, leather)];
  });
}

const boxing: Pair = (kit, c, hands, form) => ring(kit, hands, form, kit.mat(dyed(c.main, 0.95, 0.92), { flatShading: false, roughness: 0.36, ...leatherTextures() }), tone(0xe9e4d6), tone(0x1b1b1d));

const goldgloves: Pair = (kit, c, hands, form) => ring(kit, hands, form, kit.mat(shade(c.main, 0.08), { flatShading: false, roughness: 0.3, metalness: 0.8, ...leatherTextures() }), tone(shade(c.accent, 0.06)), tone(0xe8d6a4));

/** A pressure suit's glove: white cloth, grey rubber where it grips, a bellows and a locking ring. */
const spacegloves: Pair = (kit, c, hands, form) => {
  const S = 0.86;
  const [white, grey, blue] = [tone(dyed(c.main, 0.6, 0.95)), tone(0x5b6167), tone(dyed(c.accent, 0.9, 0.9))];
  const suit = stuffMaterial('canvas', 0xffffff);
  const metal = stuffMaterial('metal', 0xb9bec4, { roughness: 0.3, grain: 0.5 });
  const bellows = Array.from({ length: 11 }, (_, i) => [i % 2 ? 0.0535 : 0.0605, -0.066 - i * 0.0062] as const).toReversed();
  return pair(hands, form, (left, wrist) => {
    const glove = hand(left, S, (p) => (p.y < -0.03 && p.z > -0.05 ? grey : Math.abs(p.z - 0.012) < 0.004 || Math.abs(p.z - 0.06) < 0.004 ? (white.map((t) => t * 0.78) as unknown as Tint) : white));
    const cuff = sleeve([[0.036, -0.17], [0.054, -0.174], [0.058, -0.17], [0.058, -0.148], ...bellows, [0.046, -0.055]], wrist, S * 0.98, (_, v) => (v > 0.02 && v < 0.2 ? blue : white), { round: 32 });
    const lock = [-0.143, -0.134].map((z) => cord(Array.from({ length: 32 }, (_, i) => {
      const [a, r] = [(i / 32) * TURN, wrist(0.061, z * S, (i / 32) * TURN)];
      return v3(Math.sin(a) * r, Math.cos(a) * r, z * S);
    }), 0.0036, { closed: true, sides: 4 }));
    const latch = new THREE.BoxGeometry(0.018, 0.009, 0.022).translate(0, wrist(0.064, -0.1385 * S, 0), -0.1385 * S);
    return [kit.sew([glove, cuff], suit), kit.sew([...lock, latch], metal)];
  });
};

export const GLOVES: Record<string, Pair> = { gloves, boxing, goldgloves, spacegloves };
