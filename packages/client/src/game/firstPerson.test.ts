import { createPlayerState, vec3 } from '@kc/core';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { ViewHands, placedHandClosed } from './firstPerson.js';

const DT = 1 / 60;

/** A hand seen by the camera three.js would draw with: right, up and depth in its own axes. */
function seen(player: ReturnType<typeof createPlayerState>, hand: { x: number; y: number; z: number }, yaw: number, pitch: number) {
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 100);
  camera.position.set(player.head.x, player.head.y, player.head.z);
  camera.lookAt(
    camera.position.x + Math.sin(yaw) * Math.cos(pitch),
    camera.position.y + Math.sin(pitch),
    camera.position.z + Math.cos(yaw) * Math.cos(pitch),
  );
  camera.updateMatrixWorld();
  const world = new THREE.Vector3(player.position.x + hand.x, player.position.y + hand.y, player.position.z + hand.z);
  return world.project(camera);
}

function player() {
  const p = createPlayerState({ id: 'pc', position: vec3(3, 1, -2) });
  p.head = vec3(3, 2.5, -2);
  p.grounded = true;
  p.hands[1].world = vec3(3, 2.2, -1.1);
  return p;
}

describe('first-person hands', () => {
  it('rest on their own side of the view, below the middle, wherever it looks', () => {
    for (const [yaw, pitch] of [[0, 0], [1.2, 0.5], [-2.4, -0.8], [3.1, 1.1]] as const) {
      const p = player();
      const [left, right] = new ViewHands().update(p, yaw, pitch, DT);
      const l = seen(p, left, yaw, pitch);
      const r = seen(p, right, yaw, pitch);
      expect(l.x).toBeLessThan(-0.15);
      expect(r.x).toBeGreaterThan(0.15);
      for (const at of [l, r]) {
        expect(Math.abs(at.x)).toBeLessThan(0.95);
        expect(at.y).toBeLessThan(-0.2);
        expect(at.y).toBeGreaterThan(-0.95);
      }
    }
  });

  it('are where the simulation has them while they throw, before the throw can land', () => {
    const p = player();
    const view = new ViewHands();
    view.update(p, 0, 0, DT);
    p.hands[1].punchThrow = 0.2;
    let right = { x: 0, y: 0, z: 0 };
    // 0.05 s: a throw takes 0.09 s to reach its full extension.
    for (let i = 0; i < 3; i++) right = view.update(p, 0, 0, DT)[1];
    expect(right.x).toBeCloseTo(0, 6);
    expect(right.y).toBeCloseTo(1.2, 6);
    expect(right.z).toBeCloseTo(0.9, 6);
    expect(placedHandClosed(p, 1)).toBe(1);
    expect(placedHandClosed(p, 0)).toBeLessThan(0.5);
    p.hands[1].punchThrow = 0;
    for (let i = 0; i < 30; i++) right = view.update(p, 0, 0, DT)[1];
    expect(seen(p, right, 0, 0).x).toBeGreaterThan(0.15);
  });
});
