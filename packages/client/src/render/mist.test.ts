import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BUNDLED_ASSET_CREDITS, DEFAULT_SETTINGS, PhysicsWorld, buildLevel, makeRaycastResult } from '@kc/core';
import { MIST_UNIFORMS, SHAFT_LIGHT, findShafts, installMist, mistLook, setMist, shaftMesh } from './mist.js';
import { skyLook } from './moments.js';
import { BEHIND_SHAFTS, SHAFT_ORDER } from './order.js';
import { LevelRenderer } from './LevelRenderer.js';
import { profileFor } from '../platform/Platform.js';

const WHITE = new THREE.Color(1, 1, 1);
const UP = { x: 0, y: 1, z: 0 };

describe('the morning mist', () => {
  installMist();

  it('is in the fog of everything three.js fogs, once', () => {
    installMist();
    expect(THREE.ShaderChunk.fog_fragment.split('if ( uMist.x > 0.0 )').length).toBe(2);
    expect(THREE.ShaderChunk.fog_vertex).toContain('vMistWay');
    for (const name of ['standard', 'basic', 'sprite', 'points'] as const) {
      const own = THREE.UniformsUtils.clone(THREE.ShaderLib[name].uniforms) as typeof MIST_UNIFORMS;
      expect(own.uMist.value, name).toBe(MIST_UNIFORMS.uMist.value);
    }
  });

  it('lies in the jungle, thins out in a cave and is gone under water', () => {
    const jungle = mistLook('jungle-world');
    expect(jungle).not.toBeNull();
    expect(mistLook('nowhere')).toBeNull();
    const thick = (share: number): number => {
      setMist(jungle, WHITE, 1, UP, share, true);
      return MIST_UNIFORMS.uMist.value.x;
    };
    expect(thick(1)).toBeGreaterThan(thick(0.3));
    expect(thick(0)).toBe(0);
    setMist(null, WHITE, 1, UP, 1, false);
    expect(MIST_UNIFORMS.uMist.value.x).toBe(0);
  });

  it('is each map\'s own: snow low over the ice, red dust in the canyon, and nothing within 15 m of anybody', () => {
    const [snow, dust] = [mistLook('glacier-world')!, mistLook('outback-station')!];
    expect(snow.tint[2]).toBeGreaterThan(snow.tint[0]);
    expect(dust.tint[0]).toBeGreaterThan(dust.tint[2] * 1.2);
    expect(snow.height).toBeLessThan(dust.height);
    for (const look of [snow, dust, mistLook('jungle-world')!]) {
      expect(look.from).toBeGreaterThanOrEqual(15);
      // Somebody 40 m off is still plain to see.
      expect(Math.exp(-look.thick * 25)).toBeGreaterThan(0.8);
    }
  });

  it('is blue with distance, and leaves what is in reach clear', () => {
    const look = mistLook('jungle-world');
    expect(look?.tint[2]).toBeGreaterThan((look?.tint[0] ?? 9) * 1.2);
    expect(look?.from).toBeGreaterThanOrEqual(15);
    // The map's own fog as well: neither has a share of anything nearer.
    expect(THREE.ShaderChunk.fog_fragment).toContain('misty ? 0.7 * max( 0.0, vFogDepth - uMist.z ) : vFogDepth');
    expect(THREE.ShaderChunk.fog_fragment).toContain('max( 0.0, mistFar - uMist.z )');
  });
});

describe('the shafts of sun', () => {
  it('stay behind trees and players: only the ground and the rock are drawn before them', () => {
    const renderer = new LevelRenderer(buildLevel('jungle-world'), profileFor('vr', 'medium', DEFAULT_SETTINGS));
    const before = new Set<string>();
    renderer.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.renderOrder < SHAFT_ORDER) before.add(mesh.userData.kind as string);
    });
    expect([...before].sort()).toEqual(['bedrock', 'cliff', 'terrain']);
    renderer.dispose();
  }, 60_000);

  const level = buildLevel('jungle-world');
  const world = new PhysicsWorld(level.colliders);
  const shafts = findShafts(level, world, 30);

  it('stand where the sun really gets through, apart from one another, the same for everybody', () => {
    expect(shafts.length).toBeGreaterThan(12);
    expect(findShafts(level, world, 30)).toEqual(shafts);
    const { x, y, z } = skyLook(level.id, 'day').light;
    const size = Math.hypot(x, y, z);
    const hit = makeRaycastResult();
    shafts.forEach((s, i) => {
      world.raycast(hit, { x: s.x, y: s.y + 0.2, z: s.z }, { x: x / size, y: y / size, z: z / size }, s.long);
      expect(hit.hit, `shaft ${i}`).toBe(false);
      for (const o of shafts.slice(i + 1)) expect(Math.hypot(o.x - s.x, o.z - s.z)).toBeGreaterThan(3);
    });
  });

  it('are one draw of two triangles each, and dark when the sun is not where they were laid', () => {
    const mesh = shaftMesh(level, shafts) as THREE.Mesh;
    expect((mesh.geometry.getIndex() as THREE.BufferAttribute).count).toBe(shafts.length * 6);
    expect((mesh.material as THREE.ShaderMaterial).depthWrite).toBe(false);
    // Over the ground and the rock, under everything else solid, the sky too: so no player, tree or
    // piece of sky has it in front. A transparent one would be drawn after them all.
    expect((mesh.material as THREE.ShaderMaterial).transparent).toBe(false);
    expect(mesh.renderOrder).toBeGreaterThan(BEHIND_SHAFTS);
    expect(mesh.renderOrder).toBeLessThan(0);
    setMist(mistLook(level.id), WHITE, 1, UP, 1, true);
    expect(SHAFT_LIGHT.value.r).toBeGreaterThan(0);
    setMist(mistLook(level.id), WHITE, 1, UP, 1, false);
    expect(SHAFT_LIGHT.value.r).toBe(0);
    expect(shaftMesh(level, [])).toBeNull();
    expect(findShafts(buildLevel('glacier-world'), world, 30)).toEqual([]);
  });
});

it('ships every new picture of the jungle, CC0 and credited', () => {
  const root = fileURLToPath(new URL('../../../../', import.meta.url));
  const listed = JSON.parse(readFileSync(`${root}assets/scans/jungle.json`, 'utf8')) as { file: string; url: string; licence: string }[];
  expect(listed).toHaveLength(4);
  for (const { file, url, licence } of listed) {
    expect(existsSync(root + file), file).toBe(true);
    expect(licence).toBe('CC0');
    expect(BUNDLED_ASSET_CREDITS.some((c) => c.sourceUrl === url), url).toBe(true);
  }
});
