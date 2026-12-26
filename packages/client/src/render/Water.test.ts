import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createWaterMaterial, waterLook, waterNormalData } from './Water.js';

describe('water', () => {
  it('has a ripple map that tiles, points up, and is not flat', () => {
    const size = 64;
    const data = waterNormalData(size);
    const at = (x: number, y: number, c: number) => data[(((y + size) % size) * size + ((x + size) % size)) * 4 + c]! / 127.5 - 1;
    let seam = 0;
    let inside = 0;
    let slope = 0;
    for (let i = 0; i < size; i++) {
      seam += Math.abs(at(0, i, 0) - at(-1, i, 0)) + Math.abs(at(i, 0, 1) - at(i, -1, 1));
      inside += Math.abs(at(20, i, 0) - at(19, i, 0)) + Math.abs(at(i, 20, 1) - at(i, 19, 1));
      for (let j = 0; j < size; j++) {
        expect(at(i, j, 2)).toBeGreaterThan(0.4);
        slope += Math.abs(at(i, j, 0));
      }
    }
    expect(seam).toBeLessThan(inside * 1.6);
    expect(slope / size ** 2).toBeGreaterThan(0.08);
  });

  it("is written into three.js's own shader, every piece of it", () => {
    // Each `replace` that misses its line does nothing and says nothing.
    const material = createWaterMaterial({ look: waterLook('outback-station') });
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain('vWaterHalf =');
    for (const piece of ['waterRipple( vec2 p )', 'vec3 ripple =', 'float glance', 'bodyRipples( vWaterWorld.xz )', 'rings.z', 'ripple.xy += rings.xy', '0.75, waterFoam', 'mix( landLit, radiance']) expect(shader.fragmentShader).toContain(piece);
    expect(shader.uniforms.uWaterTime).toBe(material.userData.waterTime);
    expect(shader.uniforms.uRippleCount).toBeDefined();
    material.dispose();
  });
});
