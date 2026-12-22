import * as THREE from 'three';
import { SnapFlags, getCosmetic } from '@kc/core';
import type { CrateDraw, CrateRarity, PlayerSnapshot } from '@kc/core';

import { Avatar } from './Avatar.js';
import type { LoadedModel } from './AssetLibrary.js';
import { grainTextures, timberGeometry } from './Timber.js';

/**
 * A crate opening, as a thing in a scene: a screen gives it a canvas of its own (`ui/CrateStage.ts`),
 * a headset stands it on the ground in front of the player.
 *
 * It comes down, rocks harder and harder while light runs through its seams, and goes. The light is
 * white until the last rock and then the rarity's colour, so the answer is in the crate a moment before
 * it is out of it. The draw was made on the server before any of this started.
 *
 * Reduced motion has the crate already down and its lid lifted off: no drop, rocking, flash or confetti.
 */
export const RARITY_COLOUR: Readonly<Record<CrateRarity, number>> = { common: 0xe9e2d0, rare: 0x4aa8ff, epic: 0xb45cff, legendary: 0xffb52e };

export type CrateBeat = 'land' | 'rock' | 'burst' | 'shown';

/** When each thing starts, in seconds. A legendary takes longer to give in. */
export interface CrateTimeline {
  land: number;
  rocks: readonly number[];
  burst: number;
  shown: number;
}

export function crateTimeline(rarity: CrateRarity, reduced: boolean): CrateTimeline {
  if (reduced) return { land: 0, rocks: [], burst: 0.4, shown: 1.1 };
  const rocks = rarity === 'legendary' ? [0.95, 1.6, 2.2, 2.7] : [0.95, 1.55, 2.05];
  const burst = rocks.at(-1)! + 0.62;
  return { land: 0.42, rocks, burst, shown: burst + 1.05 };
}

/** The beats passed in going from `before` to `now`, in order, each once. */
export function beatsBetween(t: CrateTimeline, before: number, now: number): CrateBeat[] {
  const beats: [number, CrateBeat][] = [...(t.land > 0 ? [[t.land, 'land'] as [number, CrateBeat]] : []), ...t.rocks.map((at): [number, CrateBeat] => [at, 'rock']), [t.burst, 'burst'], [t.shown, 'shown']];
  return beats.filter(([at]) => at > before && at <= now).map(([, beat]) => beat);
}

const SIZE = 0.72;
const HEIGHT = 0.56;
const LID = 0.07;
/** How thick `timberGeometry` lays the boards on top of a box. */
const DECKING = 0.05;
const PIECES = 220;
/** The prize's kangaroo, beside its crate. */
const SHOWN = 0.7;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

export interface CrateRevealOptions {
  draw: CrateDraw;
  /** What the player has on, so the prize is seen with it. */
  wearing: Record<string, string>;
  reduced: boolean;
  /** The kangaroo's sculpt; the stand-in body is worn until it comes. */
  model?: Promise<LoadedModel | null>;
  /** A lamp of its own. Not in a world that is running: one light more has every material in it compiled again. */
  lamp?: boolean;
  detail?: Parameters<Avatar['attachModel']>[1];
  onBeat?(beat: CrateBeat): void;
}

export class CrateReveal {
  readonly group = new THREE.Group();
  readonly colour: THREE.Color;
  private readonly timeline: CrateTimeline;
  private readonly crate = new THREE.Group();
  private readonly lid = new THREE.Group();
  private readonly prize = new THREE.Group();
  private readonly seams: THREE.MeshBasicMaterial;
  private readonly beam: THREE.ShaderMaterial;
  private readonly rays: THREE.ShaderMaterial;
  private readonly glow: THREE.PointLight;
  private readonly bits: THREE.InstancedMesh;
  private readonly flight: { from: THREE.Vector3; v: THREE.Vector3; spin: THREE.Vector3; size: number }[] = [];
  private readonly avatar: Avatar | null = null;
  private coins: THREE.InstancedMesh | null = null;
  private readonly spare: { dispose(): void }[] = [];
  private readonly behind: boolean;
  private time = 0;
  private gone = false;

  constructor(private readonly options: CrateRevealOptions) {
    const { draw, reduced } = options;
    this.timeline = crateTimeline(draw.rarity, reduced);
    this.colour = new THREE.Color(RARITY_COLOUR[draw.rarity]);
    this.buildCrate();

    this.seams = this.keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    // Light behind the boards, a hair inside them: it is seen only where there is a gap.
    const inside = new THREE.Mesh(this.keep(new THREE.BoxGeometry(SIZE * 0.93, HEIGHT * 0.95, SIZE * 0.93)), this.seams);
    inside.position.y = HEIGHT / 2;
    this.crate.add(inside);

    this.beam = this.keep(beamMaterial(this.colour));
    const column = new THREE.Mesh(this.keep(new THREE.CylinderGeometry(0.62, 0.3, 2.6, 40, 1, true)), this.beam);
    column.position.y = HEIGHT + 1.25;
    this.rays = this.keep(rayMaterial(this.colour));
    const fan = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(4.2, 4.2)), this.rays);
    fan.position.set(0, 1.25, -0.7);
    this.glow = new THREE.PointLight(0xffffff, 0, 6, 1.6);
    this.glow.position.set(0, HEIGHT + 0.35, 0.25);
    this.bits = this.confetti();
    this.group.add(this.crate, column, fan, this.bits, this.prize);
    if (options.lamp !== false) this.group.add(this.glow);

    this.prize.position.y = HEIGHT;
    this.prize.visible = false;
    const won = draw.cosmeticId ? getCosmetic(draw.cosmeticId) : undefined;
    this.behind = won?.slot === 'backpack' || won?.slot === 'tail' || won?.slot === 'trail';
    if (won) {
      const avatar = new Avatar('kangaroo', true);
      avatar.setCosmetics({ ...options.wearing, [won.slot]: won.id });
      avatar.group.scale.setScalar(SHOWN);
      this.prize.add(avatar.group);
      this.avatar = avatar;
      void options.model?.then((model) => {
        if (!model || this.gone) return;
        // Its sockets are measured as it stands in the world, so it stands there its own size meanwhile.
        const { group } = avatar;
        group.removeFromParent();
        group.scale.setScalar(1);
        avatar.attachModel(model, options.detail ?? 'lite');
        group.scale.setScalar(SHOWN);
        this.prize.add(group);
      });
    } else {
      this.coins = this.heap();
      this.prize.add(this.coins);
    }
    this.pose();
  }

  get finished(): boolean {
    return this.time >= this.timeline.shown;
  }

  /** 0 while it is shut, 1 when the prize is up: where a camera ought to be looking. */
  get opened(): number {
    return smooth((this.time - this.timeline.burst) / (this.timeline.shown - this.timeline.burst));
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
    if (this.avatar && this.prize.visible) {
      this.avatar.update(standing(this.time), dt, FAR);
      this.avatar.setMarks(false);
    }
    this.pose();
  }

  dispose(): void {
    this.gone = true;
    this.group.removeFromParent();
    this.avatar?.dispose();
    this.bits.dispose();
    this.coins?.dispose();
    this.glow.dispose();
    for (const thing of this.spare) thing.dispose();
  }

  private keep<T extends { dispose(): void }>(thing: T): T {
    this.spare.push(thing);
    return thing;
  }

  private pose(): void {
    const { time: now, timeline: t } = this;
    const { reduced, draw } = this.options;
    const rich = draw.rarity === 'legendary' ? 1 : draw.rarity === 'epic' ? 0.7 : draw.rarity === 'rare' ? 0.45 : 0.25;

    // Down, with a bounce of a hand's width off the ground.
    const fall = clamp01(now / Math.max(0.001, t.land));
    const since = now - t.land;
    let y = t.land > 0 ? (1 - fall * fall) * 2.4 : 0;
    if (t.land > 0 && since > 0 && since < 0.24) y = 0.09 * Math.sin((since / 0.24) * Math.PI);
    // Rocking on an edge: the pivot is the low side, so it never goes through the ground.
    let lean = 0;
    for (const [i, at] of t.rocks.entries()) {
      const p = (now - at) / 0.42;
      if (p > 0 && p < 1) lean = Math.sin(p * Math.PI * 4) * (1 - p) * (0.07 + i * 0.045) * (i % 2 ? -1 : 1);
    }
    this.crate.rotation.z = lean;
    this.crate.position.set(0, y + Math.abs(Math.sin(lean)) * SIZE * 0.5, 0);

    const charge = t.rocks.length === 0 ? smooth(now / t.burst) : smooth((now - t.rocks[0]!) / (t.burst - t.rocks[0]!));
    const last = t.rocks.at(-1) ?? 0;
    const known = smooth((now - last) / 0.3);
    const after = now - t.burst;
    this.seams.color.set(0xffffff).lerp(this.colour, known).multiplyScalar(1.4);
    this.seams.opacity = after > 0 ? Math.max(0.25, 1 - after) : charge * 0.95;

    const open = clamp01(after / (reduced ? 0.6 : 0.9));
    if (reduced) {
      this.lid.position.set(0, HEIGHT + smooth(open) * 0.05, -smooth(open) * 0.42);
      this.lid.rotation.set(-smooth(open) * 1.2, 0, 0);
    } else {
      // Thrown up and back, turning, and lying behind the crate when it is done.
      const u = open;
      this.lid.position.set(0.25 * u, HEIGHT + (after > 0 ? 3.6 * u * 0.9 - 4.6 * (u * 0.9) ** 2 : 0), -0.75 * u);
      this.lid.position.y = Math.max(this.lid.position.y, LID * 0.5 + (1 - u) * HEIGHT);
      this.lid.rotation.set(-u * (Math.PI * 2 - 0.0), u * 0.6, 0);
    }

    const flash = reduced || after <= 0 ? 0 : Math.exp(-after * 5);
    const lit = after > 0 ? smooth(after / 0.35) : 0;
    this.glow.color.copy(this.seams.color);
    // Low in front while it is shut, so the ground takes the colour; over it once there is something to see.
    this.glow.position.set(0, after > 0 ? 1.9 : 0.3, after > 0 ? 1.3 : 0.75);
    this.glow.intensity = charge * 2.2 * (after > 0 ? 0 : 1) + lit * (0.8 + rich * 1.2) + flash * 7;
    this.beam.uniforms.uTime!.value = now;
    this.beam.uniforms.uPower!.value = lit * (0.25 + rich * 0.5) + flash * 0.8;
    this.rays.uniforms.uTime!.value = reduced ? 0 : now;
    this.rays.uniforms.uPower!.value = lit * (draw.rarity === 'common' ? 0 : rich * 0.75);

    this.poseBits(reduced ? -1 : after);

    const rise = clamp01(after / (t.shown - t.burst));
    this.prize.visible = after > 0.05;
    const settle = 1 - (1 - rise) ** 3;
    this.prize.position.y = HEIGHT * 0.35 + settle * (this.avatar ? 0.52 : 0.5);
    this.prize.scale.setScalar(0.35 + 0.65 * settle);
    // What is worn on the back is what they came to see, so that side is shown first.
    const facing = this.behind ? 2.5 : -0.5;
    if (this.avatar) this.prize.rotation.y = reduced ? facing : facing + Math.max(0, now - t.burst) * 0.75 + (1 - settle) * 3;
    else this.poseCoins(after, reduced);
  }

  private buildCrate(): void {
    const { map, normalMap } = grainTextures(256);
    this.keep(map);
    this.keep(normalMap);
    const board = this.keep(new THREE.MeshStandardMaterial({ map, normalMap, vertexColors: true, roughness: 0.85 }));
    const surface = { material: 'wood' as const, flags: 0, friction: 1, bounce: 0 };
    const box = (hx: number, hy: number, hz: number): THREE.BufferGeometry =>
      this.keep(timberGeometry([{ kind: 'box', center: { x: 0, y: 0, z: 0 }, half: { x: hx, y: hy, z: hz }, yaw: 0, surface } as never], 11));
    const sides = new THREE.Mesh(openTop(box(SIZE / 2, HEIGHT / 2, SIZE / 2)), board);
    sides.position.y = HEIGHT / 2;
    this.crate.add(sides);
    const lining = new THREE.Mesh(this.keep(new THREE.BoxGeometry(SIZE * 0.92, HEIGHT * 0.97, SIZE * 0.92)), this.keep(new THREE.MeshStandardMaterial({ color: 0x3b2a1a, roughness: 1, side: THREE.BackSide })));
    lining.position.y = HEIGHT / 2;
    this.crate.add(lining);
    const top = new THREE.Mesh(box(SIZE / 2 + 0.02, LID / 2, SIZE / 2 + 0.02), board);
    top.position.y = LID / 2;
    this.lid.add(top);

    // Iron: a strap round the middle, a corner on every corner, and nails.
    const iron = this.keep(new THREE.MeshStandardMaterial({ color: 0x3a3d40, metalness: 0.85, roughness: 0.42 }));
    const strap = this.keep(new THREE.BoxGeometry(SIZE + 0.022, 0.045, SIZE + 0.022));
    for (const h of [0.2, 0.8]) {
      const band = new THREE.Mesh(strap, iron);
      band.position.y = HEIGHT * h;
      this.crate.add(band);
    }
    const corner = this.keep(new THREE.BoxGeometry(0.075, HEIGHT + 0.004, 0.075));
    const nail = this.keep(new THREE.SphereGeometry(0.011, 8, 5));
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const post = new THREE.Mesh(corner, iron);
        post.position.set(x * (SIZE / 2 - 0.028), HEIGHT / 2, z * (SIZE / 2 - 0.028));
        this.crate.add(post);
        for (const h of [0.2, 0.5, 0.8]) {
          const head = new THREE.Mesh(nail, iron);
          head.position.set(x * (SIZE / 2 - 0.03), HEIGHT * h, z * (SIZE / 2 + 0.012));
          this.crate.add(head);
        }
      }
    }
    // The gold boomerang's outline burnt into the front, so it is ours.
    const mark = this.keep(new THREE.MeshStandardMaterial({ color: 0xd9a531, metalness: 0.8, roughness: 0.35 }));
    const arm = this.keep(new THREE.CapsuleGeometry(0.02, 0.17, 4, 8));
    for (const side of [-1, 1]) {
      const limb = new THREE.Mesh(arm, mark);
      limb.position.set(side * 0.062, HEIGHT * 0.5, SIZE / 2 + 0.008);
      limb.rotation.z = side * 0.85;
      limb.scale.z = 0.5;
      this.crate.add(limb);
    }
    this.crate.add(this.lid);
    this.crate.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
    });
  }

  private confetti(): THREE.InstancedMesh {
    const { rarity } = this.options.draw;
    const count = Math.round(PIECES * (rarity === 'legendary' ? 1 : rarity === 'epic' ? 0.6 : rarity === 'rare' ? 0.35 : 0.12));
    const mesh = new THREE.InstancedMesh(this.keep(new THREE.PlaneGeometry(0.028, 0.045)), this.keep(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.35, metalness: 0.4 })), count);
    mesh.frustumCulled = false;
    const paint = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const chance = (k: number): number => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5; return s - Math.floor(s); };
      const a = chance(1) * Math.PI * 2;
      const out = 0.25 + 2.3 * Math.sqrt(chance(2));
      this.flight.push({
        from: new THREE.Vector3(Math.cos(a) * 0.2, HEIGHT, Math.sin(a) * 0.2),
        v: new THREE.Vector3(Math.cos(a) * out, 1.6 + 3.6 * chance(3), Math.sin(a) * out),
        spin: new THREE.Vector3(3 + (i % 5) * 1.7, 2 + (i % 7), 4 + (i % 3) * 2),
        size: 0.6 + chance(4) * 0.9,
      });
      mesh.setColorAt(i, paint.copy(this.colour).lerp(new THREE.Color(i % 3 === 0 ? 0xffffff : i % 3 === 1 ? 0xffd76a : this.colour.getHex()), 0.6));
    }
    return mesh;
  }

  private poseBits(after: number): void {
    this.bits.visible = after > 0 && after < 6;
    if (!this.bits.visible) return;
    for (const [i, bit] of this.flight.entries()) {
      // Paper: thrown hard, stopped by the air within the second, and then it flutters down.
      const drag = 1.7;
      const gone = (1 - Math.exp(-drag * after)) / drag;
      const terminal = 0.55;
      dummy.position.set(bit.from.x + bit.v.x * gone + Math.sin(after * 2.1 + i) * 0.05, bit.from.y + (bit.v.y + terminal) * gone - terminal * after, bit.from.z + bit.v.z * gone + Math.cos(after * 1.7 + i) * 0.05);
      const resting = dummy.position.y < 0.01;
      if (resting) dummy.position.y = 0.01;
      dummy.rotation.set(resting ? Math.PI / 2 : bit.spin.x * after, bit.spin.y * Math.min(after, 5), resting ? 0 : bit.spin.z * after);
      dummy.scale.setScalar(bit.size);
      dummy.updateMatrix();
      this.bits.setMatrixAt(i, dummy.matrix);
    }
    this.bits.instanceMatrix.needsUpdate = true;
  }

  private heap(): THREE.InstancedMesh {
    const count = Math.min(60, Math.max(12, Math.round(this.options.draw.coins / 12)));
    const coin = this.keep(new THREE.CylinderGeometry(0.05, 0.05, 0.011, 28));
    const mesh = new THREE.InstancedMesh(coin, this.keep(new THREE.MeshStandardMaterial({ color: 0xf2b632, metalness: 0.95, roughness: 0.26 })), count);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    return mesh;
  }

  /** Up in a fountain and round in a ring, or straight to the ring. */
  private poseCoins(after: number, reduced: boolean): void {
    const coins = this.coins;
    if (!coins) return;
    for (let i = 0; i < coins.count; i++) {
      const out = smooth((after - i * 0.008) / 0.8);
      const ring = i % 3;
      const a = i * 2.39996 + (reduced ? 0 : Math.max(0, after) * (0.9 - ring * 0.22));
      const r = (0.13 + ring * 0.11) * out;
      dummy.position.set(Math.cos(a) * r, 0.12 + ring * 0.09 + (reduced ? 0 : Math.sin(after * 2 + i) * 0.02) + Math.sin(out * Math.PI) * 0.35, Math.sin(a) * r);
      dummy.rotation.set(Math.PI / 2, 0, reduced ? a : after * 3 + i);
      dummy.scale.setScalar(Math.max(0.001, out));
      dummy.updateMatrix();
      coins.setMatrixAt(i, dummy.matrix);
    }
    coins.instanceMatrix.needsUpdate = true;
  }
}

/** The box without the boards over its top: what is under the lid is a hole. */
function openTop(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const at = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const corners = index ? Array.from(index.array) : Array.from({ length: at.count }, (_, i) => i);
  const kept: number[] = [];
  for (let i = 0; i < corners.length; i += 3) {
    const [x, y, z] = [corners[i]!, corners[i + 1]!, corners[i + 2]!];
    // The boards that are the top lie wholly within a board's thickness of it; the walls run on down.
    if (Math.min(at.getY(x), at.getY(y), at.getY(z)) > HEIGHT / 2 - 0.06) continue;
    kept.push(x, y, z);
  }
  // They run on up to the lid, which used to lie on the boards that are gone.
  const up = HEIGHT / (HEIGHT - DECKING);
  for (let i = 0; i < at.count; i++) at.setY(i, Math.min(HEIGHT / 2, (at.getY(i) + HEIGHT / 2) * up - HEIGHT / 2));
  geometry.setIndex(kept);
  return geometry;
}

const dummy = new THREE.Object3D();
const FAR = new THREE.Vector3(0, 1.4, 3);

/** The kangaroo on show: standing, and now and then pleased with itself. */
function standing(time: number): PlayerSnapshot {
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

function rayMaterial(colour: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColour: { value: colour }, uTime: { value: 0 }, uPower: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uColour; uniform float uTime; uniform float uPower; varying vec2 vUv;
      void main() {
        float r = length(vUv) * 2.0; float a = atan(vUv.y, vUv.x);
        float fan = 0.5 + 0.5 * sin(a * 9.0 + uTime * 0.35); fan *= 0.6 + 0.4 * sin(a * 5.0 - uTime * 0.22);
        float glow = exp(-r * 3.2) * 0.8 + pow(max(fan, 0.0), 2.0) * exp(-r * 1.9) * 0.55;
        float k = glow * smoothstep(1.0, 0.55, r) * uPower;
        gl_FragColor = vec4(uColour * k, k);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}
