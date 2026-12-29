import { describe, expect, it } from 'vitest';
import { PhysicsWorld, buildLevel, makeRaycastResult } from '@kc/core';
import { LIP, OVERHANG, crownGeometry, crownHeight, crownedWalls } from './Crown.js';
import { REACH } from './rockBoxes.js';

describe('what stands on the high walls inside a map', () => {
  const level = buildLevel('jungle-world');
  const crowned = crownedWalls(level);
  const topOf = (w: (typeof crowned)[number]['wall']): number => w.center.y + w.half.y;

  it('is on the canyon and the cave, and low wherever somebody can get up', () => {
    expect(crowned.map(({ wall }) => Math.round(wall.center.x)).sort((a, b) => a - b)).toEqual([-106, -78, -78, -51, -51, 72, 98]);
    // The ledges up the canyon's far side end a leap under its top; the near side has none that high.
    expect(crowned.find(({ wall }) => wall.center.x === 98)?.stood).toBe(true);
    expect(crowned.find(({ wall }) => wall.center.x === 72)?.stood).toBe(false);
  });

  it('hangs out only over everybody\'s head, and never hides feet where they can stand', () => {
    const world = new PhysicsWorld(level.colliders);
    const ray = makeRaycastResult();
    const at = crownGeometry(level, 'lite')!.getAttribute('position');
    let furthest = 0;
    for (let i = 0; i < at.count; i++) {
      const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
      const off = (w: (typeof crowned)[number]['wall']): number => Math.max(Math.abs(x - w.center.x) - w.half.x, Math.abs(z - w.center.z) - w.half.z);
      const near = crowned.reduce((a, b) => (off(b.wall) < off(a.wall) - 1e-6 ? b : a));
      const out = off(near.wall);
      furthest = Math.max(furthest, out);
      // Of two walls that meet, whichever is stood on: a point in both is held to the lower.
      if (crowned.every((c) => off(c.wall) > 0.01 || c.stood) && near.stood) expect(y - topOf(near.wall)).toBeLessThanOrEqual(LIP + 1e-4);
      if (out < 0.05) continue;
      world.raycast(ray, { x, y, z }, { x: 0, y: -1, z: 0 }, 60);
      // Inside another rock, it hangs over nothing.
      if (ray.hit && ray.distance === 0) continue;
      // The cave's roof is as high as its walls, and as far out of reach.
      if (!near.stood && ray.hit && y - ray.distance > topOf(near.wall) - 0.1) continue;
      expect(ray.hit ? ray.distance : Infinity, `${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`).toBeGreaterThan(REACH - 0.5);
    }
    expect(furthest).toBeLessThanOrEqual(OVERHANG);
    expect(furthest).toBeGreaterThan(OVERHANG * 0.6);
  });

  it('leaves no ruled line against the sky', () => {
    const { wall } = crowned.find((c) => c.wall.center.x === 72)!;
    const line = Array.from({ length: 60 }, (_, i) => crownHeight(level.seed, wall.center.x - wall.half.x, wall.center.z - 30 + i));
    expect(Math.max(...line) - Math.min(...line)).toBeGreaterThan(2);
    for (let i = 0; i + 12 < line.length; i += 6) expect(Math.max(...line.slice(i, i + 12)) - Math.min(...line.slice(i, i + 12)), `${i} m`).toBeGreaterThan(0.4);
  });

  it('is little enough for a headset', () => {
    expect(crownGeometry(level, 'lite')!.getIndex()!.count / 3).toBeLessThan(6000);
  });
});
