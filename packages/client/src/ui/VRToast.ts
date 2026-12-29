import * as THREE from 'three';
import type { Renderer } from '../render/Renderer.js';
import { SIGN, SIGN_FONT, plate } from './signs.js';

const W = 640;
const H = 112;
/** How far off it hangs, and how far under the eyes. */
const AWAY = 1.5;
const UNDER = 0.3;
const POP = 0.14;
const FADE = 0.25;
/** It waits until the head has turned this far from it, then comes round, and stops when it is nearly there. */
const FOLLOW_AT = 0.45;
const FOLLOW_TO = 0.06;

/** What kind of news it is, by the colour of the sign it is on. */
export type ToastTone = 'good' | 'bad' | 'plain';
const PLATES: Record<ToastTone, { fill: string; text: string }> = {
  good: { fill: SIGN.green, text: SIGN.white },
  bad: { fill: SIGN.red, text: SIGN.white },
  plain: { fill: SIGN.yellow, text: SIGN.ink },
};

/** The way the sign hangs after `dt` with the head facing `head`: left behind by a glance, brought round by a turn. */
export function toastYaw(state: { yaw: number; following: boolean }, head: number, dt: number): number {
  const off = Math.atan2(Math.sin(head - state.yaw), Math.cos(head - state.yaw));
  if (Math.abs(off) > FOLLOW_AT) state.following = true;
  if (Math.abs(off) < FOLLOW_TO) state.following = false;
  if (state.following) state.yaw += off * (1 - Math.exp(-dt * 7));
  return state.yaw;
}

/** How big and how solid it is, `age` seconds into its `life`. */
export function toastLook(age: number, life: number): { scale: number; opacity: number } {
  const t = Math.min(1, age / POP);
  // Past its size and back to it, once: a sign swung into place.
  const scale = age >= POP ? 1 : 0.7 + 0.3 * t + 0.12 * Math.sin(t * Math.PI);
  return { scale, opacity: Math.max(0, Math.min(1, t * 2, (life - age) / FADE)) };
}

/**
 * A few words in front of a headset, for as long as a flat screen shows them.
 *
 * Everything the HUD announces was written on the page, which an immersive session does not show: being
 * caught was a buzz and a chime, and which way round it had gone was on the back of a wrist nobody was
 * looking at. It hangs in the room and not on the face, so it is never in the way of a glance.
 */
export class VRToast {
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly texture: THREE.CanvasTexture;
  private readonly material: THREE.MeshBasicMaterial;
  readonly mesh: THREE.Mesh;
  private readonly hang = { yaw: 0, following: false };
  private age = 0;
  private life = 0;
  /** What it says now, for `check:xrsim`; empty when it says nothing. */
  text = '';

  constructor(private readonly renderer: Renderer) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false, fog: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.7, (0.7 * H) / W), this.material);
    // Over the world, and under the dark of a blink (`Vignette`).
    this.mesh.renderOrder = 9000;
    this.mesh.visible = false;
    this.mesh.name = 'vr-toast';
    renderer.rig.add(this.mesh);
  }

  show(text: string, tone: ToastTone, ms: number): void {
    const camera = this.renderer.renderer.xr.getCamera();
    if (!this.mesh.visible) {
      this.hang.yaw = headYaw(camera);
      this.hang.following = false;
    }
    this.age = 0;
    this.life = ms / 1000;
    this.text = text;
    this.draw(text, PLATES[tone]);
    this.mesh.visible = true;
    this.update(0);
  }

  update(dt: number): void {
    if (!this.mesh.visible) return;
    this.age += dt;
    if (this.age >= this.life || !this.renderer.renderer.xr.isPresenting) {
      this.mesh.visible = false;
      this.text = '';
      return;
    }
    const camera = this.renderer.renderer.xr.getCamera();
    const yaw = toastYaw(this.hang, headYaw(camera), dt);
    this.mesh.position.set(camera.position.x - Math.sin(yaw) * AWAY, camera.position.y - UNDER, camera.position.z - Math.cos(yaw) * AWAY);
    this.mesh.rotation.y = yaw;
    const { scale, opacity } = toastLook(this.age, this.life);
    this.mesh.scale.setScalar(scale);
    this.material.opacity = opacity;
  }

  private draw(text: string, { fill, text: ink }: { fill: string; text: string }): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    let size = 54;
    const font = () => (ctx.font = `900 ${size}px ${SIGN_FONT}`);
    font();
    while (size > 22 && ctx.measureText(text).width > W - 60) {
      size -= 2;
      font();
    }
    const w = Math.min(W, ctx.measureText(text).width + 60);
    plate(ctx, (W - w) / 2, 0, w, H, fill, ink, 14);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, W / 2, H / 2 + 4, W - 40);
    this.texture.needsUpdate = true;
  }
}

function headYaw(camera: THREE.Camera): number {
  return _euler.setFromQuaternion(camera.quaternion, 'YXZ').y;
}
const _euler = new THREE.Euler();
