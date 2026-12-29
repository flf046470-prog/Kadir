import { describe, expect, it } from 'vitest';
import { Rand } from '@kc/core';
import { BED_DEPTH, square } from './rockBoxes.js';

interface P { x: number; z: number }

const crosses = (a: P, b: P, c: P, d: P): boolean => {
  const o = (p: P, q: P, r: P): number => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < -1e-9 && o(c, d, a) * o(c, d, b) < -1e-9;
};
const crossings = (ring: readonly P[]): number => {
  let n = 0;
  for (let i = 0; i < ring.length; i++) {
    for (let j = i + 2; j < ring.length; j++) {
      if ((j + 1) % ring.length !== i && crosses(ring[i]!, ring[i + 1]!, ring[j]!, ring[(j + 1) % ring.length]!)) n++;
    }
  }
  return n;
};

describe('the outline of a rock', () => {
  it('never crosses itself, however each side was cut: a top would have a hole there', () => {
    const rand = new Rand(5);
    let before = 0;
    for (let k = 0; k < 400; k++) {
      const half = { x: rand.range(1.2, 6), z: rand.range(1.2, 6) };
      const [nx, nz] = [rand.int(1, 7), rand.int(1, 7)];
      // Columns are nearer together at the ends, as a box's are.
      const line = (n: number, h: number): number[] => Array.from({ length: n + 1 }, (_, i) => (i === 0 ? -h : i === n ? h : i === 1 ? 0.25 - h : i === n - 1 ? h - 0.25 : -h + (2 * h * i) / n));
      const [xs, zs] = [line(nx, half.x), line(nz, half.z)];
      const plan: P[] = [];
      for (let i = 0; i < nx; i++) plan.push({ x: xs[i]!, z: -half.z });
      for (let i = 0; i < nz; i++) plan.push({ x: half.x, z: zs[i]! });
      for (let i = nx; i > 0; i--) plan.push({ x: xs[i]!, z: half.z });
      for (let i = nz; i > 0; i--) plan.push({ x: -half.x, z: zs[i]! });
      const nodes = plan.map((p) => {
        const cut = (at: number, h: number): number => (Math.abs(at) === h ? at - Math.sign(at) * rand.range(0, BED_DEPTH) : at);
        return { x: cut(p.x, half.x), z: cut(p.z, half.z) };
      });
      before += crossings(nodes) > 0 ? 1 : 0;
      square(nodes, plan, [0, nx, nx + nz, 2 * nx + nz]);
      expect(crossings(nodes)).toBe(0);
      nodes.forEach((n, i) => {
        // And only ever into the box.
        expect(Math.abs(n.x)).toBeLessThanOrEqual(half.x);
        expect(Math.abs(n.z)).toBeLessThanOrEqual(half.z);
        expect(Math.hypot(n.x - plan[i]!.x, n.z - plan[i]!.z)).toBeLessThan(BED_DEPTH * 1.5);
      });
    }
    expect(before).toBeGreaterThan(100);
  });
});
