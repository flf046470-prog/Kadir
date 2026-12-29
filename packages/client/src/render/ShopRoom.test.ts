import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { LAUNCH_ANIMALS, registerAnimals } from '@kc/core';

import { ShopRoom } from './ShopRoom.js';

beforeAll(() => registerAnimals(LAUNCH_ANIMALS));

/** The points of dust in the air, in the room. */
function dustOf(room: ShopRoom): THREE.Vector3[] {
  room.group.updateWorldMatrix(true, true);
  const out: THREE.Vector3[] = [];
  room.group.traverse((o) => {
    const cloud = o as THREE.Points;
    if (!cloud.isPoints || !cloud.geometry.getAttribute('aMote')) return;
    const at = cloud.geometry.getAttribute('position');
    for (let i = 0; i < cloud.geometry.drawRange.count; i++) out.push(cloud.localToWorld(new THREE.Vector3().fromBufferAttribute(at, i)));
  });
  return out;
}

function shown(behind: boolean): ShopRoom {
  const room = new ShopRoom({ set: null, reduced: true });
  room.wear({ trail: 'trail_dust' }, behind);
  for (let i = 0; i < 120; i++) room.update(1 / 60);
  return room;
}

describe('a trail in the shop', () => {
  it('is seen: laid out behind a kangaroo that stays on its stand', () => {
    const room = shown(true);
    const dust = dustOf(room);
    expect(dust.length).toBeGreaterThan(8);
    const forward = new THREE.Vector3(Math.sin(room.facing), 0, Math.cos(room.facing));
    const along = dust.map((p) => p.dot(forward));
    // Each speck is thrown up to 0.31 m about the foot that raised it.
    expect(Math.max(...along)).toBeLessThan(0.5);
    expect(Math.min(...along)).toBeLessThan(-1);
    expect(Math.max(...dust.map((p) => p.length()))).toBeLessThan(3);
    room.dispose();
  });

  it('does not set it running while something else is being tried on', () => {
    const room = shown(false);
    expect(dustOf(room)).toHaveLength(0);
    room.dispose();
  });
});
