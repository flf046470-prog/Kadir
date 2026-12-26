import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLevel, DEFAULT_SETTINGS } from '@kc/core';
import type { BoxCollider, Collider } from '@kc/core';
import { POST_PAD, buildCageDressing, buildCageFence, canvasTexture, chainLinkTexture } from './Cage.js';
import { LevelRenderer, colliderMatrix } from './LevelRenderer.js';
import { profileFor } from '../platform/Platform.js';

/**
 * A cage's fence is a box to the physics and chain-link to the eye (`drawAs: 'cage'`). What has a
 * right answer without a GPU: the wire is drawn where the fence stops a player, and the far fence
 * is not thrown away by an alpha test. The far fence itself was measured on a fixed-camera page
 * (`probe-cage.html`, untracked): alpha-tested, 1.7k fence pixels at 30 m and none from 45 m.
 */

const isPanel = (c: Collider): c is BoxCollider => c.kind === 'box' && c.drawAs === 'cage';

describe('the cage fence', () => {
  for (const id of ['jungle-world', 'glacier-world', 'outback-station']) {
    it(`${id}: draws each panel inside the box that stops you, as one draw call`, () => {
      const level = buildLevel(id);
      const panels = level.colliders.filter(isPanel);
      expect(panels).toHaveLength(8 + 14);
      const renderer = new LevelRenderer(level, profileFor('pc', 'high', DEFAULT_SETTINGS));
      const meshes: THREE.InstancedMesh[] = [];
      renderer.group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh && obj.userData.kind === 'cage') meshes.push(obj);
      });
      // The cage, and the twin cage: two rings of seven in one mesh.
      expect(meshes.map((m) => m.count)).toEqual([8, 14]);
      for (const fence of meshes) {
      fence.updateMatrixWorld(true);

      // Each drawn plane's corners, in the frame of the nearest panel's box, are inside it.
      const instance = new THREE.Matrix4();
      const world = new THREE.Matrix4();
      const toBox = new THREE.Matrix4();
      const corner = new THREE.Vector3();
      for (let i = 0; i < fence.count; i++) {
        fence.getMatrixAt(i, instance);
        world.multiplyMatrices(fence.matrixWorld, instance);
        const middle = new THREE.Vector3().setFromMatrixPosition(world);
        const panel = panels.reduce((best, p) =>
          Math.hypot(p.center.x - middle.x, p.center.z - middle.z) < Math.hypot(best.center.x - middle.x, best.center.z - middle.z) ? p : best,
        );
        toBox.copy(
          new THREE.Matrix4().compose(
            new THREE.Vector3(panel.center.x, panel.center.y, panel.center.z),
            new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), panel.yaw),
            new THREE.Vector3(1, 1, 1),
          ),
        ).invert();
        for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const) {
          corner.set(u, v, 0).applyMatrix4(world).applyMatrix4(toBox);
          expect(Math.abs(corner.x)).toBeLessThanOrEqual(panel.half.x + 1e-4);
          expect(Math.abs(corner.y)).toBeLessThanOrEqual(panel.half.y + 1e-4);
          expect(Math.abs(corner.z)).toBeLessThanOrEqual(panel.half.z + 1e-4);
        }
      }
      // Sorted as transparent by its own position, so that has to be the cage's, not the origin.
      const rings = fence.count === 8 ? level.arenas!.slice(0, 1) : level.arenas!.slice(1);
      const mid = (axis: 'x' | 'z') => rings.reduce((sum, a) => sum + a.center[axis], 0) / rings.length;
      expect(Math.hypot(fence.position.x - mid('x'), fence.position.z - mid('z'))).toBeLessThan(0.01);
      }
      renderer.dispose();
    });
  }

  it('covers both rings of a twin cage once, and leaves the way between them open', () => {
    const level = buildLevel('jungle-world');
    const rings = level.arenas!.slice(1);
    const { floor, frame, dispose } = buildCageDressing(rings, true);
    const line = (rings[0]!.center.x + rings[1]!.center.x) / 2;
    // Neither lid reaches over the line: two canvases in one plane fight for every pixel.
    const at = floor.geometry.getAttribute('position');
    for (let i = 0; i < at.count; i += 24) {
      const xs = Array.from({ length: 24 }, (_, k) => at.getX(i + k) - line);
      expect(Math.min(...xs) * Math.max(...xs)).toBeCloseTo(0, 5);
    }
    // Nothing across the gap, and the two posts beside it stand once each.
    const posts = frame.geometry.getAttribute('position');
    let across = 0;
    for (let i = 0; i < posts.count; i++) if (Math.abs(posts.getX(i) - line) < 0.4 && Math.abs(posts.getZ(i) - rings[0]!.center.z) < 1.5) across++;
    expect(across).toBe(0);
    expect(level.colliders.filter((c) => c.kind === 'cylinder' && c.radius < 0.1 && Math.abs(c.center.x - line) < 0.01 && Math.abs(c.center.z - rings[0]!.center.z) < 3)).toHaveLength(2);
    dispose();
  });

  it('is not thrown away at a distance', () => {
    // A mip level averages alpha. Under a third of the tile is wire, so an alpha test that keeps the
    // holes open up close discards the whole fence once it is a few pixels a diamond.
    const texture = chainLinkTexture();
    const data = texture.image.data as Uint8Array;
    let alpha = 0;
    const colours = new Set<string>();
    for (let i = 0; i < data.length; i += 4) {
      alpha += (data[i + 3] as number) / 255;
      colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    }
    const mean = alpha / (data.length / 4);
    expect(mean).toBeGreaterThan(0.15);
    expect(mean).toBeLessThan(0.5);
    // Blended, so a far fence is a grey haze; and grey under the holes too, or the haze goes dark.
    const panels = buildLevel('jungle-world').colliders.filter(isPanel);
    const cage = buildCageFence(panels, colliderMatrix, true);
    const material = cage.fence.material as THREE.MeshStandardMaterial;
    expect(material.alphaTest).toBeLessThan(mean);
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect([...colours]).toHaveLength(1);
    cage.dispose();
  });

  it('wears a canvas over its boards and pads on its posts, red and blue where the teams stand', () => {
    const level = buildLevel('jungle-world');
    const arena = level.arenas![0]!;
    const { floor, frame, dispose } = buildCageDressing([arena], true);
    const lid = new THREE.Box3().setFromObject(floor);
    // Over the boards by less than anyone could see they stand in it, but not in their plane.
    expect(lid.max.y).toBeGreaterThan(arena.center.y + 0.005);
    expect(lid.max.y).toBeLessThan(arena.center.y + 0.02);
    const posts = level.colliders.filter((c) => c.kind === 'cylinder' && Math.hypot(c.center.x - arena.center.x, c.center.z - arena.center.z) < arena.radius + 1);
    expect(posts).toHaveLength(8);
    const at = frame.geometry.getAttribute('position');
    const color = frame.geometry.getAttribute('color');
    const seen = { red: new Set<unknown>(), blue: new Set<unknown>() };
    const reach = new Map(posts.map((p) => [p, { least: Infinity, most: 0 }]));
    for (let i = 0; i < at.count; i++) {
      const away = (c: Collider) => ('center' in c ? Math.hypot(c.center.x - at.getX(i), c.center.z - at.getZ(i)) : Infinity);
      const post = posts.reduce((best, c) => (away(c) < away(best) ? c : best));
      // Shoulder height, and near the post: not the rails that run between them.
      if (Math.abs(at.getY(i) - arena.center.y - 1.2) < 0.25 && away(post) < 0.5) {
        const r = reach.get(post)!;
        r.least = Math.min(r.least, away(post));
        r.most = Math.max(r.most, away(post));
      }
      // `CageFight`: red starts on -Z, blue on +Z.
      if (color.getX(i) > 0.3 && color.getZ(i) < 0.1) {
        seen.red.add(post);
        expect(at.getZ(i)).toBeLessThan(arena.center.z);
      }
      if (color.getZ(i) > 0.3 && color.getX(i) < 0.1) {
        seen.blue.add(post);
        expect(at.getZ(i)).toBeGreaterThan(arena.center.z);
      }
    }
    for (const [post, r] of reach) {
      expect(r.least, 'padding hides the post that stops you').toBeGreaterThan((post as { radius: number }).radius);
      expect(r.most).toBeLessThan(POST_PAD + 0.02);
    }
    expect([seen.red.size, seen.blue.size]).toEqual([2, 2]);
    expect(frame.geometry.index!.count / 3).toBeLessThan(9000);
    // Every face looks outwards, or it is not drawn.
    const normal = frame.geometry.getAttribute('normal');
    const index = frame.geometry.index!;
    const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(at, index.getX(i));
      b.fromBufferAttribute(at, index.getX(i + 1)).sub(a);
      c.fromBufferAttribute(at, index.getX(i + 2)).sub(a);
      if (b.cross(c).length() < 1e-5) continue;
      n.fromBufferAttribute(normal, index.getX(i)).add(new THREE.Vector3().fromBufferAttribute(normal, index.getX(i + 1))).add(new THREE.Vector3().fromBufferAttribute(normal, index.getX(i + 2)));
      expect(b.dot(n)).toBeGreaterThan(0);
    }
    dispose();
  });

  it('paints the red corner on the red side of the canvas', () => {
    const texture = canvasTexture(6, 7.2);
    const { data, width } = texture.image as { data: Uint8Array; width: number };
    const pixel = (x: number, z: number) => {
      const i = (Math.floor((z / 14.4 + 0.5) * width) * width + Math.floor((x / 14.4 + 0.5) * width)) * 4;
      return [data[i]!, data[i + 1]!, data[i + 2]!] as const;
    };
    const red = pixel(0.3, -5.2);
    const blue = pixel(0.3, 5.2);
    expect(red[0]).toBeGreaterThan(red[2] + 40);
    expect(blue[2]).toBeGreaterThan(blue[0] + 40);
    expect(Math.max(...pixel(7, 7)), 'the apron is black').toBeLessThan(70);
    texture.dispose();
  });
});
