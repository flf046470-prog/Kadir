import * as THREE from 'three';

import { BESIDE, CrateReveal, RARITY_COLOUR } from '../render/CrateReveal.js';
import type { CrateBeat, CrateRevealOptions } from '../render/CrateReveal.js';
import { loadTreasure } from '../render/treasure.js';
import type { Treasure } from '../render/treasure.js';
import { drawWords } from './crateWords.js';
import { el } from './dom.js';

/** The scene a chest is opened in: black but for what the hut brings, and what shiny things reflect there. */
export function stageScene(renderer: THREE.WebGLRenderer, treasure: Pick<Treasure, 'probe'> | null): { scene: THREE.Scene; camera: THREE.PerspectiveCamera; dispose(): void } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050403);
  let environment: THREE.WebGLRenderTarget | null = null;
  const fill = new THREE.HemisphereLight(0xffd9b0, 0x2a2018, treasure ? 0 : 1.2);
  if (treasure) {
    const filter = new THREE.PMREMGenerator(renderer);
    environment = filter.fromEquirectangular(treasure.probe);
    filter.dispose();
    scene.environment = environment.texture;
    scene.environmentIntensity = 2.6;
  } else scene.add(fill);
  return {
    scene,
    camera: new THREE.PerspectiveCamera(36, 1, 0.05, 30),
    dispose: () => {
      environment?.dispose();
      fill.dispose();
    },
  };
}

/** Near the chest while it is shut, nearer with every knock; then to what came out: into the chest, or up to whoever is wearing it. */
export function lookAtCrate(camera: THREE.PerspectiveCamera, reveal: { opened: number; worn: boolean; suspense: number }, width: number, height: number): void {
  const tall = width < height;
  const { opened, worn, suspense } = reveal;
  FROM.set((tall ? -0.1 : -0.46) + suspense * 0.14, 0.92 - suspense * 0.1, (tall ? 3.3 : 2.35) - suspense * 0.35);
  AT.set(tall ? 0 : -0.19, 0.36, 0);
  // On a tall phone the two of them do not fit side by side: it looks past the chest at the kangaroo.
  if (worn) TO.set(tall ? 0.45 : 0.22, 1.16, tall ? 3.3 : 3.4).lerp(FROM, 1 - opened);
  else TO.set(0.1, tall ? 1.75 : 1.28, tall ? 2.2 : 1.45).lerp(FROM, 1 - opened);
  if (worn) AIM.set(BESIDE.x * (tall ? 0.8 : 0.5), tall ? 0.92 : 0.98, 0.05).lerp(AT, 1 - opened);
  else AIM.set(0, 0.36, 0.06).lerp(AT, 1 - opened);
  camera.position.copy(TO);
  camera.lookAt(AIM);
  // The prize moves up out of the way of its own name.
  camera.setViewOffset(width, height, 0, height * 0.07 * opened, width, height);
}
const FROM = new THREE.Vector3();
const AT = new THREE.Vector3();
const TO = new THREE.Vector3();
const AIM = new THREE.Vector3();

/** The opening on a flat screen: its own canvas and its own loop, and nothing left of either afterwards. */
export class CrateStage {
  readonly element: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private stage: ReturnType<typeof stageScene> | null = null;
  private reveal: CrateReveal | null = null;
  private readonly words: HTMLElement;
  private frame = 0;
  private last = 0;
  private gone = false;
  private hurried = false;

  constructor(options: Omit<CrateRevealOptions, 'onBeat' | 'treasure'> & { onBeat(beat: CrateBeat): void }) {
    const canvas = el('canvas', { class: 'kc-crate-canvas' });
    const { title, line } = drawWords(options.draw);
    const colour = `#${RARITY_COLOUR[options.draw.rarity].toString(16).padStart(6, '0')}`;
    this.words = el('div', { class: 'kc-crate-words kc-hidden' }, el('h2', { style: { color: colour } }, title), el('p', {}, line));
    this.words.setAttribute('role', 'status');
    this.element = el('div', { class: 'kc-crate-stage' }, canvas, this.words);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.shadowMap.enabled = true;
    canvas.addEventListener('click', () => this.skip());
    void loadTreasure(options.detail ?? 'lite').then((treasure) => {
      if (this.gone) return;
      this.stage = stageScene(this.renderer, treasure);
      this.reveal = new CrateReveal({
        ...options,
        treasure,
        shadows: options.detail === 'full',
        onBeat: (beat) => {
          if (beat === 'shown') this.words.classList.remove('kc-hidden');
          options.onBeat(beat);
        },
      });
      this.stage.scene.add(this.reveal.group);
      if (this.hurried) this.reveal.skip();
      this.frame = requestAnimationFrame(this.step);
    });
  }

  get finished(): boolean {
    return this.reveal?.finished ?? false;
  }

  skip(): void {
    this.hurried = true;
    this.reveal?.skip();
  }

  dispose(): void {
    this.gone = true;
    cancelAnimationFrame(this.frame);
    this.reveal?.dispose();
    this.stage?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.element.remove();
  }

  private readonly step = (now: number): void => {
    this.frame = requestAnimationFrame(this.step);
    const { stage, reveal } = this;
    if (!stage || !reveal) return;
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
        stage.camera.aspect = width / height;
        // On a tall phone the chest still has to fit across.
        stage.camera.fov = width < height ? 58 : 36;
        stage.camera.updateProjectionMatrix();
      }
    }
    reveal.update(dt);
    lookAtCrate(stage.camera, reveal, width, height);
    this.renderer.render(stage.scene, stage.camera);
  };
}
