import { readFileSync } from 'node:fs';

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { describe, expect, it } from 'vitest';

import type { Coat } from './coat.js';
import { SHELLS, coatHeight } from './coat.js';
import { dressModel, furLayers } from './dressModel.js';

const MODELS = new URL('../../public/models/', import.meta.url);
const KANGAROO = '/models/kangaroo.glb';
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
  it('has a pair of eyes, set into the front of its head', async () => {
    const scene = await load(KANGAROO);
    const { eyes } = dressModel(scene)!;
    expect(eyes).toHaveLength(2);
    scene.updateWorldMatrix(true, true);
    const [a, b] = eyes.map((e) => e.getWorldPosition(new THREE.Vector3())) as [THREE.Vector3, THREE.Vector3];
    expect(a.x * b.x, 'one either side').toBeLessThan(0);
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
    const scene = await load(KANGAROO);
    const flat = new Set<string>();
    scene.traverse((n) => n instanceof THREE.Mesh && flat.add((n.material as THREE.MeshStandardMaterial).color.getHexString()));
    expect(flat.size).toBe(4);
    dressModel(scene);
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

  it('is one mesh with a coat over it, rounder than the file, and only the skin where hair is not drawn', async () => {
    const count = (o: THREE.Object3D): number[] => {
      const out: number[] = [];
      o.traverse((n) => n instanceof THREE.SkinnedMesh && out.push(n.geometry.getIndex()!.count / 3));
      return out;
    };
    const file = await load(KANGAROO);
    const triangles = count(file).reduce((a, b) => a + b, 0);
    const lite = clone(file);
    dressModel(lite, 'red', 'lite');
    expect(count(lite)).toHaveLength(1);
    expect(count(lite)[0]).toBeLessThanOrEqual(triangles);
    dressModel(file, 'red', 'full');
    const [skinned, hair] = count(file);
    expect(skinned).toBeGreaterThan(triangles * 3.5);
    expect(hair).toBe(skinned);
    const fur = file.getObjectByName('fur') as THREE.SkinnedMesh<THREE.InstancedBufferGeometry>;
    // The first half of the layers spans the whole depth, or it loses its outline as it walks off.
    const shells = fur.geometry.getAttribute('aShell').array.slice(0, SHELLS / 2);
    expect(Math.max(...shells)).toBe(1);
  });

  it('has no threads hanging where its hidden legs were', async () => {
    const scene = await load(KANGAROO);
    dressModel(scene);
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

  it('changes its coat, its hands-breadth of hair and its eyes, and only its own', async () => {
    const scene = await load(KANGAROO);
    const other = clone(scene);
    const mine = dressModel(scene, 'red', 'full')!;
    dressModel(other, 'red', 'full');
    const body = (o: THREE.Object3D) => o.getObjectByProperty('type', 'SkinnedMesh') as THREE.SkinnedMesh;
    const [red, eye] = [body(other).geometry, mine.eyes[0]!.material];
    const fur = scene.getObjectByName('fur') as THREE.SkinnedMesh<THREE.InstancedBufferGeometry>;
    fur.geometry.instanceCount = 7;
    mine.wear('white');
    expect(body(scene).geometry).not.toBe(red);
    expect(body(other).geometry).toBe(red);
    expect(fur.geometry.getAttribute('color')).toBe(body(scene).geometry.getAttribute('color'));
    expect(fur.geometry.instanceCount, 'no more hair than it was drawing').toBe(7);
    expect(mine.eyes[0]!.material).not.toBe(eye);
    mine.wear('red');
    expect(body(scene).geometry, 'made once').toBe(red);
  });

  it('carries its joeys in front of its belly, in its own coat, and lets them go', async () => {
    const scene = await load(KANGAROO);
    const dressing = dressModel(scene, 'grey')!;
    const joeys = (): THREE.Object3D[] => {
      const out: THREE.Object3D[] = [];
      scene.traverse((o) => o.name === 'joey' && out.push(o));
      return out;
    };
    dressing.pouch(2);
    scene.updateWorldMatrix(true, true);
    expect(joeys()).toHaveLength(2);
    for (const joey of joeys()) {
      const face = joey.children[1]!.getWorldPosition(new THREE.Vector3());
      expect(face.y).toBeGreaterThan(0.85);
      expect(face.y).toBeLessThan(1.25);
      const belly = Math.max(...skin(scene).filter((p) => Math.abs(p.y - face.y) < 0.06 && Math.abs(p.x - face.x) < 0.06).map((p) => p.z));
      expect(face.z, 'out of the pouch').toBeGreaterThan(belly - 0.02);
      const head = joey.children[0] as THREE.Mesh;
      expect(head.geometry.getIndex()!.count).toBeGreaterThan(300);
      expect(head.geometry.getAttribute('color')).toBe((scene.getObjectByProperty('type', 'SkinnedMesh') as THREE.Mesh).geometry.getAttribute('color'));
    }
    dressing.pouch(0);
    expect(joeys()).toHaveLength(0);
  });

  it('draws every layer of hair within reach, half across a clearing and none beyond', () => {
    expect(furLayers(1, true)).toBe(SHELLS);
    expect(furLayers(1, false)).toBe(SHELLS / 2);
    expect(furLayers(8, true)).toBe(SHELLS / 2);
    expect(furLayers(8, false)).toBe(0);
    expect(furLayers(20, true)).toBe(0);
  });

  it('is painted once for everybody who wears it, and each has eyes of their own', async () => {
    const scene = await load(KANGAROO);
    const other = clone(scene);
    const mine = dressModel(scene, 'grey')!.eyes;
    const color = () => (scene.getObjectByProperty('type', 'SkinnedMesh') as THREE.SkinnedMesh).geometry.getAttribute('color');
    const first = color();
    const theirs = dressModel(other, 'grey')!.eyes;
    expect(color()).toBe(first);
    expect(theirs).toHaveLength(2);
    expect(theirs[0]).not.toBe(mine[0]);
  });
});

describe('a coat', () => {
  it.each(['fur', 'scales'] as Coat[])('%s wraps, and has something in it', (coat) => {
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
