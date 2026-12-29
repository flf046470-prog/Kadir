import { Simulation, buildLevel, findTags, listLevels } from '@kc/core';
import { describe, expect, it } from 'vitest';

import { DRILL_ENDS, DRILL_TARGET, DRILL_TARGET_AWAY, Drill, placeTarget, type DrillFrame } from './drill.js';

const still: DrillFrame = { x: 0, y: 0, z: 0, grounded: true, grabbing: false, touching: false };
function walkedThrough(): Drill {
  const drill = new Drill();
  for (let x = 0; x < 5; x += 0.1) drill.update({ ...still, x }, 1 / 60);
  return drill;
}

describe('the first half minute', () => {
  it('is walked through by walking, and not by standing or by being put somewhere', () => {
    const drill = new Drill();
    for (let i = 0; i < 600; i++) drill.update(still, 1 / 60);
    drill.update({ ...still, x: 40 }, 1 / 60);
    expect(drill.step).toBe('walk');
    expect(walkedThrough().step).toBe('climb');
  });

  it('is climbed through with a hand on something, and not by a hop or up a slope', () => {
    const drill = walkedThrough();
    for (let y = 0; y < 2; y += 0.1) drill.update({ ...still, y, grounded: false }, 1 / 60);
    for (let y = 0; y < 3; y += 0.1) drill.update({ ...still, y, grabbing: true }, 1 / 60);
    expect(drill.step).toBe('climb');
    let said = false;
    for (let y = 3; y < 4.2; y += 0.1) said ||= drill.update({ ...still, y, grounded: false, grabbing: true }, 1 / 60);
    expect([drill.step, said]).toEqual(['catch', true]);
  });

  it('ends on a touch, says so, and is over a moment later', () => {
    const drill = walkedThrough();
    drill.update(still, 1 / 60);
    drill.update({ ...still, y: 1.5, grounded: false, grabbing: true }, 1 / 60);
    drill.update(still, 1 / 60);
    expect(drill.step).toBe('catch');
    expect(drill.update({ ...still, touching: true }, 1 / 60)).toBe(true);
    expect([drill.step, drill.over]).toEqual(['done', false]);
    drill.update(still, DRILL_ENDS);
    expect(drill.over).toBe(true);
  });

  it('can be left at every step, and says which one it is', () => {
    const drill = new Drill();
    const seen = new Set<string>();
    for (const frame of [still, ...Array.from({ length: 50 }, (_, i) => ({ ...still, x: i / 10 })), { ...still, y: 2, grounded: false, grabbing: true }, { ...still, touching: true }]) {
      expect(drill.content().buttons.map((b) => b.id)).toEqual(['skip']);
      seen.add(drill.content().subtitle);
      drill.update(frame, 1 / 60);
    }
    seen.add(drill.content().subtitle);
    expect(seen.size).toBe(4);
  });
});

describe('the one to be caught', () => {
  it('stands ahead on dry ground on every map, out of reach until it is walked to, and can be caught', () => {
    for (const { id } of listLevels()) {
      const sim = new Simulation({ level: buildLevel(id), modeId: 'training', seed: 7 });
      const me = sim.addPlayer({ id: 'me', name: 'Roo', animalId: 'kangaroo' });
      const target = sim.addPlayer({ id: DRILL_TARGET, name: 'Joey', animalId: 'kangaroo' });
      for (let i = 0; i < 30; i++) sim.step();
      const caught = () => findTags([me, target], (p) => p === me, (p) => p === target).length;
      for (let turn = 0; turn < 8; turn++) {
        me.yaw = (turn * Math.PI) / 4;
        expect(placeTarget(sim.world, me, target, sim.tick), id).toBe(true);
        for (let i = 0; i < 240; i++) sim.step();
        const away = Math.hypot(target.position.x - me.position.x, target.position.z - me.position.z);
        expect([target.alive, target.grounded, caught()], `${id} ${turn}`).toEqual([true, true, 0]);
        expect(Math.abs(away - DRILL_TARGET_AWAY), `${id} ${turn}`).toBeLessThan(1.5);
      }
      Object.assign(me.position, target.position, { x: target.position.x + 0.8 });
      expect(caught(), id).toBe(1);
    }
  });
});
