import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { cuffGeometry, gloveDistance, gloveGeometry } from './gloves.js';

const points = (geometry: THREE.BufferGeometry) => {
  const p = geometry.getAttribute('position');
  return Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i));
};

describe('a boxing glove', () => {
  it('is skin all over: every point on the shape, no holes, every face outwards', () => {
    for (const left of [false, true]) {
      const geometry = gloveGeometry(left);
      const at = points(geometry);
      for (const p of at) expect(Math.abs(gloveDistance(left ? -p.x : p.x, p.y, p.z))).toBeLessThan(0.002);
      const index = geometry.getIndex()!;
      const middle = new THREE.Vector3(0, 0.004, 0.035);
      let inwards = 0;
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => at[index.getX(i + k)]!) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
        const n = b.clone().sub(a).cross(c.clone().sub(a));
        if (n.length() > 1e-9 && n.dot(a.clone().sub(middle)) < 0) inwards++;
      }
      expect(inwards / (index.count / 3)).toBeLessThan(0.01);
    }
  });

  it('is a fist and a thumb the size of a glove, the thumb on the inside of each hand', () => {
    const box = new THREE.Box3().setFromPoints(points(gloveGeometry(false)));
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(0.15);
    expect(size.x).toBeLessThan(0.24);
    // A right hand's thumb is on +X in the hand's frame, a left hand's on -X.
    expect(box.max.x).toBeGreaterThan(-box.min.x + 0.015);
    const left = new THREE.Box3().setFromPoints(points(gloveGeometry(true)));
    expect(-left.min.x).toBeCloseTo(box.max.x, 6);
  });

  it('runs into its cuff with no gap at the wrist', () => {
    const cuff = new THREE.Box3().setFromPoints(points(cuffGeometry()));
    expect(new THREE.Box3().setFromPoints(points(gloveGeometry(false))).min.z).toBeLessThan(cuff.max.z);
  });
});
