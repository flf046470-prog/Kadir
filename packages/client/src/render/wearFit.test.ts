import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CRATE_COSMETICS, LAUNCH_COSMETICS, PASS_COSMETICS, SEASON_ONE_COSMETICS, SHOP_COSMETICS, type CosmeticDef } from '@kc/core';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';

import { Avatar } from './Avatar.js';
import { buildCosmetic, disposeCosmetic, type CosmeticBuild } from './cosmetics.js';
import { dressModel } from './dressModel.js';
import type { BodyForm } from './wearForm.js';

/**
 * What is worn on the head fits the head that is drawn. Held on the shipped sculpt, by its own triangles
 * and not by the measurements the items are cut from.
 */

const WORN = [...LAUNCH_COSMETICS, ...SEASON_ONE_COSMETICS, ...CRATE_COSMETICS, ...SHOP_COSMETICS, ...PASS_COSMETICS].filter((c) => ['hat', 'mask', 'glasses'].includes(c.slot));
/** The Southern Cross floats over the head, and is not on it. */
const ON = WORN.filter((c) => c.visual.shape !== 'cross');
/** All but the space helmet, which is not on the head but round it. */
const FITTED = ON.filter((c) => c.visual.shape !== 'dome');
/** Hats that cover the whole of the skull over their band. */
const COVERS = ['brim', 'stockman', 'tricorn', 'patrol', 'cork', 'propeller', 'clubcap', 'hardhat', 'pumpkin', 'beanie', 'helm'];

let form: BodyForm;
let skin: THREE.Triangle[];

beforeAll(async () => {
  const file = readFileSync(fileURLToPath(new URL('../../public/models/kangaroo.glb', import.meta.url)));
  const { scene } = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '');
  form = dressModel(scene)!.form;
  for (const [slot, name] of [['head', 'socket_head'], ['face', 'socket_face']] as const) {
    scene.updateWorldMatrix(true, true);
    form.sockets.set(slot, new THREE.Matrix4().setPosition(new THREE.Vector3().setFromMatrixPosition(scene.getObjectByName(name)!.matrixWorld)));
  }
  const { points, triangles } = form.surface;
  skin = triangles.map(([a, b, c]) => new THREE.Triangle(points[a]!, points[b]!, points[c]!)).filter((t) => Math.min(t.a.y, t.b.y, t.c.y) > 1.25);
});

const near = new THREE.Vector3();
const n = new THREE.Vector3();
/** Metres from the skin: negative inside it. */
function clear(p: THREE.Vector3): number {
  let best = Infinity;
  let inside = false;
  for (const t of skin) {
    t.closestPointToPoint(p, near);
    const d = near.distanceToSquared(p);
    if (d >= best) continue;
    best = d;
    inside = t.getNormal(n).dot(near.sub(p)) > 0;
  }
  return Math.sqrt(best) * (inside ? -1 : 1);
}

function meshes(build: CosmeticBuild, shift = new THREE.Vector3()): THREE.Mesh[] {
  const head = new THREE.Group();
  const slot = new THREE.Group();
  slot.add(build.node);
  head.add(slot);
  slot.applyMatrix4(form.sockets.get(build.node.userData.socket as string) ?? new THREE.Matrix4());
  slot.position.add(shift);
  head.updateMatrixWorld(true);
  const all: THREE.Mesh[] = [];
  head.traverse((o) => (o as THREE.Mesh).isMesh && all.push(o as THREE.Mesh));
  return all;
}

const places = (all: THREE.Mesh[]): THREE.Vector3[] =>
  all.filter((m) => !(m as unknown as THREE.InstancedMesh).isInstancedMesh).flatMap((m) => {
    const at = m.geometry.getAttribute('position');
    return Array.from({ length: at.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld));
  });

const SECTORS = 24;
const LOOSE = 0.01;
const SHIFTS = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]] as const;

function dressed(def: CosmeticDef, shift?: THREE.Vector3): { build: CosmeticBuild; all: THREE.Mesh[] } {
  const build = buildCosmetic(def, 2, form)!;
  build.node.userData.socket = def.slot === 'hat' ? 'head' : 'face';
  return { build, all: meshes(build, shift) };
}

const seeThrough = (m: THREE.Mesh): boolean => (m.material as THREE.Material).transparent;

/** Which eyes something solid stands before, looking ahead and out to its own side. */
function blinded(all: THREE.Mesh[]): number {
  const solid = all.filter((m) => !seeThrough(m));
  for (const m of solid) (m.material as THREE.Material).side = THREE.DoubleSide;
  return form.eyes.filter(({ at, radius }) =>
    [0, 0.35, 0.7].some((turn) =>
      [0, -0.55].some((down) => {
        const look = new THREE.Vector3(Math.sign(at.x) * Math.sin(turn), down * 0.4, Math.cos(turn)).normalize();
        const from = at.clone().addScaledVector(look, radius * 0.5).add(new THREE.Vector3(0, down * radius, 0));
        return new THREE.Raycaster(from, look, 0, 0.4).intersectObjects(solid, false).length > 0;
      }),
    ),
  ).length;
}

/** Everything about an item that does not fit, in words: loose, sunk or in the way, and where. */
function faults(def: CosmeticDef, shift?: THREE.Vector3): string[] {
  const { build, all } = dressed(def, shift);
  const sectors: THREE.Vector3[][] = Array.from({ length: SECTORS }, () => []);
  for (const p of places(all)) {
    // Round an ear there is no telling skull from ear.
    if (form.ears.some((ear) => ear.outside(p) < 0.012)) continue;
    const a = Math.atan2(p.x, p.z - form.middle.z);
    sectors[Math.floor((a / (Math.PI * 2) + 1) * SECTORS) % SECTORS]!.push(p);
  }
  const wrong: string[] = [];
  sectors.forEach((some, i) => {
    const by = (far: (p: THREE.Vector3) => number, count: number): number[] => some.toSorted((p, q) => far(p) - far(q)).slice(0, count).map(clear);
    const gap = Math.min(...by((p) => Math.abs(form.offHead(p)), 6).map(Math.abs));
    const deep = Math.min(...by((p) => form.offHead(p), 3));
    // Glasses on arms hold on behind the ears, and have nothing at the back of the head.
    const behind = def.slot === 'glasses' && Math.abs(((i + 0.5) / SECTORS) * 2 - 1) < 0.17;
    if (gap > LOOSE && !(behind && some.length === 0)) wrong.push(`${(gap * 1000).toFixed(0)} mm loose at ${i}`);
    if (deep < -LOOSE) wrong.push(`${(-deep * 1000).toFixed(0)} mm into the head at ${i}`);
  });
  const patched = def.visual.shape === 'eyepatch' ? 1 : 0;
  if (blinded(all) !== patched) wrong.push('stands before an eye');
  disposeCosmetic(build);
  return wrong;
}

describe('what is worn on the head', () => {
  it('found every hat, mask and pair of glasses there is', () => {
    expect(ON.length).toBeGreaterThanOrEqual(26);
    expect(form.ears.length).toBe(2);
    expect(form.eyes.length).toBe(2);
  });

  it.each(FITTED.map((def) => [def.id, def] as const))('%s touches the head all the way round, does not sink into it, and leaves the eyes clear', (_, def) => {
    expect(faults(def)).toEqual([]);
  });

  // The other half of the test above: that it can tell.
  it.each(FITTED.map((def) => [def.id, def] as const))('%s two centimetres out of place, in any direction, does not fit', (_, def) => {
    for (const way of SHIFTS) expect(faults(def, new THREE.Vector3(...way).multiplyScalar(0.02)), way.join()).not.toEqual([]);
  });

  it('covers the skull over its band, so that no hair and no skin comes through a hat', () => {
    const above = form.surface.points.filter((p) => p.y > form.middle.y + 0.066 && p.z > 0.3 && form.ears.every((ear) => ear.outside(p) > 0.012));
    expect(above.length).toBeGreaterThan(10);
    for (const def of ON.filter((c) => COVERS.includes(c.visual.shape))) {
      const { build, all } = dressed(def);
      for (const m of all) (m.material as THREE.Material).side = THREE.DoubleSide;
      const bare = above.filter((p) => new THREE.Raycaster(p, p.clone().sub(form.middle).normalize(), 0, 0.3).intersectObjects(all, false).length === 0);
      expect(bare.map((p) => p.toArray().map((x) => x.toFixed(3)).join()), def.id).toEqual([]);
      expect(above.filter((p) => build.hair!(p) > 0.05).length, `${def.id}: hair standing under it`).toBe(0);
      disposeCosmetic(build);
    }
  });

  it('puts the whole head in the space helmet, and its collar on the neck', () => {
    const def = ON.find((c) => c.visual.shape === 'dome')!;
    const { build, all } = dressed(def);
    const bowl = all.find(seeThrough)!;
    const at = places([bowl]);
    // Four places on a ball give its middle; the glass is one.
    const ball = new THREE.Sphere().setFromPoints(at);
    const [a, b, c, d] = [at[0]!, at[Math.floor(at.length / 3)]!, at[Math.floor(at.length / 2) + 5]!, at.at(-1)!];
    const m = new THREE.Matrix3().set(...([b, c, d].flatMap((p) => p.clone().sub(a).multiplyScalar(2).toArray()) as Parameters<THREE.Matrix3['set']>)).invert();
    ball.center.set(...([b, c, d].map((p) => p.lengthSq() - a.lengthSq()) as [number, number, number])).applyMatrix3(m);
    const radius = ball.center.distanceTo(a);
    const far = form.surface.points.filter((p) => p.y > form.middle.y - 0.1 && p.z > 0.33).map((p) => p.distanceTo(ball.center));
    expect(Math.max(...far)).toBeLessThan(radius - 0.008);
    const collar = places(all.filter((x) => x.geometry.getAttribute('position').count === 41 * 6)).filter((_, i) => i % 6 === 5);
    expect(collar.length).toBe(41);
    expect(Math.max(...collar.map((p) => Math.abs(clear(p))))).toBeLessThan(LOOSE);
    disposeCosmetic(build);
  });

  it('costs little enough for sixteen players to dress up', () => {
    const heavy: string[] = [];
    for (const def of WORN) {
      const { build, all } = dressed(def);
      const triangles = all.reduce((sum, m) => sum + ((m.geometry.getIndex()?.count ?? m.geometry.getAttribute('position').count) / 3) * ((m as unknown as THREE.InstancedMesh).isInstancedMesh ? (m as unknown as THREE.InstancedMesh).count : 1), 0);
      // The helmet and the crown are most of a costume each; the rest are half of what these allow.
      if (triangles > 3600 || all.length > 6) heavy.push(`${def.id}: ${triangles.toFixed(0)} triangles, ${all.length} calls`);
      disposeCosmetic(build);
    }
    expect(heavy).toEqual([]);
  });
});

describe('what it is made of', () => {
  it('ships every picture the stuffs ask for, credited and free, and small', () => {
    const root = new URL('../../../../', import.meta.url);
    const credits = JSON.parse(readFileSync(new URL('assets/scans/cosmetics.json', root), 'utf8')) as { file: string; licence: string; url: string }[];
    let size = 0;
    for (const stuff of ['felt', 'leather', 'canvas', 'metal', 'wood']) {
      for (const kind of ['detail', 'normal']) {
        const file = `packages/client/public/cosmetics/${stuff}_${kind}.ktx2`;
        size += readFileSync(new URL(file, root)).byteLength;
        const from = credits.filter((c) => c.file === file);
        expect(from.length, file).toBeGreaterThan(0);
        for (const c of from) expect([c.licence, c.url.startsWith('https://')]).toEqual(['CC0', true]);
      }
    }
    expect(size).toBeLessThan(1.5e6);
  });
});

describe('a hat on a player', () => {
  /** Where every point of what they wear is, and the hair left on them. */
  async function wearing(order: 'hat first' | 'body first'): Promise<{ hat: number[]; hair: number[]; bare: number[] }> {
    const file = readFileSync(fileURLToPath(new URL('../../public/models/kangaroo.glb', import.meta.url)));
    const { scene } = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '');
    const avatar = new Avatar('kangaroo', true);
    if (order === 'hat first') avatar.setCosmetics({ hat: 'hat_explorer' });
    // The full detail: the other has no hair.
    avatar.attachModel({ scene, clips: [] }, 'full');
    if (order === 'body first') avatar.setCosmetics({ hat: 'hat_explorer' });
    avatar.group.updateMatrixWorld(true);
    const [build] = (avatar as unknown as { cosmetics: CosmeticBuild[] }).cosmetics;
    const all: THREE.Mesh[] = [];
    build!.node.traverse((o) => (o as THREE.Mesh).isMesh && all.push(o as THREE.Mesh));
    const fur = scene.getObjectByName('fur') as THREE.Mesh;
    const shown = (): number[] => Array.from({ length: fur.geometry.getAttribute('aHide').count }, (_, i) => fur.geometry.getAttribute('aHide').getX(i));
    const hair = shown();
    const hat = places(all).flatMap((p) => p.toArray());
    avatar.setCosmetics({});
    const bare = shown();
    avatar.dispose();
    return { hat, hair, bare };
  }

  it('is fitted to the sculpt, and its hair flat under it, whichever arrives first', async () => {
    const [early, late] = [await wearing('hat first'), await wearing('body first')];
    expect(late.hat.length).toBeGreaterThan(1000);
    expect(early.hat.length).toBe(late.hat.length);
    expect(Math.max(...early.hat.map((v, i) => Math.abs(v - late.hat[i]!)))).toBeLessThan(1e-4);
    expect(late.hair.filter((left, i) => left < late.bare[i]! * 0.1).length, 'points of the skin whose hair the hat flattens').toBeGreaterThan(50);
    expect(early.hair).toEqual(late.hair);
  });
});
