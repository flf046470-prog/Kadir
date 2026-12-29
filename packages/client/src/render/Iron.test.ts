import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PhysicsWorld, buildLevel } from '@kc/core';
import { ROOF_HOLLOW, ironGeometry, ironRoofs, isIron, isIronTank, roofFrame } from './Iron.js';
import { BED_DEPTH } from './rockBoxes.js';

const level = buildLevel('outback-station');
const boxes = level.colliders.filter(isIron);
const tanks = level.colliders.filter(isIronTank);

describe('corrugated iron', () => {
  it('is drawn where it is: nothing outside what stops you, and seen from every side of it', () => {
    expect(boxes.length).toBeGreaterThan(5);
    expect(tanks).toHaveLength(1);
    const world = new PhysicsWorld(level.colliders);
    for (const detail of ['full', 'lite'] as const) {
      const geometry = ironGeometry(boxes, tanks, detail);
      const at = geometry.getAttribute('position');
      for (let i = 0; i < at.count; i++) expect(world.solidClearance({ x: at.getX(i), y: at.getY(i), z: at.getZ(i) }, 1)).toBeLessThan(1e-3);
      expect((geometry.getIndex() as THREE.BufferAttribute).count / 3).toBeLessThan(2000);
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
      const hit = (from: THREE.Vector3, way: THREE.Vector3): THREE.Intersection | undefined => new THREE.Raycaster(from, way).intersectObject(mesh)[0];
      const normal = geometry.getAttribute('normal');
      for (const c of [...boxes, ...tanks]) {
        const h = c.kind === 'box' ? c.half : { x: c.radius, y: c.halfHeight, z: c.radius };
        const down = hit(new THREE.Vector3(c.center.x + 0.21, c.center.y + h.y + 2, c.center.z + 0.13), new THREE.Vector3(0, -1, 0));
        // The top is stood on, and lit as a top.
        expect(down?.distance).toBeCloseTo(2, 4);
        expect(normal.getY(down!.face!.a)).toBeCloseTo(1);
        if (c.kind === 'box' && c.yaw !== 0) continue;
        for (const way of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)]) {
          const reach = way.x !== 0 ? h.x : h.z;
          const from = new THREE.Vector3(c.center.x + 0.02, c.center.y + h.y - 0.02, c.center.z + 0.02).addScaledVector(way, -reach - 0.1);
          // A side that runs into another piece of iron has none of its own to see.
          if (world.solidClearance(from, 0.2) < 0) continue;
          expect(hit(from, way)?.distance ?? 9).toBeLessThan(0.16);
        }
      }
    }
  });

  it('is on a frame where it is a roof, inside what a head meets and hung down to it', () => {
    const roofs = ironRoofs(boxes);
    // Two slabs that run into each other are one roof: drawn as two, they would flicker where they cross.
    expect(roofs).toHaveLength(1);
    const { half } = roofs[0]!;
    expect(half.x).toBeCloseTo(10);
    expect(ROOF_HOLLOW).toBeLessThanOrEqual(BED_DEPTH);
    const beams = roofFrame(roofs[0]!);
    expect(Math.min(...beams.map((b) => b.lo[1]))).toBe(-half.y);
    for (const { lo, hi } of beams) {
      for (const [i, h] of [half.x, half.y, half.z].entries()) {
        expect(lo[i]!).toBeLessThan(hi[i]!);
        expect(lo[i]!).toBeGreaterThanOrEqual(-h - 1e-9);
        expect(hi[i]!).toBeLessThanOrEqual(h + 1e-9);
      }
    }
  });
});
