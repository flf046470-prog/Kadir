import type { Body } from '../bodies/index.js';
import { vec3 } from '../math/vec3.js';
import type { Vec3 } from '../math/vec3.js';
import type { PlayerState } from '../player/state.js';
import { respawnPlayer } from '../player/state.js';
import { depthAt } from '../player/swim.js';
import type { CrossingDef, LevelDef, MoverDef } from '../world/level.js';
import { moverOffset } from '../world/movers.js';
import { RoundMode, activePlayers } from './base.js';
import { registerMode } from './registry.js';
import type { GameModeDef, ModeContext, ModeStateView, Objective } from './types.js';

export const CROC_CROSSING_DEF: GameModeDef = {
  id: 'croc-crossing',
  name: 'Croc Crossing',
  description: 'Hop the lily pads before they sink. Fall in and something with teeth has heard you: you get away once. Last roo dry wins.',
  minPlayers: 2,
  maxPlayers: 16,
  roundSeconds: 200,
  countdownSeconds: 6,
  icon: 'croc',
  combat: false,
  tagging: false,
  gadgetsEnabled: false,
};

export const CROSSINGS = 7;
/** Seconds between everybody being over and the next call. */
const REST_SECONDS = 3;
const CROSS_SCORE = 10;
/** Jaws, measured flat from the middle of the animal: it is long, and it turns to bite. */
const BITE_REACH = 1.15;
/** Water this deep over somebody's feet is water they are in. */
const IN_WATER = 0.35;
/** Seconds in the water before it has heard you: long enough to fall in, look round and strike out. */
export const HEARD_SECONDS = 1;
/** Where the animal floats: eyes and a line of back. */
const CROC_DRAUGHT = 0.12;
const PATROL_SPEED = 2;
/** Where it goes when a round is over: a ball is never taken off the wire, so it is put out of sight. */
const AWAY = vec3(0, -90, 0);

/** Seconds to get over, 0-based: 26 for the first, 14 for the last. */
export function crossingSeconds(crossing: number): number {
  return Math.max(14, 26 - crossing * 2);
}

/** The crocodile after somebody, m/s. A swimmer makes 3.6: from the second crossing on it gains. */
export function crocSpeed(crossing: number): number {
  return 3.4 + crossing * 0.7;
}

/**
 * Croc Crossing: over the lily pads to the far bank, again and again, and less time for it each time.
 *
 * The pads sink by the clock and not under a foot (`MoverDef.wave`), so everybody sees the same pad
 * go at the same moment whatever their connection, and nobody is drowned by somebody else's hop. What
 * the crocodile does is the server's: it hunts whoever is in the water, nearest first, and lets nobody go twice.
 */
export class CrocCrossingMode extends RoundMode {
  private place: CrossingDef | null = null;
  private pads: { mover: MoverDef; at: Vec3; along: number }[] = [];
  private croc: Body | null = null;
  private crossing = 0;
  private legTicks = 0;
  private resting = 0;
  private entered = 0;
  private patrol = 1;
  private tick = 0;
  private readonly over = new Set<string>();
  private saidUntil = 0;
  /** Who it has had by the tail already. The first time they get away; the second they do not. */
  private readonly nipped = new Set<string>();
  /** Ticks each player has been in the water, this time. */
  private readonly wet = new Map<string, number>();

  protected override onRoundStart(ctx: ModeContext): void {
    this.place = ctx.level.crossing ?? null;
    this.crossing = 0;
    this.legTicks = 0;
    this.resting = 0;
    this.over.clear();
    this.wet.clear();
    this.nipped.clear();
    this.saidUntil = 0;
    this.tick = ctx.tick;
    const players = activePlayers(ctx);
    this.entered = players.length;
    if (!this.place) {
      for (const p of players) ctx.respawn(p, 'runner');
      return;
    }
    this.pads = padsOf(ctx.level, this.place);
    const { pool } = this.place;
    this.croc = ctx.bodies.ensure('croc', AWAY);
    ctx.bodies.place(this.croc, vec3((pool.minX + pool.maxX) / 2, pool.surfaceY - CROC_DRAUGHT, (pool.minZ + pool.maxZ) / 2));
    players.forEach((p, i) => this.enter(ctx, p, i));
    this.headline = 'Cross to the ring';
  }

  /** On the bank the crossing starts from, in rows, facing the water. */
  private enter(ctx: ModeContext, player: PlayerState, index: number): void {
    const place = this.place;
    if (!place) return;
    const { along, bankHalf } = place;
    const from = this.crossing % 2;
    const bank = place.banks[from] as Vec3;
    const dir = from === 0 ? 1 : -1;
    const across = ((index % 6) - 2.5) * 1.4;
    const back = -dir * (Math.floor(index / 6) * 1.1 - bankHalf.along + 1);
    respawnPlayer(player, vec3(bank.x + along.x * back + along.z * across, bank.y + 0.05, bank.z + along.z * back + along.x * across), ctx.tick);
    player.yaw = Math.atan2(along.x * dir, along.z * dir);
    player.role = 'racer';
    player.roleTicks = 0;
  }

  protected override onPlaying(ctx: ModeContext): void {
    this.tick = ctx.tick;
    const place = this.place;
    if (!place) {
      this.finish(ctx, 'no crossing');
      return;
    }
    const runners = this.runners(ctx);
    for (const p of runners) {
      p.roleTicks++;
      this.entry(p.id).survivalTicks++;
    }
    this.hunt(ctx, runners);

    if (this.resting > 0) {
      if (--this.resting === 0) {
        this.crossing++;
        this.over.clear();
        this.legTicks = 0;
        this.headline = this.crossing === CROSSINGS - 1 ? 'Last crossing!' : 'Back again — it is faster now';
      }
      return;
    }
    this.legTicks++;
    for (const p of runners) {
      if (this.over.has(p.id) || !onBank(place, 1 - (this.crossing % 2), p)) continue;
      this.over.add(p.id);
      this.entry(p.id).score += CROSS_SCORE;
    }
    const left = crossingSeconds(this.crossing) - this.legTicks * ctx.dt;
    const dry = runners.filter((p) => p.role === 'racer');
    if (left <= 0) for (const p of dry) if (!this.over.has(p.id)) this.out(ctx, p, `${p.name} was too slow`);
    const still = this.runners(ctx);
    if (left > 0 && still.some((p) => !this.over.has(p.id))) {
      if (this.legTicks % 30 === 0 && ctx.tick >= this.saidUntil) this.headline = `Crossing ${this.crossing + 1} of ${CROSSINGS} — ${Math.ceil(left)}`;
      if (this.isDecided(still.length)) this.finish(ctx, 'last one dry');
      return;
    }
    if (this.isDecided(still.length) || this.crossing >= CROSSINGS - 1) {
      this.finish(ctx, 'crossed');
      return;
    }
    this.resting = Math.round(REST_SECONDS / ctx.dt);
    this.headline = `${still.length} made it over`;
  }

  /** Nobody left, or one left of several. Somebody crossing alone plays all seven. */
  private isDecided(still: number): boolean {
    return still === 0 || (still === 1 && this.entered > 1);
  }

  private runners(ctx: ModeContext): PlayerState[] {
    return activePlayers(ctx).filter((p) => p.alive && p.role === 'racer');
  }

  private hunt(ctx: ModeContext, runners: PlayerState[]): void {
    const croc = this.croc;
    const place = this.place;
    if (!croc || !place) return;
    const { pool, along } = place;
    let prey: PlayerState | null = null;
    let nearest = Infinity;
    for (const p of runners) {
      if (depthAt([pool], p.position) < IN_WATER) {
        this.wet.delete(p.id);
        continue;
      }
      const ticks = (this.wet.get(p.id) ?? 0) + 1;
      this.wet.set(p.id, ticks);
      if (ticks * ctx.dt < HEARD_SECONDS) continue;
      const d = Math.hypot(p.position.x - croc.position.x, p.position.z - croc.position.z);
      if (d < nearest) [nearest, prey] = [d, p];
    }
    if (prey && nearest <= BITE_REACH) {
      ctx.events.emit('splash', prey.id, prey.position, ctx.tick, 9, { data: 0 });
      this.wet.delete(prey.id);
      if (this.nipped.has(prey.id)) {
        this.out(ctx, prey, `The croc got ${prey.name}`);
        return;
      }
      // Once is a fright: out of its teeth and back to the bank this crossing began from, with the clock
      // still running. One fall in seven crossings was a round over for a third of the field each time:
      // six bots were done in 55 seconds of the 200, on every map.
      this.nipped.add(prey.id);
      this.enter(ctx, prey, runners.indexOf(prey));
      this.say(ctx, `${prey.name} got away — once`);
      return;
    }
    const lo = 1.8;
    const at = (croc.position.x - pool.minX) * along.x + (croc.position.z - pool.minZ) * along.z;
    const length = (pool.maxX - pool.minX) * along.x + (pool.maxZ - pool.minZ) * along.z;
    if (at > length - lo) this.patrol = -1;
    else if (at < lo) this.patrol = 1;
    // Up and down the pool, weaving, until something splashes.
    const sway = Math.sin(ctx.tick * ctx.dt * 0.9) * 0.6;
    let dx = prey ? prey.position.x - croc.position.x : along.x * this.patrol + along.z * sway;
    let dz = prey ? prey.position.z - croc.position.z : along.z * this.patrol + along.x * sway;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    const want = prey ? crocSpeed(this.crossing) : PATROL_SPEED;
    // An animal with some weight: it leans into a turn instead of snapping round.
    const k = Math.min(1, ctx.dt * (prey ? 5 : 2));
    croc.velocity.x += (dx * want - croc.velocity.x) * k;
    croc.velocity.z += (dz * want - croc.velocity.z) * k;
    const keep = (v: number, min: number, max: number): number => Math.min(max - 0.7, Math.max(min + 0.7, v));
    croc.position.x = keep(croc.position.x + croc.velocity.x * ctx.dt, pool.minX, pool.maxX);
    croc.position.z = keep(croc.position.z + croc.velocity.z * ctx.dt, pool.minZ, pool.maxZ);
    croc.position.y = pool.surfaceY - CROC_DRAUGHT;
  }

  /** Something that happened to somebody, for long enough to read: the count had taken its place within half a second. */
  private say(ctx: ModeContext, line: string): void {
    this.headline = line;
    this.saidUntil = ctx.tick + Math.round(2.5 / ctx.dt);
  }

  /** Out of it, and beside the pool to watch the rest. */
  private out(ctx: ModeContext, player: PlayerState, line: string): void {
    const place = this.place;
    if (!place) return;
    const { along, banks, bankHalf } = place;
    const watching = activePlayers(ctx).filter((p) => p.role === 'spectator').length;
    const side = watching % 2 === 0 ? 1 : -1;
    const a = (Math.floor(watching / 2) - 3.5) * 1.6;
    const off = side * (bankHalf.across + 1.6);
    const x = (banks[0].x + banks[1].x) / 2 + along.x * a + along.z * off;
    const z = (banks[0].z + banks[1].z) / 2 + along.z * a + along.x * off;
    respawnPlayer(player, vec3(x, place.pool.bottomY + 0.4, z), ctx.tick);
    player.yaw = Math.atan2(-along.z * side, -along.x * side);
    player.role = 'spectator';
    this.say(ctx, line);
    ctx.events.emit('roleChange', player.id, player.position, ctx.tick, 0, { data: 'spectator' });
  }

  /** A bot waits on something that will hold it, then hops to the nearest pad ahead that still will. */
  objectiveFor(player: PlayerState): Objective | null {
    const place = this.place;
    if (this.phase !== 'playing' || !place || player.role !== 'racer') return null;
    const { along, bankHalf } = place;
    const settled = this.resting > 0 || this.over.has(player.id);
    const target = 1 - (this.crossing % 2);
    const dir = target === 1 ? 1 : -1;
    const bank = place.banks[target] as Vec3;
    const from = place.banks[1 - target] as Vec3;
    const progress = (p: { x: number; z: number }): number => dir * ((p.x - from.x) * along.x + (p.z - from.z) * along.z);
    if (settled) return { ...bank, arrive: true };
    if (depthAt([place.pool], player.position) > IN_WATER) return { ...bank };
    const me = progress(player.position);
    if (player.grounded && player.position.y < place.pool.bottomY + 0.8 && !onBank(place, 1 - target, player)) {
      // Off the end of it: back round to the stair it came up.
      const out = bankHalf.along + 4.6;
      const foot = vec3(from.x - along.x * dir * out, player.position.y, from.z - along.z * dir * out);
      return Math.hypot(foot.x - player.position.x, foot.z - player.position.z) > 1.6 ? foot : { ...from };
    }
    let best: Vec3 | null = null;
    let under: Vec3 | null = null;
    let score = Infinity;
    const reach = me < bankHalf.along + 0.5 ? 7 : 4.4;
    for (const pad of this.pads) {
      const ahead = progress(pad.at) - me;
      const d = Math.hypot(pad.at.x - player.position.x, pad.at.z - player.position.z);
      if (d < 1.3) under = pad.at;
      if (ahead < 1 || ahead > reach || sinks(pad.mover, this.tick, this.tick + 75)) continue;
      if (d < score) [score, best] = [d, pad.at];
    }
    if (progress(bank) - me < 5) return { ...bank, arrive: true };
    const edge = vec3(from.x + along.x * dir * (bankHalf.along - 1), from.y, from.z + along.z * dir * (bankHalf.along - 1));
    return { ...(best ?? under ?? edge), arrive: true };
  }

  protected override finish(ctx: ModeContext, reason: string): void {
    super.finish(ctx, reason);
    if (this.croc) ctx.bodies.place(this.croc, AWAY);
  }

  protected override extraState(): Partial<ModeStateView> {
    if (this.phase !== 'playing' || !this.place) return {};
    const target = (this.resting > 0 ? this.crossing : 1 + this.crossing) % 2;
    const bank = this.place.banks[target] as Vec3;
    return { markers: [{ kind: 'hill', x: bank.x, y: bank.y, z: bank.z, radius: this.place.bankHalf.along - 0.1 }] };
  }

  /** Whoever is still dry; if nobody is, whoever got over most often. */
  protected override computeWinners(ctx: ModeContext): string[] {
    const dry = this.runners(ctx).map((p) => p.id);
    if (dry.length > 0) return dry;
    let best = 0;
    for (const [id, e] of this.scores) if (ctx.players.has(id)) best = Math.max(best, e.score);
    return best === 0 ? [] : [...this.scores].filter(([id, e]) => ctx.players.has(id) && e.score === best).map(([id]) => id);
  }

  protected override winnerHeadline(ctx: ModeContext): string {
    const names = this.winnerIds.map((id) => ctx.players.get(id)?.name ?? 'Roo');
    if (names.length === 0) return 'The croc wins';
    if (this.runners(ctx).length === 0) return `Nobody stayed dry — ${names.join(', ')} got furthest`;
    return names.length === 1 ? `${names[0]} stayed dry` : `Still dry: ${names.join(', ')}`;
  }

  protected override onLateJoin(ctx: ModeContext, player: PlayerState): void {
    this.entered++;
    this.enter(ctx, player, this.runners(ctx).length);
  }
}

function padsOf(level: LevelDef, place: CrossingDef): { mover: MoverDef; at: Vec3; along: number }[] {
  return place.pads.map((i) => {
    const mover = (level.movers ?? [])[i] as MoverDef;
    const c = (level.colliders[mover.collider] as { center: Vec3 }).center;
    return { mover, at: vec3(c.x, place.pool.surfaceY + 0.06, c.z), along: c.x * place.along.x + c.z * place.along.z };
  });
}

const _dip = vec3();
/** Whether a pad is under, or going, at any time between two ticks. */
function sinks(mover: MoverDef, from: number, to: number): boolean {
  for (let t = from; t <= to; t += 6) if (moverOffset(_dip, mover, t).y < -0.1) return true;
  return false;
}

/** Standing on a bank of the pool, over it and not beside it. */
export function onBank(place: CrossingDef, which: number, player: PlayerState): boolean {
  const bank = place.banks[which] as Vec3;
  const dx = player.position.x - bank.x;
  const dz = player.position.z - bank.z;
  const a = Math.abs(dx * place.along.x + dz * place.along.z);
  const c = Math.abs(dx * place.along.z + dz * place.along.x);
  return a <= place.bankHalf.along + 0.3 && c <= place.bankHalf.across && player.position.y > bank.y - 0.2 && player.position.y < bank.y + 4;
}

registerMode(CROC_CROSSING_DEF, (def) => new CrocCrossingMode(def));
