import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PhysicsWorld, buildLevel, DEFAULT_SETTINGS, makeRaycastResult, vec3 } from '@kc/core';
import type { SphereCollider } from '@kc/core';
import { LevelRenderer, fillUnitCube } from './LevelRenderer.js';
import { BIG_RELIEF, SMALL_RELIEF, boulderGeometry, boulderPlace, boulderShapes, isBoulder, sunk } from './Boulders.js';
import type { BoulderPlace, BoulderShapes } from './Boulders.js';
import { trianglesSeen } from './pack.js';
import { profileFor } from '../platform/Platform.js';
import type { AssetLibrary } from './AssetLibrary.js';

/**
 * Rock sphere colliders are drawn as photographed boulders once the scans load. The part with a right
 * answer before a GPU sees it: the rock is where its sphere is (so a player stands on, and holds, what
 * they see), every boulder is still drawn, and the smooth ball is gone. The shapes are the shipped ones.
 */
const MAPS: Record<BoulderPlace, string> = { jungle: 'jungle-world', glacier: 'glacier-world', outback: 'outback-station' };
const files = new Map<string, Map<string, THREE.BufferGeometry>>();

beforeAll(async () => {
  for (const place of Object.keys(MAPS)) {
    const url = `/models/props/boulders-${place}.glb`;
    const bytes = readFileSync(fileURLToPath(new URL(`../../public${url}`, import.meta.url)));
    const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, '');
    const meshes = new Map<string, THREE.BufferGeometry>();
    gltf.scene.traverse((node) => {
      if (!(node as THREE.Mesh).isMesh) return;
      node.updateWorldMatrix(true, false);
      // `loadMeshes` hands back the shapes without their nodes.
      expect(node.matrixWorld.equals(new THREE.Matrix4())).toBe(true);
      meshes.set(node.name, (node as THREE.Mesh).geometry);
    });
    files.set(url, meshes);
  }
});

const assets = { loadGeometry: async () => null, loadMeshes: async (url: string) => files.get(url) ?? new Map() } as unknown as AssetLibrary;
const noModels = { loadGeometry: async () => null, loadMeshes: async () => new Map() } as unknown as AssetLibrary;
const shapesOf = (place: BoulderPlace): BoulderShapes[] => boulderShapes(files.get(`/models/props/boulders-${place}.glb`)!)!;
const headset = profileFor('vr', 'medium', DEFAULT_SETTINGS);
const settled = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const balls = (renderer: LevelRenderer): number => {
  let n = 0;
  renderer.group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh && o.geometry instanceof THREE.IcosahedronGeometry) n += o.count;
  });
  return n;
};

describe('rock sphere colliders', () => {
  it('stretches a model to the unit cube and leaves the shared source alone', () => {
    const source = new THREE.BufferGeometry().copy(new THREE.IcosahedronGeometry(1, 1));
    source.scale(1.08, 0.82, 0.97).translate(0, 0.72, 0);
    source.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(source.attributes.position!.count * 3), 3));
    const before = (source.attributes.position!.array as Float32Array).slice();
    const filled = fillUnitCube(source);
    const box = filled.boundingBox as THREE.Box3;
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(box.min[axis]).toBeCloseTo(-1, 5);
      expect(box.max[axis]).toBeCloseTo(1, 5);
    }
    expect(filled.getAttribute('color')).toBeUndefined();
    // The source is AssetLibrary's cached copy; mutating it would corrupt every later load.
    expect(source.attributes.position!.array).toEqual(before);
  });

  it.each(Object.keys(MAPS) as BoulderPlace[])('keeps the %s rocks to the sphere a hand meets', (place) => {
    shapesOf(place).forEach((shape, v) => {
      // A big rock's share of its radius is a longer way, so it is held closer.
      for (const [source, relief, proud, hollow] of [[shape.near, SMALL_RELIEF, 0.065, 0.18], [shape.close, BIG_RELIEF, 0.065, 0.14]] as const) {
        const probe = new THREE.Mesh(boulderGeometry(source, v, relief), new THREE.MeshBasicMaterial());
        const box = probe.geometry.boundingBox as THREE.Box3;
        expect(box.max.y).toBeCloseTo(1, 5);
        expect(box.min.y).toBeCloseTo(-1, 5);
        const ray = new THREE.Raycaster();
        let deep = 0;
        let n = 0;
        for (let i = 0; i < 400; i++) {
          const y = 1 - (1.5 * (i + 0.5)) / 400;
          const a = i * 2.399963;
          const d = new THREE.Vector3(Math.sqrt(1 - y * y) * Math.cos(a), y, Math.sqrt(1 - y * y) * Math.sin(a));
          ray.set(d.clone().multiplyScalar(3), d.clone().negate());
          const hit = ray.intersectObject(probe)[0];
          expect(hit, `rock ${v} has a hole`).toBeDefined();
          const r = hit!.point.length();
          expect(r).toBeLessThan(1 + proud);
          expect(r).toBeGreaterThan(1 - hollow);
          deep += Math.abs(r - 1);
          n++;
        }
        expect(deep / n).toBeLessThan(relief === SMALL_RELIEF ? 0.07 : 0.055);
      }
    });
  });

  it('knows how deep a boulder stands, so what creeps up it starts at its own ground', () => {
    const flat = { friction: 1, bounciness: 0, flags: 0, material: 'dirt' as const };
    const floor = { id: 0, kind: 'box' as const, center: vec3(0, -1, 0), half: vec3(20, 1, 20), yaw: 0, surface: flat };
    const ball = (y: number): SphereCollider => ({ id: 1, kind: 'sphere', center: vec3(0, y, 0), radius: 2, surface: { ...flat, material: 'rock' } });
    for (const deeper of [0, 0.2, 0.5]) {
      const rock = ball(1.1 - deeper);
      const world = new PhysicsWorld([floor, rock] as never);
      expect(sunk(rock, world)).toBeCloseTo(deeper, 3);
    }
  });

  it('gives every direction of a rock its own place inside its own cell', () => {
    shapesOf('jungle').forEach((shape, v) => {
      const uv = boulderGeometry(shape.near, v).getAttribute('uv');
      for (let i = 0; i < uv.count; i++) {
        expect(Math.floor(uv.getX(i) * 2)).toBe(v % 2);
        expect(Math.floor(uv.getY(i) * 2)).toBe(Math.floor(v / 2));
      }
    });
  });

  it('does not draw a rock prop through a boulder it will draw as a rock', () => {
    const level = buildLevel('glacier-world');
    const profile = profileFor('pc', 'high', DEFAULT_SETTINGS);
    const rockProps = (renderer: LevelRenderer): number => {
      let n = 0;
      renderer.group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh && obj.userData.kind === 'rock') n += obj.count;
      });
      return n;
    };
    const onBoulder = level.props.filter(
      (p) => p.kind === 'rock' && level.colliders.some((c) => c.kind === 'sphere' && Math.abs(c.center.x - p.position.x) < 1e-3 && Math.abs(c.center.z - p.position.z) < 1e-3),
    ).length;
    expect(onBoulder).toBeGreaterThan(100);

    const bare = new LevelRenderer(level, profile);
    const withModels = new LevelRenderer(level, profile, assets);
    // Without models the ball stays a ball, so the prop is what makes it read as a rock.
    expect(rockProps(bare)).toBe(level.props.filter((p) => p.kind === 'rock').length);
    expect(rockProps(withModels)).toBe(rockProps(bare) - onBoulder);
    bare.dispose();
    withModels.dispose();
  });

  it.each(Object.entries(MAPS))('draws every boulder of the %s once, where it is, and removes the ball', async (place, id) => {
    const level = buildLevel(id);
    expect(boulderPlace(level)).toBe(place);
    const spheres = level.colliders.filter(isBoulder);
    expect(spheres.length).toBeGreaterThan(20);
    const renderer = new LevelRenderer(level, headset, assets);
    expect(balls(renderer)).toBe(spheres.length);
    await settled();
    expect(balls(renderer)).toBe(0);

    const left = new Set<SphereCollider>(spheres);
    const middle = new THREE.Vector3();
    const size = new THREE.Vector3();
    const matrix = new THREE.Matrix4();
    renderer.group.traverse((o) => {
      if (!(o instanceof THREE.InstancedMesh) || o.userData.kind !== 'boulder') return;
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, matrix);
        middle.setFromMatrixPosition(matrix);
        size.setFromMatrixScale(matrix);
        const match = [...left].find((c) => middle.distanceTo(c.center as THREE.Vector3) < 1e-4 && Math.abs(size.y - c.radius) < 1e-4);
        expect(match).toBeDefined();
        left.delete(match!);
      }
    });
    expect(left.size).toBe(0);
    renderer.dispose();
  });

  it('keeps the ball when the scans never come', async () => {
    const level = buildLevel('outback-station');
    const renderer = new LevelRenderer(level, headset, noModels);
    await settled();
    expect(balls(renderer)).toBe(level.colliders.filter(isBoulder).length);
    renderer.dispose();
  });

  it.each(Object.values(MAPS))('lays the small stones of %s on the ground, no taller than a hand', async (id) => {
    const level = buildLevel(id);
    const renderer = new LevelRenderer(level, headset, assets);
    await settled();
    const world = new PhysicsWorld(level.colliders);
    const hit = makeRaycastResult();
    let seen = 0;
    renderer.group.traverse((o) => {
      if (o.userData.kind !== 'pebbles') return;
      const at = (o as THREE.Mesh).geometry.getAttribute('position');
      for (let i = 0; i < at.count; i += 7) {
        world.raycast(hit, vec3(at.getX(i), at.getY(i) + 1, at.getZ(i)), vec3(0, -1, 0), 2);
        expect(hit.hit).toBe(true);
        expect(at.getY(i) - hit.point.y).toBeLessThan(0.12);
        seen++;
      }
    });
    expect(seen).toBeGreaterThan(60);
    renderer.dispose();
  });

  it.each(Object.values(MAPS))('stays inside its share of a headset frame on %s', async (id) => {
    const level = buildLevel(id);
    const renderer = new LevelRenderer(level, headset, assets);
    await renderer.pack();
    const camera = new THREE.PerspectiveCamera(100, 1, 0.05, 700);
    let worst = 0;
    for (const spawn of level.spawns.slice(0, 12)) {
      for (let a = 0; a < 6; a++) {
        camera.position.set(spawn.position.x, spawn.position.y + 0.4, spawn.position.z);
        camera.rotation.set(0, (a * Math.PI) / 3, 0);
        camera.updateMatrixWorld();
        renderer.see(camera.position);
        let n = 0;
        renderer.group.traverse((o) => {
          if (o instanceof THREE.BatchedMesh && /boulder|pebbles/.test(o.name)) n += trianglesSeen(o, camera);
        });
        worst = Math.max(worst, n);
      }
    }
    expect(worst).toBeGreaterThan(500);
    expect(worst).toBeLessThan(28_000);
    renderer.dispose();
  });
});
