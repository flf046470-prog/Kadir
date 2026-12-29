import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_SETTINGS, PhysicsWorld, buildLevel, listLevels, makeRaycastResult } from '@kc/core';
import type { BoxCollider, Collider } from '@kc/core';
import { cliffCrest, cliffGeometry } from './Cliffs.js';
import { BULGE, REACH } from './rockBoxes.js';
import { isIron } from './Iron.js';
import { isBedrock } from './Bedrock.js';
import { LevelRenderer } from './LevelRenderer.js';
import { profileFor } from '../platform/Platform.js';

/**
 * The boundary walls are boxes to the physics and rock to the eye (`BoxCollider.drawAs`). What has a
 * right answer before a GPU sees it: the rock never stands in front of a wall where anybody can touch it, or sinks below its top,
 * every face faces out, the crest has lost its steps, and nothing is drawn twice.
 */

const isCliff = (c: Collider): c is BoxCollider => c.kind === 'box' && c.drawAs === 'cliff';
const maps = listLevels().map(({ id }) => buildLevel(id));

describe('the cliffs round every map', () => {
  it('stand out of their walls only over the head of anybody who could be there', () => {
    const ray = makeRaycastResult();
    for (const level of maps) {
      const walls = level.colliders.filter(isCliff);
      expect(walls.length, level.id).toBeGreaterThan(20);
      const world = new PhysicsWorld(level.colliders);
      const positions = cliffGeometry(level, walls, 'lite').getAttribute('position');
      let furthest = 0;
      for (let i = 0; i < positions.count; i++) {
        const [x, y, z] = [positions.getX(i), positions.getY(i), positions.getZ(i)];
        const out = Math.min(...walls.map((w) => Math.max(Math.abs(x - w.center.x) - w.half.x, Math.abs(z - w.center.z) - w.half.z)));
        furthest = Math.max(furthest, out);
        if (out < 0.02) continue;
        // Straight down from the rock that stands out: nothing to stand on until well under it.
        world.raycast(ray, { x, y, z }, { x: 0, y: -1, z: 0 }, 60);
        expect(ray.hit ? ray.distance : Infinity, `${level.id} ${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`).toBeGreaterThan(REACH - 0.5);
      }
      expect(furthest, level.id).toBeLessThanOrEqual(BULGE + 1e-4);
      expect(furthest, level.id).toBeGreaterThan(BULGE * 0.4);
    }
  });

  it('never sink below the top a player would hit, and face outwards on every side', () => {
    const ray = new THREE.Raycaster();
    let sides = 0;
    for (const level of maps) {
      const walls = level.colliders.filter(isCliff);
      const world = new PhysicsWorld(level.colliders);
      // Front faces only: a face wound the wrong way is culled, and the ray goes straight through.
      const mesh = new THREE.Mesh(cliffGeometry(level, walls, 'lite'), new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
      for (const w of walls) {
        const top = w.center.y + w.half.y;
        for (const t of [-0.8, 0, 0.8]) {
          const x = w.center.x + (w.half.x >= w.half.z ? t * w.half.x : 0);
          const z = w.center.z + (w.half.x >= w.half.z ? 0 : t * w.half.z);
          ray.set(new THREE.Vector3(x, top + 50, z), new THREE.Vector3(0, -1, 0));
          const hit = ray.intersectObject(mesh)[0];
          expect(hit, `${level.id} wall ${w.id} has a top`).toBeDefined();
          expect((hit as THREE.Intersection).point.y, `${level.id} wall ${w.id}`).toBeGreaterThanOrEqual(top - 1e-3);
        }
        // From outside each side where a hand could be, towards its middle: the rock is there, and no
        // further behind the wall than it is carved.
        const y = w.center.y - w.half.y + 9.4;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          // A side with the next wall against it is inside the rock, and not drawn.
          if (world.solidClearance({ x: w.center.x + dx * (w.half.x + 0.1), y, z: w.center.z + dz * (w.half.z + 0.1) }, 1) < 0) continue;
          sides++;
          const from = new THREE.Vector3(w.center.x + dx * (w.half.x + 5), y, w.center.z + dz * (w.half.z + 5));
          ray.set(from, new THREE.Vector3(-dx, 0, -dz));
          ray.far = (dx ? w.half.x : w.half.z) + 5.001;
          expect(ray.intersectObject(mesh).length, `${level.id} wall ${w.id} side ${dx},${dz}`).toBeGreaterThan(0);
        }
        ray.far = Infinity;
      }
    }
    expect(sides).toBeGreaterThan(200);
  });

  it('have a crest that climbs and falls instead of stepping', () => {
    for (const level of maps) {
      const walls = level.colliders.filter(isCliff);
      const crest = cliffCrest(walls, level.seed);
      let worstBox = 0;
      let worstRock = 0;
      for (const w of walls) {
        const longX = w.half.x >= w.half.z;
        const span = longX ? w.half.x : w.half.z;
        for (let s = -span; s <= span + 1; s += 0.5) {
          const at = (d: number): [number, number] => (longX ? [w.center.x + d, w.center.z] : [w.center.x, w.center.z + d]);
          const [x0, z0] = at(s);
          const [x1, z1] = at(s + 0.5);
          worstRock = Math.max(worstRock, Math.abs(crest(x1, z1) - crest(x0, z0)) / 0.5);
          // The box tops it replaces: what is the highest wall under each point.
          const boxTop = (x: number, z: number): number =>
            Math.max(-Infinity, ...walls.filter((v) => Math.abs(x - v.center.x) <= v.half.x && Math.abs(z - v.center.z) <= v.half.z).map((v) => v.center.y + v.half.y));
          const a = boxTop(x0, z0);
          const b = boxTop(x1, z1);
          if (Number.isFinite(a) && Number.isFinite(b)) worstBox = Math.max(worstBox, Math.abs(b - a) / 0.5);
        }
      }
      // Box tops step by metres in half a metre; the crest has ledges and crags, whose faces are
      // steep, and still climbs them: nowhere near what the boxes do.
      expect(worstBox, `${level.id} boxes`).toBeGreaterThan(3);
      expect(worstRock, `${level.id} rock`).toBeLessThan(4);
      expect(worstRock, `${level.id} rock`).toBeLessThan(worstBox * 0.6);
    }
  });

  it('have a broken skyline: no long level run and no long straight slope', () => {
    for (const level of maps) {
      const walls = level.colliders.filter(isCliff);
      const crest = cliffCrest(walls, level.seed);
      let straight = 0;
      let runs = 0;
      for (const w of walls) {
        const longX = w.half.x >= w.half.z;
        const span = longX ? w.half.x : w.half.z;
        const at = (d: number): number => (longX ? crest(w.center.x + d, w.center.z) : crest(w.center.x, w.center.z + d));
        for (let s = -span; s + 12 <= span; s += 4) {
          // How far the crest strays from the straight line between two places twelve metres apart.
          const off = Math.max(...Array.from({ length: 11 }, (_, k) => Math.abs(at(s + k + 1) - at(s) - ((at(s + 12) - at(s)) * (k + 1)) / 12)));
          runs++;
          if (off < 0.35) straight++;
        }
      }
      expect(runs, level.id).toBeGreaterThan(6);
      expect(straight / runs, level.id).toBeLessThan(0.1);
    }
  });

  it('are drawn once each, as rock and not as boxes, within a triangle budget', () => {
    for (const level of maps) {
      const renderer = new LevelRenderer(level, profileFor('pc', 'high', DEFAULT_SETTINGS));
      let boxes = 0;
      let rock = 0;
      renderer.group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh && obj.geometry instanceof THREE.BoxGeometry && obj.userData.kind !== 'thing') boxes += obj.count;
        if (obj instanceof THREE.Mesh && obj.userData.kind === 'cliff') {
          rock += (obj.geometry.getIndex() as THREE.BufferAttribute).count / 3;
        }
      });
      // Plain boxes, plus the glacier's ice towers, which are drawn as their boxes until the serac
      // models load (there is no `AssetLibrary` here), and a sheet for each pool. No cliff is among them.
      expect(boxes, level.id).toBe(level.colliders.filter((c) => c.kind === 'box' && ((!c.drawAs && c.surface.material !== 'wood' && !isBedrock(c) && !isIron(c)) || c.drawAs === 'serac')).length + (level.pools?.length ?? 0));
      expect(rock, `${level.id} cliff triangles`).toBeGreaterThan(0);
      expect(rock, `${level.id} cliff triangles`).toBeLessThan(90_000); // The outback's, whose crest stands highest.
      renderer.dispose();
    }
    // Three whole level renderers at the high tier: 4.3 s on its own, past the 5 s default in a full run.
  }, 30_000);
});
