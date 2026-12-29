import { HOLD_SOUNDS } from '../game/holds.js';
import type { HoldKind } from '../game/holds.js';
import { getGadget } from '@kc/core';

import { crateRecordings, crateSound } from './crateSound.js';
import { MusicPlayer } from './Music.js';
import { LOOP_FILES, SAMPLE_FILES, SampleBank, landingFamily, loopFor } from './samples.js';
import type { SampleFamily } from './samples.js';
import type { Mood } from './score.js';
import type { CrateBeat } from '../render/CrateReveal.js';
import type { CrateRecording } from './crateSound.js';
import type { CrateRarity, SkyMoment, SimEvent, SurfaceMaterial, Settings, ZoneDef } from '@kc/core';

export type AmbienceKind = ZoneDef['ambience'];

/** Where the recordings sit against the synthesis they replace; levelled per file in `samples.ts`. */
const RECORDED_SFX_LEVEL = 0.55;
const RECORDED_BED_LEVEL = 1.6;

/**
 * One filtered-noise bed per zone kind.
 *
 * `centre` and `q` are what a space sounds like: a cave is a narrow low band that rings, open
 * jungle is wide and airy, a canyon sits between them with more air movement. `drift` is how fast
 * the filter wanders, which is the only thing stopping a one-second noise buffer from ticking
 * audibly once a second.
 */
const AMBIENCE: Record<AmbienceKind, { centre: number; q: number; drift: number; gain: number }> = {
  jungle: { centre: 1500, q: 0.6, drift: 0.07, gain: 0.05 },
  cave: { centre: 190, q: 3.2, drift: 0.03, gain: 0.08 },
  canyon: { centre: 700, q: 1.1, drift: 0.11, gain: 0.055 },
  waterfall: { centre: 2600, q: 0.45, drift: 0.19, gain: 0.09 },
  village: { centre: 1100, q: 0.8, drift: 0.05, gain: 0.04 },
  lobby: { centre: 800, q: 0.9, drift: 0.04, gain: 0.03 },
};

/**
 * Procedural audio.
 *
 * Every sound is synthesised at runtime rather than streamed: the whole game ships with zero
 * audio downloads, sounds scale continuously with impact speed and material (a hard landing on
 * rock genuinely sounds different from a soft one on foliage), and there is nothing to
 * decode on a low-memory phone. An asset pack can replace this later without touching callers —
 * `play()` is the only surface.
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  /** Everything but voices goes through here: with your head under water it is what muffles the world. */
  private muffle: BiquadFilterNode | null = null;
  private under = 0;
  private weather: { kind: 'rain' | 'snow'; gain: GainNode; roof: BiquadFilterNode; sources: AudioScheduledSourceNode[]; covered: boolean | null; amount: number } | null = null;
  /** The wind, always there: `setWind`. */
  private wind: { gain: GainNode; band: BiquadFilterNode; at: number } | null = null;
  private thunderAt = 0;
  /** The people round a cage: `setCrowd`, `cheer`. */
  private crowd: { gain: GainNode; roar: GainNode; level: number } | null = null;
  private buses: Record<'sfx' | 'music' | 'voice', GainNode> | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private settings: Settings | null = null;
  private muted = false;
  private lastPlayAt = new Map<string, number>();
  private music: MusicPlayer | null = null;
  /** The mood asked for before the context existed; audio starts on a gesture, menus do not. */
  private pendingMood: Mood = 'menu';
  /** The running ambience bed, if any, kept so it can be faded out when the zone changes. */
  private ambience: { source: AudioBufferSourceNode; lfo: OscillatorNode | null; gain: GainNode; recorded: boolean } | null = null;
  private ambienceKind: AmbienceKind | null = null;
  /** Recorded sound; see `samples.ts`. Null until the context exists. */
  private bank: SampleBank | null = null;
  /** The map being played, which decides what a zone's ambience kind actually sounds like. */
  private levelId: string | null = null;

  /**
   * Try to start audio. Best-effort by design, and safe to call from anywhere.
   *
   * Browsers refuse to start an `AudioContext` without a user gesture, so this is called from
   * several places in the hope that one of them qualifies — boot, the Play button, entering VR.
   * A refusal **rejects**, and every caller uses `void`, so a throw here became an unhandled
   * rejection and, worse, skipped the ambience block below: the one call that did land on a
   * gesture could still leave the spawn zone's bed silent because an earlier one had thrown.
   *
   * Caught rather than propagated because there is nothing for a caller to do about it. The next
   * gesture calls this again.
   */
  /** Suspend or resume every sound at once: a paused single-player round is silent. */
  setPaused(paused: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (paused && ctx.state === 'running') void ctx.suspend().catch(() => undefined);
    if (!paused && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  }

  async resume(): Promise<void> {
    if (!this.ctx) this.init();
    if (this.ctx?.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        /* No gesture yet. The next one will get here too. */
      }
    }

    /**
     * Start the bed the player is already standing in.
     *
     * Audio may only begin on a user gesture, but the zone is decided the moment the world is
     * built — so the first `setAmbience` lands before there is any context to play it on and only
     * records the kind. Without this the bed for the spawn zone never starts, and the first thing
     * a player ever hears is whatever zone they walk into *next*.
     */
    if (this.ambienceKind && !this.ambience) {
      const pending = this.ambienceKind;
      this.ambienceKind = null;
      this.setAmbience(pending);
    }
  }

  private init(): void {
    const Ctor = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(ctx.destination);

    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = MUFFLE_OPEN;
    this.muffle.Q.value = 0.5;
    this.muffle.connect(this.master);

    const makeBus = (value: number, out: AudioNode): GainNode => {
      const gain = ctx.createGain();
      gain.gain.value = value;
      gain.connect(out);
      return gain;
    };
    this.buses = { sfx: makeBus(1, this.muffle), music: makeBus(0.5, this.muffle), voice: makeBus(1, this.master) };

    // The music shares the ambience bus, so one slider governs "everything that is not the game
    // making a noise at you". Started here rather than on demand because the context only exists
    // after a user gesture, which is exactly the moment music may begin.
    this.music = new MusicPlayer(ctx, this.buses.music);
    this.music.setMood(this.pendingMood);
    this.music.start();

    // One second of white noise, reused by every impact and whoosh.
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;

    // The one-shots are small and every map uses them; the beds follow the map (`setLevel`).
    this.bank = new SampleBank(ctx);
    for (const names of Object.values(SAMPLE_FILES)) for (const name of names) void this.bank.load(name);
    this.preloadLoops();
  }

  /** Tell the audio which map is loaded, so its zones get that map's beds. */
  setLevel(levelId: string): void {
    if (levelId === this.levelId) return;
    this.levelId = levelId;
    this.preloadLoops();
  }

  private preloadLoops(): void {
    if (!this.bank || !this.levelId) return;
    const kinds: AmbienceKind[] = ['jungle', 'cave', 'canyon', 'waterfall', 'village'];
    for (const kind of kinds) {
      const loop = loopFor(this.levelId, kind);
      if (loop) void this.bank.load(LOOP_FILES[loop], true);
    }
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  get voiceBus(): GainNode | null {
    return this.buses?.voice ?? null;
  }

  applySettings(settings: Settings): void {
    this.settings = settings;
    if (!this.master || !this.buses) return;
    this.master.gain.value = settings.audio.master;
    this.buses.sfx.gain.value = settings.audio.sfx;
    this.buses.music.gain.value = settings.audio.music;
    this.buses.voice.gain.value = settings.audio.voice;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : (this.settings?.audio.master ?? 0.9);
  }

  /** Move the listener with the camera so spatial audio matches what the player sees. */
  updateListener(position: { x: number; y: number; z: number }, forward: { x: number; y: number; z: number }): void {
    const listener = this.ctx?.listener;
    if (!listener) return;
    if (listener.positionX) {
      listener.positionX.value = position.x;
      listener.positionY.value = position.y;
      listener.positionZ.value = position.z;
      listener.forwardX.value = forward.x;
      listener.forwardY.value = forward.y;
      listener.forwardZ.value = forward.z;
      listener.upX.value = 0;
      listener.upY.value = 1;
      listener.upZ.value = 0;
    } else {
      // Safari still ships the deprecated API.
      listener.setPosition?.(position.x, position.y, position.z);
      listener.setOrientation?.(forward.x, forward.y, forward.z, 0, 1, 0);
    }
  }

  /** Translate a simulation event into sound. This is the only mapping the game needs. */
  handleEvent(event: SimEvent, isLocalPlayer: boolean): void {
    const at = event.position;
    switch (event.type) {
      case 'jump':
        this.hop(at, event.magnitude, event.material);
        break;
      case 'land':
        if (event.material === 'water') this.splash(at, typeof event.data === 'number' ? event.data : event.magnitude);
        else this.land(at, event.magnitude, event.material);
        break;
      case 'wallBounce':
        this.impact(at, Math.min(1, event.magnitude / 14), 320);
        break;
      case 'grab':
        this.click(at, event.material === 'wood' ? 520 : 380);
        break;
      case 'handTap':
        this.handTap(at, event.magnitude, event.material);
        break;
      case 'tag':
        this.tag(at, isLocalPlayer ? 'mine' : event.otherId === this.listenerId ? 'caught' : 'seen');
        break;
      case 'splash':
        this.splash(at, Math.min(5, event.magnitude * 0.6));
        break;
      case 'release':
        this.click(at, 240, 0.05);
        break;
      case 'climbLaunch':
        this.whoosh(at, 0.5);
        break;
      case 'punch':
        // The swing itself, whether or not it lands. Quieter than `climbLaunch`'s 0.5 so a flurry
        // of misses never drowns out the `impact` of one that connects — the hit is the
        // information, the swing is only confirmation that the button did something.
        this.whoosh(at, 0.35);
        break;
      case 'punchHit':
        // Into a guard it is glove on glove: low and dull. `magnitude` is already the share that
        // got through, so it is quiet without help.
        this.impact(at, Math.min(1, event.magnitude / 20), event.data === 'guard' ? 70 : event.data === 'head' ? 180 : 120);
        if (event.data === 'knockout') this.cheer(0.8, 2.4);
        break;
      case 'bodyHit':
        // A ball is small and hollow beside a landing kangaroo: the same knock, pitched well up,
        // and the surface still colours it. A throw is a swing, so it sounds like one.
        if (event.data === 'throw') this.whoosh(at, Math.min(0.4, event.magnitude / 30));
        else this.impact(at, Math.min(0.7, event.magnitude / 14), (event.data === 'catch' ? 240 : 330) + materialPitch(event.material));
        break;
      case 'stagger':
        this.impact(at, 0.5, 90);
        break;
      case 'checkpoint':
        if (event.data === 'call' || event.data === 'heard' || event.data === 'seen') {
          // The yowie's is shorter and higher, and higher still when it is coming for somebody.
          this.bunyipCall(at, event.data === 'call' ? 1 : event.data === 'heard' ? 1.5 : 2.2);
          break;
        }
        this.chime(at, 660);
        break;
      case 'goal':
        // Heard across the pitch: a thump of the net and a rising three-note call, the one sound in
        // Roo Ball that is news to everybody at once.
        this.impact(at, 0.9, 140);
        this.chime(at, 523, 3);
        this.chime(at, 784, 3);
        break;
      case 'lapComplete':
        this.chime(at, 880, 3);
        break;
      case 'secret':
        // A golden boomerang: a bright rising run, for the finder only — nobody else should learn
        // where one is by hearing it.
        if (!isLocalPlayer) break;
        this.chime(at, 659, 4);
        this.chime(at, 988, 2);
        break;
      case 'emote':
        this.chime(at, 520, 2);
        break;
      case 'respawn':
        this.chime(at, 300, 2);
        break;
      case 'gadgetUse':
        this.gadgetFire(at, String(event.data ?? ''));
        break;
      case 'gadgetHit':
        // `magnitude` is the damage dealt when the payload was damage, 1 for a direct hit that
        // did something else (a freeze, a snare), and 0 for a detonation that caught nobody.
        if (event.magnitude > 1) this.impact(at, Math.min(1, 0.35 + event.magnitude / 90), 150);
        else if (event.magnitude > 0) this.impact(at, 0.55, 260);
        else this.impact(at, 0.25, 90);
        break;
      case 'gadgetExpire':
        // A trap or cloud giving up. Quiet on purpose: it is information, not an event you did.
        this.click(at, 190, 0.12);
        break;
      case 'status':
        this.statusCue(at, String(event.data ?? ''), isLocalPlayer);
        break;
      case 'roleChange':
        this.roleCue(at, String(event.data ?? ''), isLocalPlayer);
        break;
      case 'roundState':
        // Phase changes arrive through the mode state every tick and need no cue. The ones that do
        // are the fights': the bell that starts one (Conversion Duel's bouts, Cage Fight's fights),
        // a bout ending level, and a cage fight decided — two strokes of the bell, lower for a draw.
        if (event.data === 'bout') {
          this.impact(at, 0.8, 240);
          this.chime(at, 540, 3);
          this.cheer(0.55, 1.8);
        } else if (event.data === 'draw' || event.data === 'fight:draw') {
          this.chime(at, 300, 2);
        } else if (typeof event.data === 'string' && event.data.startsWith('fight:')) {
          this.chime(at, 600, 2);
          this.cheer(1, 4.5);
        }
        break;
      default:
        break;
    }
  }

  /**
   * Firing a gadget.
   *
   * Picked from the gadget's `visual` rather than its id, which is the same hint the renderer
   * chooses a mesh from — so a gadget added to the catalog is audible without touching this.
   */
  private gadgetFire(at: { x: number; y: number; z: number }, gadgetId: string): void {
    switch (getGadget(gadgetId)?.visual) {
      case 'rifle':
        // A crack with a tail, loud enough to be the thing that tells a survivor where the
        // hunter is. In Hunt that is the only warning they get.
        this.impact(at, 1, 420);
        break;
      case 'canister':
        this.impact(at, 0.55, 300);
        this.click(at, 880, 0.05);
        break;
      case 'grenade':
        this.whoosh(at, 0.4);
        break;
      case 'beacon':
        this.chime(at, 700, 2);
        break;
      case 'kit':
        this.chime(at, 460, 2);
        break;
      default:
        // Armour and anything new: a mechanical clack rather than silence.
        this.click(at, 300, 0.1);
        break;
    }
  }

  /**
   * A status effect landing on somebody.
   *
   * The HUD already prints `FROZEN 2.4s`, but a player who has just stopped moving is looking at
   * the world and not at a corner of it, and three seconds of unexplained paralysis reads as the
   * game having broken. Being frozen yourself drops a low pair; hearing it happen to someone else
   * is pitched up and stays quiet, because in a six-player room it happens often.
   */
  /** The bunyip calling, from wherever it is, to everybody. */
  private bunyipCall(at: { x: number; y: number; z: number }, pitch = 1): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || !this.noiseBuffer || this.muted) return;
    // Heard all over the map: placed, but the falloff left at the bus so distance only turns it down a little.
    const out = ctx.createGain();
    out.gain.value = 0.55;
    out.connect(bus);
    const panner = this.panner(at);
    if (panner) panner.connect(bus);
    const now = ctx.currentTime;
    // Two breaths of a bittern's boom, which is what the stories were made of: a low note that swells
    // and sags, with air through it.
    for (const [start, length] of pitch === 1 ? [[0, 0.9], [1.05, 1.7]] as const : [[0, 1.3 / pitch]] as const) {
      const t = now + start;
      const envelope = ctx.createGain();
      envelope.gain.setValueAtTime(0.0001, t);
      envelope.gain.exponentialRampToValueAtTime(0.5, t + length * 0.35);
      envelope.gain.exponentialRampToValueAtTime(0.0001, t + length);
      envelope.connect(out);
      if (panner) envelope.connect(panner);
      for (const [f, level] of [[62, 1], [93, 0.45], [126, 0.3]] as const) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f * pitch * 0.82, t);
        osc.frequency.linearRampToValueAtTime(f * pitch * 1.12, t + length * 0.4);
        osc.frequency.linearRampToValueAtTime(f * pitch * 0.7, t + length);
        const low = ctx.createBiquadFilter();
        low.type = 'lowpass';
        low.frequency.value = 340 * pitch;
        const gain = ctx.createGain();
        gain.gain.value = level * 0.5;
        osc.connect(low).connect(gain).connect(envelope);
        osc.start(t);
        osc.stop(t + length + 0.05);
      }
      const air = ctx.createBufferSource();
      air.buffer = this.noiseBuffer;
      air.loop = true;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 420;
      band.Q.value = 1.4;
      const breath = ctx.createGain();
      breath.gain.value = 0.35;
      air.connect(band).connect(breath).connect(envelope);
      air.start(t);
      air.stop(t + length + 0.05);
    }
  }

  /**
   * Being told what you now are.
   *
   * This had no case at all, and it is the one fact a tag game is played on. Its only consumer
   * was the HUD's toast, which is a DOM element — not composited into an immersive WebXR session
   * — so in a headset nothing whatever announced it. Measured with six bots over 90 s on
   * `jungle-world`: six silent role changes at the start of every round in every mode, and in
   * Conversion Duel **24 of 24 silent**, including being beaten in a fight and converted to the
   * other species, which is the whole premise of that mode.
   *
   * Local only. Six players are assigned at once when a round starts, so sounding every one of
   * them would replace silence with a chord — and a remote player's role is already carried by
   * their ring, which you can see.
   *
   * The split is the same one the colourblind palette makes, for the same reason: becoming the
   * threat and becoming the prey are the two most urgent states in the game, and they must not
   * arrive as the same noise.
   */
  private roleCue(at: { x: number; y: number; z: number }, role: string, isLocalPlayer: boolean): void {
    if (!isLocalPlayer) return;

    // Conversion Duel reports `converted:<species>` rather than a bare role: you lost the bout
    // and changed species. A thud and a falling figure — it is the one role change that is a
    // defeat rather than an assignment.
    if (role.startsWith('converted:')) {
      this.impact(at, 0.7, 170);
      this.chime(at, 300, 3);
      return;
    }

    switch (role) {
      case 'chaser':
      case 'infected':
      case 'hunter':
        // You are the thing to run from. Low and hard, so it is not mistaken for a reward.
        this.impact(at, 0.8, 150);
        this.chime(at, 240, 3);
        break;
      case 'runner':
      case 'survivor':
        // You are being hunted. Bright and quick: this is a starting pistol, not a fanfare.
        this.chime(at, 620, 2);
        break;
      case 'fighter':
        // Stepping into the ring. `roundState: 'bout'` rings the bell for the fight itself; this
        // is the moment you learn one of the two fighters is you.
        this.impact(at, 0.5, 260);
        this.chime(at, 460, 2);
        break;
      case 'red':
      case 'blue':
        // Picked for a side. Neither team is a threat to the other, so it is the prey's bright
        // cue without the urgency: a whistle, not a starting pistol.
        this.chime(at, 700, 2);
        break;
      case 'down':
      case 'spectator':
        // Out of play. Falling and quiet — nothing about this needs to be loud.
        this.chime(at, 180, 1);
        break;
      default:
        // `idle` at a round reset, and anything a new mode invents. Silent on purpose: the
        // warm-up is not news, and a cue nobody designed is worse than none.
        break;
    }
  }

  private statusCue(at: { x: number; y: number; z: number }, kind: string, isLocalPlayer: boolean): void {
    if (kind === 'frozen') {
      this.chime(at, isLocalPlayer ? 190 : 620, 2);
      if (isLocalPlayer) this.impact(at, 0.7, 110);
    } else if (kind === 'snared') {
      this.impact(at, 0.45, 130);
    } else if (kind === 'revealed' && isLocalPlayer) {
      // Only the person who has been lit up needs to know. Everyone else already has the mark.
      this.chime(at, 880, 3);
    }
  }

  private panner(at: { x: number; y: number; z: number }): PannerNode | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 3;
    panner.maxDistance = 90;
    panner.rolloffFactor = 1.1;
    panner.positionX.value = at.x;
    panner.positionY.value = at.y;
    panner.positionZ.value = at.z;
    return panner;
  }

  /**
   * Move to a zone's ambience bed, crossfading from whatever was playing.
   *
   * The game had no ambience and no music at all. The `music` bus existed, sat at gain 0.5, and
   * had nothing connected to it — so the Settings screen's music slider controlled silence — while
   * every level declared zones carrying an `ambience` kind that no client code ever read.
   *
   * Each bed is filtered noise with a slow wandering filter, which is what a room *sounds* like:
   * the cave is a narrow low band with a long tail, the jungle a wide airy one, the canyon a
   * mid-band with more movement in it. Synthesised rather than streamed for the same reason
   * everything else here is — no downloads, nothing to decode on a phone, and no licence to
   * record in `assets/packs.json`.
   *
   * Passing the same kind twice does nothing, so this is safe to call every frame.
   */
  setAmbience(kind: AmbienceKind | null): void {
    if (kind === this.ambienceKind) return;
    const ctx = this.ctx;
    const bus = this.buses?.music;
    if (!ctx || !bus) {
      // Remembered anyway: audio starts on a user gesture, and the zone the player spawned in is
      // decided before that. Without this the first bed is the one they walk into, not the one
      // they start in.
      this.ambienceKind = kind;
      return;
    }

    this.ambienceKind = kind;
    this.stopAmbience(ctx);
    if (!kind) return;

    // A recording of the place, when there is one. If it is still downloading, the synthesised bed
    // plays meanwhile and is crossfaded out when the file arrives — a zone is never silent while
    // it waits.
    const loop = loopFor(this.levelId, kind);
    const name = loop ? LOOP_FILES[loop] : null;
    const recorded = name ? this.bank?.get(name) : null;
    if (recorded) {
      const source = ctx.createBufferSource();
      source.buffer = recorded.buffer;
      source.loop = true;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(recorded.gain * RECORDED_BED_LEVEL, ctx.currentTime + 1.4);
      source.connect(gain).connect(bus);
      // Start somewhere in the loop rather than at zero, so re-entering a zone is not a replay.
      source.start(0, Math.random() * recorded.buffer.duration);
      this.ambience = { source, lfo: null, gain, recorded: true };
      return;
    }
    if (name && this.bank) {
      void this.bank.load(name, true).then((sample) => {
        if (sample && this.ambienceKind === kind && this.ambience && !this.ambience.recorded) {
          this.ambienceKind = null;
          this.setAmbience(kind);
        }
      });
    }

    const bed = AMBIENCE[kind];
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = bed.centre;
    filter.Q.value = bed.q;

    // A slow wander across the band, so the bed never settles into an audible loop point. The
    // noise buffer is one second long and would otherwise tick once a second.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = bed.drift;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = bed.centre * 0.45;
    lfo.connect(lfoGain).connect(filter.frequency);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(bed.gain, ctx.currentTime + 1.4);

    source.connect(filter).connect(gain).connect(bus);
    source.start();
    lfo.start();
    this.ambience = { source, lfo, gain, recorded: false };
  }

  get currentAmbience(): AmbienceKind | null {
    return this.ambienceKind;
  }

  /**
   * What the music should be doing: reading a menu, playing a round, or being chased.
   *
   * Remembered when there is no context yet, for the same reason `setAmbience` remembers a zone —
   * the player is looking at the menu long before they have clicked anything, and audio cannot
   * start until they do.
   */
  setMood(mood: Mood): void {
    this.pendingMood = mood;
    this.music?.setMood(mood);
  }

  /** How near whoever is after the player is, 0 to 1 (`tensionAt`): heard as a pulse under the chase. */
  setTension(tension: number): void {
    this.music?.setTension(tension);
  }

  get currentMood(): Mood {
    return this.music?.currentMood ?? this.pendingMood;
  }

  /** Fade the running bed out and let it stop itself, so a zone change never clicks. */
  private stopAmbience(ctx: AudioContext): void {
    const running = this.ambience;
    this.ambience = null;
    if (!running) return;

    const end = ctx.currentTime + 1.2;
    running.gain.gain.cancelScheduledValues(ctx.currentTime);
    running.gain.gain.setValueAtTime(Math.max(0.0001, running.gain.gain.value), ctx.currentTime);
    running.gain.gain.exponentialRampToValueAtTime(0.0001, end);
    running.source.stop(end + 0.05);
    running.lfo?.stop(end + 0.05);
  }

  /** Rate-limit identical sounds so a crowded room cannot produce a wall of noise. */
  private throttle(key: string, minGapMs: number): boolean {
    const now = performance.now();
    const last = this.lastPlayAt.get(key) ?? -Infinity;
    if (now - last < minGapMs) return false;
    this.lastPlayAt.set(key, now);
    return true;
  }

  private hop(at: { x: number; y: number; z: number }, charge: number, material?: SurfaceMaterial): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || this.muted || !this.throttle('hop', 40)) return;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const base = 220 + charge * 120 + materialPitch(material);
    osc.frequency.setValueAtTime(base, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(base * 2.1, ctx.currentTime + 0.14);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18 + charge * 0.12, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);

    const panner = this.panner(at);
    osc.connect(gain);
    if (panner) {
      gain.connect(panner);
      panner.connect(bus);
    } else {
      gain.connect(bus);
    }
    osc.start();
    osc.stop(ctx.currentTime + 0.24);
  }

  /**
   * A landing: the recording for the surface, scaled by how hard it was.
   *
   * Heavier landings are louder and pitched down — a big drop sounds bigger, not just louder — and
   * every play draws a variant and a few percent of pitch, so a bounding kangaroo is not one file
   * on repeat. Water keeps the synthesised impact (see `landingFamily`).
   */
  private land(at: { x: number; y: number; z: number }, speed: number, material?: SurfaceMaterial): void {
    const strength = Math.min(1, speed / 20);
    const family = landingFamily(material, speed);
    const rate = (1.06 - strength * 0.14);
    if (family && this.playSample(family, at, 0.3 + strength * 0.7, rate)) return;
    this.impact(at, 0.25 + strength * 0.75, 60 + materialPitch(material));
  }

  /**
   * A bounding animal's feet landing — the thump of a kangaroo's run, once a hop.
   *
   * The same recordings as a landing, much quieter and a little brighter: at 2.4–2.9 hops a second
   * from every bounding player in earshot, a landing's level would be a drum roll, and the run had
   * no sound at all before this.
   */
  footfall(at: { x: number; y: number; z: number }, material?: SurfaceMaterial): void {
    if (material === 'water') {
      this.splash(at, 1.5);
      return;
    }
    const family = landingFamily(material, 0);
    if (family && this.playSample(family, at, FOOTFALL_LEVEL, 1.12)) return;
    this.impact(at, FOOTFALL_LEVEL, 80 + materialPitch(material));
  }

  /**
   * A palm knocking on a surface: the landing recordings for that ground, short, bright and quiet,
   * louder with the speed of the knock. Heard from every player in earshot, which is the point:
   * in a game of tag you can hear somebody climbing towards you before you see them.
   */
  private handTap(at: { x: number; y: number; z: number }, speed: number, material?: SurfaceMaterial): void {
    const level = handTapLevel(speed);
    const family = landingFamily(material, 0);
    if (family && this.playSample(family, at, 0.12 + level * 0.3, 1.45)) return;
    this.impact(at, 0.1 + level * 0.3, 140 + materialPitch(material));
  }

  /** How far under water the listener's eyes are, 0 to 1: only voices stay clear, because they are play. */
  /**
   * Rain or wind over the zone's own bed. Under a roof it is the same rain further off: quieter, and
   * without its top, which is what a roof takes out of it.
   */
  setWeather(moment: SkyMoment, covered: boolean, shower: { kind: 'rain' | 'snow'; amount: number } | null = null): void {
    const kind = moment === 'rain' || moment === 'snow' ? moment : (shower?.kind ?? null);
    // By tenths: it is told every frame, and a ramp is only begun when there is something to change.
    const amount = Math.ceil((moment === kind ? 1 : (shower?.amount ?? 0)) * 10) / 10;
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || !this.noiseBuffer) return;
    if (this.weather && this.weather.kind !== kind) {
      const old = this.weather;
      this.weather = null;
      old.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
      for (const s of old.sources) s.stop(ctx.currentTime + 3);
    }
    if (!kind) return;
    if (!this.weather) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const roof = ctx.createBiquadFilter();
      roof.type = 'lowpass';
      roof.frequency.value = 9000;
      roof.connect(gain).connect(bus);
      // Layers at paces that never line up, or a one-second noise ticks.
      const layers = kind === 'rain' ? [[0.83, 1100, 0.5, 0.75], [1.19, 3600, 0.7, 0.6], [0.31, 420, 0.8, 0.5]] : [[0.23, 330, 1.1, 0.9], [0.37, 620, 1.6, 0.45]];
      const sources: AudioScheduledSourceNode[] = [];
      for (const [rate, centre, q, level] of layers as [number, number, number, number][]) {
        const source = ctx.createBufferSource();
        source.buffer = this.noiseBuffer;
        source.loop = true;
        source.playbackRate.value = rate;
        const band = ctx.createBiquadFilter();
        band.type = 'bandpass';
        band.frequency.value = centre;
        band.Q.value = q;
        const amount = ctx.createGain();
        amount.gain.value = level;
        source.connect(band).connect(amount).connect(roof);
        source.start();
        sources.push(source);
        if (kind === 'snow') {
          // Gusts.
          const gust = ctx.createOscillator();
          gust.frequency.value = 0.07 + rate * 0.13;
          const depth = ctx.createGain();
          depth.gain.value = level * 0.6;
          gust.connect(depth).connect(amount.gain);
          gust.start();
          sources.push(gust);
        }
      }
      this.weather = { kind, gain, roof, sources, covered: null, amount: 0 };
      this.thunderAt = ctx.currentTime + 6 + Math.random() * 14;
    }
    if (kind === 'rain' && ctx.currentTime > this.thunderAt) {
      this.thunderAt = ctx.currentTime + 24 + Math.random() * 40;
      this.thunder(ctx, bus);
    }
    if (this.weather.covered === covered && this.weather.amount === amount) return;
    this.weather.covered = covered;
    this.weather.amount = amount;
    this.weather.gain.gain.setTargetAtTime((kind === 'rain' ? 0.16 : 0.1) * (covered ? 0.45 : 1) * amount, ctx.currentTime, 0.5);
    this.weather.roof.frequency.setTargetAtTime(covered ? 700 : 9000, ctx.currentTime, 0.4);
  }

  /** Thunder a long way off: a low roll that comes in two or three pushes and takes its time to go. */
  private thunder(ctx: AudioContext, bus: AudioNode): void {
    if (!this.noiseBuffer || this.muted) return;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    source.playbackRate.value = 0.17;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.setValueAtTime(170, now);
    low.frequency.exponentialRampToValueAtTime(55, now + 5.5);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    let t = now;
    for (const [after, level] of [[0.35, 0.3], [0.9, 0.13], [0.5, 0.24], [1.1, 0.09]] as const) {
      t += after * (0.7 + Math.random() * 0.6);
      gain.gain.linearRampToValueAtTime(level, t);
    }
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 3.5);
    source.connect(low).connect(gain).connect(bus);
    source.start();
    source.stop(t + 3.6);
  }

  /**
   * The people round a cage, 0 for none: a murmur made of many voices at once, which is what is left of
   * speech when there are too many to follow. `cheer` is the same people on their feet.
   */
  setCrowd(level: number): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || !this.noiseBuffer || (level === 0 && !this.crowd)) return;
    if (!this.crowd) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const roar = ctx.createGain();
      roar.gain.value = 0;
      gain.connect(bus);
      roar.connect(bus);
      // The three places a throat makes loud, each swelling by itself, at paces that never line up.
      for (const [rate, centre, q, share, pace] of [[0.71, 520, 1.6, 0.8, 0.31], [0.93, 1050, 2.2, 0.55, 0.47], [1.13, 2400, 2.6, 0.22, 0.83], [0.57, 300, 1.2, 0.5, 0.19]] as const) {
        const source = ctx.createBufferSource();
        source.buffer = this.noiseBuffer;
        source.loop = true;
        source.playbackRate.value = rate;
        const band = ctx.createBiquadFilter();
        band.type = 'bandpass';
        band.frequency.value = centre;
        band.Q.value = q;
        const swell = ctx.createGain();
        swell.gain.value = share;
        const wave = ctx.createOscillator();
        wave.frequency.value = pace;
        const depth = ctx.createGain();
        depth.gain.value = share * 0.4;
        wave.connect(depth).connect(swell.gain);
        source.connect(band).connect(swell);
        swell.connect(gain);
        swell.connect(roar);
        source.start();
        wave.start();
      }
      this.crowd = { gain, roar, level: -1 };
    }
    if (this.crowd.level === level) return;
    this.crowd.level = level;
    this.crowd.gain.gain.setTargetAtTime(level * 0.05, ctx.currentTime, 0.8);
  }

  /** The crowd on its feet: up in a third of a second, and `seconds` coming down again. */
  private cheer(size: number, seconds: number): void {
    const ctx = this.ctx;
    // Only where there is a crowd: two in a ring on open ground have nobody watching.
    if (!ctx || !this.crowd || this.crowd.level <= 0) return;
    const { gain } = this.crowd.roar;
    const now = ctx.currentTime;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(0.34 * size, now, 0.12);
    gain.setTargetAtTime(0, now + 0.5 + seconds * 0.3, seconds * 0.35);
  }

  /** The wind as it is on the map this moment, 0..1: heard in its gusts, and hardly at all under a roof. */
  setWind(gust: number, covered: boolean): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || !this.noiseBuffer) return;
    if (!this.wind) {
      const source = ctx.createBufferSource();
      source.buffer = this.noiseBuffer;
      source.loop = true;
      source.playbackRate.value = 0.29;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 300;
      band.Q.value = 0.8;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(band).connect(gain).connect(bus);
      source.start();
      this.wind = { gain, band, at: 0 };
    }
    // Five times a second is as finely as a gust is heard.
    if (ctx.currentTime < this.wind.at) return;
    this.wind.at = ctx.currentTime + 0.2;
    this.wind.gain.gain.setTargetAtTime(0.11 * gust * gust * (covered ? 0.3 : 1), ctx.currentTime, 0.35);
    this.wind.band.frequency.setTargetAtTime(240 + 420 * gust, ctx.currentTime, 0.35);
  }

  setUnderwater(amount: number): void {
    const a = amount > 0.5 ? 1 : 0;
    if (a === this.under || !this.ctx || !this.muffle) return;
    this.under = a;
    // Quick going under, a little slower coming up: ears drain.
    this.muffle.frequency.setTargetAtTime(a ? MUFFLE_UNDER : MUFFLE_OPEN, this.ctx.currentTime, a ? 0.03 : 0.09);
  }

  /**
   * A body going into water, in the order it happens: the slap of the surface, the rush of what was
   * thrown, the deep note of the hole closing over trapped air (which rises as the bubble shrinks),
   * and drops falling back for a second after.
   */
  splash(at: { x: number; y: number; z: number }, speed: number): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || !this.noiseBuffer || this.muted || !this.throttle('splash', 60)) return;
    const plan = splashPlan(speed);
    const now = ctx.currentTime;
    const panner = this.panner(at);
    if (panner) panner.connect(bus);
    const out: AudioNode = panner ?? bus;
    const envelope = (start: number, attack: number, peak: number, decay: number): GainNode => {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + attack + decay);
      gain.connect(out);
      return gain;
    };
    for (const layer of plan.noise) {
      const source = ctx.createBufferSource();
      source.buffer = this.noiseBuffer;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = layer.q;
      filter.frequency.setValueAtTime(layer.from, now + layer.at);
      filter.frequency.exponentialRampToValueAtTime(layer.to, now + layer.at + layer.decay);
      source.connect(filter);
      filter.connect(envelope(now + layer.at, layer.attack, layer.gain, layer.decay));
      source.start(now + layer.at, Math.random() * 0.5);
      source.stop(now + layer.at + layer.attack + layer.decay + 0.05);
    }
    for (const tone of plan.tones) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(tone.from, now + tone.at);
      osc.frequency.exponentialRampToValueAtTime(tone.to, now + tone.at + tone.decay);
      osc.connect(envelope(now + tone.at, 0.006, tone.gain, tone.decay));
      osc.start(now + tone.at);
      osc.stop(now + tone.at + tone.decay + 0.05);
    }
  }

  /** Play one variant of a recorded family at a position. False if nothing is loaded yet. */
  private playSample(family: SampleFamily, at: { x: number; y: number; z: number }, level: number, rate: number): boolean {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || !this.bank || this.muted) return false;
    const names = SAMPLE_FILES[family];
    const sample = this.bank.get(names[Math.floor(Math.random() * names.length)] as string) ?? this.bank.get(names[0] as string);
    if (!sample) return false;
    if (!this.throttle(`sample-${family}`, 35)) return true;

    const source = ctx.createBufferSource();
    source.buffer = sample.buffer;
    source.playbackRate.value = rate * (0.95 + Math.random() * 0.1);
    const gain = ctx.createGain();
    gain.gain.value = sample.gain * level * (0.9 + Math.random() * 0.2) * RECORDED_SFX_LEVEL;
    const panner = this.panner(at);
    source.connect(gain);
    if (panner) {
      gain.connect(panner);
      panner.connect(bus);
    } else {
      gain.connect(bus);
    }
    source.start(0, sample.offset);
    return true;
  }

  private impact(at: { x: number; y: number; z: number }, strength: number, frequency: number): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || !this.noiseBuffer || this.muted || !this.throttle(`impact${Math.round(frequency)}`, 30)) return;

    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(frequency * 12, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, frequency * 2), ctx.currentTime + 0.16);
    filter.Q.value = 1.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.05 + strength * 0.35, ctx.currentTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18 + strength * 0.12);

    const panner = this.panner(at);
    source.connect(filter);
    filter.connect(gain);
    if (panner) {
      gain.connect(panner);
      panner.connect(bus);
    } else {
      gain.connect(bus);
    }
    source.start();
    source.stop(ctx.currentTime + 0.35);
  }

  private click(at: { x: number; y: number; z: number }, frequency: number, duration = 0.08): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || this.muted || !this.throttle(`click${frequency}`, 25)) return;

    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = frequency;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);

    const panner = this.panner(at);
    osc.connect(gain);
    if (panner) {
      gain.connect(panner);
      panner.connect(bus);
    } else {
      gain.connect(bus);
    }
    osc.start();
    osc.stop(ctx.currentTime + duration + 0.02);
  }

  private whoosh(at: { x: number; y: number; z: number }, strength: number): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || !this.noiseBuffer || this.muted) return;

    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(400, ctx.currentTime);
    filter.frequency.linearRampToValueAtTime(1800, ctx.currentTime + 0.25);
    filter.Q.value = 2.5;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.1 * strength, ctx.currentTime + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.32);

    const panner = this.panner(at);
    source.connect(filter);
    filter.connect(gain);
    if (panner) {
      gain.connect(panner);
      panner.connect(bus);
    } else {
      gain.connect(bus);
    }
    source.start();
    source.stop(ctx.currentTime + 0.34);
  }

  private chime(at: { x: number; y: number; z: number }, frequency: number, notes = 1): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || this.muted) return;
    for (let i = 0; i < notes; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = frequency * (1 + i * 0.26);
      const start = ctx.currentTime + i * 0.09;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
      const panner = this.panner(at);
      osc.connect(gain);
      if (panner) {
        gain.connect(panner);
        panner.connect(bus);
      } else {
        gain.connect(bus);
      }
      osc.start(start);
      osc.stop(start + 0.3);
    }
  }

  /** Being tagged is the loudest moment in the game — it must be unmistakable. */
  /** Whose ears these are: a catch sounds one way to who made it, another to who was caught, and is news to the rest. */
  listenerId = '';

  private tag(at: { x: number; y: number; z: number }, whose: 'mine' | 'caught' | 'seen'): void {
    if (!this.playSample('tag', at, 1, whose === 'caught' ? 0.82 : whose === 'mine' ? 0.98 : 1.05)) this.impact(at, 1, 200);
    if (whose === 'seen') this.chime(at, 520, 3);
    else this.playParts(TAG_SOUNDS[whose]);
  }

  /** A hand closing on something in the map (`HOLD_SOUNDS`), `level` 0..1. */
  hold(at: { x: number; y: number; z: number }, kind: HoldKind, level: number): void {
    if (this.throttle(`hold-${kind}`, 60)) this.playParts(HOLD_SOUNDS[kind], at, 0.4 + 0.6 * level);
  }

  /** The founder's hammer: steel ringing where it hits, and thunder when it means it. */
  hammer(bolt: boolean): void {
    this.playParts(
      bolt
        ? [
            { kind: 'noise', at: 0, attack: 0.001, decay: 0.12, level: 1, from: 5200, to: 900, q: 0.5 },
            { kind: 'noise', at: 0.04, attack: 0.02, decay: 1.9, level: 0.9, from: 240, to: 50, q: 0.6 },
            { kind: 'noise', at: 0.35, attack: 0.15, decay: 2.2, level: 0.5, from: 130, to: 40, q: 0.7 },
            { kind: 'sine', at: 0, attack: 0.003, decay: 0.7, level: 0.7, from: 82, to: 28 },
          ]
        : [
            { kind: 'noise', at: 0, attack: 0.001, decay: 0.05, level: 0.8, from: 3200, to: 1500, q: 0.8 },
            { kind: 'triangle', at: 0, attack: 0.001, decay: 0.75, level: 0.28, from: 622, to: 616 },
            { kind: 'sine', at: 0, attack: 0.001, decay: 0.5, level: 0.2, from: 1571, to: 1560 },
            { kind: 'sine', at: 0, attack: 0.002, decay: 0.3, level: 0.7, from: 120, to: 48 },
          ],
    );
  }

  /** A finger snap: the crack of a fingertip on the palm, and the little hollow under it. */
  snap(): void {
    this.playParts([
      { kind: 'noise', at: 0, attack: 0.001, decay: 0.035, level: 0.5, from: 2600, to: 1900, q: 1.4 },
      { kind: 'noise', at: 0.002, attack: 0.001, decay: 0.09, level: 0.14, from: 1100, to: 700, q: 3 },
    ]);
  }

  /** A sign on a headset's panel being pressed: a knuckle on sheet metal. */
  press(): void {
    this.playParts([
      { kind: 'noise', at: 0, attack: 0.001, decay: 0.03, level: 0.3, from: 2200, to: 1200, q: 1.2 },
      { kind: 'triangle', at: 0, attack: 0.001, decay: 0.09, level: 0.16, from: 540, to: 500 },
    ]);
  }

  /**
   * A crate being opened: the lantern, knocks from inside, the hasp and the lid, and a chord for what it was.
   * In the player's own head rather than in the world, which on a flat screen it is not in.
   */
  crate(beat: CrateBeat, rarity: CrateRarity, coins: boolean): void {
    const recorded = crateRecordings(beat, coins);
    if (recorded.length === 0 || recorded.some((r) => !this.bank?.get(SAMPLE_FILES[r.family][0]!))) this.playParts(crateSound(beat, rarity));
    else for (const r of recorded) this.playHere(r);
  }

  /** A recording in the player's own ears, `at` seconds from now. */
  private playHere({ family, at, level, rate }: CrateRecording): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    const names = SAMPLE_FILES[family];
    const sample = this.bank?.get(names[Math.floor(Math.random() * names.length)]!) ?? this.bank?.get(names[0]!);
    if (!ctx || !bus || !sample || this.muted) return;
    const source = ctx.createBufferSource();
    source.buffer = sample.buffer;
    source.playbackRate.value = rate * (0.96 + Math.random() * 0.08);
    const gain = ctx.createGain();
    gain.gain.value = sample.gain * level * RECORDED_SFX_LEVEL;
    source.connect(gain).connect(bus);
    source.start(ctx.currentTime + at, sample.offset);
  }

  private playParts(parts: readonly ReturnType<typeof crateSound>[number][], from?: { x: number; y: number; z: number }, level = 1): void {
    const ctx = this.ctx;
    const bus = this.buses?.sfx;
    if (!ctx || !bus || !this.noiseBuffer || this.muted) return;
    const now = ctx.currentTime;
    const panner = from ? this.panner(from) : null;
    panner?.connect(bus);
    for (const part of parts) {
      const gain = ctx.createGain();
      const start = now + part.at;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(part.level * level, start + part.attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + part.attack + part.decay);
      gain.connect(panner ?? bus);
      const end = start + part.attack + part.decay + 0.05;
      if (part.kind === 'noise') {
        const source = ctx.createBufferSource();
        source.buffer = this.noiseBuffer;
        source.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = part.q ?? 1;
        filter.frequency.setValueAtTime(part.from, start);
        filter.frequency.exponentialRampToValueAtTime(part.to, start + part.attack + part.decay);
        source.connect(filter).connect(gain);
        source.start(start);
        source.stop(end);
      } else {
        const osc = ctx.createOscillator();
        osc.type = part.kind;
        osc.frequency.setValueAtTime(part.from, start);
        osc.frequency.exponentialRampToValueAtTime(part.to, start + part.attack + part.decay);
        osc.connect(gain);
        osc.start(start);
        osc.stop(end);
      }
    }
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
    this.buses = null;
  }
}

/** Two steps up for a catch, and the floor going from under whoever was caught. */
const TAG_SOUNDS = {
  mine: [
    { kind: 'noise', at: 0, attack: 0.001, decay: 0.07, level: 0.5, from: 2400, to: 900, q: 0.8 },
    { kind: 'triangle', at: 0.02, attack: 0.004, decay: 0.16, level: 0.28, from: 523, to: 520 },
    { kind: 'triangle', at: 0.12, attack: 0.004, decay: 0.34, level: 0.32, from: 784, to: 780 },
  ],
  caught: [
    { kind: 'sine', at: 0, attack: 0.002, decay: 0.42, level: 0.75, from: 150, to: 42 },
    { kind: 'noise', at: 0, attack: 0.001, decay: 0.12, level: 0.5, from: 1200, to: 320, q: 0.7 },
    { kind: 'triangle', at: 0.05, attack: 0.006, decay: 0.2, level: 0.26, from: 392, to: 388 },
    { kind: 'triangle', at: 0.2, attack: 0.006, decay: 0.42, level: 0.3, from: 262, to: 240 },
  ],
} as const;

const MUFFLE_OPEN = 20_000;
const MUFFLE_UNDER = 520;

export interface SplashPlan {
  noise: { at: number; attack: number; decay: number; from: number; to: number; q: number; gain: number }[];
  tones: { at: number; decay: number; from: number; to: number; gain: number }[];
}

/** The parts of a splash at `speed` m/s. Pure, so its order and its size can be tested. */
export function splashPlan(speed: number, random: () => number = Math.random): SplashPlan {
  const e = Math.min(1.5, Math.max(0.1, speed / 12));
  const noise: SplashPlan['noise'] = [
    { at: 0, attack: 0.004, decay: 0.1 + 0.08 * e, from: 2600, to: 900, q: 0.6, gain: 0.1 + 0.42 * e },
    { at: 0.03, attack: 0.05, decay: 0.3 + 0.55 * e, from: 1500, to: 380, q: 0.5, gain: 0.06 + 0.3 * e },
  ];
  const tones: SplashPlan['tones'] = [];
  if (e > 0.3) {
    // A bigger cavity is a lower note.
    tones.push({ at: 0.09 + 0.07 * e, decay: 0.16 + 0.12 * e, from: 190 / (0.7 + e), to: 420 / (0.7 + e), gain: 0.32 * e });
    noise.push({ at: 0.32 + 0.3 * e, attack: 0.08, decay: 0.5 + 0.4 * e, from: 3400, to: 2100, q: 0.7, gain: 0.07 * e });
  }
  const drops = Math.round(2 + 7 * e);
  for (let i = 0; i < drops; i++) {
    const pitch = 700 + random() * 1500;
    tones.push({ at: 0.22 + random() * (0.35 + 0.6 * e), decay: 0.03 + random() * 0.03, from: pitch, to: pitch * 1.7, gain: 0.02 + 0.03 * random() });
  }
  return { noise, tones };
}

/** A bound's footfall against an ordinary landing's 0.3–1: present under the music, never a drum roll. */
export const FOOTFALL_LEVEL = 0.16;

export function materialPitch(material?: SurfaceMaterial): number {
  switch (material) {
    case 'rock':
    case 'stone':
      return 40;
    case 'wood':
      return 10;
    case 'foliage':
      return -20;
    case 'water':
      return -35;
    case 'sand':
      return -15;
    case 'metal':
      return 90;
    // Ice rings higher and harder than rock; snow swallows the impact almost entirely.
    case 'ice':
      return 70;
    case 'snow':
      return -45;
    // Outback's own materials (see the `SurfaceMaterial` doc comment: created specifically so the
    // map could not borrow `sand` and `rock` and end up "a pale yellow beach between concrete-grey
    // walls"). Falling through to the 0 default here would undo exactly that on landing: the whole
    // Outback map — every hop, every landing — would sound identical to plain jungle dirt, the one
    // thing the renderer side was built to avoid.
    case 'redRock':
      return 30; // sandstone: still a hard surface, warmer and less ringing than bare rock.
    case 'redEarth':
      return -10; // baked clay: firmer underfoot than loose sand, softer than dirt's default.
    default:
      return 0;
  }
}

/**
 * How hard a hand tap is, 0..1, from its speed into the surface (m/s). A brush at the threshold is a
 * whisper; a slap at 6 m/s — a fast arm stroke — is full. Shared by the sound and the haptic pulse so
 * the two always agree on how hard the knock was.
 */
export function handTapLevel(speed: number): number {
  return Math.max(0, Math.min(1, (speed - 0.7) / 5.3));
}
