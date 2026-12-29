import { describe, expect, it } from 'vitest';

import { Simulation } from '../sim/simulation.js';
import { buildLevel } from '../world/registry.js';
import '../world/index.js';
import '../modes/index.js';
import { Bot, botSkill } from './index.js';

/** A practice round of six on their arms, to its end or till `done`. */
function play(levelId: string, modeId: string, round: number, seconds: number, each: (sim: Simulation, tick: number) => boolean | void): Simulation {
  const level = buildLevel(levelId);
  const seed = 1234 + round * 7919;
  const sim = new Simulation({ level, modeId, seed });
  const bots = Array.from({ length: 6 }, (_, i) => new Bot(`b${i}`, { skill: botSkill(i), seed: seed - 334 + i * 17, arms: true }));
  for (const bot of bots) sim.addPlayer({ id: bot.playerId });
  for (let tick = 0; tick < seconds * 60; tick++) {
    for (const bot of bots) {
      const self = sim.players.get(bot.playerId)!;
      sim.setIntent(bot.playerId, bot.think(self, sim.players.values(), level, 1 / 60, sim.mode.objectiveFor?.(self) ?? null), false);
    }
    sim.step();
    if (each(sim, tick) || sim.mode.state().phase === 'ended') break;
  }
  return sim;
}

describe('a race', () => {
  // Its last places were made for legs that leapt. On arms the jungle's hung between smooth walls and
  // its finish in open air, and a race on any map ended with "Nobody finished the route".
  for (const levelId of ['jungle-world', 'glacier-world', 'outback-station']) {
    it(`can be finished on ${levelId}`, () => {
      const last = buildLevel(levelId).checkpoints.at(-1)!;
      const sim = play(levelId, 'parkour', 0, 300, (s) => [...s.players.values()].some((p) => p.checkpointIndex >= last.index));
      expect(Math.max(...[...sim.players.values()].map((p) => p.checkpointIndex))).toBe(last.index);
    });
  }
});

describe('boxing', () => {
  it('is fought by fighters who find each other, wherever they came down', () => {
    // Straight at the nearest was straight into whatever stood between: here six boxers stood still for
    // 77 % of the round, each against its own wall.
    const was = new Map<string, { x: number; z: number }>();
    let still = 0;
    let looked = 0;
    play('outback-station', 'boxing', 4, 190, (sim, tick) => {
      if (sim.mode.state().phase !== 'playing' || tick % 300 !== 0) return;
      for (const p of sim.players.values()) {
        const from = was.get(p.id);
        if (from && p.alive) {
          looked++;
          if (Math.hypot(p.position.x - from.x, p.position.z - from.z) < 0.5) still++;
        }
        was.set(p.id, { x: p.position.x, z: p.position.z });
      }
    });
    expect(looked).toBeGreaterThan(100);
    expect(still / looked).toBeLessThan(0.25);
  });
});
