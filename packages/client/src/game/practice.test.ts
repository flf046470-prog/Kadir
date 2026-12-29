import { describe, expect, it } from 'vitest';
import { Simulation, buildLevel, listLevels } from '@kc/core';
import { practiceLevelFor, practiceSeed } from './practice.js';

const ids = listLevels().map((l) => l.id);

describe('the map a practice round plays', () => {
  it('is the one picked, for every map in the game', () => {
    expect(ids.length).toBeGreaterThan(1);
    for (const id of ids) expect(practiceLevelFor(id, ids, 'jungle-world')).toBe(id);
  });

  it('keeps the loaded map when nothing was picked', () => {
    // The main menu's Practice button sends no pick. Turning that into a random map rebuilt the
    // world inside the click handler, and CI's smoke test timed out waiting for the click.
    for (const id of ids) expect(practiceLevelFor('', ids, id)).toBe(id);
  });

  it('keeps the current map for an id this build does not know', () => {
    expect(practiceLevelFor('patagonia', ids, 'glacier-world')).toBe('glacier-world');
  });
});

describe('playing practice again', () => {
  it('starts everybody somewhere else, and the first round where it always has', () => {
    expect(practiceSeed(0)).toBe(1234);
    const starts = [0, 1, 2, 3].map((round) => {
      const sim = new Simulation({ level: buildLevel('jungle-world'), modeId: 'kangaroo-chase', seed: practiceSeed(round) });
      const players = Array.from({ length: 6 }, (_, i) => sim.addPlayer({ id: `p${i}`, name: 'Roo', animalId: 'kangaroo' }));
      for (let i = 0; i < 600; i++) sim.step();
      return players.map((p) => `${p.position.x.toFixed(0)},${p.position.z.toFixed(0)}:${p.role}`).join(' ');
    });
    expect(new Set(starts).size).toBe(4);
  });
});
