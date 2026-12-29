import { describe, expect, it } from 'vitest';
import { LevelBuilder, PhysicsWorld, Rand, SimEventQueue, createPlayerState, stepPlayer, vec3 } from '../index.js';
import type { PlayerState } from '../index.js';
import { Buttons, createIntent } from '../input/intent.js';
import type { InputIntent } from '../input/intent.js';
import { onArms } from '../player/state.js';
import { BotArms } from './arms.js';

const DT = 1 / 60;

/** Open ground, and a bot that wants what `wish` says each tick. */
function run(skill: number, seconds: number, wish: (intent: InputIntent, t: number, self: PlayerState) => void) {
  const b = new LevelBuilder(new Rand(1));
  b.box(vec3(0, -1, 0), vec3(200, 1, 200), 'dirt', 0, 'test');
  b.spawn(vec3(0, 0, 0), 0, 'test', 'start');
  const level = b.build({ id: 'arms', name: 'arms', version: 1, seed: 1, killPlaneY: -40, playRadius: 300, ambientColor: 0, skyColor: 0, fogDensity: 0 });
  const ctx = { world: new PhysicsWorld(level.colliders), events: new SimEventQueue(), tick: 0, killPlaneY: -40 };
  const self = createPlayerState({ id: 'bot', position: vec3(0, 0.05, 0) });
  const arms = new BotArms(skill);
  const path: { x: number; z: number; vx: number; vz: number; armed: boolean }[] = [];
  for (let i = 0; i < seconds * 60; i++) {
    const intent = createIntent();
    intent.moveZ = 1;
    wish(intent, i * DT, self);
    ctx.tick++;
    stepPlayer(self, arms.drive(intent, self, DT), ctx, DT);
    path.push({ x: self.position.x, z: self.position.z, vx: self.velocity.x, vz: self.velocity.z, armed: onArms(self) });
  }
  return path;
}
const far = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(b.x - a.x, b.z - a.z);

describe('a bot on its arms', () => {
  it('runs at the speed people do, and better with skill', () => {
    const pace = [0.2, 0.6, 1].map((skill) => {
      const path = run(skill, 6, () => {});
      expect(path.every((p) => p.armed)).toBe(true);
      return far(path[119]!, path.at(-1)!) / 4;
    });
    expect(pace[0]).toBeGreaterThan(3);
    expect(pace[2]).toBeLessThan(6.6);
    expect(pace[1]! - pace[0]!).toBeGreaterThan(0.5);
    expect(pace[2]! - pace[1]!).toBeGreaterThan(0.5);
  });

  it('goes where it is looking, and is not swung about by turning', () => {
    const path = run(0.7, 6, (intent, t) => {
      intent.lookYaw = t < 3 ? 0 : Math.PI / 2;
    });
    const end = path.at(-1)!;
    expect(Math.atan2(end.vx, end.vz)).toBeCloseTo(Math.PI / 2, 0);
    // Straight ahead before the turn, straight along the new heading after it.
    expect(Math.abs(path[170]!.x)).toBeLessThan(0.3);
    expect(Math.abs(end.z - path[270]!.z)).toBeLessThan(0.4);
    expect(Math.max(...path.map((p) => Math.hypot(p.vx, p.vz)))).toBeLessThan(8);
  });

  it('stops when it does not want to go on', () => {
    const path = run(0.7, 5, (intent, t) => {
      intent.moveZ = t < 3 ? 1 : 0;
    });
    expect(far(path[210]!, path.at(-1)!)).toBeLessThan(0.3);
  });

  it('is on its legs to climb, and no faster than the others with something in its hand', () => {
    const climbing = run(0.7, 1, (intent) => {
      intent.buttons |= Buttons.GrabLeft | Buttons.GrabRight;
    });
    expect(climbing.some((p) => p.armed)).toBe(false);
    const carrying = run(0.7, 5, (intent) => {
      intent.buttons |= Buttons.GrabRight | Buttons.Sprint;
    });
    expect(far(carrying[119]!, carrying.at(-1)!) / 3).toBeLessThan(5.2);
  });
});
