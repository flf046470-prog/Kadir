import { describe, expect, it } from 'vitest';
import { createIntent } from '../input/intent.js';
import './index.js';
import { vec3 } from '../math/vec3.js';
import type { PlayerState } from '../player/state.js';
import { respawnPlayer } from '../player/state.js';
import { Simulation } from '../sim/simulation.js';
import { buildLevel } from '../world/index.js';
import { BUNYIP_DEF, CALL_SECONDS, HEAD_START, LOUD_LANDING, LOUD_SPEED, MARK_SECONDS } from './bunyip.js';
import type { GameMode } from './types.js';

const level = buildLevel('outback-station');
const start = (count = 4): { sim: Simulation; mode: GameMode; it: PlayerState; prey: PlayerState[] } => {
  const sim = new Simulation({ level, modeId: 'bunyip', seed: 3 });
  for (let i = 0; i < count; i++) sim.addPlayer({ id: `p${i}`, name: `P${i}` });
  sim.stepMany(BUNYIP_DEF.countdownSeconds * 60 + 2);
  const all = [...sim.players.values()];
  return { sim, mode: (sim as unknown as { mode: GameMode }).mode, it: all.find((p) => p.role === 'hunter')!, prey: all.filter((p) => p.role === 'survivor') };
};
const marks = (sim: Simulation) => sim.snapshot().mode.markers ?? [];
/** Past the head start and the first call, with every mark off the air. */
const settle = (sim: Simulation): void => sim.stepMany((HEAD_START + MARK_SECONDS + 1) * 60);

describe('Bunyip', () => {
  it('is one of them, held while the rest get away', () => {
    const { sim, it, prey } = start();
    expect(prey).toHaveLength(3);
    const from = { ...it.position };
    // Beside it, before it wakes: no catch.
    respawnPlayer(prey[0]!, vec3(from.x + 0.8, from.y, from.z), sim.tick);
    const run = createIntent();
    run.moveZ = 1;
    for (let i = 0; i < (HEAD_START - 1) * 60; i++) {
      sim.setIntent(it.id, run);
      sim.step();
    }
    expect(Math.hypot(it.position.x - from.x, it.position.z - from.z)).toBeLessThan(0.3);
    expect(prey[0]!.role).toBe('survivor');
    sim.stepMany(5 * 60);
    expect(prey[0]!.role).toBe('spectator');
  });

  it('hears talking, sprinting and hard landings, and not standing, walking pace or whispers', () => {
    const { sim, prey } = start();
    settle(sim);
    expect(marks(sim)).toHaveLength(0);
    const [a] = prey as [PlayerState];
    const heard = (set: () => void): number => {
      // Clear of the last noise, and of the call.
      sim.stepMany(60);
      set();
      sim.step();
      return marks(sim).length;
    };
    const say = createIntent();
    say.voice = 0.15;
    expect(heard(() => sim.setIntent(a.id, say))).toBe(0);
    say.voice = 0.6;
    expect(heard(() => sim.setIntent(a.id, say))).toBe(1);
    const [mark] = marks(sim);
    expect(Math.hypot(mark!.x - a.position.x, mark!.z - a.position.z)).toBeLessThan(0.5);
    say.voice = 0;
    sim.setIntent(a.id, say);
    sim.stepMany(MARK_SECONDS * 60 + 5);
    expect(marks(sim), 'off the air again').toHaveLength(0);
    expect(LOUD_SPEED).toBeGreaterThan(a.config.maxSpeed);
    expect(LOUD_SPEED).toBeLessThan(a.config.maxSpeed * a.config.sprintMultiplier);
    // The ordinary hop comes down slower than a drop off a ledge does.
    expect(LOUD_LANDING).toBeGreaterThan(a.config.jumpForce);
  });

  it('calls, and marks everybody still hiding', () => {
    const { sim } = start(6);
    settle(sim);
    sim.events.drain();
    sim.stepMany(CALL_SECONDS * 60 - (MARK_SECONDS + 1) * 60 + 5);
    expect(marks(sim)).toHaveLength(5);
    expect(sim.events.drain().filter((e) => e.type === 'checkpoint' && e.data === 'call')).toHaveLength(1);
  });

  it('is not sent whoever it cannot see, nor they it; somebody caught sees everybody', () => {
    const { mode, it, prey } = start();
    expect(mode.conceals!(it, prey[0]!)).toBe(true);
    expect(mode.conceals!(prey[0]!, it)).toBe(true);
    expect(mode.conceals!(prey[0]!, prey[1]!)).toBe(false);
    prey[0]!.role = 'spectator';
    expect(mode.conceals!(prey[0]!, it)).toBe(false);
  });

  it('is won by whoever was never found, or by the bunyip', () => {
    const { sim, it, prey } = start();
    settle(sim);
    for (const p of prey.slice(1)) p.role = 'spectator';
    sim.endRound('test');
    expect(sim.results().winnerIds).toEqual([prey[0]!.id]);
    const again = start();
    settle(again.sim);
    for (const p of again.prey) p.role = 'spectator';
    again.sim.step();
    expect(again.sim.finished()).toBe(true);
    expect(again.sim.results().winnerIds).toEqual([again.it.id]);
    void it;
  });
});
