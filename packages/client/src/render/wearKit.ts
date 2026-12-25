import * as THREE from 'three';

import type { CosmeticFrame } from './cosmetics.js';
import { sewn } from './wearCloth.js';
import type { BodyForm } from './wearForm.js';

export interface Colors {
  main: number;
  accent: number;
}

/** Makes what a cosmetic is drawn with, and remembers it to be given back. */
export class Kit {
  readonly geometries: THREE.BufferGeometry[] = [];
  readonly materials: THREE.Material[] = [];

  geo<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry);
    return geometry;
  }

  own<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  mat(color: number, options: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    return this.own(new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.7, metalness: 0, ...options }));
  }

  basic(options: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial {
    return this.own(new THREE.MeshBasicMaterial(options));
  }

  mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    return mesh;
  }

  /** Parts of one material as one mesh, which is one draw call. */
  sew(parts: readonly THREE.BufferGeometry[], material: THREE.Material): THREE.Mesh {
    if (!this.materials.includes(material)) this.own(material);
    const mesh = new THREE.Mesh(this.geo(sewn(parts)), material);
    mesh.castShadow = true;
    return mesh;
  }
}

/** Something cut to the body it is worn on, in the body's own metres (`wearForm.ts`). */
export type Fitted = (
  kit: Kit,
  colors: Colors,
  form: BodyForm,
) => { parts: THREE.Object3D[]; hair?: (p: THREE.Vector3) => number; animate?: (frame: CosmeticFrame) => void };

/** Darker or lighter than `color` by `amount` (−1..1), for an accent the catalog does not give. */
export function shade(color: number, amount: number): number {
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, THREE.MathUtils.clamp(hsl.l + amount, 0, 1));
  return c.getHex();
}

/** A catalog colour as a dye takes: the same hue, with less of it and less light than a screen has. */
export function dyed(color: number, much = 0.7, light = 0.75): number {
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s * much, hsl.l * light);
  return c.getHex();
}
