import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** From the palm to the middle of the hammer's head, along the haft, in metres. */
export const HAMMER_REACH = 0.5;
/** Half the head's length, face to face, and half its width. */
export const HAMMER_HEAD = { long: 0.17, wide: 0.1 };

/**
 * The founder's hammer, in the hand's own frame (`HandRig`): the haft through the fist and out past the
 * thumb, the head across the end of it with a face the way the knuckles go. The palm is the origin.
 */
export function hammerGeometry(): { steel: THREE.BufferGeometry; gold: THREE.BufferGeometry; haft: THREE.BufferGeometry; faces: THREE.BufferGeometry } {
  const { long, wide } = HAMMER_HEAD;
  const flat = (g: THREE.BufferGeometry): THREE.BufferGeometry => (g.index ? g.toNonIndexed() : g);
  const merged = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    const whole = mergeGeometries(parts.map(flat).map((g) => g.translate(0, -0.03, 0.035)));
    for (const p of parts) p.dispose();
    return whole;
  };
  // Along the haft is +X; made there, so nothing else need know which way it lies.
  const round = (r0: number, r1: number, length: number, x: number, sides = 20): THREE.BufferGeometry => new THREE.CylinderGeometry(r1, r0, length, sides).rotateZ(-Math.PI / 2).translate(x, 0, 0);
  const slab = (x: number, y: number, z: number, at: number, bevel: number): THREE.BufferGeometry => new RoundedBoxGeometry(x, y, z, 3, bevel).translate(HAMMER_REACH, 0, at);

  const steel = merged([slab(wide * 1.7, wide * 1.7, long * 1.5, 0, 0.02), ...[-1, 1].map((s) => slab(wide * 1.95, wide * 1.95, long * 0.3, s * long * 0.88, 0.022))]);
  const gold = merged([
    ...[-1, 1].map((s) => slab(wide * 2.06, wide * 2.06, 0.022, s * long * 0.68, 0.008)),
    round(0.03, 0.044, 0.05, HAMMER_REACH - wide * 0.85 - 0.02),
    round(0.034, 0.02, 0.035, HAMMER_REACH + wide * 0.85 + 0.014),
    ...[0.09, 0.27].map((x) => round(0.0235, 0.0235, 0.012, x)),
    new THREE.SphereGeometry(0.034, 18, 12).translate(-0.17, 0, 0),
  ]);
  // Leather wound round the grip, and dark wood above it.
  const turns: THREE.BufferGeometry[] = [];
  for (let x = -0.13; x < 0.085; x += 0.021) turns.push(new THREE.TorusGeometry(0.0185, 0.0068, 7, 18).rotateY(Math.PI / 2).rotateZ(0.22).translate(x, 0, 0));
  const haft = merged([round(0.019, 0.019, 0.6, 0.13), ...turns]);
  // A plate on each side for the word.
  const plate = (): THREE.PlaneGeometry => new THREE.PlaneGeometry(long * 1.12, wide * 1.2);
  const faces = merged([1, -1].map((s) => plate().rotateY(Math.PI / 2).rotateX(s > 0 ? 0 : Math.PI).rotateZ((s * Math.PI) / 2).translate(HAMMER_REACH, s * (wide * 0.89 + 0.0015), 0)));
  return { steel, gold, haft, faces };
}

let word: THREE.Texture | null = null;

/** BAN, struck into the steel. Drawn once; nothing where there is no page to draw it. */
export function hammerWord(): THREE.Texture | null {
  if (word || typeof document === 'undefined') return word;
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [512, 320];
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.font = '900 236px Impact, "Arial Black", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 26;
  ctx.strokeStyle = '#2a1602';
  ctx.strokeText('BAN', 256, 172, 440);
  ctx.fillStyle = '#ffc94d';
  ctx.fillText('BAN', 256, 172, 440);
  word = new THREE.CanvasTexture(canvas);
  word.colorSpace = THREE.SRGBColorSpace;
  word.anisotropy = 4;
  return word;
}
