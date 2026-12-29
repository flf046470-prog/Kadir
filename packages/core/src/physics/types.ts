import type { Vec3 } from '../math/vec3.js';

/**
 * Surface behaviour flags (bitmask). Level data sets these per collider; movement, climbing and
 * VR hand physics all read them, which is why they live in physics rather than in gameplay.
 */
export const SurfaceFlags = {
  None: 0,
  /** Hands and the climb system may anchor here. */
  Climbable: 1 << 0,
  /** Low friction — ice, wet rock. */
  Slippery: 1 << 1,
  /** Restitution boost — mushrooms, vines, trampolines. */
  Bouncy: 1 << 2,
  /** Explicitly rejects grabs even if otherwise climbable (smooth walls). */
  NoGrip: 1 << 3,
  /** Slows movement and damps hops. */
  Water: 1 << 4,
  /** One-way platform: only blocks from above. */
  OneWay: 1 << 5,
} as const;

export type SurfaceFlagMask = number;

export type SurfaceMaterial =
  | 'dirt'
  | 'rock'
  | 'wood'
  | 'foliage'
  | 'water'
  | 'metal'
  | 'sand'
  | 'stone'
  /** Glacier ice. Its own material rather than a slippery rock, because it has to *look* like ice. */
  | 'ice'
  | 'snow'
  /**
   * The outback's ground and its cliffs.
   *
   * Same argument that earned ice its own material rather than reusing slippery rock: the renderer
   * colours a surface by what it says it is, so an outback built on `sand` and `rock` came out as
   * a pale yellow beach between concrete-grey walls. Red earth is the one thing that says
   * "Australia" before anything else in the frame does, and it cannot be borrowed from a material
   * that means something else.
   */
  | 'redEarth'
  | 'redRock';

export interface SurfaceProps {
  /** 0 = ice, 1 = grippy rubber. Scales ground deceleration. */
  friction: number;
  /** 0 = dead stop, 1 = perfect bounce. Used by wall bounce and landing. */
  bounciness: number;
  flags: SurfaceFlagMask;
  material: SurfaceMaterial;
}

export const DEFAULT_SURFACE: SurfaceProps = {
  friction: 1,
  bounciness: 0,
  flags: SurfaceFlags.Climbable,
  material: 'dirt',
};

export interface ColliderBase {
  /** Stable index inside the level, used by network events and audio lookups. */
  id: number;
  surface: SurfaceProps;
  /** Optional zone tag ("jungle", "cave", "canyon") for ambience and analytics. */
  zone?: string;
}

export interface BoxCollider extends ColliderBase {
  kind: 'box';
  center: Vec3;
  /** Half extents in local space. */
  half: Vec3;
  /**
   * Rotation around Y only — enough for level geometry and keeps the solver cheap.
   *
   * The same rotation as everything else in the game: a player's yaw faces (sin, 0, cos), a prop's
   * yaw is handed straight to three.js, and `LevelRenderer` draws this box with
   * `setFromAxisAngle(up, yaw)`. So local +Z is world (sin, 0, cos) and local +X is (cos, 0, −sin).
   *
   * Physics used to apply the mirror of that. Measured: of points inside each drawn yawed box, the
   * collider agreed on 47 % (jungle), 64 % (glacier) and 45 % (outback), and on the worst boxes
   * only the vertical centre line — while drawing with −yaw agreed on 100 %. 222 boxes collided
   * somewhere other than where they were drawn, 173 of them tree branches: the jungle's main way
   * up. `collider-render-agreement.test.ts` holds the two sides together.
   */
  yaw: number;
  /**
   * Drawn as this model fitted to the box, rather than as a box. Physics never reads it.
   *
   * A fallen log is solid, and a box is the only shape the solver has that lies down. So the box
   * is the log, and the renderer stretches the log's body over it — one set of numbers, so the log
   * a player sees is the one they stand on. A log used to be a decorative prop over a *vertical*
   * cylinder collider, drawn as a 4 m wooden post beside it.
   *
   * `cliff` is a boundary wall `LevelBuilder.enclose` put up: drawn as carved rock with a ragged
   * crest (`render/Cliffs.ts`), never in front of the box and never lower than its top.
   *
   * `branch` is a climbable tree branch (`LevelBuilder.tree`): drawn as a round, tapering bough
   * inscribed in the box — its top is the box's top — rather than as a square plank.
   *
   * `cage` is a fight cage's fence panel (`LevelBuilder.cage`): drawn as chain-link you can see
   * through, which is the point of a cage — the fight is for the people round it.
   *
   * `serac` is one of the glacier's ice towers: drawn as a faceted ice column (`serac-N.glb`, made
   * by `tools/blender/serac.py`) stretched to fill the box, carved only inwards, so the ice a
   * player sees never stands outside what they collide with and its top is the box's top.
   *
   * `mover` is moved every tick (`LevelDef.movers`), so nothing static may draw it.
   *
   * `thing` is something somebody left there (`LevelDef.things`), drawn as its scan (`render/Things.ts`).
   * `tower`: a leg of a cage's lighting rig, drawn with the rig (`render/CageShow.ts`).
   */
  drawAs?: 'log' | 'cliff' | 'branch' | 'cage' | 'serac' | 'mover' | 'thing' | 'tower';
}

export interface SphereCollider extends ColliderBase {
  kind: 'sphere';
  center: Vec3;
  radius: number;
}

/** Vertical cylinder — tree trunks, pillars, mushroom stems. */
export interface CylinderCollider extends ColliderBase {
  kind: 'cylinder';
  center: Vec3;
  radius: number;
  halfHeight: number;
  /**
   * `trunk`: a living tree's trunk (`LevelBuilder.tree`), drawn as bark with a flared foot that
   * keeps to the cylinder where it is climbed (`render/Trees.ts`), not as a plain post. A shed's
   * post or a windmill's leg is wood too and is not marked. Physics never reads it.
   *
   * `mound`: a termite mound (`LevelBuilder.mound`), drawn inside the cylinder (`render/Plants.ts`).
   *
   * `thing`: a drum, a barrel or a bucket somebody left there (`LevelDef.things`).
   */
  drawAs?: 'trunk' | 'mound' | 'thing';
}

/**
 * Terrain: a grid of surface heights, solid down to `bottom`. See `physics/heightfield.ts`.
 *
 * Plain data like every other collider — built from the level's seed on the server and on every
 * client, never downloaded.
 */
export interface HeightfieldCollider extends ColliderBase {
  kind: 'heightfield';
  /** Middle of the footprint at mid height: where a closest-point search starts, and the fingerprint. */
  center: Vec3;
  /** World x and z of sample (0, 0). Samples run +x along a row, rows run +z. */
  minX: number;
  minZ: number;
  cellSize: number;
  /** Samples along x and along z: one more than the cells. */
  cols: number;
  rows: number;
  /** Absolute surface heights, `heights[row * cols + col]`. */
  heights: number[];
  /** The solid runs from the surface down to here. */
  bottom: number;
  /** The highest sample, kept so a bounding box does not have to scan the grid. */
  top: number;
}

export type Collider = BoxCollider | SphereCollider | CylinderCollider | HeightfieldCollider;

export interface Aabb {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface SurfaceQueryResult {
  hit: boolean;
  /** Index into PhysicsWorld.colliders, -1 when nothing was found. */
  colliderIndex: number;
  point: Vec3;
  /** Points away from the surface, toward the query point. */
  normal: Vec3;
  /** Signed: negative when the query point is inside the collider. */
  distance: number;
  surface: SurfaceProps;
}

export function makeSurfaceQueryResult(): SurfaceQueryResult {
  return {
    hit: false,
    colliderIndex: -1,
    point: { x: 0, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
    distance: Infinity,
    surface: DEFAULT_SURFACE,
  };
}

export interface RaycastResult {
  hit: boolean;
  colliderIndex: number;
  point: Vec3;
  normal: Vec3;
  distance: number;
  surface: SurfaceProps;
}

export function makeRaycastResult(): RaycastResult {
  return {
    hit: false,
    colliderIndex: -1,
    point: { x: 0, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
    distance: Infinity,
    surface: DEFAULT_SURFACE,
  };
}

export function hasFlag(surface: SurfaceProps, flag: number): boolean {
  return (surface.flags & flag) !== 0;
}

export function isGrabbable(surface: SurfaceProps): boolean {
  return hasFlag(surface, SurfaceFlags.Climbable) && !hasFlag(surface, SurfaceFlags.NoGrip);
}
