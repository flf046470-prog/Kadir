import { describe, expect, it } from 'vitest';

import { Bot, bankAwayFrom } from '../ai/bot.js';
import { Buttons, createHandIntent, createIntent } from '../input/intent.js';
import type { InputIntent } from '../input/intent.js';
import { Rand } from '../math/rand.js';
import { vec3 } from '../math/vec3.js';
import type { Vec3 } from '../math/vec3.js';
import type { SimEvent } from '../sim/events.js';
import { Simulation } from '../sim/simulation.js';
import { applySnapshot, snapshotPlayer } from '../sim/snapshot.js';
import { LevelBuilder } from '../world/builder.js';
import { buildJungleWorld } from '../world/jungle.js';
import type { LevelDef } from '../world/level.js';
import type { PlayerState } from './state.js';
import { ARM_EYE_HEIGHT } from './stance.js';
import { respawnPlayer } from './state.js';
import { SPLASH_MAX, STROKE_SHARE } from './swim.js';
import '../modes/index.js';

/** A square tank, 24 m across and 5 m deep, with sheer banks `bank` over a surface at y 0. */
function tank(bank = 0.3): LevelDef {
  const b = new LevelBuilder(new Rand(1));
  b.box(vec3(0, -6, 0), vec3(30, 1, 30), 'smoothStone');
  for (const [x, z, hx, hz] of [[21, 0, 9, 30], [-21, 0, 9, 30], [0, 21, 12, 9], [0, -21, 12, 9]] as const) {
    b.box(vec3(x, -3 + bank / 2, z), vec3(hx, 3 + bank / 2, hz), 'smoothStone');
  }
  b.pools.push({ minX: -12, maxX: 12, minZ: -12, maxZ: 12, surfaceY: 0, bottomY: -5 });
  b.spawn(vec3(20, bank + 0.1, 0), 0, 'tank', 'lobby');
  b.body('football', vec3(3, 1, 3));
  b.body('beachball', vec3(-3, -4, 3));
  return b.build({ id: 'tank', name: 'tank', version: 1, seed: 1, killPlaneY: -40, playRadius: 90, ambientColor: 0, skyColor: 0, fogDensity: 0 });
}

const FLOATING = vec3(0, -1.07, 0);

function swimmer(at: Vec3 = FLOATING, level = tank()): { sim: Simulation; p: PlayerState; run: (i: InputIntent, ticks: number, each?: (k: number) => void) => SimEvent[] } {
  const sim = new Simulation({ level, modeId: 'training', seed: 1 });
  const p = sim.addPlayer({ id: 'a' });
  sim.step();
  respawnPlayer(p, at, sim.tick);
  sim.events.drain();
  const run = (i: InputIntent, ticks: number, each?: (k: number) => void): SimEvent[] => {
    const events: SimEvent[] = [];
    for (let k = 0; k < ticks; k++) {
      each?.(k);
      sim.setIntent('a', i);
      sim.step();
      events.push(...sim.events.drain());
    }
    return events;
  };
  return { sim, p, run };
}

const horizontal = (p: PlayerState): number => Math.hypot(p.velocity.x, p.velocity.z);

describe('floating', () => {
  it('settles a still player with their eyes clear of the water', () => {
    for (const at of [vec3(0, -0.2, 0), vec3(0, -4.9, 0)]) {
      const { p, run } = swimmer(at);
      run(createIntent(), 300);
      expect(p.head.y).toBeGreaterThan(0.15);
      expect(p.head.y).toBeLessThan(0.4);
      expect(Math.abs(p.velocity.y)).toBeLessThan(0.02);
      expect(p.swimming).toBe(true);
    }
  });

  it('floats a headset player by their real head height', () => {
    const { p, run } = swimmer();
    const i = vrIntent();
    i.headHeight = 1.75;
    run(i, 300);
    expect(p.head.y).toBeGreaterThan(0.15);
    expect(p.head.y).toBeLessThan(0.4);
  });

  it('floats a player at the height everybody is given, instead of drowning them in the shallows', () => {
    const { p, run } = swimmer();
    const i = vrIntent();
    i.headHeight = ARM_EYE_HEIGHT;
    run(i, 300);
    expect(p.swimming).toBe(true);
    expect(p.head.y).toBeGreaterThan(0.15);
    expect(p.head.y).toBeLessThan(0.4);
    expect(Math.abs(p.velocity.y)).toBeLessThan(0.02);
  });

  it('lands a long fall softly, with a splash and no stagger', () => {
    const { p, run } = swimmer(vec3(0, 14, 0));
    let staggered = 0;
    let fastest = 0;
    const events = run(createIntent(), 240, () => {
      staggered = Math.max(staggered, p.staggerTimer);
      fastest = Math.min(fastest, p.velocity.y);
    });
    expect(fastest).toBeLessThan(-p.config.staggerLandingSpeed); // hard enough to have hurt on land
    expect(staggered).toBe(0);
    const lands = events.filter((e) => e.type === 'land');
    expect(lands).toHaveLength(1);
    expect(lands[0]).toMatchObject({ material: 'water', magnitude: SPLASH_MAX });
    // The body is let down gently; the splash is as big as the fall.
    expect(Number(lands[0]?.data)).toBeGreaterThan(SPLASH_MAX);
    expect(lands[0]!.position.y).toBe(0);
  });
});

describe('the stick in water', () => {
  it('swims slower than it runs, whichever way it is pushed, and without a hop to gain', () => {
    const { p, run } = swimmer(vec3(0, -1.07, -9));
    const i = createIntent();
    let top = 0;
    i.moveZ = 1;
    i.moveX = 1;
    run(i, 180, (k) => {
      // Everything that ever bought speed on land: sprint, a mashed hop, a weaving view.
      i.buttons = Buttons.Sprint | (k % 6 < 3 ? Buttons.Jump : 0);
      i.lookYaw = Math.PI / 4 + Math.sin(k / 8) * 0.8;
      top = Math.max(top, horizontal(p));
    });
    expect(top).toBeGreaterThan(p.config.maxSpeed * 0.4);
    expect(top).toBeLessThanOrEqual(p.config.maxSpeed * 0.5 + 1e-6);
  });

  it('takes the speed off a run into the water', () => {
    const { p, run } = swimmer();
    p.velocity.x = 14;
    const i = createIntent();
    i.lookYaw = Math.PI / 2;
    i.moveZ = 1;
    run(i, 45);
    expect(horizontal(p)).toBeLessThan(p.config.maxSpeed * 0.55);
  });

  it('dives on crouch, rises on jump, and steers by the look only under water', () => {
    const { p, run } = swimmer();
    const i = createIntent();
    i.moveZ = 1;
    i.lookPitch = -1;
    run(i, 40);
    expect(p.head.y).toBeGreaterThan(0); // at the surface, looking down is only looking
    expect(horizontal(p)).toBeCloseTo(p.config.maxSpeed * 0.5, 2);
    i.buttons = Buttons.Crouch;
    run(i, 30);
    expect(p.head.y).toBeLessThan(-0.5);
    i.buttons = 0;
    const before = p.position.y;
    run(i, 20);
    expect(p.position.y).toBeLessThan(before - 0.3);
    i.moveZ = 0;
    i.lookPitch = 0;
    i.buttons = Buttons.Jump;
    const low = p.position.y;
    run(i, 45);
    expect(p.position.y).toBeGreaterThan(low + 0.7);
  });

  it('brings somebody swimming level under water back up', () => {
    const { p, run } = swimmer(vec3(0, -4.5, -11));
    const i = createIntent();
    i.moveZ = 1;
    run(i, 270);
    expect(p.head.y).toBeGreaterThan(0);
  });

  it.each([0.1, 0.5])('hops out over a sheer bank %s m high, with jump held or tapped', (bank) => {
    for (const held of [true, false]) {
      const { p, run } = swimmer(vec3(0, -1.07, 9), tank(bank));
      const i = createIntent();
      i.moveZ = 1;
      run(i, 240, (k) => {
        i.buttons = held || k % 20 < 3 ? Buttons.Jump : 0;
        if (p.position.z > 12.4 && p.grounded) Object.assign(i, { buttons: 0, moveZ: 0 });
      });
      expect(p.position.z, `held ${held}`).toBeGreaterThan(12.4);
      expect(p.position.y).toBeGreaterThan(bank - 0.05);
    }
  });

  it('does not hop out of open water', () => {
    const { p, run } = swimmer();
    const i = createIntent();
    let top = -9;
    run(i, 120, (k) => {
      i.buttons = k % 20 < 10 ? Buttons.Jump : 0;
      top = Math.max(top, p.position.y);
    });
    expect(top).toBeLessThan(-0.8);
  });

  it('only floats a frozen player', () => {
    const { p, run } = swimmer(vec3(0, -3, 0));
    const i = vrIntent();
    i.moveZ = 1;
    paddle(i, 0, 6, 1.5);
    run(i, 90, (k) => {
      p.gadgets.frozen = 1;
      paddle(i, k, 6, 1.5);
    });
    expect(Math.hypot(p.position.x, p.position.z)).toBeLessThan(1e-6);
    expect(p.position.y).toBeGreaterThan(-2.5);
  });
});

function vrIntent(): InputIntent {
  const i = createIntent();
  i.headHeight = 1.6;
  i.hands = [createHandIntent(), createHandIntent()];
  for (const [side, hand] of i.hands.entries()) {
    hand.tracked = true;
    hand.pos = vec3(side === 0 ? -0.3 : 0.3, 0.9, 0.3);
  }
  return i;
}

const REACH = 0.6;
/** Both hands `z` from 0.6 m in front to the hips at `power` m/s, and back at `recover`, at tick `k`. */
function paddle(i: InputIntent, k: number, power: number, recover: number, grip = 0): void {
  const pull = REACH / power;
  const t = (k / 60) % (pull + REACH / recover);
  const z = t < pull ? REACH - t * power : (t - pull) * recover;
  for (const hand of i.hands!) {
    hand.pos.z = z;
    hand.grip = grip;
  }
}

function paddled(power: number, recover: number, options: { grip?: number; y?: number; seconds?: number } = {}): { distance: number; top: number } {
  const { p, run } = swimmer(vec3(0, -1.35, -11));
  const i = vrIntent();
  let top = 0;
  for (const hand of i.hands!) hand.pos.y = options.y ?? 0.9;
  run(i, (options.seconds ?? 3) * 60, (k) => {
    paddle(i, k, power, recover, options.grip ?? 0);
    top = Math.max(top, horizontal(p));
  });
  return { distance: p.position.z + 11, top };
}

describe('arm strokes', () => {
  it('swims on a hard pull and a slow recovery', () => {
    expect(paddled(4, 1.5).distance).toBeGreaterThan(5);
    // Harder is faster, until it is the arms' own recovery that costs it back.
    expect(paddled(4, 1.5).distance).toBeGreaterThan(paddled(2, 1).distance);
  });

  it('goes nowhere when the way back is as hard as the pull', () => {
    // Whatever the first pull gave, and nothing after it.
    expect(paddled(4, 4, { seconds: 6 }).distance).toBeLessThan(paddled(4, 1.5).distance / 3);
  });

  it('needs an open hand, in the water', () => {
    expect(Math.abs(paddled(4, 1.5, { grip: 1 }).distance)).toBeLessThan(0.05);
    expect(Math.abs(paddled(4, 1.5, { y: 1.9 }).distance)).toBeLessThan(0.05);
  });

  it('never beats a run, at the fastest a hand is let to move', () => {
    const { p } = swimmer();
    for (const [power, recover] of [[11.9, 1], [11.9, 3], [8, 2]] as const) {
      const { top } = paddled(power, recover);
      expect(top).toBeLessThanOrEqual(p.config.maxSpeed * STROKE_SHARE + 1e-6);
    }
  });

  it('gets nothing from a pose that jumps, or a view that snaps round', () => {
    const { p, run } = swimmer();
    const i = vrIntent();
    run(i, 60);
    let top = 0;
    run(i, 60, (k) => {
      for (const hand of i.hands!) hand.pos.z = k % 2 ? 0.6 : -0.2; // 48 m/s
      top = Math.max(top, horizontal(p));
    });
    run(i, 60, (k) => {
      for (const hand of i.hands!) hand.pos.z = 0.6;
      i.lookYaw = Math.floor(k / 10) * 0.52;
      if (k > 0) top = Math.max(top, horizontal(p));
    });
    // A controller that comes and goes: each time a fresh pose, half a metre from the placed hand.
    run(i, 60, (k) => {
      for (const hand of i.hands!) hand.tracked = k % 2 === 0;
      top = Math.max(top, horizontal(p));
    });
    expect(top).toBeLessThan(0.05);
  });
});

describe('water and everything else', () => {
  it('floats loose balls, and lets them sleep there', () => {
    const { sim, run } = swimmer(vec3(-8, -1.07, -8));
    run(createIntent(), 900);
    for (const body of sim.bodies.bodies) {
      const r = body.kind === 'football' ? 0.11 : 0.3;
      expect(body.position.y, body.kind).toBeGreaterThan(-r);
      expect(body.position.y, body.kind).toBeLessThan(r);
      expect(body.sleeping, body.kind).toBe(true);
    }
  });

  it('is the same water for a client rewound to a snapshot, with nothing about it on the wire', () => {
    const server = swimmer(vec3(0, -3, -6));
    const client = swimmer(vec3(8, 3, 8)); // somewhere dry
    const i = createIntent();
    i.moveZ = 1;
    i.lookPitch = 0.4;
    server.run(i, 30);
    // Down to what the wire carries.
    applySnapshot(client.p, JSON.parse(JSON.stringify(snapshotPlayer(server.p))));
    server.run(i, 90);
    client.run(i, 90);
    expect(server.p.swimming).toBe(true);
    for (const axis of ['x', 'y', 'z'] as const) expect(client.p.position[axis]).toBeCloseTo(server.p.position[axis], 6);
  });

  it('sends a bot with nobody to catch to the bank its chaser is furthest behind on', () => {
    const { p } = swimmer(vec3(4, -1.07, 0));
    const level = tank();
    expect(bankAwayFrom(p, level, null)).toBeCloseTo(Math.PI / 2, 6); // +x is nearest
    expect(bankAwayFrom(p, level, vec3(13, 0, 0))).toBeCloseTo(-Math.PI / 2, 6); // and is where they stand
    p.position.x = 20;
    expect(bankAwayFrom(p, level, null)).toBeNull();
  });

  it('gets a bot out by the bank it chose, however its chaser moves round the pool', () => {
    const level = buildJungleWorld();
    const pool = level.pools![0]!;
    const cx = (pool.minX + pool.maxX) / 2;
    const cz = (pool.minZ + pool.maxZ) / 2;
    for (let seed = 1; seed <= 6; seed++) {
      const { sim, p } = swimmer(vec3(cx, -1.07, cz), level);
      const chaser = sim.addPlayer({ id: 'chaser' });
      const bot = new Bot('a', { skill: 0.7, seed });
      let ticks = 0;
      for (; ticks < 1200; ticks++) {
        p.role = 'runner';
        chaser.role = 'chaser';
        // First on one bank, then on the other, faster than the pool can be crossed.
        const side = Math.floor(ticks / 60 + seed / 3) % 2 === 0 ? 1 : -1;
        chaser.position = vec3(cx + side * 13, 0, cz);
        sim.setIntent('a', bot.think(p, sim.players.values(), level, 1 / 60, null));
        sim.step();
        if (ticks > 30 && !p.swimming) break;
      }
      expect(ticks / 60, `seed ${seed}`).toBeLessThan(10);
    }
  });
});
