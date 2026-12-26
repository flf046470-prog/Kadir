import { describe, expect, it } from 'vitest';
import { Bot } from '../ai/bot.js';
import { createIntent } from '../input/intent.js';
import { vec3 } from '../math/vec3.js';
import { PhysicsWorld } from '../physics/world.js';
import type { BoxCollider } from '../physics/types.js';
import { stepPlayer } from '../player/locomotion.js';
import { ADULT, standing } from '../player/person.fixture.js';
import { createPlayerState } from '../player/state.js';
import { SimEventQueue } from '../sim/events.js';
import '../modes/index.js';
import { Simulation } from '../sim/simulation.js';
import { buildLevel } from './index.js';

const DT = 1 / 60;
/** A lookout's walk: the only one-way board 1.2 m wide and over 7 m long. */
const walks = (id: string): BoxCollider[] =>
  buildLevel(id).colliders.filter((c): c is BoxCollider => c.kind === 'box' && c.half.x === 0.6 && c.half.y === 0.11);

const MAPS = [['jungle-world', 5], ['glacier-world', 2], ['outback-station', 5]] as const;

describe('lookouts', () => {
  it.each(MAPS)('%s has a post at each end that somebody on their own arms climbs onto the deck', (id, count) => {
    const world = new PhysicsWorld(buildLevel(id).colliders);
    const all = walks(id);
    expect(all).toHaveLength(count);
    for (const walk of all) for (const side of [-1, 1]) {
      const yaw = walk.yaw + (side < 0 ? Math.PI : 0);
      const s = Math.sin(yaw);
      const c = Math.cos(yaw);
      const deck = walk.center.y + 0.11;
      // Under the deck, facing the post, a hand's reach from it.
      const player = createPlayerState({ id: 'h', position: vec3(walk.center.x + s * 6.36, deck - 4.1, walk.center.z + c * 6.36) });
      player.yaw = yaw;
      const intent = standing(ADULT);
      intent.lookYaw = yaw;
      const ctx = { world, events: new SimEventQueue(), tick: 0, killPlaneY: -50 };
      const pull = 0.5 / 3;
      const cycle = pull + 0.5 / 3.9;
      let up = false;
      for (let i = 0; i < 60 * 5; i++) {
        up ||= player.position.y > deck + 0.1;
        for (const [h, hand] of (intent.hands ?? []).entries()) {
          const u = ((i * DT) / cycle + h * 0.5) % 1;
          const on = u < pull / cycle;
          const k = on ? (u * cycle) / pull : (u * cycle - pull) / (cycle - pull);
          // Hands off the post once up: they are at the chest.
          hand.pos.x = (h === 0 ? -1 : 1) * (up ? 0.3 : 0.12);
          hand.pos.y = up ? 1.2 : 1.05 - 0.5 * (on ? k : 1 - k);
          hand.pos.z = up ? 0.2 : on ? 0.5 : 0.5 - 0.15 * Math.sin(Math.PI * k);
        }
        ctx.tick++;
        stepPlayer(player, intent, ctx, DT);
        ctx.events.drain();
      }
      expect(player.grounded && Math.abs(player.position.y - deck) < 0.05, `${id} (${walk.center.x}, ${walk.center.z}) end ${side}: feet at ${player.position.y.toFixed(2)}`).toBe(true);
    }
  });

  it.each(MAPS)('%s: the walk from one deck to the other is clear, and nobody is safe up there from a bot', (id) => {
    const level = buildLevel(id);
    const world = new PhysicsWorld(level.colliders);
    for (const walk of walks(id)) {
      const s = Math.sin(walk.yaw);
      const c = Math.cos(walk.yaw);
      const deck = walk.center.y + 0.11;
      for (let along = -6; along <= 6; along += 0.5) {
        expect(world.solidClearance(vec3(walk.center.x + s * along, deck + 0.9, walk.center.z + c * along), 2), `${id} blocked ${along} m along`).toBeGreaterThan(0.45);
      }
      // Bots never climbed after anybody: a player up here, or on any branch, sat the round out in full view.
      const sim = new Simulation({ level, modeId: 'kangaroo-chase', seed: 1 });
      const quarry = sim.addPlayer({ id: 'quarry' });
      const chaser = sim.addPlayer({ id: 'bot' });
      const bot = new Bot('bot', { skill: 0.7, seed: 1, arms: true });
      let from = -1;
      let caught = false;
      for (let i = 0; i < 60 * 40 && !caught; i++) {
        if (from < 0 && (quarry.role === 'chaser' || chaser.role === 'chaser')) {
          from = i;
          quarry.role = 'runner';
          chaser.role = 'chaser';
          chaser.position = vec3(walk.center.x + c * 9, deck - 3.5, walk.center.z - s * 9);
        }
        if (from >= 0) {
          quarry.position = vec3(walk.center.x + s * 4.6, deck + 0.05, walk.center.z + c * 4.6);
          quarry.velocity = vec3();
        }
        sim.setIntent('bot', bot.think(chaser, sim.players.values(), level, DT, null), false);
        sim.setIntent('quarry', createIntent(), false);
        sim.step();
        caught = sim.events.drain().some((e) => e.type === 'tag') && from >= 0;
      }
      expect(caught, `${id} (${walk.center.x}, ${walk.center.z}): never caught`).toBe(true);
    }
  });
});
