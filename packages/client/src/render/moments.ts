import * as THREE from 'three';
import type { SkyMoment } from '@kc/core';
import type { SkyPhoto } from './hdriSky.js';

/** How one sky lights a map, as shares of the map's own day. */
export interface SkyLook {
  /** Its photograph, or null for the map's own day. */
  photo: SkyPhoto | null;
  /** The light's place from whatever it looks at. All about 79 m off, which the shadow camera is set for. */
  light: { x: number; y: number; z: number };
  colour: number;
  sky: number;
  sun: number;
  hemi: number;
  fog: number;
  /** How much darker unlit things (dust, spray) are drawn, 0..1. */
  dim: number;
  /** What the flat sky and fog are multiplied by while there is no photograph (sRGB, 0..1 each). */
  tint: [number, number, number];
  wet: number;
}

/** The day every map was lit for: `Renderer`'s own sun. */
export const DAY_LIGHT = { x: 58, y: 45, z: 30 } as const;

/**
 * The photographs' exposures put them against the days': measured over the upper half, a day's sky is
 * 1.0–1.3, this sunset 1.2, the overcast 1.43 and the moonlit night 0.36. A real night is a millionth
 * of a day. This one is about a quarter, which is where a player at 40 m is still a shape against
 * the ground, and where the eye still calls it night.
 */
export const SKY_LOOKS: Readonly<Record<SkyMoment, SkyLook>> = {
  day: { photo: null, light: DAY_LIGHT, colour: 0xfff2d0, sky: 0xbfe6ff, sun: 1, hemi: 1, fog: 1, dim: 0, tint: [1, 1, 1], wet: 0 },
  // Low, but over the walls: at the photograph's own 2° every map's floor is in its cliffs' shadow.
  sunset: { photo: { file: '/sky/belfast_sunset_puresky.hdr', exposure: 0.5 }, light: { x: 66, y: 28, z: 34 }, colour: 0xff9a55, sky: 0xd9b8c4, sun: 1.25, hemi: 0.5, fog: 1.1, dim: 0.25, tint: [0.95, 0.68, 0.58], wet: 0 },
  night: { photo: { file: '/sky/kloppenheim_02_puresky.hdr', exposure: 0.95 }, light: { x: 54, y: 50, z: 28 }, colour: 0xa9c0f0, sky: 0x5f78b0, sun: 0.62, hemi: 0.3, fog: 0.9, dim: 1, tint: [0.13, 0.17, 0.27], wet: 0 },
  rain: { photo: { file: '/sky/overcast_soil_puresky.hdr', exposure: 0.42 }, light: { x: 40, y: 62, z: 21 }, colour: 0xdfe6ea, sky: 0xaebbc2, sun: 0.3, hemi: 0.75, fog: 1.9, dim: 0.3, tint: [0.62, 0.66, 0.68], wet: 1 },
  snow: { photo: { file: '/sky/overcast_soil_puresky.hdr', exposure: 0.5 }, light: { x: 40, y: 62, z: 21 }, colour: 0xe6ecf2, sky: 0xc4d0da, sun: 0.35, hemi: 0.8, fog: 1.7, dim: 0.2, tint: [0.8, 0.84, 0.88], wet: 0 },
};

/**
 * Maps whose day is another hour. The jungle's is a little after sunrise: a sun 29° up, warm and strong,
 * comes in under the crowns, and what it misses is lit by a cool sky. It stands where the walls are lowest:
 * from the old day's side the same sun reached 56 % of the floor (solids only, a 6 m grid), from here 79 %.
 */
const BY_MAP: Readonly<Record<string, Partial<Record<SkyMoment, SkyLook>>>> = {
  'jungle-world': {
    day: { photo: null, light: { x: 22, y: 38, z: 65 }, colour: 0xffd6a0, sky: 0xaccdf0, sun: 1.3, hemi: 1.05, fog: 1, dim: 0, tint: [1, 1, 1], wet: 0 },
  },
};

/** How a sky lights this map. */
export const skyLook = (levelId: string, moment: SkyMoment): SkyLook => BY_MAP[levelId]?.[moment] ?? SKY_LOOKS[moment];

const mixHex = (a: number, b: number, t: number): number => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();

/**
 * A map's day with a shower `t` of the way over it, 0..1. The light stays where the day's is: the shadows
 * were worked out for it, and they go soft and then go, rather than swinging round.
 */
export function showeryLook(from: SkyLook, over: SkyLook, t: number): SkyLook {
  if (t <= 0) return from;
  const mix = (a: number, b: number): number => a + (b - a) * t;
  return {
    photo: from.photo,
    light: from.light,
    colour: mixHex(from.colour, over.colour, t),
    sky: mixHex(from.sky, over.sky, t),
    sun: mix(from.sun, over.sun),
    hemi: mix(from.hemi, over.hemi),
    // Thinner than a whole round of it: the walls are still rock to whoever is running along them.
    fog: mix(from.fog, 1 + (over.fog - 1) * 0.55),
    dim: mix(from.dim, over.dim),
    tint: [mix(from.tint[0], over.tint[0]), mix(from.tint[1], over.tint[1]), mix(from.tint[2], over.tint[2])],
    wet: mix(from.wet, over.wet),
  };
}

/** How dark the shadow of a cloud is on the ground, 0..1, and how much of the ground is under one. */
export const CLOUD_SHADE: Readonly<Record<SkyMoment, number>> = { day: 0.55, sunset: 0.3, night: 0.25, rain: 0, snow: 0 };
