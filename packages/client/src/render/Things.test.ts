import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { THINGS, buildLevel } from '@kc/core';
import type { ThingKind } from '@kc/core';
import { thingMeshes } from './Things.js';

const shapes = async (): Promise<Map<string, THREE.BufferGeometry>> => {
  const bytes = readFileSync(new URL('../../public/models/props/things.glb', import.meta.url));
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, '');
  const out = new Map<string, THREE.BufferGeometry>();
  gltf.scene.traverse((o) => void (o instanceof THREE.Mesh && out.set(o.name, o.geometry)));
  return out;
};

describe('things left about', () => {
  it('fill the solids that stop you, near and far', async () => {
    const all = await shapes();
    for (const kind of Object.keys(THINGS) as ThingKind[]) {
      for (const size of ['near', 'far']) {
        const g = all.get(`${kind}-${size}`)!;
        expect(g, `${kind}-${size}`).toBeDefined();
        g.computeBoundingBox();
        const { min, max } = g.boundingBox!;
        const half = THINGS[kind].half;
        // Stands on its foot, reaches every side, and no more than a handle or a loop of rope stands out, in metres.
        expect(min.y, kind).toBeLessThan(-0.93);
        expect(min.y, kind).toBeGreaterThan(-1.04);
        expect((max.y - 1) * half.y, kind).toBeLessThan(kind === 'bucket' || kind === 'lantern' ? 0.25 : 0.05);
        expect(max.y, kind).toBeGreaterThan(0.93);
        for (const [lo, hi, h] of [[min.x, max.x, half.x], [min.z, max.z, half.z]] as const) {
          expect(hi, kind).toBeGreaterThan(0.85);
          expect(lo, kind).toBeLessThan(-0.85);
          expect(Math.max(hi - 1, -1 - lo) * h, kind).toBeLessThan(0.09);
        }
      }
      expect(all.get(`${kind}-far`)!.index!.count).toBeLessThan(all.get(`${kind}-near`)!.index!.count / 4);
    }
  });

  it('are drawn where they stand, one mesh a kind, with or without their scans', async () => {
    const level = buildLevel('outback-station');
    const material = new THREE.MeshBasicMaterial();
    for (const got of [null, await shapes()]) {
      const meshes = thingMeshes(level, material, got);
      expect(meshes).toHaveLength(new Set(level.things!.map((t) => t.kind)).size);
      expect(meshes.reduce((n, m) => n + m.count, 0)).toBe(level.things!.length);
      const at = new THREE.Matrix4();
      for (const mesh of meshes) {
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, at);
          const p = new THREE.Vector3().setFromMatrixPosition(at);
          expect(level.things!.some((t) => Math.hypot(t.position.x - p.x, t.position.y - p.y, t.position.z - p.z) < 1e-3)).toBe(true);
        }
      }
      // The headset draws both eyes: everything at its nearest, twice, is still a small part of the frame.
      if (got) expect(meshes.reduce((n, m) => n + (m.count * m.geometry.index!.count) / 3, 0)).toBeLessThan(20_000);
    }
  });
});
