import { describe, expect, it } from 'vitest';
import { createIntent } from '../input/intent.js';
import './index.js';
import { vec3 } from '../math/vec3.js';
import { respawnPlayer } from '../player/state.js';
import { Simulation } from '../sim/simulation.js';
import { buildLevel, listLevels } from '../world/index.js';
import { CAMP_RADIUS, CAUGHT_SECONDS, NIGHT_HAUL_DEF, NUGGETS, quota } from './haul.js';

const start = (id: string, count = 2, seed = 2): Simulation => {
  const sim = new Simulation({ level: buildLevel(id), modeId: 'night-haul', seed });
  for (let i = 0; i < count; i++) sim.addPlayer({ id: `p${i}`, name: `P${i}` });
  sim.stepMany(NIGHT_HAUL_DEF.countdownSeconds * 60 + 2);
  return sim;
};
const gold = (sim: Simulation) => sim.bodies.bodies.filter((b) => b.kind === 'nugget');
const yowie = (sim: Simulation) => sim.bodies.bodies.find((b) => b.kind === 'yowie')!;
const camp = (sim: Simulation) => sim.snapshot().mode.markers![0]!;
const flat = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

describe('Night Haul', () => {
  it('lays the gold out on open ground on every map, away from camp, and it stays put', () => {
    for (const { id } of listLevels()) {
      const sim = start(id);
      expect(gold(sim)).toHaveLength(NUGGETS);
      const laid = gold(sim).map((g) => ({ ...g.position }));
      sim.stepMany(120);
      gold(sim).forEach((g, i) => {
        expect(flat(g.position, camp(sim)), id).toBeGreaterThan(12);
        expect(Math.abs(g.position.y - camp(sim).y), id).toBeLessThan(1.6);
        expect(flat(g.position, laid[i]!), `${id}: nugget ${i} rolled off`).toBeLessThan(0.8);
        expect((sim.level.pools ?? []).some((p) => g.position.x > p.minX && g.position.x < p.maxX && g.position.z > p.minZ && g.position.z < p.maxZ), id).toBe(false);
      });
    }
  });

  it('counts gold home once, for whoever brought it, and buries another', () => {
    const sim = start('jungle-world');
    const [g] = gold(sim);
    g!.lastTouchedBy = 'p1';
    g!.position.x = camp(sim).x + CAMP_RADIUS - 0.4;
    g!.position.z = camp(sim).z;
    g!.position.y = camp(sim).y + 0.3;
    sim.step();
    expect(sim.snapshot().mode.scores).toMatchObject({ p0: 0, p1: 25 });
    expect(flat(g!.position, camp(sim))).toBeGreaterThan(12);
    sim.stepMany(5);
    expect(sim.snapshot().mode.scores.p1).toBe(25);
  });

  it('comes to a voice, and not to silence', () => {
    for (const talking of [true, false]) {
      const sim = start('outback-station', 1);
      const it = yowie(sim);
      const p = sim.players.get('p0')!;
      // Off to one side of it, beyond what it sees and inside what it hears.
      const c = camp(sim);
      const k = 22 / flat(it.position, c);
      respawnPlayer(p, vec3(it.position.x + (c.x - it.position.x) * k, 1, it.position.z + (c.z - it.position.z) * k), sim.tick);
      sim.stepMany(30);
      sim.events.drain();
      const intent = createIntent();
      intent.voice = talking ? 0.8 : 0;
      sim.setIntent('p0', intent);
      sim.stepMany(20);
      expect(sim.events.drain().some((e) => e.data === 'heard'), String(talking)).toBe(talking);
    }
  });

  it('takes whoever it reaches back to camp for a while, without what they carried', () => {
    const sim = start('outback-station', 1);
    const it = yowie(sim);
    const p = sim.players.get('p0')!;
    const [g] = gold(sim);
    respawnPlayer(p, vec3(it.position.x + 1.5, it.position.y, it.position.z), sim.tick);
    g!.holder = 'p0';
    for (let i = 0; i < 240 && p.role === 'survivor'; i++) sim.step();
    expect(p.role).toBe('spectator');
    expect(flat(p.position, camp(sim))).toBeLessThan(8);
    expect(g!.holder).toBeNull();
    sim.stepMany(CAUGHT_SECONDS * 60 + 5);
    expect(p.role).toBe('survivor');
  });

  it('walks its rounds on every map: on the ground, not through walls, and never into camp', () => {
    for (const { id } of listLevels()) {
      const sim = start(id, 1, 5);
      const it = yowie(sim);
      const from = { ...it.position };
      let farthest = 0;
      for (let i = 0; i < 60 * 60; i++) {
        sim.step();
        farthest = Math.max(farthest, flat(it.position, from));
        if (i % 20) continue;
        expect(sim.world.isPointInsideSolid(vec3(it.position.x, it.position.y + 0.5, it.position.z)), `${id} at ${it.position.x},${it.position.z}`).toBe(false);
        expect(flat(it.position, camp(sim)), id).toBeGreaterThan(CAMP_RADIUS + 1.5);
      }
      expect(farthest, id).toBeGreaterThan(15);
    }
  });

  it('asks more of more of you, and is won by all or none', () => {
    expect(quota(6)).toBeGreaterThan(quota(2));
    expect(quota(6) / 6).toBeLessThan(quota(1));
    const sim = start('jungle-world', 3);
    sim.endRound('test');
    expect(sim.results().winnerIds).toEqual([]);
    expect(gold(sim).every((g) => g.position.y < -50)).toBe(true);
  });
});
