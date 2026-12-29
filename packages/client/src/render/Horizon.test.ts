import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { listLevels } from '@kc/core';
import { HORIZONS, HORIZON_HIGH, HORIZON_LOW, horizonGeometry } from './Horizon.js';

const root = new URL('../../../../', import.meta.url);

describe('the horizon', () => {
  it('has two pictures for every map', () => {
    for (const { id } of listLevels()) {
      expect(HORIZONS.has(id), id).toBe(true);
      for (const part of ['color', 'light']) expect(existsSync(new URL(`packages/client/public/textures/horizon/${id}_${part}.ktx2`, root)), `${id} ${part}`).toBe(true);
    }
  });

  it('covers the band the renders cover', () => {
    const [, low, high] = /LOW, HIGH = (-?[\d.]+), (-?[\d.]+)/.exec(readFileSync(new URL('tools/horizon/render.py', root), 'utf8'))!;
    expect([Number(low), Number(high)]).toEqual([HORIZON_LOW, HORIZON_HIGH]);
  });

  it('puts each direction where the picture has it: north in the middle, east on the right', () => {
    const g = horizonGeometry();
    const p = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    const at = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      at.fromBufferAttribute(p, i);
      expect(at.length()).toBeCloseTo(1, 5);
      if (uv.getY(i) > 0) expect((Math.asin(at.y) * 180) / Math.PI).toBeCloseTo(HORIZON_LOW + uv.getY(i) * (HORIZON_HIGH - HORIZON_LOW), 3);
      if (Math.abs(uv.getX(i) - 0.5) < 1e-6) expect(at.z).toBeLessThan(0);
      if (Math.abs(uv.getX(i) - 0.75) < 1e-6) expect(at.x).toBeGreaterThan(0);
    }
  });
});
