import * as THREE from 'three';
import { CRATE_RARITIES } from '@kc/core';
import type { CrateRarity } from '@kc/core';
import { describe, expect, it } from 'vitest';

import { CrateReveal, beatsBetween, crateTimeline, lidSwing } from './CrateReveal.js';
import type { CrateBeat } from './CrateReveal.js';

const play = (rarity: CrateRarity, reduced: boolean, step = 1 / 60, seconds = 8) => {
  const beats: CrateBeat[] = [];
  const reveal = new CrateReveal({
    draw: rarity === 'legendary' ? { rarity, cosmeticId: 'skin_opal', coins: 0 } : { rarity, coins: 150 },
    wearing: { hat: 'hat_leaf' },
    reduced,
    onBeat: (beat) => beats.push(beat),
  });
  const heights: number[] = [];
  const lean: number[] = [];
  const crate = reveal.group.children[0]!;
  for (let t = 0; t < seconds; t += step) {
    reveal.update(step);
    crate.updateWorldMatrix(true, false);
    heights.push(crate.position.y);
    lean.push(Math.abs(crate.rotation.z));
  }
  return { reveal, beats, heights, lean };
};

describe('a crate opening', () => {
  it.each(CRATE_RARITIES)('gives every beat of a %s once and in order, however long a frame is', (rarity) => {
    const rocks = crateTimeline(rarity, false).rocks.map(() => 'rock');
    for (const step of [1 / 90, 1 / 20, 0.7]) expect(play(rarity, false, step).beats, `${step}`).toEqual(['lit', ...rocks, 'burst', 'shown']);
  });

  it('is over inside five seconds, and a legendary makes you wait the longest', () => {
    const ends = CRATE_RARITIES.map((r) => crateTimeline(r, false).shown);
    expect(Math.max(...ends)).toBe(ends.at(-1));
    expect(ends.at(-1)).toBeGreaterThan(ends[0]!);
    expect(Math.max(...ends)).toBeLessThan(5);
  });

  it('with motion reduced does not knock or flash', () => {
    const { beats, heights, lean } = play('legendary', true);
    expect(beats).toEqual(['burst', 'shown']);
    expect(Math.max(...heights)).toBe(0);
    expect(Math.max(...lean)).toBe(0);
    const moving = play('legendary', false);
    // A heavy chest: a finger's width, never a leap.
    expect(Math.max(...moving.heights)).toBeGreaterThan(0.008);
    expect(Math.max(...moving.heights)).toBeLessThan(0.06);
    expect(Math.max(...moving.lean)).toBeGreaterThan(0.012);
    expect(Math.max(...moving.lean)).toBeLessThan(0.06);
  });

  it('shows what was drawn: a kangaroo wearing it with the rest of what they have on, or coins', () => {
    const { reveal } = play('legendary', false);
    const worn = (reveal as unknown as { avatar: { group: THREE.Group } | null }).avatar;
    expect(worn).not.toBeNull();
    expect((play('common', false).reveal as unknown as { avatar: unknown }).avatar).toBeNull();
    reveal.dispose();
  });

  it('skips to the end once, and says so', () => {
    const beats: CrateBeat[] = [];
    const reveal = new CrateReveal({ draw: { rarity: 'rare', coins: 250 }, wearing: {}, reduced: false, onBeat: (b) => beats.push(b) });
    reveal.update(0.1);
    reveal.skip();
    reveal.skip();
    reveal.update(0.1);
    expect(reveal.finished).toBe(true);
    expect(beats).toEqual(['shown']);
  });

  it('throws the lid back onto its stays, where it stays', () => {
    for (const reduced of [false, true]) {
      expect(lidSwing(-1, reduced)).toBe(0);
      let before = 0;
      for (let t = 0; t < 4; t += 1 / 120) {
        const now = lidSwing(t, reduced);
        expect(now).toBeGreaterThanOrEqual(0);
        expect(now).toBeLessThanOrEqual(1.0001);
        // No frame in which it jumps: at 72 Hz that is a lid that was never seen to open.
        expect(Math.abs(now - before)).toBeLessThan(0.08);
        before = now;
      }
      expect(before).toBeCloseTo(1, 2);
    }
  });

  it('throws coins out and leaves every one of them flat on the floor', () => {
    const { reveal } = play('common', false);
    const thrown = (reveal as unknown as { thrown: THREE.InstancedMesh }).thrown;
    const m = new THREE.Matrix4();
    const up = new THREE.Vector3();
    expect(thrown.count).toBeGreaterThanOrEqual(8);
    for (let i = 0; i < thrown.count; i++) {
      thrown.getMatrixAt(i, m);
      expect(m.elements[13]).toBeLessThan(0.02);
      expect(Math.abs(up.setFromMatrixColumn(m, 1).normalize().y)).toBeGreaterThan(0.99);
    }
    reveal.dispose();
  });

  it('counts a beat on the moment it falls and not again', () => {
    const t = crateTimeline('common', false);
    expect(beatsBetween(t, t.burst - 0.01, t.burst)).toEqual(['burst']);
    expect(beatsBetween(t, t.burst, t.burst + 0.01)).toEqual([]);
  });
});
