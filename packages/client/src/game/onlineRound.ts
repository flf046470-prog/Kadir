import { Simulation, copyPlayerState } from '@kc/core';
import type { LevelDef } from '@kc/core';

/**
 * The simulation a client goes on predicting itself with when its room has moved on to another game.
 *
 * A room plays what was asked for most when a round ends, and says so; the client kept the game it had
 * joined. Everything it asks its own mode was then answered for the round before: who wears a side's
 * coat or the bunyip's, whether a fist is worth anything, what the menu on the hand opens at.
 *
 * The player comes across as they stand and so does the clock, so nothing predicted is lost and the
 * next snapshot finds nothing to put right.
 */
export function simulationFor(modeId: string, level: LevelDef, before: Simulation, localId: string): Simulation {
  const sim = new Simulation({ level, modeId, movement: before.movement });
  sim.tick = before.tick;
  const local = before.players.get(localId);
  if (local) copyPlayerState(sim.addPlayer({ id: localId, name: local.name, animalId: local.animalId }), local);
  sim.events.drain();
  return sim;
}
