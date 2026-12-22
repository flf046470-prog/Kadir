import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_SETTINGS, buildLevel, listLevels } from '@kc/core';
import type { BoxCollider, LevelDef } from '@kc/core';
import { BED_DEPTH, bedLines, bedrockGeometry, isBedrock } from './Bedrock.js';
import { LevelRenderer } from './LevelRenderer.js';
import { profileFor } from '../platform/Platform.js';

/**
 * The rock inside a map is boxes to the physics and beds of rock to the eye. What has a right answer
 * without a GPU: nothing is drawn in front of what stops you, nothing far behind it, tops are where
 * feet land, faces face out, and two boxes that make one wall show no join.
 */

const maps = listLevels().map(({ id }) => buildLevel(id));
const rockOf = (level: LevelDef): BoxCollider[] => level.colliders.filter(isBedrock);
/** How far inside a box a point is: the least distance to a side, negative outside. */
function inside(b: BoxCollider, x: number, y: number, z: number): number {
  const dx = x - b.center.x;
  const dz = z - b.center.z;
  const lx = dx * Math.cos(b.yaw) - dz * Math.sin(b.yaw);
  const lz = dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw);
  return Math.min(b.half.x - Math.abs(lx), b.half.y - Math.abs(y - b.center.y), b.half.z - Math.abs(lz));
}
const wall = (id: number, x: number, y = 5, half = { x: 6, y: 5, z: 1.5 }): BoxCollider =>
  ({ kind: 'box', id, center: { x, y, z: 0 }, half, yaw: 0, surface: { friction: 1, bounciness: 0, flags: 0, material: 'rock' } }) as unknown as BoxCollider;
const levelOf = (boxes: BoxCollider[]): LevelDef => ({ ...(maps[0] as LevelDef), seed: 5, colliders: boxes });

describe('the rock inside a map', () => {
  it('is carved into its boxes by a hand or two and never built out of them', () => {
    for (const level of maps) {
      const boxes = rockOf(level);
      expect(boxes.length, level.id).toBeGreaterThan(20);
      const p = bedrockGeometry(level, boxes, 'full').getAttribute('position');
      let deepest = 0;
      for (let i = 0; i < p.count; i += 7) {
        const depth = Math.max(...boxes.map((b) => inside(b, p.getX(i), p.getY(i), p.getZ(i))));
        expect(depth, `${level.id} vertex ${i}`).toBeGreaterThan(-1e-3);
        deepest = Math.max(deepest, Math.min(...boxes.map((b) => inside(b, p.getX(i), p.getY(i), p.getZ(i))).filter((d) => d > -1e-3)));
      }
      // A bed at its deepest, plus the wear on a rim.
      expect(deepest, level.id).toBeLessThan(BED_DEPTH + 0.13);
      expect(deepest, level.id).toBeGreaterThan(BED_DEPTH * 0.6);
    }
  });

  it('is stood on where it is drawn, and faces out on every side', () => {
    const boxes = [wall(1, 0), { ...wall(2, 30), yaw: 0.6 }];
    const mesh = new THREE.Mesh(bedrockGeometry(levelOf(boxes), boxes, 'full'), new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
    const ray = new THREE.Raycaster();
    for (const b of boxes) {
      for (const [dx, dz] of [[0, 0], [4, 0.6], [-5, -0.9]] as const) {
        const x = b.center.x + dx * Math.cos(b.yaw) + dz * Math.sin(b.yaw);
        const z = b.center.z - dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw);
        ray.set(new THREE.Vector3(x, 40, z), new THREE.Vector3(0, -1, 0));
        expect(ray.intersectObject(mesh)[0]?.point.y).toBeCloseTo(10, 5);
        ray.set(new THREE.Vector3(x, -40, z), new THREE.Vector3(0, 1, 0));
        expect(ray.intersectObject(mesh)[0]?.point.y).toBeCloseTo(0, 5);
      }
      for (const side of [0, 1, 2, 3]) {
        const a = b.yaw + (side * Math.PI) / 2;
        const out = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
        const from = new THREE.Vector3(b.center.x, 5.3, 0).addScaledVector(out, 20);
        ray.set(from, out.clone().negate());
        const reach = side % 2 === 0 ? b.half.z : b.half.x;
        const hit = ray.intersectObject(mesh).find((h) => Math.abs(h.distance - (20 - reach)) < 1);
        expect(hit, `side ${side}`).toBeDefined();
        expect((hit as THREE.Intersection).distance).toBeGreaterThanOrEqual(20 - reach - 1e-4);
        expect((hit as THREE.Intersection).distance).toBeLessThan(20 - reach + BED_DEPTH + 0.01);
      }
    }
  });

  it('shows no join where two boxes make one wall, side by side or stacked', () => {
    const boxes = [wall(1, -6), wall(2, 6), wall(3, -6, 12, { x: 6, y: 2, z: 1.5 }), wall(4, 6, 12, { x: 6, y: 2, z: 1.5 })];
    const mesh = new THREE.Mesh(bedrockGeometry(levelOf(boxes), boxes, 'full'), new THREE.MeshBasicMaterial());
    const depth = (x: number, y: number): number => new THREE.Raycaster(new THREE.Vector3(x, y, 10), new THREE.Vector3(0, 0, -1)).intersectObject(mesh)[0]!.distance;
    for (let y = 0.5; y < 13.5; y += 0.37) expect(Math.abs(depth(-0.002, y) - depth(0.002, y)), `y ${y}`).toBeLessThan(0.01);
    // A rim is worn where a wall ends, not across the middle of one: no groove along the joint. A
    // bed's own step may fall there, so it is held to the rock either side of it.
    for (let x = -11; x < 11; x += 0.9) {
      const deepest = Math.max(depth(x, 9.6), depth(x, 10.4));
      for (const y of [9.98, 10.02]) expect(depth(x, y), `x ${x} y ${y}`).toBeLessThan(deepest + 0.04);
    }
  });

  it('is cut in beds, the same beds everywhere, and is one mesh a surface within its budget', () => {
    const low = bedLines(9, -20, 30, 'full');
    expect(bedLines(9, 3, 30, 'full')).toEqual(low.filter((y) => y > 3));
    for (const level of maps) {
      const count = (platform: 'pc' | 'vr', tier: 'high' | 'medium'): number => {
        const renderer = new LevelRenderer(level, profileFor(platform, tier, DEFAULT_SETTINGS));
        let triangles = 0;
        let meshes = 0;
        renderer.group.traverse((o) => {
          if (!(o instanceof THREE.Mesh) || o.userData.kind !== 'bedrock') return;
          triangles += o.geometry.getAttribute('position').count / 3;
          meshes++;
          expect(o.geometry.getAttribute('color')).toBeDefined();
          expect((o.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
        });
        expect(meshes, level.id).toBeLessThanOrEqual(3);
        renderer.dispose();
        return triangles;
      };
      const full = count('pc', 'high');
      const lite = count('vr', 'medium');
      expect(full, level.id).toBeLessThan(65_000);
      expect(lite, level.id).toBeLessThan(26_000);
    }
  }, 60_000);
});
