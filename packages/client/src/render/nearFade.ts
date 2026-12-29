import type * as THREE from 'three';

/** Metres from the eye at which somebody else is all there, and at which there is nothing of them left. */
export const NEAR_SOLID = 0.85;
export const NEAR_GONE = 0.35;

/** How much of a surface is drawn, `depth` metres in front of the eye. The shader's own line, for a test. */
export function nearShare(depth: number): number {
  const t = Math.min(1, Math.max(0, (depth - NEAR_GONE) / (NEAR_SOLID - NEAR_GONE)));
  return t * t * (3 - 2 * t);
}

/**
 * `gl_FragCoord.w` is one over the depth, in any material, so nothing has to be passed in. Pixels are left
 * out rather than blended: a see-through body shows its own far side and has to be sorted, and this costs a
 * comparison. The pattern is interleaved gradient noise, which has no rows to see.
 */
const FADE = /* glsl */ `
  {
    float kcShare = smoothstep(${NEAR_GONE.toFixed(2)}, ${NEAR_SOLID.toFixed(2)}, 1.0 / gl_FragCoord.w);
    if (kcShare < 1.0 && kcShare <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
  }
`;

const done = new WeakSet<THREE.Material>();

/**
 * Let everything on a body thin out as it comes up to the eyes, before it is first drawn: a program changed
 * later is one a headset waits for.
 */
export function fadeWhenNear(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) patch(material);
  });
}

function patch(material: THREE.Material): void {
  if (done.has(material)) return;
  done.add(material);
  const before = material.onBeforeCompile;
  const key = Object.hasOwn(material, 'customProgramCacheKey') ? material.customProgramCacheKey : null;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    // First thing in `main`, whatever the material is made of.
    shader.fragmentShader = shader.fragmentShader.replace(/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/, (main) => `${main}${FADE}`);
  };
  // Every one of these functions reads the same, and three.js tells programs apart by reading them.
  material.customProgramCacheKey = () => `${key ? key.call(material) : before.toString()}|near`;
}
