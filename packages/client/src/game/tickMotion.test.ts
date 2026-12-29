import { describe, expect, it } from 'vitest';
import { Simulation, TICK_DT, buildLevel, createIntent, vec3 } from '@kc/core';
import type { InputIntent, PlayerState, Snapshot } from '@kc/core';
import { ArmLead, BodyMotion, OwnHands, SceneMotion, frameAlpha } from './tickMotion.js';

const ZERO = vec3();

/** Draw `seconds` of a body under `move` at `hz`, ticking it at 60 Hz as `GameClient.frame` does. */
function drawn(hz: number, seconds: number, move: (t: number) => { p: ReturnType<typeof vec3>; v: ReturnType<typeof vec3> }) {
  const motion = new BodyMotion();
  const out: { x: number; y: number; z: number; rig: number }[] = [];
  let accumulated = 0;
  let tick = 0;
  const push = () => {
    const { p, v } = move(tick * TICK_DT);
    motion.push(p, v, ZERO);
  };
  push();
  for (let f = 0; f < hz * seconds; f++) {
    accumulated += 1 / hz;
    while (accumulated >= TICK_DT) {
      accumulated -= TICK_DT;
      tick++;
      push();
    }
    out.push(motion.at({ x: 0, y: 0, z: 0, rig: 0 }, frameAlpha(accumulated)));
  }
  return out;
}

describe('the body between two ticks', () => {
  it.each([72, 80, 90, 120, 144])('moves the same distance every frame of a steady run at %i Hz', (hz) => {
    const run = drawn(hz, 1, (t) => ({ p: vec3(7.2 * t, 0, 0), v: vec3(7.2, 0, 0) }));
    // Past the first tick, which has nothing behind it to come from.
    for (let i = 4; i < run.length; i++) expect(run[i]!.x - run[i - 1]!.x).toBeCloseTo(7.2 / hz, 6);
  });

  it('cuts a respawn instead of flying across the map, and says so once', () => {
    const motion = new BodyMotion();
    motion.push(vec3(0, 0, 0), ZERO, ZERO);
    motion.push(vec3(0.1, 0, 0), vec3(6, 0, 0), ZERO);
    expect(motion.takeCut()).toBe(false);
    motion.push(vec3(40, 3, 0), ZERO, ZERO);
    expect(motion.at({ x: 0, y: 0, z: 0, rig: 0 }, 0.5)).toEqual({ x: 40, y: 3, z: 0, rig: 3 });
    expect(motion.takeCut()).toBe(true);
    expect(motion.takeCut()).toBe(false);
  });

  it('still eases a step up under a headset, and still lands a fall at once', () => {
    const step = new BodyMotion();
    step.push(vec3(0, 0, 0), ZERO, ZERO);
    step.push(vec3(0, 0.3, 0), ZERO, ZERO);
    expect(step.at({ x: 0, y: 0, z: 0, rig: 0 }, 1).rig).toBeLessThan(0.06);
    // Falling at 6 m/s until the ground: the floor under the eyes arrives within a tick of the feet.
    const fall = drawn(72, 1, (t) => ({ p: vec3(0, Math.max(0, 3 - 6 * t), 0), v: vec3(0, 3 - 6 * t > 0 ? -6 : 0, 0) }));
    for (const f of fall) expect(Math.abs(f.rig - f.y)).toBeLessThan(6 * TICK_DT);
  });
});

describe('everything else between two ticks', () => {
  const at = (x: number, ball: number): Snapshot =>
    ({ players: [{ id: 'bot', x, y: 0, z: 0, vx: 7, vy: 0, vz: 0, yaw: 0, pitch: 0, headY: 1.5, hands: null }], entities: [{ id: 1, kind: 'body', gadgetId: 'football', ownerId: '', x: ball, y: 0, z: 0, radius: 0.1 }] }) as unknown as Snapshot;

  it('draws a bot and a ball part of the way, and cuts what was put somewhere else', () => {
    const scene = new SceneMotion();
    scene.push(at(0, 0));
    expect(scene.player('bot', 0.5)?.x).toBe(0);
    scene.push(at(0.1, 0.2));
    expect(scene.player('bot', 0.5)?.x).toBeCloseTo(0.05);
    expect(scene.entities(0.5)[0]?.x).toBeCloseTo(0.1);
    scene.push(at(30, 30));
    expect(scene.player('bot', 0.5)?.x).toBe(30);
    expect(scene.entities(0.5)[0]?.x).toBe(30);
    expect(scene.player('nobody', 0.5)).toBeNull();
  });
});

describe("a headset player's own hands", () => {
  function rig(): { player: PlayerState; intent: InputIntent } {
    const sim = new Simulation({ level: buildLevel('jungle-world'), modeId: 'training' });
    const player = sim.addPlayer({ id: 'me', name: 'Me', animalId: 'kangaroo' });
    const intent = createIntent();
    intent.hands = [0, 1].map((i) => ({ tracked: true, pos: vec3(i ? 0.3 : -0.3, 1.1, 0.4), grip: 0 })) as InputIntent['hands'];
    return { player, intent };
  }

  it('puts a free hand where the controller is this frame, whatever the last tick read', () => {
    const { player, intent } = rig();
    player.hands[1].world = vec3(9, 9, 9);
    const hands = new OwnHands().update(player, intent, vec3(5, 0, 5), 1 / 72)!;
    // Facing +z the body's right is -x.
    expect(hands[1].x).toBeCloseTo(-0.3);
    expect(hands[1].y).toBeCloseTo(1.1);
    expect(hands[1].z).toBeCloseTo(0.4);
  });

  it('keeps a holding hand on its hold while the body moves past it', () => {
    const { player, intent } = rig();
    const own = new OwnHands();
    player.hands[1].anchored = true;
    player.hands[1].anchor = vec3(2, 1.5, 3);
    for (const x of [0, 0.05, 0.1]) {
      const hands = own.update(player, intent, vec3(x, 0, 0), 1 / 72)!;
      expect(x + hands[1].x).toBeCloseTo(2);
      expect(hands[1].z).toBeCloseTo(3);
    }
  });

  it('does not jump when a hand closes', () => {
    const { player, intent } = rig();
    const own = new OwnHands();
    const before = own.update(player, intent, vec3(), 1 / 72)![1];
    player.hands[1].anchored = true;
    player.hands[1].anchor = vec3(before.x + 0.08, before.y, before.z);
    const after = own.update(player, intent, vec3(), 1 / 72)![1];
    expect(Math.abs(after.x - before.x)).toBeLessThan(0.001);
    let settled = after;
    for (let i = 0; i < 20; i++) settled = own.update(player, intent, vec3(), 1 / 72)![1];
    expect(settled.x).toBeCloseTo(before.x + 0.08, 3);
  });
});

describe('an arm that is holding the world', () => {
  const S = Math.sin;
  /** How far the arm has pulled by `t`: strokes of 0.3 m, up to 1.9 m/s. */
  const pulled = (t: number) => 0.15 * (1 - Math.cos(4 * Math.PI * t));

  /** A hand on its hold at 72 Hz, drawn as `GameClient.frame` does: where it is drawn, from where it holds. */
  function strokes(led: boolean, blocked = false) {
    const motion = new BodyMotion();
    const lead = new ArmLead();
    const player = { position: vec3(), velocity: vec3(), hands: [{ vine: -1, anchored: true, drag: Infinity, jumped: false }, { vine: -1, anchored: false }] } as unknown as PlayerState;
    const pose = (t: number): InputIntent => ({ lookYaw: 0, hands: [{ tracked: true, pos: vec3(0, 1.4 - pulled(t), 0.4) }, { tracked: false, pos: vec3() }] }) as unknown as InputIntent;
    let [accumulated, tick, worst] = [0, 0, 0];
    const drawn: number[] = [];
    const step = () => {
      player.position.y = blocked ? 0 : pulled(tick * TICK_DT);
      motion.push(player.position, vec3(0, blocked ? 0 : 0.6 * Math.PI * S(4 * Math.PI * tick * TICK_DT), 0), ZERO);
      lead.tick(player, pose(tick * TICK_DT));
    };
    step();
    for (let f = 1; f < 144; f++) {
      accumulated += 1 / 72;
      while (accumulated >= TICK_DT) {
        accumulated -= TICK_DT;
        tick++;
        step();
      }
      const now = pose(f / 72);
      const a = lead.alpha(frameAlpha(accumulated), 1 / 72);
      const body = motion.at({ x: 0, y: 0, z: 0, rig: 0 }, led ? a : frameAlpha(accumulated), led ? lead.ahead(player, now, accumulated) : undefined);
      drawn.push(body.y);
      if (f > 36) worst = Math.max(worst, Math.abs(body.y + now.hands![0].pos.y - 1.4));
    }
    return { worst, drawn };
  }

  it('moves the view with the arm on the same frame, where it came a tick later', () => {
    expect(strokes(false).worst).toBeGreaterThan(0.028);
    expect(strokes(true).worst).toBeLessThan(0.002);
  });

  it('takes nobody through a ceiling the body has stopped at', () => {
    for (const y of strokes(true, true).drawn.slice(36)) expect(Math.abs(y)).toBeLessThan(0.002);
  });

  it('carries a thrown body on without a lurch when the hand lets go', () => {
    const lead = new ArmLead();
    const player = { position: vec3(), velocity: vec3(3, 0, 0), hands: [{ vine: -1, anchored: true, drag: Infinity, jumped: false }, { vine: -1, anchored: false }] } as unknown as PlayerState;
    const pose = (x: number): InputIntent => ({ lookYaw: 0, hands: [{ tracked: true, pos: vec3(x, 1.4, 0.4) }, { tracked: false, pos: vec3() }] }) as unknown as InputIntent;
    for (let i = 0; i < 30; i++) {
      player.position.x = i * 0.05;
      lead.tick(player, pose(i * 0.05)); // the body's right is -x: the hand goes back as the body goes on
      lead.alpha(0.5, TICK_DT);
    }
    const holding = lead.ahead(player, pose(29.5 * 0.05), TICK_DT / 2).x;
    player.hands[0].anchored = false;
    lead.tick(player, pose(29 * 0.05));
    const thrown = lead.ahead(player, pose(29 * 0.05), TICK_DT / 2).x;
    expect(holding).toBeCloseTo(0.025, 3);
    expect(thrown).toBeCloseTo(holding, 3);
  });
});
