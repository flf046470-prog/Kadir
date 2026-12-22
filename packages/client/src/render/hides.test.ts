import { LAUNCH_ANIMALS } from '@kc/core';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { hideAt, type Face, type Place } from './hides.js';
import { blendSkin, refine, type Surface } from './refine.js';

const face: Face = { eyes: new THREE.Vector3(0, 1.4, 0.2), nose: new THREE.Vector3(0, 1.28, 0.36), apart: 0.062 };
const on = (x: number, y: number, z: number, n: [number, number, number], bone = 'spine', paint: Partial<Place> = {}): Place => ({
  p: new THREE.Vector3(x, y, z),
  n: new THREE.Vector3(...n).normalize(),
  belly: 0,
  accent: 0,
  dark: 0,
  bone: (...names) => (names.some((s) => bone.startsWith(s)) ? 1 : 0),
  ...paint,
});
const light = (animal: string, at: Place): number => {
  const { r, g, b } = hideAt(animal, at, face).colour;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('a real coat', () => {
  it.each(LAUNCH_ANIMALS.map((a) => a.id).filter((id) => id !== 'bear' && id !== 'panda'))('%s is darker along its back than under its belly', (id) => {
    expect(light(id, on(0, 0.9, 0, [0, 1, 0]))).toBeLessThan(light(id, on(0, 0.6, 0, [0, -1, 0], 'spine', { belly: 1 })) * 0.7);
    // And than its flank, at the same place, where only the way it faces differs.
    expect(light(id, on(0.05, 0.9, 0, [0, 1, 0]))).toBeLessThan(light(id, on(0.05, 0.9, 0, [1, 0, 0])) * 0.95);
  });

  it('wears the marks its species is known by', () => {
    const cheek: [number, number, number] = [0.3, 0, 1];
    // A raccoon's mask between a pale brow and a pale muzzle.
    const mask = light('raccoon', on(0.112, 1.365, 0.2, cheek, 'head'));
    expect(mask).toBeLessThan(light('raccoon', on(0.062, 1.455, 0.2, cheek, 'head')) * 0.2);
    // A fox's stockings, a panda's sleeves, a raccoon's rings.
    expect(light('fox', on(0.1, 0.2, 0.4, [1, 0, 0], 'frontlower'))).toBeLessThan(light('fox', on(0.1, 0.7, 0.4, [1, 0, 0], 'spine')) * 0.2);
    expect(light('panda', on(0.3, 0.9, 0, [1, 0, 0], 'arm', { accent: 1 }))).toBeLessThan(light('panda', on(0.1, 0.8, 0.1, [0, 0, 1])) * 0.05);
    const tail = Array.from({ length: 12 }, (_, i) => light('raccoon', on(0, 0.5 + i * 0.02, -0.3, [0, 0, -1], 'tail2')));
    expect(Math.max(...tail)).toBeGreaterThan(Math.min(...tail) * 3);
  });

  it('has bare skin on its nose, and hair on its back only if it is a beast with hair', () => {
    for (const { id } of LAUNCH_ANIMALS) {
      const back = hideAt(id, on(0, 0.9, 0, [0, 1, 0]), face);
      expect(back.fur > 0, id).toBe(!['frog', 'penguin', 'shark', 'raptor', 'dragon'].includes(id));
    }
    const nose = hideAt('wolf', on(0, 1.28, 0.36, [0, 0, 1], 'head'), face);
    expect(nose.bare).toBeGreaterThan(0.9);
    expect(nose.fur).toBeLessThan(0.001);
  });
});

describe('a refined surface', () => {
  /** A ball of twenty faces, about as coarse as a sculpt's cheek. */
  const ball = (): Surface => {
    const g = new THREE.IcosahedronGeometry(1);
    const points: THREE.Vector3[] = [];
    const at = g.getAttribute('position');
    const triangles: [number, number, number][] = [];
    const find = (i: number): number => {
      const p = new THREE.Vector3().fromBufferAttribute(at, i);
      const known = points.findIndex((q) => q.distanceTo(p) < 1e-4);
      return known >= 0 ? known : points.push(p) - 1;
    };
    for (let i = 0; i < at.count; i += 3) triangles.push([find(i), find(i + 1), find(i + 2)]);
    return {
      points,
      normals: [],
      triangles,
      bones: points.map((_, i) => Uint16Array.of(i, 0, 0, 0)),
      weights: points.map(() => Float32Array.of(1, 0, 0, 0)),
      extra: points.map((_, i) => Float32Array.of(i)),
    };
  };

  it('swells towards the curve its corners describe, and stays closed', () => {
    const flat = refine(ball(), 0);
    expect(flat.triangles).toHaveLength(20);
    const round = refine(ball(), 1);
    expect(round.triangles).toHaveLength(80);
    expect(round.points).toHaveLength(42);
    // A flat cut puts the new points at 0.851 of the radius.
    for (const p of round.points.slice(12)) {
      expect(p.length()).toBeGreaterThan(0.87);
      expect(p.length()).toBeLessThan(1);
    }
    const edges = new Map<string, number>();
    for (const [a, b, c] of round.triangles) for (const [x, y] of [[a, b], [b, c], [c, a]] as const) edges.set([x, y].sort().join(), (edges.get([x, y].sort().join()) ?? 0) + 1);
    expect([...edges.values()].every((n) => n === 2)).toBe(true);
    for (const [i, n] of round.normals.entries()) expect(n.dot(round.points[i]!)).toBeGreaterThan(0);
  });

  it('hangs a new point on the bones of both ends, four at the most, adding up to one', () => {
    const [bones, weights] = blendSkin(Uint16Array.of(1, 2, 3, 4), Float32Array.of(0.4, 0.3, 0.2, 0.1), Uint16Array.of(1, 5, 6, 0), Float32Array.of(0.5, 0.3, 0.2, 0));
    expect([...bones]).toEqual([1, 2, 5, 3]);
    expect(weights.reduce((a, b) => a + b)).toBeCloseTo(1, 5);
    expect(weights[0]).toBeCloseTo(0.9 / 1.7, 5);
  });
});
