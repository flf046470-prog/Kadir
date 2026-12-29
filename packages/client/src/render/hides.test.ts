import { byRank, listCosmetics } from '@kc/core';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { FURS, furOf, hideAt, ownCoat, teamCoat, type Face, type Place } from './hides.js';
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
const light = (coat: string, at: Place): number => {
  const { r, g, b } = hideAt(furOf(coat), at, face).colour;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** `skin_own` is whatever colour its player mixed, and is told apart by that. */
const COATS = listCosmetics().filter((c) => c.slot === 'skin');
const coatOf = (shape: string): string => (shape === 'own' ? ownCoat('#3a7fd0') : shape);

describe('a coat', () => {
  it('is painted for every skin in the catalog, and no two are the same', () => {
    expect(COATS.map((c) => c.visual.shape).filter((shape) => shape !== 'own').toSorted()).toEqual(Object.keys(FURS).toSorted());
    const seen = COATS.map((c) => {
      const fur = furOf(coatOf(c.visual.shape));
      const at = [on(0.05, 0.9, 0, [0, 1, 0]), on(0.1, 0.9, 0, [1, 0, 0]), on(0, 0.4, -0.3, [0, 0, -1], 'tail2')];
      return at.map((p) => hideAt(fur, p, face).colour.getHexString()).join();
    });
    expect(new Set(seen).size).toBe(COATS.length);
  });

  it.each(['red', 'grey', 'western', 'blue', 'wallaby', 'black'])('%s is darker along its back than its flank, and than its belly', (id) => {
    expect(light(id, on(0.05, 0.9, 0, [0, 1, 0]))).toBeLessThan(light(id, on(0.05, 0.9, 0, [1, 0, 0])) * 0.95);
    expect(light(id, on(0, 0.9, 0, [0, 1, 0]))).toBeLessThan(light(id, on(0, 0.6, 0, [0, -1, 0], 'spine', { belly: 1 })) * 0.8);
  });

  it('wears the marks its kind is known by', () => {
    // A grey's tail ends black where a red's is pale; a rock wallaby's and a tree kangaroo's are ringed.
    const tip = on(0, 0.05, -0.6, [0, 1, 0], 'tail4');
    expect(light('grey', tip)).toBeLessThan(light('red', tip) * 0.2);
    for (const id of ['wallaby', 'tree']) {
      const rings = Array.from({ length: 16 }, (_, i) => light(id, on(0, 0.3 + i * 0.02, -0.3, [0, 0, -1], 'tail2')));
      expect(Math.max(...rings), id).toBeGreaterThan(Math.min(...rings) * 1.8);
    }
  });

  it('has bare skin on its nose, and hair on its back', () => {
    for (const c of COATS) {
      expect(hideAt(furOf(coatOf(c.visual.shape)), on(0, 0.9, 0, [0, 1, 0]), face).fur, c.id).toBeGreaterThan(0.008);
      expect(hideAt(furOf(coatOf(c.visual.shape)), on(0, 1.28, 0.36, [0, 0, 1], 'head'), face).bare, c.id).toBeGreaterThan(0.9);
    }
  });

  it('has light in it for moderators and for nobody else', () => {
    for (const c of COATS) expect(furOf(coatOf(c.visual.shape)).glow !== undefined, c.id).toBe(byRank(c.unlock));
  });

  it('is a red for a name it does not know, and the side’s in Conversion Duel', () => {
    expect(furOf('__proto__')).toBe(FURS.red);
    expect(teamCoat('duel', 'chaser')).not.toBe(teamCoat('duel', 'runner'));
    expect(teamCoat('hunt', 'hunter')).toBeNull();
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
      uvs: [],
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
