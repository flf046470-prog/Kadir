import { describe, expect, it } from 'vitest';
import { PhysicsWorld, buildLevel, makeRaycastResult } from '@kc/core';
import type { BoxCollider } from '@kc/core';
import { cliffCrest, cliffGeometry } from './Cliffs.js';
import { HANGS_TO, buildCreepers } from './Creepers.js';

describe('what hangs down the jungle cliffs', () => {
  const level = buildLevel('jungle-world');
  const walls = level.colliders.filter((c): c is BoxCollider => c.kind === 'box' && c.drawAs === 'cliff');
  const crest = cliffCrest(walls, level.seed);
  const rock = cliffGeometry(level, walls, 'lite');

  it('stays over everybody\'s head, so nobody hides in it and nobody tries to hold it', () => {
    const leaves = buildCreepers(level, rock, crest, 0.62, 1.35);
    const at = leaves!.getAttribute('position');
    // Without the walls themselves: their tops are nowhere anybody gets to.
    const world = new PhysicsWorld(level.colliders.filter((c) => !(c.kind === 'box' && c.drawAs === 'cliff')));
    const ray = makeRaycastResult();
    let lowest = Infinity;
    for (let i = 0; i < at.count; i++) {
      const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
      if (world.solidClearance({ x, y, z }, 0.3) < 0.02) continue;
      world.raycast(ray, { x, y, z }, { x: 0, y: -1, z: 0 }, 60);
      if (ray.hit) lowest = Math.min(lowest, ray.distance);
    }
    expect(at.count).toBeGreaterThan(4000);
    expect(lowest).toBeGreaterThan(HANGS_TO - 0.5);
    expect(lowest).toBeLessThan(60);
  });

  it('is the same for everybody, and little enough for a headset', () => {
    const [a, b] = [buildCreepers(level, rock, crest, 0.62, 1.35), buildCreepers(level, rock, crest, 0.62, 1.35)];
    expect(Array.from(a!.getAttribute('position').array.slice(0, 600))).toEqual(Array.from(b!.getAttribute('position').array.slice(0, 600)));
    expect(a!.getIndex()!.count / 3).toBeLessThan(10_000);
  });
});
