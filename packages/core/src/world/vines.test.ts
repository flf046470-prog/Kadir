import { describe, expect, it } from 'vitest';
import { Buttons, createIntent } from '../input/intent.js';
import { Rand } from '../math/rand.js';
import type { Vec3 } from '../math/vec3.js';
import { vec3 } from '../math/vec3.js';
import { makeRaycastResult, makeSurfaceQueryResult } from '../physics/types.js';
import { PhysicsWorld } from '../physics/world.js';
import { respawnPlayer } from '../player/state.js';
import { VINE_HOLD_HEIGHT, onVine } from '../player/vine.js';
import { Simulation } from '../sim/simulation.js';
import { LevelBuilder } from './builder.js';
import type { VineDef } from './level.js';
import { buildLevel } from './index.js';
import '../modes/index.js';

const jungle = buildLevel('jungle-world');
const vines = jungle.vines ?? [];

/**
 * Run from `from` towards `to` with a grab button, hop after `runUp` metres, take every vine on the
 * way and let go of each past the bottom of its swing, `release` of its rope's length on. Returns
 * the vines held and where it landed.
 */
function cross(from: Vec3, to: Vec3, runUp: number, release = 0.6): { held: Set<number>; end: Vec3; wet: boolean } {
  const sim = new Simulation({ level: jungle, modeId: 'training', seed: 1 });
  const player = sim.addPlayer({ id: 'p' });
  respawnPlayer(player, from, 0);
  const intent = createIntent();
  intent.moveZ = 1;
  intent.lookYaw = Math.atan2(to.x - from.x, to.z - from.z);
  const dx = Math.sin(intent.lookYaw);
  const dz = Math.cos(intent.lookYaw);
  const held = new Set<number>();
  let left = -1;
  let wet = false;
  for (let t = 0; t < 900; t++) {
    if (left < 0 && (player.position.x - from.x) * dx + (player.position.z - from.z) * dz > runUp) left = t;
    const air = left < 0 ? -1 : t - left;
    intent.buttons = Buttons.Sprint | (air >= 0 && air < 2 ? Buttons.Jump : 0);
    if (air > 3) {
      const vine = onVine(player) ? (vines[player.hands[0].vine] as VineDef) : null;
      const past = vine ? (player.position.x - vine.anchor.x) * dx + (player.position.z - vine.anchor.z) * dz : 0;
      const rope = vine ? vine.anchor.y - player.position.y - VINE_HOLD_HEIGHT : 0;
      const forward = player.velocity.x * dx + player.velocity.z * dz;
      if (!(vine && forward > 1.5 && past > 1.5 && past > release * rope)) intent.buttons |= Buttons.GrabLeft | Buttons.GrabRight;
    }
    sim.setIntent('p', intent);
    sim.step();
    if (onVine(player)) held.add(player.hands[0].vine);
    if (player.grounded && player.groundMaterial === 'water') wet = true;
    if (held.size > 0 && player.grounded && !onVine(player)) break;
  }
  return { held, end: { ...player.position }, wet };
}

describe('the jungle’s vines', () => {
  it('hang from something solid, clear of everything, with their ends over ground or water', () => {
    expect(vines.length).toBeGreaterThanOrEqual(4);
    const world = new PhysicsWorld(jungle.colliders);
    const ray = makeRaycastResult();
    const near = makeSurfaceQueryResult();
    for (const vine of vines) {
      const { anchor, length } = vine;
      world.raycast(ray, vec3(anchor.x, anchor.y - 0.05, anchor.z), vec3(0, 1, 0), 0.1);
      expect(ray.hit, `${vine.id} hangs from nothing`).toBe(true);
      for (let d = 1; d <= length; d += 0.25) {
        world.closestSurface(near, vec3(anchor.x, anchor.y - d, anchor.z), 0.5);
        expect(near.hit, `${vine.id} runs into something ${d} m down`).toBe(false);
      }
    }
  });

  it('carry a player over the river dry, from one bank to the other, both ways', () => {
    const over = cross(vec3(31.6, 1, 28), vec3(60, 0, 28), 3);
    expect([...over.held]).toEqual([0, 1, 2, 3]);
    expect(over.wet).toBe(false);
    expect(over.end.x).toBeGreaterThan(56);
    const back = cross(vec3(58.9, 1, 28), vec3(30, 0, 28), 2.5);
    expect([...back.held]).toEqual([3, 2, 1, 0]);
    expect(back.wet).toBe(false);
    expect(back.end.x).toBeLessThan(36);
  });

  it('carry a player from one tree-village platform to the next', () => {
    const platform = (i: number): Vec3 => {
      const a = (i / 7) * Math.PI * 2;
      return vec3(-30 + Math.sin(a) * 16, 12.4 + (i % 3) * 2.2, 10 + Math.cos(a) * 16);
    };
    // The last drops four metres on the way, so it is let go of early or it carries right over.
    for (const [from, to, release] of [[6, 0, 0.6], [0, 6, 0.6], [5, 6, 0.3]] as const) {
      const { held, end } = cross(platform(from), platform(to), 2, release);
      expect(held.size, `${from} → ${to} took no vine`).toBe(1);
      expect(end.y, `${from} → ${to} fell short`).toBeGreaterThan(12);
      expect(Math.hypot(end.x - platform(to).x, end.z - platform(to).z)).toBeLessThan(3.6);
    }
  });
});

describe('LevelBuilder.vine', () => {
  it('refuses a rope with nothing to hang from or something in its way, and draws no random numbers', () => {
    const rand = new Rand(7);
    const b = new LevelBuilder(rand);
    b.box(vec3(0, 10, 0), vec3(4, 0.2, 0.3), 'wood');
    b.box(vec3(3, 6, 0), vec3(0.3, 0.3, 0.3), 'wood');
    expect(b.vine(0, 9, 0, 5)).toBe(true);
    expect(b.vine(0, 9, 2, 5)).toBe(false); // beside the bough
    expect(b.vine(0, 7, 0, 5)).toBe(false); // the bough is out of reach over it
    expect(b.vine(2.5, 9, 0, 5)).toBe(false); // the box is
    expect(b.vine(2.5, 9, 0, 2)).toBe(true); // a rope that stops short of it is not
    expect(b.vines.map((v) => v.id)).toEqual(['vine-1', 'vine-2']);
    expect(b.vines[0]!.anchor.y).toBeCloseTo(9.8, 6);
    expect(rand.next()).toBe(new Rand(7).next());
  });
});
