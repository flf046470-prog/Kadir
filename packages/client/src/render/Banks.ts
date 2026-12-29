import * as THREE from 'three';
import { PhysicsWorld, fractalNoise2, heightfieldHeight, heightfieldMaxX, heightfieldMaxZ, makeRaycastResult } from '@kc/core';
import type { HeightfieldCollider, LevelDef } from '@kc/core';
import { BED_DEPTH, RockSink, rockPalette, rockTint } from './rockBoxes.js';
import { rockLook } from './rockFace.js';

/**
 * The broken edge of a piece of terrain that ends over a drop.
 *
 * To the physics it ends in a ruled line and a flat side, and drawn so it was a pale kerb the length of
 * a gorge. Here the ground ends raggedly, and under it is a bank: earth on top, coming off the rock
 * below. Drawn back from the solid's edge and never past it, by no more than any other rock is.
 */

/** A drop shallower than this is a step, and is left as it is. */
const DEEP = 1.2;
/** How far apart the bank's columns are, metres. */
const STEP = { full: 0.55, lite: 1.1 } as const;
const SALT = 0x62616e6b;

export interface Bank {
  side: 'minX' | 'maxX' | 'minZ' | 'maxZ';
  /** How far along the side it runs, world metres. */
  from: number;
  to: number;
}

const SIDES = ['minX', 'maxX', 'minZ', 'maxZ'] as const;

function sideOf(hf: HeightfieldCollider, side: Bank['side']): { alongX: boolean; at: number; out: 1 | -1; lo: number; hi: number } {
  const alongX = side === 'minZ' || side === 'maxZ';
  return {
    alongX,
    at: side === 'minX' ? hf.minX : side === 'maxX' ? heightfieldMaxX(hf) : side === 'minZ' ? hf.minZ : heightfieldMaxZ(hf),
    out: side === 'minX' || side === 'minZ' ? -1 : 1,
    lo: alongX ? hf.minX : hf.minZ,
    hi: alongX ? heightfieldMaxX(hf) : heightfieldMaxZ(hf),
  };
}

/** Where a terrain ends over a drop, cell by cell. */
export function banksOf(hf: HeightfieldCollider, world: PhysicsWorld): Bank[] {
  const ray = makeRaycastResult();
  const banks: Bank[] = [];
  for (const side of SIDES) {
    const { alongX, at, out, lo, hi } = sideOf(hf, side);
    let open: Bank | null = null;
    for (let a = lo; a < hi - 1e-6; a += hf.cellSize) {
      const drops = [0.1, 0.5, 0.9].every((t) => {
        const b = a + hf.cellSize * t;
        const [x, z] = alongX ? [b, at + out * 0.25] : [at + out * 0.25, b];
        const top = heightfieldHeight(hf, alongX ? b : at, alongX ? at : b);
        const from = { x, y: top - 0.1, z };
        if (world.solidClearance(from, 0.2) < 0.05) return false;
        world.raycast(ray, from, { x: 0, y: -1, z: 0 }, 60);
        return !ray.hit || ray.distance > DEEP;
      });
      if (drops && open) open.to = a + hf.cellSize;
      else if (drops) banks.push((open = { side, from: a, to: a + hf.cellSize }));
      else open = null;
    }
  }
  return banks;
}

const clamp = (t: number): number => Math.min(1, Math.max(0, t));

/** How far back from its solid's edge the bank stands, metres: 0 at the ends of it, where it meets what goes on. */
export function setBack(seed: number, bank: Bank, a: number, down: number): number {
  const ends = clamp(Math.min(a - bank.from, bank.to - a) / 0.8);
  const bite = 0.5 + 0.75 * fractalNoise2(seed ^ SALT, a, down * 0.9 + SIDES.indexOf(bank.side) * 50, 2.7, 3, 0.62);
  // Undercut below the turf, standing out again where the rock begins.
  const shape = down < 0.05 ? 0 : down < 0.5 ? 0.35 : 0.12;
  return ends * Math.min(BED_DEPTH, Math.max(0, BED_DEPTH * clamp(bite) * 0.8 + shape * BED_DEPTH));
}

/** Along a bank, where its columns stand. */
export function bankColumns(bank: Bank, detail: 'full' | 'lite'): number[] {
  const n = Math.max(2, Math.round((bank.to - bank.from) / STEP[detail]));
  return Array.from({ length: n + 1 }, (_, i) => bank.from + ((bank.to - bank.from) * i) / n);
}

/** The faces under the edges of a level's terrains, for the mesh of the rock they stand on; null where there are none. */
export function bankGeometry(level: LevelDef, grounds: readonly { hf: HeightfieldCollider; banks: readonly Bank[] }[], detail: 'full' | 'lite'): THREE.BufferGeometry | null {
  const sink = new RockSink();
  const { seed } = level;
  const palette = rockPalette(level.id);
  const { tile } = rockLook(level.id);
  const tint = new THREE.Color();
  for (const { hf, banks } of grounds) {
    for (const bank of banks) {
      const { alongX, at, out } = sideOf(hf, bank.side);
      const columns = bankColumns(bank, detail);
      const point = (a: number, down: number): THREE.Vector3 => {
        const back = at - out * setBack(seed, bank, a, down);
        const [x, z] = alongX ? [a, back] : [back, a];
        const top = heightfieldHeight(hf, x, z);
        return new THREE.Vector3(x, Math.max(hf.bottom, top - down), z);
      };
      const deep = Math.max(...columns.map((a) => heightfieldHeight(hf, alongX ? a : at, alongX ? at : a))) - hf.bottom;
      const downs = [0, 0.16, 0.45, ...(deep > 1.2 ? [0.9] : []), ...(deep > 3 ? [2] : []), deep];
      const grid = downs.map((d) => columns.map((a) => point(a, d)));
      // Which way round keeps the outside in front.
      const flip = (out > 0) === alongX;
      const id = grid.map((row, r) =>
        row.map((p, c) => {
          const across = (row[Math.min(c + 1, row.length - 1)] as THREE.Vector3).clone().sub(row[Math.max(c - 1, 0)] as THREE.Vector3);
          const up = (grid[Math.max(r - 1, 0)]![c] as THREE.Vector3).clone().sub(grid[Math.min(r + 1, grid.length - 1)]![c] as THREE.Vector3);
          const n = across.cross(up).normalize();
          if ((alongX ? n.z : n.x) * out < 0) n.negate();
          const down = downs[r] as number;
          const a = columns[c] as number;
          const cover = rockTint(tint, seed, palette, { x: p.x, y: p.y, z: p.z, bed: Math.round(p.y * 1.7), hollow: 0, under: down > 0.1 && down < 0.6 ? 0.5 : 0, up: 0, foot: 9, open: true });
          // Earth all the way at the turf, and in tongues down the rock.
          const tongue = 0.5 + 0.6 * fractalNoise2(seed ^ SALT ^ 5, a, 0, 3.4, 2, 0.5);
          return sink.corner(p.x, p.y, p.z, n.x, n.y, n.z, (flip ? -a : a) / tile, p.y / tile, tint, [cover[0], clamp(1.15 - down / (0.5 + 1.1 * tongue))]);
        }),
      );
      for (let r = 0; r + 1 < id.length; r++) {
        for (let c = 0; c + 1 < columns.length; c++) {
          const [p, q, s, t] = [id[r]![c], id[r]![c + 1], id[r + 1]![c + 1], id[r + 1]![c]] as [number, number, number, number];
          if (flip) {
            sink.triangle(p, t, s);
            sink.triangle(p, s, q);
          } else {
            sink.triangle(p, s, t);
            sink.triangle(p, q, s);
          }
        }
      }
    }
  }
  return sink.empty ? null : sink.build();
}
