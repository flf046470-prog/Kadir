import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { BodyForm, Ear } from './wearForm.js';
import { loadScan } from './scan.js';

/**
 * What things to wear are made of, and the ways they are cut and sewn.
 *
 * Five photographed materials are shared by everything (`tools/cosmetics/pack.py`): two pictures each, how
 * light, rough and high the stuff is, and its relief. The colour is the item's. They are fetched the first
 * time somebody wears something of that stuff, and until then it is the same colour without its grain.
 */
export type Stuff = 'felt' | 'leather' | 'canvas' | 'metal' | 'wood' | 'knit';

/** Metres a picture covers, its mean roughness, how strongly its relief is drawn, and the nap on it. */
const STUFF: Record<Stuff, { tile: number; rough: number; relief: number; fuzz: number }> = {
  felt: { tile: 0.13, rough: 0.9, relief: 0.8, fuzz: 0.5 },
  leather: { tile: 0.2, rough: 0.62, relief: 1, fuzz: 0 },
  canvas: { tile: 0.11, rough: 0.86, relief: 1, fuzz: 0.14 },
  metal: { tile: 0.24, rough: 0.5, relief: 1, fuzz: 0 },
  wood: { tile: 0.28, rough: 0.62, relief: 1, fuzz: 0 },
  // Drawn, not photographed: two stitches across and two rows, whatever the wool.
  knit: { tile: 0.011, rough: 0.95, relief: 1, fuzz: 0.5 },
};

const flat = (r: number, g: number, b: number): THREE.DataTexture => {
  const t = new THREE.DataTexture(Uint8Array.of(r, g, b, 255), 1, 1);
  t.needsUpdate = true;
  return t;
};

/** Stocking stitch: columns of wool lying in V's. */
function knitted(): { detail: THREE.DataTexture; normal: THREE.DataTexture } {
  const N = 64;
  const height = (x: number, y: number): number => {
    const across = (((x / N) * 2) % 1) - 0.5;
    // Two legs a stitch, leaning together, each a row's length over the one below.
    const lean = Math.abs(across) + ((((y / N) * 2) % 1) - 0.5) * 0.16;
    const leg = 1 - Math.min(1, Math.abs(lean - 0.25) / 0.24) ** 2;
    const over = 0.72 + 0.28 * Math.sin((((y / N) * 2 + Math.abs(across) * 1.6) % 1) * Math.PI);
    return Math.sqrt(Math.max(0, leg)) * over;
  };
  const [detail, normal] = [new Uint8Array(N * N * 4), new Uint8Array(N * N * 4)];
  const n = new THREE.Vector3();
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const h = height(x, y);
      detail.set([70 + 75 * h, 245, 255 * h, 255], (y * N + x) * 4);
      n.set(height((x + N - 1) % N, y) - height((x + 1) % N, y), height(x, (y + N - 1) % N) - height(x, (y + 1) % N), 0.55).normalize();
      normal.set([n.x * 127 + 128, n.y * 127 + 128, n.z * 127 + 128, 255], (y * N + x) * 4);
    }
  }
  const [d, m] = [detail, normal].map((data) => {
    const t = new THREE.DataTexture(data, N, N);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.setScalar(1 / STUFF.knit.tile);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  });
  return { detail: d!, normal: m! };
}

interface Sheets {
  detail: THREE.Texture;
  normal: THREE.Texture;
  worn: Set<THREE.MeshStandardMaterial>;
}
const sheets = new Map<Stuff, Sheets>();

function sheetsOf(stuff: Stuff): Sheets {
  let hit = sheets.get(stuff);
  if (hit) return hit;
  const { rough, tile } = STUFF[stuff];
  const made: Sheets = { ...(stuff === 'knit' ? knitted() : { detail: flat(128, rough * 255, 60), normal: flat(128, 128, 255) }), worn: new Set() };
  sheets.set(stuff, (hit = made));
  if (stuff === 'knit') return made;
  for (const [kind, as] of [['detail', 'data'], ['normal', 'normal']] as const) {
    void loadScan(`/cosmetics/${stuff}_${kind}.ktx2`, as).then((picture) => {
      if (!picture) return;
      picture.repeat.setScalar(1 / tile);
      made[kind] = picture;
      for (const m of made.worn) m[kind === 'detail' ? 'map' : 'normalMap'] = picture;
    });
  }
  return made;
}

export interface StuffOptions extends THREE.MeshStandardMaterialParameters {
  /** What shows where it is worn through or has rusted: `aWear` on a point says where. */
  worn?: number;
  /** How much of the photograph's light and dark is kept; 1 is all of it. */
  grain?: number;
}

/** A material of one of the photographed stuffs, in a colour. `vertexColors` shade it further. */
export function stuffMaterial(stuff: Stuff, colour: number, { worn, grain = 1, ...options }: StuffOptions = {}): THREE.MeshStandardMaterial {
  const { rough, relief, fuzz } = STUFF[stuff];
  const of = sheetsOf(stuff);
  const metal = stuff === 'metal';
  const material = new THREE.MeshStandardMaterial({
    color: colour,
    roughness: rough,
    metalness: metal ? 1 : 0,
    vertexColors: true,
    ...options,
    map: of.detail,
    normalMap: of.normal,
  });
  material.normalScale.setScalar(relief);
  of.worn.add(material);
  material.addEventListener('dispose', () => of.worn.delete(material));
  const under = new THREE.Color(worn ?? (metal ? 0x4a2413 : colour));
  if (worn === undefined && !metal) under.multiplyScalar(0.45);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWorn = { value: under };
    shader.uniforms.uStuff = { value: new THREE.Vector3(1 / rough, grain, fuzz) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aWear;\nvarying float vWear;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWear = aWear;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vWear;\nuniform vec3 uWorn;\nuniform vec3 uStuff;')
      .replace(
        '#include <map_fragment>',
        `vec3 stuff = texture2D( map, vMapUv ).rgb;
        float wornHere = smoothstep( 0.38, 0.72, vWear * 1.1 + ( stuff.b - 0.5 ) * 0.6 * step( 0.01, vWear ) );
        diffuseColor.rgb *= 1.0 + ( stuff.r * 1.992 - 1.0 ) * uStuff.y;`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix( diffuseColor.rgb, uWorn * ( 0.55 + stuff.b ), wornHere );')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( clamp( roughnessFactor * stuff.g * uStuff.x, 0.04, 1.0 ), 0.9, wornHere );')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - wornHere * 0.85;')
      .replace(
        '#include <opaque_fragment>',
        `{
          float rim = pow( 1.0 - clamp( abs( dot( normal, normalize( vViewPosition ) ) ), 0.0, 1.0 ), 3.0 );
          outgoingLight += ( reflectedLight.indirectDiffuse + reflectedLight.directDiffuse * 0.5 ) * rim * uStuff.z;
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'worn-stuff';
  return material;
}

// ---------------------------------------------------------------------------------------------
// Cutting. Geometry made here has its texture coordinates in metres, and may have a colour and
// a wear to each point; `sewn` gives whatever is missing, so that any parts can be one mesh.
// ---------------------------------------------------------------------------------------------

export type Tint = readonly [number, number, number];
export interface Cut {
  /** Light or dark, or a colour, over the material's own. */
  tint?: (u: number, v: number, at: THREE.Vector3) => number | Tint;
  wear?: (u: number, v: number, at: THREE.Vector3) => number;
}

const WHOLE = 'metres';

function build(position: number[], uv: number[], index: number[], color: number[], wear: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setAttribute('aWear', new THREE.Float32BufferAttribute(wear, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  g.userData[WHOLE] = true;
  return g;
}

/**
 * A cloth of `across` by `down` quads: `at(u, v)` puts each point somewhere, u and v from 0 to 1. Faces
 * out where u runs anticlockwise seen from above and v runs up. `closed` joins its two sides.
 */
export function cloth(across: number, down: number, at: (u: number, v: number) => THREE.Vector3, { tint, wear, closed = false, flip = false }: Cut & { closed?: boolean; flip?: boolean } = {}): THREE.BufferGeometry {
  const rows = down + 1;
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= across; i++) for (let k = 0; k <= down; k++) points.push(at(closed && i === across ? 0 : i / across, k / down));
  const [position, uv, index, color, worn]: number[][] = [[], [], [], [], []] as unknown as number[][];
  const middle = Math.floor(down / 2);
  let along = 0;
  for (let i = 0; i <= across; i++) {
    if (i > 0) along += Math.max(points[i * rows + middle]!.distanceTo(points[(i - 1) * rows + middle]!), points[i * rows]!.distanceTo(points[(i - 1) * rows]!));
    let up = 0;
    for (let k = 0; k <= down; k++) {
      const p = points[i * rows + k]!;
      if (k > 0) up += p.distanceTo(points[i * rows + k - 1]!);
      position!.push(p.x, p.y, p.z);
      uv!.push(along, up);
      const t = tint?.(i / across, k / down, p) ?? 1;
      if (typeof t === 'number') color!.push(t, t, t);
      else color!.push(...t);
      worn!.push(wear?.(i / across, k / down, p) ?? 0);
      if (i === across || k === down) continue;
      const q = i * rows + k;
      const quad = [q, q + rows, q + rows + 1, q, q + rows + 1, q + 1];
      if (flip) quad.reverse();
      index!.push(...quad);
    }
  }
  const g = build(position!, uv!, index!, color!, worn!);
  if (closed) {
    const n = g.getAttribute('normal');
    const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
    for (let k = 0; k <= down; k++) {
      const last = across * rows + k;
      a.fromBufferAttribute(n, k).add(b.fromBufferAttribute(n, last)).normalize();
      n.setXYZ(k, a.x, a.y, a.z);
      n.setXYZ(last, a.x, a.y, a.z);
    }
  }
  return g;
}

/** A smooth line through places, at `count` even steps. */
export function thread(places: readonly THREE.Vector3[], count: number, closed = false): THREE.Vector3[] {
  const curve = new THREE.CatmullRomCurve3([...places], closed, 'centripetal');
  curve.arcLengthDivisions = Math.max(200, count * 3);
  const points = curve.getSpacedPoints(count);
  if (closed) points.pop();
  return points;
}

/** Cord, wire or piping along a line. */
export function cord(line: readonly THREE.Vector3[], radius: number, { closed = false, sides: asked = 5, twist = 0, ...cut }: Cut & { closed?: boolean; sides?: number; twist?: number } = {}): THREE.BufferGeometry {
  // Three sides, lit as a round, are all that shows of a line two millimetres through.
  const sides = radius < 0.003 ? 3 : Math.min(asked, radius < 0.006 ? 4 : 10);
  const [n, sideways, up] = [line.length, new THREE.Vector3(), new THREE.Vector3()];
  // A frame carried along the line, so that it does not flip where the line turns over.
  const ahead = line.map((_, i) => new THREE.Vector3().subVectors(line[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!, line[closed ? (i + n - 1) % n : Math.max(0, i - 1)]!).normalize());
  const frames: [THREE.Vector3, THREE.Vector3][] = [];
  sideways.set(0, 1, 0).cross(ahead[0]!);
  if (sideways.lengthSq() < 1e-3) sideways.set(1, 0, 0);
  for (const t of ahead) {
    sideways.addScaledVector(t, -sideways.dot(t)).normalize();
    up.crossVectors(t, sideways);
    frames.push([sideways.clone(), up.clone()]);
  }
  const steps = closed ? n : n - 1;
  return cloth(
    steps,
    sides,
    (u, v) => {
      const i = Math.round(u * steps) % n;
      const a = -v * Math.PI * 2 + twist * i;
      const [s, t] = frames[i]!;
      return line[i]!.clone().addScaledVector(s, Math.cos(a) * radius).addScaledVector(t, Math.sin(a) * radius);
    },
    { ...cut, closed: false },
  );
}

export interface Lie {
  p: THREE.Vector3;
  /** Away from what it lies on. */
  n: THREE.Vector3;
}

/** A strap or a band lying along a line: flat, with a thickness and rounded edges, or edges cut square if it is `plain`. */
export function strap(line: readonly Lie[], width: number | ((t: number) => number), thick: number, { closed = false, plain = false, ...cut }: Cut & { closed?: boolean; plain?: boolean } = {}): THREE.BufferGeometry {
  const n = line.length;
  const steps = closed ? n : n - 1;
  const section: readonly (readonly [number, number])[] = plain ? [[-0.5, 0], [-0.46, 1], [0.46, 1], [0.5, 0]] : [[-0.5, 0], [-0.5, 0.65], [-0.4, 1], [0.4, 1], [0.5, 0.65], [0.5, 0]];
  return cloth(
    steps,
    section.length - 1,
    (u, v) => {
      const i = Math.round(u * steps) % n;
      const { p, n: out } = line[i]!;
      const ahead = new THREE.Vector3().subVectors(line[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!.p, line[closed ? (i + n - 1) % n : Math.max(0, i - 1)]!.p);
      const side = ahead.cross(out).normalize();
      const [across, up] = section[Math.round(v * (section.length - 1))]!;
      const w = typeof width === 'number' ? width : width(u);
      return p.clone().addScaledVector(side, -across * w).addScaledVector(out, up * thick);
    },
    { ...cut, closed },
  );
}

/** Thread showing along a seam: short raised stitches, each a little ridge. */
export function stitches(line: readonly Lie[], { length = 0.005, gap = 0.003, wide = 0.0016, closed = false, tint = 1 }: { length?: number; gap?: number; wide?: number; closed?: boolean; tint?: number | Tint } = {}): THREE.BufferGeometry {
  const places = closed ? [...line, line[0]!] : line;
  const [position, uv, index, color, wear]: number[][] = [[], [], [], [], []] as unknown as number[][];
  const colour = typeof tint === 'number' ? [tint, tint, tint] : [...tint];
  let [from, next] = [0, gap];
  const at = new THREE.Vector3();
  const end = new THREE.Vector3();
  for (let i = 0; i + 1 < places.length; i++) {
    const [a, b] = [places[i]!, places[i + 1]!];
    const long = a.p.distanceTo(b.p);
    for (; next < from + long; next += length + gap) {
      const t = (next - from) / long;
      const ahead = new THREE.Vector3().subVectors(b.p, a.p).normalize();
      const out = a.n.clone().lerp(b.n, t).normalize();
      const side = ahead.clone().cross(out).multiplyScalar(wide / 2);
      at.lerpVectors(a.p, b.p, t);
      end.copy(at).addScaledVector(ahead, length);
      const start = position!.length / 3;
      for (const [place, s, h] of [[at, -1, 0], [at, 0, 1], [at, 1, 0], [end, -1, 0], [end, 0, 1], [end, 1, 0]] as const) {
        const p = place.clone().addScaledVector(side, s).addScaledVector(out, h * wide * 0.55);
        position!.push(p.x, p.y, p.z);
        uv!.push(0, 0);
        color!.push(...colour);
        wear!.push(0);
      }
      for (const [p, q, r] of [[0, 3, 4], [0, 4, 1], [1, 4, 5], [1, 5, 2]] as const) index!.push(start + p, start + q, start + r);
    }
    from += long;
  }
  return build(position!, uv!, index!, color!, wear!);
}

/**
 * Take out of a cloth everywhere `outside` is negative, along a clean line and not a triangle's edge.
 * Returns the line of each hole's rim, to be bound.
 */
export function cutOut(g: THREE.BufferGeometry, outside: (p: THREE.Vector3) => number): THREE.Vector3[][] {
  const names = Object.keys(g.attributes);
  const from = names.map((name) => g.getAttribute(name) as THREE.BufferAttribute);
  const data = from.map((a) => Array.from(a.array));
  const position = from[names.indexOf('position')]!;
  const off = Array.from({ length: position.count }, (_, i) => outside(new THREE.Vector3().fromBufferAttribute(position, i)));
  if (off.every((d) => d > 0)) return [];
  const made = new Map<string, number>();
  let count = position.count;
  const between = (a: number, b: number): number => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let at = made.get(key);
    if (at !== undefined) return at;
    const t = off[a]! / (off[a]! - off[b]!);
    from.forEach((attribute, k) => {
      const size = attribute.itemSize;
      for (let c = 0; c < size; c++) data[k]!.push(data[k]![a * size + c]! * (1 - t) + data[k]![b * size + c]! * t);
    });
    made.set(key, (at = count++));
    return at;
  };
  const index = g.getIndex()!;
  const kept: number[] = [];
  const rims: [number, number][] = [];
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const ins = corners.filter((c) => off[c]! <= 0).length;
    if (ins === 0) kept.push(...corners);
    if (ins === 0 || ins === 3) continue;
    // Turned so that the odd corner is first.
    const odd = corners.findIndex((c) => off[c]! <= 0 === (ins === 1));
    const [a, b, c] = [corners[odd]!, corners[(odd + 1) % 3]!, corners[(odd + 2) % 3]!];
    const [ab, ca] = [between(a, b), between(c, a)];
    if (ins === 1) kept.push(ab, b, c, ab, c, ca);
    else kept.push(a, ab, ca);
    rims.push([ab, ca]);
  }
  names.forEach((name, k) => g.setAttribute(name, new THREE.Float32BufferAttribute(data[k]!, from[k]!.itemSize)));
  g.setIndex(kept);

  const place = (i: number): THREE.Vector3 => new THREE.Vector3(...(data[names.indexOf('position')]!.slice(i * 3, i * 3 + 3) as [number, number, number]));
  const links = new Map<string, { at: THREE.Vector3; to: Set<string> }>();
  const name = (p: THREE.Vector3): string => p.toArray().map((n) => Math.round(n * 4000)).join();
  for (const [a, b] of rims) {
    const [p, q] = [place(a), place(b)];
    const [kp, kq] = [name(p), name(q)];
    if (kp === kq) continue;
    if (!links.has(kp)) links.set(kp, { at: p, to: new Set() });
    if (!links.has(kq)) links.set(kq, { at: q, to: new Set() });
    links.get(kp)!.to.add(kq);
    links.get(kq)!.to.add(kp);
  }
  const lines: THREE.Vector3[][] = [];
  const seen = new Set<string>();
  // Ends of open lines first, so that each is walked from one end to the other.
  for (const key of [...links.keys()].toSorted((a, b) => links.get(a)!.to.size - links.get(b)!.to.size)) {
    if (seen.has(key)) continue;
    const line: THREE.Vector3[] = [];
    let on: string | undefined = key;
    while (on !== undefined) {
      seen.add(on);
      line.push(links.get(on)!.at);
      on = [...links.get(on)!.to].find((next) => !seen.has(next));
    }
    if (line.length > 5) lines.push(line);
  }
  return lines;
}

/** Holes for the ears, `room` metres clear of them all round. The rims come back as smooth lines. */
export function cutEars(g: THREE.BufferGeometry, ears: readonly Ear[], room = 0.002): { line: THREE.Vector3[]; closed: boolean }[] {
  if (ears.length === 0) return [];
  return cutOut(g, (p) => Math.min(...ears.map((ear) => ear.outside(p))) - room).map((line) => {
    const closed = line[0]!.distanceTo(line.at(-1)!) < 0.02;
    // Every third place only, or the cloth's own grid shows in the binding.
    const some = line.filter((_, i) => i % 3 === 0 || (!closed && i === line.length - 1));
    return { line: thread(some, closed ? 26 : 22, closed), closed };
  });
}

/** Cut the ears out of a cloth and bind the holes with a cord of its own. */
export function bindEars(parts: readonly THREE.BufferGeometry[], form: BodyForm, radius = 0.0026, cut: Cut = {}): THREE.BufferGeometry[] {
  return parts.flatMap((g) => cutEars(g, form.ears).map(({ line, closed }) => cord(line, radius, { closed, sides: 5, ...cut })));
}

/** Where a line from `from` along `dir` last meets a cloth: for what is sewn on to it. */
export function onto(g: THREE.BufferGeometry, from: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 | null {
  const [at, index, ray] = [g.getAttribute('position'), g.getIndex()!, new THREE.Ray(from, dir)];
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
  const hit = new THREE.Vector3();
  let far: THREE.Vector3 | null = null;
  for (let i = 0; i < index.count; i += 3) {
    corners.forEach((c, k) => c.fromBufferAttribute(at, index.getX(i + k)));
    if (ray.intersectTriangle(...corners, false, hit) && (!far || hit.distanceToSquared(from) > far.distanceToSquared(from))) far = hit.clone();
  }
  return far;
}

/** Paint a whole part, over whatever it had. */
export function dye(g: THREE.BufferGeometry, tint: number | Tint, wear = 0): THREE.BufferGeometry {
  const { count } = g.getAttribute('position');
  const [r, gr, b] = typeof tint === 'number' ? [tint, tint, tint] : tint;
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count * 3 }, (_, i) => [r, gr, b][i % 3]!), 3));
  g.setAttribute('aWear', new THREE.Float32BufferAttribute(new Float32Array(count).fill(wear), 1));
  return g;
}

/** A colour as a tint, for parts of several colours in one mesh of a white material. */
export function tone(colour: number, light = 1): Tint {
  const c = new THREE.Color(colour).multiplyScalar(light);
  return [c.r, c.g, c.b];
}

/** Any parts as one: each with a place on the photographs, in metres, a colour and a wear. */
export function sewn(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const ready = parts.map((part) => {
    const metres = part.userData[WHOLE] === true;
    const g = metres || !part.index ? part : part.toNonIndexed();
    if (g !== part) part.dispose();
    const position = g.getAttribute('position') as THREE.BufferAttribute;
    const { count } = position;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!metres) g.setAttribute('uv', new THREE.Float32BufferAttribute(boxed(position), 2));
    if (!g.getAttribute('color')) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
    if (!g.getAttribute('aWear')) g.setAttribute('aWear', new THREE.Float32BufferAttribute(new Float32Array(count), 1));
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color', 'aWear'].includes(name)) g.deleteAttribute(name);
    if (!g.index) g.setIndex([...Array(count).keys()]);
    g.clearGroups();
    return g;
  });
  if (ready.length === 1) return ready[0]!;
  const whole = mergeGeometries(ready);
  for (const g of ready) g.dispose();
  return whole;
}

/** Each triangle read from the side it faces most. */
function boxed(position: THREE.BufferAttribute): number[] {
  const uv: number[] = [];
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const [x, y, z] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
    for (const p of [a, b, c]) uv.push(...(x > y && x > z ? [p.z, p.y] : y > z ? [p.x, p.z] : [p.x, p.y]));
  }
  return uv;
}

// ---------------------------------------------------------------------------------------------
// The line a hat rests on.
// ---------------------------------------------------------------------------------------------

/** One place on a hat's outline, from its band: a share of the band's radius, metres added to it, and height. */
export interface Turn {
  k?: number;
  out?: number;
  up: number;
}

export interface Rest {
  /** On the skull at an angle from straight ahead: where the hat touches. */
  at(angle: number, off?: number): THREE.Vector3;
  radius(angle: number): number;
  height(angle: number): number;
  z: number;
}

/**
 * The oval of the skull where a hat's band goes, `off` metres over the skin: from `front` high on the
 * forehead to `back` on the nape. Smooth, because leather is, and never inside the skull, because it cannot be.
 */
export function restOn(form: BodyForm, { front = 0.05, back = 0.034, off = 0.004 }: { front?: number; back?: number; off?: number } = {}): Rest {
  const COUNT = 72;
  // Metres over the eyes' height.
  const height = (a: number): number => form.middle.y + back + ((front - back) * (1 + Math.cos(a))) / 2;
  const z = form.middle.z + 0.01;
  const raw = Array.from({ length: COUNT }, (_, i) => {
    const a = (i / COUNT) * Math.PI * 2;
    const p = form.round(a, height(a), off, z);
    return Math.hypot(p.x, p.z - z);
  });
  const waves = [0, 1, 2, 3, 4, 5].map((w) => {
    const share = w === 0 ? 1 : 2;
    return [Math.cos, Math.sin].map((f) => (raw.reduce((s, r, i) => s + r * f((i / COUNT) * Math.PI * 2 * w), 0) / COUNT) * share);
  });
  const smooth = (a: number): number => waves.reduce((s, [c, d], w) => s + c! * Math.cos(a * w) + d! * Math.sin(a * w), 0);
  const slack = raw.reduce((most, r, i) => Math.max(most, r - off * 0.6 - smooth((i / COUNT) * Math.PI * 2)), 0);
  const radius = (a: number): number => smooth(a) + slack;
  return {
    z,
    height,
    radius,
    at: (a, more = 0) => new THREE.Vector3(Math.sin(a) * (radius(a) + more), height(a), z + Math.cos(a) * (radius(a) + more)),
  };
}

/** A shape turned on a hat's band as a pot is on a wheel, except that the wheel is the skull's own oval. */
export function turned(rest: Rest, outline: readonly Turn[], { round = 48, shape, ...cut }: Cut & { round?: number; shape?: (p: THREE.Vector3, angle: number, step: number) => void; flip?: boolean } = {}): THREE.BufferGeometry {
  const steps = outline.length - 1;
  return cloth(
    round,
    steps,
    (u, v) => {
      const a = u * Math.PI * 2;
      const step = Math.round(v * steps);
      const { k = 1, out = 0, up } = outline[step]!;
      const r = rest.radius(a) * k + out;
      const p = new THREE.Vector3(Math.sin(a) * r, rest.height(a) + up, rest.z + Math.cos(a) * r);
      shape?.(p, a, step);
      return p;
    },
    { ...cut, closed: true },
  );
}

/** A ring of places lying on a turned shape, facing out from its axis, for a band or a row of stitches. */
export function ringOf(rest: Rest, { k = 1, out = 0, up }: Turn, { count = 64, tilt = 0, shape }: { count?: number; tilt?: number; shape?: (p: THREE.Vector3, angle: number) => void } = {}): Lie[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    const r = rest.radius(a) * k + out;
    const p = new THREE.Vector3(Math.sin(a) * r, rest.height(a) + up, rest.z + Math.cos(a) * r);
    shape?.(p, a);
    return { p, n: new THREE.Vector3(Math.sin(a) * Math.cos(tilt), Math.sin(tilt), Math.cos(a) * Math.cos(tilt)) };
  });
}

/** Hair flat under a hat: none above the line it rests on, all of it a finger's breadth below. */
export function flattenUnder(form: BodyForm, rest: Rest): (p: THREE.Vector3) => number {
  return (p) => {
    if (p.y < form.middle.y - 0.02 || form.ears.some((ear) => ear.outside(p) < 0.001 && p.y > form.crown.y + 0.015)) return 1;
    const below = rest.height(Math.atan2(p.x, p.z - rest.z)) - p.y;
    return THREE.MathUtils.smoothstep(below, -0.002, 0.012);
  };
}

/** Hair flat wherever one of these lies on the skin. Said of a place on the body, 0 where it is pressed. */
export function flattenBy(parts: readonly THREE.BufferGeometry[]): (p: THREE.Vector3) => number {
  const CELL = 0.012;
  const cells = new Map<string, THREE.Vector3[]>();
  const round = new THREE.Box3();
  const name = (x: number, y: number, z: number): string => `${x},${y},${z}`;
  for (const g of parts) {
    const at = g.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(at, i);
      round.expandByPoint(p);
      const key = name(Math.floor(p.x / CELL), Math.floor(p.y / CELL), Math.floor(p.z / CELL));
      const cell = cells.get(key);
      if (cell) cell.push(p);
      else cells.set(key, [p]);
    }
  }
  round.expandByScalar(CELL);
  return (p) => {
    if (!round.containsPoint(p)) return 1;
    const [x, y, z] = [Math.floor(p.x / CELL), Math.floor(p.y / CELL), Math.floor(p.z / CELL)];
    let near = Infinity;
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) for (let k = z - 1; k <= z + 1; k++) for (const q of cells.get(name(i, j, k)) ?? []) near = Math.min(near, q.distanceToSquared(p));
    return THREE.MathUtils.smoothstep(Math.sqrt(near), 0.0065, 0.011);
  };
}
