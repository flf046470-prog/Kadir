import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CAGE_FENCE, PhysicsWorld, RIG_HEIGHT, buildLevel, createMode, makeRaycastResult, rigOver, vec3 } from '@kc/core';
import type { ModeStateView } from '@kc/core';
import { CAGE_MODES, CageShow, boardWords, lampsOf, rigGeometry } from './CageShow.js';
import type { ParticleSpec } from './Effects.js';
import { LIGHT_UNIFORMS } from './lightVolume.js';

const MAPS = ['jungle-world', 'glacier-world', 'outback-station'];
const cagesOf = (id: string) => {
  const arenas = buildLevel(id).arenas ?? [];
  return [arenas.filter((a) => a.open === undefined), arenas.filter((a) => a.open !== undefined)];
};
const state = (modeId: string, more: Partial<ModeStateView> = {}): ModeStateView => ({ modeId, phase: 'playing', timeRemaining: 65.2, scores: {}, roles: {}, headline: 'Joey v Digger', ...more });

describe("the show over a map's cages", () => {
  it('is on for modes there are', () => {
    for (const id of CAGE_MODES) expect(() => createMode(id)).not.toThrow();
  });

  it.each(MAPS)('%s: stands on legs that stop you, where they are drawn', (id) => {
    const world = new PhysicsWorld(buildLevel(id).colliders);
    const hit = makeRaycastResult();
    for (const rings of cagesOf(id)) {
      const rig = rigOver(rings);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        world.raycast(hit, vec3(rig.x + sx * (rig.halfX - 1), rig.y + 1.5, rig.z + sz * rig.halfZ), vec3(sx, 0, 0), 3);
        expect(hit.hit && hit.distance, `${id} leg ${sx} ${sz}`).toBeCloseTo(1 - 0.17, 2);
      }
      // Drawn: nothing between the fence and the lights but the legs, the wires and the cube.
      const at = rigGeometry(rig, true).getAttribute('position');
      let top = -Infinity;
      for (let i = 0; i < at.count; i++) {
        const [px, py, pz] = [at.getX(i), at.getY(i) - rig.y, at.getZ(i)];
        top = Math.max(top, py);
        if (py > CAGE_FENCE + 1.6) continue;
        expect(Math.abs(Math.abs(px - rig.x) - rig.halfX), 'only legs this low').toBeLessThan(0.31);
        expect(Math.abs(Math.abs(pz - rig.z) - rig.halfZ), 'only legs this low').toBeLessThan(0.31);
      }
      expect(top).toBeLessThan(RIG_HEIGHT + 0.4);
      expect(at.count / 3, 'a headset draws it twice').toBeLessThan(5000);
      expect(lampsOf(rig)).toHaveLength(12);
    }
  });

  it('says on its cube what the mode says', () => {
    expect(boardWords(state('cage-fight', { tally: { red: 2, blue: 0 } }))).toEqual({ title: 'CAGE FIGHT', clock: '1:06', red: '2', blue: '0', line: 'Joey v Digger' });
    expect(boardWords(state('last-roo')).red).toBeNull();
    expect(boardWords(state('kangaroo-chase')).title).toBe('THE CAGE');
    expect(boardWords(null).clock).toBe('');
  });

  it('lights the floor under it in a cage mode only, and goes the colour of who won', () => {
    const show = new CageShow(buildLevel('jungle-world'), new THREE.MeshBasicMaterial(), true, false);
    const eye = new THREE.Vector3();
    const lamp = LIGHT_UNIFORMS.uLightRigs.value;
    const run = (seconds: number, now: ModeStateView | null): void => {
      for (let i = 0; i < seconds * 30; i++) show.update(i / 30, 1 / 30, eye, now, 'night', sink, () => 0.5);
    };
    const glow: ParticleSpec[] = [];
    const soft: ParticleSpec[] = [];
    const sink = { glow: (p: ParticleSpec) => glow.push(p), soft: (p: ParticleSpec) => soft.push(p) };
    run(3, state('kangaroo-chase'));
    expect(lamp.g).toBe(0);
    run(4, state('cage-fight'));
    expect(lamp.g).toBeGreaterThan(1);
    expect(glow).toHaveLength(0);
    const [cage] = cagesOf('jungle-world') as [ReturnType<typeof cagesOf>[number]];
    const { center } = cage[0] as { center: { x: number; z: number } };
    // The cage that is fought in, and not the other one.
    const at = LIGHT_UNIFORMS.uLightRigAt.value;
    expect(at[0]?.x).toBeCloseTo(center.x);
    expect(at[1]?.y).toBeGreaterThan(1000);
    show.handle('bout', center);
    run(2, state('cage-fight'));
    // Fire at the bell, from the corners of the cage it rang in, and it stops.
    expect(glow.length).toBeGreaterThan(100);
    for (const p of glow) expect(Math.hypot(p.x - center.x, p.z - center.z)).toBeLessThan(11);
    const lit = glow.length;
    run(1, state('cage-fight'));
    expect(glow).toHaveLength(lit);
    show.handle('fight:blue', center);
    run(1, state('cage-fight'));
    expect(lamp.b).toBeGreaterThan(lamp.r);
    expect(soft.length).toBeGreaterThan(20);
    show.dispose();
    expect(lamp.g).toBe(0);
  });
});
