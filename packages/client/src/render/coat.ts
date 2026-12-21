import * as THREE from 'three';

import { fbm, valueNoise } from './noise.js';

/**
 * What an animal is covered in: fur, scales, feathers, smooth skin or cloth.
 *
 * The sculpts carry a handful of flat colours and nothing else, so a kangaroo and a frog were both
 * painted plastic, and close to — which is where tag is played — plastic is all they looked like.
 * The sculpts have no texture coordinates to paint into, and need none: a coat is the same stuff all
 * over, so it is laid on by where a point is on the body *at rest* (the bind pose, before the bones
 * move it), which carries it along with the skin through every stride.
 */
export type Coat = 'fur' | 'scales' | 'feathers' | 'skin' | 'cloth';

const COATS: Readonly<Record<string, Coat>> = {
  human: 'cloth',
  frog: 'skin',
  shark: 'skin',
  penguin: 'feathers',
  raptor: 'scales',
  dragon: 'scales',
};

export function coatOf(animalId: string): Coat {
  return COATS[animalId] ?? 'fur';
}

/** How each coat is laid: metres a tile covers, how deep its shading and relief are, and its fuzz. */
const LAY: Readonly<Record<Coat, { tile: number; shade: number; relief: number; fuzz: number; roughness: number }>> = {
  fur: { tile: 0.3, shade: 0.4, relief: 0.0016, fuzz: 0.55, roughness: 0.92 },
  scales: { tile: 0.3, shade: 0.34, relief: 0.004, fuzz: 0.08, roughness: 0.5 },
  feathers: { tile: 0.36, shade: 0.3, relief: 0.003, fuzz: 0.25, roughness: 0.62 },
  skin: { tile: 0.42, shade: 0.24, relief: 0.0012, fuzz: 0.05, roughness: 0.32 },
  cloth: { tile: 0.12, shade: 0.2, relief: 0.0012, fuzz: 0.2, roughness: 0.95 },
};

export const COAT_SIZE = 256;

/** One tile of a coat as a height, 0..1, wrapping at its edges. V runs the way the hair lies. */
export function coatHeight(coat: Coat, u: number, v: number): number {
  switch (coat) {
    case 'fur': {
      // Strands, fine across and short along, in tufts: each tuft leans its own way and ends in a
      // point of its own, and that is the difference between fur and wood grain.
      const tuft = fbm(u, v, { octaves: 2, frequency: 9, lacunarity: 2, gain: 0.5 }, 3);
      const x = u + (tuft - 0.5) * 0.02;
      const y = v + tuft * 0.12;
      const strand = lattice(x, y, 150, 14, 1) * 0.5 + lattice(x, y, 74, 9, 2) * 0.5;
      return strand * 0.8 + tuft * 0.2;
    }
    case 'scales':
      return overlapping(u, v, 14, 0.62);
    case 'feathers':
      return overlapping(u, v, 12, 1) * 0.8 + lattice(u, v, 96, 12, 4) * 0.2;
    case 'cloth': {
      const weave = Math.sin(u * Math.PI * 2 * 32) * Math.sin(v * Math.PI * 2 * 32);
      return 0.5 + weave * 0.3 + (valueNoise(u * 64, v * 64, 64, 5) - 0.5) * 0.4;
    }
    case 'skin':
      return fbm(u, v, { octaves: 5, frequency: 9, lacunarity: 2, gain: 0.55 }, 6);
  }
}

/** Value noise with its own number of cells each way, so it can be long and thin and still wrap. */
function lattice(u: number, v: number, across: number, along: number, seed: number): number {
  const x = u * across;
  const y = v * along;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const cell = (cx: number, cy: number): number => valueNoise(((cx % across) + across) % across, ((cy % along) + along) % along, 4096, seed);
  const ease = (t: number): number => t * t * (3 - 2 * t);
  const fx = ease(x - x0);
  const fy = ease(y - y0);
  const near = cell(x0, y0) + (cell(x0 + 1, y0) - cell(x0, y0)) * fx;
  const far = cell(x0, y0 + 1) + (cell(x0 + 1, y0 + 1) - cell(x0, y0 + 1)) * fx;
  return near + (far - near) * fy;
}

/** Rows (an even number, or the tile's edge misses by half a plate) of rounded plates, each row half a plate along from the last and lying over the next. */
function overlapping(u: number, v: number, rows: number, length: number): number {
  let top = 0;
  const y = v * rows;
  for (let k = 0; k < 2; k++) {
    const row = Math.floor(y) - k;
    const x = u * rows + ((((row % 2) + 2) % 2) === 0 ? 0 : 0.5);
    const across = (x - Math.floor(x) - 0.5) * 2;
    const down = (y - row) / (1 + length * 0.55);
    // Inside a plate: a rounded tip at the bottom, straight sides above it.
    const tip = down > 0.5 ? Math.hypot(across, (down - 0.5) * 2) : Math.abs(across);
    if (tip < 1) top = Math.max(top, k === 0 ? 0.35 + 0.3 * down * (1 - tip * tip * 0.5) : 0.5 + 0.5 * down * Math.sqrt(1 - tip * tip * 0.8));
  }
  return top;
}

const textures = new Map<Coat, THREE.DataTexture>();

/** A coat's tile, built once and shared by every animal that wears it. */
export function coatTexture(coat: Coat): THREE.DataTexture {
  const hit = textures.get(coat);
  if (hit) return hit;
  const data = new Uint8Array(COAT_SIZE * COAT_SIZE * 4);
  for (let y = 0; y < COAT_SIZE; y++) {
    for (let x = 0; x < COAT_SIZE; x++) {
      const h = Math.round(THREE.MathUtils.clamp(coatHeight(coat, x / COAT_SIZE, y / COAT_SIZE), 0, 1) * 255);
      data.fill(h, (y * COAT_SIZE + x) * 4, (y * COAT_SIZE + x) * 4 + 3);
      data[(y * COAT_SIZE + x) * 4 + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, COAT_SIZE, COAT_SIZE, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  textures.set(coat, texture);
  return texture;
}

export interface CoatOptions {
  limb?: boolean;
  /** Bands across the body, darkest along the back: metres from one to the next, and their colour. */
  stripe?: { every: number; colour: THREE.Color } | undefined;
}

/**
 * Put a coat on a standard material. `coatPos` and `coatNormal` are the bind pose's, so it moves with
 * the skin; relief comes from the height's own screen derivatives, which needs no tangents. A `limb`
 * is modelled along Z, and its hair lies along it rather than down it.
 */
export function wearCoat(material: THREE.MeshStandardMaterial, coat: Coat, { limb = false, stripe }: CoatOptions = {}): void {
  const lay = LAY[coat];
  material.roughness = lay.roughness;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uCoat: { value: coatTexture(coat) },
      uCoatLay: { value: new THREE.Vector4(1 / lay.tile, lay.shade, lay.relief, lay.fuzz) },
    });
    if (stripe) {
      shader.uniforms.uStripe = { value: new THREE.Vector4(...stripe.colour.toArray(), (Math.PI * 2) / stripe.every) };
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCoatPos;\nvarying vec3 vCoatNormal;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvCoatPos = ${limb ? 'position.xzy' : 'position'};\nvCoatNormal = ${limb ? 'normal.xzy' : 'normal'};`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCoatPos;
        varying vec3 vCoatNormal;
        uniform sampler2D uCoat;
        uniform vec4 uCoatLay;
        ${stripe ? 'uniform vec4 uStripe;' : ''}
        float coatHeight;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          // Hair lies down the sides and back along the top, so each axis reads the tile its own way.
          vec3 w = pow( abs( normalize( vCoatNormal ) ), vec3( 4.0 ) );
          w /= w.x + w.y + w.z;
          vec3 p = vCoatPos * uCoatLay.x;
          coatHeight = texture2D( uCoat, vec2( p.z, -p.y ) ).r * w.x
            + texture2D( uCoat, vec2( p.x, -p.z ) ).r * w.y
            + texture2D( uCoat, vec2( p.x, -p.y ) ).r * w.z;
          // No animal is one colour all over: broad patches a little darker and lighter.
          float patches = texture2D( uCoat, p.zy * 0.13 + p.xx * 0.07 ).r - 0.5;
          diffuseColor.rgb *= 1.0 + ( coatHeight - 0.55 ) * 2.0 * uCoatLay.y + patches * 0.22;
          ${stripe ? STRIPE_GLSL : ''}
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 sx = dFdx( - vViewPosition );
          vec3 sy = dFdy( - vViewPosition );
          vec3 rx = cross( sy, normal );
          vec3 ry = cross( normal, sx );
          float det = dot( sx, rx );
          vec3 grad = sign( det ) * ( dFdx( coatHeight ) * rx + dFdy( coatHeight ) * ry ) * uCoatLay.z;
          normal = normalize( abs( det ) * normal - grad );
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          // Light caught in the hair along the outline. Taken from the light already falling here, so
          // it is not a glow: in a dark cave there is none.
          float rim = pow( 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ), 3.0 );
          outgoingLight += ( reflectedLight.indirectDiffuse + reflectedLight.directDiffuse * 0.5 ) * rim * uCoatLay.w * ( 0.5 + coatHeight );
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `coat${limb ? '-limb' : ''}${stripe ? '-striped' : ''}`;
}

/** Bands that wander, fork and taper to points down the flanks, and leave the underside alone. */
const STRIPE_GLSL = /* glsl */ `
  float wander = texture2D( uCoat, vCoatPos.yx * 0.9 + 0.31 ).r - 0.5;
  float band = sin( vCoatPos.z * uStripe.w + wander * 2.6 + vCoatPos.y * 7.0 * sign( vCoatPos.z ) );
  float flank = smoothstep( -0.75, 0.55, normalize( vCoatNormal ).y );
  float edge = mix( 1.0, 0.45, flank ) + ( coatHeight - 0.5 ) * 0.35;
  diffuseColor.rgb = mix( diffuseColor.rgb, uStripe.rgb, 0.93 * smoothstep( edge - 0.12, edge + 0.12, band ) );`;
