import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Avatar } from './Avatar.js';
import { NEAR_GONE, NEAR_SOLID, fadeWhenNear, nearShare } from './nearFade.js';

const drawn = (root: THREE.Object3D): Set<THREE.Material> => {
  const out = new Set<THREE.Material>();
  root.traverse((n) => {
    const { isMesh, material } = n as THREE.Mesh;
    if (isMesh) for (const m of [material].flat()) out.add(m);
  });
  return out;
};
const source = (m: THREE.Material): string => {
  const shader = { fragmentShader: 'void main() {\n}', vertexShader: '#include <begin_vertex>\n#include <project_vertex>', uniforms: {}, defines: {} };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  return shader.fragmentShader;
};
const thins = (m: THREE.Material): boolean => source(m).includes('discard');

describe('somebody who comes too close', () => {
  it('is whole at arm\'s length, and gone before their face is in yours', () => {
    expect(nearShare(NEAR_SOLID)).toBe(1);
    expect(nearShare(NEAR_GONE)).toBe(0);
    expect(nearShare(0.6)).toBeGreaterThan(0.3);
    expect(nearShare(0.6)).toBeLessThan(0.7);
    // Far enough to box and to tag: a glove lands at more than this.
    expect(NEAR_SOLID).toBeLessThan(1);
  });

  it('thins in everything they are and wear, and nobody\'s own hands do', () => {
    const outfit = { hat: 'hat_patrol', hands: 'gloves_star' };
    const other = new Avatar('kangaroo', false);
    other.thinsWhenNear = true;
    other.setCosmetics(outfit);
    other.setTeamCoat('red');
    const own = new Avatar('kangaroo', false);
    own.setCosmetics(outfit);
    const theirs = drawn(other.group);
    expect(theirs.size).toBeGreaterThan(5);
    for (const m of theirs) expect(thins(m), `${m.type} ${m.name}`).toBe(true);
    for (const m of drawn(own.group)) expect(thins(m), `own ${m.type} ${m.name}`).toBe(false);
  });

  it('keeps what a material already did to its shader, and does it once', () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
    const plain = mesh.material.customProgramCacheKey();
    mesh.material.onBeforeCompile = (shader) => {
      shader.fragmentShader += '// mine';
    };
    const mine = mesh.material.customProgramCacheKey();
    fadeWhenNear(mesh);
    fadeWhenNear(mesh);
    expect(source(mesh.material)).toContain('// mine');
    expect(source(mesh.material).split('discard')).toHaveLength(2);
    const key = mesh.material.customProgramCacheKey();
    expect(new Set([plain, mine, key]).size).toBe(3);
    expect(key).toContain('mine');
  });
});
