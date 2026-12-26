import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { HandPose } from '../platform/handPose.js';
import { resolveAssetUrl } from './AssetLibrary.js';
import { wearCoat } from './coat.js';
import type { Fur } from './hides.js';

/**
 * A hand with five jointed fingers and the arm behind it, as one skinned mesh.
 *
 * What a player saw of their own hands was a 9 cm ball: in a headset, in first person on a flat
 * screen, and on every VR player anyone else looked at. The fingers a Quest tracks were read to
 * decide whether the hand was closed and never drawn, and a ball floating in the air says nothing
 * about whose it is. This draws the hand the runtime reports, and joins it to a shoulder.
 *
 * One draw call an arm. The hand's own frame is the game's: +Z towards the fingers, +Y out of the
 * back of the hand, the palm at the origin — the same frame the glove cosmetics are modelled in.
 *
 * What is drawn is `paw.glb`, modelled and painted by `tools/blender/paw.py` round these same bones:
 * a kangaroo's forepaw, with leather pads, folds at the joints and long worn claws. Until it is here,
 * and if it never comes, it is a plain hand of capsules, each part carried by one bone.
 */

/** The arm, for `poseArm`: where it starts, in the same space as the hand group's position. */
export interface ArmPose {
  shoulder: THREE.Vector3;
  /** Which way the elbow bends: down and outwards for anything with arms. */
  elbowTowards: THREE.Vector3;
}

export interface HandColors {
  arm: number;
  hand: number;
  pad: number;
}

/** From the palm's origin back to the wrist, in metres. */
const WRIST_BACK = 0.055;
/** An arm at rest: upper and lower, each. It stretches for a reach longer than twice this. */
const ARM_BONE = 0.31;

/** Knuckle place across the palm (thumb side positive), segment lengths and radius, index to little. */
const FINGERS = [
  { x: 0.036, z: 0.045, lengths: [0.036, 0.026, 0.02], radius: 0.0135 },
  { x: 0.012, z: 0.049, lengths: [0.041, 0.029, 0.022], radius: 0.014 },
  { x: -0.012, z: 0.046, lengths: [0.038, 0.027, 0.021], radius: 0.0135 },
  { x: -0.035, z: 0.038, lengths: [0.03, 0.021, 0.018], radius: 0.0125 },
] as const;
const THUMB = { x: 0.034, y: -0.012, z: -0.018, lengths: [0.036, 0.031, 0.025], radius: 0.0155, splay: 0.75 } as const;

/** How far each joint of a closed finger bends, knuckle first, in radians. */
const FINGER_BEND = [1.35, 1.6, 0.95] as const;
/** A straight hand is not a flat one: the least a finger bends, as a share of a fist. */
const RELAXED = 0.06;

/** Bones: palm 0, thumb 1–3, index 4–6 … little 13–15, upper arm 16, forearm 17. */
const UPPER = 16;
const FORE = 17;

/** WebXR's joint frame (-Z along the bone) to the hand's (+Z along it): half a turn about Y. */
const XR_TO_HAND = new THREE.Quaternion(0, 1, 0, 0);

/** The forepaw's shape and its grey picture (`npm run assets:paw`). */
const PAW = '/models/paw.glb';
export const PAW_PICTURE = '/textures/kangaroo/paw.ktx2';
/** What is under the hair is the same on every kangaroo: dark skin, black pads, claws of dark horn. */
const SKIN = new THREE.Color(0x5e4a40);
const LEATHER = new THREE.Color(0x4a3c36);
const HORN = new THREE.Color(0x5a4c40);

let paw: Promise<THREE.BufferGeometry | null> | null = null;
/** The right hand, fetched once; null under Node and where the file is missing. */
export function loadPaw(): Promise<THREE.BufferGeometry | null> {
  paw ??=
    typeof document === 'undefined'
      ? Promise.resolve(null)
      : new GLTFLoader()
          .loadAsync(resolveAssetUrl(PAW))
          .then((gltf) => (gltf.scene.getObjectByProperty('type', 'Mesh') as THREE.Mesh).geometry)
          .catch((error: unknown) => {
            console.warn(`${PAW} did not load`, error);
            return null;
          });
  return paw;
}

const mirrored = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
/** The same paw for the other side of the body. */
function mirror(right: THREE.BufferGeometry): THREE.BufferGeometry {
  let left = mirrored.get(right);
  if (left) return left;
  left = right.clone();
  for (const name of ['position', 'normal']) {
    const a = left.getAttribute(name);
    for (let i = 0; i < a.count; i++) a.setX(i, -a.getX(i));
  }
  const index = left.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const b = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, b);
  }
  mirrored.set(right, left);
  return left;
}

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

const Q = new THREE.Quaternion();
const Q2 = new THREE.Quaternion();
const WRIST = new THREE.Vector3();
const ELBOW = new THREE.Vector3();
const POLE = new THREE.Vector3();
const DIR = new THREE.Vector3();
const M = new THREE.Matrix4();
const AX = new THREE.Vector3();
const AY = new THREE.Vector3();

export class HandRig {
  readonly mesh: THREE.SkinnedMesh;
  readonly bones: THREE.Bone[] = [];
  private material: THREE.MeshStandardMaterial;
  private disposed = false;
  /** +1 where the thumb is on the hand's +X side (the right hand), -1 for the left. */
  private readonly thumbSide: 1 | -1;

  constructor(index: 0 | 1, private readonly colors: HandColors, castShadow: boolean, private readonly coat?: Pick<Fur, 'glow' | 'metal'>) {
    this.thumbSide = index === 1 ? 1 : -1;
    const side = this.thumbSide;
    const parts: THREE.BufferGeometry[] = [];
    const arm = new THREE.Color(colors.arm);
    const hand = new THREE.Color(colors.hand);
    const pad = new THREE.Color(colors.pad);
    const nail = hand.clone().multiplyScalar(0.45);

    for (let i = 0; i <= FORE; i++) this.bones.push(new THREE.Bone());
    const palm = this.bones[0]!;

    // The palm: a flattened ball, a heel towards the wrist, and a pad under it.
    part(parts, new THREE.SphereGeometry(1, 12, 8).scale(0.05, 0.024, 0.056), 0, hand);
    part(parts, new THREE.SphereGeometry(1, 10, 6).scale(0.036, 0.022, 0.03).translate(0, 0, -0.036), 0, hand);
    part(parts, new THREE.SphereGeometry(1, 10, 6).scale(0.034, 0.012, 0.034).translate(0, -0.016, 0.004), 0, pad);

    const chain = (first: number, x: number, y: number, z: number, lengths: readonly number[], radius: number): void => {
      lengths.forEach((length, k) => {
        const bone = this.bones[first + k]!;
        if (k === 0) {
          bone.position.set(x, y, z);
          palm.add(bone);
        } else {
          bone.position.set(0, 0, lengths[k - 1]!);
          this.bones[first + k - 1]!.add(bone);
        }
        const r = radius * (1 - 0.08 * k);
        part(parts, new THREE.CapsuleGeometry(r, length, 2, 7).rotateX(Math.PI / 2).translate(0, 0, length / 2), first + k, hand);
        // The soft underside of the last two joints, and a nail on the last.
        if (k > 0) {
          part(parts, new THREE.SphereGeometry(1, 7, 5).scale(r * 0.7, r * 0.5, length * 0.42).translate(0, -r * 0.68, length * 0.55), first + k, pad);
        }
        if (k === 2) {
          part(parts, new THREE.SphereGeometry(1, 7, 5).scale(r * 0.68, r * 0.4, r * 0.95).translate(0, r * 0.72, length * 0.95), first + k, nail);
        }
      });
    };
    chain(1, side * THUMB.x, THUMB.y, THUMB.z, THUMB.lengths, THUMB.radius);
    FINGERS.forEach((f, i) => chain(4 + i * 3, side * f.x, 0, f.z, f.lengths, f.radius));

    // Unit-length arm bones along +Z, stretched to fit by `poseArm`. Bulging a little, as arms do.
    part(parts, limb(0.047, 0.056, 0.045), UPPER, arm);
    part(parts, limb(0.045, 0.047, 0.03), FORE, arm);
    palm.add(this.bones[UPPER]!, this.bones[FORE]!);

    const geometry = mergeGeometries(parts)!;
    for (const p of parts) p.dispose();
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
    wearCoat(this.material, 'fur', { limb: true, glow: coat?.glow, metal: coat?.metal ?? 0 });
    this.mesh = new THREE.SkinnedMesh(geometry, this.material);
    this.mesh.castShadow = castShadow;
    // Its bounds are the bind pose's, a hand at the origin; the bones carry it a metre away.
    this.mesh.frustumCulled = false;
    this.mesh.add(palm);
    // Every part is modelled in its own bone's frame, so the inverse bind matrices are identities.
    this.mesh.bind(new THREE.Skeleton(this.bones, this.bones.map(() => new THREE.Matrix4())), new THREE.Matrix4());
    this.curl([0.3, 0.25, 0.3, 0.35, 0.4]);
    void loadPaw().then((shape) => {
      if (shape && !this.disposed) this.wearPaw(shape);
    });
  }

  /** Draw the modelled paw (`paw.glb`, a right hand) in place of the capsules. */
  wearPaw(right: THREE.BufferGeometry): void {
    const shape = this.thumbSide === 1 ? right : mirror(right);
    const made = shape.getAttribute('color');
    const at = shape.getAttribute('position');
    const count = at.count;
    const color = new Float32Array(count * 3);
    const hide = new Float32Array(count * 3);
    const [arm, hand] = [new THREE.Color(this.colors.arm), new THREE.Color(this.colors.hand)];
    // Forearms are paler than the flank, and the hands the darkest thing on it, whatever it wears.
    arm.lerp(new THREE.Color(this.colors.pad), 0.3);
    hand.multiplyScalar(0.5).lerp(SKIN, 0.3);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const [bare, pad, horn] = [made.getX(i), made.getY(i), made.getZ(i)];
      c.copy(arm).lerp(hand, THREE.MathUtils.smoothstep(at.getZ(i), -0.2, 0.03));
      c.lerp(SKIN, bare * 0.75).lerp(LEATHER, pad).lerp(HORN, horn).toArray(color, i * 3);
      hide.set([0, Math.max(pad * 0.55, horn), 0], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) geometry.setAttribute(name, shape.getAttribute(name));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setAttribute('aHide', new THREE.BufferAttribute(hide, 3));
    geometry.setIndex(shape.getIndex());
    const material = new THREE.MeshStandardMaterial({ vertexColors: true });
    wearCoat(material, 'fur', { limb: true, hide: true, pelt: PAW_PICTURE, glow: this.coat?.glow, metal: this.coat?.metal ?? 0 });
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.geometry = geometry;
    this.mesh.material = this.material = material;
    // It is modelled whole and straight, so each bone takes away where it stood then.
    const inverses = this.mesh.skeleton.boneInverses;
    const stood = new THREE.Matrix4();
    const along = new THREE.Vector3();
    const chain = (first: number, x: number, y: number, z: number, lengths: readonly number[], splay: number): void => {
      along.set(0, 0, 0);
      lengths.forEach((length, k) => {
        inverses[first + k]!.makeRotationY(splay).setPosition(x + along.x, y, z + along.z).invert();
        along.x += Math.sin(splay) * length;
        along.z += Math.cos(splay) * length;
      });
    };
    const side = this.thumbSide;
    chain(1, side * THUMB.x, THUMB.y, THUMB.z, THUMB.lengths, side * THUMB.splay);
    FINGERS.forEach((f, i) => chain(4 + i * 3, side * f.x, 0, f.z, f.lengths, 0));
    [UPPER, FORE].forEach((bone, i) => inverses[bone]!.copy(stood.makeScale(1, 1, ARM_BONE).setPosition(0, 0, -WRIST_BACK - ARM_BONE * (2 - i))).invert());
  }

  /** Bend the fingers, thumb first: 0 straight, 1 in a fist. */
  curl(amounts: readonly number[]): void {
    for (let f = 0; f < 5; f++) {
      const amount = RELAXED + (1 - RELAXED) * Math.min(1, Math.max(0, amounts[f] ?? 0));
      for (let k = 0; k < 3; k++) {
        const bone = this.bones[1 + f * 3 + k]!;
        if (f > 0) {
          bone.quaternion.setFromAxisAngle(X, FINGER_BEND[k]! * amount);
        } else if (k === 0) {
          // The thumb folds across the palm and under the fingers, not down with them.
          bone.quaternion
            .setFromAxisAngle(Y, this.thumbSide * (THUMB.splay - 0.75 * amount))
            .multiply(Q.setFromAxisAngle(X, 0.75 * amount));
        } else {
          bone.quaternion.setFromAxisAngle(Y, -this.thumbSide * 0.8 * amount);
        }
      }
    }
  }

  /** Lay the fingers as the runtime tracks them. The bone lengths stay the animal's. */
  setJoints(pose: HandPose): void {
    for (let f = 0; f < 5; f++) {
      for (let k = 0; k < 3; k++) {
        const i = f * 3 + k;
        // In the hand's frame both ends are turned by the same half turn: (p·T)⁻¹·(c·T).
        const parent = k === 0 ? pose.palm : pose.joints[i - 1]!;
        this.bones[1 + i]!.quaternion
          .copy(parent)
          .multiply(XR_TO_HAND)
          .invert()
          .multiply(Q.copy(pose.joints[i]!).multiply(XR_TO_HAND));
      }
    }
  }

  /** Join the hand to a shoulder: two bones, bent at the elbow. `hand` is the group this rig is in. */
  poseArm(hand: THREE.Object3D, arm: ArmPose): void {
    WRIST.set(0, 0, -WRIST_BACK).applyQuaternion(hand.quaternion).add(hand.position);
    DIR.subVectors(WRIST, arm.shoulder);
    const reach = Math.max(1e-3, DIR.length());
    DIR.divideScalar(reach);
    const bone = Math.max(ARM_BONE, reach / 2);
    POLE.copy(arm.elbowTowards).addScaledVector(DIR, -arm.elbowTowards.dot(DIR));
    if (POLE.lengthSq() < 1e-6) POLE.set(0, 0, 1);
    ELBOW.lerpVectors(arm.shoulder, WRIST, 0.5).addScaledVector(
      POLE.normalize(),
      Math.sqrt(Math.max(0, bone * bone - (reach * reach) / 4)),
    );
    // Into the hand's own frame, which is the frame the bones hang in.
    Q2.copy(hand.quaternion).invert();
    this.stretch(UPPER, arm.shoulder, ELBOW, hand.position, Q2, bone);
    this.stretch(FORE, ELBOW, WRIST, hand.position, Q2, bone);
  }

  private stretch(i: number, from: THREE.Vector3, to: THREE.Vector3, origin: THREE.Vector3, toHand: THREE.Quaternion, length: number): void {
    const bone = this.bones[i]!;
    bone.position.subVectors(from, origin).applyQuaternion(toHand);
    DIR.subVectors(to, from).applyQuaternion(toHand).normalize();
    bone.quaternion.setFromUnitVectors(Z, DIR);
    bone.scale.set(1, 1, length);
  }

  dispose(): void {
    this.disposed = true;
    this.mesh.geometry.dispose();
    this.mesh.skeleton.dispose();
    this.material.dispose();
  }
}

/** A hand's orientation from WebXR's joint convention to the hand group's. */
export function handQuaternion(out: THREE.Quaternion, xr: THREE.Quaternion): THREE.Quaternion {
  return out.copy(xr).multiply(XR_TO_HAND);
}

/**
 * A believable orientation for a hand nobody reports one for: a remote player's, whose hands cross
 * the wire as positions, and the hands the simulation places for a player without a headset.
 *
 * The fingers carry on along the arm and the palm turns down and inwards, as a hanging or reaching
 * hand's does. `outwards` is the hand's own side of the body.
 */
export function reachQuaternion(out: THREE.Quaternion, along: THREE.Vector3, outwards: THREE.Vector3, facing: THREE.Vector3): THREE.Quaternion {
  DIR.copy(along).normalize();
  AY.copy(Y).addScaledVector(outwards, 0.35).addScaledVector(facing, -0.35);
  AY.addScaledVector(DIR, -AY.dot(DIR));
  if (AY.lengthSq() < 1e-6) AY.copy(outwards);
  AX.crossVectors(AY.normalize(), DIR);
  return out.setFromRotationMatrix(M.makeBasis(AX, AY, DIR));
}

/** Colour a piece, weight it to one bone and queue it for merging. */
function part(into: THREE.BufferGeometry[], geometry: THREE.BufferGeometry, bone: number, color: THREE.Color): void {
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  const indices = new Uint16Array(count * 4);
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    color.toArray(colors, i * 3);
    indices[i * 4] = bone;
    weights[i * 4] = 1;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(indices, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
  geometry.deleteAttribute('uv');
  into.push(geometry);
}

/** A unit-length limb along +Z with a round section: its radius at the start, the middle, the end. */
function limb(from: number, middle: number, to: number): THREE.BufferGeometry {
  const profile = [
    new THREE.Vector2(0.001, -0.06),
    new THREE.Vector2(from * 0.8, -0.03),
    new THREE.Vector2(from, 0.04),
    new THREE.Vector2(middle, 0.35),
    new THREE.Vector2((middle + to) / 2, 0.7),
    new THREE.Vector2(to, 0.98),
    new THREE.Vector2(0.001, 1.04),
  ];
  return new THREE.LatheGeometry(profile, 9).rotateX(Math.PI / 2);
}
