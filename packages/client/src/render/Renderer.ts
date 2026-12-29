import { prepareScans } from './scan.js';
import * as THREE from 'three';
import type { LevelDef, QualityTier, Settings, SkyMoment } from '@kc/core';
import { profileFor } from '../platform/Platform.js';
import type { PerformanceProfile, PlatformKind } from '../platform/Platform.js';
import { isDemotion, nextTier } from './governor.js';
import { buildPostChain, disposePostChain, resizePostChain, type PostChain } from './postChain.js';
import { buildSkyEnvironment } from './sky.js';
import { HORIZON_LIGHT } from './Horizon.js';
import { CLOUD_SHADE, DAY_LIGHT, SKY_LOOKS, showeryLook, skyLook } from './moments.js';
import type { SkyLook } from './moments.js';
import { SkyDome } from './SkyDome.js';
import { WIND_WAY } from './wind.js';
import { RAIN_ON_WATER } from './Water.js';
import { WETNESS } from './surfaces.js';
import { underwaterLook } from './underwater.js';
import { SKY_PHOTOS, loadSkyPhoto, skyRotation } from './hdriSky.js';
import { untilReady } from './ready.js';
import { LightVolume, installLight } from './lightVolume.js';
import { installMist, mistLook, setMist } from './mist.js';

export interface RendererOptions {
  container: HTMLElement;
  platform: PlatformKind;
  profile: PerformanceProfile;
  pixelRatio: number;
}

installLight();
installMist();

/** Base light intensities, so darkness scales *these* rather than whatever was set last frame. */
const HEMI_BASE = 1.15;
const SUN_BASE = 1.9;
const EXPOSURE = 1.05;
/** How fast the clouds' shadows cross the ground, metres a second. */
const CLOUD_PACE = 4.5;

/**
 * The sun's offset from whatever it is currently focused on (constructor and `updateShadowFocus`
 * share this one constant, rather than the two hand-written positions this used to be — the same
 * defect shape as `VR_BINDINGS`' two drifted lists, just here it is an angle rather than a table).
 *
 * `(48, 80, 26)` put the sun almost overhead — elevation 55.7°, `atan(80 / hypot(48, 26))` — and a
 * cast shadow shrinks toward nothing as the light approaches straight up. Measured on an isolated
 * boulder held clear of the ice shelf it sits on: at 55.7° the shadow is a sliver mostly hidden
 * behind the boulder's own silhouette from an ordinary play-height camera; at this angle it is an
 * unmistakable elongated patch, 98,450 shadow-coloured pixels in the same 800×450 frame against
 * 74,903 before — every object in every level reads as standing on the ground rather than pasted
 * onto it. Azimuth is kept close to the original (27.3° vs 28.5°) so the change is depth, not
 * direction.
 */
const SUN_OFFSET = new THREE.Vector3(DAY_LIGHT.x, DAY_LIGHT.y, DAY_LIGHT.z);

/** How much thicker than a mountain morning the air over a map is. */
const HORIZON_AIR = 1.7;

/**
 * The lights where the map's own light has been worked out (`lightVolume.ts`). The sky only reaches
 * what sees it then, and the sun only what it shines on, so the two can stand as far apart as they do
 * on a clear day: about three to one, where before they were the same and nothing had a shaded side.
 */
export const BAKED_LIGHT = {
  hemi: 0.95,
  sun: 3.4,
  sky: 1.05,
  /** The baked light off the walls counts an open sky as 1; this is what one comes to here. */
  bounce: 1.6,
  /** What there is to see by at the back of a cave, where nothing from outside arrives. */
  least: 0.5,
  /** And how much more than that a player has: they stand out a little from the rock behind them. */
  body: 0.15,
  /** An eye used to a cave lets in this much more. */
  opening: 2.6,
} as const;

/** How far an eye has opened for a place's darkness, 0..1: at once in a canyon, not at all in a wood, where the sun still gets in. */
export function eyeOpening(darkness: number): number {
  const a = Math.min(1, Math.max(0, (darkness - 0.05) / 0.95));
  return 1 - (1 - a) * (1 - a);
}

/** And for how little sky there is over it, 0..1, whatever the zone says: the floor of a deep canyon is day, seen by an eye that is used to it. */
export function shadeOpening(overhead: number): number {
  const a = Math.min(1, Math.max(0, (0.34 - overhead) / 0.2));
  return 0.9 * a * a * (3 - 2 * a);
}

interface Offset {
  x: number;
  y: number;
  z: number;
}

/**
 * Where the sun sits for a given focus point. Pure and exported so the angle itself is checkable
 * without a GL context — the constructor and `updateShadowFocus` both call this rather than each
 * writing `sun.position.set(...)` by hand, which is exactly how `(48, 80, 26)` and `x + 48, 80, z +
 * 26` were still two numbers agreeing with each other by coincidence rather than by construction.
 */
export function sunPositionFor(targetX: number, targetZ: number, from: Offset = SUN_OFFSET): Offset {
  return { x: targetX + from.x, y: from.y, z: targetZ + from.z };
}

/** Half the width of ground the shadow map covers. */
export const SHADOW_EXTENT = 45;
/** How far ahead of the player that ground is centred: they look at what is in front of them. */
export const SHADOW_LEAD = 22;

/**
 * Where to centre the shadow map for a player at (x, z) facing `yaw`.
 *
 * It covered 140 m round the player, 7 cm a texel at the high tier and 14 at medium, and shadow
 * edges were staircases a player could count. It covers 90 m now and most of that is ahead, so it
 * still reaches 67 m into the view. And it moves in whole texels as the light sees them: moved
 * freely, every edge crawls as the player walks, which a coarser map had hidden.
 */
export function shadowFocusFor(x: number, z: number, yaw: number, mapSize: number, sun: Offset = SUN_OFFSET): { x: number; z: number } {
  const texel = (SHADOW_EXTENT * 2) / mapSize;
  const fx = x + Math.sin(yaw) * SHADOW_LEAD;
  const fz = z + Math.cos(yaw) * SHADOW_LEAD;
  // The light's sideways axis lies flat; a step along its other one is foreshortened by its height.
  const flat = Math.hypot(sun.x, sun.z);
  const hx = sun.x / flat;
  const hz = sun.z / flat;
  const steep = sun.y / Math.hypot(flat, sun.y);
  const across = Math.round((fx * -hz + fz * hx) / texel) * texel;
  const along = Math.round((fx * hx + fz * hz) / (texel / steep)) * (texel / steep);
  return { x: across * -hz + along * hx, z: across * hx + along * hz };
}

export interface DarknessValues {
  amount: number;
  skyScale: number;
  fogDensity: number;
  hemiIntensity: number;
  sunIntensity: number;
  /**
   * How much of the environment map's indirect light survives.
   *
   * Added when image-based lighting arrived, and not optional: `scene.environment` lights every
   * surface from every direction and `setDarkness` did not control it, so the first build with IBL
   * turned the cave back into an evenly lit room and silently undid the darkness work. Anything
   * that puts light into the scene has to dim with the rest of it.
   */
  envIntensity: number;
}

/**
 * What a zone's darkness does to the sky, the fog and the lights.
 *
 * Pure, and separated from the renderer it drives, because this is the part with a right answer
 * and the part that needs a GPU to run is not. `ZoneDef.darkness` had never been read by anything
 * — the jungle declares 0.05, the cave 0.75, the canyon 0.15, all documented as a "0..1
 * fog/darkness hint for the client" — so the cave was lit exactly like the clearing.
 *
 * Three things move together because moving one reads as a colour filter rather than a place: the
 * sky darkens so the fog has something to fade *into*, the fog thickens so the far wall vanishes,
 * and the lights drop so the geometry itself dims.
 *
 * **Fog is only darkness if the fog is darker than what it hides.** The first version of this
 * ramped the density hard and the sky gently, and a screenshot from inside the cave came back
 * *brighter* than the same camera with the feature switched off: thick fog toward a 38%-of-sky
 * blue does not hide a cave, it fills it with sky. Measured at +2.4% where it was meant to be
 * far below. So the sky is now the aggressive half of the pair — at full darkness it keeps 5% of
 * the level's colour, which is an unlit interior rather than dusk — and density only decides how
 * quickly the geometry disappears into it.
 *
 * The ramp is a smoothstep rather than a line because the two ends want opposite things. A zone
 * declaring 0.05 is saying "very slightly enclosed" and must be indistinguishable from open air;
 * a linear 0.95 factor took 5% off the sky of the ordinary jungle, which is a visible dimming of
 * the whole map for a value that meant nothing. Smoothstep is flat at both ends and steep in the
 * middle, so 0.05 costs 0.7% and 0.75 costs 84%.
 *
 * The two light floors are the constraint that keeps "dark" playable, and they are floors rather
 * than gentle coefficients so that tuning the ramp can never quietly erase them. Without a sun a
 * cave has no edges at all and this game asks players to jump between ledges in there; without a
 * little hemisphere fill every surface the sun misses is pure black. The sky has no floor worth
 * defending, because a cave that opens onto nothing really should read as nothing.
 */
const SUN_FLOOR = 0.32;
const HEMI_FLOOR = 0.18;
/**
 * The environment keeps a tenth of its strength underground.
 *
 * Not zero, because the environment is what gives a smooth surface anything to reflect: an ice
 * column in an unlit crevasse with no indirect light at all goes matte black and loses its shape
 * entirely, which is worse than being a little brighter than a real cave would be.
 */
const ENV_FLOOR = 0.1;

export function darknessValues(darkness: number, baseFogDensity: number): DarknessValues {
  const amount = Number.isFinite(darkness) ? Math.max(0, Math.min(1, darkness)) : 0;
  const t = amount * amount * (3 - 2 * amount);
  return {
    amount,
    skyScale: 1 - t * 0.95,
    fogDensity: baseFogDensity * (1 + t * 5.5),
    hemiIntensity: HEMI_BASE * Math.max(HEMI_FLOOR, 1 - t * 0.88),
    sunIntensity: SUN_BASE * Math.max(SUN_FLOOR, 1 - t * 0.7),
    envIntensity: Math.max(ENV_FLOOR, 1 - t * 0.9),
  };
}

/**
 * Rendering shell: canvas, camera rig, lights, fog, and the adaptive frame governor.
 *
 * The camera lives inside a "rig" group. In VR the headset drives the camera *inside* the rig
 * and the rig is placed at the player's simulated feet — which is precisely the separation the
 * VR player model needs (room-scale movement inside a simulated body).
 */
export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /** Player origin. Position this at the simulated feet position every frame. */
  readonly rig = new THREE.Group();
  /** In a headset, how far up the room the ground is, m: the room's own floor is under the grass (`Stance`). */
  groundInRoom = 0;
  readonly sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight | null = null;
  private readonly skyFill = new THREE.Color();
  /** The level's own fog and sky, kept so darkness is applied *to* them rather than compounding. */
  private baseFogDensity = 0;
  private baseSkyColor = new THREE.Color(0xffffff);
  /** Scratch for the sRGB components of the sky, so `setDarkness` allocates nothing per frame. */
  private skyRgb = { r: 1, g: 1, b: 1 };
  private darkness = 0;
  private readonly eye = new THREE.Vector3();
  private moment: SkyMoment = 'day';
  /** How the sky lights the map now: the moment's, or that with some of a shower over it. */
  private look: SkyLook = SKY_LOOKS.day;
  /** The panorama with its clouds going over, and how much of a shower has come over it. */
  private readonly dome = new SkyDome();
  private shower = 0;
  private overcast: { texture: THREE.DataTexture; horizon: THREE.Color } | null = null;
  private overcastAsked = false;
  /** The photographed horizon's colour, which the fog takes, before any shower. */
  private readonly clearHorizon = new THREE.Color(0xffffff);
  private viewReach = 0;
  /**
   * The level's image-based lighting, rebuilt per level and disposed with the old one.
   *
   * Held rather than left on the scene alone because it is a render target of a few megabytes and
   * a session that visits both maps repeatedly would otherwise accumulate one per visit.
   */
  private environment: THREE.Texture | null = null;
  /** The map's photographed sky, once it has loaded — see `hdriSky.ts`. Null means the gradient. */
  private skyPhoto: THREE.DataTexture | null = null;
  /** Which sky the fog's colour was measured from; null while it is the level's flat one. */
  private skyPhotoMoment: SkyMoment | null = null;
  /** Which level a sky download belongs to, so a slow one cannot land on the next map. */
  private skyLevelId = '';
  private disposed = false;
  /**
   * The post-processing chain, or null when the profile does not want one.
   *
   * `Settings.postProcessing` has existed since the settings screen did — offered as a toggle, set
   * true on the high profile — and had no consumer anywhere in the codebase. It switched nothing.
   */
  private post: PostChain | null = null;
  readonly places: LightVolume;

  private profile: PerformanceProfile;
  /** Kept so a settings change can recompute the profile — `profileFor` needs the platform. */
  private readonly platform: PlatformKind;
  private pixelRatio: number;
  private container: HTMLElement;
  private frameTimes: number[] = [];
  private lastTierChange = 0;
  /** When the governor last dropped a tier, so it does not climb straight back into it. */
  private lastDemotion: number | null = null;
  private currentTier: QualityTier = 'medium';
  private governorEnabled = true;
  /**
   * The headset's own refresh rate while one is presenting, else 0 (`platform/vr/displayRate.ts`).
   * The governor holds whichever is higher, this or the profile's target.
   */
  private displayHz = 0;

  /** Fired when the governor changes tier, so the UI/analytics can react. */
  onTierChange: ((tier: QualityTier) => void) | null = null;

  constructor(options: RendererOptions) {
    this.container = options.container;
    this.profile = options.profile;
    this.platform = options.platform;
    this.pixelRatio = options.pixelRatio;

    this.renderer = new THREE.WebGLRenderer({
      antialias: options.profile.antialias,
      powerPreference: options.platform === 'mobile' ? 'low-power' : 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    prepareScans(this.renderer);
    // ACES filmic, replacing three.js's default of no tone mapping at all.
    //
    // Without it, anything brighter than white is clipped flat — which is most of a snowfield lit
    // by a sun and an environment — so highlights lose all their shape and the picture reads as
    // washed out rather than bright. ACES rolls those values off instead, and it is the curve the
    // rest of the industry grades against, so colours chosen here look the same elsewhere.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = EXPOSURE;
    this.renderer.setPixelRatio(this.pixelRatio * options.profile.renderScale);
    this.renderer.setSize(options.container.clientWidth || 1, options.container.clientHeight || 1, false);
    this.renderer.shadowMap.enabled = options.profile.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.xr.enabled = options.platform === 'vr';
    options.container.append(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(options.platform === 'vr' ? 90 : 72, 1, 0.05, 600);
    this.camera.position.set(0, 1.6, 0);
    this.rig.add(this.camera);
    this.scene.add(this.rig);
    this.scene.add(this.dome.mesh);

    // Ground colour is a placeholder until `applyLevel` reads the level's own — 0x3d5232 is the
    // jungle floor, and it was the bounce light on every map until levels got to choose.
    const hemi = new THREE.HemisphereLight(0xbfe6ff, 0x3d5232, HEMI_BASE);
    this.scene.add(hemi);
    this.hemi = hemi;

    this.sun = new THREE.DirectionalLight(0xfff2d0, SUN_BASE);
    const initialSun = sunPositionFor(0, 0);
    this.sun.position.set(initialSun.x, initialSun.y, initialSun.z);
    this.sun.castShadow = options.profile.shadows;
    this.sun.shadow.mapSize.set(options.profile.shadowMapSize, options.profile.shadowMapSize);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 220;
    const extent = SHADOW_EXTENT;
    this.sun.shadow.camera.left = -extent;
    this.sun.shadow.camera.right = extent;
    this.sun.shadow.camera.top = extent;
    this.sun.shadow.camera.bottom = -extent;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 1.6;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    this.places = new LightVolume(this.renderer, this.scene);

    globalThis.addEventListener('resize', this.onResize);
    this.buildComposer();
    this.onResize();
  }

  /**
   * Build or tear down the post-processing chain for the current profile.
   *
   * Never runs in VR, and the profile enforces that rather than this code trusting itself to: an
   * `EffectComposer` renders the scene into its own target, and WebXR owns the render target per
   * eye, so a composer in a headset renders one eye's worth of the wrong thing. `profileFor` sets
   * `postProcessing = false` for the VR platform outright.
   *
   * Tone mapping moves to `OutputPass` here, and is not applied twice: three.js only tone-maps when
   * the destination is the canvas or an XR target, so rendering into the composer's buffer skips
   * it and the final pass performs it once, reading the same `renderer.toneMapping` set in the
   * constructor.
   */
  private buildComposer(): void {
    if (this.post) disposePostChain(this.post);
    this.post = null;
    if (!this.profile.postProcessing) return;
    this.post = buildPostChain(this.renderer, this.scene, this.camera, { antialias: this.profile.antialias });
  }

  /** Whether ambient occlusion is drawn this frame (false with no post-processing). */
  get ambientOcclusion(): boolean {
    return this.post?.ao.enabled ?? false;
  }

  /** Turn ambient occlusion off and on, for an A/B under automation; the profile still decides. */
  setAmbientOcclusion(enabled: boolean): void {
    if (this.post) this.post.ao.enabled = enabled;
  }

  applyLevel(level: LevelDef): void {
    this.scene.background = new THREE.Color(level.skyColor);
    this.scene.fog = new THREE.FogExp2(level.skyColor, level.fogDensity);
    this.camera.far = this.farPlane();
    this.camera.updateProjectionMatrix();

    // Remembered so `setDarkness` has something to return to. Without a stored baseline every
    // frame would darken the *previous* frame's values and the world would fade to black.
    this.baseFogDensity = level.fogDensity;
    this.baseSkyColor.set(level.skyColor);

    // The bounce light. `LevelDef.ambientColor` is declared by every level — the jungle's forest
    // 0x4c6b3f, the glacier's cold 0x6d8ba8 — and nothing had ever read it, so the hemisphere's
    // lower colour stayed fixed at the jungle floor green for every map.
    //
    // Only the ground half is bound. Rebinding the sky half to `level.skyColor` was tried first
    // and measured: it moved the glacier *away* from blue, because the hand-picked 0xbfe6ff is a
    // more saturated tint than the pale sky the map wants behind its horizon. `skyColor` already
    // has two jobs — background and fog — and a third that fights them is not an improvement.
    //
    // Worth knowing how small this is. `groundColor` lights surfaces facing *downward*, and a map
    // of floors seen from above has almost none, so the honest delta here is a percent or two on
    // undersides and overhangs. It is correct rather than dramatic: a declared field that nothing
    // read now reads, and a map that wants cold bounce light gets it.
    if (this.hemi) this.hemi.groundColor.set(level.ambientColor);

    // Image-based lighting, built from this level's own sky and ground rather than a downloaded
    // HDRI. It is what makes a `MeshStandardMaterial` worth having: with nothing to reflect, a
    // standard material is *flatter* than the lambert one it replaces, because it has a specular
    // term and no light to put in it. Ice is the worst case and half the glacier is ice.
    //
    // The sun direction is taken from the directional light rather than restated, so a highlight
    // in a reflection always agrees with the direction the shadows fall.
    this.environment?.dispose();
    this.environment = buildSkyEnvironment(this.renderer, {
      skyColor: level.skyColor,
      groundColor: level.ambientColor,
      sunDirection: this.sun.position.clone().normalize(),
    });
    this.scene.environment = this.environment;

    this.darkness = 0;
    // Back to the gradient until this map's photographed sky arrives (if it has one).
    this.skyPhoto?.dispose();
    this.skyPhoto = null;
    this.skyPhotoMoment = null;
    this.dome.set(null);
    this.scene.environmentRotation.set(0, 0, 0);
    this.skyLevelId = level.id;
    this.light();
    void this.applySkyPhoto(level.id);
    void this.places.use(level.id, () => this.moment).then((lit) => {
      if (!lit || this.disposed) return;
      this.light();
      this.setDarkness(this.darkness);
    });
    this.setDarkness(0);
  }

  /** Put another sky over the map that is loaded. The gradient stands in until its photograph is here. */
  setMoment(moment: SkyMoment): void {
    if (moment === this.moment) return;
    this.moment = moment;
    this.light();
    if (this.skyLevelId) void this.applySkyPhoto(this.skyLevelId);
    this.setDarkness(this.darkness);
  }

  /**
   * How much of a shower is overhead, 0..1, over a day: the overcast comes across, the sun goes soft and
   * then goes, and the ground gets wet. `setDarkness` has to be called after it, as it is every frame.
   */
  setShower(amount: number): void {
    const now = this.moment === 'day' ? amount : 0;
    if (now > 0 && !this.overcastAsked) void this.fetchOvercast();
    if (now === this.shower) return;
    this.shower = now;
    this.light();
  }

  /** What falls in a shower on this map. */
  private get showerMoment(): SkyMoment {
    return this.skyLevelId === 'glacier-world' ? 'snow' : 'rain';
  }

  private async fetchOvercast(): Promise<void> {
    this.overcastAsked = true;
    const { photo } = SKY_LOOKS[this.showerMoment];
    if (!photo || this.profile.textureDetail === 'none') return;
    const loaded = await loadSkyPhoto(photo);
    if (!loaded) return;
    if (this.disposed) {
      loaded.texture.dispose();
      return;
    }
    // Its last few degrees are brown with the photographer's own haze: the air here is the clouds' grey.
    const { r, g, b } = loaded.horizon;
    const grey = r * 0.2126 + g * 0.7152 + b * 0.0722;
    loaded.horizon.lerp(new THREE.Color(grey * 0.97, grey, grey * 1.04), 0.8);
    this.overcast = loaded;
    this.dome.setOver(loaded.texture, 0);
  }

  /** The clouds and their shadows where they are at a time in seconds. */
  private drift(): void {
    const time = performance.now() / 1000;
    this.dome.update(time, this.scene.backgroundIntensity, this.overcast ? this.shower : 0);
    const gone = time * CLOUD_PACE;
    this.places.setClouds(gone * WIND_WAY.x, gone * WIND_WAY.z, CLOUD_SHADE[this.moment] * (1 - this.shower));
  }

  get currentMoment(): SkyMoment {
    return this.moment;
  }

  private light(): void {
    this.look = showeryLook(skyLook(this.skyLevelId, this.moment), SKY_LOOKS[this.showerMoment], this.shower);
    const { look } = this;
    this.sun.color.setHex(look.colour);
    this.hemi?.color.setHex(look.sky);
    const at = sunPositionFor(this.sun.target.position.x, this.sun.target.position.z, look.light);
    this.sun.position.set(at.x, at.y, at.z);
    this.places.setMoment(this.moment, look, this.shower, skyLook(this.skyLevelId, 'day'));
    this.places.setStrength(BAKED_LIGHT.bounce, BAKED_LIGHT.least, BAKED_LIGHT.body);
    WETNESS.value = look.wet;
    RAIN_ON_WATER.value = look.wet;
  }

  /**
   * How enclosed the player is, 0..1 — the zone hint the level has always carried and nothing
   * ever read.
   *
   * `ZoneDef.darkness` is documented as "0..1 fog/darkness hint for the client" and set to 0.75
   * for the cave, 0.15 for the canyon and 0.05 for the jungle. No client code ever looked a zone
   * up, so the cave was lit exactly like the clearing outside it.
   *
   * Three things move together, because changing only one reads as a filter rather than a place:
   * the sky darkens so the fog has something to fade *into*, the fog thickens so the far wall of
   * the cave disappears, and the lights drop so the geometry itself is dimmer. The sun keeps a
   * little of its strength at full darkness — a cave with no directional light at all loses every
   * edge, and a player needs to see the ledge they are about to jump to.
   */
  setDarkness(darkness: number): void {
    const { look } = this;
    const values = darknessValues(darkness, this.baseFogDensity * look.fog);
    this.darkness = values.amount;

    // Scaled in sRGB, not linear, because `skyScale` is a statement about how dark the sky should
    // *look*. `Color.multiplyScalar` works in the renderer's linear working space, where halving a
    // channel only takes about a quarter off the displayed brightness — the first attempt asked
    // for a fifth of the sky inside the cave and a screenshot came back at roughly half, still
    // reading as an overcast afternoon. Converting out, scaling, and converting back makes the
    // number mean what the zone data intends.
    this.baseSkyColor.getRGB(this.skyRgb, THREE.SRGBColorSpace);
    // A photograph brings its own colour; the flat sky is the day's, and is tinted towards this one.
    const tint = this.skyPhotoMoment === this.moment ? [1, 1, 1] as const : look.tint;
    if (this.skyPhotoMoment === this.moment) {
      const over = this.overcast?.horizon ?? this.skyFill.copy(this.clearHorizon).multiplyScalar(0.7);
      this.baseSkyColor.copy(this.clearHorizon).lerp(over, this.shower).getRGB(this.skyRgb, THREE.SRGBColorSpace);
    }
    const sky = new THREE.Color().setRGB(
      this.skyRgb.r * values.skyScale * tint[0],
      this.skyRgb.g * values.skyScale * tint[1],
      this.skyRgb.b * values.skyScale * tint[2],
      THREE.SRGBColorSpace,
    );
    // With a photographed sky the panorama stays and is dimmed instead; `skyScale` is a statement
    // about displayed brightness, so it is taken back to linear for the intensity.
    this.scene.background = sky;
    this.dome.mesh.visible = this.skyPhoto !== null;
    this.scene.backgroundIntensity = this.skyPhoto ? values.skyScale ** 2.2 : 1;
    const fog = this.scene.fog;
    if (fog instanceof THREE.FogExp2) {
      fog.color.copy(sky);
      fog.density = values.fogDensity;
    }

    if (this.hemi) this.hemi.intensity = values.hemiIntensity * look.hemi;
    this.sun.intensity = values.sunIntensity * look.sun;
    // Dry in the cave, whatever it is doing outside.
    WETNESS.value = look.wet * (1 - Math.min(1, values.amount * 1.3));
    // The environment lights every surface from every direction, so it has to dim with the rest or
    // a cave is simply a room with thicker fog. Missing this is how the first build with IBL threw
    // away the whole darkness feature without changing a line of it.
    this.scene.environmentIntensity = values.envIntensity;
    this.renderer.toneMappingExposure = EXPOSURE;
    if (this.places.lit) this.bakedDarkness(values);
    this.lightHorizon();
  }

  /** The far land is under the same sun, sky and air as the map: what `setDarkness` just set. */
  private lightHorizon(): void {
    const fog = this.scene.fog;
    if (!(fog instanceof THREE.FogExp2)) return;
    // A lamp's strength over pi is what a white thing facing it gives back.
    // The air it comes through has taken some of a low sun's colour before it is seen from here.
    const { sun } = HORIZON_LIGHT;
    const grey = this.sun.color.r * 0.2126 + this.sun.color.g * 0.7152 + this.sun.color.b * 0.0722;
    sun.value.copy(this.sun.color).lerp(this.skyFill.setRGB(grey, grey, grey), 0.45).multiplyScalar(this.sun.intensity / Math.PI);
    HORIZON_LIGHT.sky.value.copy(fog.color).multiplyScalar(this.scene.environmentIntensity);
    if (this.hemi) HORIZON_LIGHT.sky.value.add(this.skyFill.copy(this.hemi.color).multiplyScalar(this.hemi.intensity / Math.PI));
    HORIZON_LIGHT.air.value.copy(fog.color);
    const beams = this.moment === 'day' && this.shower < 0.2 && this.places.lit;
    setMist(mistLook(this.skyLevelId), this.sun.color, Math.min(1, this.look.sun / 1.3) * (1 - this.shower), this.look.light, (1 - this.darkness) ** 2, beams, this.post === null);
    // No light spills in this air but what the mist itself throws on.
    if (this.post) this.post.bloom.enabled = mistLook(this.skyLevelId) === null;
    HORIZON_LIGHT.haze.value = this.baseFogDensity > 0 ? (fog.density / this.baseFogDensity) * HORIZON_AIR : 1;
    const mist = mistLook(this.skyLevelId);
    if (mist) {
      HORIZON_LIGHT.haze.value *= mist.land;
      const { r, g, b } = HORIZON_LIGHT.air.value;
      HORIZON_LIGHT.air.value.setRGB(r * mist.tint[0] ** 0.5, g * mist.tint[1] ** 0.5, b * mist.tint[2] ** 0.5, THREE.LinearSRGBColorSpace);
    }
  }

  /**
   * The same place where the light is baked: the rock is already dark, so nothing is dimmed. The eye
   * opens instead, and the air in the cave takes the cave's own colour and not the sky's.
   */
  private bakedDarkness(values: DarknessValues): void {
    const { look } = this;
    // A zone is a ball, and part of the cave's lies out on the open ground: an eye out there has not opened.
    const eye = this.camera.getWorldPosition(this.eye);
    const t = eyeOpening(values.amount) * (1 - Math.min(1, this.places.overhead(eye.x, eye.y, eye.z) / 0.75));
    if (this.hemi) this.hemi.intensity = BAKED_LIGHT.hemi * look.hemi;
    this.sun.intensity = BAKED_LIGHT.sun * look.sun;
    this.scene.environmentIntensity = BAKED_LIGHT.sky;
    this.scene.backgroundIntensity = 1;
    const shade = shadeOpening(this.places.overhead(eye.x, eye.y, eye.z));
    this.renderer.toneMappingExposure = EXPOSURE * (1 + (BAKED_LIGHT.opening - 1) * Math.max(t, shade));
    const fog = this.scene.fog;
    if (fog instanceof THREE.FogExp2) fog.density = this.baseFogDensity * look.fog * (1 + t * 1.5);
  }

  /**
   * How far the eye is under a pool's surface, over whatever `setDarkness` just set: call it after,
   * every frame. The sky goes with the fog, or it would show through the water in full colour.
   */
  setUnderwater(depth: number): void {
    const fog = this.scene.fog;
    if (!(fog instanceof THREE.FogExp2)) return;
    const look = underwaterLook(depth, this.darkness, fog.density);
    if (look.amount <= 0) return;
    fog.density = look.fogDensity;
    fog.color.lerp(new THREE.Color(look.color), look.amount);
    this.scene.background = fog.color;
    this.dome.mesh.visible = false;
    this.scene.backgroundIntensity = 1;
    HORIZON_LIGHT.air.value.copy(fog.color);
    HORIZON_LIGHT.haze.value = 1 + look.amount * 11;
    setMist(null, this.sun.color, 0, this.look.light, 0, false);
  }

  /**
   * The furthest anything in the level can be from the camera — the land beyond the edge cliffs.
   * Without it the far plane (sized to the play area) cut the hills off at the horizon.
   */
  setViewReach(metres: number): void {
    this.viewReach = metres;
    this.camera.far = this.farPlane();
    this.camera.updateProjectionMatrix();
  }

  private farPlane(): number {
    return Math.max(200, this.profile.drawDistance * 2.2, this.viewReach);
  }

  get currentDarkness(): number {
    return this.darkness;
  }

  setProfile(profile: PerformanceProfile, tier: QualityTier): void {
    this.profile = profile;
    this.currentTier = tier;
    this.renderer.setPixelRatio(this.pixelRatio * profile.renderScale);
    this.renderer.shadowMap.enabled = profile.shadows;
    this.sun.castShadow = profile.shadows;
    this.sun.shadow.mapSize.set(profile.shadowMapSize, profile.shadowMapSize);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.camera.far = this.farPlane();
    this.camera.updateProjectionMatrix();
    // The governor can drop a tier mid-match, and post-processing is one of the things a dropped
    // tier gives up — so the chain is rebuilt rather than left running at the old cost.
    this.buildComposer();
    this.onResize();
  }

  get tier(): QualityTier {
    return this.currentTier;
  }

  /** The profile in force right now, which is not the one the caller was constructed with. */
  get currentProfile(): PerformanceProfile {
    return this.profile;
  }

  setGovernorEnabled(enabled: boolean): void {
    this.governorEnabled = enabled;
  }

  /**
   * Apply a settings change to what is actually rendered.
   *
   * This used to set one boolean and stop, which meant every graphics setting on the Settings
   * screen was inert. `profileFor` reads shadows, post-processing, render scale, draw distance,
   * detailed players and target FPS out of the settings — and nothing recomputed the profile when
   * they changed. A player turning shadows off to claw back frame rate saw the toggle move and
   * nothing else, until the governor happened to change tier for its own reasons and quietly
   * applied their choice minutes later.
   *
   * With `quality: 'auto'` the governor still owns the tier, so the current one is kept and only
   * the explicit settings are re-applied over it. With a tier chosen by hand that tier wins and
   * the governor is off.
   */
  applySettings(settings: Settings): void {
    this.governorEnabled = settings.graphics.quality === 'auto';
    const tier = settings.graphics.quality === 'auto' ? this.currentTier : settings.graphics.quality;
    this.setProfile(profileFor(this.platform, tier, settings), tier);
  }

  /**
   * Adaptive quality. Sustained long frames drop a tier; sustained headroom climbs one.
   *
   * The arithmetic lives in `governor.ts` so it can be tested without a GL context — the part
   * that goes wrong here is thresholds, not rendering, and a tier that oscillates looks fine in
   * every screenshot ever taken of it.
   */
  governFrame(dtMs: number, now: number): void {
    if (!this.governorEnabled) return;
    this.frameTimes.push(dtMs);
    if (this.frameTimes.length > 180) this.frameTimes.shift();

    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const next = nextTier({
      tier: this.currentTier,
      p90Ms: sorted[Math.floor(sorted.length * 0.9)] ?? 16,
      samples: this.frameTimes.length,
      sinceChangeMs: now - this.lastTierChange,
      sinceDemotionMs: this.lastDemotion === null ? Infinity : now - this.lastDemotion,
      floorFps: Math.max(this.profile.targetFps, this.displayHz),
    });
    if (!next || next === this.currentTier) return;

    if (isDemotion(this.currentTier, next)) this.lastDemotion = now;
    this.currentTier = next;
    this.lastTierChange = now;
    this.frameTimes.length = 0;
    this.onTierChange?.(next);
  }

  /** The refresh rate a presenting headset runs at; 0 when none is. */
  setDisplayRate(hz: number): void {
    this.displayHz = hz;
  }

  /**
   * Have the shaders of everything in the scene compiled before it is drawn, without holding up the page.
   *
   * Drawing compiles whatever is missing and waits for it there and then, one after another: thirty
   * programs for a map, over half the time from pressing Start to the menu on a phone. Asked for
   * together and polled, a driver that can (`KHR_parallel_shader_compile`: every phone, headset and
   * desktop browser drawing with a real graphics card) builds them side by side while the loading
   * screen goes on moving. Without the extension this asks and returns, and the first frame waits as
   * it always did.
   */
  async prepare(): Promise<void> {
    const { renderer } = this;
    // Compiled for where they will be drawn: the colour space and the tone mapping are in the code.
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(this.post && !renderer.xr.isPresenting ? this.post.composer.readBuffer : null);
    const materials = renderer.compile(this.scene, this.camera);
    renderer.setRenderTarget(target);
    await untilReady(materials, (material) => {
      // None at all for a material something has replaced since: nothing is waiting for that one.
      const program = (renderer.properties.get(material) as { currentProgram?: { isReady(): boolean } }).currentProgram;
      return !program || program.isReady();
    });
  }

  /**
   * A room of its own, drawn in place of the world and not in it: only what the player carries (the rig, its
   * hands and panels) is seen, against black, lit by `environment`. The world goes on behind it.
   */
  room: { environment: THREE.Texture } | null = null;

  render(): void {
    const { room, scene } = this;
    this.drift();
    if (!room) {
      this.draw();
      return;
    }
    const world = scene.children.filter((o) => o !== this.rig && o.visible);
    const { background, fog, environment, environmentIntensity } = scene;
    for (const o of world) o.visible = false;
    Object.assign(scene, { background: null, fog: null, environment: room.environment, environmentIntensity: 1 });
    this.draw();
    Object.assign(scene, { background, fog, environment, environmentIntensity });
    for (const o of world) o.visible = true;
  }

  private draw(): void {
    // `isPresenting` is checked as well as the profile because a session can begin after the
    // renderer was built — the player enters VR from a desktop page — and a composer left running
    // into an XR frame renders one eye of the wrong buffer.
    if (this.post && !this.renderer.xr.isPresenting) this.post.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /**
   * This frame as a PNG, `ratio` pixels to a CSS pixel, and the screen left as it was.
   *
   * The canvas keeps nothing once a frame has been shown, so the copy is taken in the same turn as
   * the draw: `toBlob` reads the pixels when it is called and only encodes later.
   */
  photograph(ratio: number): Promise<Blob | null> {
    const before = this.renderer.getPixelRatio();
    const fit = (value: number): void => {
      this.renderer.setPixelRatio(value);
      this.onResize();
      this.render();
    };
    fit(ratio);
    const photo = new Promise<Blob | null>((resolve) => this.renderer.domElement.toBlob(resolve, 'image/png'));
    fit(before);
    return photo;
  }

  setAnimationLoop(loop: ((time: number, frame?: XRFrame) => void) | null): void {
    this.renderer.setAnimationLoop(loop);
  }

  /** Keep the shadow frustum over what the player is looking at — one cascade is enough at this scale. */
  updateShadowFocus(playerX: number, playerZ: number, yaw: number): void {
    if (!this.profile.shadows) return;
    const { x, z } = shadowFocusFor(playerX, playerZ, yaw, this.profile.shadowMapSize, this.look.light);
    const sunPos = sunPositionFor(x, z, this.look.light);
    this.sun.position.set(sunPos.x, sunPos.y, sunPos.z);
    this.sun.target.position.set(x, 0, z);
    this.sun.target.updateMatrixWorld();
  }

  /**
   * Swap the gradient sky for the map's photographed one once it has downloaded.
   *
   * The gradient stays up until then — a slow network gets the old sky, never a black one — and
   * the lowest tier never asks, because a device that cannot afford a texture on the ground cannot
   * afford a 1024×512 half-float panorama and its PMREM either.
   */
  private async applySkyPhoto(levelId: string): Promise<void> {
    const moment = this.moment;
    const look = skyLook(levelId, moment);
    const photo = look.photo ?? SKY_PHOTOS[levelId];
    if (!photo || this.profile.textureDetail === 'none') return;
    const loaded = await loadSkyPhoto(photo);
    if (!loaded || this.disposed || this.skyLevelId !== levelId || this.moment !== moment) {
      loaded?.texture.dispose();
      return;
    }
    const lightDirection = new THREE.Vector3(look.light.x, look.light.y, look.light.z).normalize();
    const rotation = skyRotation(loaded.analysis.sunAzimuth, lightDirection);
    this.dome.set(loaded.texture, rotation, look.light, loaded.analysis.sunElevation);
    this.scene.environmentRotation.set(0, rotation, 0);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const environment = pmrem.fromEquirectangular(loaded.texture).texture;
    pmrem.dispose();
    this.environment?.dispose();
    this.environment = environment;
    this.scene.environment = environment;

    this.skyPhoto?.dispose();
    this.skyPhoto = loaded.texture;
    this.skyPhotoMoment = moment;
    // Fog fades distant geometry into the photographed horizon, not into the level's flat colour:
    // a fog that is not the sky's own horizon draws a seam round the whole map.
    this.clearHorizon.copy(loaded.horizon);
    this.baseSkyColor.copy(loaded.horizon);
    this.setDarkness(this.darkness);
  }

  dispose(): void {
    this.disposed = true;
    this.dome.dispose();
    this.overcast?.texture.dispose();
    this.skyPhoto?.dispose();
    globalThis.removeEventListener('resize', this.onResize);
    if (this.post) disposePostChain(this.post);
    this.environment?.dispose();
    this.places.dispose();
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /** The page area the world is drawn in, in CSS pixels. */
  get pageSize(): { width: number; height: number } {
    return { width: this.container.clientWidth || globalThis.innerWidth, height: this.container.clientHeight || globalThis.innerHeight };
  }

  private onResize = (): void => {
    const { width, height } = this.pageSize;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    if (this.post) resizePostChain(this.post, this.renderer, width, height);
  };
}
