import * as THREE from 'three';
import { SnapFlags, VINE_HOLD_HEIGHT, vineHolding } from '@kc/core';
import type { LevelDef, PlayerSnapshot, VineDef } from '@kc/core';

/** Links a rope is drawn in; it bends between them. */
export const VINE_LINKS = 10;
/** Ropes drawn beyond one a vine: a second holder is on a strand of their own, as the simulation has it. */
export const VINE_SPARE = 16;
/** A rope starts this far inside the bough it hangs from, which is drawn slimmer than it collides. */
const ROOT = 0.3;
/** How far in front of the chest a grab-button player's hands are drawn holding the rope. */
export const GRIP_FORWARD = 0.35;
/** A rope let go of loses this share of its swing a second… */
const SETTLE = 1.6;
/** …and never hangs quite still: sway in metres at its end, turns a second. */
const SWAY = 0.09;

/** Somebody on a vine: which, and where their hand is. */
export interface VineGrip {
  vine: number;
  x: number;
  y: number;
  z: number;
}

/**
 * The vine a drawn player is on, or null. Read off the snapshot, like everything drawn of a player:
 * climbing with a hand anchored is what being on a vine is on the wire (`player/vine.ts`). `last` is
 * the one they were on last frame, for telling apart two that both reach.
 */
export function vineGrip(vines: readonly VineDef[], snap: PlayerSnapshot, last = -1): VineGrip | null {
  const anchored = snap.flags & (SnapFlags.AnchoredLeft | SnapFlags.AnchoredRight);
  if (!anchored || !(snap.flags & SnapFlags.Climbing)) return null;
  let { x, z } = snap;
  let y = snap.y + VINE_HOLD_HEIGHT;
  const tracked = (snap.flags & SnapFlags.HandsTracked) !== 0;
  if (tracked) {
    const hand = snap.hands?.[anchored & SnapFlags.AnchoredLeft ? 0 : 1];
    if (!hand) return null;
    x += hand.x;
    y = snap.y + hand.y;
    z += hand.z;
  }
  const vine = vineHolding(vines, { x, y, z }, last);
  if (vine < 0) return null;
  // The simulation hangs a button player straight under their hands; the rope is drawn in front of
  // them, where it does not run through their head and their view.
  if (!tracked) {
    x += Math.sin(snap.yaw) * GRIP_FORWARD;
    z += Math.cos(snap.yaw) * GRIP_FORWARD;
  }
  return { vine, x, y, z };
}

const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _matrix = new THREE.Matrix4();
const DOWN = new THREE.Vector3(0, -1, 0);

/**
 * The map's vines, one instanced draw call for all of them: straight ropes with leaves, bent to the
 * hand of whoever is on one, swinging back to rest once let go. The bend is only drawn. In the
 * simulation a vine nobody holds hangs straight, which is where a hand finds it.
 */
export class VinesView {
  readonly mesh: THREE.InstancedMesh;
  private readonly vines: readonly VineDef[];
  /** How far each vine's drawn grip is from hanging straight, and how far down the rope it is. */
  private readonly bends: { x: number; z: number; rope: number }[];

  constructor(level: LevelDef) {
    this.vines = level.vines ?? [];
    this.bends = this.vines.map((v) => ({ x: 0, z: 0, rope: v.length }));
    const links = this.vines.length === 0 ? 0 : (this.vines.length + VINE_SPARE) * VINE_LINKS;
    this.mesh = new THREE.InstancedMesh(
      linkGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }),
      links,
    );
    this.mesh.name = 'vines';
    this.mesh.castShadow = true;
    this.mesh.count = 0;
    // The bounds three.js keeps are of the frame they were first asked for, and a rope swings out of them.
    this.mesh.frustumCulled = false;
  }

  update(grips: readonly VineGrip[], dt: number, time: number): void {
    let n = 0;
    const held = new Set<number>();
    for (const grip of grips) {
      const vine = this.vines[grip.vine];
      const bend = this.bends[grip.vine];
      if (!vine || !bend) continue;
      _mid.set(grip.x, grip.y, grip.z);
      const rope = Math.hypot(grip.x - vine.anchor.x, grip.y - vine.anchor.y, grip.z - vine.anchor.z);
      if (!held.has(grip.vine)) {
        held.add(grip.vine);
        bend.x = grip.x - vine.anchor.x;
        bend.z = grip.z - vine.anchor.z;
        bend.rope = Math.min(rope, vine.length);
      }
      n = this.rope(n, vine, rope);
    }
    const keep = Math.exp(-SETTLE * dt);
    this.vines.forEach((vine, i) => {
      if (held.has(i)) return;
      const bend = this.bends[i]!;
      bend.x *= keep;
      bend.z *= keep;
      const x = bend.x + Math.sin(time * 0.9 + i * 2.1) * SWAY;
      const z = bend.z + Math.cos(time * 0.7 + i * 1.3) * SWAY;
      // On the arc it was let go from, so it comes back down as it comes back in.
      const drop = Math.sqrt(Math.max(0.01, bend.rope * bend.rope - x * x - z * z));
      _mid.set(vine.anchor.x + x, vine.anchor.y - drop, vine.anchor.z + z);
      n = this.rope(n, vine, bend.rope);
    });
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** One rope: taut from its anchor to `_mid`, `taut` metres down it, and the rest hanging from there. */
  private rope(n: number, vine: VineDef, taut: number): number {
    if (n + VINE_LINKS > this.mesh.instanceMatrix.count) return n;
    const loose = Math.max(0, vine.length - taut);
    const total = taut + loose;
    this.along(0, vine, taut, total, _from);
    _from.y += ROOT;
    for (let k = 1; k <= VINE_LINKS; k++) {
      this.along(k / VINE_LINKS, vine, taut, total, _to);
      const length = _to.distanceTo(_from);
      _scale.set(1, length, 1);
      _turn.setFromUnitVectors(DOWN, _to.clone().sub(_from).normalize());
      this.mesh.setMatrixAt(n++, _matrix.compose(_from, _turn, _scale));
      _from.copy(_to);
    }
    return n;
  }

  private along(t: number, vine: VineDef, taut: number, total: number, out: THREE.Vector3): void {
    const d = t * total;
    out.set(vine.anchor.x, vine.anchor.y, vine.anchor.z).lerp(_mid, Math.min(1, d / Math.max(taut, 1e-6)));
    if (d > taut) out.y -= d - taut;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

/** One link, a metre of rope hanging from the origin with three leaves on it, scaled to length. */
function linkGeometry(): THREE.BufferGeometry {
  const stem = new THREE.CylinderGeometry(0.032, 0.032, 1, 5, 1, true).translate(0, -0.5, 0).toNonIndexed();
  const position = [...stem.getAttribute('position').array];
  const normal = [...stem.getAttribute('normal').array];
  const color: number[] = [];
  for (let i = 0; i < position.length / 3; i++) color.push(0.24, 0.2, 0.09);
  stem.dispose();
  for (let k = 0; k < 3; k++) {
    const a = k * 2.4;
    const [s, c] = [Math.sin(a), Math.cos(a)];
    const y = -0.2 - k * 0.3;
    // A pointed leaf, folded along its middle: two triangles from the stem out and down.
    const base = [s * 0.03, y, c * 0.03];
    const tip = [s * 0.24, y - 0.09, c * 0.24];
    const left = [s * 0.12 + c * 0.06, y + 0.02, c * 0.12 - s * 0.06];
    const right = [s * 0.12 - c * 0.06, y + 0.02, c * 0.12 + s * 0.06];
    position.push(...base, ...left, ...tip, ...base, ...tip, ...right);
    for (let i = 0; i < 6; i++) {
      normal.push(s * 0.35, 0.94, c * 0.35);
      color.push(0.1, 0.3, 0.07);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return geometry;
}
