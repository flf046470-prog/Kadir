import { describe, expect, it } from 'vitest';
import { Bot } from '../ai/bot.js';
import { Buttons, createIntent } from '../input/intent.js';
import { BREATH_SECONDS } from '../player/swim.js';
import { Simulation } from '../sim/simulation.js';
import { buildLevel, listLevels } from '../world/index.js';
import { RING_BONUS, TUCK_BONUS, diveScore } from './cannonball.js';
import './index.js';

const LEVELS = listLevels().map((l) => l.id);

function round(levelId: string, bots: number, seconds: number, seed = 5) {
  const level = buildLevel(levelId);
  const sim = new Simulation({ level, modeId: 'cannonball', seed });
  const minds: Bot[] = [];
  for (let i = 0; i < bots; i++) {
    sim.addPlayer({ id: `b${i}`, name: `B${i}` });
    minds.push(new Bot(`b${i}`, { skill: 0.7, seed: 40 + i }));
  }
  const dives: { id: string; points: number }[] = [];
  let falls = 0;
  for (let t = 0; t < seconds * 60; t++) {
    for (const mind of minds) {
      const self = sim.players.get(mind.playerId);
      if (!self) continue;
      const intent = mind.think(self, sim.players.values(), level, 1 / 60, sim.mode.objectiveFor?.(self) ?? null);
      intent.tick = sim.tick + 1;
      sim.setIntent(mind.playerId, intent);
    }
    sim.step();
    for (const e of sim.events.drain()) {
      if (e.type === 'goal') dives.push({ id: e.playerId, points: e.magnitude });
      if (e.type === 'respawn') falls++;
    }
  }
  return { sim, dives, falls };
}

describe('Cannonball', () => {
  it('pays for height, a tuck, the ring and who gets wet, and nothing for stepping in', () => {
    expect(diveScore(0.5, true, true, 5)).toBe(0);
    expect(diveScore(9, false, false, 0)).toBe(3 * diveScore(3, false, false, 0));
    expect(diveScore(6, true, false, 0)).toBe(Math.round(48 * TUCK_BONUS));
    expect(diveScore(6, false, true, 0)).toBe(Math.round(48 * RING_BONUS));
    expect(diveScore(3, false, false, 2)).toBe(24 + 12);
  });

  it.each(LEVELS)('%s has three boards over one pool deep enough to take a dive', (id) => {
    const level = buildLevel(id);
    expect(level.boards?.map((b) => b.height)).toEqual([3, 6, 9]);
    for (const b of level.boards ?? []) {
      const pool = level.pools?.find((p) => b.tip.x > p.minX && b.tip.x < p.maxX && b.tip.z > p.minZ && b.tip.z < p.maxZ);
      expect(pool, `${id} ${b.height} m`).toBeDefined();
      expect(b.tip.y - (pool?.surfaceY ?? 0)).toBeCloseTo(b.height, 5);
      // Off the end with nothing held, straight down, is into swimming depth.
      const sim = new Simulation({ level, modeId: 'cannonball', seed: 1 });
      sim.addPlayer({ id: 'a', name: 'A' });
      const p = sim.players.get('a')!;
      const out = Math.atan2(b.tip.x - b.deck.x, b.tip.z - b.deck.z);
      p.position.x = b.tip.x + Math.sin(out) * 0.6;
      p.position.y = b.tip.y + 0.1;
      p.position.z = b.tip.z + Math.cos(out) * 0.6;
      p.velocity.x = p.velocity.y = p.velocity.z = 0;
      let swam = false;
      for (let i = 0; i < 120; i++) {
        sim.step();
        swam ||= p.swimming;
        expect(p.staggerTimer).toBe(0);
      }
      expect(swam, `${id} ${b.height} m`).toBe(true);
    }
  });

  it.each(LEVELS)('%s: bots climb the boards and make a round of it', (id) => {
    const { dives, falls, sim } = round(id, 6, 150);
    // All of its time: two of the glacier's places to begin are 30 m from the pool.
    expect(dives.length, `${id}: ${dives.length} dives`).toBeGreaterThan(12);
    expect(new Set(dives.map((d) => d.id)).size).toBeGreaterThan(3);
    expect(Math.max(...dives.map((d) => d.points))).toBeGreaterThan(45);
    expect(falls).toBe(0);
    // The best dive counts, not the sum of them.
    const scores = sim.mode.state().scores;
    for (const [pid, score] of Object.entries(scores)) expect(score).toBe(Math.max(0, ...dives.filter((d) => d.id === pid).map((d) => d.points)));
  });
});

describe('in the water', () => {
  const swimmer = () => {
    const level = buildLevel('jungle-world');
    const sim = new Simulation({ level, modeId: 'cannonball', seed: 1 });
    sim.addPlayer({ id: 'a', name: 'A' });
    sim.step();
    const p = sim.players.get('a')!;
    const pool = level.pools![0]!;
    p.position.x = (pool.minX + pool.maxX) / 2;
    p.position.z = 40;
    p.position.y = pool.surfaceY - 1.2;
    return { sim, p, pool };
  };
  const press = (sim: Simulation, buttons: number): void => {
    const intent = createIntent();
    intent.buttons = buttons;
    intent.tick = sim.tick + 1;
    sim.setIntent('a', intent);
    sim.step();
  };

  it('a breath runs out, and out of it a diver comes up whatever they hold', () => {
    const { sim, p, pool } = swimmer();
    let down = 0;
    let first = -1;
    for (let i = 0; i < 60 * (BREATH_SECONDS + 6); i++) {
      press(sim, Buttons.Crouch);
      if (p.head.y < pool.surfaceY) down++;
      else if (down > 120 && first < 0) first = i / 60;
    }
    expect(first).toBeGreaterThan(BREATH_SECONDS - 1);
    expect(first).toBeLessThan(BREATH_SECONDS + 4);
    expect(p.alive).toBe(true);
    for (let i = 0; i < 330; i++) press(sim, 0);
    expect(p.stamina).toBe(100);
    expect(p.winded).toBe(false);
  });

  it('a punch at the surface throws water the way it went; hands held still throw none', () => {
    const { sim, p } = swimmer();
    for (let i = 0; i < 120; i++) press(sim, 0);
    sim.events.drain();
    for (let i = 0; i < 60; i++) press(sim, 0);
    expect(sim.events.drain().filter((e) => e.type === 'splash')).toHaveLength(0);
    for (let i = 0; i < 60; i++) press(sim, Buttons.PunchRight);
    const thrown = sim.events.drain().filter((e) => e.type === 'splash');
    expect(thrown.length).toBeGreaterThan(0);
    expect(thrown.length).toBeLessThan(4);
    // Facing yaw 0: within half a radian of straight ahead.
    expect(Math.abs(Math.atan2(Math.sin(Number(thrown[0]!.data) - p.yaw), Math.cos(Number(thrown[0]!.data) - p.yaw)))).toBeLessThan(0.6);
  });
});
