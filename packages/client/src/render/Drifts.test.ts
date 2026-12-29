import { describe, expect, it } from 'vitest';
import { buildLevel } from '@kc/core';
import { DRIFT_REACH, DRIFT_TALLEST, driftGeometry } from './Drifts.js';
import { bareSpots } from './Undergrowth.js';

describe('snow against the rocks', () => {
  const level = buildLevel('glacier-world');
  const lite = driftGeometry(level, 'lite')!;
  const at = lite.getAttribute('position');

  it('lies on the glacier only, the same every time, and is cheap in a headset', () => {
    expect(driftGeometry(buildLevel('jungle-world'), 'lite')).toBeNull();
    expect(driftGeometry(buildLevel('outback-station'), 'full')).toBeNull();
    expect(driftGeometry(level, 'lite')!.getAttribute('position').array).toEqual(at.array);
    const triangles = lite.getIndex()!.count / 3;
    expect(triangles).toBeGreaterThan(500);
    expect(triangles).toBeLessThan(9000);
  });

  it('faces up, hides nobody, and is off every place where something happens', () => {
    const normal = lite.getAttribute('normal');
    const tops = level.colliders.flatMap((c) => (c.kind === 'box' && (c.surface.material === 'ice' || c.surface.material === 'snow') ? [c.center.y + c.half.y] : []));
    const spots = bareSpots(level);
    let deep = 0;
    for (const i of new Set(lite.getIndex()!.array)) {
      const y = at.getY(i);
      const over = Math.min(...tops.map((t) => (y - t < -0.05 ? Infinity : y - t)));
      expect(over).toBeLessThanOrEqual(DRIFT_TALLEST + 1e-4);
      if (over > 0.15) deep++;
      // Its first row is under the rock, where the smoothing has less to go by.
      expect(normal.getY(i)).toBeGreaterThan(0);
      if (over > 0.05) for (const s of spots) if (Math.abs(s.y - y) < 2.5) expect(Math.hypot(s.x - at.getX(i), s.z - at.getZ(i))).toBeGreaterThan(s.radius - DRIFT_REACH);
    }
    expect(deep).toBeGreaterThan(50);
  });
});
