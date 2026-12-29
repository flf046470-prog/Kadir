import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildLevel, DEFAULT_SETTINGS } from '@kc/core';

import { profileFor } from '../platform/Platform.js';
import { LevelRenderer } from './LevelRenderer.js';
import { chunksOf, packStill, triangleCount, trianglesSeen } from './pack.js';
import { setPhotoLoader } from './surfaces.js';

const stone = new THREE.MeshStandardMaterial();
const strip = (): THREE.BufferGeometry => new THREE.PlaneGeometry(100, 1, 400, 1).rotateX(-Math.PI / 2);

const looking = (yaw: number): THREE.PerspectiveCamera => {
  const camera = new THREE.PerspectiveCamera(90, 1, 0.05, 500);
  camera.rotation.y = yaw;
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return camera;
};

describe('drawing what is in view (pack.ts)', () => {
  it('cuts a mesh by place and loses none of it', () => {
    const whole = strip();
    const pieces = chunksOf(whole, 14);
    expect(pieces.length).toBeGreaterThan(6);
    expect(pieces.reduce((n, p) => n + triangleCount(p), 0)).toBe(triangleCount(whole));
    const area = (g: THREE.BufferGeometry): number => {
      const at = g.getAttribute('position');
      const index = g.getIndex() as THREE.BufferAttribute;
      const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      let sum = 0;
      for (let i = 0; i < index.count; i += 3) {
        a.fromBufferAttribute(at, index.getX(i));
        b.fromBufferAttribute(at, index.getX(i + 1)).sub(a);
        c.fromBufferAttribute(at, index.getX(i + 2)).sub(a);
        sum += b.cross(c).length() / 2;
      }
      return sum;
    };
    expect(pieces.reduce((n, p) => n + area(p), 0)).toBeCloseTo(100, 3);
    for (const piece of pieces) {
      piece.computeBoundingBox();
      expect((piece.boundingBox as THREE.Box3).max.x - (piece.boundingBox as THREE.Box3).min.x).toBeLessThan(15);
    }
  });

  it('puts instances and merged meshes of one material into one call, where they stood', () => {
    const group = new THREE.Group();
    const ball = new THREE.IcosahedronGeometry(1, 0);
    const crowd = new THREE.InstancedMesh(ball, stone, 3);
    [[0, 0, -10], [0, 0, 10], [30, 0, 0]].forEach(([x, y, z], i) => crowd.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x!, y!, z!)));
    const single = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), stone);
    single.position.set(0, 0, -20);
    group.add(crowd, single);
    const { meshes } = packStill(group);
    expect(meshes).toHaveLength(1);
    expect(group.children).toEqual(meshes);
    const at = [0, 1, 2, 3].map((id) => new THREE.Vector3().setFromMatrixPosition(meshes[0]!.getMatrixAt(id, new THREE.Matrix4())).toArray());
    expect(at).toContainEqual([0, 0, -20]);
    expect(at).toContainEqual([30, 0, 0]);
    // Looking down -z: two of the four, and none of what is behind.
    expect(trianglesSeen(meshes[0]!, looking(0))).toBe(40);
    expect(trianglesSeen(meshes[0]!, looking(Math.PI))).toBe(20);
  });

  it('leaves alone what moves and what is seen through', () => {
    const group = new THREE.Group();
    const spinning = new THREE.Mesh(new THREE.BoxGeometry(), stone);
    spinning.userData.loose = true;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ transparent: true }));
    group.add(spinning, glass);
    expect(packStill(group).meshes).toHaveLength(0);
    expect(group.children).toEqual([spinning, glass]);
  });

  it('draws the far shape far off, and nothing past where it stops being worth it', () => {
    const group = new THREE.Group();
    const near = new THREE.IcosahedronGeometry(1, 2);
    const far = new THREE.IcosahedronGeometry(1, 0);
    const crowd = new THREE.InstancedMesh(near, stone, 1);
    crowd.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -5));
    crowd.userData.far = { geometry: far, from: 20 };
    crowd.userData.until = 60;
    group.add(crowd);
    const pack = packStill(group);
    const seen = (z: number): number => {
      const camera = looking(0);
      camera.position.z = z;
      camera.updateMatrixWorld();
      pack.see(camera.position);
      return trianglesSeen(pack.meshes[0]!, camera);
    };
    expect(seen(0)).toBe(triangleCount(near));
    expect(seen(25)).toBe(triangleCount(far));
    expect(seen(70)).toBe(0);
    expect(seen(1)).toBe(triangleCount(near));
  });

  it.each(['jungle-world', 'glacier-world', 'outback-station'])('hands a headset under half of %s from its lobby, whichever way it looks', async (id) => {
    setPhotoLoader(null);
    const level = buildLevel(id);
    const world = new LevelRenderer(level, profileFor('vr', 'medium', DEFAULT_SETTINGS));
    let all = 0;
    world.group.traverse((o) => {
      const mesh = o as THREE.InstancedMesh;
      if (mesh.isMesh && !(mesh.material as THREE.Material).transparent && !mesh.userData.loose) all += triangleCount(mesh.geometry) * (mesh.isInstancedMesh ? mesh.count : 1);
    });
    await world.pack();
    const batches = world.group.children.filter((o): o is THREE.BatchedMesh => (o as THREE.BatchedMesh).isBatchedMesh === true);
    const spawn = level.spawns.find((s) => s.tag === 'lobby') ?? level.spawns[0]!;
    let sum = 0;
    for (let i = 0; i < 8; i++) {
      const camera = looking((i / 8) * Math.PI * 2);
      camera.position.set(spawn.position.x, spawn.position.y + 0.4, spawn.position.z);
      camera.updateMatrixWorld();
      sum += batches.reduce((n, b) => n + trianglesSeen(b, camera), 0) / 8;
    }
    expect(sum).toBeGreaterThan(0);
    expect(sum).toBeLessThan(all * 0.5);
    world.dispose();
  });
});
