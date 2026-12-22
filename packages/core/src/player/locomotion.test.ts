import { beforeEach, describe, expect, it } from 'vitest';
import { PhysicsWorld } from '../physics/world.js';
import { SurfaceFlags, DEFAULT_SURFACE } from '../physics/types.js';
import type { Collider } from '../physics/types.js';
import { v3length, vec3 } from '../math/vec3.js';
import { SimEventQueue } from '../sim/events.js';
import type { SimEventType } from '../sim/events.js';
import { createIntent, createHandIntent, Buttons } from '../input/intent.js';
import type { HandIntent, InputIntent } from '../input/intent.js';
import { createPlayerState, respawnPlayer } from './state.js';
import type { HandState, PlayerState } from './state.js';
import { stepPlayer } from './locomotion.js';
import type { LocomotionContext } from './locomotion.js';
import { DEFAULT_MOVEMENT } from './config.js';
import { DEFAULT_COMBAT } from './combat.js';

const DT = 1 / 60;

function testWorld(): PhysicsWorld {
  const colliders: Collider[] = [
    { kind: 'box', id: 0, center: vec3(0, -2, 0), half: vec3(60, 2, 60), yaw: 0, surface: { ...DEFAULT_SURFACE } },
    // Climbable wall at x = 6.
    { kind: 'box', id: 1, center: vec3(6, 6, 0), half: vec3(0.6, 6, 8), yaw: 0, surface: { ...DEFAULT_SURFACE } },
    // Bouncy mushroom.
    {
      kind: 'cylinder',
      id: 2,
      center: vec3(-8, 0.35, 0),
      radius: 1.4,
      halfHeight: 0.35,
      surface: { friction: 1, bounciness: 0.85, flags: SurfaceFlags.Bouncy | SurfaceFlags.Climbable, material: 'foliage' },
    },
  ];
  return new PhysicsWorld(colliders);
}

function makeContext(world: PhysicsWorld): LocomotionContext {
  return { world, events: new SimEventQueue(), tick: 0, killPlaneY: -40 };
}

function run(player: PlayerState, ctx: LocomotionContext, intent: InputIntent, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    ctx.tick++;
    stepPlayer(player, intent, ctx, DT);
  }
}

function typesOf(ctx: LocomotionContext): SimEventType[] {
  return ctx.events.drain().map((e) => e.type);
}

describe('locomotion — shared across platforms', () => {
  let world: PhysicsWorld;
  let ctx: LocomotionContext;
  let player: PlayerState;

  beforeEach(() => {
    world = testWorld();
    ctx = makeContext(world);
    player = createPlayerState({ id: 'p1', position: vec3(0, 0.5, 0) });
  });

  it('settles on the ground when idle', () => {
    run(player, ctx, createIntent(), 60);
    expect(player.grounded).toBe(true);
    expect(player.position.y).toBeLessThan(0.1);
  });

  it('moves forward from a stick/WASD intent', () => {
    const intent = createIntent();
    intent.moveZ = 1;
    run(player, ctx, intent, 60);
    expect(player.position.z).toBeGreaterThan(3);
    expect(Math.hypot(player.velocity.x, player.velocity.z)).toBeGreaterThan(3);
  });

  it('respects the movement speed cap', () => {
    const intent = createIntent();
    intent.moveZ = 1;
    run(player, ctx, intent, 300);
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    expect(speed).toBeLessThanOrEqual(DEFAULT_MOVEMENT.maxSpeed * 1.05);
  });

  it('sprints faster than walking but drains stamina', () => {
    const walk = createIntent();
    walk.moveZ = 1;
    run(player, ctx, walk, 120);
    const walkSpeed = Math.hypot(player.velocity.x, player.velocity.z);

    const sprinter = createPlayerState({ id: 'p2', position: vec3(0, 0.5, 0) });
    const ctx2 = makeContext(world);
    const sprint = createIntent();
    sprint.moveZ = 1;
    sprint.buttons = Buttons.Sprint;
    run(sprinter, ctx2, sprint, 120);
    const sprintSpeed = Math.hypot(sprinter.velocity.x, sprinter.velocity.z);

    expect(sprintSpeed).toBeGreaterThan(walkSpeed);
    expect(sprinter.stamina).toBeLessThan(100);
  });

  it('jumps when the jump button is released, and charging jumps higher', () => {
    const tap = createIntent();
    tap.buttons = Buttons.Jump;
    run(player, ctx, tap, 30); // settle + press
    run(player, ctx, createIntent(), 1); // release
    typesOf(ctx);
    let peakTap = player.position.y;
    for (let i = 0; i < 60; i++) {
      ctx.tick++;
      stepPlayer(player, createIntent(), ctx, DT);
      peakTap = Math.max(peakTap, player.position.y);
    }

    const charger = createPlayerState({ id: 'p3', position: vec3(0, 0.5, 0) });
    const ctx2 = makeContext(world);
    run(charger, ctx2, createIntent(), 30);
    const hold = createIntent();
    hold.buttons = Buttons.Jump;
    run(charger, ctx2, hold, 40); // full charge (0.55 s ≈ 33 ticks)
    let peakCharged = charger.position.y;
    for (let i = 0; i < 90; i++) {
      ctx2.tick++;
      stepPlayer(charger, createIntent(), ctx2, DT);
      peakCharged = Math.max(peakCharged, charger.position.y);
    }

    expect(peakTap).toBeGreaterThan(0.8);
    expect(peakCharged).toBeGreaterThan(peakTap);
  });

  it('emits a jump event and a land event across a hop', () => {
    run(player, ctx, createIntent(), 30);
    typesOf(ctx);
    const press = createIntent();
    press.buttons = Buttons.Jump;
    run(player, ctx, press, 5);
    run(player, ctx, createIntent(), 90);
    const events = typesOf(ctx);
    expect(events).toContain('jump');
    expect(events).toContain('land');
  });

  it('bounces off a bouncy surface without any input', () => {
    const bouncer = createPlayerState({ id: 'p4', position: vec3(-8, 6, 0) });
    run(bouncer, ctx, createIntent(), 120);
    expect(typesOf(ctx).filter((t) => t === 'jump').length).toBeGreaterThan(0);
    expect(bouncer.position.y).toBeGreaterThan(0.6);
  });

  it('climbs a wall on PC/Mobile by holding grab', () => {
    const climber = createPlayerState({ id: 'p5', position: vec3(4.6, 0.5, 0) });
    climber.yaw = Math.PI / 2; // face +x, toward the wall
    const intent = createIntent();
    intent.lookYaw = Math.PI / 2;
    intent.buttons = Buttons.GrabLeft;
    intent.moveZ = 1; // climb up
    run(climber, ctx, intent, 90);
    expect(climber.climbing).toBe(true);
    expect(climber.position.y).toBeGreaterThan(1.5);
    expect(typesOf(ctx)).toContain('grab');
  });

  it('launches off a grip when jumping while climbing', () => {
    const climber = createPlayerState({ id: 'p6', position: vec3(4.6, 0.5, 0) });
    const intent = createIntent();
    intent.lookYaw = Math.PI / 2;
    intent.buttons = Buttons.GrabLeft;
    intent.moveZ = 1;
    run(climber, ctx, intent, 60);
    const heightBefore = climber.position.y;
    typesOf(ctx);
    intent.buttons = Buttons.GrabLeft | Buttons.Jump;
    run(climber, ctx, intent, 2);
    expect(climber.climbing).toBe(false);
    expect(typesOf(ctx)).toContain('climbLaunch');
    expect(climber.velocity.y).toBeGreaterThan(0);
    expect(heightBefore).toBeGreaterThan(1);
  });

  it('holds no floor with the grab button: on open ground it walks on', () => {
    // The nearest climbable surface to the chest is often the ground a metre below it, and the
    // assisted climb took it: a player holding grab mid-floor froze in a "climb" going nowhere.
    const walker = createPlayerState({ id: 'p8', position: vec3(0, 0.5, -30) });
    const intent = createIntent();
    intent.buttons = Buttons.GrabRight;
    intent.moveZ = 1;
    typesOf(ctx);
    run(walker, ctx, intent, 60);
    expect(walker.climbing).toBe(false);
    expect(walker.position.z).toBeGreaterThan(-27);
    expect(typesOf(ctx)).not.toContain('grab');
  });

  it('climbs a wall to the top and mantles onto it once, grab held throughout', () => {
    // Climbing up from the foot of a wall, the floor below is nearer than the wall; a point on the
    // wall's own face has no side to take a normal from. Both used to end the climb at once.
    // A wall across +z this time: on the x-facing one above, a point on the face happened to
    // come back with the right normal, and the bug went unseen.
    const wallWorld = new PhysicsWorld([
      { kind: 'box', id: 0, center: vec3(0, -2, 0), half: vec3(60, 2, 60), yaw: 0, surface: { ...DEFAULT_SURFACE } },
      { kind: 'box', id: 1, center: vec3(0, 6, 24), half: vec3(8, 6, 0.6), yaw: 0, surface: { ...DEFAULT_SURFACE } },
    ]);
    ctx = makeContext(wallWorld);
    const climber = createPlayerState({ id: 'p9', position: vec3(0, 0.5, 22.9) });
    const intent = createIntent();
    intent.buttons = Buttons.GrabLeft;
    intent.moveZ = 1;
    let top = 0;
    let mantles = 0;
    let firstMantle = -1;
    for (let i = 0; i < 360; i++) {
      run(climber, ctx, intent, 1);
      top = Math.max(top, climber.position.y);
      for (const e of ctx.events.drain()) {
        if (e.type === 'climbLaunch' && e.data === 'mantle') {
          mantles++;
          if (firstMantle < 0) firstMantle = i;
        }
      }
      if (firstMantle >= 0 && i > firstMantle + 60) break;
    }
    expect(firstMantle).toBeGreaterThan(0);
    // Up the whole 12 m and onto it, and one mantle, not one every other tick.
    expect(top).toBeGreaterThan(12);
    expect(mantles).toBe(1);
  });

  it('scrambles onto a boulder and stays off it a moment, rather than re-gripping every other tick', () => {
    // A boulder's flank is steep enough to grip and its top flat enough to stand on, and with grab
    // held the climber mantled onto it, took the flank again the next tick and mantled again.
    ctx = makeContext(
      new PhysicsWorld([
        { kind: 'box', id: 0, center: vec3(0, -2, 0), half: vec3(60, 2, 60), yaw: 0, surface: { ...DEFAULT_SURFACE } },
        { kind: 'sphere', id: 1, center: vec3(0, 0.6, 2.4), radius: 1.5, surface: { ...DEFAULT_SURFACE, material: 'rock' } },
      ]),
    );
    const climber = createPlayerState({ id: 'p10', position: vec3(0, 0.5, 0) });
    const intent = createIntent();
    intent.buttons = Buttons.GrabLeft;
    intent.moveZ = 1;
    run(climber, ctx, intent, 120);
    const grabs = typesOf(ctx).filter((t) => t === 'grab').length;
    expect(grabs).toBeLessThanOrEqual(8);
  });

  it('launches once per press of jump, however long grab and jump are both held', () => {
    // Held, a grab re-grips the wall the tick after a launch; a held jump launched off it again,
    // every tick — measured 15 launches a second and 7.4 m of rise in 3 s on the outback's gorge
    // wall, where climbing it rose 0.3 m.
    const climber = createPlayerState({ id: 'p7', position: vec3(4.6, 0.5, 0) });
    const intent = createIntent();
    intent.lookYaw = Math.PI / 2;
    intent.buttons = Buttons.GrabLeft | Buttons.Jump;
    typesOf(ctx);
    run(climber, ctx, intent, 180);
    expect(typesOf(ctx).filter((t) => t === 'climbLaunch')).toHaveLength(1);
    // Let go of jump and press it again: that is a second launch.
    intent.buttons = Buttons.GrabLeft;
    run(climber, ctx, intent, 30);
    intent.buttons = Buttons.GrabLeft | Buttons.Jump;
    run(climber, ctx, intent, 2);
    expect(typesOf(ctx).filter((t) => t === 'climbLaunch')).toHaveLength(1);
  });
});

/**
 * The ground takes away the speed the stick is not asking for, while the stick is held as well.
 *
 * It used to brake only a released stick, so nothing ever slowed a player who kept steering — and
 * every bot, and nearly every person, keeps steering. Measured on the commit before, each of these
 * kept its old speed for as long as the stick stayed down: letting go of sprint 9.72 m/s, an empty
 * stamina bar 9.72, crouching 7.20, a snare 7.20; a 90° turn kept the old direction and added the
 * new one, 10.18 m/s for ever; weaving the view ±60° climbed to 14.40 m/s without sprinting.
 */
describe('the ground holds a runner to the speed they are allowed', () => {
  const RUN = DEFAULT_MOVEMENT.maxSpeed;
  const SPRINT = RUN * DEFAULT_MOVEMENT.sprintMultiplier;
  const ice = { friction: 0.35, bounciness: 0, flags: SurfaceFlags.Climbable | SurfaceFlags.Slippery, material: 'ice' as const };
  const flat = new PhysicsWorld([
    { kind: 'box', id: 0, center: vec3(0, -2, 0), half: vec3(600, 2, 600), yaw: 0, surface: { ...DEFAULT_SURFACE } },
    { kind: 'box', id: 1, center: vec3(1000, -2, 0), half: vec3(300, 2, 300), yaw: 0, surface: ice },
  ]);
  const DIRT = vec3(0, 0.5, -300);
  const ICE = vec3(1000, 0.5, -250);
  const speedOf = (p: PlayerState): number => Math.hypot(p.velocity.x, p.velocity.z);

  /** Run on the flat for `seconds`, `steer` setting the intent (and the player) before each tick. */
  function drive(seconds: number, steer: (t: number, intent: InputIntent, p: PlayerState) => void, at = DIRT) {
    const ctx = makeContext(flat);
    const p = createPlayerState({ id: 'r', position: vec3(at.x, at.y, at.z) });
    const intent = createIntent();
    let peak = 0;
    for (let k = 0; k < Math.round(seconds * 60); k++) {
      steer(k * DT, intent, p);
      ctx.tick++;
      stepPlayer(p, intent, ctx, DT);
      peak = Math.max(peak, speedOf(p));
    }
    return { p, peak };
  }

  it('drops back to a run when sprint is let go', () => {
    const { p, peak } = drive(4, (t, i) => {
      i.moveZ = 1;
      i.buttons = t < 2 ? Buttons.Sprint : 0;
    });
    expect(peak).toBeGreaterThan(SPRINT * 0.99);
    expect(speedOf(p)).toBeCloseTo(RUN, 1);
  });

  it('drops to a run when stamina runs out, and waits for its breath before sprinting again', () => {
    // Out of breath means out until stamina is back to 25. Without that gap a held sprint key
    // chattered at the floor: sprinting on 39 % of ticks, whose acceleration outran the braking of
    // the rest, and 9.5 m/s held for ever on an empty bar.
    let phase: 'fresh' | 'winded' | 'recovered' = 'fresh';
    let windedAt = -1;
    let sprintedWinded = 0;
    let sprintedAgain = false;
    let speedAfter = -1;
    drive(16, (t, i, p) => {
      i.moveZ = 1;
      i.buttons = Buttons.Sprint;
      // `sprinting` is what the last tick did, which it decided on the stamina the last call saw.
      if (phase === 'winded' && p.sprinting) sprintedWinded++;
      if (phase === 'recovered' && p.sprinting) sprintedAgain = true;
      if (phase === 'fresh' && p.stamina <= 5) {
        phase = 'winded';
        windedAt = t;
      } else if (phase === 'winded' && p.stamina >= 25) phase = 'recovered';
      if (windedAt >= 0 && speedAfter < 0 && t >= windedAt + 1) speedAfter = speedOf(p);
    });
    expect(windedAt).toBeGreaterThan(0);
    expect(speedAfter).toBeCloseTo(RUN, 1);
    expect(sprintedWinded).toBe(0);
    expect(sprintedAgain).toBe(true);
  });

  it('slows to a crouch when a runner crouches', () => {
    const { p } = drive(4, (t, i) => {
      i.moveZ = 1;
      i.buttons = t < 2 ? 0 : Buttons.Crouch;
    });
    expect(speedOf(p)).toBeCloseTo(RUN * 0.55, 1);
  });

  it('halves the speed of a runner who steps in a snare, as the trap says it does', () => {
    const { p } = drive(4, (t, i, player) => {
      i.moveZ = 1;
      if (t >= 2) {
        player.gadgets.snared = 5;
        player.gadgets.snareSlow = 0.5;
      }
    });
    expect(speedOf(p)).toBeCloseTo(RUN * 0.5, 1);
  });

  /** Seconds after a 90° turn until the old direction is under 0.5 m/s, and the speed at the end. */
  function turn(at: typeof DIRT): { gone: number; end: number; peak: number } {
    let gone = -1;
    const { p, peak } = drive(7, (t, i, player) => {
      i.lookYaw = t < 3 ? 0 : Math.PI / 2;
      i.moveZ = 1;
      if (t >= 3 && gone < 0 && Math.abs(player.velocity.z) < 0.5) gone = t - 3;
    }, at);
    return { gone, end: speedOf(p), peak };
  }

  it('leaves the old direction behind after a turn, more slowly on ice', () => {
    // Measured: gone in 0.48 s on dirt and 1.38 s on ice. Friction comes from the ground the
    // player is on, whether or not they are steering.
    const dirt = turn(DIRT);
    const onIce = turn(ICE);
    expect(dirt.gone).toBeGreaterThan(0);
    expect(dirt.gone).toBeLessThan(0.7);
    expect(onIce.gone).toBeGreaterThan(dirt.gone * 2);
    expect(onIce.gone).toBeLessThan(2);
    expect(dirt.end).toBeCloseTo(RUN, 1);
    expect(onIce.end).toBeCloseTo(RUN, 1);
    // And never faster than a run on the way round: the new direction grew while the old one died,
    // 8.56 m/s at the top of the turn (11.67 sprinting).
    expect(dirt.peak).toBeLessThan(RUN * 1.01);
    expect(onIce.peak).toBeLessThan(RUN * 1.01);
  });

  it('cannot be weaved above a run', () => {
    // Measured: 14.40 m/s before the ground braked a held stick, 8.09 before a turn stopped adding
    // the two directions together, a run now.
    const { peak } = drive(20, (t, i) => {
      i.lookYaw = (Math.floor(t / 0.4) % 2 ? 1 : -1) * (Math.PI / 3);
      i.moveZ = 1;
    });
    expect(peak).toBeLessThan(RUN * 1.01);
  });

  it('starts, stops and turns round as quickly as it always did', () => {
    // Only speed the stick is not asking for is braked; speed it is asking for is still the
    // acceleration's alone. Measured the same before and after: 90 % of a run from rest in 0.167 s,
    // at rest 0.517 s after letting go.
    let toRun = -1;
    let stopped = -1;
    let back = -1;
    let rest = -1;
    // A second standing first, so the run starts from the ground rather than from the drop onto it.
    drive(8, (t, i, p) => {
      i.moveZ = t < 1 ? 0 : t < 4 ? 1 : t < 6 ? -1 : 0;
      if (t >= 1 && toRun < 0 && p.velocity.z >= RUN * 0.9) toRun = t - 1;
      if (t >= 4 && stopped < 0 && p.velocity.z <= 0) stopped = t - 4;
      if (t >= 4 && back < 0 && p.velocity.z <= -RUN * 0.9) back = t - 4;
      if (t >= 6 && rest < 0 && Math.abs(p.velocity.z) < 0.05) rest = t - 6;
    });
    expect(toRun).toBeGreaterThan(0);
    expect(toRun).toBeLessThan(0.2);
    expect(stopped).toBeGreaterThan(0);
    expect(stopped).toBeLessThan(0.21);
    expect(back).toBeLessThan(0.36);
    expect(rest).toBeGreaterThan(0.45);
    expect(rest).toBeLessThan(0.55);
  });

  /** Net metres a second over 20 s, hopping on every landing at a sprint with `steer` on the stick. */
  function hopping(steer: (t: number, i: InputIntent) => void): number {
    let tick = 0;
    const { p } = drive(20, (t, i, player) => {
      steer(t, i);
      tick++;
      i.buttons = Buttons.Sprint | (player.grounded && tick % 2 === 0 ? Buttons.Jump : 0);
    });
    return Math.hypot(p.position.x - DIRT.x, p.position.z - DIRT.z) / 20;
  }

  it('gains nothing from steering in the air', () => {
    // Air control pushed along the stick and nothing took the rest away, so turning mid-hop was
    // free speed. Measured before: weaving the view ±45° made 12.0 m/s of progress and sweeping A/D
    // with the mouse 17.3, against 9.6 straight ahead — nearly twice a sprint, and only for a
    // keyboard. Now neither beats going straight.
    const straight = hopping((_t, i) => {
      i.moveZ = 1;
    });
    const weave = hopping((t, i) => {
      i.lookYaw = Math.sin(t * Math.PI * 2) * (Math.PI / 4);
      i.moveZ = 1;
    });
    const sweep = hopping((t, i) => {
      const s = Math.sin(t * Math.PI * 2);
      i.lookYaw = s * 0.8;
      i.moveX = s > 0 ? 1 : -1;
      i.moveZ = 0.3;
    });
    expect(straight).toBeGreaterThan(SPRINT * 0.95);
    expect(weave).toBeLessThanOrEqual(straight);
    expect(sweep).toBeLessThanOrEqual(straight);
  });

  it('keeps the speed of a launch above the run cap, and can still steer it', () => {
    // A long jump is the one honest way past the cap; air control turns it without eating it.
    const { p } = drive(1.2, (t, i, player) => {
      i.moveZ = t < 1 ? 1 : 0;
      i.moveX = t < 1 ? 0 : 1;
      if (t >= 1 && t < 1 + DT) {
        player.velocity.z = 14;
        player.velocity.y = 6;
        player.grounded = false;
      }
    });
    expect(p.grounded).toBe(false);
    expect(speedOf(p)).toBeGreaterThan(13.5);
    // Steered right, which at yaw 0 (facing +z) is -x.
    expect(p.velocity.x).toBeLessThan(-1);
  });

  it('keeps a run’s speed while a hop is charged, which a long jump spends', () => {
    // Charging slows acceleration only, as it always has: braking a charging runner down to the
    // charge's cap would take the run-up out of every long jump.
    let slowest = Infinity;
    drive(3.4, (t, i, p) => {
      i.moveZ = 1;
      i.buttons = t >= 3 ? Buttons.Jump : 0;
      if (t >= 3) slowest = Math.min(slowest, speedOf(p));
    });
    expect(slowest).toBeGreaterThan(RUN * 0.98);
  });
});

describe('VR hand physics', () => {
  let world: PhysicsWorld;
  let ctx: LocomotionContext;

  beforeEach(() => {
    world = testWorld();
    ctx = makeContext(world);
  });

  function vrIntent(handLocal: { x: number; y: number; z: number }, grip: number): InputIntent {
    const intent = createIntent();
    intent.hands = [createHandIntent(), createHandIntent()];
    const right = intent.hands[1];
    right.tracked = true;
    right.grip = grip;
    right.pos = { ...handLocal };
    intent.headHeight = 1.6;
    return intent;
  }

  it('anchors a hand to a grabbable surface and holds the player up', () => {
    const player = createPlayerState({ id: 'v1', position: vec3(4.8, 3, 0) });
    // Hand reaching toward the wall at x = 6 (wall face at x = 5.4).
    const intent = vrIntent({ x: 0, y: 1.4, z: 0.62 }, 1);
    intent.lookYaw = Math.PI / 2;
    run(player, ctx, intent, 30);
    expect(player.hands[1].anchored).toBe(true);
    const yAfterHang = player.position.y;
    run(player, ctx, intent, 60);
    // Hanging drifts slowly, it does not free-fall.
    expect(yAfterHang - player.position.y).toBeLessThan(1.2);
  });

  it('pulls the body when an anchored hand moves relative to it', () => {
    const player = createPlayerState({ id: 'v2', position: vec3(4.8, 3, 0) });
    const intent = vrIntent({ x: 0, y: 1.4, z: 0.62 }, 1);
    intent.lookYaw = Math.PI / 2;
    run(player, ctx, intent, 20);
    expect(player.hands[1].anchored).toBe(true);

    const startY = player.position.y;
    // Pull the hand down relative to the body → the body must climb.
    for (let i = 0; i < 30; i++) {
      ctx.tick++;
      const hand = intent.hands?.[1];
      if (hand) hand.pos.y = Math.max(0.4, hand.pos.y - 0.02);
      stepPlayer(player, intent, ctx, DT);
    }
    expect(player.position.y).toBeGreaterThan(startY);
  });

  it('keeps momentum after releasing the grip', () => {
    const player = createPlayerState({ id: 'v3', position: vec3(4.8, 3, 0) });
    const intent = vrIntent({ x: 0, y: 1.4, z: 0.62 }, 1);
    intent.lookYaw = Math.PI / 2;
    run(player, ctx, intent, 20);

    for (let i = 0; i < 10; i++) {
      ctx.tick++;
      const hand = intent.hands?.[1];
      if (hand) hand.pos.y -= 0.05;
      stepPlayer(player, intent, ctx, DT);
    }
    const speedWhileHeld = player.velocity.y;
    expect(speedWhileHeld).toBeGreaterThan(1);

    const release = intent.hands?.[1];
    if (release) release.grip = 0;
    ctx.tick++;
    stepPlayer(player, intent, ctx, DT);
    expect(player.hands[1].anchored).toBe(false);
    // Momentum is preserved through the release (minus one tick of gravity).
    expect(player.velocity.y).toBeGreaterThan(speedWhileHeld - 1);
  });

  it('shoves the body away from a surface with an open palm, without ever gripping it', () => {
    const player = createPlayerState({ id: 'v5', position: vec3(5.0, 3, 0) });
    const intent = vrIntent({ x: 0, y: 1.4, z: 0.3 }, 0); // grip 0: an open palm, never a grab
    intent.lookYaw = Math.PI / 2; // facing +x, toward the wall face at x = 5.4
    run(player, ctx, intent, 10); // let the hand settle before measuring
    expect(player.hands[1].anchored).toBe(false);
    ctx.events.drain();

    const from = player.position.x;
    const hand = intent.hands![1]!;
    for (let i = 0; i < 10; i++) {
      hand.pos.z += 0.05; // 3 m/s into the wall
      run(player, ctx, intent, 1);
    }
    // Back by what the arm went in, and holding nothing but the push.
    expect(player.hands[1].open).toBe(true);
    expect(from - player.position.x).toBeGreaterThan(0.35);
    // And off at more than the arm's own speed once it stops short of the wall.
    hand.pos.z -= 0.1;
    run(player, ctx, intent, 1);
    expect(player.hands[1].anchored).toBe(false);
    expect(-player.velocity.x).toBeGreaterThan(2);
    expect(ctx.events.drain().filter((e) => e.type === 'grab')).toEqual([]);
  });

  it('reports one hand tap per arrival on a surface, and none for a slow touch', () => {
    const player = createPlayerState({ id: 'tap', position: vec3(5.0, 3, 0) });
    const intent = vrIntent({ x: 0, y: 1.4, z: -0.2 }, 0);
    intent.lookYaw = Math.PI / 2; // facing the wall face at x = 5.4
    const taps = () => ctx.events.drain().filter((e) => e.type === 'handTap');
    const move = (dz: number, ticks: number) => {
      const found = [];
      for (let i = 0; i < ticks; i++) {
        intent.hands![1]!.pos.z += dz;
        ctx.tick++;
        stepPlayer(player, intent, ctx, DT);
        // Hold the body still so the hand's distance to the wall is the hand's alone.
        player.position.x = 5.0;
        player.velocity.x = player.velocity.z = 0;
        found.push(...taps());
      }
      return found;
    };
    move(0, 10);
    const first = move(0.05, 12); // 3 m/s into the wall, and on into it
    expect(first.length).toBe(1);
    expect(first[0]!.data).toBe('right');
    expect(first[0]!.magnitude).toBeGreaterThan(2);
    expect(move(0, 20).length).toBe(0); // resting on it is not another tap
    expect(move(-0.05, 14).length).toBe(0); // leaving is silent
    expect(move(0.05, 14).length).toBe(1); // and the next arrival taps again
    move(-0.05, 14);
    expect(move(0.004, 220).length).toBe(0); // 0.24 m/s, on into the wall: a hand settling, not a knock
  });

  it('lets go of a hold the body has been taken away from', () => {
    const player = createPlayerState({ id: 'far', position: vec3(4.8, 3, 0) });
    const intent = vrIntent({ x: 0, y: 1.4, z: 0.62 }, 1);
    intent.lookYaw = Math.PI / 2;
    run(player, ctx, intent, 20);
    expect(player.hands[1].anchored).toBe(true);
    ctx.events.drain();
    player.position.z += 3;
    run(player, ctx, intent, 1);
    expect(ctx.events.drain().find((e) => e.type === 'release')?.data).toBe('stretch');
  });

  it('moves the body no faster than a hand when what held it back is gone', () => {
    // Hauling on a wall with the body shut in a box: half a metre of pull it could not take.
    const player = createPlayerState({ id: 'box', position: vec3(4.8, 3, 0) });
    const intent = vrIntent({ x: 0, y: 1.4, z: 0.62 }, 1);
    intent.lookYaw = Math.PI / 2;
    run(player, ctx, intent, 20);
    const at = { ...player.position };
    for (let i = 0; i < 20; i++) {
      intent.hands![1]!.pos.y -= 0.04;
      run(player, ctx, intent, 1);
      Object.assign(player.position, at);
    }
    run(player, ctx, intent, 1);
    expect(v3length(player.velocity)).toBeGreaterThan(5);
    expect(v3length(player.velocity)).toBeLessThanOrEqual(player.config.maxHandSpeed + 1e-6);
  });

  it('lands once, however hard a hand on the wall presses the body into the ground', () => {
    const player = createPlayerState({ id: 'press', position: vec3(4.8, 0, 0) });
    const intent = vrIntent({ x: 0, y: 1.0, z: 0.62 }, 1);
    intent.lookYaw = Math.PI / 2;
    run(player, ctx, intent, 20);
    expect(player.hands[1].anchored).toBe(true);
    ctx.events.drain();
    for (let i = 0; i < 10; i++) {
      intent.hands![1]!.pos.y += 0.08; // 4.8 m/s, down
      run(player, ctx, intent, 1);
    }
    expect(typesOf(ctx).filter((t) => t === 'land')).toEqual([]);
  });

  it('does not let a hand grab a NoGrip surface', () => {
    const smooth = new PhysicsWorld([
      { kind: 'box', id: 0, center: vec3(0, -2, 0), half: vec3(30, 2, 30), yaw: 0, surface: { ...DEFAULT_SURFACE } },
      {
        kind: 'box',
        id: 1,
        center: vec3(6, 6, 0),
        half: vec3(0.6, 6, 8),
        yaw: 0,
        surface: { friction: 1, bounciness: 0, flags: SurfaceFlags.NoGrip, material: 'stone' },
      },
    ]);
    const ctx2 = makeContext(smooth);
    const player = createPlayerState({ id: 'v4', position: vec3(4.8, 3, 0) });
    const intent = vrIntent({ x: 0, y: 1.4, z: 0.62 }, 1);
    intent.lookYaw = Math.PI / 2;
    run(player, ctx2, intent, 30);
    expect(player.hands[1].anchored).toBe(false);
  });
});

/**
 * The Gorilla Tag lab's P0 gates for arm locomotion, measured on this game's own `stepPlayer`.
 *
 * A hand that moves faster than a hand can is not effort. Before this, every one of these moved
 * the player: a controller coming back from lost tracking (VRInput reports the last pose until
 * then) threw a player holding a wall 19 m up; a snap turn while holding on lurched the body at
 * 21 m/s; closing a hand 0.2 m short of a wall yanked the body into it at 12 m/s; and a modified
 * client yanking its hand 0.55 m a tick travelled along a wall at 17 m/s against a fast human's 5.
 */
/**
 * The hands are the only way across a floor, so a floor no hand can push on is a floor a player
 * cannot leave. Water was one: 8 m/s strokes in the middle of the jungle river moved nobody at all
 * in 15 s. What cannot be climbed can be pushed on wherever it faces up, and pushed off elsewhere.
 */
describe('a hand on what cannot be climbed', () => {
  const WATER = { friction: 0.3, bounciness: 0, flags: SurfaceFlags.Water, material: 'water' as const };
  const SMOOTH = { friction: 1, bounciness: 0, flags: SurfaceFlags.NoGrip, material: 'stone' as const };
  /** A water floor, and a smooth stone block 2 m tall with its face at x = 5.4. */
  function pool(): LocomotionContext {
    return makeContext(
      new PhysicsWorld([
        { kind: 'box', id: 0, center: vec3(0, -1, 0), half: vec3(60, 1, 60), yaw: 0, surface: { ...WATER } },
        { kind: 'box', id: 1, center: vec3(6, 1, 0), half: vec3(0.6, 1, 8), yaw: 0, surface: { ...SMOOTH } },
      ]),
    );
  }

  /** Both hands, alternately gripping the floor and pulling back, at `speed` m/s. */
  function knuckleWalk(intent: InputIntent, t: number, speed: number, length = 0.7): void {
    const period = (2 * length) / speed;
    intent.hands ??= [createHandIntent(), createHandIntent()];
    for (let i = 0; i < 2; i++) {
      const hand = intent.hands[i]!;
      const phase = (t / period + 0.5 * i) % 1;
      hand.tracked = true;
      hand.grip = phase < 0.5 ? 1 : 0;
      hand.pos =
        phase < 0.5
          ? { x: i ? 0.25 : -0.25, y: 0.03, z: length / 2 - (phase / 0.5) * length }
          : { x: i ? 0.25 : -0.25, y: 0.03 + 0.27 * Math.sin(Math.PI * ((phase - 0.5) / 0.5)), z: -length / 2 + ((phase - 0.5) / 0.5) * length };
    }
  }

  function closedOn(player: PlayerState, ctx: LocomotionContext, local: { x: number; y: number; z: number }, ticks: number): void {
    const intent = createIntent();
    intent.headHeight = 1.6;
    intent.lookYaw = Math.PI / 2; // facing the block
    intent.hands = [createHandIntent(), createHandIntent()];
    intent.hands[1]!.tracked = true;
    intent.hands[1]!.grip = 1;
    intent.hands[1]!.pos = { ...local };
    run(player, ctx, intent, ticks);
  }

  it('pulls a player across water', () => {
    const ctx = pool();
    const player = createPlayerState({ id: 'vr', position: vec3(-20, 0, 0) });
    const intent = createIntent();
    intent.headHeight = 1.6;
    intent.lookYaw = 0;
    for (let i = 0; i < 180; i++) {
      knuckleWalk(intent, i * DT, 4);
      ctx.tick++;
      stepPlayer(player, intent, ctx, DT);
    }
    expect(player.position.z, 'knuckle-walking on water moved nobody').toBeGreaterThan(6);
  });

  it('holds no smooth wall, from the floor or from the air', () => {
    const standing = createPlayerState({ id: 'vr', position: vec3(4.8, 0, 0) });
    // Low on the face, within a step of the feet: still a wall.
    closedOn(standing, pool(), { x: 0, y: 0.2, z: 0.62 }, 20);
    expect(standing.hands[1].anchored).toBe(false);

    const falling = createPlayerState({ id: 'vr', position: vec3(4.8, 6, 0) });
    closedOn(falling, pool(), { x: 0, y: 1.2, z: 0.62 }, 20);
    expect(falling.hands[1].anchored).toBe(false);
  });

  it('leans on the top of a smooth ledge, and never hangs from it', () => {
    const at = (y: number) => createPlayerState({ id: 'vr', position: vec3(4.8, y, 0) });
    // Beside it with a closed hand over its top: a stiff arm, which holds a body up and is not a grip.
    const leaning = at(1.7);
    closedOn(leaning, pool(), { x: 0, y: 0.33, z: 0.9 }, 30);
    expect(leaning.hands[1]).toMatchObject({ anchored: true, open: true });
    expect(leaning.position.y).toBeGreaterThan(1.6);

    // Pressing down goes up; lifting the hand off it goes nowhere but down.
    const ctx = pool();
    const vaulting = at(1.4);
    const intent = createIntent();
    intent.headHeight = 1.6;
    intent.lookYaw = Math.PI / 2;
    intent.hands = [createHandIntent(), createHandIntent()];
    const hand = intent.hands[1]!;
    hand.tracked = true;
    hand.grip = 1;
    hand.pos = { x: 0, y: 0.75, z: 0.9 };
    run(vaulting, ctx, intent, 2);
    for (let i = 0; i < 20; i++) {
      hand.pos.y -= 0.03;
      run(vaulting, ctx, intent, 1);
    }
    expect(vaulting.position.y).toBeGreaterThan(1.7);
    const top = vaulting.position.y;
    for (let i = 0; i < 20; i++) {
      hand.pos.y += 0.05;
      run(vaulting, ctx, intent, 1);
    }
    expect(vaulting.hands[1].anchored).toBe(false);
    expect(vaulting.position.y).toBeLessThan(top + 0.2);

    // From below, against the face: nothing to lean on.
    const below = at(0);
    closedOn(below, pool(), { x: 0, y: 1.7, z: 0.62 }, 20);
    expect(below.hands[1].anchored).toBe(false);
  });
});

describe('a hand keeps the sweep it took hold in', () => {
  /**
   * A player flying along at 6 m/s with one hand held still against the body; on the third tick the
   * hand moves `step` (body-local) and takes hold. Of the floor, 0.2 m under it, with an open palm;
   * or of the wall beside it, by closing. Returns the body's velocity after that tick.
   */
  function takeHoldWhileFlying(on: 'floor' | 'wall', step: { x: number; y: number; z: number }, turn = 0) {
    const ctx = makeContext(testWorld());
    const player = createPlayerState({ id: 'vr', position: on === 'floor' ? vec3(0, 0.3, -20) : vec3(4.9, 3, -5) });
    player.velocity.z = 6;
    const intent = createIntent();
    intent.headHeight = 1.6;
    intent.lookYaw = 0;
    intent.hands = [createHandIntent(), createHandIntent()];
    const hand = intent.hands[0]!; // the left, which is the wall's side
    hand.tracked = true;
    const at = on === 'floor' ? vec3(-0.25, -0.1, 0.3) : vec3(-0.35, 1.2, 0.1);
    hand.pos = { ...at };
    run(player, ctx, intent, 2);
    expect(player.hands[0].anchored).toBe(false);
    hand.pos = { x: at.x + step.x, y: at.y + step.y, z: at.z + step.z };
    hand.grip = on === 'wall' ? 1 : 0;
    intent.lookYaw = turn;
    run(player, ctx, intent, 1);
    expect(player.hands[0].anchored, `the hand did not take hold of the ${on}`).toBe(true);
    expect(player.hands[0].open).toBe(on === 'floor');
    return { ...player.velocity };
  }

  it('carries a sweep on in the tick the hand takes hold, instead of stopping dead', () => {
    // Sweeping back at 6 m/s: the body goes on at 6, as it will on every tick after.
    expect(takeHoldWhileFlying('floor', { x: 0, y: -0.16, z: -0.1 }).z).toBeGreaterThan(5);
    expect(takeHoldWhileFlying('wall', { x: 0, y: 0, z: -0.1 }).z).toBeGreaterThan(5);
    // And a hand that is still against the body is a catch: that stops the body, as before.
    expect(takeHoldWhileFlying('floor', { x: 0, y: -0.16, z: 0 }).z).toBeLessThan(0.5);
    expect(takeHoldWhileFlying('wall', { x: 0, y: 0, z: 0 }).z).toBeLessThan(0.5);
  });

  it('does not bounce the body off a wall the hand arrives on as it closes', () => {
    // Going into the wall at 6 m/s as it closes: that is reaching it, not pushing on it.
    expect(takeHoldWhileFlying('wall', { x: -0.1, y: 0, z: 0 }).x).toBeGreaterThan(-0.5);
  });

  it('takes no sweep from a snap turn on the tick the hand closes', () => {
    // A 30° snap carries a still hand 0.18 m round through the world: a pose jump, not a sweep.
    const v = takeHoldWhileFlying('wall', { x: 0, y: 0, z: 0 }, -Math.PI / 6);
    expect(Math.hypot(v.x, v.z)).toBeLessThan(0.5);
  });
});

describe('a hand that jumps is not a pull', () => {
  let world: PhysicsWorld;
  let ctx: LocomotionContext;

  beforeEach(() => {
    world = testWorld();
    ctx = makeContext(world);
  });

  function handOf(intent: InputIntent): HandIntent {
    const hand = intent.hands?.[1];
    if (!hand) throw new Error('the right hand is missing');
    return hand;
  }

  /** Holding the wall at x = 6 (face 5.4) with the given hands, settled. */
  function holding(hands: (0 | 1)[] = [1]): { player: PlayerState; intent: InputIntent } {
    const player = createPlayerState({ id: 'gt', position: vec3(4.8, 3, 0) });
    const intent = createIntent();
    intent.hands = [createHandIntent(), createHandIntent()];
    intent.headHeight = 1.6;
    intent.lookYaw = Math.PI / 2;
    for (const i of hands) {
      const hand = intent.hands[i];
      hand.tracked = true;
      hand.grip = 1;
      hand.pos = { x: i === 0 ? -0.25 : 0.25, y: 1.4, z: 0.62 };
    }
    run(player, ctx, intent, 30);
    for (const i of hands) expect(player.hands[i].anchored).toBe(true);
    return { player, intent };
  }

  function apexAfter(player: PlayerState, intent: InputIntent): number {
    const from = player.position.y;
    let apex = from;
    for (let i = 0; i < 120; i++) {
      ctx.tick++;
      stepPlayer(player, intent, ctx, DT);
      apex = Math.max(apex, player.position.y);
    }
    return apex - from;
  }

  it('does not throw a player whose controller comes back from lost tracking', () => {
    const { player, intent } = holding();
    const hand = handOf(intent);
    const y = player.position.y;
    hand.pos.y -= 0.5; // the hand moved while its pose was frozen, and arrives all at once
    run(player, ctx, intent, 1);
    expect(player.hands[1].jumped).toBe(true);
    expect(player.hands[1].anchored).toBe(true); // still on the wall, so still holding it
    expect(Math.abs(player.position.y - y)).toBeLessThan(0.02);
    hand.grip = 0;
    run(player, ctx, intent, 1);
    expect(apexAfter(player, intent)).toBeLessThan(0.1); // was 19 m
  });

  it('turns a player who snap turns while holding on, without moving them', () => {
    // Every snap angle the settings allow down to the smallest: a 15° snap swings a held hand
    // 0.17 m, under a pose jump, and only the turn rate gives it away (`HEAD_TURN_LIMIT`).
    for (const degrees of [15, 30]) {
      const { player, intent } = holding();
      const at = { ...player.position };
      intent.lookYaw += (degrees * Math.PI) / 180;
      run(player, ctx, intent, 1);
      expect(player.hands[1].anchored, `${degrees}°`).toBe(true);
      expect(Math.hypot(player.position.x - at.x, player.position.z - at.z), `${degrees}°`).toBeLessThan(0.02);
      handOf(intent).grip = 0;
      run(player, ctx, intent, 1);
      expect(Math.hypot(player.velocity.x, player.velocity.z), `${degrees}°`).toBeLessThan(1); // was 11.6 and 22.9 m/s
    }
  });

  it('does not read a fast head turn as a jump when the hands stay put in the room', () => {
    // A hand is sent relative to the head's yaw, so turning the head moves it through the body's
    // frame while it stays still in the world; measured in world axes (`stepAgainstBody`) that is
    // no motion at all. Read with the body's axes mirrored, a 600°/s turn under `HEAD_TURN_LIMIT`
    // moved a hand 0.7 m out by 0.24 m a tick — a pose jump, which lets go of a wall.
    const player = createPlayerState({ id: 'gt', position: vec3(0, 0, 0) });
    const intent = createIntent();
    intent.hands = [createHandIntent(), createHandIntent()];
    intent.headHeight = 1.6;
    const hand = handOf(intent);
    hand.tracked = true;
    const room = { x: 0.7, y: 1.1, z: 0 };
    let jumps = 0;
    for (let i = 0; i < 40; i++) {
      const yaw = (i * DT * 600 * Math.PI) / 180;
      intent.lookYaw = yaw;
      const dx = room.x - player.position.x;
      const dz = room.z - player.position.z;
      // The body's right is (-cos, 0, sin), its forward (sin, 0, cos).
      hand.pos = { x: dz * Math.sin(yaw) - dx * Math.cos(yaw), y: room.y, z: dx * Math.sin(yaw) + dz * Math.cos(yaw) };
      run(player, ctx, intent, 1);
      if (i > 0 && player.hands[1].jumped) jumps++;
    }
    expect(jumps).toBe(0);
    expect(player.hands[1].world.x).toBeCloseTo(room.x, 2);
  });

  it('does not yank the body into a wall when the hand closes short of it', () => {
    const player = createPlayerState({ id: 'gt', position: vec3(4.8, 0, 0) });
    const intent = createIntent();
    intent.hands = [createHandIntent(), createHandIntent()];
    intent.headHeight = 1.6;
    intent.lookYaw = Math.PI / 2;
    const hand = intent.hands[1];
    hand.tracked = true;
    hand.pos = { x: 0, y: 1.4, z: 0.4 }; // 0.2 m short of the wall face
    run(player, ctx, intent, 30);
    const x = player.position.x;
    hand.grip = 1;
    run(player, ctx, intent, 1);
    expect(player.hands[1].anchored).toBe(true);
    expect(Math.abs(player.position.x - x)).toBeLessThan(0.01); // was 0.2 m in one tick
  });

  it('moves nobody for a hand that is teleported to pull', () => {
    // A modified client climbing a wall sideways: reach ahead and grab, yank the hand 0.55 m back
    // in one tick, let go, repeat. It travelled at 17 m/s; every yank is now a pose jump.
    const player = createPlayerState({ id: 'gt', position: vec3(4.9, 0.5, 0) });
    const intent = createIntent();
    intent.hands = [createHandIntent(), createHandIntent()];
    intent.headHeight = 1.6;
    intent.lookYaw = 0; // facing along the wall, which is on the right
    const hand = intent.hands[1];
    hand.tracked = true;
    hand.pos = { x: 0.45, y: 1.2, z: 0 };
    run(player, ctx, intent, 20);
    const z = player.position.z;
    for (let i = 0; i < 180; i++) {
      const phase = i % 3;
      hand.grip = phase === 2 ? 0 : 1;
      hand.pos.z = phase === 0 ? 0.45 : -0.1;
      run(player, ctx, intent, 1);
    }
    expect(Math.abs(player.position.z - z)).toBeLessThan(0.3);
  });

  it('moves the body no faster than a human hand, however a client moves two of them', () => {
    const { player, intent } = holding([0, 1]);
    let fastest = 0;
    for (let i = 0; i < 12; i++) {
      for (const hand of intent.hands ?? []) hand.pos.y -= 0.19; // just under a pose jump
      run(player, ctx, intent, 1);
      fastest = Math.max(fastest, v3length(player.velocity));
    }
    // However `handTwoHandMultiplier` is tuned, never faster than one hand can move.
    expect(fastest).toBeLessThanOrEqual(DEFAULT_MOVEMENT.maxHandSpeed + 0.5);
  });

  it('takes hold with two hands without overshooting them, and pays nothing for re-gripping', () => {
    // Both hands pulling down at a steady 2 m/s: the body rises at 2 m/s from the tick they close.
    const steady = holding([0, 1]);
    const rise: number[] = [];
    for (let i = 0; i < 8; i++) {
      for (const hand of steady.intent.hands ?? []) hand.pos.y -= 2 * DT;
      run(steady.player, ctx, steady.intent, 1);
      rise.push(steady.player.velocity.y);
    }
    for (const vy of rise) expect(Math.abs(vy - 2)).toBeLessThan(0.1);

    // The same pull, the grip opened for a tick every third tick and closed again: no faster.
    const mash = holding([0, 1]);
    const y0 = mash.player.position.y;
    const held = holding([0, 1]);
    const h0 = held.player.position.y;
    for (let i = 0; i < 30; i++) {
      for (const hand of mash.intent.hands ?? []) {
        hand.pos.y -= 2 * DT;
        hand.grip = i % 3 === 0 ? 0 : 1;
      }
      for (const hand of held.intent.hands ?? []) hand.pos.y -= 2 * DT;
      run(mash.player, ctx, mash.intent, 1);
      run(held.player, ctx, held.intent, 1);
    }
    expect(mash.player.position.y - y0).toBeLessThanOrEqual(held.player.position.y - h0 + 0.01);
  });

  /** A 2 m/s pull sampled once per display frame into 60 Hz ticks, as GameClient does it. */
  function releaseSpeed(displayHz: number, stroke: (u: number) => number, seconds: number, letGoAt: number): number {
    const { player, intent } = holding();
    const hand = handOf(intent);
    const from = hand.pos.y;
    let t = 0;
    let owed = 0;
    for (;;) {
      t += 1 / displayHz;
      owed += 1 / displayHz;
      hand.pos.y = from - stroke(Math.min(t, letGoAt * seconds) / seconds);
      hand.grip = t < letGoAt * seconds ? 1 : 0;
      while (owed >= DT) {
        owed -= DT;
        run(player, ctx, intent, 1);
        if (hand.grip === 0) return player.velocity.y;
      }
    }
  }

  it('lets go at nearly the same speed whatever the headset refresh rate', () => {
    // A steady 2 m/s pull. The last tick alone read it as 0.93–2.27 m/s at 90 Hz and 21 % slow at
    // 72, because a tick holds one frame of motion or two; the mean of the last 100 ms is within
    // 10 % at every rate and phase measured. The Gorilla Tag lab asks for 5 %: what is left is the
    // frame that straddles the release, which only interpolating poses to the tick can remove.
    const steady = (u: number) => 0.5 * u;
    const at60 = releaseSpeed(60, steady, 0.25, 1);
    for (const hz of [72, 80, 90, 120, 144]) {
      for (let phase = 0; phase < 1; phase += 0.1) {
        const speed = releaseSpeed(hz, steady, 0.25 + phase / hz, 1);
        expect(Math.abs(speed - at60) / at60, `${hz} Hz, phase ${phase.toFixed(1)}`).toBeLessThan(0.1);
      }
    }
  });

  it('keeps the stroke when the hand lets go as it slows, which is when a real hand lets go', () => {
    // A 0.3 s stroke that eases in and out. Released at its end, the last tick saw a hand
    // already stopping and kept −0.28 m/s: a full stroke with nothing to show for it.
    const eased = (u: number) => (0.6 * (1 - Math.cos(Math.PI * u))) / 2;
    expect(releaseSpeed(90, eased, 0.3, 1)).toBeGreaterThan(0.8);
  });
});

/**
 * The punch button, on the two platforms that have one.
 *
 * `resolvePunches` decides a punch purely from hand velocity — it has to, because in VR the
 * tracked hand *is* the punch and there is no button to read. The comment there promised that
 * "on PC/Mobile the platform layer synthesises a hand thrust when the punch button is pressed",
 * and nothing anywhere did it: `Buttons.PunchLeft` and `Buttons.PunchRight` were set by the PC and
 * mobile input layers and read by no one.
 *
 * Measured in the real simulation before this existed — two players toe to toe for five seconds,
 * one holding the punch button — the victim finished on 100.0 of 100 health. Holding *grab*
 * instead took them to 84.3, because grab is what extends the arm. Melee on two of three platforms
 * was impossible with the button meant for it and an accident on the climbing button, in a game
 * with a boxing mode and a mode whose every catch starts a fistfight.
 */
describe('the punch button on PC and mobile', () => {
  function standing(): { player: PlayerState; ctx: LocomotionContext; intent: InputIntent } {
    const world = testWorld();
    const ctx = makeContext(world);
    const player = createPlayerState({ id: 'p', position: vec3(0, 1, 0) });
    const intent = createIntent();
    intent.headHeight = 1.6;
    // Settle onto the floor before measuring anything.
    run(player, ctx, intent, 30);
    return { player, ctx, intent };
  }

  /** Fastest the given hand moves relative to the body over `ticks` — what decides a punch. */
  function peakHandSpeed(player: PlayerState, ctx: LocomotionContext, intent: InputIntent, hand: 0 | 1, ticks: number): number {
    let peak = 0;
    for (let i = 0; i < ticks; i++) {
      ctx.tick++;
      stepPlayer(player, intent, ctx, DT);
      const h = player.hands[hand];
      if (!h) continue;
      peak = Math.max(
        peak,
        Math.hypot(h.velocity.x - player.velocity.x, h.velocity.y - player.velocity.y, h.velocity.z - player.velocity.z),
      );
    }
    return peak;
  }

  it('throws the hand fast enough to count as a punch', () => {
    const { player, ctx, intent } = standing();
    intent.buttons = Buttons.PunchRight;
    // DEFAULT_COMBAT.punchSpeed is 3.4 m/s; below it the resolver ignores the hand entirely.
    expect(peakHandSpeed(player, ctx, intent, 1, 30)).toBeGreaterThan(3.4);
  });

  it('does nothing at all without the button', () => {
    const { player, ctx, intent } = standing();
    intent.buttons = 0;
    expect(peakHandSpeed(player, ctx, intent, 1, 30)).toBeLessThan(3.4);
  });

  it('throws the hand the button asked for and not the other one', () => {
    const { player, ctx, intent } = standing();
    intent.buttons = Buttons.PunchLeft;
    const left = peakHandSpeed(player, ctx, intent, 0, 30);
    const { player: p2, ctx: c2, intent: i2 } = standing();
    i2.buttons = Buttons.PunchLeft;
    const right = peakHandSpeed(p2, c2, i2, 1, 30);
    expect(left).toBeGreaterThan(3.4);
    expect(right).toBeLessThan(3.4);
  });

  it('reaches further than a held grab, which is what used to be the only melee', () => {
    const forward = (buttons: number): number => {
      const { player, ctx, intent } = standing();
      intent.buttons = buttons;
      let furthest = 0;
      for (let i = 0; i < 30; i++) {
        ctx.tick++;
        stepPlayer(player, intent, ctx, DT);
        const h = player.hands[1];
        if (!h) continue;
        furthest = Math.max(furthest, Math.hypot(h.world.x - player.position.x, h.world.z - player.position.z));
      }
      return furthest;
    };
    expect(forward(Buttons.PunchRight)).toBeGreaterThan(forward(Buttons.GrabRight));
  });

  it('punches where the player is looking, so a non-VR player can aim for the head', () => {
    /**
     * Without this every non-VR punch is a body shot, which hands VR the 1.6x head multiplier as a
     * permanent platform advantage in the two modes built on fighting. Positive pitch is up: the
     * mouse handler accumulates `pitch - movementY`, and the camera builds its forward vector as
     * `sin(pitch)` on Y.
     */
    // The height of the fist *at full extension* — not the highest it ever gets, which is the
    // resting pose between throws and is identical whichever way the punch was aimed.
    const fistHeightAtFullReach = (pitch: number): number => {
      const { player, ctx, intent } = standing();
      intent.buttons = Buttons.PunchRight;
      intent.lookPitch = pitch;
      let furthest = 0;
      let height = 0;
      for (let i = 0; i < 30; i++) {
        ctx.tick++;
        stepPlayer(player, intent, ctx, DT);
        const h = player.hands[1];
        if (!h) continue;
        const reach = Math.hypot(h.world.x - player.position.x, h.world.z - player.position.z);
        if (reach > furthest) {
          furthest = reach;
          height = h.world.y - player.position.y;
        }
      }
      return height;
    };
    expect(fistHeightAtFullReach(0.7)).toBeGreaterThan(fistHeightAtFullReach(0));
    expect(fistHeightAtFullReach(-0.7)).toBeLessThan(fistHeightAtFullReach(0));
  });

  /**
   * A swing that misses used to be silent in every channel.
   *
   * `combat.ts` emits `punchHit` only when a punch *connects*. Measured toe to toe, holding the
   * button for 20 s: **87 swings thrown, 3 landed** — so 84 of 87 produced no sound, no pulse and
   * nothing on the HUD. On a button platform that makes a whiff indistinguishable from a button
   * that is not bound, and `GameClient.playHaptics` had carried a `case 'punch':` label for an
   * event nothing in the game ever emitted.
   */
  describe('announces the swing itself, not only the ones that land', () => {
    it('emits one punch event per throw, naming the fist', () => {
      const { player, ctx, intent } = standing();
      ctx.events.drain();
      intent.buttons = Buttons.PunchRight;
      ctx.tick++;
      stepPlayer(player, intent, ctx, DT);
      const events = ctx.events.drain().filter((e) => e.type === 'punch');
      expect(events).toHaveLength(1);
      expect(events[0]?.playerId).toBe('p');
      expect(events[0]?.data).toBe('right');
    });

    it('throws at the throw cadence, not once per tick', () => {
      // PUNCH_EXTEND + PUNCH_RETRACT is 0.22 s, so a second of holding is about 4-5 swings. A
      // per-tick emit would be 60. This is the same `ready()` gate that already makes mashing
      // pointless, which is why the cue cannot outrun the animation it belongs to.
      const { player, ctx, intent } = standing();
      ctx.events.drain();
      intent.buttons = Buttons.PunchRight;
      run(player, ctx, intent, 60);
      const thrown = ctx.events.drain().filter((e) => e.type === 'punch').length;
      expect(thrown).toBeGreaterThan(2);
      expect(thrown).toBeLessThan(8);
    });

    it('stays silent while the player is only hopping', () => {
      /**
       * The regression this exists for. The obvious place to emit was the moment hand speed
       * crosses `DEFAULT_COMBAT.punchSpeed` in `resolvePunches` — and that is not a punch:
       * measured over 60 s of boxing with the punch buttons masked off entirely, a player's
       * procedurally-placed hands cross that threshold **1056 times**, purely from hopping.
       * Masking the buttons changed the count by zero, which is what proved the crossings had
       * nothing to do with punching. A cue there would be a seventeen-a-second buzz.
       */
      const { player, ctx, intent } = standing();
      ctx.events.drain();
      let fastHandTicks = 0;
      for (let i = 0; i < 180; i++) {
        intent.buttons = i % 30 === 0 ? Buttons.Jump : 0;
        ctx.tick++;
        stepPlayer(player, intent, ctx, DT);
        for (const hand of player.hands) {
          const speed = Math.hypot(
            hand.velocity.x - player.velocity.x,
            hand.velocity.y - player.velocity.y,
            hand.velocity.z - player.velocity.z,
          );
          if (speed >= DEFAULT_COMBAT.punchSpeed) fastHandTicks++;
        }
      }
      const types = typesOf(ctx);
      expect(types).toContain('jump');
      // The hands really do outrun the punch threshold while hopping — otherwise this test would
      // pass for the wrong reason, proving only that the probe never provoked the case.
      expect(fastHandTicks).toBeGreaterThan(0);
      expect(types).not.toContain('punch');
    });

    it('stays silent for a VR player, whose arm is the punch', () => {
      // `startPunchThrows` returns early on tracked hands, so there is no button press to
      // announce. A headset player already knows they swung: they swung.
      const { player, ctx, intent } = standing();
      ctx.events.drain();
      intent.hands = [createHandIntent(), createHandIntent()];
      for (const hand of intent.hands) {
        hand.tracked = true;
        hand.pos.x = 0.3;
        hand.pos.y = 1;
        hand.pos.z = 0.2;
      }
      intent.buttons = Buttons.PunchRight;
      run(player, ctx, intent, 30);
      expect(typesOf(ctx)).not.toContain('punch');
    });
  });

  it('leaves a VR player’s tracked hands alone', () => {
    /**
     * A headset punches by moving its arm. Synthesising a thrust on top of that would let a VR
     * player punch with a button *and* their hand, which is both a cross-play fairness problem and
     * a hand that visibly teleports away from the controller.
     */
    const { player, ctx, intent } = standing();
    intent.hands = [createHandIntent(), createHandIntent()];
    for (const hand of intent.hands) {
      hand.tracked = true;
      hand.pos.x = 0.3;
      hand.pos.y = 1;
      hand.pos.z = 0.2;
    }
    intent.buttons = Buttons.PunchRight;
    run(player, ctx, intent, 20);
    const h = player.hands[1] as NonNullable<(typeof player.hands)[1]>;
    expect(h.tracked).toBe(true);
    // No throw is even armed, which matters beyond the pose: a controller is allowed to drop out
    // mid-press (asleep, or out of the headset's view), and a throw armed while tracked would fire
    // itself on the frame the hand goes untracked.
    expect(h.punchThrow).toBe(0);
    // Still exactly where the controller says it is, 0.2 m in front at the pose given.
    expect(Math.hypot(h.world.x - player.position.x, h.world.z - player.position.z)).toBeCloseTo(
      Math.hypot(0.3, 0.2),
      4,
    );
  });

  /**
   * One punch button has to reach both fists.
   *
   * PC and mobile have a single punch button and the bit it sends says `PunchRight`, so a held
   * button used to fight one-handed and stand idle through every cooldown, while a headset player
   * throws with two tracked hands and a bot flips a coin between its own. Measured toe to toe over
   * eight seconds in the real simulation: one hand landed **13** punches, two landed **20** — a
   * matchup decided by which device someone owns, in the two modes built entirely on punching.
   * Over forty seconds after this, all three input styles land exactly 102.
   */
  it('keeps punching with the other fist while the named one recovers', () => {
    const { player, ctx, intent } = standing();
    const [left, right] = player.hands as [HandState, HandState];

    // `punchCooldown` is set by `combat.ts` when a punch resolves, never by locomotion, so a
    // recovering fist only exists here if it is put there.
    right.punchCooldown = 0.3;
    intent.buttons = Buttons.PunchRight;
    run(player, ctx, intent, 1);

    expect(right.punchThrow, 'the recovering fist threw anyway').toBe(0);
    expect(left.punchThrow, 'the free fist stood idle through the whole cooldown').toBeGreaterThan(0);
  });

  it('throws one fist at a time rather than windmilling both', () => {
    /**
     * The first version of the fallback fired the moment the named hand was *unavailable*, which
     * included being mid-throw. Measured in the real simulation, that put both arms out one tick
     * apart and kept them out for as long as the button was held — `R@0 L@1`, a two-fisted
     * windmill and nothing like a boxer. Waiting for the named fist to finish its throw is what
     * makes it a jab: the same measurement then reads `R@0 L@98 R@113 L@129`, one arm at a time.
     */
    const { player, ctx, intent } = standing();
    const [left, right] = player.hands as [HandState, HandState];

    intent.buttons = Buttons.PunchRight;
    run(player, ctx, intent, 1);
    expect(right.punchThrow, 'the named fist did not throw').toBeGreaterThan(0);

    // Still extending. The other fist must wait its turn rather than join in.
    run(player, ctx, intent, 1);
    expect(left.punchThrow, 'the second fist joined a throw already in flight').toBe(0);
  });
});

/**
 * `HandState.world`/`prevWorld` default to the world origin and were left untouched by a
 * respawn, so the tick a hand's pose is first computed — at spawn, and again the tick right
 * after every respawn, since falling and respawning is normal and constant in this game — used
 * to read as `(new position − stale position) / dt`: hundreds of metres per second from nothing
 * but a teleport, with no player input at all. That trivially cleared `resolvePunches`' 3.4 m/s
 * punch threshold and `applyPalmPush`'s launch-off-a-wall trigger. `HandState.posed` snaps
 * `prevWorld` to the freshly computed `world` on that one tick instead, and `respawnPlayer`
 * clears it so the guard re-arms on every respawn, not only the first spawn.
 */
describe('hand velocity does not spike across a teleport', () => {
  it('reads as stationary on the very first tick a hand is ever posed, far from the origin', () => {
    const world = testWorld();
    const ctx = makeContext(world);
    const player = createPlayerState({ id: 'h1', position: vec3(40, 10, -30) });
    const intent = createIntent();
    intent.headHeight = 1.6;
    stepPlayer(player, intent, ctx, DT);
    for (const hand of player.hands) {
      expect(Math.hypot(hand.velocity.x, hand.velocity.y, hand.velocity.z)).toBeLessThan(1);
    }
  });

  it('reads as stationary on the tick right after a respawn teleports the body away', () => {
    const world = testWorld();
    const ctx = makeContext(world);
    const player = createPlayerState({ id: 'h2', position: vec3(0, 0.5, 0) });
    const intent = createIntent();
    intent.headHeight = 1.6;
    run(player, ctx, intent, 10); // settle normally, so `posed` is already true on both hands

    respawnPlayer(player, vec3(-40, 12, 35), ctx.tick); // a real respawn: far away, instantly
    ctx.tick++;
    stepPlayer(player, intent, ctx, DT);
    for (const hand of player.hands) {
      expect(Math.hypot(hand.velocity.x, hand.velocity.y, hand.velocity.z)).toBeLessThan(1);
    }
  });

  it('never reads a post-respawn tick as a punch', () => {
    // The concrete failure mode: a phantom full-power hit on anyone standing near the new spawn
    // point, through no action of the respawning player at all.
    const world = testWorld();
    const ctx = makeContext(world);
    const player = createPlayerState({ id: 'h3', position: vec3(0, 0.5, 0) });
    const intent = createIntent();
    intent.headHeight = 1.6;
    run(player, ctx, intent, 10);

    respawnPlayer(player, vec3(-40, 12, 35), ctx.tick);
    ctx.tick++;
    stepPlayer(player, intent, ctx, DT);
    const hand = player.hands[0] as HandState;
    const relativeSpeed = Math.hypot(
      hand.velocity.x - player.velocity.x,
      hand.velocity.y - player.velocity.y,
      hand.velocity.z - player.velocity.z,
    );
    expect(relativeSpeed).toBeLessThan(DEFAULT_COMBAT.punchSpeed);
  });
});
