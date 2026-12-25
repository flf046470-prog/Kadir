import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fractalNoise2, valueNoise2 } from '@kc/core';
import type { Collider, CylinderCollider, LevelDef } from '@kc/core';
import { FALL, HOLLOW_ATTRIBUTE } from './ice.js';
import { BED_DEPTH } from './rockBoxes.js';
import { ease, rockHash } from './rockFace.js';

/**
 * Columns of ice: water that ran down from a roof until it froze to the floor.
 *
 * It freezes as a bundle of icicles grown together, so a column is ribs with grooves between them, each
 * rib swelling and thinning by itself on the way down. Cut into the cylinder and never past it, like
 * every rock: a hand meets ice where the ice is, and the top is the top that is stood on.
 */
const FALL_SALT = 0x66616c6c;

export function isIceColumn(c: Collider): c is CylinderCollider {
  return c.kind === 'cylinder' && !c.drawAs && c.surface.material === 'ice';
}

/** `drips` are icicles off the roof (`dripstoneGeometry`), drawn as the same ice. Null where there is neither. */
export function frozenFalls(level: LevelDef, columns: readonly CylinderCollider[], drips: THREE.BufferGeometry | null, detail: 'full' | 'lite'): THREE.BufferGeometry | null {
  const parts: THREE.BufferGeometry[] = [];
  const seed = level.seed ^ FALL_SALT;
  const [per, step] = detail === 'full' ? [6, 0.32] : [4, 0.75];
  columns.forEach((c, index) => {
    const ribs = 7 + Math.floor(rockHash(seed, index, 1) * 4);
    const sides = ribs * per;
    const height = c.halfHeight * 2;
    const rows = Math.max(3, Math.round(height / step));
    const most = Math.min(BED_DEPTH, c.radius * 0.42);
    const position: number[] = [];
    const hollow: number[] = [];
    const lane = index * 37;
    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      const y = t * height;
      const twist = 0.5 * valueNoise2(seed, y / 4.5, lane);
      // Spread at the foot, where it ran out over the floor.
      const whole = 1 - ease(y / 0.9);
      for (let s = 0; s <= sides; s++) {
        const k = s % sides;
        const rib = Math.floor(k / per);
        const across = (k % per) / per;
        // From the bottom of one groove over the rib's back to the next.
        const back = Math.sqrt(Math.sin(Math.PI * across));
        const own = 0.5 + 0.5 * valueNoise2(seed ^ 3, y / 2.4, lane + rib * 5.3);
        const groove = 0.45 + 0.55 * rockHash(seed ^ 7, index, rib);
        const lump = 0.5 + 0.5 * fractalNoise2(seed ^ 11, y * 1.3, lane + rib * 3.1 + across, 1, 2, 0.5);
        const cut = Math.min(1, ((1 - back) * groove * 0.75 + 0.42 * own * own + 0.16 * lump) * (1 - 0.75 * whole));
        const a = (k / sides) * Math.PI * 2 + twist;
        const at = c.radius - most * cut;
        position.push(c.center.x + Math.cos(a) * at, c.center.y - c.halfHeight + y, c.center.z + Math.sin(a) * at);
        hollow.push(FALL + cut);
      }
    }
    const index_: number[] = [];
    const ring = sides + 1;
    for (let r = 0; r < rows; r++) {
      for (let s = 0; s < sides; s++) {
        const [p, q, u, v] = [r * ring + s, r * ring + s + 1, (r + 1) * ring + s, (r + 1) * ring + s + 1];
        index_.push(p, u, v, p, v, q);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute(HOLLOW_ATTRIBUTE, new THREE.Float32BufferAttribute(hollow, 1));
    geometry.setIndex(index_);
    const skin = position.length / 3;
    geometry.computeVertexNormals();
    // The first and the last column of corners are one place, and light has to run over it.
    const n = geometry.getAttribute('normal') as THREE.BufferAttribute;
    const sum = new THREE.Vector3();
    for (let r = 0; r <= rows; r++) {
      const [i, j] = [r * ring, r * ring + sides];
      sum.fromBufferAttribute(n, i).add(new THREE.Vector3().fromBufferAttribute(n, j)).normalize();
      n.setXYZ(i, sum.x, sum.y, sum.z);
      n.setXYZ(j, sum.x, sum.y, sum.z);
    }
    // The top it broke off at, stood on: corners of its own, because its edge is an edge.
    const cap = new THREE.BufferGeometry();
    const rim = position.slice((skin - ring) * 3);
    cap.setAttribute('position', new THREE.Float32BufferAttribute([...rim, c.center.x, c.center.y + c.halfHeight, c.center.z], 3));
    cap.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: (ring + 1) * 3 }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    cap.setAttribute(HOLLOW_ATTRIBUTE, new THREE.Float32BufferAttribute(new Float32Array(ring + 1), 1));
    cap.setIndex(Array.from({ length: sides }, (_, s) => [ring, s + 1, s]).flat());
    parts.push(geometry, cap);
  });
  if (drips) {
    const geometry = new THREE.BufferGeometry();
    const place = drips.getAttribute('position');
    geometry.setAttribute('position', place);
    geometry.setAttribute('normal', drips.getAttribute('normal'));
    geometry.setAttribute(HOLLOW_ATTRIBUTE, new THREE.Float32BufferAttribute(new Float32Array(place.count).fill(FALL + 0.35), 1));
    geometry.setIndex(drips.getIndex());
    parts.push(geometry);
  }
  return parts.length ? mergeGeometries(parts) : null;
}
