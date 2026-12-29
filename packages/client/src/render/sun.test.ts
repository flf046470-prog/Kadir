import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { SHADOW_EXTENT, SHADOW_LEAD, shadowFocusFor, sunPositionFor } from './Renderer.js';

/**
 * The sun's angle, tested away from the renderer because this half has a right answer and the
 * other half needs a GPU (see darkness.test.ts's note on the same split).
 *
 * The sun used to sit at elevation 55.7° (`atan(80 / hypot(48, 26))`), written once in the
 * constructor and once again, by hand, in `updateShadowFocus`. Measured on an isolated boulder
 * held clear of the ice floor it sits on: at 55.7° the cast shadow is a sliver mostly hidden
 * behind the boulder's own silhouette from an ordinary play-height camera — 74,903 shadow-coloured
 * pixels in an 800×450 frame. Lowering it to this file's angle measured 98,450 in the same frame,
 * an unmistakable elongated patch rather than a sliver, on every map at once because every level
 * shares one `Renderer`.
 */
describe('sunPositionFor', () => {
  it('sits well below the old 55.7° — every object should read as grounded, not overhead-lit', () => {
    const pos = sunPositionFor(0, 0);
    const elevationDeg = (Math.atan2(pos.y, Math.hypot(pos.x, pos.z)) * 180) / Math.PI;
    expect(elevationDeg).toBeLessThan(45);
    expect(elevationDeg).toBeGreaterThan(20); // not so low it grazes the horizon or clips a map edge
  });

  it('keeps the same azimuth family, so the change is depth rather than direction', () => {
    const pos = sunPositionFor(0, 0);
    const azimuthDeg = (Math.atan2(pos.z, pos.x) * 180) / Math.PI;
    // The original was ~28.5°; every level's geometry and existing screenshots were built around
    // roughly this compass direction, so only the elevation was meant to move.
    expect(azimuthDeg).toBeGreaterThan(15);
    expect(azimuthDeg).toBeLessThan(40);
  });

  it('offsets by a fixed amount as the focus point moves, the way updateShadowFocus relies on', () => {
    // This is the guarantee that replaced two hand-written positions: whatever point the shadow
    // frustum is re-centred on, the sun keeps the same relative offset from it.
    const origin = sunPositionFor(0, 0);
    const moved = sunPositionFor(30, -12);
    expect(moved.x - origin.x).toBeCloseTo(30, 10);
    expect(moved.z - origin.z).toBeCloseTo(-12, 10);
    expect(moved.y).toBe(origin.y);
  });
});

describe('shadowFocusFor', () => {
  it('covers the view ahead further than the old map covered anything, and some ground behind', () => {
    for (const yaw of [0, 1, -2.5]) {
      const at = shadowFocusFor(10, -4, yaw, 2048);
      const ahead = (at.x - 10) * Math.sin(yaw) + (at.z + 4) * Math.cos(yaw);
      expect(ahead).toBeCloseTo(SHADOW_LEAD, 0);
      expect(ahead + SHADOW_EXTENT).toBeGreaterThan(60);
      expect(SHADOW_EXTENT - ahead).toBeGreaterThan(15);
    }
  });

  it('moves by whole texels as the light sees them, so no edge crawls while a player walks', () => {
    const size = 1024;
    const texel = (SHADOW_EXTENT * 2) / size;
    const from = sunPositionFor(0, 0);
    const light = new THREE.OrthographicCamera();
    light.position.set(from.x, from.y, from.z);
    light.lookAt(0, 0, 0);
    light.updateMatrixWorld();
    const seen = (x: number, z: number) => new THREE.Vector3(x, 0, z).applyMatrix4(light.matrixWorldInverse);
    const start = shadowFocusFor(0, 0, 0.3, size);
    const zero = seen(start.x, start.z);
    let moved = 0;
    for (let step = 1; step <= 60; step++) {
      const at = shadowFocusFor(step * 0.037, step * 0.021, 0.3, size);
      const to = seen(at.x, at.z).sub(zero);
      for (const d of [to.x / texel, to.y / texel]) expect(Math.abs(d - Math.round(d))).toBeLessThan(1e-6);
      moved = Math.max(moved, Math.hypot(to.x, to.y));
    }
    expect(moved).toBeGreaterThan(1);
  });
});
