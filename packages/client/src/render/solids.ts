import { PhysicsWorld, SurfaceFlags, closestPointSegmentCollider, colliderAabb, makeAabb } from '@kc/core';
import type { Aabb, BoxCollider, Collider, LevelDef } from '@kc/core';

const worlds = new WeakMap<LevelDef['colliders'], PhysicsWorld>();

/** A map's solids to ask rays of while it is being drawn: one for everything that is built from them. */
export function worldOf(level: Pick<LevelDef, 'colliders'>): PhysicsWorld {
  let world = worlds.get(level.colliders);
  if (!world) worlds.set(level.colliders, (world = new PhysicsWorld(level.colliders)));
  return world;
}

const CELL = 3;
/** Nearer a surface than this, the last digit decides which side of it a point is on. */
const EDGE = 1e-9;

interface Solid extends Aabb {
  collider: Collider;
  cos: number;
  sin: number;
}

/**
 * Only whether a point is inside something solid (not water, not a one-way ledge). Building the rock of a map
 * asks that some hundred thousand times, and how far off the nearest surface is, as `PhysicsWorld` says,
 * takes ten times as long to answer.
 */
export class Solids {
  private readonly cells: Solid[][];
  private readonly x0: number;
  private readonly z0: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly at = { x: 0, y: 0, z: 0 };
  private readonly on = { x: 0, y: 0, z: 0 };
  private readonly point = { x: 0, y: 0, z: 0 };
  private readonly normal = { x: 0, y: 0, z: 0 };

  constructor(colliders: readonly Collider[]) {
    const solids: Solid[] = [];
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const collider of colliders) {
      if ((collider.surface.flags & (SurfaceFlags.Water | SurfaceFlags.OneWay)) !== 0) continue;
      const box = colliderAabb(makeAabb(), collider);
      const yaw = collider.kind === 'box' ? collider.yaw : 0;
      solids.push({ ...box, collider, cos: Math.cos(yaw), sin: Math.sin(yaw) });
      minX = Math.min(minX, box.minX);
      minZ = Math.min(minZ, box.minZ);
      maxX = Math.max(maxX, box.maxX);
      maxZ = Math.max(maxZ, box.maxZ);
    }
    this.x0 = Math.floor(minX / CELL);
    this.z0 = Math.floor(minZ / CELL);
    this.cols = solids.length ? Math.floor(maxX / CELL) - this.x0 + 1 : 0;
    this.rows = solids.length ? Math.floor(maxZ / CELL) - this.z0 + 1 : 0;
    this.cells = Array.from({ length: this.cols * this.rows }, () => []);
    for (const s of solids) {
      for (let j = Math.floor(s.minZ / CELL); j <= Math.floor(s.maxZ / CELL); j++) {
        for (let i = Math.floor(s.minX / CELL); i <= Math.floor(s.maxX / CELL); i++) (this.cells[(j - this.z0) * this.cols + i - this.x0] as Solid[]).push(s);
      }
    }
  }

  inside(x: number, y: number, z: number): boolean {
    const i = Math.floor(x / CELL) - this.x0;
    const j = Math.floor(z / CELL) - this.z0;
    if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return false;
    const list = this.cells[j * this.cols + i] as Solid[];
    for (let k = 0; k < list.length; k++) {
      const s = list[k] as Solid;
      if (x < s.minX - EDGE || x > s.maxX + EDGE || y < s.minY - EDGE || y > s.maxY + EDGE || z < s.minZ - EDGE || z > s.maxZ + EDGE) continue;
      if (s.collider.kind === 'box') {
        const { center, half } = s.collider as BoxCollider;
        const dx = x - center.x;
        const dz = z - center.z;
        const inset = Math.min(half.x - Math.abs(dx * s.cos - dz * s.sin), half.y - Math.abs(y - center.y), half.z - Math.abs(dx * s.sin + dz * s.cos));
        if (inset < -EDGE) continue;
        if (inset > EDGE) return true;
      }
      // On the very surface, and for whatever is round, as the physics says it.
      this.at.x = x;
      this.at.y = y;
      this.at.z = z;
      if (closestPointSegmentCollider(this.on, this.point, this.normal, this.at, this.at, s.collider).distance < 0) return true;
    }
    return false;
  }
}
