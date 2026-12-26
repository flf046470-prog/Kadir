import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { layGround } from './ground.js';
import { HOLLOW_ATTRIBUTE, ICE_READS, ICE_URL, createIceMaterial, disposeIce, iceSettled } from './ice.js';
import { createSurfaceMaterial, disposeSurfaceTextures } from './surfaces.js';

const PUBLIC = new URL('../../public', import.meta.url).pathname;

function patch(material: THREE.MeshStandardMaterial) {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    defines: {} as Record<string, string>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}
const make = (fetch?: Parameters<typeof createIceMaterial>[3]) => createIceMaterial(false, () => {}, { value: 0 }, fetch);

afterEach(() => {
  disposeSurfaceTextures();
  disposeIce();
  layGround('');
});

describe('glacier ice', () => {
  it('ships its picture, squeezed for the graphics chip', () => {
    expect(existsSync(PUBLIC + ICE_URL)).toBe(true);
    expect(readFileSync(PUBLIC + ICE_URL).subarray(1, 7).toString('latin1')).toBe('KTX 20');
  });

  it('is what every icy thing in the world wears, at both textured tiers', () => {
    for (const normalMap of [true, false]) {
      const material = createSurfaceMaterial('ice', { textures: true, normalMap, triplanar: true, size: 512 }, { color: 0xffffff });
      expect(material.userData.ice).toBe(true);
    }
    expect(createSurfaceMaterial('rock', { textures: true, normalMap: true, triplanar: true, size: 512 }, { color: 0xffffff }).userData.ice).toBeUndefined();
  });

  it('lays snow in world space on a cold map and on no other', () => {
    /** Snow is the largest thing on a rink: drawn into a tile, it stamps the same white cloud in a grid. */
    layGround('glacier-world');
    const cold = make();
    expect(patch(cold).defines.ICE_SNOW).toBe('');
    expect(patch(cold).uniforms).toHaveProperty('uSnowCh');
    layGround('jungle-world');
    const bare = make();
    expect(patch(bare).defines.ICE_SNOW).toBeUndefined();
    expect(bare.customProgramCacheKey()).not.toBe(cold.customProgramCacheKey());
  });

  it('reads a flat side no more often than it says, and gives every read its slopes', () => {
    const { fragmentShader, vertexShader } = patch(make());
    const readsOfASide = (fragmentShader.match(/iceSide\( w,/g) ?? []).length;
    const snow = (fragmentShader.match(/textureGrad\( uSnow/g) ?? []).length;
    expect(readsOfASide + snow).toBe(ICE_READS);
    expect(fragmentShader).not.toMatch(/texture2D\( *u(Ice|Snow)/);
    for (const chunk of ['map_fragment', 'roughnessmap_fragment', 'normal_fragment_maps']) expect(fragmentShader, chunk).not.toContain(`#include <${chunk}>`);
    expect(vertexShader).toContain(`attribute float ${HOLLOW_ATTRIBUTE}`);
  });

  it('is ice before its picture comes and if it never does, and every piece changes at once', async () => {
    const missing = patch(make(async () => null));
    await iceSettled();
    expect(missing.uniforms.uIce?.value).toBeInstanceOf(THREE.DataTexture);
    disposeIce();
    const picture = new THREE.Texture();
    const shaders = [patch(make(async () => picture)), patch(make(async () => picture))];
    await iceSettled();
    for (const shader of shaders) expect(shader.uniforms.uIce?.value).toBe(picture);
  });
});
