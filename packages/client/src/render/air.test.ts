import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SHOWER_COMES, SHOWER_GOES, SHOWER_STAYS, buildLevel, showerAt, showerStart, skyAt } from '@kc/core';
import { SkyDome, slides } from './SkyDome.js';
import { WeatherView } from './Weather.js';
import { SKY_LOOKS, showeryLook } from './moments.js';
import { WIND, blow, gustAt } from './wind.js';

const MAPS = ['jungle-world', 'glacier-world', 'outback-station'];

describe('showers', () => {
  it('come now and then on every map, only over a day, and the same to everybody in the round', () => {
    for (const map of MAPS) {
      let some = 0;
      for (let round = 0; round < 300; round++) {
        const start = showerStart(map, round);
        expect(showerStart(map, round)).toBe(start);
        if (start === null) continue;
        some++;
        expect(skyAt(map, round)).toBe('day');
        expect(start).toBeGreaterThanOrEqual(20);
        expect(start).toBeLessThan(65);
      }
      expect(some / 300, map).toBeGreaterThan(0.04);
      expect(some / 300, map).toBeLessThan(0.25);
    }
    expect(showerStart('jungle-world', 0, 'bunyip')).toBeNull();
  });

  it('come over, stay and go, without a step', () => {
    expect(showerAt(null, 50)).toBe(0);
    expect(showerAt(Number.NaN, 50)).toBe(0);
    expect(showerAt(30, 29)).toBe(0);
    expect(showerAt(30, 30 + SHOWER_COMES + SHOWER_STAYS / 2)).toBe(1);
    expect(showerAt(30, 31 + SHOWER_COMES + SHOWER_STAYS + SHOWER_GOES)).toBe(0);
    for (let t = 0; t < 130; t += 1 / 60) expect(Math.abs(showerAt(30, t + 1 / 60) - showerAt(30, t))).toBeLessThan(0.003);
  });

  it('leave the light where the shadows were worked out for it', () => {
    const whole = showeryLook(SKY_LOOKS.day, SKY_LOOKS.rain, 1);
    expect(whole.light).toBe(SKY_LOOKS.day.light);
    expect(whole.sun).toBeCloseTo(SKY_LOOKS.rain.sun);
    expect(whole.wet).toBe(1);
    expect(showeryLook(SKY_LOOKS.day, SKY_LOOKS.rain, 0)).toBe(SKY_LOOKS.day);
  });

  it('drop nothing until the clouds are over, and nothing once they are gone', () => {
    const weather = new WeatherView(buildLevel('jungle-world'), 0.4);
    const falling = (): number => weather.group.children.filter((m) => m.name === 'fall' && m.visible).length;
    weather.set('day');
    weather.setShower(0.3);
    expect(weather.falling).toBeNull();
    expect(falling()).toBe(0);
    weather.setShower(1);
    expect(weather.falling).toEqual({ kind: 'rain', amount: 1 });
    expect(falling()).toBe(2);
    weather.setShower(0);
    expect(weather.falling).toBeNull();
    expect(falling()).toBe(0);
    weather.dispose();
  });
});

describe('the wind', () => {
  it('has lulls and gusts', () => {
    const all = Array.from({ length: 6000 }, (_, i) => gustAt(i / 10));
    expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...all)).toBeLessThanOrEqual(1);
    expect(all.filter((g) => g < 0.2).length / all.length).toBeGreaterThan(0.2);
    expect(all.filter((g) => g > 0.6).length / all.length).toBeGreaterThan(0.05);
  });

  it('carries things on, never back, however long a frame took', () => {
    blow(1000);
    const from = WIND.gone.value;
    blow(1000.5);
    // Half a second lost to a hitch is not half a second of everything jumping downwind.
    expect(WIND.gone.value - from).toBeGreaterThan(0);
    expect(WIND.gone.value - from).toBeLessThan(0.75);
    blow(3);
    expect(WIND.gone.value - from).toBeLessThan(0.75);
  });
});

describe('the clouds', () => {
  it('start again only while the reading that does is not seen', () => {
    let last = slides(0);
    for (let t = 0.05; t < 200; t += 0.05) {
      const now = slides(t);
      if (now.first < last.first) expect(now.blend).toBeGreaterThan(0.99);
      if (now.second < last.second) expect(now.blend).toBeLessThan(0.01);
      last = now;
    }
  });

  it('are only drawn once there is a photograph, with its sun over the light', () => {
    const dome = new SkyDome();
    expect(dome.mesh.visible).toBe(false);
    dome.set(new THREE.Texture(), 0.4, { x: 58, z: 30 }, 0.8);
    expect(dome.mesh.visible).toBe(true);
    const way = (dome.mesh.material.uniforms.uSunWay as THREE.IUniform<THREE.Vector3>).value;
    expect(way.length()).toBeCloseTo(1);
    expect(Math.asin(way.y)).toBeCloseTo(0.8);
    expect(Math.atan2(way.z, way.x)).toBeCloseTo(Math.atan2(30, 58));
    dome.dispose();
  });
});
