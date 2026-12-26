import { clamp01 } from '../math/scalar.js';
import type { Vec3 } from '../math/vec3.js';
import { v3length, v3set, vec3 } from '../math/vec3.js';
import type { InputIntent } from '../input/intent.js';
import { Buttons, hasButton } from '../input/intent.js';
import { DEFAULT_MOVE_PARAMS } from '../physics/character.js';
import { makeSurfaceQueryResult } from '../physics/types.js';
import type { PhysicsWorld } from '../physics/world.js';
import type { SimEventQueue } from '../sim/events.js';
import type { PoolDef } from '../world/level.js';
import type { HandState, PlayerState } from './state.js';
import { gravityOf, onArms } from './state.js';

/**
 * Deep water (`LevelDef.pools`). Shallow water is a slippery floor, as it always was; this is the
 * kind you are *in*.
 *
 * Whether somebody is swimming is a function of where they are and nothing else, worked out fresh
 * every tick, so nothing about it is on the wire: a client rewound to a snapshot is in the same
 * water the server put it in.
 */

/**
 * Water this share of the way up to the eyes is swum in. Shallower is wading: ordinary ground, ordinary
 * movement. A share and not a depth, or a player whose eyes are 0.8 m up would wade in over their head.
 */
const SWIM_SHARE_OF_HEAD = 0.6;
/** How far under the surface this player's feet are when they start to swim, in metres. */
export function swimDepth(player: PlayerState): number {
  return headOffset(player) * SWIM_SHARE_OF_HEAD;
}
/** How far a still swimmer's eyes ride above the surface. */
const FLOAT_CLEARANCE = 0.25;
/** The stick's top speed in water, as a share of a run (`maxSpeed`): 3.6 m/s against 7.2. */
const SWIM_SHARE = 0.5;
/** The fastest arm strokes push a body, as a share of a run. Never above it, whatever a client sends. */
export const STROKE_SHARE = 0.7;
/** How hard the stick pushes in water, m/s². The ground's is 42. */
const SWIM_ACCEL = 12;
/** The water's hold on a body: per second, and per metre. */
const DRAG_LINEAR = 1;
const DRAG_QUADRATIC = 0.35;
/** What a palm pushes: m/s² of body per (m/s)² of palm. */
const STROKE = 1.3;
/** Upward pull on a body wholly under, m/s². */
const BUOYANCY = 3;
/** How fast somebody swimming level under water drifts back up, m/s: staying down is steered, or `Crouch`. */
const DRIFT_UP = 1;
/** Extra vertical damping with the head out, per second: a floating body bobs once or twice, not for ever. */
const BOB_DAMPING = 4;
/** A body meeting the water slower than this does not splash. */
const SPLASH_SPEED = 2;
/**
 * The hardest a fall into water ever lands, in the `land` event's m/s. Under the camera dip that
 * matters, the heavy haptic pulse (12) and the stagger (17): water is what you jump into.
 */
export const SPLASH_MAX = 8;
/** A bank up to this far over the surface is one to hop out on, not a wall to bounce off. */
const BANK_HEIGHT = 0.6;

const _step = vec3();
const _at = vec3();
const _wall = makeSurfaceQueryResult();

/** Seconds of breath in a full bar, how fast it comes back at the surface (per second), and how much is enough to dive on. */
export const BREATH_SECONDS = 20;
const BREATH_BACK = 30;
const BREATH_ENOUGH = 30;
/** How fast a hand has to go through the surface to throw it, m/s, how near the surface it has to be, and how often. */
const THROW_SPEED = 2.6;
const THROW_REACH = 0.35;
const THROW_EVERY = 0.35;

/**
 * A palm or a fist driven along the surface throws water ahead of it — at a friend, which is the
 * whole use of it. A tracked hand is judged by its own speed against the body, so swimming past is
 * not splashing; a button player's punch in the water is the same gesture.
 */
export function throwWater(player: PlayerState, ctx: { pools?: readonly PoolDef[]; events: SimEventQueue; tick: number }): void {
  if (!ctx.pools || player.splashTimer > 0) return;
  for (const hand of player.hands) {
    if (!(hand.tracked || hand.striking) || hand.anchored || hand.jumped) continue;
    if (v3length(hand.localVelocity) < THROW_SPEED || Math.hypot(hand.velocity.x, hand.velocity.z) < THROW_SPEED) continue;
    const pool = poolAt(ctx.pools, hand.world.x, hand.world.y, hand.world.z);
    if (!pool || Math.abs(pool.surfaceY - hand.world.y) > (hand.tracked ? THROW_REACH : 0.9)) continue;
    player.splashTimer = THROW_EVERY;
    v3set(_at, hand.world.x, pool.surfaceY, hand.world.z);
    ctx.events.emit('splash', player.id, _at, ctx.tick, v3length(hand.velocity), { data: Math.atan2(hand.velocity.x, hand.velocity.z) });
    return;
  }
}

/** The pool whose footprint holds this point, down to its bed. */
export function poolAt(pools: readonly PoolDef[] | undefined, x: number, y: number, z: number): PoolDef | null {
  if (!pools) return null;
  for (const pool of pools) {
    if (x > pool.minX && x < pool.maxX && z > pool.minZ && z < pool.maxZ && y > pool.bottomY - 0.5) return pool;
  }
  return null;
}

/** How far under a pool's surface a point is, in metres; 0 or less out of the water. */
export function depthAt(pools: readonly PoolDef[] | undefined, p: Vec3): number {
  const pool = poolAt(pools, p.x, p.y, p.z);
  return pool ? pool.surfaceY - p.y : 0;
}

export function isSwimming(pools: readonly PoolDef[] | undefined, player: PlayerState): boolean {
  return depthAt(pools, player.position) > swimDepth(player);
}

/**
 * Feet in a pool, or no higher over it than a bank: a swimmer hopping out is pressed against the
 * bank with jump held, which is a wall jump — straight back into the middle of the pool.
 */
export function atPoolEdge(pools: readonly PoolDef[] | undefined, position: Vec3): boolean {
  const pool = poolAt(pools, position.x, position.y, position.z);
  return pool !== null && position.y < pool.surfaceY + BANK_HEIGHT;
}

/** The eyes' height over the feet: a headset's real one, or the animal's. */
export function headOffset(player: PlayerState): number {
  return onArms(player) ? player.headHeight : player.height * player.config.headHeightRatio;
}

/**
 * How far a hand moved relative to the body this tick, in world axes. Not `localVelocity`: that is
 * in the body's own frame, which turns with it, so a snap turn swinging a held hand 0.4 m through
 * the world reads there as no motion at all. Body yaw is the headset's yaw plus the comfort turn,
 * and a hand is sent relative to it, so turning your head moves no hand here; only the snap does.
 */
export function handStep(out: Vec3, hand: HandState, prevYaw: number, yaw: number): Vec3 {
  const c0 = Math.cos(prevYaw);
  const s0 = Math.sin(prevYaw);
  const c1 = Math.cos(yaw);
  const s1 = Math.sin(yaw);
  const l0 = hand.prevLocal;
  const l1 = hand.local;
  // `localToWorld`'s axes at each yaw: right (-cos, 0, sin), forward (sin, 0, cos).
  return v3set(
    out,
    -c1 * l1.x + s1 * l1.z - (-c0 * l0.x + s0 * l0.z),
    l1.y - l0.y,
    s1 * l1.x + c1 * l1.z - (s0 * l0.x + c0 * l0.z),
  );
}

/**
 * One tick of swimming: drag, buoyancy, the stick, the arms. Stands in for ground and air
 * movement while `player.swimming`; a hand holding the bank or a climb still comes first, as it
 * does on land.
 */
export function swim(
  player: PlayerState,
  intent: InputIntent,
  ctx: { world: PhysicsWorld; pools?: readonly PoolDef[]; events: SimEventQueue; tick: number },
  prevYaw: number,
  forward: Vec3,
  right: Vec3,
  dt: number,
): void {
  const cfg = player.config;
  const v = player.velocity;
  const depth = depthAt(ctx.pools, player.position);
  const headY = headOffset(player);
  const under = depth > headY;

  // Nothing in the water charges a hop, sprints or crouches; it is where stamina comes back.
  player.crouching = false;
  player.sprinting = false;
  player.charge = 0;
  player.chargeHeld = false;
  // Breath is stamina: already on the wire, already predicted, and already the thing that runs out.
  // Spent, a swimmer is `winded` and comes up — nobody drowns, but nobody can sit on the bed for a
  // whole round either, which is what a hiding place with no price was.
  player.stamina = Math.max(0, Math.min(100, player.stamina + (under ? -100 / BREATH_SECONDS : BREATH_BACK) * dt));
  if (player.stamina <= 0) player.winded = true;
  else if (player.stamina >= BREATH_ENOUGH) player.winded = false;
  const gasping = player.winded && under;
  if (!onArms(player)) player.height += (cfg.standHeight - player.height) * Math.min(1, dt * 12);

  // Implicit, so no speed and no tick length can make the drag overshoot into pushing back.
  const drag = 1 / (1 + (DRAG_LINEAR + DRAG_QUADRATIC * v3length(v)) * dt);
  v3set(v, v.x * drag, v.y * drag, v.z * drag);
  if (!under) v.y /= 1 + BOB_DAMPING * dt;

  // Weight against the water shoved aside: none of it holds a body up at the surface, all of it at
  // the depth where the eyes ride `FLOAT_CLEARANCE` clear, and a little to spare below that.
  const rest = Math.max(headY * SWIM_SHARE_OF_HEAD + 0.1, headY - FLOAT_CLEARANCE);
  v.y += (depth < rest ? gravityOf(player) * (depth / rest - 1) : Math.min(BUOYANCY, (depth - rest) * 12)) * dt;

  // The same three effects that take control away on land. Frozen floats, and only floats.
  const status = player.gadgets;
  if (status.frozen > 0) {
    v.x = 0;
    v.z = 0;
    return;
  }
  const snare = status.snared > 0 ? 1 - status.snareSlow : 1;
  const control = (player.staggerTimer > 0 ? cfg.staggerControl : 1) * snare;

  const jump = hasButton(intent.buttons, Buttons.Jump);
  const dive = hasButton(intent.buttons, Buttons.Crouch) && !player.winded;
  const rise = (jump || gasping) && under && !dive;
  // Under the surface forward is where the player looks; on it, along it, or looking down at
  // somebody below would put the swimmer's own face in the water.
  const pitch = under && !gasping ? player.pitch : 0;
  let wx = right.x * intent.moveX + forward.x * Math.cos(pitch) * intent.moveZ;
  let wy = dive ? -1 : rise ? 1 : Math.sin(pitch) * intent.moveZ;
  let wz = right.z * intent.moveX + forward.z * Math.cos(pitch) * intent.moveZ;
  const len = Math.hypot(wx, wy, wz);
  if (len > 0.02) {
    const s = (cfg.maxSpeed * SWIM_SHARE * snare) / Math.max(1, len);
    // Towards the velocity asked for, in a straight line: that never leaves the speed above both
    // what it was and what was asked, so there is no strafing to be had here as there was in the air.
    wx = wx * s - v.x;
    // Level under water drifts up. Held at the depth instead, a player who fell in and pushed forward
    // — every bot, and anyone who has not looked down on purpose — crossed the whole pool on its bed.
    wy = under || dive ? wy * s + (dive || rise ? 0 : DRIFT_UP * Math.cos(pitch) ** 4) - v.y : 0;
    wz = wz * s - v.z;
    const gap = Math.hypot(wx, wy, wz);
    const k = gap > 1e-6 ? Math.min(1, (SWIM_ACCEL * control * dt) / gap) : 0;
    v3set(v, v.x + wx * k, v.y + wy * k, v.z + wz * k);
  }

  stroke(player, ctx.pools, prevYaw, control, dt);

  if (jump && !under && besideWall(player, ctx.world, depth)) {
    // Out over the edge: a hop from against the bank, and nowhere else, so the surface is not a
    // trampoline and a leap is not a faster way across than swimming. As high as the bank asks for,
    // from however deep this body floats, with a hand's breadth or two for the water it leaves.
    v.y = Math.sqrt(2 * gravityOf(player) * (depth + BANK_HEIGHT + 0.3));
    player.jumpBufferTimer = 0;
    ctx.events.emit('jump', player.id, player.position, ctx.tick, 0, { material: 'water' });
  }
}

/**
 * Whether a swimmer at the surface is up against something with a side: a sheer bank, a rock. Asked
 * of the world a little under the surface rather than read from `touchingWall`, which is true only on
 * the ticks the solver pushes back — one in twelve for somebody pressed to a wall, so a tap of jump
 * at the edge usually did nothing.
 */
function besideWall(player: PlayerState, world: PhysicsWorld, depth: number): boolean {
  v3set(_at, player.position.x, player.position.y + depth - 0.3, player.position.z);
  world.closestSurface(_wall, _at, player.config.radius + 0.1);
  return _wall.hit && Math.abs(_wall.normal.y) < DEFAULT_MOVE_PARAMS.minGroundNormalY;
}

/**
 * An open hand moving through water pushes the body the other way.
 *
 * As the square of the palm's speed, which is what water does and what makes swimming possible at
 * all: pull hard and bring the hand back slowly, and the way back costs less than the pull earned.
 * Pushed in proportion instead, a stroke and its return would always cancel, however they were
 * swum. A closed fist slips through, and a hand in the air pushes nothing — both honest ways to
 * recover.
 *
 * The speed is the server's own, from consecutive poses against the body, never a client's number;
 * a pose jump has none (`HandState.jumped` leaves `localVelocity` zero, as does a hand that just
 * gained tracking), and anything over `maxHandSpeed` is a pose jump. What strokes may add up to is
 * capped all the same: a modified client can move a hand at 12 m/s every tick without ever tiring.
 */
function stroke(player: PlayerState, pools: readonly PoolDef[] | undefined, prevYaw: number, control: number, dt: number): void {
  const v = player.velocity;
  const limit = Math.max(v3length(v), player.config.maxSpeed * STROKE_SHARE * control);
  let stroked = false;
  for (const hand of player.hands) {
    if (!hand.tracked || hand.gripHeld || hand.anchored || v3length(hand.localVelocity) === 0) continue;
    if (depthAt(pools, hand.world) <= 0) continue;
    handStep(_step, hand, prevYaw, player.yaw);
    // step / dt is the speed; times its own length again, times dt: one dt is left over.
    const push = (STROKE * control * v3length(_step)) / dt;
    v3set(v, v.x - _step.x * push, v.y - _step.y * push, v.z - _step.z * push);
    stroked = true;
  }
  const speed = v3length(v);
  if (stroked && speed > limit) v3set(v, (v.x * limit) / speed, (v.y * limit) / speed, (v.z * limit) / speed);
}

/**
 * A body falling through a pool's surface: a `land` on water, which is already a splash to every
 * player's ears and eyes. Never more than `SPLASH_MAX`, however far the fall, and the pool's bed
 * says nothing — a swimmer touching it is not landing on anything. `data` is the fall's real speed,
 * which is how big the splash is to look and sound: the body is let down gently, the water is not.
 */
export function splash(
  player: PlayerState,
  ctx: { pools?: readonly PoolDef[]; events: SimEventQueue; tick: number },
  fromY: number,
  fallSpeed: number,
): void {
  if (fallSpeed < SPLASH_SPEED) return;
  const p = player.position;
  const pool = poolAt(ctx.pools, p.x, p.y, p.z);
  if (!pool || fromY < pool.surfaceY || p.y >= pool.surfaceY) return;
  v3set(_at, p.x, pool.surfaceY, p.z);
  ctx.events.emit('land', player.id, _at, ctx.tick, Math.min(SPLASH_MAX, fallSpeed), { material: 'water', data: Math.round(fallSpeed * 10) / 10 });
}

/** The share of a ball of radius `r` centred at `p` that is under water, 0..1. */
export function submergedShare(pools: readonly PoolDef[] | undefined, p: Vec3, r: number): number {
  const pool = poolAt(pools, p.x, p.y, p.z);
  return pool ? clamp01((pool.surfaceY - p.y + r) / (2 * r)) : 0;
}
