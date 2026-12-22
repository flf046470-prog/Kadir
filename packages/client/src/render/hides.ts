import { fractalNoise2 } from '@kc/core';
import * as THREE from 'three';

/**
 * The colours of real animals, laid on by where a point is on the body.
 *
 * The generator gives a sculpt four flat paints, and a fox in two flat oranges is a toy however good
 * its fur. No wild coat is one colour: it is dark along the back and pale underneath, and every
 * species has marks of its own: a fox's black stockings, a raccoon's mask, the white of a tiger's
 * brow. Those are painted here, from photographs of each animal, over the sculpt's own paint, which
 * still says where its belly and its paws are.
 */
export interface Place {
  p: THREE.Vector3;
  n: THREE.Vector3;
  /** How much of each of the sculpt's paints is here, 0..1. */
  belly: number;
  accent: number;
  dark: number;
  /** How far the bones whose names start so hold this point, 0..1. */
  bone(...names: string[]): number;
}

export interface Face {
  /** Between the eyes, and the tip of the nose. */
  eyes: THREE.Vector3;
  nose: THREE.Vector3;
  /** Half the distance between the eyes. */
  apart: number;
}

export interface Hide {
  colour: THREE.Color;
  /** Metres of hair standing here. */
  fur: number;
  /** 1 where there is none: a nose, a beak, a horn. */
  bare: number;
}

/** 0 below `a`, 1 above `b`, or the other way round where `a` is the larger. */
const ramp = (x: number, a: number, b: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const near = (p: THREE.Vector3, at: THREE.Vector3, r: number): number => 1 - ramp(p.distanceTo(at), r * 0.55, r);
const mark = (seed: number, p: THREE.Vector3, size: number): number => 0.5 + 0.5 * fractalNoise2(seed, Math.abs(p.x) * 1.3 + p.y * 0.7, p.z - p.y * 0.6 + Math.abs(p.x) * 0.4, size, 3, 0.55);
const next = new THREE.Color();

class Coat {
  readonly colour = new THREE.Color();
  constructor(hex: number) {
    this.colour.set(hex);
  }
  over(hex: number, amount: number): this {
    if (amount > 0) this.colour.lerp(next.set(hex), Math.min(1, amount));
    return this;
  }
}

const LIMBS = ['arm', 'front', 'back', 'thigh', 'shin', 'foot'];
const PAWS = ['frontpaw', 'backpaw', 'foot'];

/** Hair a species wears on its body; a head, a leg and a paw wear shares of it. */
const FUR: Readonly<Record<string, number>> = {
  kangaroo: 0.016, wolf: 0.034, fox: 0.032, tiger: 0.014, lion: 0.014, bear: 0.036, panda: 0.034, raccoon: 0.034, deer: 0.012, koala: 0.032,
};

type Paint = (at: Place, face: Face, c: Coat, extra: { fur: number; bare: number }) => void;

/** What each animal is before its marks: back, flank and belly. */
const GROUND: Readonly<Record<string, readonly [number, number, number]>> = {
  kangaroo: [0x8a5030, 0xa8714a, 0xd2c0a6],
  wolf: [0x3f3a35, 0x857a6b, 0xc9beac],
  fox: [0x834a20, 0xad6628, 0xe4ddd2],
  tiger: [0xa0662c, 0xba7f42, 0xeae2d4],
  frog: [0x4a5528, 0x66702f, 0xbdb890],
  penguin: [0x24262b, 0x2f3238, 0xe2e1da],
  lion: [0x94693a, 0xad8149, 0xcdb38a],
  bear: [0x4a2e1b, 0x6a4527, 0x5a3a22],
  panda: [0xddd8ca, 0xd8d2c2, 0xd8d2c2],
  raccoon: [0x3d372f, 0x6b6256, 0x8f8574],
  deer: [0x6f4025, 0x925a35, 0xbda483],
  koala: [0x6a5e55, 0x837d77, 0xcfc9be],
  shark: [0x3c464f, 0x515e68, 0xd4d6d2],
  raptor: [0x3f3a24, 0x6b6240, 0xaa9b72],
  dragon: [0x2a1a1a, 0x432622, 0x8c7050],
};

const MARKS: Readonly<Record<string, Paint>> = {
  kangaroo({ p, accent, belly, bone }, { eyes, nose }, c) {
    const head = bone('head', 'jaw');
    c.over(0x9d8069, head * 0.6);
    // The dark blaze of the muzzle, and the pale stripe from the mouth to the cheek under it.
    c.over(0x54453b, head * near(p, nose, 0.13) * 0.75);
    c.over(0xd9ccb8, head * ramp(eyes.y - p.y, 0.03, 0.07) * ramp(p.z, eyes.z - 0.1, eyes.z) * 0.8);
    c.over(0xc3a88a, bone('tail') * 0.55 + bone('arm') * 0.45);
    c.over(0x2f241d, accent * bone('arm') * 0.9);
    c.over(0xd2c0a6, belly * bone('spine', 'hips'));
    if (p.y > eyes.y + 0.1) c.over(0x6d5546, head * 0.5);
  },
  wolf({ p, n, bone }, { eyes, nose }, c, extra) {
    const head = bone('head', 'jaw');
    c.over(0x2e2a26, mark(3, p, 0.09) * ramp(n.y, 0, 0.7) * bone('spine', 'hips', 'neck', 'tail') * 0.6);
    c.over(0xa08c70, bone(...LIMBS) * 0.75);
    c.over(0x77675a, head * 0.6);
    // Pale cheeks and lips, a pale spot over each eye, a dark bridge.
    c.over(0xd8d0c2, head * ramp(eyes.y - 0.035 - p.y, 0, 0.05) * 0.9);
    c.over(0xc9bda9, head * near(p, eyes, 0.13) * ramp(p.y, eyes.y + 0.02, eyes.y + 0.05) * 0.8);
    c.over(0x4c423a, head * near(p, nose, 0.22) * ramp(n.y, 0.3, 0.8) * 0.7);
    c.over(0x1c1917, bone('tail4') * 0.9 + bone('tail3') * 0.35);
    extra.fur *= 1 + bone('neck') * 0.7 + bone('tail') * 0.8;
  },
  fox({ p, n, bone }, { eyes, nose }, c, extra) {
    const head = bone('head', 'jaw');
    c.over(0xe9e3d9, head * ramp(eyes.y - 0.03 - p.y, 0, 0.035) + bone('neck') * ramp(-n.y + n.z * 0.7, 0.1, 0.5));
    c.over(0xe9e3d9, head * near(p, nose, 0.12) * ramp(Math.abs(n.x), 0.35, 0.7) * 0.9);
    c.over(0x3d241a, head * near(p, eyes, 0.12) * ramp(p.z, eyes.z, eyes.z + 0.05) * ramp(Math.abs(p.x), 0.02, 0.05) * 0.5);
    // Black backs to the ears and black stockings.
    if (p.y > eyes.y + 0.1) c.over(0x1b1512, head * ramp(-n.z, -0.1, 0.4) + head * ramp(p.y, eyes.y + 0.2, eyes.y + 0.26) * 0.7);
    c.over(0x1b1512, bone(...LIMBS) * ramp(p.y, 0.5, 0.3));
    const grizzle = mark(5, p, 0.06);
    c.over(0x6b5748, bone('tail') * (0.35 + 0.45 * grizzle));
    c.over(0x2a201b, bone('tail2', 'tail3') * grizzle * 0.45);
    c.over(0xe9e3d9, bone('tail4') * ramp(p.y, 0.62, 0.48) + bone('tail4') * 0.35);
    extra.fur *= 1 + bone('tail') * 1.2 + bone('neck') * 0.5;
  },
  tiger({ p, n, bone }, { eyes, nose, apart }, c, extra) {
    const head = bone('head', 'jaw');
    const white = 0xefe8dc;
    // White over the eyes, on the cheeks and round the mouth.
    const eye = Math.hypot(Math.abs(p.x) - apart, (p.y - eyes.y - 0.045) * 1.2, (p.z - eyes.z) * 0.6);
    c.over(white, head * (1 - ramp(eye, 0.03, 0.055)));
    c.over(white, head * ramp(eyes.y - 0.045 - p.y, 0, 0.05) * ramp(Math.abs(n.x) + ramp(p.z, nose.z - 0.05, nose.z), 0.2, 0.6));
    c.over(white, bone(...LIMBS) * ramp(p.y, 0.16, 0.05) * 0.5);
    // The dark lines over each eye and back along the cheeks, and a brick-pink nose.
    const lines = Math.sin((p.y - eyes.y) * 170 + Math.abs(p.x) * 26 + (mark(53, p, 0.05) - 0.5) * 2.4);
    const brow = ramp(p.y, eyes.y + 0.06, eyes.y + 0.085);
    const jowl = ramp(eyes.z - p.z, 0.0, 0.05) * ramp(p.y, eyes.y - 0.2, eyes.y - 0.14);
    c.over(0x17120f, head * ramp(lines, 0.45, 0.75) * Math.max(brow * ramp(Math.abs(p.x), 0.01, 0.03), jowl) * 0.92);
    c.over(0x9c6455, near(p, nose, 0.045));
    if (p.y > eyes.y + 0.09) c.over(0x17120f, head * ramp(-n.z, 0.1, 0.5));
    extra.fur *= 1 + head * ramp(eyes.z - p.z, 0.05, 0.15) * 1.2;
  },
  frog({ p, n }, _, c) {
    const blotch = ramp(mark(7, p, 0.13), 0.55, 0.62) * ramp(n.y, -0.3, 0.2);
    c.over(0x23260f, blotch * 0.85);
    c.over(0x8b8f45, ramp(mark(11, p, 0.05), 0.55, 0.75) * 0.35);
    c.over(0x6e6a45, ramp(-n.y, 0, 0.5) * ramp(mark(13, p, 0.07), 0.5, 0.65) * 0.5);
  },
  penguin({ p, belly, accent, bone }, { eyes, nose }, c, extra) {
    const head = bone('head', 'jaw');
    const beak = head * ramp(p.z, eyes.z + 0.045, eyes.z + 0.075) * ramp(Math.abs(p.y - nose.y), 0.09, 0.05) * ramp(accent, 0.25, 0.6);
    // A Humboldt's: a white band back from the brow and down to the breast, and one dark one across it.
    const cheek = Math.hypot((p.y - eyes.y - 0.01) * 1.1, (p.z - eyes.z + 0.03) * 0.9);
    c.over(0x24262b, head * (1 - beak));
    c.over(0xe2e1da, head * ramp(Math.abs(cheek - 0.125), 0.028, 0.014) * ramp(Math.abs(p.x), 0.02, 0.06));
    const chest = belly * bone('spine', 'hips');
    c.over(0x24262b, chest * ramp(Math.abs(p.y - 1.0), 0.05, 0.028));
    c.over(0x24262b, chest * ramp(mark(17, p, 0.045), 0.66, 0.7) * 0.8);
    c.over(0xc58c86, beak * ramp(eyes.z + 0.13 - p.z, 0, 0.05));
    c.over(0x2a2a2c, beak * ramp(p.z, eyes.z + 0.09, eyes.z + 0.13));
    c.over(0x2c2a28, bone('foot') * 0.9);
    extra.bare = Math.max(extra.bare, beak, bone('foot'));
  },
  lion({ p, accent, bone }, { eyes, nose, apart }, c, extra) {
    const head = bone('head', 'jaw');
    const face = head * ramp(p.z, eyes.z - 0.11, eyes.z - 0.03) * ramp(Math.hypot(p.x, (p.y - eyes.y + 0.05) * 0.8), 0.17, 0.11);
    const mane = ramp(accent, 0.35, 0.65) * ramp(p.y, 0.85, 1.0) * (1 - face);
    c.over(0x6a3a1a, mane);
    // Nearly black at the throat and the ends, tawny round the face.
    c.over(0x1f140e, mane * Math.min(1, ramp(p.y, eyes.y - 0.05, eyes.y - 0.35) + mark(19, p, 0.08) * 0.5));
    c.over(0xa86a30, mane * ramp(p.y, eyes.y, eyes.y + 0.2) * 0.5);
    c.over(0xdccbaa, face * (near(p, nose, 0.1) * ramp(nose.y - p.y, -0.03, 0.02) + ramp(eyes.y - 0.12 - p.y, 0, 0.04)));
    const under = Math.hypot(Math.abs(p.x) - apart, p.y - eyes.y + 0.04);
    c.over(0xdccbaa, face * ramp(under, 0.035, 0.018) * 0.7);
    extra.fur = extra.fur * (1 - mane) + 0.05 * mane;
  },
  bear({ p, n, bone }, { nose }, c, extra) {
    const head = bone('head', 'jaw');
    c.over(0x8a6843, head * near(p, nose, 0.13) * 0.85);
    c.over(0x7d5733, ramp(mark(23, p, 0.16), 0.45, 0.75) * ramp(n.y, -0.2, 0.5) * 0.6);
    c.over(0x2b1b11, bone(...LIMBS) * ramp(p.y, 0.75, 0.55) * 0.75);
    extra.fur *= 1 - head * 0.2;
  },
  panda({ p, accent, bone }, { eyes, apart }, c) {
    const head = bone('head', 'jaw');
    const black = 0x16130f;
    c.over(black, ramp(accent, 0.3, 0.6) * (1 - head));
    if (p.y > eyes.y + 0.09) c.over(black, head * ramp(Math.abs(p.x), 0.1, 0.125));
    // Patches that hang outwards and down from the eyes, like tears.
    const dx = Math.abs(p.x) - apart - 0.012;
    const dy = p.y - eyes.y + 0.016;
    c.over(black, head * ramp(p.z, eyes.z - 0.1, eyes.z - 0.03) * ramp(Math.hypot((dx + dy * 0.55) * 1.35, dy - dx * 0.2), 0.05, 0.034));
    c.over(0xa99c82, ramp(mark(29, p, 0.2), 0.5, 0.8) * ramp(p.y, 1.1, 0.7) * (1 - accent) * 0.4);
  },
  raccoon({ p, bone }, { eyes, nose, apart }, c, extra) {
    const head = bone('head', 'jaw');
    c.over(0x9a9080, mark(31, p, 0.05) * 0.5 * (1 - head));
    const pale = 0xd9d3c6;
    const front = head * ramp(p.z, eyes.z - 0.1, eyes.z - 0.02);
    c.over(pale, front * near(p, nose, 0.1) * 0.95);
    // The mask, a pale brow over it and a dark line down the nose.
    const across = Math.abs(p.x) - apart;
    c.over(pale, front * ramp(Math.abs(p.y - eyes.y - 0.055 - across * 0.25), 0.026, 0.012) * ramp(Math.abs(p.x), 0.015, 0.03));
    c.over(0x15120f, front * ramp(Math.abs(p.y - eyes.y + 0.012 + Math.max(0, across) * 0.55), 0.044, 0.026) * ramp(Math.abs(p.x), 0.012, 0.03));
    c.over(0x2a241f, front * ramp(Math.abs(p.x), 0.016, 0.008) * ramp(p.y, nose.y + 0.01, nose.y + 0.04) * 0.9);
    const ring = 0.5 + 0.5 * Math.sin((p.z * 0.6 - p.y) * 62);
    c.over(0x15120f, bone('tail') * ramp(ring, 0.45, 0.6));
    c.over(0x1d1916, bone('arm') * ramp(Math.abs(p.x), 0.33, 0.39));
    extra.fur *= 1 + bone('tail') * 0.6;
  },
  deer({ p, n, accent, bone }, { eyes, nose }, c, extra) {
    const head = bone('head', 'jaw');
    const antler = ramp(accent, 0.3, 0.6) * ramp(p.y, eyes.y + 0.06, eyes.y + 0.1);
    c.over(0x5a3c28, bone('spine') * ramp(p.y, 1.0, 1.2) * (1 - antler) * 0.7);
    c.over(0x7a563c, head * (1 - antler) * 0.6);
    c.over(0x3d2b20, head * near(p, nose, 0.1) * ramp(n.y, -0.2, 0.5) * 0.7);
    c.over(0xcab79b, head * ramp(nose.y - 0.01 - p.y, 0, 0.03) * 0.8);
    c.over(0x4b3423, antler);
    c.over(0xb7a182, antler * ramp(p.y, 1.66, 1.78));
    extra.bare = Math.max(extra.bare, antler);
    extra.fur *= 1 + bone('spine') * ramp(p.y, 0.95, 1.15) * 1.4;
  },
  koala({ p, n, bone }, { eyes, nose }, c, extra) {
    const head = bone('head', 'jaw');
    c.over(0x8b8580, head * 0.8 + bone('arm') * 0.6);
    const ear = head * ramp(Math.abs(p.x), 0.13, 0.17) * ramp(p.y, eyes.y - 0.02, eyes.y + 0.04);
    c.over(0xd6d1c8, ear * ramp(n.z, 0, 0.5));
    // The nose is the face: long, black and leathery from between the eyes to the lip.
    const long = Math.hypot(p.x * 1.0, (p.y - (nose.y + eyes.y) / 2 + 0.012) * 0.52);
    const pad = head * ramp(p.z, eyes.z, eyes.z + 0.03) * ramp(long, 0.04, 0.028);
    c.over(0x1a1614, pad);
    c.over(0xcfc9be, head * ramp(nose.y - 0.035 - p.y, 0, 0.04) * 0.7);
    extra.bare = Math.max(extra.bare, pad);
    extra.fur *= 1 + ear * 1.4;
  },
  shark({ p, n, belly }, _, c) {
    // The line between slate and white is ragged and hard: the one coat that does not blend.
    c.over(0x3c464f, ramp(n.y, 0.1, 0.7) * (1 - ramp(belly, 0.4, 0.6)) * 0.8);
    c.over(0x2c343b, ramp(mark(37, p, 0.3), 0.5, 0.8) * (1 - belly) * 0.4);
  },
  raptor({ p, n }, _, c) {
    c.over(0x8d7f52, ramp(mark(41, p, 0.08), 0.5, 0.75) * 0.5);
    c.over(0x2b2718, ramp(n.y, 0.4, 0.95) * 0.5);
  },
  dragon({ p, accent, bone }, { eyes }, c, extra) {
    const head = bone('head', 'jaw');
    const wing = ramp(Math.abs(p.x), 0.3, 0.42) * ramp(accent, 0.3, 0.6) * (1 - bone('arm'));
    c.over(0x5e2620, wing * 0.85);
    const horn = head * ramp(accent, 0.3, 0.6) * ramp(p.y, eyes.y + 0.05, eyes.y + 0.1);
    c.over(0x1b1716, horn);
    c.over(0x9a8a70, horn * ramp(p.y, eyes.y + 0.25, eyes.y + 0.36) * 0.7);
    c.over(0x6a4a34, ramp(mark(43, p, 0.1), 0.5, 0.75) * (1 - horn) * 0.4);
    extra.bare = Math.max(extra.bare, horn);
  },
};

/** Animals whose nose is bare black skin; the rest have a beak, a snout of scales or none. */
const BLACK_NOSE = new Set(['kangaroo', 'wolf', 'fox', 'lion', 'bear', 'panda', 'raccoon', 'deer']);

export function hideAt(animalId: string, at: Place, face: Face): Hide {
  const [back, flank, under] = GROUND[animalId] ?? ([0x6b5a48, 0x8a7760, 0xc8bba4] as const);
  const { p, n, bone } = at;
  const c = new Coat(flank);
  c.over(back, ramp(n.y, 0.05, 0.75) * 0.85);
  c.over(under, Math.max(ramp(at.belly, 0.25, 0.7), animalId === 'panda' || animalId === 'bear' ? 0 : ramp(-n.y, 0.35, 0.9) * 0.6));
  const length = FUR[animalId] ?? 0;
  const head = bone('head', 'jaw');
  const extra = { fur: length * (1 - head * 0.55) * (1 - bone(...LIMBS) * 0.35) * (1 - bone(...PAWS) * 0.6), bare: 0 };
  MARKS[animalId]?.(at, face, c, extra);
  // The face is short-haired from the eyes forward, or the nose is lost in it.
  extra.fur *= 1 - 0.75 * head * ramp(p.z, face.eyes.z - 0.03, face.eyes.z + 0.03);
  if (BLACK_NOSE.has(animalId)) {
    const pad = near(p, face.nose, animalId === 'kangaroo' ? 0.045 : 0.036);
    c.over(0x120f0e, pad);
    extra.bare = Math.max(extra.bare, ramp(pad, 0.3, 0.7));
  }
  // Skin round an eye is dark on every one of them.
  const rim = Math.hypot(Math.abs(p.x) - face.apart, p.y - face.eyes.y, (p.z - face.eyes.z) * 0.7);
  c.over(0x120e0c, head * ramp(rim, 0.04, 0.02) * 0.85);
  // Patches a little lighter and darker, as any coat in the open is.
  c.colour.multiplyScalar(0.9 + 0.2 * mark(47, p, 0.22));
  return { colour: c.colour, fur: extra.fur * (1 - extra.bare), bare: extra.bare };
}
