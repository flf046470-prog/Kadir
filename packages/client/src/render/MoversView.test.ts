import { Simulation, buildLevel, listLevels } from '@kc/core';
import type { BoxCollider } from '@kc/core';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MoversView } from './MoversView.js';

/** The first deck, log or plank straight down at (x, z); ropes do not count. */
function drawnTop(view: MoversView, x: number, z: number): number {
  view.group.updateMatrixWorld(true);
  const solid = view.group.children.filter((c) => !((c as THREE.Mesh).geometry instanceof THREE.CylinderGeometry));
  const hit = new THREE.Raycaster(new THREE.Vector3(x, 60, z), new THREE.Vector3(0, -1, 0)).intersectObjects(solid)[0];
  return hit ? hit.point.y : Number.NEGATIVE_INFINITY;
}

describe('MoversView', () => {
  it('draws each raft, hoist and plank under the feet that stand on it, at every moment', () => {
    for (const { id } of listLevels()) {
      const level = buildLevel(id);
      const sim = new Simulation({ level, modeId: 'training', seed: 1 });
      const view = new MoversView(level, false);
      for (const ticks of [0, 190, 400]) {
        sim.stepMany(ticks);
        view.update(sim.world.colliders);
        for (const m of level.movers ?? []) {
          const c = sim.world.colliders[m.collider] as BoxCollider;
          const top = c.center.y + c.half.y;
          // A few points of it: there is daylight between boards, and a groove between logs.
          const drawn = Math.max(...[-0.41, -0.17, 0.06, 0.28].map((k) => {
            const [x, z] = [k * c.half.x, k * 0.7 * c.half.z];
            const [s, o] = [Math.sin(c.yaw), Math.cos(c.yaw)];
            return drawnTop(view, c.center.x + x * o + z * s, c.center.z - x * s + z * o);
          }));
          expect(drawn, `${id} ${m.group} at ${sim.tick}`).toBeGreaterThan(top - 0.06);
          expect(drawn, `${id} ${m.group} at ${sim.tick}`).toBeLessThan(top + 0.02);
        }
      }
      view.dispose();
    }
  });
});
