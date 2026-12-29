import * as THREE from 'three';
import { packed, plainer } from './plainer.js';

/**
 * The still parts of a world, repacked so that only what is in front of somebody is drawn.
 *
 * A map is built as a few big meshes (all its bark, all its leaves, all its rock) and as instanced
 * ones, and either is drawn whole or not at all: standing in the middle of the jungle, a headset was
 * handed every tree behind it, twice. Packed, whatever shares a material is one `BatchedMesh`: one
 * draw call however many shapes are in it, each piece tested against the view by itself, nearest first
 * so that what is behind a rock costs nothing.
 *
 * Whoever adds something to a `LevelRenderer` adds a plain `Mesh` or `InstancedMesh` and nothing else.
 * Three notes on a mesh's `userData` say how it may be drawn:
 *
 * - `far: { geometry, from }` — a plainer shape for the instances further off than `from` metres, or
 *   several of them, nearest first;
 * - `until: metres` — not drawn at all beyond this (flowers, grass, pebbles);
 * - `loose: true` — left alone, because something moves it, hides it or changes it while it is up.
 *
 * Anything transparent is left alone as well: it is sorted by the renderer.
 */
export interface FarShape {
  geometry: THREE.BufferGeometry;
  from: number;
}

/** A merged mesh is cut into pieces this wide, in metres. */
export const CHUNK = 14;
/** A mesh of fewer triangles than this is one piece. */
const WHOLE = 300;
/** How far somebody moves before the far shapes are looked at again. Metres. */
const STEP = 1.5;
/**
 * A piece of a merged mesh whose middle is further off than `from` is drawn with as few triangles as leave it
 * within `off` of where it was. Its near side is half a piece nearer than its middle, and there `off` is a tenth of
 * a degree: two dots of a Quest 3's screen.
 */
const PLAINER = [
  { from: 24, share: 0.5, off: 0.025 },
  { from: 42, share: 0.25, off: 0.06 },
];
/** Fewer triangles than this are not worth a second shape. */
const WORTH = 120;

interface Detail {
  id: number;
  at: THREE.Vector3;
  /** The shape for each distance, nearest first. */
  shapes: { id: number; from: number }[];
  until: number;
}

export interface Pack {
  meshes: THREE.BatchedMesh[];
  /** Tell it where the eyes are, each frame. */
  see(eye: THREE.Vector3): void;
  dispose(): void;
}

const farShapes = (mesh: THREE.Mesh): FarShape[] => [(mesh.userData.far as FarShape | FarShape[] | undefined) ?? []].flat();

const isStill = (mesh: THREE.Mesh): boolean => {
  const material = mesh.material;
  if (Array.isArray(material) || mesh.userData.loose === true) return false;
  if ((mesh as THREE.SkinnedMesh).isSkinnedMesh || (mesh as THREE.BatchedMesh).isBatchedMesh) return false;
  return !material.transparent && material.depthWrite && mesh.visible;
};

/** Everything two geometries must agree on to live in one buffer. */
function layout(geometry: THREE.BufferGeometry): string {
  return Object.keys(geometry.attributes)
    .sort()
    .map((name) => {
      const a = geometry.getAttribute(name);
      return `${name}:${a.itemSize}:${a.array.constructor.name}:${a.normalized}`;
    })
    .join('|');
}

/** Every geometry with an index: a batch takes all of its shapes with one or none of them. */
function indexed(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  if (geometry.getIndex()) return geometry;
  const copy = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) copy.setAttribute(name, attribute);
  copy.setIndex(Array.from({ length: geometry.getAttribute('position').count }, (_, i) => i));
  return copy;
}

const triangleCount = (geometry: THREE.BufferGeometry): number => (geometry.getIndex()?.count ?? geometry.getAttribute('position').count) / 3;

/** One geometry as several, each holding the triangles whose middles stand in one square of ground. */
export function chunksOf(source: THREE.BufferGeometry, size = CHUNK): THREE.BufferGeometry[] {
  const geometry = indexed(source);
  const index = geometry.getIndex() as THREE.BufferAttribute;
  if (index.count / 3 <= WHOLE) return [geometry];
  const at = geometry.getAttribute('position');
  const cells = new Map<string, number[]>();
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const x = Math.floor((at.getX(a) + at.getX(b) + at.getX(c)) / (3 * size));
    const z = Math.floor((at.getZ(a) + at.getZ(b) + at.getZ(c)) / (3 * size));
    const key = `${x},${z}`;
    const cell = cells.get(key);
    if (cell) cell.push(a, b, c);
    else cells.set(key, [a, b, c]);
  }
  return [...cells.values()].map((corners) => packed(geometry, corners));
}

/**
 * Take every still mesh out of `group` and put the same things back as batches.
 *
 * Called again it packs only what has been added since. What it takes out is not disposed of here:
 * the geometry may be somebody else's, and nothing of it has been given to the graphics chip yet.
 */
export function packStill(group: THREE.Object3D): Pack {
  interface Bucket {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    meshes: THREE.Mesh[];
  }
  const buckets = new Map<string, Bucket>();
  group.updateMatrixWorld(true);
  const home = group.matrixWorld.clone().invert();
  group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !isStill(mesh)) return;
    const material = mesh.material as THREE.Material;
    const tinted = (mesh as THREE.InstancedMesh).instanceColor ? 'tinted' : '';
    const key = [material.uuid, mesh.renderOrder, mesh.castShadow, mesh.receiveShadow, tinted, layout(mesh.geometry)].join('/');
    const bucket = buckets.get(key) ?? { material, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, meshes: [] };
    bucket.meshes.push(mesh);
    buckets.set(key, bucket);
  });

  const batches: THREE.BatchedMesh[] = [];
  const details: { batch: THREE.BatchedMesh; list: Detail[] }[] = [];
  const matrix = new THREE.Matrix4();
  const own = new THREE.Matrix4();
  const color = new THREE.Color();
  const scale = new THREE.Vector3();
  const sphere = new THREE.Sphere();

  for (const { material, castShadow, receiveShadow, meshes } of buckets.values()) {
    const shapes = new Map<THREE.BufferGeometry, THREE.BufferGeometry[]>();
    const fewer = new Map<THREE.BufferGeometry, FarShape[]>();
    let instances = 0;
    for (const mesh of meshes) {
      const count = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
      if (!shapes.has(mesh.geometry)) shapes.set(mesh.geometry, count === 1 ? chunksOf(mesh.geometry) : [indexed(mesh.geometry)]);
      for (const far of farShapes(mesh)) if (layout(far.geometry) === layout(mesh.geometry) && !shapes.has(far.geometry)) shapes.set(far.geometry, [indexed(far.geometry)]);
      // One by itself and nobody's to draw plainer: its pieces are, each by its own distance.
      const pieces = shapes.get(mesh.geometry) as THREE.BufferGeometry[];
      if (count === 1 && farShapes(mesh).length === 0 && material.side === THREE.FrontSide && material.alphaTest === 0) {
        for (const piece of pieces) {
          if (fewer.has(piece) || triangleCount(piece) < WORTH) continue;
          const list = PLAINER.flatMap(({ from, share, off }) => {
            const geometry = plainer(piece, share, off);
            return geometry ? [{ geometry, from }] : [];
          });
          fewer.set(piece, list);
          for (const { geometry } of list) shapes.set(geometry, [geometry]);
        }
      }
      instances += count * (shapes.get(mesh.geometry) as THREE.BufferGeometry[]).length;
    }
    const all = [...shapes.values()].flat();
    const batch = new THREE.BatchedMesh(
      instances,
      all.reduce((n, g) => n + g.getAttribute('position').count, 0),
      all.reduce((n, g) => n + (g.getIndex() as THREE.BufferAttribute).count, 0),
      material,
    );
    const ids = new Map([...shapes].map(([geometry, pieces]) => [geometry, pieces.map((piece) => batch.addGeometry(piece))]));
    const list: Detail[] = [];
    for (const mesh of meshes) {
      const crowd = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
      const pieces = ids.get(mesh.geometry) as number[];
      const further = farShapes(mesh).flatMap(({ geometry, from }) => (ids.has(geometry) ? [{ id: (ids.get(geometry) as number[])[0] as number, from }] : []));
      const until = (mesh.userData.until as number | undefined) ?? Infinity;
      own.multiplyMatrices(home, mesh.matrixWorld);
      for (let i = 0; i < (crowd?.count ?? 1); i++) {
        matrix.identity();
        crowd?.getMatrixAt(i, matrix);
        matrix.premultiply(own);
        // A collapsed instance was put there not to be seen.
        if (scale.setFromMatrixScale(matrix).lengthSq() === 0) continue;
        for (const [n, piece] of pieces.entries()) {
          const id = batch.addInstance(piece);
          // Where it is drawn: a merged mesh's own middle is the middle of the map.
          const at = (batch.getBoundingSphereAt(piece, sphere) as THREE.Sphere).center.clone().applyMatrix4(matrix);
          batch.setMatrixAt(id, matrix);
          if (crowd?.instanceColor) {
            crowd.getColorAt(i, color);
            batch.setColorAt(id, color);
          }
          const mine = fewer.get((shapes.get(mesh.geometry) as THREE.BufferGeometry[])[n]!) ?? [];
          const others = [...further, ...mine.map(({ geometry, from }) => ({ id: (ids.get(geometry) as number[])[0] as number, from }))];
          if (others.length === 0 && until === Infinity) continue;
          list.push({ id, at, shapes: [{ id: piece, from: 0 }, ...others], until });
        }
      }
      mesh.removeFromParent();
    }
    batch.castShadow = castShadow;
    batch.receiveShadow = receiveShadow;
    batch.renderOrder = (meshes[0] as THREE.Mesh).renderOrder;
    batch.frustumCulled = false; // Each piece is tested by itself.
    batch.userData.kind = `packed-${[...new Set(meshes.map((m) => (m.userData.kind as string | undefined) ?? 'plain'))].join('+')}`;
    batch.name = batch.userData.kind as string;
    group.add(batch);
    batches.push(batch);
    if (list.length > 0) details.push({ batch, list });
  }

  const last = new THREE.Vector3(Infinity, 0, 0);
  return {
    meshes: batches,
    see(eye) {
      if (last.distanceToSquared(eye) < STEP * STEP) return;
      last.copy(eye);
      for (const { batch, list } of details) {
        for (const d of list) {
          const away = d.at.distanceTo(eye);
          const seen = away < d.until;
          if (batch.getVisibleAt(d.id) !== seen) batch.setVisibleAt(d.id, seen);
          if (!seen) continue;
          let shape = -1;
          for (const s of d.shapes) if (away >= s.from) shape = s.id;
          if (batch.getGeometryIdAt(d.id) !== shape) batch.setGeometryIdAt(d.id, shape);
        }
      }
    },
    dispose() {
      for (const batch of batches) {
        batch.removeFromParent();
        batch.dispose();
      }
    },
  };
}

/** How many triangles a batch would draw through a camera, for budgets and tests. */
export function trianglesSeen(batch: THREE.BatchedMesh, camera: THREE.Camera): number {
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(batch.matrixWorld));
  const sphere = new THREE.Sphere();
  const matrix = new THREE.Matrix4();
  let triangles = 0;
  for (let id = 0; id < batch.instanceCount; id++) {
    if (!batch.getVisibleAt(id)) continue;
    const shape = batch.getGeometryIdAt(id);
    batch.getMatrixAt(id, matrix);
    if (!frustum.intersectsSphere((batch.getBoundingSphereAt(shape, sphere) as THREE.Sphere).applyMatrix4(matrix))) continue;
    triangles += (batch.getGeometryRangeAt(shape)?.count ?? 0) / 3;
  }
  return triangles;
}

export { triangleCount };
