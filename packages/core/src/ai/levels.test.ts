import { describe, expect, it } from 'vitest';

import { depthAt } from '../player/swim.js';
import { respawnPlayer } from '../player/state.js';
import type { PlayerState } from '../player/state.js';
import { Simulation } from '../sim/simulation.js';
import { buildLevel } from '../world/registry.js';
import '../world/index.js';
import '../modes/index.js';
import { vec3 } from '../math/index.js';
import { BOT_LEVELS, Bot, botLevelSkill, botSkill } from './index.js';

/** A round under way, with who is after whom settled. */
function begun(levelId: string, modeId: string, players: number, seed: number): Simulation {
  const sim = new Simulation({ level: buildLevel(levelId), modeId, seed });
  for (let i = 0; i < players; i++) sim.addPlayer({ id: `b${i}` });
  while (sim.mode.state().phase !== 'playing') sim.step();
  return sim;
}

function run(sim: Simulation, bots: Bot[], seconds: number, each: () => boolean | void = () => {}): void {
  for (let tick = 0; tick < seconds * 60 && !sim.finished(); tick++) {
    for (const bot of bots) {
      const self = sim.players.get(bot.playerId)!;
      sim.setIntent(bot.playerId, bot.think(self, sim.players.values(), sim.level, 1 / 60, sim.mode.objectiveFor?.(self) ?? null), false);
    }
    sim.step();
    if (each()) return;
  }
}

const role = (sim: Simulation, name: PlayerState['role']): PlayerState => [...sim.players.values()].find((p) => p.role === name)!;

describe('how good the bots are', () => {
  it('goes up from easy to hard, and no level reaches into the next', () => {
    const skills = BOT_LEVELS.map((level) => [0, 1, 2, 3].map((i) => botLevelSkill(level, i)));
    for (const four of skills) for (const s of four) expect(s >= 0 && s <= 1).toBe(true);
    expect(Math.max(...skills[0]!)).toBeLessThan(Math.min(...skills[1]!));
    expect(Math.max(...skills[1]!)).toBeLessThan(Math.min(...skills[2]!));
  });

  it('takes an easy one longer to see that somebody is there', () => {
    const ticksToTurn = (level: 'easy' | 'hard'): number => {
      let sum = 0;
      for (let seed = 0; seed < 12; seed++) {
        const sim = begun('jungle-world', 'kangaroo-chase', 2, 7);
        const [chaser, runner] = [role(sim, 'chaser'), role(sim, 'runner')];
        respawnPlayer(runner, vec3(chaser.position.x + 6, chaser.position.y, chaser.position.z), sim.tick);
        const bot = new Bot(chaser.id, { skill: botLevelSkill(level, 1), seed });
        const private_ = bot as unknown as { reaction: number };
        let ticks = 0;
        do bot.think(chaser, sim.players.values(), sim.level, 1 / 60);
        while (++ticks < 300 && private_.reaction > 0);
        sum += ticks;
      }
      return sum / 12;
    };
    const [easy, hard] = [ticksToTurn('easy'), ticksToTurn('hard')];
    expect(hard).toBeLessThan(12);
    expect(easy).toBeGreaterThan(hard * 3);
  });

  it('makes a hard hunter catch more than an easy one', () => {
    const hits = (level: 'easy' | 'hard'): number => {
      let n = 0;
      for (const seed of [1, 2, 3, 4]) {
        const sim = begun('outback-station', 'infection', 6, seed);
        const first = role(sim, 'infected').id;
        const bots = [...sim.players.keys()].map((id, i) => new Bot(id, { skill: id === first ? botLevelSkill(level, i) : 0.5, seed: 90 + i * 17 + seed, arms: true }));
        // Till it has somebody to help it.
        run(sim, bots, 60, () => {
          n++;
          return [...sim.players.values()].filter((p) => p.role === 'infected').length > 1;
        });
      }
      return n;
    };
    expect(hits('hard')).toBeLessThan(hits('easy'));
  });
});

describe('bots left over', () => {
  it('thaw each other in Freeze Tag', () => {
    let thaws = 0;
    for (const seed of [1, 2, 5]) {
      const sim = begun('glacier-world', 'freeze-tag', 6, seed);
      const bots = [...sim.players.keys()].map((id, i) => new Bot(id, { skill: botSkill(i), seed: seed * 31 + i * 17, arms: true }));
      const frozen = new Set<string>();
      run(sim, bots, 150, () => {
        for (const p of sim.players.values()) {
          if (p.gadgets.frozen > 0) frozen.add(p.id);
          else if (frozen.delete(p.id)) thaws++;
        }
      });
    }
    expect(thaws).toBeGreaterThanOrEqual(2);
  });

  it('get behind something with a hunter about whom they cannot see', () => {
    let hid = 0;
    for (const seed of [1, 2, 3, 4]) {
      const sim = begun('outback-station', 'hunt', 6, seed);
      const bots = [...sim.players.keys()].map((id, i) => new Bot(id, { skill: botSkill(i), seed: seed * 31 + i * 17, arms: true }));
      const seen = new Set<string>();
      run(sim, bots, 60, () => {
        for (const bot of bots) if ((bot as unknown as { cover: unknown }).cover) seen.add(bot.playerId);
      });
      for (const id of seen) expect(sim.players.get(id)!.role, 'a hunter does not hide').not.toBe('hunter');
      hid += seen.size;
    }
    expect(hid).toBeGreaterThanOrEqual(3);
  });

  it('go looking for prey they cannot see', () => {
    const sim = begun('glacier-world', 'hunt', 2, 5);
    const [hunter, prey] = [role(sim, 'hunter'), role(sim, 'survivor')];
    respawnPlayer(hunter, vec3(-30, 0.1, -20), sim.tick);
    respawnPlayer(prey, vec3(36, 0.1, 20), sim.tick);
    const bots = [new Bot(hunter.id, { skill: 0.7, seed: 4, arms: true }), new Bot(prey.id, { skill: 0.7, seed: 8, arms: true })];
    let least = Infinity;
    run(sim, bots, 60, () => {
      least = Math.min(least, Math.hypot(hunter.position.x - prey.position.x, hunter.position.z - prey.position.z));
    });
    expect(least).toBeLessThan(25);
  });

  it('climb out of a pool with a rim round it', () => {
    // -20.8, 25.8: where one leaned on the boards for the last three minutes of a Hunt.
    const sim = begun('glacier-world', 'hunt', 2, 5);
    const prey = role(sim, 'survivor');
    respawnPlayer(prey, vec3(-20.8, 0.4, 27), sim.tick);
    const pools = sim.level.pools ?? [];
    expect(depthAt(pools, prey.position)).toBeGreaterThan(0);
    const bot = new Bot(prey.id, { skill: 0.7, seed: 8, arms: true });
    let out = false;
    run(sim, [bot], 15, () => (out ||= prey.grounded && depthAt(pools, prey.position) <= 0));
    expect(out).toBe(true);
  });

  it('get out of the crevasse on their own arms, and over the step of the rink', () => {
    // At the bottom of the one a hunter spent the last 140 seconds of a Hunt; along the other it walked up
    // and down for 100 with its quarry in sight.
    for (const [from, there] of [
      [vec3(-55, -7, 0), (p: PlayerState) => p.position.y > -1],
      [vec3(41, 0.1, 5), (p: PlayerState) => p.position.x < 35],
    ] as const) {
      const sim = begun('glacier-world', 'hunt', 2, 5);
      const [hunter, prey] = [role(sim, 'hunter'), role(sim, 'survivor')];
      respawnPlayer(hunter, from, sim.tick);
      respawnPlayer(prey, vec3(20, 0.1, 5), sim.tick);
      let out = false;
      run(sim, [new Bot(hunter.id, { skill: 0.9, seed: 4, arms: true })], 25, () => (out ||= there(hunter)));
      expect(out, `from ${from.x}`).toBe(true);
    }
  });
});
