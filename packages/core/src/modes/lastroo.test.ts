import { describe, expect, it } from 'vitest';
import { Bot, ENTRY_SECONDS, LastRooMode, Simulation, arenaFor, buildLevel, createIntent, outsideCage } from '../index.js';

const MAPS = ['jungle-world', 'glacier-world', 'outback-station'] as const;

function brawl(level: string, players: number, seed = 1): { sim: Simulation; mode: LastRooMode; bots: Bot[] } {
  const sim = new Simulation({ level: buildLevel(level), modeId: 'last-roo', seed });
  const bots = Array.from({ length: players }, (_, i) => {
    sim.addPlayer({ id: `b${i}`, name: `B${i}` });
    return new Bot(`b${i}`, { skill: 0.7, seed: seed * 10 + i });
  });
  const mode = sim.mode as LastRooMode;
  // Idle through the countdown, to the tick the first two are in.
  for (let t = 0; t < 60 * 10 && mode.brawl.standing.length < 2; t++) sim.step();
  expect(mode.brawl.standing).toHaveLength(2);
  return { sim, mode, bots };
}

function seconds(sim: Simulation, s: number, bots: Bot[] = [], each?: () => void): void {
  for (let t = 0; t < s * 60; t++) {
    for (const bot of bots) {
      const self = sim.players.get(bot.playerId);
      if (self) sim.setIntent(bot.playerId, bot.think(self, sim.players.values(), sim.level, 1 / 60, sim.mode.objectiveFor?.(self) ?? null), false);
    }
    sim.step();
    each?.();
  }
}

/** Out the way a punch puts somebody out. */
function putOut(sim: Simulation, victim: string, by: string | null): void {
  const player = sim.players.get(victim);
  if (!player) throw new Error(victim);
  player.lastTaggedBy = by;
  player.alive = false;
  sim.step();
}

describe('Last Roo In', () => {
  it('starts with two, and a bell brings in the next in line every ten seconds', () => {
    const { sim, mode } = brawl('jungle-world', 5);
    const { line } = mode.brawl;
    expect(mode.brawl.standing).toEqual(line.slice(0, 2));
    seconds(sim, ENTRY_SECONDS - 0.5);
    expect(mode.brawl.standing).toHaveLength(2);
    seconds(sim, 1);
    expect(mode.brawl.standing).toEqual(line.slice(0, 3));
    expect(sim.players.get(line[2] as string)?.role).toBe('fighter');
    expect(sim.players.get(line[3] as string)?.role).toBe('spectator');
    seconds(sim, 2 * ENTRY_SECONDS + 1);
    expect(mode.brawl.waiting).toBe(0);
  });

  it('does not leave one alone in there while others wait', () => {
    const { sim, mode } = brawl('glacier-world', 4);
    const [first, second, third] = mode.brawl.line as [string, string, string];
    putOut(sim, first, second);
    expect(mode.brawl.standing).toEqual([second, third]);
    expect(mode.brawl.stage).toBe('brawl');
  });

  it('is won by the last one standing, and then the line comes in the other way round', () => {
    const { sim, mode } = brawl('outback-station', 3);
    const [a, b, c] = mode.brawl.line as [string, string, string];
    putOut(sim, a, b);
    putOut(sim, b, c);
    expect(mode.brawl.stage).toBe('decided');
    expect(mode.brawl.wins.get(c)).toBe(1);
    const { scores } = mode.state();
    expect(scores[c]).toBeGreaterThan(scores[b] as number);
    expect(scores[b]).toBeGreaterThan(scores[a] as number);
    seconds(sim, 6);
    expect(mode.brawl.line).toEqual([c, b, a]);
    expect(mode.brawl.standing).toEqual([c, b]);
  });

  it('lets nobody be hit as they come in, by somebody outside, or after it is over', () => {
    const { sim, mode } = brawl('jungle-world', 4);
    const [a, b, c, d] = mode.brawl.line.map((id) => sim.players.get(id)) as [never, never, never, never];
    expect(mode.canDamage(a, b)).toBe(false);
    seconds(sim, 1.1);
    expect(mode.canDamage(a, b)).toBe(true);
    expect(mode.canDamage(c, a)).toBe(false);
    expect(mode.canDamage(a, d)).toBe(false);
  });

  it('a late arrival joins the end of the line, and waits for the next one if this one is full', () => {
    const { sim, mode } = brawl('jungle-world', 3);
    sim.addPlayer({ id: 'late', name: 'Late' });
    expect(mode.brawl.line.at(-1)).toBe('late');
    seconds(sim, 2 * ENTRY_SECONDS + 1);
    expect(mode.brawl.standing).toContain('late');
    sim.addPlayer({ id: 'later', name: 'Later' });
    seconds(sim, ENTRY_SECONDS + 1);
    expect(mode.brawl.standing).not.toContain('later');
    // Leaving in the middle of the line does not lose anybody's place.
    sim.removePlayer(mode.brawl.line[0] as string);
    expect(mode.brawl.waiting).toBe(0);
  });

  it('bots finish brawls on every map, inside the fence', () => {
    for (const level of MAPS) {
      const { sim, mode, bots } = brawl(level, 6, 3);
      const arena = arenaFor(sim.level);
      let out = 0;
      let ended = 0;
      let last = mode.brawl.stage;
      seconds(sim, 150, bots, () => {
        const now = mode.brawl;
        for (const id of now.standing) if (outsideCage(arena, sim.players.get(id)?.position ?? arena.center)) out++;
        if (now.stage === 'decided' && last !== 'decided') ended++;
        last = now.stage;
      });
      expect(ended, `${level}: brawls finished`).toBeGreaterThanOrEqual(1);
      expect(out, `${level}: outside while standing`).toBe(0);
    }
  });

  it('nobody presses anything and it still ends', () => {
    const { sim, mode } = brawl('jungle-world', 3);
    for (const id of mode.brawl.line) sim.setIntent(id, createIntent(), false);
    seconds(sim, ENTRY_SECONDS + 47);
    expect(mode.brawl.stage).toBe('decided');
  });
});
