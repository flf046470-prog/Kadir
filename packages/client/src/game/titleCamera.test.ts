import { PhysicsWorld, buildLevel } from '@kc/core';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TITLE_FOV, titleCamera, titleShot } from './titleCamera.js';

const sun = { x: 1, z: 0 };

describe('the picture behind the first screen', () => {
  it('stands the kangaroo in the right half, whole, with nothing in the way, on every map', () => {
    for (const id of ['jungle-world', 'glacier-world', 'outback-station']) {
      const level = buildLevel(id);
      const world = new PhysicsWorld(level.colliders);
      for (const spawn of level.spawns) {
        const { x, y, z } = spawn.position;
        const shot = titleShot(world, { x, y: y + 0.9, z }, sun);
        const { eye, look } = titleCamera(shot, { x, y, z }, false);
        const camera = new THREE.PerspectiveCamera(TITLE_FOV, 16 / 9, 0.05, 500);
        camera.position.set(...eye);
        camera.lookAt(...look);
        camera.updateMatrixWorld();
        for (const height of [0.1, 1.7]) {
          const at = new THREE.Vector3(x, y + height, z).project(camera);
          expect(at.x, `${id} ${spawn.tag}`).toBeGreaterThan(0.15);
          expect(at.x).toBeLessThan(0.8);
          expect(Math.abs(at.y)).toBeLessThan(0.97);
        }
        expect(world.solidClearance({ x: eye[0], y: eye[1], z: eye[2] }, 0.3), `${id} ${spawn.tag}: in a wall`).toBeGreaterThan(0);
      }
    }
  });

  it('looks from the lit side where there is nothing to choose between views', () => {
    const { toCamera } = titleShot(new PhysicsWorld([]), { x: 0, y: 1, z: 0 }, sun);
    expect(Math.sin(toCamera)).toBeGreaterThan(0.95);
  });
});
