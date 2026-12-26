import * as THREE from 'three';
import { SnapFlags, getCosmetic } from '@kc/core';
import type { CrateDraw, CrateRarity, PlayerSnapshot } from '@kc/core';

import { Avatar } from './Avatar.js';
import type { LoadedModel } from './AssetLibrary.js';
import { COIN, EXPOSURE, FLAME, Hut, MOONLIT, WINDOW, coinGeometry, pbrMaterial, softDot } from './treasure.js';
import type { Treasure, TreasureDetail } from './treasure.js';

/**
 * A crate opening: an iron-bound chest in a hut at night, by lantern light (`treasure.ts`).
 *
 * It is set down, something in it knocks, harder each time, and light leaks from under the lid; the hasp
 * lets go and the lid swings back on its hinge. The light is white until the last knock and then the rarity's
 * colour, so the answer is in the crack a moment before it is out of it. A look is then on the kangaroo that has
 * stood beside the chest all along; coins are in the chest, and some of them on the floor.
 * The draw was made on the server before any of this started.
 *
 * Reduced motion has the chest already down and its lid lifted slowly: no drop, knocks or flash.
 */
export const RARITY_COLOUR: Readonly<Record<CrateRarity, number>> = { common: 0xe9e2d0, rare: 0x4aa8ff, epic: 0xb45cff, legendary: 0xffb52e };

export type CrateBeat = 'lit' | 'rock' | 'burst' | 'shown';

/** When each thing starts, in seconds. A legendary takes longer to give in. */
export interface CrateTimeline {
  lit: number;
  rocks: readonly number[];
  burst: number;
  shown: number;
}

export function crateTimeline(rarity: CrateRarity, reduced: boolean): CrateTimeline {
  if (reduced) return { lit: 0, rocks: [], burst: 0.4, shown: 1.1 };
  const rocks = rarity === 'legendary' ? [0.95, 1.6, 2.2, 2.7] : [0.95, 1.55, 2.05];
  const burst = rocks.at(-1)! + 0.62;
  return { lit: 0.42, rocks, burst, shown: burst + 1.05 };
}

/** The beats passed in going from `before` to `now`, in order, each once. */
export function beatsBetween(t: CrateTimeline, before: number, now: number): CrateBeat[] {
  const beats: [number, CrateBeat][] = [...(t.lit > 0 ? [[t.lit, 'lit'] as [number, CrateBeat]] : []), ...t.rocks.map((at): [number, CrateBeat] => [at, 'rock']), [t.burst, 'burst'], [t.shown, 'shown']];
  return beats.filter(([at]) => at > before && at <= now).map(([, beat]) => beat);
}

const OPEN = THREE.MathUtils.degToRad(104);
const THROWN = 30;
const GRAVITY = 9.8;
/** The mouth of the chest: where light comes out and coins jump. */
const MOUTH = 0.42;
/** Where the kangaroo stands, watching the chest: out of a flat screen's picture until it opens. */
export const BESIDE = new THREE.Vector3(1.26, 0, 0.1);
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
/** 0-1 from an index, the same every time. */
const chance = (i: number, k: number): number => {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5;
  return s - Math.floor(s);
};

export interface CrateRevealOptions {
  draw: CrateDraw;
  /** What the player has on, so the prize is seen with it. */
  wearing: Record<string, string>;
  reduced: boolean;
  /** The kangaroo's sculpt; the stand-in body is worn until it comes. */
  model?: Promise<LoadedModel | null>;
  /** The hut and the chest, or null where they did not arrive: a plain box is opened then. */
  treasure?: Treasure | null;
  detail?: Parameters<Avatar['attachModel']>[1] & TreasureDetail;
  /** Shadows from the lantern, where the renderer draws them. */
  shadows?: boolean;
  onBeat?(beat: CrateBeat): void;
}

/** How far the lid is up, 0-1, `t` seconds after the hasp let go: thrown back, caught by its stays, settling. */
export function lidSwing(t: number, reduced: boolean): number {
  if (t <= 0) return 0;
  if (reduced) return smooth(t / 0.7);
  if (t < 0.42) return (t / 0.42) ** 2 * (1.6 - 0.6 * (t / 0.42));
  return 1 - 0.075 * Math.exp(-(t - 0.42) * 5) * Math.abs(Math.sin((t - 0.42) * 11));
}

interface Thrown {
  v: THREE.Vector3;
  from: THREE.Vector3;
  axis: THREE.Vector3;
  spin: number;
  yaw: number;
  tails: boolean;
}

export class CrateReveal {
  readonly group = new THREE.Group();
  readonly colour: THREE.Color;
  private readonly timeline: CrateTimeline;
  /** The chest, as it is dropped and shaken. */
  private readonly crate = new THREE.Group();
  private lid: THREE.Object3D = new THREE.Group();
  private lock: THREE.Object3D | null = null;
  private handles: THREE.Object3D[] = [];
  private readonly rest = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly hut: Hut | null = null;
  private readonly prize = new THREE.Group();
  private readonly inside: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly crack: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly beam: THREE.ShaderMaterial;
  private readonly dust: THREE.ShaderMaterial;
  private readonly glow = new THREE.PointLight(0xffffff, 0, 6, 2);
  private readonly lamp = new THREE.PointLight(new THREE.Color(1, 0.53, 0.2), 0, 0, 2);
  private readonly moon = new THREE.SpotLight(new THREE.Color(0.42, 0.6, 1), 0, 0, 0.2, 0.5, 2);
  private readonly avatar: Avatar | null = null;
  private dressed = false;
  private heap: THREE.InstancedMesh | null = null;
  private thrown: THREE.InstancedMesh | null = null;
  private readonly flights: Thrown[] = [];
  private readonly spare: { dispose(): void }[] = [];
  private readonly behind: boolean;
  private time = 0;
  private gone = false;

  constructor(private readonly options: CrateRevealOptions) {
    const { draw, reduced, treasure = null } = options;
    this.timeline = crateTimeline(draw.rarity, reduced);
    this.colour = new THREE.Color(RARITY_COLOUR[draw.rarity]);
    if (treasure) {
      this.hut = this.keep(new Hut(treasure));
      this.group.add(this.crate, this.hut.group);
      this.buildChest(treasure);
    } else {
      this.group.add(this.crate);
      this.buildBox();
    }

    // What shines in it, and the line of light under the lid before anybody can see in.
    const shine = this.keep(softDot());
    const bright = (w: number, h: number): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> =>
      new THREE.Mesh(this.keep(new THREE.PlaneGeometry(w, h)), this.keep(new THREE.MeshBasicMaterial({ map: shine, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })));
    this.inside = bright(0.98, 0.56);
    this.inside.rotation.x = -Math.PI / 2;
    this.inside.position.y = 0.3;
    this.crack = bright(1.06, 0.11);
    this.crack.position.set(0, 0.425, 0.272);
    this.crate.add(this.inside, this.crack);

    this.beam = this.keep(beamMaterial(this.colour));
    const column = new THREE.Mesh(this.keep(new THREE.CylinderGeometry(0.85, 0.34, 1.75, 48, 1, true)), this.beam);
    column.scale.z = 0.62;
    column.position.y = MOUTH + 0.85;
    const motes = dustPoints(options.detail === 'full' ? 260 : 130);
    this.keep(motes.geometry);
    this.dust = this.keep(motes.material);
    this.dust.uniforms.uMap!.value = shine;
    this.dust.uniforms.uColour!.value = this.colour;
    motes.frustumCulled = false;

    this.lamp.position.copy(FLAME);
    this.moon.position.copy(WINDOW).addScaledVector(WINDOW.clone().sub(MOONLIT), 0.6);
    this.moon.target.position.copy(MOONLIT);
    this.glow.position.set(0, 0.52, 0.04);
    if (options.shadows) {
      this.lamp.castShadow = true;
      this.lamp.shadow.mapSize.set(1024, 1024);
      this.lamp.shadow.camera.near = 0.2;
      this.lamp.shadow.camera.far = 4;
      this.lamp.shadow.bias = -0.002;
      this.lamp.shadow.normalBias = 0.008;
      this.lamp.shadow.radius = 5;
    }
    this.group.add(column, motes, this.lamp, this.moon, this.moon.target, this.glow, this.prize);

    const won = draw.cosmeticId ? getCosmetic(draw.cosmeticId) : undefined;
    this.behind = won?.slot === 'backpack' || won?.slot === 'tail' || won?.slot === 'trail';
    if (won) {
      const avatar = new Avatar('kangaroo', true);
      avatar.setCosmetics({ ...options.wearing });
      this.prize.position.copy(BESIDE);
      if (treasure) this.shade(shine);
      this.prize.add(avatar.group);
      this.avatar = avatar;
      void options.model?.then((model) => {
        if (!model || this.gone) return;
        // Its sockets are measured as it stands in the world, so it stands there meanwhile.
        avatar.group.removeFromParent();
        avatar.attachModel(model, options.detail ?? 'lite');
        this.dress();
        this.prize.add(avatar.group);
      });
    } else this.buildCoins(treasure);
    this.pose();
  }

  get finished(): boolean {
    return this.time >= this.timeline.shown;
  }

  /** 0 while it is shut, 1 when the prize is out: where a camera ought to be looking. */
  get opened(): number {
    return smooth((this.time - this.timeline.burst + 0.15) / (this.timeline.shown - this.timeline.burst));
  }

  /** 0-1 over the knocking: how much a camera has crept up on it. */
  get suspense(): number {
    return smooth((this.time - this.timeline.lit) / (this.timeline.burst - this.timeline.lit));
  }

  /** Whether what came out is a look, on the kangaroo beside the chest, and not coins in it. */
  get worn(): boolean {
    return this.avatar !== null;
  }

  /** Straight to the end, for whoever has seen it before. */
  skip(): void {
    if (this.finished) return;
    this.time = this.timeline.shown;
    this.options.onBeat?.('shown');
    this.pose();
  }

  update(dt: number): void {
    const before = this.time;
    this.time += dt;
    for (const beat of beatsBetween(this.timeline, before, this.time)) this.options.onBeat?.(beat);
    if (this.avatar) {
      this.avatar.update(standing(this.time), dt, FAR);
      this.avatar.setMarks(false);
    }
    this.pose();
  }

  dispose(): void {
    this.gone = true;
    this.group.removeFromParent();
    this.avatar?.dispose();
    this.heap?.dispose();
    this.thrown?.dispose();
    this.glow.dispose();
    this.lamp.dispose();
    this.moon.dispose();
    for (const thing of this.spare) thing.dispose();
  }

  private keep<T extends { dispose(): void }>(thing: T): T {
    this.spare.push(thing);
    return thing;
  }

  /** The floor is a painting, so nothing falls on it by itself: dark where the kangaroo stands, and away from the lantern. */
  private shade(dot: THREE.Texture): void {
    const flat = this.keep(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
    const away = Math.atan2(BESIDE.x - FLAME.x, BESIDE.z - FLAME.z);
    for (const [wide, long, off, dark] of [[0.62, 0.62, 0, 0.85], [0.6, 1.5, 0.55, 0.6]] as const) {
      const mesh = new THREE.Mesh(flat, this.keep(new THREE.MeshBasicMaterial({ map: dot, color: 0x000000, transparent: true, opacity: dark, depthWrite: false })));
      mesh.scale.set(wide, 1, long);
      mesh.rotation.y = away;
      mesh.position.set(BESIDE.x + Math.sin(away) * off, 0.014, BESIDE.z + Math.cos(away) * off);
      this.group.add(mesh);
    }
  }

  /** The prize goes on in the light of its own opening. */
  private dress(): void {
    const id = this.options.draw.cosmeticId;
    const won = id ? getCosmetic(id) : undefined;
    if (!this.avatar || !won) return;
    this.avatar.setCosmetics(this.time >= this.timeline.burst ? { ...this.options.wearing, [won.slot]: won.id } : { ...this.options.wearing });
  }

  private pose(): void {
    const { time: now, timeline: t } = this;
    const { reduced, draw } = this.options;
    const rich = draw.rarity === 'legendary' ? 1 : draw.rarity === 'epic' ? 0.72 : draw.rarity === 'rare' ? 0.52 : 0.4;

    // It stands where it always stood: the lantern comes up on it, and then something in it wakes.
    // A knock from inside: it jumps a finger's width on one end, the lid lifts against the hasp and drops back.
    let lean = 0;
    let hop = 0;
    let gap = 0;
    let swing = 0;
    for (const [i, at] of t.rocks.entries()) {
      const p = now - at;
      if (p <= 0 || p > 0.8) continue;
      const hard = 0.55 + i * 0.45;
      const shake = Math.exp(-p * 9);
      lean += Math.sin(p * 46) * shake * 0.016 * hard * (i % 2 ? -1 : 1);
      hop += Math.max(0, Math.sin(p * 30)) * shake * 0.013 * hard;
      gap += Math.max(0, Math.sin(p * 17)) * Math.exp(-p * 6) * 0.034 * hard;
      swing += Math.sin(p * 24) * Math.exp(-p * 4) * 0.4 * hard;
    }
    this.crate.rotation.z = lean;
    this.crate.position.set(0, hop + Math.abs(Math.sin(lean)) * 0.48, 0);

    const after = now - t.burst;
    const lift = lidSwing(after, reduced);
    const up = Math.max(lift * OPEN, after > 0 ? 0 : gap);
    this.turn(this.lid, -up);
    // The hasp is flung clear a breath before the lid goes.
    const loose = reduced ? smooth(now / t.burst) : clamp01((now - t.burst + 0.2) / 0.16);
    if (this.lock) this.turn(this.lock, -(loose * 1.15 + (after > 0 ? 0.25 * Math.exp(-after * 3) * Math.sin(after * 18) : 0)));
    for (const handle of this.handles) this.turn(handle, 0, swing * (handle.name.endsWith('left') ? -1 : 1));

    // Light.
    const charge = t.rocks.length === 0 ? smooth(now / t.burst) * 0.4 : smooth((now - t.rocks[0]!) / (t.burst - t.rocks[0]!));
    const known = smooth((now - (t.rocks.at(-1) ?? 0)) / 0.3);
    LIGHT.set(0xffffff).lerp(this.colour, known * 0.85);
    const flash = reduced || after <= 0 ? 0 : Math.exp(-after * 3.4) * Math.min(1, after / 0.09);
    const steady = lift * (0.45 + rich * 0.8) * (0.94 + 0.06 * Math.sin(now * 2.1));
    const power = steady + flash * (1.6 + rich * 2.2);
    const dawn = reduced ? 1 : 0.05 + 0.95 * smooth((now - t.lit * 0.6) / 0.55);
    const lit = this.hut ? this.hut.light(dawn, LIGHT, power, now) : dawn;
    this.lamp.intensity = 2.7 * EXPOSURE * lit;
    this.moon.intensity = 11 * EXPOSURE * dawn;
    this.glow.color.copy(LIGHT);
    this.glow.intensity = power * 0.75 * EXPOSURE;
    this.inside.material.color.copy(LIGHT).multiplyScalar((charge * 1.6 + power * 1.5) * EXPOSURE * 0.6);
    // Gold lies over it once there is gold to see.
    this.inside.visible = this.avatar !== null || after <= 0;
    // Shut, light shows only as far as the lid is off its seat.
    const leak = after > 0 ? Math.max(0, 1 - after * 6) : clamp01(gap / 0.03) * charge + charge * charge * 0.35;
    this.crack.material.color.copy(LIGHT).multiplyScalar(leak * 2.2);
    this.crack.visible = leak > 0.01;
    this.crack.scale.y = 0.35 + clamp01(gap / 0.04) * 0.9;
    this.beam.uniforms.uTime!.value = reduced ? 0 : now;
    this.beam.uniforms.uPower!.value = steady * 0.16 + flash * 0.5;
    this.dust.uniforms.uTime!.value = reduced ? 0 : now;
    this.dust.uniforms.uLand!.value = t.rocks.length ? now - t.rocks[0]! : -1;
    this.dust.uniforms.uBurst!.value = reduced ? -1 : after;
    this.dust.uniforms.uLamp!.value = lit;
    this.dust.uniforms.uPower!.value = power;

    if (this.avatar) {
      if (!this.dressed && after > 0) {
        this.dressed = true;
        this.dress();
      }
      // Watching the chest; then it turns to be looked at, the worn side first.
      const facing = this.behind ? 2.5 : -0.5;
      this.prize.rotation.y = THREE.MathUtils.lerp(-1.05, facing, smooth((after - 0.35) / 0.9)) + (reduced ? 0 : Math.sin(Math.max(0, after - 1.2) * 0.5) * 0.3);
    }
    this.poseThrown(after, reduced);
  }

  /** Turned from how it hangs shut: about the hinge's axis, and across it for a handle. */
  private turn(part: THREE.Object3D, x: number, z = 0): void {
    part.quaternion.setFromEuler(EULER.set(x, 0, z)).multiply(this.rest.get(part) ?? IDENTITY);
  }

  private buildChest(treasure: Treasure): void {
    const chest = treasure.chest.clone(true);
    const material = this.keep(pbrMaterial(treasure.chestMaps));
    chest.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.material = material;
        mesh.castShadow = mesh.receiveShadow = true;
      }
      this.rest.set(o, o.quaternion.clone());
    });
    this.lid = chest.getObjectByName('lid') ?? this.lid;
    this.lock = chest.getObjectByName('lock') ?? null;
    this.handles = ['handle_left', 'handle_right'].flatMap((name) => chest.getObjectByName(name) ?? []);
    this.crate.add(chest);
  }

  /** What is opened when the chest did not arrive. */
  private buildBox(): void {
    const wood = this.keep(new THREE.MeshStandardMaterial({ color: 0x5a3a20, roughness: 0.8, side: THREE.DoubleSide }));
    const body = new THREE.Mesh(this.keep(new THREE.BoxGeometry(0.9, 0.42, 0.5).translate(0, 0.21, 0)), wood);
    const top = new THREE.Mesh(this.keep(new THREE.BoxGeometry(0.92, 0.12, 0.52).translate(0, 0.06, 0.26)), wood);
    this.lid.position.set(0, 0.42, -0.26);
    this.lid.add(top);
    this.crate.add(body, this.lid);
  }

  private buildCoins(treasure: Treasure | null): void {
    const { coins } = this.options.draw;
    const material = treasure ? pbrMaterial(treasure.coinMaps) : new THREE.MeshStandardMaterial({ color: 0xffc45c, metalness: 1, roughness: 0.3 });
    this.keep(material);
    const geometry = this.keep(coinGeometry(this.options.detail === 'full' ? 32 : 16));
    const crowd = (count: number): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    };
    if (treasure) {
      const lying = treasure.coins.length / 7;
      this.heap = crowd(lying);
      for (let i = 0; i < lying; i++) {
        const [x, y, z, qx, qy, qz, qw] = treasure.coins.subarray(i * 7, i * 7 + 7) as unknown as [number, number, number, number, number, number, number];
        dummy.position.set(x, y, z);
        dummy.quaternion.set(qx, qy, qz, qw);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        this.heap.setMatrixAt(i, dummy.matrix);
      }
      // Under the top coins there is only the dark; this is what stops the light coming up through them.
      const bed = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(0.88, 0.45).rotateX(-Math.PI / 2)), this.keep(new THREE.MeshStandardMaterial({ color: 0x1c1106, metalness: 0, roughness: 1 })));
      bed.position.y = 0.268;
      this.crate.add(this.heap, bed);
    }
    const flung = Math.min(THROWN, Math.max(8, Math.round(coins / 14)));
    this.thrown = crowd(flung);
    this.group.add(this.thrown);
    for (let i = 0; i < flung; i++) {
      // Mostly forward: the lid is behind them.
      const a = (chance(i, 1) - 0.5) * 2.6;
      const out = 0.35 + 0.75 * chance(i, 2);
      this.flights.push({
        from: new THREE.Vector3((chance(i, 3) - 0.5) * 0.55, MOUTH, (chance(i, 4) - 0.5) * 0.2),
        v: new THREE.Vector3(Math.sin(a) * out * 1.1, 1.6 + 1.5 * chance(i, 5), Math.max(0.42, Math.cos(a) * out)),
        axis: new THREE.Vector3(chance(i, 6) - 0.5, chance(i, 7) * 0.4, chance(i, 8) - 0.5).normalize(),
        spin: 14 + chance(i, 9) * 22,
        yaw: chance(i, 10) * Math.PI * 2,
        tails: chance(i, 11) > 0.5,
      });
    }
  }

  /** Up out of the chest, down on the boards, one bounce, and flat after a wobble. */
  private poseThrown(after: number, reduced: boolean): void {
    const coins = this.thrown;
    if (!coins) return;
    coins.visible = after > 0;
    if (!coins.visible) return;
    for (const [i, f] of this.flights.entries()) {
      const flat = COIN.thick / 2;
      const t = reduced ? 99 : Math.max(0, after - 0.12 - chance(i, 12) * 0.22);
      const first = (f.v.y + Math.sqrt(f.v.y ** 2 + 2 * GRAVITY * (f.from.y - flat))) / GRAVITY;
      const vy = Math.sqrt(f.v.y ** 2 + 2 * GRAVITY * (f.from.y - flat)) * 0.28;
      const second = (2 * vy) / GRAVITY;
      const across = Math.min(t, first) + (t > first ? Math.min(t - first, second) * 0.45 + (1 - Math.exp(-Math.max(0, t - first - second) * 6)) * 0.03 : 0);
      dummy.position.set(f.from.x + f.v.x * across, flat, f.from.z + f.v.z * across);
      if (t < first) dummy.position.y = f.from.y + f.v.y * t - (GRAVITY / 2) * t * t;
      else if (t < first + second) dummy.position.y = flat + vy * (t - first) - (GRAVITY / 2) * (t - first) ** 2;
      const settled = clamp01((t - first) / (second + 0.12));
      TURN.setFromAxisAngle(f.axis, f.spin * Math.min(t, first + second));
      const w = Math.max(0, t - first - second);
      const wobble = 0.28 * Math.exp(-w * 7) * settled;
      REST.setFromEuler(EULER.set((f.tails ? Math.PI : 0) + Math.cos(w * 40) * wobble, f.yaw, Math.sin(w * 40) * wobble));
      dummy.quaternion.slerpQuaternions(TURN, REST, settled);
      if (t > first + second) dummy.position.y = flat + Math.sin(wobble) * COIN.radius;
      dummy.scale.setScalar(t > 0 ? 1 : 0.0001);
      dummy.updateMatrix();
      coins.setMatrixAt(i, dummy.matrix);
    }
    coins.instanceMatrix.needsUpdate = true;
  }
}

const LIGHT = new THREE.Color();
const EULER = new THREE.Euler();
const IDENTITY = new THREE.Quaternion();
const TURN = new THREE.Quaternion();
const REST = new THREE.Quaternion();
const dummy = new THREE.Object3D();
export const FAR = new THREE.Vector3(0, 1.4, 3);

/** Dust hanging in the lamplight, driven out from under the chest as it lands, and up out of it as it opens. */
function dustPoints(count: number): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) seed[i * 4 + k] = chance(i, 20 + k);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uLand: { value: -1 }, uBurst: { value: -1 }, uLamp: { value: 0 }, uPower: { value: 0 }, uColour: { value: new THREE.Color() }, uMap: { value: null }, uFlame: { value: FLAME }, uHeight: { value: 900 } },
    vertexShader: `attribute vec4 seed; uniform float uTime, uLand, uBurst, uLamp, uPower, uHeight; uniform vec3 uFlame, uColour; varying vec4 vC;
      void main() {
        float a = seed.x * 6.2832; vec3 p; float size; float alpha; float kind = seed.w;
        if (kind < 0.45) {
          p = vec3(seed.x * 3.4 - 1.7, 0.1 + seed.y * 1.9, seed.z * 2.4 - 0.9);
          p += 0.09 * vec3(sin(uTime * 0.31 + seed.y * 40.0), sin(uTime * 0.23 + seed.z * 50.0), cos(uTime * 0.27 + seed.x * 60.0));
          size = 0.0028 + 0.003 * seed.z; alpha = 0.55;
        } else if (kind < 0.78) {
          float t = max(uLand, 0.0); float out1 = (1.0 - exp(-t * 3.2)) * (0.16 + 0.42 * seed.y);
          p = vec3(cos(a) * (0.5 + out1), 0.02 + (0.05 + 0.13 * seed.z) * (1.0 - exp(-t * 2.2)), sin(a) * (0.29 + out1));
          size = 0.09 + 0.24 * (1.0 - exp(-t * 2.0)); alpha = uLand > 0.0 ? 0.11 * exp(-t * 1.5) : 0.0;
        } else {
          float t = max(uBurst, 0.0); float k = 1.0 - exp(-t * 1.6);
          p = vec3((seed.x - 0.5) * (0.7 + k * 0.9), 0.4 + k * (0.35 + 1.1 * seed.y) + 0.03 * sin(uTime + a), (seed.z - 0.5) * (0.35 + k * 0.7));
          size = 0.004 + 0.004 * seed.z; alpha = uBurst > 0.0 ? min(1.0, t * 5.0) * (0.35 + 0.65 * exp(-t * 0.5)) : 0.0;
        }
        vec3 d = uFlame - p; float lamp = uLamp * 0.34 / max(0.06, dot(d, d));
        float near = uPower * 0.5 * exp(-length(p - vec3(0.0, 0.5, 0.0)) * 1.9);
        vC = vec4(vec3(1.0, 0.56, 0.24) * lamp + uColour * near * (kind > 0.78 ? 5.0 : 1.2), alpha);
        vec4 m = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * m;
        gl_PointSize = clamp(size * uHeight * projectionMatrix[1][1] * 0.5 / -m.z, 1.0, 400.0);
      }`,
    fragmentShader: `uniform sampler2D uMap; varying vec4 vC;
      void main() {
        float a = texture2D(uMap, gl_PointCoord).r * vC.a; if (a < 0.002) discard;
        gl_FragColor = vec4(vC.rgb * a, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  // Points are sized in pixels of whatever they are drawn on: a window or one eye.
  points.onBeforeRender = (renderer) => {
    material.uniforms.uHeight!.value = renderer.getDrawingBufferSize(SIZE).y;
  };
  return points;
}
const SIZE = new THREE.Vector2();

/** The kangaroo on show: standing, and now and then pleased with itself. */
export function standing(time: number): PlayerSnapshot {
  return {
    id: 'crate', name: '', animalId: 'kangaroo',
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    yaw: 0, pitch: Math.sin(time * 0.7) * 0.05, headY: 1.5,
    flags: SnapFlags.Grounded | SnapFlags.Alive,
    role: 'spectator', health: 100, stamina: 1, score: 0, emoteId: 0, armour: 0, voice: 0, gadgetId: '', hands: null,
  };
}

function beamMaterial(colour: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColour: { value: colour }, uTime: { value: 0 }, uPower: { value: 0 } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() { vUv = uv; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }`,
    // Dust in a shaft of light: thick where it is seen edge to edge, streaks going up it, gone at the top.
    fragmentShader: `uniform vec3 uColour; uniform float uTime; uniform float uPower; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float n(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 j = vec2(mod(i.x + 1.0, 40.0), i.y); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(j), f.x), mix(h(i + vec2(0, 1)), h(j + vec2(0, 1)), f.x), f.y); }
      void main() {
        float face = abs(dot(normalize(vN), normalize(vV)));
        float streak = 0.55 + 0.45 * n(vec2(mod(vUv.x * 40.0, 40.0), vUv.y * 3.0 - uTime * 0.9));
        float a = pow(face, 1.6) * streak * pow(1.0 - vUv.y, 1.5) * smoothstep(0.0, 0.05, vUv.y) * uPower;
        gl_FragColor = vec4(mix(uColour, vec3(1.0), 0.25) * a, a);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
}
