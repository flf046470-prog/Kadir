import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer/meshopt_simplifier.module.js';

/**
 * The same shape with fewer triangles, for somebody too far off to see which went.
 *
 * Its corners are some of the shape's own, with their own light, colour and place in the picture on them, and none
 * is moved. Edges that are open stay as they are, so a piece of ground still meets the next piece of it.
 */
let ready = false;
/** Settled when shapes can be made plainer. Until then, or with no WebAssembly, everybody sees the whole shape. */
export const plainerReady: Promise<void> = MeshoptSimplifier.supported
  ? MeshoptSimplifier.ready.then(
      () => void (MeshoptSimplifier.useExperimentalFeatures = ready = true),
      () => undefined,
    )
  : Promise.resolve();

/** How much a corner's normal and colour count beside its place, where 1 m is 1. */
const NORMAL_WEIGHT = 0.05;
const COLOUR_WEIGHT = 0.1;

/**
 * The triangles of `geometry` that are left, about `off` metres at most from where they were (a third more was
 * measured on bumpy ground), or null if fewer than a quarter of them would go.
 */
export function plainerIndex(geometry: THREE.BufferGeometry, share: number, off: number): Uint32Array | null {
  const index = geometry.getIndex();
  const at = geometry.getAttribute('position');
  if (!ready || !index) return null;
  const positions = new Float32Array(at.count * 3);
  const extra = [geometry.getAttribute('normal'), geometry.getAttribute('color')].filter(Boolean);
  const beside = new Float32Array(at.count * 6);
  for (let i = 0; i < at.count; i++) {
    positions.set([at.getX(i), at.getY(i), at.getZ(i)], i * 3);
    extra.forEach((a, k) => beside.set([a.getX(i), a.getY(i), a.getZ(i)], i * 6 + k * 3));
  }
  const second = geometry.getAttribute('normal') ? COLOUR_WEIGHT : 0;
  const first = second ? NORMAL_WEIGHT : COLOUR_WEIGHT;
  const weights = [first, first, first, second, second, second];
  const target = Math.floor((index.count * share) / 3) * 3;
  const [left] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(index.array), positions, 3, beside, 6, weights, null, target, off, ['LockBorder', 'ErrorAbsolute']);
  return left.length > 0 && left.length <= index.count * 0.75 ? left : null;
}

/** `geometry` with fewer triangles and only the corners they use, or null as `plainerIndex`. */
export function plainer(geometry: THREE.BufferGeometry, share: number, off: number): THREE.BufferGeometry | null {
  const left = plainerIndex(geometry, share, off);
  return left && packed(geometry, left);
}

/** Only the corners that `corners` names, renumbered: a batch copies whole geometries. */
export function packed(geometry: THREE.BufferGeometry, corners: ArrayLike<number>): THREE.BufferGeometry {
  const renamed = new Map<number, number>();
  const picked: number[] = [];
  const piece = new THREE.BufferGeometry();
  piece.setIndex(
    Array.from(corners, (corner) => {
      let to = renamed.get(corner);
      if (to === undefined) {
        to = picked.length;
        renamed.set(corner, to);
        picked.push(corner);
      }
      return to;
    }),
  );
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const { itemSize, normalized } = attribute;
    const from = attribute.array;
    const Kind = from.constructor as new (length: number) => THREE.TypedArray;
    const to = new Kind(picked.length * itemSize);
    picked.forEach((corner, i) => {
      for (let k = 0; k < itemSize; k++) to[i * itemSize + k] = from[corner * itemSize + k] as number;
    });
    piece.setAttribute(name, new THREE.BufferAttribute(to, itemSize, normalized));
  }
  return piece;
}
