import { describe, expect, it } from 'vitest';
import { Simulation, buildLevel, createIntent } from '@kc/core';

import { simulationFor } from './onlineRound.js';

describe('a room that has moved on to another game', () => {
  const level = buildLevel('jungle-world');
  const before = new Simulation({ level, modeId: 'croc-crossing', seed: 4 });
  before.addPlayer({ id: 'me', name: 'Joey' });
  before.setIntent('me', { ...createIntent(), moveZ: 1 });
  before.stepMany(200);
  const after = simulationFor('duel', level, before, 'me');

  it('is played by its own rules', () => {
    expect(after.mode.def.id).toBe('duel');
    expect(after.mode.def.combat).toBe(true);
  });

  it('leaves the player and the clock where they were', () => {
    expect(after.tick).toBe(before.tick);
    expect(after.players.get('me')).toEqual(before.players.get('me'));
    expect(after.players.get('me')).not.toBe(before.players.get('me'));
    expect(after.events.drain()).toHaveLength(0);
  });
});
