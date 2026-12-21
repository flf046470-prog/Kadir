import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_SETTINGS, buildLevel } from '@kc/core';
import { LevelRenderer } from './LevelRenderer.js';
import { PLANT_KINDS, PLANT_VARIANTS, bouncePadGeometry, isBouncePad, isMound, moundGeometry, plantGeometry } from './Plants.js';
import { profileFor } from '../platform/Platform.js';

const triangles = (g: THREE.BufferGeometry): number => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
const boxOf = (g: THREE.BufferGeometry): THREE.Box3 => g.boundingBox as THREE.Box3;

/** What a ray sees of a geometry's outside: a face wound backwards is culled, as it is on screen. */
function hits(g: THREE.BufferGeometry, from: THREE.Vector3, towards: THREE.Vector3): THREE.Intersection[] {
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
  return new THREE.Raycaster(from, towards.clone().normalize()).intersectObject(mesh);
}

describe('bounce pads', () => {
  for (const lite of [false, true]) {
    for (const frost of [false, true]) {
      it(`keeps inside the cylinder a player lands on (lite ${lite}, frost ${frost})`, () => {
        const g = bouncePadGeometry(lite, frost);
        const pos = g.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          expect(Math.hypot(pos.getX(i), pos.getZ(i))).toBeLessThanOrEqual(1 + 1e-6);
          expect(Math.abs(pos.getY(i))).toBeLessThanOrEqual(1 + 1e-6);
        }
      });

      it(`has its cap where the feet are (lite ${lite}, frost ${frost})`, () => {
        const g = bouncePadGeometry(lite, frost);
        // Half-height 0.35 m: 0.2 of the unit is 7 cm. Past 0.75 of the radius the rim rolls over.
        for (let r = 0; r <= 0.75; r += 0.05) {
          for (let a = 0; a < 12; a++) {
            const x = Math.sin(a * 0.52) * r;
            const z = Math.cos(a * 0.52) * r;
            const hit = hits(g, new THREE.Vector3(x, 3, z), new THREE.Vector3(0, -1, 0))[0];
            expect(hit, `nothing drawn under a foot at radius ${r.toFixed(2)}`).toBeDefined();
            expect(hit?.point.y ?? -1).toBeGreaterThan(0.75);
          }
        }
        // And from the side there is a cap and a stem, not a hole.
        expect(hits(g, new THREE.Vector3(3, 0, 0), new THREE.Vector3(-1, 0, 0)).length).toBeGreaterThan(0);
        expect(hits(g, new THREE.Vector3(3, -0.8, 0), new THREE.Vector3(-1, 0, 0)).length).toBeGreaterThan(0);
      });
    }
  }

  it.each(['jungle-world', 'glacier-world'])('%s draws every pad as a toadstool and no drum', (id) => {
    const level = buildLevel(id);
    const pads = level.colliders.filter(isBouncePad);
    expect(pads.length).toBeGreaterThan(3);
    const world = new LevelRenderer(level, profileFor('pc', 'medium', DEFAULT_SETTINGS));
    const instanced: THREE.InstancedMesh[] = [];
    world.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) instanced.push(o);
    });
    const drawn = instanced.filter((m) => m.userData.kind === 'pad');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.count).toBe(pads.length);
    const matrix = new THREE.Matrix4();
    pads.forEach((pad, i) => {
      drawn[0]?.getMatrixAt(i, matrix);
      const top = new THREE.Vector3(0, 1, 0).applyMatrix4(matrix);
      expect(top.y).toBeCloseTo(pad.center.y + pad.halfHeight, 5);
      expect(Math.hypot(top.x - pad.center.x, top.z - pad.center.z)).toBeLessThan(1e-4);
      const rim = new THREE.Vector3(1, 0, 0).applyMatrix4(matrix);
      expect(Math.hypot(rim.x - pad.center.x, rim.z - pad.center.z)).toBeCloseTo(pad.radius, 4);
      // Nothing else stands in the middle of it: neither the bare cylinder nor the old small mushroom.
      for (const other of instanced) {
        if (other === drawn[0]) continue;
        for (let k = 0; k < other.count; k++) {
          other.getMatrixAt(k, matrix);
          const e = matrix.elements;
          const inside = Math.hypot((e[12] as number) - pad.center.x, (e[14] as number) - pad.center.z) < 0.01;
          expect(inside && (e[13] as number) < 1, `${other.userData.kind ?? 'collider'} drawn in a pad`).toBe(false);
        }
      }
    });
    world.dispose();
  });
});

describe('termite mounds', () => {
  it('fill their cylinders without leaving them, with a crown to stand on', () => {
    expect(buildLevel('outback-station').colliders.filter(isMound).length).toBeGreaterThan(8);
    for (let v = 0; v < PLANT_VARIANTS; v++) {
      for (const lite of [false, true]) {
        const g = moundGeometry(v, lite);
        const pos = g.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          expect(Math.hypot(pos.getX(i), pos.getZ(i))).toBeLessThanOrEqual(1 + 1e-6);
          expect(Math.abs(pos.getY(i))).toBeLessThanOrEqual(1 + 1e-6);
        }
        for (let a = 0; a < 12; a++) {
          const out = new THREE.Vector3(Math.sin(a * 0.52), 0, Math.cos(a * 0.52));
          // A body half a metre wide is stopped where the mound is drawn: never a quarter radius short.
          expect(hits(g, out.clone().multiplyScalar(3), out.clone().negate())[0]?.distance ?? 9).toBeLessThan(2.3);
          expect(hits(g, out.clone().multiplyScalar(0.45).setY(3), new THREE.Vector3(0, -1, 0))[0]?.point.y ?? -1).toBeGreaterThan(0.9);
        }
      }
    }
  });
});

describe('small plants', () => {
  /** What the sculpts they replaced spent. */
  const BEFORE = { mushroom: 700, flower: 575, crystal: 880, stalagmite: 900 };

  for (const kind of PLANT_KINDS) {
    it(`${kind}: stands on the ground, prop-sized, three different ones`, () => {
      const shapes = new Set<string>();
      for (let v = 0; v < PLANT_VARIANTS; v++) {
        for (const lite of [false, true]) {
          const g = plantGeometry(kind, v, lite);
          const box = boxOf(g);
          expect(box.min.y).toBeLessThan(0.001);
          expect(box.min.y).toBeGreaterThan(-0.25);
          expect(box.max.y).toBeGreaterThan(kind === 'stalagmite' ? 1.5 : 0.2);
          expect(box.max.y).toBeLessThan(kind === 'stalagmite' ? 2 : 0.85);
          const pos = g.getAttribute('position');
          for (const x of pos.array) expect(Number.isFinite(x)).toBe(true);
          expect(triangles(g)).toBeLessThan(BEFORE[kind] * (lite ? 0.45 : 1.15));
          if (!lite) shapes.add(Array.from(pos.array.slice(0, 60), (n) => n.toFixed(4)).join());
        }
      }
      expect(shapes.size).toBe(PLANT_VARIANTS);
    });
  }

  it('is wound outwards: seen from above and from the side', () => {
    for (const kind of ['mushroom', 'crystal', 'stalagmite'] as const) {
      for (let v = 0; v < PLANT_VARIANTS; v++) {
        const g = plantGeometry(kind, v, false);
        const above = hits(g, new THREE.Vector3(0.004, 5, 0.003), new THREE.Vector3(0, -1, 0))[0];
        // The first thing met from above is the crown, not the inside of the far wall.
        expect(above?.point.y ?? 0, `${kind} ${v}`).toBeGreaterThan(boxOf(g).max.y * 0.7);
        const height = kind === 'stalagmite' ? 0.9 : 0.15;
        for (let a = 0; a < 8; a++) {
          const out = new THREE.Vector3(Math.sin(a * 0.785), 0, Math.cos(a * 0.785));
          const side = hits(g, out.clone().multiplyScalar(4).setY(height), out.clone().negate())[0];
          expect(side, `${kind} ${v} from ${a}`).toBeDefined();
          expect(side?.distance ?? 9).toBeLessThan(4);
        }
      }
    }
  });
});
