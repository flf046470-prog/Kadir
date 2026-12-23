import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { SHELLS, wearCoat } from './coat.js';
import { DEFAULT_FUR, furOf, hideAt, type Face, type Fur } from './hides.js';
import { refine, type Surface } from './refine.js';

/**
 * Finish the sculpted kangaroo: paint that blends, a coat, and eyes.
 *
 * The generator paints whole triangles (`characters._paint_source`), one material a colour, so every
 * edge between two colours was a saw blade five centimetres deep and every eye was a flat black
 * polygon. The parts are welded into one surface here (`refine.ts`), coloured a point at a time from
 * the coat it wears (`hides.ts`) and given its hair, and a pair of eye patches becomes a pair of eyes:
 * wet, round, lidded, set into the head.
 */

const DARK_IRIS = 0x1c0f07;

interface Triangle {
  part: number;
  uv: number[];
  corners: [number, number, number];
  area: number;
}

interface Eye {
  at: THREE.Vector3;
  out: THREE.Vector3;
  radius: number;
}

export type DressDetail = 'full' | 'lite';

/** The sculpt as one surface, worked out once whatever coats it will wear. */
interface Sculpt {
  geometry: THREE.BufferGeometry;
  surface: Surface;
  eyes: Eye[];
  names: string[];
  coats: Map<string, Dressed>;
  /** The place each vertex stands for: one, or several where the pelt's picture is cut. */
  places: Uint32Array;
}

/** The hair, shade and face marks of the sculpt, on its own texture coordinates (`tools/blender/pelt.py`). */
export const PELT = '/textures/kangaroo/pelt.ktx2';

/** One coat of it, made once and shared by everybody who wears it. */
interface Dressed {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  hair: THREE.MeshStandardMaterial | null;
  lids: THREE.BufferGeometry[];
}

/** A dressed model, and how to change its coat. */
export interface Dressing {
  eyes: THREE.Mesh[];
  wear(fur: string): void;
  /** Put this many joeys in its pouch, in the coat it has on. */
  pouch(joeys: number): void;
}

/**
 * Dress a kangaroo that has just been loaded, standing as it was exported.
 *
 * `full` rounds the sculpt off and stands hair on it. `lite` is what a headset and a weak machine
 * draw: the same colours, eyes and shading on the triangles the file has.
 */
export function dressModel(scene: THREE.Object3D, fur: string = DEFAULT_FUR, detail: DressDetail = 'lite'): Dressing | null {
  const parts: THREE.Mesh[] = [];
  scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && (mesh.material as THREE.Material as THREE.MeshStandardMaterial).isMeshStandardMaterial) parts.push(mesh);
  });
  const first = parts[0];
  const head = scene.getObjectByName('head');
  const hips = scene.getObjectByName('hips');
  const { skeleton, bindMatrix } = (first ?? {}) as THREE.SkinnedMesh;
  if (!first || !head || !hips || !skeleton) return null;
  // Clones share geometry and materials, so the work is done for the first avatar and found by the
  // rest; the eyes and the joeys hang on each avatar's own bones.
  const shared = first.geometry.userData as Record<string, Sculpt | undefined>;
  const sculpt = (shared[`sculpt-${detail}`] ??= measure(parts, detail));
  /** Where a bone carries a point of the sculpt: through the skin's own bind, not the mesh's node, which skinning ignores. */
  const into = (bone: THREE.Object3D): THREE.Matrix4 => skeleton.boneInverses[skeleton.bones.indexOf(bone as THREE.Bone)]!.clone().multiply(bindMatrix);

  // One mesh where there were four: the colours are on the vertices now.
  for (const part of parts.slice(1)) part.removeFromParent();
  let coat: THREE.SkinnedMesh | null = null;
  if (detail === 'full') {
    coat = new THREE.SkinnedMesh(layered(sculpt.geometry), first.material);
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
  const toHead = into(head);
  const eyes = sculpt.eyes.map((eye) => {
    const ball = new THREE.Mesh();
    ball.name = 'eyeball';
    setEye(ball, eye, toHead);
    head.add(ball);
    return ball;
  });

  const young: THREE.Group[] = [];
  let wearing = furOf(fur);
  let dressed: Dressed;
  const joeysWear = (): void => {
    for (const joey of young) {
      joey.children.forEach((child, i) => {
        const mesh = child as THREE.Mesh;
        mesh.material = i === 0 ? dressed.material : eyeMaterial(wearing.iris ?? DARK_IRIS);
        mesh.geometry = i === 0 ? joeyGeometry(sculpt, dressed) : dressed.lids[i - 1]!;
      });
    }
  };
  const wear = (id: string): void => {
    wearing = furOf(id);
    dressed = sculpt.coats.get(id) ?? paint(sculpt, wearing, detail);
    sculpt.coats.set(id, dressed);
    first.geometry = dressed.geometry;
    first.material = dressed.material;
    if (coat && dressed.hair) {
      const { instanceCount } = coat.geometry as THREE.InstancedBufferGeometry;
      const hair = layered(dressed.geometry);
      hair.instanceCount = instanceCount;
      coat.geometry = hair;
      coat.material = dressed.hair;
    }
    eyes.forEach((ball, i) => {
      ball.geometry = dressed.lids[i]!;
      ball.material = eyeMaterial(wearing.iris ?? DARK_IRIS);
    });
    joeysWear();
  };
  wear(fur);
  return {
    eyes,
    wear,
    pouch(joeys) {
      for (const joey of young.splice(0)) joey.removeFromParent();
      const toHips = into(hips);
      for (let i = 0; i < joeys; i++) {
        const joey = new THREE.Group();
        joey.name = 'joey';
        joey.add(new THREE.Mesh(), ...sculpt.eyes.map(() => new THREE.Mesh()));
        sculpt.eyes.forEach((eye, k) => setEye(joey.children[k + 1] as THREE.Mesh, eye, new THREE.Matrix4()));
        // Its head out of the pouch, a third of the size, looking up and a little aside.
        const side = joeys === 1 ? 0.02 : i === 0 ? -0.06 : 0.06;
        const at = pouchOf(sculpt.surface, side);
        const place = new THREE.Matrix4()
          .makeTranslation(at)
          .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.35, joeys === 1 ? 0.35 : side * 6, 0, 'YXZ')))
          .multiply(new THREE.Matrix4().makeScale(JOEY, JOEY, JOEY))
          .multiply(new THREE.Matrix4().makeTranslation(-NECK.x, -NECK.y, -NECK.z));
        joey.applyMatrix4(toHips.clone().multiply(place));
        hips.add(joey);
        young.push(joey);
      }
      joeysWear();
    },
  };
}

function setEye(ball: THREE.Mesh, eye: Eye, into: THREE.Matrix4): void {
  ball.position.copy(eye.at).applyMatrix4(into);
  // Upright on the animal, whichever way its head bone lies, or its lids close from the side.
  const forward = eye.out.clone().normalize();
  const right = UP.clone().cross(forward).normalize();
  ball.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, forward.clone().cross(right), forward).premultiply(new THREE.Matrix4().extractRotation(into)));
  ball.scale.setScalar(eye.radius);
}

/** A joey is a third of its mother, and its neck sits in the pouch's mouth. */
const JOEY = 0.44;
const NECK = new THREE.Vector3(0, 1.36, 0.38);

/** On the skin of the belly, where the pouch opens. */
function pouchOf({ points }: Surface, x: number): THREE.Vector3 {
  const at = new THREE.Vector3(x, 1.0, 0);
  for (const p of points) if (Math.abs(p.x - x) < 0.05 && Math.abs(p.y - at.y) < 0.05 && p.z > at.z) at.z = p.z;
  at.z -= 0.02;
  return at;
}

/** The head off the same sculpt in the same coat: a joey is a small kangaroo. */
function joeyGeometry({ geometry, surface, names, places }: Sculpt, dressed: Dressed): THREE.BufferGeometry {
  const cached = dressed.geometry.userData as { joey?: THREE.BufferGeometry };
  if (cached.joey) return cached.joey;
  const held = holder(surface, names);
  const isHead = surface.points.map((p, i) => held(i, ['head', 'jaw']) > 0.35 && p.y > 1.3);
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'color', 'aHide']) g.setAttribute(name, dressed.geometry.getAttribute(name));
  const all = geometry.getIndex()!.array;
  const some: number[] = [];
  for (let i = 0; i < all.length; i += 3) {
    const corners = [all[i]!, all[i + 1]!, all[i + 2]!];
    if (corners.every((v) => isHead[places[v]!])) some.push(...corners);
  }
  g.setIndex(some);
  return (cached.joey = g);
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
  // Every second layer first, so half of them are the whole depth of the coat drawn coarser.
  g.setAttribute('aShell', new THREE.InstancedBufferAttribute(Float32Array.from({ length: SHELLS }, (_, i) => (i < SHELLS / 2 ? i * 2 + 2 : (i - SHELLS / 2) * 2 + 1) / SHELLS), 1));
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

/** Weld the file's parts into one surface and find its eyes. */
function measure(parts: THREE.Mesh[], detail: DressDetail): Sculpt {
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
    const uv = geometry.getAttribute('uv');
    const count = index ? index.count : geometry.getAttribute('position').count;
    for (let i = 0; i < count; i += 3) {
      const at = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
      const corners = at.map((v) => placeOf[part]![v]!) as Triangle['corners'];
      ab.subVectors(points[corners[1]]!, points[corners[0]]!);
      ac.subVectors(points[corners[2]]!, points[corners[0]]!);
      triangles.push({ part, uv: at.flatMap((v) => (uv ? [uv.getX(v), uv.getY(v)] : [0, 0])), corners, area: ab.cross(ac).length() / 2 });
    }
  });

  const materials = parts.map((mesh) => mesh.material as THREE.MeshStandardMaterial);
  const kinds = materials.map((m) => m.name.split('_').at(-1) ?? 'body');
  const patches = eyePatches(triangles.filter((t) => kinds[t.part] === 'eye'), points, normals);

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
  const drawn = triangles.filter((t) => t.area > 0);
  const surface = refine({ points, normals, triangles: drawn.map((t) => t.corners), uvs: drawn.map((t) => t.uv), bones, weights, extra: shares }, detail === 'full' ? 1 : 0);
  holdLegs(surface, skeleton?.bones.map((b) => b.name) ?? []);
  return { ...bare(surface), surface, eyes, names: skeleton?.bones.map((b) => b.name) ?? [], coats: new Map() };
}

/** What every coat of a sculpt shares: its shape and its bones. A place on a cut of the picture is a vertex a side. */
function bare({ points, normals, bones, weights, triangles, uvs }: Surface): { geometry: THREE.BufferGeometry; places: Uint32Array } {
  const known = new Map<string, number>();
  const places: number[] = [];
  const uv: number[] = [];
  const index = triangles.flatMap((corners, t) =>
    corners.map((place, k) => {
      const [u, v] = [uvs[t]![k * 2]!, uvs[t]![k * 2 + 1]!];
      const key = `${place},${Math.round(u * 8192)},${Math.round(v * 8192)}`;
      let vertex = known.get(key);
      if (vertex === undefined) {
        known.set(key, (vertex = places.push(place) - 1));
        uv.push(u, v);
      }
      return vertex;
    }),
  );
  const g = new THREE.BufferGeometry();
  const flat = (from: THREE.Vector3[]): THREE.BufferAttribute => new THREE.BufferAttribute(Float32Array.from(places.flatMap((i) => from[i]!.toArray())), 3);
  g.setAttribute('position', flat(points));
  g.setAttribute('normal', flat(normals));
  g.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(uv), 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(Uint16Array.from(places.flatMap((i) => [...bones[i]!])), 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(Float32Array.from(places.flatMap((i) => [...weights[i]!])), 4));
  g.setIndex(index);
  return { geometry: g, places: Uint32Array.from(places) };
}

const LOWER_LEGS = ['shin', 'foot'];
const isLeg = (name = ''): boolean => [...LOWER_LEGS, 'thigh'].some((l) => name.startsWith(l));

/** How far bones whose names start so hold a point. */
function holder({ bones, weights }: Surface, names: string[]): (i: number, starts: readonly string[]) => number {
  return (i, starts) => {
    let sum = 0;
    for (let k = 0; k < 4; k++) if (starts.some((s) => names[bones[i]![k]!]?.startsWith(s))) sum += weights[i]![k]!;
    return sum;
  };
}

/**
 * A leg is hidden by shrinking its bone to a point (`Avatar.hideLimbs`), and whatever only partly hung
 * on it was drawn out into a thread between the two: it goes wholly to the leg.
 */
function holdLegs(surface: Surface, names: string[]): void {
  const held = holder(surface, names);
  surface.points.forEach((_, i) => {
    const [bones, weights] = [surface.bones[i]!, surface.weights[i]!];
    if (held(i, LOWER_LEGS) <= 0.3) return;
    const leg = [0, 1, 2, 3].reduce((most, k) => (isLeg(names[bones[k]!]) && weights[k]! > (most < 0 ? 0 : weights[most]!) ? k : most), -1);
    surface.bones[i] = Uint16Array.of(bones[leg]!, 0, 0, 0);
    surface.weights[i] = Float32Array.of(1, 0, 0, 0);
  });
}

/** Colour a sculpt by `hideAt`, and make what draws it. */
function paint({ geometry: shape, surface, eyes, names, places }: Sculpt, fur: Fur, detail: DressDetail): Dressed {
  const { points, normals, extra } = surface;
  const held = holder(surface, names);
  const between = eyes.reduce((v, e) => v.add(e.at), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, eyes.length));
  const face: Face = { eyes: between, nose: between.clone(), apart: Math.abs((eyes[0]?.at.x ?? 0.06) - (eyes[1]?.at.x ?? -0.06)) / 2 };
  points.forEach((p, i) => {
    if (Math.abs(p.x) < 0.03 && p.y < between.y && p.y > between.y - 0.24 && p.z > face.nose.z && held(i, ['head', 'jaw']) > 0.5) face.nose = p.clone();
  });
  // A sculpt's nose is on its middle line, whichever vertex reached furthest.
  face.nose.x = 0;
  const color = new Float32Array(points.length * 3);
  const hide = new Float32Array(points.length * 3);
  points.forEach((p, i) => {
    const [belly, accent, dark] = extra[i]!;
    const { colour, fur: hair, bare: naked } = hideAt(fur, { p, n: normals[i]!, belly: belly!, accent: accent!, dark: dark!, bone: (...starts) => held(i, starts) }, face);
    colour.toArray(color, i * 3);
    // Stripes stop short of the muzzle and the eyes, whose marks are the coat's own.
    const front = held(i, ['head', 'jaw']) * THREE.MathUtils.smoothstep(p.z, between.z - 0.13, between.z - 0.05);
    hide.set([hair, naked, fur.stripe ? 1 - front : 0], i * 3);
  });
  const lids = eyes.map((eye) => {
    const above = eye.at.clone().addScaledVector(eye.out, eye.radius * SINK).setY(eye.at.y + eye.radius * 1.9);
    let best = 0;
    points.forEach((p, i) => (best = p.distanceToSquared(above) < points[best]!.distanceToSquared(above) ? i : best));
    const lid = new THREE.Color().fromArray(color, best * 3).multiplyScalar(0.5);
    // The edge of a lid is dark on a white coat as on a black one.
    return eyeGeometry(lid.multiplyScalar(Math.min(1, LID_BRIGHTEST / Math.max(lid.r, lid.g, lid.b, 1e-4))));
  });
  const geometry = new THREE.BufferGeometry();
  for (const name of Object.keys(shape.attributes)) geometry.setAttribute(name, shape.getAttribute(name));
  const spread = (from: Float32Array): THREE.BufferAttribute => new THREE.BufferAttribute(Float32Array.from({ length: places.length * 3 }, (_, i) => from[places[Math.floor(i / 3)]! * 3 + (i % 3)]!), 3);
  geometry.setAttribute('color', spread(color));
  geometry.setAttribute('aHide', spread(hide));
  geometry.setIndex(shape.getIndex());
  const options = { hide: true, pelt: PELT, glow: fur.glow, metal: fur.metal ?? 0, stripe: fur.stripe && { every: fur.stripe.every, colour: new THREE.Color(fur.stripe.colour) } };
  const material = new THREE.MeshStandardMaterial({ vertexColors: true });
  wearCoat(material, 'fur', options);
  let hair: Dressed['hair'] = null;
  if (detail === 'full') {
    hair = new THREE.MeshStandardMaterial({ vertexColors: true });
    // Never tested against, since nothing here is see-through: it tells the occlusion pass, which
    // would draw every layer as a solid skin, to leave this out (`skipInNormalPass`).
    hair.alphaTest = 0.01;
    wearCoat(hair, 'fur', { ...options, shell: true });
  }
  return { geometry, material, hair, lids };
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
