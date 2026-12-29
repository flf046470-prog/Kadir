import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SnapFlags, VINE_HOLD_HEIGHT, buildLevel, createPlayerState, snapshotPlayer } from '@kc/core';
import type { PlayerSnapshot } from '@kc/core';
import { VINE_LINKS, VINE_SPARE, VinesView, vineGrip } from './Vines.js';

const level = buildLevel('jungle-world');
const vines = level.vines!;
const FRAME = 1 / 72;

/** Where each link of rope `strand` starts and ends, as drawn. */
function drawn(view: VinesView, strand: number): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];
  const m = new THREE.Matrix4();
  for (let k = 0; k < VINE_LINKS; k++) {
    view.mesh.getMatrixAt(strand * VINE_LINKS + k, m);
    if (k === 0) points.push(new THREE.Vector3(0, 0, 0).applyMatrix4(m));
    points.push(new THREE.Vector3(0, -1, 0).applyMatrix4(m));
  }
  return points;
}

/** The nearest a drawn rope comes to a point. */
function gap(points: THREE.Vector3[], at: THREE.Vector3): number {
  return Math.min(...points.slice(1).map((p, i) => new THREE.Line3(points[i]!, p).closestPointToPoint(at, true, new THREE.Vector3()).distanceTo(at)));
}

function riding(vine: number, x: number, down: number): PlayerSnapshot {
  const snap = snapshotPlayer(createPlayerState({ id: 'p' }));
  const { anchor } = vines[vine]!;
  Object.assign(snap, { x: anchor.x + x, y: anchor.y - down - VINE_HOLD_HEIGHT, z: anchor.z });
  snap.flags |= SnapFlags.Climbing | SnapFlags.AnchoredLeft | SnapFlags.AnchoredRight;
  return snap;
}

describe('vines, drawn', () => {
  it('hang straight in one draw call, from inside their bough to the end the simulation gives them', () => {
    const view = new VinesView(level);
    view.update([], FRAME, 0);
    expect(view.mesh.count).toBe(vines.length * VINE_LINKS);
    vines.forEach((vine, i) => {
      const points = drawn(view, i);
      expect(points[0]!.y).toBeGreaterThan(vine.anchor.y);
      expect(points.at(-1)!.y).toBeCloseTo(vine.anchor.y - vine.length, 1);
      expect(Math.hypot(points.at(-1)!.x - vine.anchor.x, points.at(-1)!.z - vine.anchor.z)).toBeLessThan(0.15);
    });
    view.dispose();
    expect(new VinesView({ ...level, vines: [] }).mesh.count).toBe(0);
  });

  it('bend to the hand of whoever is on one, and swing back once let go', () => {
    const view = new VinesView(level);
    const grip = vineGrip(vines, riding(1, 2.5, 4))!;
    expect(grip.vine).toBe(1);
    view.update([grip], FRAME, 0);
    const at = new THREE.Vector3(grip.x, grip.y, grip.z);
    // The held rope is drawn first; the others follow.
    expect(gap(drawn(view, 0), at)).toBeLessThan(0.12);
    expect(view.mesh.count).toBe(vines.length * VINE_LINKS);
    view.update([], FRAME, 0);
    expect(gap(drawn(view, 1), at)).toBeLessThan(0.3); // no snap back in one frame
    for (let i = 0; i < 72 * 6; i++) view.update([], FRAME, 0);
    expect(Math.abs(drawn(view, 1).at(-1)!.x - vines[1]!.anchor.x)).toBeLessThan(0.15);
  });

  it('gives a second holder a strand of their own, and never overruns its instances', () => {
    const view = new VinesView(level);
    const grips = [vineGrip(vines, riding(1, 2.5, 4))!, vineGrip(vines, riding(1, -2, 3))!];
    view.update(grips, FRAME, 0);
    expect(view.mesh.count).toBe((vines.length + 1) * VINE_LINKS);
    grips.forEach((g, i) => expect(gap(drawn(view, i), new THREE.Vector3(g.x, g.y, g.z))).toBeLessThan(0.12));
    view.update(Array.from({ length: 60 }, () => grips[0]!), FRAME, 0);
    expect(view.mesh.count).toBe((vines.length + VINE_SPARE) * VINE_LINKS);
  });

  it('are held at a tracked hand, and by nobody who is only climbing or only holding a wall', () => {
    const snap = riding(0, 1, 4);
    snap.flags &= ~SnapFlags.AnchoredLeft;
    snap.flags |= SnapFlags.HandsTracked;
    snap.hands = [{ x: 9, y: 9, z: 9 }, { x: 0.2, y: 1.8, z: 0.3 }];
    expect(vineGrip(vines, snap)).toMatchObject({ vine: 0, x: snap.x + 0.2, y: snap.y + 1.8, z: snap.z + 0.3 });
    expect(vineGrip(vines, { ...snap, flags: snap.flags & ~SnapFlags.Climbing })).toBeNull();
    expect(vineGrip(vines, { ...snap, flags: snap.flags & ~SnapFlags.AnchoredRight })).toBeNull();
  });
});
