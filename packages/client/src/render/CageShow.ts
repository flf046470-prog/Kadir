import * as THREE from 'three';
import { CAGE_FLOOR, RIG_HEIGHT, RIG_LEG, cageHalf, rigOver } from '@kc/core';
import type { ArenaDef, LevelDef, ModeStateView, SkyMoment } from '@kc/core';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ParticleSpec } from './Effects.js';
import { setRigs } from './lightVolume.js';

/**
 * The show over a cage: an aluminium rig on four legs, lamps that sweep it, a score cube hung in the
 * middle, light running round the apron, and fire and paper when a fight starts and ends.
 *
 * It is on while the map is playing something fought in a cage; otherwise the lamps are out and only a
 * line of light goes round. The legs are solid (`LevelBuilder.rig`); nothing else here is, and all of it
 * is over anything a kangaroo can hop to. Three draw calls a cage: metal, lit panels, beams.
 */

export const CAGE_MODES: ReadonlySet<string> = new Set(['cage-fight', 'last-roo', 'mob-brawl']);
const RED = new THREE.Color(0xff2a36);
const BLUE = new THREE.Color(0x2a78ff);
const GOLD = new THREE.Color(0xffb52e);
const WHITE = new THREE.Color(0xfff2dc);

/** Past this far off nobody sees more of it than the fence. */
const SEEN = 95;
const LAMPS = 12;
/** The cube: half across, half high, and how far over the fight floor its middle is. */
const CUBE = 1.35;
const CUBE_TALL = 0.8;
const CUBE_AT = 5.75;

type Rig = ReturnType<typeof rigOver>;

// --- metal ----------------------------------------------------------------------------------------

/** Bars in one geometry: each a prism between two points. */
class Bars {
  private readonly parts: THREE.BufferGeometry[] = [];
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();

  bar(a: readonly [number, number, number], b: readonly [number, number, number], thick: number, sides: number): void {
    this.from.set(...a);
    this.to.set(...b);
    const long = this.from.distanceTo(this.to);
    const g = new THREE.CylinderGeometry(thick, thick, long, sides, 1, true);
    const way = this.to.clone().sub(this.from).normalize();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way));
    g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    this.parts.push(g);
  }

  /** Box truss from `a` to `b`: four chords, and one web that goes zigzag down every side. */
  truss(a: THREE.Vector3, b: THREE.Vector3, half: number, lite: boolean): void {
    const way = b.clone().sub(a);
    const long = way.length();
    way.divideScalar(long);
    const u = Math.abs(way.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3().crossVectors(way, u).normalize();
    const at = (t: number, corner: number): [number, number, number] => {
      const su = corner === 0 || corner === 3 ? -half : half;
      const sv = corner < 2 ? -half : half;
      const p = a.clone().addScaledVector(way, t).addScaledVector(u, su).addScaledVector(v, sv);
      return [p.x, p.y, p.z];
    };
    for (let c = 0; c < 4; c++) this.bar(at(0, c), at(long, c), 0.028, lite ? 3 : 6);
    const bays = Math.max(2, Math.round(long / (lite ? 0.95 : 0.5)));
    for (let i = 0; i < bays; i++) {
      for (let side = 0; side < 4; side++) {
        const [near, far] = (i + side) % 2 === 0 ? [side, (side + 1) % 4] : [(side + 1) % 4, side];
        this.bar(at((i / bays) * long, near), at(((i + 1) / bays) * long, far), 0.014, 3);
      }
    }
  }

  add(g: THREE.BufferGeometry): void {
    this.parts.push(g);
  }

  build(): THREE.BufferGeometry {
    return mergeGeometries(this.parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  }
}

/** Where each lamp hangs, and which way is in. */
export function lampsOf(rig: Rig): { x: number; y: number; z: number; side: number }[] {
  const y = rig.y + RIG_HEIGHT - 0.42;
  const out: { x: number; y: number; z: number; side: number }[] = [];
  // Along the two long sides and the two ends, evenly.
  const round = [
    ...[-0.75, -0.25, 0.25, 0.75].flatMap((t) => [-1, 1].map((s) => ({ x: rig.x + t * rig.halfX, z: rig.z + s * rig.halfZ, side: s }))),
    ...[-0.4, 0.4].flatMap((t) => [-1, 1].map((s) => ({ x: rig.x + s * rig.halfX, z: rig.z + t * rig.halfZ, side: Math.sign(t) }))),
  ];
  for (const p of round) out.push({ ...p, y });
  return out.slice(0, LAMPS);
}

export function rigGeometry(rig: Rig, lite: boolean): THREE.BufferGeometry {
  const bars = new Bars();
  const { x, y, z, halfX, halfZ } = rig;
  const top = y + RIG_HEIGHT;
  const corner = (sx: number, sz: number, h: number): THREE.Vector3 => new THREE.Vector3(x + sx * halfX, h, z + sz * halfZ);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    bars.truss(corner(sx, sz, y), corner(sx, sz, top + 0.1), RIG_LEG - 0.03, lite);
    // A foot plate, and a block where the beams meet.
    bars.add(new THREE.BoxGeometry(0.6, 0.03, 0.6).translate(x + sx * halfX, y + 0.03, z + sz * halfZ));
    bars.add(new THREE.BoxGeometry(0.42, 0.42, 0.42).translate(x + sx * halfX, top, z + sz * halfZ));
  }
  for (const s of [-1, 1]) {
    bars.truss(corner(-1, s, top), corner(1, s, top), 0.15, lite);
    bars.truss(corner(s, -1, top), corner(s, 1, top), 0.15, lite);
  }
  // The beam across the middle that the cube hangs from, and its four wires.
  bars.truss(new THREE.Vector3(x, top, z - halfZ), new THREE.Vector3(x, top, z + halfZ), 0.13, lite);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) bars.bar([x + sx * CUBE * 0.8, y + CUBE_AT + CUBE_TALL, z + sz * CUBE * 0.8], [x, top, z + sz * CUBE * 0.8], 0.012, 3);
  // The cube's own case, inside its screens.
  for (const h of [-1, 1]) bars.add(new THREE.BoxGeometry(CUBE * 2 + 0.1, 0.09, CUBE * 2 + 0.1).translate(x, y + CUBE_AT + h * (CUBE_TALL + 0.03), z));
  for (const lamp of lampsOf(rig)) {
    const way = new THREE.Vector3(x - lamp.x, -RIG_HEIGHT * 1.1, z - lamp.z).normalize();
    const can = new THREE.CylinderGeometry(0.1, 0.17, 0.42, lite ? 6 : 12, 1, false);
    can.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), way));
    bars.add(can.translate(lamp.x, lamp.y, lamp.z));
    bars.bar([lamp.x, lamp.y, lamp.z], [lamp.x, y + RIG_HEIGHT - 0.12, lamp.z], 0.02, 3);
  }
  return bars.build();
}

// --- lit panels -----------------------------------------------------------------------------------

/**
 * Everything that lights itself. `lit` says what each corner is: x, metres along a run of light; y, -1 a
 * run and 0..1 how high on a screen; z, which corner it belongs to (-1 red, 1 blue, 0 neither).
 */
export function litGeometry(rings: readonly ArenaDef[], rig: Rig): THREE.BufferGeometry {
  const position: number[] = [];
  const uv: number[] = [];
  const lit: number[] = [];
  const quad = (p: readonly (readonly [number, number, number])[], uvs: readonly (readonly [number, number])[], tags: readonly (readonly [number, number, number])[]): void => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      position.push(...(p[i] as [number, number, number]));
      uv.push(...(uvs[i] as [number, number]));
      lit.push(...(tags[i] as [number, number, number]));
    }
  };
  const { x, y, z } = rig;
  // Four screens, read from outside.
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const [s, c] = [Math.sin(a), Math.cos(a)];
    // They lean out over the crowd at the top, as those do.
    const at = (across: number, up: number): [number, number, number] => {
      const out = CUBE + 0.02 + up * 0.1;
      return [x + s * out + c * across * CUBE, y + CUBE_AT + up * CUBE_TALL, z + c * out - s * across * CUBE];
    };
    const tag = (up: number): [number, number, number] => [0, up, 0];
    quad([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], [[0, 0], [1, 0], [1, 1], [0, 1]], [tag(0), tag(0), tag(1), tag(1)]);
  }
  // And one underneath, for the two who are fighting.
  const under = y + CUBE_AT - CUBE_TALL - 0.09;
  const h = CUBE * 0.96;
  quad([[x - h, under, z - h], [x + h, under, z - h], [x + h, under, z + h], [x - h, under, z + h]], [[0, 0], [1, 0], [1, 1], [0, 1]], [[0, 0, 0], [0, 0, 0], [0, 1, 0], [0, 1, 0]]);
  const half = cageHalf((rings[0] as ArenaDef).radius);
  const [wide, deep] = [rig.halfX + half - rig.halfZ, half];
  // Round the apron, a hand under its edge.
  const run = (ax: number, az: number, bx: number, bz: number, low: number, tall: number, from: number, out: number, corner: (z: number) => number): number => {
    const long = Math.hypot(bx - ax, bz - az);
    const [nx, nz] = [((bz - az) / long) * out, (-(bx - ax) / long) * out];
    // Cut every couple of metres, so a side changes colour where the corners do.
    const cuts = Math.ceil(long / 2.4);
    for (let i = 0; i < cuts; i++) {
      const [t0, t1] = [i / cuts, (i + 1) / cuts];
      const p = (t: number, h: number): [number, number, number] => [ax + (bx - ax) * t + nx, h, az + (bz - az) * t + nz];
      const c0 = corner(az + (bz - az) * t0 - z);
      const c1 = corner(az + (bz - az) * t1 - z);
      quad([p(t0, low), p(t1, low), p(t1, low + tall), p(t0, low + tall)], [[0, 0], [0, 0], [0, 0], [0, 0]], [[from + t0 * long, -1, c0], [from + t1 * long, -1, c1], [from + t1 * long, -1, c1], [from + t0 * long, -1, c0]]);
    }
    return from + long;
  };
  const sides = (hx: number, hz: number, low: number, tall: number, out: number): void => {
    const corner = (dz: number): number => Math.max(-1, Math.min(1, (dz / hz) * 1.15));
    let from = 0;
    // Wound so that each faces out.
    const round = [[-hx, hz], [hx, hz], [hx, -hz], [-hx, -hz]] as const;
    for (let i = 0; i < 4; i++) {
      const [a, b] = [round[i] as readonly [number, number], round[(i + 1) % 4] as readonly [number, number]];
      from = run(x + a[0], z + a[1], x + b[0], z + b[1], low, tall, from, -out, corner);
    }
  };
  sides(wide, deep, y - CAGE_FLOOR * 0.62, 0.17, 0.03);
  // Along the rig's own beams, seen from the ground.
  sides(rig.halfX, rig.halfZ, y + RIG_HEIGHT - 0.05, 0.1, 0.2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('lit', new THREE.Float32BufferAttribute(lit, 3));
  return g;
}

const LIT_VERTEX = /* glsl */ `
attribute vec3 lit;
varying vec2 vUv;
varying vec3 vLit;
varying float vFar;
void main() {
  vUv = uv;
  vLit = lit;
  vec4 view = modelViewMatrix * vec4( position, 1.0 );
  vFar = -view.z;
  gl_Position = projectionMatrix * view;
}`;

const LIT_FRAGMENT = /* glsl */ `
uniform sampler2D uBoard;
uniform float uTime;
uniform float uOn;
uniform float uCheer;
uniform vec3 uCheerColour;
varying vec2 vUv;
varying vec3 vLit;
varying float vFar;
void main() {
  vec3 color;
  if ( vLit.y >= 0.0 ) {
    // Rows of lamps, seen only from close to; further off they would only shimmer.
    vec2 cell = fract( vUv * vec2( 128.0, 76.0 ) ) - 0.5;
    float dot_ = mix( smoothstep( 0.5, 0.22, length( cell ) ) * 1.5, 1.0, smoothstep( 4.0, 9.0, vFar ) );
    color = texture2D( uBoard, vUv ).rgb * dot_ * mix( 0.45, 1.5, uOn );
  } else {
    float run = vLit.x * 0.42 - uTime * mix( 0.35, 1.5, uOn );
    float chase = smoothstep( 0.0, 0.5, fract( run ) ) * smoothstep( 1.0, 0.82, fract( run ) );
    vec3 side = mix( vec3( 1.0, 0.75, 0.42 ), vLit.z < 0.0 ? vec3( 1.0, 0.06, 0.09 ) : vec3( 0.05, 0.28, 1.0 ), smoothstep( 0.45, 0.95, abs( vLit.z ) ) );
    color = side * ( 0.3 + 1.5 * chase ) * mix( 0.35, 1.3, uOn );
    float flash = 0.5 + 0.5 * sin( uTime * 9.0 + vLit.x * 1.4 );
    color = mix( color, uCheerColour * ( 0.6 + 1.6 * flash ), uCheer );
  }
  gl_FragColor = vec4( color, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// --- beams ----------------------------------------------------------------------------------------

const BEAM_VERTEX = /* glsl */ `
attribute vec4 lamp; // where, and which corner's
attribute float turn;
uniform float uTime;
uniform vec3 uMiddle;
uniform vec2 uHalf;
uniform float uFight;  // 0 sweeping, 1 held on the floor
uniform float uCheer;
varying float vAlong;
varying float vSide;
varying float vEdge;
varying float vNear;
void main() {
  float t = uTime * ( 0.55 + uCheer * 1.6 ) + turn * 6.2832;
  vec2 sweep = vec2( sin( t ), sin( t * 0.73 + turn * 11.0 ) ) * uHalf * 0.95;
  vec2 held = vec2( sin( turn * 40.0 ), cos( turn * 27.0 ) ) * uHalf * 0.38 + vec2( sin( t * 0.4 ), cos( t * 0.31 ) ) * 0.5;
  vec3 foot = uMiddle + vec3( mix( sweep, held, uFight * ( 1.0 - uCheer ) ), 0.0 ).xzy;
  vec3 way = foot - lamp.xyz;
  float reach = length( way );
  way /= reach;
  vec3 across = normalize( cross( way, vec3( 0.0, 0.0, 1.0 ) ) );
  vec3 up = cross( across, way );
  // The unit cone stands on its point: y along it, x and z round it.
  float wide = mix( 0.12, 0.95, position.y );
  vec3 round_ = across * position.x + up * position.z;
  vec3 at = lamp.xyz + way * ( position.y * reach ) + round_ * wide;
  vec3 toEye = normalize( cameraPosition - at );
  vEdge = abs( dot( normalize( round_ ), normalize( toEye - way * dot( toEye, way ) ) ) );
  vNear = smoothstep( 0.6, 3.2, distance( cameraPosition, at ) );
  vAlong = position.y;
  vSide = lamp.w;
  gl_Position = projectionMatrix * viewMatrix * vec4( at, 1.0 );
}`;

const BEAM_FRAGMENT = /* glsl */ `
uniform float uBright;
uniform float uCheer;
uniform vec3 uCheerColour;
varying float vAlong;
varying float vSide;
varying float vEdge;
varying float vNear;
void main() {
  vec3 color = vSide < -0.5 ? vec3( 1.0, 0.32, 0.28 ) : vSide > 0.5 ? vec3( 0.36, 0.55, 1.0 ) : vec3( 1.0, 0.94, 0.82 );
  color = mix( color, uCheerColour, uCheer * 0.8 );
  float a = vEdge * vEdge * mix( 1.0, 0.12, pow( vAlong, 0.6 ) ) * smoothstep( 0.0, 0.03, vAlong ) * vNear;
  gl_FragColor = vec4( color * a * uBright, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function beamGeometry(rig: Rig): THREE.InstancedBufferGeometry {
  const sides = 14;
  const g = new THREE.InstancedBufferGeometry();
  const position: number[] = [];
  const index: number[] = [];
  const rows = [0, 0.03, 0.35, 1];
  for (const y of rows) for (let i = 0; i <= sides; i++) position.push(Math.sin((i / sides) * Math.PI * 2), y, Math.cos((i / sides) * Math.PI * 2));
  for (let r = 1; r < rows.length; r++) for (let i = 0; i < sides; i++) {
    const a = (r - 1) * (sides + 1) + i;
    const b = a + sides + 1;
    index.push(a, a + 1, b, b, a + 1, b + 1);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  const lamps = lampsOf(rig);
  g.setAttribute('lamp', new THREE.InstancedBufferAttribute(Float32Array.from(lamps.flatMap((l, i) => [l.x, l.y - 0.18, l.z, i % 3 === 0 ? 0 : l.side])), 4));
  g.setAttribute('turn', new THREE.InstancedBufferAttribute(Float32Array.from(lamps, (_, i) => (i * 0.618) % 1), 1));
  g.instanceCount = lamps.length;
  return g;
}

/** How bright the beams are in the air, and the lamps on what is under them, against the sky there is. */
const AGAINST: Readonly<Record<SkyMoment, { beam: number; lamp: number }>> = {
  day: { beam: 0.16, lamp: 0.55 }, sunset: { beam: 0.3, lamp: 1 }, night: { beam: 0.42, lamp: 1.7 }, rain: { beam: 0.34, lamp: 1 }, snow: { beam: 0.3, lamp: 0.8 },
};

// --- what the cube says -----------------------------------------------------------------------------

export interface BoardWords {
  title: string;
  clock: string;
  /** Red's and blue's, where there are sides. */
  red: string | null;
  blue: string | null;
  line: string;
}

const TITLES: Readonly<Record<string, string>> = { 'cage-fight': 'CAGE FIGHT', 'last-roo': 'LAST ROO IN', 'mob-brawl': 'MOB BRAWL' };

export function boardWords(state: ModeStateView | null): BoardWords {
  if (!state || !CAGE_MODES.has(state.modeId)) return { title: 'THE CAGE', clock: '', red: null, blue: null, line: 'KANGAROO CHASE' };
  const left = Math.max(0, Math.ceil(state.timeRemaining));
  const { tally } = state;
  return {
    title: TITLES[state.modeId] ?? '',
    clock: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`,
    red: tally && tally.red !== undefined ? String(tally.red) : null,
    blue: tally && tally.blue !== undefined ? String(tally.blue) : null,
    line: state.headline,
  };
}

const BOARD_W = 512;
const BOARD_H = 304;

function paintBoard(g: CanvasRenderingContext2D, words: BoardWords): void {
  const font = (px: number): string => `800 ${px}px Overpass, "Arial Narrow", sans-serif`;
  const fit = (text: string, y: number, px: number, wide: number, color: string, x = BOARD_W / 2): void => {
    g.font = font(px);
    const over = g.measureText(text).width;
    if (over > wide) g.font = font(Math.max(18, Math.floor((px * wide) / over)));
    g.fillStyle = color;
    g.fillText(text, x, y, wide);
  };
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#05060a';
  g.fillRect(0, 0, BOARD_W, BOARD_H);
  g.fillStyle = '#f5b400';
  g.fillRect(0, 0, BOARD_W, 62);
  fit(words.title, 34, 50, BOARD_W - 30, '#12100a');
  if (words.red !== null && words.blue !== null) {
    g.fillStyle = '#c4121f';
    g.fillRect(12, 74, 150, 150);
    g.fillStyle = '#1550d8';
    g.fillRect(BOARD_W - 162, 74, 150, 150);
    fit(words.red, 156, 136, 140, '#ffffff', 87);
    fit(words.blue, 156, 136, 140, '#ffffff', BOARD_W - 87);
    fit(words.clock, 152, 74, 176, '#ffffff');
  } else if (words.clock) fit(words.clock, 152, 138, BOARD_W - 60, '#ffffff');
  else fit('●', 150, 90, 200, '#f5b400');
  fit(words.line, 264, 40, BOARD_W - 24, '#ffe9ad');
}

// --- the show -------------------------------------------------------------------------------------

export interface ShowSink {
  glow(p: ParticleSpec): void;
  soft(p: ParticleSpec): void;
}

interface Cage {
  rig: Rig;
  group: THREE.Group;
  beams: THREE.Mesh;
  middle: THREE.Vector3;
  /** Two rings in one fence. */
  twin: boolean;
}

export class CageShow {
  readonly group = new THREE.Group();
  private readonly cages: Cage[] = [];
  private readonly disposables: { dispose(): void }[] = [];
  private readonly uniforms = {
    uTime: { value: 0 },
    uOn: { value: 0 },
    uFight: { value: 0 },
    uCheer: { value: 0 },
    uCheerColour: { value: GOLD.clone() },
    uBright: { value: 0 },
    uBoard: { value: null as THREE.Texture | null },
  };
  private readonly board: { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture } | null;
  private said = '';
  private saidAt = -1;
  private fire = 0;
  private cheer = 0;
  private confetti = 0;
  private lit = -1;
  private at: Cage | null = null;
  private twin = false;

  constructor(level: LevelDef, metal: THREE.Material, lite: boolean, shadows: boolean) {
    const arenas = level.arenas ?? [];
    this.group.name = 'cage-show';
    const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
    if (canvas) {
      canvas.width = BOARD_W;
      canvas.height = BOARD_H;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      this.board = { canvas, texture };
      this.uniforms.uBoard.value = texture;
      this.disposables.push(texture);
    } else this.board = null;
    const panels = new THREE.ShaderMaterial({ name: 'cage-lit', vertexShader: LIT_VERTEX, fragmentShader: LIT_FRAGMENT, uniforms: this.uniforms, side: THREE.DoubleSide });
    this.disposables.push(panels, metal);
    for (const rings of [arenas.filter((a) => a.open === undefined), arenas.filter((a) => a.open !== undefined)]) {
      if (rings.length === 0) continue;
      const rig = rigOver(rings);
      const group = new THREE.Group();
      const frame = new THREE.Mesh(rigGeometry(rig, lite), metal);
      frame.castShadow = shadows;
      frame.receiveShadow = shadows;
      const lit = new THREE.Mesh(litGeometry(rings, rig), panels);
      const light = new THREE.ShaderMaterial({
        name: 'cage-beam',
        vertexShader: BEAM_VERTEX,
        fragmentShader: BEAM_FRAGMENT,
        uniforms: { ...this.uniforms, uMiddle: { value: new THREE.Vector3(rig.x, rig.y, rig.z) }, uHalf: { value: new THREE.Vector2(rig.halfX, rig.halfZ).multiplyScalar(0.8) } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const beams = new THREE.Mesh(beamGeometry(rig), light);
      beams.frustumCulled = false;
      beams.renderOrder = 6;
      for (const mesh of [frame, lit, beams]) {
        mesh.userData.loose = true;
        this.disposables.push(mesh.geometry);
      }
      this.disposables.push(light);
      group.add(frame, lit, beams);
      this.group.add(group);
      this.cages.push({ rig, group, beams, middle: new THREE.Vector3(rig.x, rig.y, rig.z), twin: rings.length > 1 });
    }
  }

  /** The bell, a knockout, a fight decided: what the room is told of a fight (`SimEvent.data`). */
  handle(data: unknown, at: { x: number; z: number }): void {
    let near: Cage | null = null;
    for (const c of this.cages) if (!near || Math.hypot(c.rig.x - at.x, c.rig.z - at.z) < Math.hypot(near.rig.x - at.x, near.rig.z - at.z)) near = c;
    if (!near) return;
    this.at = near;
    if (data === 'bout') {
      this.fire = 1.1;
      return;
    }
    const word = typeof data === 'string' ? data : '';
    if (word === 'knockout') {
      this.cheer = Math.max(this.cheer, 1.1);
      this.uniforms.uCheerColour.value.copy(WHITE);
    } else if (word.startsWith('fight:') && word !== 'fight:draw') {
      this.fire = 1.6;
      this.cheer = 4.5;
      this.confetti = 3;
      this.uniforms.uCheerColour.value.copy(word === 'fight:red' ? RED : word === 'fight:blue' ? BLUE : GOLD);
    }
  }

  /** `state` is the mode's; `sink` takes sparks and paper; `rand` 0..1. */
  update(time: number, dt: number, eye: THREE.Vector3, state: ModeStateView | null, sky: SkyMoment, sink: ShowSink | null, rand: () => number = Math.random): void {
    const on = state !== null && CAGE_MODES.has(state.modeId);
    // One of a map's cages is fought in at a time; the other keeps its screens and nothing else.
    if (on) this.twin = state.modeId === 'mob-brawl';
    const u = this.uniforms;
    u.uTime.value = time % 3600;
    u.uOn.value += ((on ? 1 : 0) - u.uOn.value) * Math.min(1, dt * 2);
    const fighting = on && state.phase === 'playing' && this.cheer <= 0;
    u.uFight.value += ((fighting ? 1 : 0) - u.uFight.value) * Math.min(1, dt * 1.6);
    this.cheer = Math.max(0, this.cheer - dt);
    u.uCheer.value += (Math.min(1, this.cheer * 2) - u.uCheer.value) * Math.min(1, dt * 8);
    u.uBright.value = AGAINST[sky].beam * u.uOn.value;
    for (const c of this.cages) {
      c.group.visible = c.middle.distanceTo(eye) < SEEN;
      c.beams.visible = u.uOn.value > 0.02 && c.twin === this.twin;
    }
    this.light(AGAINST[sky].lamp * u.uOn.value);
    this.write(time, state);
    if (sink && this.at) this.throwUp(this.at.rig, dt, sink, rand);
  }

  /** From a place to the nearest cage, in metres. */
  distance(from: THREE.Vector3): number {
    return Math.min(Infinity, ...this.cages.map((c) => c.middle.distanceTo(from)));
  }

  private light(bright: number): void {
    // Told only when it changes: it is the same for every material on the map.
    const now = Math.round(bright * 100) / 100 + this.uniforms.uCheer.value + (this.twin ? 100 : 0);
    if (now === this.lit) return;
    this.lit = now;
    const color = WHITE.clone().lerp(this.uniforms.uCheerColour.value, this.uniforms.uCheer.value * 0.55).multiplyScalar(bright);
    setRigs(this.cages.filter((c) => c.twin === this.twin).map(({ rig }) => ({ x: rig.x, y: rig.y, z: rig.z, reach: Math.max(rig.halfX, rig.halfZ) * 1.1 })), color);
  }

  private write(time: number, state: ModeStateView | null): void {
    if (!this.board || (this.saidAt >= 0 && Math.abs(time - this.saidAt) < 0.25)) return;
    const words = boardWords(state);
    const key = Object.values(words).join('|');
    this.saidAt = time;
    if (key === this.said) return;
    this.said = key;
    const g = this.board.canvas.getContext('2d');
    if (!g) return;
    paintBoard(g, words);
    this.board.texture.needsUpdate = true;
  }

  /** Fountains of sparks from the four corners, and paper out of the rig. */
  private throwUp(rig: Rig, dt: number, sink: ShowSink, rand: () => number): void {
    if (this.fire > 0) {
      this.fire -= dt;
      const each = Math.min(8, Math.ceil(dt * 260));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let i = 0; i < each; i++) {
        const up = 7.5 + rand() * 4.5;
        const out = 0.9 * rand();
        const a = rand() * Math.PI * 2;
        sink.glow({ x: rig.x + sx * (rig.halfX - 0.45), y: rig.y + 0.1, z: rig.z + sz * (rig.halfZ - 0.45), vx: Math.cos(a) * out, vy: up, vz: Math.sin(a) * out, life: 0.55 + rand() * 0.65, size: 0.2 + rand() * 0.16, grow: 0, alpha: 1, color: rand() < 0.35 ? 0xffffff : 0xffc860, gravity: 11, drag: 0.35 });
        if (i === 0 && rand() < 0.4) sink.soft({ x: rig.x + sx * (rig.halfX - 0.45), y: rig.y + 0.6, z: rig.z + sz * (rig.halfZ - 0.45), vx: 0, vy: 1.6 + rand(), vz: 0, life: 1.6, size: 0.5, grow: 1.1, alpha: 0.16, color: 0xcfd3d8, gravity: -0.3, drag: 0.8 });
      }
    }
    if (this.confetti > 0) {
      this.confetti -= dt;
      for (let i = 0; i < Math.min(4, Math.ceil(dt * 70)); i++) {
        const color = [this.uniforms.uCheerColour.value.getHex(), 0xffffff, 0xf5b400][Math.floor(rand() * 3)] as number;
        sink.soft({ x: rig.x + (rand() * 2 - 1) * rig.halfX, y: rig.y + RIG_HEIGHT - 0.3, z: rig.z + (rand() * 2 - 1) * rig.halfZ, vx: rand() - 0.5, vy: 0.4, vz: rand() - 0.5, life: 4 + rand() * 1.5, size: 0.11, grow: 0, alpha: 1, color, gravity: 2.2, drag: 1.7 });
      }
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    setRigs([], new THREE.Color(0, 0, 0));
    this.group.removeFromParent();
  }
}
