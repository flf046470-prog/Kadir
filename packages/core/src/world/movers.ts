import type { Vec3 } from '../math/vec3.js';
import { vec3 } from '../math/vec3.js';
import type { BoxCollider, Collider } from '../physics/types.js';
import type { PhysicsWorld } from '../physics/world.js';
import type { PlayerState } from '../player/state.js';
import type { MoverDef } from './level.js';

/** One tick in seconds. Written here because the simulation imports this file. */
const TICK_DT = 1 / 60;

/**
 * Things that move under your feet: a raft, a hoist, the planks of a rope bridge.
 *
 * Where one is depends on the tick and nothing else, so nothing about it is sent. A client predicting
 * ahead has the raft where the server will have it when the server gets there, and rewound to a
 * snapshot it finds the raft where it was, because the simulation's tick is rewound with it.
 */

/** A dipping mover's lap: at rest, trembling from here, sinking from here to here, rising again from here. */
const DIP_WARN = 0.58;
const DIP_FROM = 0.7;
const DIP_DOWN = 0.8;
const DIP_UP = 0.9;

/** How far down a dipping mover is, 0 at rest and 1 at the bottom, `p` of the way round its lap. */
function dip(p: number): number {
  const ease = (t: number): number => t * t * (3 - 2 * t);
  if (p < DIP_WARN) return 0;
  // The warning: something is under it.
  if (p < DIP_FROM) return 0.03 * Math.sin((p - DIP_WARN) * 210) ** 2;
  if (p < DIP_DOWN) return ease((p - DIP_FROM) / (DIP_DOWN - DIP_FROM));
  if (p < DIP_UP) return 1;
  return 1 - ease((p - DIP_UP) / (1 - DIP_UP));
}

/** How far a mover is from its middle at `tick`: a sine, so it eases off at both ends by itself. */
export function moverOffset(out: Vec3, mover: MoverDef, tick: number): Vec3 {
  const s = mover.wave === 'dip' ? dip(((((tick * TICK_DT) / mover.period + mover.phase) % 1) + 1) % 1) : Math.sin(((tick * TICK_DT) / mover.period + mover.phase) * Math.PI * 2);
  out.x = mover.amplitude.x * s;
  out.y = mover.amplitude.y * s;
  out.z = mover.amplitude.z * s;
  return out;
}

/** The fastest a mover ever goes, m/s. */
export function moverSpeed(mover: MoverDef): number {
  const a = mover.amplitude;
  if (mover.wave === 'dip') return (Math.hypot(a.x, a.y, a.z) * 1.5) / ((1 - DIP_UP) * mover.period);
  return (Math.hypot(a.x, a.y, a.z) * Math.PI * 2) / mover.period;
}

/**
 * A level's colliders with its movers copied, for one simulation to move. The level itself is plain
 * data that every room on a server shares; a raft moved in one of them must not move in the others.
 */
export function ownMovers(colliders: readonly Collider[], movers: readonly MoverDef[] | undefined): Collider[] {
  const own = [...colliders];
  for (const m of movers ?? []) {
    const c = own[m.collider] as BoxCollider;
    own[m.collider] = { ...c, center: { ...c.center } };
  }
  return own;
}

/** Feet this far over or under a mover's top are standing on it. */
const RIDE_ABOVE = 0.22;
const RIDE_BELOW = 0.16;

export class Movers {
  private readonly rest: Vec3[];
  private readonly delta: Vec3[];
  private readonly offset = vec3();
  /** The tick the colliders are standing at. */
  private at = Number.NaN;

  constructor(
    private readonly world: PhysicsWorld,
    private readonly defs: readonly MoverDef[] = [],
  ) {
    this.rest = defs.map((d) => ({ ...(world.colliders[d.collider] as BoxCollider).center }));
    this.delta = defs.map(() => vec3());
  }

  /** Put every mover where it is at `tick`, and note how far that was from the tick before. */
  advance(tick: number): void {
    if (this.defs.length === 0) return;
    // After a rewind the last place they stood is some other tick's.
    if (this.at !== tick - 1) this.place(tick - 1);
    for (let i = 0; i < this.defs.length; i++) {
      const def = this.defs[i] as MoverDef;
      const rest = this.rest[i] as Vec3;
      const c = (this.world.colliders[def.collider] as BoxCollider).center;
      const d = this.delta[i] as Vec3;
      moverOffset(this.offset, def, tick);
      d.x = rest.x + this.offset.x - c.x;
      d.y = rest.y + this.offset.y - c.y;
      d.z = rest.z + this.offset.z - c.z;
    }
    this.place(tick);
  }

  private place(tick: number): void {
    this.at = tick;
    for (let i = 0; i < this.defs.length; i++) {
      const def = this.defs[i] as MoverDef;
      const rest = this.rest[i] as Vec3;
      moverOffset(this.offset, def, tick);
      this.world.moveCollider(def.collider, rest.x + this.offset.x, rest.y + this.offset.y, rest.z + this.offset.z);
    }
  }

  /**
   * Take a player with whatever they are standing on or holding, after `advance`. Asked of where
   * their feet are rather than remembered, so a client rewound to a snapshot that says nothing about
   * it is carried all the same.
   */
  carry(player: PlayerState): void {
    if (!player.alive) return;
    let carried = false;
    for (let i = 0; i < this.defs.length; i++) {
      const def = this.defs[i] as MoverDef;
      const d = this.delta[i] as Vec3;
      const c = this.world.colliders[def.collider] as BoxCollider;
      for (const hand of player.hands) {
        if (!hand.anchored || hand.anchorCollider !== def.collider) continue;
        hand.anchor.x += d.x;
        hand.anchor.y += d.y;
        hand.anchor.z += d.z;
      }
      if (carried || player.velocity.y > 1) continue;
      const over = player.position.y - (c.center.y - d.y + c.half.y);
      if (over > RIDE_ABOVE || over < -RIDE_BELOW) continue;
      const dx = player.position.x - (c.center.x - d.x);
      const dz = player.position.z - (c.center.z - d.z);
      const cos = Math.cos(c.yaw);
      const sin = Math.sin(c.yaw);
      const margin = player.config.radius * 0.7;
      if (Math.abs(dx * cos - dz * sin) > c.half.x + margin || Math.abs(dx * sin + dz * cos) > c.half.z + margin) continue;
      player.position.x += d.x;
      player.position.y += d.y;
      player.position.z += d.z;
      carried = true;
    }
  }
}
