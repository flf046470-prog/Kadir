import { readFileSync } from 'node:fs';

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';

import type { PlayerSnapshot } from '@kc/core';

import { Avatar } from './Avatar.js';

/** A player as they are sent, on their arms or not. */
function sent(yaw: number, hands: PlayerSnapshot['hands']): PlayerSnapshot {
  return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, headY: 0.77, flags: 1, emoteId: 0, voice: 0, hands } as unknown as PlayerSnapshot;
}

async function kangaroo(): Promise<Avatar> {
  const file = readFileSync(new URL('../../public/models/kangaroo.glb', import.meta.url));
  const gltf = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '');
  const avatar = new Avatar('kangaroo', false);
  avatar.setLegless(true);
  avatar.attachModel({ scene: gltf.scene as THREE.Group, clips: gltf.animations });
  return avatar;
}

const at = (avatar: Avatar, name: string): THREE.Vector3 => (avatar.group.getObjectByName(name) as THREE.Object3D).getWorldPosition(new THREE.Vector3());

describe('a kangaroo on its arms', () => {
  it.each([0, 1.2, -2.5])('has its head where the player has theirs, and its tail along the ground, facing %d', async (yaw) => {
    const avatar = await kangaroo();
    const ahead = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const hands = [-0.2, 0.2].map((side) => ({ x: ahead.x * 0.4 - Math.cos(yaw) * side, y: 0.05, z: ahead.z * 0.4 + Math.sin(yaw) * side, anchored: true })) as unknown as PlayerSnapshot['hands'];
    for (let i = 0; i < 120; i++) avatar.update(sent(yaw, hands), 1 / 60, new THREE.Vector3(0, 1, 5));
    avatar.group.updateWorldMatrix(true, true);
    const head = at(avatar, 'head');
    const balls: THREE.Vector3[] = [];
    (avatar.group.getObjectByName('head') as THREE.Object3D).traverse((node) => {
      if ((node as THREE.Mesh).isMesh && node.name.startsWith('eye')) balls.push(node.getWorldPosition(new THREE.Vector3()));
    });
    expect(balls).toHaveLength(2);
    const eyes = (balls[0] as THREE.Vector3).clone().add(balls[1] as THREE.Vector3).multiplyScalar(0.5);
    expect(eyes.distanceTo(new THREE.Vector3(0, 0.77, 0)), `${eyes.toArray()}`).toBeLessThan(0.05);
    const [root, tip] = [at(avatar, 'tail1'), at(avatar, 'tail4')];
    expect(root.clone().sub(head).dot(ahead)).toBeLessThan(-0.3);
    expect(tip.clone().sub(root).dot(ahead)).toBeLessThan(-0.3);
    for (const p of [root, tip]) expect(p.y).toBeGreaterThan(0);
    expect(tip.y).toBeLessThan(0.45);
    // And up on its own feet again when nobody's hands are tracked.
    for (let i = 0; i < 120; i++) avatar.update(sent(yaw, null), 1 / 60, new THREE.Vector3(0, 1, 5));
    avatar.group.updateWorldMatrix(true, true);
    expect(at(avatar, 'head').y).toBeGreaterThan(1.1);
  });

  it('leaves no pair of arms behind on the ground when it gets up', async () => {
    const avatar = await kangaroo();
    const hands = [-0.2, 0.2].map((x) => ({ x, y: 0.05, z: 0.4, anchored: true })) as unknown as PlayerSnapshot['hands'];
    const drawn = (): number => (avatar as unknown as { hands: THREE.Group[] }).hands.filter((hand) => hand.visible).length;
    // The order the game does it in: moved, then told whether it is near enough for its hands.
    const frame = (held: PlayerSnapshot['hands'], near: boolean): void => {
      avatar.update(sent(0, held), 1 / 60, new THREE.Vector3(0, 1, 5));
      avatar.setDetailed(near);
    };
    frame(hands, true);
    expect(drawn()).toBe(2);
    frame(null, true);
    expect(drawn()).toBe(0);
    frame(hands, false);
    expect(drawn()).toBe(0);
  });
});
