import { Simulation, TICK_DT, buildLevel } from '@kc/core';
import type { InputIntent, PlayerState } from '@kc/core';

import { encodeIntent } from './intent-codec.js';
import { InputQueue } from './input-queue.js';
import { PredictionBuffer } from './prediction.js';
import { SlotTable, decodeSnapshot, encodeSnapshot } from './snapshot-codec.js';

export interface Ride {
  level: string;
  /** Put the player where the ride starts. Called on the server's copy and on the client's. */
  start: (player: PlayerState) => void;
  /** What they do, by tick, from 1. */
  input: (t: number) => InputIntent;
  ticks: number;
  /** Ticks the message of tick `t` takes, each way. In order, as a socket delivers: a late one holds up the rest. */
  delay?: (t: number) => number;
  /** What happens to them on the server that no client can predict. */
  meddle?: (player: PlayerState, t: number) => void;
  /** After each snapshot, with what it corrected and both copies of the player. */
  onSnapshot?: (error: number, server: PlayerState, client: PlayerState) => void;
}

/**
 * One player, predicted by a client and simulated by a server the way the game does it: input and
 * snapshots through the real codecs and the real queue, a snapshot every third tick, 100 ms there and
 * back unless told otherwise. Returns the size of every correction after the first half second,
 * smallest first, in metres.
 */
export function ride({ level, start, input, ticks, delay = () => 3, meddle, onSnapshot }: Ride): number[] {
  const world = buildLevel(level);
  const make = (): Simulation => {
    const sim = new Simulation({ level: world, modeId: 'training', seed: 1 });
    start(sim.addPlayer({ id: 'p' }));
    return sim;
  };
  const server = make();
  const client = make();
  const prediction = new PredictionBuffer();
  const local = client.players.get('p')!;
  const slots = new SlotTable();
  const queue = new InputQueue();
  const taken: InputIntent[] = [];
  const up: { at: number; data: Uint8Array }[] = [];
  const down: { at: number; data: Uint8Array }[] = [];
  const send = (line: typeof up, t: number, data: Uint8Array): void => {
    line.push({ at: Math.max(line.at(-1)?.at ?? 0, t + delay(t)), data });
  };
  const errors: number[] = [];
  for (let t = 1; t <= ticks; t++) {
    while (down.length > 0 && down[0]!.at <= t) {
      const { tick, ack, players } = decodeSnapshot(down.shift()!.data, slots, new Map());
      const error = prediction.reconcile(client, local, players[0]!, tick, ack);
      if (t < 30) continue;
      errors.push(error);
      onSnapshot?.(error, server.players.get('p')!, local);
    }
    const intent = input(t);
    intent.tick = t;
    send(up, t, encodeIntent(intent));
    client.setIntent('p', prediction.record(t, intent, local));
    client.step();

    while (up.length > 0 && up[0]!.at <= t) queue.push(up.shift()!.data);
    const inputs = queue.take(taken);
    if (inputs) server.queueIntents('p', inputs);
    server.step();
    meddle?.(server.players.get('p')!, t);
    if (server.tick % 3 === 0) send(down, t, encodeSnapshot(server.snapshot(), slots, { ack: queue.ack }));
  }
  return errors.sort((a, b) => a - b);
}

/** Seconds into the ride at tick `t`. */
export const seconds = (t: number): number => (t - 1) * TICK_DT;
