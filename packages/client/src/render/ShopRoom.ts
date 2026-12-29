import * as THREE from 'three';

import { resolveAssetUrl } from './AssetLibrary.js';
import type { LoadedModel } from './AssetLibrary.js';
import { Avatar } from './Avatar.js';
import { FAR, standing } from './CrateReveal.js';
import { loadScan } from './scan.js';
import { softDot } from './treasure.js';

/**
 * The opal shop as a place: an outfitter's with its shelves full, and the player's own kangaroo on a round
 * stand in it, wearing whatever is being looked at (`tools/shop/store.py`).
 *
 * The room's light is worked out once by a path tracer and drawn as one picture a piece, so it is three calls
 * and three reads a pixel. The kangaroo moves, so it is lit as it stands, by lamps where the painted ones hang.
 */
const DIR = '/shop-room/';
const PIECES = ['floor', 'room', 'goods'] as const;
/** Where the kangaroo's feet are: the top of the stand. */
export const STAND = 0.16;
/** How much brighter it is shown than it was lit (`store.py`, WHITE). */
const EXPOSURE = 0.75;
const LAMPS = [new THREE.Vector3(-0.95, 1.72, 0.95), new THREE.Vector3(0.95, 1.72, 0.95)];
/** Seconds to go once round. */
const ROUND = 16;
/** A trail is only drawn behind somebody going somewhere, so to show one it runs where it stands, this fast (m/s). */
const PACE = 1.9;
const SIDE_ON = 1.35;

export interface ShopSet {
  pieces: { name: string; geometry: THREE.BufferGeometry; map: THREE.Texture }[];
  /** What a shiny thing on the stand reflects; not yet filtered for any renderer. */
  probe: THREE.DataTexture;
}

let loading: Promise<ShopSet | null> | null = null;

/** Fetched once and kept; null where any of it is missing, and the kangaroo stands in the dark instead. */
export function loadShop(): Promise<ShopSet | null> {
  loading ??= fetchShop().catch((error: unknown) => {
    console.warn('the shop did not load', error);
    loading = null;
    return null;
  });
  return loading;
}

async function fetchShop(): Promise<ShopSet | null> {
  if (typeof document === 'undefined') return null;
  const [{ GLTFLoader }, { HDRLoader }] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/loaders/HDRLoader.js')]);
  const [shop, probe, ...sheets] = await Promise.all([
    new GLTFLoader().loadAsync(resolveAssetUrl(`${DIR}shop.glb`)),
    new HDRLoader().loadAsync(resolveAssetUrl(`${DIR}probe.hdr`)),
    ...PIECES.map((name) => loadScan(`${DIR}${name}.ktx2`, 'color', { repeat: false, anisotropy: 8 })),
  ]);
  probe.mapping = THREE.EquirectangularReflectionMapping;
  shop.scene.updateMatrixWorld(true);
  const pieces = PIECES.map((name, i) => {
    const node = shop.scene.getObjectByName(name);
    const mesh = (node as THREE.Mesh | undefined)?.isMesh ? (node as THREE.Mesh) : (node?.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh | undefined);
    const map = sheets[i];
    if (!mesh || !map) throw new Error(`the shop has no ${name}`);
    return { name, geometry: mesh.geometry.clone().applyMatrix4(mesh.matrixWorld), map };
  });
  return { pieces, probe };
}

/** The room as it was lit, printed with some of a photograph's contrast: the tone curve after it is a soft one, and washed the boards out. */
function painted(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { tLit: { value: map }, uExposure: { value: EXPOSURE } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tLit; uniform float uExposure; varying vec2 vUv;
      void main() {
        vec3 lit = texture2D(tLit, vUv).rgb * uExposure;
        float y = dot(lit, vec3(0.2126, 0.7152, 0.0722));
        lit = max(vec3(0.0), mix(vec3(y), lit, 1.25)) * (y / (y + 0.07));
        gl_FragColor = vec4(lit, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.DoubleSide,
  });
}

export interface ShopRoomOptions {
  set: ShopSet | null;
  model?: Promise<LoadedModel | null>;
  detail?: NonNullable<Parameters<Avatar['attachModel']>[1]>;
  /** Reduced motion: it turns only when it is turned. */
  reduced: boolean;
}

export class ShopRoom {
  readonly group = new THREE.Group();
  private readonly turning = new THREE.Group();
  private readonly avatar = new Avatar('kangaroo', true);
  private readonly spare: { dispose(): void }[] = [];
  private worn = '';
  private wearing: Record<string, string> = {};
  private time = 0;
  private yaw = 0.35;
  /** Left alone this long, it goes round again. */
  private held = 0;
  private gone = false;
  private running = false;
  /** How far it would have gone from the stand by now, in the room. */
  private readonly run = new THREE.Vector3();

  constructor(private readonly options: ShopRoomOptions) {
    const { set } = options;
    for (const { name, geometry, map } of set?.pieces ?? []) {
      const mesh = new THREE.Mesh(geometry, this.keep(painted(map)));
      mesh.name = `shop-${name}`;
      this.group.add(mesh);
    }
    for (const at of LAMPS) {
      const lamp = this.keep(new THREE.PointLight(new THREE.Color(1, 0.72, 0.42), 4, 0, 2));
      lamp.position.copy(at);
      this.group.add(lamp);
    }
    // The window, to its left.
    const day = this.keep(new THREE.DirectionalLight(new THREE.Color(0.8, 0.9, 1), 1.1));
    day.position.set(-2.4, 1.7, 1.1);
    this.group.add(day, day.target);
    if (set) {
      // The stand is painted, so nothing falls on it by itself.
      const under = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(1.05, 1.05).rotateX(-Math.PI / 2)), this.keep(new THREE.MeshBasicMaterial({ map: this.keep(softDot()), color: 0x000000, transparent: true, opacity: 0.8, depthWrite: false })));
      under.position.y = STAND + 0.004;
      this.group.add(under);
    }
    this.turning.position.y = STAND;
    this.turning.add(this.avatar.group);
    this.group.add(this.turning);
    void options.model?.then((model) => {
      if (!model || this.gone) return;
      // Its sockets are measured as it stands in the world, so it stands there meanwhile.
      this.avatar.group.removeFromParent();
      this.avatar.attachModel(model, options.detail ?? 'lite');
      this.avatar.setCosmetics({ ...this.wearing });
      this.turning.add(this.avatar.group);
    });
    this.update(0);
  }

  /** Put these on it, with whatever is worn behind turned to be seen first. Nothing happens if they are on already. */
  wear(cosmetics: Record<string, string>, behind = false): void {
    const key = JSON.stringify(Object.entries(cosmetics).sort());
    if (key === this.worn) return;
    const first = this.worn === '';
    this.worn = key;
    this.wearing = { ...cosmetics };
    this.avatar.setCosmetics({ ...cosmetics });
    this.running = behind && Boolean(cosmetics['trail']);
    if (this.running) this.face(SIDE_ON);
    else if (!first) this.face(behind ? Math.PI - 0.6 : 0.35);
  }

  /** Turned by hand. */
  turn(by: number): void {
    this.face(this.yaw + by);
  }

  update(dt: number): void {
    this.time += dt;
    this.held = Math.max(0, this.held - dt);
    if (this.held === 0 && !this.options.reduced) this.yaw += (dt * Math.PI * 2) / ROUND;
    this.turning.rotation.y = this.yaw;
    const pose = standing(this.options.reduced ? 0 : this.time);
    if (this.running) {
      // It is where its run has taken it while the trail is laid, and back on the stand to be drawn: the
      // trail is made in its own frame, so it comes back with it.
      const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
      this.run.x += sin * PACE * dt;
      this.run.z += cos * PACE * dt;
      Object.assign(pose, { x: this.run.x * cos - this.run.z * sin, z: this.run.x * sin + this.run.z * cos, vz: PACE });
    }
    this.avatar.update(pose, dt, FAR);
    this.avatar.group.position.set(0, 0, 0);
    this.avatar.setMarks(false);
  }

  /** Whether something is over its head or behind it, and has to be stood back from. */
  get wide(): boolean {
    return this.running || Boolean(this.wearing['effect']);
  }

  get facing(): number {
    return this.yaw;
  }

  dispose(): void {
    this.gone = true;
    this.group.removeFromParent();
    this.avatar.dispose();
    for (const thing of this.spare) thing.dispose();
  }

  private face(yaw: number): void {
    this.yaw = yaw;
    this.held = 3;
  }

  private keep<T extends { dispose(): void }>(thing: T): T {
    this.spare.push(thing);
    return thing;
  }
}
