import { describe, expect, it } from 'vitest';
import { Buttons, Simulation, buildLevel, createHandIntent, createIntent, onVine, vec3 } from '@kc/core';
import type { InputIntent, PlayerState } from '@kc/core';
import { SlotTable, decodeSnapshot, encodeSnapshot } from './snapshot-codec.js';
import { PredictionBuffer } from './prediction.js';

/** Ticks between the server simulating an input and the client hearing about it: 100 ms. */
const LAG = 6;

/**
 * A vine puts nothing on the wire, so a client rewound mid-swing has to work out from the
 * quantised snapshot that it is on one, which, and how much rope it has. Run as the game runs it:
 * the client `LAG` ticks ahead, snapshots at 20 Hz through the real codec, each one rewinding it and
 * replaying what the server has not seen.
 */
function ride(start: (player: PlayerState) => void, input: (t: number) => InputIntent, ticks: number): { worst: number; swung: number; missed: number } {
  const level = buildLevel('jungle-world');
  const make = (): Simulation => {
    const sim = new Simulation({ level, modeId: 'training', seed: 1 });
    start(sim.addPlayer({ id: 'p' }));
    return sim;
  };
  const server = make();
  const client = make();
  const prediction = new PredictionBuffer();
  const local = client.players.get('p')!;
  const slots = new SlotTable();
  const sent: InputIntent[] = [];
  let worst = 0;
  let swung = 0;
  let missed = 0;
  for (let t = 1; t <= ticks; t++) {
    const intent = input(t);
    sent.push(intent);
    prediction.record(client.tick + 1, intent);
    client.setIntent('p', intent, false);
    client.step();
    if (t <= LAG) continue;
    server.setIntent('p', sent[t - LAG - 1]!);
    server.step();
    if (t % 3 !== 0) continue;
    const { players } = decodeSnapshot(encodeSnapshot(server.snapshot(), slots), slots, new Map());
    const error = prediction.reconcile(client, local, players[0]!, server.tick);
    if (t < 30) continue;
    worst = Math.max(worst, error);
    if (onVine(server.players.get('p')!)) swung++;
    if (onVine(local) !== onVine(server.players.get('p')!)) missed++;
  }
  return { worst, swung, missed };
}

describe('predicting a swing', () => {
  const vine = buildLevel('jungle-world').vines![0]!;

  it('keeps a grab-button player where the server has them', () => {
    const { worst, swung, missed } = ride(
      (p) => Object.assign(p.position, vec3(vine.anchor.x, vine.anchor.y - 4.5 - 1.65, vine.anchor.z)),
      () => {
        const intent = createIntent();
        intent.buttons = Buttons.GrabLeft | Buttons.GrabRight;
        intent.moveZ = 1;
        return intent;
      },
      400,
    );
    expect(swung).toBeGreaterThan(100);
    expect(missed).toBe(0);
    // Two quantisation steps of the wire's 1 cm.
    expect(worst).toBeLessThan(0.03);
  });

  it('keeps a headset player hauling on the rope where the server has them', () => {
    const { worst, swung, missed } = ride(
      (p) => Object.assign(p.position, vec3(vine.anchor.x + 0.1, vine.anchor.y - 5 - 1.6, vine.anchor.z - 0.3)),
      (t) => {
        const intent = createIntent();
        const hand = createHandIntent();
        hand.tracked = true;
        hand.grip = 1;
        // Six metres a second at its fastest, so the arm is far from where the snapshot had it.
        hand.pos = vec3(0.1, 1.45 + 0.4 * Math.cos(t * 0.25), 0.3 + 0.2 * Math.sin(t * 0.25));
        intent.hands = [createHandIntent(), hand];
        return intent;
      },
      400,
    );
    expect(swung).toBeGreaterThan(100);
    expect(missed).toBe(0);
    expect(worst).toBeLessThan(0.05);
  });
});

describe('predicting a climb', () => {
  it('keeps a headset player pulling fast on a trunk where the server has them', () => {
    // Rewound without its arm, a hand began every replay a round trip ahead of itself: 7 m/s of pull
    // over six ticks is past what a hand can do in one, so the replay let go of the tree.
    const trunk = buildLevel('jungle-world').colliders.find((c) => c.kind === 'cylinder' && c.halfHeight > 5 && c.surface.material === 'wood')!;
    if (trunk.kind !== 'cylinder') throw new Error('no trunk');
    const { worst } = ride(
      (p) => Object.assign(p.position, vec3(trunk.center.x, trunk.center.y - 1, trunk.center.z - trunk.radius - 0.45)),
      (t) => {
        const intent = createIntent();
        const hand = createHandIntent();
        hand.tracked = true;
        hand.grip = 1;
        hand.pos = vec3(0.05, 1.3 + 0.45 * Math.cos(t * 0.26), 0.42);
        intent.hands = [createHandIntent(), hand];
        return intent;
      },
      400,
    );
    expect(worst).toBeLessThan(0.05);
  });
});
