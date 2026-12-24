import * as THREE from 'three';
import { THINGS } from '@kc/core';
import type { LevelDef, ThingDef, ThingKind } from '@kc/core';
import { loadScan } from './scan.js';
import type { FarShape } from './pack.js';

/**
 * Crates, drums and lanterns people left about (`LevelDef.things`), drawn as scans (`tools/blender/things.py`)
 * stretched over the solids that stop you, which they fill. All of a map's are one material, so `pack.ts` draws
 * them together.
 */

/** Past this a thing is its plainer shape. Metres. */
const FAR = 9;
/** And past this it is a dot. */
const UNTIL = 70;

/** The two shapes of each kind, by name, out of `things.glb`. */
export type ThingShapes = Map<string, THREE.BufferGeometry>;

/** Plain boxes and drums, for until the scans are here and for good without them. */
function plain(kind: ThingKind): THREE.BufferGeometry {
  return THINGS[kind].solid === 'cylinder' ? new THREE.CylinderGeometry(1, 1, 2, 12) : new THREE.BoxGeometry(2, 2, 2);
}

/** One instanced mesh for each kind a map has. Without `shapes` they are drawn plain. */
export function thingMeshes(level: Pick<LevelDef, 'things'>, material: THREE.Material, shapes: ThingShapes | null): THREE.InstancedMesh[] {
  const kinds = new Map<ThingKind, ThingDef[]>();
  for (const thing of level.things ?? []) kinds.set(thing.kind, [...(kinds.get(thing.kind) ?? []), thing]);
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  return [...kinds].map(([kind, things]) => {
    const near = shapes?.get(`${kind}-near`) ?? plain(kind);
    const far = shapes?.get(`${kind}-far`);
    const { x, y, z } = THINGS[kind].half;
    const mesh = new THREE.InstancedMesh(near, material, things.length);
    things.forEach((t, i) => {
      mesh.setMatrixAt(i, matrix.compose(new THREE.Vector3(t.position.x, t.position.y, t.position.z), turn.setFromAxisAngle(up, t.yaw), new THREE.Vector3(x, y, z)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.userData.kind = 'thing';
    mesh.userData.until = UNTIL;
    if (far) mesh.userData.far = { geometry: far, from: FAR } satisfies FarShape;
    return mesh;
  });
}

/** What they are drawn with once its pictures are here; null when they never come. */
export async function thingMaterial(normals: boolean): Promise<THREE.MeshStandardMaterial | null> {
  const [map, normalMap, arm] = await Promise.all([
    loadScan('/textures/props/things-color.ktx2', 'color', { repeat: false }),
    normals ? loadScan('/textures/props/things-normal.ktx2', 'normal', { repeat: false }) : null,
    loadScan('/textures/props/things-arm.ktx2', 'data', { repeat: false }),
  ]);
  if (!map) return null;
  const material = new THREE.MeshStandardMaterial({ map });
  if (normalMap) {
    material.normalMap = normalMap;
    // A squeezed picture's first row is its top, so its green points the other way.
    material.normalScale.set(1, -1);
  }
  if (arm) {
    material.roughnessMap = material.metalnessMap = material.aoMap = arm;
    material.roughness = material.metalness = 1;
  }
  return material;
}
