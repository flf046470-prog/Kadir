import * as THREE from 'three';
import { SnapFlags, createPlayerState, snapshotPlayer } from '@kc/core';
import type { EntitySnapshot, PlayerSnapshot } from '@kc/core';
import { Avatar } from './Avatar.js';

/** How much bigger than the kangaroo it is built on. */
const YOWIE_SCALE = 1.45;
/** The simulation's point over its feet (`YOWIE_MIDDLE` in the mode). */
const MIDDLE = 0.6;

/**
 * Night Haul's yowie: an old-man black kangaroo half as big again, on its legs, in the bunyip's weed.
 * The simulation says where it is; the way it faces and how it moves come from that.
 */
export class YowieView {
  readonly group = new THREE.Group();
  private avatar: Avatar | null = null;
  private readonly snapshot: PlayerSnapshot = snapshotPlayer(createPlayerState({ id: 'yowie', animalId: 'kangaroo' }));
  private last: THREE.Vector3 | null = null;
  private readonly here = new THREE.Vector3();
  private yaw = 0;
  private speed = 0;

  /** `upgrade` fetches the sculpt, as it does for a player. */
  constructor(private readonly shadows: boolean, private readonly upgrade: (avatar: Avatar) => void) {
    this.group.scale.setScalar(YOWIE_SCALE);
  }

  /** Whether it is about, and where its feet are: for its shadow and its footfalls. */
  get at(): { position: THREE.Vector3; speed: number } | null {
    return this.group.visible && this.avatar ? { position: this.here, speed: this.speed } : null;
  }

  /** Its tread since the last call. */
  takeFootfalls(): number {
    return this.group.visible ? (this.avatar?.takeFootfalls() ?? 0) : 0;
  }

  setFur(layers: number): void {
    this.avatar?.setFur(layers);
  }

  update(entities: readonly EntitySnapshot[], dt: number, eye: THREE.Vector3): void {
    const it = entities.find((e) => e.kind === 'body' && e.gadgetId === 'yowie' && e.y > -60);
    this.group.visible = it !== undefined;
    if (!it) {
      this.last = null;
      return;
    }
    if (!this.avatar) {
      this.avatar = new Avatar('kangaroo', this.shadows);
      this.avatar.setTeamCoat('black');
      this.avatar.setName('', '#ffffff', false);
      this.group.add(this.avatar.group);
      this.upgrade(this.avatar);
    }
    this.here.set(it.x, it.y - MIDDLE, it.z);
    const step = Math.min(0.1, Math.max(dt, 1e-3));
    if (this.last) {
      const dx = this.here.x - this.last.x;
      const dz = this.here.z - this.last.z;
      const moved = Math.hypot(dx, dz);
      if (moved < 1.5) {
        this.speed += (moved / step - this.speed) * Math.min(1, step * 8);
        if (moved > 0.002) {
          const want = Math.atan2(dx, dz);
          this.yaw += Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw)) * Math.min(1, step * 6);
        }
      }
    }
    this.last = (this.last ?? new THREE.Vector3()).copy(this.here);
    const s = this.snapshot;
    // Placed by the group, which is what is scaled: a bigger animal takes a longer stride, so the
    // clip is told the speed as its own size would have it.
    this.group.position.copy(this.here);
    s.yaw = this.yaw;
    s.vx = (Math.sin(this.yaw) * this.speed) / YOWIE_SCALE;
    s.vz = (Math.cos(this.yaw) * this.speed) / YOWIE_SCALE;
    s.flags = SnapFlags.Grounded | SnapFlags.Alive;
    this.avatar.update(s, dt, eye);
    this.avatar.setBunyip(true);
  }

  dispose(): void {
    this.avatar?.dispose();
    this.avatar = null;
    this.group.removeFromParent();
  }
}
