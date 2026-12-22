import { readFileSync } from 'node:fs';

import { LAUNCH_ANIMALS } from '@kc/core';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { describe, expect, it } from 'vitest';

import type { Coat } from './coat.js';
import { SHELLS, coatHeight } from './coat.js';
import { dressModel, furLayers } from './dressModel.js';

const MODELS = new URL('../../public/models/', import.meta.url);
function load(url: string): Promise<THREE.Group> {
  const bytes = readFileSync(new URL(url.replace('/models/', ''), MODELS));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new Promise((resolve, reject) => new GLTFLoader().parse(buffer, '', (gltf) => resolve(gltf.scene), reject));
}

/** Every vertex as skinning draws it, in the world. */
function skin(scene: THREE.Object3D): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  scene.updateWorldMatrix(true, true);
  scene.traverse((node) => {
    if (!(node instanceof THREE.SkinnedMesh)) return;
    const count = node.geometry.getAttribute('position').count;
    for (let i = 0; i < count; i++) out.push(node.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(node.matrixWorld));
  });
  return out;
}

describe('a dressed animal', () => {
  it.each(LAUNCH_ANIMALS.map((a) => a.id))('%s has a pair of eyes, set into the front of its head', async (id) => {
    const scene = await load(LAUNCH_ANIMALS.find((a) => a.id === id)!.model!.url);
    const eyes = dressModel(scene, id);
    expect(eyes).toHaveLength(2);
    scene.updateWorldMatrix(true, true);
    const [a, b] = eyes.map((e) => e.getWorldPosition(new THREE.Vector3())) as [THREE.Vector3, THREE.Vector3];
    // Of the head and not of the body: the tiger's looks aside.
    if (id !== 'tiger') expect(a.x * b.x, 'one either side').toBeLessThan(0);
    expect(a.distanceTo(b), 'one either side').toBeGreaterThan(0.08);
    expect(Math.abs(a.y - b.y)).toBeLessThan(0.06);
    const head = scene.getObjectByName('head')!.getWorldPosition(new THREE.Vector3());
    const body = skin(scene);
    for (const [i, at] of [a, b].entries()) {
      expect(at.distanceTo(head), 'on the head').toBeLessThan(0.45);
      const radius = eyes[i]!.getWorldScale(new THREE.Vector3()).x;
      expect(radius).toBeGreaterThan(0.01);
      expect(radius).toBeLessThan(0.05);
      // The sculpts' triangles are up to 9 cm long, so the nearest vertex may be a few cm off.
      expect(Math.min(...body.map((p) => p.distanceTo(at))), 'in the face, not beside it').toBeLessThan(0.05);
    }
  });

  it('blends its paint where two colours meet, and leaves none to the material', async () => {
    const scene = await load('/models/kangaroo.glb');
    const flat = new Set<string>();
    scene.traverse((n) => n instanceof THREE.Mesh && flat.add((n.material as THREE.MeshStandardMaterial).color.getHexString()));
    expect(flat.size).toBe(4);
    dressModel(scene, 'kangaroo');
    const at = new Map<string, string>();
    const shades = new Set<string>();
    scene.traverse((node) => {
      if (!(node instanceof THREE.SkinnedMesh)) return;
      const material = node.material as THREE.MeshStandardMaterial;
      expect(material.vertexColors).toBe(true);
      expect(material.color.getHexString()).toBe('ffffff');
      const position = node.geometry.getAttribute('position');
      const color = node.geometry.getAttribute('color');
      for (let i = 0; i < position.count; i++) {
        const place = [position.getX(i), position.getY(i), position.getZ(i)].map((n) => n.toFixed(4)).join();
        const shade = [color.getX(i), color.getY(i), color.getZ(i)].map((n) => n.toFixed(3)).join();
        // The same place in two parts is the same colour, or the seam would show.
        expect(at.get(place) ?? shade).toBe(shade);
        at.set(place, shade);
        shades.add(shade);
      }
    });
    expect(shades.size).toBeGreaterThan(200);
  });

  it('puts the tiger’s eyes either side of the muzzle it has turned aside', async () => {
    const scene = await load('/models/tiger.glb');
    const eyes = dressModel(scene, 'tiger');
    scene.updateWorldMatrix(true, true);
    const [a, b] = eyes.map((e) => e.getWorldPosition(new THREE.Vector3())) as [THREE.Vector3, THREE.Vector3];
    // The tip of its nose, the furthest point of the sculpt.
    const nose = skin(scene).reduce((far, p) => (p.y > 1.2 && p.z > far.z ? p : far), new THREE.Vector3());
    // Mirrored across the body instead, one was half as far again from the nose as the other.
    expect(Math.abs(a.distanceTo(nose) - b.distanceTo(nose))).toBeLessThan(0.035);
    const gaze = eyes.map((e) => new THREE.Vector3(0, 0, 1).applyQuaternion(e.getWorldQuaternion(new THREE.Quaternion())));
    expect(gaze[0]!.dot(gaze[1]!), 'both look ahead').toBeGreaterThan(0.6);
    expect(gaze[0]!.x + gaze[1]!.x, 'and aside, with the head').toBeGreaterThan(0.4);
  });

  it('is one mesh with a coat over it, rounder than the file, and only the skin where hair is not drawn', async () => {
    const count = (o: THREE.Object3D): number[] => {
      const out: number[] = [];
      o.traverse((n) => n instanceof THREE.SkinnedMesh && out.push(n.geometry.getIndex()!.count / 3));
      return out;
    };
    const file = await load('/models/bear.glb');
    const triangles = count(file).reduce((a, b) => a + b, 0);
    const lite = clone(file);
    dressModel(lite, 'bear', 'lite');
    expect(count(lite)).toHaveLength(1);
    expect(count(lite)[0]).toBeLessThanOrEqual(triangles);
    dressModel(file, 'bear', 'full');
    const [skinned, hair] = count(file);
    expect(skinned).toBeGreaterThan(triangles * 3.5);
    expect(hair).toBe(skinned);
    const fur = file.getObjectByName('fur') as THREE.SkinnedMesh<THREE.InstancedBufferGeometry>;
    // The first half of the layers spans the whole depth, or a bear loses its outline as it walks off.
    const shells = fur.geometry.getAttribute('aShell').array.slice(0, SHELLS / 2);
    expect(Math.max(...shells)).toBe(1);
    // Hair on the animals that have it, and on no other.
    const frog = await load('/models/frog.glb');
    dressModel(frog, 'frog', 'full');
    expect(frog.getObjectByName('fur')).toBeUndefined();
  });

  it.each(['frog', 'dragon', 'raptor', 'kangaroo'])('%s has no threads hanging where its hidden legs were', async (id) => {
    const scene = await load(`/models/${id}.glb`);
    dressModel(scene, id);
    const mesh = scene.getObjectByProperty('type', 'SkinnedMesh') as THREE.SkinnedMesh;
    const lower = mesh.skeleton.bones.map((b) => /^(shin|foot)/.test(b.name));
    const leg = mesh.skeleton.bones.map((b) => /^(thigh|shin|foot)/.test(b.name));
    const index = mesh.geometry.getAttribute('skinIndex');
    const weight = mesh.geometry.getAttribute('skinWeight');
    let torn = 0;
    for (let i = 0; i < index.count; i++) {
      let [down, all] = [0, 0];
      for (let k = 0; k < 4; k++) {
        if (lower[index.getComponent(i, k)]) down += weight.getComponent(i, k);
        if (leg[index.getComponent(i, k)]) all += weight.getComponent(i, k);
      }
      if (down > 0.31 && all < 0.999) torn++;
    }
    expect(torn).toBe(0);
  });

  it('draws every layer of hair within reach, half across a clearing and none beyond', () => {
    expect(furLayers(1, true)).toBe(SHELLS);
    expect(furLayers(1, false)).toBe(SHELLS / 2);
    expect(furLayers(8, true)).toBe(SHELLS / 2);
    expect(furLayers(8, false)).toBe(0);
    expect(furLayers(20, true)).toBe(0);
  });

  it('is painted once for everybody who wears it, and each has eyes of their own', async () => {
    const scene = await load('/models/wolf.glb');
    const other = clone(scene);
    const mine = dressModel(scene, 'wolf');
    const color = () => (scene.getObjectByProperty('type', 'SkinnedMesh') as THREE.SkinnedMesh).geometry.getAttribute('color');
    const first = color();
    const theirs = dressModel(other, 'wolf');
    expect(color()).toBe(first);
    expect(theirs).toHaveLength(2);
    expect(theirs[0]).not.toBe(mine[0]);
  });
});

describe('a coat', () => {
  it.each(['fur', 'scales', 'feathers', 'skin', 'cloth'] as Coat[])('%s wraps, and has something in it', (coat) => {
    let low = 1;
    let high = 0;
    for (let i = 0; i < 40; i++) {
      const t = i / 40 + 0.0031;
      expect(coatHeight(coat, 1 + t, 0.37)).toBeCloseTo(coatHeight(coat, t, 0.37), 5);
      expect(coatHeight(coat, 0.37, 1 + t)).toBeCloseTo(coatHeight(coat, 0.37, t), 5);
      for (let j = 0; j < 10; j++) {
        const h = coatHeight(coat, t, j / 10);
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
    }
    expect(high - low).toBeGreaterThan(0.25);
  });
});
