import { vec3 } from '../math/vec3.js';
import type { Vec3 } from '../math/vec3.js';
import type { PlayerState } from '../player/state.js';
import { respawnPlayer } from '../player/state.js';
import { depthAt } from '../player/swim.js';
import type { BoardDef, PoolDef } from '../world/level.js';
import { RoundMode, activePlayers } from './base.js';
import { registerMode } from './registry.js';
import type { GameModeDef, ModeContext, ModeStateView, Objective } from './types.js';

export const CANNONBALL_DEF: GameModeDef = {
  id: 'cannonball',
  name: 'Cannonball',
  description: 'Climb a board, tuck in on the way down, hit the ring. The biggest splash of the round wins.',
  minPlayers: 2,
  maxPlayers: 16,
  roundSeconds: 150,
  countdownSeconds: 5,
  icon: 'splash',
  combat: false,
  tagging: false,
  gadgetsEnabled: false,
};

/** Points for each metre fallen: a 9 m board is worth three of the 3 m one, and takes that much climbing. */
const METRE_SCORE = 8;
/** Tucked up (crouched) on the way in, and inside the floating ring. */
export const TUCK_BONUS = 1.25;
export const RING_BONUS = 1.2;
/** For each other player close enough to be drenched. */
const DRENCH_SCORE = 6;
const DRENCH_RADIUS = 4;
export const RING_RADIUS = 2.2;
/** A step off the bank is not a dive. */
const MIN_FALL = 1.2;
/** Seconds the ring stays where it is. */
const RING_SECONDS = 12;

/** What a dive is worth: height, and how it was done. Pure. */
export function diveScore(metres: number, tucked: boolean, inRing: boolean, drenched: number): number {
  if (metres < MIN_FALL) return 0;
  return Math.round(metres * METRE_SCORE * (tucked ? TUCK_BONUS : 1) * (inRing ? RING_BONUS : 1) + drenched * DRENCH_SCORE);
}

interface Flight {
  /** Highest the feet have been since they last touched anything. */
  top: number;
  tucked: boolean;
  wet: boolean;
  dives: number;
}

/**
 * Cannonball: the biggest splash wins.
 *
 * One dive counts, the best one, so a round is not a grind — somebody three splashes behind can win
 * it off the top board with the clock running out. What the splash is worth is what makes one big:
 * how far you fell, whether you were tucked, and who was standing near enough to regret it.
 */
export class CannonballMode extends RoundMode {
  private flights = new Map<string, Flight>();
  private boards: readonly BoardDef[] = [];
  private pool: PoolDef | null = null;
  private ring: Vec3 = vec3();
  private ringTicks = 0;
  private callTicks = 0;

  protected override onRoundStart(ctx: ModeContext): void {
    this.boards = ctx.level.boards ?? [];
    this.pool = null;
    const tip = this.boards[0]?.tip;
    for (const p of ctx.level.pools ?? []) {
      if (tip && tip.x > p.minX && tip.x < p.maxX && tip.z > p.minZ && tip.z < p.maxZ) this.pool = p;
    }
    this.flights.clear();
    this.headline = 'Biggest splash wins — tuck in and hit the ring';
    this.callTicks = 0;
    this.moveRing(ctx);
    activePlayers(ctx).forEach((player, i) => this.enter(ctx, player, i));
  }

  /** Everyone starts behind the boards, facing the climb. */
  private enter(ctx: ModeContext, player: PlayerState, index: number): void {
    player.role = 'racer';
    player.roleTicks = 0;
    const board = this.boards[index % Math.max(1, this.boards.length)];
    if (!board) {
      ctx.respawn(player, 'runner');
      return;
    }
    const dx = board.deck.x - board.foot.x;
    const dz = board.deck.z - board.foot.z;
    const len = Math.hypot(dx, dz) || 1;
    // Side by side across the way in, a stride apart, and a second row behind the first.
    const row = Math.floor(index / (this.boards.length * 3));
    const side = [0, -1, 1][Math.floor(index / this.boards.length) % 3] as number;
    const x = board.foot.x - (dx / len) * (0.6 + row * 1.1) + (dz / len) * side * 1.05;
    const z = board.foot.z - (dz / len) * (0.6 + row * 1.1) - (dx / len) * side * 1.05;
    respawnPlayer(player, vec3(x, board.foot.y + 0.4, z), ctx.tick);
    player.yaw = Math.atan2(dx, dz);
  }

  private moveRing(ctx: ModeContext): void {
    this.ringTicks = 0;
    const board = this.boards[ctx.rand.int(0, Math.max(1, this.boards.length))];
    const pool = this.pool;
    if (!board || !pool) return;
    const dx = board.tip.x - board.deck.x;
    const dz = board.tip.z - board.deck.z;
    const len = Math.hypot(dx, dz) || 1;
    const out = ctx.rand.range(1.5, 4);
    const keep = (v: number, lo: number, hi: number): number => Math.min(hi - RING_RADIUS, Math.max(lo + RING_RADIUS, v));
    this.ring = vec3(keep(board.tip.x + (dx / len) * out, pool.minX, pool.maxX), pool.surfaceY, keep(board.tip.z + (dz / len) * out, pool.minZ, pool.maxZ));
  }

  protected override onPlaying(ctx: ModeContext): void {
    if (++this.ringTicks * ctx.dt >= RING_SECONDS) this.moveRing(ctx);
    if (this.callTicks > 0 && --this.callTicks === 0) this.headline = this.leaderLine(ctx);
    for (const player of ctx.players.values()) {
      if (!player.active || !player.alive) continue;
      player.roleTicks++;
      this.follow(ctx, player);
    }
  }

  private follow(ctx: ModeContext, player: PlayerState): void {
    let flight = this.flights.get(player.id);
    if (!flight) {
      flight = { top: player.position.y, tucked: false, wet: false, dives: 0 };
      this.flights.set(player.id, flight);
    }
    const depth = depthAt(ctx.level.pools, player.position);
    const inWater = depth > 0;
    if (inWater && !flight.wet) {
      const surface = player.position.y + depth;
      const points = diveScore(
        flight.top - surface,
        flight.tucked,
        Math.hypot(player.position.x - this.ring.x, player.position.z - this.ring.z) <= RING_RADIUS,
        this.drenched(ctx, player),
      );
      if (points > 0) this.scored(ctx, player, flight, points);
    }
    flight.wet = inWater;
    // Standing, holding on or swimming starts the count again: only the fall counts.
    const held = player.grounded || player.climbing || inWater || player.hands[0].anchored || player.hands[1].anchored;
    flight.top = held ? player.position.y : Math.max(flight.top, player.position.y);
    flight.tucked = !held && player.crouching;
  }

  private drenched(ctx: ModeContext, diver: PlayerState): number {
    let n = 0;
    for (const other of ctx.players.values()) {
      if (other === diver || !other.active) continue;
      if (Math.hypot(other.position.x - diver.position.x, other.position.z - diver.position.z) > DRENCH_RADIUS) continue;
      // Up on a board is out of it.
      if (other.position.y < diver.position.y + 3) n++;
    }
    return n;
  }

  private scored(ctx: ModeContext, player: PlayerState, flight: Flight, points: number): void {
    flight.dives++;
    const entry = this.entry(player.id);
    const best = points > entry.score;
    if (best) entry.score = points;
    this.headline = `${player.name}: ${points}${best ? ' — a new best' : ''}`;
    this.callTicks = Math.round(3 / ctx.dt);
    ctx.events.emit('goal', player.id, player.position, ctx.tick, points, { data: 'splash' });
  }

  private leaderLine(ctx: ModeContext): string {
    const [id] = this.computeWinners(ctx);
    const name = id ? ctx.players.get(id)?.name : undefined;
    return id && name ? `${name} leads with ${this.entry(id).score}` : 'Biggest splash wins — tuck in and hit the ring';
  }

  /** A bot goes up a different board after every dive, off the end of it, and round again. */
  objectiveFor(player: PlayerState): Objective | null {
    if (this.phase !== 'playing' || this.boards.length === 0) return null;
    const flight = this.flights.get(player.id);
    let seed = flight?.dives ?? 0;
    for (const c of player.id) seed += c.charCodeAt(0);
    const board = this.boards[seed % this.boards.length] as BoardDef;
    if (player.swimming || (flight?.wet ?? false)) return { ...board.foot };
    const { deck, tip } = board;
    const len = Math.hypot(tip.x - deck.x, tip.z - deck.z) || 1;
    const ux = (tip.x - deck.x) / len;
    const uz = (tip.z - deck.z) / len;
    if (player.position.y > deck.y - 0.5 || (!player.grounded && !player.climbing && player.velocity.y < -4)) {
      return { x: tip.x + ux * 6, y: player.position.y, z: tip.z + uz * 6, tuck: true };
    }
    return { x: deck.x - ux * 0.5, y: deck.y + 0.6, z: deck.z - uz * 0.5 };
  }

  protected override extraState(): Partial<ModeStateView> {
    if (this.phase !== 'playing' || !this.pool) return {};
    return { markers: [{ kind: 'hill', x: this.ring.x, y: this.ring.y, z: this.ring.z, radius: RING_RADIUS }] };
  }

  protected override computeWinners(ctx: ModeContext): string[] {
    let best = 0;
    let winners: string[] = [];
    for (const [id, entry] of this.scores) {
      if (!ctx.players.has(id) || entry.score <= 0) continue;
      if (entry.score > best) {
        best = entry.score;
        winners = [id];
      } else if (entry.score === best) winners.push(id);
    }
    return winners;
  }

  protected override winnerHeadline(ctx: ModeContext): string {
    const names = this.winnerIds.map((id) => ctx.players.get(id)?.name ?? 'Roo');
    if (names.length === 0) return 'Nobody made a splash';
    const best = this.entry(this.winnerIds[0] as string).score;
    return names.length === 1 ? `${names[0]} wins with a ${best}-point splash` : `Shared splash of ${best}: ${names.join(', ')}`;
  }

  protected override onLateJoin(ctx: ModeContext, player: PlayerState): void {
    this.enter(ctx, player, this.scores.size);
  }
}

registerMode(CANNONBALL_DEF, (def) => new CannonballMode(def));
