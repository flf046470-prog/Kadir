import * as THREE from 'three';
import { Rand, moverOffset } from '@kc/core';
import type { BoxCollider, Collider, LevelDef, MoverDef } from '@kc/core';
import { grainTextures, timberGeometry } from './Timber.js';
import { barkTexture } from './barkRope.js';

/** Rope, as thick as a wrist can hold. */
const ROPE = 0.022;
/** Handrails over a bridge's planks, and how far they hang between hangers. */
const RAIL = 0.95;

/**
 * Rafts, hoists and rope bridges, drawn where the simulation's own colliders stand.
 *
 * The colliders are read rather than worked out again: this client's simulation has moved them for the
 * tick its player is standing at, so what is drawn under their feet is what holds them up.
 */
export class MoversView {
  readonly group = new THREE.Group();
  private readonly movers: readonly MoverDef[];
  private readonly solids: { mesh: THREE.Object3D; mover: MoverDef }[] = [];
  private readonly planks: { mesh: THREE.InstancedMesh; movers: MoverDef[] }[] = [];
  private readonly lilies: { mesh: THREE.InstancedMesh; movers: MoverDef[] } | null = null;
  private readonly ropes: THREE.InstancedMesh | null = null;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly now = { x: 0, y: 0, z: 0 };
  private readonly past = { x: 0, y: 0, z: 0 };
  private rope = 0;

  constructor(level: LevelDef, shadows: boolean) {
    this.movers = level.movers ?? [];
    if (this.movers.length === 0) return;
    const wood = grainTextures();
    const board = new THREE.MeshStandardMaterial({ map: wood.map, normalMap: wood.normalMap, vertexColors: true, roughness: 0.86, metalness: 0 });
    const bark = barkTexture();
    const log = new THREE.MeshStandardMaterial({ map: bark, bumpMap: bark, bumpScale: 1.5, vertexColors: true, roughness: 0.95, metalness: 0 });
    const hemp = new THREE.MeshStandardMaterial({ color: 0x9a8258, roughness: 1, metalness: 0 });
    this.disposables.push(wood.map, wood.normalMap, board, bark, log, hemp);
    const box = (m: MoverDef): BoxCollider => level.colliders[m.collider] as BoxCollider;
    const at0 = (m: MoverDef): BoxCollider => ({ ...box(m), center: { x: 0, y: 0, z: 0 }, yaw: 0 });

    const bridges = new Map<string, MoverDef[]>();
    const lilies: MoverDef[] = [];
    let segments = 0;
    for (const m of this.movers) {
      if (m.rig === 'bridge') {
        const list = bridges.get(m.group) ?? [];
        list.push(m);
        bridges.set(m.group, list);
        // Two deck ropes and two rails a plank, and a hanger each side of it.
        segments += 6;
        continue;
      }
      if (m.rig === 'lily') {
        lilies.push(m);
        continue;
      }
      const geometry = m.rig === 'raft' ? raftGeometry(box(m), level.seed) : timberGeometry([at0(m)], level.seed);
      const mesh = new THREE.Mesh(geometry, m.rig === 'raft' ? log : board);
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      mesh.rotation.y = box(m).yaw;
      this.disposables.push(geometry);
      this.group.add(mesh);
      this.solids.push({ mesh, mover: m });
      if (m.rig === 'hoist') segments += 4;
    }
    for (const list of bridges.values()) {
      const geometry = timberGeometry([at0(list[0] as MoverDef)], level.seed);
      const mesh = new THREE.InstancedMesh(geometry, board, list.length);
      const rand = new Rand(level.seed);
      const tone = new THREE.Color();
      list.forEach((_, i) => mesh.setColorAt(i, tone.setScalar(rand.range(0.72, 1.05))));
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.disposables.push(geometry);
      this.group.add(mesh);
      this.planks.push({ mesh, movers: list });
    }
    if (lilies.length > 0) {
      const geometry = lilyGeometry(box(lilies[0] as MoverDef), level.seed);
      const leaf = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0, side: THREE.DoubleSide });
      const mesh = new THREE.InstancedMesh(geometry, leaf, lilies.length);
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.disposables.push(geometry, leaf);
      this.group.add(mesh);
      this.lilies = { mesh, movers: lilies };
    }
    if (segments > 0) {
      const geometry = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
      this.ropes = new THREE.InstancedMesh(geometry, hemp, segments);
      this.ropes.castShadow = shadows;
      this.ropes.frustumCulled = false;
      this.disposables.push(geometry);
      this.group.add(this.ropes);
    }
    this.update(level.colliders, 0, 0);
  }

  /**
   * `behind` is how many ticks before `tick` this frame is drawn at (0 to 1): the player riding one is
   * drawn between two ticks (`tickMotion.ts`), and a raft that was not would shake under their feet.
   */
  update(colliders: readonly Collider[], tick: number, behind: number): void {
    if (this.movers.length === 0) return;
    const box = (m: MoverDef): BoxCollider => {
      const b = colliders[m.collider] as BoxCollider;
      if (behind <= 0) return b;
      const now = moverOffset(this.now, m, tick);
      const past = moverOffset(this.past, m, tick - behind);
      return { ...b, center: { x: b.center.x + past.x - now.x, y: b.center.y + past.y - now.y, z: b.center.z + past.z - now.z } };
    };
    this.rope = 0;
    for (const { mesh, mover } of this.solids) {
      const b = box(mover);
      mesh.position.set(b.center.x, b.center.y, b.center.z);
      if (mover.rig !== 'hoist') continue;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          corner(this.a, b, sx * 0.94, 1, sz * 0.94);
          // Gathered to the beam overhead, not hung from four points of the air.
          corner(this.b, b, sx * 0.94, 1, 0);
          this.b.y = mover.ropeY ?? b.center.y + 3;
          this.line(this.a, this.b, ROPE);
        }
      }
    }
    for (const { mesh, movers } of this.planks) {
      movers.forEach((m, i) => {
        const b = box(m);
        this.quaternion.setFromAxisAngle(this.up, b.yaw);
        this.matrix.compose(this.a.set(b.center.x, b.center.y, b.center.z), this.quaternion, this.b.set(1, 1, 1));
        mesh.setMatrixAt(i, this.matrix);
        const next = box(movers[Math.min(i + 1, movers.length - 1)] as MoverDef);
        const prev = box(movers[Math.max(0, i - 1)] as MoverDef);
        for (const side of [-1, 1]) {
          // Rope runs middle to middle of the planks; past the last it runs on to the edge it is tied to.
          const start = corner(new THREE.Vector3(), b, side * 0.92, -1, 0);
          const end = i + 1 < movers.length ? corner(new THREE.Vector3(), next, side * 0.92, -1, 0) : start.clone().add(start.clone().sub(corner(new THREE.Vector3(), prev, side * 0.92, -1, 0)).multiplyScalar(0.55));
          this.line(start, end, ROPE);
          const lift = new THREE.Vector3(0, RAIL, 0);
          this.line(start.clone().add(lift), end.clone().add(lift), ROPE * 0.9);
          this.line(start, start.clone().add(lift), ROPE * 0.45);
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.lilies) {
      const { mesh, movers } = this.lilies;
      movers.forEach((m, i) => {
        const b = box(m);
        // No two lie with their notch the same way.
        this.quaternion.setFromAxisAngle(this.up, i * 2.4);
        mesh.setMatrixAt(i, this.matrix.compose(this.a.set(b.center.x, b.center.y + b.half.y, b.center.z), this.quaternion, this.b.set(1, 1, 1)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.ropes) {
      this.ropes.count = this.rope;
      this.ropes.instanceMatrix.needsUpdate = true;
    }
  }

  private line(from: THREE.Vector3, to: THREE.Vector3, radius: number): void {
    if (!this.ropes || this.rope >= this.ropes.instanceMatrix.count) return;
    const along = new THREE.Vector3().subVectors(to, from);
    const length = along.length();
    this.quaternion.setFromUnitVectors(this.up, along.divideScalar(length || 1));
    this.matrix.compose(new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5), this.quaternion, new THREE.Vector3(radius, length, radius));
    this.ropes.setMatrixAt(this.rope++, this.matrix);
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const d of this.disposables) d.dispose();
    for (const { mesh } of this.planks) mesh.dispose();
    this.lilies?.mesh.dispose();
    this.ropes?.dispose();
  }
}

/** A point of a box given in halves of its own sides. */
function corner(out: THREE.Vector3, b: BoxCollider, x: number, y: number, z: number): THREE.Vector3 {
  const lx = x * b.half.x;
  const lz = z * b.half.z;
  const s = Math.sin(b.yaw);
  const c = Math.cos(b.yaw);
  return out.set(b.center.x + lx * c + lz * s, b.center.y + y * b.half.y, b.center.z - lx * s + lz * c);
}

/** Upturned rim of a giant lily's leaf, and how far past its box's middle it reaches: the circle between a square's sides and its corners. */
const LILY_RIM = 0.11;
const LILY_REACH = 1.2;

/** A giant water lily, its top at y = 0: a notched disc with ribs from the middle and its edge turned up, red underneath. */
export function lilyGeometry(box: BoxCollider, seed: number): THREE.BufferGeometry {
  const R = box.half.x * LILY_REACH;
  const spokes = 72;
  const rings = [0, 0.1, 0.25, 0.42, 0.58, 0.74, 0.88, 0.95, 0.985, 1];
  const notch = 0.1;
  const rand = new Rand(seed ^ 0x6c696c79);
  const [leaf, rib, edge] = [new THREE.Color(0x35561f), new THREE.Color(0x6b8440), new THREE.Color(0x6b3a2a)];
  const c = new THREE.Color();
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const spots = Array.from({ length: 9 }, () => [rand.range(-R, R), rand.range(-R, R), rand.range(0.05, 0.16)] as const);
  for (const f of rings) {
    for (let i = 0; i <= spokes; i++) {
      const a = notch + (i / spokes) * (Math.PI * 2 - notch * 2);
      const r = f * R * (1 + 0.012 * Math.sin(a * 9));
      const lift = f > 0.94 ? ((f - 0.94) / 0.06) * LILY_RIM * (0.85 + 0.15 * Math.sin(a * 5)) : 0;
      const [x, z] = [Math.sin(a) * r, Math.cos(a) * r];
      // Ribs fork on the way out: twelve near the middle, twenty-four past half way.
      const forks = f > 0.5 ? 24 : 12;
      const onRib = Math.abs((((a / (Math.PI * 2)) * forks + 0.5) % 1) - 0.5) < 0.09;
      c.copy(leaf).multiplyScalar(0.85 + 0.25 * f);
      if (onRib && f < 0.94) c.lerp(rib, 0.7);
      for (const [sx, sz, sr] of spots) if (Math.hypot(x - sx, z - sz) < sr) c.lerp(edge, 0.35);
      if (f > 0.94) c.lerp(edge, (f - 0.94) / 0.06);
      positions.push(x, lift + (onRib && f > 0.05 ? 0 : -0.012), z);
      colors.push(c.r, c.g, c.b);
    }
  }
  const row = spokes + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < spokes; i++) {
      const a = r * row + i;
      index.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Seven logs lashed to two poles, filling the raft's box: the tops of the logs are its top. */
export function raftGeometry(box: BoxCollider, seed: number): THREE.BufferGeometry {
  const rand = new Rand(seed ^ 0x72616674);
  const { x: hx, y: hy, z: hz } = box.half;
  const logs = 7;
  const r = hx / logs;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const cylinder = (cx: number, cy: number, cz: number, radius: number, half: number, alongZ: boolean, tone: number): void => {
    const g = new THREE.CylinderGeometry(radius, radius, half * 2, 10, 1).toNonIndexed();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const u0 = rand.range(0, 1);
    for (let i = 0; i < p.count; i++) {
      // Laid down: a cylinder is built standing up.
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const [nx, ny, nz] = [n.getX(i), n.getY(i), n.getZ(i)];
      const end = Math.abs(ny) > 0.9;
      if (alongZ) {
        positions.push(cx + x, cy + z, cz + y);
        normals.push(nx, nz, ny);
      } else {
        positions.push(cx + y, cy + z, cz + x);
        normals.push(ny, nz, nx);
      }
      uvs.push(u0 + uv.getX(i) * 1.5, uv.getY(i) * half * 1.4);
      // A cut end is pale wood, the rest is bark.
      const k = end ? 1.9 : tone;
      colors.push(k, k * (end ? 0.86 : 1), k * (end ? 0.62 : 1));
    }
    g.dispose();
  };
  for (let i = 0; i < logs; i++) {
    const tone = rand.range(0.8, 1.1);
    cylinder(-hx + r * (2 * i + 1), hy - r, 0, r * 0.99, hz - rand.range(0, 0.16), true, tone);
  }
  const pole = Math.max(0.04, hy - r);
  for (const side of [-1, 1]) cylinder(0, -hy + pole, side * hz * 0.62, pole, hx * 0.98, false, 0.85);
  // Mirrored windings from the lay-down swap y and z, which flips handedness.
  const flip = (a: number[], w: number): void => {
    for (let t = 0; t < a.length; t += w * 3) for (let k = 0; k < w; k++) [a[t + w + k], a[t + 2 * w + k]] = [a[t + 2 * w + k] as number, a[t + w + k] as number];
  };
  flip(positions, 3);
  flip(normals, 3);
  flip(uvs, 2);
  flip(colors, 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}
