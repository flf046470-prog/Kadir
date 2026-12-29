import * as THREE from 'three';
import { Rand } from '@kc/core';
import type { LevelDef } from '@kc/core';
import type { PerformanceProfile } from '../platform/Platform.js';
import { UNDERGROWTH_TALLEST, biomeFor, grassGround, undergrowthShare } from './Undergrowth.js';
import type { GrassGround } from './Undergrowth.js';
import { WIND } from './wind.js';

/**
 * Grass you stand in: tufts of real blades on the ground within six metres of the eye, where the
 * ground was a photograph seen edge on. Every tuft has its place, worked out from the square of ground it
 * is on, so walking away and back finds the same ones; only those near are held and drawn, in one call.
 * Nobody can hide in it (`UNDERGROWTH_TALLEST`), and it touches nothing.
 */

/** Metres from the eye where the tufts are gone; they start to sink a metre and a half before. */
export const GRASS_REACH = 6;
const CELL = 1.5;
/** Tufts tried to the square metre, and blades to a tuft. */
const FULL = { tries: 32, blades: 13, most: 3200 };
const LITE = { tries: 18, blades: 5, most: 840 };

type Spec = typeof FULL;

/** What a blade is bent out of: root, knee and tip. */
function tuftGeometry(blades: number): THREE.BufferGeometry {
  const rand = new Rand(41);
  const [at, normal, color, sway, index] = [[], [], [], [], []] as number[][] as [number[], number[], number[], number[], number[]];
  for (let b = 0; b < blades; b++) {
    const turn = ((b + rand.range(-0.35, 0.35)) / blades) * Math.PI * 2;
    const [s, c] = [Math.sin(turn), Math.cos(turn)];
    const root = rand.range(0.02, 0.24);
    const tall = rand.range(0.55, 1);
    const out = rand.range(0.15, 0.7) * tall;
    const wide = blades > 8 ? rand.range(0.035, 0.062) : rand.range(0.05, 0.08);
    const pale = rand.range(0.8, 1.2);
    const first = at.length / 3;
    // Up, and over at the tip, as wide as it is until past the knee.
    for (const [t, half] of [[0, 0.8], [0.55, 1], [1, 0]] as const) {
      const r = root + out * t * t;
      for (const side of half ? [-1, 1] : [0]) {
        at.push(s * r + c * side * half * wide * 0.5, tall * (t - 0.18 * t * t * (out / tall)) - 0.02, c * r - s * side * half * wide * 0.5);
        // Lit as the ground is, a little by which way it leans.
        const n = new THREE.Vector3(s * 0.35 + c * side * 0.25, 1, c * 0.35 - s * side * 0.25).normalize();
        normal.push(n.x, n.y, n.z);
        // Dark at the root, where the others stand round it.
        const k = (0.16 + 0.84 * t) * pale;
        color.push(k * (0.85 + 0.3 * t), k, k * (0.85 - 0.25 * t));
        sway.push(t * t);
      }
    }
    index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2, first + 2, first + 3, first + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setAttribute('sway', new THREE.Float32BufferAttribute(sway, 1));
  g.setIndex(index);
  return g;
}

/** Green in the wood, straw in the canyon, and dead stalks out of the snow. */
const COLOURS = { jungle: 0x6e833a, outback: 0xe0b070, glacier: 0xd9b98c } as const;

function grassMaterial(colour: number): THREE.MeshStandardMaterial {
  // Never tested against: it tells the occlusion pass, which would draw blades that have sunk, to leave it out.
  const material = new THREE.MeshStandardMaterial({ color: colour, vertexColors: true, side: THREE.DoubleSide, roughness: 0.7, metalness: 0, alphaTest: 0.01 });
  const wind = { get value() { return performance.now() / 1000; } };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = wind;
    shader.uniforms.uGale = WIND.gale;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float sway;\nuniform float uWind;\nuniform float uGale;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         {
           vec3 stands = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
           // Into the ground as it is left behind.
           float there = 1.0 - smoothstep( ${(GRASS_REACH - 1.6).toFixed(1)}, ${GRASS_REACH.toFixed(1)}, distance( stands, cameraPosition ) );
           transformed.y *= there;
           transformed.y -= 0.03 * ( 1.0 - there );
           float gust = 0.35 + uGale * ( 0.55 + 0.45 * sin( uWind * 0.41 + stands.x * 0.09 + stands.z * 0.12 ) );
           float lean = sin( uWind * 1.7 + stands.x * 0.9 + stands.z * 0.6 ) * 0.09 + sin( uWind * 4.9 + stands.x * 7.1 + stands.z * 5.3 ) * 0.03;
           transformed.xz += sway * gust * lean * vec2( 0.86, 0.5 );
         }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize( vNormal );')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
         reflectedLight.indirectSpecular *= 0.3;
         reflectedLight.directSpecular *= 0.12;
         #if NUM_DIR_LIGHTS > 0
         {
           // The sun through a blade, seen looking towards it.
           float into = pow( max( 0.0, dot( normalize( vViewPosition ), -directionalLights[ 0 ].direction ) ), 3.0 );
           #ifdef PLACE_LIT
             if ( placed ) into *= place.sun * place.clear;
           #endif
           reflectedLight.directDiffuse += directionalLights[ 0 ].color * diffuseColor.rgb * vec3( 0.85, 1.1, 0.35 ) * into * 0.12;
         }
         #endif`,
      );
  };
  material.customProgramCacheKey = () => 'grass';
  return material;
}

/** A square's tufts: sixteen numbers of where each stands, then three of its colour. */
interface Tufts {
  matrices: Float32Array;
  colours: Float32Array;
  count: number;
}

const _matrix = new THREE.Matrix4();
const _turn = new THREE.Quaternion();
const _lean = new THREE.Quaternion();
const _up = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Grass {
  readonly mesh: THREE.InstancedMesh;
  private readonly cells = new Map<string, Tufts>();
  private at = '';

  constructor(
    private readonly ground: GrassGround,
    private readonly seed: number,
    private readonly spec: Spec,
    colour: number = COLOURS.jungle,
  ) {
    this.mesh = new THREE.InstancedMesh(tuftGeometry(spec.blades), grassMaterial(colour), spec.most);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(spec.most * 3), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    // It is round the eye, wherever that looks.
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.name = 'grass';
    this.mesh.userData = { kind: 'grass', loose: true };
  }

  /** Lay out what stands round the eye; nothing to do until it is over another square. */
  see(eye: { x: number; y: number; z: number }): void {
    const [cx, cz] = [Math.floor(eye.x / CELL), Math.floor(eye.z / CELL)];
    const key = `${cx},${cz}`;
    if (key === this.at) return;
    this.at = key;
    const near: { x: number; z: number; d: number }[] = [];
    const reach = Math.ceil(GRASS_REACH / CELL);
    for (let x = cx - reach; x <= cx + reach; x++) {
      for (let z = cz - reach; z <= cz + reach; z++) {
        // From the nearest the eye can be to the nearest of it, before it is over the next square.
        const d = Math.hypot(Math.max(0, Math.abs(x - cx) - 1), Math.max(0, Math.abs(z - cz) - 1)) * CELL;
        if (d < GRASS_REACH) near.push({ x, z, d });
      }
    }
    // Should there be more than there is room for, the furthest go without.
    near.sort((a, b) => a.d - b.d);
    const matrices = this.mesh.instanceMatrix.array as Float32Array;
    const colours = (this.mesh.instanceColor as THREE.InstancedBufferAttribute).array as Float32Array;
    let count = 0;
    for (const { x, z } of near) {
      const tufts = this.cell(x, z);
      const n = Math.min(tufts.count, this.spec.most - count);
      matrices.set(tufts.matrices.subarray(0, n * 16), count * 16);
      colours.set(tufts.colours.subarray(0, n * 3), count * 3);
      count += n;
    }
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    (this.mesh.instanceColor as THREE.InstancedBufferAttribute).needsUpdate = true;
  }

  private cell(cx: number, cz: number): Tufts {
    const key = `${cx},${cz}`;
    const known = this.cells.get(key);
    if (known) return known;
    const rand = new Rand((this.seed ^ Math.imul(cx + 4096, 0x9e3779b1) ^ Math.imul(cz + 4096, 0x85ebca6b)) >>> 0);
    const tries = Math.round(this.spec.tries * CELL * CELL);
    const [matrices, colours]: [number[], number[]] = [[], []];
    for (let i = 0; i < tries; i++) {
      const [x, z] = [(cx + rand.next()) * CELL, (cz + rand.next()) * CELL];
      const [dice, big, pale, turn] = [rand.next(), rand.next(), rand.next(), rand.range(0, Math.PI * 2)];
      const here = this.ground(x, z);
      if (!here || dice >= here.grows) continue;
      const high = Math.min(UNDERGROWTH_TALLEST, 0.11 + 0.23 * big * (0.4 + 0.6 * here.grows));
      _lean.setFromUnitVectors(UP, _up.set(here.up[0], here.up[1], here.up[2]));
      _matrix.compose(new THREE.Vector3(x, here.y, z), _lean.multiply(_turn.setFromAxisAngle(UP, turn)), new THREE.Vector3(1 + 0.5 * big, 1, 1 + 0.5 * big).multiplyScalar(high));
      matrices.push(..._matrix.elements);
      // Some of it yellowed, none of it one green.
      const dry = Math.max(0, pale - 0.72) * 2.4;
      const l = 0.6 + 0.5 * pale;
      colours.push(l * (1 + dry * 0.9), l * (1 + dry * 0.25), l * (1 - dry * 0.1));
    }
    const tufts = { matrices: Float32Array.from(matrices), colours: Float32Array.from(colours), count: matrices.length / 16 };
    // A round goes over a map many times; this is every square of it, and a few megabytes at the most.
    this.cells.set(key, tufts);
    return tufts;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

/** The grass of a map, or null where none grows or the machine draws no textures at all. */
export function plantGrass(level: LevelDef, profile: Pick<PerformanceProfile, 'foliageBudget' | 'textureDetail'>): Grass | null {
  const biome = biomeFor(level.id);
  if (!biome || undergrowthShare(profile) <= 0) return null;
  return new Grass(grassGround(level), level.seed, profile.foliageBudget < 160 ? LITE : FULL, COLOURS[biome]);
}
