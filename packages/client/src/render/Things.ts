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

/** Where a lantern's candle burns, over the middle of its solid. Metres. */
const WICK = 0.035;

/**
 * The lit candle in every lantern, as one mesh: a flame a hand from the eye, and past that the glow round
 * it that says somebody was here. Null on a map without one. `time` makes it gutter.
 */
export function candleFlames(level: Pick<LevelDef, 'things'>): { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; time: { value: number } } | null {
  const lanterns = (level.things ?? []).filter((t) => t.kind === 'lantern');
  if (lanterns.length === 0) return null;
  const at: number[] = [];
  const corner: number[] = [];
  const index: number[] = [];
  lanterns.forEach(({ position: p }, i) => {
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      at.push(p.x, p.y + WICK, p.z);
      corner.push(x, y);
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 2));
  geometry.setIndex(index);
  const time = { value: 0 };
  const material = new THREE.ShaderMaterial({
    name: 'candle',
    uniforms: { uTime: time },
    vertexShader: `
      attribute vec2 corner;
      varying vec2 vCorner;
      varying float vFar;
      varying float vOwn;
      void main() {
        vCorner = corner;
        vOwn = position.x * 3.1 + position.z * 1.7;
        vec4 eye = viewMatrix * vec4( position, 1.0 );
        vFar = -eye.z;
        eye.xy += corner * 0.24;
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vCorner;
      varying float vFar;
      varying float vOwn;
      void main() {
        float t = uTime * 7.0 + vOwn;
        float gutter = 0.88 + 0.08 * sin( t ) + 0.06 * sin( t * 2.7 + 1.0 );
        vec2 p = vCorner * 0.24;
        // A drop standing on its wick, leaning with the draught.
        p.x += sin( t * 0.6 ) * 0.05 * max( p.y, 0.0 );
        float high = ( p.y + 0.004 ) / ( 0.044 * gutter );
        float wide = 0.0085 * sqrt( clamp( high * 3.0, 0.0, 1.0 ) ) * clamp( 1.15 - high, 0.0, 1.0 );
        float core = high > 0.0 && high < 1.0 ? 1.0 - smoothstep( 0.4, 1.0, abs( p.x ) / max( wide, 1e-4 ) ) : 0.0;
        float d = length( vCorner );
        float glow = pow( max( 0.0, 1.0 - d ), 3.0 ) * 0.34 * gutter;
        vec3 light = vec3( 1.0, 0.72, 0.34 ) * core * 2.2 + vec3( 1.0, 0.42, 0.12 ) * glow;
        gl_FragColor = vec4( light * ( 1.0 - smoothstep( 30.0, 60.0, vFar ) ), 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.kind = 'candles';
  mesh.userData.loose = true;
  return { mesh, time };
}
