import type { Vec3 } from '../math/vec3.js';
import { onArms } from '../player/state.js';
import type { PlayerState } from '../player/state.js';
import { DEFAULT_TAG_RULES, applyTagCooldowns, findTags } from '../player/tag.js';
import { RoundMode, activePlayers, chaserCount } from './base.js';
import { registerMode } from './registry.js';
import type { GameModeDef, ModeContext, ModeStateView } from './types.js';

export const BUNYIP_DEF: GameModeDef = {
  id: 'bunyip',
  name: 'Bunyip',
  description: 'One of you is the bunyip, and it can hear. Hide, move softly, keep your voice down. Two and a half minutes.',
  minPlayers: 2,
  maxPlayers: 16,
  roundSeconds: 150,
  countdownSeconds: 8,
  icon: 'bunyip',
  combat: false,
  tagging: true,
  gadgetsEnabled: false,
};

/** Seconds everybody has to get away before it wakes. */
export const HEAD_START = 10;
/** Seconds between the calls that find everybody, and how long a mark stays on the air. */
export const CALL_SECONDS = 20;
export const MARK_SECONDS = 2.5;
/** Seconds before the same player's noise is marked again. */
const NOISE_GAP = 4;
/** Faster than this over the ground is running, m/s. A hop at a walk is under it. */
export const LOUD_SPEED = 7.6;
/** The same on the arms, where a steady run is 4-5 m/s and flat out is 6 and over. */
export const LOUD_ON_ARMS = 6;
/** Whether a body is making a noise by how fast it goes over the ground. */
export function pounding(p: PlayerState): boolean {
  return p.grounded && Math.hypot(p.velocity.x, p.velocity.z) > (onArms(p) ? LOUD_ON_ARMS : LOUD_SPEED);
}
/** Landing harder than this is heard, m/s. */
export const LOUD_LANDING = 9;
/** A voice over this is heard; under it is a whisper (`InputIntent.voice`, 0..1). */
export const LOUD_VOICE = 0.25;
const CATCH_SCORE = 40;
const ESCAPE_SCORE = 100;

export interface Mark {
  playerId: string;
  at: Vec3;
  ticks: number;
}

/**
 * Bunyip: one of the players is the thing in the billabong, and it hunts by ear.
 *
 * Sprinting, coming down hard and talking out loud put a mark on the air where you were, and every
 * `CALL_SECONDS` the bunyip calls and everybody's is up at once. So hiding is a place to wait out a
 * call and not the whole round, and the quiet way round is worth taking. The marks are where somebody
 * *was*, and everyone sees them: you know when you have been heard.
 */
export class BunyipMode extends RoundMode {
  private marks: Mark[] = [];
  private readonly quietUntil = new Map<string, number>();
  private readonly falling = new Map<string, number>();

  protected override onRoundStart(ctx: ModeContext): void {
    this.marks = [];
    this.quietUntil.clear();
    this.falling.clear();
    const players = ctx.rand.shuffle([...activePlayers(ctx)]);
    const monsters = chaserCount(this.def, players.length, 1 / 10);
    players.forEach((player, i) => {
      player.role = i < monsters ? 'hunter' : 'survivor';
      player.roleTicks = 0;
      ctx.respawn(player, i < monsters ? 'chaser' : 'runner');
      ctx.events.emit('roleChange', player.id, player.position, ctx.tick, 0, { data: player.role });
    });
    this.headline = 'It is asleep. Get away, quietly';
  }

  get asleep(): boolean {
    return this.roundTicks < HEAD_START * 60;
  }

  protected override onPlaying(ctx: ModeContext): void {
    this.marks = this.marks.filter((m) => --m.ticks > 0);
    const hiding: PlayerState[] = [];
    for (const player of ctx.players.values()) {
      if (!player.active) continue;
      player.roleTicks++;
      // Held where it woke: it can look round and nothing else.
      if (player.role === 'hunter' && this.asleep) player.gadgets.frozen = Math.max(player.gadgets.frozen, ctx.dt * 2);
      if (player.role !== 'survivor' || !player.alive) continue;
      hiding.push(player);
      const entry = this.entry(player.id);
      entry.survivalTicks++;
      entry.score += 1 / 60;
    }

    if (!this.asleep) {
      for (const p of hiding) if (this.isLoud(p) && (this.quietUntil.get(p.id) ?? 0) <= this.roundTicks) this.mark(ctx, p);
      const since = this.roundTicks - HEAD_START * 60;
      if (since % (CALL_SECONDS * 60) === 0) this.call(ctx, hiding);
    }
    for (const p of hiding) this.falling.set(p.id, p.grounded ? 0 : p.velocity.y);

    const caught = findTags(ctx.players.values(), (p) => p.role === 'hunter' && !this.asleep, (p) => p.role === 'survivor');
    for (const { tagger, target, distance } of caught) {
      applyTagCooldowns(tagger, target, DEFAULT_TAG_RULES);
      const entry = this.entry(tagger.id);
      entry.score += CATCH_SCORE;
      entry.tags++;
      ctx.events.emit('tag', tagger.id, target.position, ctx.tick, distance, { otherId: target.id });
      target.role = 'spectator';
      target.roleTicks = 0;
      ctx.events.emit('roleChange', target.id, target.position, ctx.tick, 0, { data: 'spectator' });
      ctx.respawn(target, 'lobby');
      this.marks = this.marks.filter((m) => m.playerId !== target.id);
    }

    const left = hiding.filter((p) => p.role === 'survivor').length;
    if (left === 0) {
      this.finish(ctx, 'all caught');
      return;
    }
    if (caught.length > 0 || this.roundTicks % 60 === 0) {
      if (this.asleep) this.headline = `It wakes in ${HEAD_START - Math.floor(this.roundTicks / 60)}`;
      else this.headline = left === 1 ? 'One left' : `${left} still hidden`;
    }
  }

  private isLoud(p: PlayerState): boolean {
    if (p.voiceLevel > LOUD_VOICE) return true;
    if (p.grounded && (this.falling.get(p.id) ?? 0) < -LOUD_LANDING) return true;
    return pounding(p);
  }

  private mark(ctx: ModeContext, p: PlayerState): void {
    this.quietUntil.set(p.id, this.roundTicks + NOISE_GAP / ctx.dt);
    this.marks = this.marks.filter((m) => m.playerId !== p.id);
    this.marks.push({ playerId: p.id, at: { ...p.position }, ticks: Math.round(MARK_SECONDS / ctx.dt) });
  }

  private call(ctx: ModeContext, hiding: PlayerState[]): void {
    for (const p of hiding) this.mark(ctx, p);
    const source = [...ctx.players.values()].find((p) => p.active && p.role === 'hunter');
    if (source) ctx.events.emit('checkpoint', source.id, source.position, ctx.tick, 0, { data: 'call' });
  }

  /** As in the Hunt: what the bunyip cannot see it is not sent. The marks are the mode's to give away. */
  conceals(viewer: PlayerState, other: PlayerState): boolean {
    if (!viewer.active || !other.active || !other.alive) return false;
    return (viewer.role === 'hunter' && other.role === 'survivor') || (viewer.role === 'survivor' && other.role === 'hunter');
  }

  protected override extraState(): Partial<ModeStateView> {
    if (this.phase !== 'playing') return {};
    return { markers: this.marks.map((m) => ({ kind: 'mark' as const, x: m.at.x, y: m.at.y, z: m.at.z, radius: 0.6 })) };
  }

  protected override computeWinners(ctx: ModeContext): string[] {
    const free = [...ctx.players.values()].filter((p) => p.active && p.role === 'survivor');
    for (const p of free) {
      const entry = this.entry(p.id);
      entry.score += ESCAPE_SCORE;
      entry.escapes = 1;
    }
    if (free.length > 0) return free.map((p) => p.id);
    return [...ctx.players.values()].filter((p) => p.active && p.role === 'hunter').map((p) => p.id);
  }

  protected override winnerHeadline(ctx: ModeContext): string {
    const first = ctx.players.get(this.winnerIds[0] ?? '');
    if (!first) return 'Round over';
    if (first.role === 'hunter') return `${first.name} got everyone`;
    return this.winnerIds.length === 1 ? `${first.name} was never found` : `${this.winnerIds.length} were never found`;
  }

  /** Arriving late is arriving with nobody knowing where you are: that would be the best seat in it. */
  protected override onLateJoin(ctx: ModeContext, player: PlayerState): void {
    player.role = 'spectator';
    ctx.respawn(player, 'lobby');
  }
}

registerMode(BUNYIP_DEF, (def) => new BunyipMode(def));
