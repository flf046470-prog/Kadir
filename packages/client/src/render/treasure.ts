import * as THREE from 'three';

import { resolveAssetUrl } from './AssetLibrary.js';
import { loadScan } from './scan.js';

/**
 * What a crate is opened with: the chest, its gold and the hut they stand in (`tools/treasure/`).
 *
 * The hut's light is worked out once, by a path tracer, into two pictures of it: by its lantern and the moon
 * with the chest shut, and what a white light in the open chest adds. Drawing it is two reads a pixel, so a
 * headset gets the bounced light, the soft shadows and the moon on the floor for the price of none. The chest,
 * the coins and the kangaroo move, so they are lit as they stand, by lamps where the painted ones are and by
 * `probe.hdr`, the hut as it is seen from the chest.
 */
export const DIR = '/treasure/';

/** The lantern's flame, the middle of the window, and where the moon through it lands. */
export const FLAME = new THREE.Vector3(-0.98, 1.295, 0.72);
export const WINDOW = new THREE.Vector3(1.07, 1.57, -1.25);
export const MOONLIT = new THREE.Vector3(0.62, 0, 0.5);
/** The pictures are packed with this much light as white (`hut.py`, WHITE); the room is then shown this much brighter than it was lit. */
const WHITE = { lamp: 0.42, glow: 0.3 };
export const EXPOSURE = 2;
/** The room beside what is in it: held back, so that the chest and whoever stands by it are what is looked at. */
const ROOM = 0.8;

export type TreasureDetail = 'full' | 'lite';

export interface Treasure {
  hut: Record<'floor' | 'room' | 'props', { geometry: THREE.BufferGeometry; lamp: THREE.Texture; glow: THREE.Texture }>;
  /** The chest's nodes, shut: `bottom`, `lid` turning on its hinge with `lock` hung from it, two handles. Cloned by whoever draws it. */
  chest: THREE.Object3D;
  chestMaps: PbrMaps;
  coinMaps: PbrMaps;
  /** Where each coin lies in the chest, the top ones first: seven numbers a coin. */
  coins: Float32Array;
  /** What a shiny thing in the hut reflects; not yet filtered for any renderer. */
  probe: THREE.DataTexture;
}

export interface PbrMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  data: THREE.Texture;
}

const loading = new Map<TreasureDetail, Promise<Treasure | null>>();

/** Fetched once and kept; null where any of it is missing, and a plain chest is drawn instead. */
export function loadTreasure(detail: TreasureDetail): Promise<Treasure | null> {
  let entry = loading.get(detail);
  if (!entry) {
    entry = fetchTreasure(detail).catch((error: unknown) => {
      console.warn('the hut did not load', error);
      loading.delete(detail);
      return null;
    });
    loading.set(detail, entry);
  }
  return entry;
}

async function fetchTreasure(detail: TreasureDetail): Promise<Treasure | null> {
  if (typeof document === 'undefined') return null;
  const [{ GLTFLoader }, { HDRLoader }] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/loaders/HDRLoader.js')]);
  const at = (name: string): string => resolveAssetUrl(DIR + name);
  const picture = async (name: string, kind: 'color' | 'normal' | 'data', anisotropy = 8): Promise<THREE.Texture> => {
    const texture = await loadScan(`${DIR}${name}.ktx2`, kind, { repeat: false, anisotropy });
    if (!texture) throw new Error(`${name} is missing`);
    return texture;
  };
  const pbr = async (name: string): Promise<PbrMaps> => {
    const [map, normalMap, data] = await Promise.all([picture(`${name}_color`, 'color'), picture(`${name}_normal`, 'normal'), picture(`${name}_data`, 'data')]);
    return { map, normalMap, data };
  };
  const gltf = new GLTFLoader();
  const [hut, chest, chestMaps, coinMaps, coins, probe, ...sheets] = await Promise.all([
    gltf.loadAsync(at('hut.glb')),
    gltf.loadAsync(at(`chest-${detail}.glb`)),
    pbr('chest'),
    pbr('coin'),
    fetch(at('coins.bin')).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('coins.bin')))),
    new HDRLoader().loadAsync(at('probe.hdr')),
    ...PIECES.flatMap((piece) => [picture(`hut_${piece}_lamp`, 'color'), picture(`hut_${piece}_glow`, 'color')]),
  ]);
  probe.mapping = THREE.EquirectangularReflectionMapping;
  const pieces = PIECES.map((piece, i) => {
    let geometry: THREE.BufferGeometry | null = null;
    hut.scene.updateMatrixWorld(true);
    hut.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !(mesh.name === piece || mesh.parent?.name === piece)) return;
      geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    });
    if (!geometry) throw new Error(`hut.glb has no ${piece}`);
    return [piece, { geometry, lamp: sheets[i * 2]!, glow: sheets[i * 2 + 1]! }] as const;
  });
  return { hut: Object.fromEntries(pieces) as unknown as Treasure['hut'], chest: chest.scene, chestMaps, coinMaps, coins: new Float32Array(coins), probe };
}

const PIECES = ['floor', 'room', 'props'] as const;

/** The room, its flame, and nothing that moves but the light. */
export class Hut {
  readonly group = new THREE.Group();
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly flame: THREE.Sprite;
  private readonly halo: THREE.Sprite;

  constructor(treasure: Treasure) {
    for (const piece of PIECES) {
      const { geometry, lamp, glow } = treasure.hut[piece];
      const material = new THREE.ShaderMaterial({
        uniforms: { tLamp: { value: lamp }, tGlow: { value: glow }, uLamp: { value: 1 }, uGlow: { value: new THREE.Color(0) } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform sampler2D tLamp; uniform sampler2D tGlow; uniform float uLamp; uniform vec3 uGlow; varying vec2 vUv;
          void main() {
            vec3 lit = texture2D(tLamp, vUv).rgb * uLamp + texture2D(tGlow, vUv).rgb * uGlow;
            // An eye that has been looking at the lantern: what is dim falls away sooner than it does for the camera it was painted by.
            float y = dot(lit, vec3(0.2126, 0.7152, 0.0722));
            gl_FragColor = vec4(lit * (y / (y + 0.09)), 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        side: THREE.DoubleSide,
      });
      this.materials.push(material);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `hut-${piece}`;
      this.group.add(mesh);
    }
    const glow = softDot();
    const sprite = (colour: THREE.Color, w: number, h: number): THREE.Sprite => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: colour, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
      s.scale.set(w, h, 1);
      s.position.copy(FLAME);
      this.group.add(s);
      return s;
    };
    this.flame = sprite(new THREE.Color(9, 4.6, 1.5), 0.034, 0.06);
    this.halo = sprite(new THREE.Color(0.5, 0.2, 0.06), 0.62, 0.62);
  }

  /** `lamp` 0-1 is how far the lantern is up; `glow` the light standing in the chest. */
  light(lamp: number, glow: THREE.Color, power: number, time: number): number {
    // A wick in still air: it breathes, and now and then it ducks.
    const breath = 1 + 0.035 * Math.sin(time * 7.3) * Math.sin(time * 2.9 + 1) - 0.07 * Math.max(0, Math.sin(time * 1.7 + 2)) ** 24;
    const up = lamp * breath;
    for (const material of this.materials) {
      material.uniforms.uLamp!.value = WHITE.lamp * EXPOSURE * ROOM * up;
      (material.uniforms.uGlow!.value as THREE.Color).copy(glow).multiplyScalar(WHITE.glow * EXPOSURE * power);
    }
    this.flame.scale.set(0.034, 0.06 * breath ** 3, 1);
    this.flame.material.opacity = up;
    this.halo.material.opacity = up;
    return up;
  }

  dispose(): void {
    for (const material of this.materials) material.dispose();
    this.flame.material.map?.dispose();
    this.flame.material.dispose();
    this.halo.material.dispose();
  }
}

/** A round, soft spot of light. */
export function softDot(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.min(1, Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2));
      const v = Math.round(255 * (1 - r) ** 2 * (1 - r * r * 0.4));
      data.set([v, v, v, v], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Struck gold: a kangaroo on one face and a boomerang on the other, side by side on one sheet. */
export const COIN = { radius: 0.023, thick: 0.0034 };
export function coinGeometry(sides: number): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(COIN.radius, COIN.radius, COIN.thick, sides);
  const uv = geometry.getAttribute('uv');
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < uv.count; i++) {
    const y = normal.getY(i);
    // The caps' photographs were not turned over for the graphics chip, so v runs down; the edge is bare gold.
    if (y > 0.5) uv.setXY(i, uv.getX(i) * 0.5, 1 - uv.getY(i));
    else if (y < -0.5) uv.setXY(i, 0.5 + uv.getX(i) * 0.5, uv.getY(i));
    else uv.setXY(i, 0.25, 0.04 + 0.01 * uv.getY(i));
  }
  return geometry;
}

export function pbrMaterial({ map, normalMap, data }: PbrMaps): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ map, normalMap, aoMap: data, roughnessMap: data, metalnessMap: data, metalness: 1, roughness: 1 });
}
