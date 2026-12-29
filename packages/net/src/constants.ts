/**
 * Wire protocol version. Server rejects clients that do not match.
 *
 * 3: the intent frame's per-hand velocity (3 × i16) was removed — nothing read it, and a fixed
 * binary layout cannot leave a hole the way `Buttons`' removed bit 5 could. The client and the
 * server ship from one image (`KC_PUBLIC_DIR` serves `dist/client`), so they cannot drift; a
 * stale cached PWA client gets `gateway.ts`'s clean "Server speaks protocol N" refusal rather
 * than misparsing every frame, which is the whole point of checking a version at all.
 *
 * 4: entity kind `body` (loose balls), whose gadget byte carries a `BodyKind` instead. A version-3
 * client would have read every ball as a gadget-0 projectile.
 *
 * 6: a snapshot says which of the receiver's inputs it has used (`ack`), and an intent may carry a
 * step taken in the room. Both are fixed-layout changes.
 */
export const PROTOCOL_VERSION = 6;

/**
 * `roomCode` value that asks the server to *create* a private room rather than join one.
 *
 * It lives here because it is the one string the client and the server must agree on exactly,
 * and for a while they did not: the client sent it, the server recognised it in one place and
 * then passed it on to the room-code validator in another, which rejected it as malformed. The
 * whole player-authored-modes feature could not create a room, and nothing caught it because
 * both halves compiled and each was individually reasonable.
 *
 * Chosen to be un-typeable as a real code: room codes are uppercase and hyphen-separated in a
 * fixed shape, so a lowercase sentinel can never collide with one a player might enter.
 */
export const NEW_PRIVATE_ROOM = 'new-private';

/** Binary message ids (first byte of every binary frame). */
export const MsgType = {
  Intent: 1,
  Snapshot: 2,
  Ping: 3,
  Pong: 4,
} as const;

/** Control-plane messages travel as JSON — they are rare and readability wins there. */
export const TICK_RATE = 60;
export const SNAPSHOT_RATE = 20;
export const SNAPSHOT_INTERVAL_TICKS = TICK_RATE / SNAPSHOT_RATE;

/**
 * Quantisation. The world is ~±200 m, so 1 cm positional precision fits in an int16 and halves
 * the size of the hottest field in the game.
 */
export const POS_SCALE = 100; // 1 cm
export const VEL_SCALE = 64; // ~1.5 cm/s
export const ANGLE_SCALE = 10_430; // 2π mapped across int16
export const HAND_SCALE = 1000; // 1 mm, body-local
export const HEAD_SCALE = 100; // 1 cm
export const WALK_SCALE = 40; // 2.5 cm/s: 0.4 mm a tick, and ±3.2 m/s in an i8

/** Roles are sent as one byte. Order is part of the protocol — append only. */
export const ROLES = [
  'idle',
  'runner',
  'chaser',
  'infected',
  'racer',
  'fighter',
  'spectator',
  'hunter',
  'survivor',
  'red',
  'blue',
] as const;
export type RoleName = (typeof ROLES)[number];

export function roleIndex(role: string): number {
  const index = (ROLES as readonly string[]).indexOf(role);
  return index < 0 ? 0 : index;
}

export function roleName(index: number): RoleName {
  return ROLES[index] ?? 'idle';
}

/**
 * Gadget ids as one byte. Order is part of the protocol — **append only**, exactly like `ROLES`.
 * Index 0 is "nothing held", which is why the list starts with an empty string.
 */
export const GADGETS = [
  '',
  'freeze_gun',
  'smoke_bomb',
  'steel_vest',
  'steel_helmet',
  'bear_trap',
  'tripwire_alarm',
  'field_kit',
  'hunter_rifle',
  'hunter_net',
] as const;

export function gadgetIndex(id: string): number {
  const index = (GADGETS as readonly string[]).indexOf(id);
  return index < 0 ? 0 : index;
}

export function gadgetName(index: number): string {
  return GADGETS[index] ?? '';
}

/** Entity kinds as one byte, same append-only rule. */
export const ENTITY_KINDS = ['projectile', 'placed', 'cloud', 'body'] as const;

/**
 * A `body` entity's gadget byte carries its `BodyKind` from this table instead — a ball is not a
 * gadget, and `gadgetIndex` would have turned every one of them into gadget 0. Append-only.
 */
export const BODY_KIND_NAMES = ['football', 'beachball', 'rooball'] as const;

export function bodyKindIndex(kind: string): number {
  const index = (BODY_KIND_NAMES as readonly string[]).indexOf(kind);
  return index < 0 ? 0 : index;
}

export function bodyKindName(index: number): string {
  return BODY_KIND_NAMES[index] ?? 'football';
}
export type EntityKindName = (typeof ENTITY_KINDS)[number];

export function entityKindIndex(kind: string): number {
  const index = (ENTITY_KINDS as readonly string[]).indexOf(kind);
  return index < 0 ? 0 : index;
}

export function entityKindName(index: number): EntityKindName {
  return ENTITY_KINDS[index] ?? 'projectile';
}

/** Per-entity dirty mask used by the snapshot delta encoder. */
export const Field = {
  Position: 1 << 0,
  Velocity: 1 << 1,
  Look: 1 << 2,
  Flags: 1 << 3,
  Vitals: 1 << 4,
  Score: 1 << 5,
  Hands: 1 << 6,
  Emote: 1 << 7,
  Role: 1 << 8,
  /** Armour, mic level and held gadget — the fields the equipment layer added. */
  Gear: 1 << 9,
} as const;

export const ALL_FIELDS =
  Field.Position |
  Field.Velocity |
  Field.Look |
  Field.Flags |
  Field.Vitals |
  Field.Score |
  Field.Hands |
  Field.Emote |
  Field.Role |
  Field.Gear;

/** Interest management: beyond this distance a player is sent at a reduced rate, hands dropped. */
export const NEAR_DISTANCE = 45;
export const FAR_SNAPSHOT_DIVISOR = 4;
