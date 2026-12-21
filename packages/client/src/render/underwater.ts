import * as THREE from 'three';

/** Deep water's colour from inside it: river green, and dark enough to read as depth rather than sky. */
const WATER_COLOR = 0x275f50;
/** Fog under water. At this density about a fifth of the light from 8 m away gets through: across the pool, not along it. */
const WATER_FOG_DENSITY = 0.16;
/** The eye is wholly under this far below the surface, so a view bobbing at it does not flicker. */
const SURFACE_BLEND = 0.08;

export interface UnderwaterLook {
  /** 0 in the air, 1 with the eye wholly under. */
  amount: number;
  fogDensity: number;
  color: number;
}

/**
 * What the view does with the eye `depth` metres under a pool's surface. Pure, and apart from the
 * renderer that applies it, for the reason `darknessValues` is: this half has a right answer and
 * needs no GPU to check. Dimmed by the zone's darkness, or water in a cave would glow.
 */
export function underwaterLook(depth: number, darkness: number, airFogDensity: number): UnderwaterLook {
  const amount = Number.isFinite(depth) ? Math.max(0, Math.min(1, depth / SURFACE_BLEND)) : 0;
  const light = 1 - 0.8 * Math.max(0, Math.min(1, darkness));
  return {
    amount,
    fogDensity: airFogDensity + (Math.max(airFogDensity, WATER_FOG_DENSITY) - airFogDensity) * amount,
    color: new THREE.Color(WATER_COLOR).multiplyScalar(light).getHex(),
  };
}
