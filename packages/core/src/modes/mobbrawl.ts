import type { Vec3 } from '../math/vec3.js';
import { regenerateStamina } from '../player/combat.js';
import type { PlayerState } from '../player/state.js';
import { respawnPlayer } from '../player/state.js';
import type { ArenaDef, LevelDef } from '../world/level.js';
import { RoundMode, activePlayers } from './base.js';
import type { Corner } from './cage.js';
import { arenaFor, cagesideSpot, outsideCage, wayIn } from './cage.js';
import { registerMode } from './registry.js';
import type { GameModeDef, ModeContext, ModeStateView, Objective } from './types.js';

export const MOB_BRAWL_DEF: GameModeDef = {
  id: 'mob-brawl',
  name: 'Mob Brawl',
  description: 'Two rings in one cage, two mobs. One from each side starts, and the bell sends in another by turns. Clear out the other mob.',
  minPlayers: 4,
  maxPlayers: 12,
  roundSeconds: 300,
  countdownSeconds: 5,
  icon: 'cage',
  combat: true,
  tagging: false,
  gadgetsEnabled: false,
};

/** Between one walking in and the next, whichever side they are on. */
export const MOB_ENTRY_SECONDS = 8;
/** With everybody in, a brawl nobody finishes goes to the mob with more standing, then more health. */
export const MOB_LAST_CALL_SECONDS = 45;
const DECIDED_SECONDS = 5;
const KO_SCORE = 25;
const WIN_SCORE = 40;
/** Nobody can be hit in the moment they come through the fence. */
const GRACE_TICKS = 60;

type Stage = 'brawl' | 'decided';
const other = (corner: Corner): Corner => (corner === 'red' ? 'blue' : 'red');

/** The twin cage's rings, west first, or the map's one cage for a map without. */
export function ringsFor(level: LevelDef): readonly ArenaDef[] {
  const twin = (level.arenas ?? []).filter((a) => a.open !== undefined);
  return twin.length === 2 ? twin : [arenaFor(level)];
}

/**
 * Mob Brawl: two teams, and not all of them at once, in two rings with a gap between.
 *
 * One of each side starts. Every `MOB_ENTRY_SECONDS` one more walks in, the sides taking turns, so one
 * mob is always a fighter up until the other's next bell; which side has that turns round each brawl, to
 * whoever lost the last. A mob comes in through its own ring: red the west, blue the east. The same
 * number a side fights, whatever the room: the extra player of an odd one sits out, a different one each
 * time. Won by the mob with anybody left once the other has nobody standing and nobody to send.
 */
export class MobBrawlMode extends RoundMode {
  private rings: readonly ArenaDef[] = [];
  private corners = new Map<string, Corner>();
  /** Each mob's order, turned round by one for every brawl. */
  private mobs: Record<Corner, string[]> = { red: [], blue: [] };
  /** Who has still to come in to this brawl. */
  private lines: Record<Corner, string[]> = { red: [], blue: [] };
  private standing = new Set<string>();
  private spots = new Map<string, Vec3>();
  private entered = new Map<string, number>();
  private wins: Record<Corner, number> = { red: 0, blue: 0 };
  /** Whose bell is next. */
  private turn: Corner = 'red';
  /** Who had the first extra fighter last time. */
  private lead: Corner = 'blue';
  private stage: Stage = 'brawl';
  private stageTicks = 0;
  private waited = 0;
  private flash = '';

  protected override onRoundStart(ctx: ModeContext): void {
    this.rings = ringsFor(ctx.level);
    this.wins = { red: 0, blue: 0 };
    this.mobs = { red: [], blue: [] };
    this.corners.clear();
    const players = activePlayers(ctx);
    ctx.rand.shuffle(players);
    for (const player of players) {
      this.join(player.id);
      this.entry(player.id);
    }
    this.lead = ctx.rand.next() < 0.5 ? 'red' : 'blue';
    this.callBrawl(ctx);
  }

  private join(id: string): void {
    const corner: Corner = this.mobs.red.length <= this.mobs.blue.length ? 'red' : 'blue';
    this.corners.set(id, corner);
    this.mobs[corner].push(id);
  }

  /** The smaller mob gets them, from the next brawl on: this one was called even. */
  protected override onLateJoin(ctx: ModeContext, player: PlayerState): void {
    this.join(player.id);
    this.toCageside(ctx, player);
  }

  override playerLeft(ctx: ModeContext, playerId: string): void {
    super.playerLeft(ctx, playerId);
    for (const corner of ['red', 'blue'] as const) {
      this.mobs[corner] = this.mobs[corner].filter((id) => id !== playerId);
      this.lines[corner] = this.lines[corner].filter((id) => id !== playerId);
    }
    this.corners.delete(playerId);
    this.standing.delete(playerId);
    this.spots.delete(playerId);
    this.entered.delete(playerId);
  }

  private callBrawl(ctx: ModeContext): void {
    this.stage = 'brawl';
    this.stageTicks = 0;
    this.standing.clear();
    this.entered.clear();
    this.flash = '';
    const size = Math.min(this.mobs.red.length, this.mobs.blue.length);
    for (const corner of ['red', 'blue'] as const) this.lines[corner] = this.mobs[corner].slice(0, size);
    for (const id of this.corners.keys()) {
      const player = ctx.players.get(id);
      if (player?.active) this.toCageside(ctx, player);
    }
    this.letIn(ctx, 'red');
    this.letIn(ctx, 'blue');
    this.turn = this.lead;
    this.updateHeadline(ctx);
  }

  /** The next of a mob, into its own ring where there is most room. False with nobody to send. */
  private letIn(ctx: ModeContext, corner: Corner): boolean {
    this.waited = 0;
    for (let id = this.lines[corner].shift(); id !== undefined; id = this.lines[corner].shift()) {
      const player = ctx.players.get(id);
      if (!player?.active) continue;
      const ring = (corner === 'red' ? this.rings[0] : this.rings[this.rings.length - 1]) as ArenaDef;
      const { position, yaw } = wayIn(ring, this.fighters(ctx));
      respawnPlayer(player, position, ctx.tick);
      player.yaw = yaw;
      player.role = corner;
      player.roleTicks = 0;
      player.lastTaggedBy = null;
      this.standing.add(id);
      this.entered.set(id, this.stageTicks);
      this.flash = `${player.name} is in for ${corner.toUpperCase()}`;
      ctx.events.emit('roleChange', id, player.position, ctx.tick, 0, { data: corner });
      ctx.events.emit('roundState', 'system', ring.center, ctx.tick, 0, { data: 'bout' });
      return true;
    }
    return false;
  }

  private fighters(ctx: ModeContext): PlayerState[] {
    return [...this.standing].map((id) => ctx.players.get(id)).filter((p) => p !== undefined);
  }

  private toCageside(ctx: ModeContext, player: PlayerState): void {
    const corner = this.corners.get(player.id) ?? 'red';
    if (player.role !== 'spectator') ctx.events.emit('roleChange', player.id, player.position, ctx.tick, 0, { data: 'spectator' });
    const ring = (corner === 'red' ? this.rings[0] : this.rings[this.rings.length - 1]) as ArenaDef;
    const spot = cagesideSpot(ctx, ring, player, Math.max(0, this.mobs[corner].indexOf(player.id)) * 2 + (corner === 'red' ? 0 : 1), this.rings);
    if (spot) {
      respawnPlayer(player, spot.position, ctx.tick);
      player.yaw = spot.yaw;
      this.spots.set(player.id, spot.position);
    } else {
      ctx.respawn(player, 'runner');
      this.spots.delete(player.id);
    }
    player.role = 'spectator';
    player.roleTicks = 0;
  }

  protected override onPlaying(ctx: ModeContext): void {
    this.stageTicks++;
    for (const player of ctx.players.values()) if (player.active) player.roleTicks++;
    if (this.stage === 'decided') {
      if (this.stageTicks * ctx.dt >= DECIDED_SECONDS) this.callBrawl(ctx);
      return;
    }

    // Deleting the element being visited is safe while iterating a Set.
    for (const id of this.standing) {
      const player = ctx.players.get(id);
      if (!player?.active) {
        this.standing.delete(id);
        continue;
      }
      if (!player.alive || this.rings.every((ring) => outsideCage(ring, player.position))) {
        this.knockOut(ctx, player);
        continue;
      }
      this.entry(id).survivalTicks++;
      regenerateStamina(player, ctx.dt);
    }

    this.waited++;
    // A mob with nobody standing sends its next at once; with nobody to send, it has lost.
    const left = this.count(ctx);
    for (const corner of ['red', 'blue'] as const) if (left[corner] === 0 && this.letIn(ctx, corner)) left[corner]++;
    if (left.red === 0 || left.blue === 0) {
      this.decide(ctx, left.red === left.blue ? null : left.red > 0 ? 'red' : 'blue');
      return;
    }
    if (this.lines.red.length + this.lines.blue.length > 0) {
      if (this.waited * ctx.dt >= MOB_ENTRY_SECONDS) {
        const side = this.lines[this.turn].length > 0 ? this.turn : other(this.turn);
        this.letIn(ctx, side);
        this.turn = other(side);
      }
    } else if (this.waited * ctx.dt >= MOB_LAST_CALL_SECONDS) {
      this.decide(ctx, this.onPoints(ctx, left));
      return;
    }
    if (this.stageTicks % 15 === 0) this.updateHeadline(ctx);
  }

  private count(ctx: ModeContext): Record<Corner, number> {
    const left: Record<Corner, number> = { red: 0, blue: 0 };
    for (const player of this.fighters(ctx)) left[this.corners.get(player.id) ?? 'red']++;
    return left;
  }

  private onPoints(ctx: ModeContext, left: Record<Corner, number>): Corner | null {
    if (left.red !== left.blue) return left.red > left.blue ? 'red' : 'blue';
    const health: Record<Corner, number> = { red: 0, blue: 0 };
    for (const player of this.fighters(ctx)) health[this.corners.get(player.id) ?? 'red'] += player.health;
    if (Math.abs(health.red - health.blue) < 1) return null;
    return health.red > health.blue ? 'red' : 'blue';
  }

  private knockOut(ctx: ModeContext, victim: PlayerState): void {
    this.standing.delete(victim.id);
    const by = victim.lastTaggedBy;
    const attacker = by && this.entered.has(by) && this.corners.get(by) !== this.corners.get(victim.id) ? ctx.players.get(by) : undefined;
    if (attacker) {
      const entry = this.entry(attacker.id);
      entry.score += KO_SCORE;
      entry.tags++;
      ctx.events.emit('punchHit', attacker.id, victim.position, ctx.tick, 100, { otherId: victim.id, data: 'knockout' });
    }
    this.flash = attacker ? `${attacker.name} puts ${victim.name} out` : `${victim.name} is out of the cage`;
    this.toCageside(ctx, victim);
    victim.lastTaggedBy = null;
  }

  private decide(ctx: ModeContext, winner: Corner | null): void {
    this.stage = 'decided';
    this.stageTicks = 0;
    if (winner) {
      this.wins[winner]++;
      for (const id of this.entered.keys()) if (this.corners.get(id) === winner) this.entry(id).score += WIN_SCORE;
    }
    this.lead = winner ? other(winner) : other(this.lead);
    for (const corner of ['red', 'blue'] as const) {
      const first = this.mobs[corner].shift();
      if (first) this.mobs[corner].push(first);
    }
    this.headline = [winner ? `${winner.toUpperCase()} clears the cage!` : 'Nobody left standing', this.score()].join(' · ');
    ctx.events.emit('roundState', 'system', (this.rings[0] as ArenaDef).center, ctx.tick, 0, { data: winner ? `fight:${winner}` : 'fight:draw' });
  }

  /** No-break spaces, so the HUD never splits a score over two lines. */
  private score(): string {
    return `RED\u00a0${this.wins.red}\u00a0–\u00a0${this.wins.blue}\u00a0BLUE`;
  }

  private updateHeadline(ctx: ModeContext): void {
    const left = this.count(ctx);
    const waiting = this.lines.red.length + this.lines.blue.length;
    const side = this.lines[this.turn].length > 0 ? this.turn : other(this.turn);
    const next = waiting > 0 ? `${side.toUpperCase()} in ${Math.max(1, Math.ceil(MOB_ENTRY_SECONDS - this.waited * ctx.dt))}` : 'Everyone is in';
    this.headline = [this.flash, `${left.red}\u00a0v\u00a0${left.blue}`, next].filter(Boolean).join(' · ');
  }

  canDamage(attacker: PlayerState, victim: PlayerState): boolean {
    return (
      this.stage === 'brawl' &&
      this.standing.has(attacker.id) &&
      this.standing.has(victim.id) &&
      this.corners.get(attacker.id) !== this.corners.get(victim.id) &&
      this.stageTicks - (this.entered.get(victim.id) ?? 0) >= GRACE_TICKS
    );
  }

  objectiveFor(player: PlayerState): Objective | null {
    if (this.phase !== 'playing') return null;
    const ring = this.rings[0];
    if (ring && this.stage === 'brawl' && this.standing.has(player.id)) return { ...ring.center, brawl: true };
    const spot = this.spots.get(player.id);
    return spot ? { ...spot, arrive: true } : null;
  }

  protected override extraState(): Partial<ModeStateView> {
    if (this.phase === 'waiting') return {};
    return { tally: { red: this.wins.red, blue: this.wins.blue } };
  }

  protected override computeWinners(ctx: ModeContext): string[] {
    if (this.wins.red === this.wins.blue) return [];
    const best: Corner = this.wins.red > this.wins.blue ? 'red' : 'blue';
    return this.mobs[best].filter((id) => ctx.players.has(id));
  }

  protected override winnerHeadline(): string {
    const { red, blue } = this.wins;
    if (red === blue) return `Draw, ${red} – ${blue}`;
    return `${red > blue ? 'RED' : 'BLUE'} mob wins ${Math.max(red, blue)} – ${Math.min(red, blue)}`;
  }

  /** For tests and tooling. */
  get brawl(): { stage: Stage; mobs: Record<Corner, string[]>; lines: Record<Corner, string[]>; standing: string[]; wins: Readonly<Record<Corner, number>>; turn: Corner } {
    return { stage: this.stage, mobs: this.mobs, lines: this.lines, standing: [...this.standing], wins: this.wins, turn: this.turn };
  }

  cornerOf(id: string): Corner | undefined {
    return this.corners.get(id);
  }
}

registerMode(MOB_BRAWL_DEF, (def) => new MobBrawlMode(def));
