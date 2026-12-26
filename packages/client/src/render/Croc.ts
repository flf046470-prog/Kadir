import * as THREE from 'three';
import type { EntitySnapshot } from '@kc/core';
import { wearCoat } from './coat.js';
import { fbm } from './noise.js';

/**
 * The crocodile of Croc Crossing: a saltie, low in the water, its back and eyes out and the rest a
 * shape under the surface. Built here as one skin drawn along a set of cross-sections.
 *
 * The simulation sends where it is and nothing more. Which way it faces, how fast its tail beats and
 * whether its mouth is open are all read from how it moves.
 */

/** Metres, nose to tail; the simulation's point is `CROC_NOSE` behind the nose. */
export const CROC_LENGTH = 3.6;
export const CROC_NOSE = 1.3;
/** How far over the simulation's point the water is (`CROC_DRAUGHT` in the mode). */
export const CROC_WATERLINE = 0.12;
/** Where the jaws are hinged. */
const HINGE = 0.62;

/** Along it from the tail's tip, 0..1: half its width, how far up from its middle, how far down. */
const SECTIONS: readonly (readonly [number, number, number, number])[] = [
  [0, 0.008, 0.03, 0.02], [0.1, 0.03, 0.11, 0.05], [0.24, 0.07, 0.17, 0.1], [0.38, 0.15, 0.2, 0.15], [0.46, 0.27, 0.22, 0.2],
  [0.58, 0.36, 0.235, 0.27], [0.69, 0.3, 0.22, 0.22], [0.745, 0.2, 0.19, 0.17], [0.79, 0.23, 0.2, 0.15], [0.835, 0.215, 0.21, 0.13],
  [0.87, 0.16, 0.145, 0.11], [0.91, 0.115, 0.105, 0.09], [0.955, 0.1, 0.09, 0.075], [0.98, 0.108, 0.105, 0.07], [0.995, 0.07, 0.08, 0.05], [1, 0.005, 0.04, 0.005],
];

function section(t: number): [number, number, number] {
  let i = 1;
  while (i < SECTIONS.length - 1 && (SECTIONS[i] as readonly number[])[0]! < t) i++;
  const a = SECTIONS[i - 1] as readonly [number, number, number, number];
  const b = SECTIONS[i] as readonly [number, number, number, number];
  const f = THREE.MathUtils.smoothstep(t, a[0], b[0]) * 0.5 + THREE.MathUtils.clamp((t - a[0]) / (b[0] - a[0]), 0, 1) * 0.5;
  return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
}

const HIDE = new THREE.Color(0x474a2b);
const HIDE_DARK = new THREE.Color(0x23271a);
const BELLY = new THREE.Color(0xb3a87c);
const MOUTH = new THREE.Color(0x3a1512);
const TOOTH = new THREE.Color(0xece3c6);
const EYE = new THREE.Color(0xb98a1e);
const PUPIL = new THREE.Color(0x0a0a08);

/** The whole animal at rest, nose along +Z, about the simulation's point. */
export function crocGeometry(rings = 110, sides = 36): THREE.BufferGeometry {
  const positions: number[] = [];
  const colours: number[] = [];
  const index: number[] = [];
  /** Which jaw each point belongs to: 1 the upper, -1 the lower. */
  const jaws: number[] = [];
  const c = new THREE.Color();
  const put = (x: number, y: number, z: number, colour: THREE.Color, jaw = y >= 0 ? 1 : -1): number => {
    jaws.push(jaw);
    positions.push(x, y, z);
    colours.push(colour.r, colour.g, colour.b);
    return positions.length / 3 - 1;
  };
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const [w, up, down] = section(t);
    const z = t * CROC_LENGTH - (CROC_LENGTH - CROC_NOSE);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const [ca, sa] = [Math.cos(a), Math.sin(a)];
      let x = w * Math.sign(ca) * Math.abs(ca) ** 0.8;
      let y = sa >= 0 ? up * sa ** 0.85 : -down * (-sa) ** 0.85;
      // Ridges of bone down the back, four rows on the body drawing in to one crest along the tail.
      let ridge = 0;
      if (sa > 0.25 && t > 0.03 && t < 0.77) {
        const beat = (z / 0.105) % 1;
        const tooth = 1 - ((beat + 1) % 1);
        const rows = t < 0.3 ? [0] : t < 0.44 ? [-0.45, 0.45] : [-0.68, -0.24, 0.24, 0.68];
        for (const row of rows) ridge += Math.exp(-(((x / (w || 1) - row) / 0.13) ** 2)) * tooth;
        y += ridge * (t < 0.3 ? 0.055 : 0.026);
      }
      const n = fbm(((a / (Math.PI * 2)) % 1) * 1, (t * 2.4) % 1, { octaves: 3, frequency: 7, lacunarity: 2, gain: 0.5 }, 11);
      c.copy(HIDE).lerp(HIDE_DARK, THREE.MathUtils.clamp((n - 0.42) * 2.6 + 0.35 + (Math.sin(z * 9) > 0.5 && t < 0.7 ? 0.35 : 0) + ridge * 0.25, 0, 1));
      c.lerp(BELLY, THREE.MathUtils.smoothstep(-sa, 0.15, 0.75));
      // The line of the mouth, which is what opens.
      if (t > 0.83 && t < 0.998 && Math.abs(sa) < 0.1) c.copy(MOUTH);
      if (t > 0.83) x *= 1 + 0.03 * Math.sin(z * 40);
      put(x, y, z, c);
    }
  }
  // Wound so that outward is round the body and then towards the nose.
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sides; s++) {
      const a = r * sides + s;
      const b = r * sides + ((s + 1) % sides);
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const blob = (at: THREE.Vector3, size: THREE.Vector3, turn: THREE.Euler, colour: (v: THREE.Vector3) => THREE.Color, w = 12, h = 8): void => {
    const g = new THREE.SphereGeometry(1, w, h);
    const p = g.getAttribute('position');
    const q = new THREE.Quaternion().setFromEuler(turn);
    const base = positions.length / 3;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const col = colour(v);
      v.multiply(size).applyQuaternion(q).add(at);
      put(v.x, v.y, v.z, col);
    }
    for (const i of (g.index as THREE.BufferAttribute).array) index.push(base + i);
    g.dispose();
  };
  for (const side of [-1, 1]) {
    // Brow and eye, high on the skull: with the nostrils, all of it that has to be out of the water.
    blob(new THREE.Vector3(side * 0.1, 0.185, 0.72), new THREE.Vector3(0.058, 0.05, 0.085), new THREE.Euler(), () => HIDE_DARK);
    blob(new THREE.Vector3(side * 0.128, 0.2, 0.735), new THREE.Vector3(0.036, 0.034, 0.038), new THREE.Euler(), (v) => (Math.abs(v.z) < 0.28 && v.x * side > 0.3 ? PUPIL : EYE), 20, 12);
    blob(new THREE.Vector3(side * 0.045, 0.095, 1.235), new THREE.Vector3(0.032, 0.026, 0.04), new THREE.Euler(), () => HIDE_DARK);
    // Legs folded back along the body: a crocodile swims with its tail.
    for (const [z, len] of [[0.02, 0.24], [-0.72, 0.32]] as const) {
      const hip = new THREE.Vector3(side * 0.34, -0.1, z);
      blob(hip, new THREE.Vector3(0.085, 0.085, len * 0.72), new THREE.Euler(0.2, -side * 0.55, 0), () => HIDE);
      blob(new THREE.Vector3(side * 0.47, -0.17, z - len * 0.95), new THREE.Vector3(0.055, 0.05, len * 0.55), new THREE.Euler(0.1, side * 0.3, 0), () => HIDE);
      blob(new THREE.Vector3(side * 0.42, -0.19, z - len * 1.45), new THREE.Vector3(0.075, 0.018, 0.1), new THREE.Euler(), () => HIDE_DARK);
    }
    // Teeth, from both jaws, outside the lips as a crocodile's are.
    for (let i = 0; i < 13; i++) {
      const t = 0.872 + i * 0.0093;
      const [w] = section(t);
      const z = t * CROC_LENGTH - (CROC_LENGTH - CROC_NOSE);
      const down = i % 2 === 0;
      const big = 0.02 + 0.014 * ((i * 7) % 3 === 0 ? 1 : 0);
      const x = side * w * 1.0;
      const y0 = down ? 0.014 : -0.014;
      const tip = put(x * 1.01, y0 + (down ? -big : big) * 1.5, z, TOOTH, down ? 1 : -1);
      const ring = [0, 1, 2, 3].map((k) => put(x + Math.cos((k * Math.PI) / 2) * 0.009, y0, z + Math.sin((k * Math.PI) / 2) * 0.009, TOOTH, down ? 1 : -1));
      for (let k = 0; k < 4; k++) {
        const [a, b] = [ring[k] as number, ring[(k + 1) % 4] as number];
        if (down) index.push(tip, a, b);
        else index.push(tip, b, a);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  g.setAttribute('jaw', new THREE.Float32BufferAttribute(jaws, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export class CrocView {
  readonly mesh: THREE.Mesh;
  private readonly swim = { value: 0 };
  private readonly bend = { value: 0 };
  private readonly gape = { value: 0 };
  private yaw: number | null = null;
  private last: THREE.Vector3 | null = null;
  private speed = 0;

  constructor(shadows: boolean, lite = false) {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0 });
    wearCoat(material, 'scales');
    // Wet hide.
    material.roughness = 0.42;
    const coat = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      coat.call(material, shader, renderer);
      Object.assign(shader.uniforms, { uSwim: this.swim, uBend: this.bend, uGape: this.gape });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float jaw;\nuniform float uSwim;\nuniform float uBend;\nuniform float uGape;')
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        {
          float back = clamp( ( 0.6 - position.z ) / 2.9, 0.0, 1.0 );
          transformed.x += sin( uSwim + position.z * 2.1 ) * uBend * ( back * back + 0.04 );
          float ahead = max( 0.0, position.z - ${HINGE.toFixed(2)} );
          transformed.y += ahead * uGape * ( jaw > 0.0 ? 0.36 : -0.16 );
        }`);
    };
    material.customProgramCacheKey = () => 'croc';
    this.mesh = new THREE.Mesh(crocGeometry(lite ? 72 : 110, lite ? 24 : 36), material);
    this.mesh.castShadow = shadows;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Metres a second, and where: null when there is none about. */
  get wake(): { at: THREE.Vector3; speed: number } | null {
    return this.mesh.visible ? { at: this.mesh.position, speed: this.speed } : null;
  }

  update(entities: readonly EntitySnapshot[], dt: number): void {
    const croc = entities.find((e) => e.kind === 'body' && e.gadgetId === 'croc' && e.y > -50);
    this.mesh.visible = croc !== undefined;
    if (!croc) {
      this.last = null;
      this.yaw = null;
      return;
    }
    const here = this.mesh.position.set(croc.x, croc.y, croc.z);
    const step = Math.min(0.1, Math.max(dt, 1e-3));
    if (this.last) {
      const dx = here.x - this.last.x;
      const dz = here.z - this.last.z;
      const moved = Math.hypot(dx, dz);
      if (moved < 1.5) {
        this.speed += (moved / step - this.speed) * Math.min(1, step * 6);
        if (moved > 0.002) {
          const want = Math.atan2(dx, dz);
          const from: number = this.yaw ?? want;
          const turn = Math.atan2(Math.sin(want - from), Math.cos(want - from));
          this.yaw = from + turn * Math.min(1, step * 7);
        }
      }
    }
    this.last = (this.last ?? new THREE.Vector3()).copy(here);
    const hunting = THREE.MathUtils.clamp((this.speed - 2.6) / 1.2, 0, 1);
    this.swim.value += step * (2.4 + this.speed * 1.9);
    this.bend.value = 0.16 + 0.05 * Math.min(4, this.speed);
    this.gape.value += (hunting - this.gape.value) * Math.min(1, step * 5);
    this.mesh.rotation.set(-0.05 * hunting, this.yaw ?? 0, 0);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
