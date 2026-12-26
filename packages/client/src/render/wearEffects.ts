import * as THREE from 'three';

import type { CosmeticBuild } from './cosmetics.js';
import { cloth, type Tint } from './wearCloth.js';
import { dyed, shade, type Colors, type Kit } from './wearKit.js';

/** What goes about with a player and what is left behind one: light, smoke, leaves and frost. */
type Recipe = (kit: Kit, colors: Colors) => Pick<CosmeticBuild, 'node' | 'handNodes' | 'animate'>;

const TURN = Math.PI * 2;
const { lerp, smoothstep, clamp } = THREE.MathUtils;
const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
/** Anything from 0 to 1, always the same for a number. */
const chance = (n: number): number => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;

/** Recent positions of the wearer's feet, oldest first, each with its age in seconds. */
export class TrailHistory {
  readonly points: { position: THREE.Vector3; age: number }[] = [];

  constructor(
    private readonly capacity: number,
    private readonly spacing: number,
    private readonly lifetime: number,
  ) {}

  /** Age every point, drop the expired, and record `origin` if it has moved far enough. */
  step(origin: THREE.Vector3, dt: number, emitting: boolean): void {
    for (const point of this.points) point.age += dt;
    while (this.points.length > 0 && (this.points[0] as { age: number }).age > this.lifetime) this.points.shift();
    if (!emitting) return;
    const newest = this.points[this.points.length - 1];
    if (newest && newest.position.distanceTo(origin) < this.spacing) return;
    this.points.push({ position: origin.clone(), age: 0 });
    if (this.points.length > this.capacity) this.points.shift();
  }
}

/** Put a world-space point into `node`'s local frame. */
export function toLocal(node: THREE.Object3D, world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  return node.worldToLocal(out.copy(world));
}

// ---------------------------------------------------------------------------------------------
// Motes: many small soft things in one draw call, each with its own size, colour and strength.
// ---------------------------------------------------------------------------------------------

const LOOKS = {
  /** A cloud of dust: ragged, and lighter where the sky is. */
  smoke: `
    vec2 q = ( gl_PointCoord - 0.5 ) * 2.0;
    vec2 g = q * 2.1 + vMote.y * 40.0;
    vec2 i = floor( g ), f = fract( g );
    f = f * f * ( 3.0 - 2.0 * f );
    vec4 h = fract( sin( vec4( dot( i, vec2( 12.7, 31.1 ) ), dot( i + vec2( 1, 0 ), vec2( 12.7, 31.1 ) ), dot( i + vec2( 0, 1 ), vec2( 12.7, 31.1 ) ), dot( i + vec2( 1, 1 ), vec2( 12.7, 31.1 ) ) ) ) * 437.58 );
    float ragged = mix( mix( h.x, h.y, f.x ), mix( h.z, h.w, f.x ), f.y );
    diffuseColor.rgb *= 0.86 + 0.2 * ( ragged - q.y );
    diffuseColor.a *= vMote.x * ( 1.0 - smoothstep( 0.15, 1.0, length( q ) + ( ragged - 0.35 ) * 0.7 ) );`,
  /** A point of light: hot in the middle, and a halo. */
  light: `
    float d = length( gl_PointCoord - 0.5 ) * 2.0;
    diffuseColor.rgb = diffuseColor.rgb * ( exp( - d * d * 9.0 ) * 1.1 + max( 0.0, 1.0 - d ) * max( 0.0, 1.0 - d ) * 0.45 ) + vec3( exp( - d * d * 60.0 ) ) * 0.8;
    diffuseColor.a *= vMote.x;`,
  /** A glint: what a bright speck does to an eye, four fine rays and a core. */
  glint: `
    vec2 q = abs( gl_PointCoord - 0.5 ) * 2.0;
    float fade = max( 0.0, 1.0 - length( q ) );
    float rays = exp( - q.x * 26.0 ) * fade * fade + exp( - q.y * 26.0 ) * fade * fade;
    float core = exp( - dot( q, q ) * 60.0 );
    diffuseColor.rgb = diffuseColor.rgb * ( rays + core ) * 1.5 + vec3( core * 0.8 );
    diffuseColor.a *= vMote.x;`,
} as const;

interface Motes {
  points: THREE.Points;
  set(i: number, x: number, y: number, z: number, size: number, colour: THREE.Color, strength: number): void;
  /** Show the first `count`. */
  done(count: number): void;
}

function motes(kit: Kit, count: number, look: keyof typeof LOOKS): Motes {
  const geometry = kit.geo(new THREE.BufferGeometry());
  const [position, color, mote] = [new Float32Array(count * 3), new Float32Array(count * 3), new Float32Array(count * 3)];
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geometry.setAttribute('aMote', new THREE.BufferAttribute(mote, 3));
  geometry.setDrawRange(0, 0);
  const material = kit.own(new THREE.PointsMaterial({ size: 1, vertexColors: true, transparent: true, depthWrite: false, blending: look === 'smoke' ? THREE.NormalBlending : THREE.AdditiveBlending }));
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aMote;\nvarying vec2 vMote;')
      .replace('gl_PointSize = size;', '// In metres: a size on its own is one only at a right angle of view.\ngl_PointSize = size * aMote.x * projectionMatrix[ 1 ][ 1 ];\nvMote = aMote.yz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vMote;').replace('#include <color_fragment>', `#include <color_fragment>\n{${LOOKS[look]}\n}`);
  };
  material.customProgramCacheKey = () => `mote:${look}`;
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return {
    points,
    set(i, x, y, z, size, colour, strength) {
      position.set([x, y, z], i * 3);
      color.set([colour.r, colour.g, colour.b], i * 3);
      mote.set([size, strength, (i * 0.618) % 1], i * 3);
    },
    done(shown) {
      geometry.setDrawRange(0, shown);
      for (const name of ['position', 'color', 'aMote']) geometry.getAttribute(name).needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Ribbons: a band of light along where somebody has been, coloured across and fading along.
// ---------------------------------------------------------------------------------------------

interface Ribbon {
  mesh: THREE.Mesh;
  draw(node: THREE.Object3D, history: TrailHistory, life: number, time: number): void;
}

function ribbon(kit: Kit, capacity: number, across: readonly { at: number; colour: THREE.Color; strength: number }[], { high, wide, sway }: { high: number; wide: number; sway: number }): Ribbon {
  const W = across.length;
  const geometry = kit.geo(new THREE.BufferGeometry());
  const [position, color] = [new Float32Array(capacity * W * 3), new Float32Array(capacity * W * 4)];
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 4));
  const index: number[] = [];
  for (let i = 0; i + 1 < capacity; i++) for (let k = 0; k + 1 < W; k++) {
    const a = i * W + k;
    index.push(a, a + W, a + 1, a + 1, a + W, a + W + 1);
  }
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  const mesh = new THREE.Mesh(geometry, kit.basic({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  mesh.frustumCulled = false;
  const local = v3(0, 0, 0);
  return {
    mesh,
    draw(node, history, life, time) {
      history.points.forEach((point, i) => {
        toLocal(node, point.position, local);
        const t = Math.min(1, point.age / life);
        const wave = Math.sin(point.position.x * 2.3 + point.position.z * 2.9 + time * 1.7) * sway * t;
        // Thin where it starts, at the body, and where it ends.
        const half = wide * 0.5 * smoothstep(t, -0.12, 0.12) * (1 - t * 0.45);
        const strength = (1 - t) ** 1.3 * smoothstep(i, -1, 2) * smoothstep(t, 0, 0.14);
        across.forEach((band, k) => {
          position.set([local.x, local.y + high + wave + band.at * half, local.z], (i * W + k) * 3);
          color.set([band.colour.r, band.colour.g, band.colour.b, band.strength * strength], (i * W + k) * 4);
        });
      });
      geometry.setDrawRange(0, Math.max(0, history.points.length - 1) * (W - 1) * 6);
      geometry.getAttribute('position').needsUpdate = geometry.getAttribute('color').needsUpdate = true;
      mesh.visible = history.points.length > 1;
    },
  };
}

const group = (...parts: THREE.Object3D[]): THREE.Group => new THREE.Group().add(...parts);

// ---------------------------------------------------------------------------------------------
// Effects.
// ---------------------------------------------------------------------------------------------

/** Specks turning in the light: most of the time not there, and then a glint. */
const sparkle: Recipe = (kit, c) => {
  const COUNT = 26;
  const glints = motes(kit, COUNT, 'glint');
  const [warm, white, hue] = [new THREE.Color(c.main), new THREE.Color(0xffffff), new THREE.Color()];
  return {
    node: group(glints.points),
    handNodes: [],
    animate: ({ time }) => {
      for (let i = 0; i < COUNT; i++) {
        const s = i * 2.399;
        const a = s + time * (0.25 + 0.3 * chance(i));
        const r = 0.36 + 0.24 * chance(i + 40) + 0.04 * Math.sin(time + s);
        const lit = Math.max(0, Math.sin(time * (1.6 + chance(i + 9) * 1.5) + s * 5)) ** 5;
        glints.set(i, Math.sin(a) * r, -0.6 + ((chance(i + 80) + time * 0.06) % 1) * 1.25, 0.18 + Math.cos(a) * r, (0.08 + 0.12 * chance(i + 7)) * (0.55 + 0.45 * lit), hue.copy(warm).lerp(white, chance(i + 3) * 0.5), lit);
      }
      glints.done(COUNT);
    },
  };
};

/** Gum leaves, long and curved, some green and some already dry, carried round by a wind of their own. */
const leaves: Recipe = (kit, c) => {
  const COUNT = 18;
  const leaf = kit.geo(cloth(4, 9, (u, v) => {
    const x = (u * 2 - 1) * 0.5 * Math.sin(Math.PI * Math.min(1, v * 0.96 + 0.02)) ** 0.75 * (1 - 0.3 * v) * 0.056;
    // A sickle, folded along its rib, with its tip turned down.
    return v3(x + 0.022 * Math.sin(v * 2.4), 0.012 * Math.sin(v * 3) - 0.03 * v * v + Math.abs(x) * 0.45, (v - 0.5) * 0.16);
  }, { tint: (u, v) => (0.8 + 0.32 * Math.exp(-(((u - 0.5) / 0.13) ** 2)) - 0.22 * smoothstep(v, 0.86, 1)) }));
  const skin = kit.mat(0xffffff, { flatShading: false, vertexColors: true, side: THREE.DoubleSide, roughness: 0.62 });
  const swirl = new THREE.InstancedMesh(leaf, skin, COUNT);
  swirl.frustumCulled = false;
  const greens = [dyed(c.main, 0.42, 0.62), dyed(shade(c.main, -0.1), 0.45, 0.7), 0x7d7a45, 0x9a6a38, 0x5f7d5a];
  for (let i = 0; i < COUNT; i++) swirl.setColorAt(i, new THREE.Color(greens[i % greens.length]!));
  const [place, turn, spin, at, one] = [v3(0, 0, 0), new THREE.Quaternion(), new THREE.Euler(0, 0, 0, 'YXZ'), new THREE.Matrix4(), v3(1, 1, 1)];
  return {
    node: group(swirl),
    handNodes: [],
    animate: ({ time }) => {
      for (let i = 0; i < COUNT; i++) {
        const t = (time * (0.1 + 0.05 * chance(i)) + chance(i + 30)) % 1;
        const a = -time * (1.1 + 0.4 * chance(i + 5)) - i * 2.399;
        // Up from the ground and out, and gone at the top.
        const r = 0.34 + 0.24 * t + 0.05 * Math.sin(time * 2.1 + i);
        place.set(Math.sin(a) * r, -0.95 + 1.75 * t + 0.05 * Math.sin(time * 3 + i * 2), 0.16 + Math.cos(a) * r);
        // Flat to the wind and rocking, turning over now and then.
        turn.setFromEuler(spin.set(Math.sin(time * 2.6 + i) * 0.7, a - Math.PI / 2, Math.sin(time * 1.9 + i * 1.7) * 1.1 + (chance(i + 11) > 0.7 ? time * 3 : 0)));
        swirl.setMatrixAt(i, at.compose(place, turn, one.setScalar((1.0 + 0.6 * chance(i + 17)) * Math.min(1, t * 8, (1 - t) * 6))));
      }
      swirl.instanceMatrix.needsUpdate = true;
    },
  };
};

/** Soap bubbles: nothing but a skin, brightest at its edge, with the colours a thin film has. */
const bubbles: Recipe = (kit, c) => {
  const COUNT = 20;
  const film = kit.mat(c.main, { flatShading: false, roughness: 0.03, metalness: 0, transparent: true, depthWrite: false });
  film.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vThick;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvThick = position.y * 9.0 + position.x * 5.0 + instanceMatrix[ 3 ].y * 2.0;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vThick;')
      .replace('#include <opaque_fragment>', `float edge = 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
        vec3 bands = 0.5 + 0.5 * cos( 6.2832 * ( edge * 1.6 + vThick * 0.35 ) + vec3( 0.0, 2.1, 4.2 ) );
        float shine = max( outgoingLight.r, max( outgoingLight.g, outgoingLight.b ) );
        outgoingLight = mix( outgoingLight, bands * 1.1, 0.55 ) + pow( edge, 4.0 ) * 0.6;
        diffuseColor.a = clamp( 0.16 + 0.95 * pow( edge, 1.1 ) + smoothstep( 1.0, 2.2, shine ), 0.0, 1.0 );
        #include <opaque_fragment>`);
  };
  film.customProgramCacheKey = () => 'bubble';
  const swarm = new THREE.InstancedMesh(kit.geo(new THREE.SphereGeometry(0.055, 16, 12)), film, COUNT);
  const glint = new THREE.InstancedMesh(kit.geo(new THREE.SphereGeometry(0.0065, 6, 4).scale(1.5, 0.8, 0.5).rotateZ(0.6).translate(-0.024, 0.032, 0.036)), kit.basic({ color: c.accent, transparent: true, opacity: 0.85 }), COUNT);
  swarm.frustumCulled = glint.frustumCulled = false;
  const [at, size, place, still] = [new THREE.Matrix4(), v3(0, 0, 0), v3(0, 0, 0), new THREE.Quaternion()];
  return {
    node: group(swarm, glint),
    handNodes: [],
    animate: ({ time }) => {
      for (let i = 0; i < COUNT; i++) {
        const t = (time * (0.12 + 0.1 * chance(i)) + chance(i + 20)) % 1;
        const a = i * 2.399 + Math.sin(time * 0.5 + i) * 0.4;
        const r = 0.32 + 0.24 * chance(i + 50);
        place.set(Math.sin(a) * r + Math.sin(time * 1.9 + i) * 0.03, -0.75 + t * 1.8, 0.18 + Math.cos(a) * r + Math.cos(time * 1.6 + i * 2) * 0.03);
        const s = (0.3 + 1.0 * chance(i + 70) ** 1.6) * Math.min(1, t * 7) * (t > 0.97 ? 0 : 1);
        const wobble = 1 + Math.sin(time * 7 + i * 3) * 0.045;
        at.compose(place, still, size.set(s * wobble, s / wobble, s * wobble));
        swarm.setMatrixAt(i, at);
        glint.setMatrixAt(i, at);
      }
      swarm.instanceMatrix.needsUpdate = glint.instanceMatrix.needsUpdate = true;
    },
  };
};

/** A small cloud that keeps to one kangaroo and rains on it: vapour, dark beneath, always turning over. */
const raincloud: Recipe = (kit, c) => {
  const [PUFFS, DROPS] = [44, 30];
  const cloud = motes(kit, PUFFS, 'smoke');
  const [dark, light, hue] = [new THREE.Color(shade(c.main, -0.3)), new THREE.Color(shade(c.main, 0.24)), new THREE.Color()];
  const rain = new THREE.InstancedMesh(kit.geo(new THREE.CylinderGeometry(0.0012, 0.0026, 0.1, 4)), kit.basic({ color: shade(c.accent, 0.12), transparent: true, opacity: 0.5, depthWrite: false }), DROPS);
  rain.frustumCulled = false;
  const at = new THREE.Matrix4();
  const puffs = Array.from({ length: PUFFS }, (_, i) => {
    const a = i * 2.399;
    const r = Math.sqrt((i + 0.5) / PUFFS);
    const heap = (1 - r * r) * (0.35 + 0.65 * chance(i));
    return { x: Math.sin(a) * r * 0.27, y: -0.05 + heap * 0.19, z: Math.cos(a) * r * 0.17, size: 0.17 + 0.13 * (1 - r) + 0.05 * chance(i + 6) };
    // The low ones first: a soft thing drawn over another hides it.
  }).toSorted((a, b) => a.y - b.y);
  return {
    node: group(cloud.points, rain),
    handNodes: [],
    animate: ({ time, speed }) => {
      const [x, y, z] = [Math.sin(time * 0.6) * 0.04, 1.0 + Math.sin(time * 1.1) * 0.02, 0.2 - Math.min(0.2, speed * 0.02)];
      puffs.forEach((p, i) => {
        const turn = time * 0.4 + i * 1.7;
        cloud.set(i, x + p.x + Math.sin(turn) * 0.014, y + p.y + Math.cos(turn * 0.8) * 0.01, z + p.z, p.size * (1 + 0.05 * Math.sin(turn * 1.3)), hue.copy(dark).lerp(light, smoothstep(p.y, -0.05, 0.11)), 0.8);
      });
      cloud.done(PUFFS);
      for (let i = 0; i < DROPS; i++) {
        const fall = (time * 1.7 + i * 0.618) % 1;
        const a = i * 2.399;
        const r = 0.24 * Math.sqrt((i + 0.5) / DROPS);
        rain.setMatrixAt(i, at.makeTranslation(x + Math.sin(a) * r, y - 0.08 - fall * 1.5, z + Math.cos(a) * r * 0.65));
      }
      rain.instanceMatrix.needsUpdate = true;
    },
  };
};

// ---------------------------------------------------------------------------------------------
// Trails: a history in the world, drawn in the node's own frame every tick.
// ---------------------------------------------------------------------------------------------

/** Dust off the ground: thick where a foot has just been, and thinning as it spreads. */
const dust: Recipe = (kit, c) => {
  const [STEPS, EACH, LIFE] = [16, 3, 1.1];
  const history = new TrailHistory(STEPS, 0.38, LIFE);
  const smoke = motes(kit, STEPS * EACH, 'smoke');
  const [earth, hue, local] = [new THREE.Color(dyed(c.main, 1.1, 0.72)), new THREE.Color(), v3(0, 0, 0)];
  const node = group(smoke.points);
  return {
    node,
    handNodes: [],
    // Nothing while airborne or standing still.
    animate: ({ origin, dt, speed, grounded }) => {
      history.step(origin, dt, grounded && speed > 1.5);
      node.updateWorldMatrix(true, false);
      history.points.forEach((point, i) => {
        const life = point.age / LIFE;
        const s = point.position.x * 31.7 + point.position.z * 17.3;
        toLocal(node, point.position, local);
        for (let k = 0; k < EACH; k++) {
          const [a, out] = [chance(s + k) * TURN, 0.05 + 0.26 * Math.sqrt(life) * (0.4 + chance(s + k * 3.1))];
          smoke.set(i * EACH + k, local.x + Math.sin(a) * out, local.y + 0.05 + 0.24 * Math.sqrt(life) * (0.3 + chance(s + k * 5.7)), local.z + Math.cos(a) * out, 0.18 + 0.5 * Math.sqrt(life), hue.copy(earth).multiplyScalar(0.85 + 0.25 * chance(s + k * 7)), 0.85 * smoothstep(life, 0, 0.06) * (1 - life) ** 1.2);
        }
      });
      smoke.done(history.points.length * EACH);
    },
  };
};

const SPECTRUM = [0xe0322c, 0xf07a1c, 0xf4d13a, 0x3fae4a, 0x2f7fd6, 0x4a48b8, 0x7d3fa8];

/** A rainbow as the sky draws one: seven colours running into each other, and no edge to either side. */
const rainbow: Recipe = (kit) => {
  const LIFE = 1.1;
  const history = new TrailHistory(34, 0.16, LIFE);
  const bands = SPECTRUM.map((hue, i) => ({ at: 1 - ((i + 1) / (SPECTRUM.length + 1)) * 2, colour: new THREE.Color(hue), strength: 0.62 }));
  const bow = ribbon(kit, 34, [{ at: 1, colour: bands[0]!.colour, strength: 0 }, ...bands, { at: -1, colour: bands.at(-1)!.colour, strength: 0 }], { high: 0.62, wide: 0.46, sway: 0.05 });
  const node = group(bow.mesh);
  return {
    node,
    handNodes: [],
    // In the air too: it is light, and not dust.
    animate: ({ origin, dt, speed, time }) => {
      history.step(origin, dt, speed > 1.2);
      node.updateWorldMatrix(true, false);
      bow.draw(node, history, LIFE, time);
    },
  };
};

/** Embers where the wearer ran: they leave the ground nearly white, rise on their own heat, and go out red. */
const ember: Recipe = (kit, c) => {
  const [STEPS, EACH, LIFE] = [24, 3, 1.4];
  const history = new TrailHistory(STEPS, 0.24, LIFE);
  const sparks = motes(kit, STEPS * EACH, 'light');
  const [hot, warm, dying, hue, local] = [new THREE.Color(0xffd890), new THREE.Color(c.main), new THREE.Color(0x7a1404), new THREE.Color(), v3(0, 0, 0)];
  const node = group(sparks.points);
  return {
    node,
    handNodes: [],
    animate: ({ origin, dt, speed, time }) => {
      history.step(origin, dt, speed > 1.2);
      node.updateWorldMatrix(true, false);
      history.points.forEach((point, i) => {
        const s = point.position.x * 12.9 + point.position.z * 78.2;
        toLocal(node, point.position, local);
        for (let k = 0; k < EACH; k++) {
          const own = chance(s + k * 2.3);
          // Each burns for a time of its own.
          const life = Math.min(1, point.age / LIFE / (0.45 + 0.55 * own));
          const [a, out] = [chance(s + k * 4.1) * TURN, 0.05 + 0.13 * life];
          const curl = Math.sin(s + k + life * 6) * 0.07 * life;
          hue.copy(hot).lerp(warm, smoothstep(life, 0.05, 0.4)).lerp(dying, smoothstep(life, 0.5, 1));
          sparks.set(i * EACH + k, local.x + Math.sin(a) * out + curl, local.y + 0.05 + (0.35 + 0.65 * own) * 0.8 * life ** 0.8, local.z + Math.cos(a) * out - curl, (0.035 + 0.05 * chance(s + k * 9)) * (1 - life * 0.5), hue, life >= 1 ? 0 : (1 - life ** 3) * (0.72 + 0.28 * Math.sin(time * 23 + s * 7 + k * 2)));
        }
      });
      sparks.done(history.points.length * EACH);
    },
  };
};

/** A comet's tail: a thread of light, wide and faint behind a bright middle, with dust falling out of it. */
const comet: Recipe = (kit, c) => {
  const [STEPS, EACH, LIFE] = [34, 3, 1.2];
  const history = new TrailHistory(STEPS, 0.14, LIFE);
  const [cool, white] = [new THREE.Color(c.main), new THREE.Color(c.accent)];
  const band = (at: number, colour: THREE.Color, strength: number): { at: number; colour: THREE.Color; strength: number } => ({ at, colour, strength });
  const tail = ribbon(kit, STEPS, [band(1, cool, 0), band(0.45, cool, 0.2), band(0.14, cool, 0.7), band(0, white, 1), band(-0.14, cool, 0.7), band(-0.45, cool, 0.2), band(-1, cool, 0)], { high: 0.62, wide: 0.42, sway: 0.03 });
  const grains = motes(kit, STEPS * EACH, 'light');
  const [hue, local] = [new THREE.Color(), v3(0, 0, 0)];
  const node = group(tail.mesh, grains.points);
  return {
    node,
    handNodes: [],
    animate: ({ origin, dt, speed, time }) => {
      history.step(origin, dt, speed > 1.2);
      node.updateWorldMatrix(true, false);
      tail.draw(node, history, LIFE, time);
      history.points.forEach((point, i) => {
        const life = point.age / LIFE;
        const s = point.position.x * 31.7 + point.position.z * 17.3;
        toLocal(node, point.position, local);
        for (let k = 0; k < EACH; k++) {
          const [a, out] = [chance(s + k * 1.7) * TURN, (0.03 + 0.24 * life) * (0.3 + chance(s + k * 5))];
          grains.set(i * EACH + k, local.x + Math.sin(a) * out, local.y + 0.62 + Math.cos(a) * out - life * life * 0.4 * chance(s + k), local.z + Math.sin(s * 3 + k) * out, 0.02 + 0.04 * chance(s + k * 3) ** 2, hue.copy(white).lerp(cool, clamp(life * 2 + 0.2, 0, 1)), (1 - life) ** 1.4 * (0.6 + 0.4 * Math.sin(time * 11 + s * 5 + k)));
        }
      });
      grains.done(history.points.length * EACH);
    },
  };
};

let frost: THREE.DataTexture | null = null;

/** Frost as it grows on glass: six stems with barbs on their barbs, in a haze of fine ice. */
function frostPicture(): THREE.DataTexture {
  if (frost) return frost;
  const N = 128;
  const ice = new Float32Array(N * N);
  const line = (x0: number, y0: number, a: number, long: number, strong: number, deep: number): void => {
    const steps = Math.ceil(long * N);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const bent = a + Math.sin(t * 3 + a * 5) * 0.06;
      const [x, y] = [(x0 + Math.sin(bent) * long * t) * N, (y0 + Math.cos(bent) * long * t) * N];
      const wide = (1 - t * 0.75) * (deep === 0 ? 1.5 : 0.9);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const [px, py] = [Math.round(x) + dx, Math.round(y) + dy];
        if (px < 0 || py < 0 || px >= N || py >= N) continue;
        const at = py * N + px;
        ice[at] = Math.max(ice[at]!, strong * (1 - t * 0.5) * Math.max(0, 1 - Math.hypot(px - x, py - y) / (wide + 0.4)));
      }
      if (deep < 2 && i % (deep === 0 ? 5 : 4) === 3) for (const side of [-1, 1]) line(x / N, y / N, bent + side * (0.95 + 0.15 * chance(i + a)), long * (deep === 0 ? 0.42 : 0.3) * (1 - t) ** 0.8 * (0.7 + 0.5 * chance(i * side + a * 9)), strong * 0.8, deep + 1);
    }
  };
  for (let i = 0; i < 6; i++) line(0.5, 0.5, (i / 6) * TURN + 0.2, 0.46 * (0.82 + 0.18 * chance(i + 3)), 1, 0);
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const d = Math.hypot(x / N - 0.5, y / N - 0.5) * 2;
    const haze = Math.max(0, 1 - d) ** 1.2 * (0.14 + 0.22 * chance(x * 3.7 + y * 91.3) ** 3);
    data.set([255, 255, 255, Math.min(1, ice[y * N + x]! * smoothstep(1 - d, 0, 0.2) + haze) * 255], (y * N + x) * 4);
  }
  frost = new THREE.DataTexture(data, N, N);
  frost.magFilter = THREE.LinearFilter;
  frost.minFilter = THREE.LinearMipmapLinearFilter;
  frost.generateMipmaps = true;
  frost.anisotropy = 4;
  frost.needsUpdate = true;
  return frost;
}

/** Frost that grows out from each footprint, and melts. */
const frostprints: Recipe = (kit, c) => {
  const [COUNT, LIFE] = [18, 2.2];
  const history = new TrailHistory(COUNT, 0.4, LIFE);
  const flat = kit.geo(new THREE.PlaneGeometry(0.62, 0.62).rotateX(-Math.PI / 2));
  const ice = kit.basic({ map: frostPicture(), color: dyed(c.main, 0.8, 1.02), transparent: true, depthWrite: false });
  // An instance has a colour and no opacity of its own: its colour is how much of it is left.
  ice.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.a *= vColor.r;');
  };
  ice.customProgramCacheKey = () => 'frost';
  const prints = new THREE.InstancedMesh(flat, ice, COUNT);
  prints.frustumCulled = false;
  prints.setColorAt(0, new THREE.Color(0));
  const glints = motes(kit, COUNT * 2, 'glint');
  const [cold, hue, local] = [new THREE.Color(dyed(c.main, 1, 0.95)), new THREE.Color(), v3(0, 0, 0)];
  const [turn, at, one, UP] = [new THREE.Quaternion(), new THREE.Matrix4(), v3(1, 1, 1), v3(0, 1, 0)];
  const node = group(prints, glints.points);
  return {
    node,
    handNodes: [],
    animate: ({ origin, dt, speed, grounded, time }) => {
      history.step(origin, dt, grounded && speed > 1.2);
      node.updateWorldMatrix(true, false);
      prints.count = history.points.length;
      history.points.forEach((point, i) => {
        const life = point.age / LIFE;
        const s = point.position.x * 7 + point.position.z * 3;
        toLocal(node, point.position, local);
        local.y += 0.012 + (i % 3) * 0.002;
        // It grows from the middle, fast and then slower, and goes thin where it is.
        prints.setMatrixAt(i, at.compose(local, turn.setFromAxisAngle(UP, s), one.setScalar((0.25 + 0.75 * (1 - (1 - Math.min(1, life * 5)) ** 3)) * (0.75 + 0.45 * chance(s)))));
        prints.setColorAt(i, hue.setScalar(0.95 * (1 - life) ** 0.8));
        for (let k = 0; k < 2; k++) {
          const [a, r] = [chance(s + k) * TURN, 0.24 * Math.sqrt(chance(s + k * 3.3))];
          glints.set(i * 2 + k, local.x + Math.sin(a) * r, local.y + 0.012, local.z + Math.cos(a) * r, 0.07, cold, Math.max(0, Math.sin(time * 4 + s * 9 + k * 2)) ** 6 * (1 - life));
        }
      });
      glints.done(history.points.length * 2);
      prints.instanceMatrix.needsUpdate = prints.instanceColor!.needsUpdate = true;
    },
  };
};

/** Cherry petals: cupped, notched at the tip, deeper in colour where they were held. */
const petals: Recipe = (kit, c) => {
  const [COUNT, LIFE] = [48, 2.2];
  const history = new TrailHistory(COUNT, 0.12, LIFE);
  const petal = kit.geo(cloth(6, 6, (u, v) => {
    const s = u * 2 - 1;
    const half = 0.034 * Math.sin(Math.PI * (0.06 + 0.8 * v)) ** 0.8;
    const notch = v > 0.8 ? (1 - Math.abs(s)) * 0.014 * ((v - 0.8) / 0.2) : 0;
    return v3(s * half, 0.02 * (s * s * v + (v - 0.4) ** 2) + 0.003 * Math.sin(s * 5 + v * 4), (v - 0.5) * 0.075 - notch);
  }, { tint: (u, v) => [1, lerp(0.62, 1, smoothstep(v, 0, 0.7)) * (1 - 0.05 * Math.abs(Math.sin(u * 14))), lerp(0.72, 1, smoothstep(v, 0, 0.7))] as Tint }));
  const silk = kit.mat(0xffffff, { flatShading: false, vertexColors: true, side: THREE.DoubleSide, roughness: 0.55 });
  const fall = new THREE.InstancedMesh(petal, silk, COUNT);
  fall.frustumCulled = false;
  const [pink, pale, hue] = [new THREE.Color(c.main), new THREE.Color(c.accent), new THREE.Color()];
  for (let i = 0; i < COUNT; i++) fall.setColorAt(i, hue.copy(pink).lerp(pale, (i * 0.37) % 1));
  const [place, turn, spin, at, one, local] = [v3(0, 0, 0), new THREE.Quaternion(), new THREE.Euler(), new THREE.Matrix4(), v3(1, 1, 1), v3(0, 0, 0)];
  const node = group(fall);
  return {
    node,
    handNodes: [],
    animate: ({ origin, dt, speed }) => {
      history.step(origin, dt, speed > 1.2);
      node.updateWorldMatrix(true, false);
      fall.count = history.points.length;
      history.points.forEach((point, i) => {
        const life = point.age / LIFE;
        const s = point.position.x * 23.1 + point.position.z * 41.7;
        toLocal(node, point.position, local);
        // From side to side as it comes down, and flat on the ground at the end.
        const high = Math.max(0, (0.5 + 0.6 * chance(s)) * (1 - life * 1.25));
        const [sway, still] = [Math.sin(s + life * 7), smoothstep(high, 0, 0.1)];
        place.set(local.x + sway * 0.14 + (chance(s + 2) - 0.5) * 0.3, local.y + 0.015 + high, local.z + Math.cos(s * 1.3 + life * 5) * 0.12);
        turn.setFromEuler(spin.set(Math.sin(s + life * 9) * 1.1 * still, s, sway * 0.9 * still));
        fall.setMatrixAt(i, at.compose(place, turn, one.setScalar((0.8 + 0.4 * chance(s + 5)) * Math.min(1, life * 12, (1 - life) * 5))));
      });
      fall.instanceMatrix.needsUpdate = true;
    },
  };
};

export const EFFECTS: Record<string, Recipe> = { sparkle, leaves, bubbles, raincloud, dust, rainbow, ember, comet, frostprints, petals };
