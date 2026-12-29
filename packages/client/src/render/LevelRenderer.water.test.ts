import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLevel, DEFAULT_SETTINGS } from '@kc/core';
import { LevelRenderer } from './LevelRenderer.js';
import { profileFor } from '../platform/Platform.js';

/** Water moves by a clock of its own (`Water.ts`), and `LevelRenderer.animate` is what winds it. */
describe('water animation wiring', () => {
  function waterMaterials(renderer: LevelRenderer): THREE.MeshStandardMaterial[] {
    const found: THREE.MeshStandardMaterial[] = [];
    renderer.group.traverse((obj) => {
      if (!(obj instanceof THREE.InstancedMesh)) return;
      const mat = obj.material as THREE.MeshStandardMaterial;
      // Water is the only material `LevelRenderer.material()` marks transparent — see
      // surfaces.test.ts's "marks water transparent and nothing else".
      if (mat.transparent && mat.customProgramCacheKey() === 'water') found.push(mat);
    });
    return found;
  }

  it('never throws before the first frame is drawn', () => {
    // The ordinary case: every match starts here, one frame before the first real render.
    const level = buildLevel('jungle-world');
    const renderer = new LevelRenderer(level, profileFor('pc', 'high', DEFAULT_SETTINGS));
    expect(() => renderer.animate(3)).not.toThrow();
    renderer.dispose();
  });

  it('drives every water material and only water materials from animate(time)', () => {
    const level = buildLevel('jungle-world');
    const renderer = new LevelRenderer(level, profileFor('pc', 'high', DEFAULT_SETTINGS));

    const water = waterMaterials(renderer);
    expect(water.length).toBeGreaterThan(0);
    renderer.animate(6);
    const clock = (mat: THREE.Material) => (mat.userData.waterTime as { value: number } | undefined)?.value;
    for (const mat of water) expect(clock(mat)).toBe(6);
    renderer.group.traverse((obj) => {
      if (!(obj instanceof THREE.InstancedMesh)) return;
      if (!water.includes(obj.material as THREE.MeshStandardMaterial)) expect(clock(obj.material as THREE.Material)).toBeUndefined();
    });

    renderer.dispose();
  });

  it('draws water in front of ground at the same depth, and nothing else that way', () => {
    // A flat terrain triangle in the jungle river's plane flickered against the water over it.
    const level = buildLevel('jungle-world');
    const renderer = new LevelRenderer(level, profileFor('pc', 'high', DEFAULT_SETTINGS));
    const water = waterMaterials(renderer);
    expect(water.length).toBeGreaterThan(0);
    for (const mat of water) {
      expect(mat.polygonOffset).toBe(true);
      expect(mat.polygonOffsetFactor).toBeLessThan(0);
      expect(mat.polygonOffsetUnits).toBeLessThan(0);
    }
    renderer.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) if (!water.includes(mat as THREE.MeshStandardMaterial)) expect(mat.polygonOffset).toBe(false);
    });
    renderer.dispose();
  });
});
