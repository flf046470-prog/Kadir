import * as THREE from 'three';

import { ShopRoom, loadShop } from '../render/ShopRoom.js';
import type { ShopRoomOptions } from '../render/ShopRoom.js';
import { stageScene } from './CrateStage.js';
import { el } from './dom.js';

const RADIANS_PER_PIXEL = 0.009;

/** From across the floor, near enough on a tall phone that the kangaroo and not the ceiling fills it. */
export function lookAtShop(camera: THREE.PerspectiveCamera, width: number, height: number, stoodBack = false): void {
  const wide = width / height;
  camera.aspect = wide;
  camera.fov = wide < 1 ? 48 : 36;
  camera.position.set(0.3, 1.4, wide < 1 ? 3.1 : 3.0);
  camera.lookAt(0, 1.08, 0);
  if (stoodBack) {
    camera.fov += 10;
    camera.lookAt(0, 1.22, 0);
  }
  camera.updateProjectionMatrix();
}

/** The shop on a flat screen: its own canvas and loop above the cards. Drag it, or use the arrow keys, to turn the kangaroo. */
export class ShopStage {
  readonly element: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private stage: ReturnType<typeof stageScene> | null = null;
  private room: ShopRoom | null = null;
  private wanted: [Record<string, string>, boolean] = [{}, false];
  private frame = 0;
  private last = 0;
  private stoodBack = false;
  private gone = false;

  constructor(options: Omit<ShopRoomOptions, 'set'>) {
    const canvas = el('canvas', { class: 'kc-shop-canvas' });
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Your kangaroo in the shop, wearing what you picked. Left and right turn it.');
    this.element = el('div', { class: 'kc-shop-stage' }, canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.toneMapping = THREE.AgXToneMapping;
    canvas.addEventListener('pointerdown', (e) => canvas.setPointerCapture(e.pointerId));
    canvas.addEventListener('pointermove', (e) => {
      if (canvas.hasPointerCapture(e.pointerId)) this.room?.turn(e.movementX * RADIANS_PER_PIXEL);
    });
    canvas.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') this.room?.turn(e.key === 'ArrowLeft' ? -0.4 : 0.4);
    });
    void loadShop().then((set) => {
      if (this.gone) return;
      this.stage = stageScene(this.renderer, set);
      this.stage.scene.environmentIntensity = 0.9;
      this.room = new ShopRoom({ ...options, set });
      this.room.wear(...this.wanted);
      this.stage.scene.add(this.room.group);
      this.frame = requestAnimationFrame(this.step);
    });
  }

  wear(cosmetics: Record<string, string>, behind: boolean): void {
    this.wanted = [cosmetics, behind];
    this.room?.wear(cosmetics, behind);
  }

  dispose(): void {
    this.gone = true;
    cancelAnimationFrame(this.frame);
    this.room?.dispose();
    this.stage?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.element.remove();
  }

  private readonly step = (now: number): void => {
    this.frame = requestAnimationFrame(this.step);
    const { stage, room } = this;
    if (!stage || !room) return;
    const dt = this.last === 0 ? 0 : Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const { clientWidth: width, clientHeight: height } = this.element;
    if (width === 0 || height === 0) return;
    const ratio = Math.min(2, devicePixelRatio);
    const canvas = this.renderer.domElement;
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio) || room.wide !== this.stoodBack) {
      this.stoodBack = room.wide;
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(width, height, false);
      lookAtShop(stage.camera, width, height, room.wide);
    }
    room.update(dt);
    this.renderer.render(stage.scene, stage.camera);
  };
}
