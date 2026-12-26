import { describe, expect, it } from 'vitest';
import { closestPointOnCollider } from '../physics/geometry.js';
import { PhysicsWorld } from '../physics/world.js';
import { makeRaycastResult } from '../physics/types.js';
import { vec3 } from '../math/vec3.js';
import { buildLevel, listLevels } from './index.js';
import { THINGS } from './things.js';

describe('things left about', () => {
  for (const { id } of listLevels()) {
    it(`${id}: stand on something, are as solid as they look, and run into nothing`, () => {
      const level = buildLevel(id);
      const things = level.things ?? [];
      expect(things.length).toBeGreaterThanOrEqual(10);
      expect(things.length).toBeLessThanOrEqual(20);
      for (const { kind, position: p } of things) {
        const { half, solid } = THINGS[kind];
        const what = `${kind} at ${p.x}, ${p.z}`;
        const own = level.colliders.filter((c) => (c.kind === 'box' || c.kind === 'cylinder') && c.drawAs === 'thing' && c.center.x === p.x && c.center.y === p.y && c.center.z === p.z);
        expect(own.length, what).toBe(solid ? 1 : 0);
        // Taller than a hand is thick, it stops one.
        if (!solid) expect(half.y * 2, what).toBeLessThan(0.08);
        const world = new PhysicsWorld(level.colliders.filter((c) => c !== own[0]));
        const under = world.raycast(makeRaycastResult(), vec3(p.x, p.y - half.y + 0.01, p.z), vec3(0, -1, 0), 0.05);
        expect(under.hit, `${what} is in the air`).toBe(true);
        // Its middle, at the height of its middle, is further from everything else than its own narrowest side.
        for (const c of level.colliders) {
          if (c === own[0]) continue;
          const near = vec3();
          closestPointOnCollider(near, vec3(), p, c);
          const gap = Math.hypot(near.x - p.x, near.z - p.z);
          if (Math.abs(near.y - p.y) < half.y * 0.9) expect(gap, `${what} is in a ${c.kind} at ${JSON.stringify(c.center)}`).toBeGreaterThan(Math.min(half.x, half.z) - 0.01);
        }
      }
    });
  }

  it('leave the bank everybody starts a crossing from clear', () => {
    for (const { id } of listLevels()) {
      const { things = [], crossing } = buildLevel(id);
      const bank = crossing!.banks[0];
      for (const t of things) expect(Math.hypot(t.position.x - bank.x, t.position.z - bank.z), `${id} ${t.kind}`).toBeGreaterThan(5.5);
    }
  });
});
