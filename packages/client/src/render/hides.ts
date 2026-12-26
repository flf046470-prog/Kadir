import { fractalNoise2 } from '@kc/core';
import * as THREE from 'three';

/**
 * The kangaroo's coats, laid on by where a point is on its body.
 *
 * The generator gives the sculpt four flat paints, and an animal in four flat paints is a toy however
 * good its fur. No wild coat is one colour: it is dark along the back and pale underneath, with marks
 * of its own. The first eight are real animals, painted from what they look like; the rest are not. The
 * sculpt's own paint still says where its belly and its paws are.
 *
 * Heights and depths are the sculpt's own metres: feet at 0, eyes at 1.53, nose at z 0.67.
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

const LIMBS = ['arm', 'thigh', 'shin', 'foot'];

type Paint = (at: Place, face: Face, c: Coat, extra: { fur: number; bare: number }) => void;

/** Light that moves in a coat (`coat.ts`): the moderators' three and the founder's, and nobody else's. */
export type Glow = 'aurora' | 'magma' | 'nebula' | 'founder';

/** The founder's medal, on the sculpt's breast: its middle, and how far it reaches. */
export const CREST = { y: 1.2, radius: 0.082 };

/** Patterns drawn on the skin rather than painted at its points (`coat.ts`). */
export type Marks = 'quoll' | 'numbat' | 'neon' | 'bones' | 'snow';

export interface Fur {
  /** Back, flank and belly before the marks. The hands and the stand-in body wear these. */
  ground: readonly [number, number, number];
  /** Metres of hair on the body. */
  length: number;
  paint: Paint;
  iris?: number;
  stripe?: { every: number; colour: number };
  marks?: Marks;
  metal?: number;
  glow?: Glow;
}

/** The dark blaze of a red's muzzle and the pale stripe from its mouth to its cheek. */
function redFace({ p, bone }: Place, { eyes, nose }: Face, c: Coat, cheek: number, blaze: number): void {
  const head = bone('head', 'jaw');
  c.over(blaze, head * near(p, nose, 0.13) * 0.75);
  c.over(cheek, head * ramp(eyes.y - p.y, 0.03, 0.07) * ramp(p.z, eyes.z - 0.1, eyes.z) * 0.8);
}

/** Pale arms, dark hands and a pale front, which all of them have. */
function points({ p, accent, belly, bone }: Place, c: Coat, arm: number, hand: number, front: number, tail: number): void {
  c.over(tail, bone('tail') * 0.55);
  c.over(arm, bone('arm') * 0.45);
  c.over(hand, accent * bone('arm') * 0.9);
  c.over(front, belly * bone('spine', 'hips') * ramp(p.y, 0.3, 0.5));
}

export const FURS: Readonly<Record<string, Fur>> = {
  red: {
    ground: [0x74432a, 0x986240, 0xc2ae94],
    length: 0.016,
    paint(at, face, c) {
      const { p, n, bone } = at;
      const head = bone('head', 'jaw');
      const body = bone('spine', 'hips');
      // Darker down the middle of the back; the shoulders and the back of the neck are the reddest.
      c.over(0x5c3826, body * ramp(Math.abs(p.x), 0.11, 0.01) * ramp(-n.z + n.y, 0.2, 0.9) * 0.7);
      c.over(0xa35f36, body * ramp(p.y, 0.95, 1.15) * ramp(-n.z, -0.5, 0.3) * 0.5);
      c.over(0x85705f, head * 0.7);
      redFace(at, face, c, 0xcabba5, 0x5a4a40);
      points(at, c, 0xb0967b, 0x2f241d, 0xc2ae94, 0xb0967b);
      // The backs of the ears are grey, the scoop pale skin under thin hair.
      if (p.y > face.eyes.y + 0.09) c.over(n.z > 0.1 ? 0xb99c8a : 0x6d5a4d, head * 0.75);
    },
  },
  grey: {
    ground: [0x5f574e, 0x8b8379, 0xc9c2b6],
    length: 0.022,
    paint(at, face, c) {
      const { p, bone } = at;
      c.over(0x746b60, mark(3, p, 0.09) * bone('spine', 'hips') * 0.4);
      redFace(at, face, c, 0xa39a8e, 0x5b534b);
      points(at, c, 0x9d958a, 0x241f1b, 0xc9c2b6, 0x7a7268);
      // An eastern grey's tail ends black.
      c.over(0x1d1916, bone('tail4') * 0.95 + bone('tail3') * 0.5);
    },
  },
  western: {
    ground: [0x3b2c21, 0x5d4a3a, 0x9c8a74],
    length: 0.024,
    paint(at, face, c) {
      const { p, bone } = at;
      const head = bone('head', 'jaw');
      c.over(0x33271e, head * 0.75);
      c.over(0x1f1712, head * near(p, face.nose, 0.18) * 0.8);
      // Pale tufts in the ears.
      if (p.y > face.eyes.y + 0.1) c.over(0xa89a86, head * ramp(at.n.z, 0.2, 0.7) * 0.7);
      points(at, c, 0x6f5b48, 0x17110d, 0x9c8a74, 0x4b3a2d);
    },
  },
  blue: {
    ground: [0x5c6770, 0x7f8a93, 0xe0ddd6],
    length: 0.015,
    paint(at, face, c) {
      redFace(at, face, c, 0xe6e2da, 0x4f5358);
      points(at, c, 0xb3b4b2, 0x2c2a2a, 0xe0ddd6, 0xc2bfb8);
      // Where the red shows through a doe's shoulders.
      c.over(0x9a7f6e, at.bone('spine') * mark(5, at.p, 0.2) * ramp(at.p.y, 1.0, 1.25) * 0.5);
    },
  },
  wallaby: {
    ground: [0x7a6d5c, 0x9c8d78, 0xe9e2d4],
    length: 0.02,
    paint(at, face, c) {
      const { p, n, bone } = at;
      const body = bone('spine', 'hips');
      points(at, c, 0xc07328, 0x6a3a18, 0xe9e2d4, 0xc07328);
      c.over(0xc07328, bone(...LIMBS) * 0.85);
      // A dark line down the back, a white one along the side, and a rust ear.
      c.over(0x3d2c1f, body * ramp(Math.abs(p.x), 0.05, 0.02) * ramp(-n.z, -0.2, 0.3));
      const side = p.y - 0.78 - (p.z + 0.1) * 0.75;
      c.over(0xf1ece1, body * ramp(Math.abs(side), 0.05, 0.028) * ramp(Math.abs(n.x), 0.45, 0.75));
      if (p.y > face.eyes.y + 0.09) c.over(0xc07328, bone('head'));
      c.over(0xf1ece1, bone('head', 'jaw') * ramp(Math.abs(p.y - face.eyes.y + 0.05), 0.026, 0.014) * ramp(Math.abs(p.x), 0.02, 0.04));
      c.over(0x54361f, bone('tail') * ramp(Math.sin((p.y - p.z * 0.7) * 48), 0.0, 0.35));
    },
  },
  tree: {
    ground: [0x5a2c16, 0x7a3d1e, 0xe0b566],
    length: 0.03,
    paint(at, face, c) {
      const { p, n, bone } = at;
      const body = bone('spine', 'hips');
      points(at, c, 0xd99c3e, 0xc88a30, 0xe0b566, 0x8a5226);
      c.over(0xd99c3e, bone(...LIMBS) * 0.8);
      // Goodfellow's two golden lines, either side of the spine.
      c.over(0xe3b052, body * ramp(Math.abs(Math.abs(p.x) - 0.055), 0.028, 0.014) * ramp(-n.z + n.y * 0.4, 0.0, 0.4));
      c.over(0xe0b566, bone('tail') * ramp(Math.sin((p.y - p.z * 0.7) * 34), 0.1, 0.5) * 0.9);
      c.over(0x9a7a62, bone('head', 'jaw') * 0.5);
      c.over(0xd9a878, bone('head', 'jaw') * near(p, face.nose, 0.11) * 0.8);
    },
  },
  white: {
    ground: [0xdcd4c6, 0xe8e2d6, 0xf4f0e8],
    length: 0.018,
    iris: 0x9c4a48,
    paint(at, face, c) {
      const { p, bone } = at;
      const head = bone('head', 'jaw');
      if (p.y > face.eyes.y + 0.1) c.over(0xe0aca0, head * ramp(at.n.z, 0.3, 0.8) * 0.7);
      c.over(0xe3b8aa, at.accent * bone('arm') * 0.7);
    },
  },
  black: {
    ground: [0x100e0d, 0x1d1a18, 0x2f2a26],
    length: 0.02,
    paint({ p, bone }, face, c) {
      c.over(0x3a322c, bone('head', 'jaw') * near(p, face.nose, 0.12) * 0.6);
      c.over(0x34271e, mark(7, p, 0.2) * bone('spine', 'hips') * 0.35);
    },
  },
  tiger: {
    ground: [0xa0662c, 0xba7f42, 0xeae2d4],
    length: 0.018,
    stripe: { every: 0.15, colour: 0x14100c },
    iris: 0x9c7c2c,
    paint(at, face, c) {
      redFace(at, face, c, 0xefe8dc, 0xb07a44);
      points(at, c, 0xc08a50, 0x17120f, 0xeae2d4, 0xc08a50);
    },
  },
  thylacine: {
    ground: [0x8d6a3e, 0xb08a55, 0xe2d3b4],
    length: 0.012,
    paint(at, face, c) {
      const { p, n, bone } = at;
      redFace(at, face, c, 0xe2d3b4, 0x6b4d30);
      points(at, c, 0xb9976a, 0x2a1c12, 0xe2d3b4, 0x9c784a);
      // Bands across the rump that run out down the flank, closer together towards the tail.
      const along = p.y - p.z * 0.5;
      const bands = ramp(Math.sin(along * 62 + (mark(9, p, 0.2) - 0.5) * 1.4), 0.15, 0.5);
      c.over(0x2a1c12, bone('spine', 'hips', 'tail1', 'thigh') * bands * ramp(-n.z + n.y * 0.3, -0.35, 0.3) * ramp(p.y, 1.28, 1.12) * 0.92);
    },
  },
  frost: {
    ground: [0x7fa3bd, 0xb4cfe0, 0xf5fafc],
    length: 0.03,
    iris: 0x4f9fd0,
    paint(at, face, c) {
      const { p, bone } = at;
      c.over(0xf5fafc, ramp(mark(11, p, 0.1), 0.45, 0.7) * 0.7);
      c.over(0x5b86a6, bone('tail') * 0.4 + bone('arm') * at.accent * 0.8);
      if (p.y > face.eyes.y + 0.1) c.over(0xf5fafc, bone('head') * 0.8);
    },
  },
  gold: {
    ground: [0x8f5f14, 0xc8922e, 0xf3d27a],
    length: 0.012,
    metal: 0.55,
    iris: 0x6a4210,
    paint(at, face, c) {
      c.over(0xf3d27a, ramp(mark(13, at.p, 0.12), 0.5, 0.8) * 0.5);
      points(at, c, 0xe0b04c, 0x6a4210, 0xf3d27a, 0xb07a20);
      c.over(0x6a4210, at.bone('head', 'jaw') * near(at.p, face.nose, 0.1) * 0.5);
    },
  },
  brindle: {
    ground: [0x5f3b20, 0x94623a, 0xd8bd96],
    length: 0.012,
    paint(at, face, c) {
      const { p, bone } = at;
      redFace(at, face, c, 0xc9a57c, 0x2a1a10);
      points(at, c, 0x8a5a34, 0x1c120c, 0xd8bd96, 0x7d5230);
      // Thin, broken, dark licks that lean with the hair and never quite meet.
      const lick = Math.sin((p.y * 0.8 - p.z * 0.6) * 95 + (mark(21, p, 0.16) - 0.5) * 9);
      c.over(0x1c120c, bone('spine', 'hips', 'tail', 'thigh', 'arm') * (1 - at.belly) * ramp(lick, 0.2, 0.75) * ramp(mark(22, p, 0.05), 0.36, 0.6) * 0.9);
    },
  },
  zebra: {
    ground: [0xf0ece4, 0xf0ece4, 0xf6f3ec],
    length: 0.012,
    paint(at, face, c) {
      const { p, bone } = at;
      const head = bone('head', 'jaw');
      const wander = (mark(23, p, 0.22) - 0.5) * 2.6;
      const body = Math.sin((p.y - p.z * 0.55) * 58 + wander);
      const rings = Math.sin(p.y * 92 + wander * 0.6);
      c.over(0x141210, bone('spine', 'hips', 'thigh', 'tail') * (1 - at.belly * 0.9) * ramp(body, -0.05, 0.2));
      c.over(0x141210, bone('arm', 'shin', 'foot') * ramp(rings, 0.0, 0.25));
      c.over(0x141210, head * ramp(Math.sin((p.y + p.z * 0.5) * 105 + wander * 0.5), 0.1, 0.4));
      c.over(0x141210, head * near(p, face.nose, 0.12) * 0.95);
    },
  },
  galah: {
    ground: [0x8d949c, 0xa7adb3, 0xe27f99],
    length: 0.02,
    iris: 0x7a3a3a,
    paint(at, face, c) {
      // The cockatoo's: grey over the back, rose from the cheeks down, a pale cap.
      const { p, bone } = at;
      const head = bone('head', 'jaw');
      c.over(0xe27f99, head * ramp(face.eyes.y - p.y, -0.03, 0.03));
      c.over(0xf3cdd4, head * ramp(p.y - face.eyes.y, 0.0, 0.06));
      c.over(0xd9718c, bone('spine') * ramp(at.n.z, -0.1, 0.4) * ramp(p.y, 0.55, 0.8));
      c.over(0xc7ccd0, bone('hips') * ramp(-at.n.z, 0.2, 0.7) * 0.7);
      c.over(0x6b727a, bone('tail') * ramp(p.y, 0.45, 0.1) + at.accent * bone('arm') * 0.9);
    },
  },
  opal: {
    ground: [0x10202c, 0x1b3a4c, 0x3f7f8c],
    length: 0.009,
    metal: 0.35,
    iris: 0xf0a040,
    paint(at, face, c) {
      // Black opal: flakes of green, blue, violet and fire, each with an edge, in the dark stone.
      const { p } = at;
      const flake = (seed: number, size: number, from: number): number => ramp(mark(seed, p, size), from, from + 0.05);
      c.over(0x0fa3a0, flake(31, 0.09, 0.56) * 0.9);
      c.over(0x2d63d8, flake(32, 0.07, 0.6) * 0.9);
      c.over(0x1fc46a, flake(33, 0.055, 0.63) * 0.9);
      c.over(0x8b3fd0, flake(34, 0.06, 0.66) * 0.9);
      c.over(0xf0702a, flake(35, 0.045, 0.68));
      c.over(0xf7d04a, flake(36, 0.03, 0.7));
      c.over(0x0a1218, at.bone('head', 'jaw') * near(p, face.nose, 0.1) * 0.6);
    },
  },
  // The shop's (`content/shop.ts`). A quoll is brown and scattered with white; a numbat goes from fox-red
  // shoulders to a black rump barred with white, with a dark line through its eye.
  quoll: {
    ground: [0x5c3a22, 0x7d5232, 0xe9ddca],
    length: 0.014,
    marks: 'quoll',
    paint(at, face, c) {
      const { p, bone } = at;
      points(at, c, 0x8a5f3c, 0x3a2416, 0xe9ddca, 0x54341f);
      c.over(0xc9a586, bone('head', 'jaw') * near(p, face.nose, 0.12) * 0.7);
    },
  },
  numbat: {
    ground: [0x8a4522, 0xa65c30, 0xf0e4d0],
    length: 0.017,
    marks: 'numbat',
    paint(at, face, c) {
      const { p, bone } = at;
      const head = bone('head', 'jaw');
      points(at, c, 0xb8794c, 0x5a3420, 0xf0e4d0, 0x8a5a3c);
      c.over(0xf4ead9, head * ramp(Math.abs(p.y - face.eyes.y - 0.045), 0.024, 0.012) * ramp(Math.abs(p.x), 0.02, 0.04));
      c.over(0x1c1310, head * ramp(Math.abs(p.y - face.eyes.y + (face.eyes.z - p.z) * 0.12), 0.022, 0.012) * ramp(Math.abs(p.x), 0.02, 0.045));
      c.over(0xf0e4d0, head * ramp(face.eyes.y - p.y, 0.045, 0.08) * 0.8);
    },
  },
  neon: {
    ground: [0x0b0c12, 0x14161f, 0x20232f],
    length: 0.01,
    iris: 0x29f3c3,
    marks: 'neon',
    paint({ p, n, bone }, face, c) {
      if (p.y > face.eyes.y + 0.1) c.over(0x3f8cff, bone('head') * ramp(n.z, 0.3, 0.7) * 0.9);
    },
  },
  bones: {
    ground: [0x08080b, 0x0c0c11, 0x101017],
    length: 0.01,
    iris: 0xff5a1f,
    marks: 'bones',
    paint({ p, bone }, { eyes, nose }, c) {
      // A skull, with dark round the eyes and the nose and under the cheekbone.
      const head = bone('head', 'jaw') * ramp(p.y, eyes.y + 0.1, eyes.y + 0.07) * ramp(p.z, eyes.z - 0.16, eyes.z - 0.1);
      const socket = Math.hypot(Math.abs(p.x) - Math.abs(eyes.x), (p.y - eyes.y) * 0.9, (p.z - eyes.z) * 0.9);
      c.over(0xe2d8bf, head * ramp(socket, 0.045, 0.07) * (1 - near(p, nose, 0.045)));
      c.over(0x0a0a0d, bone('jaw') * ramp(p.y, nose.y - 0.03, nose.y - 0.045) * ramp(p.y, nose.y - 0.075, nose.y - 0.055));
    },
  },
  snow: {
    ground: [0xb9bcc4, 0xd4d6da, 0xf4f3ef],
    length: 0.026,
    iris: 0x9fc7d8,
    marks: 'snow',
    paint(at, face, c) {
      const { p, bone } = at;
      points(at, c, 0xc9ccd2, 0x6a6c74, 0xf4f3ef, 0x8d8f97);
      c.over(0xf7f6f2, bone('head', 'jaw') * near(p, face.nose, 0.13) * 0.8);
    },
  },
  midnight: {
    ground: [0x0b1020, 0x18213d, 0x3a4668],
    length: 0.02,
    iris: 0xd9a93c,
    paint(at, face, c) {
      const { p, bone } = at;
      points(at, c, 0x232e50, 0x080b16, 0x3a4668, 0x141b33);
      // Tipped with silver where the light would catch it, and gold in the ears.
      c.over(0x8d9cc4, ramp(mark(43, p, 0.05), 0.6, 0.85) * bone('spine', 'hips', 'tail') * 0.4);
      if (p.y > face.eyes.y + 0.1) c.over(0xc9a24a, bone('head') * ramp(at.n.z, 0.2, 0.7) * 0.8);
    },
  },
  aurora: {
    ground: [0x07141c, 0x0c222b, 0x123a3c],
    length: 0.028,
    glow: 'aurora',
    iris: 0x35e0a8,
    paint: () => {},
  },
  magma: {
    ground: [0x0e0a09, 0x191210, 0x2a1713],
    length: 0.012,
    glow: 'magma',
    iris: 0xff7a1c,
    paint: () => {},
  },
  nebula: {
    ground: [0x0a0716, 0x130c28, 0x1f1240],
    length: 0.026,
    glow: 'nebula',
    iris: 0xb39cff,
    paint: () => {},
  },
  // Black, mended with gold, and a medal on the breast. No hair stands on the medal.
  founder: {
    ground: [0x0b0b0e, 0x121217, 0x1a1a21],
    length: 0.014,
    glow: 'founder',
    iris: 0xffc53d,
    paint({ p, n, bone }, face, c, extra) {
      c.over(0xc9952b, bone('arm') * ramp(p.y, 0.86, 0.8) * 0.85);
      if (p.y > face.eyes.y + 0.1) c.over(0xd9a531, bone('head') * ramp(n.z, 0.2, 0.7) * 0.9);
      if (n.z > 0 && Math.hypot(p.x, p.y - CREST.y) < CREST.radius * 1.35) extra.fur = 0;
    },
  },
};

export const DEFAULT_FUR = 'red';

const mixed = new Map<string, Fur>();

/** The coat a player mixed, from its one colour: darker along the back, pale underneath, as every kangaroo is. */
function ownFur(hex: number): Fur {
  const shade = (lightness: number, strength = 1): number => {
    const hsl = { h: 0, s: 0, l: 0 };
    next.set(hex).getHSL(hsl);
    return next.setHSL(hsl.h, Math.min(1, hsl.s * strength), Math.min(0.94, Math.max(0.02, lightness < 1 ? hsl.l * lightness : hsl.l + (1 - hsl.l) * (lightness - 1)))).getHex();
  };
  const [back, pale, dark, hand] = [shade(0.72), shade(1.55, 0.6), shade(0.42), shade(0.22, 0.7)];
  return {
    ground: [back, hex, pale],
    length: 0.018,
    paint(at, face, c) {
      redFace(at, face, c, pale, dark);
      points(at, c, pale, hand, pale, back);
    },
  };
}

/** The coat id for a player's own colour, `#rrggbb`. */
export const ownCoat = (colour: string): string => `own:${colour}`;

export function furOf(id: string): Fur {
  if (/^own:#[0-9a-f]{6}$/i.test(id)) {
    const known = mixed.get(id) ?? ownFur(Number.parseInt(id.slice(5), 16));
    mixed.set(id, known);
    return known;
  }
  return Object.hasOwn(FURS, id) ? FURS[id]! : FURS[DEFAULT_FUR]!;
}

export function hideAt(fur: Fur, at: Place, face: Face): Hide {
  const [back, flank, under] = fur.ground;
  const { p, n, bone } = at;
  const c = new Coat(flank);
  c.over(back, ramp(n.y, 0.05, 0.75) * 0.85);
  c.over(under, Math.max(ramp(at.belly, 0.25, 0.7), ramp(-n.y, 0.35, 0.9) * 0.6));
  const head = bone('head', 'jaw');
  const extra = { fur: fur.length * (1 - head * 0.55) * (1 - bone(...LIMBS) * 0.35) * (1 - bone('foot') * 0.6), bare: 0 };
  fur.paint(at, face, c, extra);
  // The face is short-haired from the eyes forward, or the nose is lost in it.
  extra.fur *= 1 - 0.75 * head * ramp(p.z, face.eyes.z - 0.03, face.eyes.z + 0.03);
  const pad = near(p, face.nose, 0.028);
  c.over(fur.iris === 0x9c4a48 ? 0xc48a80 : 0x120f0e, ramp(pad, 0.12, 0.42));
  extra.bare = Math.max(extra.bare, ramp(pad, 0.3, 0.7));
  // Skin round an eye is dark on every one of them.
  const rim = Math.hypot(Math.abs(p.x) - face.apart, p.y - face.eyes.y, (p.z - face.eyes.z) * 0.7);
  c.over(0x120e0c, head * ramp(rim, 0.04, 0.02) * 0.85);
  // Patches a little lighter and darker, as any coat in the open is.
  c.colour.multiplyScalar(0.9 + 0.2 * mark(47, p, 0.22));
  return { colour: c.colour, fur: extra.fur * (1 - extra.bare), bare: extra.bare };
}

/** The coat a side wears in a mode whose sides are coats: Conversion Duel's reds and greys. */
export function teamCoat(modeId: string, role: string): string | null {
  if (modeId !== 'duel') return null;
  return role === 'chaser' ? 'red' : role === 'runner' ? 'grey' : null;
}
