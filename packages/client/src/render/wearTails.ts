import * as THREE from 'three';

import { cloth, cord, dye, flattenBy, stuffMaterial, thread, tone, type Tint } from './wearCloth.js';
import { dyed, shade, type Fitted } from './wearKit.js';
import { trunkOf } from './wearTrunk.js';

/** What is worn on the tail: cut to its own measure (`Trunk.tail`), and bent by its own bones. */

const TURN = Math.PI * 2;
const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
/** Back along the tail (`tailOf`): it is clear of the hips below the first, and comes down to the ground past the other. */
const [HIGH, LOW] = [0.425, 0.155];

/** A knitted sock with a ribbed welt at each end. */
const stripe: Fitted = (kit, c, form) => {
  const { tail } = trunkOf(form);
  const [main, other] = [tone(dyed(c.main, 0.85, 0.85)), tone(c.accent === shade(c.main, -0.25) ? 0x2b211b : dyed(c.accent))];
  const STRIPES = 7;
  // Two rows a hair apart where the wool changes, so that a stripe has an edge.
  const rows = Array.from({ length: STRIPES }, (_, i) => [i + 0.02, i + 0.5, i + 0.98]).flat().map((r) => r / STRIPES);
  const height = (v: number): number => THREE.MathUtils.lerp(LOW + 0.014, HIGH - 0.014, v);
  const sock = cloth(26, rows.length - 1, (u, v) => {
    const row = rows[Math.round(v * (rows.length - 1))]!;
    return tail.at(u * TURN, height(row), 0.0042 + 0.0007 * Math.sin(row * STRIPES * TURN - 1.5)).p;
  }, { closed: true, tint: (_, v) => (Math.floor(rows[Math.round(v * (rows.length - 1))]! * STRIPES) % 2 ? other : main) });
  const welt = (from: number, to: number): THREE.BufferGeometry => {
    const profile = [[0, 0.001], [0, 0.007], [0.5, 0.0086], [1, 0.007], [1, 0.001]] as const;
    return cloth(64, profile.length - 1, (u, v) => {
      const [k, off] = profile[Math.round(v * (profile.length - 1))]!;
      return tail.at(u * TURN, THREE.MathUtils.lerp(from, to, k), off > 0.002 ? off + (Math.round(u * 64) % 2) * 0.0016 : off).p;
    }, { closed: true, tint: (u) => other.map((t) => t * (Math.round(u * 64) % 2 ? 1.06 : 0.7)) as unknown as Tint });
  };
  const wool = kit.cling([sock, welt(LOW, LOW + 0.028), welt(HIGH - 0.03, HIGH)], stuffMaterial('knit', 0xffffff), tail);
  return { parts: [wool], hair: flattenBy([wool.geometry]) };
};

/** Small lamps on a wire wound down the tail, each a little out of step with the next. */
const glow: Fitted = (kit, c, form) => {
  const { tail } = trunkOf(form);
  const LAMPS = 26;
  const wind = (t: number, off: number): ReturnType<typeof tail.at> => tail.at(-t * TURN * 4.6, THREE.MathUtils.lerp(HIGH, LOW + 0.005, t), off);
  const wire = kit.cling([
    cord(thread(Array.from({ length: 60 }, (_, i) => wind(i / 59, 0.0026).p), 90), 0.0024, { tint: () => tone(0x23382c) }),
    // The collar each lamp is screwed into.
    ...Array.from({ length: LAMPS }, (_, i) => {
      const { p, n } = wind((i + 0.5) / LAMPS, 0.003);
      return dye(new THREE.CylinderGeometry(0.0046, 0.0052, 0.009, 5, 1, true).translate(0, 0.0045, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), n)).translate(p.x, p.y, p.z), tone(0x1c2a22));
    }),
  ], kit.mat(0xffffff, { flatShading: false, vertexColors: true, roughness: 0.6 }), tail);
  const bulbs = Array.from({ length: LAMPS }, (_, i) => {
    const { p, n } = wind((i + 0.5) / LAMPS, 0.011);
    const pear = new THREE.SphereGeometry(0.0085, 8, 5).scale(1, 1.35, 1).translate(0, 0.007, 0);
    return dye(pear.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), n)).translate(p.x, p.y, p.z), tone(c.main));
  });
  const lit = kit.own(new THREE.MeshStandardMaterial({ color: c.main, emissive: c.main, emissiveIntensity: 0.95, roughness: 0.25 }));
  // A hot middle and a coloured rim, as a lamp of tinted glass has.
  const clock = { value: 0 };
  lit.onBeforeCompile = (shader) => {
    shader.uniforms.uLamps = clock;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vLamp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLamp = floor( position.y * 90.0 ) * 1.9 + floor( position.x * 40.0 );');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vLamp;\nuniform float uLamps;')
      .replace('#include <emissivemap_fragment>', `float facing = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
        totalEmissiveRadiance *= 0.75 + 0.35 * sin( uLamps * 2.6 + vLamp );
        totalEmissiveRadiance = mix( totalEmissiveRadiance, vec3( dot( totalEmissiveRadiance, vec3( 0.7 ) ) * 1.6 ), pow( facing, 6.0 ) * 0.5 );`);
  };
  lit.customProgramCacheKey = () => 'tail-lamps';
  const lamps = kit.cling(bulbs, lit, tail);
  lamps.castShadow = false;
  return { parts: [wire, lamps], hair: flattenBy([wire.geometry]), animate: ({ time }) => (clock.value = time % 1000) };
};

/** A satin ribbon tied round the tail: two full loops, a knot, and two ends cut to a swallow's tail. */
const bow: Fitted = (kit, c, form) => {
  const { tail } = trunkOf(form);
  const Y = 0.37;
  const satin = tone(dyed(c.main, 0.8, 0.85));
  const back = tone(dyed(shade(c.main, -0.1), 0.7, 0.75));
  const trim = tone(c.accent);
  // The knot is behind, where it is seen.
  const { p: knot, n: out } = tail.at(Math.PI, Y, 0.012);
  const across = v3(0, 1, 0).cross(out).normalize();
  const up = out.clone().cross(across).normalize();
  const place = (x: number, y: number, z: number): THREE.Vector3 => knot.clone().addScaledVector(across, x).addScaledVector(up, y).addScaledVector(out, z);
  const edge = (v: number, t: Tint): Tint => (Math.abs(v - 0.5) > 0.4 ? trim : t);
  const band = cloth(40, 6, (u, v) => {
    // Gathered towards the knot.
    const near = Math.exp(-(((u - 0.5) / 0.09) ** 2));
    return tail.at(u * TURN, Y + (v - 0.5) * 0.044 * (1 - near * 0.5), 0.0032 + near * 0.004 + 0.0012 * Math.sin(v * Math.PI) + 0.0011 * Math.sin(v * 19 + u * 11) * near).p;
  }, { closed: true, tint: (_, v) => edge(v, satin) });
  const parts = [band];
  for (const side of [-1, 1]) {
    // Out from the knot, round, and back to it: wide where it turns, gathered where it is tied.
    parts.push(cloth(22, 8, (u, v) => {
      const a = u * TURN;
      const k = 0.5 - 0.5 * Math.cos(a);
      const half = (v - 0.5) * THREE.MathUtils.lerp(0.016, 0.062, k ** 0.7);
      const crease = 0.0035 * Math.sin(v * 21) * (1 - k);
      return place(side * (0.004 + 0.088 * k), half + 0.018 * k, 0.012 + 0.026 * Math.sin(a) * k ** 0.5 + 0.006 * k + crease - half * half * 5);
    }, { flip: side < 0, tint: (_, v) => edge(v, satin) }));
    // An end, falling and turning over once.
    parts.push(cloth(8, 12, (u, v) => {
      const t = 1 - v;
      const half = (u - 0.5) * THREE.MathUtils.lerp(0.014, 0.044, Math.min(1, t * 2));
      const cut = t > 0.99 ? -Math.abs(u - 0.5) * 0.05 + 0.012 : 0;
      return place(side * (0.006 + 0.04 * t + 0.008 * Math.sin(t * 5)) + half, -0.006 - 0.115 * t + cut, 0.006 + 0.016 * Math.sin(t * 6.2 + side) * (1 - t * 0.4) + 0.006 * t + half * side * 0.25);
    }, { tint: (u) => (Math.abs(u - 0.5) > 0.4 ? trim : back) }));
  }
  parts.push(cloth(16, 8, (u, v) => {
    const a = u * TURN;
    const fold = 1 + 0.05 * Math.sin(a * 6);
    return place(Math.sin(a) * 0.0145 * fold, (v - 0.5) * 0.034, 0.014 + Math.cos(a) * 0.0135 * fold + 0.004 * Math.sin(v * Math.PI));
  }, { closed: true, tint: () => satin.map((t) => t * 1.08) as unknown as Tint }));
  const ribbon = kit.own(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, sheen: 0.6, sheenRoughness: 0.35, sheenColor: new THREE.Color(c.accent), side: THREE.DoubleSide }));
  const tied = kit.cling(parts, ribbon, tail);
  const under = kit.geo(band.clone());
  return { parts: [tied], hair: flattenBy([under]) };
};

export const TAILS: Record<string, Fitted> = { stripe, glow, bow };
