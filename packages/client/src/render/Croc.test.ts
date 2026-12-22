import type { EntitySnapshot } from '@kc/core';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CROC_LENGTH, CROC_NOSE, CROC_WATERLINE, CrocView, crocGeometry } from './Croc.js';

const at = (x: number, z: number, y = 1.4): EntitySnapshot => ({ id: 60009, gadgetId: 'croc', ownerId: '', kind: 'body', x, y, z, radius: 0.5 });

describe('the crocodile', () => {
  it('is its length, wound outwards, with eyes and back out of the water and its belly in it', () => {
    const g = crocGeometry();
    g.computeBoundingBox();
    const box = g.boundingBox as THREE.Box3;
    expect(box.max.z).toBeCloseTo(CROC_NOSE, 1);
    expect(box.min.z).toBeCloseTo(CROC_NOSE - CROC_LENGTH, 1);
    expect(box.max.y).toBeGreaterThan(CROC_WATERLINE + 0.08);
    expect(box.min.y).toBeLessThan(CROC_WATERLINE - 0.25);
    expect((g.index as THREE.BufferAttribute).count / 3).toBeLessThan(12000);
    // Front faces only: a ray from any side meets the hide on the way in.
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    for (const from of [[0, 3, 0], [3, 0.05, -0.4], [-3, 0.05, -0.4], [0, -3, 0]] as const) {
      const o = new THREE.Vector3(...from);
      const hit = new THREE.Raycaster(o, new THREE.Vector3(0, 0, -0.3).sub(o).normalize()).intersectObject(mesh)[0];
      expect(hit?.distance ?? 99, from.join()).toBeLessThan(3.05);
      expect(hit?.distance ?? 0, from.join()).toBeGreaterThan(2.4);
    }
  });

  it('faces the way it swims, and is not drawn where a finished round leaves it', () => {
    const view = new CrocView(false);
    for (let i = 0; i < 120; i++) view.update([at(i * 0.05, 0)], 1 / 60);
    expect(view.mesh.visible).toBe(true);
    expect(view.mesh.rotation.y).toBeCloseTo(Math.PI / 2, 1);
    expect(view.wake?.speed).toBeCloseTo(3, 0);
    view.update([at(0, 0, -90)], 1 / 60);
    expect(view.mesh.visible).toBe(false);
    expect(view.wake).toBeNull();
    view.dispose();
  });
});
