import * as THREE from 'three';
import { Rand } from '@kc/core';

/**
 * What the bunyip's player looks like to everybody else: their own animal come up out of the
 * billabong. The hide goes black and wet, the eyes light, and weed hangs off the head and back.
 *
 * It is a coat over the animal and not an animal of its own, so it needs no model, takes any of the
 * sixteen, and comes off again when the round does.
 */
const HIDE = new THREE.Color(0x25332c);
const EYE_GLOW = 0xffdf6b;
const STRANDS = 26;

/** Strands of weed hanging from about the origin, over a back or a crown `width` across. */
export function weedGeometry(width: number, length: number, seed: number): THREE.BufferGeometry {
  const rand = new Rand(seed);
  const positions: number[] = [];
  const colors: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < STRANDS; i++) {
    const a = rand.range(0, Math.PI * 2);
    const r = Math.sqrt(rand.next()) * width;
    const [x, z] = [Math.sin(a) * r, Math.cos(a) * r];
    const l = length * rand.range(0.5, 1);
    const w = rand.range(0.008, 0.018);
    const [tx, tz] = [Math.cos(a), -Math.sin(a)];
    c.setHex(rand.bool(0.5) ? 0x33452a : 0x222f20).multiplyScalar(rand.range(0.8, 1.3));
    // Over the edge and down: out for the first third, then hanging.
    const at = (t: number): [number, number, number] => {
      const out = width * 0.5 * Math.min(1, t * 3);
      return [x + Math.sin(a) * out, 0.03 - l * t * t, z + Math.cos(a) * out];
    };
    for (let s = 0; s < 4; s++) {
      const [p, q] = [at(s / 4), at((s + 1) / 4)];
      const [wp, wq] = [w * (1 - s / 5), w * (1 - (s + 1) / 5)];
      const quad = [
        [p[0] - tx * wp, p[1], p[2] - tz * wp], [p[0] + tx * wp, p[1], p[2] + tz * wp], [q[0] + tx * wq, q[1], q[2] + tz * wq],
        [p[0] - tx * wp, p[1], p[2] - tz * wp], [q[0] + tx * wq, q[1], q[2] + tz * wq], [q[0] - tx * wq, q[1], q[2] - tz * wq],
      ];
      for (const v of quad) {
        positions.push(v[0] as number, v[1] as number, v[2] as number);
        colors.push(c.r, c.g, c.b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/** Dress every mesh under `root`; the returned function puts back exactly what was there. */
export function dressAsBunyip(root: THREE.Object3D): () => void {
  const undo: (() => void)[] = [];
  const coats = new Map<THREE.Material, THREE.Material>();
  const glow = new THREE.MeshBasicMaterial({ color: EYE_GLOW, fog: false });
  const wet = (material: THREE.Material): THREE.Material => {
    const known = coats.get(material);
    if (known) return known;
    const coat = material.clone();
    // `clone` leaves the shader's additions behind, and without them the fur is plastic.
    coat.onBeforeCompile = material.onBeforeCompile;
    coat.customProgramCacheKey = material.customProgramCacheKey;
    if (coat instanceof THREE.MeshStandardMaterial) {
      coat.color.multiply(HIDE);
      coat.roughness = 0.38;
    }
    coats.set(material, coat);
    return coat;
  };
  const hangers: { at: THREE.Object3D; width: number; length: number }[] = [];
  root.traverse((node) => {
    if (node.name === 'socket_head') hangers.push({ at: node, width: 0.09, length: 0.34 });
    if (node.name === 'socket_back') hangers.push({ at: node, width: 0.13, length: 0.5 });
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const was = mesh.material;
    const scale = mesh.scale.clone();
    if (mesh.name === 'eyeball') {
      mesh.material = glow;
      mesh.scale.multiplyScalar(1.12);
    } else mesh.material = Array.isArray(was) ? was.map(wet) : wet(was);
    undo.push(() => {
      mesh.material = was;
      mesh.scale.copy(scale);
    });
  });
  const weed = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, side: THREE.DoubleSide });
  hangers.forEach(({ at, width, length }, i) => {
    const mesh = new THREE.Mesh(weedGeometry(width, length, 71 + i), weed);
    mesh.name = 'weed';
    mesh.castShadow = true;
    at.add(mesh);
    undo.push(() => {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    });
  });
  return () => {
    for (const f of undo) f();
    for (const coat of coats.values()) coat.dispose();
    glow.dispose();
    weed.dispose();
  };
}
