import * as THREE from 'three';

/**
 * A sculpt as one surface: its parts welded together, rounded and, where there is time to draw it, cut
 * finer.
 *
 * The files hold about 3,900 triangles in four parts with a seam wherever two colours meet, so a cheek
 * was three flat plates. Welded, light runs across it as one curve. `rounds` cuts every triangle into
 * four and pushes the new points out onto that curve (Phong tessellation), which is what rounds an
 * outline; shading alone cannot.
 */
export interface Surface {
  points: THREE.Vector3[];
  normals: THREE.Vector3[];
  triangles: [number, number, number][];
  /** Four bones and four weights a point. */
  bones: Uint16Array[];
  weights: Float32Array[];
  /** What else is known a point, carried through the cuts as a mean. */
  extra: Float32Array[];
  /** Where each triangle's corners are in the pelt's picture: u and v, three times. A place on a cut has two. */
  uvs: number[][];
}

const CURVE = 0.62;

export function smoothNormals(surface: Surface): void {
  const { points, triangles } = surface;
  const normals = points.map(() => new THREE.Vector3());
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  for (const [a, b, c] of triangles) {
    ab.subVectors(points[b]!, points[a]!);
    ac.subVectors(points[c]!, points[a]!);
    ab.cross(ac);
    normals[a]!.add(ab);
    normals[b]!.add(ab);
    normals[c]!.add(ab);
  }
  surface.normals = normals.map((n) => (n.lengthSq() > 0 ? n.normalize() : n.set(0, 1, 0)));
}

/** The four heaviest bones of two points' eight. */
export function blendSkin(ai: Uint16Array, aw: Float32Array, bi: Uint16Array, bw: Float32Array): [Uint16Array, Float32Array] {
  const total = new Map<number, number>();
  for (let k = 0; k < 4; k++) {
    if (aw[k]! > 0) total.set(ai[k]!, (total.get(ai[k]!) ?? 0) + aw[k]!);
    if (bw[k]! > 0) total.set(bi[k]!, (total.get(bi[k]!) ?? 0) + bw[k]!);
  }
  const best = [...total].toSorted((x, y) => y[1] - x[1]).slice(0, 4);
  const sum = best.reduce((s, [, w]) => s + w, 0) || 1;
  const index = new Uint16Array(4);
  const weight = new Float32Array(4);
  best.forEach(([i, w], k) => {
    index[k] = i;
    weight[k] = w / sum;
  });
  return [index, weight];
}

export function refine(surface: Surface, rounds: number): Surface {
  smoothNormals(surface);
  for (let round = 0; round < rounds; round++) {
    const { points, normals, bones, weights, extra } = surface;
    const middles = new Map<number, number>();
    const span = points.length;
    const middle = (a: number, b: number): number => {
      const key = a < b ? a * span + b : b * span + a;
      const known = middles.get(key);
      if (known !== undefined) return known;
      const [pa, pb, na, nb] = [points[a]!, points[b]!, normals[a]!, normals[b]!];
      const at = pa.clone().add(pb).multiplyScalar(0.5);
      // Onto the planes the surface lies in at each end, and halfway between the two. Not across an
      // edge that is meant to be one: the rim of an ear would swell.
      const bend = CURVE * Math.min(1, Math.max(0, (na.dot(nb) - 0.1) / 0.5));
      const da = na.dot(at) - na.dot(pa);
      const db = nb.dot(at) - nb.dot(pb);
      at.addScaledVector(na, -0.5 * bend * da).addScaledVector(nb, -0.5 * bend * db);
      const i = points.push(at) - 1;
      normals.push(na.clone().add(nb).normalize());
      const [bone, weight] = blendSkin(bones[a]!, weights[a]!, bones[b]!, weights[b]!);
      bones.push(bone);
      weights.push(weight);
      extra.push(extra[a]!.map((v, k) => (v + extra[b]![k]!) / 2));
      middles.set(key, i);
      return i;
    };
    const half = (uv: number[], i: number, j: number): [number, number] => [(uv[i * 2]! + uv[j * 2]!) / 2, (uv[i * 2 + 1]! + uv[j * 2 + 1]!) / 2];
    surface.uvs = surface.uvs.flatMap((uv) => {
      const [a, b, c] = [uv.slice(0, 2), uv.slice(2, 4), uv.slice(4, 6)] as [number[], number[], number[]];
      const [ab, bc, ca] = [half(uv, 0, 1), half(uv, 1, 2), half(uv, 2, 0)];
      return [[...a, ...ab, ...ca], [...ab, ...b, ...bc], [...ca, ...bc, ...c], [...ab, ...bc, ...ca]];
    });
    surface.triangles = surface.triangles.flatMap(([a, b, c]): [number, number, number][] => {
      const [ab, bc, ca] = [middle(a, b), middle(b, c), middle(c, a)];
      return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
    });
    smoothNormals(surface);
  }
  return surface;
}
