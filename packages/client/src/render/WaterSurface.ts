import * as THREE from 'three';
import { depthAt, poolAt, vec3 } from '@kc/core';
import type { PoolDef, Vec3 } from '@kc/core';
import type { ParticleSpec, Recipe } from './Effects.js';

/**
 * What water does when something goes into it.
 *
 * It used to do what dust does: a ring of white puffs, over in half a second, on a surface that
 * never moved. What a body falling into water really makes is a sequence: a crown thrown outwards,
 * the hole it leaves closing into a jet that stands up in the middle a moment later, rings running
 * out from it for seconds after, foam left lying where it went in, and a plume of air underneath.
 *
 * Presentation only. Everything here is worked out by each client from positions and events it
 * already has; nothing is sent, and nothing the simulation knows depends on it.
 */

/** Rings a surface can carry at once. A headset's fragment shader walks only the live ones. */
export const MAX_RIPPLES = 16;
/** How fast a ring runs out, m/s, and how long it is worth drawing. */
export const RIPPLE_SPEED = 1.5;
export const RIPPLE_LIFE = 4.5;
/** Share of a ring's height left after a second. */
const RIPPLE_FADE = 0.9;

const G = 9.8;

/** The rings on a level's water, packed for the shader: (x, z, age in seconds, strength). */
export class RippleField {
  readonly uniform: THREE.Vector4[] = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4());
  readonly count = { value: 0 };
  private readonly live: { x: number; z: number; age: number; strength: number }[] = [];
  private last = Number.NaN;

  /** `delay` seconds from now: a droplet still in the air rings the surface when it lands. */
  add(x: number, z: number, strength: number, delay = 0): void {
    if (!(strength > 0)) return;
    if (this.live.length >= MAX_RIPPLES) {
      // The faintest makes way, and only for something stronger: a swimmer's wake never wipes out
      // the splash beside it.
      let faintest = 0;
      this.live.forEach((r, i) => {
        if (heightOf(r) < heightOf(this.live[faintest] as (typeof this.live)[number])) faintest = i;
      });
      if (heightOf(this.live[faintest] as (typeof this.live)[number]) >= strength) return;
      this.live.splice(faintest, 1);
    }
    this.live.push({ x, z, age: -Math.max(0, delay), strength });
  }

  update(time: number): void {
    // A paused tab comes back with minutes on the clock; the rings simply end.
    const dt = Number.isNaN(this.last) ? 0 : Math.max(0, time - this.last);
    this.last = time;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const r = this.live[i] as (typeof this.live)[number];
      r.age += dt;
      if (r.age > RIPPLE_LIFE) this.live.splice(i, 1);
    }
    let n = 0;
    for (const r of this.live) if (r.age > 0) (this.uniform[n++] as THREE.Vector4).set(r.x, r.z, r.age, r.strength);
    this.count.value = n;
  }

  clear(): void {
    this.live.length = 0;
    this.count.value = 0;
  }
}

const heightOf = (r: { age: number; strength: number }): number => r.strength * Math.exp(-RIPPLE_FADE * Math.max(0, r.age));

/**
 * The rings, in the water's fragment shader: `slope` is added to its ripples and `foam` to its
 * foam. A ring is a packet of a few crests whose front runs out at `RIPPLE_SPEED`, lower the
 * further it has spread, as the same water is asked to go round a longer circle.
 */
export const RIPPLE_GLSL = /* glsl */ `
#define MAX_RIPPLES ${MAX_RIPPLES}
uniform vec4 uRipples[ MAX_RIPPLES ];
uniform int uRippleCount;
vec3 bodyRipples( vec2 p ) {
  vec3 sum = vec3( 0.0 );
  for ( int i = 0; i < MAX_RIPPLES; i ++ ) {
    if ( i >= uRippleCount ) break;
    vec4 r = uRipples[ i ];
    vec2 away = p - r.xy;
    float d = length( away );
    float front = r.z * ${RIPPLE_SPEED.toFixed(2)};
    if ( d > front + 1.2 ) continue;
    float height = r.w * exp( - ${RIPPLE_FADE.toFixed(2)} * r.z ) / sqrt( 1.0 + d );
    float width = 0.35 + 0.3 * r.z;
    float packet = exp( - pow( ( d - front * 0.8 ) / width, 2.0 ) );
    // Short steep crests to begin with, longer ones as it runs out.
    float crest = cos( ( d - front ) * 6.2832 / ( 0.42 + 0.2 * r.z ) );
    sum.xy += ( away / max( d, 0.05 ) ) * crest * packet * height * 4.0;
    // Where a body went in the water stays white, thins from the middle and is carried outwards.
    float patch_ = smoothstep( 0.6 + r.w * 1.3 + r.z * 0.4, 0.1, d ) * exp( - r.z * 0.8 );
    sum.z += r.w * ( patch_ * 0.9 + max( 0.0, crest ) * packet * exp( - r.z * 2.2 ) * 0.22 );
  }
  return sum;
}`;

/** How big a splash is, 0.15..1.5: 1 is a fall at 12 m/s, off a high branch. */
export function splashSize(speed: number): number {
  return Math.min(1.5, Math.max(0.15, speed / 12));
}

/** When the hole closes and the jet stands up: later behind a bigger body of water. */
export const jetDelay = (size: number): number => 0.14 + 0.12 * size;

const DROP = { grow: 0, alpha: 0.9, drag: 0.25, gravity: G };

/** Time a drop thrown up at `vy` takes to come back to the surface it left. */
const airTime = (vy: number): number => (2 * vy) / G;

type Rand = () => number;
const range = (rand: Rand, a: number, b: number): number => a + (b - a) * rand();
/** Water in the air: white where it is broken small, the river's own pale green where it is not. */
const spray = (rand: Rand): number => [0xf4fafb, 0xe3f0f0, 0xcfe3e0][Math.floor(rand() * 3) % 3] as number;

/** The crown and the mist of a body going in, and the air it takes down with it. */
export function crownRecipe(at: Vec3, speed: number, rand: Rand, deep: boolean): Recipe {
  const e = splashSize(speed);
  const out: Recipe = { soft: [], glow: [] };
  const drops = Math.round(12 + 74 * e);
  for (let i = 0; i < drops; i++) {
    const a = (i / drops) * Math.PI * 2 + range(rand, -0.2, 0.2);
    const r = range(rand, 0.25, 0.4) + e * 0.15;
    // The higher a drop is thrown the less it leans out: a crown, not a fountain. Its rim is not
    // even: it breaks into fingers, and the drops come off those.
    const high = rand();
    const finger = 0.75 + 0.25 * Math.sin(a * 7 + 1);
    const vy = (1.6 + 4.2 * high * finger) * Math.sqrt(e);
    const vo = (2.9 - 1.7 * high) * range(rand, 0.75, 1.1) * Math.sqrt(e);
    out.soft.push({ ...DROP, x: at.x + Math.sin(a) * r, y: at.y + 0.02, z: at.z + Math.cos(a) * r, vx: Math.sin(a) * vo, vy, vz: Math.cos(a) * vo, life: airTime(vy), size: 0.035 + 0.1 * rand() ** 2.5, color: spray(rand) });
  }
  // The sheet between the drops: too fine to see one by one.
  const mist = Math.round(4 + 14 * e);
  for (let i = 0; i < mist; i++) {
    const a = (i / mist) * Math.PI * 2 + rand();
    const v = range(rand, 0.9, 2.2) * Math.sqrt(e);
    out.soft.push({ x: at.x + Math.sin(a) * 0.35, y: at.y + 0.08, z: at.z + Math.cos(a) * 0.35, vx: Math.sin(a) * v, vy: v * 1.5, vz: Math.cos(a) * v, life: range(rand, 0.35, 0.65), size: range(rand, 0.2, 0.42) * (0.7 + e * 0.5), grow: 1.3, alpha: 0.2, color: 0xf2f8f8, gravity: 4, drag: 2.2 });
  }
  if (deep) for (let i = 0; i < Math.round(16 * e); i++) out.soft.push(bubble(at, range(rand, 0.15, 0.5 + 1.1 * e), 0.35, rand));
  return out;
}

/** The jet: a thin column of drops out of the middle, higher than the crown ever was. */
export function jetRecipe(at: Vec3, speed: number, rand: Rand): Recipe {
  const e = splashSize(speed);
  const out: Recipe = { soft: [], glow: [] };
  if (e < 0.3) return out;
  const drops = Math.round(8 + 24 * e);
  for (let i = 0; i < drops; i++) {
    const t = (i + 1) / drops;
    const vy = 6.6 * Math.sqrt(e) * t * range(rand, 0.85, 1.05);
    const a = rand() * Math.PI * 2;
    const vo = range(rand, 0, 0.35);
    // Thick at the foot, single drops at the tip.
    out.soft.push({ ...DROP, x: at.x + Math.sin(a) * 0.06, y: at.y, z: at.z + Math.cos(a) * 0.06, vx: Math.sin(a) * vo, vy, vz: Math.cos(a) * vo, life: Math.max(0.12, airTime(vy)), size: (0.2 - 0.13 * t) * range(rand, 0.6, 1.1), color: spray(rand) });
  }
  return out;
}

/** One bubble `depth` under the surface at `at`, gone when it gets there. */
export function bubble(at: Vec3, depth: number, spread: number, rand: Rand): ParticleSpec {
  const a = rand() * Math.PI * 2;
  const r = Math.sqrt(rand()) * spread;
  const rise = range(rand, 0.7, 1.2);
  return { x: at.x + Math.sin(a) * r, y: at.y - depth, z: at.z + Math.cos(a) * r, vx: range(rand, -0.15, 0.15), vy: rise, vz: range(rand, -0.15, 0.15), life: Math.max(0.1, depth / rise), size: range(rand, 0.03, 0.09), grow: 0.015, alpha: 0.7, color: 0xdff2ee, gravity: 0, drag: 0 };
}

/** Rings for a body going in: the big one, the jet falling back, and the crown's drops round it. */
export function splashRipples(field: RippleField, at: Vec3, speed: number, rand: Rand): void {
  const e = splashSize(speed);
  field.add(at.x, at.z, e);
  if (e < 0.3) return;
  field.add(at.x, at.z, e * 0.55, jetDelay(e) + airTime(6 * Math.sqrt(e)));
  for (let i = 0; i < 4; i++) {
    const a = rand() * Math.PI * 2;
    const r = range(rand, 0.7, 1.1 + e);
    field.add(at.x + Math.sin(a) * r, at.z + Math.cos(a) * r, 0.14 * e, range(rand, 0.45, 0.85));
  }
}

/** Seconds a body goes on dripping once it is out. */
export const WET_SECONDS = 4;

interface Contact {
  x: number;
  y: number;
  z: number;
  /** Metres swum since the last ring. */
  swum: number;
  /** Seconds since the last ring, bubble and drip. */
  since: number;
  breath: number;
  drip: number;
  wet: number;
  seen: boolean;
  inside: boolean;
}

export interface Swimmer {
  id: string;
  /** Feet. */
  x: number;
  y: number;
  z: number;
  /** Eyes over the feet, metres. */
  head: number;
  /** Set for a loose ball, which rings and splashes but neither breathes nor drips. */
  ball?: boolean;
}

export interface WaterSinks {
  particle(p: ParticleSpec): void;
  ripples: RippleField;
  /** Something with no event of its own went in this fast. */
  splash(at: Vec3, speed: number): void;
}

/**
 * Everybody in or just out of the water, followed from frame to frame: a wake behind a swimmer,
 * rings round one treading water, breath coming up from one who has gone under, and drips from one
 * who has climbed out.
 */
export class WaterContacts {
  private readonly contacts = new Map<string, Contact>();
  private readonly at = vec3();

  constructor(private readonly rand: Rand) {}

  update(bodies: Iterable<Swimmer>, pools: readonly PoolDef[] | undefined, dt: number, sinks: WaterSinks): void {
    if (!pools || pools.length === 0 || dt <= 0) return;
    for (const c of this.contacts.values()) c.seen = false;
    for (const b of bodies) {
      let c = this.contacts.get(b.id);
      const pool = poolAt(pools, b.x, b.y, b.z);
      if (!c) {
        // Followed only from the first time it is near water: most of a match is on land.
        if (!pool) continue;
        c = { x: b.x, y: b.y, z: b.z, swum: 0, since: 0, breath: 0, drip: 0, wet: 0, seen: true, inside: b.y < pool.surfaceY };
        this.contacts.set(b.id, c);
      }
      c.seen = true;
      const moved = Math.hypot(b.x - c.x, b.y - c.y, b.z - c.z);
      // A respawn is not a stroke.
      const jumped = moved > 1.5;
      const down = jumped ? 0 : (c.y - b.y) / dt;
      const inside = pool !== null && b.y < pool.surfaceY;
      if (pool && inside) this.wet(b, c, pool, jumped ? 0 : Math.hypot(b.x - c.x, b.z - c.z), down, dt, sinks);
      else if (c.wet > 0 && !b.ball) this.dripping(b, c, dt, sinks);
      else if (!pool) this.contacts.delete(b.id);
      c.inside = inside;
      c.x = b.x;
      c.y = b.y;
      c.z = b.z;
    }
    for (const [id, c] of this.contacts) if (!c.seen) this.contacts.delete(id);
  }

  /** Somebody who was splashed: they drip like anyone who has been in. */
  soak(b: Swimmer): void {
    const c = this.contacts.get(b.id);
    if (c) c.wet = WET_SECONDS;
    else this.contacts.set(b.id, { x: b.x, y: b.y, z: b.z, swum: 0, since: 0, breath: 0, drip: 0, wet: WET_SECONDS, seen: true, inside: false });
  }

  clear(): void {
    this.contacts.clear();
  }

  private wet(b: Swimmer, c: Contact, pool: PoolDef, moved: number, down: number, dt: number, sinks: WaterSinks): void {
    const surface = pool.surfaceY;
    if (!c.inside) {
      this.at.x = b.x;
      this.at.y = surface;
      this.at.z = b.z;
      if (b.ball && down > 1) sinks.splash(this.at, Math.min(5, down * 0.5));
      else sinks.ripples.add(b.x, b.z, 0.2);
      c.swum = c.since = 0;
    }
    c.wet = WET_SECONDS;
    c.since += dt;
    const under = b.y + b.head < surface - 0.05;
    if (!under) {
      c.swum += moved;
      // A wake while moving, and the slow rings of somebody holding themselves up while not.
      if (c.swum > 0.55) {
        sinks.ripples.add(b.x, b.z, Math.min(0.34, 0.12 + (c.swum / Math.max(c.since, dt)) * 0.05));
        c.swum = c.since = 0;
      } else if (c.since > 1.7 && !b.ball) {
        sinks.ripples.add(b.x, b.z, 0.12);
        c.swum = c.since = 0;
      }
      return;
    }
    if (b.ball) return;
    c.breath -= dt;
    if (c.breath > 0) return;
    // Breath comes in runs of a few bubbles with a rest between them.
    c.breath = this.rand() < 0.22 ? 0.7 + this.rand() * 0.6 : 0.07 + this.rand() * 0.08;
    this.at.x = b.x;
    this.at.y = surface;
    this.at.z = b.z;
    const p = bubble(this.at, surface - (b.y + b.head), 0.1, this.rand);
    sinks.particle(p);
    if (this.rand() < 0.3) sinks.ripples.add(p.x + p.vx * p.life, p.z + p.vz * p.life, 0.07, p.life);
  }

  private dripping(b: Swimmer, c: Contact, dt: number, sinks: WaterSinks): void {
    c.wet -= dt;
    c.drip -= dt;
    // It runs off at first and then drips.
    const share = Math.max(0, c.wet / WET_SECONDS);
    while (c.drip <= 0) {
      c.drip += 0.025 + 0.3 * (1 - share) ** 2;
      const a = this.rand() * Math.PI * 2;
      const y = b.y + b.head * range(this.rand, 0.35, 0.85);
      sinks.particle({ ...DROP, x: b.x + Math.sin(a) * 0.24, y, z: b.z + Math.cos(a) * 0.24, vx: 0, vy: -0.2, vz: 0, life: Math.sqrt((2 * Math.max(0.05, y - b.y)) / G), size: range(this.rand, 0.025, 0.05), color: spray(this.rand) });
    }
  }
}

/** How far and how wide water thrown by a hand goes. */
export const THROW_RANGE = 3.2;

/** A sheet of water off the front of a hand, along `yaw`, faster and wider the harder it was driven. */
export function throwRecipe(at: Vec3, yaw: number, speed: number, rand: Rand): Recipe {
  const e = Math.min(1.4, Math.max(0.4, speed / 6));
  const out: Recipe = { soft: [], glow: [] };
  const drops = Math.round(18 + 22 * e);
  for (let i = 0; i < drops; i++) {
    const a = yaw + range(rand, -0.42, 0.42);
    const v = range(rand, 1.6, 5.2) * Math.sqrt(e);
    const vy = range(rand, 1.2, 3.4) * Math.sqrt(e);
    out.soft.push({ ...DROP, x: at.x + Math.sin(a) * 0.15, y: at.y + 0.03, z: at.z + Math.cos(a) * 0.15, vx: Math.sin(a) * v, vy, vz: Math.cos(a) * v, life: airTime(vy), size: 0.03 + 0.09 * rand() ** 2, color: spray(rand) });
  }
  for (let i = 0; i < 7; i++) {
    const a = yaw + range(rand, -0.35, 0.35);
    const v = range(rand, 1.5, 3.4) * Math.sqrt(e);
    out.soft.push({ x: at.x, y: at.y + 0.1, z: at.z, vx: Math.sin(a) * v, vy: 1.4, vz: Math.cos(a) * v, life: range(rand, 0.3, 0.5), size: 0.25, grow: 1.2, alpha: 0.22, color: 0xf2f8f8, gravity: 4, drag: 2 });
  }
  return out;
}

/** Whether somebody whose face is at `eye` gets it: in front of the hand, near, and not over it. */
export function isDrenched(eye: Vec3, at: Vec3, yaw: number): boolean {
  const dx = eye.x - at.x;
  const dz = eye.z - at.z;
  const d = Math.hypot(dx, dz);
  if (d > THROW_RANGE || Math.abs(eye.y - at.y) > 1.6) return false;
  return d < 0.5 || (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / d > 0.86;
}

/** Drops running down in front of a face that has just been splashed. */
export function faceRecipe(eye: Vec3, forward: Vec3, rand: Rand): Recipe {
  const out: Recipe = { soft: [], glow: [] };
  const rx = -forward.z;
  const rz = forward.x;
  for (let i = 0; i < 14; i++) {
    const side = range(rand, -0.3, 0.3);
    out.soft.push({ x: eye.x + forward.x * 0.45 + rx * side, y: eye.y + range(rand, -0.05, 0.25), z: eye.z + forward.z * 0.45 + rz * side, vx: 0, vy: -range(rand, 0.05, 0.5), vz: 0, life: range(rand, 0.25, 0.6), size: range(rand, 0.008, 0.022), grow: 0, alpha: 0.75, color: 0xe3f0f0, gravity: 2.5, drag: 0.5 });
  }
  return out;
}

/** Whether there is a pool here deep enough for a body to take air down into. */
export function isDeep(pools: readonly PoolDef[] | undefined, at: Vec3): boolean {
  const pool = poolAt(pools, at.x, at.y - 0.05, at.z);
  return pool !== null && depthAt(pools, { x: at.x, y: pool.bottomY, z: at.z }) > 1;
}
