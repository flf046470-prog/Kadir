import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { CrateReveal, RARITY_COLOUR } from '../render/CrateReveal.js';
import type { CrateBeat, CrateRevealOptions } from '../render/CrateReveal.js';
import { drawWords } from './crateWords.js';
import { el } from './dom.js';

/** A dark room for a crate to be opened in: a floor that fades into nothing, one warm lamp, one cool rim. */
export function stageScene(renderer: THREE.WebGLRenderer): { scene: THREE.Scene; camera: THREE.PerspectiveCamera; dispose(): void } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0f0c);
  scene.fog = new THREE.Fog(0x0a0f0c, 3.4, 7.5);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, 0.05);
  room.dispose();
  pmrem.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.32;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 48), new THREE.MeshStandardMaterial({ color: 0x2b241c, roughness: 0.62 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const key = new THREE.SpotLight(0xffe2ba, 27, 12, 0.62, 0.7, 1.8);
  key.position.set(-1.9, 3.6, 2.7);
  key.target.position.set(0, 0.6, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0008;
  key.shadow.normalBias = 0.02;
  const rim = new THREE.SpotLight(0x8fc3ff, 26, 12, 0.7, 0.8, 1.8);
  rim.position.set(2.2, 2.8, -2.4);
  rim.target.position.set(0, 0.8, 0);
  scene.add(floor, key, key.target, rim, rim.target);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 30);
  lookAtCrate(camera, 0);
  return {
    scene,
    camera,
    dispose: () => {
      floor.geometry.dispose();
      floor.material.dispose();
      key.dispose();
      rim.dispose();
      environment.dispose();
    },
  };
}

/** From the crate standing there to the thing that came out of it. */
export function lookAtCrate(camera: THREE.PerspectiveCamera, opened: number): void {
  camera.position.set(0, 1.25 + opened * 0.3, 3.3 + opened * 1.05);
  camera.lookAt(0, 0.7 + opened * 0.55, 0);
}

/** The opening on a flat screen: its own canvas and its own loop, and nothing left of either afterwards. */
export class CrateStage {
  readonly element: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly stage: ReturnType<typeof stageScene>;
  private readonly reveal: CrateReveal;
  private readonly words: HTMLElement;
  private frame = 0;
  private last = 0;

  constructor(options: Omit<CrateRevealOptions, 'onBeat'> & { onBeat(beat: CrateBeat): void }) {
    const canvas = el('canvas', { class: 'kc-crate-canvas' });
    const { title, line } = drawWords(options.draw);
    const colour = `#${RARITY_COLOUR[options.draw.rarity].toString(16).padStart(6, '0')}`;
    this.words = el('div', { class: 'kc-crate-words kc-hidden' }, el('h2', { style: { color: colour } }, title), el('p', {}, line));
    this.words.setAttribute('role', 'status');
    this.element = el('div', { class: 'kc-crate-stage' }, canvas, this.words);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.stage = stageScene(this.renderer);
    this.reveal = new CrateReveal({
      ...options,
      onBeat: (beat) => {
        if (beat === 'shown') this.words.classList.remove('kc-hidden');
        options.onBeat(beat);
      },
    });
    this.stage.scene.add(this.reveal.group);
    canvas.addEventListener('click', () => this.reveal.skip());
    this.frame = requestAnimationFrame(this.step);
  }

  get finished(): boolean {
    return this.reveal.finished;
  }

  skip(): void {
    this.reveal.skip();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.reveal.dispose();
    this.stage.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.element.remove();
  }

  private readonly step = (now: number): void => {
    this.frame = requestAnimationFrame(this.step);
    // A slow frame is shown slow rather than skipped: the beats are what the sounds hang on.
    const dt = this.last === 0 ? 0 : Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const { clientWidth: width, clientHeight: height } = this.element;
    if (width > 0 && height > 0) {
      const ratio = Math.min(2, devicePixelRatio);
      const canvas = this.renderer.domElement;
      if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
        this.renderer.setPixelRatio(ratio);
        this.renderer.setSize(width, height, false);
        this.stage.camera.aspect = width / height;
        // On a tall phone the crate still has to fit across.
        this.stage.camera.fov = width < height ? 52 : 36;
        this.stage.camera.updateProjectionMatrix();
      }
    }
    this.reveal.update(dt);
    lookAtCrate(this.stage.camera, this.reveal.opened);
    // The prize moves up out of the way of its own name.
    this.stage.camera.setViewOffset(width, height, 0, height * 0.06 * this.reveal.opened, width, height);
    this.renderer.render(this.stage.scene, this.stage.camera);
  };
}
