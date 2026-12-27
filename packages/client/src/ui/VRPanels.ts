import * as THREE from 'three';
import type { Renderer } from '../render/Renderer.js';
import { PANEL_ORDER } from '../render/order.js';
import { SIGN, SIGN_FONT, loadSignFont, plate } from './signs.js';
import type { SignKind } from './signs.js';

export interface VrButton {
  id: string;
  label: string;
  /** Optional right-aligned value, e.g. a price or the current setting. */
  value?: string;
  disabled?: boolean;
  /** What it is written on; green, for somewhere to go, where nothing is said. */
  sign?: SignKind;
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
/** Where a panel's middle is over the floor of the room, m, if the ground is no higher than leaves it clear of. */
const STANDS = 1.35;
const CLEAR = 0.05;
const CANVAS_W = 512;
const CANVAS_H = 660;
/** Drawn at this many pixels to one of the numbers here: at one to one, words 1.25 m away were soft in a headset. */
const SHARP = 2;
const BUTTON_H = 68;
const BUTTON_TOP = 132;
const BODY_H = 270;
/** Below this a row is too small to hit reliably with a controller ray at arm's length. */
const MIN_BUTTON_H = 42;
/** A panel is not put nearer the eyes than this, m. */
const NEAREST = 0.45;
export const MAX_BUTTONS = Math.floor((CANVAS_H - BUTTON_TOP - 16) / MIN_BUTTON_H);

/**
 * How high in the room a panel's middle is, with the ground `ground` metres up it. The ground is brought
 * up to the player's arms, and a panel hung at one height had its lowest rows under the grass: at the end
 * of a round there was no way to the menu, and on the cage's steps none to another round.
 */
export function panelHeight(ground: number): number {
  return Math.max(STANDS, ground + HEIGHT / 2 + CLEAR);
}

const PLATES: Record<SignKind, { fill: string; text: string }> = {
  warn: { fill: SIGN.yellow, text: SIGN.ink },
  go: { fill: SIGN.green, text: SIGN.white },
  stop: { fill: SIGN.red, text: SIGN.white },
  visit: { fill: SIGN.brown, text: SIGN.white },
  rule: { fill: SIGN.white, text: SIGN.ink },
};
const OFF = { fill: SIGN.slab, text: '#a19e95' };

/** Sets the type at this size, or smaller where the words would run off the panel. */
function fitText(ctx: CanvasRenderingContext2D, text: string, width: number, size: number, weight: string): void {
  ctx.font = `${weight}${size}px ${SIGN_FONT}`;
  const wide = ctx.measureText(text).width;
  if (wide > width) ctx.font = `${weight}${Math.floor((size * width) / wide)}px ${SIGN_FONT}`;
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
  /** A few sentences over the rows, and where the rows start under them. */
  private body = '';
  private top = BUTTON_TOP;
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
    this.canvas.width = CANVAS_W * SHARP;
    this.canvas.height = CANVAS_H * SHARP;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    // A canvas does not wait for a font, so what was drawn before it came is drawn again.
    void loadSignFont().then(() => this.draw());

    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WIDTH, HEIGHT),
      // Over whatever is in the way of it: a kangaroo that stopped in front of the results hid them, and so
      // did a slope. It is drawn after the world whatever the depth, and leaves its own for the hands.
      new THREE.MeshBasicMaterial({ map: this.texture, alphaTest: 0.5, depthFunc: THREE.AlwaysDepth }),
    );
    this.mesh.renderOrder = PANEL_ORDER;
    if (options.scale) this.mesh.scale.setScalar(options.scale);
    else this.mesh.position.set(0, STANDS, -1.25);
    this.group.add(this.mesh);
    this.picture = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshBasicMaterial({ depthFunc: THREE.AlwaysDepth }));
    this.picture.renderOrder = PANEL_ORDER;
    this.picture.visible = false;
    // Turned in a little, so it is faced and not looked along.
    this.picture.position.set(-0.86, STANDS + 0.07, -1.08);
    this.picture.rotation.y = 0.55;
    this.group.add(this.picture);
    this.group.visible = false;
    options.renderer.rig.add(this.group);

    const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -3)]);
    for (let i = 0; i < 2; i++) {
      const controller = options.renderer.renderer.xr.getController(i);
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0xf5b800, transparent: true, opacity: 0.7 }));
      line.visible = false;
      controller.add(line);
      controller.addEventListener('selectstart', () => this.click());
      this.controllers.push(controller);
      this.pointers.push(line);
    }
  }

  /** `columns` side by side, for a keyboard; one, for a list. */
  setContent(title: string, subtitle: string, buttons: VrButton[], columns = 1, body = ''): void {
    this.body = body;
    this.top = BUTTON_TOP + (body ? BODY_H : 0);
    this.columns = columns;
    this.title = title;
    this.subtitle = subtitle;
    this.buttons = buttons.slice(0, MAX_BUTTONS * columns);
    const available = CANVAS_H - this.top - 16;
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
    if (!this.options.scale) {
      this.mesh.position.y = panelHeight(this.options.renderer.groundInRoom);
      this.picture.position.y = this.mesh.position.y + 0.07;
    }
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
    const row = Math.floor(((1 - v) * CANVAS_H - this.top) / this.rowHeight);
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
    return Math.min(CANVAS_H, this.top + Math.ceil(this.buttons.length / this.columns) * this.rowHeight + 16);
  }

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.setTransform(SHARP, 0, 0, SHARP, 0, 0);
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    plate(ctx, 0, 0, CANVAS_W, this.used, SIGN.asphalt, SIGN.line, 18, 6);

    ctx.fillStyle = SIGN.white;
    ctx.textBaseline = 'alphabetic';
    const branded = this.drawDiamond(ctx);
    fitText(ctx, this.title, CANVAS_W - 60 - (branded ? 92 : 0), 46, '900 ');
    ctx.fillText(this.title, 30, 68);
    fitText(ctx, this.subtitle, CANVAS_W - 60 - (branded ? 92 : 0), 21, '600 ');
    ctx.fillText(this.subtitle, 30, 98);
    // The line down the middle of the road.
    ctx.fillStyle = SIGN.yellow;
    for (let x = 30; x < CANVAS_W - 60; x += 62) ctx.fillRect(x, 113, 36, 5);

    if (this.body) {
      ctx.fillStyle = SIGN.white;
      ctx.font = `700 33px ${SIGN_FONT}`;
      let line = '';
      let y = BUTTON_TOP + 42;
      for (const word of this.body.split(' ')) {
        if (line && ctx.measureText(`${line} ${word}`).width > CANVAS_W - 60) {
          ctx.fillText(line, 30, y);
          y += 41;
          line = word;
        } else line = line ? `${line} ${word}` : word;
      }
      ctx.fillText(line, 30, y);
    }

    this.buttons.forEach((button, index) => {
      const wide = (CANVAS_W - 48) / this.columns;
      const x = 24 + (index % this.columns) * wide;
      const y = this.top + Math.floor(index / this.columns) * this.rowHeight;
      const w = wide - (this.columns > 1 ? 6 : 0);
      const h = this.rowHeight - 8;
      const active = index === this.hovered && !button.disabled;
      const face = button.disabled ? OFF : PLATES[button.sign ?? (button.id === 'back' ? 'rule' : 'go')];
      // Pointed at, a sign lights up as they do in headlights.
      const { fill, text } = active ? { fill: button.sign === 'warn' ? '#ffe07a' : SIGN.yellow, text: SIGN.ink } : face;
      plate(ctx, x, y, w, h, button.swatch ?? fill, button.disabled ? null : button.swatch && !active ? null : text, 8, 4);

      ctx.fillStyle = text;
      const fontSize = this.rowHeight >= 60 ? 27 : 22;
      const textY = y + h / 2 + fontSize * 0.33;
      ctx.font = `800 ${fontSize}px ${SIGN_FONT}`;
      if (this.columns > 1) {
        ctx.textAlign = 'center';
        ctx.fillText(button.label, x + w / 2, textY);
        ctx.textAlign = 'left';
      } else {
        const beside = button.value ? ctx.measureText(button.value).width + 24 : 0;
        fitText(ctx, button.label, CANVAS_W - 96 - beside, fontSize, '800 ');
        ctx.fillText(button.label, 46, textY);
        ctx.font = `800 ${fontSize}px ${SIGN_FONT}`;
      }

      if (button.value) {
        ctx.textAlign = 'right';
        ctx.fillText(button.value, CANVAS_W - 46, textY);
        ctx.textAlign = 'left';
      }
    });

    this.texture.needsUpdate = true;
  }

  /** The kangaroo sign, in the corner of a panel that is not on a hand. False until its picture is here. */
  private drawDiamond(ctx: CanvasRenderingContext2D): boolean {
    if (this.options.scale) return false;
    const roo = silhouette(() => this.draw());
    if (!roo) return false;
    ctx.save();
    ctx.translate(CANVAS_W - 72, 68);
    ctx.save();
    ctx.rotate(Math.PI / 4);
    plate(ctx, -36, -36, 72, 72, SIGN.yellow, SIGN.ink, 8, 5);
    ctx.restore();
    ctx.drawImage(roo, -25, -28, 50, 56);
    ctx.restore();
    return true;
  }

  dispose(): void {
    this.texture.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.geometry.dispose();
    this.group.removeFromParent();
  }
}

let roo: HTMLCanvasElement | null = null;
let waiting: (() => void)[] | null = null;

/** Our own kangaroo in black, for the sign; `later` is called once it has arrived. */
function silhouette(later: () => void): HTMLCanvasElement | null {
  if (roo || typeof Image === 'undefined') return roo;
  if (waiting) {
    waiting.push(later);
    return null;
  }
  waiting = [later];
  const picture = new Image();
  picture.onload = () => {
    roo = document.createElement('canvas');
    [roo.width, roo.height] = [picture.width, picture.height];
    const ctx = roo.getContext('2d');
    if (ctx) {
      ctx.drawImage(picture, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = SIGN.ink;
      ctx.fillRect(0, 0, roo.width, roo.height);
    }
    for (const redraw of waiting ?? []) redraw();
    waiting = [];
  };
  picture.src = '/icons/hop.webp';
  return null;
}
