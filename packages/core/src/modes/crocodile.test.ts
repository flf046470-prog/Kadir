import { describe, expect, it } from 'vitest';
import { Bot } from '../ai/bot.js';
import './index.js';
import { vec3 } from '../math/vec3.js';
import { capsuleFits } from '../physics/character.js';
import { respawnPlayer } from '../player/state.js';
import { Simulation } from '../sim/simulation.js';
import { buildLevel, listLevels } from '../world/index.js';
import { moverOffset } from '../world/movers.js';
import type { GameMode } from './types.js';
import { CROC_CROSSING_DEF, CROSSINGS, HEARD_SECONDS, crocSpeed, crossingSeconds, onBank } from './crocodile.js';

const start = (id: string, count: number, seed = 1): Simulation => {
  const sim = new Simulation({ level: buildLevel(id), modeId: 'croc-crossing', seed });
  for (let i = 0; i < count; i++) sim.addPlayer({ id: `p${i}`, name: `P${i}` });
  sim.stepMany(CROC_CROSSING_DEF.countdownSeconds * 60 + 5);
  return sim;
};
const croc = (sim: Simulation) => sim.bodies.bodies.find((b) => b.kind === 'croc')!;

describe('Croc Crossing', () => {
  it('has a pool on every map, with every row passable at every moment', () => {
    for (const { id } of listLevels()) {
      const level = buildLevel(id);
      const place = level.crossing!;
      expect(place, id).toBeDefined();
      const movers = place.pads.map((i) => level.movers![i]!);
      for (let t = 0; t < 8 * 60; t += 5) {
        for (let r = 0; r < movers.length; r += 2) {
          const up = [movers[r]!, movers[r + 1]!].filter((m) => moverOffset(vec3(), m, t).y > -0.1);
          expect(up.length, `${id} row ${r / 2} at ${t}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('starts sixteen on the bank with room to stand, and puts all of them out beside it with room too', () => {
    for (const { id } of listLevels()) {
      const sim = start(id, 16);
      const place = sim.level.crossing!;
      const fits = (p: { position: { x: number; y: number; z: number } }): boolean =>
        capsuleFits(sim.world, vec3(p.position.x, p.position.y + 0.06, p.position.z), { radius: 0.35, height: 1.6 });
      for (const p of sim.players.values()) {
        expect(onBank(place, 0, p), `${id} ${p.id}`).toBe(true);
        expect(fits(p), `${id} ${p.id}`).toBe(true);
      }
      // Nobody moves: everybody is too slow.
      sim.stepMany(crossingSeconds(0) * 60 + 90);
      for (const p of sim.players.values()) {
        expect(p.role, `${id} ${p.id}`).toBe('spectator');
        expect(p.grounded, `${id} ${p.id}`).toBe(true);
        expect(p.position.y, `${id} ${p.id}`).toBeLessThan(place.banks[0].y - 0.8);
        expect(fits(p), `${id} ${p.id} out at ${p.position.x.toFixed(1)},${p.position.z.toFixed(1)}`).toBe(true);
      }
      expect(sim.finished()).toBe(true);
      expect(croc(sim).position.y, 'away once it is over').toBeLessThan(-50);
    }
  });

  it('hears somebody in the water after a second, and comes; lets go once, and not twice; leaves the dry alone', () => {
    const sim = start('jungle-world', 3);
    const { pool } = sim.level.crossing!;
    const p = sim.players.get('p0')!;
    const c = croc(sim);
    respawnPlayer(p, vec3(c.position.x + 0.7, pool.surfaceY - 0.5, c.position.z), sim.tick);
    p.velocity.x = -5;
    sim.events.drain();
    sim.stepMany(Math.round(HEARD_SECONDS * 60) - 10);
    // An animal and not a ball: swimming into it does not kick it.
    expect(sim.events.drain().filter((e) => e.type === 'bodyHit')).toEqual([]);
    expect(p.role).toBe('racer');
    sim.stepMany(90);
    // Got away: still in it, dry, and back where this crossing began, with nothing taken off the clock.
    expect(p.role).toBe('racer');
    expect(onBank(sim.level.crossing!, 0, p)).toBe(true);
    expect(sim.mode.state().headline).toContain('got away');
    respawnPlayer(p, vec3(c.position.x, pool.surfaceY - 0.5, c.position.z), sim.tick);
    sim.stepMany(Math.round(HEARD_SECONDS * 60) + 90);
    expect(p.role).toBe('spectator');
    expect(sim.players.get('p1')!.role).toBe('racer');
    expect(crocSpeed(0)).toBeLessThan(3.6);
    expect(crocSpeed(1)).toBeGreaterThan(3.6);
  });

  it('is playable: bots get over, some do not, and it ends with somebody dry or nobody', () => {
    for (const { id } of listLevels()) {
      const sim = start(id, 6);
      const mode = (sim as unknown as { mode: GameMode }).mode;
      const bots = [...sim.players.keys()].map((pid, i) => new Bot(pid, { skill: 0.45 + (i % 4) * 0.15, seed: 901 + i * 17 }));
      while (!sim.finished() && sim.tick < 60 * 215) {
        for (const bot of bots) {
          const self = sim.players.get(bot.playerId)!;
          const intent = bot.think(self, sim.players.values(), sim.level, 1 / 60, mode.objectiveFor?.(self) ?? null);
          intent.tick = sim.tick + 1;
          sim.setIntent(bot.playerId, intent);
        }
        sim.step();
      }
      expect(sim.finished(), id).toBe(true);
      const scores = sim.results().players.map((r) => r.score);
      expect(Math.max(...scores), id).toBeGreaterThanOrEqual(20);
      expect(Math.max(...scores), id).toBeLessThanOrEqual(CROSSINGS * 10);
      expect(Math.min(...scores), id).toBeLessThan(CROSSINGS * 10);
    }
  });
});
