import * as THREE from 'three';

import { coatOf, wearCoat } from './coat.js';

/**
 * Finish a sculpted animal: paint that blends, a coat, and eyes.
 *
 * The generator paints whole triangles (`characters._paint_source`), one material a colour, so every
 * edge between two colours was a saw blade five centimetres deep and every eye was a flat black
 * polygon. The colours are moved onto the vertices here, averaged over the triangles that meet there,
 * so a white belly runs into a brown flank across the width of one triangle, as fur does. And a pair
 * of eye patches becomes a pair of eyes: wet, round, set into the head.
 */

/** Irises worth seeing; everything else has the near-black eye most animals show at a distance. */
const IRIS: Readonly<Record<string, number>> = {
  wolf: 0xc98a1e,
  fox: 0xb8741a,
  tiger: 0xc9a227,
  lion: 0xb9852a,
  raptor: 0xe0b020,
  dragon: 0xe8a010,
  frog: 0xc9a83a,
  human: 0x4a6b86,
  penguin: 0x6b3f1d,
  raccoon: 0x8f5a22,
};
/**
 * How hard the accent colour holds its ground where it meets another: evenly, but for a penguin's
 * beak, which ran up between its eyes.
 */
const ACCENT_PULL: Readonly<Record<string, number>> = { penguin: 0.35 };
/**
 * Stripes, in metres from one to the next. The generator's were one jagged triangle wide, which
 * blending rubbed out; these are drawn by the coat, and the accent paint under them is the body's.
 */
const STRIPES: Readonly<Record<string, number>> = { tiger: 0.15, raptor: 0.19 };
const DARK_IRIS = 0x2b1609;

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
};

interface Triangle {
  part: number;
  corners: [number, number, number];
  area: number;
}

interface Eye {
  at: THREE.Vector3;
  out: THREE.Vector3;
  radius: number;
}

/** Dress a model that has just been loaded, standing as it was exported. */
export function dressModel(scene: THREE.Object3D, animalId: string): THREE.Object3D[] {
  const parts: THREE.Mesh[] = [];
  scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && (mesh.material as THREE.Material as THREE.MeshStandardMaterial).isMeshStandardMaterial) parts.push(mesh);
  });
  const first = parts[0];
  if (!first) return [];
  // Clones share geometry and materials, so the paint is done for the first avatar and found by the
  // rest; the eyes hang on each avatar's own head.
  const done = first.geometry.userData.eyes as Eye[] | undefined;
  const eyes = done ?? paint(parts, animalId);
  first.geometry.userData.eyes = eyes;

  const head = scene.getObjectByName('head');
  if (!head) return [];
  // Where the head bone carries a point of the sculpt: through the skin's own bind, not the mesh's
  // node, which skinning ignores.
  const { skeleton, bindMatrix } = first as THREE.SkinnedMesh;
  const bone = skeleton?.bones.indexOf(head as THREE.Bone) ?? -1;
  if (bone < 0) return [];
  const toHead = skeleton.boneInverses[bone]!.clone().multiply(bindMatrix);
  return eyes.map((eye) => {
    const ball = new THREE.Mesh(eyeGeometry(), eyeMaterial(IRIS[animalId] ?? DARK_IRIS));
    ball.name = 'eyeball';
    ball.position.copy(eye.at).applyMatrix4(toHead);
    ball.quaternion.setFromUnitVectors(FORWARD, DIRECTION.copy(eye.out).transformDirection(toHead));
    ball.scale.setScalar(eye.radius);
    head.add(ball);
    return ball;
  });
}

/** How much of a ball's radius is set into the head. */
const SINK = 0.4;
const FORWARD = new THREE.Vector3(0, 0, 1);
const DIRECTION = new THREE.Vector3();

function paint(parts: THREE.Mesh[], animalId: string): Eye[] {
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
  const colours = materials.map((m) => m.color.clone());
  const stripes = STRIPES[animalId];
  const accent = materials.findIndex((m) => m.name.endsWith('_accent'));
  const stripe = stripes && accent >= 0 ? { every: stripes, colour: colours[accent]!.clone() } : undefined;
  const isEye = materials.map((m) => m.name.endsWith('_eye'));
  const body = colours[Math.max(0, materials.findIndex((m) => m.name.endsWith('_body')))]!;
  const placed = PLACED[animalId];
  const patches = placed ? [placeEye(1, placed, points, normals), placeEye(-1, placed, points, normals)] : isEye.some(Boolean) ? eyePatches(triangles.filter((t) => isEye[t.part]), points, normals) : [];
  if (stripe) colours[accent] = body;
  if (placed?.nose) isEye.forEach((eye, i) => eye && (colours[i] = body));
  // Skin round an eye is darker than the coat, which is what sets the ball into the head.
  const lid = body.clone().multiplyScalar(0.22);
  const inEye = new Set(patches.flatMap((p) => p.places));

  const sum = points.map(() => new THREE.Color(0, 0, 0));
  const weight = new Float32Array(points.length);
  const pull = materials.map((m) => (m.name.endsWith('_accent') ? (ACCENT_PULL[animalId] ?? 1) : m.name.endsWith('_eye') ? 2.5 : 1));
  for (const { part, corners, area: size } of triangles) {
    const area = size * pull[part]!;
    const colour = corners.every((c) => inEye.has(c)) ? lid : colours[part]!;
    for (const c of corners) {
      sum[c]!.add(new THREE.Color().copy(colour).multiplyScalar(area));
      weight[c] = weight[c]! + area;
    }
  }
  sum.forEach((c, i) => c.multiplyScalar(1 / (weight[i] || 1)));
  if (placed) {
    // Onto the vertices themselves: these patches are smaller than the triangles they lie across.
    const dark = colours[accent] ?? lid;
    if (placed.ring) for (const i of inEye) sum[i]!.copy(dark);
    if (placed.nose) {
      const tip = frontOf(points, 0, placed.nose);
      points.forEach((p, i) => p.distanceTo(points[tip]!) < 0.032 && sum[i]!.copy(dark));
    }
  }
  parts.forEach(({ geometry }, part) => {
    const out = new Float32Array(placeOf[part]!.length * 3);
    placeOf[part]!.forEach((place, i) => {
      sum[place]!.toArray(out, i * 3);
    });
    geometry.setAttribute('color', new THREE.BufferAttribute(out, 3));
  });
  const coat = coatOf(animalId);
  for (const material of new Set(materials)) {
    material.color.set(0xffffff);
    material.vertexColors = true;
    // A person's belly colour is their face and hands (`Avatar.poseHands`). What is left of the eye
    // colour once the eyes are balls is noses, which are bare, and a person's hair.
    const bare = material.name.endsWith('_belly') ? animalId === 'human' : material.name.endsWith('_eye') && animalId !== 'human';
    wearCoat(material, bare ? 'skin' : material.name.endsWith('_eye') ? 'fur' : coat, { stripe });
  }
  // On the skin itself, wherever the patch's middle was: a mirrored eye on a head that is not quite a
  // mirror image floated beside it or sank out of sight.
  const face = new THREE.Triangle();
  const near = new THREE.Vector3();
  return patches.map(({ at, out, radius }) => {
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
    const radius = THREE.MathUtils.clamp((size[1]! + size[2]!) / 4.6, 0.015, 0.042);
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
  out.normalize();
  const at = new THREE.Vector3(x * side, y, near.z);
  points.forEach((p, i) => {
    if (p.distanceTo(at) < ring) places.push(i);
  });
  return { at, out, radius, places };
}

let ball: THREE.SphereGeometry | null = null;
function eyeGeometry(): THREE.SphereGeometry {
  if (!ball) {
    // The pole faces forward, so the rings of the sphere are the rings of the eye.
    ball = new THREE.SphereGeometry(1, 18, 14).rotateX(Math.PI / 2);
  }
  return ball;
}

const irises = new Map<number, THREE.MeshStandardMaterial>();
/** A wet eye: black pupil, coloured iris darkening to its rim, and a tight highlight off the top. */
function eyeMaterial(iris: number): THREE.MeshStandardMaterial {
  const hit = irises.get(iris);
  if (hit) return hit;
  const width = 4;
  const height = 128;
  const data = new Uint8Array(width * height * 4);
  const c = new THREE.Color();
  for (let y = 0; y < height; y++) {
    // V is 1 at the front of the eye; the visible cap is the first third.
    const angle = (1 - (y + 0.5) / height) * Math.PI;
    if (angle < 0.42) c.set(0x050403);
    else if (angle < 0.92) c.set(iris).multiplyScalar(1.15 - 0.7 * ((angle - 0.42) / 0.5) ** 2);
    else c.set(0x0b0807);
    c.convertLinearToSRGB();
    for (let x = 0; x < width; x++) data.set([c.r * 255, c.g * 255, c.b * 255, 255], (y * width + x) * 4);
  }
  const map = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  map.colorSpace = THREE.SRGBColorSpace;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.06, metalness: 0 });
  irises.set(iris, material);
  return material;
}
