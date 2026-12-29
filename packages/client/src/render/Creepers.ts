import * as THREE from 'three';
import { fractalNoise2, makeRaycastResult, valueNoise2 } from '@kc/core';
import type { LevelDef } from '@kc/core';
import { LeafMesh } from './Trees.js';
import { rockHash } from './rockFace.js';
import { worldOf } from './solids.js';

/**
 * What hangs down a forest cliff: curtains of creeper off its edge and scrub along its top.
 *
 * It grows on the drawn rock itself, triangle by triangle, out of the same leaves as the trees and into
 * the same mesh, so it is no draw call. It comes no lower than `HANGS_TO` over the ground in front:
 * nothing of it can be held, and nobody can stand behind it.
 */
export const HANGS_TO = 3;
/** The longest a curtain hangs, metres. */
const LONGEST = 11;
/** How much further down it comes in a corner. */
const CORNERS = 9;
const SALT = 0x76696e65;

/** Leaf cards for the walls of `cliffs`, whose crest is at `crest(x, z)`. `share` is how many of them, 0 to 1, and `size` how large each is: fewer have to be larger. Without `tops`, nothing grows where somebody may stand. */
export function buildCreepers(level: Pick<LevelDef, 'colliders' | 'seed'>, cliffs: THREE.BufferGeometry, crest: (x: number, z: number) => number, share: number, size = 1, tops = true): THREE.BufferGeometry | null {
  const seed = level.seed ^ SALT;
  const leaves = new LeafMesh();
  const world = worldOf(level);
  const ray = makeRaycastResult();
  const at = cliffs.getAttribute('position');
  const index = cliffs.getIndex() as THREE.BufferAttribute;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const [p, out, along, face, lit] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const cornered = (from: THREE.Vector3, facing: THREE.Vector3, way: number): boolean => {
    world.raycast(ray, { x: from.x + facing.x * 0.6, y: from.y, z: from.z + facing.z * 0.6 }, { x: -facing.z * way, y: 0, z: facing.x * way }, 1.5);
    return ray.hit;
  };
  for (let t = 0; t < index.count; t += 3) {
    a.fromBufferAttribute(at, index.getX(t));
    b.fromBufferAttribute(at, index.getX(t + 1));
    c.fromBufferAttribute(at, index.getX(t + 2));
    out.subVectors(b, a).cross(p.subVectors(c, a));
    const area = out.length() / 2;
    // The far side of a wall is two triangles from its foot to its crest, and nobody sees it.
    if (area < 1e-3 || area > 40) continue;
    out.normalize();
    if (out.y < -0.3) continue;
    const top = out.y > 0.7;
    if (top && !tops) continue;
    const wanted = area * (top ? 0.8 : 1.5) * share;
    const n = Math.floor(wanted + rockHash(seed, t, 1));
    for (let k = 0; k < n; k++) {
      let [u, v] = [rockHash(seed, t, k * 7 + 2), rockHash(seed, t, k * 7 + 3)];
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      p.copy(a).addScaledVector(b, u).addScaledVector(c, v).addScaledVector(a, -u - v);
      // Thick in some places and bare rock between: where, and how far down, is a matter of the place.
      const place = fractalNoise2(seed, p.x, p.z, 17, 3, 0.55);
      const strand = 0.5 + 0.5 * valueNoise2(seed ^ 5, p.x / 1.9, p.z / 1.9);
      const down = crest(p.x, p.z) - p.y;
      const hangs = LONGEST * Math.max(0, place + 0.05) * 2.1 * (0.25 + 0.75 * strand);
      if (top ? place < -0.05 || down > 1.5 : down > hangs + CORNERS) continue;
      const w = rockHash(seed, t, k * 7 + 4);
      const long = (1.2 + 1.1 * w) * size;
      if (!top) {
        // Under the stem, and either side of it as far as the spray may lean: room for a head. And
        // somebody has to be able to see it: over the void there is only the back of the wall.
        const clear = HANGS_TO + 1 + long * 1.12;
        const under = (off: number, aside: number, far: number): boolean => {
          world.raycast(ray, { x: p.x + out.x * off - out.z * aside, y: p.y, z: p.z + out.z * off + out.x * aside }, { x: 0, y: -1, z: 0 }, far);
          return ray.hit;
        };
        if ([0, 0.4, -0.4, 0.8, -0.8].some((aside) => under(0.6, aside * long, clear)) || !under(1.2, 0, 60)) continue;
        // Past where it would hang in the open, only in the corner two walls make, which holds the damp.
        if (down > hangs && ![1, -1].some((way) => cornered(p, out, way))) continue;
      }
      const shade = 0.42 + 0.4 * rockHash(seed, t, k * 7 + 5);
      if (top) {
        const turn = w * Math.PI * 2;
        face.set(Math.cos(turn), 0, Math.sin(turn));
        along.set((w - 0.5) * 0.7, 1, (strand - 0.5) * 0.7).normalize();
        lit.set(0, 1, 0);
      } else {
        // Hanging: its tips down and a little out, turned a little either way.
        along.set(-out.z, 0, out.x).multiplyScalar((w - 0.5) * 0.9);
        along.y = -1;
        along.addScaledVector(out, 0.16).normalize();
        face.copy(out).addScaledVector(along, -out.dot(along)).normalize();
        lit.copy(out).addScaledVector(THREE.Object3D.DEFAULT_UP, 0.45).normalize();
        p.addScaledVector(out, 0.1 + 0.25 * strand);
      }
      leaves.card(p, along, face, long, Math.floor(w * 97) % 4, lit, [0.3 * shade, 0.36 * shade, 0.24 * shade], false);
    }
  }
  return leaves.indices.length > 0 ? leaves.geometry() : null;
}

/** What grows on the crown of a wall inside a map (`Crown.ts`): bushes along the top, and creeper over its edge. */
export function buildScrub(level: Pick<LevelDef, 'seed'>, crown: THREE.BufferGeometry, share: number, size = 1): THREE.BufferGeometry | null {
  const seed = level.seed ^ SALT ^ 0x5c;
  const leaves = new LeafMesh();
  const at = crown.getAttribute('position');
  const index = crown.getIndex() as THREE.BufferAttribute;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const [p, out, along, face, lit] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < index.count; t += 3) {
    a.fromBufferAttribute(at, index.getX(t));
    b.fromBufferAttribute(at, index.getX(t + 1));
    c.fromBufferAttribute(at, index.getX(t + 2));
    out.subVectors(b, a).cross(p.subVectors(c, a));
    const area = out.length() / 2;
    if (area < 1e-3) continue;
    out.normalize();
    if (out.y < -0.2) continue;
    const top = out.y > 0.55;
    const n = Math.floor(area * (top ? 0.8 : 1.2) * share + rockHash(seed, t, 1));
    for (let k = 0; k < n; k++) {
      let [u, v] = [rockHash(seed, t, k * 7 + 2), rockHash(seed, t, k * 7 + 3)];
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      p.copy(a).addScaledVector(b, u).addScaledVector(c, v).addScaledVector(a, -u - v);
      const place = fractalNoise2(seed, p.x, p.z, 13, 3, 0.55);
      if (place < (top ? -0.22 : -0.1)) continue;
      const w = rockHash(seed, t, k * 7 + 4);
      const turn = w * Math.PI * 2;
      if (top) {
        face.set(Math.cos(turn), 0, Math.sin(turn));
        along.set((w - 0.5) * 0.9, 1, (rockHash(seed, t, k * 7 + 6) - 0.5) * 0.9).normalize();
        lit.set(0, 1, 0);
      } else {
        along.set(-out.z, 0, out.x).multiplyScalar((w - 0.5) * 0.9);
        along.y = -1;
        along.addScaledVector(out, 0.2).normalize();
        face.copy(out).addScaledVector(along, -out.dot(along)).normalize();
        lit.copy(out).addScaledVector(THREE.Object3D.DEFAULT_UP, 0.45).normalize();
        p.addScaledVector(out, 0.1);
      }
      const shade = 0.42 + 0.4 * rockHash(seed, t, k * 7 + 5);
      leaves.card(p, along, face, (1.3 + 1.5 * w) * size, Math.floor(w * 97) % 4, lit, [0.3 * shade, 0.36 * shade, 0.24 * shade], false);
    }
  }
  return leaves.indices.length > 0 ? leaves.geometry() : null;
}
