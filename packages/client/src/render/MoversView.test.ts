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
      for (const ticks of [0, 190, 390]) {
        sim.stepMany(ticks);
        view.update(sim.world.colliders, sim.tick, 0);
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

  it('draws a raft where it was a part of a tick ago, for a rider drawn there too', () => {
    const level = buildLevel('jungle-world');
    const sim = new Simulation({ level, modeId: 'training', seed: 1 });
    const view = new MoversView(level, false);
    const raft = level.movers!.find((m) => m.rig === 'raft')!;
    const at = (): THREE.Vector3 => view.group.children[level.movers!.filter((m) => m.rig === 'raft' || m.rig === 'hoist').indexOf(raft)]!.position.clone();
    sim.stepMany(100);
    view.update(sim.world.colliders, sim.tick, 0);
    const before = at();
    sim.stepMany(1);
    view.update(sim.world.colliders, sim.tick, 0);
    const now = at();
    expect(before.distanceTo(now)).toBeGreaterThan(1e-3);
    view.update(sim.world.colliders, sim.tick, 1);
    expect(at().distanceTo(before)).toBeLessThan(1e-6);
    view.update(sim.world.colliders, sim.tick, 0.5);
    expect(at().distanceTo(before.add(now).multiplyScalar(0.5))).toBeLessThan(1e-4);
    view.dispose();
  });
});
