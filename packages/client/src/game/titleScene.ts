import { SnapFlags, createPlayerState, makeRaycastResult, snapshotPlayer } from '@kc/core';
import type { LevelDef, PhysicsWorld, PlayerSnapshot } from '@kc/core';
import * as THREE from 'three';
import { Avatar } from '../render/Avatar.js';
import { TITLE_FOV, titleCamera, titleShot } from './titleCamera.js';
import type { TitleShot } from './titleCamera.js';

const GROUND = makeRaycastResult();

/**
 * What is behind the first screen: the player's kangaroo in what they wear, standing where the map
 * looks best. Nobody is in the world yet at that point, so it is a body of its own and not the player's.
 */
export class TitleScene {
  private avatar: Avatar | null = null;
  private readonly snapshot: PlayerSnapshot = snapshotPlayer(createPlayerState({ id: 'title', animalId: 'kangaroo' }));
  private shot: TitleShot | null = null;
  private level: LevelDef | null = null;
  private wearing: Record<string, string> | null = null;
  /** Where its feet are. */
  readonly at = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly shadows: boolean,
    private readonly upgrade: (avatar: Avatar) => void,
  ) {}

  get showing(): boolean {
    return this.avatar !== null;
  }

  show(level: LevelDef, world: PhysicsWorld, cosmetics: Record<string, string>, sun: { x: number; z: number }): void {
    if (this.level !== level) {
      this.level = level;
      let most = -Infinity;
      for (const { position } of level.spawns) {
        const shot = titleShot(world, { x: position.x, y: position.y + 0.9, z: position.z }, sun);
        if (shot.score <= most) continue;
        most = shot.score;
        this.shot = shot;
        // On the ground, and not where somebody arrives, which is a hand's breadth over it.
        world.raycast(GROUND, { x: position.x, y: position.y + 0.5, z: position.z }, { x: 0, y: -1, z: 0 }, 3);
        this.at.set(position.x, GROUND.hit ? GROUND.point.y : position.y, position.z);
      }
    }
    if (!this.avatar) {
      this.avatar = new Avatar('kangaroo', this.shadows);
      this.avatar.setName('', '#ffffff', false);
      this.scene.add(this.avatar.group);
      this.wearing = null;
      this.upgrade(this.avatar);
    }
    if (this.wearing !== cosmetics) {
      this.wearing = cosmetics;
      this.avatar.setCosmetics(cosmetics);
    }
  }

  update(dt: number, camera: THREE.PerspectiveCamera, fur: (at: THREE.Vector3, eye: THREE.Vector3) => number): void {
    if (!this.avatar || !this.shot) return;
    const { eye, look } = titleCamera(this.shot, this.at, camera.aspect < 1);
    camera.position.set(...eye);
    camera.lookAt(...look);
    camera.fov = TITLE_FOV;
    camera.updateProjectionMatrix();
    const s = this.snapshot;
    [s.x, s.y, s.z, s.yaw] = [this.at.x, this.at.y, this.at.z, this.shot.facing];
    s.flags = SnapFlags.Grounded | SnapFlags.Alive;
    this.avatar.update(s, dt, camera.position);
    this.avatar.setFur(fur(this.at, camera.position));
  }

  hide(): void {
    this.avatar?.dispose();
    this.avatar = null;
  }
}
