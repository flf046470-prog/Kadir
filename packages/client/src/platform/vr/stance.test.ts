import { describe, expect, it } from 'vitest';
import { PhysicsWorld, SimEventQueue, DEFAULT_SURFACE, createIntent, createHandIntent, createPlayerState, stanceEyeHeight, stepPlayer, vec3 } from '@kc/core';
import { ADULT, PEOPLE, runningArms } from '@kc/core/player/person.fixture.js';
import type { Person } from '@kc/core/player/person.fixture.js';

import { Stance } from './stance.js';

const DT = 1 / 60;

/** A person in a headset, in their own room, over a flat field; `turn` is the comfort turn. */
function inTheRoom(who: Person, options: { seated?: boolean; turn?: number; walls?: boolean } = {}) {
  const turn = options.turn ?? 0;
  const boxes = [{ kind: 'box' as const, id: 0, center: vec3(0, -2, 0), half: vec3(200, 2, 200), yaw: 0, surface: { ...DEFAULT_SURFACE } }];
  if (options.walls) boxes.push({ kind: 'box', id: 1, center: vec3(0, 5, 2), half: vec3(20, 5, 1), yaw: 0, surface: { ...DEFAULT_SURFACE } });
  const ctx = { world: new PhysicsWorld(boxes), events: new SimEventQueue(), tick: 0, killPlaneY: -50 };
  const player = createPlayerState({ id: 'vr', position: vec3() });
  const stance = new Stance();
  const head = { x: 0.8, y: who.eye, z: -0.5 };
  const rig = { x: 0, y: 0, z: 0 };
  /** A tick. `arms` puts the hands, from the point of the floor under the head, facing the way they face. */
  const step = (yaw: number, arms: (intent: ReturnType<typeof createIntent>) => void): void => {
    stance.track(head, DT, options.seated ?? false, 0);
    const intent = createIntent();
    intent.lookYaw = yaw;
    intent.headHeight = head.y - stance.drop;
    intent.hands = [createHandIntent(), createHandIntent()];
    for (const hand of intent.hands) hand.tracked = true;
    arms(intent);
    // From under the head to the middle of the room, as `VRInput.sample` has them.
    const hx = head.x * Math.cos(turn) + head.z * Math.sin(turn);
    const hz = head.z * Math.cos(turn) - head.x * Math.sin(turn);
    for (const hand of intent.hands) {
      hand.pos.x += hz * Math.sin(yaw) - hx * Math.cos(yaw);
      hand.pos.z += hx * Math.sin(yaw) + hz * Math.cos(yaw);
    }
    stance.forTick(intent, turn);
    ctx.tick++;
    stepPlayer(player, intent, ctx, DT);
    stance.tookStep(player.walked, turn);
    stance.rig(rig, player.position.x, player.position.y, player.position.z, turn, 1);
  };
  /** Where the head is drawn, in the world. */
  const eyes = () => ({ x: rig.x + head.x * Math.cos(turn) + head.z * Math.sin(turn), y: rig.y + head.y, z: rig.z + head.z * Math.cos(turn) - head.x * Math.sin(turn) });
  return { player, stance, head, step, eyes };
}

const atRest = (intent: ReturnType<typeof createIntent>): void => {
  for (const [i, hand] of intent.hands!.entries()) hand.pos = vec3(i ? 0.2 : -0.2, 0.4, 0.25);
};

describe('the height a headset player is stood at', () => {
  it('lets everybody run on their own arms, wherever in the room they are and whichever way they face', () => {
    for (const who of PEOPLE) {
      for (const [yaw, turn] of [[0, 0], [2, 0.7]] as const) {
        const room = inTheRoom(who, { turn });
        for (let i = 0; i < 300; i++) room.step(yaw, (intent) => runningArms(intent, who, { speed: 4 }, i * DT));
        const { x, z } = room.player.position;
        expect((x * Math.sin(yaw) + z * Math.cos(yaw)) / 5, `${who.name}, facing ${yaw}`).toBeGreaterThan(3);
        // The eyes are over the body and at the height the server has them.
        expect(room.eyes().x).toBeCloseTo(x, 6);
        expect(room.eyes().y - room.player.position.y).toBeCloseTo(stanceEyeHeight(who.eye), 6);
      }
    }
  });

  it('is measured again when they stand up, and not when they jump or kneel', () => {
    const { stance } = inTheRoom(ADULT);
    const track = (y: number, seconds: number): void => {
      for (let t = 0; t < seconds; t += DT) stance.track({ x: 0, y, z: 0 }, DT, false, 0);
    };
    track(1.2, 1);
    const sitting = stance.drop;
    track(1.6, 0.3); // up and down again
    track(1.2, 1);
    expect(stance.drop).toBeCloseTo(sitting, 6);
    track(1.634, 3);
    expect(1.634 - stance.drop).toBeCloseTo(stanceEyeHeight(1.634), 2);
    const up = stance.drop;
    track(0.9, 3);
    expect(stance.drop).toBeCloseTo(up, 2);
    expect(stance.crouched).toBe(true);
  });

  it('is an adult\u2019s for somebody who says they are sitting down', () => {
    const { stance } = inTheRoom(ADULT);
    stance.track({ x: 0, y: 1.2, z: 0 }, DT, true, 0);
    expect(1.2 - stance.drop).toBeCloseTo(stanceEyeHeight(1.634), 6);
  });
});

describe('a player who walks about their room', () => {
  it('is followed by their body, and the world does not move for it', () => {
    const { player, head, step, eyes } = inTheRoom(ADULT, { turn: 1.1 });
    for (let i = 0; i < 30; i++) step(0.3, atRest);
    const from = eyes();
    let furthest = 0;
    let shook = 0;
    for (let i = 0; i < 120; i++) {
      head.x -= 0.8 * DT;
      const before = eyes();
      step(0.3, atRest);
      const now = eyes();
      furthest = Math.max(furthest, Math.hypot(now.x - player.position.x, now.z - player.position.z));
      shook = Math.max(shook, Math.abs(Math.hypot(now.x - before.x, now.z - before.z)));
    }
    // The head went 1.6 m, and so did the view: not a millimetre added or taken away.
    expect(Math.hypot(eyes().x - from.x, eyes().z - from.z)).toBeCloseTo(1.6, 6);
    expect(shook).toBeLessThan(1e-6);
    expect(furthest).toBeLessThan(0.06);
  });

  it('leans over a wall their body stops at', () => {
    const { player, head, step, eyes } = inTheRoom(ADULT, { walls: true });
    for (let i = 0; i < 30; i++) step(0, atRest);
    for (let i = 0; i < 72; i++) {
      head.z += 1 * DT;
      // Hands at their sides: held out, they would meet the wall first and hold them off it.
      step(0, (intent) => intent.hands!.forEach((hand, k) => (hand.pos = vec3(k ? 0.2 : -0.2, 0.4, -0.3))));
    }
    expect(player.position.z).toBeLessThan(1);
    expect(eyes().z).toBeCloseTo(1.2, 2);
  });
});
