import * as THREE from 'three';
import { makeRaycastResult } from '@kc/core';
import type { PhysicsWorld, RaycastResult } from '@kc/core';

/**
 * The soft dark patch under anything standing on, or flying over, the ground — drawn when there is
 * no shadow map to cast one.
 *
 * Two of the game's most-played configurations draw no shadows at all: every headset below the high
 * tier (`profileFor` drops the shadow pass there — 44 of medium's 90 draw calls) and the low tier on
 * every flat screen. There, a player, a ball or a hovering legless torso had nothing under it, and
 * nothing tells the eye that a thing is *on* the ground — or how far above it a jump has carried it —
 * like the shadow under it. A ball's shadow is how anyone judges where it will come down.
 *
 * This is the shadow a diffuse sky casts rather than the sun's: straight down, soft, darkest at the
 * contact and fading as the caster rises — the same physics `groundOcclusion.ts` bakes into the
 * terrain, which is why it sits directly beneath rather than off to one side. It is drawn only when
 * the shadow map is off, because with it on the sun's own shadow already starts at the feet, and a
 * second patch beneath a jumping player would be a second sun.
 *
 * One instanced draw call for every caster, one physics ray each.
 */

/** Most casters drawn at once: every player a room holds (`KC_MAX_PLAYERS`) and every ball. */
export const MAX_CONTACT_SHADOWS = 96;
/**
 * The dark under the feet themselves, on every tier: no sky and no sun gets in between a foot and the
 * ground, and it is gone as soon as they part.
 */
export const FEET: Footprint = { across: 0.2, along: 0.24, centre: 0.05 };
export const FEET_STRENGTH = 0.72;
export const FEET_FADE = 0.6;
/** Darkness at the centre of the patch under something standing on the ground: 0 is none, 1 black. */
export const CONTACT_SHADOW_STRENGTH = 0.66;
/** Height above the ground at which the patch has faded out entirely. */
export const CONTACT_SHADOW_FADE = 5;
/** How far the patch spreads as its caster rises: a penumbra widens with distance from the caster. */
const SPREAD_PER_METRE = 0.18;
/**
 * The patch reaches past the body that casts it: sky light is blocked from every direction a little,
 * so the shadow under a standing animal is wider than its silhouette and fades out beyond it. Drawn
 * the body's own size, the first frame in a real game measured 64 changed pixels under a kangaroo —
 * nearly all of it hidden behind the kangaroo from the third-person camera.
 */
export const CONTACT_SHADOW_REACH = 1.35;
/** Lifted off the surface along its normal so the patch never sinks into it. */
const LIFT = 0.02;
/** Rays start this far above the caster's feet so a foot sunk a centimetre into a slope still finds it. */
const RAY_START = 0.3;
const DOWN = { x: 0, y: -1, z: 0 };
/** Steeper than about 75° is a wall the ray grazed, and no patch is laid on it. */
const MIN_GROUND_NORMAL_Y = 0.25;

/** Half extents of the ground under a caster, in its own frame: across its body, and along it. */
export interface Footprint {
  across: number;
  along: number;
  /** How far ahead (+) or behind (−) the body's centre the patch sits — a tail lies behind. */
  centre: number;
}

/** Something that casts a contact shadow this frame. */
export interface ShadowCaster {
  x: number;
  /** The lowest point of the caster: a player's feet, a ball's bottom. */
  y: number;
  z: number;
  /** Which way the body faces, as `locomotion.ts` measures it: forward is (sin yaw, 0, cos yaw). */
  yaw: number;
  footprint: Footprint;
  /** It stands on feet, and is as dark under them as `FEET` is. */
  feet?: boolean;
}

const _normal = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _side = new THREE.Vector3();

/**
 * Where a shadow lies and how dark it is, for a caster whose ray found `hit`, or null when there is
 * nothing to draw — no ground in reach, or a caster so high its shadow has faded out. Pure: the class
 * below only casts the ray and copies this into an instance.
 */
export function placeContactShadow(caster: ShadowCaster, hit: RaycastResult, out: THREE.Matrix4, footprint = caster.footprint, strength = CONTACT_SHADOW_STRENGTH, under = CONTACT_SHADOW_FADE): number | null {
  if (!hit.hit) return null;
  // A ray straight down that lands on a near-vertical face has grazed a wall, not found a floor.
  if (hit.normal.y < MIN_GROUND_NORMAL_Y) return null;
  const height = Math.max(0, caster.y - hit.point.y);
  const fade = 1 - height / under;
  if (fade <= 0) return null;
  const spread = CONTACT_SHADOW_REACH * (1 + height * SPREAD_PER_METRE);

  // The patch lies in the surface it fell on: its local Y is the ground's normal, its local Z the
  // body's forward pressed into that plane, so a shadow on a slope tilts with the slope and a
  // quadruped's long shadow still points where it faces.
  const normal = _normal.set(hit.normal.x, hit.normal.y, hit.normal.z).normalize();
  const forward = _forward.set(Math.sin(caster.yaw), 0, Math.cos(caster.yaw));
  // Never parallel to the normal: a horizontal direction and a normal at least `MIN_GROUND_NORMAL_Y`
  // up always leave something in the plane.
  forward.addScaledVector(normal, -forward.dot(normal)).normalize();
  // normal × forward, so (side, normal, forward) is a rotation and the patch keeps facing up. That is
  // the body's left, not its right (CLAUDE.md, "Left and right were swapped"); a patch measured by
  // |x| is the same on both sides, and the right would mirror it and turn its face to the ground.
  const side = _side.crossVectors(normal, forward).normalize();

  const { across, along, centre } = footprint;
  const cx = hit.point.x + forward.x * centre + normal.x * LIFT;
  const cy = hit.point.y + forward.y * centre + normal.y * LIFT;
  const cz = hit.point.z + forward.z * centre + normal.z * LIFT;
  // A unit square in X/Z, scaled to the footprint: columns are side·across, normal, forward·along.
  out.set(
    side.x * across * spread, normal.x, forward.x * along * spread, cx,
    side.y * across * spread, normal.y, forward.y * along * spread, cy,
    side.z * across * spread, normal.z, forward.z * along * spread, cz,
    0, 0, 0, 1,
  );
  return strength * fade;
}

/**
 * Half extents of whatever is under `root`, measured in `frame`'s space from its vertices: the 5th
 * to 95th percentile across and along, so one flung paw or a whisker does not set the size. Skinned
 * meshes are measured in their current pose. Returns null for an object with no vertices.
 */
export function measureFootprint(root: THREE.Object3D, frame: THREE.Object3D): Footprint | null {
  root.updateWorldMatrix(true, true);
  frame.updateWorldMatrix(true, false);
  const toFrame = new THREE.Matrix4().copy(frame.matrixWorld).invert();
  const xs: number[] = [];
  const zs: number[] = [];
  const v = new THREE.Vector3();
  const local = new THREE.Matrix4();
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const position = mesh.geometry.getAttribute('position');
    if (!position) return;
    local.multiplyMatrices(toFrame, mesh.matrixWorld);
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh) : null;
    for (let i = 0; i < position.count; i++) {
      if (skinned) skinned.getVertexPosition(i, v);
      else v.fromBufferAttribute(position, i);
      v.applyMatrix4(local);
      xs.push(Math.abs(v.x));
      zs.push(v.z);
    }
  });
  if (xs.length === 0) return null;
  xs.sort((a, b) => a - b);
  zs.sort((a, b) => a - b);
  const at = (list: number[], f: number) => list[Math.floor(f * (list.length - 1))] as number;
  const back = at(zs, 0.05);
  const front = at(zs, 0.95);
  return { across: at(xs, 0.95), along: (front - back) / 2, centre: (front + back) / 2 };
}

const VERTEX = /* glsl */ `
  attribute float shadowStrength;
  varying vec2 vUv;
  varying float vStrength;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vStrength = shadowStrength;
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying float vStrength;
  #include <fog_pars_fragment>
  void main() {
    // Elliptical by construction (the instance is scaled to the footprint); radial here.
    float r = length( vUv * 2.0 - 1.0 );
    // Wide and faint, and dark where it stands.
    float soft = 1.0 - smoothstep( 0.0, 1.0, r );
    float a = vStrength * ( 0.55 * soft + 0.45 * soft * soft * soft );
    // Fog hides the ground the patch darkens, so it hides the patch too: a dark spot drawn at full
    // strength into a white-out reads as a hole.
    #ifdef USE_FOG
      #ifdef FOG_EXP2
        float fogAmount = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
      #else
        float fogAmount = smoothstep( fogNear, fogFar, vFogDepth );
      #endif
      a *= 1.0 - fogAmount;
    #endif
    gl_FragColor = vec4( 0.0, 0.0, 0.0, a );
  }
`;

/** The material, exported so the test can read its shader text without a GL context. */
export function createContactShadowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    fog: true,
    transparent: true,
    depthWrite: false,
    // Wins the depth test against the very surface it lies on.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

export class ContactShadows {
  readonly mesh: THREE.InstancedMesh;
  private readonly strength: THREE.InstancedBufferAttribute;
  private readonly hit = makeRaycastResult();
  private readonly matrix = new THREE.Matrix4();

  constructor() {
    const geometry = new THREE.PlaneGeometry(2, 2);
    geometry.rotateX(-Math.PI / 2);
    this.strength = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CONTACT_SHADOWS), 1);
    this.strength.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('shadowStrength', this.strength);
    this.mesh = new THREE.InstancedMesh(geometry, createContactShadowMaterial(), MAX_CONTACT_SHADOWS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    // Instances move every frame; a bounding sphere computed once would cull them where they are not.
    this.mesh.frustumCulled = false;
    // First among the transparent objects, so water, the cage fence and particles blend over it.
    this.mesh.renderOrder = -1;
    this.mesh.name = 'contact-shadows';
  }

  /**
   * Place a patch under each caster. `enabled` is false whenever the shadow map is on — see the
   * header — and then only the dark under anybody's feet is drawn.
   */
  update(casters: Iterable<ShadowCaster>, world: PhysicsWorld, enabled: boolean): void {
    let count = 0;
    const lay = (strength: number | null): void => {
      if (strength === null || count >= MAX_CONTACT_SHADOWS) return;
      this.mesh.setMatrixAt(count, this.matrix);
      this.strength.setX(count, strength);
      count++;
    };
    for (const caster of casters) {
      if (!enabled && !caster.feet) continue;
      world.raycast(
        this.hit,
        { x: caster.x, y: caster.y + RAY_START, z: caster.z },
        DOWN,
        RAY_START + CONTACT_SHADOW_FADE,
      );
      if (enabled) lay(placeContactShadow(caster, this.hit, this.matrix));
      if (caster.feet) lay(placeContactShadow(caster, this.hit, this.matrix, FEET, FEET_STRENGTH, FEET_FADE));
    }
    this.mesh.count = count;
    if (count > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.strength.needsUpdate = true;
    }
    this.mesh.visible = count > 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
