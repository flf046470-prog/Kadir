import { describe, expect, it } from 'vitest';

import { Buttons, PhysicsWorld, THIRD_PERSON_CAMERA_DISTANCE, buildLevel, makeRaycastResult } from '@kc/core';
import type { Vec3 } from '@kc/core';

import { CAMERA_CLEARANCE, thirdPersonCameraTarget } from './thirdPersonCamera.js';
import { PHOTO_FOV, PHOTO_LONG_SIDE, PHOTO_NEAREST, PHOTO_SHIFT, PhotoCamera, photoFileName, photoPixelRatio } from './photoMode.js';

const idle = { moveX: 0, moveZ: 0, lookYaw: 0, lookPitch: 0, buttons: 0 };
const opened = (held = 0): PhotoCamera => {
  const camera = new PhotoCamera();
  camera.open(held);
  return camera;
};

describe('photo mode', () => {
  it('never stands anywhere the third-person camera could not, on any map', () => {
    for (const id of ['jungle-world', 'glacier-world', 'outback-station']) {
      const level = buildLevel(id);
      const world = new PhysicsWorld(level.colliders);
      const ray = makeRaycastResult();
      let checked = 0;
      let nearer = 0;
      for (const spawn of level.spawns) {
        const head = { x: spawn.position.x, y: spawn.position.y + 1.4, z: spawn.position.z };
        for (let i = 0; i < 48; i++) {
          const camera = opened();
          camera.yaw = (i * Math.PI) / 8;
          camera.pitch = [-1, 0, 0.8][i % 3] as number;
          camera.near = [1, 0.6, PHOTO_NEAREST][Math.floor(i / 16)] as number;
          const at: Vec3 = { x: 0, y: 0, z: 0 };
          const third: Vec3 = { x: 0, y: 0, z: 0 };
          camera.place(at, world, ray, head);
          thirdPersonCameraTarget(third, world, ray, head, camera.yaw, camera.pitch);
          const reach = Math.hypot(third.x - head.x, third.y - head.y, third.z - head.z);
          const far = Math.hypot(at.x - head.x, at.y - head.y, at.z - head.z);
          expect(far).toBeLessThanOrEqual(reach + 1e-6);
          // On the same line from the head: a camera off to one side could see round a corner.
          const along = (at.x - head.x) * (third.x - head.x) + (at.y - head.y) * (third.y - head.y) + (at.z - head.z) * (third.z - head.z);
          expect(along / (far * reach)).toBeCloseTo(1, 6);
          if (world.solidClearance(third, 1) >= CAMERA_CLEARANCE) expect(world.solidClearance(at, 1)).toBeGreaterThanOrEqual(CAMERA_CLEARANCE - 1e-6);
          if (far < reach - 0.5) nearer++;
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(300);
      expect(nearer).toBeGreaterThan(50);
    }
  });

  it('comes in close on open ground', () => {
    const camera = opened();
    for (let i = 0; i < 600; i++) camera.control({ ...idle, moveZ: 1 }, 1 / 60);
    const at: Vec3 = { x: 0, y: 0, z: 0 };
    camera.place(at, new PhysicsWorld([]), makeRaycastResult(), { x: 0, y: 50, z: 0 });
    expect(Math.hypot(at.x, at.y - 50, at.z)).toBeCloseTo(PHOTO_NEAREST * THIRD_PERSON_CAMERA_DISTANCE, 5);
  });

  it('takes one photo a press, and none for the press that opened it', () => {
    const camera = opened(~0);
    const step = (buttons: number) => camera.control({ ...idle, buttons }, 1 / 60);
    expect(step(Buttons.PunchRight)).toBeNull();
    expect(step(0)).toBeNull();
    expect(step(Buttons.PunchRight)).toBe('take');
    expect(step(Buttons.PunchRight)).toBeNull();
    expect(step(0)).toBeNull();
    expect(step(Buttons.Jump)).toBe('take');
    expect(step(Buttons.Crouch)).toBe('leave');
  });

  it('zooms and frames within its limits', () => {
    const camera = opened();
    const hold = (over: Partial<typeof idle>) => {
      for (let i = 0; i < 600; i++) camera.control({ ...idle, ...over }, 1 / 60);
    };
    hold({ buttons: Buttons.Guard, moveX: 1 });
    expect(camera.fov).toBe(PHOTO_FOV.min);
    // Right is right: the view turns clockwise, which is a negative yaw in this world.
    expect(camera.shift).toBe(-PHOTO_SHIFT);
    hold({ buttons: Buttons.CycleGadget, moveX: -1 });
    expect(camera.fov).toBe(PHOTO_FOV.max);
    expect(camera.shift).toBe(PHOTO_SHIFT);
    // The right mouse button grabs with both hands at once: neither way.
    const before = camera.fov;
    hold({ buttons: Buttons.GrabLeft | Buttons.GrabRight });
    expect(camera.fov).toBe(before);
  });

  it('saves a photo bigger than the game is drawn, and never past what the device can draw', () => {
    expect(photoPixelRatio(1280, 720, 0.75, 8192) * 1280).toBe(PHOTO_LONG_SIDE);
    expect(photoPixelRatio(3840, 2160, 1, 8192)).toBe(1);
    expect(photoPixelRatio(720, 1280, 3, 2048) * 1280).toBe(2048);
  });

  it('names a photo by map and time, and nothing about the player', () => {
    expect(photoFileName('jungle-world', new Date(2026, 11, 2, 3, 4, 5))).toBe('kangaroo-chase-jungle-world-20261202-030405.png');
  });
});
