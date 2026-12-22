import { describe, expect, it } from 'vitest';
import { Simulation, applySnapshot, buildLevel, createIntent, createPlayerState, snapshotPlayer, vec3 } from '@kc/core';
import type { PlayerState } from '@kc/core';
import { ADULT, PEOPLE, runningArms, standing } from '@kc/core/player/person.fixture.js';

import { encodeIntent } from './intent-codec.js';
import { InputQueue, MAX_WAIT } from './input-queue.js';
import { ride, seconds } from './prediction.fixture.js';
import type { Ride } from './prediction.fixture.js';

const spawn = buildLevel('jungle-world').spawns.find((s) => s.tag === 'lobby')!.position;

/** Running on the arms from the jungle's lobby, with anything about it changed. */
function running(options: Partial<Ride> = {}, speed = 5): number[] {
  return ride({
    level: 'jungle-world',
    start: (p) => Object.assign(p.position, vec3(spawn.x, spawn.y + 0.05, spawn.z)),
    input: (t) => {
      const intent = standing(ADULT);
      intent.lookYaw = 0.6 + 0.4 * Math.sin(t / 40);
      runningArms(intent, ADULT, { speed }, seconds(t));
      intent.walkX = Math.sin(t / 25);
      return intent;
    },
    ticks: 300,
    ...options,
  });
}

/** Uneven the way a wireless network is: mostly a few ticks, now and then a tenth of a second. */
const uneven = (t: number): number => 3 + ((t * 7) % 3) + (t % 53 === 0 ? 7 : 0);

describe('a client running on its arms', () => {
  it('is where the server says, for anybody, at any distance from it', () => {
    for (const who of PEOPLE) {
      for (const lag of [0, 3, 9]) {
        const errors = ride({
          level: 'jungle-world',
          start: (p) => Object.assign(p.position, vec3(spawn.x, spawn.y + 0.05, spawn.z)),
          input: (t) => {
            const intent = standing(who);
            runningArms(intent, who, { speed: 5 }, seconds(t));
            return intent;
          },
          ticks: 240,
          delay: () => lag,
        });
        expect(errors.at(-1), `${who.name}, ${lag} ticks each way`).toBe(0);
      }
    }
  });

  it('is not corrected for an uneven connection', () => {
    expect(running({ delay: uneven }).at(-1)).toBe(0);
  });

  it('is put right once when something it could not know happens, and is right again after', () => {
    // Punched sideways once a second.
    const errors = running({
      ticks: 360,
      meddle: (p, t) => {
        if (t % 60 === 0) p.velocity.x += 5;
      },
    });
    const moved = errors.filter((e) => e > 0);
    expect(moved.length).toBeGreaterThan(2);
    // One correction a punch, or two if it lands between a hold and its release.
    expect(moved.length).toBeLessThanOrEqual(10);
    expect(errors.at(-1)).toBeLessThan(1);
  });
});

describe('the inputs of one client', () => {
  const frame = (tick: number): Uint8Array => encodeIntent({ ...createIntent(), tick });
  /** Play `ticks` of a queue, pushing what `sent` says arrives on each. Returns the inputs used, in order. */
  function play(ticks: number, sent: (t: number) => number[]): { used: number[]; perTick: number[]; repeated: number; queue: InputQueue } {
    const queue = new InputQueue();
    const used: number[] = [];
    const perTick: number[] = [];
    let repeated = 0;
    for (let t = 1; t <= ticks; t++) {
      for (const n of sent(t)) queue.push(frame(n));
      const taken = queue.take([]);
      if (taken === null) repeated++;
      else used.push(...taken.map((i) => i.tick));
      perTick.push(taken?.length ?? 1);
    }
    return { used, perTick, repeated, queue };
  }
  const range = (n: number, from = 1): number[] => Array.from({ length: n }, (_, i) => from + i);

  it('are used once each, in order, one a tick', () => {
    const { used, perTick, queue } = play(60, (t) => [t]);
    expect(used).toEqual(range(60));
    expect(Math.max(...perTick)).toBe(1);
    expect(queue.ack).toBe(60);
  });

  it('wait for a late one, and make up the time', () => {
    // Nothing for ten ticks, then all of it.
    const { used, repeated } = play(120, (t) => (t >= 50 && t < 60 ? [] : t === 60 ? range(11, 50) : [t]));
    expect(repeated).toBe(0);
    expect(used).toEqual(range(used.length));
    expect(used.length).toBeGreaterThan(116);
  });

  it('do not hold a player still for longer than a quarter of a second', () => {
    const { repeated, used } = play(200, (t) => (t >= 50 && t < 150 ? [] : t === 150 ? range(101, 50) : [t]));
    expect(repeated).toBeGreaterThanOrEqual(100 - MAX_WAIT - 2);
    // And what came after that was thrown away, not played at three times the speed.
    expect(used.length).toBeLessThan(200 - repeated + MAX_WAIT);
    expect(used.at(-1)).toBeGreaterThan(195);
  });

  it('buy no speed by being sent faster', () => {
    const { used } = play(600, (t) => [2 * t - 1, 2 * t]);
    expect(used.length).toBeLessThan(600 * 1.02);
  });

  it('move a player on the server once each, and not at all on a tick without one', () => {
    const level = buildLevel('jungle-world');
    const sim = new Simulation({ level, modeId: 'training', seed: 1 });
    const player = sim.addPlayer({ id: 'p' });
    sim.stepMany(60);
    const walk = { ...createIntent(), moveZ: 1 };
    const moved = (n: number): number => {
      const { x, z } = player.position;
      sim.queueIntents('p', Array.from({ length: n }, () => walk));
      sim.step();
      return Math.hypot(player.position.x - x, player.position.z - z);
    };
    for (let i = 0; i < 40; i++) moved(1);
    const one = moved(1);
    expect(one).toBeGreaterThan(0.08);
    expect(moved(0)).toBe(0);
    expect(moved(3)).toBeCloseTo(3 * one, 2);
  });
});

describe('a step taken in the room', () => {
  const at = (p: PlayerState): PlayerState['position'] => ({ ...p.position });
  function walker(z: number) {
    const sim = new Simulation({ level: buildLevel('jungle-world'), modeId: 'training', seed: 1 });
    const p = sim.addPlayer({ id: 'p' });
    Object.assign(p.position, vec3(spawn.x, spawn.y + 0.05, spawn.z));
    const intent = standing(ADULT);
    sim.setIntent('p', intent);
    sim.stepMany(40);
    intent.walkZ = z;
    return { sim, p, intent };
  }

  it('takes the body along, no faster than anybody walks', () => {
    for (const [asked, goes] of [[1.5, 1.5], [40, 3]] as const) {
      const { sim, p, intent } = walker(asked);
      const from = at(p);
      sim.setIntent('p', intent);
      sim.stepMany(60);
      expect(p.position.z - from.z).toBeGreaterThan(goes * 0.95);
      expect(p.position.z - from.z).toBeLessThan(goes * 1.05);
      // It is not running: the body has none of it when the feet stop.
      expect(Math.hypot(p.velocity.x, p.velocity.z)).toBeLessThan(0.05);
    }
  });

  it('is not a pull on a hand that stays where it was', () => {
    const { sim, p, intent } = walker(0);
    const hand = intent.hands![1]!;
    for (hand.pos.y = 0.1; hand.pos.y > 0; hand.pos.y -= 0.03) {
      sim.setIntent('p', intent);
      sim.step();
    }
    sim.stepMany(10);
    expect(p.hands[1].anchored).toBe(true);
    const from = at(p);
    const held = { ...p.hands[1].world };
    intent.walkZ = 1.5;
    for (let i = 0; i < 12; i++) {
      hand.pos.z -= 1.5 / 60; // still, in the room
      sim.setIntent('p', intent);
      sim.step();
    }
    expect(p.position.z - from.z).toBeCloseTo(0.3, 2);
    expect(Math.abs(p.hands[1].world.z - held.z)).toBeLessThan(0.03);
    // Lifted, it has thrown nobody anywhere.
    intent.walkZ = 0;
    hand.pos.y += 0.1;
    sim.setIntent('p', intent);
    sim.step();
    expect(Math.hypot(p.velocity.x, p.velocity.z)).toBeLessThan(0.1);
  });
});

describe('a rewound client', () => {
  it('is slowed by a snare as hard as the server slows them', () => {
    const player = createPlayerState({ id: 'a' });
    Object.assign(player.gadgets, { snared: 2, snareSlow: 0.5 });
    const client = createPlayerState({ id: 'a' });
    applySnapshot(client, snapshotPlayer(player));
    expect(client.gadgets.snareSlow).toBe(0.5);
  });
});
