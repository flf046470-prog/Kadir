import * as THREE from 'three';
import type { SkyMoment } from '@kc/core';
import { BOUNCE_RANGE, SUN_MAP_HEIGHT, SUN_MAP_WIDTH, readLight } from './lightFile.js';
import type { LightFile, SunFrame, SunName } from './lightFile.js';
import { SKY_LOOKS } from './moments.js';
import type { SkyLook } from './moments.js';

/**
 * Light that knows where it is: how much sky, how much sun and what colour off the walls reaches a
 * point, worked out once for each map (`scripts/bake-light.ts`) and read by everything that is lit.
 *
 * Without it every surface gets the whole sky wherever it stands: a cave roofed on all sides is as
 * bright as the clearing outside, nothing is dark under a ledge, and a headset, which draws no shadow
 * map, has no shadow of anything. The reads are five a pixel: two from a coarse grid through the air,
 * and three that ask whether the sun gets this far, which the chip answers already smoothed.
 *
 * It is put into three.js's own lighting code, once, before anything is compiled, so a material needs
 * to do nothing to have it: the ground, the leaves, a kangaroo walking into the cave. Only a scene
 * handed to `lightScene` is lit by it, and only while there is a file for its map.
 */

/** How far off a surface the grid is asked, in metres: about half the grid's step, so a wall does not take the light of its other side. */
export const LOOKUP_OFF = 0.9;
/**
 * How far past the first solid the sun still counts, in metres. Rock and bark are drawn up to this far
 * inside what they collide as, and would otherwise lie in the shadow of their own solid.
 */
export const SUN_SLACK = 0.38;

/**
 * Light is read a little less steeply than it falls: a tenth of the sky shows as a fifth. A cave is
 * hundreds of times darker than the clearing outside it, an eye takes both in and a screen does not.
 */
export const SHADE_LIFT = 0.7;

/** How far off its place the sun's map is read for a soft edge, in texels of about 15 cm. */
const SUN_SOFT = 1.1;

/** Radians of the clouds' pattern to a metre of ground. */
const CLOUD_SCALE = 0.052;

/** A texture or a vector that is the same one in every material: three.js copies a material's uniforms by `clone`. */
function shared<T extends { clone(): unknown }>(value: T): { value: T } {
  value.clone = () => value;
  return { value };
}

function gridTexture(): THREE.Data3DTexture {
  const texture = new THREE.Data3DTexture(new Uint8Array([255, 128, 191, 128]), 1, 1, 1);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.unpackAlignment = 4;
  texture.needsUpdate = true;
  return texture;
}

function sunTexture(): THREE.DepthTexture {
  const texture = new THREE.DepthTexture(SUN_MAP_WIDTH, SUN_MAP_HEIGHT, THREE.UnsignedShortType);
  texture.compareFunction = THREE.LessEqualCompare;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export const LIGHT_UNIFORMS = {
  uLightSky: shared(gridTexture()),
  uLightBounce: shared(gridTexture()),
  uLightSun: shared(sunTexture()),
  /** x: on. y: how much of the sun comes from one place (an overcast sky's comes from all of it). z: how much more a body is seen by than the rock behind it. w: the least light there is anywhere. */
  uLight: shared(new THREE.Vector4(0, 1, 0, 0)),
  uLightFrom: shared(new THREE.Vector3()),
  uLightOver: shared(new THREE.Vector3(1, 1, 1)),
  uLightSunAt: shared(new THREE.Matrix4()),
  uLightTint: shared(new THREE.Color(1, 1, 1)),
  /** The clouds' shadows: how far they have gone over the ground (x, z), and how dark they are. */
  uLightCloud: shared(new THREE.Vector3()),
  /** The rigs over the two cages: x, height of the floor, z and how far out they light. How bright, and what colour, is `uLightRigs`. */
  uLightRigAt: { value: [new THREE.Vector4(0, 0, 0, 1), new THREE.Vector4(0, 0, 0, 1)] }, // a list is copied, what is in it is not
  uLightRigs: shared(new THREE.Color(0, 0, 0)),
};

const VERTEX_PARS = /* glsl */ `
varying float vLightBody;
`;

const VERTEX = /* glsl */ `
#ifdef USE_SKINNING
  vLightBody = 1.0;
#else
  vLightBody = 0.0;
#endif
`;

const PARS = /* glsl */ `
varying float vLightBody;
// Said to materials that light something themselves: in main there is a place, and placed.
#define PLACE_LIT
uniform highp sampler3D uLightSky;
uniform highp sampler3D uLightBounce;
uniform highp sampler2DShadow uLightSun;
uniform vec4 uLight;
uniform vec3 uLightFrom;
uniform vec3 uLightOver;
uniform mat4 uLightSunAt;
uniform vec3 uLightTint;
uniform vec3 uLightCloud;
uniform vec4 uLightRigAt[ 2 ];
uniform vec3 uLightRigs;

#define SUN_SOFT vec2( ${(SUN_SOFT / SUN_MAP_WIDTH).toFixed(6)}, ${(SUN_SOFT / SUN_MAP_HEIGHT).toFixed(6)} )
#define PLACE_LIFT ${(2 * SHADE_LIFT).toFixed(2)}

struct PlaceLight {
  // Share of an open sky's light on a face turned this way, and on level ground here.
  float sky;
  float overhead;
  // The same for the whole sphere, and which way it comes from.
  float share;
  vec3 from;
  vec3 bounce;
  float sun;
  // What a cloud going over leaves of it.
  float clear;
  // From the lamps over a cage, on a face turned this way.
  float rig;
};

PlaceLight placeLight( vec3 world, vec3 face, vec3 n ) {
  PlaceLight here;
  vec3 at = ( world + face * ${LOOKUP_OFF.toFixed(2)} ) * uLightOver + uLightFrom;
  vec4 sky = textureLod( uLightSky, at, 0.0 );
  vec4 bounce = textureLod( uLightBounce, at, 0.0 );
  // Past the edge walls there is only open country.
  vec2 past = abs( at.xz - 0.5 ) - 0.5;
  float out_ = smoothstep( 0.0, 0.03, max( past.x, past.y ) );
  here.share = mix( 0.5 * pow( sky.r, PLACE_LIFT ), 0.5, out_ );
  here.from = mix( sky.gba * 2.0 - 1.0, vec3( 0.0, 0.5, 0.0 ), out_ );
  here.sky = max( 0.0, here.share * ( 1.0 + 2.0 * dot( here.from, n ) ) );
  here.overhead = clamp( here.share * ( 1.0 + 2.0 * here.from.y ), 0.0, 1.0 );
  here.bounce = pow( bounce.rgb, vec3( PLACE_LIFT ) ) * ${Math.pow(BOUNCE_RANGE, SHADE_LIFT).toFixed(3)} * ( 1.0 + n.y * ( bounce.a * 2.0 - 1.0 ) ) * uLightTint;
  // A face the sun only grazes is a flight of steps to the sun's map, and stands off by a step so as not to shade itself.
  float slant = 1.0 + dot( face, normalize( vec3( uLightSunAt[ 0 ].z, uLightSunAt[ 1 ].z, uLightSunAt[ 2 ].z ) ) );
  vec3 sunAt = ( uLightSunAt * vec4( world + face * ( 0.04 + 0.35 * clamp( slant, 0.0, 1.0 ) ), 1.0 ) ).xyz;
  // Three readings round the place, each smoothed by the chip over a texel of its own: a shadow's edge as
  // wide as the low sun leaves it a few metres behind a trunk.
  here.sun = (
    textureLod( uLightSun, sunAt + vec3( SUN_SOFT.x, 0.0, 0.0 ), 0.0 )
    + textureLod( uLightSun, sunAt + vec3( -0.5 * SUN_SOFT.x, 0.87 * SUN_SOFT.y, 0.0 ), 0.0 )
    + textureLod( uLightSun, sunAt + vec3( -0.5 * SUN_SOFT.x, -0.87 * SUN_SOFT.y, 0.0 ), 0.0 )
  ) / 3.0;
  vec2 off = abs( sunAt.xy - 0.5 );
  if ( max( off.x, off.y ) > 0.5 ) here.sun = 1.0;
  here.sun = mix( here.overhead, here.sun, uLight.y );
  // Patches some fifty metres across, bent by one another so that none is round and none comes twice alike.
  vec2 c = ( world.xz - uLightCloud.xy ) * ${CLOUD_SCALE.toFixed(4)};
  float patch_ = sin( c.x + 1.4 * sin( c.y * 0.71 + 0.6 ) ) * sin( c.y * 1.13 + 1.2 * sin( c.x * 0.57 ) );
  here.clear = 1.0 - uLightCloud.z * smoothstep( 0.12, 0.62, patch_ );
  here.rig = 0.0;
  if ( uLightRigs.g > 0.0 ) for ( int i = 0; i < 2; i ++ ) {
    vec4 r = uLightRigAt[ i ];
    float near = smoothstep( r.w * 1.35, r.w * 0.75, distance( world.xz, r.xz ) ) * smoothstep( r.y - 1.5, r.y - 0.2, world.y );
    here.rig = max( here.rig, near * max( 0.0, 0.4 + 0.6 * n.y ) );
  }
  return here;
}
`;

const BEGIN = /* glsl */ `
PlaceLight place;
bool placed = uLight.x > 0.5;
if ( placed ) {
  vec3 placeWorld = cameraPosition - inverseTransformDirection( normalize( vViewPosition ), viewMatrix ) * length( vViewPosition );
  place = placeLight( placeWorld, inverseTransformDirection( nonPerturbedNormal, viewMatrix ), inverseTransformDirection( geometryNormal, viewMatrix ) );
}
`;

/** After a directional light's own shadow map, where there is one: the baked sun takes over where the map ends. */
const SUN = /* glsl */ `
		#if ( UNROLLED_LOOP_INDEX == 0 )
		if ( placed ) {
			#if defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 )
			vec2 mapEdge = abs( vDirectionalShadowCoord[ 0 ].xy / vDirectionalShadowCoord[ 0 ].w - 0.5 ) * 2.0;
			directLight.color *= mix( 1.0, place.sun, receiveShadow ? smoothstep( 0.9, 1.0, max( mapEdge.x, mapEdge.y ) ) : 1.0 );
			#else
			directLight.color *= place.sun;
			#endif
			directLight.color *= place.clear;
		}
		#endif
`;

const HEMISPHERE = 'irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );';
const HEMISPHERE_HERE = 'irradiance += placed ? hemisphereLights[ i ].skyColor * place.sky : getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );';

const BOUNCE = /* glsl */ `
	if ( placed ) {
		// Where neither sky nor wall sends anything there is still enough to see a shape by, and it leans towards the way out.
		float least = ( uLight.w + uLight.z * vLightBody ) * ( 1.0 - place.overhead );
		irradiance += place.rig * uLightRigs + place.bounce + least * ( 0.7 + 0.3 * dot( inverseTransformDirection( geometryNormal, viewMatrix ), normalize( place.from + vec3( 0.0, 0.3, 0.0 ) ) ) );
	}
`;

/** The sky's photograph, let in as far as it is seen from here; where rock hides it, the rock's own light is what a wet stone shows. */
const MAPS = /* glsl */ `
#if defined( RE_IndirectDiffuse ) && defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
	if ( placed ) iblIrradiance *= clamp( place.sky / max( 0.5 + 0.5 * inverseTransformDirection( geometryNormal, viewMatrix ).y, 0.25 ), 0.0, 1.0 );
#endif
#if defined( RE_IndirectSpecular )
	if ( placed ) {
		vec3 placeMirror = inverseTransformDirection( reflect( - geometryViewDir, geometryNormal ), viewMatrix );
		float seen = clamp( place.share * ( 2.0 + 3.0 * dot( place.from, placeMirror ) ), 0.0, 1.0 );
		radiance = radiance * seen + place.bounce * RECIPROCAL_PI * ( 1.0 - seen );
	}
#endif
`;

function put(chunk: keyof typeof THREE.ShaderChunk, from: string, to: string): void {
  const text = THREE.ShaderChunk[chunk];
  if (!text.includes(from)) throw new Error(`three.js's ${chunk} has changed: "${from.slice(0, 60)}" is not in it`);
  THREE.ShaderChunk[chunk] = text.replace(from, () => to);
}

let installed = false;

/** Put it in the lighting code. Before the first material is compiled; more than once is once. */
export function installLight(): void {
  if (installed) return;
  installed = true;
  THREE.ShaderChunk.shadowmap_pars_vertex += VERTEX_PARS;
  THREE.ShaderChunk.shadowmap_vertex += VERTEX;
  THREE.ShaderChunk.lights_pars_begin += PARS;
  put('lights_fragment_begin', 'vec3 geometryClearcoatNormal = vec3( 0.0 );', `vec3 geometryClearcoatNormal = vec3( 0.0 );\n${BEGIN}`);
  const direct = 'vDirectionalShadowCoord[ i ] ) : 1.0;\n\t\t#endif\n';
  put('lights_fragment_begin', direct, direct + SUN);
  put('lights_fragment_begin', HEMISPHERE, HEMISPHERE_HERE);
  put('lights_fragment_begin', '#if defined( RE_IndirectSpecular )', `#if defined( RE_IndirectDiffuse )\n${BOUNCE}\n#endif\n#if defined( RE_IndirectSpecular )`);
  THREE.ShaderChunk.lights_fragment_maps += MAPS;
  for (const name of ['physical', 'standard', 'lambert', 'phong', 'toon'] as const) Object.assign(THREE.ShaderLib[name].uniforms, LIGHT_UNIFORMS);
}

/** World to a sun map: across and up it, and how deep, each 0..1. The depth is short by `SUN_SLACK`. */
export function sunMatrix(frame: SunFrame): THREE.Matrix4 {
  const { across: a, up: b, along: c, from, size } = frame;
  return new THREE.Matrix4().set(
    a[0] / size[0], a[1] / size[0], a[2] / size[0], -from[0] / size[0],
    b[0] / size[1], b[1] / size[1], b[2] / size[1], -from[1] / size[1],
    c[0] / size[2], c[1] / size[2], c[2] / size[2], -(from[2] + SUN_SLACK) / size[2],
    0, 0, 0, 1,
  );
}

/** Which sun a sky is lit by. The moon stands near enough where the day's sun does. */
export const sunFor = (moment: SkyMoment): SunName => (moment === 'sunset' ? 'sunset' : 'day');

/** How much of a sky's direct light comes from one place: none of an overcast one's. */
export const sunSharpness = (moment: SkyMoment): number => (moment === 'rain' || moment === 'snow' ? 0 : 1);

/**
 * What the light off the walls is multiplied by under this sky: it was worked out for a day, about
 * half of it from the sun and half from the sky. `baked` is this map's own day, whose sun it was worked out for.
 */
export function bounceTint(moment: SkyMoment, out = new THREE.Color(), look: SkyLook = SKY_LOOKS[moment], baked: SkyLook = SKY_LOOKS.day): THREE.Color {
  const day = SKY_LOOKS.day;
  const now = new THREE.Color();
  const then = new THREE.Color();
  const share = (hex: number, dayHex: number, strength: number, weight: number): THREE.Color => {
    now.setHex(hex);
    then.setHex(dayHex);
    return new THREE.Color((now.r / then.r) * strength * weight, (now.g / then.g) * strength * weight, (now.b / then.b) * strength * weight);
  };
  const up = ({ light }: SkyLook): number => light.y / Math.hypot(light.x, light.y, light.z);
  const height = up(look) / up(baked);
  return out.copy(share(look.colour, day.colour, look.sun * height, 0.65)).add(share(look.sky, day.sky, look.hemi, 0.35));
}

type Fetcher = (url: string) => Promise<LightFile | null>;

const fetchLight: Fetcher = async (url) => {
  const response = await fetch(url);
  // A server that answers a missing file with the page is a missing file.
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) return null;
  return readLight(new Uint8Array(await response.arrayBuffer()));
};

/** How much of an open sky's light falls on level ground at a place, 0..1: the shader's `overhead`, for the eye. */
export function overheadAt(file: LightFile, x: number, y: number, z: number): number {
  const { origin, step, count } = file.header;
  const { sky } = file;
  const at = [x, y, z].map((v, k) => (v - (origin[k] as number)) / (step[k] as number)) as [number, number, number];
  const low = at.map(Math.floor) as [number, number, number];
  const mean = [0, 0];
  for (let corner = 0; corner < 8; corner++) {
    let [weight, index, stride] = [1, 0, 1];
    for (let k = 0; k < 3; k++) {
      const up = (corner >> k) & 1;
      const part = (at[k] as number) - (low[k] as number);
      weight *= up ? part : 1 - part;
      index += stride * Math.min((count[k] as number) - 1, Math.max(0, (low[k] as number) + up));
      stride *= count[k] as number;
    }
    mean[0] = (mean[0] as number) + weight * ((sky[index * 4] as number) / 255);
    mean[1] = (mean[1] as number) + weight * ((sky[index * 4 + 2] as number) / 255);
  }
  const share = 0.5 * (mean[0] as number) ** (2 * SHADE_LIFT);
  return Math.min(1, Math.max(0, share * (1 + 2 * ((mean[1] as number) * 2 - 1))));
}

/** The lamps over the cages of a map: where they are, and how bright and what colour together. Black is off. */
export function setRigs(rigs: readonly { x: number; y: number; z: number; reach: number }[], color: THREE.Color): void {
  // Where there is none, it is so high up that nothing is under it.
  LIGHT_UNIFORMS.uLightRigAt.value.forEach((at, i) => {
    const r = rigs[i];
    if (r) at.set(r.x, r.y, r.z, r.reach);
    else at.set(0, 1e5, 0, 1);
  });
  LIGHT_UNIFORMS.uLightRigs.value.copy(color);
}

export class LightVolume {
  private file: LightFile | null = null;
  private level = '';
  private sun: SunName | null = null;
  /** For looking at the game with and without it. */
  enabled = true;

  constructor(private readonly renderer: THREE.WebGLRenderer, scene: THREE.Scene, private readonly load: Fetcher = fetchLight) {
    // On for this scene's own draws alone: a crate being opened stands in no map.
    scene.onBeforeRender = () => {
      LIGHT_UNIFORMS.uLight.value.x = this.lit ? 1 : 0;
    };
    scene.onAfterRender = () => {
      LIGHT_UNIFORMS.uLight.value.x = 0;
    };
    renderer.domElement.addEventListener('webglcontextrestored', this.restore);
  }

  get lit(): boolean {
    return this.enabled && this.file !== null;
  }

  /** Fetch a map's light. False if there is none, or the player has moved on to another map meanwhile. */
  async use(levelId: string, moment: () => SkyMoment): Promise<boolean> {
    if (this.level === levelId) return false;
    this.level = levelId;
    this.file = null;
    this.sun = null;
    const file = await this.load(`/light/${levelId}.light`).catch(() => null);
    if (!file || file.header.level !== levelId || this.level !== levelId) return false;
    const { origin, step, count } = file.header;
    for (const [uniform, data] of [[LIGHT_UNIFORMS.uLightSky, file.sky], [LIGHT_UNIFORMS.uLightBounce, file.bounce]] as const) {
      const texture = uniform.value;
      // The chip's own copy is of a fixed size: a map with another grid needs a new one.
      texture.dispose();
      texture.image = { data, width: count[0], height: count[1], depth: count[2] };
      texture.needsUpdate = true;
    }
    LIGHT_UNIFORMS.uLightOver.value.set(1 / (step[0] * count[0]), 1 / (step[1] * count[1]), 1 / (step[2] * count[2]));
    LIGHT_UNIFORMS.uLightFrom.value.set(
      (0.5 - origin[0] / step[0]) / count[0],
      (0.5 - origin[1] / step[1]) / count[1],
      (0.5 - origin[2] / step[2]) / count[2],
    );
    this.file = file;
    this.setMoment(moment());
    return true;
  }

  /** `overheadAt` for this map; 1 where its light is not known. */
  overhead(x: number, y: number, z: number): number {
    return this.file ? overheadAt(this.file, x, y, z) : 1;
  }

  /** Where the clouds' shadows have got to, and how dark they are. */
  setClouds(x: number, z: number, dark: number): void {
    LIGHT_UNIFORMS.uLightCloud.value.set(x, z, dark);
  }

  /** `look` and `cover`: the sky as a shower has made it, and how much of one there is. */
  setMoment(moment: SkyMoment, look: SkyLook = SKY_LOOKS[moment], cover = 0, baked: SkyLook = SKY_LOOKS.day): void {
    LIGHT_UNIFORMS.uLight.value.y = sunSharpness(moment) * (1 - cover);
    bounceTint(moment, LIGHT_UNIFORMS.uLightTint.value, look, baked);
    if (!this.file || this.sun === sunFor(moment)) return;
    this.sun = sunFor(moment);
    LIGHT_UNIFORMS.uLightSunAt.value.copy(sunMatrix(this.file.header.suns[this.sun]));
    this.upload();
  }

  /** How bright the light off the walls is against the baked sky, the least light there is, and how much over that a body has. */
  setStrength(bounce: number, least: number, body: number): void {
    LIGHT_UNIFORMS.uLightTint.value.multiplyScalar(bounce);
    LIGHT_UNIFORMS.uLight.value.z = body;
    LIGHT_UNIFORMS.uLight.value.w = least;
  }

  /** three.js makes room for a depth texture and never fills one, so the numbers are handed over here. */
  private upload(): void {
    if (!this.file || !this.sun) return;
    const texture = LIGHT_UNIFORMS.uLightSun.value;
    const { renderer } = this;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    renderer.initTexture(texture);
    const own = (renderer.properties.get(texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
    if (!own) return;
    renderer.state.activeTexture(gl.TEXTURE0);
    renderer.state.bindTexture(gl.TEXTURE_2D, own);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SUN_MAP_WIDTH, SUN_MAP_HEIGHT, gl.DEPTH_COMPONENT, gl.UNSIGNED_SHORT, toChip(this.file.suns[this.sun]));
    renderer.state.unbindTexture();
  }

  private readonly restore = (): void => this.upload();

  dispose(): void {
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.restore);
    this.file = null;
    this.level = '';
    LIGHT_UNIFORMS.uLight.value.x = 0;
  }
}

/** The file counts depth to 32767; the chip's 16 bits run to 65535. */
function toChip(depth: Uint16Array): Uint16Array {
  return Uint16Array.from(depth, (d) => Math.min(65535, d * 2));
}
