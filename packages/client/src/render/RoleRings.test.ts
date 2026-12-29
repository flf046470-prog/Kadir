import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { Avatar } from './Avatar.js';
import { ringGeometry, RoleRings } from './RoleRings.js';

function ring(x: number, color: number, opacity = 0.55): THREE.Mesh {
  const mesh = new THREE.Mesh(ringGeometry(), new THREE.MeshStandardMaterial({ color, opacity, transparent: true }));
  const player = new THREE.Group().add(mesh);
  player.position.x = x;
  mesh.scale.setScalar(1.5);
  return mesh;
}

describe('everybody’s role ring', () => {
  it('is one draw, each where its player is, as big, in its colour and as clear', () => {
    const rings = new RoleRings();
    rings.update([ring(3, 0xff0000), null, ring(-8, 0x0000ff, 0.2)]);
    expect(rings.mesh.visible).toBe(true);
    expect(rings.mesh.count).toBe(2);
    const at = new THREE.Matrix4();
    rings.mesh.getMatrixAt(1, at);
    expect(new THREE.Vector3().setFromMatrixPosition(at).x).toBe(-8);
    expect(new THREE.Vector3().setFromMatrixScale(at).x).toBeCloseTo(1.5);
    const colour = rings.mesh.geometry.getAttribute('color');
    expect([0, 1].map((i) => [colour.getX(i), colour.getZ(i), colour.getW(i)])).toEqual([
      [1, 0, expect.closeTo(0.55)],
      [0, 1, expect.closeTo(0.2)],
    ]);
  });

  it('leaves out who is hidden, whose is hidden, and a ring too clear to see', () => {
    const rings = new RoleRings();
    const [away, inPhoto, clear] = [ring(0, 1), ring(0, 1), ring(0, 1, 0)];
    away.parent!.visible = false;
    inPhoto.visible = false;
    rings.update([away, inPhoto, clear]);
    expect(rings.mesh.visible).toBe(false);
  });

  it('is not drawn a second time by the avatar itself', () => {
    const avatar = new Avatar('kangaroo', false);
    expect(avatar.roleMark).not.toBeNull();
    expect((avatar.roleMark!.material as THREE.Material).visible).toBe(false);
    avatar.dispose();
  });
});
