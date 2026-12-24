import * as THREE from 'three';
import type { Renderer } from '../render/Renderer.js';

export interface VrButton {
  id: string;
  label: string;
  /** Optional right-aligned value, e.g. a price or the current setting. */
  value?: string;
  disabled?: boolean;
  /** A CSS colour to fill it with. */
  swatch?: string;
}

export interface VrMenuOptions {
  renderer: Renderer;
  onSelect(id: string): void;
  /** Against the full-size panel that stands across the room. A panel on a hand is a third of it. */
  scale?: number;
}

const POINT = new THREE.Vector3();
const WIDTH = 1.05;
const HEIGHT = 1.35;
const CANVAS_W = 512;
const CANVAS_H = 660;
const BUTTON_H = 68;
const BUTTON_TOP = 132;
/** Below this a row is too small to hit reliably with a controller ray at arm's length. */
const MIN_BUTTON_H = 42;
/** A panel is not put nearer the eyes than this, m. */
const NEAREST = 0.45;
export const MAX_BUTTONS = Math.floor((CANVAS_H - BUTTON_TOP - 16) / MIN_BUTTON_H);

/** Sets the type at this size, or smaller where the words would run off the panel. */
function fitText(ctx: CanvasRenderingContext2D, text: string, width: number, size: number, weight: string): void {
  ctx.font = `${weight}${size}px system-ui, sans-serif`;
  const wide = ctx.measureText(text).width;
  if (wide > width) ctx.font = `${weight}${Math.floor((size * width) / wide)}px system-ui, sans-serif`;
}

/**
 * World-space VR menu.
 *
 * DOM has no meaning inside an immersive session, so the VR UI is a textured quad the player
 * points at with a controller — the interaction model every headset user already knows. The menu
 * is parented to the rig, so it follows the player without ever being *attached to their face*.
 */
export class VRMenu {
  readonly group = new THREE.Group();
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private texture: THREE.CanvasTexture;
  private mesh: THREE.Mesh;
  private pointers: THREE.Line[] = [];
  private controllers: THREE.Group[] = [];
  private raycaster = new THREE.Raycaster();
  private buttons: VrButton[] = [];
  private title = '';
  private subtitle = '';
  private columns = 1;
  /** Beside the panel, a picture of what is on it. */
  private readonly picture: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private pictured = '';
  private hovered = -1;
  /** Rows shrink to fit a long list — a tuning page needs more entries than a main menu. */
  private rowHeight = BUTTON_H;
  private options: VrMenuOptions;
  private visible = false;
  /** How far in front of the panel each hand's finger was last frame: through it is a press. */
  private touching = [Infinity, Infinity];

  constructor(options: VrMenuOptions) {
    this.options = options;
    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WIDTH, HEIGHT),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true }),
    );
    if (options.scale) this.mesh.scale.setScalar(options.scale);
    else this.mesh.position.set(0, 1.35, -1.25);
    this.group.add(this.mesh);
    this.picture = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshBasicMaterial());
    this.picture.visible = false;
    // Turned in a little, so it is faced and not looked along.
    this.picture.position.set(-0.86, 1.42, -1.08);
    this.picture.rotation.y = 0.55;
    this.group.add(this.picture);
    this.group.visible = false;
    options.renderer.rig.add(this.group);

    const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -3)]);
    for (let i = 0; i < 2; i++) {
      const controller = options.renderer.renderer.xr.getController(i);
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.7 }));
      line.visible = false;
      controller.add(line);
      controller.addEventListener('selectstart', () => this.click());
      this.controllers.push(controller);
      this.pointers.push(line);
    }
  }

  /** `columns` side by side, for a keyboard; one, for a list. */
  setContent(title: string, subtitle: string, buttons: VrButton[], columns = 1): void {
    this.columns = columns;
    this.title = title;
    this.subtitle = subtitle;
    this.buttons = buttons.slice(0, MAX_BUTTONS * columns);
    const available = CANVAS_H - BUTTON_TOP - 16;
    this.rowHeight = Math.min(BUTTON_H, Math.max(MIN_BUTTON_H, Math.floor(available / Math.max(1, Math.ceil(this.buttons.length / columns)))));
    this.draw();
  }

  /** Put a picture beside the panel, or take it away. One that does not come leaves nothing there. */
  setPicture(url: string): void {
    if (url === this.pictured) return;
    this.pictured = url;
    this.picture.visible = false;
    if (!url) return;
    new THREE.TextureLoader().load(url, (texture) => {
      if (this.pictured !== url) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      this.picture.material.map?.dispose();
      this.picture.material.map = texture;
      this.picture.material.needsUpdate = true;
      this.picture.visible = true;
    });
  }

  show(): void {
    this.visible = true;
    this.group.visible = true;
    for (const pointer of this.pointers) pointer.visible = true;
  }

  /** Show it over a hand (`at`, in the world), turned to a face (`eye`). It stays in the room, not on the hand. */
  showAt(at: THREE.Vector3, eye: THREE.Vector3): void {
    const { rig } = this.options.renderer;
    rig.updateMatrixWorld();
    const face = rig.worldToLocal(eye.clone());
    this.group.position.copy(rig.worldToLocal(at.clone()));
    // Its lowest row clear of the hand, and the whole of it no nearer the eyes than they can focus.
    this.group.position.y += (this.used / CANVAS_H - 0.5) * HEIGHT * (this.options.scale ?? 1) + 0.06;
    const away = this.group.position.clone().sub(face);
    if (away.length() < NEAREST) this.group.position.copy(face).add(away.setLength(NEAREST));
    this.group.lookAt(eye);
    this.touching.fill(Infinity);
    this.show();
  }

  hide(): void {
    this.visible = false;
    this.group.visible = false;
    for (const pointer of this.pointers) pointer.visible = false;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** The row a controller is pointing at, or null. Read by `check:xrsim` to aim the trigger. */
  get hoveredId(): string | null {
    return this.visible ? (this.buttons[this.hovered]?.id ?? null) : null;
  }

  /** Called every XR frame: updates hover from whichever controller is pointing at the panel. */
  update(): void {
    if (!this.visible) return;
    let hovered = -1;
    for (const controller of this.controllers) {
      this.raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
      this.raycaster.ray.direction.set(0, 0, -1).transformDirection(controller.matrixWorld);
      const hit = this.raycaster.intersectObject(this.mesh, false)[0];
      if (!hit?.uv) continue;
      hovered = this.buttonAt(hit.uv.x, hit.uv.y) ?? hovered;
    }
    let pressed = false;
    if (this.options.scale) {
      this.controllers.forEach((controller, i) => {
        // The fingertip itself where there is one, or the end of the controller.
        const tip = (this.options.renderer.renderer.xr.getHand(i).joints as Record<string, THREE.Object3D | undefined>)['index-finger-tip'];
        const at = this.mesh.worldToLocal((tip ?? controller).getWorldPosition(POINT));
        const was = this.touching[i]!;
        const front = Math.abs(at.x) < WIDTH / 2 && Math.abs(at.y) < HEIGHT / 2 ? at.z : Infinity;
        this.touching[i] = front;
        if (Math.abs(front) > 0.3) return;
        hovered = this.buttonAt(at.x / WIDTH + 0.5, at.y / HEIGHT + 0.5) ?? hovered;
        pressed ||= was > 0 && was !== Infinity && front <= 0;
      });
    }
    if (hovered !== this.hovered) {
      this.hovered = hovered;
      this.draw();
    }
    if (pressed) this.click();
  }

  /** The button at a place on the panel, from its bottom left corner (0, 0) to its top right (1, 1). */
  private buttonAt(u: number, v: number): number | null {
    const row = Math.floor(((1 - v) * CANVAS_H - BUTTON_TOP) / this.rowHeight);
    const column = Math.floor(((u * CANVAS_W - 24) / (CANVAS_W - 48)) * this.columns);
    if (row < 0 || column < 0 || column >= this.columns) return null;
    const index = row * this.columns + column;
    return index < this.buttons.length ? index : null;
  }

  private click(): void {
    if (!this.visible || this.hovered < 0) return;
    const button = this.buttons[this.hovered];
    if (!button || button.disabled) return;
    this.options.onSelect(button.id);
  }

  /** How much of the canvas a small panel fills, px: it is no longer than what is on it. */
  private get used(): number {
    if (!this.options.scale) return CANVAS_H;
    return Math.min(CANVAS_H, BUTTON_TOP + Math.ceil(this.buttons.length / this.columns) * this.rowHeight + 16);
  }

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = 'rgba(10, 22, 14, 0.94)';
    roundRect(ctx, 0, 0, CANVAS_W, this.used, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.stroke();

    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 44px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(this.title, 32, 34);

    ctx.fillStyle = 'rgba(242,247,240,0.7)';
    ctx.font = '22px system-ui, sans-serif';
    fitText(ctx, this.subtitle, CANVAS_W - 64, 22, '');
    ctx.fillText(this.subtitle, 32, 88);

    this.buttons.forEach((button, index) => {
      const wide = (CANVAS_W - 48) / this.columns;
      const x = 24 + (index % this.columns) * wide;
      const y = BUTTON_TOP + Math.floor(index / this.columns) * this.rowHeight;
      const active = index === this.hovered && !button.disabled;
      ctx.fillStyle = button.disabled
        ? 'rgba(255,255,255,0.06)'
        : active
          ? 'rgba(76,175,80,0.85)'
          : 'rgba(255,255,255,0.12)';
      roundRect(ctx, x, y, wide - (this.columns > 1 ? 6 : 0), this.rowHeight - 8, 14);
      ctx.fill();
      if (button.swatch) {
        ctx.fillStyle = button.swatch;
        roundRect(ctx, x + 6, y + 6, wide - 18, this.rowHeight - 20, 10);
        ctx.fill();
      }

      ctx.fillStyle = button.disabled ? 'rgba(242,247,240,0.45)' : '#f2f7f0';
      const fontSize = this.rowHeight >= 60 ? 26 : 21;
      const textY = y + Math.round((this.rowHeight - 8 - fontSize) / 2);
      ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
      if (this.columns > 1) {
        ctx.textAlign = 'center';
        ctx.fillText(button.label, x + (wide - 6) / 2, textY);
        ctx.textAlign = 'left';
      } else {
        const beside = button.value ? ctx.measureText(button.value).width + 24 : 0;
        fitText(ctx, button.label, CANVAS_W - 96 - beside, fontSize, '600 ');
        ctx.fillText(button.label, 48, textY);
        ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
      }

      if (button.value) {
        ctx.textAlign = 'right';
        ctx.fillStyle = 'rgba(242,247,240,0.75)';
        ctx.fillText(button.value, CANVAS_W - 48, textY);
        ctx.textAlign = 'left';
      }
    });

    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.geometry.dispose();
    this.group.removeFromParent();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
