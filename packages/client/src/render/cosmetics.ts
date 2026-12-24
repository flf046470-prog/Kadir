import type { CosmeticDef } from '@kc/core';
import * as THREE from 'three';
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
    const ROUND = POINTS * 12;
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
      rims.push(new THREE.TorusGeometry(RADIUS + y * 0.16 + 0.002, tube, 7, 56).rotateX(Math.PI / 2).translate(0, y, 0));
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
      rims.push(place(new THREE.TorusGeometry(size * 1.06, 0.0026, 6, 16).rotateX(Math.PI / 2).scale(1, 1, tall ? 1.25 : 1), a, 0.031, at));
      const top = 0.004 + height(a);
      beads.push(new THREE.SphereGeometry(tall ? 0.0105 : 0.0078, 12, 9).translate(Math.sin(a) * (RADIUS + top * 0.16 + top * top * 0.5 - 0.002), top + 0.004, Math.cos(a) * (RADIUS + top * 0.16 + top * top * 0.5 - 0.002)));
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const b = a + (dx * size * 0.78) / at;
        rims.push(new THREE.SphereGeometry(0.0026, 6, 4).translate(Math.sin(b) * (at + 0.0035), 0.031 + dy * size * 0.86, Math.cos(b) * (at + 0.0035)));
      }
      for (let k = 1; k < 6; k++) {
        const b = a + ((k / 6) * Math.PI * 2) / POINTS;
        if (Math.abs(k - 3) < 2) beads.push(new THREE.SphereGeometry(0.0034, 7, 5).translate(Math.sin(b) * (RADIUS + 0.0075), 0.031, Math.cos(b) * (RADIUS + 0.0075)));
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
    const velvet = kit.mesh(kit.geo(new THREE.SphereGeometry(RADIUS - 0.004, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2)), kit.mat(0x4a0d16, { roughness: 1, flatShading: false }), 0, 0.004, 0);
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

  // --- Season 1: earned cosmetics, each its own object (cosmetics.test.ts holds that) ---

  // A beanie with a two-blade propeller that idles on the ground and spins up in the air.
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
