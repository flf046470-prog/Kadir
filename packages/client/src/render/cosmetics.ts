import type { CosmeticDef } from '@kc/core';
import * as THREE from 'three';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cuffGeometry, gloveGeometry, laceGeometry, leatherTextures } from './gloves.js';

/**
 * Meshes for equipped cosmetics, one recipe per `visual.shape`.
 *
 * This used to be a switch on the *slot* inside `Avatar`, which read `visual.shape` for hats and
 * nothing else. Measured against the catalog: seventeen visual cosmetics rendered as **nine**
 * distinct meshes — both masks were one box, both glasses one pair of discs, both packs one box,
 * both tails one capsule, both gloves one sphere, and both effects *and* both trails the same
 * static torus lying flat at the hips. A player who earned the epic Rainbow Trail got the ring the
 * common Dust Trail draws, standing still. And the gloves leaked: they were added to the hand
 * objects while the group `setCosmetics` removed on the next equip was an empty placeholder, so
 * unequipping left them on and three swaps stacked five gloves on each hand.
 *
 * So each shape is a recipe, each build returns every geometry and material it made, and the
 * avatar gives them back on the next equip. Trails are trails: they record where the avatar has
 * been, in world space, and draw behind it only while it is moving. Effects move.
 *
 * Pure three.js, no renderer: `cosmetics.test.ts` builds every catalog item under Node.
 */

/** What one frame of the wearer looks like, for cosmetics that move. */
export interface CosmeticFrame {
  /** Seconds since the avatar was created — a clock, not a delta. */
  time: number;
  dt: number;
  /** The avatar's feet, in world space, this frame. */
  origin: THREE.Vector3;
  /** Horizontal speed, m/s. */
  speed: number;
  grounded: boolean;
}

/** One equipped cosmetic: where it hangs, what it animates, and everything it must give back. */
export interface CosmeticBuild {
  /** Hung on the slot's socket. */
  node: THREE.Object3D;
  /** One per hand, for items worn on the hands rather than on a socket. */
  handNodes: THREE.Object3D[];
  animate?: (frame: CosmeticFrame) => void;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
}

type Recipe = (kit: Kit, colors: Colors, hands: number) => Pick<CosmeticBuild, 'node' | 'handNodes' | 'animate'>;

interface Colors {
  main: number;
  accent: number;
}

class Kit {
  readonly geometries: THREE.BufferGeometry[] = [];
  readonly materials: THREE.Material[] = [];

  geo<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry);
    return geometry;
  }

  mat(color: number, options: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.7, metalness: 0, ...options });
    this.materials.push(material);
    return material;
  }

  basic(options: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial {
    const material = new THREE.MeshBasicMaterial(options);
    this.materials.push(material);
    return material;
  }

  mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    return mesh;
  }
}

/** Darker or lighter than `color` by `amount` (−1..1), for an accent the catalog does not give. */
export function shade(color: number, amount: number): number {
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, THREE.MathUtils.clamp(hsl.l + amount, 0, 1));
  return c.getHex();
}

function star(outer: number, inner: number, points = 5): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

function leafShape(length: number, width: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(width, length * 0.5, 0, length);
  shape.quadraticCurveTo(-width, length * 0.5, 0, 0);
  return shape;
}

/** Move every point of a geometry, and light it as it is now. */
function bend(geometry: THREE.BufferGeometry, move: (v: THREE.Vector3) => void): void {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    move(v.fromBufferAttribute(position, i));
    position.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
}

/** Parts of one material as one mesh. */
function join(kit: Kit, parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const whole = kit.geo(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))));
  for (const p of parts) p.dispose();
  return whole;
}

/** Round soft points of light, `size` metres across, coloured one by one; black is not there. */
function softPoints(kit: Kit, size: number): THREE.PointsMaterial {
  const material = new THREE.PointsMaterial({ size, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n  { float d = length(gl_PointCoord - 0.5) * 2.0; diffuseColor.rgb *= exp(-d * d * 14.0) * 2.4 + max(0.0, 1.0 - d) * max(0.0, 1.0 - d) * 0.5; }');
  };
  kit.materials.push(material);
  return material;
}

// ---------------------------------------------------------------------------------------------
// Trails: world-space history, drawn in the node's own frame every tick.
// ---------------------------------------------------------------------------------------------

/** Recent positions of the wearer's feet, oldest first, each with its age in seconds. */
export class TrailHistory {
  readonly points: { position: THREE.Vector3; age: number }[] = [];

  constructor(
    private readonly capacity: number,
    private readonly spacing: number,
    private readonly lifetime: number,
  ) {}

  /** Age every point, drop the expired, and record `origin` if it has moved far enough. */
  step(origin: THREE.Vector3, dt: number, emitting: boolean): void {
    for (const point of this.points) point.age += dt;
    while (this.points.length > 0 && (this.points[0] as { age: number }).age > this.lifetime) this.points.shift();
    if (!emitting) return;
    const newest = this.points[this.points.length - 1];
    if (newest && newest.position.distanceTo(origin) < this.spacing) return;
    this.points.push({ position: origin.clone(), age: 0 });
    if (this.points.length > this.capacity) this.points.shift();
  }
}

/** Put a world-space point into `node`'s local frame. */
function toLocal(node: THREE.Object3D, world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  return node.worldToLocal(out.copy(world));
}

/** One wing, flat, hinged along its x = 0 edge; `dark` is how much of its colour the outline keeps. */
function wing(kit: Kit, points: readonly (readonly [number, number])[], dark: number): THREE.BufferGeometry {
  const shape = new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))));
  const at = shape.getAttribute('position');
  const middle = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) middle.add(new THREE.Vector3(at.getX(i), at.getY(i), 0).divideScalar(at.count));
  // The outline drawn again smaller, over the first: a border to the wing where `dark` is under 1.
  const inner = shape.clone().translate(-middle.x, -middle.y, 0).scale(0.72, 0.72, 1).translate(middle.x, middle.y, 0.0008);
  const back = inner.clone().translate(0, 0, -0.0016);
  const parts = [shape, inner, back];
  parts.forEach((g, k) => g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: at.count * 3 }, () => (k === 0 && dark < 1 ? 0.05 : 1)), 3)));
  // Laid flat, the front of the wing forward.
  return join(kit, parts).rotateX(Math.PI / 2);
}

/** Small things with two wings that keep the wearer company. */
function flock(kit: Kit, colours: readonly number[], count: number, half: THREE.BufferGeometry, how: { flap: number; reach: number; high: number; size: number; drift: number }): ReturnType<Recipe> {
  const node = new THREE.Group();
  const skin = kit.mat(0xffffff, { vertexColors: true, flatShading: false, roughness: 0.75, side: THREE.DoubleSide });
  const body = kit.geo(new THREE.SphereGeometry(0.011, 8, 6).scale(0.8, 0.8, 2.6));
  const wings = new THREE.InstancedMesh(half, skin, count * 2);
  const bodies = new THREE.InstancedMesh(body, kit.mat(0x17131a, { flatShading: false, roughness: 0.9 }), count);
  wings.frustumCulled = bodies.frustumCulled = false;
  const hue = new THREE.Color();
  for (let i = 0; i < count * 2; i++) wings.setColorAt(i, hue.set(colours[(i >> 1) % colours.length]!));
  node.add(wings, bodies);
  const [place, turn, at, one] = [new THREE.Vector3(), new THREE.Euler(0, 0, 0, 'YXZ'), new THREE.Matrix4(), new THREE.Vector3()];
  const [q, beat, whole] = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
  const Z = new THREE.Vector3(0, 0, 1);
  const path = (i: number, t: number, to: THREE.Vector3): THREE.Vector3 => {
    const s = i * 2.399;
    const a = s + t * how.drift * (0.7 + (i % 3) * 0.2) * (i % 2 ? 1 : -1);
    const r = how.reach * (0.8 + 0.35 * Math.sin(t * 0.9 + s * 2));
    return to.set(Math.sin(a) * r, how.high * 0.5 + (((i * 0.618) % 1) - 0.4) * how.high * 1.5 + 0.09 * Math.sin(t * 2.3 + s * 3), 0.15 + Math.cos(a) * r);
  };
  const ahead = new THREE.Vector3();
  return {
    node,
    handNodes: [],
    animate: ({ time }) => {
      for (let i = 0; i < count; i++) {
        path(i, time, place);
        path(i, time + 0.05, ahead).sub(place);
        turn.set(-Math.atan2(ahead.y, Math.hypot(ahead.x, ahead.z)) * 0.6, Math.atan2(ahead.x, ahead.z), 0);
        q.setFromEuler(turn);
        const size = how.size * (0.85 + 0.35 * ((i * 0.37) % 1));
        bodies.setMatrixAt(i, at.compose(place, q, one.setScalar(size)));
        // Up fast, down slow, and a glide now and then.
        const up = 0.25 + 0.95 * Math.sin(time * how.flap + i * 1.9) * (Math.sin(time * 0.8 + i) > 0.75 ? 0.15 : 1);
        for (const side of [0, 1]) {
          whole.copy(q).multiply(beat.setFromAxisAngle(Z, side ? -up : up));
          wings.setMatrixAt(i * 2 + side, at.compose(place, whole, one.set(side ? -size : size, size, size)));
        }
      }
      wings.instanceMatrix.needsUpdate = bodies.instanceMatrix.needsUpdate = true;
    },
  };
}

const RAINBOW = [0xef4444, 0xf97316, 0xfacc15, 0x22c55e, 0x3b82f6, 0x8b5cf6];

// ---------------------------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------------------------

const RECIPES: Record<string, Recipe> = {
  // --- hats: the head socket sits on the crown, oriented with the body (+Y up, +Z forward) ---
  leaf: (kit, c) => {
    const node = new THREE.Group();
    const leaf = kit.mesh(kit.geo(new THREE.SphereGeometry(0.5, 8, 4)), kit.mat(c.main), 0, 0.05, 0);
    leaf.scale.set(0.34, 0.07, 0.22);
    leaf.rotation.z = 0.25;
    const stem = kit.mesh(kit.geo(new THREE.CylinderGeometry(0.012, 0.018, 0.12, 5)), kit.mat(c.accent), 0.02, 0.12, -0.02);
    stem.rotation.z = -0.5;
    node.add(leaf, stem);
    return { node, handNodes: [] };
  },
  brim: (kit, c) => {
    const node = new THREE.Group();
    const felt = kit.mat(c.main);
    node.add(
      kit.mesh(kit.geo(new THREE.CylinderGeometry(0.27, 0.27, 0.025, 14)), felt, 0, 0.01, 0),
      kit.mesh(kit.geo(new THREE.CylinderGeometry(0.13, 0.15, 0.15, 12)), felt, 0, 0.09, 0),
      kit.mesh(kit.geo(new THREE.CylinderGeometry(0.152, 0.152, 0.035, 12)), kit.mat(c.accent), 0, 0.04, 0),
    );
    return { node, handNodes: [] };
  },
  crown: (kit, c) => {
    const node = new THREE.Group();
    // Two metals: the band burnished with wear, the points polished.
    // What gold sends back is paler than its picture: the colour deepens again in what it mirrors.
    const metal = new THREE.Color(0xffdc94).lerp(new THREE.Color(c.main), 0.38);
    const gold = kit.mat(metal.getHex(), { roughness: 0.27, metalness: 1, side: THREE.DoubleSide, flatShading: false });
    const worn = kit.mat(metal.multiplyScalar(0.7).getHex(), { roughness: 0.42, metalness: 1, flatShading: false });
    const RADIUS = 0.162;
    const POINTS = 8;
    // How tall the wall stands: a tall point, a dip, a short point, each side of it a hollow curve.
    const height = (a: number): number => {
      const t = (a / (Math.PI * 2)) * POINTS;
      const near = Math.abs(t - Math.round(t)) * 2;
      return 0.062 + (Math.round(t) % 2 === 0 ? 0.105 : 0.062) * (1 - near) ** 1.9;
    };
    // Sheet gold with a thickness, leaning out as it rises, and beaten: no two places quite level.
    const ROUND = POINTS * 10;
    const position: number[] = [];
    const index: number[] = [];
    const beaten = (i: number, k: number): number => 0.0011 * Math.sin(i * 2.4 + k * 1.7) * Math.cos(i * 0.9 - k * 2.3);
    const wall = [[0, 0], [0, 0.35], [0, 0.7], [0, 1], [0.0045, 1], [0.007, 0.6], [0.007, 0]] as const;
    for (let i = 0; i <= ROUND; i++) {
      const a = (i / ROUND) * Math.PI * 2;
      wall.forEach(([inward, up], k) => {
        const y = 0.004 + height(a) * up;
        const r = RADIUS + y * 0.16 + y * y * 0.5 - inward + (i % ROUND === 0 ? 0 : beaten(i, k));
        position.push(Math.sin(a) * r, y, Math.cos(a) * r);
      });
    }
    for (let i = 0; i < ROUND; i++) {
      for (let k = 0; k < wall.length - 1; k++) {
        const [p, q] = [i * wall.length + k, (i + 1) * wall.length + k];
        index.push(p, q, q + 1, p, q + 1, p + 1);
      }
    }
    const sheet = kit.geo(new THREE.BufferGeometry());
    sheet.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    sheet.setIndex(index);
    sheet.computeVertexNormals();
    node.add(kit.mesh(sheet, gold));

    // Everything of one metal or one stone is one mesh: a crown is five draw calls, not forty.
    const rims: THREE.BufferGeometry[] = [];
    for (const [y, tube] of [[0.006, 0.0062], [0.054, 0.0046]] as const) {
      rims.push(new THREE.TorusGeometry(RADIUS + y * 0.16 + 0.002, tube, 5, 40).rotateX(Math.PI / 2).translate(0, y, 0));
    }
    const beads: THREE.BufferGeometry[] = [];
    const stones: THREE.BufferGeometry[] = [];
    // A cushion-cut stone: a flat table, a crown of facets round it, its point hidden in the setting.
    const stone = (r: number): THREE.BufferGeometry =>
      new THREE.LatheGeometry([[0.0001, -0.35], [1, 0], [0.98, 0.12], [0.6, 0.52], [0.0001, 0.52]].map(([x, y]) => new THREE.Vector2(x! * r, y! * r)), 8).toNonIndexed();
    const out = new THREE.Matrix4();
    const place = (g: THREE.BufferGeometry, a: number, y: number, r: number): THREE.BufferGeometry =>
      g.rotateX(Math.PI / 2).applyMatrix4(out.makeRotationY(a).setPosition(Math.sin(a) * r, y, Math.cos(a) * r));
    for (let i = 0; i < POINTS; i++) {
      const a = (i / POINTS) * Math.PI * 2;
      const tall = i % 2 === 0;
      const size = tall ? 0.0155 : 0.0105;
      const at = RADIUS + 0.0095;
      // Emeralds under the tall points, rubies under the short ones.
      const cut = place(stone(size).scale(1, 1, tall ? 1.25 : 1), a, 0.031, at);
      const hue = new THREE.Color(tall ? 0x04552e : 0x7d0718);
      cut.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: cut.getAttribute('position').count }, () => hue.toArray()).flat(), 3));
      stones.push(cut);
      // The bezel that holds it, and four claws over its edge.
      rims.push(place(new THREE.TorusGeometry(size * 1.06, 0.0026, 4, 12).rotateX(Math.PI / 2).scale(1, 1, tall ? 1.25 : 1), a, 0.031, at));
      const top = 0.004 + height(a);
      beads.push(new THREE.SphereGeometry(tall ? 0.0105 : 0.0078, 9, 6).translate(Math.sin(a) * (RADIUS + top * 0.16 + top * top * 0.5 - 0.002), top + 0.004, Math.cos(a) * (RADIUS + top * 0.16 + top * top * 0.5 - 0.002)));
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const b = a + (dx * size * 0.78) / at;
        rims.push(new THREE.SphereGeometry(0.0026, 4, 3).translate(Math.sin(b) * (at + 0.0035), 0.031 + dy * size * 0.86, Math.cos(b) * (at + 0.0035)));
      }
      for (let k = 1; k < 6; k++) {
        const b = a + ((k / 6) * Math.PI * 2) / POINTS;
        if (Math.abs(k - 3) < 2) beads.push(new THREE.SphereGeometry(0.0034, 5, 3).translate(Math.sin(b) * (RADIUS + 0.0075), 0.031, Math.cos(b) * (RADIUS + 0.0075)));
      }
    }
    const merged = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
      const whole = kit.geo(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))));
      for (const p of parts) p.dispose();
      return whole;
    };
    const gems = merged(stones);
    // Facets are flat, or a stone is a bead.
    gems.computeVertexNormals();
    node.add(
      kit.mesh(merged(rims), worn),
      kit.mesh(merged(beads), gold),
      kit.mesh(gems, kit.mat(0xffffff, { roughness: 0.05, vertexColors: true, envMapIntensity: 1.3 })),
    );
    // The velvet cap inside it, dark and matt, so it is worn and not a ring to look down through.
    const velvet = kit.mesh(kit.geo(new THREE.SphereGeometry(RADIUS - 0.008, 16, 5, 0, Math.PI * 2, 0, Math.PI / 2)), kit.mat(0x4a0d16, { roughness: 1, flatShading: false }), 0, 0.004, 0);
    velvet.scale.y = 0.42;
    node.add(velvet);
    return { node, handNodes: [] };
  },

  // --- face: the face socket is on the front of the head, +Z pointing out of the face ---
  tribal: (kit, c) => {
    const node = new THREE.Group();
    const plate = kit.mesh(kit.geo(new THREE.CylinderGeometry(0.15, 0.12, 0.04, 6)), kit.mat(c.main), 0, 0, 0.03);
    plate.rotation.x = Math.PI / 2;
    plate.scale.set(1, 1, 1.25);
    node.add(plate);
    const socket = kit.geo(new THREE.CircleGeometry(0.035, 6));
    const dark = kit.mat(0x111111);
    for (const side of [-1, 1]) node.add(kit.mesh(socket, dark, side * 0.06, 0.03, 0.052));
    const stripe = kit.geo(new THREE.BoxGeometry(0.02, 0.1, 0.01));
    const paint = kit.mat(c.accent);
    for (const x of [-0.07, 0, 0.07]) node.add(kit.mesh(stripe, paint, x, -0.06, 0.052));
    return { node, handNodes: [] };
  },
  band: (kit, c) => {
    const node = new THREE.Group();
    const cloth = kit.mat(c.main, { side: THREE.DoubleSide });
    // A band round the head at eye level, open at the eyes, knotted at the back.
    const band = kit.mesh(kit.geo(new THREE.CylinderGeometry(0.2, 0.2, 0.07, 16, 1, true)), cloth, 0, 0.02, -0.16);
    node.add(band);
    const tail = kit.geo(new THREE.BoxGeometry(0.04, 0.14, 0.01));
    for (const side of [-1, 1]) {
      const end = kit.mesh(tail, cloth, side * 0.04, -0.04, -0.37);
      end.rotation.z = side * 0.35;
      node.add(end);
    }
    const hole = kit.geo(new THREE.CircleGeometry(0.03, 8));
    const white = kit.mat(0xf5f5f5);
    for (const side of [-1, 1]) node.add(kit.mesh(hole, white, side * 0.08, 0.03, 0.04));
    return { node, handNodes: [] };
  },
  round: (kit, c) => {
    const node = new THREE.Group();
    const frame = kit.mat(c.accent === c.main ? 0x2a2a2a : c.accent, { roughness: 0.4, metalness: 0.3 });
    const rim = kit.geo(new THREE.TorusGeometry(0.065, 0.012, 5, 14));
    const lens = kit.geo(new THREE.CircleGeometry(0.063, 14));
    const tint = kit.mat(c.main, { roughness: 0.15, transparent: true, opacity: 0.85 });
    for (const side of [-1, 1]) {
      node.add(kit.mesh(rim, frame, side * 0.09, 0.04, 0.03));
      node.add(kit.mesh(lens, tint, side * 0.09, 0.04, 0.028));
    }
    const bridge = kit.mesh(kit.geo(new THREE.CylinderGeometry(0.008, 0.008, 0.05, 4)), frame, 0, 0.05, 0.03);
    bridge.rotation.z = Math.PI / 2;
    node.add(bridge);
    return { node, handNodes: [] };
  },
  star: (kit, c) => {
    const node = new THREE.Group();
    const shape = kit.geo(new THREE.ExtrudeGeometry(star(0.085, 0.04), { depth: 0.015, bevelEnabled: false }));
    const pink = kit.mat(c.main, { roughness: 0.3, emissive: c.main, emissiveIntensity: 0.15 });
    for (const side of [-1, 1]) node.add(kit.mesh(shape, pink, side * 0.095, 0.04, 0.02));
    const bridge = kit.mesh(kit.geo(new THREE.BoxGeometry(0.04, 0.012, 0.012)), kit.mat(c.accent), 0, 0.055, 0.03);
    node.add(bridge);
    return { node, handNodes: [] };
  },

  // --- packs: the back socket is on the back surface, +Z pointing into the body ---
  vine: (kit, c) => {
    const node = new THREE.Group();
    const sack = kit.mesh(kit.geo(new THREE.SphereGeometry(0.5, 9, 7)), kit.mat(shade(c.main, -0.12)), 0, -0.02, -0.1);
    sack.scale.set(0.3, 0.34, 0.2);
    node.add(sack);
    const vine = kit.mat(c.main);
    const wrap = kit.geo(new THREE.TorusGeometry(0.155, 0.014, 4, 16));
    for (const [y, tilt] of [[0.06, 0.3], [-0.08, -0.25]] as const) {
      const ring = kit.mesh(wrap, vine, 0, y, -0.1);
      ring.rotation.set(Math.PI / 2, tilt, 0);
      ring.scale.set(1, 0.68, 1);
      node.add(ring);
    }
    const leaf = kit.geo(new THREE.ShapeGeometry(leafShape(0.12, 0.05)));
    const leafMat = kit.mat(shade(c.main, 0.12), { side: THREE.DoubleSide });
    for (const [x, y, r] of [[0.12, 0.12, -0.6], [-0.1, -0.1, 2.4], [0.02, 0.17, 0.2]] as const) {
      const l = kit.mesh(leaf, leafMat, x, y, -0.2);
      l.rotation.z = r;
      node.add(l);
    }
    return { node, handNodes: [] };
  },
  jet: (kit, c) => {
    const node = new THREE.Group();
    const tank = kit.geo(new THREE.CapsuleGeometry(0.065, 0.2, 3, 8));
    const shell = kit.mat(c.main, { roughness: 0.35, metalness: 0.4 });
    const nozzle = kit.geo(new THREE.CylinderGeometry(0.04, 0.06, 0.07, 8));
    const steel = kit.mat(0x9ca3af, { roughness: 0.3, metalness: 0.7 });
    const flame = kit.geo(new THREE.ConeGeometry(0.045, 0.16, 7));
    const fire = kit.basic({ color: 0xfb923c, transparent: true, opacity: 0.85 });
    const flames: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      node.add(kit.mesh(tank, shell, side * 0.08, 0.02, -0.1));
      node.add(kit.mesh(nozzle, steel, side * 0.08, -0.2, -0.1));
      const f = kit.mesh(flame, fire, side * 0.08, -0.31, -0.1);
      f.rotation.x = Math.PI;
      flames.push(f);
      node.add(f);
    }
    node.add(kit.mesh(kit.geo(new THREE.BoxGeometry(0.1, 0.18, 0.05)), kit.mat(c.accent), 0, 0.02, -0.05));
    return {
      node,
      handNodes: [],
      // A toy: the flame flickers, and flares while the wearer is in the air.
      animate: ({ time, grounded }) => {
        for (let i = 0; i < flames.length; i++) {
          const f = flames[i] as THREE.Mesh;
          const flicker = 0.8 + 0.2 * Math.sin(time * 31 + i * 2.1);
          const length = (grounded ? 0.55 : 1.25) * flicker;
          f.scale.set(1, length, 1);
          f.position.y = -0.23 - 0.08 * length;
        }
      },
    };
  },

  // --- tails: the tail socket keeps the tail bone's frame, +Y running down the tail ---
  //
  // A sleeve over the animal's own tail, wider than it at the root. The first version was a
  // 0.1 m-radius tube, and a kangaroo's tail is 0.12 m in radius where the socket sits: rendered,
  // both tail cosmetics were entirely inside the tail of the game's default animal.
  stripe: (kit, c) => {
    const node = new THREE.Group();
    const a = kit.mat(c.main);
    const b = kit.mat(c.accent === c.main ? 0x1f1f1f : c.accent);
    const rings = 6;
    for (let i = 0; i < rings; i++) {
      const r0 = 0.155 - i * 0.017;
      const r1 = 0.155 - (i + 1) * 0.017;
      node.add(kit.mesh(kit.geo(new THREE.CylinderGeometry(r1, r0, 0.095, 9)), i % 2 === 0 ? a : b, 0, 0.02 + i * 0.095, 0));
    }
    return { node, handNodes: [] };
  },
  glow: (kit, c) => {
    const node = new THREE.Group();
    const glow = kit.mat(c.main, { emissive: c.main, emissiveIntensity: 1.1, roughness: 0.3 });
    node.add(kit.mesh(kit.geo(new THREE.ConeGeometry(0.15, 0.58, 10)), glow, 0, 0.27, 0));
    const orb = kit.mesh(kit.geo(new THREE.IcosahedronGeometry(0.09, 1)), glow, 0, 0.6, 0);
    node.add(orb);
    return {
      node,
      handNodes: [],
      animate: ({ time }) => {
        glow.emissiveIntensity = 0.8 + 0.5 * (0.5 + 0.5 * Math.sin(time * 3.2));
        const s = 1 + 0.12 * Math.sin(time * 3.2);
        orb.scale.set(s, s, s);
      },
    };
  },

  // --- hands: one object per hand, the hand's own origin is the fist ---
  gloves: (kit, c, hands) => {
    // A knitted mitt: the same hand as the boxing glove, taken in to the size of a paw.
    const wool = kit.mat(c.main, { flatShading: false, roughness: 0.95 });
    const cuff = kit.geo(cuffGeometry(0.72));
    const trim = kit.mat(c.accent, { flatShading: false, roughness: 0.95 });
    return {
      node: new THREE.Group(),
      handNodes: Array.from({ length: hands }, (_, i) =>
        new THREE.Group().add(kit.mesh(kit.geo(gloveGeometry(i === 0, 0.72)), wool), kit.mesh(cuff, trim)),
      ),
    };
  },
  boxing: (kit, c, hands) => {
    const { map, normalMap } = leatherTextures();
    const hide = kit.mat(c.main, { flatShading: false, roughness: 0.36, map, normalMap });
    const white = kit.mat(0xf1efe8, { flatShading: false, roughness: 0.55 });
    const thread = kit.mat(0x17181b, { flatShading: false });
    const cuff = kit.geo(cuffGeometry());
    const lace = kit.geo(laceGeometry());
    return {
      node: new THREE.Group(),
      handNodes: Array.from({ length: hands }, (_, i) =>
        new THREE.Group().add(kit.mesh(kit.geo(gloveGeometry(i === 0)), hide), kit.mesh(cuff, white), kit.mesh(lace, thread)),
      ),
    };
  },

  // --- effects: hung on the back socket, centred on the body a little in front of it ---
  sparkle: (kit, c) => {
    const node = new THREE.Group();
    // Big enough to read at play distance: at 0.035 m they were specks in a render from six metres.
    const spark = kit.geo(new THREE.OctahedronGeometry(0.065));
    const light = kit.basic({ color: c.main });
    const sparks: THREE.Mesh[] = [];
    for (let i = 0; i < 14; i++) {
      const s = kit.mesh(spark, light);
      sparks.push(s);
      node.add(s);
    }
    return {
      node,
      handNodes: [],
      animate: ({ time }) => {
        for (let i = 0; i < sparks.length; i++) {
          const s = sparks[i] as THREE.Mesh;
          const a = time * 1.1 + (i / sparks.length) * Math.PI * 2;
          const y = -0.55 + ((i * 0.37 + time * 0.35) % 1) * 1.1;
          s.position.set(Math.sin(a) * 0.5, y, 0.18 + Math.cos(a) * 0.5);
          const twinkle = Math.max(0.05, Math.sin(time * 7 + i * 1.7));
          s.scale.setScalar(twinkle);
          s.rotation.y = time * 3 + i;
        }
      },
    };
  },
  leaves: (kit, c) => {
    const node = new THREE.Group();
    const shape = kit.geo(new THREE.ShapeGeometry(leafShape(0.19, 0.075)));
    const greens = [kit.mat(c.main, { side: THREE.DoubleSide }), kit.mat(shade(c.main, -0.15), { side: THREE.DoubleSide })];
    const leaves: THREE.Mesh[] = [];
    for (let i = 0; i < 8; i++) {
      const l = kit.mesh(shape, greens[i % 2] as THREE.Material);
      leaves.push(l);
      node.add(l);
    }
    return {
      node,
      handNodes: [],
      // A swirl rising round the body and falling back, each leaf tumbling on its own axis.
      animate: ({ time }) => {
        for (let i = 0; i < leaves.length; i++) {
          const l = leaves[i] as THREE.Mesh;
          const a = -time * 1.6 + (i / leaves.length) * Math.PI * 2;
          const r = 0.48 + 0.08 * Math.sin(time * 2 + i);
          l.position.set(Math.sin(a) * r, -0.4 + 0.45 * (0.5 + 0.5 * Math.sin(time * 1.3 + i * 0.8)), 0.18 + Math.cos(a) * r);
          l.rotation.set(time * 2.3 + i, a, time * 1.7 + i * 0.5);
        }
      },
    };
  },

  // --- trails: drawn where the wearer has been, and only while they are moving ---
  dust: (kit, c) => {
    const node = new THREE.Group();
    const history = new TrailHistory(14, 0.35, 0.7);
    const puff = kit.geo(new THREE.IcosahedronGeometry(0.12, 0));
    const puffs: THREE.Mesh[] = [];
    const materials: THREE.MeshBasicMaterial[] = [];
    for (let i = 0; i < 14; i++) {
      const m = kit.basic({ color: c.main, transparent: true, opacity: 0.6, depthWrite: false });
      const p = kit.mesh(puff, m);
      p.visible = false;
      p.frustumCulled = false;
      puffs.push(p);
      materials.push(m);
      node.add(p);
    }
    const local = new THREE.Vector3();
    return {
      node,
      handNodes: [],
      // Kicked up from the ground: nothing while airborne or standing still.
      animate: ({ origin, dt, speed, grounded }) => {
        history.step(origin, dt, grounded && speed > 1.5);
        node.updateWorldMatrix(true, false);
        for (let i = 0; i < puffs.length; i++) {
          const p = puffs[i] as THREE.Mesh;
          const point = history.points[i];
          if (!point) {
            p.visible = false;
            continue;
          }
          const life = point.age / 0.7;
          p.visible = true;
          toLocal(node, point.position, local);
          p.position.set(local.x, local.y + 0.06 + life * 0.18, local.z);
          p.scale.setScalar(0.5 + life * 1.1);
          (materials[i] as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - life);
        }
      },
    };
  },
  rainbow: (kit) => {
    const capacity = 24;
    const history = new TrailHistory(capacity, 0.18, 0.9);
    const geometry = kit.geo(new THREE.BufferGeometry());
    const positions = new Float32Array(capacity * 2 * 3);
    const colors = new Float32Array(capacity * 2 * 3);
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const index: number[] = [];
    for (let i = 0; i < capacity - 1; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geometry.setIndex(index);
    geometry.setDrawRange(0, 0);
    const ribbon = new THREE.Mesh(
      geometry,
      kit.basic({ vertexColors: true, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }),
    );
    // The vertices move every frame, so a bounding sphere computed once would cull it wrongly.
    ribbon.frustumCulled = false;
    const node = new THREE.Group();
    node.add(ribbon);
    const local = new THREE.Vector3();
    const color = new THREE.Color();
    return {
      node,
      handNodes: [],
      // A vertical ribbon at body height, banded through the spectrum from the newest point back,
      // tapering to nothing at the oldest. Runs in the air too — it is a rainbow, not dust.
      animate: ({ origin, dt, speed }) => {
        history.step(origin, dt, speed > 1.2);
        node.updateWorldMatrix(true, false);
        const count = history.points.length;
        for (let i = 0; i < count; i++) {
          const point = history.points[i] as { position: THREE.Vector3; age: number };
          toLocal(node, point.position, local);
          const fromNewest = count - 1 - i;
          const taper = Math.max(0, 1 - point.age / 0.9);
          const half = 0.2 * taper;
          const mid = 0.55;
          positions.set([local.x, local.y + mid - half, local.z, local.x, local.y + mid + half, local.z], i * 6);
          color.setHex(RAINBOW[fromNewest % RAINBOW.length] as number);
          colors.set([color.r, color.g, color.b, color.r, color.g, color.b], i * 6);
        }
        geometry.setDrawRange(0, Math.max(0, count - 1) * 6);
        (geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        (geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
        ribbon.visible = count > 1;
      },
    };
  },

  // --- Out of a crate (`content/crates.ts`) ---

  // A swagman's felt hat with corks on strings round the brim, which swing as the wearer hops.
  cork: (kit, c) => {
    const node = new THREE.Group();
    const felt = kit.mat(c.main, { roughness: 0.95 });
    const profile = [[0, 0.17], [0.075, 0.172], [0.115, 0.15], [0.135, 0.1], [0.15, 0.03], [0.2, 0.012], [0.255, 0.02], [0.285, 0.042], [0.288, 0.034], [0.255, 0.006], [0.15, -0.002]];
    const crown = kit.mesh(kit.geo(new THREE.LatheGeometry(profile.toReversed().map(([x, y]) => new THREE.Vector2(x, y)), 28)), felt);
    crown.scale.set(1, 1, 1.08);
    const band = kit.mesh(kit.geo(new THREE.CylinderGeometry(0.139, 0.152, 0.03, 24, 1, true)), kit.mat(shade(c.main, -0.22), { side: THREE.DoubleSide }), 0, 0.045, 0);
    band.scale.set(1.01, 1, 1.09);
    node.add(crown, band);
    const string = kit.geo(new THREE.CylinderGeometry(0.0018, 0.0018, 0.085, 4));
    const cork = kit.geo(new THREE.CylinderGeometry(0.011, 0.0135, 0.034, 8));
    const twine = kit.mat(0xcfc4ae);
    const bark = kit.mat(c.accent, { roughness: 0.9 });
    const hung: THREE.Group[] = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.35;
      const line = new THREE.Group();
      line.position.set(Math.sin(a) * 0.278, 0.036, Math.cos(a) * 0.3);
      line.add(kit.mesh(string, twine, 0, -0.042, 0), kit.mesh(cork, bark, 0, -0.1, 0));
      hung.push(line);
      node.add(line);
    }
    return {
      node,
      handNodes: [],
      animate: ({ time, speed }) => {
        const swing = 0.05 + Math.min(0.5, speed * 0.05);
        for (let i = 0; i < hung.length; i++) hung[i]?.rotation.set(Math.sin(time * 6.2 + i * 1.9) * swing - Math.min(0.35, speed * 0.03), 0, Math.cos(time * 5.1 + i * 2.3) * swing * 0.7);
      },
    };
  },

  // Embers where the wearer ran: they leave the ground bright, rise, and go out.
  ember: (kit, c) => {
    const node = new THREE.Group();
    const lifetime = 1.1;
    const history = new TrailHistory(30, 0.14, lifetime);
    const spark = kit.geo(new THREE.OctahedronGeometry(0.03));
    const hot = new THREE.Color(0xfff0b0);
    const warm = new THREE.Color(c.main);
    const sparks = Array.from({ length: 30 }, () => {
      const m = kit.basic({ color: c.main, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const mesh = kit.mesh(spark, m);
      mesh.visible = false;
      mesh.frustumCulled = false;
      node.add(mesh);
      return { mesh, m };
    });
    const local = new THREE.Vector3();
    return {
      node,
      handNodes: [],
      animate: ({ origin, dt, speed }) => {
        history.step(origin, dt, speed > 1.2);
        node.updateWorldMatrix(true, false);
        for (const [i, { mesh, m }] of sparks.entries()) {
          const point = history.points[i];
          mesh.visible = point !== undefined;
          if (!point) continue;
          const life = point.age / lifetime;
          // Scattered by where it was dropped, so each keeps its own path while it rises.
          const at = point.position.x * 12.9 + point.position.z * 78.2;
          toLocal(node, point.position, local);
          mesh.position.set(local.x + Math.sin(at + life * 4) * 0.12, local.y + 0.08 + life * (0.4 + 0.35 * Math.abs(Math.sin(at * 3))), local.z + Math.cos(at * 1.7 + life * 3) * 0.12);
          mesh.scale.setScalar((1 - life) * (0.7 + 0.6 * Math.abs(Math.sin(at * 5))));
          m.color.copy(hot).lerp(warm, Math.min(1, life * 2.2)).multiplyScalar(1.6);
          m.opacity = 1 - life * life;
        }
      },
    };
  },

  // A cockatoo's wings, folded along the back: three rows of feathers, yellow under the longest.
  wings: (kit, c) => {
    const node = new THREE.Group();
    const quill = (length: number, width: number): THREE.BufferGeometry => {
      const g = new THREE.ExtrudeGeometry(leafShape(length, width), { depth: 0.004, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.002, bevelSegments: 1, curveSegments: 5 });
      return kit.geo(g);
    };
    const white = [kit.mat(c.main, { roughness: 0.8, side: THREE.DoubleSide }), kit.mat(shade(c.main, -0.07), { roughness: 0.8, side: THREE.DoubleSide })];
    const yellow = kit.mat(c.accent, { roughness: 0.8, side: THREE.DoubleSide });
    const rows = [
      { count: 7, geometry: quill(0.5, 0.13), material: (i: number) => (i < 5 ? white[i % 2] : yellow) },
      { count: 6, geometry: quill(0.32, 0.12), material: (i: number) => white[i % 2] },
      { count: 5, geometry: quill(0.17, 0.1), material: (i: number) => white[(i + 1) % 2] },
    ];
    const wings: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const wing = new THREE.Group();
      wing.position.set(side * 0.03, 0.12, 0.01);
      for (const [r, row] of rows.entries()) {
        for (let i = 0; i < row.count; i++) {
          const t = i / (row.count - 1);
          const feather = kit.mesh(row.geometry, row.material(i) as THREE.Material, side * (0.02 + t * 0.15), 0.03 + t * 0.09, -0.02 - r * 0.014 - i * 0.003);
          // Hanging: the inner ones straight down, the outer ones fanned away from the body.
          feather.rotation.set(-0.42, 0, Math.PI + side * (0.02 + t * 0.62));
          wing.add(feather);
        }
      }
      wings.push(wing);
      node.add(wing);
    }
    return {
      node,
      handNodes: [],
      // Settled on the ground, open in the air.
      animate: ({ time, grounded, dt }) => {
        for (const [i, wing] of wings.entries()) {
          const side = i === 0 ? -1 : 1;
          const open = grounded ? 0.12 + Math.sin(time * 1.6) * 0.03 : 0.85 + Math.sin(time * 14) * 0.3;
          const now = Math.abs(wing.rotation.z);
          wing.rotation.z = side * (now + (open - now) * Math.min(1, dt * 9));
          wing.rotation.y = side * 0.25;
        }
      },
    };
  },

  // The Southern Cross, turning slowly over the head on a thread of light.
  cross: (kit, c) => {
    const node = new THREE.Group();
    const sky = new THREE.Group();
    sky.position.y = 0.42;
    const point = kit.geo(new THREE.ExtrudeGeometry(star(1, 0.42, 7), { depth: 0.25, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.16, bevelSegments: 1 }));
    // Where the five of them stand on the flag, brightest at the foot.
    const places = [[0, -0.15, 0.036], [0, 0.15, 0.03], [-0.1, 0.03, 0.031], [0.095, 0.05, 0.029], [0.045, -0.035, 0.017]] as const;
    const stars = places.map(([x, y, size], i) => {
      const m = kit.mat(i === 1 ? c.accent : c.main, { emissive: i === 1 ? c.accent : c.main, emissiveIntensity: 0.7, roughness: 0.3 });
      const mesh = kit.mesh(point, m, x, y, 0);
      mesh.scale.setScalar(size);
      sky.add(mesh);
      return { mesh, m, size };
    });
    const ring = kit.mesh(kit.geo(new THREE.TorusGeometry(0.2, 0.003, 5, 48)), kit.basic({ color: c.main, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    sky.add(ring);
    node.add(sky);
    return {
      node,
      handNodes: [],
      animate: ({ time }) => {
        sky.rotation.y = time * 0.7;
        sky.position.y = 0.42 + Math.sin(time * 1.4) * 0.015;
        for (const [i, { mesh, m, size }] of stars.entries()) {
          const twinkle = 0.75 + 0.25 * Math.sin(time * 3.1 + i * 2.4);
          mesh.scale.setScalar(size * (0.85 + twinkle * 0.2));
          m.emissiveIntensity = 0.2 + twinkle * 0.6;
        }
      },
    };
  },

  // --- The opal shop (`content/shop.ts`): costumes made to be worn together ---

  // A drover's hat in oiled leather: creased crown, brim rolled up at the sides, plaited band.
  stockman: (kit, c) => {
    const node = new THREE.Group();
    const { map, normalMap } = leatherTextures();
    const hide = kit.mat(shade(c.main, 0.1), { flatShading: false, roughness: 0.55, map, normalMap, side: THREE.DoubleSide });
    const profile = [[0.0001, 0.17], [0.05, 0.176], [0.095, 0.17], [0.122, 0.14], [0.138, 0.07], [0.148, 0.018], [0.175, 0.006], [0.235, 0.004], [0.3, 0.012], [0.303, 0.006], [0.235, -0.004], [0.15, -0.006]];
    const g = kit.geo(new THREE.LatheGeometry(profile.toReversed().map(([x, y]) => new THREE.Vector2(x, y)), 40));
    bend(g, (v) => {
      const r = Math.hypot(v.x, v.z);
      // Pinched at the front, a crease along the top, and a brim that rolls up at the sides and dips before.
      if (v.y > 0.1) v.x *= 1 - 0.3 * THREE.MathUtils.smoothstep(v.z, 0, 0.12);
      if (v.y > 0.15) v.y -= 0.034 * Math.exp(-((v.x / 0.03) ** 2));
      if (r > 0.16) v.y += (r - 0.16) * (0.62 * (v.x / r) ** 4 - 0.16 * Math.abs(v.z / r));
      v.z *= 1.12;
    });
    node.add(kit.mesh(g, hide));
    const plait: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * Math.PI * 2;
      plait.push(new THREE.SphereGeometry(0.0105, 6, 4).scale(1.25, 0.75, 0.55).rotateZ(i % 2 ? 0.6 : -0.6).rotateY(a).translate(Math.sin(a) * 0.147, 0.03 + (i % 2 ? 0.005 : -0.005), Math.cos(a) * 0.165));
    }
    node.add(kit.mesh(join(kit, plait), kit.mat(c.accent, { flatShading: false, roughness: 0.6 })));
    return { node, handNodes: [] };
  },

  // A bandana over the muzzle, printed with dots, knotted behind.
  bandana: (kit, c) => {
    const node = new THREE.Group();
    const cloth = kit.mat(0xffffff, { flatShading: false, roughness: 0.95, side: THREE.DoubleSide, vertexColors: true });
    // A strip round the back of the head, falling to a point under the chin in front.
    const [U, V] = [72, 18];
    const position: number[] = [];
    const colour: number[] = [];
    const index: number[] = [];
    const [ground, print] = [new THREE.Color(c.main), new THREE.Color(c.accent)];
    for (let i = 0; i <= U; i++) {
      const a = (i / U - 0.5) * Math.PI * 2;
      const front = Math.max(0, Math.cos(a)) ** 1.6;
      for (let k = 0; k <= V; k++) {
        const t = k / V;
        const fold = 0.006 * Math.sin(a * 11 + t * 3) * t;
        const r = 0.172 + fold + front * 0.06 * Math.sin(t * Math.PI * 0.75);
        position.push(Math.sin(a) * r, -0.035 - t * (0.045 + 0.2 * front), Math.cos(a) * r * (1 + front * 0.55) - 0.15);
        const dot = Math.hypot((((i / 3) % 1) + 1) % 1 - 0.5, (((k / 3 + (Math.floor(i / 3) % 2) * 0.5) % 1) + 1) % 1 - 0.5) < 0.3;
        colour.push(...(dot || k === V ? print : ground).toArray());
        if (i < U && k < V) {
          const at = i * (V + 1) + k;
          index.push(at, at + 1, at + V + 2, at, at + V + 2, at + V + 1);
        }
      }
    }
    const g = kit.geo(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    node.add(kit.mesh(g, cloth));
    const plain = kit.mat(c.main, { flatShading: false, roughness: 0.95, side: THREE.DoubleSide });
    const knot = kit.mesh(kit.geo(new THREE.SphereGeometry(0.03, 10, 7)), plain, 0, -0.055, -0.33);
    knot.scale.set(1.2, 0.8, 0.8);
    node.add(knot);
    const tail = kit.geo(new THREE.ShapeGeometry(leafShape(0.15, 0.05)));
    for (const side of [-1, 1]) {
      const end = kit.mesh(tail, plain, side * 0.012, -0.06, -0.345);
      end.rotation.set(0.25, 0, Math.PI + side * 0.4);
      node.add(end);
    }
    return { node, handNodes: [] };
  },

  // A swagman's bedroll across the back, strapped, with a billy can swinging under it.
  swag: (kit, c) => {
    const node = new THREE.Group();
    const canvas = kit.mat(c.main, { flatShading: false, roughness: 0.96 });
    const roll = kit.geo(new THREE.CylinderGeometry(0.1, 0.1, 0.5, 26, 8));
    roll.rotateZ(Math.PI / 2);
    bend(roll, (v) => {
      // Soft: pulled in under the straps, and lumpy between them.
      const strap = Math.exp(-(((Math.abs(v.x) - 0.13) / 0.03) ** 2));
      const k = 1 - strap * 0.13 + 0.03 * Math.sin(v.x * 41 + v.y * 30) + 0.02 * Math.sin(v.x * 17 - v.z * 50);
      v.y *= k;
      v.z *= k;
    });
    node.add(kit.mesh(roll, canvas, 0, 0.08, -0.11));
    const blanket = kit.mat(0xb9a27a, { flatShading: false, roughness: 1 });
    const coil: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) for (const r of [0.028, 0.052, 0.076]) coil.push(new THREE.TorusGeometry(r, 0.012, 6, 22).rotateY(Math.PI / 2).translate(side * 0.249, 0.08, -0.11));
    node.add(kit.mesh(join(kit, coil), blanket));
    const leather = kit.mat(c.accent, { flatShading: false, roughness: 0.6 });
    const straps: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) straps.push(new THREE.TorusGeometry(0.094, 0.0085, 5, 30).scale(1, 1, 2.6).rotateY(Math.PI / 2).translate(side * 0.13, 0.08, -0.11));
    node.add(kit.mesh(join(kit, straps), leather));
    const brass = kit.mat(0xc79b4b, { roughness: 0.35, metalness: 0.9 });
    const buckle = kit.geo(new THREE.TorusGeometry(0.018, 0.004, 5, 4));
    for (const side of [-1, 1]) {
      const b = kit.mesh(buckle, brass, side * 0.13, 0.08, -0.207);
      b.rotation.z = Math.PI / 4;
      node.add(b);
    }
    const billy = new THREE.Group();
    billy.position.set(0.13, -0.02, -0.12);
    const tin = kit.mat(0x8b8f92, { flatShading: false, roughness: 0.42, metalness: 0.85, side: THREE.DoubleSide });
    billy.add(kit.mesh(kit.geo(new THREE.LatheGeometry([[0.0001, -0.16], [0.05, -0.16], [0.054, -0.152], [0.054, -0.07], [0.058, -0.066], [0.054, -0.062]].map(([x, y]) => new THREE.Vector2(x, y)), 22)), tin));
    const wire = kit.mesh(kit.geo(new THREE.TorusGeometry(0.055, 0.0028, 4, 20, Math.PI)), tin, 0, -0.066, 0);
    billy.add(wire);
    node.add(billy);
    return { node, handNodes: [], animate: ({ time, speed }) => billy.rotation.set(-Math.min(0.5, speed * 0.05), 0, Math.sin(time * 6) * Math.min(0.35, 0.03 + speed * 0.04)) };
  },

  // The quartered cap of a surf patrol, tied under the chin.
  patrol: (kit, c) => {
    const node = new THREE.Group();
    const cloth = kit.mat(0xffffff, { flatShading: false, roughness: 0.9, vertexColors: true });
    const cap = kit.geo(new THREE.SphereGeometry(0.168, 32, 14, 0, Math.PI * 2, 0, Math.PI * 0.52).toNonIndexed());
    const position = cap.getAttribute('position');
    const colours: number[] = [];
    const [red, yellow] = [new THREE.Color(c.main), new THREE.Color(c.accent)];
    for (let i = 0; i < position.count; i += 3) {
      const a = Math.atan2((position.getX(i) + position.getX(i + 1) + position.getX(i + 2)) / 3, (position.getZ(i) + position.getZ(i + 1) + position.getZ(i + 2)) / 3);
      const of = Math.floor((a + Math.PI) / (Math.PI / 2)) % 2 ? red : yellow;
      for (let k = 0; k < 3; k++) colours.push(of.r, of.g, of.b);
    }
    cap.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    node.add(kit.mesh(cap, cloth, 0, -0.012, -0.005));
    const seams: THREE.BufferGeometry[] = [new THREE.TorusGeometry(0.168, 0.006, 5, 36).rotateX(Math.PI / 2)];
    for (const a of [0, Math.PI / 2]) seams.push(new THREE.TorusGeometry(0.1685, 0.0032, 4, 24, Math.PI).rotateY(a));
    // The ties, down both cheeks to a bow.
    for (const side of [-1, 1]) {
      const way = new THREE.CatmullRomCurve3([new THREE.Vector3(side * 0.167, 0, 0.01), new THREE.Vector3(side * 0.165, -0.12, 0.035), new THREE.Vector3(side * 0.09, -0.24, 0.06), new THREE.Vector3(0, -0.275, 0.065)]);
      seams.push(new THREE.TubeGeometry(way, 14, 0.0055, 5));
      seams.push(new THREE.TorusGeometry(0.022, 0.005, 5, 12).scale(1, 0.6, 1).translate(side * 0.026, -0.278, 0.068));
    }
    node.add(kit.mesh(join(kit, seams), kit.mat(0xf4efe4, { flatShading: false, roughness: 0.9 }), 0, -0.012, -0.005));
    return { node, handNodes: [] };
  },

  aviator: (kit, c) => {
    const node = new THREE.Group();
    const gold = kit.mat(c.accent, { flatShading: false, roughness: 0.25, metalness: 1 });
    const glass = kit.mat(c.main, { flatShading: false, roughness: 0.06, metalness: 0.75, transparent: true, opacity: 0.92, side: THREE.DoubleSide });
    // A teardrop, wider at the outside corner.
    const outline = Array.from({ length: 30 }, (_, i) => {
      const a = (i / 30) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * 0.066 + Math.max(0, -Math.sin(a)) * 0.012, Math.sin(a) * (Math.sin(a) > 0 ? 0.043 : 0.066), 0);
    });
    const parts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      const at = (v: THREE.Vector3): THREE.Vector3 => new THREE.Vector3(side * (0.085 + v.x), 0.035 + v.y, 0.052 - ((0.085 + v.x) / 0.16) ** 2 * 0.03);
      const loop = outline.map(at);
      parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(loop, true), 40, 0.0036, 5, true));
      const lens = new THREE.ShapeGeometry(new THREE.Shape(loop.map((v) => new THREE.Vector2(v.x, v.y))));
      bend(lens, (v) => {
        v.z = 0.05 - (Math.abs(v.x) / 0.16) ** 2 * 0.03;
      });
      node.add(kit.mesh(kit.geo(lens), glass));
      parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(side * 0.155, 0.06, 0.03), new THREE.Vector3(side * 0.18, 0.06, -0.05), new THREE.Vector3(side * 0.178, 0.045, -0.17), new THREE.Vector3(side * 0.172, 0, -0.21)]), 14, 0.0038, 5));
    }
    for (const y of [0.044, 0.066]) parts.push(new THREE.CylinderGeometry(0.003, 0.003, 0.06, 5).rotateZ(Math.PI / 2).translate(0, y, 0.054));
    node.add(kit.mesh(join(kit, parts), gold));
    return { node, handNodes: [] };
  },

  // A short board under a strap, nose up, with three fins and a stripe down its deck.
  surfboard: (kit, c) => {
    const node = new THREE.Group();
    const [U, V] = [30, 18];
    const position: number[] = [];
    const colour: number[] = [];
    const index: number[] = [];
    const [deck, stripe, rail] = [new THREE.Color(c.main), new THREE.Color(c.accent), new THREE.Color(shade(c.accent, -0.12))];
    const LENGTH = 0.92;
    for (let i = 0; i <= U; i++) {
      const t = i / U;
      const wide = 0.125 * Math.max(0, Math.sin(Math.PI * Math.min(1, 0.06 + t * 0.9) ** 1.15)) ** 0.62 * (1 - 0.15 * t);
      const thick = 0.02 * Math.min(1, Math.sin(Math.PI * Math.min(0.97, Math.max(0.03, t))) * 2.2);
      const rocker = 0.05 * t ** 4 + 0.012 * (1 - t) ** 4;
      for (let k = 0; k <= V; k++) {
        const a = (k / V) * Math.PI * 2;
        const x = Math.sin(a) * wide;
        position.push(x, (t - 0.5) * LENGTH, Math.cos(a) * thick - rocker);
        const band = Math.abs(x) < 0.012 || i === 20 || i === 21 || i === 23;
        colour.push(...(band ? stripe : Math.abs(Math.sin(a)) > 0.97 ? rail : deck).toArray());
        if (i < U && k < V) {
          const at = i * (V + 1) + k;
          index.push(at, at + 1, at + V + 2, at, at + V + 2, at + V + 1);
        }
      }
    }
    const g = kit.geo(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    const board = new THREE.Group();
    board.position.set(0, 0.06, -0.09);
    board.rotation.set(0.1, 0, 0.32);
    board.add(kit.mesh(g, kit.mat(0xffffff, { flatShading: false, roughness: 0.18, vertexColors: true, side: THREE.DoubleSide })));
    const fin = kit.geo(new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.06, 0), new THREE.Vector2(0.035, 0.035), new THREE.Vector2(0.004, 0.07)]), { depth: 0.004, bevelEnabled: false }));
    const black = kit.mat(0x17191c, { roughness: 0.35 });
    for (const [x, y] of [[0, -0.42], [-0.05, -0.36], [0.05, -0.36]] as const) {
      const f = kit.mesh(fin, black, x, y, -0.018);
      f.rotation.set(0, Math.PI / 2, -Math.PI / 2);
      board.add(f);
    }
    node.add(board);
    const strap = kit.mesh(kit.geo(new THREE.TorusGeometry(0.115, 0.007, 5, 26).scale(1, 0.32, 3)), kit.mat(0x22262b, { flatShading: false, roughness: 0.9 }), 0, 0.03, -0.09);
    strap.rotation.set(Math.PI / 2, 0, 0.32);
    node.add(strap);
    return { node, handNodes: [] };
  },

  // Three corners turned up, gold braid along the edge, and a cockade.
  tricorn: (kit, c) => {
    const node = new THREE.Group();
    const felt = kit.mat(c.main, { flatShading: false, roughness: 0.95, side: THREE.DoubleSide });
    const lift = (a: number): number => (0.5 + 0.5 * Math.cos(a * 3 + Math.PI)) ** 0.8;
    const edge = (a: number, t: number): THREE.Vector3 => {
      const up = lift(a);
      const reach = 0.145 + t * (0.17 - up * 0.125);
      return new THREE.Vector3(Math.sin(a) * reach, 0.004 + t * (0.02 + up * 0.12) * (0.6 + 0.4 * t), Math.cos(a) * reach);
    };
    const [U, V] = [72, 8];
    const position: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= U; i++) {
      for (let k = 0; k <= V; k++) {
        position.push(...edge((i / U) * Math.PI * 2, k / V).toArray());
        if (i < U && k < V) {
          const at = i * (V + 1) + k;
          index.push(at, at + 1, at + V + 2, at, at + V + 2, at + V + 1);
        }
      }
    }
    const brim = kit.geo(new THREE.BufferGeometry());
    brim.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    brim.setIndex(index);
    brim.computeVertexNormals();
    const crown = kit.geo(new THREE.LatheGeometry([[0.146, 0], [0.14, 0.06], [0.122, 0.1], [0.08, 0.122], [0.0001, 0.128]].map(([x, y]) => new THREE.Vector2(x, y)), 30));
    node.add(kit.mesh(brim, felt), kit.mesh(crown, felt));
    const braid = kit.mat(c.accent, { flatShading: false, roughness: 0.4, metalness: 0.7 });
    const trim: THREE.BufferGeometry[] = [new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 72 }, (_, i) => edge((i / 72) * Math.PI * 2, 1)), true), 144, 0.0052, 5, true)];
    const rosette = edge(Math.PI / 3, 0.75);
    for (const [r, z] of [[0.024, 0.006], [0.014, 0.012]] as const) trim.push(new THREE.TorusGeometry(r, 0.005, 5, 14).rotateY(Math.PI / 3).translate(rosette.x + Math.sin(Math.PI / 3) * z, rosette.y, rosette.z + Math.cos(Math.PI / 3) * z));
    node.add(kit.mesh(join(kit, trim), braid));
    return { node, handNodes: [] };
  },

  eyepatch: (kit, c) => {
    const node = new THREE.Group();
    const { map, normalMap } = leatherTextures();
    const patch = kit.geo(new THREE.SphereGeometry(0.056, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1.12, 0.45));
    node.add(kit.mesh(patch, kit.mat(shade(c.main, 0.05), { flatShading: false, roughness: 0.5, map, normalMap }), 0.082, 0.028, 0.028));
    const strap = kit.mat(c.accent, { flatShading: false, roughness: 0.7 });
    const way = new THREE.CatmullRomCurve3([[0.082, 0.075, 0.045], [0.0, 0.105, 0.045], [-0.11, 0.12, -0.02], [-0.168, 0.1, -0.14], [-0.11, 0.05, -0.28], [0, 0.015, -0.32], [0.12, 0, -0.27], [0.182, 0.005, -0.14], [0.155, 0.02, -0.01], [0.12, 0.03, 0.035]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    node.add(kit.mesh(kit.geo(new THREE.TubeGeometry(way, 60, 0.0062, 5)), strap));
    return { node, handNodes: [] };
  },

  // A rainbow lorikeet that has decided your shoulder is a branch.
  lorikeet: (kit, c) => {
    const node = new THREE.Group();
    const feathers = kit.mat(0xffffff, { flatShading: false, roughness: 0.75, vertexColors: true });
    const tint = (g: THREE.BufferGeometry, of: (v: THREE.Vector3) => number): THREE.BufferGeometry => {
      const p = g.getAttribute('position');
      const v = new THREE.Vector3();
      const hue = new THREE.Color();
      g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: p.count }, (_, i) => hue.set(of(v.fromBufferAttribute(p, i))).toArray()).flat(), 3));
      return g;
    };
    const bird = new THREE.Group();
    bird.position.set(0.1, 0.225, 0.17);
    const trunk = tint(new THREE.SphereGeometry(0.06, 20, 14).scale(0.86, 1.35, 0.95), (v) => (v.z > 0.014 ? (v.y > 0.03 ? 0xf0601e : v.y > -0.02 ? 0xe8421a : 0x2446b8) : c.main));
    const tail = tint(new THREE.ConeGeometry(0.03, 0.17, 9).scale(1, 1, 0.45).rotateX(Math.PI - 0.5).translate(0, -0.125, -0.055), () => shade(c.main, -0.05));
    bird.add(kit.mesh(join(kit, [trunk, tail]), feathers));
    const head = new THREE.Group();
    head.position.set(0, 0.09, 0.012);
    const skull = tint(new THREE.SphereGeometry(0.043, 18, 12), (v) => (v.y < -0.024 && v.z < 0.02 ? 0xb8d63a : c.accent));
    head.add(kit.mesh(kit.geo(skull), feathers));
    const beak = kit.geo(new THREE.ConeGeometry(0.016, 0.042, 10).rotateX(Math.PI / 2 + 0.75).translate(0, -0.012, 0.048));
    head.add(kit.mesh(beak, kit.mat(0xe23a1c, { flatShading: false, roughness: 0.35 })));
    const eye = kit.geo(new THREE.SphereGeometry(0.0075, 10, 8));
    const iris = kit.mat(0x5a0f08, { flatShading: false, roughness: 0.08 });
    for (const side of [-1, 1]) head.add(kit.mesh(eye, iris, side * 0.034, 0.008, 0.022));
    bird.add(head);
    const quill = kit.geo(new THREE.SphereGeometry(0.06, 14, 10).scale(0.22, 1.2, 0.66).translate(0, -0.035, 0));
    const wings = [-1, 1].map((side) => {
      const wing = new THREE.Group();
      wing.position.set(side * 0.05, 0.035, -0.012);
      wing.add(kit.mesh(quill, kit.mat(shade(c.main, side * 0.015), { flatShading: false, roughness: 0.75 })));
      bird.add(wing);
      return wing;
    });
    node.add(bird);
    return {
      node,
      handNodes: [],
      // It looks about, bobs, and beats its wings to stay on when you leave the ground.
      animate: ({ time, grounded, dt }) => {
        const glance = Math.sin(time * 0.7) + Math.sin(time * 1.9) * 0.6;
        head.rotation.y += (Math.round(glance) * 0.75 - head.rotation.y) * Math.min(1, dt * 14);
        head.rotation.z = Math.sin(time * 1.1) * 0.12;
        bird.position.y = 0.225 + Math.max(0, Math.sin(time * 2.6)) * 0.006;
        for (const [i, wing] of wings.entries()) {
          const open = grounded ? 0.06 : 1.0 + Math.sin(time * 38) * 0.55;
          wing.rotation.z = (i === 0 ? -1 : 1) * open;
        }
      },
    };
  },

  // A clear bowl on a metal collar, with a gold visor pushed up, open at the front of the muzzle.
  dome: (kit, c) => {
    const node = new THREE.Group();
    const shell = kit.mat(c.main, { flatShading: false, roughness: 0.32, side: THREE.DoubleSide });
    const [R, y] = [0.275, -0.115];
    // The back and crown are hard shell; the face is glass.
    node.add(kit.mesh(kit.geo(new THREE.SphereGeometry(R, 36, 20, Math.PI * 1.02, Math.PI * 0.96, 0, Math.PI * 0.76)), shell, 0, y, 0.03));
    const glass = kit.mat(0xbfe3f5, { flatShading: false, roughness: 0.03, metalness: 0.1, transparent: true, opacity: 0.2, depthWrite: false });
    node.add(kit.mesh(kit.geo(new THREE.SphereGeometry(R * 1.0, 32, 18, 0, Math.PI, Math.PI * 0.12, Math.PI * 0.4)), glass, 0, y, 0.03));
    const visor = kit.mat(c.accent, { flatShading: false, roughness: 0.08, metalness: 1, side: THREE.DoubleSide });
    node.add(kit.mesh(kit.geo(new THREE.SphereGeometry(R * 1.035, 32, 8, Math.PI * 0.08, Math.PI * 0.84, Math.PI * 0.1, Math.PI * 0.17)), visor, 0, y, 0.03));
    const steel = kit.mat(0xb8bec4, { flatShading: false, roughness: 0.3, metalness: 0.9 });
    const parts: THREE.BufferGeometry[] = [
      new THREE.TorusGeometry(R * 1.005, 0.011, 7, 44).translate(0, 0, 0),
    ];
    for (const side of [-1, 1]) parts.push(new THREE.CylinderGeometry(0.045, 0.05, 0.03, 20).rotateZ(Math.PI / 2).translate(side * (R + 0.01), 0, 0), new THREE.CylinderGeometry(0.004, 0.004, 0.16, 6).translate(side * (R + 0.018), 0.09, -0.02));
    node.add(kit.mesh(join(kit, parts), steel, 0, y, 0.03));
    return { node, handNodes: [] };
  },

  lifesupport: (kit, c) => {
    const node = new THREE.Group();
    const white = kit.mat(c.main, { flatShading: false, roughness: 0.45 });
    const box = (w: number, h: number, d: number, r: number): THREE.BufferGeometry => {
      const s = new THREE.Shape();
      const [x, y] = [w / 2 - r, h / 2 - r];
      s.absarc(x, y, r, 0, Math.PI / 2).absarc(-x, y, r, Math.PI / 2, Math.PI).absarc(-x, -y, r, Math.PI, Math.PI * 1.5).absarc(x, -y, r, Math.PI * 1.5, Math.PI * 2);
      return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 2, curveSegments: 5 });
    };
    node.add(kit.mesh(join(kit, [box(0.3, 0.4, 0.12, 0.035).translate(0, 0.02, -0.17), box(0.22, 0.12, 0.02, 0.02).translate(0, 0.11, -0.2)]), white));
    const dark = kit.mat(0x2a2e33, { flatShading: false, roughness: 0.6 });
    const grille: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) grille.push(new THREE.BoxGeometry(0.17, 0.007, 0.012).translate(0, -0.12 + i * 0.018, -0.185));
    grille.push(box(0.06, 0.035, 0.006, 0.006).translate(-0.06, 0.11, -0.222));
    node.add(kit.mesh(join(kit, grille), dark));
    const orange = kit.mat(c.accent, { flatShading: false, roughness: 0.5 });
    const hoses: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) hoses.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(side * 0.1, 0.2, -0.13), new THREE.Vector3(side * 0.15, 0.3, -0.1), new THREE.Vector3(side * 0.19, 0.28, 0.03), new THREE.Vector3(side * 0.17, 0.2, 0.12)]), 26, 0.013, 8));
    hoses.push(box(0.3, 0.02, 0.004, 0.005).translate(0, -0.03, -0.19));
    node.add(kit.mesh(join(kit, hoses), orange));
    const lamp = kit.mat(0x6dff9a, { emissive: 0x39ff7a, emissiveIntensity: 1.2 });
    node.add(kit.mesh(kit.geo(new THREE.SphereGeometry(0.011, 10, 8)), lamp, 0.05, 0.11, -0.214));
    return { node, handNodes: [], animate: ({ time }) => void (lamp.emissiveIntensity = 0.5 + 1.1 * (Math.sin(time * 3) > 0 ? 1 : 0)) };
  },

  // A pressure glove: quilted white, ribbed at the wrist, a coloured locking ring.
  spacegloves: (kit, c, hands) => {
    const quilt = kit.mat(c.main, { flatShading: false, roughness: 0.8 });
    const grip = kit.mat(0x6b7178, { flatShading: false, roughness: 0.9 });
    const lock = kit.mat(c.accent, { flatShading: false, roughness: 0.35, metalness: 0.5 });
    const cuff = kit.geo(cuffGeometry(0.8));
    cuff.computeBoundingBox();
    const { min, max } = cuff.boundingBox!;
    const ribs = join(kit, [0.18, 0.5, 0.82].map((t) => new THREE.TorusGeometry((max.x - min.x) * 0.52, 0.0075, 6, 26).translate(0, (min.y + max.y) / 2, min.z + (max.z - min.z) * t)));
    return {
      node: new THREE.Group(),
      handNodes: Array.from({ length: hands }, (_, i) => new THREE.Group().add(kit.mesh(kit.geo(gloveGeometry(i === 0, 0.8)), quilt), kit.mesh(cuff, grip), kit.mesh(ribs, lock))),
    };
  },

  clubcap: (kit, c) => {
    const node = new THREE.Group();
    const cloth = kit.mat(c.main, { flatShading: false, roughness: 0.85, side: THREE.DoubleSide });
    const crown = kit.geo(new THREE.SphereGeometry(0.17, 36, 14, 0, Math.PI * 2, 0, Math.PI / 2));
    bend(crown, (v) => {
      // Six panels, puffed between their seams.
      const a = Math.atan2(v.x, v.z);
      const puff = 1 + 0.018 * Math.abs(Math.sin(a * 3)) * Math.min(1, Math.hypot(v.x, v.z) / 0.1);
      v.x *= puff;
      v.z *= puff * 1.06;
      v.y *= 0.88;
    });
    node.add(kit.mesh(crown, cloth, 0, -0.012, 0));
    const peak = kit.geo(new THREE.CylinderGeometry(0.15, 0.15, 0.008, 30, 1, false, -Math.PI / 2, Math.PI).toNonIndexed());
    bend(peak, (v) => {
      v.z = v.z * 0.95 + 0.105;
      v.y -= ((v.x / 0.15) ** 2) * 0.03 + Math.max(0, v.z - 0.15) * 0.12;
    });
    node.add(kit.mesh(peak, cloth, 0, 0.004, 0.03));
    const gold = kit.mat(c.accent, { flatShading: false, roughness: 0.35, metalness: 0.75 });
    const badge = new THREE.ExtrudeGeometry(star(0.034, 0.015), { depth: 0.004, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 1 });
    badge.rotateX(-0.38).translate(0, 0.068, 0.164);
    const ring = new THREE.TorusGeometry(0.046, 0.0032, 5, 30).rotateX(-0.38).translate(0, 0.068, 0.164);
    node.add(kit.mesh(join(kit, [badge, ring, new THREE.SphereGeometry(0.011, 10, 6).translate(0, 0.138, 0), new THREE.TorusGeometry(0.171, 0.0042, 5, 40).rotateX(Math.PI / 2).scale(1, 1, 1.06).translate(0, -0.01, 0)]), gold));
    return { node, handNodes: [] };
  },

  // Fireflies: each wanders its own way and lights when it likes.
  fireflies: (kit, c) => {
    const node = new THREE.Group();
    const COUNT = 22;
    const geometry = kit.geo(new THREE.BufferGeometry());
    const [position, colour] = [new Float32Array(COUNT * 3), new Float32Array(COUNT * 3)];
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
    const points = new THREE.Points(geometry, softPoints(kit, 0.15));
    points.frustumCulled = false;
    node.add(points);
    const glow = new THREE.Color(c.main);
    return {
      node,
      handNodes: [],
      animate: ({ time }) => {
        for (let i = 0; i < COUNT; i++) {
          const s = i * 2.399;
          const a = s + time * (0.18 + (i % 5) * 0.05) * (i % 2 ? 1 : -1);
          const r = 0.42 + 0.2 * Math.sin(time * 0.7 + s * 3);
          position.set([Math.sin(a) * r + Math.sin(time * 2.1 + s) * 0.05, -0.45 + ((i * 0.618) % 1) * 1.15 + Math.sin(time * 0.9 + s * 2) * 0.13, 0.18 + Math.cos(a) * r], i * 3);
          const lit = Math.max(0, Math.sin(time * (1.1 + (i % 4) * 0.23) + s * 5)) ** 2.5;
          colour.set([glow.r * lit, glow.g * lit, glow.b * lit], i * 3);
        }
        geometry.getAttribute('position').needsUpdate = true;
        geometry.getAttribute('color').needsUpdate = true;
      },
    };
  },

  // A comet's tail: a bright thread with dust falling out of it.
  comet: (kit, c) => {
    const node = new THREE.Group();
    const [COUNT, LIFE] = [90, 1.2];
    const history = new TrailHistory(COUNT / 3, 0.11, LIFE);
    const geometry = kit.geo(new THREE.BufferGeometry());
    const [position, colour] = [new Float32Array(COUNT * 3), new Float32Array(COUNT * 3)];
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
    geometry.setDrawRange(0, 0);
    const points = new THREE.Points(geometry, softPoints(kit, 0.16));
    points.frustumCulled = false;
    node.add(points);
    const [cool, hot, hue, local] = [new THREE.Color(c.main), new THREE.Color(c.accent), new THREE.Color(), new THREE.Vector3()];
    return {
      node,
      handNodes: [],
      animate: ({ origin, dt, speed }) => {
        history.step(origin, dt, speed > 1.2);
        node.updateWorldMatrix(true, false);
        for (const [i, point] of history.points.entries()) {
          const life = point.age / LIFE;
          toLocal(node, point.position, local);
          for (let k = 0; k < 3; k++) {
            const s = point.position.x * 31.7 + point.position.z * 17.3 + k * 2.1;
            const spread = k === 0 ? 0.015 : 0.05 + life * 0.22;
            position.set([local.x + Math.sin(s * 7) * spread, local.y + 0.62 + Math.cos(s * 5) * spread - life * life * 0.35 * k, local.z + Math.sin(s * 3) * spread], (i * 3 + k) * 3);
            hue.copy(hot).lerp(cool, Math.min(1, life * 2.5 + k * 0.2)).multiplyScalar((1 - life) ** 1.6 * (k === 0 ? 1 : 0.55));
            colour.set([hue.r, hue.g, hue.b], (i * 3 + k) * 3);
          }
        }
        geometry.setDrawRange(0, history.points.length * 3);
        geometry.getAttribute('position').needsUpdate = true;
        geometry.getAttribute('color').needsUpdate = true;
      },
    };
  },

  // --- Passes ---

  goldgloves: (kit, c, hands) => {
    const { map, normalMap } = leatherTextures();
    const hide = kit.mat(shade(c.main, 0.12), { flatShading: false, roughness: 0.3, metalness: 0.85, map, normalMap });
    const cuffs = kit.mat(c.accent, { flatShading: false, roughness: 0.5 });
    const thread = kit.mat(0xf0e2c0, { flatShading: false });
    const [cuff, lace] = [kit.geo(cuffGeometry()), kit.geo(laceGeometry())];
    return {
      node: new THREE.Group(),
      handNodes: Array.from({ length: hands }, (_, i) => new THREE.Group().add(kit.mesh(kit.geo(gloveGeometry(i === 0)), hide), kit.mesh(cuff, cuffs), kit.mesh(lace, thread))),
    };
  },

  // A championship belt slung from shoulder to hip: leather, a great plate, and two smaller.
  belt: (kit, c) => {
    const node = new THREE.Group();
    const { map, normalMap } = leatherTextures();
    const strap = kit.geo(new THREE.BoxGeometry(0.62, 0.105, 0.012, 24, 1, 1));
    const curve = (v: THREE.Vector3): void => {
      v.z -= 0.075 - v.x * v.x * 0.85;
    };
    bend(strap, curve);
    const sash = new THREE.Group();
    sash.position.set(0, 0.08, 0);
    sash.rotation.z = -0.72;
    sash.add(kit.mesh(strap, kit.mat(c.main, { flatShading: false, roughness: 0.45, map, normalMap })));
    const plate = (r: number, x: number, points: number): THREE.BufferGeometry[] => {
      const face = new THREE.ExtrudeGeometry(star(r, r * 0.86, points), { depth: 0.006, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 1 });
      const parts: THREE.BufferGeometry[] = [face, new THREE.TorusGeometry(r * 0.74, 0.005, 6, 34).translate(0, 0, -0.002), new THREE.ExtrudeGeometry(star(r * 0.55, r * 0.24), { depth: 0.006, bevelEnabled: false }).translate(0, 0, -0.008)];
      for (let i = 0; i < points; i++) parts.push(new THREE.SphereGeometry(0.0045, 6, 4).translate(Math.sin((i / points) * Math.PI * 2) * r * 0.86, Math.cos((i / points) * Math.PI * 2) * r * 0.86, -0.001));
      const z = -0.094 + x * x * 0.85;
      return parts.map((g) => (g.index ? g.toNonIndexed() : g).rotateY(-x * 1.5).translate(x, 0, z));
    };
    sash.add(kit.mesh(join(kit, [...plate(0.088, 0, 14), ...plate(0.043, -0.175, 10), ...plate(0.043, 0.175, 10)]), kit.mat(c.accent, { flatShading: true, roughness: 0.25, metalness: 1 })));
    node.add(sash);
    return { node, handNodes: [] };
  },

  // A cloud that follows one kangaroo about and rains on it.
  raincloud: (kit, c) => {
    const node = new THREE.Group();
    const cloud = new THREE.Group();
    cloud.position.set(0, 1.0, 0.2);
    const vapour = kit.mat(0xffffff, { flatShading: false, roughness: 1, vertexColors: true });
    const puffs = [[0, 0, 0, 0.16], [0.15, -0.02, 0.03, 0.12], [-0.16, -0.015, -0.01, 0.13], [0.06, 0.08, -0.05, 0.12], [-0.07, 0.07, 0.05, 0.115], [0.25, -0.045, -0.02, 0.075], [-0.27, -0.04, 0.03, 0.08], [0.02, -0.02, 0.13, 0.1], [0.0, -0.02, -0.13, 0.1]] as const;
    const body = join(kit, puffs.map(([x, y, z, r]) => new THREE.SphereGeometry(r, 14, 10).scale(1, 0.82, 1).translate(x, y, z)));
    const position = body.getAttribute('position');
    const [dark, light] = [new THREE.Color(shade(c.main, -0.32)), new THREE.Color(shade(c.main, 0.12))];
    const hue = new THREE.Color();
    body.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: position.count }, (_, i) => hue.copy(dark).lerp(light, THREE.MathUtils.smoothstep(position.getY(i), -0.13, 0.14)).toArray()).flat(), 3));
    cloud.add(kit.mesh(body, vapour));
    node.add(cloud);
    const COUNT = 26;
    const drop = kit.geo(new THREE.CylinderGeometry(0.0035, 0.006, 0.085, 5));
    const rain = new THREE.InstancedMesh(drop, kit.basic({ color: c.accent, transparent: true, opacity: 0.8, depthWrite: false }), COUNT);
    rain.frustumCulled = false;
    node.add(rain);
    const at = new THREE.Matrix4();
    return {
      node,
      handNodes: [],
      animate: ({ time, speed }) => {
        cloud.position.set(Math.sin(time * 0.6) * 0.04, 1.0 + Math.sin(time * 1.1) * 0.02, 0.2 - Math.min(0.2, speed * 0.02));
        for (let i = 0; i < COUNT; i++) {
          const fall = (time * 1.6 + i * 0.618) % 1;
          const a = i * 2.399;
          const r = 0.25 * Math.sqrt((i + 0.5) / COUNT);
          rain.setMatrixAt(i, at.makeTranslation(cloud.position.x + Math.sin(a) * r, 0.88 - fall * 1.35, cloud.position.z + Math.cos(a) * r * 0.75));
        }
        rain.instanceMatrix.needsUpdate = true;
      },
    };
  },

  // Rings of ice crystals left on the ground, melting.
  frostprints: (kit, c) => {
    const node = new THREE.Group();
    const [COUNT, LIFE] = [16, 1.8];
    const history = new TrailHistory(COUNT, 0.42, LIFE);
    const arms: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const arm = [new THREE.BoxGeometry(0.012, 0.004, 0.17).translate(0, 0, 0.085)];
      for (const [z, l] of [[0.07, 0.05], [0.115, 0.036]] as const) for (const side of [-1, 1]) arm.push(new THREE.BoxGeometry(0.008, 0.004, l).translate(0, 0, l / 2).rotateY(side * 0.95).translate(0, 0, z));
      for (const g of arm) arms.push(g.rotateY(a));
    }
    const flake = join(kit, arms);
    const flakes = Array.from({ length: COUNT }, () => {
      const m = kit.basic({ color: c.main, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const mesh = kit.mesh(flake, m);
      mesh.visible = false;
      mesh.frustumCulled = false;
      node.add(mesh);
      return { mesh, m };
    });
    const local = new THREE.Vector3();
    return {
      node,
      handNodes: [],
      animate: ({ origin, dt, speed, grounded }) => {
        history.step(origin, dt, grounded && speed > 1.2);
        node.updateWorldMatrix(true, false);
        for (const [i, { mesh, m }] of flakes.entries()) {
          const point = history.points[i];
          mesh.visible = point !== undefined;
          if (!point) continue;
          const life = point.age / LIFE;
          toLocal(node, point.position, local);
          mesh.position.set(local.x, local.y + 0.02, local.z);
          mesh.rotation.y = point.position.x * 7 + point.position.z * 3;
          mesh.scale.setScalar(Math.min(1, life * 9) * 1.5);
          m.opacity = 0.75 * (1 - life) ** 0.8;
        }
      },
    };
  },

  confetti: (kit, c) => {
    const node = new THREE.Group();
    const COUNT = 46;
    const paper = kit.mat(0xffffff, { side: THREE.DoubleSide, roughness: 0.6 });
    const slip = kit.geo(new THREE.PlaneGeometry(0.03, 0.045));
    const shower = new THREE.InstancedMesh(slip, paper, COUNT);
    shower.frustumCulled = false;
    const hues = [c.main, c.accent, 0x3ddc97, 0x3f8cff, 0xb15cff, 0xffffff].map((h) => new THREE.Color(h));
    for (let i = 0; i < COUNT; i++) shower.setColorAt(i, hues[i % hues.length]!);
    node.add(shower);
    const [place, turn, spin, at, one] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Euler(), new THREE.Matrix4(), new THREE.Vector3()];
    return {
      node,
      handNodes: [],
      // Thrown up in the middle, falling outside, over and over.
      animate: ({ time }) => {
        for (let i = 0; i < COUNT; i++) {
          const t = (time * 0.32 + i * 0.618) % 1;
          const a = Math.abs(Math.sin(i * 12.9898) * 43758.5) % (Math.PI * 2) + time * 0.15;
          const r = 0.12 + (0.25 + 0.4 * ((i * 0.37) % 1)) * Math.sqrt(t) + Math.sin(time * 2 + i) * 0.03;
          place.set(Math.sin(a) * r, 0.55 + 1.0 * t * (1 - t) * 1.6 - t * t * 1.2, 0.18 + Math.cos(a) * r);
          turn.setFromEuler(spin.set(time * (3 + (i % 5)) + i, time * 2.2 + i * 1.7, i));
          shower.setMatrixAt(i, at.compose(place, turn, one.setScalar(Math.min(1, t * 8, (1 - t) * 6))));
        }
        shower.instanceMatrix.needsUpdate = true;
      },
    };
  },

  petals: (kit, c) => {
    const node = new THREE.Group();
    const [COUNT, LIFE] = [36, 1.9];
    const history = new TrailHistory(COUNT, 0.16, LIFE);
    const petal = kit.geo(new THREE.SphereGeometry(0.034, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(0.72, 0.5, 1));
    const silk = kit.mat(0xffffff, { flatShading: false, side: THREE.DoubleSide, roughness: 0.7 });
    const fall = new THREE.InstancedMesh(petal, silk, COUNT);
    fall.frustumCulled = false;
    const [pink, pale, hue] = [new THREE.Color(c.main), new THREE.Color(c.accent), new THREE.Color()];
    for (let i = 0; i < COUNT; i++) fall.setColorAt(i, hue.copy(pink).lerp(pale, (i * 0.37) % 1));
    node.add(fall);
    const [place, turn, spin, at, one, local] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Euler(), new THREE.Matrix4(), new THREE.Vector3(), new THREE.Vector3()];
    return {
      node,
      handNodes: [],
      animate: ({ origin, dt, speed }) => {
        history.step(origin, dt, speed > 1.2);
        node.updateWorldMatrix(true, false);
        fall.count = history.points.length;
        for (const [i, point] of history.points.entries()) {
          const life = point.age / LIFE;
          const s = point.position.x * 23.1 + point.position.z * 41.7;
          toLocal(node, point.position, local);
          const sway = Math.sin(s + life * 7) * 0.16;
          place.set(local.x + sway, Math.max(local.y + 0.02, local.y + (0.6 + 0.5 * Math.abs(Math.sin(s * 3))) * (1 - life * 1.15)), local.z + Math.cos(s * 1.3 + life * 5) * 0.14);
          turn.setFromEuler(spin.set(Math.sin(s + life * 9) * 1.1, s, sway * 5));
          fall.setMatrixAt(i, at.compose(place, turn, one.setScalar(Math.min(1, life * 12, (1 - life) * 5))));
        }
        fall.instanceMatrix.needsUpdate = true;
      },
    };
  },

  // One curved bar across both eyes, lit from inside.
  visor: (kit, c) => {
    const node = new THREE.Group();
    const bar = kit.geo(new THREE.CylinderGeometry(0.19, 0.185, 0.07, 40, 1, true, -1.05, 2.1));
    const glass = kit.mat(0x0c1016, { flatShading: false, roughness: 0.05, metalness: 0.6, side: THREE.DoubleSide, emissive: c.main, emissiveIntensity: 0.18 });
    node.add(kit.mesh(bar, glass, 0, 0.035, -0.115));
    const tube = (y: number, r: number): THREE.BufferGeometry => new THREE.TorusGeometry(r, 0.0052, 6, 40, 2.1).rotateZ(Math.PI / 2 - 1.05).rotateX(Math.PI / 2).translate(0, y, -0.115);
    const top = kit.mat(c.main, { flatShading: false, emissive: c.main, emissiveIntensity: 1.6 });
    const low = kit.mat(c.accent, { flatShading: false, emissive: c.accent, emissiveIntensity: 1.6 });
    node.add(kit.mesh(kit.geo(tube(0.071, 0.191)), top), kit.mesh(kit.geo(tube(-0.001, 0.186)), low));
    const strap = kit.mesh(kit.geo(new THREE.CylinderGeometry(0.182, 0.182, 0.028, 30, 1, true, 1.05, Math.PI * 2 - 2.1)), kit.mat(0x15181d, { flatShading: false, side: THREE.DoubleSide }), 0, 0.035, -0.115);
    strap.scale.z = 1.12;
    node.add(strap);
    return { node, handNodes: [], animate: ({ time }) => void (low.emissiveIntensity = 1.3 + Math.sin(time * 2.4) * 0.5) };
  },

  scuba: (kit, c) => {
    const node = new THREE.Group();
    const profile = [[0.0001, -0.24], [0.05, -0.235], [0.074, -0.205], [0.076, 0.13], [0.06, 0.175], [0.024, 0.2], [0.022, 0.215]].map(([x, y]) => new THREE.Vector2(x, y));
    node.add(kit.mesh(kit.geo(new THREE.LatheGeometry(profile, 30)), kit.mat(c.main, { flatShading: false, roughness: 0.28, metalness: 0.3 }), 0, 0.03, -0.12));
    const black = kit.mat(c.accent, { flatShading: false, roughness: 0.7 });
    const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.08, 0.082, 0.05, 28).translate(0, -0.2, -0.12), new THREE.BoxGeometry(0.2, 0.3, 0.025, 1, 1, 1).translate(0, 0.02, -0.035)];
    for (const y of [-0.06, 0.09]) parts.push(new THREE.TorusGeometry(0.079, 0.009, 6, 32).rotateX(Math.PI / 2).scale(1, 2, 1).translate(0, y, -0.12));
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0.03, 0.27, -0.12], [0.12, 0.32, -0.1], [0.2, 0.26, 0.02], [0.17, 0.2, 0.14]].map(([x, y, z]) => new THREE.Vector3(x, y, z))), 26, 0.0095, 8));
    node.add(kit.mesh(join(kit, parts), black));
    const steel: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.02, 0.02, 0.05, 14).translate(0, 0.265, -0.12), new THREE.CylinderGeometry(0.016, 0.016, 0.08, 12).rotateZ(Math.PI / 2).translate(0, 0.275, -0.12), new THREE.TorusGeometry(0.018, 0.006, 6, 14).rotateY(Math.PI / 2).translate(-0.05, 0.275, -0.12)];
    node.add(kit.mesh(join(kit, steel), kit.mat(0xb9bec3, { flatShading: false, roughness: 0.25, metalness: 1 })));
    return { node, handNodes: [] };
  },

  bubbles: (kit, c) => {
    const node = new THREE.Group();
    const COUNT = 20;
    const skin = kit.mat(c.main, { flatShading: false, roughness: 0.02, metalness: 0.2, transparent: true, opacity: 0.38, depthWrite: false });
    const swarm = new THREE.InstancedMesh(kit.geo(new THREE.SphereGeometry(0.05, 14, 10)), skin, COUNT);
    const glint = new THREE.InstancedMesh(kit.geo(new THREE.SphereGeometry(0.009, 6, 5).translate(-0.02, 0.026, 0.03)), kit.basic({ color: c.accent }), COUNT);
    swarm.frustumCulled = glint.frustumCulled = false;
    node.add(swarm, glint);
    const at = new THREE.Matrix4();
    const size = new THREE.Vector3();
    const place = new THREE.Vector3();
    const still = new THREE.Quaternion();
    return {
      node,
      handNodes: [],
      animate: ({ time }) => {
        for (let i = 0; i < COUNT; i++) {
          const t = (time * (0.2 + (i % 4) * 0.035) + i * 0.618) % 1;
          const a = i * 2.399;
          const r = 0.34 + 0.16 * ((i * 0.37) % 1);
          place.set(Math.sin(a) * r + Math.sin(time * 2.6 + i) * 0.035, -0.6 + t * 1.6, 0.18 + Math.cos(a) * r + Math.cos(time * 2.1 + i * 2) * 0.035);
          const s = (0.4 + ((i * 0.73) % 1)) * Math.min(1, t * 7) * (t > 0.96 ? 0 : 1);
          const wobble = 1 + Math.sin(time * 9 + i * 3) * 0.05;
          at.compose(place, still, size.set(s * wobble, s / wobble, s * wobble));
          swarm.setMatrixAt(i, at);
          glint.setMatrixAt(i, at);
        }
        swarm.instanceMatrix.needsUpdate = glint.instanceMatrix.needsUpdate = true;
      },
    };
  },

  // --- Season 1: earned cosmetics, each its own object (cosmetics.test.ts holds that) ---

  // A beanie with a two-blade propeller that idles on the ground and spins up in the air.
  // ---- Passes: Knight, Opal Miner, In Bloom, Rock Star, Fright Night, Snow Day ----
  helm: (kit, c) => {
    const node = new THREE.Group();
    const steel = kit.mat(c.main, { flatShading: false, roughness: 0.3, metalness: 0.95, side: THREE.DoubleSide });
    // A skull drawn up to a ridge, down over the cheeks and the back of the neck, and open for the face.
    const [U, V] = [48, 12];
    const position: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= U; i++) {
      const a = (i / U) * Math.PI * 2;
      const face = Math.max(0, Math.cos(a)) ** 1.5;
      for (let k = 0; k <= V; k++) {
        const t = k / V;
        const down = 0.158 - t * (0.18 + 0.11 * (1 - face));
        const r = 0.17 * Math.sqrt(Math.max(0, 1 - Math.max(0, down / 0.158) ** 2)) * (1 - 0.05 * Math.max(0, t - 0.65));
        position.push(Math.sin(a) * r, down + 0.028 * Math.exp(-((Math.sin(a) * r * 26) ** 2)) * (1 - t * 0.6), Math.cos(a) * r);
        if (i < U && k < V) {
          const at = i * (V + 1) + k;
          index.push(at, at + 1, at + V + 2, at, at + V + 2, at + V + 1);
        }
      }
    }
    const skull = kit.geo(new THREE.BufferGeometry());
    skull.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    skull.setIndex(index);
    skull.computeVertexNormals();
    node.add(kit.mesh(skull, steel));
    // The visor, thrown up: a pointed snout with a slit and breaths, on two brass pivots.
    const visor = new THREE.Group();
    visor.position.set(0, -0.012, -0.004);
    visor.rotation.x = -0.62;
    const plate = kit.geo(new THREE.CylinderGeometry(0.182, 0.178, 0.12, 36, 6, true, -1.35, 2.7));
    const snout = (v: THREE.Vector3): void => {
      v.z += Math.max(0, v.z / 0.18) ** 5 * 0.05 * (1 - Math.abs(v.y) / 0.11);
    };
    bend(plate, snout);
    visor.add(kit.mesh(plate, steel));
    const dark = kit.mat(0x08090b, { roughness: 1 });
    const cuts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      cuts.push(new THREE.CylinderGeometry(0.1825, 0.1825, 0.009, 16, 1, true, side > 0 ? 0.08 : -0.6, 0.52).translate(0, 0.022, 0));
      for (const [x, y] of [[0.05, -0.012], [0.07, -0.012], [0.05, -0.03], [0.07, -0.03]] as const) cuts.push(new THREE.SphereGeometry(0.0048, 6, 4).translate(side * x, y, Math.sqrt(0.181 ** 2 - x * x)));
    }
    for (const cut of cuts) bend(cut, snout);
    visor.add(kit.mesh(join(kit, cuts), dark));
    node.add(visor);
    const brass: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) brass.push(new THREE.CylinderGeometry(0.02, 0.024, 0.014, 14).rotateZ(Math.PI / 2).translate(side * 0.182, -0.012, 0));
    for (let i = 0; i < 14; i++) {
      const a = 1.1 + (i / 13) * (Math.PI * 2 - 2.2);
      brass.push(new THREE.SphereGeometry(0.005, 6, 4).translate(Math.sin(a) * 0.17, -0.1, Math.cos(a) * 0.17));
    }
    node.add(kit.mesh(join(kit, brass), kit.mat(0xc79b4b, { flatShading: false, roughness: 0.35, metalness: 0.9 })));
    // The plume, over the crown and down behind.
    const feathers: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 22; i++) {
      const t = i / 21;
      const barb = new THREE.SphereGeometry(0.03, 8, 6).scale(0.4 + 0.25 * Math.sin(t * 3.1), 1.15, 0.8);
      const a = -0.15 - t * 2.1;
      feathers.push(barb.rotateX(a - 0.5).translate(0.008 * Math.sin(i * 2.4), 0.02 + Math.cos(a) * 0.2, Math.sin(a) * (0.2 + t * 0.03)));
    }
    const plume = kit.mesh(join(kit, feathers), kit.mat(c.accent, { flatShading: false, roughness: 0.95 }));
    node.add(plume);
    return { node, handNodes: [], animate: ({ time, speed }) => (plume.rotation.x = Math.sin(time * 7) * Math.min(0.05, 0.006 + speed * 0.006)) };
  },
  shield: (kit, c) => {
    const node = new THREE.Group();
    // A heater, bowed round the back: half red, half dark, a gold rim and a gold star.
    const outline = (grow: number): THREE.Shape => {
      const [w, h] = [0.17 + grow, 0.21 + grow];
      const shape = new THREE.Shape();
      shape.moveTo(-w, h * 0.86);
      shape.quadraticCurveTo(0, h * 1.02, w, h * 0.86);
      shape.bezierCurveTo(w * 1.02, 0, w * 0.75, -h * 0.65, 0, -h * 1.12);
      shape.bezierCurveTo(-w * 0.75, -h * 0.65, -w * 1.02, 0, -w, h * 0.86);
      return shape;
    };
    const bow = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
      bend(g, (v) => (v.z -= (v.x * v.x) * 2.1));
      return g;
    };
    const board = new THREE.Group();
    board.position.set(0, 0.03, -0.135);
    board.rotation.set(-0.08, Math.PI, 0.12);
    const points = outline(0).getPoints(20);
    // A fan of quads from the middle line outwards, so that it can bow.
    const position: number[] = [];
    const colour: number[] = [];
    const index: number[] = [];
    const [red, dark] = [new THREE.Color(c.main), new THREE.Color(0x15161c)];
    const RINGS = 8;
    points.forEach((p, i) => {
      for (let k = 0; k <= RINGS; k++) {
        const t = k / RINGS;
        position.push(p.x * t, p.y * t, 0.012 * (1 - t * t));
        colour.push(...((p.x > 0) === (p.y > 0.02) ? red : dark).toArray());
        const at = i * (RINGS + 1) + k;
        if (i < points.length - 1 && k < RINGS) index.push(at, at + RINGS + 1, at + 1, at + 1, at + RINGS + 1, at + RINGS + 2);
      }
    });
    const field = new THREE.BufferGeometry();
    field.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    field.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
    field.setIndex(index);
    board.add(kit.mesh(bow(kit.geo(field)), kit.mat(0xffffff, { flatShading: false, roughness: 0.45, vertexColors: true, side: THREE.DoubleSide })));
    const gold = kit.mat(c.accent, { flatShading: false, roughness: 0.32, metalness: 0.9 });
    const rim = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(outline(0.002).getSpacedPoints(60).map((p) => new THREE.Vector3(p.x, p.y, 0))), 120, 0.009, 6);
    const charge = new THREE.ExtrudeGeometry(star(0.078, 0.034), { depth: 0.008, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2 }).translate(0, 0.03, 0.01);
    const rivets = Array.from({ length: 12 }, (_, i) => {
      const p = outline(-0.017).getPointAt((i + 0.5) / 12);
      return new THREE.SphereGeometry(0.006, 6, 4).translate(p.x, p.y, 0.004);
    });
    board.add(kit.mesh(bow(join(kit, [rim, charge, ...rivets])), gold));
    node.add(board);
    return { node, handNodes: [] };
  },
  hardhat: (kit, c) => {
    const node = new THREE.Group();
    const plastic = kit.mat(c.main, { flatShading: false, roughness: 0.38, side: THREE.DoubleSide });
    const shell = new THREE.LatheGeometry([[0.0001, 0.128], [0.06, 0.122], [0.11, 0.1], [0.148, 0.055], [0.162, 0.004], [0.166, -0.006]].map(([x, y]) => new THREE.Vector2(x, y)), 36);
    bend(shell, (v) => (v.y += 0.011 * Math.exp(-((v.x / 0.016) ** 2)) * (v.y > 0.02 ? 1 : 0) + 0.006 * Math.exp(-(((Math.abs(v.x) - 0.055) / 0.01) ** 2)) * (v.y > 0.05 ? 1 : 0)));
    const brim = new THREE.RingGeometry(0.16, 0.2, 40, 2).rotateX(-Math.PI / 2);
    bend(brim, (v) => {
      const out = (Math.hypot(v.x, v.z) - 0.16) / 0.04;
      v.z += out * 0.035 * Math.max(0, v.z / 0.2);
      v.y = -0.006 - out * 0.012;
    });
    const edge = new THREE.TorusGeometry(0.2, 0.004, 5, 44).rotateX(Math.PI / 2);
    bend(edge, (v) => {
      v.z += 0.035 * Math.max(0, v.z / 0.2);
      v.y -= 0.018;
    });
    node.add(kit.mesh(join(kit, [shell, brim, edge]), plastic));
    // Dust and a strap, a lamp in a rubber ring, and its light on the brim.
    const black = kit.mat(0x16181b, { flatShading: false, roughness: 0.8 });
    node.add(kit.mesh(join(kit, [new THREE.TorusGeometry(0.1605, 0.0065, 5, 40).scale(1, 1, 2.2).rotateX(Math.PI / 2 - 0.06).translate(0, 0.024, 0), new THREE.CylinderGeometry(0.041, 0.034, 0.04, 22).rotateX(Math.PI / 2 - 0.12).translate(0, 0.052, 0.163)]), black));
    node.add(kit.mesh(kit.geo(new THREE.TorusGeometry(0.036, 0.006, 6, 22).rotateX(-0.12).translate(0, 0.055, 0.184)), kit.mat(0xb8bdc2, { flatShading: false, roughness: 0.25, metalness: 0.95 })));
    const lens = kit.mat(c.accent, { flatShading: false, roughness: 0.15, emissive: new THREE.Color(c.accent), emissiveIntensity: 2.2 });
    node.add(kit.mesh(kit.geo(new THREE.SphereGeometry(0.034, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.4, 1).rotateX(Math.PI / 2 - 0.12).translate(0, 0.055, 0.183)), lens));
    return { node, handNodes: [] };
  },
  pickaxe: (kit, c) => {
    const node = new THREE.Group();
    const tool = new THREE.Group();
    tool.position.set(0, 0.06, -0.11);
    tool.rotation.set(0.06, 0, -0.62);
    const handle = kit.geo(new THREE.CylinderGeometry(0.0125, 0.017, 0.66, 12, 14));
    bend(handle, (v) => {
      v.x *= 1.35;
      v.z += 0.008 * Math.sin(v.y * 9);
    });
    tool.add(kit.mesh(handle, kit.mat(c.main, { flatShading: false, roughness: 0.75 })));
    // The head: one curve of steel, square in section, to a point one side and a blade the other.
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.2, 0.245, 0), new THREE.Vector3(0, 0.36, 0), new THREE.Vector3(0.2, 0.245, 0));
    const head = kit.geo(new THREE.CylinderGeometry(0.022, 0.022, 0.4, 4, 24).rotateZ(Math.PI / 2));
    bend(head, (v) => {
      const t = v.x / 0.4 + 0.5;
      const middle = Math.max(0, 1 - Math.abs(t - 0.5) * 2);
      const at = curve.getPoint(t);
      const slim = 0.12 + 0.88 * middle ** 0.6;
      const flat = t > 0.5 ? 0.5 + 0.9 * (t - 0.5) * 2 : slim;
      v.set(at.x, at.y + v.y * slim, v.z * (t > 0.5 ? flat : slim));
    });
    tool.add(kit.mesh(head, kit.mat(0x8f979e, { flatShading: true, roughness: 0.38, metalness: 0.9 })));
    tool.add(kit.mesh(kit.geo(new THREE.CylinderGeometry(0.026, 0.024, 0.05, 12).translate(0, 0.302, 0)), kit.mat(0x4a4f55, { flatShading: false, roughness: 0.5, metalness: 0.85 })));
    node.add(tool);
    // The find: opal in a broken piece of brown rock, tied on with string.
    const rock = kit.geo(new THREE.IcosahedronGeometry(0.085, 2));
    bend(rock, (v) => v.multiplyScalar(1 + 0.12 * Math.sin(v.x * 60) * Math.cos(v.y * 47 + v.z * 31)).multiply(new THREE.Vector3(1.05, 0.85, 0.7)));
    node.add(kit.mesh(rock, kit.mat(0x59402c, { roughness: 1 }), 0.05, -0.05, -0.13));
    const gem = kit.geo(new THREE.IcosahedronGeometry(0.056, 2).toNonIndexed());
    const [at, hue] = [gem.getAttribute('position'), new THREE.Color()];
    const colours: number[] = [];
    for (let i = 0; i < at.count; i += 3) {
      hue.setHSL((0.42 + 0.33 * Math.sin(at.getX(i) * 70 + at.getY(i) * 43) + (i % 9) * 0.012) % 1, 0.75, 0.55);
      for (let k = 0; k < 3; k++) colours.push(hue.r, hue.g, hue.b);
    }
    gem.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    const fire = kit.mat(0xffffff, { roughness: 0.06, vertexColors: true, emissive: new THREE.Color(c.accent), emissiveIntensity: 0.16 });
    const opal = kit.mesh(gem, fire, 0.055, -0.045, -0.172);
    opal.scale.set(1.1, 0.8, 0.45);
    node.add(opal);
    return { node, handNodes: [], animate: ({ time }) => (fire.emissiveIntensity = 0.16 + 0.1 * Math.sin(time * 1.8)) };
  },
  garland: (kit, c) => {
    const node = new THREE.Group();
    const green = kit.mat(c.main, { flatShading: false, roughness: 0.8, side: THREE.DoubleSide });
    const stems: THREE.BufferGeometry[] = [0, 2.1, 4.2].map((phase) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 30 }, (_, i) => {
      const a = (i / 30) * Math.PI * 2;
      const r = 0.158 + 0.007 * Math.cos(a * 9 + phase);
      return new THREE.Vector3(Math.sin(a) * r, 0.018 + 0.007 * Math.sin(a * 9 + phase), Math.cos(a) * r);
    }), true), 90, 0.0032, 5, true));
    const out = new THREE.Matrix4();
    for (let i = 0; i < 34; i++) {
      const a = i * 2.399;
      const leaf = new THREE.PlaneGeometry(0.022, 0.05, 2, 4).translate(0, 0.025, 0);
      bend(leaf, (v) => {
        v.x *= Math.sin(Math.min(1, v.y / 0.05 + 0.08) * Math.PI) ** 0.7;
        v.z += 0.012 * (v.y / 0.05) ** 2 + Math.abs(v.x) * 0.35;
      });
      stems.push(leaf.rotateZ(Math.sin(i * 1.7) * 1.2).rotateX(0.35 + 0.35 * Math.sin(i * 2.9)).applyMatrix4(out.makeRotationY(a).setPosition(Math.sin(a) * 0.165, 0.016, Math.cos(a) * 0.165)));
    }
    node.add(kit.mesh(join(kit, stems), green));
    // Flowers of three sizes, every petal cupped, the biggest over the brow.
    const petals: THREE.BufferGeometry[] = [];
    const hearts: THREE.BufferGeometry[] = [];
    const kinds = [new THREE.Color(c.accent), new THREE.Color(0xfff6ea), new THREE.Color(0xf2c14e), new THREE.Color(0xb487d9)];
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * Math.PI * 2;
      const size = 0.024 + 0.014 * Math.max(0, Math.cos(a)) + 0.005 * ((i * 0.618) % 1);
      const hue = kinds[(i * 7) % 4]!;
      const place = out.makeRotationY(a).multiply(new THREE.Matrix4().makeRotationX(-0.35)).setPosition(Math.sin(a) * 0.172, 0.022 + 0.008 * Math.sin(i * 2.3), Math.cos(a) * 0.172).clone();
      for (const [count, scale, tilt] of [[6, 1, 0.25], [5, 0.66, 0.75]] as const) {
        for (let k = 0; k < count; k++) {
          const petal = new THREE.SphereGeometry(1, 7, 5, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(size * 0.42 * scale, size * 0.16, size * 0.62 * scale).rotateX(Math.PI / 2).translate(0, size * 0.6 * scale, 0).rotateX(tilt).rotateZ(((k + scale) / count) * Math.PI * 2);
          const shades = hue.clone().multiplyScalar(0.8 + 0.2 * scale);
          petal.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: petal.getAttribute('position').count }, () => shades.toArray()).flat(), 3));
          petals.push(petal.applyMatrix4(place));
        }
      }
      hearts.push(new THREE.SphereGeometry(size * 0.24, 8, 6).translate(0, 0, size * 0.22).applyMatrix4(place));
    }
    node.add(kit.mesh(join(kit, petals), kit.mat(0xffffff, { flatShading: false, roughness: 0.75, vertexColors: true, side: THREE.DoubleSide })), kit.mesh(join(kit, hearts), kit.mat(0xe0a21c, { flatShading: false, roughness: 0.9 })));
    return { node, handNodes: [] };
  },
  butterflies: (kit, c) => flock(kit, [c.main, c.accent, 0xf2f2f2, 0xb45be0], 9, wing(kit, [[0, 0.004], [0.02, 0.05], [0.062, 0.062], [0.07, 0.03], [0.045, 0.002], [0.056, -0.022], [0.038, -0.05], [0.012, -0.03], [0, -0.008]], 0.62), { flap: 11, reach: 0.55, high: 0.35, size: 1, drift: 0.5 }),
  bats: (kit, c) => flock(kit, [c.main, c.accent], 8, wing(kit, [[0, 0.012], [0.03, 0.03], [0.05, 0.045], [0.09, 0.034], [0.128, 0.002], [0.1, -0.004], [0.088, -0.026], [0.066, -0.01], [0.05, -0.034], [0.03, -0.014], [0, -0.022]], 1), { flap: 15, reach: 0.62, high: 0.62, size: 1.15, drift: 1.1 }),
  guitar: (kit, c) => {
    const node = new THREE.Group();
    const body = new THREE.Group();
    body.position.set(0.02, 0.02, -0.12);
    body.rotation.set(0.08, Math.PI, 0.6);
    node.add(body);
    const slab = new THREE.Shape();
    slab.moveTo(0.028, 0.075);
    slab.bezierCurveTo(0.03, 0.12, 0.052, 0.16, 0.088, 0.15);
    slab.bezierCurveTo(0.1, 0.12, 0.075, 0.07, 0.092, 0.03);
    slab.bezierCurveTo(0.105, -0.01, 0.14, -0.05, 0.12, -0.12);
    slab.bezierCurveTo(0.1, -0.185, -0.1, -0.185, -0.12, -0.12);
    slab.bezierCurveTo(-0.14, -0.05, -0.105, 0, -0.092, 0.04);
    slab.bezierCurveTo(-0.08, 0.09, -0.12, 0.14, -0.105, 0.175);
    slab.bezierCurveTo(-0.07, 0.185, -0.035, 0.13, -0.028, 0.075);
    slab.closePath();
    const wood = kit.geo(new THREE.ExtrudeGeometry(slab, { depth: 0.026, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.007, bevelSegments: 4, curveSegments: 14 }));
    body.add(kit.mesh(wood, kit.mat(c.main, { flatShading: false, roughness: 0.14, metalness: 0.1 }), 0, 0, -0.013));
    const guard = new THREE.Shape();
    guard.moveTo(-0.028, 0.07);
    guard.bezierCurveTo(-0.07, 0.09, -0.085, 0.03, -0.07, -0.01);
    guard.bezierCurveTo(-0.08, -0.08, -0.03, -0.1, 0.06, -0.12);
    guard.bezierCurveTo(0.1, -0.09, 0.08, -0.03, 0.062, 0.02);
    guard.bezierCurveTo(0.06, 0.05, 0.04, 0.07, 0.028, 0.07);
    guard.closePath();
    const cream: THREE.BufferGeometry[] = [new THREE.ExtrudeGeometry(guard, { depth: 0.003, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, 0.02)];
    for (const y of [0.045, 0.0, -0.05]) cream.push(new THREE.BoxGeometry(0.064, 0.014, 0.008).translate(0, y, 0.026));
    body.add(kit.mesh(join(kit, cream), kit.mat(c.accent, { flatShading: false, roughness: 0.4 })));
    const maple = kit.mat(0xb98a4e, { flatShading: false, roughness: 0.35 });
    const head = new THREE.Shape([[-0.02, 0], [0.02, 0], [0.026, 0.03], [0.036, 0.1], [0.01, 0.118], [-0.022, 0.09], [-0.026, 0.04]].map(([x, y]) => new THREE.Vector2(x, y)));
    body.add(kit.mesh(join(kit, [new THREE.BoxGeometry(0.042, 0.4, 0.018).translate(0, 0.26, 0.018), new THREE.ExtrudeGeometry(head, { depth: 0.014, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.002, bevelSegments: 2 }).translate(0, 0.46, 0.006)]), maple));
    body.add(kit.mesh(kit.geo(new THREE.BoxGeometry(0.04, 0.39, 0.004).translate(0, 0.262, 0.0285)), kit.mat(0x2c1a12, { roughness: 0.5 })));
    const metal: THREE.BufferGeometry[] = [new THREE.BoxGeometry(0.07, 0.026, 0.012).translate(0, -0.092, 0.027)];
    for (let i = 0; i < 6; i++) {
      metal.push(new THREE.BoxGeometry(0.0011, 0.57, 0.0011).translate(-0.0145 + i * 0.0058, 0.193, 0.035));
      metal.push(new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 8).rotateZ(Math.PI / 2).translate(-0.036, 0.478 + i * 0.0125, 0.013));
    }
    for (let i = 0; i < 18; i++) metal.push(new THREE.BoxGeometry(0.04, 0.0016, 0.0022).translate(0, 0.45 - 0.42 * (1 - 0.944 ** i) * 1.0, 0.0312));
    for (const [x, y] of [[0.075, -0.075], [0.09, -0.105], [0.072, -0.125]] as const) metal.push(new THREE.CylinderGeometry(0.009, 0.0105, 0.012, 12).rotateX(Math.PI / 2).translate(x, y, 0.028));
    body.add(kit.mesh(join(kit, metal), kit.mat(0xc9cdd2, { flatShading: false, roughness: 0.22, metalness: 0.95 })));
    return { node, handNodes: [] };
  },
  notes: (kit, c) => {
    const node = new THREE.Group();
    const [COUNT, LIFE] = [16, 2];
    const history = new TrailHistory(COUNT, 0.42, LIFE);
    const head = (x: number, y: number): THREE.BufferGeometry => new THREE.SphereGeometry(0.034, 12, 8).scale(1.25, 0.85, 0.5).rotateZ(0.4).translate(x, y, 0);
    const stem = (x: number): THREE.BufferGeometry => new THREE.BoxGeometry(0.01, 0.15, 0.012).translate(x + 0.036, 0.075, 0);
    const pair = join(kit, [head(-0.05, 0), head(0.05, 0.012), stem(-0.05), stem(0.05), new THREE.BoxGeometry(0.11, 0.026, 0.013).rotateZ(0.08).translate(0.036, 0.15, 0)]);
    const flag = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0.036, 0.15, 0), new THREE.Vector3(0.085, 0.11, 0), new THREE.Vector3(0.07, 0.06, 0)), 10, 0.008, 5);
    const single = join(kit, [head(0, 0), stem(0), flag]);
    const paint = kit.mat(0xffffff, { flatShading: false, roughness: 0.3, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0.12 });
    const hues = [new THREE.Color(c.main), new THREE.Color(c.accent), new THREE.Color(0xffd23f)];
    const kinds = [pair, single].map((g, kind) => {
      const mesh = new THREE.InstancedMesh(g, paint, COUNT);
      mesh.frustumCulled = false;
      for (let i = 0; i < COUNT; i++) mesh.setColorAt(i, hues[(i + kind) % 3]!);
      node.add(mesh);
      return mesh;
    });
    const [place, turn, spin, at, one, local] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Euler(), new THREE.Matrix4(), new THREE.Vector3(), new THREE.Vector3()];
    return {
      node,
      handNodes: [],
      animate: ({ origin, dt, speed }) => {
        history.step(origin, dt, speed > 1.2);
        node.updateWorldMatrix(true, false);
        const used = [0, 0];
        for (const point of history.points) {
          const life = point.age / LIFE;
          // A place of its own for each note, so it keeps its kind, its bob and its turn.
          const s = point.position.x * 23.1 + point.position.z * 41.7;
          const kind = Math.floor(Math.abs(s)) % 2;
          toLocal(node, point.position, local);
          place.set(local.x + Math.sin(s) * 0.16, local.y + 0.28 + 0.45 * life + 0.05 * Math.sin(s + life * 14), local.z);
          turn.setFromEuler(spin.set(0, s + life * 2.4, Math.sin(s + life * 9) * 0.25));
          kinds[kind]!.setMatrixAt(used[kind]!++, at.compose(place, turn, one.setScalar(1.15 * Math.min(1, life * 10, (1 - life) * 4))));
        }
        kinds.forEach((mesh, i) => {
          mesh.count = used[i]!;
          mesh.instanceMatrix.needsUpdate = true;
        });
      },
    };
  },
  pumpkin: (kit, c) => {
    const node = new THREE.Group();
    const [R, UP] = [0.17, 0.085];
    const rib = (a: number): number => 1 - 0.09 * Math.abs(Math.cos(a * 5)) ** 5;
    const flesh = new THREE.SphereGeometry(R, 60, 22, 0, Math.PI * 2, 0, Math.PI * 0.72);
    bend(flesh, (v) => {
      const a = Math.atan2(v.x, v.z);
      const top = Math.max(0, v.y / R);
      v.multiplyScalar(rib(a));
      v.y = v.y * 0.82 - 0.05 * top ** 6 + UP;
    });
    node.add(kit.mesh(kit.geo(flesh), kit.mat(c.main, { flatShading: false, roughness: 0.5, side: THREE.DoubleSide })));
    // The face: cut through to the candle.
    const lit = kit.mat(0x2a1000, { flatShading: false, emissive: new THREE.Color(c.accent), emissiveIntensity: 2 });
    const cuts = [
      [[-0.09, 0.03], [-0.03, 0.03], [-0.052, 0.075]],
      [[0.03, 0.03], [0.09, 0.03], [0.052, 0.075]],
      [[-0.014, 0.008], [0.014, 0.008], [0, 0.03]],
      [[-0.1, 0.002], [-0.066, -0.02], [-0.05, -0.008], [-0.036, -0.03], [0.036, -0.03], [0.05, -0.008], [0.066, -0.02], [0.1, 0.002], [0.058, -0.052], [0.022, -0.06], [0.014, -0.046], [-0.014, -0.046], [-0.022, -0.06], [-0.058, -0.052]],
    ].map((points) => {
      // Small triangles, so that it lies on the round of the pumpkin and is not a chord through it.
      const g = new TessellateModifier(0.012, 5).modify(new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y! * 1.15)))));
      bend(g, (v) => {
        const a = Math.asin(Math.max(-1, Math.min(1, v.x / R)));
        const up = v.y / (0.82 * rib(a));
        const r = Math.sqrt(Math.max(0, R * R - up * up)) * rib(a) + 0.004;
        v.set(Math.sin(a) * r, v.y + UP, Math.cos(a) * r);
      });
      return g;
    });
    node.add(kit.mesh(join(kit, cuts), lit));
    const stalk = new THREE.CylinderGeometry(0.013, 0.028, 0.075, 7, 5);
    bend(stalk, (v) => {
      v.x += 0.35 * (v.y + 0.037) ** 2 * 10;
      v.y += UP + 0.12;
    });
    node.add(kit.mesh(kit.geo(stalk), kit.mat(0x56652c, { roughness: 0.95 })));
    return { node, handNodes: [], animate: ({ time }) => (lit.emissiveIntensity = 1.7 + 0.35 * Math.sin(time * 9) + 0.25 * Math.sin(time * 23.7)) };
  },
  beanie: (kit, c) => {
    const node = new THREE.Group();
    // Knitted: ribs up and down, and rows across them, with two bands of the other wool.
    const [U, V] = [120, 26];
    const position: number[] = [];
    const colour: number[] = [];
    const index: number[] = [];
    const [wool, pale] = [new THREE.Color(c.main), new THREE.Color(c.accent)];
    for (let i = 0; i <= U; i++) {
      const a = (i / U) * Math.PI * 2;
      for (let k = 0; k <= V; k++) {
        const t = k / V;
        const cuff = t < 0.24;
        const up = cuff ? t * 0.21 - 0.02 : (t - 0.24) / 0.76;
        const y = cuff ? up : 0.022 + 0.165 * Math.sin(up * Math.PI * 0.5);
        const r = cuff ? 0.172 : 0.164 * Math.cos(up * Math.PI * 0.5) ** 0.62;
        const knit = 1 + (cuff ? 0.022 : 0.016) * Math.cos(a * 30) + 0.008 * Math.cos(t * V * Math.PI);
        position.push(Math.sin(a) * r * knit, y, Math.cos(a) * r * knit);
        const band = !cuff && [10, 11, 16, 17].includes(k);
        colour.push(...(cuff || band ? pale : wool).clone().multiplyScalar(0.84 + 0.16 * Math.cos(a * 30)).toArray());
        if (i < U && k < V) {
          const at = i * (V + 1) + k;
          index.push(at, at + V + 1, at + 1, at + 1, at + V + 1, at + V + 2);
        }
      }
    }
    const cap = kit.geo(new THREE.BufferGeometry());
    cap.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    cap.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
    cap.setIndex(index);
    cap.computeVertexNormals();
    node.add(kit.mesh(cap, kit.mat(0xffffff, { flatShading: false, roughness: 1, vertexColors: true, side: THREE.DoubleSide })));
    const strands: THREE.BufferGeometry[] = [new THREE.IcosahedronGeometry(0.036, 1)];
    for (let i = 0; i < 130; i++) {
      const y = 1 - ((i + 0.5) / 130) * 2;
      const a = i * 2.39996;
      const out = new THREE.Vector3(Math.sin(a) * Math.sqrt(1 - y * y), y, Math.cos(a) * Math.sqrt(1 - y * y));
      strands.push(new THREE.ConeGeometry(0.0075, 0.03, 4).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), out)).translate(out.x * 0.045, out.y * 0.045, out.z * 0.045));
    }
    const bobble = kit.mesh(join(kit, strands), kit.mat(c.accent, { roughness: 1 }), 0, 0.21, 0);
    node.add(bobble);
    return { node, handNodes: [], animate: ({ time, speed }) => bobble.rotation.set(Math.sin(time * 8) * Math.min(0.3, speed * 0.04), 0, Math.cos(time * 6.3) * Math.min(0.2, speed * 0.03)) };
  },
  propeller: (kit, c) => {
    const node = new THREE.Group();
    const knit = kit.mat(c.main);
    node.add(kit.mesh(kit.geo(new THREE.SphereGeometry(0.165, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2)), knit, 0, -0.01, 0));
    node.add(kit.mesh(kit.geo(new THREE.TorusGeometry(0.163, 0.022, 5, 18)), kit.mat(shade(c.main, -0.2)), 0, -0.005, 0));
    node.children[1]?.rotation.set(Math.PI / 2, 0, 0);
    const brass = kit.mat(c.accent, { roughness: 0.35, metalness: 0.5 });
    node.add(kit.mesh(kit.geo(new THREE.CylinderGeometry(0.012, 0.012, 0.08, 6)), brass, 0, 0.19, 0));
    const rotor = new THREE.Group();
    rotor.position.set(0, 0.235, 0);
    const blade = kit.geo(new THREE.BoxGeometry(0.2, 0.006, 0.045));
    for (const side of [-1, 1]) {
      const b = kit.mesh(blade, brass, side * 0.1, 0, 0);
      b.rotation.x = side * 0.25;
      rotor.add(b);
    }
    rotor.add(kit.mesh(kit.geo(new THREE.SphereGeometry(0.02, 6, 4)), brass));
    node.add(rotor);
    return {
      node,
      handNodes: [],
      animate: ({ dt, speed, grounded }) => {
        rotor.rotation.y += dt * (grounded ? 2 + speed * 1.5 : 22);
      },
    };
  },

  // Round swim goggles with a strap round the back of the head.
  goggles: (kit, c) => {
    const node = new THREE.Group();
    const rubber = kit.mat(c.accent, { roughness: 0.8 });
    const glass = kit.mat(c.main, { roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.8 });
    const cup = kit.geo(new THREE.CylinderGeometry(0.058, 0.064, 0.045, 14, 1, true));
    const lens = kit.geo(new THREE.CircleGeometry(0.056, 14));
    const shell = kit.mat(c.accent, { roughness: 0.8, side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const housing = kit.mesh(cup, shell, side * 0.075, 0.045, 0.035);
      housing.rotation.x = Math.PI / 2;
      node.add(housing, kit.mesh(lens, glass, side * 0.075, 0.045, 0.058));
    }
    const strap = kit.mesh(kit.geo(new THREE.TorusGeometry(0.2, 0.012, 4, 22, Math.PI)), rubber, 0, 0.045, -0.12);
    strap.rotation.x = Math.PI / 2;
    strap.rotation.z = Math.PI;
    node.add(strap);
    return { node, handNodes: [] };
  },

  // A wooden boomerang slung across the back, painted with two bands.
  boomerang: (kit, c) => {
    const node = new THREE.Group();
    const wood = kit.mat(c.main, { roughness: 0.55 });
    const paint = kit.mat(c.accent);
    const arm = kit.geo(new THREE.BoxGeometry(0.3, 0.07, 0.025));
    const band = kit.geo(new THREE.BoxGeometry(0.03, 0.075, 0.03));
    const tip = kit.geo(new THREE.CylinderGeometry(0.035, 0.035, 0.025, 10));
    for (const side of [-1, 1]) {
      const limb = new THREE.Group();
      limb.position.set(side * 0.1, 0.06, -0.04);
      limb.rotation.z = side * -0.55;
      limb.add(kit.mesh(arm, wood));
      limb.add(kit.mesh(band, paint, side * 0.06, 0, 0), kit.mesh(band, paint, side * 0.1, 0, 0));
      const end = kit.mesh(tip, wood, side * 0.15, 0, 0);
      end.rotation.x = Math.PI / 2;
      limb.add(end);
      node.add(limb);
    }
    node.add(kit.mesh(kit.geo(new THREE.SphereGeometry(0.045, 8, 6)), wood, 0, -0.02, -0.04));
    return { node, handNodes: [] };
  },

  // A dive mask over the eyes, with the snorkel tube rising beside the head.
  snorkel: (kit, c) => {
    const node = new THREE.Group();
    const skirt = kit.mat(c.main, { roughness: 0.6 });
    const frame = kit.mesh(kit.geo(new THREE.CylinderGeometry(0.13, 0.13, 0.05, 18)), skirt, 0, 0.04, 0.03);
    frame.rotation.x = Math.PI / 2;
    frame.scale.set(1, 1, 0.62);
    node.add(frame);
    const visor = kit.mesh(
      kit.geo(new THREE.CircleGeometry(0.115, 18)),
      kit.mat(0x9bd9f5, { roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.7 }),
      0,
      0.04,
      0.057,
    );
    visor.scale.set(1, 0.62, 1);
    node.add(visor);
    const tube = kit.mat(c.accent, { roughness: 0.4 });
    node.add(kit.mesh(kit.geo(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 8)), tube, 0.16, 0.14, -0.02));
    const bend = kit.mesh(kit.geo(new THREE.TorusGeometry(0.05, 0.018, 6, 10, Math.PI / 2)), tube, 0.11, -0.03, -0.02);
    bend.rotation.z = Math.PI;
    node.add(bend, kit.mesh(kit.geo(new THREE.BoxGeometry(0.05, 0.03, 0.04)), tube, 0.05, -0.08, 0.02));
    return { node, handNodes: [] };
  },

  // A ribbon tied in a bow round the tail, loops either side so it reads from any angle.
  bow: (kit, c) => {
    const node = new THREE.Group();
    const ribbon = kit.mat(c.main, { side: THREE.DoubleSide, roughness: 0.45 });
    node.add(kit.mesh(kit.geo(new THREE.CylinderGeometry(0.128, 0.132, 0.06, 14, 1, true)), ribbon, 0, 0.3, 0));
    node.add(kit.mesh(kit.geo(new THREE.SphereGeometry(0.045, 8, 6)), kit.mat(c.accent), 0.14, 0.3, 0));
    const loop = kit.geo(new THREE.TorusGeometry(0.06, 0.016, 5, 12));
    const end = kit.geo(new THREE.BoxGeometry(0.035, 0.13, 0.008));
    for (const side of [-1, 1]) {
      const l = kit.mesh(loop, ribbon, 0.16, 0.3, side * 0.065);
      l.rotation.y = Math.PI / 2;
      l.scale.set(1, 0.7, 1);
      const e = kit.mesh(end, ribbon, 0.16, 0.37, side * 0.03);
      e.rotation.x = side * 0.3;
      node.add(l, e);
    }
    return { node, handNodes: [] };
  },

  // A crown of hibiscus flowers: petals round a gold heart, set in a ring on the head.
  flowers: (kit, c) => {
    const node = new THREE.Group();
    const petal = kit.geo(new THREE.SphereGeometry(0.5, 7, 4));
    const petals = [kit.mat(c.main, { roughness: 0.5 }), kit.mat(shade(c.main, 0.15), { roughness: 0.5 })];
    const heart = kit.geo(new THREE.SphereGeometry(0.018, 6, 4));
    const pollen = kit.mat(c.accent, { emissive: c.accent, emissiveIntensity: 0.25 });
    const leaf = kit.geo(new THREE.ShapeGeometry(leafShape(0.08, 0.03)));
    const green = kit.mat(0x16a34a, { side: THREE.DoubleSide });
    const count = 6;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const flower = new THREE.Group();
      flower.position.set(Math.sin(a) * 0.15, 0.03, Math.cos(a) * 0.15);
      flower.rotation.set(-0.5, a, 0);
      for (let k = 0; k < 5; k++) {
        const p = kit.mesh(petal, petals[k % 2] as THREE.Material);
        const pa = (k / 5) * Math.PI * 2;
        // Sized for play distance, not for the probe camera: at 5 cm a petal was a speck from six metres.
        p.position.set(Math.sin(pa) * 0.038, Math.cos(pa) * 0.038, 0);
        p.scale.set(0.064, 0.064, 0.014);
        flower.add(p);
      }
      flower.add(kit.mesh(heart, pollen, 0, 0, 0.01));
      const l = kit.mesh(leaf, green, 0, -0.03, -0.005);
      l.rotation.z = Math.PI + (i % 2 ? 0.5 : -0.5);
      flower.add(l);
      node.add(flower);
    }
    return { node, handNodes: [] };
  },
};

/** The recipe a slot falls back to for a shape this client has never heard of (a CDN item). */
const SLOT_FALLBACK: Record<string, string> = {
  hat: 'brim',
  mask: 'band',
  glasses: 'round',
  backpack: 'vine',
  tail: 'stripe',
  hands: 'gloves',
  effect: 'sparkle',
  trail: 'dust',
};

/** Whether `shape` has a recipe of its own, rather than borrowing its slot's fallback. */
export function hasRecipe(shape: string): boolean {
  return Object.prototype.hasOwnProperty.call(RECIPES, shape);
}

/**
 * Build one cosmetic for an avatar with `hands` hands. `null` for slots with nothing to draw
 * (emotes) and for a slot this client does not know.
 */
export function buildCosmetic(def: CosmeticDef, hands = 2): CosmeticBuild | null {
  const recipe = hasRecipe(def.visual.shape)
    ? RECIPES[def.visual.shape]
    : SLOT_FALLBACK[def.slot] !== undefined
      ? RECIPES[SLOT_FALLBACK[def.slot] as string]
      : undefined;
  if (!recipe) return null;
  const kit = new Kit();
  const colors: Colors = { main: def.visual.color, accent: def.visual.accent ?? shade(def.visual.color, -0.25) };
  const built = recipe(kit, colors, hands);
  const scale = def.visual.scale;
  if (scale !== undefined && Number.isFinite(scale) && scale > 0) {
    // The catalog's own size multiplier, clamped: a cosmetic is cosmetic, and a hat the size of
    // a car is a wall to hide behind.
    const s = THREE.MathUtils.clamp(scale, 0.5, 1.6);
    built.node.scale.multiplyScalar(s);
    for (const h of built.handNodes) h.scale.multiplyScalar(s);
  }
  return { ...built, geometries: kit.geometries, materials: kit.materials };
}

/** Detach a build from wherever it hangs and free everything it made. */
export function disposeCosmetic(build: CosmeticBuild): void {
  build.node.removeFromParent();
  for (const h of build.handNodes) h.removeFromParent();
  for (const g of build.geometries) g.dispose();
  for (const m of build.materials) m.dispose();
}
