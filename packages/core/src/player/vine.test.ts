import { describe, expect, it } from 'vitest';
import { applySnapshot, snapshotPlayer } from '../sim/snapshot.js';
import { SimEventQueue } from '../sim/events.js';
import { Buttons, createHandIntent, createIntent, sanitizeIntent } from '../input/intent.js';
import type { InputIntent } from '../input/intent.js';
import type { Vec3 } from '../math/vec3.js';
import { v3distance, v3length, vec3 } from '../math/vec3.js';
import { PhysicsWorld } from '../physics/world.js';
import { DEFAULT_SURFACE } from '../physics/types.js';
import type { Collider } from '../physics/types.js';
import type { LevelDef, VineDef } from '../world/level.js';
import { BodySystem } from '../bodies/index.js';
import { DEFAULT_MOVEMENT } from './config.js';
import { stepPlayer } from './locomotion.js';
import type { LocomotionContext } from './locomotion.js';
import { createPlayerState, respawnPlayer } from './state.js';
import type { PlayerState } from './state.js';
import { VINE_HOLD_HEIGHT, VINE_REACH, onVine, vineHolding } from './vine.js';

const DT = 1 / 60;
const G = DEFAULT_MOVEMENT.gravity;
const GRAB = Buttons.GrabLeft | Buttons.GrabRight;
/** A six-metre rope whose end hangs four metres over the floor. */
const VINE: VineDef = { id: 'v', anchor: vec3(0, 10, 0), length: 6 };

const box = (id: number, center: Vec3, half: Vec3): Collider => ({ kind: 'box', id, center, half, yaw: 0, surface: { ...DEFAULT_SURFACE } });

function setUp(extra: Collider[] = [], vines: VineDef[] = [VINE]): { ctx: LocomotionContext; player: PlayerState } {
  const world = new PhysicsWorld([box(0, vec3(0, -2, 0), vec3(60, 2, 60)), ...extra]);
  const ctx = { world, events: new SimEventQueue(), tick: 0, killPlaneY: -40, vines };
  return { ctx, player: createPlayerState({ id: 'p', position: vec3(0, 0, 0) }) };
}

/** Feet of a button player whose hands are `rope` metres down the vine, `angle` out along +z. */
function hung(angle: number, rope: number): Vec3 {
  return vec3(0, VINE.anchor.y - Math.cos(angle) * rope - VINE_HOLD_HEIGHT, Math.sin(angle) * rope);
}

function step(player: PlayerState, ctx: LocomotionContext, intent: InputIntent, ticks = 1): void {
  for (let i = 0; i < ticks; i++) {
    ctx.tick++;
    stepPlayer(player, intent, ctx, DT);
  }
}

/** Take hold at the bottom of the rope, then be moved out to `angle` and left to swing. */
function swingFrom(angle: number, rope: number): { ctx: LocomotionContext; player: PlayerState; intent: InputIntent } {
  const { ctx, player } = setUp();
  const intent = createIntent();
  intent.buttons = GRAB;
  Object.assign(player.position, hung(0, rope));
  step(player, ctx, intent);
  expect(onVine(player)).toBe(true);
  Object.assign(player.position, hung(angle, rope));
  Object.assign(player.velocity, vec3());
  return { ctx, player, intent };
}

const energy = (p: PlayerState): number => 0.5 * v3length(p.velocity) ** 2 + G * p.position.y;
const ropeOf = (p: PlayerState): number =>
  v3distance(vec3(p.position.x, p.position.y + VINE_HOLD_HEIGHT, p.position.z), VINE.anchor);

describe('a vine is a pendulum', () => {
  it('keeps its holder on their length of rope, and swings at the pace a rope that long does', () => {
    const { ctx, player, intent } = swingFrom(0.5, 5);
    const crossings: number[] = [];
    let z = player.position.z;
    for (let t = 0; t < 600; t++) {
      step(player, ctx, intent);
      expect(Math.abs(ropeOf(player) - 5)).toBeLessThan(1e-6);
      if (z > 0 !== player.position.z > 0) crossings.push(t);
      z = player.position.z;
    }
    const period = ((crossings.at(-1)! - crossings[0]!) / (crossings.length - 1)) * 2 * DT;
    // A real pendulum's period at half a radian: 1.6 % over the small-angle one.
    expect(period / (2 * Math.PI * Math.sqrt(5 / G) * 1.016)).toBeCloseTo(1, 1);
  });

  it('never gains energy by itself, at any height or length', () => {
    for (const [angle, rope] of [[0.4, 5.5], [0.9, 5], [1.5, 4], [1.4, 1.2]] as const) {
      const { ctx, player, intent } = swingFrom(angle, rope);
      const bottom = G * (VINE.anchor.y - rope - VINE_HOLD_HEIGHT);
      const start = energy(player) - bottom;
      let most = 0;
      for (let t = 0; t < 1800; t++) {
        step(player, ctx, intent);
        // The speed is the tick's mean and the height its end, so within one swing the sum
        // wobbles by a tick's fall either way; a gain would add up over the thirty seconds.
        most = Math.max(most, energy(player) - bottom - v3length(player.velocity) * G * DT);
      }
      expect(most, `${angle} rad on ${rope} m`).toBeLessThanOrEqual(start * 1.0001);
      expect(onVine(player)).toBe(true);
    }
  });

  it('goes on swinging: ten seconds later there is most of it left', () => {
    const { ctx, player, intent } = swingFrom(0.7, 5);
    step(player, ctx, intent, 600);
    let far = 0;
    for (let t = 0; t < 120; t++) {
      step(player, ctx, intent);
      far = Math.max(far, Math.asin(Math.abs(player.position.z) / 5));
    }
    expect(far).toBeGreaterThan(0.4);
    expect(far).toBeLessThan(0.7);
  });

  it('lets go with the speed it had', () => {
    const { ctx, player, intent } = swingFrom(-0.8, 5);
    for (let t = 0; t < 120 && player.position.z < 1; t++) step(player, ctx, intent);
    const before = { ...player.velocity };
    expect(before.z).toBeGreaterThan(5);
    intent.buttons = 0;
    step(player, ctx, intent);
    expect(onVine(player)).toBe(false);
    expect(player.climbing).toBe(false);
    expect(player.velocity.z).toBeCloseTo(before.z, 6);
    expect(player.velocity.y).toBeCloseTo(before.y - G * DT, 6);
    expect(ctx.events.drain().filter((e) => e.type === 'release').map((e) => e.data)).toEqual(['vine']);
  });

  it('is stopped by a wall in the way', () => {
    // Half a metre thick, and met at the bottom of a full-height swing.
    const { ctx, player, intent } = swingFrom(-1.4, 5);
    ctx.world = new PhysicsWorld([box(1, vec3(0, 5, 1), vec3(6, 5, 0.25))]);
    let fastest = 0;
    let furthest = -Infinity;
    for (let t = 0; t < 600; t++) {
      step(player, ctx, intent);
      fastest = Math.max(fastest, v3length(player.velocity));
      furthest = Math.max(furthest, player.position.z);
    }
    expect(fastest).toBeGreaterThan(8);
    expect(furthest).toBeLessThanOrEqual(0.75 - player.config.radius + 0.03);
  });
});

describe('a vine from a grab button', () => {
  it('is taken within reach of it and nowhere else', () => {
    for (const [z, y, takes] of [
      [VINE_REACH - 0.05, 5, true],
      [VINE_REACH + 0.05, 5, false],
      [0, VINE.anchor.y - VINE.length - VINE_HOLD_HEIGHT - 0.05, false], // under its end
      [0, VINE.anchor.y - VINE_HOLD_HEIGHT - 0.2, false], // in the knot
    ] as const) {
      const { ctx, player } = setUp();
      Object.assign(player.position, vec3(0, y, z));
      const intent = createIntent();
      step(player, ctx, intent);
      expect(onVine(player)).toBe(false);
      Object.assign(player.position, vec3(0, y, z));
      intent.buttons = GRAB;
      step(player, ctx, intent);
      expect(onVine(player), `z ${z} y ${y}`).toBe(takes);
    }
  });

  it('is worked up by the stick, to fifty degrees and no further', () => {
    const { ctx, player, intent } = swingFrom(0, 5);
    intent.moveZ = 1;
    const widest = (ticks: number): number => {
      let most = 0;
      for (let t = 0; t < ticks; t++) {
        step(player, ctx, intent);
        most = Math.max(most, (Math.asin(Math.min(1, Math.abs(player.position.z) / 5)) * 180) / Math.PI);
      }
      return most;
    };
    expect(widest(120)).toBeLessThan(35); // two seconds is not enough: it is worked up, not switched on
    const full = widest(1800);
    expect(full).toBeGreaterThan(42);
    expect(full).toBeLessThan(51);
  });

  it('is left with a hop on a press of jump, and a held grab does not take it straight back', () => {
    const { ctx, player, intent } = swingFrom(0, 5);
    step(player, ctx, intent, 5);
    ctx.events.drain();
    intent.buttons = GRAB | Buttons.Jump;
    step(player, ctx, intent);
    expect(onVine(player)).toBe(false);
    expect(player.climbing).toBe(false);
    expect(player.velocity.y).toBeGreaterThan(5);
    step(player, ctx, intent, 10);
    expect(onVine(player)).toBe(false);
    expect(ctx.events.drain().filter((e) => e.type === 'climbLaunch' || e.type === 'grab').map((e) => e.type)).toEqual(['climbLaunch']);
  });

  it('catches a fall at no more than the speed of a hand', () => {
    const { ctx, player } = setUp();
    Object.assign(player.position, hung(0.1, 3));
    Object.assign(player.velocity, vec3(20, -10, 10));
    const intent = createIntent();
    intent.buttons = GRAB;
    step(player, ctx, intent);
    expect(onVine(player)).toBe(true);
    expect(v3length(player.velocity)).toBeLessThanOrEqual(player.config.maxHandSpeed + 1e-9);
  });

  it('comes after a wall in reach, and is dropped by a freeze and by a respawn', () => {
    const wall = setUp([box(1, vec3(0, 5, 1.5), vec3(3, 5, 0.5))]);
    Object.assign(wall.player.position, vec3(0, 5, 0));
    const intent = createIntent();
    intent.buttons = GRAB;
    step(wall.player, wall.ctx, intent);
    expect(wall.player.climbing).toBe(true);
    expect(onVine(wall.player)).toBe(false);

    const frozen = swingFrom(0.3, 5);
    frozen.player.gadgets.frozen = 1;
    step(frozen.player, frozen.ctx, frozen.intent);
    expect(onVine(frozen.player)).toBe(false);

    const gone = swingFrom(0.3, 5);
    respawnPlayer(gone.player, vec3(0, 3, 0), 0);
    expect(onVine(gone.player)).toBe(false);
  });
});

describe('a vine in a tracked hand', () => {
  /** A headset player hanging by the right hand held over the shoulder, five metres down the rope. */
  function hanging(): { ctx: LocomotionContext; player: PlayerState; intent: InputIntent; hand: Vec3 } {
    const { ctx, player } = setUp();
    const intent = createIntent();
    intent.hands = [createHandIntent(), createHandIntent()];
    intent.headHeight = 1.6;
    const right = intent.hands[1];
    right.tracked = true;
    right.pos = vec3(0.2, 1.8, 0.3);
    // Right of the body is -x at yaw 0, so this puts the hand on the rope.
    Object.assign(player.position, vec3(0.2, 10 - 5 - 1.8, -0.3));
    step(player, ctx, intent);
    Object.assign(player.position, vec3(0.2, 10 - 5 - 1.8, -0.3));
    Object.assign(player.velocity, vec3());
    right.grip = 1;
    step(player, ctx, intent);
    expect(onVine(player)).toBe(true);
    return { ctx, player, intent, hand: right.pos };
  }

  it('is taken only by a closed hand within a hand’s reach of the rope', () => {
    for (const [off, grip, takes] of [[0.2, 1, true], [0.4, 1, false], [0.2, 0.3, false]] as const) {
      const { ctx, player } = setUp();
      Object.assign(player.position, vec3(off, 4, 0));
      const intent = createIntent();
      intent.hands = [createHandIntent(), createHandIntent()];
      intent.hands[0] = { tracked: true, pos: vec3(0, 1.6, 0), grip };
      const at = { ...player.position };
      step(player, ctx, intent);
      expect(onVine(player), `${off} m, grip ${grip}`).toBe(takes);
      // Taking hold yanks nobody: the rope comes to the hand.
      expect(v3distance(at, player.position)).toBeLessThan(0.02);
    }
  });

  it('lifts the body by as much as the hand pulls down', () => {
    const { ctx, player, intent, hand } = hanging();
    const y = player.position.y;
    for (let t = 0; t < 30; t++) {
      hand.y -= 0.6 / 30;
      step(player, ctx, intent);
    }
    expect(player.position.y - y).toBeCloseTo(0.6, 1);
    // Let go at the top of the haul and keep it.
    const v = player.velocity.y;
    expect(v).toBeGreaterThan(1);
    intent.hands![1].grip = 0;
    step(player, ctx, intent);
    // Falling at the gravity of a player on their arms, not the hop's.
    expect(player.velocity.y).toBeCloseTo(v - DEFAULT_MOVEMENT.armGravity * DT, 6);
  });

  it('never makes a throw out of a pose jump or a snap turn', () => {
    for (const jump of ['pose', 'turn'] as const) {
      const { ctx, player, intent, hand } = hanging();
      step(player, ctx, intent, 5);
      if (jump === 'pose') hand.y -= 0.6;
      else intent.lookYaw = Math.PI / 6;
      let fastest = 0;
      for (let t = 0; t < 3; t++) {
        step(player, ctx, intent);
        fastest = Math.max(fastest, v3length(player.velocity));
      }
      // Three ticks of falling is 1.2 m/s; the jump itself, read as a pull, was 12.
      expect(fastest, jump).toBeLessThan(1.5);
    }
  });

  it('swings on at the same speed through a snap turn, holding on', () => {
    const speeds = [0, Math.PI / 6].map((turn) => {
      const { ctx, player, intent } = hanging();
      Object.assign(player.position, vec3(0.2, 10 - 5 * Math.cos(1) - 1.8, -0.3 - 5 * Math.sin(1)));
      step(player, ctx, intent, 12);
      intent.lookYaw = turn;
      step(player, ctx, intent);
      expect(onVine(player)).toBe(true);
      return v3length(player.velocity);
    });
    // The turn carries the hand 19 cm; read as a haul on the rope it was metres a second.
    expect(Math.abs(speeds[1]! - speeds[0]!)).toBeLessThan(0.3);
  });

  it('keeps hold through a pose jump only if the hand landed on the rope', () => {
    for (const [dx, dy, keeps] of [[0, -0.6, true], [0.6, 0, false]] as const) {
      const { ctx, player, intent, hand } = hanging();
      hand.x += dx;
      hand.y += dy;
      step(player, ctx, intent);
      expect(onVine(player), `${dx}, ${dy}`).toBe(keeps);
    }
  });

  it('gives an arm sawing at the rope no more than a hand’s speed', () => {
    const { ctx, player, intent, hand } = hanging();
    let fastest = 0;
    for (let t = 0; t < 900; t++) {
      // Just under a pose jump, in step with the swing: the most a modified client can claim.
      hand.y = 1.2 + 0.9 * Math.sin(t * 0.2);
      hand.z = 0.3 + 0.5 * Math.sin(t * 0.035);
      sanitizeIntent(intent);
      step(player, ctx, intent);
      // What carries the body, before gravity's next tick on it.
      if (onVine(player)) fastest = Math.max(fastest, v3length(player.velocity));
    }
    expect(fastest).toBeGreaterThan(3);
    expect(fastest).toBeLessThanOrEqual(player.config.maxHandSpeed + 1e-9);
  });

  it('gives way to a hand on something that does not swing', () => {
    const { ctx, player, intent, hand } = hanging();
    const at = { ...player.position };
    // The other hand is laid on a wall put beside it.
    ctx.world = new PhysicsWorld([box(1, vec3(at.x + 1, at.y + 1, at.z), vec3(0.4, 3, 3))]);
    intent.hands![0] = { tracked: true, pos: vec3(-0.5, 1.2, 0), grip: 0 };
    step(player, ctx, intent, 2);
    intent.hands![0]!.pos.x = -0.62;
    step(player, ctx, intent, 30);
    expect(player.hands[0].anchored).toBe(true);
    expect(player.hands[0].vine).toBe(-1);
    expect(player.hands[1].vine).toBe(0);
    expect(player.climbing).toBe(false);
    expect(v3distance(at, player.position)).toBeLessThan(0.15);
    // And hauling on the rope from there moves the rope, not the body the wall is holding.
    const held = { ...player.position };
    for (let t = 0; t < 20; t++) {
      hand.y -= 0.02;
      step(player, ctx, intent);
    }
    expect(v3distance(held, player.position)).toBeLessThan(0.01);
  });
});

describe('a vine beside a ball', () => {
  it('has both hands of a button player, so a ball in reach is not picked up as well', () => {
    const { ctx, player, intent } = swingFrom(0.2, 5);
    const balls = new BodySystem({ bodies: [{ kind: 'football', position: { ...player.hands[1].world } }] } as LevelDef, ctx.world);
    balls.step([player], DT, 1, ctx.events, -40);
    expect(balls.bodies[0]!.holder).toBeNull();
    // The same press without the vine takes it.
    intent.buttons = 0;
    step(player, ctx, intent);
    balls.step([player], DT, 2, ctx.events, -40);
    player.hands[1].gripHeld = true;
    balls.place(balls.bodies[0]!, player.hands[1].world);
    balls.step([player], DT, 3, ctx.events, -40);
    expect(balls.bodies[0]!.holder).toBe('p');
  });
});

describe('a client rewound mid-swing', () => {
  it('knows it is on a vine, and which, from a snapshot alone', () => {
    const { ctx, player, intent } = swingFrom(-0.7, 5);
    step(player, ctx, intent, 25);
    const other = { ...ctx, events: new SimEventQueue(), vines: [{ id: 'far', anchor: vec3(9, 10, 0), length: 6 }, VINE] };
    const client = createPlayerState({ id: 'p' });
    applySnapshot(client, snapshotPlayer(player));
    for (let t = 0; t < 120; t++) {
      step(player, ctx, intent);
      step(client, other, intent);
    }
    expect(client.hands[0].vine).toBe(1);
    expect(v3distance(client.position, player.position)).toBeLessThan(1e-6);
  });

  it('does not take a wall climber for one on a vine', () => {
    const { ctx, player } = setUp([box(1, vec3(0, 5, 1.5), vec3(3, 5, 0.5))]);
    Object.assign(player.position, vec3(0, 5, 0));
    const intent = createIntent();
    intent.buttons = GRAB;
    step(player, ctx, intent, 3);
    applySnapshot(player, snapshotPlayer(player));
    step(player, ctx, intent, 3);
    expect(onVine(player)).toBe(false);
    expect(player.climbing).toBe(true);
  });

  it('tells two vines that both reach apart by the one it was on', () => {
    const pair: VineDef[] = [VINE, { id: 'w', anchor: vec3(0, 10, 5), length: 6 }];
    const between = vec3(0, 6, 2.4);
    expect(vineHolding(pair, between, 1)).toBe(1);
    expect(vineHolding(pair, between, 0)).toBe(0);
    expect(vineHolding(pair, between)).toBe(0); // no memory: the straighter
    expect(vineHolding(pair, vec3(0, 6, 9), 0)).toBe(1); // a memory that cannot be right
    expect(vineHolding(pair, vec3(0, 0, 0), 0)).toBe(-1);
  });
});
