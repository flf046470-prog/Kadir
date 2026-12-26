import * as THREE from 'three';
import { fbm, ridged } from './noise.js';

/** Bark for a log lying in the round: furrows along it, tileable. (The trees wear the level's own.) */
export function barkTexture(size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const furrow = ridged(u * 3, v, { octaves: 3, frequency: 3, lacunarity: 2, gain: 0.5 }, 7);
      const tone = fbm(u, v, { octaves: 3, frequency: 4, lacunarity: 2, gain: 0.5 }, 19);
      const k = 0.35 + 0.45 * furrow + 0.35 * tone;
      const i = (y * size + x) * 4;
      data[i] = Math.min(255, 128 * k);
      data[i + 1] = Math.min(255, 98 * k);
      data[i + 2] = Math.min(255, 72 * k);
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
