import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { BUNDLED_ASSET_CREDITS, buildLevel } from '@kc/core';
import type { SurfaceMaterial } from '@kc/core';
import { GROUND_DEEP_READS, GROUND_READS, GROUND_SCANS, groundPictures, groundRecipe, groundSettled, groundUrls, layGround, setGroundLoader, snowOnIce, standInPixels } from './ground.js';
import type { GroundRecipe, GroundScan } from './ground.js';
import { withGroundOcclusion } from './groundOcclusion.js';
import { createSurfaceMaterial, disposeSurfaceTextures } from './surfaces.js';
import type { SurfaceQuality } from './surfaces.js';

const HIGH: SurfaceQuality = { textures: true, normalMap: true, triplanar: true, size: 64 };
const HEADSET: SurfaceQuality = { textures: true, normalMap: false, triplanar: true, size: 32 };
const LOW: SurfaceQuality = { textures: false, normalMap: false, triplanar: false, size: 0 };
const PUBLIC = fileURLToPath(new URL('../../public', import.meta.url));
const LISTED = fileURLToPath(new URL('../../../../assets/scans/ground.json', import.meta.url));
const MAPS = ['jungle-world', 'glacier-world', 'outback-station'];
const SCANS = Object.keys(GROUND_SCANS) as GroundScan[];

const ground = (quality: SurfaceQuality, surface: SurfaceMaterial = 'dirt') => createSurfaceMaterial(surface, quality, { color: 0x123456 });

/** The patch run over three.js's own source, as a renderer would at compile time. */
function patched(material: THREE.MeshStandardMaterial) {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    defines: {} as Record<string, string>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}

/** Every photograph a map asks for. */
function scansOf(levelId: string): Set<GroundScan> {
  const used = new Set<GroundScan>();
  for (const { surface: { material } } of buildLevel(levelId).colliders) {
    const recipe = groundRecipe(material, levelId);
    if (recipe) used.add(recipe.over).add(recipe.under);
    if (recipe?.moss) used.add('moss');
    if (material === 'ice' && snowOnIce(levelId) > 0) used.add('snow');
  }
  return used;
}

afterEach(() => {
  disposeSurfaceTextures();
  setGroundLoader(null);
  layGround('');
});

describe('photographed ground', () => {
  it('ships both pictures of every ground, each listed with where it came from and credited', () => {
    const listed = JSON.parse(readFileSync(LISTED, 'utf8')) as { file: string; url: string; licence: string }[];
    const wanted = SCANS.flatMap(groundPictures);
    for (const url of wanted) {
      expect(existsSync(PUBLIC + url), url).toBe(true);
      expect(readFileSync(PUBLIC + url).subarray(1, 7).toString('latin1'), url).toBe('KTX 20');
      const row = listed.find((entry) => entry.file.endsWith(url));
      expect(row?.licence, url).toBe('CC0');
      expect(BUNDLED_ASSET_CREDITS.some((credit) => credit.sourceUrl === row?.url), url).toBe(true);
    }
    expect(listed).toHaveLength(wanted.length);
    expect(readdirSync(`${PUBLIC}/textures/ground`)).toHaveLength(wanted.length);
  });

  it('asks a player to download under 3 MB of ground on any map', () => {
    for (const map of MAPS) {
      const bytes = [...scansOf(map)].flatMap(groundPictures).reduce((sum, url) => sum + statSync(PUBLIC + url).size, 0);
      expect(bytes, map).toBeGreaterThan(1e6);
      expect(bytes / 2 ** 20, map).toBeLessThan(3);
    }
  });

  it('lays two different grounds on every floor, and gives the outback yard its own', () => {
    for (const map of MAPS) {
      for (const surface of ['dirt', 'sand', 'redEarth', 'snow'] as const) {
        const { over, under, share } = groundRecipe(surface, map) as GroundRecipe;
        expect(over).not.toBe(under);
        expect(share).toBeGreaterThan(0.05);
        expect(share).toBeLessThan(0.6);
      }
      expect(groundRecipe('rock', map)).toBeNull();
    }
    expect(groundRecipe('dirt', 'outback-station')?.over).not.toBe(groundRecipe('dirt', 'jungle-world')?.over);
    expect(MAPS.filter((map) => snowOnIce(map) > 0)).toEqual(['glacier-world']);
  });

  it('starts from a generated ground of the photograph’s own colour, so its arrival is not a flash', () => {
    for (const scan of SCANS) {
      const { ch } = standInPixels(scan, 32);
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        for (let i = k; i < ch.length; i += 4) sum += ch[i] as number;
        expect(Math.abs(sum / (32 * 32) - (GROUND_SCANS[scan].mean[k] as number)), `${scan} ${k}`).toBeLessThan(4);
      }
    }
  });

  it('puts the photographs on every material already made, each fetched once', async () => {
    const asked: string[] = [];
    setGroundLoader(async (url) => {
      asked.push(url);
      return Object.assign(new THREE.Texture(), { name: url });
    });
    const shaders = [ground(HIGH), ground(HEADSET)].map(patched);
    for (const { uniforms } of shaders) expect(uniforms.uOverCh?.value).toBeInstanceOf(THREE.DataTexture);
    await groundSettled();
    const { ch, nr } = groundUrls('litter');
    for (const { uniforms } of shaders) {
      expect(uniforms.uOverCh?.value.name).toBe(ch);
      expect(uniforms.uOverNr?.value.name).toBe(nr);
    }
    expect(asked).toHaveLength(new Set(asked).size);
  });

  it('keeps the whole stand-in when either picture is missing', async () => {
    setGroundLoader(async (url) => (url.endsWith('_nr.ktx2') ? null : new THREE.Texture()));
    const missing = patched(ground(HEADSET));
    await groundSettled();
    expect(missing.uniforms.uOverCh?.value).toBeInstanceOf(THREE.DataTexture);
    expect(missing.uniforms.uOverNr?.value).toBeInstanceOf(THREE.DataTexture);
    disposeSurfaceTextures();
    setGroundLoader(async () => Promise.reject(new Error('404')));
    const failed = patched(ground(HEADSET));
    await groundSettled();
    expect(failed.uniforms.uOverCh?.value).toBeInstanceOf(THREE.DataTexture);
  });

  it('reads no more than its count, in the same program on every tier', () => {
    const fragment = patched(ground(HEADSET)).fragmentShader;
    const calls = fragment.split('textureGrad(').length - 1;
    // The grain and the far look are two arms of one branch.
    expect(fragment).toMatch(/away < 4\.0[\s\S]*textureGrad[\s\S]*\} else if \( away > 12\.0/);
    expect(calls - 1).toBe(GROUND_READS + GROUND_DEEP_READS);
    expect(patched(ground(HEADSET)).uniforms.uGroundDeep?.value).toBe(0);
    expect(fragment).toMatch(/if \( uGroundDeep > 0\.0 [^)]*away < 10\.0/);
    expect(GROUND_READS).toBeLessThanOrEqual(6);
    expect(fragment).not.toContain('textureLod(');
    expect(patched(ground(HIGH)).fragmentShader).toBe(fragment);
    expect(ground(HIGH).customProgramCacheKey()).toBe(ground(HEADSET, 'redEarth').customProgramCacheKey());
  });

  it('lays moss in the jungle and nowhere else, in the one program', () => {
    layGround('jungle-world');
    const jungle = ground(HEADSET);
    const mossy = patched(jungle).uniforms;
    layGround('outback-station');
    const other = ground(HEADSET);
    const bare = patched(other).uniforms;
    expect(mossy.uMoss?.value.y).toBeGreaterThan(0.2);
    expect(mossy.uMossCh).not.toBe(mossy.uOverCh);
    expect(bare.uMoss?.value.y).toBe(0);
    expect(bare.uMoss?.value.z).toBe(0);
    expect(bare.uMossCh).toBe(bare.uOverCh);
    expect(jungle.customProgramCacheKey()).toBe(other.customProgramCacheKey());
  });

  it('shares each pixel between its two grounds with nothing left over', () => {
    const fragment = patched(ground(HEADSET)).fragmentShader;
    // One number decides, it is held to 0..1, and every picture of a pair is taken by it.
    expect(fragment).toContain('return smoothstep( -0.14, 0.14,');
    expect(fragment).toContain('w = w < 0.01 ? 0.0 : w > 0.99 ? 1.0 : w;');
    expect(fragment).toContain('mix( over.rgb, under.rgb, w )');
    expect(fragment).toContain('if ( w < 1.0 ) nr += ( 1.0 - w ) *');
    expect(fragment).toContain('nr += w * lower');
  });

  it('leaves the places the baked occlusion of the terrain is put in', () => {
    const material = withGroundOcclusion(ground(HEADSET));
    const fragment = patched(material as THREE.MeshStandardMaterial).fragmentShader;
    expect(fragment).toContain('uOverCh');
    expect(fragment).toMatch(/varying float \w*Ao/);
  });

  it('draws no picture at all on the lowest tier, in the surface’s own colour', () => {
    const plain = ground(LOW);
    expect(plain.userData.ground).toBeUndefined();
    expect(plain.color.getHex()).toBe(0x123456);
  });
});
