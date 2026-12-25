import * as THREE from 'three';

import { cloth, cord, cutEars, cutOut, dye, flattenBy, stitches, strap, stuffMaterial, thread, tone, type Lie, type Tint } from './wearCloth.js';
import type { BodyForm, FormEye } from './wearForm.js';
import { dyed, type Fitted, type Kit } from './wearKit.js';

/**
 * Masks and glasses, laid on the face they are worn on: a mask is the face's own surface a few
 * millimetres out, and a pair of glasses stands on the bridge of the muzzle with its arms along the head.
 */

const TURN = Math.PI * 2;
const { smoothstep, clamp, lerp } = THREE.MathUtils;
const bump = (x: number, wide: number): number => Math.exp(-((x / wide) ** 2));
const FACING = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);

/** A line round the head at whatever height `high` says for a place on it. */
function girth(form: BodyForm, high: (p: THREE.Vector3) => number, off: number, count: number, from = 0, to = TURN): Lie[] {
  const closed = to - from > 6.28;
  return Array.from({ length: count }, (_, i) => {
    const a = from + ((to - from) * i) / (closed ? count : count - 1);
    const p = form.round(a, form.middle.y, off);
    for (let k = 0; k < 4; k++) p.copy(form.round(a, high(p), off));
    return { p, n: form.headNormal(p) };
  });
}

/** A place on the face before the eyes: `x` across and `y` over the eyes' height, seen from the skull's middle. */
function onFace(form: BodyForm, x: number, y: number, off: number): THREE.Vector3 {
  const ahead = (form.eyes[0]?.at.z ?? form.middle.z + 0.09) - form.middle.z;
  return form.onHead(new THREE.Vector3(x, form.middle.y + y, form.middle.z + ahead), off);
}

/** Metres outside an oval round an eye, across the way it looks. */
function offEye(eye: FormEye, p: THREE.Vector3, wide: number, high: number): number {
  const d = p.clone().sub(eye.at);
  const out = new THREE.Vector3(Math.sign(eye.at.x) * 0.62, 0, 0.78);
  const side = UP.clone().cross(out);
  const [x, y] = [d.dot(side), d.y];
  return Math.hypot(x / wide, y / high) * Math.min(wide, high) - Math.min(wide, high);
}

/** A knot at the back of the head with two ends hanging from it. */
function knot(form: BodyForm, high: number, wide: number, long: number, tint: () => number | Tint): THREE.BufferGeometry[] {
  const at = form.round(Math.PI, high, 0.007);
  const lump = dye(new THREE.SphereGeometry(wide * 0.62, 10, 7).scale(1.25, 0.95, 0.75).translate(at.x, at.y, at.z), tint());
  return [
    lump,
    ...[-1, 1].map((side) =>
      cloth(3, 7, (u, v) => {
        const y = at.y - v * long;
        const z = form.round(Math.PI, y, 0.004 + 0.003 * v + 0.0022 * Math.sin(v * 7 + side)).z;
        return new THREE.Vector3(side * (0.004 + v * 0.018) + (u - 0.5) * wide * (0.5 + 0.8 * v), y - (u - 0.5) * side * 0.008 * v, z - 0.003 * Math.sin(u * Math.PI));
      }, { flip: false, tint })),
  ];
}

/** The tribal mask's paint, drawn once a colour and kept for whoever wears it next. */
const paintings = new Map<number, [THREE.DataTexture, THREE.DataTexture]>();

/** A carved mask painted in ochres, bound on behind the ears. */
const tribal: Fitted = (kit, c, form) => {
  const [red, white, black, ochre] = [tone(new THREE.Color(0x6e1c10).lerp(new THREE.Color(c.main), 0.12).getHex()), tone(0xcfc0a2), tone(0x1a130e), tone(0xb9772b)];
  // Out to the cheeks, up to where a hat would sit, and down on to the bridge of the nose.
  const TOP = 0.05;
  const FOOT = -0.03;
  const half = (y: number): number => 0.094 * (1 - 0.42 * smoothstep(-y, -0.004, 0.034)) * (1 - 0.3 * smoothstep(y, 0.02, TOP) ** 1.5);
  const at = (x: number, y: number, over = 0): THREE.Vector3 => {
    const edge = Math.abs(x) / half(y);
    // A ridge for the nose, brows over the eyes, and everything standing off the skin by a plank's thickness.
    const nose = 0.007 * bump(x, 0.009) * smoothstep(-y, -0.05, 0.0);
    const brow = 0.008 * bump(y - 0.031 - Math.abs(x) * 0.08, 0.007) * smoothstep(Math.abs(x), 0.008, 0.02) * (1 - edge ** 6);
    const p = onFace(form, x, y, 0.007 + nose + brow + 0.003 * (1 - edge ** 4) + over);
    return p;
  };
  const mark = (x: number, y: number): Tint => {
    const s = Math.abs(x);
    // Teeth of white along the brow.
    if (y > 0.036) return y > 0.047 ? black : (y - 0.036) / 0.011 < Math.abs(((s / 0.0095) % 1) * 2 - 1) ? white : black;
    if (Math.abs(s - 0.066 - (y + 0.02) * 0.1) < 0.0045) return white;
    if (s < 0.0055) return white;
    if (Math.abs(y - 0.0335) < 0.0022) return ochre;
    // Dots across the cheek.
    return y < 0 && Math.hypot(((s + 0.004) % 0.011) - 0.0055, ((y + 0.1) % 0.011) - 0.0055) < 0.0026 ? white : red;
  };
  const ROUND = 26;
  const face = cloth(ROUND, 22, (u, v) => {
    const y = lerp(FOOT, TOP, v);
    return at((u * 2 - 1) * half(y), y);
  });
  // The paint is a picture of its own, by share of the mask: too fine for the points of the wood.
  const uv = face.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, Math.floor(i / 23) / ROUND, (i % 23) / 22);
  const rims = cutOut(face, (p) => Math.min(...form.eyes.map((eye) => offEye(eye, p, 0.0285, 0.0235))));
  cutEars(face, form.ears, 0.0025);
  const lips = rims.map((line) => cord(thread(line.filter((_, i) => i % 3 === 0), 30, true), 0.0032, { closed: true, sides: 5, tint: () => black }));
  // The edge has a thickness, and a cord of plaited grass along it.
  const outline: THREE.Vector3[] = [];
  for (let i = 0; i <= 26; i++) outline.push(at(half(lerp(FOOT, TOP, i / 26)), lerp(FOOT, TOP, i / 26), -0.0015));
  for (let i = 1; i < 8; i++) outline.push(at(half(TOP) * (1 - i / 4), TOP, -0.0015));
  for (let i = 26; i >= 0; i--) outline.push(at(-half(lerp(FOOT, TOP, i / 26)), lerp(FOOT, TOP, i / 26), -0.0015));
  for (let i = 1; i < 6; i++) outline.push(at(half(FOOT) * (i / 3 - 1), FOOT, -0.0015));
  const edge = cord(thread(outline, 60, true), 0.0034, { closed: true, sides: 5, twist: 0.7, tint: (u) => (Math.floor(u * 60) % 2 ? tone(0x9a7b46) : tone(0x6f5530)) });
  const tie = strap(girth(form, () => form.middle.y + 0.026, 0.0025, 34, 1.32, TURN - 1.32), 0.009, 0.0022, { tint: () => tone(0x4b3118) });
  cutEars(edge, form.ears, 0.001);
  const drawn = paintings.get(c.main);
  const made = drawn ?? ((): [THREE.DataTexture, THREE.DataTexture] => {
    const [WIDE, HIGH] = [192, 256];
    const [colour, rough] = [new Uint8Array(WIDE * HIGH * 4), new Uint8Array(WIDE * HIGH * 4)];
    const dot = new THREE.Color();
    for (let i = 0; i < HIGH; i++) {
      for (let k = 0; k < WIDE; k++) {
        const [u, v] = [(k + 0.5) / WIDE, (i + 0.5) / HIGH];
        const y = lerp(FOOT, TOP, v);
        const x = (u * 2 - 1) * half(y);
        // Worn through at the edge and along the grain, down to the wood.
        const grain = Math.sin(x * 1500 + Math.sin(y * 160) * 2.5 + Math.sin(y * 37 + x * 90) * 3);
        const bare = smoothstep(Math.abs(u * 2 - 1) ** 6 + 0.3 * grain + 0.42 * Math.sin(x * 210 + 1) * Math.sin(y * 170 + x * 40), 0.62, 0.8);
        dot.setRGB(...mark(x, y)).lerp(new THREE.Color(0x5a3a20), bare).multiplyScalar(0.9 + 0.12 * grain).convertLinearToSRGB();
        colour.set([dot.r * 255, dot.g * 255, dot.b * 255, 255], (i * WIDE + k) * 4);
        rough.set([0, 190 + 40 * bare + 14 * grain, 0, 255], (i * WIDE + k) * 4);
      }
    }
    const pictures = [colour, rough].map((data) => {
      const t = new THREE.DataTexture(data, WIDE, HIGH);
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = 4;
      t.needsUpdate = true;
      return t;
    }) as [THREE.DataTexture, THREE.DataTexture];
    pictures[0].colorSpace = THREE.SRGBColorSpace;
    return pictures;
  })();
  paintings.set(c.main, made);
  const [map, roughnessMap] = made;
  const painted = kit.own(new THREE.MeshStandardMaterial({ map, roughnessMap, side: THREE.DoubleSide }));
  return { parts: [kit.sew([face], painted), kit.sew([...lips, edge, tie, ...knot(form, form.middle.y + 0.026, 0.011, 0.06, () => tone(0x4b3118))], stuffMaterial('wood', 0xffffff, { side: THREE.DoubleSide, worn: 0x4a3018, roughness: 0.75 }))] };
};

/** A strip of black silk tied round the head, with holes to see through. */
const band: Fitted = (kit, c, form) => {
  const tint = (u: number, v: number): number => 1 + 0.25 * Math.sin(v * 14 + Math.sin(u * 40) * 2) * smoothstep(Math.abs(u - 0.5), 0.0, 0.28) ** 2;
  const wrap = cloth(56, 7, (u, v) => {
    const a = u * TURN;
    const back = smoothstep((1 - Math.cos(a)) / 2, 0.15, 0.85);
    // Wide over the eyes, a dip for the bridge of the nose, gathered to a cord behind.
    const [low, high] = [lerp(-0.031 + 0.012 * bump(Math.sin(a), 0.16) * (Math.cos(a) > 0 ? 1 : 0), 0.008, back), lerp(0.034 - 0.005 * bump(Math.sin(a), 0.16) * (Math.cos(a) > 0 ? 1 : 0), 0.027, back)];
    const y = form.middle.y + lerp(low, high, v);
    return form.round(a, y, 0.0035 + back * 0.0022 * Math.abs(Math.sin(v * 9)) + 0.0009 * Math.sin(v * 7 + a * 9) * back);
  }, { closed: true, tint });
  const holes = cutOut(wrap, (p) => Math.min(...form.eyes.map((eye) => offEye(eye, p, 0.0272, 0.0205))));
  cutEars(wrap, form.ears);
  const hems = holes.map((line) => cord(thread(line.filter((_, i) => i % 3 === 0), 30, true), 0.0013, { closed: true, sides: 4, tint: () => 0.7 }));
  const rows = holes.map((line) => {
    const smooth = thread(line.filter((_, i) => i % 3 === 0), 40, true);
    const eye = form.eyes.reduce((best, e) => (e.at.distanceTo(smooth[0]!) < best.at.distanceTo(smooth[0]!) ? e : best));
    return stitches(smooth.map((q) => {
      const p = form.onHead(q.clone().add(q.clone().sub(eye.at).setLength(0.0034)), 0.0043);
      return { p, n: form.headNormal(p) };
    }), { closed: true, tint: 3, length: 0.0032, gap: 0.0026, wide: 0.0011 });
  });
  const cloths = stuffMaterial('canvas', dyed(c.main, 0.8, 0.75), { side: THREE.DoubleSide, roughness: 0.72 });
  return {
    parts: [kit.sew([wrap, ...hems, ...rows, ...knot(form, form.middle.y + 0.018, 0.017, 0.075, () => 0.95)], cloths)],
  };
};

/** A bandana over the muzzle, printed with dots, folded along its top and knotted behind. */
const bandana: Fitted = (kit, c, form) => {
  const [red, pale] = [tone(dyed(c.main, 0.9, 0.8)), tone(dyed(c.accent, 0.5, 0.9))];
  const COLUMNS = 48;
  const ROWS = 14;
  // More of the columns in front, where the muzzle is long and narrow.
  const round = (u: number): number => Math.sign(u - 0.5) * Math.PI * Math.abs(u * 2 - 1) ** 1.5;
  const eyes = form.middle.y;
  const hang: number[][] = [];
  const high = (a: number): number => {
    const front = Math.cos(a / 2) ** 2;
    return lerp(eyes + 0.002, eyes - 0.032 + 0.016 * bump(a, 0.22), smoothstep(front, 0.05, 0.75));
  };
  const deep = (a: number): number => lerp(0.02, 0.168, smoothstep(Math.cos(a / 2) ** 2, 0.12, 1) ** 1.6);
  for (let i = 0; i <= COLUMNS; i++) {
    const a = round(i / COLUMNS);
    let widest = 0;
    hang.push(Array.from({ length: ROWS + 1 }, (_, k) => {
      const v = k / ROWS;
      const y = high(a) - deep(a) * v;
      const p = form.round(a, y, 0.0055 + 0.007 * smoothstep(Math.cos(a), 0.6, 0.95));
      const skin = Math.hypot(p.x, p.z - form.middle.z);
      // It hangs from the furthest out it has been, and falls in a little.
      widest = Math.max(skin, widest - 0.0032 * smoothstep(v, 0.3, 0.8));
      return widest + 0.004 * v * v * Math.sin(a * 11) * smoothstep(v, 0.35, 1);
    }));
  }
  // Hanging cloth does not follow every hollow round the jaw.
  for (let pass = 0; pass < 3; pass++) for (let k = 4; k <= ROWS; k++) for (let i = 1; i < COLUMNS; i++) hang[i]![k] = Math.max(hang[i]![k]!, (hang[i - 1]![k]! + hang[i + 1]![k]!) / 2);
  const sheet = cloth(COLUMNS, ROWS, (u, v) => {
    const [i, k] = [Math.round(u * COLUMNS), ROWS - Math.round(v * ROWS)];
    const a = round(u);
    const r = hang[i]![k]!;
    return new THREE.Vector3(Math.sin(a) * r, high(a) - (deep(a) * k) / ROWS, form.middle.z + Math.cos(a) * r);
  });
  const hem = cord(Array.from({ length: COLUMNS + 1 }, (_, i) => {
    const a = round(i / COLUMNS);
    return new THREE.Vector3(Math.sin(a) * hang[i]![0]!, high(a), form.middle.z + Math.cos(a) * hang[i]![0]!);
  }), 0.0034, { sides: 5, tint: () => red.map((x) => x * 0.9) as unknown as Tint });
  const cotton = stuffMaterial('canvas', 0xffffff, { side: THREE.DoubleSide, roughness: 0.88 });
  const prints = stuffMaterial('canvas', 0xffffff, { side: THREE.DoubleSide, roughness: 0.88 });
  printed(prints, red, pale);
  return { parts: [kit.sew([sheet], prints), kit.sew([hem, ...knot(form, eyes - 0.008, 0.017, 0.07, () => red)], cotton)] };
};

/** A cotton print over a cloth's own weave: dots in a diamond, by the metres of its texture coordinates. */
function printed(material: THREE.MeshStandardMaterial, ground: Tint, dot: Tint): void {
  const before = material.onBeforeCompile.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uGround = { value: new THREE.Vector3(...ground) };
    shader.uniforms.uDot = { value: new THREE.Vector3(...dot) };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPrint;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPrint = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPrint;\nuniform vec3 uGround;\nuniform vec3 uDot;')
      .replace(
        '#include <color_fragment>',
        `{
          vec2 at = vPrint / 0.026;
          vec2 one = fract( at ) - 0.5;
          vec2 two = fract( at + 0.5 ) - 0.5;
          float soft = max( fwidth( at.x ), fwidth( at.y ) ) + 0.02;
          float near = min( length( one ), length( two ) );
          float ink = 1.0 - smoothstep( 0.13 - soft, 0.13 + soft, near );
          ink *= smoothstep( 0.03, 0.03 + soft, near );
          diffuseColor.rgb *= mix( uGround, uDot, ink );
        }
        #include <color_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'worn-print';
}

/** A patch of worked leather over one eye, on a strap round the head. */
const eyepatch: Fitted = (kit, c, form) => {
  const eye = form.eyes.reduce((best, e) => (e.at.x > best.at.x ? e : best));
  const out = form.headNormal(form.onHead(eye.at.clone()));
  const side = UP.clone().cross(out).normalize();
  const up = out.clone().cross(side);
  const [W, H] = [0.031, 0.029];
  const at = (a: number, t: number, over = 0): THREE.Vector3 => {
    // A shield: flat along the brow, round below.
    const y = Math.sin(a) * H * (Math.sin(a) > 0 ? 0.8 : 1.15);
    const p = eye.at.clone().addScaledVector(side, Math.cos(a) * W * t).addScaledVector(up, y * t + 0.002);
    return form.onHead(p, 0.003 + over + 0.012 * (1 - t * t) ** 0.8);
  };
  const lid = cloth(24, 5, (u, v) => at(u * TURN, 1 - v), { closed: true, tint: (_, v) => 1 + 0.5 * v, wear: (_, v) => (v < 0.1 ? 0.4 : 0) });
  const edge = cord(Array.from({ length: 32 }, (_, i) => at((i / 32) * TURN, 1)), 0.0017, { closed: true, sides: 5, tint: () => 0.8 });
  const row = stitches(Array.from({ length: 40 }, (_, i) => ({ p: at((i / 40) * TURN, 0.86, 0.0004), n: out })), { closed: true, tint: tone(0x9a8468, 3), length: 0.0035, gap: 0.0028, wide: 0.0012 });
  // The strap climbs from the patch over the brow and passes under both ears.
  const tilt = (p: THREE.Vector3): number => clamp(eye.at.y + 0.006 + (eye.at.x - p.x) * 0.38 + (eye.at.z - p.z) * 0.12, form.middle.y - 0.02, form.crown.y - 0.058);
  const line = girth(form, tilt, 0.0025, 40);
  const strapping = strap(line, 0.008, 0.0018, { closed: true, tint: () => 1.15 });
  cutEars(strapping, form.ears, 0.0005);
  const brass = [0.05, Math.PI - 0.05].map((a) => {
    const p = at(a, 0.93, 0.0012);
    return new THREE.SphereGeometry(0.0021, 8, 5).translate(p.x, p.y, p.z);
  });
  return { parts: [kit.sew([lid, edge, strapping, row], stuffMaterial('leather', new THREE.Color(c.main).lerp(new THREE.Color(c.accent), 0.35).getHex(), { worn: 0x5c4128 })), kit.sew(brass, stuffMaterial('metal', 0xc9a058, { roughness: 0.35 }))] };
};

interface Specs {
  /** The glass, one an eye. */
  lenses: THREE.BufferGeometry[];
  rims: THREE.BufferGeometry[];
  bridge: THREE.BufferGeometry;
  arms: THREE.BufferGeometry[];
}

/**
 * Glasses for these eyes: a lens squarely before each, turned out as the eyes are and stood off until it
 * clears the face; a bridge that lies on the muzzle; and arms back along the head, hooked behind the ears.
 * `outline` is a lens's edge, with +x away from the nose.
 */
function specs(form: BodyForm, outline: readonly (readonly [number, number])[], { rim, arm, bow = 0.006, gap = 0.003, turn = 0.42, drop = 0, broad = 0 }: { rim: number; arm: number; bow?: number; gap?: number; turn?: number; drop?: number; broad?: number }): Specs {
  const made: Specs = { lenses: [], rims: [], bridge: new THREE.BufferGeometry(), arms: [] };
  const inner: THREE.Vector3[] = [];
  // The two eyes of a sculpt are not quite a pair; what sits on them is.
  const [wide, y, z] = [form.eyes.reduce((s, e) => s + Math.abs(e.at.x), 0) / form.eyes.length, form.middle.y, form.eyes.reduce((s, e) => s + e.at.z, 0) / form.eyes.length];
  for (const s of [1, -1]) {
    const out = new THREE.Vector3(s * turn, 0.02, 1).normalize();
    const across = UP.clone().cross(out).normalize().multiplyScalar(s);
    const high = out.clone().cross(across).multiplyScalar(s);
    const middle = new THREE.Vector3(s * wide, y - drop, z);
    const at = (x: number, h: number, over = 0): THREE.Vector3 => middle.clone().addScaledVector(across, x).addScaledVector(high, h).addScaledVector(out, over + bow * (1 - (x * x + h * h) / 0.0012));
    for (let i = 0; i < 60 && outline.some(([x, h]) => form.offHead(at(x, h)) < gap + rim); i++) middle.addScaledVector(out, 0.001);
    const edge = outline.map(([x, h]) => at(x, h));
    const count = outline.length;
    // Wire, or a moulded frame that reaches `broad` of the way in over the glass.
    made.rims.push(broad === 0 ? cord(edge, rim, { closed: true, sides: 6 }) : cloth(count, 5, (u, v) => {
      const [x, h] = outline[Math.round(u * count) % count]!;
      const [k, over] = ([[1 - broad, -rim * 0.4], [0.99, -rim * 0.6], [1.03, 0], [0.99, rim * 0.6], [1 - broad, rim * 0.6], [1 - broad, -rim * 0.4]] as const)[Math.round(v * 5)]!;
      return at(x * k, h * k, over);
    }, { closed: true, flip: s < 0 }));
    made.lenses.push(cloth(count, 2, (u, v) => {
      const [x, h] = outline[Math.round(u * count) % count]!;
      return at(x * (1 - v), h * (1 - v));
    }, { closed: true, flip: s < 0 }));
    const near = outline.reduce((best, o) => (o[0] - o[1] * 0.35 < best[0] - best[1] * 0.35 ? o : best));
    inner.push(at(near[0], near[1]));
    const far = outline.reduce((best, o) => (o[0] + o[1] * 0.5 > best[0] + best[1] * 0.5 ? o : best));
    const hinge = at(far[0], far[1]);
    // Back along the temple, over where the ear starts, and down behind it.
    const ear = form.ears.find((e) => e.side === s);
    const behind = ear ? form.crown.z - 0.075 : form.middle.z - 0.06;
    const line = [hinge, ...[0.3, 0.6, 0.85, 1].map((t) => {
      const q = new THREE.Vector3(s * 0.1, lerp(hinge.y, form.crown.y - 0.045, t), lerp(hinge.z - 0.015, behind + 0.022, t));
      return outward(form, q, s, arm + 0.0036);
    }), outward(form, new THREE.Vector3(s * 0.1, form.crown.y - 0.062, behind), s, arm + 0.0034)];
    made.arms.push(cord(thread(line, 22), arm, { sides: 5 }));
  }
  const [a, b] = inner as [THREE.Vector3, THREE.Vector3];
  made.bridge = cord(thread([a, ...[0.25, 0.5, 0.75].map((t) => {
    const p = a.clone().lerp(b, t);
    p.y += 0.004 * Math.sin(t * Math.PI);
    // Down on to the bone, from in front of it.
    p.z += 0.05;
    while (form.offHead(p) > rim + 0.0012 && p.z > form.middle.z) p.z -= 0.001;
    return p;
  }), b], 14), rim, { sides: 6 });
  return made;
}

/** In from the side to the skin of the head, at a height and a depth. */
function outward(form: BodyForm, p: THREE.Vector3, side: number, off: number): THREE.Vector3 {
  const q = p.clone();
  while (form.offHead(q) > off && form.ears.every((ear) => ear.outside(q) > off) && q.x * side > 0.01) q.x -= side * 0.001;
  return q;
}

const oval = (count: number, wide: number, high = wide): [number, number][] => Array.from({ length: count }, (_, i) => [Math.cos((i / count) * TURN) * wide, Math.sin((i / count) * TURN) * high]);

/** Glass with the sky in it. A colour is a film over what is behind, so clear glass is black: it only shines. */
const glassOf = (kit: Kit, color: number, opacity: number, options: THREE.MeshPhysicalMaterialParameters = {}): THREE.MeshPhysicalMaterial =>
  kit.own(new THREE.MeshPhysicalMaterial({ color, roughness: 0.04, metalness: 0, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.6, ...options }));

const pane = (kit: Kit, lenses: THREE.BufferGeometry[], material: THREE.Material): THREE.Mesh => {
  const mesh = kit.sew(lenses, material);
  mesh.castShadow = false;
  mesh.renderOrder = 2;
  return mesh;
};

/** Round frames of black acetate with brass at the hinges. */
const round: Fitted = (kit, c, form) => {
  const made = specs(form, oval(28, 0.0295), { rim: 0.0026, arm: 0.0019, drop: 0.001 });
  const hinges = made.arms.map((g) => {
    const p = new THREE.Vector3().fromBufferAttribute(g.getAttribute('position'), 0);
    return dye(new THREE.SphereGeometry(0.0026, 8, 5).translate(p.x, p.y, p.z), tone(0xc9a058));
  });
  const acetate = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16 }));
  const black = tone(dyed(c.main, 0.6, 0.55));
  for (const g of [...made.rims, made.bridge, ...made.arms]) dye(g, black);
  return { parts: [kit.sew([...made.rims, made.bridge, ...made.arms, ...hinges], acetate), pane(kit, made.lenses, glassOf(kit, 0x000000, 0.13))] };
};

/** Two stars of moulded pink plastic, dark enough to be sunglasses and clear enough to wear. */
const star: Fitted = (kit, c, form) => {
  // A star with its points rounded, and flat enough towards the nose to leave it room.
  const outline = Array.from({ length: 40 }, (_, i): [number, number] => {
    const a = (i / 40) * TURN + Math.PI / 2;
    const t = Math.abs((((i / 40) * 5) % 1) * 2 - 1);
    const r = lerp(0.0255, 0.043, smoothstep(t, 0.0, 1) ** 1.5 * 0.4 + t ** 1.25 * 0.6);
    const x = Math.cos(a) * r;
    return [x < 0 ? x * 0.82 : x, Math.sin(a) * r];
  });
  const made = specs(form, outline, { rim: 0.0036, arm: 0.0023, bow: 0.004, broad: 0.2, turn: 0.6, gap: 0 });
  const plastic = kit.own(new THREE.MeshPhysicalMaterial({ color: dyed(c.main, 0.95, 0.8), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 }));
  return { parts: [kit.sew([...made.rims, made.bridge, ...made.arms], plastic), pane(kit, made.lenses, glassOf(kit, dyed(c.main, 0.9, 0.42), 0.42))] };
};

/** Gold wire, green glass darker at the top, a bar across the brow. */
const aviator: Fitted = (kit, c, form) => {
  const outline = Array.from({ length: 36 }, (_, i): [number, number] => {
    const a = (i / 36) * TURN;
    const [x, y] = [Math.cos(a), Math.sin(a)];
    // A teardrop, straight along the brow and wider at the outside corner.
    return [x * (0.0345 - 0.003 * y) - y * 0.0035, y > 0 ? y * 0.0215 * (1 - 0.1 * y) : y * (0.034 + 0.005 * x)];
  });
  const made = specs(form, outline, { rim: 0.0014, arm: 0.0012, drop: 0.002, turn: 0.58, gap: 0.0015 });
  const at = (g: THREE.BufferGeometry, k: number): THREE.Vector3 => {
    const p = g.getAttribute('position');
    const sum = new THREE.Vector3();
    for (let i = 0; i < 6; i++) sum.add(new THREE.Vector3().fromBufferAttribute(p, k * 7 + i));
    return sum.divideScalar(6);
  };
  const [left, right] = [at(made.rims[0]!, 12), at(made.rims[1]!, 12)];
  const bar = [left, left.clone().lerp(right, 0.25), left.clone().lerp(right, 0.5), left.clone().lerp(right, 0.75), right].map((p, i) => {
    if (i % 4) while (form.offHead(p) < 0.003) p.z += 0.001;
    return p;
  });
  for (const g of made.lenses) {
    const [p, paint] = [g.getAttribute('position'), g.getAttribute('color') as THREE.BufferAttribute];
    for (let i = 0; i < p.count; i++) {
      const t = 0.5 + 1.1 * smoothstep(form.middle.y - p.getY(i), -0.02, 0.03);
      paint.setXYZ(i, t, t, t);
    }
  }
  return { parts: [kit.sew([...made.rims, made.bridge, ...made.arms, cord(thread(bar, 12), 0.0012, { sides: 5 })], stuffMaterial('metal', dyed(c.accent, 0.85, 1.1), { roughness: 0.25, grain: 0.2 })), pane(kit, made.lenses, glassOf(kit, dyed(c.main, 1.6, 0.9), 0.78, { vertexColors: true, roughness: 0.05 }))] };
};

/** Flying goggles: brass cups on leather pads, blue glass, a strap with a buckle round the head. */
const goggles: Fitted = (kit, c, form) => {
  const parts: THREE.BufferGeometry[] = [];
  const brass: THREE.BufferGeometry[] = [];
  const lenses: THREE.BufferGeometry[] = [];
  const R = 0.0295;
  const [wide, z] = [form.eyes.reduce((s, e) => s + Math.abs(e.at.x), 0) / form.eyes.length, form.eyes.reduce((s, e) => s + e.at.z, 0) / form.eyes.length];
  const sides: THREE.Vector3[] = [];
  for (const s of [1, -1]) {
    const out = new THREE.Vector3(s * 0.55, 0.03, 1).normalize();
    const side = UP.clone().cross(out).normalize();
    const high = out.clone().cross(side);
    const middle = new THREE.Vector3(s * wide, form.middle.y + 0.001, z);
    const rim = (a: number, r: number, over: number): THREE.Vector3 => middle.clone().addScaledVector(side, Math.cos(a) * r).addScaledVector(high, Math.sin(a) * r).addScaledVector(out, over);
    let stand = 0.01;
    while (stand < 0.06 && Array.from({ length: 24 }, (_, i) => form.offHead(rim((i / 24) * TURN, R, stand))).some((d) => d < 0.007)) stand += 0.001;
    /** From the skin out to the brass ring: the pad follows the face, and the ring is flat. */
    parts.push(cloth(26, 4, (u, v) => {
      const a = u * TURN;
      const ring = rim(a, R + 0.0015, stand);
      const skin = form.onHead(rim(a, R + 0.0055, stand * 0.4), 0.001);
      return skin.lerp(ring, smoothstep(v, 0.1, 1)).addScaledVector(rim(a, 1, 0).sub(rim(a, 0, 0)), 0.0045 * Math.sin(Math.min(1, v * 1.7) * Math.PI));
    }, { closed: true, tint: (_, v) => 1 - 0.35 * v, wear: (_, v) => (Math.abs(v - 0.3) < 0.12 ? 0.42 : 0) }));
    brass.push(cloth(26, 5, (u, v) => {
      const [r, over] = ([[R + 0.0035, -0.004], [R + 0.004, 0.003], [R + 0.0025, 0.0065], [R - 0.001, 0.0065], [R - 0.0025, 0.003], [R - 0.0025, 0.001]] as const)[Math.round(v * 5)]!;
      return rim(u * TURN, r, stand + over);
    }, { closed: true, tint: (u, v) => (v < 0.3 ? 0.85 + 0.15 * Math.cos(u * TURN * 24) : 1) }));
    lenses.push(cloth(26, 2, (u, v) => rim(u * TURN, (R - 0.0015) * (1 - v), stand + 0.0035 + 0.0035 * (1 - (1 - v) ** 2)), { closed: true }));
    sides.push(rim(s > 0 ? 0 : Math.PI, R + 0.004, stand - 0.002));
  }
  const high = (p: THREE.Vector3): number => form.middle.y + 0.004 + 0.024 * smoothstep(z - 0.03 - p.z, 0, 0.12);
  parts.push(strap(girth(form, () => form.middle.y + 0.006, 0.0025, 14, -0.42, 0.42), (t) => 0.009 + 0.007 * Math.abs(t * 2 - 1), 0.003, { tint: () => 0.85 }));
  const rear = girth(form, high, 0.0025, 28, 0.98, TURN - 0.98);
  const line = [{ p: sides[0]!, n: rear[0]!.n }, ...rear, { p: sides[1]!, n: rear.at(-1)!.n }];
  const strapping = strap(line, 0.017, 0.0024, { tint: (_, v) => (v > 0.15 && v < 0.85 ? 0.75 : 1), wear: (u) => 0.3 * Math.abs(Math.sin(u * 19)) });
  cutEars(strapping, form.ears, 0.0005);
  const at = rear[4]!;
  const ahead = rear[5]!.p.clone().sub(at.p).normalize();
  const down = ahead.clone().cross(at.n).normalize();
  const place = (x: number, y: number): THREE.Vector3 => at.p.clone().addScaledVector(ahead, x).addScaledVector(down, y).addScaledVector(at.n, 0.0035);
  brass.push(cord(thread([place(-0.007, -0.0105), place(0.007, -0.0105), place(0.007, 0.0105), place(-0.007, 0.0105)], 20, true), 0.0013, { closed: true, sides: 5 }));
  return {
    parts: [kit.sew([...parts, strapping], stuffMaterial('leather', dyed(c.accent, 0.8, 0.95), { worn: 0x8a5a30 })), kit.sew(brass, stuffMaterial('metal', 0xc49a52, { roughness: 0.32 })), pane(kit, lenses, glassOf(kit, dyed(c.main, 0.8, 0.2), 0.3))],
  };
};

/** A strip of the face, a set distance off it: what a wrapped visor or a diving mask's glass is. */
function shield(form: BodyForm, half: number, low: (x: number) => number, high: (x: number) => number, off: (x: number, v: number) => number): (u: number, v: number) => THREE.Vector3 {
  return (u, v) => {
    const a = (u * 2 - 1) * half;
    return form.round(a, form.middle.y + lerp(low(a), high(a), v), off(a, v));
  };
}

/** One pane of mirrored glass round both eyes, lit along its edges. */
const visor: Fitted = (kit, c, form) => {
  // Flatter than the face it covers, so that it is one curve and not two eyes and a nose.
  const lens = shield(form, 1.12, (a) => -0.024 + 0.011 * bump(a, 0.25), (a) => 0.027 - 0.005 * Math.abs(a), () => 0.013);
  const smooth = (u: number, v: number): THREE.Vector3 => [-0.12, -0.06, 0, 0.06, 0.12].reduce((sum, d) => sum.add(lens(clamp(u + d * 4 * u * (1 - u), 0, 1), v)), new THREE.Vector3()).divideScalar(5);
  const clear = (u: number, v: number): THREE.Vector3 => {
    const p = smooth(u, v);
    return form.offHead(p) < 0.0095 ? form.onHead(p, 0.0095) : p;
  };
  const glass = cloth(36, 6, (u, v) => clear(u, v));
  const edge = (v: number): THREE.Vector3[] => Array.from({ length: 37 }, (_, i) => clear(i / 36, v));
  const [neon, pink] = [c.main, c.accent].map((color) => kit.own(new THREE.MeshStandardMaterial({ color: 0x101010, emissive: color, emissiveIntensity: 1.5, roughness: 0.4 })));
  const body: THREE.BufferGeometry[] = [];
  for (const v of [0, 1]) body.push(cord(edge(v), 0.0026, { sides: 6 }));
  const [first, last] = [clear(0, 0.5), clear(1, 0.5)];
  // A gasket on the skin behind the glass, and pods where the band joins it.
  body.push(...[0, 1].map((u) => cord([clear(u, 0), clear(u, 0.5), clear(u, 1)], 0.0036, { sides: 6 })));
  const high = (p: THREE.Vector3): number => form.middle.y + 0.002 + 0.028 * smoothstep(form.middle.z + 0.07 - p.z, 0, 0.1);
  const rear = girth(form, high, 0.0025, 26, 1.22, TURN - 1.22);
  const strapping = strap([{ p: last, n: rear[0]!.n }, ...rear, { p: first, n: rear.at(-1)!.n }], 0.013, 0.003, {});
  cutEars(strapping, form.ears, 0.0005);
  const rubber = kit.own(new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.6 }));
  const mirror = kit.own(new THREE.MeshPhysicalMaterial({ color: dyed(c.main, 0.8, 0.35), roughness: 0.07, metalness: 0.75, transparent: true, opacity: 0.82, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.5 }));
  return {
    parts: [
      pane(kit, [glass], mirror),
      kit.sew([...body, strapping], rubber),
      kit.sew([cord(edge(1).map((p) => form.onHead(p, form.offHead(p) + 0.0022)), 0.0011, { sides: 4 })], neon!),
      kit.sew([cord(edge(0).map((p) => form.onHead(p, form.offHead(p) + 0.0022)), 0.0011, { sides: 4 })], pink!),
    ],
    animate: ({ time }) => {
      neon!.emissiveIntensity = 1.5 + 0.35 * Math.sin(time * 2.6);
      pink!.emissiveIntensity = 1.5 + 0.35 * Math.sin(time * 2.6 + 2);
    },
  };
};

/** A diving mask sealed to the face by its skirt, and a snorkel up the side to the mouth. */
const snorkel: Fitted = (kit, c, form) => {
  const HALF = 1.2;
  // Round the brow, down the cheeks and up over the bridge of the nose.
  const edge = (t: number): [number, number] => {
    const [x, y] = [Math.cos(t), Math.sin(t)];
    const a = HALF * Math.sign(x) * Math.abs(x) ** 0.72;
    return [a, y > 0 ? 0.037 * Math.abs(y) ** 0.75 : -0.037 * Math.abs(y) ** 0.75 + 0.02 * bump(a, 0.22)];
  };
  const place = (t: number, k: number, off: number): THREE.Vector3 => {
    const [a, y] = edge(t);
    return form.round(a * k, form.middle.y + 0.003 + y * k, off);
  };
  const ROUND = 40;
  const skirt = cloth(ROUND, 3, (u, v) => place(u * TURN, 1 - 0.09 * v, 0.0012 + 0.0195 * smoothstep(v, 0, 0.9)), { closed: true, flip: true, tint: () => tone(0x1b1d20) });
  const frame = [0.0215, 0.0165].map((off, i) => cord(Array.from({ length: ROUND }, (_, k) => place((k / ROUND) * TURN, 0.9, off)), i ? 0.0034 : 0.0042, { closed: true, sides: 6, tint: () => (i ? tone(0x1b1d20) : tone(dyed(c.main, 0.95, 0.85))) }));
  const lens = cloth(ROUND, 5, (u, v) => place(u * TURN, 0.89 * (1 - v), 0.0215), { closed: true });
  const high = (p: THREE.Vector3): number => form.middle.y + 0.004 + 0.026 * smoothstep(form.middle.z + 0.06 - p.z, 0, 0.12);
  const rear = girth(form, high, 0.0025, 28, 1.14, TURN - 1.14);
  const strapping = strap(rear, 0.015, 0.003, { tint: () => tone(0x1b1d20) });
  cutEars(strapping, form.ears, 0.0005);
  // The tube: from the corner of the mouth, back along the cheek, up beside the ear and a little over it.
  const [x, eye] = [-1, form.middle.y];
  const mouth = form.round(x * 0.3, eye - 0.098, 0.004);
  const cheek = form.round(x * 1.0, eye - 0.075, 0.02);
  const temple = form.round(x * 1.55, eye + 0.004, 0.0185);
  const tip = form.ears.find((ear) => ear.side === x)?.tip ?? new THREE.Vector3(x * 0.1, eye + 0.22, form.middle.z);
  const top = new THREE.Vector3(x * (Math.abs(tip.x) + 0.052), tip.y + 0.01, temple.z - 0.05);
  const path = thread([mouth, mouth.clone().lerp(cheek, 0.5).add(new THREE.Vector3(x * 0.012, -0.004, 0)), cheek, temple, temple.clone().lerp(top, 0.5).add(new THREE.Vector3(x * 0.004, 0, 0.004)), top], 26);
  const blue = tone(dyed(c.accent, 0.9, 0.8));
  const tube = cord(path, 0.0088, { sides: 8, tint: (u) => (u > 0.86 ? tone(dyed(c.main, 0.95, 0.85)) : u < 0.2 ? tone(0x1b1d20, 0.8 + 0.6 * Math.abs(Math.sin(u * 150))) : blue) });
  const ring = cord(Array.from({ length: 14 }, (_, i) => {
    const ahead = path.at(-1)!.clone().sub(path.at(-2)!).normalize();
    const side = ahead.clone().cross(FACING).normalize();
    return top.clone().addScaledVector(side, Math.cos((i / 14) * TURN) * 0.0082).addScaledVector(ahead.clone().cross(side), Math.sin((i / 14) * TURN) * 0.0082);
  }), 0.0018, { closed: true, sides: 5, tint: () => tone(dyed(c.main, 0.95, 0.85)) });
  // A clip from the tube to the strap.
  const clip = cord([temple, form.round(x * 1.55, eye + 0.006, 0.003)], 0.0048, { sides: 6, tint: () => tone(0x1b1d20) });
  const rubber = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, side: THREE.DoubleSide }));
  return { parts: [kit.sew([skirt, ...frame, strapping, tube, ring, clip], rubber), pane(kit, [lens], glassOf(kit, 0x000000, 0.16))] };
};

/** Whatever lies on the skin presses the hair under it flat. */
const pressing = (item: Fitted): Fitted => (kit, c, form) => {
  const made = item(kit, c, form);
  return { hair: flattenBy(kit.geometries), ...made };
};

export const FACES: Record<string, Fitted> = Object.fromEntries(Object.entries({ tribal, band, bandana, eyepatch, round, star, aviator, goggles, visor, snorkel }).map(([shape, item]) => [shape, pressing(item)]));
