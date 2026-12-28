import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BUNDLED_ASSET_CREDITS, SKY_MOMENTS, buildLevel } from '@kc/core';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { sunPositionFor } from './Renderer.js';
import { DAY_LIGHT, SKY_LOOKS } from './moments.js';
import { FIREFLIES, WeatherView, roofAt, roofOf } from './Weather.js';

describe('the skies', () => {
  it('each have their photograph here and its author named', () => {
    for (const moment of SKY_MOMENTS) {
      const { photo } = SKY_LOOKS[moment];
      if (!photo) continue;
      expect(existsSync(fileURLToPath(new URL(`../../public${photo.file}`, import.meta.url))), photo.file).toBe(true);
      const name = photo.file.replace('/sky/', '').replace('.hdr', '');
      expect(BUNDLED_ASSET_CREDITS.some((c) => c.sourceUrl?.endsWith(name)), name).toBe(true);
    }
  });

  it('light from as far off as the day does, over the walls, and leave a night to see by', () => {
    const far = Math.hypot(DAY_LIGHT.x, DAY_LIGHT.y, DAY_LIGHT.z);
    for (const moment of SKY_MOMENTS) {
      const { light, sun, hemi } = SKY_LOOKS[moment];
      expect(Math.hypot(light.x, light.y, light.z), moment).toBeGreaterThan(far * 0.92);
      expect(Math.hypot(light.x, light.y, light.z), moment).toBeLessThan(far * 1.08);
      expect((Math.atan2(light.y, Math.hypot(light.x, light.z)) * 180) / Math.PI, moment).toBeGreaterThan(18);
      expect(sun + hemi, moment).toBeGreaterThan(0.8);
      expect(sunPositionFor(10, -4, light)).toEqual({ x: 10 + light.x, y: light.y, z: light.z - 4 });
    }
  });
});

describe('weather', () => {
  const level = buildLevel('jungle-world');
  const roof = roofOf(level);

  it('stops at the top of things: dry in the cave, down to the ground and the water outside', () => {
    expect(roofAt(roof, -70, 0)).toBeGreaterThan(2);
    const [pool] = level.pools!;
    expect(roofAt(roof, (pool!.minX + pool!.maxX) / 2, pool!.maxZ - 6)).toBeCloseTo(pool!.surfaceY, 3);
    const view = new WeatherView(level, 1);
    expect(view.covered(-70, -2.4, 0), 'nothing measured on a dry day').toBe(false);
    view.set('rain');
    expect(view.covered(-70, -2.4, 0)).toBe(true);
    expect(view.covered(0, 1.6, 3)).toBe(false);
    view.dispose();
  });

  it('drops nothing by day, and is gone when the sky changes', () => {
    const view = new WeatherView(level, 1);
    expect(view.group.children).toHaveLength(0);
    const falls = (): number => view.group.children.filter((m) => m.name === 'fall').length;
    view.set('rain');
    expect(falls()).toBe(2);
    view.set('day');
    expect(falls()).toBe(0);
    // Leaves on the wind, and nothing white in the sky over the jungle.
    expect(view.group.children).toHaveLength(1);
    view.set('night');
    const flies = view.group.children[0] as THREE.Mesh<THREE.InstancedBufferGeometry>;
    expect(flies.geometry.instanceCount).toBe(FIREFLIES);
    const homes = flies.geometry.getAttribute('home');
    for (let i = 0; i < homes.count; i++) expect(homes.getY(i) - roofAt(roof, homes.getX(i), homes.getZ(i))).toBeGreaterThan(0.39);
    view.dispose();
    const dry = new WeatherView(buildLevel('outback-station'), 1);
    dry.set('night');
    expect(dry.group.children).toHaveLength(0);
  });
});
