import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PhysicsWorld, buildLevel, heightfieldMaxX } from '@kc/core';
import type { HeightfieldCollider } from '@kc/core';
import { bankGeometry, banksOf } from './Banks.js';
import { terrainGeometry } from './Terrain.js';
import { BED_DEPTH } from './rockBoxes.js';

const level = buildLevel('outback-station');
const world = new PhysicsWorld(level.colliders);
const grounds = level.colliders.filter((c): c is HeightfieldCollider => c.kind === 'heightfield').map((hf) => ({ hf, banks: banksOf(hf, world) }));

describe('the broken edge of a terrain', () => {
  it('is found over the gorge, and nowhere on a map whose ground runs into a slope', () => {
    const west = grounds.find(({ hf }) => Math.abs(heightfieldMaxX(hf) + 90) < 0.1);
    expect(west?.banks.map((b) => b.side)).toContain('maxX');
  });

  it('is drawn inside its solid, no further back than a hand can miss, and faces out', () => {
    for (const { hf, banks } of grounds) {
      if (!banks.length) continue;
      const geometry = bankGeometry(level, [{ hf, banks }], 'lite') as THREE.BufferGeometry;
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
      const at = geometry.getAttribute('position');
      const edge = heightfieldMaxX(hf);
      for (const bank of banks.filter((b) => b.side === 'maxX')) {
        for (let i = 0; i < at.count; i++) expect(at.getX(i)).toBeLessThanOrEqual(edge + 1e-4);
        for (let z = bank.from + 0.3; z < bank.to; z += 1.7) {
          // Front faces only: one wound the wrong way is a hole.
          const hit = new THREE.Raycaster(new THREE.Vector3(edge + 3, hf.bottom + 0.5, z), new THREE.Vector3(-1, 0, 0)).intersectObject(mesh)[0];
          expect(hit, `z ${z}`).toBeDefined();
          expect((hit as THREE.Intersection).distance).toBeLessThanOrEqual(3 + BED_DEPTH + 1e-3);
        }
      }
    }
  });

  it('leaves no gap between the ground and the bank under it', () => {
    for (const { hf, banks } of grounds) {
      const bank = banks.find((b) => b.side === 'maxX');
      if (!bank) continue;
      const parts = [terrainGeometry(hf, banks, level.seed, 'lite'), bankGeometry(level, [{ hf, banks }], 'lite') as THREE.BufferGeometry].map(
        (g) => new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })),
      );
      const edge = heightfieldMaxX(hf);
      for (let z = bank.from + 0.3; z < bank.to; z += 0.9) {
        // From out over the drop, down onto where the two meet.
        for (const back of [0.05, 0.2, 0.35, 0.44, 0.6]) {
          const from = new THREE.Vector3(edge + 4, 6, z);
          const to = new THREE.Vector3(edge - back, 0, z);
          const hits = new THREE.Raycaster(from, to.sub(from).normalize()).intersectObjects(parts);
          expect(hits.length, `z ${z} back ${back}`).toBeGreaterThan(0);
        }
      }
    }
  });
});
