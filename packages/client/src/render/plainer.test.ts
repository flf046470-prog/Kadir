import { readFileSync } from 'node:fs';

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';

import { dressModel } from './dressModel.js';
import { packStill, triangleCount } from './pack.js';
import { plainer, plainerIndex, plainerReady } from './plainer.js';

beforeAll(() => plainerReady);

/** A sheet of ground, bumpy by `bump` m, finer than anybody could tell from afar. */
function sheet(bump: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(10, 10, 40, 40).rotateX(-Math.PI / 2);
  const at = g.getAttribute('position');
  for (let i = 0; i < at.count; i++) at.setY(i, bump * Math.sin(at.getX(i) * 9) * Math.sin(at.getZ(i) * 7));
  g.computeVertexNormals();
  return g;
}

/** The furthest a corner of `whole` is from the triangles of `left`, m. */
function furthest(whole: THREE.BufferGeometry, left: THREE.BufferGeometry): number {
  const [at, to] = [whole.getAttribute('position'), left.getAttribute('position')];
  const index = left.getIndex() as THREE.BufferAttribute;
  const triangles = Array.from({ length: index.count / 3 }, (_, i) => new THREE.Triangle().setFromAttributeAndIndices(to, index.getX(i * 3), index.getX(i * 3 + 1), index.getX(i * 3 + 2)));
  const [p, q] = [new THREE.Vector3(), new THREE.Vector3()];
  let most = 0;
  for (let i = 0; i < at.count; i += 7) {
    p.fromBufferAttribute(at, i);
    most = Math.max(most, Math.min(...triangles.map((t) => t.closestPointToPoint(p, q).distanceTo(p)).filter((d) => !Number.isNaN(d))));
  }
  return most;
}

const edge = (g: THREE.BufferGeometry): Set<string> => {
  const at = g.getAttribute('position');
  return new Set(Array.from({ length: at.count }, (_, i) => [at.getX(i), at.getZ(i)]).filter((p) => p.some((v) => Math.abs(v!) > 4.999)).map((p) => p.map((v) => v!.toFixed(2)).join()));
};

describe('a shape with fewer triangles', () => {
  it('is about as near as it was asked to be, and keeps the edge it shares with its neighbour', () => {
    const whole = sheet(0.02);
    const left = plainer(whole, 0.25, 0.025)!;
    expect(triangleCount(left)).toBeLessThan(triangleCount(whole) * 0.5);
    // What the simplifier is given is a mean over the ground round a corner, not the most any one may be off.
    expect(furthest(whole, left)).toBeLessThan(0.025 * 1.5);
    expect(edge(left)).toEqual(edge(whole));
  });

  it('is not made where there is little to spare', () => {
    expect(plainerIndex(sheet(0.5), 0.25, 0.001)).toBeNull();
  });

  it('is what a piece of the world some way off is drawn with, and never one close by', () => {
    const group = new THREE.Group();
    const ground = new THREE.Mesh(sheet(0.01), new THREE.MeshStandardMaterial());
    group.add(ground);
    const pack = packStill(group);
    const batch = pack.meshes[0]!;
    const drawn = (away: number): number => {
      pack.see(new THREE.Vector3(0, 0, away));
      let n = 0;
      for (let id = 0; id < batch.instanceCount; id++) n += batch.getGeometryRangeAt(batch.getGeometryIdAt(id))!.count / 3;
      return n;
    };
    const near = drawn(0);
    expect(near).toBe(triangleCount(sheet(0.01)));
    expect(drawn(15)).toBe(near);
    const [far, further] = [drawn(35), drawn(80)];
    expect(far).toBeLessThan(near * 0.76);
    expect(further).toBeLessThan(far);
    expect(drawn(0)).toBe(near);
  });

  it('leaves leaves alone: a cut-out picture is its own shape', () => {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(sheet(0.01), new THREE.MeshStandardMaterial({ alphaTest: 0.5 })));
    const batch = packStill(group).meshes[0]!;
    expect((batch.geometry.getIndex() as THREE.BufferAttribute).count / 3).toBe(triangleCount(sheet(0.01)));
  });
});

describe('a kangaroo some way off', () => {
  it('has the same skin, and all of its triangles again when it is close', async () => {
    const bytes = readFileSync(new URL('../../public/models/kangaroo.glb', import.meta.url));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const scene = await new Promise<THREE.Group>((resolve, reject) => new GLTFLoader().parse(buffer, '', (gltf) => resolve(gltf.scene), reject));
    const dressing = dressModel(scene)!;
    let body!: THREE.SkinnedMesh;
    scene.traverse((node) => {
      if (!body && (node as THREE.SkinnedMesh).isSkinnedMesh) body = node as THREE.SkinnedMesh;
    });
    const whole = body.geometry;
    dressing.plain(true);
    const far = body.geometry;
    expect(triangleCount(far)).toBeLessThan(triangleCount(whole) * 0.6);
    expect(far.getAttribute('skinIndex')).toBe(whole.getAttribute('skinIndex'));
    expect(furthest(whole, far)).toBeLessThan(0.015);
    // A new coat put on out there is as plain, and is whole when its wearer comes back.
    dressing.wear('fur_red');
    expect(triangleCount(body.geometry)).toBe(triangleCount(far));
    dressing.plain(false);
    expect(triangleCount(body.geometry)).toBe(triangleCount(whole));
  });
});
