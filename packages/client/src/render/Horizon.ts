import * as THREE from 'three';
import { loadScan } from './scan.js';

/**
 * The land beyond the map as it really is: mountains whose heights were surveyed, under scanned rock,
 * snow and trees, drawn once all the way round by `tools/horizon/render.py`. It is kilometres off, so it
 * is drawn at no distance at all, as the sky is: both eyes see one picture and it does not slide past
 * as a player walks. `DistantLand` stands in until the two pictures are here, and where they are not.
 *
 * The first picture is the land's own colour; the second is how much sun and how much sky each place
 * gets and how much air is in front of it. The three go together again under whatever sky is up
 * (`HORIZON_LIGHT`), so one drawing does for noon, sunset, rain and night.
 */
export const HORIZON_LOW = -8;
export const HORIZON_HIGH = 42;
export const HORIZONS: ReadonlySet<string> = new Set(['jungle-world', 'glacier-world', 'outback-station']);

/** What `Renderer` last lit the world with, for the one thing in it that no light can reach. */
export const HORIZON_LIGHT = {
  sun: { value: new THREE.Color(1, 1, 1) },
  sky: { value: new THREE.Color(0.5, 0.6, 0.7) },
  air: { value: new THREE.Color(0.6, 0.7, 0.8) },
  /** How thick the air is, as a share of the map's own clear day. */
  haze: { value: 1 },
};

/** Under water, or deep in a cave, nothing of it is seen. */
const LOST_FROM = 5;
const LOST_AT = 12;

/** A band round the eye, one unit off. Its lowest row runs on down, so that nothing shows below it. */
export function horizonGeometry(around = 96, up = 26): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const rows = [-60, ...Array.from({ length: up }, (_, i) => HORIZON_LOW + ((HORIZON_HIGH - HORIZON_LOW) * i) / (up - 1))];
  for (const [r, degrees] of rows.entries()) {
    const e = (degrees * Math.PI) / 180;
    for (let s = 0; s <= around; s++) {
      // The picture's middle is north (-z) and its right-hand side is east (+x).
      const a = (s / around - 0.5) * Math.PI * 2;
      positions.push(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
      uvs.push(s / around, Math.max(0, (degrees - HORIZON_LOW) / (HORIZON_HIGH - HORIZON_LOW)));
      if (r === 0 || s === 0) continue;
      const d = r * (around + 1) + s;
      const b = d - (around + 1);
      index.push(b - 1, b, d, b - 1, d, d - 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

function horizonMaterial(color: THREE.Texture, light: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'horizon',
    uniforms: {
      landColor: { value: color },
      landLight: { value: light },
      sun: HORIZON_LIGHT.sun,
      sky: HORIZON_LIGHT.sky,
      air: HORIZON_LIGHT.air,
      haze: HORIZON_LIGHT.haze,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        // The pictures' first row is their top, and a squeezed one cannot be turned over on the way in.
        vUv = vec2( uv.x, 1.0 - uv.y );
        gl_Position = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 );
        // Behind everything there is, whatever the far plane.
        gl_Position.z = gl_Position.w * 0.9999995;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D landColor;
      uniform sampler2D landLight;
      uniform vec3 sun;
      uniform vec3 sky;
      uniform vec3 air;
      uniform float haze;
      varying vec2 vUv;
      void main() {
        vec4 land = texture2D( landColor, vUv );
        if ( land.a < 0.01 ) discard;
        vec3 lit = texture2D( landLight, vUv ).rgb;
        vec3 color = land.rgb * ( sun * lit.r * lit.r + sky * lit.g * lit.g );
        float through = pow( 1.0 - lit.b * 0.98, haze ) * ( 1.0 - smoothstep( ${LOST_FROM.toFixed(1)}, ${LOST_AT.toFixed(1)}, haze ) );
        gl_FragColor = vec4( mix( air, color, through ), land.a );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** The band for a map, or null where it has none or its pictures did not come. */
export async function loadHorizon(levelId: string): Promise<THREE.Mesh | null> {
  if (!HORIZONS.has(levelId)) return null;
  const from = `/textures/horizon/${levelId}`;
  const [color, light] = await Promise.all([
    loadScan(`${from}_color.ktx2`, 'color', { repeat: false, anisotropy: 2 }),
    loadScan(`${from}_light.ktx2`, 'data', { repeat: false, anisotropy: 2 }),
  ]);
  if (!color || !light) return null;
  const mesh = new THREE.Mesh(horizonGeometry(), horizonMaterial(color, light));
  mesh.name = 'horizon';
  mesh.frustumCulled = false;
  mesh.userData.loose = true;
  // First of what can be seen through, and after everything solid, which hides most of it.
  mesh.renderOrder = -100;
  return mesh;
}
