import { existsSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, PhysicsWorld, SurfaceFlags, buildLevel, makeRaycastResult, vec3 } from '@kc/core';
import { profileFor } from '../platform/Platform.js';
import { packStill, trianglesSeen } from './pack.js';
import { UNDERGROWTH_TALLEST, bareSpots, biomeFor, growUndergrowth, plantUndergrowth, undergrowthShare } from './Undergrowth.js';
import type { CylinderCollider } from '@kc/core';
import type { Biome, Undergrowth } from './Undergrowth.js';
import { UNDERGROWTH_ATLAS } from './undergrowthAtlas.js';

const MAPS = ['jungle-world', 'glacier-world', 'outback-station'];
const DOWN = vec3(0, -1, 0);

const beds = new Map<string, Undergrowth[]>();
const grown = (id: string): Undergrowth[] => {
  let all = beds.get(id);
  if (!all) beds.set(id, (all = growUndergrowth(buildLevel(id), biomeFor(id) as Biome, 1)));
  return all;
};

/** Every corner of everything that grows on a map, in the world. */
function* corners(all: readonly Undergrowth[], every = 1): Generator<THREE.Vector3> {
  const v = new THREE.Vector3();
  for (const { geometry, position } of all) {
    const at = geometry.getAttribute('position');
    for (let i = 0; i < at.count; i += every) yield v.fromBufferAttribute(at, i).add(position);
  }
}

const triangles = (all: readonly Undergrowth[]): number => all.reduce((n, b) => n + (b.geometry.getIndex() as THREE.BufferAttribute).count / 3, 0);

describe.each(MAPS)('what grows on %s', (id) => {
  const level = buildLevel(id);
  const world = new PhysicsWorld(level.colliders);

  it('stands on the ground that collides, and is too low to hide in', () => {
    const hit = makeRaycastResult();
    let measured = 0;
    let highest = 0;
    let over = 0;
    let deepest = 0;
    for (const v of corners(grown(id), id === 'glacier-world' ? 1 : 7)) {
      world.raycast(hit, vec3(v.x, v.y + 0.5, v.z), DOWN, 1.4);
      // On a slope the tip of a leaning leaf is over lower ground than its foot is.
      // A leaf leaning over a stone, or the far end of one hanging past an edge, is not over its own ground.
      if (!hit.hit || hit.normal.y < 0.96 || hit.point.y > v.y + 0.08) continue;
      measured++;
      highest = Math.max(highest, v.y - hit.point.y);
      if (v.y - hit.point.y > UNDERGROWTH_TALLEST + 0.06) over++;
      deepest = Math.min(deepest, v.y - hit.point.y);
    }
    expect(measured).toBeGreaterThan(id === 'glacier-world' ? 30 : 5000);
    // One tip in ten thousand hangs out past the lip of a bank, over lower ground than it stands on.
    expect(over / measured).toBeLessThan(1e-4);
    expect(highest).toBeLessThan(0.9);
    expect(highest).toBeGreaterThan(0.1);
    expect(deepest).toBeGreaterThan(-0.09);
  });

  it('keeps off everything standing there, out of the water, and clear of where things happen', () => {
    const spots = bareSpots(level);
    const hit = makeRaycastResult();
    // Not the ground itself, which the test above holds them to: it was two thirds of what this counted.
    const standing = new PhysicsWorld(level.colliders.filter((c) => c.kind !== 'heightfield'));
    let inside = 0;
    let total = 0;
    for (const v of corners(grown(id), id === 'glacier-world' ? 3 : 29)) {
      total++;
      if (standing.isPointInsideSolid(vec3(v.x, v.y + 0.12, v.z))) inside++;
      for (const s of spots) {
        if (Math.abs(s.y - v.y) > 1.5) continue;
        expect(Math.hypot(s.x - v.x, s.z - v.z), `over the spot at ${s.x}, ${s.z}`).toBeGreaterThan(s.radius - 0.65);
      }
      // The bank over a pool is inside its rectangle too, and is dry.
      for (const p of level.pools ?? []) expect(v.y < p.surfaceY && v.x > p.minX + 0.7 && v.x < p.maxX - 0.7 && v.z > p.minZ + 0.7 && v.z < p.maxZ - 0.7).toBe(false);
      world.raycast(hit, vec3(v.x, v.y + 0.3, v.z), DOWN, 0.28);
      if (hit.hit) expect((hit.surface.flags & SurfaceFlags.Water) !== 0 && hit.point.y > v.y + 0.35).toBe(false);
    }
    // Leaves reach into what they grow against; plants do not stand in it.
    expect(inside / total).toBeLessThan(id === 'glacier-world' ? 0.05 : 0.03);
  });

  it('is the same for everybody', () => {
    const again = growUndergrowth(buildLevel(id), biomeFor(id) as Biome, 1);
    expect(triangles(again)).toBe(triangles(grown(id)));
    expect(again.at(-1)?.geometry.getAttribute('position').array).toEqual(grown(id).at(-1)?.geometry.getAttribute('position').array);
  });

  it('has leaves heaped against the foot of every tree that stands on the forest floor', () => {
    if (biomeFor(level.id) !== 'jungle') return;
    const low = growUndergrowth(level, 'jungle', 0.6).filter((g) => g.layer === 'low');
    const trunks = level.colliders.filter((c): c is CylinderCollider => c.kind === 'cylinder' && c.drawAs === 'trunk' && Math.abs(c.center.y - c.halfHeight) < 0.1 && Math.hypot(c.center.x, c.center.z) < 20);
    expect(trunks.length).toBeGreaterThan(5);
    for (const { center, radius } of trunks) {
      let near = 0;
      for (const { geometry, position } of low) {
        const at = geometry.getAttribute('position');
        for (let i = 0; i < at.count; i++) if (Math.hypot(at.getX(i) + position.x - center.x, at.getZ(i) + position.z - center.z) < radius + 0.9) near++;
      }
      expect(near, `${center.x}, ${center.z}`).toBeGreaterThan(40);
    }
  });

  it('is within its share of a headset frame from every spawn', () => {
    const group = new THREE.Group();
    plantUndergrowth(group, level, profileFor('vr', 'medium', DEFAULT_SETTINGS));
    const pack = packStill(group);
    expect(pack.meshes.length).toBeLessThanOrEqual(2);
    const camera = new THREE.PerspectiveCamera(100, 1, 0.05, 700);
    let worst = 0;
    for (const s of level.spawns) {
      for (let a = 0; a < 8; a++) {
        camera.position.set(s.position.x, s.position.y + 0.4, s.position.z);
        camera.rotation.set(0, (a * Math.PI) / 4, 0);
        camera.updateMatrixWorld();
        pack.see(camera.position);
        worst = Math.max(worst, pack.meshes.reduce((n, b) => n + trianglesSeen(b, camera), 0));
      }
    }
    expect(worst).toBeLessThan(36_000);
  });
});

describe('the undergrowth', () => {
  it('thins with the tier, and is not there at all where nothing is textured', () => {
    const share = (kind: 'vr' | 'pc', tier: 'low' | 'medium' | 'high'): number => undergrowthShare(profileFor(kind, tier, DEFAULT_SETTINGS));
    expect(share('pc', 'low')).toBe(0);
    expect(share('vr', 'medium')).toBeGreaterThan(0.4);
    expect(share('pc', 'medium')).toBeGreaterThan(share('vr', 'medium'));
    expect(share('pc', 'high')).toBeGreaterThan(share('pc', 'medium'));
    const level = buildLevel('jungle-world');
    expect(triangles(growUndergrowth(level, 'jungle', share('vr', 'medium')))).toBeLessThan(triangles(grown('jungle-world')) * 0.75);
    expect(growUndergrowth(level, 'jungle', 0)).toEqual([]);
  });

  it('draws nothing, rather than blank cards, while its atlas is missing', () => {
    const group = new THREE.Group();
    plantUndergrowth(group, buildLevel('jungle-world'), profileFor('pc', 'high', DEFAULT_SETTINGS));
    for (const mesh of packStill(group).meshes) expect((mesh.material as THREE.Material).visible).toBe(false);
  });

  it('has a picture for every map, with an outline inside each', () => {
    for (const [biome, cells] of Object.entries(UNDERGROWTH_ATLAS)) {
      expect(existsSync(new URL(`../../public/textures/plants/${biome}.ktx2`, import.meta.url))).toBe(true);
      for (const cell of Object.values(cells)) {
        expect(cell.u[1]).toBeGreaterThan(cell.u[0]);
        expect(cell.v[1]).toBeLessThanOrEqual(1);
        for (const [l, r] of cell.hull) expect(l >= 0 && r <= 1 && l <= r).toBe(true);
      }
    }
  });
});
