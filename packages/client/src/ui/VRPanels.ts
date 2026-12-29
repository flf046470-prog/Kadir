import * as THREE from 'three';
import type { Renderer } from '../render/Renderer.js';
import { PANEL_ORDER } from '../render/order.js';
import { loadScan } from '../render/scan.js';
import type { PickerContent } from './modeCards.js';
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
  /** A picture off the sheet of cards (`tile`, or -1 for none), and a sentence under it. */
  card?: { tile: number; line: string };
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface VrMenuOptions {
  renderer: Renderer;
  onSelect(id: string): void;
  /** Against the full-size panel that stands across the room. A panel on a hand is a third of it. */
  scale?: number;
  /** Broad enough for three cards side by side. */
  wide?: boolean;
  /** To this side of the panel in the middle, narrower, and turned to be faced. */
  side?: 'left' | 'right';
}

const POINT = new THREE.Vector3();
const WIDTH = 1.05;
const HEIGHT = 1.35;
/** Where a panel's middle is over the floor of the room, m, if the ground is no higher than leaves it clear of. */
const STANDS = 1.35;
const CLEAR = 0.05;
/** How far off the panel in the middle stands, m: nearer, the eyes work to hold it; farther, small words are lost. */
const AWAY = 1.3;
/** A side panel's breadth, m, and its turn. Its inner edge is just clear of the middle panel's outer one. */
const SIDE = { width: 0.7, turn: (35 * Math.PI) / 180 };
/** A panel's middle is this far under the eyes, m, and within these heights over the floor. */
const UNDER_EYES = 0.22;
const HANG = { low: 0.8, high: 1.75 };
/** With no panel up for this long, ms, the next one is hung afresh; from one panel to another the height stays. */
const AFRESH = 1500;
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
/** The sheet of card pictures: what `scripts/pack-cards.mjs` lays out. */
export const CARD_SHEET = { url: '/textures/cards.ktx2', across: 5, down: 4 };
const CARD_PICTURE_H = 120;
/** Two presses nearer together than this are one, ms: a trigger bounces, and a press opens a panel under the same ray. */
export const PRESS_GAP = 300;
let pressedAt = -Infinity;
export const MAX_BUTTONS = Math.floor((CANVAS_H - BUTTON_TOP - 16) / MIN_BUTTON_H);

/**
 * How high in the room a panel's middle is, with the ground `ground` metres up it. The ground is brought
 * up to the player's arms, and a panel hung at one height had its lowest rows under the grass: at the end
 * of a round there was no way to the menu, and on the cage's steps none to another round.
 */
export function panelHeight(ground: number, hung = STANDS, height = HEIGHT): number {
  return Math.max(hung, ground + height / 2 + CLEAR);
}

/** Where a panel is hung for eyes this high over the floor: standing, or sitting on a sofa. */
export function hungFor(eye: number): number {
  return Math.min(HANG.high, Math.max(HANG.low, eye - UNDER_EYES));
}

/** Where a side panel's middle is from under the eyes, and which way it is turned. */
export function sidePlace(side: 'left' | 'right'): { x: number; z: number; turn: number } {
  const way = side === 'left' ? -1 : 1;
  const [across, back] = [Math.cos(SIDE.turn) * SIDE.width / 2, Math.sin(SIDE.turn) * SIDE.width / 2];
  return { x: way * (WIDTH / 2 + 0.03 + across), z: back - AWAY, turn: -way * SIDE.turn };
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

/** Words broken into lines no longer than this, in the type that is set. */
function wrap(ctx: CanvasRenderingContext2D, words: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of words.split(' ')) {
    if (line && ctx.measureText(`${line} ${word}`).width > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

/**
 * World-space VR menu.
 *
 * DOM has no meaning inside an immersive session, so the VR UI is a textured quad the player
 * points at with a controller — the interaction model every headset user already knows. The menu
 * is parented to the rig, so it follows the player without ever being *attached to their face*.
 */
export class VRMenu {
  /** Told which hand pressed, whatever panel it was on: that hand is given a knock, and the press a sound. */
  static onPress: ((hand: number) => void) | null = null;
  /** How high the panels hang, and when one was last up. Taken from the eyes once, so none bobs with the head. */
  private static hung = STANDS;
  private static unhung = true;
  private static upAt = -Infinity;
  /** Panels that come and go with this one. */
  readonly beside: VRMenu[] = [];
  /** Its size on the canvas and in the room. */
  private readonly across: number;
  private readonly width: number;
  private readonly height: number;
  /** Where each button is, px, gaps and all. */
  private rects: Rect[] = [];
  /** The pictures on its cards: all of them off one squeezed texture, in one draw. */
  private pictures: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null;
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
  /** What each hand is pointing at. */
  private hovered = [-1, -1];
  /** Rows shrink to fit a long list — a tuning page needs more entries than a main menu. */
  private rowHeight = BUTTON_H;
  private options: VrMenuOptions;
  private visible = false;
  /** How far in front of the panel each hand's finger was last frame: through it is a press. */
  private touching = [Infinity, Infinity];

  constructor(options: VrMenuOptions) {
    this.options = options;
    this.canvas = document.createElement('canvas');
    this.across = options.wide ? 700 : CANVAS_W;
    this.width = options.wide ? 1.25 : options.side ? SIDE.width : WIDTH;
    this.height = options.wide || options.side ? (this.width * CANVAS_H) / this.across : HEIGHT;
    // No bigger than this until it is shown: there are seventeen of these, 7 MB each on the graphics chip and again off it.
    this.canvas.width = this.canvas.height = 1;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    // A canvas does not wait for a font, so what was drawn before it came is drawn again.
    void loadSignFont().then(() => this.draw());

    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(this.width, this.height),
      // Over whatever is in the way of it: a kangaroo that stopped in front of the results hid them, and so
      // did a slope. It is drawn after the world whatever the depth, and leaves its own for the hands.
      new THREE.MeshBasicMaterial({ map: this.texture, alphaTest: 0.5, depthFunc: THREE.AlwaysDepth }),
    );
    this.mesh.renderOrder = PANEL_ORDER;
    if (options.scale) this.mesh.scale.setScalar(options.scale);
    else if (options.side) {
      const { x, z, turn } = sidePlace(options.side);
      this.mesh.position.set(x, STANDS, z);
      this.mesh.rotation.y = turn;
    } else this.mesh.position.set(0, STANDS, -AWAY);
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
      controller.addEventListener('selectstart', () => this.click(i));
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
    const wide = (this.across - 48) / columns;
    this.rects = this.buttons.map((_, i) => ({ x: 24 + (i % columns) * wide, y: this.top + Math.floor(i / columns) * this.rowHeight, w: wide, h: this.rowHeight }));
    if (this.pictures) this.pictures.visible = false;
    this.draw();
  }

  /** Cards to choose from, with a row of signs over them and one under. */
  setCards({ title, subtitle, maps, cards, foot }: PickerContent): void {
    Object.assign(this, { title, subtitle, body: '', columns: 1, top: 126 });
    this.buttons = [...maps, ...cards, ...foot];
    const row = (list: readonly VrButton[], y: number, h: number, columns: number): Rect[] => {
      const w = (this.across - 40) / columns;
      return list.map((_, i) => ({ x: 20 + (i % columns) * w, y: y + Math.floor(i / columns) * h, w, h }));
    };
    const pictured = row(cards, 178, 214, 3);
    this.rects = [...row(maps, 126, 50, maps.length), ...pictured, ...row(foot, 608, 48, foot.length)];
    this.layPictures(cards, pictured);
    this.draw();
  }

  private layPictures(cards: readonly VrButton[], rects: readonly Rect[]): void {
    if (!this.pictures) {
      const pictures = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ depthFunc: THREE.AlwaysDepth }));
      pictures.renderOrder = PANEL_ORDER + 0.5;
      pictures.position.z = 0.002;
      this.pictures = pictures;
      this.mesh.add(pictures);
      void loadScan(CARD_SHEET.url, 'color', { repeat: false }).then((sheet) => {
        if (!sheet) return;
        pictures.material.map = sheet;
        pictures.material.needsUpdate = true;
        pictures.visible = this.buttons.some((b) => b.card);
      });
    }
    const [at, uv, index]: [number[], number[], number[]] = [[], [], []];
    const { across, down } = CARD_SHEET;
    cards.forEach(({ card }, i) => {
      if (!card || card.tile < 0) return;
      const { x, y, w } = rects[i]!;
      const [left, right] = [x + 10, x + w - 10].map((px) => (px / this.across - 0.5) * this.width) as [number, number];
      const [top, bottom] = [y + 10, y + 10 + CARD_PICTURE_H].map((py) => (0.5 - py / CANVAS_H) * this.height) as [number, number];
      const n = at.length / 3;
      at.push(left, top, 0, right, top, 0, left, bottom, 0, right, bottom, 0);
      // A squeezed texture is not turned over as it is uploaded: its first row is the top of the picture.
      const [u, v] = [(card.tile % across) / across, Math.floor(card.tile / across) / down];
      uv.push(u, v, u + 1 / across, v, u, v + 1 / down, u + 1 / across, v + 1 / down);
      index.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
    });
    const { geometry } = this.pictures;
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(index);
    geometry.computeBoundingSphere();
    this.pictures.visible = this.pictures.material.map !== null;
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
    // Nothing is pointed at until it is looked for: what was, was pressed again by the trigger that opened this.
    if (!this.visible) {
      this.hovered = [-1, -1];
      this.visible = true;
      this.canvas.width = this.across * SHARP;
      this.canvas.height = CANVAS_H * SHARP;
      this.draw();
    }
    this.group.visible = true;
    if (!this.options.scale && performance.now() - VRMenu.upAt > AFRESH) VRMenu.unhung = true;
    for (const panel of this.beside) panel.show();
    // One line from a hand, whatever it is laid on.
    for (const pointer of this.pointers) pointer.visible = !this.options.side;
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
    if (this.visible) {
      this.texture.dispose();
      this.canvas.width = this.canvas.height = 1;
    }
    this.visible = false;
    this.group.visible = false;
    for (const pointer of this.pointers) pointer.visible = false;
    for (const panel of this.beside) panel.hide();
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** The row a controller is pointing at, or null. Read by `check:xrsim` to aim the trigger. */
  get hoveredId(): string | null {
    return this.visible ? (this.buttons[Math.max(...this.hovered)]?.id ?? null) : null;
  }

  /** The row each hand points at, left and right: only that hand's trigger presses it. */
  get hoveredBy(): (string | null)[] {
    return this.hovered.map((row) => (this.visible ? (this.buttons[row]?.id ?? null) : null));
  }

  /** Called every XR frame: updates hover from whichever controller is pointing at the panel. */
  update(): void {
    if (!this.visible) return;
    if (!this.options.scale) {
      VRMenu.upAt = performance.now();
      if (VRMenu.unhung) {
        // Before the first pose the eyes are on the floor.
        const eye = this.options.renderer.renderer.xr.getCamera().position.y;
        if (eye > 0.4) {
          VRMenu.hung = hungFor(eye);
          VRMenu.unhung = false;
        }
      }
      this.mesh.position.y = panelHeight(this.options.renderer.groundInRoom, VRMenu.hung, this.height);
      this.picture.position.y = this.mesh.position.y + 0.07;
    }
    const hovered = [-1, -1];
    this.controllers.forEach((controller, i) => {
      // One that is not tracked points where it was last seen.
      if (!controller.visible) return;
      this.raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
      this.raycaster.ray.direction.set(0, 0, -1).transformDirection(controller.matrixWorld);
      const hit = this.raycaster.intersectObject(this.mesh, false)[0];
      if (hit?.uv) hovered[i] = this.buttonAt(hit.uv.x, hit.uv.y);
    });
    let pressed = -1;
    if (this.options.scale) {
      this.controllers.forEach((controller, i) => {
        // The fingertip itself where there is one, or the end of the controller.
        const tip = (this.options.renderer.renderer.xr.getHand(i).joints as Record<string, THREE.Object3D | undefined>)['index-finger-tip'];
        const at = this.mesh.worldToLocal((tip ?? controller).getWorldPosition(POINT));
        const was = this.touching[i]!;
        const front = Math.abs(at.x) < WIDTH / 2 && Math.abs(at.y) < HEIGHT / 2 ? at.z : Infinity;
        this.touching[i] = front;
        if (Math.abs(front) > 0.3) return;
        const touched = this.buttonAt(at.x / WIDTH + 0.5, at.y / HEIGHT + 0.5);
        if (touched >= 0) hovered[i] = touched;
        if (was > 0 && was !== Infinity && front <= 0) pressed = i;
      });
    }
    if (hovered.some((h, i) => h !== this.hovered[i])) {
      this.hovered = hovered;
      this.draw();
    }
    if (pressed >= 0) this.click(pressed);
  }

  /** The button at a place on the panel, from its bottom left corner (0, 0) to its top right (1, 1). */
  private buttonAt(u: number, v: number): number {
    const [x, y] = [u * this.across, (1 - v) * CANVAS_H];
    return this.rects.findIndex((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  }

  /** Press what this hand is pointing at, and never what the other one is. */
  private click(hand: number): void {
    const button = this.visible ? this.buttons[this.hovered[hand]!] : undefined;
    if (!button || button.disabled) return;
    const now = performance.now();
    if (now - pressedAt < PRESS_GAP) return;
    pressedAt = now;
    VRMenu.onPress?.(hand);
    this.options.onSelect(button.id);
  }

  /** How much of the canvas a small panel fills, px: it is no longer than what is on it. */
  private get used(): number {
    if (!this.options.scale) return CANVAS_H;
    return Math.min(CANVAS_H, this.top + Math.ceil(this.buttons.length / this.columns) * this.rowHeight + 16);
  }

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx || !this.visible) return;

    ctx.setTransform(SHARP, 0, 0, SHARP, 0, 0);
    ctx.clearRect(0, 0, this.across, CANVAS_H);
    plate(ctx, 0, 0, this.across, this.used, SIGN.asphalt, SIGN.line, 18, 6);

    ctx.fillStyle = SIGN.white;
    ctx.textBaseline = 'alphabetic';
    const branded = this.drawDiamond(ctx);
    fitText(ctx, this.title, this.across - 60 - (branded ? 92 : 0), 46, '900 ');
    ctx.fillText(this.title, 30, 68);
    fitText(ctx, this.subtitle, this.across - 60 - (branded ? 92 : 0), 21, '600 ');
    ctx.fillText(this.subtitle, 30, 98);
    // The line down the middle of the road.
    ctx.fillStyle = SIGN.yellow;
    for (let x = 30; x < this.across - 60; x += 62) ctx.fillRect(x, 113, 36, 5);

    if (this.body) {
      ctx.fillStyle = SIGN.white;
      ctx.font = `700 33px ${SIGN_FONT}`;
      wrap(ctx, this.body, this.across - 60).forEach((line, i) => ctx.fillText(line, 30, BUTTON_TOP + 42 + i * 41));
    }

    this.buttons.forEach((button, index) => this.drawButton(ctx, button, this.rects[index]!, this.hovered.includes(index) && !button.disabled));
    this.texture.needsUpdate = true;
  }

  private drawButton(ctx: CanvasRenderingContext2D, button: VrButton, rect: Rect, active: boolean): void {
    const { x, y } = rect;
    const list = this.columns === 1 && !button.card && rect.w > this.across / 2;
    const w = rect.w - (list ? 0 : 6);
    const h = rect.h - 8;
    const face = button.disabled ? OFF : PLATES[button.sign ?? (button.id === 'back' ? 'rule' : 'go')];
    // Pointed at, a sign lights up as they do in headlights, and throws some of it back.
    const { fill, text } = active ? { fill: button.sign === 'warn' ? '#ffe07a' : SIGN.yellow, text: SIGN.ink } : face;
    if (active) {
      ctx.save();
      ctx.shadowColor = '#ffd84a';
      ctx.shadowBlur = 16 * SHARP;
      plate(ctx, x, y, w, h, button.swatch ?? fill, null, 8, 4);
      ctx.restore();
    }
    plate(ctx, x, y, w, h, button.swatch ?? fill, button.disabled ? null : button.swatch && !active ? null : text, 8, 4);
    ctx.fillStyle = text;
    if (button.card) {
      this.drawCard(ctx, button, x, y, w);
      return;
    }

    const fontSize = rect.h >= 60 ? 27 : 22;
    const textY = y + h / 2 + fontSize * 0.33;
    ctx.font = `800 ${fontSize}px ${SIGN_FONT}`;
    if (!list) {
      ctx.textAlign = 'center';
      fitText(ctx, button.label, w - 24, fontSize, '800 ');
      ctx.fillText(button.label, x + w / 2, textY);
      ctx.textAlign = 'left';
      return;
    }
    const beside = button.value ? ctx.measureText(button.value).width + 24 : 0;
    fitText(ctx, button.label, this.across - 96 - beside, fontSize, '800 ');
    ctx.fillText(button.label, 46, textY);
    ctx.font = `800 ${fontSize}px ${SIGN_FONT}`;
    if (button.value) {
      ctx.textAlign = 'right';
      ctx.fillText(button.value, this.across - 46, textY);
      ctx.textAlign = 'left';
    }
  }

  /** What is under a card's picture: its name, how many can play, and the sentence. */
  private drawCard(ctx: CanvasRenderingContext2D, button: VrButton, x: number, y: number, w: number): void {
    const under = y + 10 + CARD_PICTURE_H;
    const count = button.value ?? '';
    ctx.font = `800 18px ${SIGN_FONT}`;
    const beside = ctx.measureText(count).width + 18;
    ctx.fillText(count, x + w - 12 - beside + 18, under + 23);
    // A head and shoulders, for how many of them.
    const at = x + w - 12 - beside + 6;
    ctx.beginPath();
    ctx.arc(at, under + 11, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(at - 7, under + 16, 14, 8, [6, 6, 0, 0]);
    ctx.fill();
    fitText(ctx, button.label, w - 32 - beside, 21, '900 ');
    ctx.fillText(button.label, x + 12, under + 23);
    ctx.font = `700 17px ${SIGN_FONT}`;
    wrap(ctx, button.card?.line ?? '', w - 24).forEach((line, i) => ctx.fillText(line, x + 12, under + 43 + i * 19));
  }

  /** The kangaroo sign, in the corner of a panel that is not on a hand. False until its picture is here. */
  private drawDiamond(ctx: CanvasRenderingContext2D): boolean {
    if (this.options.scale) return false;
    const roo = silhouette(() => this.draw());
    if (!roo) return false;
    ctx.save();
    ctx.translate(this.across - 72, 68);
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
    this.pictures?.geometry.dispose();
    this.pictures?.material.dispose();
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
