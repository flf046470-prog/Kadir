import type { ModeStateView } from '../modes/types.js';
import type { PlayerState } from '../player/state.js';
import type { GadgetEntity } from '../gadgets/types.js';
import { v3set } from '../math/vec3.js';
import { selectedGadget, setHeldGadget } from '../gadgets/state.js';
import { TICK_DT } from './simulation.js';

/** Bit flags packed into a snapshot — cheap to send, cheap to compare for delta encoding. */
export const SnapFlags = {
  Grounded: 1 << 0,
  Climbing: 1 << 1,
  Crouching: 1 << 2,
  Sprinting: 1 << 3,
  Alive: 1 << 4,
  AnchoredLeft: 1 << 5,
  AnchoredRight: 1 << 6,
  HandsTracked: 1 << 7,
  Staggered: 1 << 8,
  Invulnerable: 1 << 9,
  /** Gadget status effects. Cosmetic on the client — the sim already applied the real thing. */
  Frozen: 1 << 10,
  Snared: 1 << 11,
  Smoked: 1 << 12,
  Revealed: 1 << 13,
  /** Push-to-talk is held. Drives the name-plate speaker icon; `voice` drives the mouth. */
  Talking: 1 << 14,
  /**
   * Out of breath (`PlayerState.winded`). History rather than a function of stamina — at 15 a
   * player may or may not be allowed to sprint — so a client rewound to a snapshot cannot work it
   * out, and without it predicted the end of every sprint a round trip early or late.
   */
  Winded: 1 << 15,
} as const;

export interface HandSnapshot {
  x: number;
  y: number;
  z: number;
}

export interface PlayerSnapshot {
  id: string;
  name: string;
  animalId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  headY: number;
  flags: number;
  role: string;
  health: number;
  stamina: number;
  score: number;
  emoteId: number;
  /** Damage the armour will still absorb; 0 when it is broken or was never equipped. */
  armour: number;
  /** 0..1 mouth openness. Replicated so every viewer sees the same lips on the same tick. */
  voice: number;
  /** Gadget currently selected, so remote avatars hold the right prop. Empty when unarmed. */
  gadgetId: string;
  /** Hands in body-local space; omitted for players whose hands are not tracked. */
  hands: [HandSnapshot, HandSnapshot] | null;
}

/** A projectile in flight, a placed trap, or a smoke cloud. */
export interface EntitySnapshot {
  id: number;
  gadgetId: string;
  ownerId: string;
  /** `body` is a loose physical object (`bodies/`); its `gadgetId` carries the `BodyKind`. */
  kind: 'projectile' | 'placed' | 'cloud' | 'body';
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface Snapshot {
  tick: number;
  players: PlayerSnapshot[];
  /**
   * Gadget entities, sent whole rather than delta-encoded.
   *
   * There are rarely more than a dozen and they live for seconds, so a delta would spend more
   * bytes tracking what changed than it would save — and a missed trap is a player standing on
   * something they cannot see.
   */
  entities: EntitySnapshot[];
  mode: ModeStateView;
}

export function snapshotPlayer(player: PlayerState): PlayerSnapshot {
  let flags = 0;
  if (player.grounded) flags |= SnapFlags.Grounded;
  if (player.climbing) flags |= SnapFlags.Climbing;
  if (player.crouching) flags |= SnapFlags.Crouching;
  if (player.sprinting) flags |= SnapFlags.Sprinting;
  if (player.alive) flags |= SnapFlags.Alive;
  if (player.hands[0].anchored) flags |= SnapFlags.AnchoredLeft;
  if (player.hands[1].anchored) flags |= SnapFlags.AnchoredRight;
  if (player.staggerTimer > 0) flags |= SnapFlags.Staggered;
  if (player.invulnTimer > 0) flags |= SnapFlags.Invulnerable;
  if (player.gadgets.frozen > 0) flags |= SnapFlags.Frozen;
  if (player.gadgets.snared > 0) flags |= SnapFlags.Snared;
  if (player.gadgets.smoked > 0) flags |= SnapFlags.Smoked;
  if (player.gadgets.revealed > 0) flags |= SnapFlags.Revealed;
  if (player.voiceLevel > 0) flags |= SnapFlags.Talking;
  if (player.winded) flags |= SnapFlags.Winded;

  const tracked = player.hands[0].tracked || player.hands[1].tracked;
  if (tracked) flags |= SnapFlags.HandsTracked;

  return {
    id: player.id,
    name: player.name,
    animalId: player.animalId,
    x: player.position.x,
    y: player.position.y,
    z: player.position.z,
    vx: player.velocity.x,
    vy: player.velocity.y,
    vz: player.velocity.z,
    yaw: player.yaw,
    pitch: player.pitch,
    headY: player.head.y - player.position.y,
    flags,
    role: player.role,
    health: player.health,
    stamina: player.stamina,
    score: player.score,
    emoteId: player.emoteId,
    armour: player.gadgets.armour,
    voice: player.voiceLevel,
    gadgetId: selectedGadget(player.gadgets) ?? '',
    hands: tracked
      ? [
          {
            x: player.hands[0].world.x - player.position.x,
            y: player.hands[0].world.y - player.position.y,
            z: player.hands[0].world.z - player.position.z,
          },
          {
            x: player.hands[1].world.x - player.position.x,
            y: player.hands[1].world.y - player.position.y,
            z: player.hands[1].world.z - player.position.z,
          },
        ]
      : null,
  };
}

export function snapshotEntity(entity: GadgetEntity): EntitySnapshot {
  return {
    id: entity.id,
    gadgetId: entity.gadgetId,
    ownerId: entity.ownerId,
    kind: entity.kind,
    x: entity.position.x,
    y: entity.position.y,
    z: entity.position.z,
    radius: entity.radius,
  };
}

/** The slow of the one snare there is (`gadgets/catalog.ts`; `snapshot.test.ts` holds them together). */
export const SNARE_SLOW = 0.5;

/** What about a player's state decides where they go next. The rest of a snapshot is news, not motion. */
const MOTION_FLAGS =
  SnapFlags.Grounded | SnapFlags.Climbing | SnapFlags.Crouching | SnapFlags.Sprinting | SnapFlags.Alive | SnapFlags.Winded |
  SnapFlags.AnchoredLeft | SnapFlags.AnchoredRight | SnapFlags.HandsTracked | SnapFlags.Staggered | SnapFlags.Frozen | SnapFlags.Snared;

/** How far apart a prediction and the server's account may be and still be the same: about two of the wire's steps. */
const SAME_PLACE = 0.025;
const SAME_SPEED = 0.25;

/** Whether a predicted player is where, and doing what, the server says. */
export function agreesWith(player: PlayerState, snap: PlayerSnapshot): boolean {
  const { position: p, velocity: v } = player;
  return (
    Math.hypot(p.x - snap.x, p.y - snap.y, p.z - snap.z) <= SAME_PLACE &&
    Math.hypot(v.x - snap.vx, v.y - snap.vy, v.z - snap.vz) <= SAME_SPEED &&
    ((snapshotPlayer(player).flags ^ snap.flags) & MOTION_FLAGS) === 0
  );
}

/** The part of a snapshot that is news to a player whose own motion needs no correcting. */
export function applyNews(player: PlayerState, predicted: PlayerState, snap: PlayerSnapshot): void {
  player.health = snap.health;
  // Sent as a whole number, from a round trip ago: only a real difference is worth anything.
  const stamina = snap.stamina - predicted.stamina;
  if (Math.abs(stamina) > 2) player.stamina += stamina;
  player.score = snap.score;
  player.role = snap.role as PlayerState['role'];
  player.emoteId = snap.emoteId;
  player.gadgets.armour = snap.armour;
  player.invulnTimer = (snap.flags & SnapFlags.Invulnerable) !== 0 ? 0.2 : 0;
  player.gadgets.smoked = (snap.flags & SnapFlags.Smoked) !== 0 ? 0.2 : 0;
  player.gadgets.revealed = (snap.flags & SnapFlags.Revealed) !== 0 ? 0.2 : 0;
  if (snap.gadgetId) setHeldGadget(player.gadgets, snap.gadgetId);
  player.animalId = snap.animalId;
  player.name = snap.name;
}

/** Copy one player's whole state over another's, sharing nothing but the movement config. */
export function copyPlayerState(out: PlayerState, from: PlayerState): PlayerState {
  copyDeep(out as unknown as Plain, from as unknown as Plain);
  return out;
}

type Plain = Record<string, unknown>;
/** Every field, so that one added to `PlayerState` cannot be the one a rewind forgets. */
function copyDeep(out: Plain, from: Plain): void {
  for (const key in from) {
    const value = from[key];
    if (key === 'config' || value === null || typeof value !== 'object') out[key] = value;
    else {
      const into = out[key];
      const target = into !== null && typeof into === 'object' && into !== value ? into : Array.isArray(value) ? [] : {};
      copyDeep(target as Plain, value as Plain);
      out[key] = target;
    }
  }
  for (const key in out) if (!(key in from)) delete out[key];
}

/**
 * Put a player back to what the server says, starting from what this client had predicted for the same
 * moment. `predicted` has everything a snapshot does not carry — what a hand is on and which way it
 * faces, how the arms have been moving, the timers — and it is still right about them wherever the two
 * agree on what is being held.
 */
export function rewindTo(player: PlayerState, predicted: PlayerState, snap: PlayerSnapshot): void {
  if (player !== predicted) copyPlayerState(player, predicted);
  const hands = [player.hands[0], player.hands[1]].map((hand) => ({ ...hand, anchor: { ...hand.anchor }, local: { ...hand.local } }));
  const { x, y, z } = player.position;
  const { staggerTimer, climbing } = player;
  const { frozen } = player.gadgets;
  const vine = hands.some((hand) => hand.vine >= 0);
  applySnapshot(player, snap);
  if (staggerTimer > 0 && player.staggerTimer > 0) player.staggerTimer = staggerTimer;
  if (frozen > 0 && player.gadgets.frozen > 0) player.gadgets.frozen = frozen;
  if (climbing !== player.climbing || snap.hands === null) return;
  const same = hands.every((hand, i) => hand.anchored === player.hands[i]!.anchored && hand.tracked);
  if (!same) return;
  // The same holds, so only where the body is needs putting right; the holds move with it.
  if (vine) return;
  player.rewound = false;
  for (const [i, hand] of hands.entries()) {
    const into = player.hands[i]!;
    copyDeep(into.local as unknown as Plain, hand.local as unknown as Plain);
    v3set(into.anchor, hand.anchor.x + snap.x - x, hand.anchor.y + snap.y - y, hand.anchor.z + snap.z - z);
  }
}

/** Apply a snapshot to a local (remote-player) state object — used by the client. */
export function applySnapshot(player: PlayerState, snap: PlayerSnapshot): void {
  player.rewound = true;
  player.position.x = snap.x;
  player.position.y = snap.y;
  player.position.z = snap.z;
  player.velocity.x = snap.vx;
  player.velocity.y = snap.vy;
  player.velocity.z = snap.vz;
  player.yaw = snap.yaw;
  player.pitch = snap.pitch;
  player.grounded = (snap.flags & SnapFlags.Grounded) !== 0;
  player.climbing = (snap.flags & SnapFlags.Climbing) !== 0;
  player.crouching = (snap.flags & SnapFlags.Crouching) !== 0;
  player.sprinting = (snap.flags & SnapFlags.Sprinting) !== 0;
  player.winded = (snap.flags & SnapFlags.Winded) !== 0;
  player.alive = (snap.flags & SnapFlags.Alive) !== 0;
  player.staggerTimer = (snap.flags & SnapFlags.Staggered) !== 0 ? 0.2 : 0;
  player.invulnTimer = (snap.flags & SnapFlags.Invulnerable) !== 0 ? 0.2 : 0;
  player.health = snap.health;
  player.stamina = snap.stamina;
  player.score = snap.score;
  player.role = snap.role as PlayerState['role'];
  player.emoteId = snap.emoteId;
  player.gadgets.armour = snap.armour;
  player.voiceLevel = snap.voice;
  // Status timers are not replicated as numbers: the flag says "still affected", and the client
  // only needs that to draw the effect. The authoritative countdown stays on the server.
  player.gadgets.frozen = (snap.flags & SnapFlags.Frozen) !== 0 ? 0.2 : 0;
  player.gadgets.snared = (snap.flags & SnapFlags.Snared) !== 0 ? 0.2 : 0;
  // How hard it holds is not sent: every snare in the game halves a player's speed.
  player.gadgets.snareSlow = player.gadgets.snared > 0 ? SNARE_SLOW : 0;
  player.gadgets.smoked = (snap.flags & SnapFlags.Smoked) !== 0 ? 0.2 : 0;
  player.gadgets.revealed = (snap.flags & SnapFlags.Revealed) !== 0 ? 0.2 : 0;
  if (snap.gadgetId) setHeldGadget(player.gadgets, snap.gadgetId);
  player.animalId = snap.animalId;
  player.name = snap.name;
  player.head.x = snap.x;
  player.head.y = snap.y + snap.headY;
  player.head.z = snap.z;

  const hands = snap.hands;
  for (let i = 0; i < 2; i++) {
    const hand = player.hands[i];
    if (!hand) continue;
    hand.tracked = hands !== null;
    hand.anchored = (snap.flags & (i === 0 ? SnapFlags.AnchoredLeft : SnapFlags.AnchoredRight)) !== 0;
    if (hands) {
      const h = hands[i] as HandSnapshot;
      hand.world.x = snap.x + h.x;
      hand.world.y = snap.y + h.y;
      hand.world.z = snap.z + h.z;
      // And where it was in the body's own frame, which the next tick measures the arm's motion from.
      // Left as it was, the replay began from an arm pose a round trip ahead, and a fast pull while
      // holding a wall read as a pose jump. The hand was posed before the body moved that tick.
      const x = h.x + snap.vx * TICK_DT;
      const z = h.z + snap.vz * TICK_DT;
      const sin = Math.sin(snap.yaw);
      const cos = Math.cos(snap.yaw);
      hand.local.x = z * sin - x * cos;
      hand.local.y = h.y + snap.vy * TICK_DT;
      hand.local.z = x * sin + z * cos;
      // A hand with a hold is back on it once the body has moved, so that is where the hold is. Left at
      // the client's own, a runner whose hands had changed places since was dragged back to the last.
      hand.anchor.x = hand.world.x + snap.vx * TICK_DT;
      hand.anchor.y = hand.world.y + snap.vy * TICK_DT;
      hand.anchor.z = hand.world.z + snap.vz * TICK_DT;
    }
  }
}
