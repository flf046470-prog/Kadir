import * as THREE from 'three';
import { SHOWER_COMES, asSkyMoment, showerAt, showerStart, skyAt,
  Bot,
  Buttons,
  MicGate,
  Simulation,
  describeRoomRules,
  movementFor,
  sanitiseRoomRules,
  TICK_DT,
  botLook,
  botName,
  PREY_ROLES,
  THREAT_ROLES,
  botLevelSkill,
  buildJungleWorld,
  buildLevel,
  copyIntent,
  getModeDef,
  createIntent,
  depthAt,
  findTags,
  headOffset,
  isGrabbing,
  getAnimal,
  listLevels,
  makeRaycastResult,
  snapshotPlayer,
  zoneAt,
  secretKey,
} from '@kc/core';
import type { SkyMoment,
  ReportReason,
  EntitySnapshot,
  InputIntent,
  LevelDef,
  MatchResult,
  ModeStateView,
  PlayerSnapshot,
  PlayerState,
  Settings,
  SimEvent,
} from '@kc/core';
import { DRILL_TARGET, Drill, placeTarget } from './drill.js';
import { InterpolationBuffer, PredictionBuffer } from '@kc/net';
import type { IceServerConfig, LobbyPlayer, ModActionKind, ModReportView, Platform, RosterEntry, RoundRewards, ServerMessage } from '@kc/net';
import { TuningStore } from './TuningStore.js';
import { AudioSystem, handTapLevel } from '../audio/AudioSystem.js';
import { holdAt } from './holds.js';
import { tensionAt } from '../audio/score.js';
import { VoiceChat } from '../audio/VoiceChat.js';
import { NetClient } from '../net/NetClient.js';
import type { NetStatus } from '../net/NetClient.js';
import { Avatar, CLUB_GOLD } from '../render/Avatar.js';
import { COAT_TIME } from '../render/coat.js';
import { furLayers } from '../render/dressModel.js';
import { teamCoat } from '../render/hides.js';
import { treeDetailFor } from '../render/Trees.js';
import { GadgetEntityView } from '../render/GadgetEntities.js';
import { WorldEffects, boltRecipe, clangRecipe } from '../render/Effects.js';
import { WaterContacts, faceRecipe, isDeep, isDrenched, splashRipples, throwRecipe } from '../render/WaterSurface.js';
import type { Swimmer } from '../render/WaterSurface.js';
import { ModeMarkers } from '../render/ModeMarkers.js';
import { SecretsView } from '../render/Secrets.js';
import { YowieView } from '../render/Yowie.js';
import { CrocView } from '../render/Croc.js';
import { MoversView } from '../render/MoversView.js';
import { WeatherView } from '../render/Weather.js';
import { WIND } from '../render/wind.js';
import { CAGE_MODES } from '../render/CageShow.js';
import type { ShowSink } from '../render/CageShow.js';
import { SKY_LOOKS } from '../render/moments.js';
import { VinesView, vineGrip } from '../render/Vines.js';
import type { VineGrip } from '../render/Vines.js';
import { BodyView } from '../render/Bodies.js';
import { RoleRings } from '../render/RoleRings.js';
import { ContactShadows } from '../render/ContactShadows.js';
import type { ShadowCaster } from '../render/ContactShadows.js';
import { AssetLibrary } from '../render/AssetLibrary.js';
import type { LoadedModel } from '../render/AssetLibrary.js';
import { LoadingCard } from '../render/LoadingCard.js';
import { Vignette } from '../render/Vignette.js';
import { EYE_COVER_START, eyeCoverFor } from '../platform/vr/comfort.js';
import { LevelRenderer } from '../render/LevelRenderer.js';
import { simulationFor } from './onlineRound.js';
import { practiceLevelFor, practiceSeed } from './practice.js';
import { BackdropPace } from './backdrop.js';
import { TitleScene } from './titleScene.js';
import { PhotoCamera, photoFileName, photoPixelRatio } from './photoMode.js';
import { ViewHands, placedHandClosed } from './firstPerson.js';
import { easeCameraTo, thirdPersonCameraTarget } from './thirdPersonCamera.js';
import { captureFocusOf, captureViewOf } from './captureView.js';
import type { CaptureView } from './captureView.js';
import { Renderer, sunPositionFor } from '../render/Renderer.js';
import { worldNeedsRebuild } from '../render/surfaces.js';
import type { PerformanceProfile, PlatformInput } from '../platform/Platform.js';
import { joinRefusal } from '../ui/refusals.js';
import { StreamerMask } from '../ui/streamer.js';
import { ArmLead, BodyMotion, OwnHands, SceneMotion, frameAlpha } from './tickMotion.js';
import { TickResampler, tickAlpha } from './tickResample.js';

export interface GameCallbacks {
  onModeState(state: ModeStateView): void;
  onResults(result: MatchResult, rewards: Record<string, RoundRewards>): void;
  onNetStatus(status: NetStatus): void;
  /** Microphone state, every frame, for the HUD indicator. Optional: VR draws its own panels. */
  onMicState?(enabled: boolean, open: boolean, muted: boolean): void;
  onChat(name: string, text: string, channel: 'room' | 'team' | 'system', own: boolean): void;
  onNotice(text: string): void;
  /** The room just come into has a gravity or a speed of its own: what they are, in a sentence. */
  onRoomRules?(text: string): void;
  /**
   * The room changed: someone joined, left, voted or pressed Ready.
   *
   * `lobby` is the whole list rather than a count, because a count cannot answer what a player
   * sharing a room code actually wants to know — whether their friend arrived. It is people only;
   * `bots` is how many kangaroos the server is making the round up with.
   */
  onRoomState(code: string, isPrivate: boolean, lobby: LobbyPlayer[], bots: number): void;
  onLocalEvent(event: SimEvent): void;
  /** The shop button was pressed. Opening a panel is a local decision, not a simulated one. */
  onShopToggle(): void;
  /** The moderator report queue changed, or a moderator action came back. Optional. */
  /** Became a moderator, or stopped being one: the wardrobe has changed. */
  onStanding?(): void;
  onModeration?(): void;
  /** The founder's hammer has come down on a player. What happens to them is asked next (`ui/standing.ts`). */
  onHammer?(playerId: string): void;
  /** Photo mode opened or closed, by the player or by a menu coming up over it. */
  onPhotoMode?(open: boolean): void;
  /** A photo was taken: the PNG, or null where the browser would not make one. */
  onPhoto?(photo: Blob | null, fileName: string): void;
  /** True while a menu screen covers the world, which is then drawn one frame in `BACKDROP_EVERY`. */
  worldCovered(): boolean;
  /** The first screen is up, with the player's own kangaroo beside it (`titleCamera.ts`). */
  onTitle?(): boolean;
  /** The world of a room just joined is built and can be drawn without a wait. */
  onWorldReady?(): void;
  /** The server would not let this player into a room, in words for them. There is no round behind it. */
  onJoinRefused?(reason: string): void;
}

/** One other player, as the safety panel shows them. */
export interface SafetyPlayer {
  id: string;
  name: string;
  animalId: string;
  moderator: boolean;
  muted: boolean;
  blocked: boolean;
}

export type SafetyAction =
  | { kind: 'mute' | 'unmute' | 'block' | 'unblock'; id: string }
  | { kind: 'report'; id: string; reason: ReportReason }
  | { kind: 'mod'; action: ModActionKind; id: string; minutes?: number; reason?: string }
  | { kind: 'mod-refresh' };

export interface GameClientOptions {
  renderer: Renderer;
  input: PlatformInput;
  platform: Platform;
  settings: Settings;
  profile: { playerId: string; name: string; animalId: string; cosmetics: Record<string, string>; token?: string };
  callbacks: GameCallbacks;
  profileForQuality: PerformanceProfile;
  /** Shared with the menus: tuning is a persisted user preference, not per-match state. */
  tuning: TuningStore;
  /**
   * The map behind the menu, and the first one ready to play: the one chosen last. Somebody who always plays the
   * glacier downloaded the whole jungle first and then waited for the glacier behind it.
   */
  levelId?: string;
  /**
   * Streamer mode's names, shared with the HUD and the menus so a player is the same alias in
   * every place. Kept in step with `settings.streamerMode` by `applySettings`.
   */
  streamer?: StreamerMask;
}

interface RemotePlayer {
  avatar: Avatar;
  entry: RosterEntry;
}

/**
 * How far above the player's own pitch the flat-screen camera orbits, and how far ahead of the
 * kangaroo it looks. It used to sit at head height looking level: in every captured gameplay
 * frame the horizon cut the screen in half, the top half was sky, the ground a player was about
 * to land on was out of shot, and the kangaroo stood in the middle of the view it was blocking.
 * Raised and aimed ahead, the kangaroo sits in the lower third and the route is on screen.
 */
/**
 * Events about the local player's own body and hands, which the prediction knows as they happen. Online
 * they are taken from it and the server's copies dropped: a palm that buzzed a round trip after it met the
 * ground told a player nothing about where the ground was.
 */
const FELT_AT_ONCE: ReadonlySet<SimEvent['type']> = new Set<SimEvent['type']>(['handTap', 'grab', 'release', 'jump', 'land', 'wallBounce', 'climbLaunch', 'punch']);

const CAMERA_ELEVATION = 0.24;
const CAMERA_LOOK_AHEAD = 1.7;
/** Extra look-ahead and field of view at speed, so a sprint reads as one. Flat screens only. */
const CAMERA_SPEED_LOOK_AHEAD = 0.12;
const CAMERA_BASE_FOV = 72;
const CAMERA_SPEED_FOV = 7;
/** Peak camera drop for a hard landing — see `applyLandingKick`. Deliberately small: a dramatic
 *  version of this reads as camera shake, and shake is the one landing cue VR can never get. */
const LANDING_DIP_HEIGHT = 0.16;

/**
 * How hard a landing has to be before the camera notices, and how much.
 *
 * Pure and exported so the curve is checkable without standing up a `GameClient` (renderer,
 * simulation, networking and all) the way `sunPositionFor` and `darknessValues` are checkable
 * without a `Renderer`. `'land'` fires on every hop — this game's whole locomotion is hopping —
 * so the floor at 5 m/s is what keeps an ordinary hop camera-neutral and reserves the dip for a
 * landing actually worth reacting to, the same shape `playHaptics` already uses (`magnitude > 12`
 * for its heavy pulse).
 */
export function landingKickFor(magnitude: number): number {
  const m = Number.isFinite(magnitude) ? magnitude : 0;
  const impact = Math.max(0, m - 5);
  return Math.min(1, impact / 11);
}

/**
 * The client game loop.
 *
 * Runs the *same* `Simulation` class the server runs, one instance holding only the local
 * player: local input is predicted immediately, snapshots rewind and replay it, and every other
 * player is drawn from the interpolation buffer. Offline it drops into a solo practice match
 * with bots — the exact same code path, minus the socket.
 */
/** Metres a second a hammer's head goes when it is swung and not carried, and how near a body it has to come. */
const HAMMER_SPEED = 3.5;
const HAMMER_HITS = 0.62;

/** Gold for the founder and for a club member, white for everybody else. */
const nameColour = (entry: RosterEntry): string | undefined => (entry.founder || entry.club ? CLUB_GOLD : undefined);

/** Straight down, for asking what is under a player. */
const DOWN = { x: 0, y: -1, z: 0 };

export class GameClient {
  readonly renderer: Renderer;
  readonly audio = new AudioSystem();
  readonly voice: VoiceChat;
  /** Decides whether the microphone transmits this frame. See `updateMicrophone`. */
  private readonly micGate = new MicGate();
  readonly net: NetClient;

  private level: LevelDef;
  private levelRenderer: LevelRenderer;
  /** The profile the world was built with, so a settings change knows whether it is stale. */
  private levelRendererProfile: PerformanceProfile;
  private sim: Simulation;
  private input: PlatformInput;
  private settings: Settings;
  private callbacks: GameCallbacks;
  private options: GameClientOptions;

  private localId: string;
  readonly streamer: StreamerMask;
  private localAvatar: Avatar | null = null;
  private selfVisible = true;
  /**
   * Authored models, shared across every avatar in the session.
   *
   * One library per client, not per avatar: it caches by URL, so a room of sixteen kangaroos
   * downloads and uploads one mesh rather than sixteen.
   */
  private assets = new AssetLibrary();
  /** VR comfort vignette. Only constructed in VR; null elsewhere. */
  private vignette: Vignette | null = null;
  /** The headset eye in world space, and how far it is from the nearest wall (`eyeCoverFor`). */
  private readonly eyeWorld = new THREE.Vector3();
  private eyeClearance = Infinity;
  /** VR rig height, eased over vertical snaps; and where the body was last frame, for teleports. */
  /** Where the body, the hands and everybody else are drawn between two ticks. See `tickMotion.ts`. */
  private readonly bodyMotion = new BodyMotion();
  private readonly armLead = new ArmLead();
  /** `drawnAlpha` for the player's own body, which an arm that holds something draws nearer to now. */
  private bodyAlpha = 1;
  private readonly sceneMotion = new SceneMotion();
  private readonly ownHands = new OwnHands();
  private readonly drawn = { x: 0, y: 0, z: 0, rig: 0 };
  private drawnAlpha = 1;
  private remotes = new Map<string, RemotePlayer>();
  /** Set from `welcome`, which the server decides from the verified session. Draws buttons only. */
  private owner = false;
  private moderator = false;
  private modReports: ModReportView[] = [];
  /** This player's own mute and block lists, as sent to the server this session. */
  private personallyMuted = new Set<string>();
  private personallyBlocked = new Set<string>();
  private gadgetEntities = new GadgetEntityView();
  /** Dust, sparks and bursts from gameplay events — every player's, not only the local one. */
  private effects: WorldEffects;
  /** Loose balls — the simulation's `bodies`, drawn with their roll. */
  private bodyView: BodyView;
  private readonly croc: CrocView;
  private crocWake = 0;
  private readonly yowie: YowieView;
  /** The patch under each player and ball on tiers with no shadow map — see `ContactShadows.ts`. */
  private contactShadows = new ContactShadows();
  private roleRings = new RoleRings();
  private shadowCasters: ShadowCaster[] = [];
  /** Off only for a fixed-camera A/B under automation (`__kcContactShadows`). */
  private contactShadowsShown = true;
  private modeMarkers = new ModeMarkers();
  /** The map's golden boomerangs, less the ones this player has found (`secretsFound`). */
  private secrets: SecretsView;
  private foundSecrets = new Set<string>();
  /** The map's swinging vines, who is on them this frame, and which each player was on last. */
  private vines: VinesView;
  private moversView: MoversView;
  private weather: WeatherView;
  /** The second of this round a shower starts to come over, or null; and how much of it is overhead. */
  private showerFrom: number | null = null;
  private shower = 0;
  /** Practice rounds played: the server counts a room's, nobody counts these. */
  private soloRounds = 0;
  /** Added to a practice round's number for its seed: the store capture's way to another start. */
  seedOffset = 0;
  private vineGrips: VineGrip[] = [];
  private readonly lastVine = new Map<string, number>();
  private interpolation = new InterpolationBuffer();
  private prediction = new PredictionBuffer();
  /** This client's inputs, counted from the first and never restarted: the server names them back (`ack`). */
  private inputSeq = 0;
  private intent: InputIntent = createIntent();
  /** True while a text field owns the keyboard; see `setInputSuspended`. */
  private inputSuspended = false;
  /** A menu covered the world last frame (`frame`). */
  private menuHadInput = false;
  /** A single-player round paused for lost headset focus (`frame`). */
  private focusPaused = false;
  /** Buttons held down as a menu closed, ignored until released. */
  private heldFromMenu = 0;
  /** Set while photo mode is open; `photoIntent` is what the controls say then, and never reaches the game. */
  private photo: PhotoCamera | null = null;
  /** One tick's input, and the hands as they are drawn: both made from `intent` and leaving it alone. */
  private readonly tickIntent = createIntent();
  private readonly drawnIntent = createIntent();
  private readonly photoIntent = createIntent();
  private photoWanted = false;

  private accumulator = 0;
  /** Headset poses read at each tick's own time rather than the frame's (`tickResample.ts`). */
  private readonly tickPoses = new TickResampler();
  /** How often the world is drawn behind a menu. */
  private readonly backdrop = new BackdropPace();
  /** What is being waited for between two worlds, which is then drawn instead of either; null in one. */
  private waitingFor: string | null = null;
  private loadingCard: LoadingCard | null = null;
  private lastFrameTime = 0;
  private running = false;
  private online = false;
  /**
   * A round being filmed (`scripts/pack-shorts.mjs`), and only under automation: the local kangaroo is a bot's,
   * and `aim` places the camera and says what it looks at. Solo rounds only, so nobody sees over a wall by it.
   */
  film: { aim: ((camera: THREE.PerspectiveCamera, dt: number) => { x: number; z: number } | null) | null; undrawn?: boolean } | null = null;
  private filmBot: Bot | null = null;
  /** What happens in a tick that is skipped is neither heard nor seen: a minute of it would all come at once. */
  private skipping = false;
  private cameraYaw = 0;
  /** How far the room had been turned last frame (`PlatformInput.turn`). */
  private roomTurn = 0;
  private cameraPitch = 0;
  /** Horizontal speed, smoothed for the camera's look-ahead and field of view. */
  private cameraSpeed = 0;
  /**
   * A brief downward camera dip on a hard landing, 0..1 and decaying. PC/Mobile only — see
   * `updateCamera`. VR gets the same information through haptics (`playHaptics`'s 'land' case)
   * instead of a forced camera displacement, which is a comfort hazard the vignette system in
   * this same method is already careful to avoid.
   */
  private landingKick = 0;
  private readonly waterContacts = new WaterContacts(Math.random);
  private raycastResult = makeRaycastResult();
  private footfallRay = makeRaycastResult();
  private tmpVec = new THREE.Vector3();
  private readonly viewHands = new ViewHands();
  private tmpVec2 = new THREE.Vector3();
  private bots: Bot[] = [];
  /** Live movement tuning. Only ever applied in solo practice — see `applyTuning`. */
  readonly tuning: TuningStore;
  private soloPractice = false;
  private drill: Drill | null = null;
  private drillTold: ((drill: Drill) => void) | null = null;
  /** Guards the one-shot results callback: `finished()` stays true for every tick after the end. */
  private soloResultsSent = false;
  /**
   * What the in-round shop is selling.
   *
   * Solo reads it straight off the local simulation; online it arrives in a `gear` message,
   * because the mode prices the stock and the mode lives on the server.
   */
  private shop: { id: string; name: string; cost: number }[] = [];
  /** Previous frame's shop button, so the panel toggles on the press rather than every tick. */
  private shopHeld = false;
  /** Eased zone darkness, so fog and light never jump in a single frame. */
  private darkness = 0;
  private modeId = 'kangaroo-chase';
  private roomCode = '';
  /** Everyone in the room and whether they have pressed Ready. Empty in solo practice. */
  private lobby: LobbyPlayer[] = [];
  private ready = false;

  /** Debug/perf counters surfaced by the HUD. */
  readonly stats = { fps: 0, ping: 0, players: 0, tick: 0 };

  constructor(options: GameClientOptions) {
    this.options = options;
    this.renderer = options.renderer;
    this.input = options.input;
    this.settings = options.settings;
    this.callbacks = options.callbacks;
    this.localId = options.profile.playerId;
    this.streamer = options.streamer ?? new StreamerMask();
    this.streamer.setLocalId(this.localId);
    this.audio.listenerId = this.localId;
    this.streamer.enabled = options.settings.streamerMode;
    this.tuning = options.tuning;

    this.level = options.levelId ? buildLevel(options.levelId) : buildJungleWorld();
    this.levelRendererProfile = options.profileForQuality;
    this.levelRenderer = new LevelRenderer(this.level, this.levelRendererProfile, this.assets);
    void this.levelRenderer.pack();
    this.renderer.setViewReach(this.levelRenderer.viewReach);
    this.renderer.scene.add(this.levelRenderer.group);
    this.renderer.applyLevel(this.level);
    // Added once, unlike `levelRenderer.group`: gadget entities are match state, not level
    // geometry, so they survive a level rebuild between rounds rather than being torn down with it.
    this.renderer.scene.add(this.gadgetEntities.group);
    // Fewer particles where the budget for scenery is already cut (the low tier, and a headset
    // below `high`): the cost of a puff is overdraw, and that is what a Quest runs out of first.
    this.effects = new WorldEffects(this.levelRendererProfile.foliageBudget >= 160 ? 1 : 0.6);
    this.renderer.scene.add(this.effects.group);
    this.bodyView = new BodyView(this.levelRendererProfile.shadows);
    this.renderer.scene.add(this.bodyView.group);
    this.croc = new CrocView(this.levelRendererProfile.shadows, this.levelRendererProfile.foliageBudget < 160);
    this.renderer.scene.add(this.croc.mesh);
    this.yowie = new YowieView(this.levelRendererProfile.shadows, (avatar) => this.upgradeToModel(avatar));
    this.title = new TitleScene(this.renderer.scene, this.levelRendererProfile.shadows, (avatar) => this.upgradeToModel(avatar));
    this.renderer.scene.add(this.yowie.group);
    this.renderer.scene.add(this.contactShadows.mesh);
    this.renderer.scene.add(this.roleRings.mesh);
    this.renderer.scene.add(this.modeMarkers.group);
    this.secrets = new SecretsView(this.level, this.assets, this.foundSecrets);
    this.renderer.scene.add(this.secrets.group);
    this.vines = new VinesView(this.level);
    this.renderer.scene.add(this.vines.mesh);
    this.moversView = new MoversView(this.level, this.options.profileForQuality.shadows);
    this.renderer.scene.add(this.moversView.group);
    this.weather = this.makeWeather();

    this.sim = new Simulation({ level: this.level, modeId: this.modeId });
    this.audio.applySettings(this.settings);

    this.voice = new VoiceChat(this.audio, (targetId, payload, kind) => {
      this.net.sendJson({ t: 'voice', targetId, payload, kind });
    });
    // Constructed after `audio.applySettings`, so the saved preference has to be handed over here
    // as well as in `applySettings` — otherwise it only takes effect once the panel is opened.
    this.voice.setSpatial(this.settings.audio.spatialVoice);

    this.net = new NetClient({
      onWelcome: (message) => this.handleWelcome(message),
      onSnapshot: (tick, players, entities, ack) => this.handleSnapshot(tick, players, entities, ack),
      onPlayerJoined: (entry) => this.addRemote(entry),
      onPlayerLeft: (playerId) => this.removeRemote(playerId),
      onEvents: (events) => this.handleEvents(events.filter((event) => !(FELT_AT_ONCE.has(event.type) && event.playerId === this.localId))),
      onModeState: (state) => {
        this.callbacks.onModeState(state);
        this.modeMarkers.update(state.markers, this.settings.colorblindSafe);
        this.levelRenderer.setCheckpointsVisible(state.modeId === 'parkour');
        // Doors belong to the lobby; in a match they would be eight glowing rings nobody can explain.
      },
      onGear: (gear) => {
        this.shop = gear.shop;
      },
      onResults: (result, rewards) => this.callbacks.onResults(result, rewards),
      onChat: (playerId, name, text, channel) =>
        this.callbacks.onChat(this.streamer.name(playerId, name), text, channel, playerId === this.localId),
      onChatRejected: (message) => this.callbacks.onChat('', message, 'system', true),
      onVoiceSignal: (fromId, payload, kind) => void this.voice.handleSignal(fromId, payload, kind),
      onRoomState: (state) => {
        this.setSky(asSkyMoment(state.sky));
        this.showerFrom = state.shower ?? null;
        this.roomCode = state.roomCode;
        if (state.modeId && state.modeId !== this.modeId) {
          this.modeId = state.modeId;
          this.sim = simulationFor(state.modeId, this.level, this.sim, this.localId);
        }
        // `?? []` because the wire is not a type system. A server older than the lobby list sends
        // this message without `players`, and the client reading `.length` off it threw a page
        // error that killed the frame loop — the whole game, for a field that is only decoration.
        // Caught for real: a stale server left running on the smoke test's port did exactly this.
        this.lobby = state.players ?? [];
        this.callbacks.onRoomState(state.roomCode, state.isPrivate, this.lobby, state.bots ?? 0);
      },
      onError: (code, message) => this.callbacks.onNotice(['banned', 'kicked', 'unreachable'].includes(code) ? message : `${code}: ${message}`),
      onRefused: (code, message) => this.callbacks.onJoinRefused?.(joinRefusal(code, message)),
      onModeration: (message) => this.handleModeration(message),
      onStatusChange: (status) => {
        this.online = status === 'connected';
        this.callbacks.onNetStatus(status);
        if (status === 'offline') this.startSoloPractice();
      },
    });
  }

  get currentRoomCode(): string {
    return this.roomCode;
  }

  /** Everyone in the room, with their ready state. */
  get lobbyPlayers(): readonly LobbyPlayer[] {
    return this.lobby;
  }

  get isReady(): boolean {
    return this.ready;
  }

  /**
   * Say whether this player is ready.
   *
   * Sent rather than assumed: the server owns `ready` and echoes it back to everyone in the next
   * room broadcast, so the local list is never the source of truth for the local player either.
   */
  setReady(ready: boolean): void {
    if (!this.online) return;
    this.ready = ready;
    this.net.sendJson({ t: 'ready', ready });
  }

  get localPlayer(): PlayerState | undefined {
    return this.sim.players.get(this.localId);
  }

  /**
   * Draw the local player's avatar or not. For the store art's cover backdrops only, which lay the
   * name and a rendered kangaroo over a frame of the game: with the player's own kangaroo in that
   * frame too, from behind and blurred, the vertical capsule stood the hero in front of a brown
   * copy of itself. Changes what this tab draws and nothing the simulation knows.
   */
  get photoOpen(): boolean {
    return this.photo !== null;
  }

  /**
   * Open or close photo mode (`photoMode.ts`). A flat screen only: a headset has its own capture,
   * and a camera a player's head does not move is what the comfort rules forbid.
   */
  setPhotoMode(open: boolean): void {
    if (open === this.photoOpen || (open && (this.input.kind === 'vr' || !this.localPlayer))) return;
    if (open) {
      this.photo = new PhotoCamera();
      this.photo.open(~0);
      // In front of the player and a little to the side, where their face is.
      this.input.setLook?.(this.intent.lookYaw + Math.PI - 0.6, -0.12);
    } else {
      this.photo = null;
      // The press that left is photo mode's, as a menu's is the menu's.
      this.heldFromMenu = this.photoIntent.buttons;
      this.input.setLook?.(this.intent.lookYaw, this.intent.lookPitch);
      this.localAvatar?.setMarks(true);
      for (const [, remote] of this.remotes) remote.avatar.setMarks(true);
    }
    this.callbacks.onPhotoMode?.(open);
  }

  private takePhoto(): void {
    const { width, height } = this.renderer.pageSize;
    const { renderer } = this.renderer;
    const ratio = photoPixelRatio(width, height, renderer.getPixelRatio(), Math.min(renderer.capabilities.maxTextureSize, 4096));
    const name = photoFileName(this.level.id, new Date());
    void this.renderer.photograph(ratio).then((photo) => this.callbacks.onPhoto?.(photo, name));
  }

  setSelfVisible(visible: boolean): void {
    this.selfVisible = visible;
  }

  /** Another player's name, from the roster that also labels their avatar. Bots included. */
  nameOf(id: string): string | undefined {
    const entry = this.remotes.get(id)?.entry;
    return entry ? this.streamer.name(id, entry.name) : undefined;
  }

  /** Streamer mode was switched: every nameplate over another player's head is drawn again. */
  refreshNames(): void {
    for (const [id, remote] of this.remotes) remote.avatar.setName(this.streamer.name(id, remote.entry.name), nameColour(remote.entry));
  }

  /** Everyone else as the camera sees them — for the store-capture scripts only (`captureView.ts`). */
  captureView(): CaptureView | null {
    const focus = captureFocusOf(this.sim.mode.state().markers, this.sim.bodies.bodies);
    return captureViewOf(this.sim.players.values(), this.localId, this.cameraYaw, this.sim.world, focus);
  }

  /**
   * The local player as the simulation holds them, for `check:xrsim` only: it proves a key reaches
   * the simulation through the emulated headset, which no screenshot can. Reads and never writes.
   */
  selfView(): {
    yaw: number;
    pitch: number;
    headHeight: number;
    position: { x: number; y: number; z: number };
    /** The screen's right in the world: the drawn camera's own x axis, flattened. */
    screenRight: { x: number; z: number };
    buttons: number;
    /** The game this client is playing by the rules of. */
    mode: string;
    /** The simulation's tick, and whether a lost headset focus has paused a solo round. */
    tick: number;
    paused: boolean;
    /** Whether the local avatar's hands are drawn. */
    handsDrawn: boolean;
    /** VR only: the eye in the world, its distance to the nearest wall, and how dark that made the view. */
    eye: { x: number; y: number; z: number; clearance: number; cover: number };
    hands: {
      tracked: boolean;
      gripHeld: boolean;
      anchored: boolean;
      local: { x: number; y: number; z: number };
      world: { x: number; y: number; z: number };
      speed: number;
    }[];
  } | null {
    const self = this.sim.players.get(this.localId);
    if (!self) return null;
    // From the camera three.js draws with, never from the game's own yaw arithmetic: left and right
    // were once wrong in that arithmetic on every platform, consistently enough to look right.
    const right = new THREE.Vector3().setFromMatrixColumn(this.renderer.camera.matrixWorld, 0);
    const flat = Math.hypot(right.x, right.z) || 1;
    return {
      yaw: self.yaw,
      pitch: self.pitch,
      headHeight: self.headHeight,
      position: { ...self.position },
      screenRight: { x: right.x / flat, z: right.z / flat },
      buttons: this.intent.buttons,
      mode: this.sim.mode.def.id,
      tick: this.sim.tick,
      paused: this.focusPaused,
      handsDrawn: this.localAvatar?.hands.some((h) => h.visible) ?? false,
      eye: {
        x: this.eyeWorld.x,
        y: this.eyeWorld.y,
        z: this.eyeWorld.z,
        clearance: Number.isFinite(this.eyeClearance) ? this.eyeClearance : 99,
        cover: this.vignette?.eyeCover ?? 0,
      },
      hands: self.hands.map((hand) => ({
        tracked: hand.tracked,
        gripHeld: hand.gripHeld,
        anchored: hand.anchored,
        local: { ...hand.local },
        world: { ...hand.world },
        speed: Math.hypot(hand.localVelocity.x, hand.localVelocity.y, hand.localVelocity.z),
      })),
    };
  }

  /** Where the cage's sparks and paper go. */
  private readonly showSink: ShowSink = {
    glow: (p) => this.effects.burst({ soft: [], glow: [p] }, p),
    soft: (p) => this.effects.particle(p),
  };

  get modeState(): ModeStateView {
    return this.sim.mode.state();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.input.start();
    this.lastFrameTime = performance.now();
    this.renderer.setAnimationLoop((time) => this.frame(time));
  }

  stop(): void {
    this.running = false;
    this.renderer.setAnimationLoop(null);
    this.input.stop();
  }

  connect(
    serverUrl: string,
    options: { roomCode?: string; modeId?: string; levelId?: string; modeConfig?: unknown; roomRules?: unknown } = {},
  ): void {
    this.modeId = options.modeId ?? this.modeId;
    this.net.connect({
      url: serverUrl,
      name: this.options.profile.name,
      animalId: this.options.profile.animalId,
      cosmetics: this.options.profile.cosmetics,
      platform: this.options.platform,
      crossPlay: this.settings.crossPlay,
      ...(this.options.profile.token ? { token: this.options.profile.token } : {}),
      ...(options.roomCode ? { roomCode: options.roomCode } : {}),
      ...(options.modeId ? { modeId: options.modeId } : {}),
      ...(options.levelId ? { levelId: options.levelId } : {}),
      ...(options.modeConfig === undefined ? {} : { modeConfig: options.modeConfig }),
      ...(options.roomRules === undefined ? {} : { roomRules: options.roomRules }),
    });
  }

  disconnect(): void {
    this.net.disconnect();
    this.voice.disable();
  }

  /**
   * Leave the round deliberately, as opposed to losing the connection.
   *
   * `disconnect` alone is not enough for a solo round, which has no socket to close: without
   * clearing `soloPractice` the player is still, as far as every other part of the client is
   * concerned, inside a practice match — so "Play again" on the next results screen would restart
   * a round they had already walked out of, and the tuning panel would stay editable in a menu
   * that no longer belongs to a match.
   *
   * `NetClient.disconnect` sets status `idle` rather than `offline`, which matters here: `offline`
   * is the signal that starts solo practice automatically as a fallback, and a deliberate exit
   * that immediately dropped the player into a *new* round would be its own bug.
   *
   * The simulation keeps ticking, and that is deliberate — it is what the camera looks at behind
   * the menu. Stopping it would freeze the whole screen, since the render loop and the fixed step
   * share a frame.
   */
  /** Every other person in the room, nearest first, for the safety panel. Bots need no report, in practice or in a room. */
  safetyPlayers(): SafetyPlayer[] {
    if (!this.online) return [];
    const eye = this.renderer.camera.getWorldPosition(new THREE.Vector3());
    const people = [...this.remotes.entries()].filter(([, remote]) => !remote.entry.bot);
    people.sort(([, a], [, b]) => a.avatar.group.position.distanceToSquared(eye) - b.avatar.group.position.distanceToSquared(eye));
    return people.map(([id, remote]) => ({
      id,
      name: remote.entry.name,
      animalId: remote.entry.animalId,
      moderator: remote.entry.moderator === true,
      muted: this.personallyMuted.has(id),
      blocked: this.personallyBlocked.has(id),
    }));
  }

  /** Runs the server: may make moderators. */
  get isOwner(): boolean {
    return this.owner && this.online;
  }

  get isModerator(): boolean {
    return this.moderator && this.online;
  }

  get moderatorReports(): readonly ModReportView[] {
    return this.modReports;
  }

  /**
   * Mute, block, report — and, for a moderator, sanction.
   *
   * The server has handled `moderate` and `report` since the first multiplayer build, and nothing
   * in the client ever sent either: there was no way for a player to report, mute or block anyone.
   * Mute and block also act here at once — a player should not wait a round trip to stop hearing
   * someone — and the server applies them to chat and to call signalling on its side.
   */
  safetyAction(action: SafetyAction): void {
    if (!this.online) return;
    switch (action.kind) {
      case 'mute':
      case 'unmute':
        if (action.kind === 'mute') this.personallyMuted.add(action.id);
        else this.personallyMuted.delete(action.id);
        this.voice.setLocallyMuted(this.personallyMuted);
        this.net.sendJson({ t: 'moderate', action: action.kind, targetId: action.id });
        break;
      case 'block':
      case 'unblock':
        if (action.kind === 'block') {
          this.personallyBlocked.add(action.id);
          this.personallyMuted.add(action.id);
        } else {
          this.personallyBlocked.delete(action.id);
          this.personallyMuted.delete(action.id);
        }
        this.voice.setBlocked(this.personallyBlocked);
        this.voice.setLocallyMuted(this.personallyMuted);
        this.net.sendJson({ t: 'moderate', action: action.kind, targetId: action.id });
        break;
      case 'report':
        this.net.sendJson({ t: 'report', targetId: action.id, reason: action.reason });
        this.callbacks.onNotice('Report sent. Thank you — a moderator will review it.');
        break;
      case 'mod':
        if (!this.moderator) return;
        this.net.sendJson({
          t: 'mod',
          action: action.action,
          targetId: action.id,
          ...(action.minutes === undefined ? {} : { minutes: action.minutes }),
          ...(action.reason ? { reason: action.reason } : {}),
        });
        break;
      case 'mod-refresh':
        if (this.moderator) this.net.sendJson({ t: 'mod-reports' });
        break;
    }
  }

  private handleModeration(message: Extract<ServerMessage, { t: 'mod-report' | 'mod-reports' | 'mod-result' | 'sanctioned' | 'struck' }>): void {
    switch (message.t) {
      case 'mod-report': {
        this.modReports = [message.report, ...this.modReports].slice(0, 100);
        const r = message.report;
        this.callbacks.onNotice(
          `Report: ${r.targetName} (${r.reason}) by ${r.reporterName}${r.autoMuted ? ' — auto-muted' : ''} · ${r.reporters} reporter${r.reporters === 1 ? '' : 's'}`,
        );
        break;
      }
      case 'mod-reports':
        this.modReports = message.reports.slice(0, 100);
        break;
      case 'mod-result':
        this.callbacks.onNotice(message.message);
        break;
      case 'struck': {
        const at = this.remotes.get(message.playerId)?.avatar.group.position ?? (message.playerId === this.localId ? this.localAvatar?.group.position : undefined);
        if (at) this.effects.burst(boltRecipe(at, Math.random), at);
        this.audio.hammer(true);
        return;
      }
      case 'sanctioned':
        if (message.kind === 'moderator' || message.kind === 'member') {
          this.moderator = message.kind === 'moderator';
          this.callbacks.onStanding?.();
        }
        this.callbacks.onNotice(message.message);
        this.callbacks.onChat('', message.message, 'system', true);
        break;
    }
    this.callbacks.onModeration?.();
  }

  /**
   * Switch voice on, and then call everyone who is already here.
   *
   * The second half is the part that was missing everywhere `voice.enable()` was called directly.
   * Asking for the microphone is slow — a permission check and a device open — while joining a
   * match is fast, so the roster reliably arrives first and every `connectTo` it fires is refused
   * for having no microphone yet. Nothing retried, so a player who joined an occupied room stayed
   * silent to everyone in it for the whole match, and toggling voice on from Settings mid-match
   * did nothing at all.
   *
   * Awaiting the microphone before connecting to the match would also fix it and would be worse:
   * a permission prompt is open-ended, and nobody should be held out of a round waiting for one.
   */
  async enableVoice(): Promise<void> {
    const ready = await this.voice.enable(this.settings.audio.micDeviceId);
    if (!ready) return;
    this.micGate.reset();
    if (!this.online) return;
    // Calls are placed by distance from here on (`updatePeers` in `updateAvatars`), not to the
    // whole roster; this only makes the first plan run on the next frame.
    this.voice.replanNow();
  }

  /**
   * Decide, every frame, whether the microphone is open — and tell both the transport and the
   * simulation the same answer.
   *
   * These two used to disagree, which is how the bug hid for so long. `Buttons.Talk` reached the
   * simulation and drove the avatar's mouth, so push-to-talk *looked* like it worked from the
   * outside: press the key, the kangaroo's jaw moves; release it, the jaw stops. The microphone
   * itself was never in that loop and had been live since the moment permission was granted.
   *
   * One gate now answers for both, so a shut mouth means a shut microphone by construction.
   */
  private updateMicrophone(dt: number): void {
    const talkHeld = !this.inputSuspended && (this.intent.buttons & Buttons.Talk) !== 0;
    // Read before the gate is consulted: this is the raw meter, which stays live behind a closed
    // gate on purpose, because it is the thing an open mic opens *on*.
    const level = this.voice.level;
    const open =
      this.voice.isEnabled &&
      this.micGate.update(dt, {
        mode: this.settings.audio.micMode,
        talkHeld,
        level,
        threshold: this.settings.audio.micThreshold,
        muted: this.voice.isMuted,
      });

    this.voice.setTransmitting(open);
    this.callbacks.onMicState?.(this.voice.isEnabled, open, this.voice.isMuted);
    // Lip sync rides the intent so every viewer sees the same mouth on the same tick, and it
    // carries the gate's answer rather than the meter's: a jaw that moves while the microphone is
    // shut is the game telling everyone in the room a lie about who can hear you.
    this.intent.voice = open ? level : 0;
  }

  /** Is the microphone live this instant? The HUD indicator reads this. */
  get micOpen(): boolean {
    return this.voice.isTransmitting;
  }

  /** Raw microphone loudness, gate or no gate — for the settings panel's test meter. */
  get micLevel(): number {
    return this.voice.level;
  }

  setMicMuted(muted: boolean): void {
    this.voice.setMuted(muted);
  }

  get micMuted(): boolean {
    return this.voice.isMuted;
  }

  leaveMatch(): void {
    this.disconnect();
    this.endDrill();
    this.soloPractice = false;
    this.soloResultsSent = false;
  }

  applySettings(settings: Settings): void {
    this.settings = settings;
    if (this.streamer.enabled !== settings.streamerMode) {
      this.streamer.enabled = settings.streamerMode;
      this.refreshNames();
    }
    this.audio.applySettings(settings);
    this.voice.setSpatial(settings.audio.spatialVoice);
    this.renderer.applySettings(settings);
    this.rebuildLevelRendererIfStale();
  }

  /**
   * Rebuild the world only when a setting changed something that is baked into its meshes.
   *
   * The texture tier, the foliage budget and the shadow-casting flags are all decided when
   * `LevelRenderer` is constructed, so a settings change that alters any of them leaves the world
   * built for the old ones. Everything else — render scale, draw distance, post-processing — the
   * renderer applies live and needs nothing here.
   *
   * The comparison matters as much as the rebuild. The settings sliders fire on every `input`
   * event, which is continuously while a thumb is dragged; rebuilding unconditionally would
   * regenerate every texture and every instanced mesh dozens of times a second for a render-scale
   * slider that does not touch geometry at all.
   */
  private rebuildLevelRendererIfStale(): void {
    if (!worldNeedsRebuild(this.levelRendererProfile, this.renderer.currentProfile)) return;
    this.rebuildLevelRenderer();
  }

  private rebuildLevelRenderer(): void {
    this.levelRenderer.dispose();
    this.renderer.scene.remove(this.levelRenderer.group);
    this.levelRendererProfile = this.renderer.currentProfile;
    this.levelRenderer = new LevelRenderer(this.level, this.levelRendererProfile, this.assets);
    void this.levelRenderer.pack();
    this.renderer.setViewReach(this.levelRenderer.viewReach);
    this.renderer.scene.add(this.levelRenderer.group);
  }

  /**
   * Solo practice: the same simulation, filled with bots, no socket required.
   *
   * `levelId` is the map picker's value (`''` is "Surprise me"); leaving it out keeps the map
   * that is loaded, which is what a restart of the same round wants.
   */
  /**
   * Ends a practice round now, as its clock would. Only `check:xrsim` calls it (through a
   * webdriver-only hook), because a round lasts minutes and the end of one is what it checks.
   */
  endSoloRound(): void {
    if (this.isSoloPractice) this.sim.endRound('test');
  }

  /**
   * A full room standing still, for `measure:crowd`: how many places there are to look from. Practice alone:
   * it moves nobody a server knows of.
   */
  crowd(count: number): number {
    this.startSoloPractice(this.modeId, count - 1);
    this.bots = [];
    return this.level.spawns.length + this.level.zones.length;
  }

  /** Stand at the `spot`th place looking along `yaw`, with everybody else in front, 2.5 to 9 m off. */
  crowdAt(spot: number, yaw: number): boolean {
    const { spawns, zones } = this.level;
    const zone = zones[spot - spawns.length];
    const place = spawns[spot]?.position ?? zone?.center;
    if (!place || !this.isSoloPractice) return false;
    // Off the corner of a tile: with the eye exactly over one, a browser with no graphics chip draws that tile flat.
    const from = { x: place.x + 0.07, y: place.y, z: place.z + 0.05 };
    const floor = (x: number, z: number, y: number): number | null => {
      const ray = this.sim.world.raycast(makeRaycastResult(), { x, y, z }, { x: 0, y: -1, z: 0 }, 30);
      return ray.hit ? y - ray.distance : null;
    };
    const at = floor(from.x, from.z, from.y + 2);
    if (at === null) return false;
    [...this.sim.players.values()].forEach((player, i) => {
      const me = player.id === this.localId;
      const across = ((i % 4) - 1.5) * 0.32 + yaw;
      const far = me ? 0 : 2.5 + (i * 6.5) / this.sim.players.size;
      const [x, z] = [from.x + Math.sin(across) * far, from.z + Math.cos(across) * far];
      Object.assign(player.position, { x, y: me ? at : (floor(x, z, at + 2) ?? at), z });
      Object.assign(player.velocity, { x: 0, y: 0, z: 0 });
      player.yaw = me ? yaw : across + Math.PI;
    });
    return true;
  }

  startSoloPractice(modeId = this.modeId, botCount = 5, levelId?: string): void {
    this.endDrill();
    if (levelId !== undefined) {
      this.useLevel(practiceLevelFor(levelId, listLevels().map((l) => l.id), this.level.id));
    }
    this.modeId = modeId;
    const seed = practiceSeed(this.soloRounds + this.seedOffset);
    this.showerFrom = this.film ? null : showerStart(this.level.id, this.soloRounds, modeId);
    this.setSky(skyAt(this.level.id, this.soloRounds++, modeId));
    this.sim = new Simulation({ level: this.level, modeId, seed });
    this.bodyMotion.reset();
    this.armLead.reset();
    this.sceneMotion.reset();
    this.bots = [];
    this.clearRemotes();

    this.sim.addPlayer({
      id: this.localId,
      name: this.options.profile.name,
      animalId: this.options.profile.animalId,
    });
    this.ensureLocalAvatar();

    for (let i = 0; i < botCount; i++) {
      const id = `bot${i}`;
      this.sim.addPlayer({ id, name: botName(i) });
      this.bots.push(new Bot(id, { skill: botLevelSkill(this.settings.botLevel, i), seed: seed - 334 + i * 17, arms: true }));
      this.addRemote({
        id,
        name: botName(i),
        animalId: 'kangaroo',
        cosmetics: botLook(i),
        platform: 'pc',
        slot: i + 1,
      });
    }
    this.filmBot = this.film ? new Bot(this.localId, { skill: 0.75, seed: seed - 400, arms: true }) : null;
    this.levelRenderer.setCheckpointsVisible(modeId === 'parkour');
    this.soloPractice = true;
    this.soloResultsSent = false;
    this.applyTuning();
  }

  /** The half minute of moves: nobody to play against, and one to catch, who stands still. */
  startDrill(told: (drill: Drill) => void): void {
    this.startSoloPractice('training', 1);
    this.input.faceTo?.(this.localPlayer?.yaw ?? 0);
    this.bots = [];
    this.drill = new Drill();
    this.drillTold = told;
    told(this.drill);
  }

  endDrill(): void {
    this.drill = null;
    this.drillTold = null;
  }

  private stepDrill(): void {
    const [drill, me, target] = [this.drill, this.localPlayer, this.sim.players.get(DRILL_TARGET)];
    if (!drill || !me) return;
    const caught = drill.step === 'catch' && target ? findTags([me, target], (p) => p === me, (p) => p === target)[0] : undefined;
    if (caught) this.sim.events.emit('tag', me.id, caught.target.position, this.sim.tick, caught.distance, { otherId: caught.target.id });
    const news = drill.update({ ...me.position, grounded: me.grounded, grabbing: isGrabbing(me), touching: caught !== undefined }, TICK_DT);
    if (news && drill.step === 'catch' && target) placeTarget(this.sim.world, me, target, this.sim.tick);
    if (news || drill.over) this.drillTold?.(drill);
  }

  /**
   * End a solo round properly.
   *
   * In a real match the results screen is driven by a message from the server. Solo practice has
   * no server, so nothing ever fired it: the round simply stopped, the HUD sat on "ENDED", and
   * the only way out was the pause menu. That is most of a four-minute round ending in nothing,
   * and it is now the ordinary way to play with no connection.
   *
   * Rewards are deliberately empty. Coins and XP are granted by the server from the server's own
   * result — a client that awarded itself currency would be the one hole the whole economy is
   * built to avoid — so a solo round shows the scoreboard and pays nothing, which is honest.
   */
  private reportSoloResults(): void {
    if (this.soloResultsSent || !this.sim.finished()) return;
    this.soloResultsSent = true;
    this.callbacks.onResults(this.sim.results(), {});
  }

  /** What the in-round shop is selling right now. Empty in modes that run no shop. */
  get shopStock(): { id: string; name: string; cost: number }[] {
    return this.shop;
  }

  /**
   * Ask to buy a gadget.
   *
   * Solo applies it to the local simulation, which is the only authority there. Online it asks
   * the server and waits: the mode owns the round cash, so it is the only thing that can decide
   * whether the buy happens. A client that granted itself the item would be predicting a
   * purchase the server may refuse.
   */
  buy(gadgetId: string): void {
    if (this.soloPractice) {
      this.sim.purchase(this.localId, gadgetId);
      this.shop = this.sim.shopStock();
    } else {
      this.net.sendJson({ t: 'shop', gadgetId });
    }
  }

  /** True while this is a local round against bots rather than a server match. */
  get isSoloPractice(): boolean {
    return this.soloPractice;
  }

  /** The mode currently being played, so the menus can start another round of the same thing. */
  get currentModeId(): string {
    return this.modeId;
  }

  /** The map currently loaded. Read by the crash reporter, which tags an issue with where it was. */
  get currentLevelId(): string {
    return this.level.id;
  }

  /** True while movement tuning may be edited: solo practice, where nobody else is affected. */
  get canTune(): boolean {
    return this.soloPractice;
  }

  /**
   * Push the tuned movement values into the running simulation.
   *
   * Refused outside solo practice. In a networked match the server owns every config and
   * re-sends it with each snapshot, so a tuned client would predict movement the server never
   * performs — the visible result is rubber-banding, not an advantage.
   */
  applyTuning(): void {
    if (!this.soloPractice) return;
    this.tuning.applyTo(this.sim);
  }

  private handleWelcome(message: { playerId: string; serverTick: number; modeId: string; players: RosterEntry[]; roomCode: string; isPrivate: boolean; levelId: string; levelSeed: number; roomRules?: unknown; sky?: string; shower?: number; iceServers?: IceServerConfig[]; isModerator?: boolean; isOwner?: boolean }): void {
    // A real match starts: the server owns the configs from here on.
    this.soloPractice = false;
    // Before any call is placed: a relay configured on the server is what connects players behind
    // symmetric NAT at all.
    this.voice.setIceServers(message.iceServers);
    this.moderator = message.isModerator === true;
    this.owner = message.isOwner === true;
    if (this.moderator) this.net.sendJson({ t: 'mod-reports' });
    this.soloResultsSent = false;
    this.localId = message.playerId;
    this.streamer.setLocalId(message.playerId);
    this.audio.listenerId = message.playerId;
    this.modeId = message.modeId;
    this.roomCode = message.roomCode;
    this.bots = [];

    // Build the world the server is actually running.
    //
    // The server has always sent `levelId` and this handler did not even declare the field, so
    // whatever it said the client built the jungle. That was invisible while one map existed and
    // would have put half a room in the wrong world the moment a second one did — every collision
    // disagreeing with the server, on a map the player was not looking at.
    this.useLevel(message.levelId);
    this.setSky(asSkyMoment(message.sky));
    this.showerFrom = message.shower ?? null;

    // Rebuild the local simulation to match the server's world and clock exactly.
    // How bodies move there too, or every step is predicted wrong.
    const rules = sanitiseRoomRules(message.roomRules);
    this.sim = new Simulation({ level: this.level, modeId: message.modeId, seed: message.levelSeed, movement: movementFor(rules) });
    const said = describeRoomRules(rules);
    if (said) this.callbacks.onRoomRules?.(said);
    this.bodyMotion.reset();
    this.armLead.reset();
    this.sceneMotion.reset();
    this.sim.tick = message.serverTick;
    this.prediction.clear();
    this.interpolation.clear();
    this.clearRemotes();

    this.sim.addPlayer({
      id: this.localId,
      name: this.options.profile.name,
      animalId: this.options.profile.animalId,
    });
    this.ensureLocalAvatar();

    for (const entry of message.players) {
      if (entry.id === this.localId) continue;
      this.addRemote(entry);
    }
    this.voice.setLocalId(this.localId);
    // The welcome roster carries no ready flags — it is the match roster, not the lobby list —
    // so everyone starts shown as not ready and the next `room` broadcast corrects it.
    const people = message.players.filter((p) => !p.bot);
    this.lobby = people.map((p) => ({ id: p.id, name: p.name, animalId: p.animalId, ready: false }));
    this.callbacks.onRoomState(message.roomCode, message.isPrivate, this.lobby, message.players.length - people.length);
    void this.renderer.prepare().then(() => this.callbacks.onWorldReady?.());
  }

  private handleSnapshot(tick: number, players: PlayerSnapshot[], entities: EntitySnapshot[], ack: number): void {
    this.stats.tick = tick;
    const remotes: PlayerSnapshot[] = [];
    for (const snapshot of players) {
      if (snapshot.id === this.localId) {
        const local = this.sim.players.get(this.localId);
        if (local) this.prediction.reconcile(this.sim, local, snapshot, tick, ack);
        // Whatever the replay did has been seen and heard already.
        this.sim.events.drain();
      } else {
        remotes.push(snapshot);
      }
    }
    // Entities ride the same buffer as the players, so both are resolved against one render time.
    // They used to be assigned straight from this newest snapshot while players came from the
    // interpolation buffer's deliberate 100 ms of delay, which drew a projectile that far ahead of
    // the world it was flying through — measured at 6.00 m for the hunter's 60 m/s rifle round.
    this.interpolation.push(tick, remotes, entities);
  }

  private handleEvents(events: SimEvent[]): void {
    for (const event of events) {
      const isLocal = event.playerId === this.localId;
      this.audio.handleEvent(event, isLocal);
      if (event.type === 'roundState' || (event.type === 'punchHit' && event.data === 'knockout')) this.levelRenderer.show?.handle(event.data, event.position);
      this.effects.handleEvent(event, this.renderer.camera.getWorldPosition(this.tmpVec2));
      if (event.type === 'land' && event.material === 'water') this.splash(event.position, typeof event.data === 'number' ? event.data : event.magnitude);
      if (event.type === 'splash') this.throwWater(event);
      // The crocodile's: more water than a hand throws.
      if (event.type === 'splash' && event.magnitude >= 9) this.splash(event.position, event.magnitude);
      if (isLocal && event.type === 'land') this.applyLandingKick(event.magnitude);
      if (isLocal && event.type === 'secret') this.findSecret(String(event.data ?? ''));
      if (isLocal && event.type === 'placed' && typeof event.data === 'number') {
        // With photo mode open the look is the photo camera's; the player turns to it on leaving.
        if (this.photo) {
          this.intent.lookYaw = event.data;
          this.intent.lookPitch = 0;
        } else this.input.setLook?.(event.data, 0);
      }
      if (isLocal || event.otherId === this.localId) {
        this.callbacks.onLocalEvent(event);
        this.playHaptics(event, isLocal);
      }
    }
  }

  /** Ask for a game next round. The server owns what a room plays; everybody in it gets one vote. */
  vote(modeId: string): void {
    if (this.soloPractice) return;
    this.net.sendJson({ t: 'vote', modeId });
    this.callbacks.onNotice(`You asked for ${getModeDef(modeId)?.name ?? modeId} next round`);
  }

  /** A hand has met the world: a knock on the ground, or the feel of what it has closed on. */
  private feelHold(event: SimEvent, feedback: NonNullable<PlatformInput['feedback']>): void {
    const hand = event.data === 'left' ? 'left' : 'right';
    const level = handTapLevel(event.magnitude);
    const kind = holdAt(this.sim.world, event.position, event.material);
    if (!kind) return feedback('tap', hand, level);
    // Taken gently it is held all the same, and has to be felt to be believed.
    feedback(kind, hand, 0.55 + 0.45 * level);
    this.audio.hold(event.position, kind, level);
  }

  /**
   * Translate a gameplay event into controller feedback.
   *
   * Only events involving the local player reach here, so a busy room cannot buzz the
   * controllers on everyone else's landings.
   */
  private playHaptics(event: SimEvent, isLocal: boolean): void {
    const feedback = this.input.feedback?.bind(this.input);
    if (!feedback) return;

    switch (event.type) {
      case 'land':
        // Landing happens on every hop, so only a genuinely hard one gets the heavy pulse.
        feedback(event.magnitude > 12 ? 'hardLand' : 'land', 'both', Math.min(1, event.magnitude / 14));
        break;
      case 'grab': {
        // A creeper caught by one hand, or the assisted climb, which is both.
        const hand = event.data === 'left' || event.data === 'right' ? event.data : 'both';
        feedback(event.material === 'foliage' ? 'vine' : (holdAt(this.sim.world, event.position, event.material) ?? 'grab'), hand);
        break;
      }
      case 'splash':
        feedback('land', 'both', Math.min(1, event.magnitude / 9));
        break;
      case 'handTap':
        this.feelHold(event, feedback);
        break;
      case 'release':
        feedback('release');
        break;
      case 'punch':
        // A swing, not a connect. It carries no damage to scale by — `magnitude` is 0 — so it
        // had to leave the fall-through it used to share with `punchHit`, where `magnitude / 6`
        // would have made every throw a zero-strength pulse, which is silence with extra steps.
        // Fixed and deliberately below a hit's, and sent to the fist that actually threw it.
        feedback('punch', event.data === 'left' ? 'left' : 'right', 0.45);
        break;
      case 'punchHit':
        feedback('punch', 'both', Math.min(1, event.magnitude / 6));
        break;
      case 'bodyHit':
        // Your own kick, catch or throw: a light knock, well under a punch landing. A ball bouncing
        // somewhere after you last touched it is not in your hand, so it is not felt.
        if (isLocal && event.data !== 'bounce') feedback('grab', 'both', Math.min(0.5, 0.2 + event.magnitude / 30));
        break;
      case 'tag':
        // Being tagged is the moment that most needs to be felt, and it is easy to miss
        // visually when the tagger comes from behind.
        feedback(isLocal ? 'tag' : 'tagged');
        break;
      case 'stagger':
        feedback('hardLand', 'both', 0.6);
        break;
      case 'gadgetUse':
        // Recoil in the hand holding it. Non-VR platforms collapse `hand` to the whole pad.
        feedback('gadgetFire', 'right', 1);
        break;
      case 'gadgetHit':
        // Only when it landed on *you* — `handleEvents` routes an event here when the local player
        // is either its subject or its `otherId`, and for a hit the subject is the shooter.
        if (!isLocal) feedback('gadgetHit', 'both', 1);
        break;
      case 'status':
        // The one pulse that fires while the player's own input is about to stop working.
        if (isLocal && (event.data === 'frozen' || event.data === 'snared')) feedback('frozen', 'both', 1);
        break;
      case 'roundState':
        // Only the duel bell. Both fighters are routed here — the kangaroo is the event's subject
        // and the human its `otherId` — and both are about to be swung at.
        if (event.data === 'bout') feedback('tag', 'both', 1);
        break;
      case 'secret':
        if (isLocal) feedback('tag', 'both', 0.8);
        break;
      case 'goal':
        // The scorer feels it. Everyone hears it; a pulse for all sixteen players would say
        // nothing about who did what.
        if (isLocal) feedback('tag', 'both', 1);
        break;
      case 'roleChange': {
        // What you now are. The HUD's toast says it in words, and a toast is a DOM element that
        // an immersive session never shows, so without this a headset was told nothing at all.
        if (!isLocal) break;
        const role = String(event.data ?? '');
        const threat = role === 'chaser' || role === 'infected' || role === 'hunter';
        // Becoming the threat gets the heavier pulse of the two, for the same reason the tag it
        // usually follows does: it is the change that demands you do something differently.
        if (threat) feedback('tag', 'both', 1);
        else if (role === 'runner' || role === 'survivor' || role === 'fighter' || role === 'red' || role === 'blue') feedback('grab', 'both', 1);
        else if (role.startsWith('converted:')) feedback('tagged', 'both', 1);
        break;
      }
      default:
        break;
    }
  }

  /**
   * Swap the world for another map, rebuilding everything that was made from the old one.
   *
   * Cheap and safe to call with the id already loaded, which is the common case — most joins are
   * to a room playing the map the client already has up — so the early return is the hot path
   * rather than an optimisation.
   *
   * The renderer is disposed before the new one is built: `LevelRenderer` holds instanced meshes
   * and geometries that nothing else will free, and it also guards its own late-arriving model
   * downloads against being added to a group that is on its way out.
   */
  private useLevel(levelId: string): void {
    if (!levelId || levelId === this.level.id) return;

    this.level = buildLevel(levelId);
    // Built against the *current* profile rather than the one captured at construction. The old
    // code passed `options.profileForQuality`, which is a snapshot from start-up, so a player who
    // had changed quality — or whose governor had dropped a tier — got the new map at the settings
    // they were using when the game booted.
    this.rebuildLevelRenderer();
    this.renderer.applyLevel(this.level);
    this.secrets.dispose();
    this.secrets = new SecretsView(this.level, this.assets, this.foundSecrets);
    this.renderer.scene.add(this.secrets.group);
    this.vines.dispose();
    this.moversView.dispose();
    this.vines = new VinesView(this.level);
    this.renderer.scene.add(this.vines.mesh);
    this.moversView = new MoversView(this.level, this.options.profileForQuality.shadows);
    this.renderer.scene.add(this.moversView.group);
    this.weather.dispose();
    this.weather = this.makeWeather();
    this.lastVine.clear();
    // Dust hanging where the old map's ground was would hang in mid-air over the new one.
    this.effects.clear();
    this.waterContacts.clear();
    // The old map's zone is meaningless in the new one, and `updateZone` only acts on a change.
    this.darkness = 0;
    this.audio.setAmbience(null);
  }

  /** Whether playing on this map means building it first. */
  mustBuild(levelId: string | undefined): boolean {
    return levelId !== undefined && practiceLevelFor(levelId, listLevels().map((l) => l.id), this.level.id) !== this.level.id;
  }

  /** Have the world as it stands ready to be drawn without a wait. See `Renderer.prepare`. */
  prepare(): Promise<void> {
    return this.renderer.prepare();
  }

  /**
   * Draw no world until told otherwise, because the one there is is about to go: a headset sees these
   * words in the dark instead, and comes back out of it as out of any other cut. Null is the world again.
   */
  setCover(text: string | null): void {
    this.waitingFor = text;
    if (this.input.kind !== 'vr') return;
    if (text === null) {
      this.vignette?.blink();
      return;
    }
    this.loadingCard ??= new LoadingCard();
    const { rig } = this.renderer;
    const head = this.renderer.renderer.xr.getCamera();
    rig.updateMatrixWorld();
    const eye = rig.localToWorld(head.position.clone());
    const looking = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion).applyQuaternion(rig.quaternion);
    this.loadingCard.place(text, eye, looking);
  }

  private makeWeather(): WeatherView {
    // Nothing falling costs a triangle's worth of thought, but a headset draws every drop twice.
    const { foliageBudget } = this.renderer.currentProfile;
    const weather = new WeatherView(this.level, foliageBudget >= 240 ? 1 : foliageBudget >= 160 ? 0.7 : 0.4);
    this.renderer.scene.add(weather.group);
    weather.set(this.renderer.currentMoment);
    return weather;
  }

  /** A shower that is just over now, for `check:headset`. Looks only. */
  bringShower(): void {
    this.showerFrom = (this.isSoloPractice ? this.sim.tick : this.stats.tick) * TICK_DT - SHOWER_COMES;
  }

  /** The sky over this round. */
  setSky(moment: SkyMoment): void {
    if (moment === this.renderer.currentMoment) return;
    this.renderer.setMoment(moment);
    this.weather.set(moment);
  }

  private ensureLocalAvatar(): void {
    this.localAvatar?.dispose();
    const avatar = new Avatar(this.options.profile.animalId, this.options.profileForQuality.shadows);
    // Every body ends at the waist, on every platform: the owner asked for the kangaroo's legs off,
    // and it cannot be the kangaroo alone — a silhouette without legs is a smaller one to spot, on
    // maps about being seen, so one animal (or one platform) without them would be an advantage.
    // A headset's legs were already a guess (it tracks a head and two hands), and in first person
    // nobody sees their own. The bound and the footfalls still play, so a run still thumps.
    avatar.setLegless(true);
    avatar.setCosmetics(this.options.profile.cosmetics);
    // The local player's own nameplate is hidden; remote players keep theirs.
    avatar.setName(this.options.profile.name, '#ffd166', false);
    this.renderer.scene.add(avatar.group);
    this.localAvatar = avatar;
    this.upgradeToModel(avatar);
  }

  private addRemote(entry: RosterEntry): void {
    if (entry.id === this.localId) return;
    // Somebody already here changed what they wear.
    const known = this.remotes.get(entry.id);
    if (known) {
      const renamed = known.entry.name !== entry.name || known.entry.club !== entry.club;
      known.entry = entry;
      if (renamed) known.avatar.setName(this.streamer.name(entry.id, entry.name), nameColour(entry));
      known.avatar.setCosmetics(entry.cosmetics);
      return;
    }
    const avatar = new Avatar(entry.animalId, this.options.profileForQuality.shadows);
    avatar.thinsWhenNear = true;
    // The same for everyone, whatever their platform; see `ensureLocalAvatar`.
    avatar.setLegless(true);
    avatar.setCosmetics(entry.cosmetics);
    avatar.setName(this.streamer.name(entry.id, entry.name), nameColour(entry));
    this.renderer.scene.add(avatar.group);
    this.remotes.set(entry.id, { avatar, entry });
    this.upgradeToModel(avatar);
  }

  /**
   * Load this animal's authored model, if there is one, and hand it to the avatar.
   *
   * Fire-and-forget on purpose. The avatar is already built, already in the scene and already
   * being drawn by the time this resolves — a player must appear the instant they join, not once
   * a few hundred kilobytes have arrived over someone's phone connection. If the file is missing,
   * slow or broken, the procedural body is what stays on screen and nothing about the match
   * changes; models are visual only.
   *
   * The avatar can be disposed while the download is in flight (a player leaves, or the local
   * player swaps animal mid-lobby), so the result is dropped unless the avatar is still the one
   * in play — otherwise a dead avatar gets a model and an animation mixer that nothing ever
   * updates or frees.
   */
  /** The kangaroo's own sculpt, for a crate to show what came out of it on. */
  body(): Promise<LoadedModel | null> {
    const ref = getAnimal('kangaroo')?.model;
    return ref ? this.assets.load(ref) : Promise.resolve(null);
  }

  /** Whether bodies get their fur and finer skin here. */
  get fineBodies(): boolean {
    return this.input.kind !== 'vr' && treeDetailFor(this.renderer.currentProfile.foliageBudget) === 'full';
  }

  private upgradeToModel(avatar: Avatar): void {
    const ref = getAnimal(avatar.animalId)?.model;
    if (!ref) return;
    void this.assets
      .load(ref)
      .then((loaded) => {
        if (!loaded) return;
        // Whoever it is: a list of players left the yowie in its stand-in body for the whole round.
        if (!avatar.group.parent) return;
        avatar.attachModel(loaded, this.fineBodies ? 'full' : 'lite');
      })
      .catch(() => {
        /* AssetLibrary already logs once per URL; a second message per player would be noise. */
      });
  }

  private removeRemote(playerId: string): void {
    const remote = this.remotes.get(playerId);
    if (!remote) return;
    remote.avatar.dispose();
    this.remotes.delete(playerId);
    this.voice.closePeer(playerId);
  }

  private clearRemotes(): void {
    for (const [, remote] of this.remotes) remote.avatar.dispose();
    this.remotes.clear();
  }

  private frame(time: number): void {
    if (!this.running) return;
    const dtMs = Math.min(100, time - this.lastFrameTime);
    this.lastFrameTime = time;
    const dt = dtMs / 1000;
    this.stats.fps = this.stats.fps * 0.9 + (1000 / Math.max(1, dtMs)) * 0.1;

    this.renderer.governFrame(dtMs, time);
    // A flat-screen menu over the world owns the controls: the pad's A/Cross confirms a menu row
    // (`ui/padNav.ts`), and read here as well it jumped the player behind the menu. A headset's
    // menus are panels in the world and its hands stay live.
    const menuOwnsInput = this.input.kind !== 'vr' && this.callbacks.worldCovered();
    if (menuOwnsInput) this.setPhotoMode(false);
    this.photoWanted = false;
    if (this.photo) {
      // The player stands where they were, looking where they looked, until it closes.
      this.intent.moveX = 0;
      this.intent.moveZ = 0;
      this.intent.buttons = 0;
      this.intent.voice = 0;
      this.input.sample(this.photoIntent, dt, this.settings);
      const action = this.photo.control(this.photoIntent, dt);
      if (action === 'leave') this.setPhotoMode(false);
      this.photoWanted = action === 'take';
    } else if (this.inputSuspended || menuOwnsInput) {
      // Look is still sampled so the camera does not lurch when the composer closes; movement
      // and buttons stay zeroed by `setInputSuspended`.
      if (menuOwnsInput) {
        this.intent.moveX = 0;
        this.intent.moveZ = 0;
        this.intent.buttons = 0;
        this.intent.voice = 0;
      }
    } else {
      this.input.sample(this.intent, dt, this.settings);
      // A press that closed a menu is the menu's: A on Resume, Enter, a click on a button. Still
      // held on the first frame of play it was read as a jump or a punch, so whatever is down when
      // the menu goes is ignored until it is let go.
      if (this.menuHadInput) this.heldFromMenu = this.intent.buttons;
      this.heldFromMenu &= this.intent.buttons;
      this.intent.buttons &= ~this.heldFromMenu;
    }
    this.menuHadInput = menuOwnsInput;
    this.updateMicrophone(dt);

    // A headset's frames do not line up with the 60 Hz ticks: each tick reads the tracked pose at
    // its own time, between the last frame's sample and this one's (`TickResampler`).
    const resample = this.input.kind === 'vr' && !this.inputSuspended && dtMs < 100;
    if (resample) this.tickPoses.capture(this.intent);
    else this.tickPoses.reset();

    // A headset without input focus (Universal Menu open, headset off) pauses a single-player
    // round and its sound — VRC.Quest.Functional.2. Online the room goes on without you; only the
    // input is ignored (`VRInput.sample`), since nobody else's round can wait.
    const unfocused = this.input.focused === false;
    const paused = unfocused && this.soloPractice;
    if (paused !== this.focusPaused) {
      this.focusPaused = paused;
      this.audio.setPaused(paused);
    }
    // Fixed-step simulation with a bounded catch-up, so a hitch cannot spiral.
    // Paused, what is left of a tick stays, so the view does not step back to the last one; a slow
    // frame's backlog of whole ticks does not, or the paused round went on running through it.
    const frozen = paused || (this.photo !== null && this.soloPractice);
    this.accumulator = frozen ? Math.min(this.accumulator, TICK_DT * 0.999) : this.accumulator + dt;
    let steps = 0;
    while (this.accumulator >= TICK_DT && steps < 5) {
      this.accumulator -= TICK_DT;
      steps++;
      if (resample) this.tickPoses.apply(this.intent, tickAlpha(dt, this.accumulator));
      this.stepSimulation();
    }
    if (resample) this.tickPoses.endFrame(this.intent);
    this.drawnAlpha = frameAlpha(this.accumulator);
    if (!this.bodyMotion.ready && this.localPlayer) this.noteTick();
    this.bodyAlpha = this.drawnAlpha;
    const me = this.localPlayer;
    if (me && this.input.kind === 'vr' && this.input.stance) {
      this.bodyAlpha = this.armLead.alpha(this.drawnAlpha, dt);
      this.bodyMotion.at(this.drawn, this.bodyAlpha, this.armLead.ahead(me, this.handsFromBody(), this.accumulator));
    } else this.bodyMotion.at(this.drawn, this.drawnAlpha);

    // A solo round holds still for its photo, down to the dust in the air.
    const sceneDt = this.photo && this.soloPractice ? 0 : dt;
    this.setTitle();
    this.updateAvatars(sceneDt);
    this.vines.update(this.vineGrips, sceneDt, time / 1000);
    this.moversView.update(this.sim.world.colliders, this.sim.tick, 1 - this.drawnAlpha);
    this.updateGadgetEntities(dt);
    this.updateContactShadows();
    this.updateWater(sceneDt);
    this.effects.update(sceneDt);
    const state = this.modeState;
    const watching = this.renderer.camera.getWorldPosition(this.tmpVec2);
    // Heard from all over the map, and less of it the further off.
    const near = Math.round(Math.max(0, 1 - (this.levelRenderer.show?.distance(watching) ?? Infinity) / 70) * 10) / 10;
    this.levelRenderer.show?.update(time / 1000, sceneDt, watching, state, this.renderer.currentMoment, this.showSink);
    this.audio.setCrowd(CAGE_MODES.has(state.modeId) ? (state.phase === 'playing' ? 1 : 0.5) * near : 0);
    this.updateCamera(dt);
    this.updateZone(dt);
    this.updateMood();
    this.levelRenderer.animate(time / 1000, this.shower);
    this.levelRenderer.see(this.renderer.camera.getWorldPosition(this.tmpVec2));
    this.modeMarkers.animate(time / 1000, this.tmpVec2, SKY_LOOKS[this.renderer.currentMoment].dim);
    this.secrets.animate(time / 1000);

    const local = this.localPlayer;
    if (local && !this.title.showing && !this.film?.aim) this.renderer.updateShadowFocus(local.position.x, local.position.z, local.yaw);

    this.stats.players = this.remotes.size + 1;
    const draw = this.backdrop.draws(time, this.callbacks.worldCovered(), this.renderer.renderer.xr.isPresenting, this.title.showing);
    if (this.waitingFor !== null) {
      // A flat screen has the loading picture over it. A headset has only what is drawn here.
      if (this.loadingCard && this.renderer.renderer.xr.isPresenting) this.renderer.renderer.render(this.loadingCard.scene, this.renderer.camera);
    } else if (draw && !this.film?.undrawn) this.renderer.render();
    if (this.photoWanted) this.takePhoto();
  }

  /** Play a solo round on without drawing it, to the moment that is to be filmed. */
  skip(ticks: number): number {
    this.skipping = true;
    if (this.soloPractice) for (let i = 0; i < ticks; i++) this.stepSimulation();
    this.skipping = false;
    return this.sim.tick;
  }

  /** Whoever and whatever is in a solo round, for the camera that films it. */
  filmView(): { people: { id: string; role: string; x: number; y: number; z: number; vx: number; vy: number; vz: number; alive: boolean; yaw: number; eye: number }[]; bodies: { kind: string; x: number; y: number; z: number }[] } | null {
    if (!this.soloPractice) return null;
    return {
      people: [...this.sim.players.values()].map((p) => ({ id: p.id === this.localId ? 'local' : p.id, role: p.role, x: p.position.x, y: p.position.y, z: p.position.z, vx: p.velocity.x, vy: p.velocity.y, vz: p.velocity.z, alive: p.alive, yaw: p.yaw, eye: headOffset(p) })),
      bodies: this.sim.bodies.bodies.map((b) => ({ kind: b.kind, x: b.position.x, y: b.position.y, z: b.position.z })),
    };
  }

  /** How far it is clear from one place towards another, for the same camera. */
  clearTo(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): number {
    const reach = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    this.sim.world.raycast(this.raycastResult, from, { x: (to.x - from.x) / reach, y: (to.y - from.y) / reach, z: (to.z - from.z) / reach }, reach);
    return this.raycastResult.hit ? this.raycastResult.distance : reach;
  }

  private stepSimulation(): void {
    // The sample stays as it was taken; a tick changes its own copy, and a frame may have two.
    const intent = copyIntent(this.tickIntent, this.intent);
    intent.tick = ++this.inputSeq;
    const { stance, turn = 0 } = this.input;
    stance?.forTick(intent, turn);

    // The shop button opens a panel, which is a local action — the bit is in the intent because
    // every platform already reports it there, not because the simulation does anything with it.
    const shopPressed = (this.intent.buttons & Buttons.Shop) !== 0;
    if (shopPressed && !this.shopHeld) this.callbacks.onShopToggle();
    this.shopHeld = shopPressed;

    if (this.online) {
      const local = this.localPlayer;
      if (local) this.sim.setIntent(this.localId, this.prediction.record(this.inputSeq, intent, local));
      this.net.sendIntent(intent);
    } else {
      const filmed = this.filmBot && this.localPlayer;
      this.sim.setIntent(this.localId, filmed && this.filmBot ? this.filmBot.think(filmed, this.sim.players.values(), this.level, TICK_DT, this.sim.mode.objectiveFor?.(filmed) ?? null) : intent, false);
      // Offline: drive the bots so practice behaves like a real match.
      for (const bot of this.bots) {
        const self = this.sim.players.get(bot.playerId);
        if (!self) continue;
        this.sim.setIntent(
          bot.playerId,
          // The mode decides where a bot should be heading when there is nobody to chase.
          bot.think(self, this.sim.players.values(), this.level, TICK_DT, this.sim.mode.objectiveFor?.(self) ?? null),
          false,
        );
      }
    }

    this.sim.step();
    this.stepDrill();
    if (this.localPlayer && stance) {
      stance.tookStep(this.localPlayer.walked, turn);
      this.armLead.tick(this.localPlayer, this.handsFromBody());
    }

    if (!this.online) {
      const events = this.sim.events.drain();
      if (!this.skipping) this.handleEvents(events);
      const state = this.sim.mode.state();
      this.callbacks.onModeState(state);
      this.modeMarkers.update(state.markers, this.settings.colorblindSafe);
      this.shop = this.sim.shopStock();
      this.reportSoloResults();
    } else {
      // What this player's own body and hands do is felt now, not a round trip later.
      const felt = this.sim.events.drain().filter((event) => FELT_AT_ONCE.has(event.type) && event.playerId === this.localId);
      if (felt.length > 0) this.handleEvents(felt);
    }
    this.prediction.decaySmoothing();
    this.noteTick();
  }

  /** The pose in hand, with the hands from the body: where the last tick left it, or part of the way there. */
  private handsFromBody(alpha = 1): InputIntent {
    const mine = copyIntent(this.drawnIntent, this.intent);
    this.input.stance?.drawn(mine, this.input.turn ?? 0, alpha);
    return mine;
  }

  /** Where everything is at the end of a tick, for the frames drawn before the next one. */
  private noteTick(): void {
    const local = this.localPlayer;
    if (local) this.bodyMotion.push(local.position, local.velocity, this.prediction.smoothingOffset);
    if (!this.online) this.sceneMotion.push(this.sim.snapshot());
  }

  /**
   * A bounding avatar's feet landed (`Avatar.takeFootfalls`): a quiet thump and a puff of dust from
   * whatever is under it. The ground is asked of the level's own physics, because a run carries no
   * surface on the wire and the last landing's may be a long way back.
   */
  private footfall(at: { x: number; y: number; z: number }, camera: THREE.Vector3): void {
    this.sim.world.raycast(this.footfallRay, { x: at.x, y: at.y + 0.5, z: at.z }, DOWN, 1.5);
    const material = this.footfallRay.hit ? this.footfallRay.surface.material : undefined;
    const ground = this.footfallRay.hit ? { x: at.x, y: this.footfallRay.point.y, z: at.z } : at;
    this.audio.footfall(ground, material);
    if (material === 'water') {
      this.effects.splash(ground, 1.8, false, camera);
      this.levelRenderer.ripples.add(ground.x, ground.z, 0.25);
    } else this.effects.footfall(ground, material, camera);
  }

  /** A body or a ball going into water: thrown water and rings. The sound is the event's own. */
  private splash(at: { x: number; y: number; z: number }, speed: number): void {
    this.effects.splash(at, speed, isDeep(this.level.pools, at), this.renderer.camera.getWorldPosition(this.tmpVec2));
    splashRipples(this.levelRenderer.ripples, at, speed, Math.random);
  }

  /** Water off somebody's hand: seen by all, worn by whoever is in the way of it. */
  private throwWater(event: SimEvent): void {
    const yaw = Number(event.data);
    if (!Number.isFinite(yaw)) return;
    this.effects.burst(throwRecipe(event.position, yaw, event.magnitude, Math.random), event.position, this.renderer.camera.getWorldPosition(this.tmpVec2));
    this.levelRenderer.ripples.add(event.position.x, event.position.z, 0.35);
    const local = this.localPlayer;
    for (const p of this.sim.players.values()) {
      if (p.id === event.playerId || !p.active) continue;
      const eye = p === local ? p.head : { x: p.position.x, y: p.position.y + 1.4, z: p.position.z };
      if (!isDrenched(eye, event.position, yaw)) continue;
      this.waterContacts.soak({ id: p.id, x: p.position.x, y: p.position.y, z: p.position.z, head: 1.4 });
      if (p !== local) continue;
      this.effects.burst(faceRecipe(eye, { x: Math.sin(p.yaw), y: 0, z: Math.cos(p.yaw) }, Math.random), eye);
      this.input.feedback?.('land', 'both', 0.5);
    }
  }

  /** Wakes, breath and drips, for everybody drawn and every ball. See `WaterSurface.ts`. */
  private updateWater(dt: number): void {
    if (!this.level.pools) return;
    const bodies: Swimmer[] = [];
    const add = (id: string, avatar: Avatar | null | undefined, head: number): void => {
      if (avatar?.group.visible) bodies.push({ id, x: avatar.group.position.x, y: avatar.group.position.y, z: avatar.group.position.z, head });
    };
    const local = this.localPlayer;
    if (local) add(local.id, this.localAvatar, headOffset(local));
    for (const [id, remote] of this.remotes) add(id, remote.avatar, 1.4);
    let i = 0;
    for (const ball of this.bodyView.drawn()) bodies.push({ id: `ball:${i++}`, x: ball.x, y: ball.y - ball.radius, z: ball.z, head: ball.radius * 2, ball: true });
    this.waterContacts.update(bodies, this.level.pools, dt, {
      particle: (p) => this.effects.particle(p),
      ripples: this.levelRenderer.ripples,
      splash: (at, speed) => {
        this.splash(at, speed);
        this.audio.splash(at, speed);
      },
    });
  }

  /** Where the hammer's head was last frame, and how long before it can come down again. */
  private readonly hammerWas = new THREE.Vector3();
  private hammerRest = 0;

  /**
   * The founder's hammer, swung: the first player its head goes into is struck. A tracked arm has to
   * swing it; anybody else throws a punch. Only the asking is done here, and the server knows who asks.
   */
  private swingHammer(dt: number): void {
    this.hammerRest -= dt;
    const head = this.localAvatar?.hammerAt(this.tmpHammer);
    const mine = this.localPlayer;
    if (!head || !mine || dt <= 0) {
      this.hammerRest = Math.max(this.hammerRest, 0.2);
      return;
    }
    const speed = head.distanceTo(this.hammerWas) / dt;
    this.hammerWas.copy(head);
    const swung = mine.hands[1].tracked ? speed > HAMMER_SPEED : mine.hands[1].striking;
    if (!swung || this.hammerRest > 0) return;
    for (const [id, { entry, avatar }] of this.remotes) {
      const { x, y, z } = avatar.group.position;
      if (!avatar.group.visible || Math.hypot(head.x - x, head.z - z) > HAMMER_HITS || head.y < y - 0.2 || head.y > y + 1.5) continue;
      this.hammerRest = 1.2;
      this.effects.burst(clangRecipe(head, Math.random), head);
      this.audio.hammer(false);
      this.input.feedback?.('hardLand', 'right', 1);
      if (!entry.bot && this.isOwner) this.callbacks.onHammer?.(id);
      return;
    }
  }

  private readonly tmpHammer = new THREE.Vector3();

  private readonly title: TitleScene;

  /** The first screen's picture, put up with the screen and taken down with it. */
  private setTitle(): void {
    if (!this.renderer.renderer.xr.isPresenting && (this.callbacks.onTitle?.() ?? false)) {
      this.title.show(this.level, this.sim.world, this.options.profile.cosmetics, sunPositionFor(0, 0));
    } else if (this.title.showing) this.title.hide();
  }

  private updateAvatars(dt: number): void {
    // Wrapped, for a shader's floats; every movement in a coat is slower than the seam is seldom.
    COAT_TIME.value = (COAT_TIME.value + dt) % 3600;
    const cameraPosition = this.renderer.camera.getWorldPosition(this.tmpVec2);
    const local = this.localPlayer;
    this.vineGrips.length = 0;

    if (local && this.localAvatar) {
      const snapshot = snapshotPlayer(local);
      // In first person the body is hidden, and an authored model's own arms go with it. The
      // simulation's placed hands are what a punch and a guard move (`HandState.world`), so they
      // are drawn instead, and rest in the corners of the view while they do nothing.
      const tracked = snapshot.hands !== null;
      if (this.firstPerson && !tracked) {
        snapshot.hands = this.viewHands.update(local, this.intent.lookYaw, this.intent.lookPitch, dt);
      }
      this.localAvatar.handHold.forEach((hold, i) => {
        hold.pose = tracked ? (this.input.handPose?.(i) ?? null) : null;
        hold.closed = tracked ? null : placedHandClosed(local, i as 0 | 1);
      });
      snapshot.x = this.drawn.x;
      snapshot.y = this.drawn.y;
      snapshot.z = this.drawn.z;
      if (tracked && this.input.kind === 'vr') {
        const mine = this.handsFromBody(this.bodyAlpha);
        snapshot.hands = this.ownHands.update(local, mine, this.drawn, dt) ?? snapshot.hands;
        snapshot.yaw = this.intent.lookYaw;
      }
      this.noteVineGrip(snapshot);
      this.localAvatar.update(snapshot, dt, cameraPosition);
      // Set every frame rather than once, so it survives the avatar being rebuilt (a new animal).
      this.localAvatar.group.visible = this.selfVisible && !this.title.showing;
      this.localAvatar.setFur(this.furAt(this.localAvatar.group.position, cameraPosition));
      // A headset player's body is not drawn and they are not hopping: no thump under them.
      if (this.localAvatar.takeFootfalls() > 0 && this.input.kind !== 'vr') this.footfall(snapshot, cameraPosition);
      this.localAvatar.setRole(local.role, this.settings.colorblindSafe);
      this.teamUp(this.localAvatar, local.role);
      // In VR the player *is* the avatar, so the body is hidden — but only the body. Hiding the
      // whole group took the tracked hands and the role ring with it, and in a headset those are
      // the only two things about yourself you can see at all.
      this.localAvatar.setFirstPerson(this.input.kind === 'vr' || this.firstPerson);
      // Without input focus the runtime draws its own menu and hands; ours must not be drawn
      // (VRC.Quest.Input.4). `update` shows them again every frame, so this runs after it.
      if (this.input.focused === false) for (const hand of this.localAvatar.hands) hand.visible = false;
      // A bare hand out of the cameras' view is not drawn frozen in the air (VRC.Quest.Input.6).
      this.localAvatar.hands.forEach((hand, i) => {
        if (this.input.handVisible?.(i) === false) hand.visible = false;
      });
    }

    this.swingHammer(dt);

    const voicePositions = new Map<string, { x: number; y: number; z: number }>();
    const detailBudget = this.options.profileForQuality.maxDetailedPlayers;
    let rendered = 0;

    if (this.online) {
      for (const [id, remote] of this.remotes) {
        const sample = this.interpolation.sample(id);
        if (!sample) {
          remote.avatar.group.visible = false;
          continue;
        }
        remote.avatar.group.visible = true;
        remote.avatar.update(sample, dt, cameraPosition);
        this.noteVineGrip(sample);
        if (remote.avatar.takeFootfalls() > 0) this.footfall(sample, cameraPosition);
        remote.avatar.setRole(sample.role, this.settings.colorblindSafe);
        this.teamUp(remote.avatar, sample.role);
        remote.avatar.setBunyip(this.modeId === 'bunyip' && sample.role === 'hunter');
        remote.avatar.setDetailed(rendered++ < detailBudget);
        remote.avatar.setFur(this.furAt(remote.avatar.group.position, cameraPosition));
        remote.avatar.seenFrom(remote.avatar.group.position.distanceTo(cameraPosition));
        // A bot answers no call, and would hold one of the few places in the voice mesh for ever.
        if (!remote.entry.bot) voicePositions.set(id, { x: sample.x, y: sample.y + 1.2, z: sample.z });
      }
    } else {
      for (const [id, remote] of this.remotes) {
        const player = this.sim.players.get(id);
        if (!player) continue;
        remote.avatar.group.visible = true;
        const snapshot = this.sceneMotion.player(id, this.drawnAlpha) ?? snapshotPlayer(player);
        remote.avatar.update(snapshot, dt, cameraPosition);
        this.noteVineGrip(snapshot);
        if (remote.avatar.takeFootfalls() > 0) this.footfall(snapshot, cameraPosition);
        remote.avatar.setRole(player.role, this.settings.colorblindSafe);
        this.teamUp(remote.avatar, player.role);
        remote.avatar.setBunyip(this.modeId === 'bunyip' && player.role === 'hunter');
        remote.avatar.setDetailed(rendered++ < detailBudget);
        remote.avatar.setFur(this.furAt(remote.avatar.group.position, cameraPosition));
        remote.avatar.seenFrom(remote.avatar.group.position.distanceTo(cameraPosition));
      }
    }

    // The listener is the local player's head, the same point `updateListener` places it at.
    const listener = local ? { x: local.position.x, y: local.position.y + 1.6, z: local.position.z } : undefined;
    if (this.online) this.voice.updatePeers(voicePositions, listener);
    this.voice.updatePositions(voicePositions, listener);
  }

  /** Conversion Duel's sides are two kinds of kangaroo. Through a bout a fighter stays what they were. */
  private teamUp(avatar: Avatar, role: string): void {
    if (this.modeId === 'duel' && role === 'fighter') return;
    avatar.setTeamCoat(teamCoat(this.modeId, role));
  }

  /** Hair only where a hair can be seen, and only while the machine is keeping up. */
  private furAt(at: THREE.Vector3, eye: THREE.Vector3): number {
    const { foliageBudget } = this.renderer.currentProfile;
    return treeDetailFor(foliageBudget) === 'lite' ? 0 : furLayers(at.distanceTo(eye), foliageBudget > 200);
  }

  /** Bend a vine to this player's hand if they are drawn on one. */
  private noteVineGrip(snapshot: PlayerSnapshot): void {
    const vines = this.level.vines;
    if (!vines) return;
    const grip = vineGrip(vines, snapshot, this.lastVine.get(snapshot.id));
    if (!grip) return;
    this.lastVine.set(snapshot.id, grip.vine);
    this.vineGrips.push(grip);
  }

  /**
   * A shadow under every drawn body and every ball, read off the profile *in force* — the governor
   * can drop the shadow map mid-match, and the patch has to appear the frame it goes.
   */
  /** Returns how many patches the last frame drew, and why none might have been. */
  setContactShadowsShown(shown: boolean): { drawn: number; casters: number; shadowMap: boolean } {
    this.contactShadowsShown = shown;
    return {
      drawn: this.contactShadows.mesh.count,
      casters: this.shadowCasters.length,
      shadowMap: this.renderer.currentProfile.shadows,
    };
  }

  private updateContactShadows(): void {
    const enabled = this.contactShadowsShown && !this.renderer.currentProfile.shadows;
    const casters = this.shadowCasters;
    let n = 0;
    const next = (): ShadowCaster => {
      const caster = casters[n] ?? { x: 0, y: 0, z: 0, yaw: 0, footprint: { across: 0, along: 0, centre: 0 } };
      casters[n++] = caster;
      return caster;
    };
    if (this.contactShadowsShown) {
      const addAvatar = (avatar: Avatar | null | undefined): void => {
        if (!avatar?.bodyDrawn) return;
        const caster = next();
        caster.x = avatar.group.position.x;
        caster.y = avatar.group.position.y;
        caster.z = avatar.group.position.z;
        caster.yaw = avatar.yaw;
        caster.footprint = avatar.shadowFootprint;
        caster.feet = true;
      };
      addAvatar(this.localAvatar);
      for (const remote of this.remotes.values()) addAvatar(remote.avatar);
      for (const ball of enabled ? this.bodyView.drawn() : []) {
        const caster = next();
        caster.feet = false;
        caster.x = ball.x;
        caster.y = ball.y - ball.radius;
        caster.z = ball.z;
        caster.yaw = 0;
        // A sphere's patch is round and a little smaller than the ball: the sky still reaches the
        // ground under its outer edge.
        caster.footprint = { across: ball.radius * 0.9, along: ball.radius * 0.9, centre: 0 };
      }
    }
    casters.length = n;
    this.contactShadows.update(casters, this.sim.world, enabled);
    this.roleRings.update([this.localAvatar?.roleMark ?? null, ...[...this.remotes.values()].map((r) => r.avatar.roleMark)]);
  }

  /**
   * Every live gadget projectile, placed trap and smoke cloud. Same online/solo split as
   * `updateAvatars`: online samples the interpolation buffer — the same call and the same render
   * time the remote avatars beside them are drawn at — and solo reads the local simulation
   * directly rather than round-tripping through a socket that does not exist.
   */
  private updateGadgetEntities(dt: number): void {
    const entities = this.online ? this.interpolation.sampleEntities() : this.sceneMotion.entities(this.drawnAlpha);
    // Balls ride the same channel and the same interpolation, and are drawn by their own view.
    this.gadgetEntities.update(entities.filter((e) => e.kind !== 'body'));
    this.bodyView.update(entities);
    this.croc.update(entities, dt);
    const eye = this.renderer.camera.getWorldPosition(this.tmpVec2);
    this.yowie.update(entities, dt, eye);
    // Heard before it is seen, if you stand still and listen.
    const yowie = this.yowie.at;
    if (yowie) this.yowie.setFur(this.furAt(yowie.position, eye));
    if (this.yowie.takeFootfalls() > 0 && yowie) this.footfall(yowie.position, eye);
    // It breaks the water as it goes, harder the faster it comes: the warning a swimmer gets.
    const wake = this.croc.wake;
    this.crocWake -= dt;
    if (wake && wake.speed > 0.5 && this.crocWake <= 0) {
      this.crocWake = 0.45;
      this.levelRenderer.ripples.add(wake.at.x, wake.at.z, Math.min(0.3, 0.05 * wake.speed));
    }
  }

  /**
   * Camera. VR puts the rig at the player's feet and lets the headset own the view; flat
   * platforms use a spring arm that pulls in when geometry would clip it.
   */
  /**
   * Tell the renderer and the audio system where the player is standing.
   *
   * This is the call that was missing entirely. Every level declares zones — the jungle has three,
   * each with an `ambience` kind and a `darkness` documented as a "0..1 fog/darkness hint for the
   * client" — and no client code ever asked which one a player was in. The cave was lit exactly
   * like the clearing, and the `music` bus the ambience belonged on had nothing connected to it.
   *
   * Darkness is eased rather than set: `zoneAt` already fades the weight across the outer fifth of
   * a zone, but a player can also be teleported to a spawn, and a fog density that jumps in one
   * frame reads as a glitch. The ambience bed is switched rather than eased because it crossfades
   * itself over a second and a bed that eased *as well* would double the transition.
   */
  /**
   * Pick what the music should be doing, from what is happening to this player.
   *
   * Driven off the local player's role rather than off the mode id, because the thing a soundtrack
   * has to answer is "is something after me right now", and the modes disagree about which role
   * that is — you are prey as a `runner` in Kangaroo Chase and as a `survivor` in the Hunt, and you
   * are the threat as a `chaser` or `infected`. A per-mode table would have to be extended every
   * time a mode is added and would be wrong until somebody noticed.
   *
   * Cheap to call every frame: the player only switches bar to bar, and an unchanged mood is a
   * field assignment.
   */
  private updateMood(): void {
    const local = this.localPlayer;
    if (!local) {
      this.audio.setMood('menu');
      return;
    }
    const phase = this.sim.mode.state().phase;
    if (phase === 'ended') this.audio.setMood('victory');
    else if (phase !== 'playing') this.audio.setMood('menu');
    else if (local.role === 'runner' || local.role === 'survivor' || local.role === 'chaser' || local.role === 'infected') {
      this.audio.setMood('chase');
    } else this.audio.setMood('match');

    // How close the nearest of those after this player is, while they are after them.
    let near = Infinity;
    if (phase === 'playing' && local.alive && PREY_ROLES.has(local.role)) {
      for (const p of this.sim.players.values()) {
        if (!p.active || !p.alive || !THREAT_ROLES.has(p.role)) continue;
        near = Math.min(near, Math.hypot(p.position.x - local.position.x, p.position.y - local.position.y, p.position.z - local.position.z));
      }
    }
    this.audio.setTension(tensionAt(near));
  }

  private updateZone(dt: number): void {
    const local = this.localPlayer;
    if (!local) return;

    const sample = zoneAt(this.level, local.position);
    this.audio.setLevel(this.level.id);
    this.audio.setAmbience(sample?.zone.ambience ?? null);

    const target = sample ? sample.zone.darkness * sample.weight : 0;
    this.darkness += (target - this.darkness) * Math.min(1, dt * 2.2);
    const tick = this.isSoloPractice ? this.sim.tick : this.stats.tick;
    this.shower = this.showerFrom === null ? 0 : showerAt(this.showerFrom, tick * TICK_DT);
    this.renderer.setShower(this.shower);
    this.weather.setShower(this.shower);
    this.renderer.setDarkness(this.darkness);
    this.effects.setDarkness(Math.max(this.darkness, SKY_LOOKS[this.renderer.currentMoment].dim));
    // The eye that sees, not the player's head: a third-person camera dips under on its own.
    const eye = this.input.kind === 'vr' ? this.eyeWorld : this.renderer.camera.getWorldPosition(this.tmpVec);
    const depth = depthAt(this.level.pools, eye);
    this.weather.update(eye, performance.now() / 1000);
    this.weather.group.visible = depth <= 0;
    const covered = this.weather.covered(eye.x, eye.y, eye.z);
    this.audio.setWeather(this.renderer.currentMoment, covered, this.weather.falling);
    this.audio.setWind(WIND.gust.value, covered);
    this.renderer.setUnderwater(depth);
    this.audio.setUnderwater(depth > 0 ? 1 : 0);
  }

  /**
   * Arm the landing dip. `Math.max` rather than assignment so two landings inside one decay window
   * (a stutter-step down stairs) cannot un-trigger a bigger dip that is still playing out.
   */
  private applyLandingKick(magnitude: number): void {
    this.landingKick = Math.max(this.landingKick, landingKickFor(magnitude));
  }

  private updateCamera(dt: number): void {
    if (this.title.showing) {
      this.renderer.rig.position.set(0, 0, 0);
      this.title.update(dt, this.renderer.camera, (at, eye) => this.furAt(at, eye));
      this.renderer.updateShadowFocus(this.title.at.x, this.title.at.z, 0);
      return;
    }
    const local = this.localPlayer;
    if (!local) return;
    if (this.film?.aim && this.soloPractice) {
      this.renderer.rig.position.set(0, 0, 0);
      const seen = this.film.aim(this.renderer.camera, dt);
      // Who chases whom is in the ring; a name over a head belongs to the game and not to a film of it.
      this.localAvatar?.setNamed(false);
      for (const [, remote] of this.remotes) remote.avatar.setNamed(false);
      if (seen) this.renderer.updateShadowFocus(seen.x, seen.z, 0);
      return;
    }

    const { x: px, y: py, z: pz, rig: rigY } = this.drawn;

    // Decayed every frame regardless of platform, so a value armed just before a VR session ends
    // (or a platform switch mid-session) cannot resurface later as a stale dip.
    this.landingKick = Math.max(0, this.landingKick - dt * 6);

    // A respawn, a kickoff, a cage corner: the body moved further than it could have by moving.
    const teleported = this.bodyMotion.takeCut();

    if (this.input.kind === 'vr') {
      // Teleports are cut to black and faded in; vertical snaps the body's own velocity does not
      // explain (a step, a push out of a collider) are eased. See `easeRigHeight` and `BodyMotion`.
      this.input.stance?.rig(this.renderer.rig.position, px, rigY, pz, this.input.turn ?? 0, this.bodyAlpha);
      this.audio.updateListener({ x: px, y: py + 1.6, z: pz }, { x: Math.sin(local.yaw), y: 0, z: Math.cos(local.yaw) });

      // Comfort vignette. Built on first VR frame rather than in the constructor because the
      // platform is only known once input is wired, and it must never exist on PC/Mobile.
      this.vignette ??= new Vignette(this.renderer.camera);
      if (teleported) this.vignette.blink();
      // The room turned about the player, not the head turned in it: that one the inner ear feels.
      const roomTurn = this.input.turn ?? 0;
      const turning = Math.abs(roomTurn - this.roomTurn) > 0.004;
      this.roomTurn = roomTurn;
      this.cameraYaw = local.yaw;
      this.vignette.update(dt, {
        speed: Math.hypot(local.velocity.x, local.velocity.z),
        turning,
        airborne: !local.grounded && !local.swimming,
        strength: this.settings.comfort.vignette,
      });
      // A real head leans wherever the player leans it, past where the capsule stops: the view goes
      // dark as the eye nears a wall instead of drawing what is behind it. See `eyeCoverFor`.
      this.renderer.rig.updateMatrixWorld();
      this.eyeWorld.copy(this.renderer.renderer.xr.getCamera().position);
      this.renderer.rig.localToWorld(this.eyeWorld);
      this.eyeClearance = this.sim.world.solidClearance(this.eyeWorld, EYE_COVER_START);
      this.vignette.setEyeCover(eyeCoverFor(this.eyeClearance), dt);
      return;
    }

    const speed = Math.hypot(local.velocity.x, local.velocity.z);
    this.cameraSpeed += (speed - this.cameraSpeed) * Math.min(1, dt * 3);
    if (this.photo) {
      this.updatePhotoCamera(this.photo, px, py + local.height * 0.85, pz);
      return;
    }
    if (this.firstPerson) {
      this.updateFirstPersonCamera(px, py + (local.head.y - local.position.y), pz);
      return;
    }

    this.cameraYaw = local.yaw;
    // A teleport cuts. Eased, the camera flew from the old place to the new one through whatever
    // stood between them, about ten frames of it.
    const ease = (perSecond: number): number => (teleported ? 1 : Math.min(1, dt * perSecond));
    const follow = ease(16);
    this.cameraPitch += (local.pitch - this.cameraPitch) * ease(14);

    const headY = py + local.height * 0.85;
    const orbitPitch = this.cameraPitch - CAMERA_ELEVATION;
    const cosPitch = Math.cos(orbitPitch);
    const dirX = Math.sin(this.cameraYaw) * cosPitch;
    const dirZ = Math.cos(this.cameraYaw) * cosPitch;
    const dirY = Math.sin(orbitPitch);

    // Out of walls and with the player in view: see `thirdPersonCamera.ts`.
    thirdPersonCameraTarget(this.tmpVec, this.sim.world, this.raycastResult, { x: px, y: headY, z: pz }, this.cameraYaw, orbitPitch);
    // The landing dip: a light drop in camera height, decaying back over the same
    // handful of frames `landingKick` decays over. Applied to the position only, with `lookAt`
    // left on the player below, so the dip reads as the ground meeting the camera rather than as
    // the whole view sliding — a byproduct of leaving `lookAt` alone rather than a second effect.
    this.tmpVec.y -= this.landingKick * LANDING_DIP_HEIGHT;
    easeCameraTo(this.renderer.camera.position, this.tmpVec, follow, this.sim.world);
    // Look ahead of the kangaroo along its facing, further at speed, and follow the player's own
    // pitch so looking up still looks up.
    const ahead = CAMERA_LOOK_AHEAD + Math.min(1.5, this.cameraSpeed * CAMERA_SPEED_LOOK_AHEAD);
    const aimCos = Math.cos(this.cameraPitch);
    this.renderer.camera.lookAt(
      px + Math.sin(this.cameraYaw) * aimCos * ahead,
      headY + 0.1 + Math.sin(this.cameraPitch) * ahead,
      pz + Math.cos(this.cameraYaw) * aimCos * ahead,
    );
    this.updateSpeedFov();
    this.renderer.rig.position.set(0, 0, 0);

    this.audio.updateListener(
      { x: this.renderer.camera.position.x, y: this.renderer.camera.position.y, z: this.renderer.camera.position.z },
      { x: dirX, y: dirY, z: dirZ },
    );
  }

  /**
   * The golden boomerangs this player has already found, from their profile. Called once the
   * profile arrives; a find this session is added by `findSecret` without waiting for the server.
   */
  setFoundSecrets(keys: readonly string[]): void {
    for (const key of keys) this.foundSecrets.add(key);
    for (const key of keys) {
      const [levelId, id] = key.split(':');
      if (levelId === this.level.id && id) this.secrets.markFound(id);
    }
  }

  private findSecret(id: string): void {
    this.foundSecrets.add(secretKey(this.level.id, id));
    this.secrets.markFound(id);
  }

  /** A flat screen in first person: `controls.view`, which a headset ignores. */
  private get firstPerson(): boolean {
    return this.input.kind !== 'vr' && !this.photo && this.settings.controls.view === 'first';
  }

  /**
   * The eyes are the head the simulation keeps (`PlayerState.head`, which crouching lowers), and
   * the view is this frame's input rather than the simulated player's yaw. Neither is eased: a
   * camera that trails the mouse is input lag, and in first person nothing stands between the
   * camera and the eyes for easing to smooth over. The landing dip still applies.
   */
  private updateFirstPersonCamera(x: number, eyeY: number, z: number): void {
    const yaw = this.intent.lookYaw;
    const pitch = this.intent.lookPitch;
    this.cameraYaw = yaw;
    this.cameraPitch = pitch;
    const camera = this.renderer.camera;
    camera.position.set(x, eyeY - this.landingKick * LANDING_DIP_HEIGHT, z);
    const cos = Math.cos(pitch);
    const dirX = Math.sin(yaw) * cos;
    const dirY = Math.sin(pitch);
    const dirZ = Math.cos(yaw) * cos;
    camera.lookAt(camera.position.x + dirX, camera.position.y + dirY, camera.position.z + dirZ);
    this.updateSpeedFov();
    this.renderer.rig.position.set(0, 0, 0);
    this.audio.updateListener({ x: camera.position.x, y: camera.position.y, z: camera.position.z }, { x: dirX, y: dirY, z: dirZ });
  }

  /** Photo mode's camera. Not eased: the player is standing still, and a photo is aimed. */
  private updatePhotoCamera(photo: PhotoCamera, x: number, headY: number, z: number): void {
    const camera = this.renderer.camera;
    const head = { x, y: headY, z };
    photo.place(this.tmpVec, this.sim.world, this.raycastResult, head);
    camera.position.copy(this.tmpVec);
    photo.aim(this.tmpVec, head);
    camera.lookAt(this.tmpVec);
    camera.rotateY(photo.shift);
    if (camera.fov !== photo.fov) {
      camera.fov = photo.fov;
      camera.updateProjectionMatrix();
    }
    this.renderer.rig.position.set(0, 0, 0);
    this.localAvatar?.setMarks(false);
    for (const [, remote] of this.remotes) remote.avatar.setMarks(false);
    camera.getWorldDirection(this.tmpVec);
    const { position: at } = camera;
    this.audio.updateListener({ x: at.x, y: at.y, z: at.z }, { x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z });
  }

  /** Widen the view with speed, so a sprint reads as one. Flat screens only. */
  private updateSpeedFov(): void {
    const fov = CAMERA_BASE_FOV + CAMERA_SPEED_FOV * Math.min(1, Math.max(0, (this.cameraSpeed - 4) / 8));
    if (Math.abs(this.renderer.camera.fov - fov) > 0.05) {
      this.renderer.camera.fov = fov;
      this.renderer.camera.updateProjectionMatrix();
    }
  }

  /** The player's name, changed. The room has it from the server; practice has it from here. */
  setName(name: string): void {
    this.options.profile.name = name;
    const local = this.localPlayer;
    if (local) local.name = name;
  }

  setCosmetics(cosmetics: Record<string, string>): void {
    this.options.profile.cosmetics = cosmetics;
    this.localAvatar?.setCosmetics(cosmetics);
  }

  sendChat(text: string, channel: 'room' | 'team' = 'room'): void {
    this.net.sendJson({ t: 'chat', text, channel });
  }

  /**
   * Stop feeding input to the simulation while a text field has the keyboard.
   *
   * The intent is zeroed rather than merely ignored: a key held when the composer opened would
   * otherwise stay held in the last-sent intent, and the player would walk into a wall for as
   * long as they typed.
   */
  setInputSuspended(suspended: boolean): void {
    this.inputSuspended = suspended;
    if (!suspended) return;
    this.intent.moveX = 0;
    this.intent.moveZ = 0;
    this.intent.buttons = 0;
    this.intent.voice = 0;
  }

  voteMode(modeId: string): void {
    this.net.sendJson({ t: 'vote', modeId });
  }

  dispose(): void {
    this.stop();
    this.disconnect();
    this.clearRemotes();
    this.localAvatar?.dispose();
    this.vignette?.dispose();
    this.vignette = null;
    this.loadingCard?.dispose();
    this.loadingCard = null;
    this.levelRenderer.dispose();
    this.gadgetEntities.dispose();
    this.effects.dispose();
    this.bodyView.dispose();
    this.croc.dispose();
    this.yowie.dispose();
    this.title.hide();
    this.weather.dispose();
    this.contactShadows.dispose();
    this.roleRings.dispose();
    this.modeMarkers.dispose();
    this.secrets.dispose();
    this.moversView.dispose();
    this.vines.dispose();
    this.audio.dispose();
    this.voice.dispose();
  }
}
