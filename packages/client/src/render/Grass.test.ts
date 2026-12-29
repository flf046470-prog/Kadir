import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, buildLevel } from '@kc/core';
import { profileFor } from '../platform/Platform.js';
import { GRASS_REACH, plantGrass } from './Grass.js';
import { UNDERGROWTH_TALLEST, bareSpots } from './Undergrowth.js';

const level = buildLevel('jungle-world');
const HEADSET = profileFor('vr', 'medium', DEFAULT_SETTINGS);
const m = new THREE.Matrix4();
const box = new THREE.Box3();

describe('the grass underfoot', () => {
  it('stands round the eye within its reach, the same tufts each time it comes back', () => {
    const grass = plantGrass(level, HEADSET)!;
    const places = (): string[] => Array.from({ length: grass.mesh.count }, (_, i) => (grass.mesh.getMatrixAt(i, m), m.elements.map((v) => v.toFixed(3)).join())).sort();
    grass.see({ x: 24, y: 0.8, z: 6 });
    const first = places();
    expect(first.length).toBeGreaterThan(60);
    // Whatever the eye does within a square, every place in reach has been looked at.
    for (let i = 0; i < grass.mesh.count; i++) {
      grass.mesh.getMatrixAt(i, m);
      expect(Math.hypot(m.elements[12]! - 24, m.elements[14]! - 6)).toBeLessThan(GRASS_REACH + 5);
    }
    grass.see({ x: -20, y: 0.8, z: -6 });
    expect(places()).not.toEqual(first);
    grass.see({ x: 24.1, y: 0.8, z: 6.1 });
    expect(places()).toEqual(first);
    grass.dispose();
  });

  it('is one draw call of a few thousand triangles, and hides nobody', () => {
    let worst = 0;
    const grass = plantGrass(level, HEADSET)!;
    grass.mesh.geometry.computeBoundingBox();
    const triangles = grass.mesh.geometry.getIndex()!.count / 3;
    for (const { position: p } of level.spawns) {
      grass.see(p);
      worst = Math.max(worst, grass.mesh.count);
      for (let i = 0; i < grass.mesh.count; i++) {
        grass.mesh.getMatrixAt(i, m);
        box.copy(grass.mesh.geometry.boundingBox!).applyMatrix4(m);
        expect(box.max.y - m.elements[13]!).toBeLessThan(UNDERGROWTH_TALLEST + 0.06);
      }
    }
    expect(worst * triangles).toBeLessThan(18_000);
    grass.dispose();
  });

  it('keeps off what stands there, the bare places and the water', () => {
    const grass = plantGrass(level, profileFor('pc', 'high', DEFAULT_SETTINGS))!;
    const spots = bareSpots(level);
    const trunks = level.colliders.filter((c) => c.kind === 'cylinder' && c.drawAs === 'trunk');
    // Looked at in the loop and asserted once: an `expect` for every tuft and trunk is millions of them.
    const wrong: string[] = [];
    let looked = 0;
    for (let x = -60; x <= 60; x += 15) {
      for (let z = -60; z <= 60; z += 15) {
        grass.see({ x, y: 1, z });
        for (let i = 0; i < grass.mesh.count; i++) {
          grass.mesh.getMatrixAt(i, m);
          const [gx, gy, gz] = [m.elements[12]!, m.elements[13]!, m.elements[14]!];
          looked++;
          for (const c of trunks) if (c.kind === 'cylinder' && Math.abs(c.center.y - c.halfHeight - gy) < 1 && !(Math.hypot(gx - c.center.x, gz - c.center.z) > c.radius - 0.05)) wrong.push(`in a trunk at ${gx}, ${gz}`);
          for (const s of spots) if (Math.abs(s.y - gy) < 1 && !(Math.hypot(gx - s.x, gz - s.z) > s.radius * 0.4)) wrong.push(`on a bare place at ${gx}, ${gz}`);
          for (const p of level.pools ?? []) if (gx > p.minX && gx < p.maxX && gz > p.minZ && gz < p.maxZ) wrong.push(`in the water at ${gx}, ${gz}`);
        }
      }
    }
    expect(looked).toBeGreaterThan(1000);
    expect(trunks.length * spots.length).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
    grass.dispose();
    expect(plantGrass(level, { ...HEADSET, textureDetail: 'none' })).toBeNull();
  });

  it('grows in clumps in the red canyon, and on the ice only in the shelter of something', () => {
    const count = (id: string): { least: number; most: number; places: { x: number; z: number }[] } => {
      const grass = plantGrass(buildLevel(id), HEADSET)!;
      const [counts, places]: [number[], { x: number; z: number }[]] = [[], []];
      for (let x = -30; x <= 30; x += 10) {
        for (let z = -30; z <= 30; z += 10) {
          grass.see({ x, y: 1, z });
          counts.push(grass.mesh.count);
          for (let i = 0; i < grass.mesh.count; i++) {
            grass.mesh.getMatrixAt(i, m);
            places.push({ x: m.elements[12]!, z: m.elements[14]! });
          }
        }
      }
      grass.dispose();
      return { least: Math.min(...counts), most: Math.max(...counts), places };
    };
    const canyon = count('outback-station');
    expect(canyon.most).toBeGreaterThan(150);
    expect(canyon.least).toBeLessThan(canyon.most / 4);
    const ice = count('glacier-world');
    expect(ice.places.length).toBeGreaterThan(50);
    expect(ice.places.length).toBeLessThan(canyon.places.length / 3);
    const stones = buildLevel('glacier-world').colliders.filter((c) => c.kind !== 'heightfield' && c.center.y > -0.9);
    for (const { x, z } of ice.places) {
      expect(stones.some((c) => c.kind !== 'heightfield' && Math.hypot(Math.max(0, Math.abs(x - c.center.x) - (c.kind === 'box' ? Math.max(c.half.x, c.half.z) : c.radius)), Math.max(0, Math.abs(z - c.center.z) - (c.kind === 'box' ? Math.max(c.half.x, c.half.z) : c.radius))) < 1.3)).toBe(true);
    }
  });
});
