import { describe, expect, it } from 'vitest';
import { Buttons, buildLevel, createHandIntent, createIntent, onVine, vec3 } from '@kc/core';
import type { InputIntent, PlayerState } from '@kc/core';
import { ride as run } from './prediction.fixture.js';

/** A vine puts nothing on the wire: how far any snapshot corrected somebody on one, and whether both ends agreed they were. */
function ride(start: (player: PlayerState) => void, input: (t: number) => InputIntent, ticks: number): { worst: number; swung: number; missed: number } {
  let swung = 0;
  let missed = 0;
  const errors = run({
    level: 'jungle-world',
    start,
    input,
    ticks,
    // Something the client has to be put right about, twice a second, or no rewind is ever tried.
    meddle: (player, t) => {
      if (t % 30 === 0) player.velocity.x += 0.4;
    },
    onSnapshot: (_error, server, client) => {
      if (onVine(server)) swung++;
      if (onVine(client) !== onVine(server)) missed++;
    },
  });
  return { worst: errors.at(-1)!, swung, missed };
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
    // The shove itself, a round trip old: 0.4 m/s for a tenth of a second.
    expect(worst).toBeLessThan(0.05);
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
