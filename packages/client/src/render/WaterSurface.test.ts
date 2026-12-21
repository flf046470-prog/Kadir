import { describe, expect, it } from 'vitest';
import type { PoolDef } from '@kc/core';
import { ParticlePool, WorldEffects, seededRandom } from './Effects.js';
import type { ParticleSpec } from './Effects.js';
import { MAX_RIPPLES, RIPPLE_LIFE, RippleField, WET_SECONDS, WaterContacts, crownRecipe, jetRecipe, splashRipples } from './WaterSurface.js';
import type { Swimmer } from './WaterSurface.js';
import { splashPlan } from '../audio/AudioSystem.js';

const POOL: PoolDef = { minX: -10, maxX: 10, minZ: -10, maxZ: 10, surfaceY: 0, bottomY: -3 };
const at = { x: 0, y: 0, z: 0 };
const top = (list: ParticleSpec[]): number => Math.max(...list.map((p) => p.y + (p.gravity > 9 ? p.vy ** 2 / (2 * p.gravity) : 0)));

describe('a splash', () => {
  it('is bigger the harder the fall, and is a crown first and a jet after it', () => {
    const small = crownRecipe(at, 3, seededRandom(1), true).soft;
    const big = crownRecipe(at, 12, seededRandom(1), true).soft;
    expect(big.length).toBeGreaterThan(small.length * 1.4);
    expect(top(big)).toBeGreaterThan(top(small) * 1.5);
    const jet = jetRecipe(at, 12, seededRandom(1)).soft;
    expect(top(jet)).toBeGreaterThan(top(big));
    expect(Math.max(...jet.map((p) => Math.hypot(p.vx, p.vz)))).toBeLessThan(0.5);
    // Stepping in raises no jet.
    expect(jetRecipe(at, 2, seededRandom(1)).soft).toHaveLength(0);

    const effects = new WorldEffects(1, 3);
    effects.splash(at, 12, true);
    const crown = effects.soft.count;
    effects.update(0.05);
    expect(effects.soft.count).toBeLessThanOrEqual(crown);
    // Then, once, there is more in the air than there was a moment before: the jet.
    const rises: number[] = [];
    for (let i = 0; i < 60; i++) {
      const before = effects.soft.count;
      effects.update(1 / 60);
      if (effects.soft.count > before) rises.push(i / 60);
    }
    expect(rises).toHaveLength(1);
    expect(rises[0]).toBeGreaterThan(0.1);
    effects.splash(at, 12, true);
    effects.update(0.05);
    expect(effects.soft.alpha.slice(0, effects.soft.count).some((a) => a > 0)).toBe(true);
    effects.dispose();
  });

  it('comes back down to the water and no further', () => {
    const pool = new ParticlePool(512);
    for (const p of [...crownRecipe(at, 12, seededRandom(4), false).soft, ...jetRecipe(at, 12, seededRandom(5)).soft]) pool.spawn(p);
    let lowest = 0;
    for (let i = 0; i < 180; i++) {
      pool.update(1 / 60);
      for (let k = 0; k < pool.count; k++) lowest = Math.min(lowest, pool.position[k * 3 + 1] as number);
    }
    expect(pool.count).toBe(0);
    // The mist is drag-slowed and may sink a little; a drop must not be seen falling through the river.
    expect(lowest).toBeGreaterThan(-0.5);
  });

  it('takes air down with it only where there is depth to take it into', () => {
    const under = (list: ParticleSpec[]): ParticleSpec[] => list.filter((p) => p.y < -0.05);
    expect(under(crownRecipe(at, 12, seededRandom(1), false).soft)).toHaveLength(0);
    const bubbles = under(crownRecipe(at, 12, seededRandom(1), true).soft);
    expect(bubbles.length).toBeGreaterThan(8);
    for (const b of bubbles) expect(b.y + b.vy * b.life).toBeCloseTo(0, 1);
  });

  it('sounds in order: slap, then the deep note of the hole closing, then drops', () => {
    const big = splashPlan(12, seededRandom(1));
    const small = splashPlan(2, seededRandom(1));
    const plunge = big.tones.filter((t) => t.from < 300);
    expect(plunge).toHaveLength(1);
    expect(plunge[0]?.at).toBeGreaterThan(0.05);
    expect(plunge[0]?.to).toBeGreaterThan(plunge[0]?.from ?? 0);
    for (const drop of big.tones.filter((t) => t.from > 600)) expect(drop.at).toBeGreaterThan(plunge[0]?.at ?? 9);
    expect(small.tones.some((t) => t.from < 300)).toBe(false);
    expect(big.noise[0]?.gain ?? 0).toBeGreaterThan((small.noise[0]?.gain ?? 9) * 2);
  });
});

describe('rings', () => {
  it('spread, fade and end; one due later waits', () => {
    const field = new RippleField();
    field.update(100);
    field.add(1, 2, 1);
    field.add(3, 4, 0.5, 1);
    field.update(100.5);
    expect(field.count.value).toBe(1);
    expect(field.uniform[0]?.toArray()).toEqual([1, 2, 0.5, 1]);
    field.update(101.5);
    expect(field.count.value).toBe(2);
    field.update(101.5 + RIPPLE_LIFE);
    expect(field.count.value).toBe(0);
  });

  it('a full surface drops its faintest ring, never a splash for a wake', () => {
    const field = new RippleField();
    field.update(0);
    field.add(99, 0, 1);
    for (let i = 0; i < MAX_RIPPLES * 3; i++) field.add(i, 0, 0.1);
    field.add(50, 0, 0.9);
    field.update(0.1);
    expect(field.count.value).toBe(MAX_RIPPLES);
    const xs = field.uniform.map((u) => u.x);
    expect(xs).toContain(99);
    expect(xs).toContain(50);
    const strong = new RippleField();
    strong.update(0);
    for (let i = 0; i < MAX_RIPPLES; i++) strong.add(i, 0, 0.5);
    strong.add(77, 0, 0.1);
    strong.update(0.1);
    expect(strong.uniform.map((u) => u.x)).not.toContain(77);
  });

  it('a big splash rings again when the jet falls back', () => {
    const field = new RippleField();
    field.update(0);
    splashRipples(field, at, 12, seededRandom(1));
    field.update(0.1);
    expect(field.count.value).toBe(1);
    field.update(1.5);
    expect(field.count.value).toBeGreaterThan(3);
  });
});

describe('bodies in water', () => {
  const run = (seconds: number, place: (t: number) => Partial<Swimmer>) => {
    const ripples = new RippleField();
    const particles: ParticleSpec[] = [];
    const rings: number[] = [];
    const splashes: number[] = [];
    const add = ripples.add.bind(ripples);
    ripples.add = (x, z, s, d) => {
      rings.push(s);
      add(x, z, s, d);
    };
    const contacts = new WaterContacts(seededRandom(2));
    for (let t = 0; t < seconds; t += 1 / 60) {
      contacts.update([{ id: 'p', x: 0, y: 0, z: 0, head: 1.4, ...place(t) }], [POOL], 1 / 60, { ripples, particle: (p) => particles.push(p), splash: (_, v) => splashes.push(v) });
    }
    return { particles, rings, splashes };
  };

  it('a swimmer leaves a wake, one treading water slow rings, one on land nothing', () => {
    const swimming = run(3, (t) => ({ x: -5 + t * 3, y: -1.1 }));
    const still = run(3, () => ({ y: -1.1 }));
    const dry = run(3, (t) => ({ x: 20 + t, y: 0 }));
    expect(swimming.rings.length).toBeGreaterThan(10);
    expect(still.rings.length).toBeGreaterThan(0);
    expect(still.rings.length).toBeLessThan(4);
    expect(dry.rings).toHaveLength(0);
    expect(swimming.particles).toHaveLength(0);
  });

  it('one under water breathes out, and the bubbles end at the surface', () => {
    const { particles } = run(3, () => ({ y: -2.6 }));
    expect(particles.length).toBeGreaterThan(5);
    for (const p of particles) {
      expect(p.y).toBeLessThan(0);
      expect(p.y + p.vy * p.life).toBeCloseTo(0, 1);
    }
  });

  it('one who climbs out drips, less and less, and then is dry', () => {
    const early: number[] = [];
    const { particles } = run(1 + WET_SECONDS + 3, (t) => {
      const out = t > 1;
      return out ? { x: 12, y: 0 } : { x: 9.9, y: -1.1 };
    });
    expect(particles.length).toBeGreaterThan(20);
    const again = run(1 + WET_SECONDS / 4, (t) => (t > 1 ? { x: 12, y: 0 } : { x: 9.9, y: -1.1 }));
    early.push(again.particles.length);
    expect(early[0] ?? 0).toBeGreaterThan(particles.length / 3);
    const more = run(1 + WET_SECONDS + 8, (t) => (t > 1 ? { x: 12, y: 0 } : { x: 9.9, y: -1.1 }));
    expect(more.particles.length).toBe(particles.length);
  });

  it('a ball dropped in splashes once and neither breathes nor drips', () => {
    const ball = run(3, (t) => ({ y: Math.max(-0.2, 2 - t * 4), head: 0.2, ball: true }));
    expect(ball.splashes).toHaveLength(1);
    expect(ball.particles).toHaveLength(0);
  });

  it('a respawn into the water is not a stroke', () => {
    expect(run(0.5, (t) => (t < 0.25 ? { x: 0, y: -1.1 } : { x: 8, y: -1.1 })).rings).toHaveLength(0);
  });
});
