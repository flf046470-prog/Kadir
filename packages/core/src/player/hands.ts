import { clamp } from '../math/scalar.js';
import type { Vec3 } from '../math/vec3.js';
import { v3copy, v3dot, v3length, v3set, vec3 } from '../math/vec3.js';
import { DEFAULT_MOVE_PARAMS } from '../physics/character.js';
import type { PhysicsWorld } from '../physics/world.js';
import { SurfaceFlags, hasFlag, isGrabbable, makeRaycastResult, makeSurfaceQueryResult } from '../physics/types.js';
import type { RaycastResult, SurfaceProps, SurfaceQueryResult } from '../physics/types.js';
import type { SimEventQueue } from '../sim/events.js';
import type { HandState, PlayerState } from './state.js';
import { LEFT, PULL_WINDOW } from './state.js';
import { handStep } from './swim.js';

/**
 * What a player's hands do to the world: the way everybody gets about.
 *
 * A hand is solid. Put on something, it stays where it was put while the arm goes on moving, and
 * the body goes the other way — which is all there is to running, climbing, vaulting and stopping.
 * There are two holds, and they differ in one thing:
 *
 * - An **open palm pushes**. It takes hold of anything it touches, without a button, and carries the
 *   arm's motion along the surface and into it; lifted off, it is off. Nobody can hang from one.
 * - A **closed hand grips** what can be climbed, from a little way off, and pulls every way until it
 *   is opened.
 *
 * Every hold used to be a grip: a hand moved nobody unless it was squeezed shut within reach of
 * something, which is not how Gorilla Tag is played and not what a hand on the ground does.
 * Measured with a person's arms (`human.test.ts`), an open hand moved the player 0.00 m/s at any
 * height, however hard they pushed.
 */

export interface HandContext {
  world: PhysicsWorld;
  events: SimEventQueue;
  tick: number;
}

/** The middle of a hand this close to a surface is on it: a palm is 2 cm thick, a fist round a controller four. */
export const PALM = 0.04;
/** A palm goes on pushing until it is this far off what it was put on. An arm swings in an arc. */
export const PALM_OFF = 0.06;
/** And only this far once the arm is on its way back for the next stroke, which would undo this one. */
const COMING_OFF = 0.01;
/** A hand this close has something under it whether or not it is coming down on it. */
const ON = 0.01;
/** How fast a hand has to be coming at a surface to be put on it from a little way off, m/s. */
const ARRIVING = 0.1;
/** A body moving at least this fast has a stroke for a brushing hand to spoil, m/s… */
const SKIM_SPEED = 1.5;
/** …and an arm going down at more than this share of how fast it goes forward means it. */
const DUG_IN = 0.8;
/** A hand found deeper than this inside something did not arrive there by moving. */
const TOO_DEEP = 0.3;
/** A walkable face no higher than this over the feet is the ground being run on: pushed, never gripped. */
const GROUND_BAND = 0.5;
/** The friction under which a palm slides. Ice (0.35) and water (0.3) are under it; nothing else is. */
const HOLDS = 0.6;
/** How hard a sliding palm drags the body, in m/s² for a friction of 1: about three strokes to a run on ice. */
const SLIDE_DRAG = 40;
/** The fastest a sliding hand that is not pushing is eased out of what it is in, m/s. */
const EASE_OUT = 1.5;
/** A body dragged this far from a hand's hold has lost it. */
const ARM_LIMIT = 2.4;
/** The slowest arrival worth a knock. Below it a hand settling on a wall would tick like a clock. */
export const HAND_TAP_SPEED = 0.7;

const _surface: SurfaceQueryResult = makeSurfaceQueryResult();
const _ray: RaycastResult = makeRaycastResult();
const _from = vec3();
const _dir = vec3();
const _step = vec3();
const _point = vec3();
const _normal = vec3();

/** Take, keep and lose holds for this tick. */
export function updateHandHolds(player: PlayerState, ctx: HandContext, prevYaw: number, rewound: boolean): void {
  for (let i = 0; i < 2; i++) {
    const hand = player.hands[i] as HandState;
    if (hand.vine >= 0) continue; // on a rope, which is `stepVine`'s to keep or lose
    if (!hand.tracked) {
      // Hands the game places never hold anything here; the assisted climb handles those players.
      drop(hand);
      continue;
    }
    if (rewound && hand.anchored) resumeHold(player, ctx, hand);
    if (hand.anchored) {
      if (hand.open) keepPalm(player, ctx, i, prevYaw);
      else keepGrip(player, ctx, i);
    }
    // Being frozen takes a player's hands off the world as well as their feet: `updateHandPoses`
    // has already opened them.
    if (!hand.anchored && player.gadgets.frozen <= 0 && !takeGrip(player, ctx, i, prevYaw)) putPalm(player, ctx, i, prevYaw);
  }
}

/**
 * Move the body so that every hand with a hold is back where it took it. False if none of them had
 * enough of one to carry the body, which then moves as it would without them.
 *
 * A hold is fixed in the world, so whatever a hand does *relative to the body* the body does the
 * other way. Expressed as velocity rather than as a new position: the collide-and-slide pass then
 * applies it, so no pull drags a player through geometry.
 */
export function pullBody(player: PlayerState, prevYaw: number, gravity: number, dt: number): boolean {
  if (dt <= 0) return false;
  const cfg = player.config;
  const control = handControl(player);
  let holding = 0;
  let x = 0;
  let y = 0;
  let z = 0;
  let ux = 0;
  let uy = 0;
  let uz = 0;
  for (const hand of player.hands) {
    if (!hand.anchored || hand.vine >= 0 || hand.drag !== Infinity) continue;
    holding++;
    let ex = hand.anchor.x - hand.world.x;
    let ey = hand.anchor.y - hand.world.y;
    let ez = hand.anchor.z - hand.world.z;
    // A dazed or a snared player's hold creeps after the hand instead of holding.
    if (control < 1) {
      hand.anchor.x -= ex * (1 - control);
      hand.anchor.y -= ey * (1 - control);
      hand.anchor.z -= ez * (1 - control);
      ex *= control;
      ey *= control;
      ez *= control;
    }
    // What the arm itself did this tick, which is what letting go keeps. Not the correction: that
    // also holds whatever the body owes for arriving, and a player who landed on their hands and
    // lifted them was thrown back up at the speed they had come down.
    handStep(_step, hand, prevYaw, player.yaw);
    let sx = -_step.x * control;
    let sy = -_step.y * control;
    let sz = -_step.z * control;
    if (hand.open) {
      const n = hand.normal;
      const into = Math.min(0, sx * n.x + sy * n.y + sz * n.z);
      sx -= into * n.x;
      sy -= into * n.y;
      sz -= into * n.z;
    }
    x += ex;
    y += ey;
    z += ez;
    ux += sx;
    uy += sy;
    uz += sz;
  }
  if (holding === 0) {
    for (const hand of player.hands) if (hand.anchored && hand.vine < 0) slide(player, hand, prevYaw, control, dt);
    return false;
  }

  // Two hands that disagree share the body between them.
  const strength = (cfg.pushForce * (holding === 2 ? cfg.handTwoHandMultiplier : 1)) / holding;
  // No faster than a hand: a body held up against a wall builds an error it could then release all
  // at once, and a spoofed hand moving just under `maxHandSpeed` every tick must buy no more than a
  // real one moving that fast.
  const len = Math.hypot(x, y, z) * strength;
  const s = strength * (len > cfg.maxHandSpeed * dt ? (cfg.maxHandSpeed * dt) / len : 1);
  v3set(player.velocity, (x * s) / dt, (y * s) / dt, (z * s) / dt);

  // Held players still sag a little if they hang without pulling: enough to keep hanging from
  // feeling weightless, not enough to rip the hold off.
  player.velocity.y -= gravity * 0.08 * dt;
  player.grounded = false;
  player.coyoteTimer = cfg.coyoteTime;

  // A pose jump moved nobody this tick, so it says nothing about how fast the arms were going.
  if (player.hands[0].jumped || player.hands[1].jumped) return true;
  v3set(player.pull[player.pullCount % PULL_WINDOW] as Vec3, (ux * strength) / dt, (uy * strength) / dt, (uz * strength) / dt);
  player.pullCount++;
  return true;
}

/**
 * A palm on something that will not hold it: ice, water, a smooth wall. It drags the body towards
 * its own speed as hard as the surface lets it, and pushes it straight off the surface with all the
 * arm has. The body keeps its weight, so a hand on a smooth cliff holds nobody up.
 */
function slide(player: PlayerState, hand: HandState, prevYaw: number, control: number, dt: number): void {
  const v = player.velocity;
  const n = hand.normal;
  handStep(_step, hand, prevYaw, player.yaw);
  // The velocity that would keep this hand still on the surface, less the body's own; along it only.
  let x = -_step.x / dt - v.x;
  let y = -_step.y / dt - v.y;
  let z = -_step.z / dt - v.z;
  const across = x * n.x + y * n.y + z * n.z;
  x -= across * n.x;
  y -= across * n.y;
  z -= across * n.z;
  const gap = Math.hypot(x, y, z);
  const k = gap > 1e-6 ? Math.min(1, (hand.drag * control * dt) / gap) : 0;
  const out = Math.max(0, (hand.anchor.x - hand.world.x) * n.x + (hand.anchor.y - hand.world.y) * n.y + (hand.anchor.z - hand.world.z) * n.z);
  // Off the surface as fast as the arm is pushing, no further than it went in, and otherwise only
  // eased out of it: this body keeps the speed it is given, and all of the depth in one tick would
  // throw it over the trees. A hand that went 1 cm into the river at the end of a swing did.
  const arm = Math.min(player.config.maxHandSpeed, out / dt, -(_step.x * n.x + _step.y * n.y + _step.z * n.z) / dt);
  const push = out > 0 ? Math.max(0, Math.max(arm, Math.min(out * 10, EASE_OUT)) - (v.x * n.x + v.y * n.y + v.z * n.z)) : 0;
  v3set(v, v.x + x * k + n.x * push, v.y + y * k + n.y * push, v.z + z * k + n.z * push);
  // The hold is wherever along the surface the hand now is.
  v3set(hand.anchor, hand.world.x + n.x * out, hand.world.y + n.y * out, hand.world.z + n.z * out);
}

/**
 * Letting go: keep the mean of the recent pull, not the last tick of it, and a little more than the
 * arm put in (`armThrow`), up to `maxThrow`.
 */
export function releasePull(player: PlayerState): void {
  const n = Math.min(player.pullCount, PULL_WINDOW);
  if (n === 0) return;
  const v = v3set(player.velocity, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const p = player.pull[i] as Vec3;
    v3set(v, v.x + p.x / n, v.y + p.y / n, v.z + p.z / n);
  }
  player.pullCount = 0;
  const { armThrow, maxThrow } = player.config;
  const s = Math.min(armThrow, maxThrow / Math.max(v3length(v), 1e-6));
  v3set(v, v.x * s, v.y * s, v.z * s);
}

/** How much of a hold a dazed or a snared player's hands have. Freezing is taken care of before. */
function handControl(player: PlayerState): number {
  const { snared, snareSlow } = player.gadgets;
  return (player.staggerTimer > 0 ? player.config.staggerControl : 1) * (snared > 0 ? 1 - snareSlow : 1);
}

function drop(hand: HandState): void {
  hand.anchored = false;
  hand.open = false;
  hand.anchorCollider = -1;
}

function letGo(player: PlayerState, ctx: HandContext, i: number, speed: number, data = i === LEFT ? 'left' : 'right'): void {
  const hand = player.hands[i] as HandState;
  drop(hand);
  // An opened hand has let go, not pressed on: it pushes again once it has come off the surface.
  hand.touching = true;
  ctx.events.emit('release', player.id, hand.world, ctx.tick, speed, { data });
}

function keepGrip(player: PlayerState, ctx: HandContext, i: number): void {
  const hand = player.hands[i] as HandState;
  if (!hand.gripHeld) {
    letGo(player, ctx, i, v3length(hand.velocity));
    return;
  }
  if (hand.jumped) {
    // The pose jumped while holding on. Keep holding only if the hand landed somewhere it could have
    // gripped, and hold it *there*: correcting back to the old hold is what threw players.
    ctx.world.closestSurface(_surface, hand.world, player.config.handGrabRadius, true);
    if (!_surface.hit) {
      letGo(player, ctx, i, 0);
      return;
    }
    v3copy(hand.anchor, hand.world);
    hand.anchorCollider = _surface.colliderIndex;
  }
  if (outOfReach(player, hand)) letGo(player, ctx, i, 0, 'stretch');
}

function keepPalm(player: PlayerState, ctx: HandContext, i: number, prevYaw: number): void {
  const hand = player.hands[i] as HandState;
  const n = hand.normal;
  if (player.gadgets.frozen > 0 || hand.jumped || outOfReach(player, hand)) {
    drop(hand);
    hand.touching = !hand.jumped;
    return;
  }
  // Along the surface, what the body could not follow last tick (a wall in its way) the palm has
  // slid: saved up instead, it came out as a lurch the moment the way was clear.
  carried(_from, player, hand, prevYaw);
  const lx = hand.anchor.x - _from.x;
  const ly = hand.anchor.y - _from.y;
  const lz = hand.anchor.z - _from.z;
  const behind = lx * n.x + ly * n.y + lz * n.z;
  hand.anchor.x -= lx - behind * n.x;
  hand.anchor.y -= ly - behind * n.y;
  hand.anchor.z -= lz - behind * n.z;
  const off = (hand.world.x - hand.anchor.x) * n.x + (hand.world.y - hand.anchor.y) * n.y + (hand.world.z - hand.anchor.z) * n.z;
  // Up off the surface the hold goes with the hand, so lifting it pulls nobody down; and coming
  // back it has that far to go before it pushes anybody.
  const shift = off > 0 ? off : -Math.min(hand.lift, -off);
  hand.lift += shift;
  hand.anchor.x += n.x * shift;
  hand.anchor.y += n.y * shift;
  hand.anchor.z += n.z * shift;
  if (hand.lift > PALM_OFF || (hand.lift > COMING_OFF && goingBack(player, hand, prevYaw))) {
    drop(hand);
    hand.touching = false;
    return;
  }
  // Closed on something it can grip, a palm becomes one, where it is.
  if (!hand.gripHeld || player.regripTimer > 0) return;
  ctx.world.closestSurface(_surface, hand.world, player.config.handGrabRadius, true);
  if (!_surface.hit || isGround(player, _surface.point, _surface.normal)) return;
  hand.open = false;
  hand.drag = Infinity;
  v3copy(hand.anchor, hand.world);
  hand.anchorCollider = _surface.colliderIndex;
  gripped(player, ctx, i);
}

/**
 * A hand reaching forward for the next stroke while the body runs on: brushing the ground on the way,
 * it slides, and takes hold when the arm turns to pull. Taken hold of at once it stopped the runner
 * dead, or threw them back, whenever an arm came round a little low. Dug in rather than brushed it
 * holds from the start, which is how to turn round.
 */
function skims(player: PlayerState, hand: HandState, prevYaw: number, n: Vec3): boolean {
  const v = player.velocity;
  if (Math.hypot(v.x, v.y, v.z) < SKIM_SPEED) return false;
  handStep(_step, hand, prevYaw, player.yaw);
  const down = -(_step.x * n.x + _step.y * n.y + _step.z * n.z);
  const x = _step.x + down * n.x;
  const y = _step.y + down * n.y;
  const z = _step.z + down * n.z;
  return x * v.x + y * v.y + z * v.z > 0 && down < Math.hypot(x, y, z) * DUG_IN;
}

/** Whether the arm now moves against the way it has been taking the body. */
function goingBack(player: PlayerState, hand: HandState, prevYaw: number): boolean {
  const n = Math.min(player.pullCount, PULL_WINDOW);
  if (n === 0) return false;
  handStep(_step, hand, prevYaw, player.yaw);
  let along = 0;
  for (let i = 0; i < n; i++) along -= v3dot(player.pull[i] as Vec3, _step);
  return along < 0;
}

/** Close a hand on whatever it can climb within reach of it. */
function takeGrip(player: PlayerState, ctx: HandContext, i: number, prevYaw: number): boolean {
  const hand = player.hands[i] as HandState;
  if (!hand.gripHeld || player.regripTimer > 0) return false;
  ctx.world.closestSurface(_surface, hand.world, player.config.handGrabRadius, true);
  if (!_surface.hit || isGround(player, _surface.point, _surface.normal)) return false;
  hand.anchored = true;
  hand.open = false;
  hand.drag = Infinity;
  hand.anchorCollider = _surface.colliderIndex;
  // The hold is where the hand closed, not the nearest point of the surface. A hand closes up to
  // `handGrabRadius` short of a wall, and holding the surface itself yanked the body that far in
  // one tick: 0.2 m short was a 12 m/s lurch of the camera on every such grab.
  v3copy(hand.anchor, hand.world);
  // A pose jump's `prevLocal` is snapped, but a snap turn's yaw is not: no sweep to keep.
  if (!hand.jumped) keepSweep(player, hand, prevYaw, _surface.normal);
  gripped(player, ctx, i);
  return true;
}

function gripped(player: PlayerState, ctx: HandContext, i: number): void {
  ctx.events.emit('grab', player.id, _surface.point, ctx.tick, 1, {
    material: _surface.surface.material,
    data: i === LEFT ? 'left' : 'right',
  });
}

/** Put a hand on whatever it has just reached, if it has reached anything. */
function putPalm(player: PlayerState, ctx: HandContext, i: number, prevYaw: number): void {
  const hand = player.hands[i] as HandState;
  if (hand.jumped) return;
  const { world } = ctx;
  const at = hand.world;
  world.closestSurface(_surface, at, PALM_OFF);
  if (!_surface.hit) hand.touching = false;

  // Where the arm had it a tick ago, from where the body is now: the way the hand came, which goes
  // clean through a plank at the speed of a slap.
  carried(_from, player, hand, prevYaw);
  const dx = at.x - _from.x;
  const dy = at.y - _from.y;
  const dz = at.z - _from.z;
  const len = Math.hypot(dx, dy, dz);
  let surface: SurfaceProps | null = null;
  let collider = -1;
  if (len > 1e-4) {
    v3set(_dir, dx / len, dy / len, dz / len);
    world.raycast(_ray, _from, _dir, len + PALM);
    if (_ray.hit && _ray.distance > 1e-4 && v3dot(_ray.normal, _dir) < 0 && takesPalm(_ray.surface, _ray.normal, _from, _ray.point)) {
      surface = _ray.surface;
      collider = _ray.colliderIndex;
      v3copy(_point, _ray.point);
      v3copy(_normal, _ray.normal);
    }
  }
  if (!surface && _surface.hit && _surface.distance <= PALM && takesPalm(_surface.surface, _surface.normal, _from, _surface.point)) {
    surface = _surface.surface;
    collider = _surface.colliderIndex;
    v3copy(_point, _surface.point);
    v3copy(_normal, _surface.normal);
  }
  if (!surface || hand.touching) return;

  const above = (at.x - _point.x) * _normal.x + (at.y - _point.y) * _normal.y + (at.z - _point.z) * _normal.z;
  const into = -v3dot(hand.velocity, _normal);
  if (above < -TOO_DEEP || above > PALM_OFF || (above > ON && into < ARRIVING) || skims(player, hand, prevYaw, _normal)) return;
  const depth = Math.max(0, PALM - above);
  hand.anchored = true;
  hand.open = true;
  hand.touching = true;
  hand.anchorCollider = collider;
  hand.lift = Math.max(0, above - PALM);
  hand.drag = dragOn(surface, _normal);
  v3copy(hand.normal, _normal);
  v3set(hand.anchor, at.x + _normal.x * depth, at.y + _normal.y * depth, at.z + _normal.z * depth);
  keepSweep(player, hand, prevYaw, _normal);

  // The knock that tells a headset player, and everybody near them, that a hand has met the world.
  if (into < HAND_TAP_SPEED) return;
  ctx.events.emit('handTap', player.id, _point, ctx.tick, into, {
    material: surface.material,
    data: i === LEFT ? 'left' : 'right',
  });
}

/**
 * Pick a hold up from a snapshot (`PlayerState.rewound`), which has where the hand holds
 * (`applySnapshot`) and not what on. The surface is still there to be asked.
 */
function resumeHold(player: PlayerState, ctx: HandContext, hand: HandState): void {
  ctx.world.closestSurface(_surface, hand.anchor, player.config.handGrabRadius + PALM_OFF);
  if (!_surface.hit) {
    drop(hand);
    return;
  }
  hand.open = !hand.gripHeld || !isGrabbable(_surface.surface) || isGround(player, _surface.point, _surface.normal);
  hand.touching = true;
  hand.anchorCollider = _surface.colliderIndex;
  hand.lift = clamp(_surface.distance - PALM, 0, PALM_OFF);
  hand.drag = hand.open ? dragOn(_surface.surface, _surface.normal) : Infinity;
  v3copy(hand.normal, _surface.normal);
}

/** Whether a surface can be pushed by a hand that came from `from`: a one-way ledge only from above. */
function takesPalm(surface: SurfaceProps, normal: Vec3, from: Vec3, point: Vec3): boolean {
  return !hasFlag(surface, SurfaceFlags.OneWay) || (normal.y > 0.7 && from.y >= point.y - PALM);
}

/**
 * How hard a palm on this surface can drag the body along it, in m/s²: as hard as it likes on anything
 * with a grain. On ice and water it slides, so speed there is built up over a few strokes and then
 * hardly lost. On a wall nobody may climb it drags nothing — pushing straight off it is all it is
 * good for, or every smooth cliff round a map would be a ladder.
 */
function dragOn(surface: SurfaceProps, normal: Vec3): number {
  if (normal.y < DEFAULT_MOVE_PARAMS.minGroundNormalY && !isGrabbable(surface)) return 0;
  return surface.friction >= HOLDS ? Infinity : surface.friction * SLIDE_DRAG;
}

/** The ground a player runs on, as against a ledge they hang from: a walkable face about their feet. */
function isGround(player: PlayerState, point: Vec3, normal: Vec3): boolean {
  return normal.y >= DEFAULT_MOVE_PARAMS.minGroundNormalY && point.y <= player.position.y + GROUND_BAND;
}

function outOfReach(player: PlayerState, hand: HandState): boolean {
  return (
    Math.hypot(
      hand.anchor.x - player.position.x,
      hand.anchor.y - (player.position.y + player.height * 0.6),
      hand.anchor.z - player.position.z,
    ) > ARM_LIMIT
  );
}

/** Where a hand was against the body at the start of the tick, set down where the body is now. */
function carried(out: Vec3, player: PlayerState, hand: HandState, prevYaw: number): Vec3 {
  const c = Math.cos(prevYaw);
  const s = Math.sin(prevYaw);
  const l = hand.prevLocal;
  // `localToWorld`'s axes at `prevYaw`: right (-cos, 0, sin), forward (sin, 0, cos).
  return v3set(out, player.position.x - c * l.x + s * l.z, player.position.y + l.y, player.position.z + s * l.x + c * l.z);
}

/**
 * Move a fresh hold back by the part of this tick's hand motion that ran along the surface with
 * outward `normal`, so this tick's correction carries it on.
 *
 * A hand sweeping back over the ground as it touches is already dragging on it. Set where it ended,
 * that motion was thrown away and the body stood still for the tick: every plant from a flight was
 * a dead stop, and the zero then sat in the release's `PULL_WINDOW`. Measured against the body at
 * the old yaw, so a head turn is not a sweep.
 */
function keepSweep(player: PlayerState, hand: HandState, prevYaw: number, normal: Vec3): void {
  carried(_from, player, hand, prevYaw);
  const dx = hand.world.x - _from.x;
  const dy = hand.world.y - _from.y;
  const dz = hand.world.z - _from.z;
  const into = dx * normal.x + dy * normal.y + dz * normal.z;
  hand.anchor.x -= dx - into * normal.x;
  hand.anchor.y -= dy - into * normal.y;
  hand.anchor.z -= dz - into * normal.z;
}
