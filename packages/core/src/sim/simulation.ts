import { Movers, ownMovers } from '../world/movers.js';
import { Rand, hashString } from '../math/rand.js';
import { v3distance, vec3 } from '../math/vec3.js';
import { capsuleFits } from '../physics/character.js';
import { PhysicsWorld } from '../physics/world.js';
import type { InputIntent } from '../input/intent.js';
import { Buttons, createIntent, copyIntent, hasButton, sanitizeIntent } from '../input/intent.js';
import { emoteSeconds, isEmoteId, nextEmote } from '../content/emotes.js';
import { GadgetRuntime } from '../gadgets/runtime.js';
import { BodySystem } from '../bodies/index.js';
import type { GadgetContext } from '../gadgets/runtime.js';
import { applyLoadout } from '../gadgets/loadout.js';
import { cycleSelection, resetForRound } from '../gadgets/state.js';
import type { GadgetSlot } from '../gadgets/types.js';
import type { GameMode, ModeContext, MatchResult } from '../modes/types.js';
import { createMode } from '../modes/registry.js';
import { createCustomMode } from '../modes/custom.js';
import type { ModeConfig } from '../modes/custom.js';
import type { CombatConfig } from '../player/combat.js';
import { DEFAULT_COMBAT, resolvePunches } from '../player/combat.js';
import type { MovementConfig } from '../player/config.js';
import { DEFAULT_MOVEMENT } from '../player/config.js';
import type { LocomotionContext } from '../player/locomotion.js';
import { stepPlayer } from '../player/locomotion.js';
import { onVine } from '../player/vine.js';
import type { PlayerState, PlayerRole } from '../player/state.js';
import { createPlayerState, isGrabbing, respawnPlayer } from '../player/state.js';
import type { LevelDef, SpawnPoint } from '../world/level.js';
import { findSpawns } from '../world/level.js';
import { SimEventQueue } from './events.js';
import type { Snapshot } from './snapshot.js';
import { snapshotEntity, snapshotPlayer } from './snapshot.js';

export const TICK_RATE = 60;
export const TICK_DT = 1 / TICK_RATE;

export interface SimulationOptions {
  level: LevelDef;
  modeId: string;
  seed?: number;
  combat?: CombatConfig;
  /** How bodies move, in a room with a gravity or a speed of its own (`movementFor`). */
  movement?: MovementConfig;
  /**
   * A player-authored variant to run instead of the registered mode.
   *
   * Already sanitised by the time it reaches here — `sanitiseModeConfig` is the trust boundary
   * and it lives on the server. The simulation builds the shipped mode class with the config's
   * numbers in its def, so every code path below this line is the audited one.
   */
  modeConfig?: ModeConfig;
}

export interface AddPlayerOptions {
  id: string;
  name?: string;
  animalId?: string;
  config?: MovementConfig;
  role?: PlayerRole;
  /**
   * Gadgets this player brings, already validated against what they own. The simulation does
   * not check ownership — by the time a loadout reaches here the server has decided it, and
   * accepting an unvalidated one would be the hole the whole gadget economy leaks through.
   */
  loadout?: Partial<Record<GadgetSlot, string | null>>;
  /**
   * The animation id of this player's equipped emote cosmetic, already checked against what they
   * own. Threaded in the same way and for the same reason as `loadout`: the simulation does not
   * know about cosmetics and must not start, but it does need to know which animation a press
   * plays, and a client that could name its own would be a client that grants itself items.
   */
  equippedEmote?: number;
}

/**
 * The authoritative simulation.
 *
 * Deterministic: `step()` is a pure function of (state, intents). The server runs it as the
 * source of truth; the client runs *the same class* for prediction. Nothing in here touches
 * a renderer, a socket or the DOM.
 */
/** How close a player's body has to come to a golden boomerang to pick it up, in metres. */
export const SECRET_REACH = 1.6;

export class Simulation {
  /** How a body moves here, unless it was given a way of its own. */
  readonly movement: MovementConfig;
  readonly level: LevelDef;
  readonly world: PhysicsWorld;
  /** Loose balls a player can kick, catch and throw — simulated here so every client agrees. */
  readonly bodies: BodySystem;
  readonly players = new Map<string, PlayerState>();
  readonly events = new SimEventQueue();
  readonly rand: Rand;
  readonly mode: GameMode;
  readonly gadgets = new GadgetRuntime();
  /** Rafts, hoists and bridges: `LevelDef.movers`. */
  readonly movers: Movers;

  tick = 0;

  private intents = new Map<string, InputIntent>();
  /** Inputs to move a player by on the next step, one after another (`queueIntents`). */
  private queued = new Map<string, readonly InputIntent[]>();
  private locomotion: LocomotionContext;
  private modeCtx: ModeContext;
  private gadgetCtx: GadgetContext;
  private combatConfig: CombatConfig;
  private spawnCursor = 0;
  /** Previous button mask per player, so gadget use fires on the press rather than every tick. */
  private prevButtons = new Map<string, number>();
  /**
   * How far each player moved this round and how far they climbed, measured by the simulation.
   *
   * `climbMetres` and `distanceMetres` are profile stats with an achievement on one of them, and
   * nothing had ever fed either: `addMetric` had no callers, so "Master Climber" could not be
   * earned by any amount of climbing. Measured here rather than reported by a client, so the
   * server's own simulation is the only account of what anybody did.
   */
  private travel = new Map<string, { distance: number; climb: number }>();
  /** Golden boomerangs each player has reached this round, by id. The profile keeps them for good. */
  private found = new Map<string, Set<string>>();

  constructor(options: SimulationOptions) {
    this.level = options.level;
    this.movement = options.movement ?? DEFAULT_MOVEMENT;
    const movers = options.level.movers;
    this.world = new PhysicsWorld(
      ownMovers(options.level.colliders, movers),
      undefined,
      new Map((movers ?? []).map((m) => [m.collider, vec3(Math.abs(m.amplitude.x), Math.abs(m.amplitude.y), Math.abs(m.amplitude.z))])),
    );
    this.movers = new Movers(this.world, movers);
    this.bodies = new BodySystem(options.level, this.world);
    this.rand = new Rand(options.seed ?? hashString(options.level.id));
    this.mode = options.modeConfig ? createCustomMode(options.modeConfig) : createMode(options.modeId);
    this.combatConfig = options.combat ?? DEFAULT_COMBAT;

    this.locomotion = {
      world: this.world,
      events: this.events,
      tick: 0,
      killPlaneY: options.level.killPlaneY,
      ...(options.level.pools ? { pools: options.level.pools } : {}),
      ...(options.level.vines ? { vines: options.level.vines } : {}),
    };

    this.gadgetCtx = {
      players: this.players,
      world: this.world,
      events: this.events,
      tick: 0,
      dt: TICK_DT,
      // Read through the mode rather than captured, because `this.mode` is rebuilt on a mode
      // change and a captured function would keep enforcing the old mode's rules.
      canDamage: (attacker, victim) => this.mode.canDamage?.(attacker, victim) ?? true,
    };

    this.modeCtx = {
      players: this.players,
      gadgets: this.gadgets,
      gadgetCtx: this.gadgetCtx,
      bodies: this.bodies,
      level: this.level,
      world: this.world,
      events: this.events,
      rand: this.rand,
      tick: 0,
      dt: TICK_DT,
      respawn: (player, tag) => this.respawn(player, tag),
    };

    this.mode.start(this.modeCtx);
  }

  addPlayer(options: AddPlayerOptions): PlayerState {
    const player = createPlayerState({
      id: options.id,
      name: options.name ?? 'Roo',
      animalId: options.animalId ?? 'kangaroo',
      config: options.config ?? this.movement,
      role: options.role ?? 'idle',
    });
    if (options.loadout) applyLoadout(player.gadgets, options.loadout);
    if (isEmoteId(options.equippedEmote ?? 0)) player.equippedEmote = options.equippedEmote as number;
    resetForRound(player.gadgets, this.mode.def.startingCash ?? 0);
    this.players.set(player.id, player);
    this.intents.set(player.id, createIntent());
    this.prevButtons.set(player.id, 0);
    this.respawn(player, 'runner');
    this.mode.playerJoined(this.modeCtx, player);
    return player;
  }

  removePlayer(id: string): void {
    this.bodies.release(id);
    this.players.delete(id);
    this.intents.delete(id);
    this.prevButtons.delete(id);
    this.mode.playerLeft(this.modeCtx, id);
  }

  /** Store the latest intent for a player. Server sanitises; the client trusts its own input. */
  setIntent(id: string, intent: InputIntent, sanitize = true): void {
    const stored = this.intents.get(id);
    if (!stored) return;
    copyIntent(stored, intent);
    if (sanitize) sanitizeIntent(stored);
    const player = this.players.get(id);
    if (player) player.lastIntentTick = this.tick;
  }

  /**
   * Move this player by exactly these inputs on the next step — none, one or a few — and not by the
   * latest one repeated. A client predicts one move for each input it sends, so a server that skipped
   * one, or used one twice because the next was late, ended up somewhere the client had not been.
   */
  queueIntents(id: string, intents: readonly InputIntent[]): void {
    this.queued.set(id, intents);
  }

  getIntent(id: string): InputIntent | undefined {
    return this.intents.get(id);
  }

  /** Advance exactly one tick. */
  step(): void {
    this.tick++;
    this.locomotion.tick = this.tick;
    this.modeCtx.tick = this.tick;
    this.gadgetCtx.tick = this.tick;
    this.reportPlacements();
    this.movers.advance(this.tick);

    for (const player of this.players.values()) {
      if (!player.active) continue;
      const intent = this.intents.get(player.id);
      if (!intent) continue;
      // Before the measuring: being carried is not travelling.
      this.movers.carry(player);
      const inputs = this.queued.get(player.id);
      if (!inputs) this.move(player, intent);
      else {
        for (const input of inputs) {
          this.setIntent(player.id, input);
          this.move(player, intent);
        }
      }
    }
    this.queued.clear();

    if (this.mode.def.combat) {
      const canHit = this.mode.canDamage?.bind(this.mode);
      for (const player of this.players.values()) {
        resolvePunches(player, this.players.values(), this.combatConfig, this.events, this.tick, canHit);
      }
    }

    // After every player has moved, so a kick uses this tick's velocity and a held ball sits in
    // this tick's hand rather than last tick's.
    this.bodies.step(this.players.values(), TICK_DT, this.tick, this.events, this.level.killPlaneY);

    // Gadgets step after the mode has had a chance to change roles this tick, so a player who
    // stopped being the hunter this tick no longer has a rifle when their projectiles resolve.
    this.mode.step(this.modeCtx);
    this.gadgets.step(this.gadgetCtx);
    // Last, so the facing reported is the one the mode left, whoever placed the player this tick.
    this.reportPlacements();
  }

  /** One player, by one input. */
  private move(player: PlayerState, intent: InputIntent): void {
    const beforeX = player.position.x;
    const beforeY = player.position.y;
    const beforeZ = player.position.z;
    stepPlayer(player, intent, this.locomotion, TICK_DT);
    if (player.alive) {
      this.measureTravel(player, beforeX, beforeY, beforeZ);
      this.findSecrets(player);
    }
    // After locomotion, so a gadget is aimed with the head pose it was fired from rather than
    // last tick's.
    this.handleGadgetButtons(player, intent);
    this.checkCheckpoints(player);
    if (!player.alive && player.position.y < this.level.killPlaneY) {
      this.respawn(player);
      this.events.emit('respawn', player.id, player.position, this.tick, 0, { data: 'fall' });
    }
  }

  /**
   * A `placed` event for every player put somewhere since the last report, with the facing they
   * were given. Also run at the top of `step`: a player placed between steps (`addPlayer`) would
   * otherwise be reported after their first intent had already turned them back.
   */
  private reportPlacements(): void {
    for (const player of this.players.values()) {
      if (!player.placed) continue;
      player.placed = false;
      this.events.emit('placed', player.id, player.position, this.tick, 0, { data: player.yaw });
    }
  }

  /**
   * Gadget buttons, resolved on the rising edge.
   *
   * Holding the fire button must not empty a magazine in one second: cooldowns already gate the
   * rate, but edge detection is what makes a single press mean a single shot on every platform,
   * including one whose input layer reports a held touch every frame.
   */
  private handleGadgetButtons(player: PlayerState, intent: InputIntent): void {
    const previous = this.prevButtons.get(player.id) ?? 0;
    const pressed = intent.buttons & ~previous;
    this.prevButtons.set(player.id, intent.buttons);
    if (hasButton(pressed, Buttons.CycleGadget)) cycleSelection(player.gadgets);
    if (hasButton(pressed, Buttons.UseGadget)) this.gadgets.use(player, this.gadgetCtx);
    if (hasButton(pressed, Buttons.Emote)) this.startEmote(player);
    /**
     * Lip sync. The speaker's own measured mic amplitude, already gated on their client.
     *
     * Routing it through the intent means every viewer sees the same mouth on the same tick,
     * which a per-listener WebRTC analyser could never promise.
     *
     * This used to re-gate on `Buttons.Talk` here, which was wrong in both directions once the
     * microphone grew a real gate. In open-mic mode nobody holds Talk, so every mouth in the room
     * stayed shut while people talked; and the check was never a safeguard anyway, because the
     * button and the level arrive in the same client-authored packet, so it only ever asked the
     * client to agree with itself. It is cosmetic either way — `voiceLevel` moves a jaw and
     * nothing else — and the one honest gate is the one on the client that also decides whether
     * any audio leaves the machine.
     */
    player.voiceLevel = intent.voice;
  }

  /**
   * Play an emote.
   *
   * The one line that was missing. Everything downstream of `emoteId` was already built — the
   * snapshot delta field, the timer countdown in `locomotion`, the clip baked into every model,
   * and three cosmetics whose entire content is an id in this range — and nothing anywhere ever
   * assigned it, so the button did nothing on all three platforms.
   *
   * Refused while one is already playing. Not for held buttons — `handleGadgetButtons` resolves
   * this on the rising edge, so holding the key is a single press — but for tapping: without the
   * guard a second press part-way through advances the cycle and cuts the first gesture off a few
   * frames in, so a player drumming the key emits a stutter of half-played poses to everyone
   * watching. Refused while frozen or staggered for the reason a frozen player cannot do anything
   * else: an emote that plays through a freeze is a way to look untouched while being untouchable.
   */
  private startEmote(player: PlayerState): void {
    if (player.emoteTimer > 0 || !player.alive) return;
    if (player.gadgets.frozen > 0 || player.staggerTimer > 0) return;
    const id = nextEmote(player.lastEmote, player.equippedEmote);
    player.emoteId = id;
    player.lastEmote = id;
    player.emoteTimer = emoteSeconds(id);
    this.events.emit('emote', player.id, player.position, this.tick, id);
  }

  /** Run N ticks — used by the server loop's catch-up and by tests. */
  stepMany(count: number): void {
    for (let i = 0; i < count; i++) this.step();
  }

  snapshot(): Snapshot {
    const players = [];
    for (const player of this.players.values()) {
      players.push(snapshotPlayer(player));
    }
    const entities = [...this.gadgets.entities.filter((e) => !e.spent).map(snapshotEntity), ...this.bodies.entities()];
    return { tick: this.tick, players, entities, mode: this.mode.state() };
  }

  results(): MatchResult {
    const result = this.mode.results(this.modeCtx);
    // Rounded to a decimetre: this is a stat on a profile, and a float with fifteen digits of
    // simulated jitter is noise in a save file.
    const round = (value: number): number => Math.round(value * 10) / 10;
    return {
      ...result,
      players: result.players.map((entry) => {
        const travel = this.travel.get(entry.playerId);
        const found = this.found.get(entry.playerId);
        return {
          ...entry,
          distanceMetres: round(travel?.distance ?? 0),
          climbMetres: round(travel?.climb ?? 0),
          ...(found && found.size > 0 ? { secrets: [...found] } : {}),
        };
      }),
    };
  }

  /**
   * One tick of a player's travel: only what `stepPlayer` moved them. Every teleport — a respawn
   * below, a kickoff or a mode's reset in `mode.step` — happens outside that window, which is what
   * keeps a respawn across the map from counting as a sprint; `travel.test.ts` pins it on the real
   * respawn path. Climbing is height gained while a hand or the climb state holds the body, so a
   * hop is not a climb.
   */
  private measureTravel(player: PlayerState, x: number, y: number, z: number): void {
    const step = Math.hypot(player.position.x - x, player.position.z - z);
    const rise = player.position.y - y;
    let entry = this.travel.get(player.id);
    if (!entry) {
      entry = { distance: 0, climb: 0 };
      this.travel.set(player.id, entry);
    }
    entry.distance += step;
    // Nor is a swing: every arc of a vine rises as far as it fell.
    if (rise > 0 && isGrabbing(player) && !onVine(player)) entry.climb += rise;
  }

  /**
   * A golden boomerang is found by being there: within `SECRET_REACH` of it after `stepPlayer`
   * moved you, never by a respawn or a kickoff putting you there (those happen outside this
   * window, as with travel). The server's own simulation is the only witness, so a client cannot
   * claim one.
   */
  private findSecrets(player: PlayerState): void {
    const secrets = this.level.secrets;
    if (!secrets || secrets.length === 0) return;
    for (const secret of secrets) {
      const dx = player.position.x - secret.position.x;
      const dy = player.position.y - secret.position.y;
      const dz = player.position.z - secret.position.z;
      if (dx * dx + dy * dy + dz * dz > SECRET_REACH * SECRET_REACH) continue;
      let found = this.found.get(player.id);
      if (!found) {
        found = new Set();
        this.found.set(player.id, found);
      }
      if (found.has(secret.id)) continue;
      found.add(secret.id);
      this.events.emit('secret', player.id, secret.position, this.tick, 1, { data: secret.id });
    }
  }

  finished(): boolean {
    return this.mode.finished();
  }

  /**
   * Route an in-round purchase to the mode. Returns false when there is no shop, no such player,
   * or the mode refused the buy.
   */
  purchase(playerId: string, gadgetId: string): boolean {
    const player = this.players.get(playerId);
    if (!player || !this.mode.purchase) return false;
    return this.mode.purchase(this.modeCtx, player, gadgetId);
  }

  /** What the active mode's shop sells, or an empty list when it has none. */
  shopStock(): { id: string; name: string; cost: number }[] {
    return this.mode.shopStock?.() ?? [];
  }

  /** End the current round early. Used by host controls, empty-room cleanup and tests. */
  endRound(reason = 'manual'): void {
    this.mode.endRound(this.modeCtx, reason);
  }

  /** Place a player at a free spawn point matching `tag`. */
  respawn(player: PlayerState, tag: SpawnPoint['tag'] = 'runner'): void {
    const spawns = findSpawns(this.level, tag);
    if (spawns.length === 0) {
      respawnPlayer(player, vec3(0, 2, 0), this.tick);
      return;
    }
    // Round-robin from a seeded offset, then pick the first spot that is free and not crowded.
    const start = (this.spawnCursor++ + this.rand.int(0, spawns.length)) % spawns.length;
    let chosen = spawns[start] as SpawnPoint;
    for (let i = 0; i < spawns.length; i++) {
      const candidate = spawns[(start + i) % spawns.length] as SpawnPoint;
      if (!capsuleFits(this.world, candidate.position, { radius: player.config.radius, height: player.config.standHeight })) {
        continue;
      }
      if (this.isCrowded(candidate, player.id)) continue;
      chosen = candidate;
      break;
    }
    respawnPlayer(player, chosen.position, this.tick);
    player.yaw = chosen.yaw;
    player.spawnPointIndex = spawns.indexOf(chosen);
  }

  private isCrowded(spawn: SpawnPoint, excludeId: string): boolean {
    for (const other of this.players.values()) {
      if (other.id === excludeId) continue;
      if (v3distance(other.position, spawn.position) < 2.2) return true;
    }
    return false;
  }

  private checkCheckpoints(player: PlayerState): void {
    if (!this.mode.checkpointReached) return;
    const checkpoints = this.level.checkpoints;
    for (let i = 0; i < checkpoints.length; i++) {
      const cp = checkpoints[i];
      if (!cp) continue;
      if (v3distance(player.position, cp.position) > cp.radius) continue;
      this.mode.checkpointReached(this.modeCtx, player, cp.index, cp.finish === true);
      break;
    }
  }
}
