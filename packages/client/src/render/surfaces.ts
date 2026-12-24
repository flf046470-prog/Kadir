import * as THREE from 'three';
import { surfaceTextureData } from './textures.js';
import { PHOTO_SURFACES, defaultPhotoLoader, loadPhotoSet } from './photoSurfaces.js';
import type { PhotoLoader, PhotoSet } from './photoSurfaces.js';
import { NOISE_GLSL, createGroundMaterial, disposeGround, snowOnIce, snowUniforms } from './ground.js';
import type { PerformanceProfile } from '../platform/Platform.js';
import type { SurfaceMaterial } from '@kc/core';

/**
 * Turns generated texture data into three.js materials.
 *
 * The world is drawn with `InstancedMesh`: one unit box scaled per instance, so a 124 m floor and a
 * 1 m boulder share the same geometry and therefore the same UVs. Per-instance UV scaling is not
 * available without giving up instancing, which is what keeps the whole jungle inside a few dozen
 * draw calls.
 *
 * So the texture coordinate comes from *world position* instead, sampled on all three axes and
 * blended by the surface normal — triplanar mapping. It gives every instance the same texel density
 * whatever its size, needs no UVs at all, and has no seams at box corners. It costs three samples
 * per map instead of one, which is why it is tiered rather than always on.
 */

/** How much world space one texture tile covers, in metres. Larger reads as coarser stone. */
const TILE_METRES: Partial<Record<SurfaceMaterial, number>> = {
  dirt: 3,
  rock: 4,
  wood: 2.5,
  foliage: 2,
  water: 6,
  metal: 2,
  sand: 2.5,
  stone: 3.5,
  ice: 6,
  snow: 3,
  // Coarser than sand: the flat is the biggest unbroken surface in the game and a fine tile on it
  // turns into moire at the far end of an eighty-metre sightline.
  redEarth: 4,
  redRock: 4.5,
};

/**
 * What each tier can afford.
 *
 * The flags are separate rather than one number because they cost very differently: dropping the
 * normal map saves a third of the samples, dropping triplanar saves two thirds of what is left, and
 * dropping textures entirely still leaves a Standard material lit by the environment — which is
 * most of the improvement and costs nothing per pixel.
 */
export interface SurfaceQuality {
  textures: boolean;
  normalMap: boolean;
  triplanar: boolean;
  size: number;
}

export function surfaceQualityFor(profile: PerformanceProfile): SurfaceQuality {
  /**
   * Read off the profile's own `textureDetail` rather than inferred from its shadow settings.
   *
   * It used to be `!profile.shadows` and `shadowMapSize <= 1024`, on the reasoning that a device
   * too weak for shadows is too weak for a normal map — true of the tier table and false of any
   * platform that turns shadows off for its own reasons. Dropping the shadow pass in VR, which is
   * a stereo cost rather than a weakness, took every procedural texture in the game with it: a
   * headset would have been handed flat untextured colour by a line about shadow maps.
   */
  switch (profile.textureDetail) {
    case 'none':
      return { textures: false, normalMap: false, triplanar: false, size: 0 };
    case 'basic':
      return { textures: true, normalMap: false, triplanar: true, size: 256 };
    default:
      return { textures: true, normalMap: true, triplanar: true, size: 512 };
  }
}

/**
 * Build the three textures for a material.
 *
 * Cached per (material, size) for the lifetime of the page: the same ice appears on hundreds of
 * colliders and in both maps, and generating a 512² set costs real milliseconds.
 */
interface TextureSet {
  material: SurfaceMaterial;
  map: THREE.Texture;
  normalMap: THREE.Texture;
  ormMap: THREE.Texture;
  /** Every material built from this set, so a photographed set can be swapped into all of them. */
  users: Set<THREE.MeshStandardMaterial>;
}

const cache = new Map<string, TextureSet>();

/** One request per surface for the page's lifetime; resolved sets, for materials built later. */
const photoRequests = new Map<SurfaceMaterial, Promise<void>>();
const photoSets = new Map<SurfaceMaterial, PhotoSet>();
let photoLoader: PhotoLoader | null = defaultPhotoLoader();

/** Replace the image fetcher (tests), or pass null to stay procedural. */
export function setPhotoLoader(loader: PhotoLoader | null): void {
  photoLoader = loader;
}

/** Settles once every photographed set requested so far has arrived or failed. */
export async function photoSurfacesSettled(): Promise<void> {
  await Promise.all(photoRequests.values());
}

function requestPhotoSet(material: SurfaceMaterial): void {
  if (!photoLoader || !PHOTO_SURFACES[material] || photoRequests.has(material)) return;
  const request = loadPhotoSet(material, photoLoader)
    .then((set) => {
      if (set) adoptPhotoSet(material, set);
    })
    // A missing or undecodable file leaves the procedural set in place, which is a complete look.
    .catch(() => undefined);
  photoRequests.set(material, request);
}

/**
 * Put a photographed set into every cached set for this surface and every material built from one.
 *
 * Swapping a texture for another in the same slot keeps the shader program — the defines depend on
 * which slots are filled, not on what fills them — so this costs an upload, not a recompile. A slot a
 * material did not use (a detail-only prop's colour, a normal map below the full tier) stays empty.
 */
function adoptPhotoSet(material: SurfaceMaterial, photo: PhotoSet): void {
  photoSets.set(material, photo);
  for (const set of cache.values()) {
    if (set.material !== material) continue;
    for (const user of set.users) {
      if (user.map === set.map) user.map = photo.map;
      if (user.normalMap === set.normalMap) user.normalMap = photo.normalMap;
      if (user.roughnessMap === set.ormMap) user.roughnessMap = photo.ormMap;
      if (user.metalnessMap === set.ormMap) user.metalnessMap = photo.ormMap;
      if (user.aoMap === set.ormMap) user.aoMap = photo.ormMap;
      user.needsUpdate = true;
    }
    set.map.dispose();
    set.normalMap.dispose();
    set.ormMap.dispose();
    set.map = photo.map;
    set.normalMap = photo.normalMap;
    set.ormMap = photo.ormMap;
  }
}

/**
 * How finely a surface is generated while its photograph is on the way. It is on screen for the
 * second or two that takes, and nine surfaces at full size were two thirds of the time a map took to
 * appear. If the file never comes this is the look that stays: softer, and complete.
 */
const STAND_IN_SIZE = 128;

function texturesFor(material: SurfaceMaterial, wanted: number): TextureSet {
  const size = photoLoader && PHOTO_SURFACES[material] ? Math.min(wanted, STAND_IN_SIZE) : wanted;
  const key = `${material}:${size}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const photo = photoSets.get(material);
  if (photo) {
    const set = { material, ...photo, users: new Set<THREE.MeshStandardMaterial>() };
    cache.set(key, set);
    return set;
  }

  const data = surfaceTextureData(material, size);
  const make = (bytes: Uint8ClampedArray, srgb: boolean): THREE.DataTexture => {
    const texture = new THREE.DataTexture(new Uint8Array(bytes.buffer.slice(0)), size, size, THREE.RGBAFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    // Only the albedo is colour. A normal map or a roughness value pushed through the sRGB curve
    // comes back as the wrong number, which shows up as lighting that is subtly but consistently
    // wrong and is very hard to see as a cause.
    if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  };

  const built: TextureSet = {
    material,
    map: make(data.albedo, true),
    normalMap: make(data.normal, false),
    ormMap: make(data.orm, false),
    users: new Set(),
  };
  cache.set(key, built);
  return built;
}

/** Drop every cached texture. Called when the renderer is disposed, not between levels. */
export function disposeSurfaceTextures(): void {
  for (const set of cache.values()) {
    set.map.dispose();
    set.normalMap.dispose();
    set.ormMap.dispose();
  }
  cache.clear();
  photoSets.clear();
  photoRequests.clear();
  disposeGround();
}

/**
 * Rewrite a standard material's shader to sample in world space on three axes.
 *
 * Done with `onBeforeCompile` rather than a custom `ShaderMaterial` so the material keeps
 * everything three.js already does properly — shadows, fog, instancing, tone mapping, the
 * environment map — and only the three lines that decide *where* to sample are replaced.
 *
 * The blend weight is the surface normal raised to a power and normalised: at a box corner the two
 * faces cross-fade rather than switching, which is what removes the hard line a projection-per-face
 * approach leaves behind.
 */
/** The weather as every surface of the world sees it: how wet it lies, 0..1. One object, so it is set once. */
export const WETNESS = { value: 0 };

/** Hand the fragment shader where it is in the world and which way it faces: a box, a crowd of boxes or a batch. */
function placeInWorld(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
       varying vec3 vTriWorld;
       varying vec3 vTriNormal;`,
    )
    .replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
       // worldpos_vertex only defines worldPosition when something else asked for it, so the
       // position is recomputed here rather than depended on.
       vec4 triWorld = modelMatrix * vec4( transformed, 1.0 );
       #ifdef USE_INSTANCING
         triWorld = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
       #endif
       #ifdef USE_BATCHING
         triWorld = modelMatrix * batchingMatrix * vec4( transformed, 1.0 );
       #endif
       vTriWorld = triWorld.xyz;
       // Instances carry their own rotation, so the normal has to go through it as well or every
       // rotated box samples as though it were axis-aligned. A plain mat3 rather than the inverse
       // transpose is enough here: every collider is a box, sphere or cylinder scaled along the
       // same axes its faces point down, so the direction survives and the normalize fixes the
       // length.
       vec3 triRawN = mat3( modelMatrix ) * objectNormal;
       #ifdef USE_INSTANCING
         triRawN = mat3( modelMatrix ) * mat3( instanceMatrix ) * objectNormal;
       #endif
       #ifdef USE_BATCHING
         triRawN = mat3( modelMatrix ) * mat3( batchingMatrix ) * objectNormal;
       #endif
       // Guarded, because some geometry genuinely has no normals. The authored props ship without
       // a normal attribute on purpose — the glTF spec makes a renderer compute flat ones when it
       // is absent, and dropping them is a third of the file. objectNormal is then zero, and
       // normalizing a zero vector in GLSL is NaN: NaN weights, NaN samples, and every palm and
       // bush in the world rendered as a black silhouette. Found by driving the real game, not
       // the lab, because the lab has no props with authored models in it.
       float triRawLen = length( triRawN );
       vTriNormal = triRawLen > 1e-4 ? triRawN / triRawLen : vec3( 0.0, 1.0, 0.0 );`,
    );
}

function applyTriplanar(material: THREE.MeshStandardMaterial, tile: number, withNormal: boolean, varied: boolean, snowed: boolean, broken = false): void {
  material.onBeforeCompile = (shader) => {
    if (varied) shader.defines = { ...shader.defines, TRI_VARIED: '' };
    if (broken) shader.defines = { ...shader.defines, TRI_BROKEN: '' };
    if (snowed) {
      shader.defines = { ...shader.defines, TRI_SNOW: '' };
      Object.assign(shader.uniforms, snowUniforms(varied));
    }
    shader.uniforms.uTriplanarScale = { value: 1 / tile };
    shader.uniforms.uWet = WETNESS;

    placeInWorld(shader);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTriplanarScale;
         uniform float uWet;
         varying vec3 vTriWorld;
         varying vec3 vTriNormal;

         float triWet() { return uWet * smoothstep( 0.2, 0.8, vTriNormal.y ); }
         vec3 triWeights() {
           // Power 4 keeps each face dominant across most of its area and confines the blend to a
           // narrow band at the corner; lower powers wash the whole surface into a triple average.
           vec3 w = pow( abs( vTriNormal ), vec3( 4.0 ) );
           // A side that would add next to nothing is not read at all, and a floor is all one side.
           w = max( w - 0.02, 0.0 );
           float sum = w.x + w.y + w.z;
           // A second guard behind the one in the vertex shader. A single NaN here propagates
           // through every sample and turns the surface black, which is a long way from the small
           // shading error a degenerate normal should cost.
           return sum > 1e-4 ? w / sum : vec3( 0.0, 1.0, 0.0 );
         }

         // Set by the colour block, read by roughness and normal: how much snow lies here, its own
         // roughness, and the way it is blown.
         float triSnowAmt = 0.0;
         float triSnowRough = 0.8;
         vec3 triSnowNormal = vec3( 0.0, 1.0, 0.0 );
         #ifdef TRI_SNOW
           uniform sampler2D uSnowCh;
           uniform sampler2D uSnowNr;
           uniform float uSnowScale;
           uniform float uSnowShare;
         #endif

         #if defined( TRI_VARIED ) || defined( TRI_BROKEN ) || defined( TRI_SNOW )
           ${NOISE_GLSL}
         #endif
         #if defined( TRI_VARIED ) || defined( TRI_BROKEN )
           // Breaking the tile. One texture repeated every few metres is a grid the eye finds at
           // once on a floor eighty metres long, and no real ground is a grid.
           //
           // Near, every map is read twice: as laid, and turned 38 degrees and offset at the same
           // scale, crossed by a smooth world-space noise, so the grain never changes size and no
           // period survives the crossing. Far, a third read at 3.4 times the scale takes over,
           // because past twenty metres a single tile shrinks to a few pixels.
           // Where a fragment is on the ground, or up a wall: x and z on a floor; along the wall and
           // up it on a wall, so a pattern drawn there is laid out the way the wall is, not
           // smeared diagonally across it.
           vec2 triPlace() {
             float floorish = smoothstep( 0.4, 0.75, abs( vTriNormal.y ) );
             return mix( vec2( vTriWorld.x + vTriWorld.z, vTriWorld.y ), vTriWorld.xz, floorish );
           }
           float triCross() {
             return smoothstep( 0.3, 0.7, triNoise( triPlace() / 9.0 ) );
           }
           float triFar() {
             return smoothstep( 18.0, 55.0, distance( vTriWorld, cameraPosition ) );
           }
         #endif
         // Every read is given its slopes: it may stand in a branch, and the side changes between two
         // pixels at a corner, where the chip would take the jump for a slope.
         vec4 triTurned( sampler2D tex, vec2 uv, vec2 dx, vec2 dy ) {
           mat2 m = mat2( 0.788, 0.616, -0.616, 0.788 );
           return textureGrad( tex, m * uv + vec2( 0.37, 0.71 ), m * dx, m * dy );
         }
         vec4 triWide( sampler2D tex, vec2 uv, vec2 dx, vec2 dy ) {
           mat2 m = mat2( 0.423, -0.906, 0.906, 0.423 ) * 0.29;
           return textureGrad( tex, m * uv + vec2( 0.53, 0.19 ), m * dx, m * dy );
         }
         #ifdef TRI_VARIED
           vec4 triTex( sampler2D tex, vec2 uv, vec2 dx, vec2 dy, float cross, float far ) {
             vec4 c = vec4( 0.0 );
             if ( cross < 0.99 ) c += ( 1.0 - cross ) * textureGrad( tex, uv, dx, dy );
             if ( cross > 0.0 ) c += cross * triTurned( tex, uv, dx, dy );
             if ( cross >= 0.99 ) c /= cross;
             if ( far > 0.0 ) c = mix( c, triWide( tex, uv, dx, dy ), far * 0.75 );
             return c;
           }
         #else
           #ifndef TRI_BROKEN
             float triCross() { return 0.0; }
             float triFar() { return 0.0; }
           #endif
           vec4 triTex( sampler2D tex, vec2 uv, vec2 dx, vec2 dy, float cross, float far ) { return textureGrad( tex, uv, dx, dy ); }
         #endif

         vec4 triSample( sampler2D tex, vec3 w, float scale ) {
           float cross = triCross();
           float far = triFar();
           vec3 p = vTriWorld * scale;
           vec3 dx = dFdx( p );
           vec3 dy = dFdy( p );
           vec4 sum = vec4( 0.0 );
           if ( w.x > 0.0 ) sum += w.x * triTex( tex, p.zy, dx.zy, dy.zy, cross, far );
           if ( w.y > 0.0 ) sum += w.y * triTex( tex, p.xz, dx.xz, dy.xz, cross, far );
           if ( w.z > 0.0 ) sum += w.z * triTex( tex, p.xy, dx.xy, dy.xy, cross, far );
           return sum;
         }

         #ifdef TRI_BROKEN
           // The same for a headset, which cannot pay for eighteen: the turned one and the far one are
           // taken only off the side a fragment mostly faces, and fade out towards a corner, where it
           // would be one side's here and the other's a pixel along.
           vec2 triSide( vec3 p, vec3 w ) {
             return w.x > w.y && w.x > w.z ? p.zy : w.y > w.z ? p.xz : p.xy;
           }
           vec4 triBroken( sampler2D tex, vec3 w, float scale ) {
             vec4 laid = triSample( tex, w, scale );
             float sure = smoothstep( 0.55, 0.85, max( w.x, max( w.y, w.z ) ) );
             vec3 p = vTriWorld * scale;
             vec2 uv = triSide( p, w ), dx = triSide( dFdx( p ), w ), dy = triSide( dFdy( p ), w );
             float cross = triCross() * sure;
             float far = triFar() * 0.75 * sure;
             if ( cross > 0.0 ) laid = mix( laid, triTurned( tex, uv, dx, dy ), cross );
             if ( far > 0.0 ) laid = mix( laid, triWide( tex, uv, dx, dy ), far );
             return laid;
           }
           // One read where there were three pays for them.
           vec4 triOne( sampler2D tex, vec3 w, float scale ) {
             vec3 p = vTriWorld * scale;
             return textureGrad( tex, triSide( p, w ), triSide( dFdx( p ), w ), triSide( dFdy( p ), w ) );
           }
         #endif`,
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
           vec3 triW = triWeights();
           #ifdef TRI_BROKEN
             vec4 sampledDiffuseColor = triBroken( map, triW, uTriplanarScale );
             sampledDiffuseColor.rgb *= mix( 0.84, 1.12, triNoise( triPlace() / 27.0 + 7.3 ) );
           #else
             vec4 sampledDiffuseColor = triSample( map, triW, uTriplanarScale );
           #endif
           #ifdef TRI_VARIED
             // Broad swells of brightness, what a few hundred metres of real ground has — drier
             // here, damper there — and what a single tile cannot.
             float triSwell = triNoise( triPlace() / 41.0 + 7.3 ) * 0.65 + triNoise( triPlace() / 13.0 + 2.1 ) * 0.35;
             sampledDiffuseColor.rgb *= mix( 0.84, 1.12, triSwell );
           #endif
           #ifdef TRI_SNOW
             // Wind-packed snow lying on whatever faces up, its edges running round its own drifts, and
             // scoured off in patches down to the ice.
             if ( vTriNormal.y > 0.5 ) {
               vec2 at = vTriWorld.xz;
               vec2 dx = dFdx( at ) * uSnowScale, dy = dFdy( at ) * uSnowScale;
               vec4 snow = textureGrad( uSnowCh, at * uSnowScale, dx, dy );
               float want = uSnowShare + ( triNoise( at / 14.0 + 3.7 ) - 0.5 ) * 1.1 + ( triNoise( at / 4.1 + 1.1 ) - 0.5 ) * 0.8
                 + ( triNoise( at / 1.3 + 8.0 ) - 0.5 ) * 0.35 + ( triNoise( at / 0.35 + 2.0 ) - 0.5 ) * 0.14;
               triSnowAmt = smoothstep( -0.07, 0.1, want - 0.5 + ( snow.a - 0.5 ) * 0.6 ) * smoothstep( 0.5, 0.8, vTriNormal.y );
               vec4 nr = textureGrad( uSnowNr, at * uSnowScale, dx, dy );
               triSnowRough = nr.b;
               triSnowNormal = normalize( vec3( nr.x * 2.0 - 1.0, 0.8, nr.y * 2.0 - 1.0 ) );
               // Thin snow lets the ice through; hollows between drifts are bluer than their crests.
               vec3 white = snow.rgb * mix( vec3( 0.72, 0.82, 0.92 ), vec3( 1.0 ), smoothstep( 0.1, 0.75, snow.a ) );
               white *= mix( 0.86, 1.03, triNoise( at / 23.0 + 5.0 ) );
               sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, white, triSnowAmt );
             }
           #endif
           diffuseColor *= sampledDiffuseColor;
           // Water fills the pores that scattered the light: wet ground is darker before it is shinier.
           diffuseColor.rgb *= 1.0 - 0.36 * triWet();
         #endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
         // One read of the packed occlusion/roughness/metalness texture for all three. It was read
         // three times — once per channel, nine fetches a pixel for one texture — which is what
         // pays for reading every map twice above.
         vec4 triOrm = vec4( 1.0 );
         #if defined( USE_ROUGHNESSMAP ) || defined( USE_METALNESSMAP )
           #if defined( TRI_BROKEN ) && defined( USE_ROUGHNESSMAP )
             triOrm = triOne( roughnessMap, triWeights(), uTriplanarScale );
           #elif defined( USE_ROUGHNESSMAP )
             triOrm = triSample( roughnessMap, triWeights(), uTriplanarScale );
           #else
             triOrm = triSample( metalnessMap, triWeights(), uTriplanarScale );
           #endif
         #endif
         #ifdef USE_ROUGHNESSMAP
           roughnessFactor *= triOrm.g;
         #endif
         roughnessFactor = mix( roughnessFactor, triSnowRough, triSnowAmt );
         {
           float wet = triWet();
           #ifdef TRI_VARIED
             // And it lies in pools where the ground has a mind to hold it.
             float pool = smoothstep( 0.52, 0.66, triNoise( triPlace() / 3.3 + 17.0 ) ) * smoothstep( 0.9, 0.98, vTriNormal.y );
             roughnessFactor = mix( roughnessFactor, mix( roughnessFactor * 0.55, 0.07, pool ), wet );
           #else
             roughnessFactor *= 1.0 - 0.45 * wet;
           #endif
         }`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `float metalnessFactor = metalness;
         #ifdef USE_METALNESSMAP
           metalnessFactor *= triOrm.b;
         #endif`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#ifdef USE_AOMAP
           #if defined( USE_ROUGHNESSMAP ) || defined( USE_METALNESSMAP )
             float triAo = triOrm.r;
           #else
             float triAo = triSample( aoMap, triWeights(), uTriplanarScale ).r;
           #endif
           float ambientOcclusion = ( triAo - 1.0 ) * aoMapIntensity + 1.0;
           reflectedLight.indirectDiffuse *= ambientOcclusion;
         #endif`,
      );

    if (withNormal) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP
           // Whiteout triplanar normal blending.
           //
           // The first version added the sampled tangent normal straight onto the shading normal,
           // which is wrong twice over and measurably so. A tangent-space normal has z near 1
           // pointing out of its own surface, so adding it to a floor's normal tilts that floor
           // about forty-five degrees toward world +Z — every flat surface in the map ends up
           // facing the same wrong way, which lights it uniformly and flattens it. Measured as
           // contrast: the glacier's standard deviation fell from 82 at the tier below to 19 here,
           // with post-processing off, so the normal map was the only suspect left.
           //
           // And three.js shades in *view* space, so even a correctly blended world normal has to
           // be transformed before it is assigned.
           //
           // Whiteout blending reorients each projection's tangent normal around its own axis and
           // then mixes them, which is the standard solution and the only one that keeps a box's
           // three faces consistent with each other.
           // Named apart from the one in the albedo block on purpose: both are spliced into the
           // same scope of main(), and declaring vec3 triW twice is a GLSL redefinition error. It
           // fails the whole program, so the material silently stops drawing — the glacier floor
           // vanished and the map rendered as rocks floating over the sky, with the only clue in a
           // console the screenshot probe was not reporting.
           vec3 triWn = triWeights();
           vec3 triWorldN = normalize( vTriNormal );

           vec3 tnP = vTriWorld * uTriplanarScale;
           vec3 tnDx = dFdx( tnP );
           vec3 tnDy = dFdy( tnP );
           vec3 tnX = vec3( 0.0, 0.0, 1.0 ), tnY = tnX, tnZ = tnX;
           if ( triWn.x > 0.0 ) tnX = textureGrad( normalMap, tnP.zy, tnDx.zy, tnDy.zy ).xyz * 2.0 - 1.0;
           if ( triWn.y > 0.0 ) tnY = textureGrad( normalMap, tnP.xz, tnDx.xz, tnDy.xz ).xyz * 2.0 - 1.0;
           if ( triWn.z > 0.0 ) tnZ = textureGrad( normalMap, tnP.xy, tnDx.xy, tnDy.xy ).xyz * 2.0 - 1.0;

           tnX.xy *= normalScale;
           tnY.xy *= normalScale;
           tnZ.xy *= normalScale;

           tnX = vec3( tnX.xy + triWorldN.zy, abs( tnX.z ) * triWorldN.x );
           tnY = vec3( tnY.xy + triWorldN.xz, abs( tnY.z ) * triWorldN.y );
           tnZ = vec3( tnZ.xy + triWorldN.xy, abs( tnZ.z ) * triWorldN.z );

           vec3 triBlended = normalize(
             tnX.zyx * triWn.x + tnY.xzy * triWn.y + tnZ.xyz * triWn.z
           );

           // Snow fills the cracks it lies over.
           triBlended = normalize( mix( triBlended, triSnowNormal, triSnowAmt ) );
           normal = normalize( ( viewMatrix * vec4( triBlended, 0.0 ) ).xyz );
         #endif`,
      );
    } else if (snowed) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        'normal = normalize( mix( normal, ( viewMatrix * vec4( triSnowNormal, 0.0 ) ).xyz, triSnowAmt ) );',
      );
    }
  };

  // Changing the shader after a material has been compiled needs a new program.
  material.customProgramCacheKey = () => `triplanar:${tile}:${withNormal ? 1 : 0}:${varied ? 1 : broken ? 2 : 0}:${snowed ? 1 : 0}`;
  material.needsUpdate = true;
}

export interface SurfaceMaterialOptions {
  /** Base colour when textures are off, and the tint textures are multiplied by when they are on. */
  color: number;
  transparent?: boolean;
  opacity?: number;
  /** Flat shading suits the untextured look; textured surfaces want smooth normals to perturb. */
  flatShading?: boolean;
  /**
   * Take surface *detail* from the texture set but not its colour.
   *
   * For props, which carry their own colour per instance — the foliage tint that makes one canopy
   * a different green from its neighbour. Sampling the albedo as well would multiply two greens
   * together and darken every leaf in the world. This keeps the normal, roughness and occlusion,
   * which is where the sense of a real surface comes from, and drops the one channel that clashes.
   * It is also a sample cheaper.
   */
  detailOnly?: boolean;
  /** Per-instance colour from `InstancedMesh.instanceColor`, or per-vertex colour. */
  vertexColors?: boolean;
}

/**
 * The material for one surface kind.
 *
 * Always `MeshStandardMaterial`, at every tier. Before this the whole game was `MeshLambertMaterial`
 * — no roughness, no metalness, no environment response — so a sheet of ice and a patch of dirt
 * differed only in hue. Standard costs more per pixel than Lambert, but without it the environment
 * map has nothing to reflect off and the textures have no roughness channel to drive, so the two
 * cheapest ways to make this look real are both unavailable.
 */
export function createSurfaceMaterial(
  material: SurfaceMaterial,
  quality: SurfaceQuality,
  options: SurfaceMaterialOptions,
): THREE.MeshStandardMaterial {
  const params: THREE.MeshStandardMaterialParameters = {
    color: options.color,
    roughness: 0.85,
    metalness: 0,
    ...(options.transparent ? { transparent: true, opacity: options.opacity ?? 1 } : {}),
  };

  if (options.vertexColors) params.vertexColors = true;

  if (!quality.textures) {
    // Untextured still benefits from the environment and the tone mapping, so this tier is a long
    // way from where the game started even though it samples nothing.
    return new THREE.MeshStandardMaterial({ ...params, flatShading: options.flatShading ?? true });
  }

  if (!options.detailOnly) {
    const ground = createGroundMaterial(material, quality.normalMap, options.vertexColors ?? false, placeInWorld, WETNESS);
    if (ground) return ground;
  }

  const textures = texturesFor(material, quality.size);
  const standard = new THREE.MeshStandardMaterial({
    ...params,
    // White, because the generated albedo already carries this material's colour. Passing the tint
    // as well multiplies the two, and since both are mid-tones the product is far darker than
    // either: the first build did exactly that and the jungle floor came out near-black while the
    // untextured props beside it stayed bright, which read as a lighting bug rather than a
    // double-multiply.
    color: options.detailOnly ? options.color : 0xffffff,
    ...(options.detailOnly ? {} : { map: textures.map }),
    roughnessMap: textures.ormMap,
    metalnessMap: textures.ormMap,
    // Ambient occlusion is attached only where the geometry can carry it.
    //
    // three.js reads `aoMap` through a *second* UV set, and the authored props have no UV set at
    // all — they ship as POSITION and COLOR_0 only, because dropping normals and texture
    // coordinates is what makes them 33 KB. With no attribute to read, the occlusion sample comes
    // back as zero, and occlusion multiplies indirect light: environment and hemisphere are almost
    // all the light a prop receives, so every palm, fern and bush in the world rendered as a black
    // silhouette.
    //
    // Losing it costs a prop very little. Micro-occlusion is a surface detail on a 3 m palm frond
    // seen from ten metres, and the roughness that shapes how it catches the sky is kept.
    ...(options.detailOnly ? {} : { aoMap: textures.ormMap }),
    roughness: 1,
    metalness: 1,
    ...(quality.normalMap ? { normalMap: textures.normalMap } : {}),
    // Detail-only props keep flat shading: their geometry is deliberately faceted low-poly and
    // smoothing it to carry a normal map would round off the silhouette the art depends on.
    flatShading: options.detailOnly ? (options.flatShading ?? true) : false,
  });

  if (quality.triplanar) {
    // Varied only at the full tier and on the world, not on props: a prop is a few metres across
    // and never shows its tile twice. A headset runs the basic tier, which cannot pay for every map
    // read three ways and breaks its tile with two reads more and two fewer (`TRI_BROKEN`).
    const full = quality.normalMap && !options.detailOnly;
    // Ribs run one way: the turned second read that hides other tiles would weave them.
    applyTriplanar(standard, TILE_METRES[material] ?? 3, full, full && material !== 'metal', material === 'ice' && !options.detailOnly && snowOnIce() > 0, !full && !options.detailOnly && material !== 'metal');
  }
  textures.users.add(standard);
  standard.addEventListener('dispose', () => textures.users.delete(standard));
  requestPhotoSet(material);
  return standard;
}

/**
 * Does a profile change invalidate the world that was already built?
 *
 * Only three things are baked into `LevelRenderer`'s meshes at construction: the texture tier, the
 * foliage budget, which fixes the instance counts, and whether the instances cast shadows.
 * Everything else a profile carries — render scale, shadow-map size, draw distance,
 * post-processing, detailed players, target FPS — the renderer applies live.
 *
 * The distinction is load-bearing rather than tidy. The settings sliders fire on every `input`
 * event, which is continuously while a thumb is dragged, so a rebuild on any profile change would
 * regenerate every texture and every instanced mesh dozens of times a second for a render-scale
 * slider that touches no geometry at all.
 */
export function worldNeedsRebuild(built: PerformanceProfile, next: PerformanceProfile): boolean {
  return (
    built.shadows !== next.shadows ||
    built.textureDetail !== next.textureDetail ||
    built.foliageBudget !== next.foliageBudget
  );
}

/** The world size of one tile for a material, exposed for tests and for prop materials. */
export function tileMetres(material: SurfaceMaterial): number {
  return TILE_METRES[material] ?? 3;
}
