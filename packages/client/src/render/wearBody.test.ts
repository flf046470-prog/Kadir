import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CRATE_COSMETICS, LAUNCH_COSMETICS, PASS_COSMETICS, SEASON_ONE_COSMETICS, SHOP_COSMETICS, type CosmeticDef } from '@kc/core';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';

import { Avatar } from './Avatar.js';
import type { CosmeticBuild } from './cosmetics.js';
import { gloveDistance } from './gloves.js';
import { trunkOf } from './wearTrunk.js';
import type { BodyForm } from './wearForm.js';

/**
 * What is worn below the head touches the back, the tail and the paws of the sculpt that is drawn: held by
 * the sculpt's own triangles, on a player wearing it.
 */

const WORN = [...LAUNCH_COSMETICS, ...SEASON_ONE_COSMETICS, ...CRATE_COSMETICS, ...SHOP_COSMETICS, ...PASS_COSMETICS];
const of = (slot: string): (readonly [string, CosmeticDef])[] => WORN.filter((c) => c.slot === slot).map((c) => [c.id, c] as const);
/** The lorikeet holds on with its feet. */
const PACKS = of('backpack').filter(([, c]) => c.visual.shape !== 'lorikeet');
const LOOSE = 0.01;

let avatar: Avatar;
let form: BodyForm;
/** The skin's triangles, by the five centimetre boxes they pass through. */
const skin = new Map<string, THREE.Triangle[]>();
const CELL = 0.05;
const cell = (n: number): number => Math.floor(n / CELL);

beforeAll(async () => {
  const file = readFileSync(fileURLToPath(new URL('../../public/models/kangaroo.glb', import.meta.url)));
  const { scene } = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '');
  avatar = new Avatar('kangaroo', true);
  avatar.attachModel({ scene, clips: [] }, 'lite');
  form = (avatar as unknown as { form: BodyForm }).form;
  const { points, triangles } = form.surface;
  for (const [a, b, c] of triangles) {
    const t = new THREE.Triangle(points[a]!, points[b]!, points[c]!);
    const box = new THREE.Box3().setFromPoints([t.a, t.b, t.c]);
    for (let x = cell(box.min.x); x <= cell(box.max.x); x++) for (let y = cell(box.min.y); y <= cell(box.max.y); y++) for (let z = cell(box.min.z); z <= cell(box.max.z); z++) {
      const key = `${x},${y},${z}`;
      if (!skin.has(key)) skin.set(key, []);
      skin.get(key)!.push(t);
    }
  }
});

const near = new THREE.Vector3();
const n = new THREE.Vector3();
/** Metres from the skin: negative inside it, and no more than five centimetres either way. */
function clear(p: THREE.Vector3): number {
  let best = CELL * CELL;
  let inside = false;
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    for (const t of skin.get(`${cell(p.x) + x},${cell(p.y) + y},${cell(p.z) + z}`) ?? []) {
      t.closestPointToPoint(p, near);
      const d = near.distanceToSquared(p);
      if (d >= best) continue;
      best = d;
      inside = t.getNormal(n).dot(near.sub(p)) > 0;
    }
  }
  return Math.sqrt(best) * (inside ? -1 : 1);
}

/** A thing on a player, its points in the body's metres: what bends with the skin, and what is hung on it. */
function wear(def: CosmeticDef, shift = new THREE.Vector3()): { build: CosmeticBuild; clung: THREE.Vector3[]; hung: THREE.Vector3[]; all: THREE.Mesh[] } {
  avatar.setCosmetics({ [def.slot]: def.id });
  avatar.group.updateMatrixWorld(true);
  const [build] = (avatar as unknown as { cosmetics: CosmeticBuild[] }).cosmetics;
  const into = form.sockets.get(def.slot === 'tail' ? 'tail' : 'back')!.clone().multiply(build!.node.parent!.matrixWorld.clone().invert());
  const [clung, hung, all]: [THREE.Vector3[], THREE.Vector3[], THREE.Mesh[]] = [[], [], []];
  // Buckles and plates stand on a strap, and only have to stay out of the body.
  const isMetal = (m: THREE.Mesh): boolean => (m.material as THREE.MeshStandardMaterial).metalness > 0.5;
  build!.node.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isMesh) return;
    all.push(m);
    const at = m.geometry.getAttribute('position');
    // A clung part is cut in the body's metres, wherever it hangs; its bones are held by the test of a moving one.
    for (let i = 0; i < at.count; i++) (m.isSkinnedMesh && !isMetal(m) ? clung : hung).push((m.isSkinnedMesh ? new THREE.Vector3().fromBufferAttribute(at, i) : new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld).applyMatrix4(into)).add(shift));
  });
  return { build: build!, clung, hung, all };
}

/** Under the arm, where the sculpt's arm runs into its chest, and a strap goes in between them. */
const crook = (p: THREE.Vector3): boolean => p.distanceTo(new THREE.Vector3(Math.sign(p.x) * 0.115, 1.19, 0.35)) < 0.055;

/** What is wrong with how something lies: `loose` in cells of a strap, `into` the skin anywhere. */
function lies(points: readonly THREE.Vector3[], where: (p: THREE.Vector3) => string | null): string[] {
  const least = new Map<string, number>();
  let deep = 0;
  let deepest = '';
  for (const p of points) {
    const d = clear(p);
    if (d < deep && !crook(p)) [deep, deepest] = [d, p.toArray().map((v) => v.toFixed(2)).join()];
    const key = where(p);
    if (key !== null && !crook(p)) least.set(key, Math.min(least.get(key) ?? Infinity, Math.abs(d)));
  }
  const wrong = [...least].filter(([, d]) => d > LOOSE).map(([key, d]) => `${(d * 1000).toFixed(0)} mm loose at ${key}`);
  if (deep < -LOOSE) wrong.push(`${(-deep * 1000).toFixed(0)} mm into the body at ${deepest}`);
  return wrong;
}

function faults(def: CosmeticDef, shift?: THREE.Vector3): string[] {
  const { clung, hung } = wear(def, shift);
  if (def.slot === 'tail') {
    const { tail } = trunkOf(form);
    // Round the tail, a bow's loops and a lamp's glass stand off what is tied under them.
    return lies(clung, (p) => String(Math.floor((tail.angle(p) / (Math.PI * 2) + 1) * 24) % 24));
  }
  const into = trunkOf(form).back.matrix.clone().invert();
  const q = new THREE.Vector3();
  return [
    ...lies(clung, (p) => {
      q.copy(p).applyMatrix4(into);
      // A pad touches by its edge, all the way round; a strap everywhere.
      if (Math.abs(q.x) < 0.14 && Math.abs(q.y) < 0.17 && q.z > -0.08) return `the pad, ${Math.floor((Math.atan2(q.y, q.x) / (Math.PI * 2) + 1) * 16) % 16}`;
      return p.toArray().map((v) => Math.floor(v / 0.025)).join();
    }),
    ...lies(hung, () => null),
  ];
}

const SHIFTS = { backpack: [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]], tail: [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] } as const;

describe('what is worn on the back and the tail', () => {
  it.each([...PACKS, ...of('tail')])('%s lies on the skin all along its straps and round its pad, and goes nowhere into it', (_, def) => {
    expect(faults(def)).toEqual([]);
  });

  // The other half of the test above: that it can tell.
  it.each([...PACKS, ...of('tail')])('%s two centimetres out of place does not', (_, def) => {
    for (const way of SHIFTS[def.slot as 'tail']) expect(faults(def, new THREE.Vector3(...way).multiplyScalar(0.02)), way.join()).not.toEqual([]);
  });
});

/** How far the paw's own skin is from a glove's middle line, and how much of the paw is out of the glove. */
describe('what is worn on the paws', () => {
  function glove(def: CosmeticDef, i: number, shift = new THREE.Vector3()): string[] {
    const { build } = wear(def);
    const node = build.handNodes[i]!;
    node.updateWorldMatrix(true, true);
    const body = form.sockets.get('back')!.clone().multiply((avatar as unknown as { sockets: Record<string, THREE.Group> }).sockets.back!.matrixWorld.clone().invert());
    const into = body.multiply(node.matrixWorld).invert();
    const size = new THREE.Vector3().setFromMatrixScale(into.clone().invert()).x;
    const at: THREE.Vector3[] = [];
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      const p = m.isMesh ? m.geometry.getAttribute('position') : undefined;
      for (let k = 0; p && k < p.count; k++) at.push(new THREE.Vector3().fromBufferAttribute(p, k));
    });
    const side = i === 0 ? 1 : -1;
    const arm = (k: number): boolean => form.surface.points[k]!.x * side > 0 && [0, 1, 2, 3].reduce((sum, j) => sum + (form.names[form.surface.bones[k]![j]!]!.startsWith('arm') ? form.surface.weights[k]![j]! : 0), 0) > 0.8;
    const paw = form.surface.points.map((p) => p.clone().add(shift).applyMatrix4(into));
    const wrong: string[] = [];
    // The cuff, all the way round, by the sector: its lip, and its widest place there, against the arm.
    const round = (p: THREE.Vector3): number => Math.floor((Math.atan2(p.x, p.y) / (Math.PI * 2) + 1) * 12) % 12;
    const [cuff, lip, skinAt] = [new Float32Array(12), new Float32Array(12).fill(1), new Float32Array(12)];
    const end = Math.min(...at.map((p) => p.z));
    for (const p of at) {
      if (p.z > end + 0.03) continue;
      cuff[round(p)] = Math.max(cuff[round(p)]!, Math.hypot(p.x, p.y));
      lip[round(p)] = Math.min(lip[round(p)]!, Math.hypot(p.x, p.y));
    }
    for (const corners of form.surface.triangles) {
      if (!corners.every(arm)) continue;
      const [a, b, c] = corners.map((k) => paw[k]!) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      for (let u = 0; u <= 6; u++) for (let v = 0; v <= 6 - u; v++) {
        const p = a.clone().multiplyScalar(1 - (u + v) / 6).addScaledVector(b, u / 6).addScaledVector(c, v / 6);
        const r = Math.hypot(p.x, p.y);
        if (Math.abs(p.z - end - 0.015) < 0.02) skinAt[round(p)] = Math.max(skinAt[round(p)]!, r);
        // The hand itself, in the padding.
        if (p.z > end + 0.03 && gloveDistance(p.x * (i === 0 ? -1 : 1), p.y, p.z) * size > 0.002 && r > 0.057) wrong.push('the paw is out of it');
      }
    }
    cuff.forEach((r, k) => {
      const gap = (lip[k]! - skinAt[k]!) * size;
      if (gap > LOOSE) wrong.push(`${(gap * 1000).toFixed(0)} mm loose at the wrist, ${k}`);
      const out = (skinAt[k]! - r) * size;
      if (out > 0.002) wrong.push(`the wrist is ${(out * 1000).toFixed(0)} mm out of the cuff, ${k}`);
    });
    return [...new Set(wrong)];
  }

  it.each(of('hands'))('%s has the whole paw in it, and its cuff round the wrist', (_, def) => {
    expect([glove(def, 0), glove(def, 1)]).toEqual([[], []]);
  });
});

describe('everything worn below the head', () => {
  it('bends with the skin it lies on', () => {
    for (const [id, def] of [...PACKS, ...of('tail')]) {
      const { all } = wear(def);
      const skinned = all.filter((m) => (m as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh[];
      expect(skinned.length, id).toBeGreaterThan(0);
      for (const m of skinned) expect(m.skeleton, id).toBe((avatar as unknown as { skeleton: THREE.Skeleton }).skeleton);
    }
  });

  it('costs little enough for sixteen players to dress up', () => {
    const heavy: string[] = [];
    for (const [id, def] of [...of('backpack'), ...of('tail'), ...of('hands')]) {
      const { build, all } = wear(def);
      for (const node of build.handNodes) node.traverse((o) => void ((o as THREE.Mesh).isMesh && all.push(o as THREE.Mesh)));
      const triangles = all.reduce((sum, m) => sum + (m.geometry.getIndex()?.count ?? m.geometry.getAttribute('position').count) / 3, 0);
      if (triangles > (def.slot === 'hands' ? 7200 : 3600) || all.length > 6) heavy.push(`${id}: ${triangles.toFixed(0)} triangles, ${all.length} calls`);
    }
    expect(heavy).toEqual([]);
  });
});
