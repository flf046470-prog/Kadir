import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { SHELLS, coatOf, wearCoat } from './coat.js';
import { hideAt, type Face } from './hides.js';
import { refine, type Surface } from './refine.js';

/**
 * Finish a sculpted animal: paint that blends, a coat, and eyes.
 *
 * The generator paints whole triangles (`characters._paint_source`), one material a colour, so every
 * edge between two colours was a saw blade five centimetres deep and every eye was a flat black
 * polygon. The parts are welded into one surface here (`refine.ts`), coloured a point at a time from
 * the real animal (`hides.ts`) and given its hair, and a pair of eye patches becomes a pair of eyes:
 * wet, round, lidded, set into the head.
 */

/** Irises worth seeing; everything else has the near-black eye most animals show at a distance. */
const IRIS: Readonly<Record<string, number>> = {
  wolf: 0x9a6a22,
  fox: 0x8a5418,
  tiger: 0x9c7c2c,
  lion: 0x8c6122,
  raptor: 0xa8801c,
  dragon: 0xb06a12,
  frog: 0x8f7428,
  penguin: 0x5a2c18,
  raccoon: 0x2a170b,
};
/**
 * Stripes, in metres from one to the next. The generator's were one jagged triangle wide, which
 * blending rubbed out; these are drawn by the coat, and the accent paint under them is the body's.
 */
const STRIPES: Readonly<Record<string, number>> = { tiger: 0.15, raptor: 0.19 };
const STRIPE_COLOUR = 0x14100c;
const DARK_IRIS = 0x1c0f07;

/**
 * Eyes for the sculpts the generator painted none on: how far to the side, how high, and the ball's
 * radius, in the model's own metres. How far forward is read off the face. `ring` is a dark patch
 * round it, a panda's; `nose` paints one at that height, in place of a dark speck on its brow.
 */
const PLACED: Readonly<Record<string, { x: number; y: number; radius: number; ring?: number; nose?: number }>> = {
  bear: { x: 0.062, y: 1.305, radius: 0.024 },
  panda: { x: 0.07, y: 1.3, radius: 0.021, ring: 0.062, nose: 1.232 },
  raccoon: { x: 0.062, y: 1.4, radius: 0.022 },
  dragon: { x: 0.07, y: 1.4, radius: 0.018 },
  // The generator's two were on its cheeks; these are under its brow.
  tiger: { x: 0.073, y: 1.347, radius: 0.023 },
};

/**
 * Heads a sculpt has turned from the way its body faces: by how much, and how far its middle line
 * passes from the body's. Found by folding the head on itself until its halves met. A face is laid
 * out in this frame, or a tiger's nose is on its cheek.
 */
const TURNED: Readonly<Record<string, { yaw: number; off: number }>> = { tiger: { yaw: 0.42, off: -0.245 } };
const STRAIGHT = { yaw: 0, off: 0 };

/** A point (`w` 1) or a direction (`w` 0) as the head has it, and back. */
function intoHead(v: THREE.Vector3, { yaw, off }: typeof STRAIGHT, w: 0 | 1): THREE.Vector3 {
  const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
  return v.set(v.x * cos - v.z * sin - off * w, v.y, v.x * sin + v.z * cos);
}
function outOfHead(v: THREE.Vector3, { yaw, off }: typeof STRAIGHT, w: 0 | 1): THREE.Vector3 {
  const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
  const x = v.x + off * w;
  return v.set(x * cos + v.z * sin, v.y, v.z * cos - x * sin);
}

interface Triangle {
  part: number;
  corners: [number, number, number];
  area: number;
}

interface Eye {
  at: THREE.Vector3;
  out: THREE.Vector3;
  radius: number;
  /** The skin above it, which is what its lids are. */
  lid?: THREE.Color;
  ball?: THREE.BufferGeometry;
}

/** What is made once for an animal and shared by everybody who wears it. */
interface Dressed {
  geometry: THREE.BufferGeometry;
  /** The same surface again for its hair, and what draws it; null for an animal without any. */
  fur: { geometry: THREE.InstancedBufferGeometry; material: THREE.MeshStandardMaterial } | null;
  material: THREE.MeshStandardMaterial;
  eyes: Eye[];
}

export type DressDetail = 'full' | 'lite';

/**
 * Dress a model that has just been loaded, standing as it was exported.
 *
 * `full` rounds the sculpt off and stands hair on it. `lite` is what a headset and a weak machine
 * draw: the same colours, eyes and shading on the triangles the file has.
 */
export function dressModel(scene: THREE.Object3D, animalId: string, detail: DressDetail = 'lite'): THREE.Object3D[] {
  const parts: THREE.Mesh[] = [];
  scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && (mesh.material as THREE.Material as THREE.MeshStandardMaterial).isMeshStandardMaterial) parts.push(mesh);
  });
  const first = parts[0];
  if (!first) return [];
  // Clones share geometry and materials, so the paint is done for the first avatar and found by the
  // rest; the eyes hang on each avatar's own head.
  const key = `dressed-${detail}`;
  const shared = first.geometry.userData as Record<string, Dressed | undefined>;
  const { geometry, material, fur, eyes } = (shared[key] ??= paint(parts, animalId, detail));

  const head = scene.getObjectByName('head');
  if (!head) return [];
  // Where the head bone carries a point of the sculpt: through the skin's own bind, not the mesh's
  // node, which skinning ignores.
  const { skeleton, bindMatrix } = first as THREE.SkinnedMesh;
  const bone = skeleton?.bones.indexOf(head as THREE.Bone) ?? -1;
  if (bone < 0) return [];
  const toHead = skeleton.boneInverses[bone]!.clone().multiply(bindMatrix);
  // One mesh where there were four: the colours are on the vertices now.
  first.geometry = geometry;
  first.material = material;
  for (const part of parts.slice(1)) part.removeFromParent();
  if (fur) {
    // Everybody shares the attributes; how many layers are drawn is each one's own.
    const coat = new THREE.SkinnedMesh(layered(fur.geometry), fur.material);
    coat.name = 'fur';
    coat.receiveShadow = true;
    // Its bounds are the skin's; hair stands a few centimetres outside them.
    coat.frustumCulled = false;
    first.parent?.add(coat);
    coat.position.copy(first.position);
    coat.quaternion.copy(first.quaternion);
    coat.scale.copy(first.scale);
    coat.bind(skeleton, bindMatrix);
  }
  return eyes.map((eye) => {
    const ball = new THREE.Mesh((eye.ball ??= eyeGeometry(eye.lid ?? new THREE.Color(0x15100d))), eyeMaterial(IRIS[animalId] ?? DARK_IRIS));
    ball.name = 'eyeball';
    ball.position.copy(eye.at).applyMatrix4(toHead);
    // Upright on the animal, whichever way its head bone lies, or its lids close from the side.
    const forward = eye.out.clone().normalize();
    const right = UP.clone().cross(forward).normalize();
    ball.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, forward.clone().cross(right), forward).premultiply(new THREE.Matrix4().extractRotation(toHead)));
    ball.scale.setScalar(eye.radius);
    head.add(ball);
    return ball;
  });
}

/** The patches of paint are wider than the eyes they stand for. */
const LARGEST_EYE = 0.031;
const LID_BRIGHTEST = 0.09;
/** How much of a ball's radius is set into the head. */
const SINK = 0.5;
const UP = new THREE.Vector3(0, 1, 0);

function layered(from: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  for (const name of Object.keys(from.attributes)) g.setAttribute(name, from.getAttribute(name));
  g.setIndex(from.getIndex());
  g.instanceCount = SHELLS;
  return g;
}

/**
 * Layers of hair to draw at a distance: every one within reach of a hand, half to the far side of a
 * clearing, and none past where a hair is under a tenth of a pixel. `rich` is a machine at the top tier.
 */
export function furLayers(distance: number, rich: boolean): number {
  if (distance < 3.5 && rich) return SHELLS;
  return distance < (rich ? 10 : 6) ? SHELLS / 2 : 0;
}

function paint(parts: THREE.Mesh[], animalId: string, detail: DressDetail): Dressed {
  // One index a place, whichever part it is in: parts share no vertices across a colour boundary.
  const places = new Map<string, number>();
  const points: THREE.Vector3[] = [];
  const normals: THREE.Vector3[] = [];
  const placeOf = parts.map(({ geometry }) => {
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    return Array.from({ length: position.count }, (_, i) => {
      const at = new THREE.Vector3().fromBufferAttribute(position, i);
      const key = `${Math.round(at.x * 5000)},${Math.round(at.y * 5000)},${Math.round(at.z * 5000)}`;
      let place = places.get(key);
      if (place === undefined) {
        place = points.length;
        places.set(key, place);
        points.push(at);
        normals.push(new THREE.Vector3());
      }
      if (normal) normals[place]!.add(new THREE.Vector3().fromBufferAttribute(normal, i));
      return place;
    });
  });

  const triangles: Triangle[] = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  parts.forEach(({ geometry }, part) => {
    const index = geometry.getIndex();
    const count = index ? index.count : geometry.getAttribute('position').count;
    for (let i = 0; i < count; i += 3) {
      const corner = (k: number): number => placeOf[part]![index ? index.getX(i + k) : i + k]!;
      const corners: Triangle['corners'] = [corner(0), corner(1), corner(2)];
      ab.subVectors(points[corners[1]]!, points[corners[0]]!);
      ac.subVectors(points[corners[2]]!, points[corners[0]]!);
      triangles.push({ part, corners, area: ab.cross(ac).length() / 2 });
    }
  });

  const materials = parts.map((mesh) => mesh.material as THREE.MeshStandardMaterial);
  const kinds = materials.map((m) => m.name.split('_').at(-1) ?? 'body');
  const placed = PLACED[animalId];
  const turn = TURNED[animalId] ?? STRAIGHT;
  const [ahead, facing] = [points.map((p) => intoHead(p.clone(), turn, 1)), normals.map((n) => intoHead(n.clone(), turn, 0))];
  const patches = placed ? [placeEye(1, placed, ahead, facing), placeEye(-1, placed, ahead, facing)].map((e) => ({ ...e, at: outOfHead(e.at, turn, 1), out: outOfHead(e.out, turn, 0) })) : eyePatches(triangles.filter((t) => kinds[t.part] === 'eye'), points, normals);

  // How much of each paint meets at a place, which is where the sculpt says its belly and paws are.
  const PAINTS = ['belly', 'accent', 'eye'];
  const shares = points.map(() => new Float32Array(PAINTS.length));
  const total = new Float32Array(points.length);
  for (const { part, corners, area } of triangles) {
    const k = PAINTS.indexOf(kinds[part]!);
    for (const c of corners) {
      total[c] = total[c]! + area;
      if (k >= 0) shares[c]![k] = shares[c]![k]! + area;
    }
  }
  shares.forEach((s, i) => s.forEach((v, k) => (s[k] = v / (total[i] || 1))));

  // On the skin itself, wherever the patch's middle was: a mirrored eye on a head that is not quite a
  // mirror image floated beside it or sank out of sight.
  const face = new THREE.Triangle();
  const near = new THREE.Vector3();
  const eyes = patches.map(({ at, out, radius }) => {
    const skin = new THREE.Vector3();
    let best = Infinity;
    for (const { corners } of triangles) {
      face.set(points[corners[0]]!, points[corners[1]]!, points[corners[2]]!).closestPointToPoint(at, near);
      const d = near.distanceTo(at);
      if (d < best) {
        best = d;
        skin.copy(near);
      }
    }
    return { at: skin.addScaledVector(out, -radius * SINK), out, radius };
  });

  const { skeleton } = parts[0] as THREE.SkinnedMesh;
  const bones: Uint16Array[] = [];
  const weights: Float32Array[] = [];
  parts.forEach(({ geometry }, part) => {
    const index = geometry.getAttribute('skinIndex');
    const weight = geometry.getAttribute('skinWeight');
    placeOf[part]!.forEach((place, i) => {
      if (bones[place]) return;
      bones[place] = Uint16Array.from([0, 1, 2, 3], (k) => (index ? index.getComponent(i, k) : 0));
      weights[place] = Float32Array.from([0, 1, 2, 3], (k) => (weight ? weight.getComponent(i, k) : k === 0 ? 1 : 0));
    });
  });
  const surface = refine({ points, normals, triangles: triangles.filter((t) => t.area > 0).map((t) => t.corners), bones, weights, extra: shares }, detail === 'full' ? 1 : 0);
  return finish(surface, eyes, skeleton?.bones.map((b) => b.name) ?? [], animalId, detail);
}

const LOWER_LEGS = ['shin', 'foot', 'backlower', 'backpaw'];
const isLeg = (name = ''): boolean => [...LOWER_LEGS, 'thigh', 'backupper'].some((l) => name.startsWith(l));

/** Colour a surface by `hideAt`, and make what draws it. */
function finish(surface: Surface, eyes: Eye[], names: string[], animalId: string, detail: DressDetail): Dressed {
  const { points, normals, bones, weights, extra } = surface;
  const held = (i: number, starts: readonly string[]): number => {
    let sum = 0;
    for (let k = 0; k < 4; k++) if (starts.some((s) => names[bones[i]![k]!]?.startsWith(s))) sum += weights[i]![k]!;
    return sum;
  };
  const turn = TURNED[animalId] ?? STRAIGHT;
  const sockets = eyes.map((e) => intoHead(e.at.clone(), turn, 1));
  const between = sockets.reduce((v, e) => v.add(e), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, eyes.length));
  // Everything on a head is measured from its own middle line, which is not always the body's.
  const middle = between.x;
  between.x = 0;
  const heads = points.map((_, i) => held(i, ['head', 'jaw']));
  const laid = points.map((p, i) => p.clone().lerp(intoHead(p.clone(), turn, 1).sub(new THREE.Vector3(middle, 0, 0)), heads[i]!));
  const face: Face = { eyes: between, nose: between.clone(), apart: Math.abs((sockets[0]?.x ?? 0.06) - (sockets[1]?.x ?? -0.06)) / 2 };
  laid.forEach((p, i) => {
    if (heads[i]! > 0.5 && Math.abs(p.x) < 0.03 && p.y < between.y && p.y > between.y - 0.24 && p.z > face.nose.z) face.nose = p.clone().setX(0);
  });

  const stripes = STRIPES[animalId];
  const count = points.length;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const hide = new Float32Array(count * 3);
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  let longest = 0;
  for (let i = 0; i < count; i++) {
    const p = points[i]!;
    const n = normals[i]!;
    const [belly, accent, dark] = extra[i]!;
    const { colour, fur, bare } = hideAt(animalId, { p: laid[i]!, n: n.clone().lerp(intoHead(n.clone(), turn, 0), heads[i]!), belly: belly!, accent: accent!, dark: dark!, bone: (...starts) => held(i, starts) }, face);
    p.toArray(position, i * 3);
    n.toArray(normal, i * 3);
    colour.toArray(color, i * 3);
    // Stripes stop short of the muzzle and the eyes; what is there is `hides.ts`'s.
    const front = heads[i]! * THREE.MathUtils.smoothstep(laid[i]!.z, between.z - 0.13, between.z - 0.05) * (1 - THREE.MathUtils.smoothstep(laid[i]!.y, between.y + 0.07, between.y + 0.11));
    hide.set([fur, bare, stripes ? 1 - front : 0], i * 3);
    // A leg is hidden by shrinking its bone to a point (`Avatar.hideLimbs`), and whatever only partly
    // hung on it was drawn out into a thread between the two.
    const leg = [0, 1, 2, 3].reduce((most, k) => (isLeg(names[bones[i]![k]!]) && weights[i]![k]! > (most < 0 ? 0 : weights[i]![most]!) ? k : most), -1);
    if (leg >= 0 && held(i, LOWER_LEGS) > 0.3) {
      skinIndex[i * 4] = bones[i]![leg]!;
      skinWeight[i * 4] = 1;
    } else {
      skinIndex.set(bones[i]!, i * 4);
      skinWeight.set(weights[i]!, i * 4);
    }
    longest = Math.max(longest, fur);
  }
  for (const eye of eyes) {
    const above = eye.at.clone().addScaledVector(eye.out, eye.radius * SINK).setY(eye.at.y + eye.radius * 1.9);
    let best = 0;
    points.forEach((p, i) => (best = p.distanceToSquared(above) < points[best]!.distanceToSquared(above) ? i : best));
    eye.lid = new THREE.Color().fromArray(color, best * 3).multiplyScalar(0.5);
    // The edge of a lid is dark on a panda as on a bear.
    const { r, g, b } = eye.lid;
    eye.lid.multiplyScalar(Math.min(1, LID_BRIGHTEST / Math.max(r, g, b, 1e-4)));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geometry.setAttribute('aHide', new THREE.BufferAttribute(hide, 3));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geometry.setIndex(surface.triangles.flat());
  const stripe = stripes ? { every: stripes, colour: new THREE.Color(STRIPE_COLOUR) } : undefined;
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0 });
  wearCoat(material, coatOf(animalId), { stripe, hide: true });
  let fur: Dressed['fur'] = null;
  if (detail === 'full' && longest > 0) {
    const shells = layered(geometry);
    // Every second layer first, so half of them are the whole depth of the coat drawn coarser.
    shells.setAttribute('aShell', new THREE.InstancedBufferAttribute(Float32Array.from({ length: SHELLS }, (_, i) => (i < SHELLS / 2 ? i * 2 + 2 : (i - SHELLS / 2) * 2 + 1) / SHELLS), 1));
    const hair = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0 });
    // Never tested against, since nothing here is see-through: it tells the occlusion pass, which
    // would draw every layer as a solid skin, to leave this out (`skipInNormalPass`).
    hair.alphaTest = 0.01;
    wearCoat(hair, 'fur', { stripe, hide: true, shell: true });
    fur = { geometry: shells, material: hair };
  }
  return { geometry, material, fur, eyes };
}

/** The connected patches of eye colour that come in a mirrored pair: eyes, and not a nose or hair. */
function eyePatches(triangles: Triangle[], points: THREE.Vector3[], normals: THREE.Vector3[]): (Eye & { places: number[] })[] {
  const parent = new Map<number, number>();
  const root = (i: number): number => {
    let at = i;
    while (parent.get(at) !== at) at = parent.get(at)!;
    return at;
  };
  for (const { corners } of triangles) {
    for (const c of corners) if (!parent.has(c)) parent.set(c, c);
    parent.set(root(corners[1]), root(corners[0]));
    parent.set(root(corners[2]), root(corners[0]));
  }
  const groups = new Map<number, number[]>();
  for (const i of parent.keys()) {
    const r = root(i);
    groups.set(r, [...(groups.get(r) ?? []), i]);
  }
  const found = [...groups.values()].map((places) => {
    const box = new THREE.Box3().setFromPoints(places.map((i) => points[i]!));
    const size = box.getSize(new THREE.Vector3()).toArray().sort((a, b) => a - b);
    const out = places.reduce((n, i) => n.add(normals[i]!), new THREE.Vector3()).normalize();
    // Its two larger sides are the patch; the ball fills most of it and sits half in the head.
    const radius = THREE.MathUtils.clamp((size[1]! + size[2]!) / 4.6, 0.015, LARGEST_EYE);
    return { places, extent: size[2]!, out, radius, at: box.getCenter(new THREE.Vector3()) };
  });
  const small = found.filter((a) => a.extent < 0.12 && Math.abs(a.at.x) > 0.028);
  const eye = small.filter((a) =>
    small.some((b) => a.at.x * b.at.x < 0 && Math.abs(a.at.x + b.at.x) < 0.05 && Math.abs(a.at.y - b.at.y) < 0.05 && Math.abs(a.at.z - b.at.z) < 0.06),
  );
  if (eye.length > 0) return eye;
  // A sculpt is not a mirror image, and on four of them the paint caught one eye and missed the other.
  return small.slice(0, 1).flatMap((a) => [
    a,
    { ...a, places: [], at: a.at.clone().setX(-a.at.x), out: a.out.clone().setX(-a.out.x) },
  ]);
}

/** The vertex furthest forward near a place on the face, given as across and up. */
function frontOf(points: THREE.Vector3[], x: number, y: number): number {
  let front = 0;
  points.forEach((p, i) => {
    if (Math.hypot(p.x - x, p.y - y) < 0.04 && (front === 0 || p.z > points[front]!.z)) front = i;
  });
  return front;
}

/** An eye put where `PLACED` says, on the front of the face there. */
function placeEye(side: 1 | -1, { x, y, radius, ring = radius * 1.25 }: (typeof PLACED)[string], points: THREE.Vector3[], normals: THREE.Vector3[]): Eye & { places: number[] } {
  const out = new THREE.Vector3();
  const places: number[] = [];
  const near = points[frontOf(points, x * side, y)]!;
  points.forEach((p, i) => {
    if (p.distanceTo(near) < 0.05) out.add(normals[i]!);
  });
  // Ahead and level, whichever way the cheek or the brow round it slopes.
  out.normalize().multiply(new THREE.Vector3(0.7, 0.3, 1)).add(new THREE.Vector3(0, 0, 0.35)).normalize();
  const at = new THREE.Vector3(x * side, y, near.z);
  points.forEach((p, i) => {
    if (p.distanceTo(at) < ring) places.push(i);
  });
  return { at, out, radius, places };
}

/**
 * The ball and its lids in one mesh. Without lids a whole ring of iris showed, and an animal that
 * shows all of its iris is a toy or terrified. The lids are its own skin: they read the texture's last row,
 * which is white and dry, and their colour is on their vertices.
 */
function eyeGeometry(skin: THREE.Color): THREE.BufferGeometry {
  // The pole faces forward, so the rings of the sphere are the rings of the eye.
  const globe = new THREE.SphereGeometry(1, 20, 16).rotateX(Math.PI / 2);
  const lid = (covers: number, lean: number): THREE.BufferGeometry => {
    const cap = new THREE.SphereGeometry(1.1, 18, 7, 0, Math.PI * 2, 0, covers).rotateX(lean);
    const uv = cap.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5, 0.5 / EYE_ROWS);
    return coloured(cap, skin);
  };
  return mergeGeometries([coloured(globe, new THREE.Color(1, 1, 1)), lid(1.12, 0.06), lid(0.88, Math.PI)])!;
}

function coloured(geometry: THREE.BufferGeometry, colour: THREE.Color): THREE.BufferGeometry {
  const data = new Float32Array(geometry.getAttribute('position').count * 3);
  for (let i = 0; i < data.length; i += 3) colour.toArray(data, i);
  return geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
}

const EYE_ROWS = 128;

const irises = new Map<number, THREE.MeshStandardMaterial>();
/** A wet eye: black pupil, coloured iris darkening to its rim, and a tight highlight off the top. */
function eyeMaterial(iris: number): THREE.MeshStandardMaterial {
  const hit = irises.get(iris);
  if (hit) return hit;
  const width = 4;
  const height = EYE_ROWS;
  const dry = new Uint8Array(width * height * 4);
  const data = new Uint8Array(width * height * 4);
  const c = new THREE.Color();
  for (let y = 0; y < height; y++) {
    // V is 1 at the front of the eye; the visible cap is the first third.
    const angle = (1 - (y + 0.5) / height) * Math.PI;
    if (y < 2) c.set(0xffffff);
    else if (angle < 0.46) c.set(0x050403);
    else if (angle < 1.05) c.set(iris).multiplyScalar(1.1 - 0.75 * ((angle - 0.46) / 0.59) ** 2);
    else c.set(0x120d0a);
    c.convertLinearToSRGB();
    dry.fill(y < 2 ? 210 : 16, y * width * 4, (y + 1) * width * 4);
    for (let x = 0; x < width; x++) data.set([c.r * 255, c.g * 255, c.b * 255, 255], (y * width + x) * 4);
  }
  const map = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  map.colorSpace = THREE.SRGBColorSpace;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const roughnessMap = new THREE.DataTexture(dry, width, height, THREE.RGBAFormat);
  roughnessMap.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({ map, roughnessMap, roughness: 1, metalness: 0, vertexColors: true });
  irises.set(iris, material);
  return material;
}
