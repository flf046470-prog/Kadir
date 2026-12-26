import type { CosmeticDef } from '@kc/core';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hammerGeometry, hammerWord } from './hammer.js';
import { GLOVES } from './wearGloves.js';
import { PACKS } from './wearPacks.js';
import { EFFECTS, toLocal, TrailHistory } from './wearEffects.js';
import { TAILS } from './wearTails.js';
import { plainForm, type BodyForm } from './wearForm.js';
import { HATS } from './wearHats.js';
import { FACES } from './wearFaces.js';
import { Kit, shade, type Colors, type Fitted } from './wearKit.js';

export { shade, TrailHistory };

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
  /** How much of the coat's hair is left standing at a place on the body: none under a hat. */
  hair?: (p: THREE.Vector3) => number;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
}

type Recipe = (kit: Kit, colors: Colors, hands: number, form: BodyForm) => Pick<CosmeticBuild, 'node' | 'handNodes' | 'animate'>;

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

// ---------------------------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------------------------

const RECIPES: Record<string, Recipe> = {
  ...GLOVES,
  ...EFFECTS,
  // --- Out of a crate (`content/crates.ts`) ---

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

  // The founder's: in the right hand, and the left has nothing on it.
  hammer: (kit, c, hands) => {
    const { steel, gold, haft, faces } = hammerGeometry();
    const face = kit.mat(0xffffff, { map: hammerWord(), transparent: true, alphaTest: 0.35, roughness: 0.35, metalness: 0.5, emissive: c.main, emissiveIntensity: 0.12 });
    const held = new THREE.Group().add(
      kit.mesh(kit.geo(steel), kit.mat(0x4a4f5c, { flatShading: false, roughness: 0.36, metalness: 0.85 })),
      kit.mesh(kit.geo(gold), kit.mat(c.main, { flatShading: false, roughness: 0.26, metalness: 0.95 })),
      kit.mesh(kit.geo(haft), kit.mat(0x4a2c18, { flatShading: false, roughness: 0.75 })),
      kit.mesh(kit.geo(faces), face),
    );
    return { node: new THREE.Group(), handNodes: Array.from({ length: hands }, (_, i) => (i === 1 ? held : new THREE.Group())) };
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

  // --- Passes ---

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

  // --- Season 1: earned cosmetics, each its own object (cosmetics.test.ts holds that) ---

  butterflies: (kit, c) => flock(kit, [c.main, c.accent, 0xf2f2f2, 0xb45be0], 9, wing(kit, [[0, 0.004], [0.02, 0.05], [0.062, 0.062], [0.07, 0.03], [0.045, 0.002], [0.056, -0.022], [0.038, -0.05], [0.012, -0.03], [0, -0.008]], 0.62), { flap: 11, reach: 0.55, high: 0.35, size: 1, drift: 0.5 }),
  bats: (kit, c) => flock(kit, [c.main, c.accent], 8, wing(kit, [[0, 0.012], [0.03, 0.03], [0.05, 0.045], [0.09, 0.034], [0.128, 0.002], [0.1, -0.004], [0.088, -0.026], [0.066, -0.01], [0.05, -0.034], [0.03, -0.014], [0, -0.022]], 1), { flap: 15, reach: 0.62, high: 0.62, size: 1.15, drift: 1.1 }),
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

/** Things cut to the head they are worn on (`wearHats.ts`, `wearFaces.ts`). */
const FITTED: Record<string, Fitted> = { ...HATS, ...FACES, ...PACKS, ...TAILS };
const has = (shapes: object, shape: string): boolean => Object.prototype.hasOwnProperty.call(shapes, shape);

/** Whether `shape` has a recipe of its own, rather than borrowing its slot's fallback. */
export function hasRecipe(shape: string): boolean {
  return has(RECIPES, shape) || has(FITTED, shape);
}

/** Which of the body's sockets each slot hangs on. */
export function socketForSlot(slot: string): string {
  if (slot === 'hat') return 'head';
  if (slot === 'mask' || slot === 'glasses') return 'face';
  return slot === 'tail' ? 'tail' : 'back';
}

/**
 * Build one cosmetic for an avatar with `hands` hands and the body `form`. `null` for slots with
 * nothing to draw (emotes) and for a slot this client does not know.
 */
export function buildCosmetic(def: CosmeticDef, hands = 2, form: BodyForm = plainForm(), skeleton?: THREE.Skeleton): CosmeticBuild | null {
  const shape = hasRecipe(def.visual.shape) ? def.visual.shape : SLOT_FALLBACK[def.slot];
  if (shape === undefined) return null;
  const kit = new Kit(skeleton);
  const colors: Colors = { main: def.visual.color, accent: def.visual.accent ?? shade(def.visual.color, -0.25) };
  const owned = { geometries: kit.geometries, materials: kit.materials };
  if (has(FITTED, shape)) {
    const { parts, ...rest } = FITTED[shape]!(kit, colors, form);
    // Made in the body's own metres, and hung on a socket somewhere on it.
    const body = new THREE.Group();
    const socket = form.sockets.get(socketForSlot(def.slot));
    if (socket) body.applyMatrix4(socket.clone().invert());
    body.add(...parts);
    return { node: new THREE.Group().add(body), handNodes: [], ...rest, ...owned };
  }
  const built = RECIPES[shape]!(kit, colors, hands, form);
  const scale = def.visual.scale;
  if (scale !== undefined && Number.isFinite(scale) && scale > 0) {
    // The catalog's own size multiplier, clamped: a cosmetic is cosmetic, and a hat the size of
    // a car is a wall to hide behind.
    const s = THREE.MathUtils.clamp(scale, 0.5, 1.6);
    built.node.scale.multiplyScalar(s);
    for (const h of built.handNodes) h.scale.multiplyScalar(s);
  }
  return { ...built, ...owned };
}

/** Detach a build from wherever it hangs and free everything it made. */
export function disposeCosmetic(build: CosmeticBuild): void {
  build.node.removeFromParent();
  for (const h of build.handNodes) h.removeFromParent();
  for (const g of build.geometries) g.dispose();
  for (const m of build.materials) m.dispose();
}
