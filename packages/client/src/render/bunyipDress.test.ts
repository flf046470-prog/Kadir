import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { dressAsBunyip } from './bunyipDress.js';

describe('the bunyip', () => {
  it('goes on over any animal, keeps its coat, and comes off leaving it as it was', () => {
    const root = new THREE.Group();
    const fur = new THREE.MeshStandardMaterial({ color: 0xffffff });
    const shader = (): void => {};
    fur.onBeforeCompile = shader;
    const body = new THREE.Mesh(new THREE.BoxGeometry(), fur);
    const other = new THREE.Mesh(new THREE.BoxGeometry(), fur);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.03), new THREE.MeshStandardMaterial());
    eye.name = 'eyeball';
    const iris = eye.material;
    const back = new THREE.Object3D();
    back.name = 'socket_back';
    root.add(body, other, eye, back);

    const off = dressAsBunyip(root);
    expect(body.material).not.toBe(fur);
    expect(other.material).toBe(body.material);
    expect(body.material.onBeforeCompile).toBe(shader);
    expect(body.material.color.r).toBeLessThan(0.05);
    expect(fur.color.r).toBe(1);
    expect((eye.material as THREE.Material).type).toBe('MeshBasicMaterial');
    expect(back.children).toHaveLength(1);

    off();
    expect(body.material).toBe(fur);
    expect(eye.material).toBe(iris);
    expect(eye.scale.x).toBe(1);
    expect(back.children).toHaveLength(0);
  });
});
