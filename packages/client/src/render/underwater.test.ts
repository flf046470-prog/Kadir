import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SurfaceFlags, buildLevel, DEFAULT_SETTINGS } from '@kc/core';
import { LevelRenderer } from './LevelRenderer.js';
import { profileFor } from '../platform/Platform.js';
import { underwaterLook } from './underwater.js';

const AIR = 0.0075;

describe('the view under water', () => {
  it('is untouched in the air and at the surface', () => {
    for (const depth of [-3, 0, Number.NaN]) expect(underwaterLook(depth, 0, AIR)).toMatchObject({ amount: 0, fogDensity: AIR });
  });

  it('closes in, blue-green, just under it', () => {
    const look = underwaterLook(0.2, 0, AIR);
    expect(look.amount).toBe(1);
    // An arm's length is clear and the far bank, 20 m off, is gone.
    const through = (metres: number): number => Math.exp(-((look.fogDensity * metres) ** 2));
    expect(through(1)).toBeGreaterThan(0.95);
    expect(through(20)).toBeLessThan(0.01);
    const c = new THREE.Color(look.color).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    expect(Math.min(c.g, c.b)).toBeGreaterThan(c.r * 2);
  });

  it('is darker in the dark, and never thinner than the air it replaces', () => {
    const lit = new THREE.Color(underwaterLook(1, 0, AIR).color);
    const cave = new THREE.Color(underwaterLook(1, 0.75, AIR).color);
    expect(cave.g).toBeLessThan(lit.g * 0.6);
    expect(underwaterLook(1, 0, 0.5).fogDensity).toBe(0.5);
  });
});

describe("a pool's surface", () => {
  it('is drawn where it is, over its whole footprint, as the same water as the shallows', () => {
    const level = buildLevel('jungle-world');
    const pool = level.pools![0]!;
    const renderer = new LevelRenderer(level, profileFor('pc', 'high', DEFAULT_SETTINGS));
    const water: THREE.InstancedMesh[] = [];
    renderer.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh && (o.material as THREE.MeshStandardMaterial).transparent && (o.material as THREE.MeshStandardMaterial).customProgramCacheKey() === 'water') water.push(o);
    });
    expect(water).toHaveLength(1);
    const solid = level.colliders.filter((c) => c.surface.flags & SurfaceFlags.Water);
    expect(water[0]!.count).toBe(solid.length + (level.pools ?? []).length);

    renderer.group.updateMatrixWorld(true);
    const cast = new THREE.Raycaster();
    for (const [x, z] of [[pool.minX + 0.1, pool.minZ + 0.1], [(pool.minX + pool.maxX) / 2, (pool.minZ + pool.maxZ) / 2], [pool.maxX - 0.1, pool.maxZ - 0.1]] as const) {
      cast.set(new THREE.Vector3(x, pool.surfaceY + 2, z), new THREE.Vector3(0, -1, 0));
      expect(cast.intersectObject(water[0]!)[0]?.point.y).toBeCloseTo(pool.surfaceY, 5);
      // And from below: a diver looking up sees a surface, not a hole.
      cast.set(new THREE.Vector3(x, pool.surfaceY - 1, z), new THREE.Vector3(0, 1, 0));
      expect(cast.intersectObject(water[0]!)[0]?.point.y).toBeCloseTo(pool.surfaceY, 1);
    }
    renderer.dispose();
  });
});
