import type { Vec3 } from '../math/vec3.js';
import { vec3 } from '../math/vec3.js';

/**
 * The single boundary between a platform and the game.
 *
 * PC, Mobile and VR each produce an `InputIntent`; nothing else about a platform reaches the
 * simulation. This is what makes cross-play possible: the server validates and simulates one
 * intent type, whatever device produced it.
 */
export const Buttons = {
  None: 0,
  Jump: 1 << 0,
  Sprint: 1 << 1,
  Crouch: 1 << 2,
  GrabLeft: 1 << 3,
  GrabRight: 1 << 4,
  // Bit 5 is free. It carried `Interact`, which three platforms sent and nothing ever read: a
  // player could hold it for nine hundred ticks in any mode and not one value on them moved.
  // Left as a hole rather than reused, so a recorded intent still decodes to the same buttons.
  Emote: 1 << 6,
  /** Non-VR platforms map a punch button; VR derives punches from hand velocity. */
  PunchLeft: 1 << 7,
  PunchRight: 1 << 8,
  /** Fire / throw / place the selected gadget. */
  UseGadget: 1 << 9,
  /** Move the selection to the next non-empty, non-armour slot. */
  CycleGadget: 1 << 10,
  /** Open the in-round shop (Hunt) or the mode board (Training Room). */
  Shop: 1 << 11,
  /** Push-to-talk. Held, not toggled — the sim only relays it, voice audio never touches it. */
  Talk: 1 << 12,
  /**
   * Hold the gloves up in front of the face. Only for hands the game places: a VR player raises
   * their own, and a tracked hand guards wherever it is held.
   */
  Guard: 1 << 13,
} as const;

export type ButtonMask = number;

/**
 * Every bit `Buttons` actually defines, derived rather than written down.
 *
 * `sanitizeIntent` used a literal `0x1fff` with a comment telling the next person to widen it by
 * hand. That is a constant which is only ever wrong quietly: forget it and a new button is
 * silently stripped off every intent that crosses the wire, and the control simply never fires
 * for anyone. Computing it from the table removes the instruction and the hazard together — and
 * it also closes the hole at bit 5, which a modified client could otherwise still set and have
 * relayed to every other player untouched.
 */
export const BUTTON_MASK: ButtonMask = Object.values(Buttons).reduce((mask, bit) => mask | bit, 0);

export function hasButton(mask: ButtonMask, button: number): boolean {
  return (mask & button) !== 0;
}

/**
 * Tracked hand, expressed in body-local space (origin at the player's feet, +Z = facing).
 *
 * There is deliberately **no velocity here**. `locomotion.ts` derives each hand's velocity from
 * consecutive world positions, which is what makes hand speed unspoofable: a punch lands on the
 * server's own arithmetic rather than on a number the client chose. A `vel` field used to ride
 * along anyway — produced, copied, clamped, quantised onto the wire and dequantised off it, and
 * read by no gameplay code on either side. Measured, it was 6 B per tracked hand: 46 % of a
 * hand's wire payload and 29 % of a VR player's entire upstream at 72 Hz. Do not reintroduce it:
 * a client-controlled velocity sitting beside `pos` is a 20 m/s punch waiting for someone to
 * wire it up, and `DEFAULT_COMBAT.punchSpeed` is 3.4.
 */
export interface HandIntent {
  /** False when the hand is untracked (controller asleep, hand out of view, non-VR platform). */
  tracked: boolean;
  pos: Vec3;
  /** 0..1 grip analogue; the sim treats >= gripThreshold as "holding". */
  grip: number;
}

export function createHandIntent(): HandIntent {
  return { tracked: false, pos: vec3(), grip: 0 };
}

export interface InputIntent {
  /**
   * The sender's own count of its inputs. The server uses each one once, in order, and says in every
   * snapshot which it had got to (`DecodedSnapshot.ack`); it is not a time on anybody's clock.
   */
  tick: number;
  /** -1..1 strafe / forward. Joystick, WASD, or VR stick fallback. */
  moveX: number;
  moveZ: number;
  /** Absolute body yaw in radians (VR: derived from headset; PC/Mobile: accumulated look). */
  lookYaw: number;
  /** Absolute pitch in radians, clamped by the platform layer. */
  lookPitch: number;
  buttons: ButtonMask;
  /** VR only. `null` on PC/Mobile — the same movement code then simply skips hand forces. */
  hands: [HandIntent, HandIntent] | null;
  /** VR: HMD height above the play-space floor, used for crouch detection and calibration. */
  headHeight: number;
  /**
   * How fast this player is really walking about their room, m/s, along the body's own right and
   * forward: a head that has moved off the body takes the body with it (`walkAbout`). Tracked players only.
   */
  walkX: number;
  walkZ: number;
  /**
   * 0..1 microphone loudness, measured on the speaker's own device.
   *
   * It is here rather than on the voice transport because it drives the avatar's mouth, and a
   * mouth is gameplay-visible state: everyone must see the same one at the same tick, including
   * a player whose WebRTC connection to the speaker failed.
   */
  voice: number;
}

export function createIntent(): InputIntent {
  return {
    tick: 0,
    moveX: 0,
    moveZ: 0,
    lookYaw: 0,
    lookPitch: 0,
    buttons: 0,
    hands: null,
    headHeight: 0,
    walkX: 0,
    walkZ: 0,
    voice: 0,
  };
}

export function copyIntent(out: InputIntent, src: InputIntent): InputIntent {
  out.tick = src.tick;
  out.moveX = src.moveX;
  out.moveZ = src.moveZ;
  out.lookYaw = src.lookYaw;
  out.lookPitch = src.lookPitch;
  out.buttons = src.buttons;
  out.headHeight = src.headHeight;
  out.walkX = src.walkX;
  out.walkZ = src.walkZ;
  out.voice = src.voice;
  if (src.hands) {
    if (!out.hands) out.hands = [createHandIntent(), createHandIntent()];
    for (let i = 0; i < 2; i++) {
      const s = src.hands[i] as HandIntent;
      const d = out.hands[i] as HandIntent;
      d.tracked = s.tracked;
      d.grip = s.grip;
      d.pos.x = s.pos.x;
      d.pos.y = s.pos.y;
      d.pos.z = s.pos.z;
    }
  } else {
    out.hands = null;
  }
  return out;
}

/**
 * The fastest anybody walks about a room, m/s: a brisk step sideways, and well under half a run on the
 * arms, so a client that claims to be walking for ever has bought nothing worth having.
 */
export const WALK_LIMIT = 3;

/**
 * Server-side sanitisation. Never trust a client: axes are clamped, angles wrapped, and hand
 * poses restricted to a plausible human reach envelope so a modified client cannot grab across
 * the map or teleport by sending absurd hand positions.
 */
export function sanitizeIntent(intent: InputIntent, maxHandReach = 1.2): InputIntent {
  intent.moveX = clampAxis(intent.moveX);
  intent.moveZ = clampAxis(intent.moveZ);
  intent.lookYaw = wrap(intent.lookYaw);
  intent.lookPitch = Number.isFinite(intent.lookPitch)
    ? Math.max(-1.55, Math.min(1.55, intent.lookPitch))
    : 0;
  intent.headHeight = Number.isFinite(intent.headHeight)
    ? Math.max(0.2, Math.min(2.4, intent.headHeight))
    : 1.6;
  // Mask to the buttons that exist; `BUTTON_MASK` follows the table on its own.
  intent.buttons = (intent.buttons | 0) & BUTTON_MASK;
  if (!Number.isFinite(intent.walkX + intent.walkZ)) intent.walkX = intent.walkZ = 0;
  const walking = Math.hypot(intent.walkX, intent.walkZ);
  if (walking > WALK_LIMIT) {
    intent.walkX *= WALK_LIMIT / walking;
    intent.walkZ *= WALK_LIMIT / walking;
  }
  intent.voice = Number.isFinite(intent.voice) ? Math.max(0, Math.min(1, intent.voice)) : 0;
  if (intent.hands) {
    for (const hand of intent.hands) {
      hand.grip = Number.isFinite(hand.grip) ? Math.max(0, Math.min(1, hand.grip)) : 0;
      clampVec(hand.pos, maxHandReach, 2.6);
      if (!Number.isFinite(hand.pos.x + hand.pos.y + hand.pos.z)) hand.tracked = false;
    }
  }
  return intent;
}

function clampAxis(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

function wrap(a: number): number {
  if (!Number.isFinite(a)) return 0;
  const TAU = Math.PI * 2;
  let x = (a + Math.PI) % TAU;
  if (x < 0) x += TAU;
  return x - Math.PI;
}

function clampVec(v: Vec3, horizontal: number, vertical: number): void {
  v.x = Number.isFinite(v.x) ? Math.max(-horizontal, Math.min(horizontal, v.x)) : 0;
  v.z = Number.isFinite(v.z) ? Math.max(-horizontal, Math.min(horizontal, v.z)) : 0;
  v.y = Number.isFinite(v.y) ? Math.max(-vertical, Math.min(vertical, v.y)) : 0;
}
