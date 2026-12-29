import { isBotLevel } from '../ai/bot.js';
import type { BotLevel } from '../ai/bot.js';
import type { MicMode } from '../voice/gate.js';
import { DEFAULT_MIC_THRESHOLD } from '../voice/gate.js';

export type QualityTier = 'low' | 'medium' | 'high';

export interface GraphicsSettings {
  /** 'auto' lets the device probe and the frame-time governor choose. */
  quality: QualityTier | 'auto';
  shadows: boolean;
  postProcessing: boolean;
  /** Render scale multiplier (0.5–1.5). */
  renderScale: number;
  /** How many other players get full-detail avatars. */
  maxDetailedPlayers: number;
  targetFps: number;
  /**
   * Multiplier on how much scenery the tier draws, 0.25–1. Thins only; it cannot ask for more
   * than the tier and the platform already allow.
   *
   * Replaces a "Draw distance" slider that moved nothing. Measured: dropping the medium tier from
   * 120 m to 70 changed the frame by zero draw calls and zero triangles, because nothing culls by
   * distance — props are thinned by *count*, which is what this scales.
   */
  sceneryDetail: number;
}

export interface AudioSettings {
  master: number;
  sfx: number;
  music: number;
  voice: number;
  spatialVoice: boolean;
  /**
   * How the microphone opens: only while the Talk control is held, or whenever you speak.
   *
   * Defaults to `push`. A social game wants open mic and most players will switch to it, but the
   * default has to be the one that cannot embarrass somebody who never opened this panel.
   */
  micMode: MicMode;
  /** Loudness an open mic must reach before it transmits, 0..1. */
  micThreshold: number;
  /**
   * `deviceId` of the chosen input, or '' for the system default.
   *
   * Stored because a headset and a webcam are both microphones and the browser's idea of the
   * default is rarely the one in front of the player's face.
   */
  micDeviceId: string;
}

export type Handedness = 'right' | 'left';

/**
 * How a VR player moves.
 *
 * `arms` is the default and the design the game is built around: hands only, no stick and no
 * hop button. Two things follow from that. Comfort — nausea in VR comes from the view moving
 * when the body did not ask it to, and a thumbstick or a button-triggered launch is exactly
 * that; when every metre of travel is something your arms did, the mismatch disappears. And
 * skill — if pushing off the world is the only way to move, that one interaction is what
 * players get good at, which is where the depth in this genre lives.
 *
 * `assisted` restores the stick and the hop for players who need to sit, have limited reach, or
 * simply want them. It is an accessibility option, not the intended way to play, and it is
 * slower on purpose so hands stay the fast option.
 */
export type VrLocomotion = 'arms' | 'assisted';

export interface ComfortSettings {
  snapTurn: boolean;
  snapAngleDegrees: number;
  smoothTurnSpeed: number;
  vignette: number;
  /** Player height in metres; 0 = use the runtime's floor calibration. */
  heightCalibration: number;
  /**
   * How long a headset player's arms are in the game, times their own: `ARM_LENGTH`. Anybody may set it,
   * and the band is narrow, because on arms a longer reach is a longer stride.
   */
  armLength: number;
  seated: boolean;
  handedness: Handedness;
  /**
   * How little grip a hand-tracked pinch or a controller trigger needs before it registers as a
   * grab, 0.2 (needs a firm squeeze) to 3 (barely a touch). See `grabThresholdFor` in
   * `platform/vr/comfort.ts` for the mapping — higher must mean easier, which the original
   * `sensitivity * 0.4` wiring got backwards.
   */
  grabSensitivity: number;
  vrLocomotion: VrLocomotion;
}

/** The shortest and the longest anybody's arms may be made. */
export const ARM_LENGTH = { min: 0.85, max: 1.15 };

/**
 * Where a flat-screen camera sits: at the eyes, or behind the head.
 *
 * First person is the default. It is how a headset player sees the game, so cross-play puts the
 * two on one footing (a third-person camera sees over walls, and `concealment.ts` has to send the
 * hunter whoever it can see); it is also what the owner asked for. Third person stays one setting,
 * or one key (P), away. A headset ignores this: its camera is the player's head.
 */
export type CameraView = 'first' | 'third';

export interface ControlSettings {
  view: CameraView;
  invertY: boolean;
  lookSensitivity: number;
  /** Mobile: on-screen joystick radius in CSS pixels. */
  joystickSize: number;
  /** Mobile/PC: hold vs toggle for grab. */
  holdToGrab: boolean;
  gamepadEnabled: boolean;
  hapticStrength: number;
}

export interface Settings {
  graphics: GraphicsSettings;
  audio: AudioSettings;
  comfort: ComfortSettings;
  controls: ControlSettings;
  /** Cross-play can be turned off (e.g. to avoid VR opponents on mobile). */
  crossPlay: boolean;
  /** How good the bots are in practice. Rooms with other people in them keep a mix. */
  botLevel: BotLevel;
  voiceEnabled: boolean;
  /** Whose voices, with voice chat on. `friends` is friends and party, both ways: nobody else hears, or is heard. */
  voiceFrom: 'everyone' | 'friends';
  /** Reduced-motion / high-contrast style accessibility switches. */
  reduceMotion: boolean;
  colorblindSafe: boolean;
  /**
   * Send a crash report when the game breaks.
   *
   * On by default, and the default is the decision worth defending: the reports carry no name,
   * no chat, no voice and no position — `telemetry/errors.ts` strips all of it and the scrubbing
   * is unit tested — and the first headset sessions are the ones where a silent crash costs the
   * most. A player who would rather not can turn it off here, and a build with no DSN never
   * sends anything whatever this says.
   */
  errorReports: boolean;
  /**
   * Streamer mode: while the screen is being broadcast, hide room codes, other players' names
   * (each becomes a stable "Player N") and other players' chat text. Presentation only — it
   * changes nothing anyone else sees, and nothing the server is told. See `client/ui/streamer.ts`.
   */
  streamerMode: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  graphics: {
    quality: 'auto',
    shadows: true,
    postProcessing: true,
    renderScale: 1,
    maxDetailedPlayers: 12,
    targetFps: 60,
    sceneryDetail: 1,
  },
  audio: {
    master: 0.9,
    sfx: 1,
    music: 0.5,
    voice: 1,
    spatialVoice: true,
    micMode: 'push',
    micThreshold: DEFAULT_MIC_THRESHOLD,
    micDeviceId: '',
  },
  comfort: {
    snapTurn: true,
    snapAngleDegrees: 30,
    smoothTurnSpeed: 120,
    vignette: 0.35,
    heightCalibration: 0,
    armLength: 1,
    seated: false,
    handedness: 'right',
    grabSensitivity: 1,
    vrLocomotion: 'arms',
  },
  controls: {
    view: 'first',
    invertY: false,
    lookSensitivity: 1,
    joystickSize: 110,
    holdToGrab: true,
    gamepadEnabled: true,
    hapticStrength: 0.7,
  },
  crossPlay: true,
  botLevel: 'medium',
  voiceEnabled: true,
  voiceFrom: 'everyone',
  reduceMotion: false,
  colorblindSafe: false,
  errorReports: true,
  streamerMode: false,
};

/** Deep-merge stored settings over the defaults, clamping anything out of range. */
export function mergeSettings(stored: unknown): Settings {
  const base: Settings = structuredCloneCompat(DEFAULT_SETTINGS);
  if (!stored || typeof stored !== 'object') return base;
  const raw = stored as Partial<Settings>;

  Object.assign(base.graphics, raw.graphics ?? {});
  Object.assign(base.audio, raw.audio ?? {});
  Object.assign(base.comfort, raw.comfort ?? {});
  Object.assign(base.controls, raw.controls ?? {});
  if (typeof raw.crossPlay === 'boolean') base.crossPlay = raw.crossPlay;
  if (isBotLevel(raw.botLevel)) base.botLevel = raw.botLevel;
  if (typeof raw.voiceEnabled === 'boolean') base.voiceEnabled = raw.voiceEnabled;
  if (raw.voiceFrom === 'everyone' || raw.voiceFrom === 'friends') base.voiceFrom = raw.voiceFrom;
  if (typeof raw.reduceMotion === 'boolean') base.reduceMotion = raw.reduceMotion;
  if (typeof raw.colorblindSafe === 'boolean') base.colorblindSafe = raw.colorblindSafe;
  if (typeof raw.errorReports === 'boolean') base.errorReports = raw.errorReports;
  if (typeof raw.streamerMode === 'boolean') base.streamerMode = raw.streamerMode;

  base.graphics.renderScale = clamp(base.graphics.renderScale, 0.5, 1.5);
  base.graphics.maxDetailedPlayers = Math.round(clamp(base.graphics.maxDetailedPlayers, 2, 16));
  base.graphics.targetFps = Math.round(clamp(base.graphics.targetFps, 30, 144));
  base.graphics.sceneryDetail = clamp(base.graphics.sceneryDetail, 0.25, 1);
  base.audio.master = clamp01(base.audio.master);
  base.audio.sfx = clamp01(base.audio.sfx);
  base.audio.music = clamp01(base.audio.music);
  base.audio.voice = clamp01(base.audio.voice);
  // audio is merged with Object.assign, so these arrive from storage unchecked. An unrecognised
  // mode must fall back to push-to-talk rather than to whatever `!== 'push'` happens to mean,
  // because the wrong answer here leaves a microphone open.
  if (base.audio.micMode !== 'open') base.audio.micMode = 'push';
  base.audio.micThreshold = clamp01(base.audio.micThreshold);
  if (typeof base.audio.micDeviceId !== 'string') base.audio.micDeviceId = '';
  base.comfort.snapAngleDegrees = clamp(base.comfort.snapAngleDegrees, 15, 90);
  // Unclamped, a corrupt or hand-edited store could hand VRInput a NaN or negative turn rate —
  // degToRad(NaN) poisons turnOffset permanently, freezing the camera's yaw for the whole session.
  base.comfort.smoothTurnSpeed = clamp(base.comfort.smoothTurnSpeed, 60, 240);
  base.comfort.vignette = clamp01(base.comfort.vignette);
  base.comfort.grabSensitivity = clamp(base.comfort.grabSensitivity, 0.2, 3);
  base.comfort.armLength = clamp(base.comfort.armLength, ARM_LENGTH.min, ARM_LENGTH.max);
  base.comfort.heightCalibration = clamp(base.comfort.heightCalibration, 0, 2.4);
  // comfort is merged with Object.assign, so a stored value reaches here unchecked. An
  // unrecognised mode would silently disable hand locomotion, so it falls back to the default.
  if (base.comfort.vrLocomotion !== 'assisted') base.comfort.vrLocomotion = 'arms';
  // controls is merged with Object.assign too. Anything but 'third' is the default view.
  if (base.controls.view !== 'third') base.controls.view = 'first';
  base.controls.lookSensitivity = clamp(base.controls.lookSensitivity, 0.1, 4);
  base.controls.joystickSize = clamp(base.controls.joystickSize, 60, 220);
  base.controls.hapticStrength = clamp01(base.controls.hapticStrength);
  return base;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function structuredCloneCompat<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
