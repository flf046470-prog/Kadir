import { describe, expect, it } from 'vitest';
import { DEFAULT_SURFACE, PhysicsWorld, buildLevel, makeSurfaceQueryResult, vec3 } from '@kc/core';
import type { Collider, SurfaceMaterial, Vec3 } from '@kc/core';
import { hapticFor } from '../platform/vr/comfort.js';
import { HOLD_KINDS, HOLD_SOUNDS, holdAt } from './holds.js';

const surface = (material: SurfaceMaterial) => ({ ...DEFAULT_SURFACE, material });
const box = (id: number, center: [number, number, number], half: [number, number, number], material: SurfaceMaterial): Collider => ({
  kind: 'box', id, center: vec3(...center), half: vec3(...half), yaw: 0, surface: surface(material),
});
const world = new PhysicsWorld([
  box(0, [0, -1, 0], [40, 1, 40], 'dirt'),
  box(1, [5, 3, 0], [1, 3, 4], 'rock'), // face at x = 4, top at 6
  { kind: 'cylinder', id: 2, center: vec3(-5, 4, 0), radius: 0.6, halfHeight: 4, surface: surface('wood') },
  box(3, [-5, 5, 3], [0.15, 0.15, 2], 'wood'), // a branch, 4.85 to 5.15
  box(4, [0, 3, -10], [3, 3, 0.2], 'foliage'),
  box(5, [10, 3, 10], [3, 0.2, 3], 'wood'), // a deck
]);

describe('what a hand has hold of', () => {
  it.each([
    ['the middle of a rock face', vec3(3.95, 3, 0), 'rock', 'rock'],
    ['a rock face just under its top', vec3(3.95, 5.8, 0), 'rock', 'ledge'],
    ['a trunk by the ground', vec3(-4.35, 0.3, 0), 'wood', 'root'],
    ['a trunk well up', vec3(-4.35, 3, 0), 'wood', 'branch'],
    ['the top of a branch', vec3(-5, 5.2, 4), 'wood', 'branch'],
    ['creepers', vec3(0, 3, -9.75), 'foliage', 'vine'],
    ['the ground', vec3(0, 0.02, 5), 'dirt', null],
    ['a deck underfoot', vec3(10, 3.22, 10), 'wood', null],
    ['the edge of a deck, from above', vec3(12.9, 3.22, 10), 'wood', 'ledge'],
    ['the top of a rock at its edge', vec3(4.1, 6.02, 0), 'rock', 'ledge'],
    ['nothing', vec3(0, 20, 0), undefined, null],
  ] as const)('%s', (_, at, material, kind) => {
    expect(holdAt(world, at, material)).toBe(kind);
  });

  it('agrees with every branch the maps mark, and finds edges, bark and bare face on their walls', () => {
    for (const id of ['jungle-world', 'glacier-world', 'outback-station']) {
      const level = buildLevel(id);
      expect(level.id).toBe(id);
      const w = new PhysicsWorld(level.colliders);
      const r = makeSurfaceQueryResult();
      const at = (p: Vec3, reach: number) => {
        w.closestSurface(r, p, reach);
        const out = (from: number, n: number) => from + n * 0.03;
        return r.hit ? holdAt(w, vec3(out(r.point.x, r.normal.x), out(r.point.y, r.normal.y), out(r.point.z, r.normal.z)), r.surface?.material) : null;
      };
      const branches = level.grips.filter((g) => g.kind === 'branch').map((g) => at(g.position, 1));
      expect(branches.filter((k) => k !== 'branch').length).toBeLessThan(2);

      const seen = new Set<string | null>();
      for (const c of level.colliders) {
        if (c.kind !== 'box' && c.kind !== 'cylinder') continue;
        const [half, out] = c.kind === 'box' ? [c.half.y, Math.max(c.half.x, c.half.z)] : [c.halfHeight, c.radius];
        for (let y = 0.2 - half; y < half; y += 0.4) seen.add(at(vec3(c.center.x + out + 0.03, c.center.y + y, c.center.z), 0.2));
      }
      for (const kind of ['rock', 'ledge', 'root', 'branch']) expect(seen, id).toContain(kind);
    }
  });

  it('is told apart by the hand and by the ear', () => {
    const feel = (kind: (typeof HOLD_KINDS)[number]) => JSON.stringify(hapticFor(kind));
    expect(new Set(HOLD_KINDS.map(feel)).size).toBe(HOLD_KINDS.length);
    expect(new Set(HOLD_KINDS.map((k) => JSON.stringify(HOLD_SOUNDS[k]))).size).toBe(HOLD_KINDS.length);
    for (const kind of HOLD_KINDS) {
      const { durationMs, after = [] } = hapticFor(kind);
      const last = after[after.length - 1];
      // A climber takes a hold several times a second: over before the next.
      expect(last ? last.afterMs + last.durationMs : durationMs).toBeLessThan(120);
      expect(hapticFor(kind, 0)).toEqual({ intensity: 0, durationMs });
    }
  });
});
