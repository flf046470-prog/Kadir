import { vec3 } from '../math/vec3.js';
import type { Vec3 } from '../math/vec3.js';
import { regenerateStamina } from '../player/combat.js';
import type { PlayerState } from '../player/state.js';
import { respawnPlayer } from '../player/state.js';
import type { ArenaDef } from '../world/level.js';
import { RoundMode, activePlayers } from './base.js';
import { arenaFor, cagesideSpot, outsideCage } from './cage.js';
import { registerMode } from './registry.js';
import type { GameModeDef, ModeContext, Objective } from './types.js';

export const LAST_ROO_DEF: GameModeDef = {
  id: 'last-roo',
  name: 'Last Roo In',
  description: 'Two start in the cage. The bell brings in another every ten seconds. Everyone for themselves: last one standing takes it.',
  minPlayers: 3,
  maxPlayers: 12,
  roundSeconds: 300,
  countdownSeconds: 5,
  icon: 'cage',
  combat: true,
  tagging: false,
  gadgetsEnabled: false,
};

/** How long between one walking in and the next. */
export const ENTRY_SECONDS = 10;
/** With everybody in, a brawl nobody finishes goes to whoever has most left. */
export const LAST_CALL_SECONDS = 45;
const DECIDED_SECONDS = 5;
const KO_SCORE = 25;
/** The last one standing: more than anybody else can knock out of one brawl of six. */
const WIN_SCORE = 100;
/** Outlasting somebody, for each one outlasted, so the first one in is not only a target. */
const OUTLAST_SCORE = 5;
/** Nobody can be hit in the moment they come through the door. */
const GRACE_TICKS = 60;

type Stage = 'brawl' | 'decided';

/**
 * Last Roo In: everybody against everybody in the cage, and not all at once.
 *
 * Two start. Every `ENTRY_SECONDS` a bell rings and the next in line is in, by the wall furthest from
 * anybody already there. Knocked out is out of that brawl. It is won by the last one standing once the
 * whole line has been in, and then another is called with the line turned round, so whoever was first
 * in is last in: coming in early is the hard draw, and it does not stay with one player.
 */
export class LastRooMode extends RoundMode {
  private arena: ArenaDef = { center: vec3(), radius: 6, fenceHeight: 0 };
  /** Who comes in, in order; `next` is the first who has not. */
  private line: string[] = [];
  private next = 0;
  private standing = new Set<string>();
  private spots = new Map<string, Vec3>();
  /** When each of those standing came in, in ticks of this brawl. */
  private entered = new Map<string, number>();
  private wins = new Map<string, number>();
  private stage: Stage = 'brawl';
  private stageTicks = 0;
  /** Since the last one came in. */
  private waited = 0;
  private flash = '';

  protected override onRoundStart(ctx: ModeContext): void {
    this.arena = arenaFor(ctx.level);
    this.wins.clear();
    const players = activePlayers(ctx);
    ctx.rand.shuffle(players);
    this.line = players.map((p) => p.id);
    for (const id of this.line) this.entry(id);
    this.callBrawl(ctx);
  }

  /** Somebody who arrives in the middle joins the end of the line, and is in this brawl if it is still filling. */
  protected override onLateJoin(ctx: ModeContext, player: PlayerState): void {
    // With the line already in, theirs is the next one: walking into the last two fresh would be a gift.
    const late = this.next >= this.line.length;
    this.line.push(player.id);
    if (late) this.next = this.line.length;
    this.toCageside(ctx, player);
  }

  override playerLeft(ctx: ModeContext, playerId: string): void {
    super.playerLeft(ctx, playerId);
    const at = this.line.indexOf(playerId);
    if (at >= 0) {
      this.line.splice(at, 1);
      if (at < this.next) this.next--;
    }
    this.standing.delete(playerId);
    this.spots.delete(playerId);
    this.entered.delete(playerId);
    this.wins.delete(playerId);
  }

  private callBrawl(ctx: ModeContext): void {
    this.stage = 'brawl';
    this.stageTicks = 0;
    this.next = 0;
    this.standing.clear();
    this.entered.clear();
    this.flash = '';
    for (const id of this.line) {
      const player = ctx.players.get(id);
      if (player?.active && player.role !== 'spectator') this.toCageside(ctx, player);
    }
    this.letIn(ctx);
    this.letIn(ctx);
    this.updateHeadline(ctx);
  }

  /** The next in line, through the wall with most room. */
  private letIn(ctx: ModeContext): void {
    this.waited = 0;
    while (this.next < this.line.length) {
      const player = ctx.players.get(this.line[this.next++] as string);
      if (!player?.active) continue;
      const { center, radius } = this.arena;
      let best = vec3(center.x, center.y + 0.05, center.z);
      let room = -1;
      let yaw = 0;
      for (let i = 0; i < 8; i++) {
        const angle = (i / 8) * Math.PI * 2;
        const x = center.x + Math.sin(angle) * radius * 0.72;
        const z = center.z + Math.cos(angle) * radius * 0.72;
        let nearest = Infinity;
        for (const id of this.standing) {
          const other = ctx.players.get(id);
          if (other) nearest = Math.min(nearest, Math.hypot(other.position.x - x, other.position.z - z));
        }
        if (nearest > room) {
          room = nearest;
          best = vec3(x, center.y + 0.05, z);
          yaw = Math.atan2(center.x - x, center.z - z);
        }
      }
      respawnPlayer(player, best, ctx.tick);
      player.yaw = yaw;
      player.role = 'fighter';
      player.roleTicks = 0;
      player.lastTaggedBy = null;
      this.standing.add(player.id);
      this.entered.set(player.id, this.stageTicks);
      this.flash = `${player.name} is in!`;
      ctx.events.emit('roleChange', player.id, player.position, ctx.tick, 0, { data: 'fighter' });
      // The bell Cage Fight and Conversion Duel ring.
      ctx.events.emit('roundState', 'system', center, ctx.tick, 0, { data: 'bout' });
      return;
    }
  }

  private toCageside(ctx: ModeContext, player: PlayerState): void {
    if (player.role !== 'spectator') ctx.events.emit('roleChange', player.id, player.position, ctx.tick, 0, { data: 'spectator' });
    const spot = cagesideSpot(ctx, this.arena, player, Math.max(0, this.line.indexOf(player.id)));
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
      if (this.stageTicks * ctx.dt >= DECIDED_SECONDS) {
        this.line.reverse();
        this.callBrawl(ctx);
      }
      return;
    }

    // Deleting the element being visited is safe while iterating a Set.
    for (const id of this.standing) {
      const player = ctx.players.get(id);
      if (!player?.active) {
        this.standing.delete(id);
        continue;
      }
      if (!player.alive || outsideCage(this.arena, player.position)) {
        this.knockOut(ctx, player);
        continue;
      }
      this.entry(id).survivalTicks++;
      regenerateStamina(player, ctx.dt);
    }

    this.waited++;
    const waiting = this.waitingToEnter(ctx);
    if (waiting > 0) {
      // Nobody waits out the clock alone in there.
      if (this.waited * ctx.dt >= ENTRY_SECONDS || this.standing.size < 2) this.letIn(ctx);
    } else if (this.standing.size <= 1) {
      this.decide(ctx, [...this.standing][0] ?? null);
      return;
    } else if (this.waited * ctx.dt >= LAST_CALL_SECONDS) {
      this.decide(ctx, this.healthiest(ctx));
      return;
    }
    if (this.stageTicks % 15 === 0) this.updateHeadline(ctx);
  }

  private waitingToEnter(ctx: ModeContext): number {
    let n = 0;
    for (let i = this.next; i < this.line.length; i++) if (ctx.players.get(this.line[i] as string)?.active) n++;
    return n;
  }

  private healthiest(ctx: ModeContext): string | null {
    let best: string | null = null;
    let health = 0;
    for (const id of this.standing) {
      const player = ctx.players.get(id);
      if (player && player.health > health) {
        health = player.health;
        best = id;
      }
    }
    return best;
  }

  private knockOut(ctx: ModeContext, victim: PlayerState): void {
    this.standing.delete(victim.id);
    const by = victim.lastTaggedBy;
    const attacker = by && by !== victim.id && this.entered.has(by) ? ctx.players.get(by) : undefined;
    if (attacker) {
      const entry = this.entry(attacker.id);
      entry.score += KO_SCORE;
      entry.tags++;
      ctx.events.emit('punchHit', attacker.id, victim.position, ctx.tick, 100, { otherId: victim.id, data: 'knockout' });
    }
    for (const id of this.standing) this.entry(id).score += OUTLAST_SCORE;
    this.flash = attacker ? `${attacker.name} puts ${victim.name} out` : `${victim.name} is out of the cage`;
    this.toCageside(ctx, victim);
    victim.lastTaggedBy = null;
  }

  private decide(ctx: ModeContext, winner: string | null): void {
    this.stage = 'decided';
    this.stageTicks = 0;
    const name = winner ? ctx.players.get(winner)?.name : undefined;
    if (winner) {
      this.wins.set(winner, (this.wins.get(winner) ?? 0) + 1);
      this.entry(winner).score += WIN_SCORE;
    }
    this.headline = name ? `${name} is the last roo standing!` : 'Nobody left standing';
    ctx.events.emit('roundState', 'system', this.arena.center, ctx.tick, 0, { data: winner ? 'fight:won' : 'fight:draw' });
  }

  private updateHeadline(ctx: ModeContext): void {
    const waiting = this.waitingToEnter(ctx);
    const next = waiting > 0 ? `Next in ${Math.max(1, Math.ceil(ENTRY_SECONDS - this.waited * ctx.dt))}` : 'Everyone is in';
    this.headline = [this.flash, `${this.standing.size} standing`, next].filter(Boolean).join(' · ');
  }

  canDamage(attacker: PlayerState, victim: PlayerState): boolean {
    return (
      this.stage === 'brawl' &&
      this.standing.has(attacker.id) &&
      this.standing.has(victim.id) &&
      this.stageTicks - (this.entered.get(victim.id) ?? 0) >= GRACE_TICKS
    );
  }

  /** Those standing are `fighter`s, which is all a bot needs to box; the rest keep their place beside the cage. */
  objectiveFor(player: PlayerState): Objective | null {
    if (this.phase !== 'playing' || this.standing.has(player.id)) return null;
    const spot = this.spots.get(player.id);
    return spot ? { ...spot, arrive: true } : null;
  }

  protected override computeWinners(ctx: ModeContext): string[] {
    const here = [...this.scores].filter(([id]) => ctx.players.has(id));
    const best = Math.max(0, ...here.map(([, e]) => e.score));
    return best > 0 ? here.filter(([, e]) => e.score === best).map(([id]) => id) : [];
  }

  protected override winnerHeadline(ctx: ModeContext): string {
    const names = this.winnerIds.map((id) => ctx.players.get(id)?.name ?? 'Roo');
    return names.length === 1 ? `${names[0]} owns the cage!` : 'Draw!';
  }

  /** For tests and tooling. */
  get brawl(): { stage: Stage; line: string[]; standing: string[]; waiting: number; wins: ReadonlyMap<string, number> } {
    return { stage: this.stage, line: [...this.line], standing: [...this.standing], waiting: this.line.length - this.next, wins: this.wins };
  }
}

registerMode(LAST_ROO_DEF, (def) => new LastRooMode(def));
