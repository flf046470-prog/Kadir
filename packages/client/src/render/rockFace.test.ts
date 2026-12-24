import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { DEFAULT_SETTINGS } from '@kc/core';
import { profileFor } from '../platform/Platform.js';
import { RockBreaks, rockFaceMaterial, rockLook } from './rockFace.js';

const root = new URL('../../../../', import.meta.url);
const maps = ['jungle-world', 'glacier-world', 'outback-station'];

describe('the rock of a map', () => {
  it('is drawn before any photograph has come, and without them', () => {
    for (const id of maps) {
      const material = rockFaceMaterial(id, profileFor('vr', 'medium', DEFAULT_SETTINGS));
      expect((material.map as THREE.DataTexture).image.width).toBeGreaterThan(1);
      expect(material.normalMap).toBeTruthy();
      material.dispose();
    }
  });

  it('finds each of its shader hooks in three.js, and reads four pictures', () => {
    const material = rockFaceMaterial('jungle-world', profileFor('vr', 'medium', DEFAULT_SETTINGS));
    const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
    const shader = { uniforms: {}, vertexShader, fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('vCover = aCover');
    for (const part of ['stoneNear', 'float roughnessFactor = mix( uRockRough.x', 'float lies']) expect(shader.fragmentShader).toContain(part);
    expect(shader.fragmentShader.match(/texture2D\( (map|normalMap|uStone|uStoneNormal),/g)).toHaveLength(4);
  });

  it('ships every scan it asks for, each with its source written down', () => {
    const credits = JSON.parse(readFileSync(new URL('assets/scans/rock.json', root), 'utf8')) as { file: string; licence: string; url: string }[];
    for (const id of maps) {
      for (const name of ['far_color', 'far_normal', 'near_color', 'near_normal']) {
        const file = `packages/client/public/textures/rock/${rockLook(id).scan}_${name}.ktx2`;
        expect(existsSync(new URL(file, root)), file).toBe(true);
        expect(credits.find((c) => c.file === file)?.licence, file).toBe('CC0');
      }
    }
  });

  it('cuts a wall from its scan, by the same amount for the same place, and not evenly', () => {
    for (const id of maps) {
      const [a, b] = [new RockBreaks(7, rockLook(id)), new RockBreaks(7, rockLook(id))];
      const depths = Array.from({ length: 400 }, (_, i) => a.depth(0, 1, i * 0.37, (i % 23) * 0.5, i % 5));
      expect(depths).toEqual(Array.from({ length: 400 }, (_, i) => b.depth(0, 1, i * 0.37, (i % 23) * 0.5, i % 5)));
      expect(Math.min(...depths)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...depths)).toBeLessThanOrEqual(1);
      expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(0.5);
    }
  });
});
