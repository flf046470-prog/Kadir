import { PhysicsWorld, Rand, buildLevel } from '@kc/core';
import { describe, expect, it } from 'vitest';
import { fbm, fbmField } from './noise.js';
import { Solids, worldOf } from './solids.js';

describe('short cuts a map is built with', () => {
  it('say a point is inside something exactly where the physics does', () => {
    for (const id of ['jungle-world', 'glacier-world', 'outback-station']) {
      const level = buildLevel(id);
      const world = new PhysicsWorld(level.colliders);
      const solids = new Solids(level.colliders);
      const rand = new Rand(7);
      let inside = 0;
      for (const c of level.colliders) {
        if (c.kind === 'heightfield') continue;
        const half = c.kind === 'box' ? c.half : c.kind === 'sphere' ? { x: c.radius, y: c.radius, z: c.radius } : { x: c.radius, y: c.halfHeight, z: c.radius };
        for (let i = 0; i < 12; i++) {
          // Round about each solid, and on its very faces.
          const near = (at: number, h: number): number => at + (i % 4 === 0 ? (rand.bool() ? h : -h) : rand.range(-1.3, 1.3) * h);
          const p = { x: near(c.center.x, half.x), y: near(c.center.y, half.y), z: near(c.center.z, half.z) };
          const told = world.solidClearance(p, 0.05) < 0;
          if (told) inside++;
          expect(solids.inside(p.x, p.y, p.z), `${id} ${JSON.stringify(p)}`).toBe(told);
        }
      }
      expect(inside).toBeGreaterThan(200);
      expect(worldOf(level)).toBe(worldOf(level));
    }
  });

  it('draw the same noise a field at a time as a point at a time', () => {
    const options = { octaves: 4, frequency: 5, lacunarity: 2, gain: 0.55 };
    const field = fbmField(32, options, 9, 0.5);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) expect(field[y * 32 + x]).toBe(fbm((x + 0.5) / 32, (y + 0.5) / 32, options, 9));
  });
});
