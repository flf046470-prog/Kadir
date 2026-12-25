import type { Body } from '../bodies/index.js';
import { vec3 } from '../math/vec3.js';
import type { Vec3 } from '../math/vec3.js';
import { SurfaceFlags, makeRaycastResult } from '../physics/types.js';
import type { PlayerState } from '../player/state.js';
import { LOUD_LANDING, LOUD_VOICE, pounding } from './bunyip.js';
import { RoundMode, activePlayers } from './base.js';
import { registerMode } from './registry.js';
import type { GameModeDef, ModeContext, ModeStateView, Objective } from './types.js';

export const NIGHT_HAUL_DEF: GameModeDef = {
  id: 'night-haul',
  name: 'Night Haul',
  description: 'All of you against the dark. Carry the gold back to camp, and keep quiet: the yowie comes to a noise.',
  minPlayers: 1,
  maxPlayers: 16,
  roundSeconds: 240,
  countdownSeconds: 6,
  icon: 'gold',
  combat: false,
  tagging: false,
  gadgetsEnabled: false,
};

/** Gold lying about the map at any time. One brought home is another somewhere else. */
export const NUGGETS = 9;
/** Camp, and how near it counts as home. */
export const CAMP_RADIUS = 2.6;
/** No gold this near camp. */
const NEAREST_GOLD = 15;
const NUGGET_SCORE = 25;
/** Metres a noise carries: a voice, a sprint, a hard landing, gold thrown down. */
const HEARING = { voice: 45, sprint: 30, landing: 36, gold: 26 } as const;
/** It sees this far, with nothing in the way. */
const SIGHT = 11;
export const PROWL_SPEED = 2.6;
/** After a noise: quicker, and still slower than walking away from it. */
const SEEK_SPEED = 5;
/** After somebody it can see. A run is 7.2 and a sprint 9.7 — but a sprint is a noise. */
export const CHASE_SPEED = 6.6;
/** It is that much slower than whoever it is after, down to this: arms run at 4-5, legs at 7, and it is as near a thing for both. */
const CHASE_SHARE = 0.92;
export const CHASE_LEAST = 4;
const REACH = 1.25;
/** Seconds the caught sit at camp. */
export const CAUGHT_SECONDS = 6;
/** Seconds it goes on after somebody it has lost sight of. */
const MEMORY = 2.5;
const AWAY = vec3(0, -90, 0);
/** Where its feet are under its body's middle. */
const YOWIE_MIDDLE = 0.6;

/** Gold the room has to bring in: more of them can carry more, a little less each. */
export function quota(players: number): number {
  return 4 + Math.max(1, players) * 3;
}

const _ray = makeRaycastResult();
const _from = vec3();
const _dir = vec3();
const DOWN = vec3(0, -1, 0);

/**
 * Night Haul: everybody on one side, and one thing in the dark that hears.
 *
 * Gold is picked up and carried like any ball, so a hand full of it cannot climb and a thrown one is a
 * shorter walk and a louder one. The yowie walks its rounds, goes to look at a noise, and runs at what
 * it sees. Being caught costs the gold where it fell and six seconds at camp, not the round.
 */
export class NightHaulMode extends RoundMode {
  private camp: Vec3 = vec3();
  private gold: Body[] = [];
  private yowie: Body | null = null;
  private home = 0;
  private goal = 0;
  private goingTo: Vec3 | null = null;
  private keen: 'prowl' | 'seek' | 'chase' = 'prowl';
  private prey: string | null = null;
  private lostFor = 0;
  /** How fast its prey has been going of late. */
  private flight = 0;
  private side = 1;
  private stuck = 0;
  private readonly falling = new Map<string, number>();
  private readonly caught = new Map<string, number>();

  protected override onRoundStart(ctx: ModeContext): void {
    const lobby = ctx.level.spawns.find((s) => s.tag === 'lobby') ?? ctx.level.spawns[0];
    const at = lobby?.position ?? vec3();
    this.camp = vec3(at.x, this.ground(ctx, at.x, at.y + 1, at.z) ?? at.y, at.z);
    this.home = 0;
    this.caught.clear();
    this.falling.clear();
    const players = activePlayers(ctx);
    this.goal = quota(players.length);
    this.gold = [];
    for (let i = 0; i < NUGGETS; i++) {
      const body = ctx.bodies.add('nugget', AWAY);
      this.gold.push(body);
      this.bury(ctx, body);
    }
    this.yowie = ctx.bodies.ensure('yowie', AWAY);
    const lair = this.somewhere(ctx, 34) ?? vec3(this.camp.x + 30, this.camp.y, this.camp.z);
    ctx.bodies.place(this.yowie, vec3(lair.x, lair.y + YOWIE_MIDDLE, lair.z));
    this.calm();
    players.forEach((p) => this.enter(ctx, p));
    this.headline = `Grab the gold and carry ${this.goal} back to camp`;
  }

  private enter(ctx: ModeContext, player: PlayerState): void {
    player.role = 'survivor';
    player.roleTicks = 0;
    ctx.respawn(player, 'lobby');
  }

  private calm(): void {
    this.keen = 'prowl';
    this.prey = null;
    this.goingTo = null;
    this.lostFor = 0;
  }

  protected override onPlaying(ctx: ModeContext): void {
    const up: PlayerState[] = [];
    for (const p of activePlayers(ctx)) {
      p.roleTicks++;
      const left = this.caught.get(p.id);
      if (left !== undefined) {
        if (left > 1) this.caught.set(p.id, left - 1);
        else {
          this.caught.delete(p.id);
          p.role = 'survivor';
          ctx.events.emit('roleChange', p.id, p.position, ctx.tick, 0, { data: 'survivor' });
        }
        p.gadgets.frozen = Math.max(p.gadgets.frozen, left > 1 ? ctx.dt * 2 : 0);
        continue;
      }
      if (!p.alive || p.role !== 'survivor') continue;
      this.entry(p.id).survivalTicks++;
      up.push(p);
    }
    this.listen(ctx, up);
    this.prowl(ctx, up);
    this.weigh(ctx);
    if (this.home >= this.goal) {
      this.finish(ctx, 'hauled');
      return;
    }
    // What there is to do stays up long enough to be read.
    if (this.roundTicks % 60 === 0 && this.roundTicks > 6 * 60) {
      const lead = this.keen === 'chase' ? 'It has seen someone! ' : this.keen === 'seek' ? 'It heard that. ' : '';
      this.headline = `${lead}${this.home} of ${this.goal} home`;
    }
  }

  /** Gold inside the camp's ring is home, carried or thrown. */
  private weigh(ctx: ModeContext): void {
    for (const body of this.gold) {
      if (Math.hypot(body.position.x - this.camp.x, body.position.z - this.camp.z) > CAMP_RADIUS || Math.abs(body.position.y - this.camp.y) > 3) continue;
      const by = body.holder ?? body.lastTouchedBy;
      this.home++;
      if (by && ctx.players.has(by)) {
        const entry = this.entry(by);
        entry.score += NUGGET_SCORE;
        entry.tags++;
      }
      ctx.events.emit('goal', by ?? 'system', body.position, ctx.tick, this.home, { data: 'gold' });
      this.bury(ctx, body);
    }
  }

  private listen(ctx: ModeContext, up: PlayerState[]): void {
    const it = this.yowie;
    if (!it) return;
    let best: Vec3 | null = null;
    let nearest = Infinity;
    const hear = (at: Vec3, carries: number): void => {
      const d = Math.hypot(at.x - it.position.x, at.z - it.position.z);
      if (d > carries || d >= nearest) return;
      nearest = d;
      best = { ...at };
    };
    for (const p of up) {
      if (p.voiceLevel > LOUD_VOICE) hear(p.position, HEARING.voice * Math.min(1, 0.5 + p.voiceLevel));
      if (pounding(p)) hear(p.position, HEARING.sprint);
      if (p.grounded && (this.falling.get(p.id) ?? 0) < -LOUD_LANDING) hear(p.position, HEARING.landing);
      this.falling.set(p.id, p.grounded ? 0 : p.velocity.y);
    }
    for (const g of this.gold) if (!g.holder && !g.sleeping && Math.hypot(g.velocity.x, g.velocity.y, g.velocity.z) > 5) hear(g.position, HEARING.gold);
    if (!best || this.keen === 'chase') return;
    if (this.keen === 'prowl') ctx.events.emit('checkpoint', 'system', it.position, ctx.tick, 0, { data: 'heard' });
    this.keen = 'seek';
    this.goingTo = best;
  }

  private prowl(ctx: ModeContext, up: PlayerState[]): void {
    const it = this.yowie;
    if (!it) return;
    let seen: PlayerState | null = null;
    let nearest = SIGHT;
    for (const p of up) {
      // Camp has a fire, and it will not come to it.
      if (this.atCamp(p.position)) continue;
      const d = Math.hypot(p.position.x - it.position.x, p.position.z - it.position.z);
      if (d < nearest && this.sees(ctx, it, p)) [nearest, seen] = [d, p];
    }
    if (seen) {
      if (this.keen !== 'chase') ctx.events.emit('checkpoint', 'system', it.position, ctx.tick, 0, { data: 'seen' });
      this.keen = 'chase';
      this.prey = seen.id;
      this.lostFor = 0;
      this.goingTo = { ...seen.position };
      if (nearest < REACH && Math.abs(seen.position.y - (it.position.y - YOWIE_MIDDLE)) < 1.8) {
        this.take(ctx, seen);
        return;
      }
    } else if (this.keen === 'chase') {
      this.lostFor += ctx.dt;
      const prey = this.prey ? ctx.players.get(this.prey) : undefined;
      // It has your heels for a moment after a corner, and then only where it saw you last.
      if (prey && this.lostFor < 0.6 && !this.atCamp(prey.position)) this.goingTo = { ...prey.position };
      if (this.lostFor > MEMORY || !prey) this.calm();
    }

    const running = this.prey ? ctx.players.get(this.prey) : undefined;
    this.flight = running ? Math.max(Math.hypot(running.velocity.x, running.velocity.z), this.flight - ctx.dt * 1.5) : 0;
    if (!this.goingTo) this.goingTo = this.somewhere(ctx, 12);
    const to = this.goingTo;
    if (!to) return;
    const dx = to.x - it.position.x;
    const dz = to.z - it.position.z;
    const far = Math.hypot(dx, dz);
    if (far < 1.2 || this.stuck > 1.5) {
      if (this.keen !== 'chase') this.calm();
      this.goingTo = null;
      this.stuck = 0;
      return;
    }
    const pace = this.keen === 'chase' ? Math.min(CHASE_SPEED, Math.max(CHASE_LEAST, this.flight * CHASE_SHARE)) : this.keen === 'seek' ? SEEK_SPEED : PROWL_SPEED;
    this.walk(ctx, it, Math.atan2(dx, dz), pace);
  }

  /** One step the way it wants to go, or as near to it as there is room for. */
  private walk(ctx: ModeContext, it: Body, want: number, pace: number): void {
    const feet = it.position.y - YOWIE_MIDDLE;
    const step = pace * ctx.dt;
    for (const turn of [0, 0.5, 1, 1.5, 2, -0.5, -1, -1.5, -2, 2.7]) {
      const yaw = want + turn * this.side;
      const [sx, sz] = [Math.sin(yaw), Math.cos(yaw)];
      // Room for its chest a stride on, and ground there it can step up to or down from.
      _from.x = it.position.x;
      _from.y = feet + 1.1;
      _from.z = it.position.z;
      _dir.x = sx;
      _dir.y = 0;
      _dir.z = sz;
      if (ctx.world.raycast(_ray, _from, _dir, 1.1).hit) continue;
      const x = it.position.x + sx * step;
      const z = it.position.z + sz * step;
      const ahead = this.ground(ctx, it.position.x + sx * 0.6, feet + 1, it.position.z + sz * 0.6);
      const under = this.ground(ctx, x, feet + 1, z);
      if (ahead === null || under === null || Math.abs(ahead - feet) > 0.95 || Math.hypot(x - this.camp.x, z - this.camp.z) < CAMP_RADIUS + 2) continue;
      if (turn < 0) this.side = -this.side;
      it.velocity.x = sx * pace;
      it.velocity.z = sz * pace;
      it.position.x = x;
      it.position.z = z;
      it.position.y += (under + YOWIE_MIDDLE - it.position.y) * Math.min(1, ctx.dt * 14);
      this.stuck = Math.abs(turn) > 1.2 ? this.stuck + ctx.dt : Math.max(0, this.stuck - ctx.dt * 0.5);
      return;
    }
    this.stuck += ctx.dt * 3;
  }

  private take(ctx: ModeContext, p: PlayerState): void {
    ctx.bodies.release(p.id);
    ctx.events.emit('tag', 'system', p.position, ctx.tick, 0, { otherId: p.id });
    this.caught.set(p.id, Math.round(CAUGHT_SECONDS / ctx.dt));
    ctx.respawn(p, 'lobby');
    p.role = 'spectator';
    ctx.events.emit('roleChange', p.id, p.position, ctx.tick, 0, { data: 'spectator' });
    this.headline = `It got ${p.name}`;
    this.calm();
    // It has what it came for: somewhere else next, not the same spot.
    this.goingTo = this.somewhere(ctx, 25);
  }

  private atCamp(p: Vec3): boolean {
    return Math.hypot(p.x - this.camp.x, p.z - this.camp.z) < CAMP_RADIUS + 2;
  }

  private sees(ctx: ModeContext, it: Body, p: PlayerState): boolean {
    _from.x = it.position.x;
    _from.y = it.position.y + 0.9;
    _from.z = it.position.z;
    _dir.x = p.position.x - _from.x;
    _dir.y = p.position.y + p.height * 0.7 - _from.y;
    _dir.z = p.position.z - _from.z;
    const d = Math.hypot(_dir.x, _dir.y, _dir.z) || 1;
    _dir.x /= d;
    _dir.y /= d;
    _dir.z /= d;
    return !ctx.world.raycast(_ray, _from, _dir, d).hit;
  }

  private ground(ctx: ModeContext, x: number, y: number, z: number): number | null {
    _from.x = x;
    _from.y = y;
    _from.z = z;
    ctx.world.raycast(_ray, _from, DOWN, 3.2);
    return _ray.hit && _ray.normal.y > 0.7 && !(_ray.surface.flags & SurfaceFlags.Water) ? _ray.point.y : null;
  }

  /** Open ground on camp's level, at least so far from camp, that nothing of a mode's stands on. */
  private somewhere(ctx: ModeContext, from: number): Vec3 | null {
    const reach = ctx.level.playRadius * 0.7;
    const inside = (x: number, z: number, x0: number, x1: number, z0: number, z1: number): boolean => x > x0 - 1 && x < x1 + 1 && z > z0 - 1 && z < z1 + 1;
    for (let tries = 0; tries < 60; tries++) {
      const a = ctx.rand.range(0, Math.PI * 2);
      const r = Math.sqrt(ctx.rand.range((from / reach) ** 2, 1)) * reach;
      const x = this.camp.x + Math.sin(a) * r;
      const z = this.camp.z + Math.cos(a) * r;
      const y = this.ground(ctx, x, this.camp.y + 1.3, z);
      if (y === null || Math.abs(y - this.camp.y) > 1.2) continue;
      if ((ctx.level.pools ?? []).some((p) => inside(x, z, p.minX, p.maxX, p.minZ, p.maxZ))) continue;
      if ((ctx.level.arenas ?? []).some((c) => Math.hypot(c.center.x - x, c.center.z - z) < c.radius + 2.5)) continue;
      // Room round it to stand and pick it up.
      if (ctx.world.solidClearance(vec3(x, y + 0.8, z), 0.7) < 0.6) continue;
      return vec3(x, y, z);
    }
    return null;
  }

  private bury(ctx: ModeContext, body: Body): void {
    const at = this.somewhere(ctx, NEAREST_GOLD) ?? vec3(this.camp.x + NEAREST_GOLD, this.camp.y, this.camp.z);
    ctx.bodies.place(body, vec3(at.x, at.y + 0.2, at.z), vec3(at.x, at.y + 0.2, at.z));
    body.lastTouchedBy = null;
  }

  /** Bots go for the nearest gold nobody nearer is after, and home with it. */
  objectiveFor(player: PlayerState): Objective | null {
    if (this.phase !== 'playing' || player.role !== 'survivor') return null;
    if (this.gold.some((g) => g.holder === player.id)) return { ...this.camp, hold: true, quiet: true };
    let best: Body | null = null;
    let nearest = Infinity;
    const order = [...this.roster.keys()].indexOf(player.id);
    this.gold.forEach((g, i) => {
      if (g.holder) return;
      const d = Math.hypot(g.position.x - player.position.x, g.position.z - player.position.z) + (i % Math.max(1, this.roster.size) === order ? 0 : 14);
      if (d < nearest) [nearest, best] = [d, g];
    });
    if (!best) return null;
    const { position } = best as Body;
    const near = Math.hypot(position.x - player.position.x, position.z - player.position.z) < 1.5;
    // Closed on the way in and opened again if it missed: a grab is a press.
    return { ...position, arrive: true, hold: near && this.roundTicks % 20 < 12, quiet: true };
  }

  protected override finish(ctx: ModeContext, reason: string): void {
    super.finish(ctx, reason);
    if (this.phase !== 'ended') return;
    for (const body of this.gold) ctx.bodies.place(body, AWAY, AWAY);
    if (this.yowie) ctx.bodies.place(this.yowie, AWAY);
  }

  protected override extraState(): Partial<ModeStateView> {
    if (this.phase !== 'playing') return {};
    return { markers: [{ kind: 'hill', x: this.camp.x, y: this.camp.y, z: this.camp.z, radius: CAMP_RADIUS }] };
  }

  protected override computeWinners(ctx: ModeContext): string[] {
    return this.home >= this.goal ? activePlayers(ctx).map((p) => p.id) : [];
  }

  protected override winnerHeadline(): string {
    return this.home >= this.goal ? `All ${this.goal} home. You did it` : `${this.home} of ${this.goal}: the dark keeps the rest`;
  }

  protected override onLateJoin(ctx: ModeContext, player: PlayerState): void {
    this.enter(ctx, player);
  }
}

registerMode(NIGHT_HAUL_DEF, (def) => new NightHaulMode(def));
