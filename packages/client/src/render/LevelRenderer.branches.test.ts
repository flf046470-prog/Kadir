import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLevel, DEFAULT_SETTINGS } from '@kc/core';
import type { BoxCollider, Collider, CylinderCollider, HeightfieldCollider } from '@kc/core';
import { LevelRenderer } from './LevelRenderer.js';
import type { AssetLibrary } from './AssetLibrary.js';
import { BARK_CARVE, BARK_PROUD, BOUGH_DIP, FLARE_REACH, FLARE_TOP, ROOT_PROUD, SWAY_ATTRIBUTE, barkMaterial, buildTrees, isBough, isTrunk, leafMaterial, treeDetailFor, treeSites } from './Trees.js';
import type { TreeDetail } from './Trees.js';
import { leafCoverage, leafPixels } from './leafTexture.js';
import { profileFor } from '../platform/Platform.js';

/**
 * A tree is a cylinder and some boxes to the physics and is drawn as a tree (`Trees.ts`). What has a
 * right answer without a GPU: the bark is where the climbed surface is, the tops are where a player
 * stands, the roots are in the trunk, the leaves are out of the way, and the whole of it is two draw
 * calls inside its budget.
 */

const LEVELS = ['jungle-world', 'outback-station'] as const;
const DETAILS: TreeDetail[] = ['full', 'lite'];
const DOWN = new THREE.Vector3(0, -1, 0);

const triangles = (g: THREE.BufferGeometry | null): number => (g?.index?.count ?? 0) / 3;

/** Rays against one tree's wood, built on its own so nothing else can be hit. */
function woodOf(trunk: CylinderCollider, boughs: BoxCollider[], detail: TreeDetail, species: 'broadleaf' | 'eucalypt' = 'broadleaf') {
  const { wood } = buildTrees({ colliders: [trunk, ...boughs], props: [], seed: 7 }, species, detail);
  const mesh = new THREE.Mesh(wood, new THREE.MeshBasicMaterial());
  const ray = new THREE.Raycaster();
  return {
    wood,
    hit: (origin: THREE.Vector3, direction: THREE.Vector3): THREE.Vector3 | null => {
      ray.set(origin, direction);
      return ray.intersectObject(mesh)[0]?.point ?? null;
    },
  };
}

describe('tree trunks', () => {
  it('keep the bark on the collider all the way up the climb, and the top where a player stands', () => {
    let proud = 0;
    let cut = 0;
    let flare = 0;
    for (const id of LEVELS) {
      for (const trunk of buildLevel(id).colliders.filter(isTrunk)) {
        const { x, y, z } = trunk.center;
        const base = y - trunk.halfHeight;
        const top = y + trunk.halfHeight;
        for (const detail of DETAILS) {
          const { hit } = woodOf(trunk, [], detail, id === 'outback-station' ? 'eucalypt' : 'broadleaf');
          for (let a = 0; a < 24; a++) {
            const dir = new THREE.Vector3(Math.cos(a * 0.27), 0, Math.sin(a * 0.27));
            const radiusAt = (height: number): number => {
              const point = hit(new THREE.Vector3(x, height, z).addScaledVector(dir, 3), dir.clone().negate());
              expect(point, `${id} trunk ${trunk.id} at ${height}`).not.toBeNull();
              return Math.hypot((point as THREE.Vector3).x - x, (point as THREE.Vector3).z - z) - trunk.radius;
            };
            for (let k = 0; k < 7; k++) {
              const off = radiusAt(base + FLARE_TOP + 0.02 + ((top - 0.08 - base - FLARE_TOP) * k) / 6);
              proud = Math.max(proud, off);
              cut = Math.max(cut, -off);
            }
            for (const h of [0.05, 0.3, 0.6]) flare = Math.max(flare, radiusAt(base + h));
          }
          for (const r of [0, 0.5, 0.85]) {
            const cap = hit(new THREE.Vector3(x + trunk.radius * r, top + 2, z), DOWN);
            expect(cap?.y).toBeCloseTo(top, 5);
          }
        }
      }
    }
    // A few centimetres: the relief, plus a side's flat across the curve on the lightest trunk.
    expect(proud).toBeLessThanOrEqual(BARK_PROUD + 1e-3);
    expect(cut).toBeLessThan(BARK_CARVE + 0.04);
    // The foot does flare, and no further than it says.
    expect(flare).toBeGreaterThan(0.2);
    expect(flare).toBeLessThanOrEqual(FLARE_REACH + 1e-3);
  });

  it('are every trunk, and only trunks: a shed post stays a post', () => {
    for (const id of LEVELS) {
      const level = buildLevel(id);
      const sites = treeSites(level);
      expect(sites.filter((s) => s.crown).length).toBe(level.props.filter((p) => p.kind === 'tree').length);
      expect(sites.reduce((n, s) => n + s.boughs.length, 0)).toBe(level.colliders.filter(isBough).length);
      const posts = level.colliders.filter((c) => c.kind === 'cylinder' && c.surface.material === 'wood' && !isTrunk(c) && c.drawAs !== 'thing');
      if (id === 'outback-station') expect(posts.length).toBeGreaterThan(5);
      else expect(posts.length).toBe(0);
    }
  });
});

describe('tree branches', () => {
  it('lie inside their boxes, with the top on the box top, and the root in the trunk', () => {
    for (const id of LEVELS) {
      const level = buildLevel(id);
      expect(level.colliders.filter(isBough).length).toBeGreaterThan(50);
      for (const { trunk, boughs } of treeSites(level)) {
        for (const bough of boughs) {
          const rootX = bough.center.x - Math.sin(bough.yaw) * bough.half.z;
          const rootZ = bough.center.z - Math.cos(bough.yaw) * bough.half.z;
          expect(Math.hypot(rootX - trunk.center.x, rootZ - trunk.center.z)).toBeLessThanOrEqual(trunk.radius + 1e-6);
          for (const detail of DETAILS) {
            const { wood } = woodOf(trunk, [bough], detail);
            const toLocal = new THREE.Matrix4()
              .compose(new THREE.Vector3(bough.center.x, bough.center.y, bough.center.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), bough.yaw), new THREE.Vector3(1, 1, 1))
              .invert();
            const position = wood.getAttribute('position');
            const point = new THREE.Vector3();
            const tops = [-Infinity, -Infinity, -Infinity];
            let rootEnd = Infinity;
            for (let i = 0; i < position.count; i++) {
              point.fromBufferAttribute(position, i);
              // The trunk and its creepers are not the bough's: it is what stands clear of them.
              const clear = Math.hypot(point.x - trunk.center.x, point.z - trunk.center.z) > trunk.radius + BARK_PROUD + 0.01;
              point.applyMatrix4(toLocal);
              if (Math.abs(point.y) < bough.half.y + 1e-3 && Math.abs(point.x) < 0.3) rootEnd = Math.min(rootEnd, point.z);
              if (!clear || point.z > bough.half.z + 1e-3 || Math.abs(point.y) > 0.5) continue;
              if (bough.center.y - bough.half.y - (trunk.center.y - trunk.halfHeight) < FLARE_TOP) continue;
              expect(Math.abs(point.x)).toBeLessThanOrEqual(bough.half.x + 1e-3);
              expect(Math.abs(point.y)).toBeLessThanOrEqual(bough.half.y + 1e-3);
              const third = Math.min(2, Math.floor(((point.z + bough.half.z) / (bough.half.z * 2)) * 3));
              tops[third] = Math.max(tops[third] as number, point.y);
            }
            // Standing on it: the spine is the box's top, a couple of centimetres under it at the tip.
            for (const top of tops) if (top > -Infinity) expect(bough.half.y - top).toBeLessThanOrEqual(BOUGH_DIP);
            expect(tops[2]).toBeGreaterThan(-Infinity);
            // No gap where a flat end met round bark.
            expect(rootEnd).toBeLessThan(-bough.half.z - 0.2);
          }
        }
      }
    }
  });
});

describe('tree leaves', () => {
  it('stay above the climb and out of the air over a trunk top', () => {
    for (const id of LEVELS) {
      const level = buildLevel(id);
      for (const detail of DETAILS) {
        const { leaves } = buildTrees(level, 'broadleaf', detail);
        const position = (leaves as THREE.BufferGeometry).getAttribute('position');
        const trunks = level.colliders.filter(isTrunk);
        let lowest = Infinity;
        for (let i = 0; i < position.count; i++) {
          const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
          lowest = Math.min(lowest, y);
          for (const t of trunks) {
            const top = t.center.y + t.halfHeight;
            if (y > top && y < top + 1.8 && Math.hypot(x - t.center.x, z - t.center.z) < t.radius) {
              throw new Error(`${id}: a leaf where somebody stands on trunk ${t.id}`);
            }
          }
        }
        // Nobody on the ground has one in their eyes: a kangaroo's are at 1.5 m.
        expect(lowest).toBeGreaterThan(2);
      }
    }
  });

  it('are the only thing the wind moves', () => {
    const { wood, leaves } = buildTrees(buildLevel('jungle-world'), 'broadleaf', 'full');
    expect(wood.getAttribute(SWAY_ATTRIBUTE)).toBeUndefined();
    const sway = (leaves as THREE.BufferGeometry).getAttribute(SWAY_ATTRIBUTE);
    expect(new Set(Array.from(sway.array)).size).toBe(2);

    const compile = (material: THREE.Material) => {
      const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
      const shader = { vertexShader, fragmentShader, uniforms: {} as Record<string, unknown>, defines: {} };
      material.onBeforeCompile(shader as never, undefined as never);
      return shader;
    };
    const foliage = leafMaterial('broadleaf', 'lite', true);
    // A leaf's cut-out alpha picks samples and stays out of the picture: kept, it was a white outline.
    expect([foliage.blending, foliage.blendSrcAlpha, foliage.blendDstAlpha]).toEqual([THREE.CustomBlending, THREE.ZeroFactor, THREE.OneFactor]);
    const leaf = compile(foliage);
    expect(leaf.vertexShader).toContain(`transformed.x += ${SWAY_ATTRIBUTE}`);
    expect(leaf.uniforms.uWind).toBe(foliage.userData.wind);
    // Lit as the crown from both sides, with the sun coming through.
    expect(leaf.fragmentShader).toContain('normal = normalize( vNormal );');
    expect(leaf.fragmentShader).toContain('float behind');
    const gum = compile(barkMaterial(new THREE.MeshStandardMaterial(), 'eucalypt'));
    expect(gum.vertexShader).not.toContain('uWind');
    expect(gum.fragmentShader).toContain('smoothBark');
    // The low tier's bark has no photograph, so none of the words that read one: it did not compile, and gums were not drawn.
    expect(gum.fragmentShader).not.toMatch(/\b(ridge|byHand)\b/);
  });

  it('cover as much of a card far away as close up', () => {
    for (const species of ['broadleaf', 'eucalypt'] as const) {
      let data = leafPixels(species, 256);
      const full = leafCoverage(data);
      expect(full).toBeGreaterThan(0.2);
      expect(full).toBeLessThan(0.75);
      // Averaged down four at a time, as the GPU makes its mip levels.
      for (let width = 128; width >= 8; width /= 2) {
        const next = new Uint8Array(width * width * 4);
        for (let y = 0; y < width; y++) {
          for (let x = 0; x < width; x++) {
            let alpha = 0;
            for (let k = 0; k < 4; k++) alpha += data[((y * 2 + (k >> 1)) * width * 2 + x * 2 + (k & 1)) * 4 + 3] as number;
            next[(y * width + x) * 4 + 3] = alpha / 4;
          }
        }
        data = next;
        expect(leafCoverage(data) / full, `${species} at ${width}`).toBeGreaterThan(0.85);
        expect(leafCoverage(data) / full, `${species} at ${width}`).toBeLessThan(1.3);
      }
    }
  });
});

describe('roots', () => {
  const field = (slope: number): HeightfieldCollider => {
    const hf = buildLevel('jungle-world').colliders.find((c): c is HeightfieldCollider => c.kind === 'heightfield') as HeightfieldCollider;
    const heights = Array.from({ length: 17 * 17 }, (_, i) => (i % 17 > 9 ? -slope : 0));
    return { ...hf, minX: -8, minZ: -8, cellSize: 1, cols: 17, rows: 17, heights, bottom: -9 };
  };
  const trunk = buildLevel('jungle-world').colliders.find(isTrunk) as CylinderCollider;
  const tree = { ...trunk, center: { x: 0, y: trunk.halfHeight, z: 0 } };
  const wood = (colliders: Collider[], species: 'broadleaf' | 'eucalypt' = 'broadleaf') => buildTrees({ colliders, props: [], seed: 3 }, species, 'lite');
  const reach = (g: THREE.BufferGeometry): { far: number; high: number } => {
    const at = g.getAttribute('position');
    let [far, high] = [0, -Infinity];
    for (let i = 0; i < at.count; i++) {
      const out = Math.hypot(at.getX(i), at.getZ(i));
      far = Math.max(far, out);
      if (out > tree.radius + FLARE_REACH + 0.05 && at.getY(i) < 2) high = Math.max(high, at.getY(i));
    }
    return { far, high };
  };

  it('run out over the ground, hardly higher than it, from a tree that stands on ground', () => {
    const grown = reach(wood([tree, field(0)]).wood);
    expect(grown.far).toBeGreaterThan(tree.radius + 1);
    expect(grown.high).toBeGreaterThan(0.01);
    expect(grown.high).toBeLessThanOrEqual(ROOT_PROUD + 1e-6);
    expect(reach(wood([tree]).wood).far).toBeLessThan(tree.radius + 1);
    // A gum has them too, and stands on a flat floor of earth as well as on terrain.
    const flat = buildLevel('outback-station').colliders.find((c): c is BoxCollider => c.kind === 'box' && c.surface.material === 'redEarth') as BoxCollider;
    for (const ground of [field(0), { ...flat, center: { x: 0, y: -flat.half.y, z: 0 } }]) {
      const gum = reach(wood([tree, ground], 'eucalypt').wood);
      expect(gum.far).toBeGreaterThan(tree.radius + 1);
      expect(gum.high).toBeLessThanOrEqual(ROOT_PROUD + 1e-6);
    }
  });

  it('stop where the ground falls away, and move no leaf', () => {
    const at = wood([tree, field(3)]).wood.getAttribute('position');
    for (let i = 0; i < at.count; i++) if (at.getY(i) < 1) expect(at.getX(i)).toBeLessThan(2.6);
    const leaves = (all: Collider[]) => wood(all).leaves?.getAttribute('position').array;
    expect(leaves([tree, field(0)])).toEqual(leaves([tree]));
  });
});

describe('the trees as a whole', () => {
  it('stay inside the triangle budget of each tier', () => {
    const jungle = buildLevel('jungle-world');
    const count = (detail: TreeDetail, bushes: number): number => {
      const { wood, leaves } = buildTrees(jungle, 'broadleaf', detail, bushes);
      return triangles(wood) + triangles(leaves);
    };
    expect(count('full', 0)).toBeLessThan(168_000);
    expect(count('full', 320)).toBeLessThan(183_000);
    expect(count('lite', 60)).toBeLessThan(66_000);
    expect(treeDetailFor(profileFor('vr', 'medium', DEFAULT_SETTINGS).foliageBudget)).toBe('lite');
    expect(treeDetailFor(profileFor('pc', 'medium', DEFAULT_SETTINGS).foliageBudget)).toBe('full');
  });

  it('are two draw calls, with or without art to download, and fetch no tree model', async () => {
    const level = buildLevel('jungle-world');
    const asked: string[] = [];
    const assets = {
      loadMeshes: async () => new Map(),
      loadGeometry: (url: string) => {
        asked.push(url);
        return Promise.resolve(new THREE.BufferGeometry().copy(new THREE.BoxGeometry(1, 1, 1)));
      },
      load: () => Promise.resolve(null),
    } as unknown as AssetLibrary;
    for (const library of [undefined, assets]) {
      const renderer = new LevelRenderer(level, profileFor('pc', 'medium', DEFAULT_SETTINGS), library);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const kinds: string[] = [];
      renderer.group.traverse((o) => {
        const kind = o.userData.kind as string | undefined;
        if (kind) kinds.push(kind);
      });
      expect(kinds.filter((k) => k.startsWith('tree-')).sort()).toEqual(['tree-leaves', 'tree-wood']);
      expect(kinds).not.toContain('tree');
      expect(kinds).not.toContain('bush');

      const leaves = renderer.group.children.find((o) => o.userData.kind === 'tree-leaves') as THREE.Mesh;
      const material = leaves.material as THREE.MeshStandardMaterial;
      renderer.animate(3.5);
      expect(material.userData.wind.value).toBe(3.5);
      expect(material.alphaToCoverage).toBe(true);
      renderer.dispose();
    }
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((u) => /\/(tree|bush)-/.test(u))).toEqual([]);
    // With no samples to cover, a part-covered edge is drawn as a pale outline round every leaf.
    expect(leafMaterial('broadleaf', 'lite', false).alphaToCoverage).toBe(false);
  }, 60_000); // Two whole maps, and what a map costs is not what is asked here.
});
