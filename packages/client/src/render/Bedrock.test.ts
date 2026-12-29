import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_SETTINGS, PhysicsWorld, buildLevel, listLevels, makeRaycastResult } from '@kc/core';
import type { BoxCollider, LevelDef } from '@kc/core';
import { DRIP_CLEAR, bedrockGeometry, columnGeometry, dripstoneGeometry, isBedrock, isRockColumn } from './Bedrock.js';
import { BED_DEPTH, bedLines, rockPalette, rockTint } from './rockBoxes.js';
import type { RockPoint } from './rockBoxes.js';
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

  it('keeps a floor level and wears a roof up into pockets, with no hole at the seam', () => {
    const half = { x: 14, y: 2, z: 11 };
    const slab = wall(1, 0, 20, half);
    const mesh = new THREE.Mesh(bedrockGeometry(levelOf([slab]), [slab], 'full'), new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
    const under: number[] = [];
    for (let x = -13.4; x < 13.5; x += 1.13) {
      for (let z = -10.4; z < 10.5; z += 1.07) {
        const down = new THREE.Raycaster(new THREE.Vector3(x, 40, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)[0];
        expect(down?.point.y, `floor ${x} ${z}`).toBeCloseTo(22, 5);
        const up = new THREE.Raycaster(new THREE.Vector3(x, 0, z), new THREE.Vector3(0, 1, 0)).intersectObject(mesh)[0];
        expect(up, `roof ${x} ${z}`).toBeDefined();
        under.push((up as THREE.Intersection).point.y);
      }
    }
    expect(Math.min(...under)).toBeGreaterThanOrEqual(18 - 1e-4);
    expect(Math.max(...under)).toBeLessThanOrEqual(18 + BED_DEPTH + 1e-4);
    expect(Math.max(...under) - Math.min(...under)).toBeGreaterThan(BED_DEPTH * 0.7);
  });

  it('gathers silt on a floor and shades it at the foot of a wall', () => {
    const palette = rockPalette('jungle-world');
    const floor = (i: number, foot: number): RockPoint => ({ x: i * 1.7, y: 0, z: (i * 7) % 90, bed: 3, hollow: 0, under: 0, up: 1, foot, open: true });
    const light = (foot: number): number => {
      let sum = 0;
      for (let i = 0; i < 400; i++) {
        const c = new THREE.Color();
        rockTint(c, 5, palette, floor(i, foot));
        sum += c.r + c.g + c.b;
      }
      return sum / 400;
    };
    expect(light(0.05)).toBeLessThan(light(10) * 0.8);
    const silt = Array.from({ length: 400 }, (_, i) => rockTint(new THREE.Color(), 5, palette, floor(i, 10))[1]);
    // Bare rock in places and earth in others, not a wash of one over the whole floor.
    expect(silt.filter((w) => w < 0.42).length).toBeGreaterThan(40);
    expect(silt.filter((w) => w > 0.6).length).toBeGreaterThan(40);
    // Sand and snow come from the sky.
    const under = rockTint(new THREE.Color(), 5, rockPalette('glacier-world'), { ...floor(1, 10), open: false })[0];
    expect(under).toBe(0);
  });

  it('hangs dripstone from the roof, out of reach of anybody under it', () => {
    let hung = 0;
    for (const level of maps) {
      const geometry = dripstoneGeometry(level, rockOf(level), 'full');
      if (!geometry) continue;
      const world = new PhysicsWorld(level.colliders);
      const ray = makeRaycastResult();
      const p = geometry.getAttribute('position');
      for (let i = 0; i < p.count; i += 3) {
        const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
        world.raycast(ray, { x, y: y - BED_DEPTH - 0.06, z }, { x: 0, y: -1, z: 0 }, 60);
        expect(ray.hit, `${level.id} ${x} ${y} ${z}`).toBe(true);
        expect(ray.distance + BED_DEPTH + 0.06, `${level.id} ${x} ${y} ${z}`).toBeGreaterThan(DRIP_CLEAR - 0.1);
        hung++;
      }
    }
    expect(hung).toBeGreaterThan(1000);
  });

  it('draws a rock column inside its cylinder, up to the top that is stood on', () => {
    const level = maps.find((m) => m.id === 'jungle-world') as LevelDef;
    const columns = level.colliders.filter(isRockColumn);
    expect(columns.length).toBeGreaterThan(15);
    for (const column of columns) {
      const geometry = columnGeometry(level, [column], 'full') as THREE.BufferGeometry;
      const p = geometry.getAttribute('position');
      let least = Infinity;
      let top = -Infinity;
      for (let i = 0; i < p.count; i++) {
        const out = Math.hypot(p.getX(i) - column.center.x, p.getZ(i) - column.center.z);
        expect(out).toBeLessThanOrEqual(column.radius + 1e-5);
        if (out > 0.01) least = Math.min(least, out);
        top = Math.max(top, p.getY(i));
      }
      expect(column.radius - least).toBeLessThan(BED_DEPTH + 0.07);
      expect(top).toBeCloseTo(column.center.y + column.halfHeight, 5);
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
      const hit = new THREE.Raycaster(new THREE.Vector3(column.center.x + 9, column.center.y, column.center.z), new THREE.Vector3(-1, 0, 0)).intersectObject(mesh)[0];
      expect(hit && 9 - hit.distance).toBeGreaterThan(column.radius * 0.5);
    }
  });

  it('is cut in beds, the same beds everywhere, and is one mesh a surface within its budget', () => {
    const low = bedLines(9, -20, 30);
    expect(bedLines(9, 3, 30)).toEqual(low.filter((y) => y > 3));
    for (const level of maps) {
      const count = (platform: 'pc' | 'vr', tier: 'high' | 'medium'): number => {
        const renderer = new LevelRenderer(level, profileFor(platform, tier, DEFAULT_SETTINGS));
        let triangles = 0;
        let meshes = 0;
        renderer.group.traverse((o) => {
          if (!(o instanceof THREE.Mesh) || o.userData.kind !== 'bedrock') return;
          triangles += (o.geometry.getIndex() as THREE.BufferAttribute).count / 3;
          meshes++;
          expect(o.geometry.getAttribute('aCover')).toBeDefined();
          expect((o.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
        });
        expect(meshes, level.id).toBeLessThanOrEqual(3);
        renderer.dispose();
        return triangles;
      };
      const full = count('pc', 'high');
      const lite = count('vr', 'medium');
      // Whole maps. In a headset's view that is under 45k with the walls round the map: `pack.ts` cuts it up.
      expect(full, level.id).toBeLessThan(140_000);
      expect(lite, level.id).toBeLessThan(42_000);
    }
  }, 60_000);
});
