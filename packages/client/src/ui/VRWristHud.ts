import * as THREE from 'three';
import type { Renderer } from '../render/Renderer.js';
import { SIGN, SIGN_FONT, plate } from './signs.js';
import type { HudModel } from './hudModel.js';
import { wristLines } from './wristPanel.js';
import type { WristLine } from './wristPanel.js';

const CANVAS_W = 320;
const CANVAS_H = 360;
const LINE_H = 30;
const SHARP = 2;
const COLOURS: Record<WristLine['tone'], string> = {
  title: SIGN.yellow,
  normal: SIGN.white,
  dim: '#b5b2a8',
  warn: '#ff8d73',
  selected: SIGN.yellow,
};

/**
 * The match HUD for a headset: DOM has no meaning in an immersive session, so the same
 * `HudModel` the flat screen draws is shown on a small panel strapped to the left controller.
 */
export class VRWristHud {
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D | null;
  private texture: THREE.CanvasTexture;
  private mesh: THREE.Mesh;
  private lastKey = '';

  constructor(renderer: Renderer) {
    this.canvas.width = CANVAS_W * SHARP;
    this.canvas.height = CANVAS_H * SHARP;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.18),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true }),
    );
    // Lies on the back of the wrist, tilted up toward the player's eyes.
    this.mesh.position.set(0, 0.04, 0.06);
    this.mesh.rotation.x = -Math.PI / 2.4;
    this.mesh.visible = false;

    for (let i = 0; i < 2; i++) {
      const controller = renderer.renderer.xr.getController(i);
      controller.addEventListener('connected', (event) => {
        const handedness = (event as unknown as { data?: { handedness?: string } }).data?.handedness;
        if (handedness === 'left') controller.add(this.mesh);
      });
      controller.addEventListener('disconnected', () => {
        if (this.mesh.parent === controller) controller.remove(this.mesh);
      });
    }
  }

  /** Whether it is shown and strapped to a hand, for `check:xrsim`. */
  get state(): { visible: boolean; attached: boolean } {
    return { visible: this.mesh.visible, attached: this.mesh.parent !== null };
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  /** Redraws only when the text changed: a canvas upload every XR frame is wasted bandwidth. */
  update(model: HudModel): void {
    const lines = wristLines(model);
    const key = lines.map((l) => `${l.tone}:${l.text}`).join('\n');
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.draw(lines);
  }

  private draw(lines: WristLine[]): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(SHARP, 0, 0, SHARP, 0, 0);
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    plate(ctx, 0, 0, CANVAS_W, CANVAS_H, SIGN.asphalt, null, 12);
    ctx.textBaseline = 'top';
    lines.slice(0, Math.floor((CANVAS_H - 16) / LINE_H)).forEach((line, i) => {
      ctx.fillStyle = COLOURS[line.tone];
      ctx.font = `${line.tone === 'title' ? '900 25px' : '700 20px'} ${SIGN_FONT}`;
      ctx.fillText(line.text, 14, 14 + i * LINE_H, CANVAS_W - 24);
    });
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.geometry.dispose();
    this.mesh.removeFromParent();
  }
}
