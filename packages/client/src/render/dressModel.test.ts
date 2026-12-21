import { readFileSync } from 'node:fs';

import { LAUNCH_ANIMALS } from '@kc/core';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { describe, expect, it } from 'vitest';

import type { Coat } from './coat.js';
import { coatHeight } from './coat.js';
import { dressModel } from './dressModel.js';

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
    expect(a.x * b.x, 'one either side').toBeLessThan(0);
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
    expect(shades.size).toBeGreaterThan(20);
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
