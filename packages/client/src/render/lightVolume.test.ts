import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLevel } from '@kc/core';
import { skyLook } from './moments.js';
import { SUN_DEPTH_STEPS, SUN_MAP_HEIGHT, SUN_MAP_WIDTH, lightFingerprint, readLight, stopsLight, writeLight } from './lightFile.js';
import type { LightFile } from './lightFile.js';
import { LIGHT_UNIFORMS, SUN_SLACK, bounceTint, installLight, overheadAt, sunFor, sunMatrix, sunSharpness } from './lightVolume.js';

const LEVELS = ['jungle-world', 'glacier-world', 'outback-station'] as const;
const bytesOf = (level: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`../../public/light/${level}.light`, import.meta.url))));

describe.each(LEVELS)('the light of %s', (id) => {
  const bytes = bytesOf(id);
  const level = buildLevel(id);

  it('was worked out for the map as it is built now', async () => {
    const { header } = await readLight(bytes);
    expect(header.level).toBe(id);
    expect(
      header.fingerprint,
      `${id} has changed since its light was worked out. Run: node_modules/.bin/tsx scripts/bake-light.ts ${id}`,
    ).toBe(lightFingerprint(level));
  });

  it('has the shadows of the sun this map is under', async () => {
    const { header } = await readLight(bytes);
    for (const sun of ['day', 'sunset'] as const) {
      const { x, y, z } = skyLook(id, sun).light;
      const [ax, ay, az] = header.suns[sun].along;
      expect((x * ax + y * ay + z * az) / Math.hypot(x, y, z), `${id}, ${sun}: bake its light again`).toBeCloseTo(-1, 4);
    }
  });

  it('is under 1.2 MB', () => expect(bytes.length).toBeLessThan(1_200_000));

  it('reaches every place a player starts, and lights it, by the sky or off the walls', async () => {
    const { header, sky, bounce } = await readLight(bytes);
    for (const { position: p } of level.spawns) {
      const at = [p.x, p.y + 1, p.z].map((v, k) => Math.round((v - (header.origin[k] as number)) / (header.step[k] as number)));
      at.forEach((v, k) => {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(header.count[k] as number);
      });
      const [x, y, z] = at as [number, number, number];
      const point = ((z * header.count[1] + y) * header.count[0] + x) * 4;
      expect((sky[point] as number) + (bounce[point] as number)).toBeGreaterThan(0);
    }
  });
});

it('changes the fingerprint when a solid is moved, resized or turned, and not when a raft is', () => {
  const level = buildLevel('jungle-world');
  const before = lightFingerprint(level);
  const i = level.colliders.findIndex((c) => c.kind === 'box' && stopsLight(c));
  const box = level.colliders[i];
  if (box?.kind !== 'box') throw new Error('no box');
  const other = (change: object) => lightFingerprint({ id: level.id, colliders: level.colliders.with(i, { ...box, ...change }) });
  expect(other({ center: { ...box.center, x: box.center.x + 0.5 } })).not.toBe(before);
  expect(other({ half: { ...box.half, y: box.half.y + 0.5 } })).not.toBe(before);
  expect(other({ yaw: box.yaw + 0.5 })).not.toBe(before);
  expect(lightFingerprint({ id: level.id, colliders: [...level.colliders, { ...box, drawAs: 'mover' }] })).toBe(before);
});

it('reads back what it wrote, depth to a quarter of its steps', async () => {
  const { header } = await readLight(bytesOf('glacier-world'));
  const count: [number, number, number] = [5, 4, 3];
  const noise = (n: number, top: number, salt: number) => Array.from({ length: n }, (_, i) => (Math.imul(i + salt, 2654435761) >>> 0) % top);
  const map = (salt: number) => Uint16Array.from(noise(SUN_MAP_WIDTH * SUN_MAP_HEIGHT, SUN_DEPTH_STEPS >> 2, salt).map((v) => v * 4));
  const file: LightFile = {
    header: { ...header, count },
    sky: Uint8Array.from(noise(240, 256, 1)),
    bounce: Uint8Array.from(noise(240, 256, 2)),
    suns: { day: map(3), sunset: map(4) },
  };
  const back = await readLight(await writeLight(file));
  expect(back.header).toEqual(file.header);
  expect(back.sky).toEqual(file.sky);
  expect(back.bounce).toEqual(file.bounce);
  // Not `toEqual`: over a million numbers it takes seconds.
  for (const sun of ['day', 'sunset'] as const) expect(Buffer.compare(Buffer.from(back.suns[sun].buffer), Buffer.from(file.suns[sun].buffer))).toBe(0);
});

describe('the lighting code', () => {
  installLight();

  it('is put in once, however often it is asked for', () => {
    const before = THREE.ShaderChunk.lights_pars_begin;
    installLight();
    expect(THREE.ShaderChunk.lights_pars_begin).toBe(before);
    expect(before.split('uniform vec4 uLight;').length).toBe(2);
  });

  it('reads the air twice and the sun three times, round a soft edge, and no more', () => {
    const all = THREE.ShaderChunk.lights_pars_begin + THREE.ShaderChunk.lights_fragment_begin + THREE.ShaderChunk.lights_fragment_maps;
    expect(all.match(/uLight\w+, /g)?.length).toBe(5);
    expect(all.match(/textureLod\( uLightSun, /g)?.length).toBe(3);
  });

  it('gives every material the same textures and numbers, which three.js would copy', () => {
    const own = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms);
    for (const [name, uniform] of Object.entries(LIGHT_UNIFORMS)) {
      const { value } = uniform;
      if (Array.isArray(value)) value.forEach((v, i) => expect((own[name] as { value: unknown[] }).value[i], name).toBe(v));
      else expect(own[name]?.value, name).toBe(value);
    }
  });

  it('leaves everything as it was where there is no light for the map', () => {
    expect(LIGHT_UNIFORMS.uLight.value.x).toBe(0);
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain(': getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );');
  });
});

describe('the sun', () => {
  it('sees a point in its map where the bake put it, short by the slack', () => {
    const m = sunMatrix({ across: [1, 0, 0], up: [0, 0, 1], along: [0, -1, 0], from: [-10, -20, -30], size: [40, 80, 60] });
    const p = new THREE.Vector3(10, 5, 20).applyMatrix4(m);
    expect(p.x).toBeCloseTo(0.5, 6);
    expect(p.y).toBeCloseTo(0.5, 6);
    expect(p.z).toBeCloseTo((-5 + 30 - SUN_SLACK) / 60, 6);
  });

  it('is the low one at sunset, and nowhere in particular behind cloud', () => {
    expect([sunFor('day'), sunFor('sunset'), sunFor('night')]).toEqual(['day', 'sunset', 'day']);
    expect([sunSharpness('day'), sunSharpness('night'), sunSharpness('rain'), sunSharpness('snow')]).toEqual([1, 1, 0, 0]);
  });

  it('throws its own colour off the walls: a day as worked out, a sunset redder, a night dimmer', () => {
    const day = bounceTint('day');
    const sunset = bounceTint('sunset');
    const night = bounceTint('night');
    expect(day.r).toBeCloseTo(1, 1);
    expect(day.b).toBeCloseTo(1, 1);
    expect(sunset.r / sunset.b).toBeGreaterThan(1.3);
    expect(night.r + night.g + night.b).toBeLessThan((day.r + day.g + day.b) / 2);
  });
});

it('knows how much sky there is over an eye: an open field, and the back of a cave', async () => {
  const jungle = await readLight(bytesOf('jungle-world'));
  expect(overheadAt(jungle, -95, -2, 0)).toBeLessThan(0.1);
  const glacier = await readLight(bytesOf('glacier-world'));
  expect(overheadAt(glacier, 0, 1.2, 0)).toBeGreaterThan(0.6);
  // On the rink in front of the crevasse, which its zone reaches out over, and down inside it.
  expect(overheadAt(glacier, -31, 0.8, 2)).toBeGreaterThan(0.45);
  expect(overheadAt(glacier, -58, -7, 5)).toBeLessThan(0.25);
});
