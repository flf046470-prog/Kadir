import type { InputIntent } from '@kc/core';
import { createIntent } from '@kc/core';

import { decodeIntent } from './intent-codec.js';

/** The most inputs one tick may use to catch up after a late one. */
const PER_TICK = 3;
/** How long a player is held where they are, waiting for a late input, before the round goes on without it: 250 ms. */
export const MAX_WAIT = 15;
/** Inputs kept for a client that sends them faster than they are used. */
const CAPACITY = 40;
/** How often a standing queue is looked at, in ticks. */
const REVIEW = 120;

/**
 * One client's inputs, in the order they were made, each used exactly once.
 *
 * The server used to move everybody by the latest input it had. The network delivers them unevenly, so
 * on some ticks that skipped one and on others used one twice — and a player's arms are nothing but
 * the difference between one input and the next. Here a tick takes the next input, whenever it was
 * sent. If it has not arrived the player waits for it, and the one after is not late any more: every
 * late input leaves the queue one longer, so it settles at just enough to cover how uneven this
 * connection is. A queue that stays longer than it needs to is used up.
 *
 * Nobody gains by it. What a client is allowed is one input a tick, plus those it was held back for,
 * and it is held back for no more than `MAX_WAIT` in all; after that its last input is repeated and the
 * ones that come late are thrown away, which is what everybody else saw happen.
 */
export class InputQueue {
  private queue: InputIntent[] = [];
  private spare: InputIntent[] = [];
  private last: InputIntent | null = null;
  /** Ticks this player was held for and has not made up. */
  private waited = 0;
  /** The round has gone on without this client: whatever was held up is too late to be used. */
  private missed = false;
  private shortest = CAPACITY;
  private reviewIn = REVIEW;
  /** The number of the last input used (`InputIntent.tick`). */
  ack = 0;

  /** Take a frame off the wire. Throws on a malformed one. */
  push(data: Uint8Array): void {
    const intent = decodeIntent(data, this.spare.pop() ?? createIntent());
    this.queue.push(intent);
    if (this.queue.length > CAPACITY) this.use(this.queue.shift() as InputIntent);
  }

  /** The inputs to move this player by on this tick, or null to repeat the last one. */
  take(out: InputIntent[]): InputIntent[] | null {
    out.length = 0;
    if (this.queue.length === 0) {
      this.shortest = 0;
      // Nothing yet from somebody who has only just joined: they stand where they were put.
      if (this.last === null) return null;
      if (this.waited < MAX_WAIT) {
        this.waited++;
        return out;
      }
      this.missed = true;
      return null;
    }
    if (this.missed) {
      while (this.queue.length > 1) this.use(this.queue.shift() as InputIntent);
      this.missed = false;
    }
    this.next(out);
    while (this.waited > 0 && this.queue.length >= PER_TICK && out.length < PER_TICK) {
      this.waited--;
      this.next(out);
    }
    this.shortest = Math.min(this.shortest, this.queue.length);
    if (--this.reviewIn <= 0) {
      // Never empty in two seconds: one more than it needed all that time. Also what lets a client
      // whose clock runs a little fast be played in full: one extra in 120, and no more.
      if (this.shortest > 0) {
        this.waited = Math.max(0, this.waited - 1);
        this.next(out);
      }
      this.shortest = CAPACITY;
      this.reviewIn = REVIEW;
    }
    return out;
  }

  private next(out: InputIntent[]): void {
    const intent = this.queue.shift();
    if (!intent) return;
    out.push(intent);
    this.use(intent);
  }

  /** Counted as used. The frame is not reused until the next one is, so what `take` returned stays good. */
  private use(intent: InputIntent): void {
    this.ack = intent.tick;
    if (this.last) this.spare.push(this.last);
    this.last = intent;
  }
}
