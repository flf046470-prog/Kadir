import { vec3 } from '../math/vec3.js';
import type { Vec3 } from '../math/vec3.js';

/**
 * Things people left about a map: crates, drums, a lantern. Half sizes are the solid part of each scan
 * (`tools/blender/things.py` prints them), so a hand stops where the wood does; only a handle or a loop
 * of rope stands out of it. One with no `solid` lies flat, lower than a hand is thick, and stops nobody.
 */
export const THINGS = {
  crate: { half: vec3(0.354, 0.175, 0.196), solid: 'box', surface: 'wood' },
  ammo: { half: vec3(0.402, 0.15, 0.224), solid: 'box', surface: 'wood' },
  drum: { half: vec3(0.317, 0.465, 0.317), solid: 'cylinder', surface: 'corrugatedIron' },
  barrel: { half: vec3(0.371, 0.436, 0.371), solid: 'cylinder', surface: 'wood' },
  /** Upside down, as one is left to drain and is sat on. */
  tub: { half: vec3(0.308, 0.175, 0.308), solid: 'cylinder', surface: 'wood' },
  bucket: { half: vec3(0.173, 0.174, 0.173), solid: 'cylinder', surface: 'wood' },
  lantern: { half: vec3(0.105, 0.2, 0.105), solid: 'box', surface: 'wood' },
  jerrycan: { half: vec3(0.175, 0.245, 0.085), solid: 'box', surface: 'corrugatedIron' },
  generator: { half: vec3(0.409, 0.288, 0.282), solid: 'box', surface: 'corrugatedIron' },
  axe: { half: vec3(0.315, 0.024, 0.107), solid: null, surface: 'wood' },
  spade: { half: vec3(0.55, 0.023, 0.084), solid: null, surface: 'wood' },
} as const satisfies Record<string, { half: Vec3; solid: 'box' | 'cylinder' | null; surface: 'wood' | 'corrugatedIron' }>;

export type ThingKind = keyof typeof THINGS;

/** One of them, standing at `position`, the middle of its solid part. */
export interface ThingDef {
  kind: ThingKind;
  position: Vec3;
  yaw: number;
}
