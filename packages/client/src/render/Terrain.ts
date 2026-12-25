import * as THREE from 'three';
import { heightfieldMaxX, heightfieldMaxZ } from '@kc/core';
import { heightfieldHeight } from '@kc/core';
import type { HeightfieldCollider } from '@kc/core';
import { bankColumns, setBack } from './Banks.js';
import type { Bank } from './Banks.js';

/** Texture coordinates repeat every this many metres; triplanar tiers ignore them. */
const UV_METRES = 4;

/**
 * The mesh of a terrain collider: its surface, its four sides and its underside.
 *
 * Each cell is split on the diagonal from its (0, 0) corner to its (1, 1) corner, which is the
 * split `physics/heightfield.ts` collides with. Two diagonals give two different surfaces between
 * the same four samples — up to a quarter of the height difference apart — so a mesh cut the other
 * way would put a player's feet above or below the ground they are drawn on. `Terrain.test.ts`
 * holds the two together by raycasting this mesh against the physics.
 *
 * The surface is smooth-shaded (normals averaged across cells) and its sides and underside carry
 * their own flat normals, so a cut edge reads as a cut edge.
 *
 * Along a bank (`Banks.ts`) the last cells are cut again to its ragged edge, and have no side: the
 * bank is that.
 */
export function terrainGeometry(hf: HeightfieldCollider, banks: readonly Bank[] = [], seed = 0, detail: 'full' | 'lite' = 'full'): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const cs = hf.cellSize;
  const maxX = heightfieldMaxX(hf);
  const maxZ = heightfieldMaxZ(hf);
  const vertex = (x: number, y: number, z: number, u = x / UV_METRES, v = z / UV_METRES): number => {
    positions.push(x, y, z);
    uvs.push(u, v);
    return positions.length / 3 - 1;
  };

  // Surface.
  for (let j = 0; j < hf.rows; j++) {
    for (let i = 0; i < hf.cols; i++) vertex(hf.minX + i * cs, hf.heights[j * hf.cols + i] as number, hf.minZ + j * cs);
  }
  const at = (i: number, j: number): number => j * hf.cols + i;
  const onBank = (side: Bank['side'], a: number): boolean => banks.some((b) => b.side === side && a > b.from && a < b.to);
  /** The cells a bank runs through; one that two run through, at a corner, is the first one's. */
  const bankAt = (i: number, j: number): Bank | undefined => {
    const [x, z] = [hf.minX + (i + 0.5) * cs, hf.minZ + (j + 0.5) * cs];
    return banks.find((b) => {
      if (b.side === 'minX' || b.side === 'maxX') return i === (b.side === 'minX' ? 0 : hf.cols - 2) && z > b.from && z < b.to;
      return j === (b.side === 'minZ' ? 0 : hf.rows - 2) && x > b.from && x < b.to;
    });
  };
  for (let j = 0; j < hf.rows - 1; j++) {
    for (let i = 0; i < hf.cols - 1; i++) {
      if (banks.length > 0 && bankAt(i, j)) continue;
      // Counter-clockwise from above, both sharing the (0,0)–(1,1) diagonal.
      indices.push(at(i, j), at(i + 1, j + 1), at(i + 1, j));
      indices.push(at(i, j), at(i, j + 1), at(i + 1, j + 1));
    }
  }

  // The cells along a bank: from the grid's last whole line out to the bank's own columns.
  for (const bank of banks) {
    const alongX = bank.side === 'minZ' || bank.side === 'maxZ';
    const far = bank.side === 'maxX' || bank.side === 'maxZ';
    const edge = bank.side === 'minX' ? hf.minX : bank.side === 'maxX' ? maxX : bank.side === 'minZ' ? hf.minZ : maxZ;
    const lo = alongX ? hf.minX : hf.minZ;
    const inner = alongX ? (far ? hf.rows - 2 : 1) : far ? hf.cols - 2 : 1;
    const columns = bankColumns(bank, detail);
    const outer = columns.map((a) => {
      const b = edge - (far ? 1 : -1) * setBack(seed, bank, a, 0);
      const [x, z] = alongX ? [a, b] : [b, a];
      return vertex(x, heightfieldHeight(hf, x, z), z);
    });
    const [k0, k1] = [Math.round((bank.from - lo) / cs), Math.round((bank.to - lo) / cs)];
    const line = Array.from({ length: k1 - k0 + 1 }, (_, k) => (alongX ? at(k0 + k, inner) : at(inner, k0 + k)));
    const upward = far === alongX;
    const put = (a: number, b: number, c: number): void => void (upward ? indices.push(a, b, c) : indices.push(a, c, b));
    let [o, k] = [0, 0];
    while (o + 1 < outer.length || k + 1 < line.length) {
      const next = k + 1 < line.length ? bank.from + (k + 1) * cs : Infinity;
      if (o + 1 < outer.length && (columns[o + 1] as number) <= next + 1e-6) {
        put(line[k] as number, outer[o] as number, outer[o + 1] as number);
        o++;
      } else {
        put(line[k] as number, outer[o] as number, line[k + 1] as number);
        k++;
      }
    }
  }

  // Sides: a strip from the surface's edge down to `bottom`, facing outwards.
  const side = (count: number, point: (k: number) => [number, number], outward: 1 | -1, alongX: boolean, name: Bank['side']): void => {
    const start = positions.length / 3;
    for (let k = 0; k < count; k++) {
      const [i, j] = point(k);
      const x = hf.minX + i * cs;
      const z = hf.minZ + j * cs;
      const along = (alongX ? x : z) / UV_METRES;
      vertex(x, hf.heights[at(i, j)] as number, z, along, (hf.heights[at(i, j)] as number) / UV_METRES);
      vertex(x, hf.bottom, z, along, hf.bottom / UV_METRES);
    }
    for (let k = 0; k < count - 1; k++) {
      if (onBank(name, (alongX ? hf.minX : hf.minZ) + (k + 0.5) * cs)) continue;
      const top0 = start + k * 2;
      const bot0 = top0 + 1;
      const top1 = top0 + 2;
      const bot1 = top0 + 3;
      if (outward > 0) indices.push(top0, bot0, top1, top1, bot0, bot1);
      else indices.push(top0, top1, bot0, top1, bot1, bot0);
    }
  };
  // North (-z) and south (+z) edges run along x; west (-x) and east (+x) run along z. The winding
  // flips with which way the strip is walked relative to its outward normal.
  side(hf.cols, (k) => [k, 0], -1, true, 'minZ');
  side(hf.cols, (k) => [k, hf.rows - 1], 1, true, 'maxZ');
  side(hf.rows, (k) => [0, k], 1, false, 'minX');
  side(hf.rows, (k) => [hf.cols - 1, k], -1, false, 'maxX');

  // Underside, facing down.
  const b0 = vertex(hf.minX, hf.bottom, hf.minZ);
  const b1 = vertex(maxX, hf.bottom, hf.minZ);
  const b2 = vertex(maxX, hf.bottom, maxZ);
  const b3 = vertex(hf.minX, hf.bottom, maxZ);
  indices.push(b0, b1, b2, b0, b2, b3);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
