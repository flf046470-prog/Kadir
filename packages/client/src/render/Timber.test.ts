import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLevel } from '@kc/core';
import { SINK, grainTextures, isTimber, isTimberPost, timberGeometry } from './Timber.js';
import { colliderMatrix } from './LevelRenderer.js';

describe('timber', () => {
  it.each(['jungle-world', 'glacier-world', 'outback-station'])('%s: every board lies in its box, and the top is where the feet are', (id) => {
    const boxes = buildLevel(id).colliders.filter(isTimber);
    expect(boxes.length).toBeGreaterThan(10);
    for (const box of boxes) {
      const g = timberGeometry([box], 1);
      const into = colliderMatrix(box, new THREE.Matrix4()).invert();
      const pos = g.getAttribute('position');
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(into);
        for (const axis of [v.x, v.y, v.z]) expect(Math.abs(axis)).toBeLessThanOrEqual(0.5 + 1e-4);
      }
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
      let hits = 0;
      for (let i = 0; i < 40; i++) {
        const local = new THREE.Vector3((((i * 0.618) % 1) - 0.5) * 0.98, 0.5, (((i * 0.382) % 1) - 0.5) * 0.98).applyMatrix4(colliderMatrix(box, new THREE.Matrix4()));
        const hit = new THREE.Raycaster(local.clone().add(new THREE.Vector3(0, 1, 0)), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)[0];
        if (hit && box.center.y + box.half.y - hit.point.y <= SINK + 1e-3) hits++;
      }
      // All but the odd ray that goes down a gap.
      expect(hits, `box at ${box.center.x.toFixed(1)}, ${box.center.z.toFixed(1)}`).toBeGreaterThan(29);
    }
    expect(timberGeometry(boxes, 1).getAttribute('position').count / 3).toBeLessThan(45_000);
  });

  it('hews every bare post out of the cylinder that stops you', () => {
    const level = buildLevel('outback-station');
    const posts = level.colliders.filter(isTimberPost);
    expect(posts.length).toBeGreaterThan(20);
    for (const post of posts) {
      const g = timberGeometry([], 1, [post]);
      const p = g.getAttribute('position');
      let most = 0;
      for (let i = 0; i < p.count; i++) most = Math.max(most, Math.hypot(p.getX(i) - post.center.x, p.getZ(i) - post.center.z));
      expect(most).toBeCloseTo(post.radius, 4);
      expect(g.boundingBox!.max.y).toBeCloseTo(post.center.y + post.halfHeight, 4);
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
      const side = new THREE.Raycaster(new THREE.Vector3(post.center.x + 3, post.center.y, post.center.z + 0.01), new THREE.Vector3(-1, 0, 0)).intersectObject(mesh)[0];
      expect(side!.point.x - post.center.x).toBeGreaterThan(post.radius * 0.9);
      const down = new THREE.Raycaster(new THREE.Vector3(post.center.x + 0.01, post.center.y + 20, post.center.z + 0.02), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)[0];
      expect(down!.point.y).toBeCloseTo(post.center.y + post.halfHeight, 4);
    }
  });

  it('has a grain that is not flat, blank or broken at the seam', () => {
    const { map } = grainTextures(64);
    const d = map.image.data as Uint8Array;
    const at = (x: number, y: number): number => d[(((y + 64) % 64) * 64 + ((x + 64) % 64)) * 4]!;
    let seam = 0;
    let inside = 0;
    const seen = new Set<number>();
    for (let i = 0; i < 64; i++) {
      seam += Math.abs(at(0, i) - at(-1, i)) + Math.abs(at(i, 0) - at(i, -1));
      inside += Math.abs(at(20, i) - at(19, i)) + Math.abs(at(i, 20) - at(i, 19));
      for (let j = 0; j < 64; j++) seen.add(at(i, j));
    }
    expect(seen.size).toBeGreaterThan(30);
    expect(seam).toBeLessThan(inside * 1.8);
  });
});
