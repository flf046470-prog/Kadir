import * as THREE from 'three';
import { makeRaycastResult, vec3 } from '@kc/core';
import type { Collider, LevelDef, PhysicsWorld, SphereCollider } from '@kc/core';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FarShape } from './pack.js';
import { loadScan } from './scan.js';
import { WETNESS } from './surfaces.js';

/**
 * Boulders: photographed rocks as skins over the spheres they collide as.
 *
 * `tools/blender/scans.py` measures each scan along every direction from its middle, so a rock is a
 * shape with positions and nothing else: the direction gives the place in the picture (one round
 * picture a rock, looking straight down, no seams) and the frame its relief is read in. A near shape,
 * a far one and a pebble read the same picture and light the same.
 *
 * What climbs up a rock from the ground, and what lies on top of it, is laid in world space: moss in
 * the jungle, snow on the glacier, dust in the outback.
 */
export type BoulderPlace = 'jungle' | 'glacier' | 'outback';

/** How many rocks a map's picture holds, two by two. */
export const BOULDER_VARIANTS = 4;
/** As in `scans.py`: how much of its cell a rock fills, and how far from straight up the edge of that is. */
const DISC = 0.47;
const RIM = 2.36;
/** The ground, on a boulder of radius 1: `LevelBuilder.rocks` sets its middle this far up. */
const FOOT = 0.55;
/** From this radius up, in metres, a rock keeps closer to its sphere: the same share is a longer way. */
const BIG = 1.3;
/** How much of its measured relief a rock keeps. A hand stops at the sphere, so the rest is left to the light. */
export const SMALL_RELIEF = 0.8;
export const BIG_RELIEF = 0.6;
/** The furthest any of a rock may stand out of its sphere, as a share of the radius. */
const PROUD = 0.06;
/** Where a boulder takes a plainer shape, small and big, and where the stones round them stop. Metres. */
const CLOSE_BIG = 5;
const FAR_SMALL = 11;
const FAR_BIG = 24;
const PEBBLES_UNTIL = 20;

export function boulderPlace(level: LevelDef): BoulderPlace {
  if (level.colliders.some((c) => c.surface.material === 'redRock')) return 'outback';
  return level.colliders.some((c) => c.surface.material === 'ice') ? 'glacier' : 'jungle';
}

export interface BoulderShapes {
  close: THREE.BufferGeometry;
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  pebble: THREE.BufferGeometry;
}

/** The shapes in a `boulders-*.glb`, by variant; null when any is missing. */
export function boulderShapes(meshes: ReadonlyMap<string, THREE.BufferGeometry>): BoulderShapes[] | null {
  const all: BoulderShapes[] = [];
  for (let v = 1; v <= BOULDER_VARIANTS; v++) {
    const close = meshes.get(`boulder-${v}-close`);
    const near = meshes.get(`boulder-${v}-near`);
    const far = meshes.get(`boulder-${v}-far`);
    const pebble = meshes.get(`boulder-${v}-pebble`);
    if (!close || !near || !far || !pebble) return null;
    all.push({ close, near, far, pebble });
  }
  return all;
}

/**
 * One rock ready to draw: `relief` 1 as it was measured, 0 the sphere itself. It always fills the unit
 * cube, so its top is its sphere's.
 */
export function boulderGeometry(source: THREE.BufferGeometry, variant: number, relief = 1): THREE.BufferGeometry {
  const from = source.getAttribute('position');
  const at = new THREE.BufferAttribute(new Float32Array(from.count * 3), 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < from.count; i++) {
    p.fromBufferAttribute(from, i);
    p.setLength(1 + (p.length() - 1) * relief);
    at.setXYZ(i, p.x, p.y, p.z);
  }
  // Filling the cube pushes some of a rock further out than its relief does, so that is drawn back in between.
  const box = new THREE.Box3();
  for (let pass = 0; ; pass++) {
    box.setFromBufferAttribute(at);
    for (let i = 0; i < from.count; i++) {
      p.fromBufferAttribute(at, i);
      p.set(p.x / (p.x > 0 ? box.max.x : -box.min.x), p.y / (p.y > 0 ? box.max.y : -box.min.y), p.z / (p.z > 0 ? box.max.z : -box.min.z));
      const over = p.length() - PROUD / 2;
      if (pass < 6 && over > 1) p.setLength(1 + PROUD / 2 + (PROUD / 2) * Math.tanh((over - 1) / (PROUD / 2)));
      at.setXYZ(i, p.x, p.y, p.z);
    }
    if (pass === 6) break;
  }
  const normal = new THREE.BufferAttribute(new Float32Array(from.count * 3), 3);
  const uv = new THREE.BufferAttribute(new Float32Array(from.count * 2), 2);
  const foot = new THREE.BufferAttribute(new Float32Array(from.count), 1);
  const cellX = variant % 2;
  const cellY = Math.floor(variant / 2);
  for (let i = 0; i < from.count; i++) {
    p.fromBufferAttribute(at, i);
    foot.setX(i, p.y + FOOT);
    p.normalize();
    normal.setXYZ(i, p.x, p.y, p.z);
    // As far out in the picture as the direction leans from straight up.
    const out = Math.min(1, Math.acos(Math.min(1, Math.max(-1, p.y))) / RIM);
    const flat = Math.hypot(p.x, p.z) || 1;
    uv.setXY(i, (cellX + 0.5 + (DISC * out * p.x) / flat) / 2, (cellY + 0.5 + (DISC * out * p.z) / flat) / 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', at);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('uv', uv);
  geometry.setAttribute('foot', foot);
  geometry.setIndex(source.getIndex() ?? Array.from({ length: from.count }, (_, i) => i));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const share = (seed: number): number => {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** How much higher the ground really is round a boulder than 0.55 of its radius under its middle, in metres. */
export function sunk({ center, radius }: SphereCollider, world: PhysicsWorld): number {
  const hit = makeRaycastResult();
  const heights: number[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const from = vec3(center.x + Math.sin(angle) * radius * 1.03, center.y, center.z + Math.cos(angle) * radius * 1.03);
    world.raycast(hit, from, vec3(0, -1, 0), radius * 1.2);
    // Another rock beside it is not its ground.
    if (hit.hit && hit.distance > 0 && hit.normal.y > 0.7) heights.push(hit.point.y);
  }
  if (heights.length < 3) return 0;
  heights.sort((a, b) => a - b);
  const ground = heights[Math.floor(heights.length / 2)] as number;
  return Math.max(-0.2 * radius, ground - (center.y - FOOT * radius));
}

/** Small stones that came off a boulder and lie round its foot, each on the ground under it. */
export function pebblesRound(boulders: readonly SphereCollider[], shapes: readonly THREE.BufferGeometry[], world: PhysicsWorld): THREE.BufferGeometry | null {
  const stones: THREE.BufferGeometry[] = [];
  const hit = makeRaycastResult();
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const { center, radius } of boulders) {
    const seed = center.x * 3.7 + center.z * 11.3;
    const ground = center.y - FOOT * radius;
    // They lie to one side more than all round, the way a rock sheds.
    const side = share(seed) * Math.PI * 2;
    const count = 5 + Math.floor(share(seed + 1) * 4 + radius * 2);
    for (let i = 0; i < count; i++) {
      const s = seed + i * 17.31;
      const angle = side + (share(s + 2) + share(s + 3) - 1) * Math.PI;
      const out = radius * 0.84 + 0.02 + share(s + 4) ** 2 * (0.25 + radius * 0.35);
      const x = center.x + Math.sin(angle) * out;
      const z = center.z + Math.cos(angle) * out;
      world.raycast(hit, vec3(x, ground + 0.6, z), vec3(0, -1, 0), 1.2);
      if (!hit.hit || hit.distance <= 0 || hit.surface.material === 'water' || hit.normal.y < 0.8) continue;
      if (boulders.some((b) => (b.center.x - hit.point.x) ** 2 + (b.center.y - hit.point.y) ** 2 + (b.center.z - hit.point.z) ** 2 < (b.radius + 0.02) ** 2)) continue;
      const size = 0.02 + share(s + 5) ** 3 * 0.085;
      const tall = size * (0.5 + share(s + 6) * 0.35);
      const stone = shapes[Math.floor(share(s + 7) * shapes.length)]!.clone();
      matrix.compose(
        new THREE.Vector3(x, hit.point.y + tall * 0.35, z),
        turn.setFromAxisAngle(up, share(s + 8) * Math.PI * 2),
        new THREE.Vector3(size, tall, size * (0.65 + share(s + 9) * 0.5)),
      );
      const position = stone.getAttribute('position') as THREE.BufferAttribute;
      const foot = stone.getAttribute('foot') as THREE.BufferAttribute;
      const normal = stone.getAttribute('normal') as THREE.BufferAttribute;
      position.applyMatrix4(matrix);
      normal.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(turn));
      // Barely covered: a stone this small is no taller than what creeps up a boulder.
      for (let k = 0; k < position.count; k++) foot.setX(k, 0.07 + position.getY(k) - hit.point.y);
      stones.push(stone);
    }
  }
  const merged = stones.length > 0 ? mergeGeometries(stones) : null;
  for (const stone of stones) stone.dispose();
  return merged;
}

/**
 * What lies on a map's rocks. `top`: how level a face must be to hold it, `over`: how quickly it takes
 * over from there, `amount`: how much of the rock it hides at most; `climb`: how far up from the ground, metres;
 * `even`: how far the rock's own colours, which squeezing made blotchy, are drawn to those of its `stone`.
 */
const COVER: Record<BoulderPlace, { top: number; over: number; amount: number; climb: number; tile: number; flat: number; rough: number; even: number; stone: readonly [number, number, number] }> = {
  jungle: { top: 0.46, over: 0.34, amount: 0.88, climb: 0.32, tile: 0.7, flat: 0.15, rough: 0.95, even: 0.5, stone: [1.1, 1, 0.76] },
  glacier: { top: 0.62, over: 0.16, amount: 1, climb: 0.2, tile: 1.3, flat: 0.75, rough: 0.7, even: 0.6, stone: [1, 1, 0.97] },
  outback: { top: 0.8, over: 0.4, amount: 0.35, climb: 0.14, tile: 0.9, flat: 0.3, rough: 0.95, even: 0.35, stone: [2.1, 0.8, 0.36] },
};

/** The material every rock of a map wears, once its pictures are here; null when one never comes. */
export async function boulderMaterial(place: BoulderPlace): Promise<THREE.MeshStandardMaterial | null> {
  const [map, normalMap, arm, grain, cover] = await Promise.all([
    loadScan(`/textures/props/boulders-${place}-color.ktx2`, 'color', { repeat: false }),
    loadScan(`/textures/props/boulders-${place}-normal.ktx2`, 'normal', { repeat: false }),
    loadScan(`/textures/props/boulders-${place}-arm.ktx2`, 'data', { repeat: false }),
    loadScan('/textures/props/rock-grain.ktx2', 'data'),
    loadScan(`/textures/props/cover-${place}.ktx2`, 'color'),
  ]);
  if (!map || !normalMap || !arm || !grain || !cover) return null;
  const material = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 1, metalness: 0 });
  const lies = COVER[place];
  const f = (n: number): string => n.toFixed(4);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uArm = { value: arm };
    shader.uniforms.uGrain = { value: grain };
    shader.uniforms.uCover = { value: cover };
    shader.uniforms.uWet = WETNESS;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float foot;
         varying vec3 vRockAt;
         varying vec3 vRockOut;
         varying vec2 vRockFoot;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         mat4 rockMatrix = modelMatrix;
         #ifdef USE_INSTANCING
           rockMatrix = modelMatrix * instanceMatrix;
         #endif
         #ifdef USE_BATCHING
           rockMatrix = modelMatrix * batchingMatrix;
         #endif
         // How much further up than usual it finds its ground, in its colour's red, over 1 (see \`sunk\`).
         float rockSunk = 0.0;
         #if defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
           rockSunk = 1.0 - vColor.r;
         #endif
         vRockAt = ( rockMatrix * vec4( transformed, 1.0 ) ).xyz;
         vRockOut = mat3( rockMatrix ) * objectNormal;
         // Metres over the ground it stands on; and no two rocks quite the same shade.
         vRockFoot = vec2( foot * length( rockMatrix[1].xyz ) + rockSunk, 0.8 + 0.4 * fract( sin( dot( rockMatrix[3].xz, vec2( 12.9, 78.2 ) ) ) * 437.5 ) );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform sampler2D uArm;
         uniform sampler2D uGrain;
         uniform sampler2D uCover;
         uniform float uWet;
         varying vec3 vRockAt;
         varying vec3 vRockOut;
         varying vec2 vRockFoot;
         float rockHash( vec3 p ) {
           p = fract( p * vec3( 0.1031, 0.1137, 0.0973 ) );
           p += dot( p, p.yzx + 33.33 );
           return fract( ( p.x + p.y ) * p.z );
         }
         float rockNoise( vec3 p ) {
           vec3 i = floor( p );
           vec3 k = fract( p );
           k = k * k * ( 3.0 - 2.0 * k );
           vec4 a = vec4( rockHash( i ), rockHash( i + vec3( 1, 0, 0 ) ), rockHash( i + vec3( 0, 1, 0 ) ), rockHash( i + vec3( 1, 1, 0 ) ) );
           i.z += 1.0;
           vec4 b = vec4( rockHash( i ), rockHash( i + vec3( 1, 0, 0 ) ), rockHash( i + vec3( 0, 1, 0 ) ), rockHash( i + vec3( 1, 1, 0 ) ) );
           a = mix( a, b, k.z );
           return mix( mix( a.x, a.y, k.x ), mix( a.z, a.w, k.x ), k.y );
         }
         // Worked out with the colour, which has to know which faces lie level.
         vec3 rockNormal;
         vec3 rockArm;
         float rockCover;
         float rockWet;`,
      )
      // The colour of an instance is a height here, not a colour.
      .replace('#include <color_fragment>', '')
      .replace(
        '#include <map_fragment>',
        `{
           vec3 n = normalize( vRockOut );
           // The frame the scan's relief was written in: the picture's two sides, at this point of the ball.
           vec2 cell = fract( vMapUv * 2.0 ) - 0.5;
           vec2 turn = cell / max( length( cell ), 1e-4 );
           float level = length( n.xz );
           vec2 h = level > 1e-4 ? n.xz / level : turn;
           vec3 down = vec3( n.y * h.x, -level, n.y * h.y );
           vec3 round_ = vec3( -h.y, 0.0, h.x );
           vec3 relief = texture2D( normalMap, vMapUv ).xyz * 2.0 - 1.0;
           relief.z = sqrt( max( 0.0, 1.0 - dot( relief.xy, relief.xy ) ) );
           vec3 stone = ( down * turn.x - round_ * turn.y ) * relief.x + ( down * turn.y + round_ * turn.x ) * relief.y + n * relief.z;
           // The grain under a hand, finer than the scan of a whole rock can be.
           vec3 w = pow( abs( n ), vec3( 4.0 ) );
           w /= w.x + w.y + w.z;
           vec3 gx = texture2D( uGrain, vRockAt.zy * 1.7 ).xyz * 2.0 - 1.0;
           vec3 gy = texture2D( uGrain, vRockAt.xz * 1.7 ).xyz * 2.0 - 1.0;
           vec3 gz = texture2D( uGrain, vRockAt.xy * 1.7 ).xyz * 2.0 - 1.0;
           stone += 1.0 * ( w.x * vec3( 0.0, -gx.y, gx.x ) + w.y * vec3( gy.x, 0.0, -gy.y ) + w.z * vec3( gz.x, -gz.y, 0.0 ) );
           rockNormal = normalize( stone );
           float grain = gx.z * w.x + gy.z * w.y + gz.z * w.z;
           rockArm = texture2D( uArm, vMapUv ).xyz;
           vec3 color = texture2D( map, vMapUv ).rgb;
           float light = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
           // Pale lichen is no brighter than sunlit stone.
           color = mix( color, light * vec3( ${lies.stone.map(f).join(', ')} ), ${f(lies.even)} ) * min( 1.0, 0.34 / max( light, 1e-3 ) );
           color *= max( 0.3, 1.0 + 1.7 * grain ) * vRockFoot.y;

           // What lies on it: on what faces up, and climbing from the ground.
           float patchy = rockNoise( vRockAt * 2.3 ) * 0.65 + rockNoise( vRockAt * 9.0 ) * 0.35;
           float lying = smoothstep( ${f(lies.top)}, ${f(lies.top + lies.over)}, rockNormal.y * 0.75 + ( patchy - 0.5 ) * 0.7 - grain * 0.15 + 0.1 ) * ${f(lies.amount)};
           float climb = ${f(lies.climb)} * ( 0.25 + 1.5 * patchy );
           float creep = 1.0 - smoothstep( climb * 0.45, climb, vRockFoot.x + grain * 0.04 );
           rockCover = max( lying, creep );
           vec3 p = vRockAt * ${f(1 / lies.tile)};
           bvec2 side = bvec2( w.x > w.y && w.x > w.z, w.y > w.z );
           vec2 at = side.x ? p.zy : side.y ? p.xz : p.xy;
           vec3 px = dFdx( p );
           vec3 py = dFdy( p );
           vec3 laid = textureGrad( uCover, at, side.x ? px.zy : side.y ? px.xz : px.xy, side.x ? py.zy : side.y ? py.xz : py.xy ).rgb;
           // Damp and dirt in the last of the stone before the ground.
           color *= mix( 0.62, 1.0, smoothstep( 0.0, 0.45, vRockFoot.x ) );
           color = mix( color, laid * mix( 0.8, 1.12, patchy ), rockCover );
           rockNormal = normalize( mix( rockNormal, n, rockCover * ${f(lies.flat)} ) );
           rockWet = uWet * smoothstep( 0.2, 0.8, n.y );
           diffuseColor.rgb *= color * ( 1.0 - 0.36 * rockWet );
         }`,
      )
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix( clamp( rockArm.g, 0.55, 1.0 ), ${f(lies.rough)}, rockCover ) * ( 1.0 - 0.5 * rockWet );`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( rockNormal, 0.0 ) ).xyz );')
      .replace(
        '#include <aomap_fragment>',
        `{
           // Less sky reaches the foot of a rock, and its hollows.
           float open = mix( rockArm.r, 1.0, rockCover * 0.6 ) * mix( 0.45, 1.0, smoothstep( 0.0, 0.4, vRockFoot.x ) );
           reflectedLight.indirectDiffuse *= open;
           reflectedLight.indirectSpecular *= open * open;
         }`,
      );
  };
  material.customProgramCacheKey = () => `boulder:${place}`;
  return material;
}

/** Every boulder of a map and the stones round it, as meshes for `pack.ts`. */
export function boulderMeshes(
  boulders: readonly { collider: SphereCollider; seed: number }[],
  shapes: readonly BoulderShapes[],
  material: THREE.Material,
  world: PhysicsWorld,
  /** The material reads a surface by its own slope, not by the scan's. */
  plain = false,
): THREE.Mesh[] {
  const rock = (source: THREE.BufferGeometry, v: number, relief?: number): THREE.BufferGeometry => {
    const geometry = boulderGeometry(source, v, relief);
    if (plain) geometry.computeVertexNormals();
    return geometry;
  };
  const meshes: THREE.Mesh[] = [];
  const matrix = new THREE.Matrix4();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  shapes.forEach((shape, v) => {
    for (const big of [false, true]) {
      const mine = boulders.filter(({ collider, seed }) => seed % shapes.length === v && collider.radius >= BIG === big);
      if (mine.length === 0) continue;
      const relief = big ? BIG_RELIEF : SMALL_RELIEF;
      const mesh = new THREE.InstancedMesh(rock(big ? shape.close : shape.near, v, relief), material, mine.length);
      mesh.userData.kind = 'boulder';
      const far: FarShape[] = [{ geometry: rock(shape.far, v, relief), from: big ? FAR_BIG : FAR_SMALL }];
      if (big) far.unshift({ geometry: rock(shape.near, v, relief), from: CLOSE_BIG });
      mesh.userData.far = far;
      mine.forEach(({ collider, seed }, i) => {
        const { center, radius } = collider;
        matrix.compose(
          new THREE.Vector3(center.x, center.y, center.z),
          new THREE.Quaternion().setFromAxisAngle(up, (seed * 2.399963) % (Math.PI * 2)),
          new THREE.Vector3(radius, radius, radius),
        );
        mesh.setMatrixAt(i, matrix);
        if (!plain) mesh.setColorAt(i, color.setRGB(1 + sunk(collider, world), 1, 1));
      });
      meshes.push(mesh);
    }
  });
  const stones = shapes.map((shape, v) => rock(shape.pebble, v));
  const pebbles = pebblesRound(boulders.map((b) => b.collider), stones, world);
  for (const stone of stones) stone.dispose();
  if (pebbles) {
    // One instance, so it is laid out like the rocks and drawn in the same call.
    const mesh = new THREE.InstancedMesh(pebbles, material, 1);
    mesh.setMatrixAt(0, matrix.identity());
    if (!plain) mesh.setColorAt(0, color.setRGB(1, 1, 1));
    mesh.userData.kind = 'pebbles';
    mesh.userData.until = PEBBLES_UNTIL;
    meshes.push(mesh);
  }
  return meshes;
}

export const isBoulder = (collider: Collider): collider is SphereCollider =>
  collider.kind === 'sphere' && (collider.surface.material === 'rock' || collider.surface.material === 'redRock');
