import { TICK_DT, TICK_RATE } from '@kc/core';
import type { EntitySnapshot, HandState, InputIntent, PlayerSnapshot, PlayerState, Snapshot, Vec3 } from '@kc/core';
import { lerpEntity, lerpSnapshot } from '@kc/net';
import { easeRigHeight, isTeleport } from '../platform/vr/comfort.js';
import type { RigHeightState } from '../platform/vr/comfort.js';

/**
 * Where things are drawn on a frame that falls between two simulation ticks.
 *
 * The simulation steps at 60 Hz and nothing draws at 60: a headset runs at 72 to 144, a monitor at
 * whatever it likes. Drawn where the last tick left it, the player's own view stood dead still on
 * every frame that had no new tick — one in six at 72 Hz, counted by `check:headset` — so the whole
 * world stuttered past twelve times a second for as long as anybody walked. That is the judder that
 * makes people ill, and no frame-rate counter shows it, because every frame was on time.
 *
 * So a frame is drawn between the last two ticks, as far along as the time left in the accumulator
 * says. It costs a fixed tick of lag in where the *body* is, where it used to be anything up to one;
 * the head and free hands are the frame's own and lag by nothing.
 */

/** The share of the way from the last tick but one to the last that a frame `accumulated` seconds after it is drawn at. */
export function frameAlpha(accumulated: number): number {
  return Math.max(0, Math.min(1, accumulated / TICK_DT));
}

const NOWHERE: Readonly<Vec3> = { x: 0, y: 0, z: 0 };

interface BodyAt extends Vec3 {
  /** Where a headset's floor goes: `y` with steps eased. */
  rig: number;
}

/** The local player's body. */
export class BodyMotion {
  private readonly prev: BodyAt = { x: 0, y: 0, z: 0, rig: 0 };
  private readonly cur: BodyAt = { x: 0, y: 0, z: 0, rig: 0 };
  private readonly rig: RigHeightState = { y: 0, ready: false };
  private cut = false;
  ready = false;

  /** Call once a tick with where the body is now. `offset` is the prediction's own smoothing. */
  push(position: Readonly<Vec3>, velocity: Readonly<Vec3>, offset: Readonly<Vec3>): void {
    const { prev, cur } = this;
    prev.x = cur.x;
    prev.y = cur.y;
    prev.z = cur.z;
    prev.rig = cur.rig;
    cur.x = position.x + offset.x;
    cur.y = position.y + offset.y;
    cur.z = position.z + offset.z;
    // A respawn, a kickoff, a cage corner: drawn between, it would be a flight across the map.
    const teleported = this.ready && isTeleport(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z, Math.hypot(velocity.x, velocity.y, velocity.z), TICK_DT);
    if (teleported) this.cut = true;
    if (teleported || !this.ready) this.rig.ready = false;
    // Eased by the tick, against the velocity that moved it, so a landing stays a landing.
    cur.rig = easeRigHeight(this.rig, cur.y, velocity.y, TICK_DT);
    if (teleported || !this.ready) Object.assign(prev, cur);
    this.ready = true;
  }

  /** `ahead` metres further on than `alpha` says (`ArmLead`). */
  at(out: BodyAt, alpha: number, ahead: Readonly<Vec3> = NOWHERE): BodyAt {
    const { prev, cur } = this;
    out.x = prev.x + (cur.x - prev.x) * alpha + ahead.x;
    out.y = prev.y + (cur.y - prev.y) * alpha + ahead.y;
    out.z = prev.z + (cur.z - prev.z) * alpha + ahead.z;
    out.rig = prev.rig + (cur.rig - prev.rig) * alpha + ahead.y;
    return out;
  }

  /** Whether the body has been put somewhere else since this was last asked. */
  takeCut(): boolean {
    const cut = this.cut;
    this.cut = false;
    return cut;
  }

  reset(): void {
    this.ready = false;
    this.cut = false;
  }
}

/** How long the view takes to catch up with an arm that has taken hold, and to fall back a tick once it has let go. Seconds. */
const LEAD_ON = 0.05;
const LEAD_OFF = 0.15;
/** A hand cannot go further than this in the part of a tick a frame looks ahead: it was turned or lost instead. */
const LEAD_LIMIT = 0.15;

/**
 * An arm that is moving the body moves the view on the same frame.
 *
 * Drawn between two ticks the body is a tick behind, and a hand that holds the world *is* the body: the
 * player's own arm had moved and the rock in it came 17 ms later, on top of what the headset takes. Nothing
 * has to be guessed about it, though. Where the hand is now against where the tick read it is how far the
 * body will have gone by the next tick, as long as it went where the arm sent it on this one (`follows`): a
 * body against a ceiling did not.
 */
export class ArmLead {
  private weight = 0;
  private follows = 1;
  private readonly held = [false, false];
  private readonly was = [0, 1].map(() => ({ x: 0, y: 0, z: 0, valid: false }));
  private readonly before = { x: 0, y: 0, z: 0, ready: false };
  private readonly out = { x: 0, y: 0, z: 0 };

  /** After a tick: `intent` its pose, with the hands from where the body now is. */
  tick(player: PlayerState, intent: InputIntent): void {
    const now = { x: 0, y: 0, z: 0 };
    let pulls = 0;
    for (const i of [0, 1] as const) {
      const hand = player.hands[i];
      const sample = intent.hands?.[i];
      const was = this.was[i] as (typeof this.was)[number];
      const { x, y, z } = was;
      if (sample) fromBody(was, sample.pos, intent.lookYaw);
      if (hand.anchored && hand.vine < 0 && hand.drag === Infinity && !hand.jumped && sample?.tracked) {
        // A hold taken this tick has not carried anybody yet.
        if (this.held[i] && was.valid) {
          now.x -= was.x - x;
          now.y -= was.y - y;
          now.z -= was.z - z;
          pulls++;
        }
        this.held[i] = true;
      } else this.held[i] = false;
      was.valid = sample?.tracked ?? false;
    }
    const { before } = this;
    const p = player.position;
    if (pulls > 0 && before.ready) {
      const wanted = (now.x * now.x + now.y * now.y + now.z * now.z) / pulls;
      const went = (p.x - before.x) * now.x + (p.y - before.y) * now.y + (p.z - before.z) * now.z;
      if (wanted > 1e-6) this.follows += (Math.max(0, Math.min(1, went / wanted)) - this.follows) * 0.5;
    }
    before.x = p.x;
    before.y = p.y;
    before.z = p.z;
    before.ready = true;
  }

  /** The `alpha` to draw the body at: all of the last tick, for as much as the arms have it. */
  alpha(alpha: number, dt: number): number {
    const on = this.held[0] || this.held[1];
    this.weight += ((on ? 1 : 0) - this.weight) * (1 - Math.exp(-dt / (on ? LEAD_ON : LEAD_OFF)));
    if (!on && this.weight < 0.002) this.weight = 0;
    return alpha + (1 - alpha) * this.weight;
  }

  /** How much further on than that, `since` seconds after the last tick; `intent` this frame's pose. */
  ahead(player: PlayerState, intent: InputIntent, since: number): Readonly<Vec3> {
    const { out } = this;
    out.x = out.y = out.z = 0;
    if (this.weight === 0) return out;
    let holds = 0;
    for (const i of [0, 1] as const) {
      const sample = intent.hands?.[i];
      const was = this.was[i] as (typeof this.was)[number];
      if (!this.held[i] || !sample?.tracked || !was.valid) continue;
      holds++;
      fromBody(_at, sample.pos, intent.lookYaw);
      if (Math.hypot(_at.x - was.x, _at.y - was.y, _at.z - was.z) > LEAD_LIMIT) continue;
      out.x -= _at.x - was.x;
      out.y -= _at.y - was.y;
      out.z -= _at.z - was.z;
    }
    // Let go, the body goes on at the speed it was thrown.
    const k = this.weight * (holds > 0 ? this.follows / holds : since);
    const v = player.velocity;
    if (holds === 0) Object.assign(out, { x: v.x, y: v.y, z: v.z });
    out.x *= k;
    out.y *= k;
    out.z *= k;
    return out;
  }

  reset(): void {
    this.weight = 0;
    this.follows = 1;
    this.held.fill(false);
    this.before.ready = false;
    for (const w of this.was) w.valid = false;
  }
}

const _at = { x: 0, y: 0, z: 0 };

/** A hand's place in the body's frame, turned to the world's. The body's right is (-cos yaw, 0, sin yaw), as in `locomotion.ts`. */
function fromBody(out: Vec3, p: Readonly<Vec3>, yaw: number): void {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  out.x = p.z * sin - p.x * cos;
  out.y = p.y;
  out.z = p.x * sin + p.z * cos;
}

/** Everybody else and everything loose, in a round this client simulates by itself. */
export class SceneMotion {
  private readonly players: [Map<string, PlayerSnapshot>, Map<string, PlayerSnapshot>] = [new Map(), new Map()];
  private readonly things: [Map<number, EntitySnapshot>, Map<number, EntitySnapshot>] = [new Map(), new Map()];

  push(snapshot: Snapshot): void {
    this.players.reverse();
    this.things.reverse();
    this.players[1].clear();
    this.things[1].clear();
    for (const p of snapshot.players) this.players[1].set(p.id, p);
    for (const e of snapshot.entities) this.things[1].set(e.id, e);
  }

  player(id: string, alpha: number): PlayerSnapshot | null {
    const b = this.players[1].get(id);
    if (!b) return null;
    const a = this.players[0].get(id);
    if (!a || isTeleport(b.x - a.x, b.y - a.y, b.z - a.z, Math.hypot(b.vx, b.vy, b.vz), TICK_DT)) return b;
    return lerpSnapshot(a, b, alpha);
  }

  entities(alpha: number): EntitySnapshot[] {
    const out: EntitySnapshot[] = [];
    for (const [id, b] of this.things[1]) {
      const a = this.things[0].get(id);
      // The fastest thing in the game covers a metre a tick; further is a ball put back in play.
      const apart = a ? Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) : Infinity;
      out.push(a && apart * TICK_RATE < 120 ? lerpEntity(a, b, alpha) : b);
    }
    return out;
  }

  reset(): void {
    for (const m of [...this.players, ...this.things]) m.clear();
  }
}

/** How long a hand takes to go between following the controller and staying on its hold. Seconds. */
const HAND_EASE = 0.04;

/**
 * A headset player's own hands, as offsets from the drawn body.
 *
 * A free hand is where the controller is on *this* frame. It used to be where the last tick had read
 * it, which stepped at 60 Hz beside a head that does not. A holding hand stays on its hold: the body
 * is drawn a tick behind, so following the controller it would slide along the wall it is gripping.
 */
export class OwnHands {
  private readonly shown = [0, 1].map(() => ({ x: 0, y: 0, z: 0, held: false, ready: false }));
  private readonly ease = [0, 1].map(() => ({ x: 0, y: 0, z: 0 }));

  /** `player` as the simulation has them; `body` where they are drawn. */
  update(player: PlayerState, intent: InputIntent, body: Readonly<Vec3>, dt: number): [Vec3, Vec3] | null {
    const sample = intent.hands;
    if (!sample) return null;
    const cos = Math.cos(intent.lookYaw);
    const sin = Math.sin(intent.lookYaw);
    const decay = Math.exp(-dt / HAND_EASE);
    return [0, 1].map((i) => {
      const hand = player.hands[i] as HandState;
      const p = (sample[i] as (typeof sample)[number]).pos;
      const held = hand.anchored;
      // On a vine the hold swings with the player, so it is wherever the hand is on the body.
      const from = player.climbing ? player.position : body;
      const at = player.climbing ? hand.world : hand.anchor;
      // The body's right is (-cos yaw, 0, sin yaw), as in `locomotion.ts`.
      const x = held ? at.x - from.x : p.z * sin - p.x * cos;
      const y = held ? at.y - from.y : p.y;
      const z = held ? at.z - from.z : p.x * sin + p.z * cos;
      const last = this.shown[i] as (typeof this.shown)[number];
      const ease = this.ease[i] as Vec3;
      ease.x *= decay;
      ease.y *= decay;
      ease.z *= decay;
      if (last.ready && last.held !== held) {
        ease.x = last.x - x;
        ease.y = last.y - y;
        ease.z = last.z - z;
      }
      last.held = held;
      last.ready = true;
      last.x = x + ease.x;
      last.y = y + ease.y;
      last.z = z + ease.z;
      return { x: last.x, y: last.y, z: last.z };
    }) as [Vec3, Vec3];
  }
}
