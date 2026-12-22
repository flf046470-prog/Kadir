import type { InputIntent, PlayerSnapshot, PlayerState, Simulation } from '@kc/core';
import { agreesWith, applyNews, copyPlayerState, createPlayerState, rewindTo } from '@kc/core';

import { asSent } from './intent-codec.js';

export interface ReconcileOptions {
  /** Below this positional error the correction is smoothed instead of snapped. */
  smoothThreshold: number;
  /** Above this error the client hard-snaps (teleport, respawn, or a real desync). */
  snapThreshold: number;
  /** Fraction of the remaining error removed per frame while smoothing. */
  smoothRate: number;
}

export const DEFAULT_RECONCILE: ReconcileOptions = {
  smoothThreshold: 0.002,
  snapThreshold: 3.5,
  smoothRate: 0.22,
};

/** The client's clock may be this many ticks off the server's before it is set right. Rafts run on it. */
const CLOCK_SLACK = 2;

interface Entry {
  seq: number;
  intent: InputIntent;
  /** The player as they were before this input: what the client had predicted for the one before it. */
  before: PlayerState;
}

/**
 * Client-side prediction with server reconciliation.
 *
 * The local player is simulated at once from local input. The server uses every input once, in order
 * (`InputQueue`), and each snapshot says which it had got to; so the client looks at what *it* had
 * predicted for that same input, and if the two agree there is nothing to do. Only when something it
 * could not know has happened — a punch, a snare, a respawn — is the player put back and the inputs
 * the server has not seen replayed.
 *
 * It used to compare the server's tick with the client's, as if they were one clock. They never were:
 * by the time a snapshot arrived every input had been "acknowledged", so nothing was ever replayed and
 * each snapshot put the player back a whole round trip. Running straight that only felt late. On the
 * arms, where every stroke is a change, it moved the view 8 cm twenty times a second, 30–55 at worst.
 */
export class PredictionBuffer {
  private history: Entry[] = [];
  private spare: Entry[] = [];
  /** Visual offset that decays to zero, so a small correction never looks like a teleport. */
  readonly smoothingOffset = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly capacity = 180,
    private readonly options: ReconcileOptions = DEFAULT_RECONCILE,
  ) {}

  /**
   * Note an input, and the player it is about to move. Returns it as the server will read it, rounded
   * to what the wire carries: predict with that, or the two drift apart by the rounding.
   */
  record(seq: number, intent: InputIntent, local: PlayerState): InputIntent {
    const entry = this.spare.pop() ?? { seq, intent: asSent(intent), before: createPlayerState({ id: local.id }) };
    entry.seq = seq;
    asSent(intent, entry.intent);
    entry.intent.tick = seq;
    copyPlayerState(entry.before, local);
    this.history.push(entry);
    if (this.history.length > this.capacity) this.spare.push(this.history.shift() as Entry);
    return entry.intent;
  }

  /** Drop everything the server has already accounted for. */
  acknowledge(seq: number): void {
    while (this.history.length > 0 && (this.history[0] as Entry).seq <= seq) this.spare.push(this.history.shift() as Entry);
  }

  pending(): readonly { seq: number; intent: InputIntent }[] {
    return this.history;
  }

  /**
   * Check the local player against a snapshot that has their inputs up to `ack` in it, and put them
   * right if it disagrees. Returns how far that moved them (metres).
   */
  reconcile(sim: Simulation, local: PlayerState, snapshot: PlayerSnapshot, serverTick: number, ack: number): number {
    this.acknowledge(ack);
    const predicted = this.history[0]?.before ?? local;
    // Inputs still on their way will be used on the ticks after this one.
    const clock = serverTick + this.history.length;
    if (agreesWith(predicted, snapshot)) {
      if (Math.abs(sim.tick - clock) >= CLOCK_SLACK) sim.tick = clock;
      applyNews(local, predicted, snapshot);
      return 0;
    }

    const { x, y, z } = local.position;
    rewindTo(local, predicted, snapshot);
    sim.tick = serverTick;
    for (const entry of this.history) {
      copyPlayerState(entry.before, local);
      sim.setIntent(local.id, entry.intent);
      sim.step();
    }

    const dx = x - local.position.x;
    const dy = y - local.position.y;
    const dz = z - local.position.z;
    const error = Math.hypot(dx, dy, dz);
    const offset = this.smoothingOffset;
    if (error > this.options.snapThreshold) {
      offset.x = offset.y = offset.z = 0;
    } else if (error > this.options.smoothThreshold) {
      // Keep drawing where the player *was* drawn, then walk that offset to zero over a few frames.
      offset.x += dx;
      offset.y += dy;
      offset.z += dz;
    }
    return error;
  }

  /** Call once per rendered frame to decay the visual offset. */
  decaySmoothing(): void {
    const k = 1 - this.options.smoothRate;
    const offset = this.smoothingOffset;
    for (const axis of ['x', 'y', 'z'] as const) {
      offset[axis] *= k;
      if (Math.abs(offset[axis]) < 1e-4) offset[axis] = 0;
    }
  }

  clear(): void {
    this.history = [];
    this.smoothingOffset.x = this.smoothingOffset.y = this.smoothingOffset.z = 0;
  }
}
