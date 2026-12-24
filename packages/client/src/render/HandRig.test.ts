import { readFileSync } from 'node:fs';

import type { PlayerSnapshot } from '@kc/core';
import { LAUNCH_ANIMALS, SnapFlags, registerAnimals } from '@kc/core';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';

import type { HandPose } from '../platform/handPose.js';
import { HAND_JOINTS } from '../platform/handPose.js';
import { Avatar } from './Avatar.js';
import { HandRig, handQuaternion, reachQuaternion } from './HandRig.js';

const COLORS = { arm: 0xc98a52, hand: 0x8d5a30, pad: 0xf0d3ac };
const EYE = new THREE.Vector3(0, 1.5, 4);

beforeAll(() => registerAnimals(LAUNCH_ANIMALS));

/** Where a bone's far end is, in the hand's own frame. */
function tip(rig: HandRig, finger: number): THREE.Vector3 {
  rig.mesh.updateWorldMatrix(true, true);
  return rig.bones[3 + finger * 3]!.localToWorld(new THREE.Vector3(0, 0, 0.02));
}

describe('a drawn hand', () => {
  it('is one draw call, every vertex carried by one bone', () => {
    const rig = new HandRig(1, COLORS, false);
    expect(Array.isArray(rig.mesh.material)).toBe(false);
    expect(rig.mesh.geometry.groups.length).toBe(0);
    const weight = rig.mesh.geometry.getAttribute('skinWeight');
    for (let i = 0; i < weight.count; i++) expect(weight.getX(i)).toBe(1);
    rig.dispose();
  });

  it('closes into its palm, and points with one finger while the rest are shut', () => {
    const rig = new HandRig(1, COLORS, false);
    rig.curl([0, 0, 0, 0, 0]);
    const open = [1, 2, 3, 4].map((f) => tip(rig, f));
    for (const at of open) expect(at.z).toBeGreaterThan(0.1);
    rig.curl([1, 0, 1, 1, 1]);
    expect(tip(rig, 1).z).toBeCloseTo(open[0]!.z, 6);
    for (const f of [2, 3, 4]) {
      expect(tip(rig, f).z).toBeLessThan(0.06);
      expect(tip(rig, f).y, 'fingers close towards the palm, which is -Y').toBeLessThan(-0.01);
    }
    rig.dispose();
  });

  it('has its thumb on the inside: towards the other hand with both palms down', () => {
    // In the hand's frame +X is the character's left, so a right hand's thumb is on +X.
    const right = new HandRig(1, COLORS, false);
    const left = new HandRig(0, COLORS, false);
    expect(tip(right, 0).x).toBeGreaterThan(0.03);
    expect(tip(left, 0).x).toBeLessThan(-0.03);
    right.dispose();
    left.dispose();
  });

  it("lays each finger along the runtime's own joint", () => {
    // Joints as WebXR reports them: -Z along the bone. The hand points along +X in the world, and
    // the index finger alone is bent straight down at its first joint.
    const palm = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0));
    const down = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0));
    const pose: HandPose = {
      palm,
      joints: HAND_JOINTS.map((name) => (name.startsWith('index') ? down : palm)),
      jointed: true,
      curl: [0, 0, 0, 0, 0],
    };
    const hand = new THREE.Group();
    const rig = new HandRig(1, COLORS, false);
    hand.add(rig.mesh);
    handQuaternion(hand.quaternion, palm);
    rig.setJoints(pose);
    hand.updateWorldMatrix(true, true);
    const along = (bone: number) => new THREE.Vector3(0, 0, 1).transformDirection(rig.bones[bone]!.matrixWorld);
    for (const bone of [4, 5, 6]) expect(along(bone).y).toBeCloseTo(-1, 5);
    for (const bone of [7, 8, 9, 13]) expect(along(bone).x).toBeCloseTo(1, 5);
    rig.dispose();
  });

  it('is joined to its shoulder at any reach, near or past the arm', () => {
    const rig = new HandRig(1, COLORS, false);
    const hand = new THREE.Group();
    hand.add(rig.mesh);
    const arm = { shoulder: new THREE.Vector3(-0.17, 1.2, 0), elbowTowards: new THREE.Vector3(0, -1, 0) };
    for (const at of [[-0.1, 1.2, 0.2], [-0.2, 1.7, 0.4], [-0.9, 1.4, 0.8]]) {
      hand.position.fromArray(at);
      reachQuaternion(hand.quaternion, hand.position.clone().sub(arm.shoulder), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1));
      rig.poseArm(hand, arm);
      hand.updateWorldMatrix(true, true);
      const end = (bone: number, z: number) => rig.bones[bone]!.localToWorld(new THREE.Vector3(0, 0, z));
      expect(end(16, 0).distanceTo(arm.shoulder)).toBeLessThan(1e-6);
      expect(end(16, 1).distanceTo(end(17, 0)), 'the elbow is one point').toBeLessThan(1e-6);
      expect(end(17, 1).distanceTo(hand.localToWorld(new THREE.Vector3(0, 0, -0.055))), 'at the wrist').toBeLessThan(1e-6);
    }
    rig.dispose();
  });
});

const MODELS = new URL('../../public/models/', import.meta.url);
function load(url: string) {
  const bytes = readFileSync(new URL(url.replace('/models/', ''), MODELS));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new Promise<{ scene: THREE.Group; clips: THREE.AnimationClip[] }>((resolve, reject) =>
    new GLTFLoader().parse(buffer, '', (gltf) => resolve({ scene: gltf.scene, clips: gltf.animations }), reject),
  );
}

const standing = (hands: PlayerSnapshot['hands']) =>
  ({
    id: 'a', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, headY: 1.5,
    flags: SnapFlags.Grounded, voice: 0, role: 'runner', emoteId: 0, hands,
  }) as unknown as PlayerSnapshot;

describe('the shipped animals', () => {
  // The files themselves, their clips playing: a hand-built skeleton is what vouched for legs
  // that were on every animal in the game. three.js renames `thigh.L`, and every clip keys scale.
  it.each(LAUNCH_ANIMALS.map((a) => a.id))('%s has no legs, and no second pair of arms beside tracked hands', async (id) => {
    const avatar = new Avatar(id, false);
    avatar.setLegless(true);
    avatar.attachModel(await load(LAUNCH_ANIMALS.find((a) => a.id === id)!.model!.url));
    // The frog's forearms are moulded onto its belly: it has no arm bones to hide.
    const drawn = (...names: string[]) => {
      const bones = names.flatMap((n) => avatar.body.getObjectByName(n) ?? []);
      expect(bones.length, `${id}: ${names.join(', ')}`).toBe(id === 'frog' && names[0] === 'armL' ? 0 : 2);
      return bones.map((b) => b.scale.x);
    };
    const tick = (hands: PlayerSnapshot['hands']) => {
      for (let i = 0; i < 3; i++) avatar.update(standing(hands), 1 / 60, EYE);
    };
    tick(null);
    for (const s of drawn('thighL', 'thighR', 'backupperL', 'backupperR')) expect(s).toBeLessThan(0.01);
    for (const s of drawn('armL', 'armR', 'frontupperL', 'frontupperR')) expect(s).toBeCloseTo(1, 2);
    tick([{ x: 0.3, y: 1.3, z: 0.4 }, { x: -0.3, y: 1.3, z: 0.4 }]);
    for (const s of drawn('armL', 'armR', 'frontupperL', 'frontupperR')) expect(s).toBeLessThan(0.01);
    tick(null);
    for (const s of drawn('armL', 'armR', 'frontupperL', 'frontupperR')) expect(s).toBeCloseTo(1, 2);
    avatar.dispose();
  });
});

describe('the modelled paw', () => {
  const shape = async () => {
    const { scene } = await load('/models/paw.glb');
    return (scene.getObjectByProperty('type', 'Mesh') as THREE.Mesh).geometry;
  };
  /** Where every vertex is drawn, in the hand's own frame, and the bone that carries most of it. */
  const drawn = (rig: HandRig) => {
    rig.mesh.updateWorldMatrix(true, true);
    rig.mesh.skeleton.update();
    const { skinIndex, skinWeight } = rig.mesh.geometry.attributes;
    return Array.from({ length: skinIndex!.count }, (_, i) => {
      const most = [0, 1, 2, 3].reduce((a, b) => (skinWeight!.getComponent(i, b) > skinWeight!.getComponent(i, a) ? b : a), 0);
      return { at: rig.mesh.getVertexPosition(i, new THREE.Vector3()), bone: skinIndex!.getComponent(i, most) };
    });
  };

  it.each([0, 1] as const)('hand %i is one draw call, its skin on its own bones however they are bent', async (side) => {
    const rig = new HandRig(side, COLORS, false);
    rig.wearPaw(await shape());
    const geometry = rig.mesh.geometry;
    expect(Array.isArray(rig.mesh.material)).toBe(false);
    expect(geometry.index!.count / 3).toBeLessThan(1700);
    const weight = geometry.getAttribute('skinWeight');
    for (let i = 0; i < weight.count; i++) expect(weight.getX(i) + weight.getY(i) + weight.getZ(i) + weight.getW(i)).toBeCloseTo(1, 2);
    for (const curl of [[0, 0, 0, 0, 0], [1, 1, 1, 1, 1]] as const) {
      rig.curl([...curl]);
      for (const { at, bone } of drawn(rig)) {
        if (bone < 1 || bone > 15) continue;
        const local = rig.bones[bone]!.worldToLocal(at.clone());
        expect(Math.hypot(local.x, local.y), `bone ${bone}`).toBeLessThan(0.03);
      }
    }
    rig.dispose();
  });

  it('closes its claws into the palm, and its left is the mirror of its right', async () => {
    const right = new HandRig(1, COLORS, false);
    const left = new HandRig(0, COLORS, false);
    for (const rig of [right, left]) {
      rig.wearPaw(await shape());
      rig.curl([0, 0, 0, 0, 0]);
      const reach = () => Math.max(...drawn(rig).filter((v) => v.bone > 3 && v.bone < 16).map((v) => v.at.z));
      const open = reach();
      rig.curl([1, 1, 1, 1, 1]);
      expect(reach()).toBeLessThan(open - 0.05);
      // Faces look outwards on both, or one hand would be drawn inside out.
      const { position, normal } = rig.mesh.geometry.attributes;
      const index = rig.mesh.geometry.index!;
      const [a, b, c, n] = Array.from({ length: 4 }, () => new THREE.Vector3()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
      let out = 0;
      for (let i = 0; i < index.count; i += 3) {
        a.fromBufferAttribute(position!, index.getX(i));
        b.fromBufferAttribute(position!, index.getX(i + 1)).sub(a);
        c.fromBufferAttribute(position!, index.getX(i + 2)).sub(a);
        if (b.cross(c).dot(n.fromBufferAttribute(normal!, index.getX(i))) > 0) out++;
      }
      expect(out / (index.count / 3)).toBeGreaterThan(0.97);
    }
    const [r, l] = [drawn(right), drawn(left)];
    for (let i = 0; i < r.length; i += 7) expect(l[i]!.at.x).toBeCloseTo(-r[i]!.at.x, 4);
    right.dispose();
    left.dispose();
  });
});

it('starts each tracked arm at the shoulder on its own side of the shipped kangaroo', async () => {
  const avatar = new Avatar('kangaroo', false);
  avatar.attachModel(await load(LAUNCH_ANIMALS[0]!.model!.url));
  for (let i = 0; i < 3; i++) avatar.update(standing([{ x: 0.3, y: 1.0, z: 0.4 }, { x: -0.3, y: 1.0, z: 0.4 }]), 1 / 60, EYE);
  avatar.group.updateMatrixWorld(true);
  const [left, right] = (avatar as unknown as { rigs: HandRig[] }).rigs.map((rig) => rig.bones[16]!.getWorldPosition(new THREE.Vector3()).x);
  expect(left).toBeGreaterThan(0.02);
  expect(right).toBeLessThan(-0.02);
  avatar.dispose();
});
