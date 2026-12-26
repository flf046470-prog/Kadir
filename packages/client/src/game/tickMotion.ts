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

  at(out: BodyAt, alpha: number): BodyAt {
    const { prev, cur } = this;
    out.x = prev.x + (cur.x - prev.x) * alpha;
    out.y = prev.y + (cur.y - prev.y) * alpha;
    out.z = prev.z + (cur.z - prev.z) * alpha;
    out.rig = prev.rig + (cur.rig - prev.rig) * alpha;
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
