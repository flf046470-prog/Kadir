import * as THREE from 'three';
import { SHAFT_ORDER } from './order.js';
import { makeRaycastResult } from '@kc/core';
import type { LevelDef, PhysicsWorld } from '@kc/core';
import { WIND } from './wind.js';
import { skyLook } from './moments.js';
import { treeSites } from './Trees.js';

/**
 * The air of a map; of a wood in the morning: mist that lies on the ground and thins out upwards, blue with
 * distance and gold towards the sun, and the light that comes down through it between the crowns.
 *
 * The mist is put into three.js's own fog, so everything that fades into the distance is in it. It is
 * worked out from where a point is, with no picture read: a headset pays two exponentials a pixel. The
 * shafts are one draw call of soft flat strips along the sun's own way. Nothing of the post-processing a
 * headset cannot have is in either.
 */

export interface MistLook {
  /** Share of what is behind it that a metre of the mist takes away, at the ground. */
  thick: number;
  /** Metres up at which it is a third as thick. */
  height: number;
  /** Clear for this far: what is within reach is seen as it is. */
  from: number;
  /** Multiplied into the horizon's colour. */
  tint: readonly [number, number, number];
  /** How much thicker the air is in front of the mountains than on a clear day. */
  land: number;
  /** How much gold it takes looking towards the sun. */
  glow: number;
}

const MISTS: Readonly<Record<string, MistLook>> = {
  'jungle-world': { thick: 0.00625, height: 11, from: 15, tint: [0.64, 0.82, 1.06], glow: 0.55, land: 1.25 },
  // Snow carried on the wind, low over the ice; and dust, which is thin, stands high and is the ground's own red.
  'glacier-world': { thick: 0.0075, height: 7, from: 15, tint: [0.9, 0.98, 1.08], glow: 0.12, land: 1.05 },
  'outback-station': { thick: 0.0032, height: 16, from: 15, tint: [1.08, 0.95, 0.84], glow: 0.3, land: 1.1 },
};
export const mistLook = (levelId: string): MistLook | null => MISTS[levelId] ?? null;

function shared<T extends { clone(): unknown }>(value: T): { value: T } {
  value.clone = () => value;
  return { value };
}

export const MIST_UNIFORMS = {
  /** x: how thick at the ground (0 for none). y: 1 over its height. z: clear until. w: how much gold. */
  uMist: shared(new THREE.Vector4(0, 0.1, 0, 0)),
  /** Multiplied into the fog's own colour, which three.js hands over ready for wherever it is drawn to. */
  uMistTint: shared(new THREE.Color()),
  uMistSun: shared(new THREE.Vector3(0, 1, 0)),
  uMistGold: shared(new THREE.Color()),
};

const VARY = 'varying vec3 vMistWay;\n';
const FRAGMENT = /* glsl */ `
	uniform vec4 uMist;
	uniform vec3 uMistTint;
	uniform vec3 uMistSun;
	uniform vec3 uMistGold;
`;
const MIST = /* glsl */ `
	if ( uMist.x > 0.0 ) {
		float mistFar = length( vMistWay );
		vec3 mistWay = vMistWay / max( mistFar, 1e-3 );
		// The mist between the eye and here, thinning upwards: its mean over the way there.
		float climb = clamp( vMistWay.y * uMist.y, -8.0, 40.0 );
		float mean = exp( clamp( - cameraPosition.y * uMist.y, -8.0, 1.0 ) ) * ( abs( climb ) > 1e-3 ? ( 1.0 - exp( - climb ) ) / climb : 1.0 );
		float mist = 1.0 - exp( - uMist.x * mean * max( 0.0, mistFar - uMist.z ) );
		float towards = max( 0.0, dot( mistWay, uMistSun ) );
		towards *= towards;
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * uMistTint + uMistGold * uMist.w * towards * towards * smoothstep( 40.0, 90.0, mistFar ), min( mist, 0.92 ) );
	}
`;

let installed = false;

/** Put it into the fog. Before the first material is compiled; more than once is once. */
export function installMist(): void {
  if (installed) return;
  installed = true;
  const chunk = THREE.ShaderChunk;
  const put = (name: 'fog_pars_vertex' | 'fog_vertex' | 'fog_pars_fragment' | 'fog_fragment', after: string, add: string): void => {
    if (!chunk[name].includes(after)) throw new Error(`three.js's ${name} has changed`);
    chunk[name] = chunk[name].replace(after, () => `${after}\n${add}`);
  };
  put('fog_pars_vertex', 'varying float vFogDepth;', VARY);
  // The way to here from the eye, turned back out of the eye's own directions.
  put('fog_vertex', 'vFogDepth = - mvPosition.z;', 'vMistWay = mvPosition.xyz * mat3( viewMatrix );');
  put('fog_pars_fragment', 'varying float vFogDepth;', VARY + FRAGMENT);
  put('fog_fragment', 'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );', MIST);
  // The map's own fog starts where the mist does, thinner by as much, and takes its colour.
  chunk.fog_fragment = chunk.fog_fragment
    .replace('- fogDensity * fogDensity * vFogDepth * vFogDepth', '- fogDensity * fogDensity * fogFar_ * fogFar_')
    .replace('#ifdef FOG_EXP2', 'bool misty = uMist.x > 0.0;\n\tfloat fogFar_ = misty ? 0.7 * max( 0.0, vFogDepth - uMist.z ) : vFogDepth;\n\t#ifdef FOG_EXP2')
    .replace('gl_FragColor.rgb, fogColor, fogFactor )', 'gl_FragColor.rgb, misty ? fogColor * uMistTint : fogColor, fogFactor )');
  if (!chunk.fog_fragment.includes('fogFar_ * fogFar_')) throw new Error("three.js's fog_fragment has changed");
  for (const name of ['physical', 'standard', 'lambert', 'phong', 'toon', 'basic', 'matcap', 'points', 'sprite', 'dashed'] as const) Object.assign(THREE.ShaderLib[name].uniforms, MIST_UNIFORMS);
}

/** How bright the shafts are, in the sun's colour; black for none. */
export const SHAFT_LIGHT = shared(new THREE.Color(0, 0, 0));

/**
 * The air under a sky: `sun` is the sun's colour and how strong it is, `share` how much of
 * the morning's mist is there (none of it in a cave or under water, all of it at night), `beams` whether
 * the sun stands where the shafts were laid, `developed` whether it is drawn straight to the screen.
 */
export function setMist(look: MistLook | null, sun: THREE.Color, strength: number, way: { x: number; y: number; z: number }, share: number, beams: boolean, developed = true): void {
  const { uMist, uMistTint, uMistSun, uMistGold } = MIST_UNIFORMS;
  const there = look ? share : 0;
  uMist.value.set((look?.thick ?? 0) * there, 1 / (look?.height ?? 10), look?.from ?? 0, look?.glow ?? 0);
  // With post-processing the fog goes in before the picture is developed, which then brightens it.
  if (look) uMistTint.value.setRGB(...look.tint, THREE.LinearSRGBColorSpace).multiplyScalar(developed ? 1 : 0.5);
  uMistSun.value.set(way.x, way.y, way.z).normalize();
  uMistGold.value.copy(sun).multiplyScalar(developed ? strength : strength * 0.5);
  SHAFT_LIGHT.value.copy(sun).multiplyScalar(beams ? strength * there : 0);
}

export interface Shaft {
  /** Where it meets the ground. */
  x: number;
  y: number;
  z: number;
  /** Metres along the sun's way from the ground up to the crowns, and across. */
  long: number;
  wide: number;
  bright: number;
}

const REACH = 34;

/**
 * Where the sun comes through between the crowns: places on the ground it reaches unhindered, past the
 * edge of some tree's leaves on its way. The same for everybody, and spread out.
 */
export function findShafts(level: Pick<LevelDef, 'id' | 'colliders' | 'props' | 'playRadius'>, world: PhysicsWorld, most: number): Shaft[] {
  // Only a closed wood has beams: gums stand too far apart, and on the ice nothing does.
  if (level.id !== 'jungle-world') return [];
  const { x, y, z } = skyLook(level.id, 'day').light;
  const size = Math.hypot(x, y, z);
  const sun = { x: x / size, y: y / size, z: z / size };
  const crowns = treeSites(level)
    .filter((site) => site.crown)
    .map(({ trunk }) => ({ x: trunk.center.x, y: trunk.center.y + trunk.halfHeight + 1.5, z: trunk.center.z, r: Math.min(7.6, Math.max(4, trunk.halfHeight * 0.72)) }));
  const hit = makeRaycastResult();
  const found: (Shaft & { fits: number })[] = [];
  const golden = 2.399963;
  for (let i = 0; i < 900; i++) {
    const out = Math.sqrt((i + 0.5) / 900) * level.playRadius * 0.95;
    const [px, pz] = [Math.cos(i * golden) * out, Math.sin(i * golden) * out];
    world.raycast(hit, { x: px, y: 3, z: pz }, { x: 0, y: -1, z: 0 }, 8);
    if (!hit.hit || hit.normal.y < 0.9) continue;
    const ground = hit.point.y;
    world.raycast(hit, { x: px, y: ground + 0.2, z: pz }, sun, REACH);
    if (hit.hit) continue;
    // How close it comes to the edge of a crown, from outside.
    let nearest = Infinity;
    let along = 0;
    for (const c of crowns) {
      const t = (c.x - px) * sun.x + (c.y - ground) * sun.y + (c.z - pz) * sun.z;
      if (t < 5 || t > REACH) continue;
      const d = Math.hypot(px + sun.x * t - c.x, ground + sun.y * t - c.y, pz + sun.z * t - c.z) - c.r * 0.75;
      if (Math.abs(d) < Math.abs(nearest)) [nearest, along] = [d, t];
    }
    if (Math.abs(nearest) > 1.6) continue;
    const vary = (i * 0.618034) % 1;
    found.push({ x: px, y: ground, z: pz, long: along + 1.5, wide: 0.7 + vary * 1.5, bright: 0.55 + ((i * 0.381966) % 1) * 0.45, fits: Math.abs(nearest) });
  }
  found.sort((a, b) => a.fits - b.fits);
  const kept: Shaft[] = [];
  for (const { fits: _, ...s } of found) {
    if (kept.length >= most) break;
    if (kept.every((k) => Math.hypot(k.x - s.x, k.z - s.z) > 3.2)) kept.push(s);
  }
  return kept;
}

/** The strips, one draw call, or null where there are none. They turn about the sun's way to face whoever looks. */
export function shaftMesh(level: Pick<LevelDef, 'id'>, shafts: readonly Shaft[]): THREE.Mesh | null {
  if (shafts.length === 0) return null;
  const { x, y, z } = skyLook(level.id, 'day').light;
  const feet: number[] = [];
  const shapes: number[] = [];
  const corners: number[] = [];
  const index: number[] = [];
  shafts.forEach((s, i) => {
    for (const [u, v] of [[-1, 0], [1, 0], [1, 1], [-1, 1]] as const) {
      feet.push(s.x, s.y, s.z);
      shapes.push(s.long, s.wide, s.bright);
      corners.push(u, v);
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(feet, 3));
  geometry.setAttribute('shape', new THREE.Float32BufferAttribute(shapes, 3));
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute(corners, 2));
  geometry.setIndex(index);
  const material = new THREE.ShaderMaterial({
    name: 'shafts',
    uniforms: {
      uSunWay: { value: new THREE.Vector3(x, y, z).normalize() },
      uLight: SHAFT_LIGHT,
      uTime: { get value() { return performance.now() / 1000; } },
      uGale: WIND.gale,
    },
    vertexShader: /* glsl */ `
      attribute vec3 shape;
      attribute vec2 corner;
      uniform vec3 uSunWay;
      varying vec2 vAt;
      varying float vSeen;
      varying float vSeed;
      varying float vAway;
      void main() {
        vec3 middle = position + uSunWay * shape.x * corner.y;
        vec3 toEye = cameraPosition - middle;
        vec3 side = normalize( cross( uSunWay, toEye ) + vec3( 1e-4 ) );
        // It spreads a little on the way down.
        vec3 at = middle + side * corner.x * shape.y * mix( 1.25, 0.7, corner.y );
        vAt = corner;
        vSeed = position.x * 0.37 + position.z * 0.73;
        // Mist throws light on, much more than back: brightest looking up into the sun.
        float into = max( 0.0, dot( normalize( - toEye ), uSunWay ) );
        vSeen = shape.z * ( 0.2 + 0.8 * into * into );
        vec4 seen = viewMatrix * vec4( at, 1.0 );
        vAway = - seen.z;
        gl_Position = projectionMatrix * seen;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLight;
      uniform float uTime;
      uniform float uGale;
      varying vec2 vAt;
      varying float vSeen;
      varying float vSeed;
      varying float vAway;
      void main() {
        float edge = 1.0 - vAt.x * vAt.x;
        // Leaves stir over it: streaks inside that come and go.
        float x = vAt.x * 2.6 + vSeed;
        float streaks = 0.78 + 0.15 * sin( x * 3.1 + uTime * 0.23 ) + 0.07 * sin( x * 7.7 - uTime * 0.31 * ( 0.6 + uGale ) );
        float ends = smoothstep( 0.0, 0.12, vAt.y ) * smoothstep( 0.8, 0.15, vAt.y );
        // Nobody walks into a wall of light: gone within reach, and in the far mist.
        float near = smoothstep( 1.5, 6.0, vAway ) * smoothstep( 75.0, 35.0, vAway );
        gl_FragColor = vec4( uLight * edge * edge * streaks * ends * near * vSeen * 0.15, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    // Light added, but among the solid things: the see-through ones are all drawn after the last of those.
    transparent: false,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'shafts';
  mesh.frustumCulled = false;
  mesh.userData.loose = true;
  mesh.renderOrder = SHAFT_ORDER;
  return mesh;
}
