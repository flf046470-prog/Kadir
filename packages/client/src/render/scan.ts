import * as THREE from 'three';
import { resolveAssetUrl } from './AssetLibrary.js';

/**
 * Photographed textures that stay compressed on the graphics chip (KTX2, Basis Universal).
 *
 * A JPEG is only small on the way here: 1024² with its mipmaps is 5.6 MB once it is a texture, and a
 * surface has three. The same picture as KTX2 is a quarter of the download and about 0.7 MB in memory,
 * because the chip reads it squeezed (ASTC or ETC2 on a headset, BC7 on a PC). That is what lets the
 * ground a headset player has their hands on be sharp: eyes are 80 cm over it.
 *
 * Files are made by `scripts/scan.mjs`. The transcoder in `public/basis` is three.js's own, fetched
 * with the first KTX2 file and never before.
 */
export type ScanKind = 'color' | 'normal' | 'data';

interface Ktx2 {
  loadAsync(url: string): Promise<THREE.Texture>;
}

let renderer: THREE.WebGLRenderer | null = null;
let ktx2: Promise<Ktx2> | null = null;
const cache = new Map<string, Promise<THREE.Texture | null>>();

/** Which squeezed formats this device reads is a question for its renderer. Called once, when there is one. */
export function prepareScans(on: THREE.WebGLRenderer): void {
  renderer = on;
}

/** The loader itself, for `GLTFLoader.setKTX2Loader`; null where there is nothing to decode with. */
export function ktx2Loader(): Promise<Ktx2> | null {
  if (!renderer || typeof document === 'undefined') return null;
  const on = renderer;
  ktx2 ??= import('three/addons/loaders/KTX2Loader.js').then(({ KTX2Loader }) => new KTX2Loader().setTranscoderPath(resolveAssetUrl('/basis/')).detectSupport(on));
  return ktx2;
}

/**
 * One photograph, shared by whoever asks for it; null under Node and when the file is missing, so a
 * caller keeps the look it already had. Repeats unless told not to.
 *
 * A squeezed texture cannot be turned over as it is uploaded, so `flipY` means nothing here: a file for
 * the world's triplanar surfaces is made with `--flip`, one for a model's own UVs without.
 */
export function loadScan(url: string, kind: ScanKind, { repeat = true, anisotropy = 4 } = {}): Promise<THREE.Texture | null> {
  let entry = cache.get(url);
  if (!entry) {
    const loader = ktx2Loader();
    if (!loader) return Promise.resolve(null);
    entry = loader
      .then((l) => l.loadAsync(resolveAssetUrl(url)))
      .then((texture) => {
        texture.wrapS = texture.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        texture.anisotropy = anisotropy;
        texture.colorSpace = kind === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.needsUpdate = true;
        return texture;
      })
      .catch((error: unknown) => {
        console.warn(`${url} did not load`, error);
        return null;
      });
    cache.set(url, entry);
  }
  return entry;
}
