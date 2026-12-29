import { describe, expect, it } from 'vitest';
import { Bot } from '../ai/bot.js';
import { buildJungleWorld } from '../world/jungle.js';
import { Buttons, createIntent } from '../input/intent.js';
import { DEFAULT_MOVEMENT } from '../player/config.js';
import { GRAVITIES, SPEEDS, describeRoomRules, movementFor, movesAsUsual, sanitiseRoomRules } from './roomRules.js';
import type { RoomRules } from './roomRules.js';
import { Simulation, TICK_DT } from './simulation.js';
import '../modes/index.js';

const level = buildJungleWorld();
const rules = (over: Partial<RoomRules>): RoomRules => ({ bots: 'off', gravity: 'normal', speed: 'normal', ...over });

/** How high a hop goes and how far a second of running gets, under these rules. */
function body(over: Partial<RoomRules>): { rise: number; run: number } {
  const sim = new Simulation({ level, modeId: 'training', seed: 3, movement: movementFor(rules(over)) });
  const player = sim.addPlayer({ id: 'a' });
  for (let i = 0; i < 60; i++) sim.step();
  const floor = player.position.y;
  let rise = 0;
  sim.setIntent('a', { ...createIntent(), buttons: Buttons.Jump });
  for (let i = 0; i < 6; i++) sim.step();
  sim.setIntent('a', createIntent());
  for (let i = 0; i < 180; i++) {
    sim.step();
    rise = Math.max(rise, player.position.y - floor);
  }
  sim.setIntent('a', { ...createIntent(), moveZ: 1 });
  let run = 0;
  for (let i = 0; i < 60; i++) {
    sim.step();
    run = Math.max(run, Math.hypot(player.velocity.x, player.velocity.z));
  }
  return { rise, run };
}

describe('the rules of a room of friends', () => {
  it('takes only what it knows from whoever asks', () => {
    for (const junk of [undefined, null, 7, 'moon', [], { bots: 'impossible', gravity: 'constructor', speed: 99 }]) expect(sanitiseRoomRules(junk)).toEqual(rules({}));
    expect(sanitiseRoomRules({ bots: 'hard', gravity: 'moon', speed: 'faster', maxSpeed: 900 })).toEqual({ bots: 'hard', gravity: 'moon', speed: 'faster' });
  });

  it('leaves a plain room exactly as it was, and never touches the way everybody else moves', () => {
    const before = { ...DEFAULT_MOVEMENT };
    expect(movementFor(rules({ bots: 'hard' }))).toBe(DEFAULT_MOVEMENT);
    expect(describeRoomRules(rules({ bots: 'hard' }))).toBeNull();
    for (const gravity of Object.keys(GRAVITIES) as RoomRules['gravity'][])
      for (const speed of Object.keys(SPEEDS) as RoomRules['speed'][]) {
        const one = rules({ gravity, speed });
        movementFor(one);
        expect(describeRoomRules(one) === null).toBe(movesAsUsual(one));
      }
    expect(DEFAULT_MOVEMENT).toEqual(before);
  });

  it('is felt: a hop goes higher and a run goes faster', () => {
    const plain = body({});
    const low = body({ gravity: 'low' });
    const moon = body({ gravity: 'moon', speed: 'faster' });
    expect(low.rise).toBeGreaterThan(plain.rise * 1.4);
    expect(moon.rise).toBeGreaterThan(low.rise * 1.3);
    expect(moon.run).toBeGreaterThan(plain.run * 1.3);
  });

  it('bots play a round under the strangest of them without falling out of the world', () => {
    const sim = new Simulation({ level, modeId: 'kangaroo-chase', seed: 5, movement: movementFor(rules({ gravity: 'moon', speed: 'faster' })) });
    const bots = Array.from({ length: 6 }, (_, i) => new Bot(`b${i}`, { skill: 0.6, seed: i, arms: true }));
    for (const bot of bots) sim.addPlayer({ id: bot.playerId });
    let tags = 0;
    let falls = 0;
    for (let i = 0; i < 60 * 60; i++) {
      for (const bot of bots) {
        const player = sim.players.get(bot.playerId)!;
        sim.setIntent(bot.playerId, bot.think(player, sim.players.values(), level, TICK_DT), false);
        if (player.position.y < level.killPlaneY) falls++;
      }
      sim.step();
      tags += sim.events.drain().filter((e) => e.type === 'tag').length;
    }
    expect(tags).toBeGreaterThan(1);
    expect(falls).toBe(0);
  });
});
