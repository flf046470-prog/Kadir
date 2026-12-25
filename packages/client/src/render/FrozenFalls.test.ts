import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildLevel } from '@kc/core';
import { frozenFalls, isIceColumn } from './FrozenFalls.js';
import { FALL, HOLLOW_ATTRIBUTE } from './ice.js';
import { BED_DEPTH } from './rockBoxes.js';

const level = buildLevel('glacier-world');
const columns = level.colliders.filter(isIceColumn);

describe('columns of ice', () => {
  it('finds the crevasse its columns', () => {
    expect(columns.length).toBeGreaterThan(2);
  });

  it.each(['full', 'lite'] as const)('keeps to the cylinder that is held, and to the top that is stood on (%s)', (detail) => {
    for (const c of columns) {
      const geometry = frozenFalls(level, [c], null, detail) as THREE.BufferGeometry;
      const at = geometry.getAttribute('position');
      let top = -Infinity;
      for (let i = 0; i < at.count - 1; i++) {
        const r = Math.hypot(at.getX(i) - c.center.x, at.getZ(i) - c.center.z);
        expect(r).toBeLessThanOrEqual(c.radius + 1e-4);
        expect(r).toBeGreaterThan(c.radius - BED_DEPTH - 1e-4);
        top = Math.max(top, at.getY(i));
      }
      expect(top).toBeCloseTo(c.center.y + c.halfHeight, 4);
      // Closed from above and from the side: front faces only.
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
      const down = new THREE.Raycaster(new THREE.Vector3(c.center.x + 0.1, top + 1, c.center.z + 0.05), new THREE.Vector3(0, -1, 0));
      expect(down.intersectObject(mesh)[0]?.distance).toBeCloseTo(1, 3);
      for (let k = 0; k < 9; k++) {
        const way = new THREE.Vector3(Math.cos(k * 0.7), 0, Math.sin(k * 0.7));
        const from = new THREE.Vector3(c.center.x, c.center.y + k * 0.4 - 1.5, c.center.z).addScaledVector(way, c.radius + 2);
        expect(new THREE.Raycaster(from, way.negate()).intersectObject(mesh)[0]?.distance).toBeLessThan(2 + BED_DEPTH + 0.02);
      }
    }
  });

  it('is marked as water that froze as it ran, and its top is not', () => {
    const hollow = (frozenFalls(level, columns, null, 'lite') as THREE.BufferGeometry).getAttribute(HOLLOW_ATTRIBUTE);
    const values = Array.from({ length: hollow.count }, (_, i) => hollow.getX(i));
    expect(values.filter((v) => v === 0).length).toBeGreaterThan(0);
    for (const v of values) expect(v === 0 || (v >= FALL && v <= FALL + 1)).toBe(true);
  });
});
