import * as THREE from 'three';
import { WIND_WAY } from './wind.js';

/**
 * The photographed sky, with its clouds going over.
 *
 * A panorama turned about the eye would take the sun with it, and the shadows on the ground would then
 * point the wrong way. So only the clouds move: the picture is read as a ceiling the wind slides along,
 * twice, half a turn apart, each fading out before it has slid far enough to look stretched and starting
 * again unseen under the other. Nearest the sun and along the horizon nothing slides.
 *
 * A second picture, an overcast sky, comes over the first as a shower does.
 */

/** Seconds a cloud slides before it starts again, and how far, in heights of the cloud ceiling. */
const TURN = 64;
const SLIDE = 0.5;

const VERTEX = /* glsl */ `
varying vec3 vWay;
void main() {
  vWay = position;
  gl_Position = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 );
  // Behind everything there is, the far land too.
  gl_Position.z = gl_Position.w * 0.99999995;
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uSky;
uniform sampler2D uOver;
uniform float uSkyTurn;
uniform float uOverTurn;
uniform float uCover;
uniform float uBright;
uniform vec3 uSunWay;
uniform vec2 uSlide; // how far each of the two readings has slid
uniform float uBlend;
varying vec3 vWay;
vec4 read( sampler2D sky, vec3 d, float turn ) {
  return texture2D( sky, vec2( fract( ( atan( d.z, d.x ) + turn ) * 0.15915494 + 0.5 ), asin( clamp( d.y, -1.0, 1.0 ) ) * 0.31830989 + 0.5 ) );
}
vec3 slid( vec3 d, float far ) {
  return normalize( vec3( d.xz - vec2( ${WIND_WAY.x}, ${WIND_WAY.z} ) * far * d.y, d.y ).xzy );
}
void main() {
  vec3 d = normalize( vWay );
  float free = smoothstep( 0.03, 0.3, d.y );
  float still = free * smoothstep( 0.995, 0.93, dot( d, uSunWay ) );
  vec3 color = mix( read( uSky, slid( d, uSlide.x * still ), uSkyTurn ), read( uSky, slid( d, uSlide.y * still ), uSkyTurn ), uBlend ).rgb;
  if ( uCover > 0.001 ) {
    vec3 over = mix( read( uOver, slid( d, uSlide.x * free ), uOverTurn ), read( uOver, slid( d, uSlide.y * free ), uOverTurn ), uBlend ).rgb;
    // It comes up from where the wind does, and not everywhere at once.
    float front = clamp( uCover * 3.2 - 0.55 * ( 1.0 + dot( d.xz, vec2( ${WIND_WAY.x}, ${WIND_WAY.z} ) ) ), 0.0, 1.0 );
    color = mix( color, over, front * front * ( 3.0 - 2.0 * front ) );
  }
  gl_FragColor = vec4( color * uBright, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Where the two readings of the picture are, and how much of the second is seen, at a time in seconds. */
export function slides(time: number): { first: number; second: number; blend: number } {
  const a = (((time / TURN) % 1) + 1) % 1;
  const b = (a + 0.5) % 1;
  return { first: (a - 0.5) * SLIDE, second: (b - 0.5) * SLIDE, blend: Math.abs(a - 0.5) * 2 };
}

export class SkyDome {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly none = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);

  constructor() {
    this.none.needsUpdate = true;
    const material = new THREE.ShaderMaterial({
      name: 'sky',
      uniforms: {
        uSky: { value: this.none },
        uOver: { value: this.none },
        uSkyTurn: { value: 0 },
        uOverTurn: { value: 0 },
        uCover: { value: 0 },
        uBright: { value: 1 },
        uSunWay: { value: new THREE.Vector3(0, 1, 0) },
        uSlide: { value: new THREE.Vector2() },
        uBlend: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), material);
    this.mesh.name = 'sky';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.userData.loose = true;
    // After everything solid, so that only the sky that is seen is worked out.
    this.mesh.renderOrder = 1000;
  }

  /** The map's own sky, turned so its sun is over the light, `sunHeight` radians up in the picture; null for none. */
  set(sky: THREE.Texture | null, turn = 0, light: { x: number; z: number } = { x: 1, z: 0 }, sunHeight = 0): void {
    const { uniforms } = this.mesh.material;
    (uniforms.uSky as THREE.IUniform).value = sky ?? this.none;
    (uniforms.uSkyTurn as THREE.IUniform).value = turn;
    const flat = Math.cos(sunHeight) / Math.hypot(light.x, light.z);
    (uniforms.uSunWay as THREE.IUniform<THREE.Vector3>).value.set(light.x * flat, Math.sin(sunHeight), light.z * flat);
    this.mesh.visible = sky !== null;
  }

  /** The sky that comes over with a shower. */
  setOver(sky: THREE.Texture | null, turn: number): void {
    (this.mesh.material.uniforms.uOver as THREE.IUniform).value = sky ?? this.none;
    (this.mesh.material.uniforms.uOverTurn as THREE.IUniform).value = turn;
  }

  update(time: number, bright: number, cover: number): void {
    const { uniforms } = this.mesh.material;
    const at = slides(time);
    (uniforms.uSlide as THREE.IUniform<THREE.Vector2>).value.set(at.first, at.second);
    (uniforms.uBlend as THREE.IUniform).value = at.blend;
    (uniforms.uBright as THREE.IUniform).value = bright;
    (uniforms.uCover as THREE.IUniform).value = cover;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.none.dispose();
  }
}
