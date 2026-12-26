import type { Vec3 } from '../math/vec3.js';
import { v3copy, v3length, v3set, vec3 } from '../math/vec3.js';
import type { InputIntent } from '../input/intent.js';
import type { VineDef } from '../world/level.js';
import type { LocomotionContext } from './locomotion.js';
import type { HandState, PlayerState } from './state.js';
import { LEFT, gravityOf } from './state.js';

/**
 * Swinging vines.
 *
 * A held vine is a pendulum whose weight is the holder: the hand stays a fixed length of rope from
 * the anchor, the body hangs from the hand by the arm, gravity does the rest, and letting go keeps
 * the velocity. One solver serves every platform. A tracked hand's arm moves, so hauling it down
 * the rope lifts the body, exactly as an anchored hand does; a button player's arm is fixed.
 *
 * Nothing about it is on the wire. `climbing` together with an anchored hand meant nothing before
 * (a wall climb anchors no hand, and an anchored hand ends a climb), so the two flags every snapshot
 * already carries say "on a vine", and the length of rope is measured each tick from where the hand
 * is instead of remembered. `resumeVine` rebuilds the rest for a client rewound mid-swing.
 */

/** Feet to hands for a player with a grab button: both hands on the rope just over the head. */
export const VINE_HOLD_HEIGHT = 1.65;
/** How far from the rope a grab button reaches, level. A tracked hand has its own `handGrabRadius`. */
export const VINE_REACH = 1;
/** The last of the rope under its anchor holds nobody: a pendulum that short is only a spin. */
export const VINE_MIN_HOLD = 0.5;
/** How far past the end of its rope a hand may get before it has slipped off. */
const VINE_GIVE = 0.3;
/** What the stick adds to a swing, in m/s², and the widest swing it can work up. */
const PUMP = 5;
const PUMP_ANGLE = (50 * Math.PI) / 180;
/** Going back faster than this, the stick waits for the swing to turn round. */
const PUMP_BACK = 0.3;

const _arms: [Vec3, Vec3] = [vec3(), vec3()];
const _ropes: [number, number] = [0, 0];
const _point = vec3();

export function onVine(player: PlayerState): boolean {
  return player.hands[0].vine >= 0 || player.hands[1].vine >= 0;
}

/** Take both hands off without a word: for a caller that says what happened itself. */
export function dropVine(player: PlayerState): void {
  if (!onVine(player)) return;
  player.climbing = false;
  for (const hand of player.hands) {
    if (hand.vine < 0) continue;
    hand.vine = -1;
    hand.anchored = false;
  }
}

/**
 * Which vine a hand at `point` is swinging on: one whose rope reaches it. Two hung close together
 * can both reach, so the one this hand last held (`last`) wins, and failing that the one hanging
 * straightest. −1 if none reaches.
 */
export function vineHolding(vines: readonly VineDef[], point: Vec3, last = -1): number {
  let best = -1;
  let straightest = -Infinity;
  for (let i = 0; i < vines.length; i++) {
    const { anchor, length } = vines[i] as VineDef;
    const r = Math.hypot(point.x - anchor.x, point.y - anchor.y, point.z - anchor.z);
    if (r > length + VINE_GIVE) continue;
    if (i === last) return i;
    const straight = (anchor.y - point.y) / Math.max(r, 1e-6);
    if (straight > straightest) {
      straightest = straight;
      best = i;
    }
  }
  return best;
}

/**
 * Pick the swing up from a snapshot (`PlayerState.rewound`). A snapshot has no arms in it, only
 * where each hand was against the body once the body had moved, so the arm is that plus the move.
 */
export function resumeVine(player: PlayerState, vines: readonly VineDef[] | undefined, dt: number): void {
  if (!player.rewound) return;
  player.rewound = false;
  for (const hand of player.hands) {
    hand.vine = -1;
    if (!vines || !player.climbing || !hand.anchored) continue;
    if (hand.tracked) {
      v3set(
        _point,
        hand.world.x + player.velocity.x * dt,
        hand.world.y + player.velocity.y * dt,
        hand.world.z + player.velocity.z * dt,
      );
      // The client's own `local` is from the present, a round trip ahead of this snapshot.
      const x = _point.x - player.position.x;
      const z = _point.z - player.position.z;
      const c = Math.cos(player.yaw);
      const s = Math.sin(player.yaw);
      v3set(hand.local, -c * x + s * z, _point.y - player.position.y, s * x + c * z);
    } else {
      v3set(_point, player.position.x, player.position.y + VINE_HOLD_HEIGHT, player.position.z);
    }
    hand.vine = vineHolding(vines, _point, hand.lastVine);
    if (hand.vine < 0) continue;
    hand.lastVine = hand.vine;
    v3copy(hand.anchor, _point);
  }
}

/**
 * One tick on (or reaching for) a vine; true while it is what moves the body. `staticHold` is a
 * hand on something that does not swing: it moves the body, and the rope just follows.
 */
export function stepVine(
  player: PlayerState,
  intent: InputIntent,
  ctx: LocomotionContext,
  dt: number,
  prevYaw: number,
  staticHold: boolean,
): boolean {
  const vines = ctx.vines;
  if (!vines || vines.length === 0) return false;
  const was = onVine(player);
  if (player.hands[0].tracked || player.hands[1].tracked) {
    for (let i = 0; i < 2; i++) trackedHold(player, i, vines, ctx, prevYaw);
  } else {
    buttonHold(player, vines, ctx);
  }
  const swinging = onVine(player) && !staticHold;
  if (swinging) {
    player.climbing = true;
    player.sprinting = false;
    swing(player, intent, vines, dt);
  } else if (was) {
    player.climbing = false;
  }
  return swinging;
}

/** Keep, take or lose hold of a rope with one tracked hand. */
function trackedHold(player: PlayerState, i: number, vines: readonly VineDef[], ctx: LocomotionContext, prevYaw: number): void {
  const hand = player.hands[i] as HandState;
  const arm = _arms[i] as Vec3;
  const p = player.position;
  v3set(arm, hand.world.x - p.x, hand.world.y - p.y, hand.world.z - p.z);

  if (hand.vine >= 0) {
    const vine = vines[hand.vine];
    if (!vine || !hand.tracked || !hand.gripHeld) {
      letGo(player, i, ctx);
      return;
    }
    // Where the hand held on last tick: its old arm (`localToWorld`'s axes at the old yaw) from
    // where the body is now. How far that is from the anchor is the length of rope it has.
    const c = Math.cos(prevYaw);
    const s = Math.sin(prevYaw);
    const l = hand.prevLocal;
    v3set(_point, p.x - c * l.x + s * l.z, p.y + l.y, p.z + s * l.x + c * l.z);
    if (hand.jumped) {
      // A pose jump is not a pull. As on a wall, the hand keeps hold only of what it landed on; the
      // old arm is gone by now (`updateHandPoses` snapped it), so the rope is where it was left.
      if (offRope(vine, hand.anchor, hand.world) > player.config.handGrabRadius) {
        letGo(player, i, ctx);
        return;
      }
      v3copy(_point, hand.world);
    }
    keepRope(player, i, vine, ctx);
    return;
  }

  if (!hand.tracked || !hand.gripHeld || hand.anchored || player.regripTimer > 0) return;
  const reach = player.config.handGrabRadius;
  for (let v = 0; v < vines.length; v++) {
    const vine = vines[v] as VineDef;
    const { anchor, length } = vine;
    const below = Math.min(length, Math.max(VINE_MIN_HOLD, anchor.y - hand.world.y));
    const d = Math.hypot(hand.world.x - anchor.x, hand.world.y - (anchor.y - below), hand.world.z - anchor.z);
    if (d > reach) continue;
    take(player, i, v, ctx, i === LEFT ? 'left' : 'right');
    // The rope comes to the hand, not the hand to the rope: no yank on the body.
    v3copy(_point, hand.world);
    keepRope(player, i, vine, ctx);
    return;
  }
}

/** The same with a grab button: both hands together, over the head. */
function buttonHold(player: PlayerState, vines: readonly VineDef[], ctx: LocomotionContext): void {
  const [left, right] = player.hands;
  const p = player.position;
  v3set(_point, p.x, p.y + VINE_HOLD_HEIGHT, p.z);
  if (!left.gripHeld && !right.gripHeld) {
    letGo(player, left.vine >= 0 ? 0 : 1, ctx);
    return;
  }
  if (!onVine(player)) {
    if (player.climbing || player.regripTimer > 0) return;
    const v = vines.findIndex(
      ({ anchor, length }) =>
        Math.hypot(_point.x - anchor.x, _point.z - anchor.z) <= VINE_REACH &&
        _point.y >= anchor.y - length &&
        _point.y <= anchor.y - VINE_MIN_HOLD,
    );
    if (v < 0) return;
    take(player, 0, v, ctx, 'vine');
  }
  // Both, whichever button it is: they are on one rope.
  const held = left.vine >= 0 ? left.vine : right.vine;
  for (const hand of player.hands) {
    hand.vine = held;
    hand.lastVine = held;
    hand.anchored = true;
  }
  v3set(_arms[0], 0, VINE_HOLD_HEIGHT, 0);
  v3copy(_arms[1], _arms[0]);
  const vine = vines[held];
  if (vine) keepRope(player, 0, vine, ctx);
  _ropes[1] = _ropes[0];
}

/** Measure the rope the hand at `_point` has, or let go if it has run out of it. */
function keepRope(player: PlayerState, i: number, vine: VineDef, ctx: LocomotionContext): void {
  const { anchor, length } = vine;
  const rope = Math.hypot(_point.x - anchor.x, _point.y - anchor.y, _point.z - anchor.z);
  if (rope > length + VINE_GIVE) {
    letGo(player, i, ctx);
    return;
  }
  _ropes[i] = rope;
  v3copy((player.hands[i] as HandState).anchor, _point);
}

/** Distance from `point` to a rope held at `held`: taut down to there, and hanging loose below it. */
function offRope({ anchor, length }: VineDef, held: Vec3, point: Vec3): number {
  const x = held.x - anchor.x;
  const y = held.y - anchor.y;
  const z = held.z - anchor.z;
  const px = point.x - anchor.x;
  const py = point.y - anchor.y;
  const pz = point.z - anchor.z;
  const taut = Math.max(Math.hypot(x, y, z), 1e-6);
  const t = Math.max(0, Math.min(1, (px * x + py * y + pz * z) / (taut * taut)));
  const loose = Math.max(0, Math.min(length - taut, y - py));
  return Math.min(Math.hypot(px - x * t, py - y * t, pz - z * t), Math.hypot(px - x, py - y + loose, pz - z));
}

function take(player: PlayerState, i: number, vine: number, ctx: LocomotionContext, data: string): void {
  const hand = player.hands[i] as HandState;
  hand.vine = vine;
  hand.lastVine = vine;
  hand.anchored = true;
  hand.anchorCollider = -1;
  ctx.events.emit('grab', player.id, hand.world, ctx.tick, 1, { material: 'foliage', data });
}

/** Let go with one tracked hand, or with both a button holds. Says so only if anything was held. */
function letGo(player: PlayerState, i: number, ctx: LocomotionContext): void {
  const hand = player.hands[i] as HandState;
  if (hand.vine < 0) return;
  const button = !player.hands[0].tracked && !player.hands[1].tracked;
  for (const h of button ? player.hands : [hand]) {
    h.vine = -1;
    h.anchored = false;
  }
  ctx.events.emit('release', player.id, hand.world, ctx.tick, v3length(player.velocity), {
    data: button ? 'vine' : i === LEFT ? 'left' : 'right',
  });
}

/**
 * The pendulum. The body falls freely for the tick, then each hand is put back on the sphere its
 * length of rope allows, and the velocity is what it took to get there. Expressed as velocity and
 * not as a position, so `moveCapsule` still applies it and no swing goes through a wall. Rope and
 * body are one straight line, so a holder over the anchor is held up there too; nothing on a map
 * lets one get there, because a vine hangs from something solid.
 */
function swing(player: PlayerState, intent: InputIntent, vines: readonly VineDef[], dt: number): void {
  const cfg = player.config;
  const v = player.velocity;
  pump(player, intent, vines, dt);
  v.y -= gravityOf(player) * dt;

  let x = 0;
  let y = 0;
  let z = 0;
  let n = 0;
  for (let i = 0; i < 2; i++) {
    const vine = vines[(player.hands[i] as HandState).vine];
    if (!vine) continue;
    const arm = _arms[i] as Vec3;
    const dx = player.position.x + v.x * dt + arm.x - vine.anchor.x;
    const dy = player.position.y + v.y * dt + arm.y - vine.anchor.y;
    const dz = player.position.z + v.z * dt + arm.z - vine.anchor.z;
    const k = (_ropes[i] as number) / Math.max(Math.hypot(dx, dy, dz), 1e-6) - 1;
    x += dx * k;
    y += dy * k;
    z += dz * k;
    n++;
  }
  v.x += x / n / dt;
  v.y += y / n / dt;
  v.z += z / n / dt;

  // No faster than a hand, the ceiling every other hand-held motion has: a spoofed arm sawing at
  // the rope, or a player who fell on to it from a height, gets no more out of it than that.
  const speed = v3length(v);
  if (speed > cfg.maxHandSpeed) {
    const s = cfg.maxHandSpeed / speed;
    v3set(v, v.x * s, v.y * s, v.z * s);
  }
  for (let i = 0; i < 2; i++) {
    const hand = player.hands[i] as HandState;
    const arm = _arms[i] as Vec3;
    if (hand.vine < 0) continue;
    // Where the grip will be once the body has moved.
    v3set(hand.anchor, player.position.x + v.x * dt + arm.x, player.position.y + v.y * dt + arm.y, player.position.z + v.z * dt + arm.z);
  }
  // Rising off the floor: the ground probe would otherwise hold a slow haul down.
  if (v.y > 0) player.grounded = false;
}

/**
 * The stick works a swing up, the way a child does: it pushes while the swing goes its way and
 * waits while it comes back, up to `PUMP_ANGLE` and no further.
 */
function pump(player: PlayerState, intent: InputIntent, vines: readonly VineDef[], dt: number): void {
  const status = player.gadgets;
  const s = Math.sin(player.yaw);
  const c = Math.cos(player.yaw);
  const wishX = -c * intent.moveX + s * intent.moveZ;
  const wishZ = s * intent.moveX + c * intent.moveZ;
  const wish = Math.hypot(wishX, wishZ);
  if (wish < 0.02) return;
  const v = player.velocity;
  if ((v.x * wishX + v.z * wishZ) / wish < -PUMP_BACK) return;
  const i = player.hands[0].vine >= 0 ? 0 : 1;
  const anchor = (vines[(player.hands[i] as HandState).vine] as VineDef).anchor;
  const rope = _ropes[i] as number;
  const g = gravityOf(player);
  const height = rope - (anchor.y - (player.hands[i] as HandState).anchor.y);
  if (0.5 * (v.x * v.x + v.y * v.y + v.z * v.z) + g * height >= g * rope * (1 - Math.cos(PUMP_ANGLE))) return;
  const push = (PUMP * Math.min(1, wish) * (status.snared > 0 ? 1 - status.snareSlow : 1) * dt) / wish;
  v.x += wishX * push;
  v.z += wishZ * push;
}
