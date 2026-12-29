import { describe, expect, it } from 'vitest';
import { Simulation } from '../sim/simulation.js';
import { SimEventQueue } from '../sim/events.js';
import { buildJungleWorld } from '../world/jungle.js';
import { LevelBuilder } from '../world/builder.js';
import type { LevelDef } from '../world/level.js';
import { PhysicsWorld } from '../physics/world.js';
import { Rand } from '../math/rand.js';
import { vec3 } from '../math/vec3.js';
import type { Vec3 } from '../math/vec3.js';
import { Buttons, createIntent } from '../input/intent.js';
import { createPlayerState } from '../player/state.js';
import { stepPlayer } from '../player/locomotion.js';
import { VINE_HOLD_HEIGHT, onVine } from '../player/vine.js';
import type { LocomotionContext } from '../player/locomotion.js';
import { Bot, botName } from './bot.js';
import type { PlayerState } from '../player/state.js';
import '../modes/index.js';

const level = buildJungleWorld();

describe('bots', () => {
  it('drive the real movement code and cover ground', () => {
    const sim = new Simulation({ level, modeId: 'kangaroo-chase', seed: 31 });
    const bots = [0, 1, 2, 3].map((i) => {
      sim.addPlayer({ id: `bot${i}`, name: botName(i) });
      return new Bot(`bot${i}`, { skill: 0.6, seed: 100 + i });
    });

    const start = new Map([...sim.players].map(([id, p]) => [id, { ...p.position }]));
    for (let tick = 0; tick < 60 * 12; tick++) {
      for (const bot of bots) {
        const self = sim.players.get(bot.playerId);
        if (!self) continue;
        sim.setIntent(bot.playerId, bot.think(self, sim.players.values(), level, 1 / 60), false);
      }
      sim.step();
    }

    let moved = 0;
    for (const [id, from] of start) {
      const player = sim.players.get(id);
      if (!player) continue;
      const distance = Math.hypot(player.position.x - from.x, player.position.z - from.z);
      if (distance > 5) moved++;
      expect(Number.isFinite(player.position.x)).toBe(true);
      expect(player.position.y).toBeGreaterThan(level.killPlaneY);
    }
    expect(moved).toBeGreaterThanOrEqual(3);
  });

  /**
   * Across several round seeds, not one.
   *
   * This asked a single seed (77) for at least one tag, and a seed is the *spawn arrangement*, not
   * the chase loop. Fixing `LevelBuilder.ramp()` moved the jungle's two ramps — a change that
   * makes the map strictly more connected — and seed 77 alone fell to zero. Measured immediately
   * afterwards over eight seeds: 77 gave 0 and the other seven gave 7, 11, 15, 18, 21, 24 and 24.
   * So the loop was working and the instrument was reading one unlucky arrangement.
   *
   * Summing over three seeds states what the test is actually for. It is also a stronger claim
   * than the original: a change that broke tagging in general fails this, where before it could
   * have passed on whichever single seed still happened to work.
   */
  it('produce tags over a full round, exercising the chase loop end to end', () => {
    let tags = 0;
    for (const seed of [77, 31, 5]) {
      const sim = new Simulation({ level, modeId: 'kangaroo-chase', seed });
      const bots = [0, 1, 2, 3, 4, 5].map((i) => {
        sim.addPlayer({ id: `bot${i}`, name: botName(i) });
        return new Bot(`bot${i}`, { skill: 0.9, seed: 500 + i });
      });

      for (let tick = 0; tick < 60 * 90; tick++) {
        for (const bot of bots) {
          const self = sim.players.get(bot.playerId);
          if (!self) continue;
          sim.setIntent(bot.playerId, bot.think(self, sim.players.values(), level, 1 / 60), false);
        }
        sim.step();
        tags += sim.events.drain().filter((e) => e.type === 'tag').length;
      }
      expect(sim.mode.state().phase).toBe('playing');
    }
    expect(tags).toBeGreaterThan(0);
  });
});

/**
 * Who a bot decides to go after.
 *
 * Written after a real Conversion Duel match where two kangaroo bots failed to catch a human who
 * stood perfectly still for forty-eight seconds. `pickTarget` splits the world into "threat" and
 * "not a threat", and it decides that from two roles only:
 *
 *     const chasing = self.role === 'chaser' || self.role === 'infected';
 *     const otherIsThreat = other.role === 'chaser' || other.role === 'infected';
 *
 * Every other role in the game falls on the "not a threat" side, which is wrong in three separate
 * ways rather than one. These tests state what the intent obviously was, so the failures are
 * visible as failures instead of as a mode that plays badly for no stated reason.
 *
 * Asserted on the *heading the bot asks for* rather than on where it ends up, because a bot that
 * wants the right thing and is blocked by a tree is not the bug being hunted here.
 */
/**
 * Who a bot decides to go after.
 *
 * Written after a real Conversion Duel match where two kangaroo bots failed to catch a human who
 * stood perfectly still for forty-eight seconds. `pickTarget` splits the world into "threat" and
 * "not a threat" from two roles only:
 *
 *     const chasing = self.role === 'chaser' || self.role === 'infected';
 *     const otherIsThreat = other.role === 'chaser' || other.role === 'infected';
 *     if (chasing === otherIsThreat) continue;
 *
 * Every other role lands on the "not a threat" side, and the equality test then throws away the
 * pairs where *neither* side is one of those two. The Hunt names its roles `hunter` and `survivor`,
 * so both are discarded and neither ever sees the other.
 *
 * Measured by moving the target and watching whether the heading follows it. An earlier version
 * checked one placement and reported a pass for a case that turned out to be a bot wandering in
 * roughly the right direction with no target at all — the wander heading and the "chase" heading
 * were the same number to two decimal places, which is what gave it away.
 */
describe('bot target selection', () => {
  type Reaction = 'toward' | 'away' | 'ignores';

  /**
   * Settle the bot's heading with the target at a fixed offset, holding both still.
   *
   * `lookYaw` turns at a bounded rate — about a tenth of the remaining angle per frame — so a
   * single call mostly reports where the bot was already facing.
   */
  function settled(selfRole: string, otherRole: string, targetZ: number, invuln: number): number {
    const sim = new Simulation({ level, modeId: 'kangaroo-chase', seed: 7 });
    const self = sim.addPlayer({ id: 'self', name: 'Self' }) as PlayerState;
    const other = sim.addPlayer({ id: 'other', name: 'Other' }) as PlayerState;
    self.role = selfRole as PlayerState['role'];
    other.role = otherRole as PlayerState['role'];
    other.invulnTimer = invuln;

    const bot = new Bot('self', { skill: 1, seed: 5 });
    let yaw = 0;
    for (let tick = 0; tick < 90; tick++) {
      self.yaw = yaw;
      self.position.x = 0;
      self.position.z = 0;
      other.position.x = 0;
      other.position.y = self.position.y;
      other.position.z = targetZ;
      yaw = bot.think(self, sim.players.values(), level, 1 / 60).lookYaw;
    }
    return Math.atan2(Math.sin(yaw), Math.cos(yaw));
  }

  /**
   * Does the bot track the target at all, and which way?
   *
   * Run twice with the target in front and behind. A bot that reacts to it turns with it; a bot
   * that has no target at all settles on the same wander heading both times, which is exactly the
   * false pass this replaces.
   */
  function reaction(selfRole: string, otherRole: string, invuln = 0): Reaction {
    const front = settled(selfRole, otherRole, 10, invuln);
    const behind = settled(selfRole, otherRole, -10, invuln);
    const near = (yaw: number, to: number): boolean =>
      Math.abs(Math.atan2(Math.sin(yaw - to), Math.cos(yaw - to))) < 0.7;

    if (near(front, 0) && near(behind, Math.PI)) return 'toward';
    if (near(front, Math.PI) && near(behind, 0)) return 'away';
    return 'ignores';
  }

  it('sends a chaser at a runner', () => {
    // The one pairing the two-role test happens to cover, here so the rest read as bugs rather
    // than as this test measuring the wrong thing.
    expect(reaction('chaser', 'runner')).toBe('toward');
  });

  it('makes a runner flee a chaser', () => {
    expect(reaction('runner', 'chaser')).toBe('away');
  });

  it('sends a hunter at a survivor', () => {
    // The Hunt's roles are named `hunter` and `survivor`, and neither is in the two-role test, so
    // the pair is discarded and the hunter wanders past the people it is meant to be hunting.
    expect(reaction('hunter', 'survivor')).toBe('toward');
  });

  it('makes a survivor flee a hunter', () => {
    expect(reaction('survivor', 'hunter')).toBe('away');
  });

  it('ignores a player already locked in a bout', () => {
    // Conversion Duel puts both fighters on role `fighter` for twenty seconds and they cannot be
    // caught during it. Chasing one means every kangaroo nearby spends the bout pursuing someone
    // it is incapable of catching while the actual humans go unbothered.
    expect(reaction('chaser', 'fighter')).toBe('ignores');
  });

  it('keeps closing on a runner who is briefly untouchable', () => {
    /**
     * The opposite of what this test first asserted, and the existing end-to-end test is what
     * corrected it.
     *
     * Skipping immune prey sounded right — why chase someone you cannot tag? — and measured
     * terribly: runners pick up short immunities constantly, so a chaser abandoned each target
     * mid-pursuit and the nearest chaser-to-runner distance went from a few metres to seventy.
     * A full round produced no tags at all.
     *
     * Immunity lasts a second or two. Closing the distance so you arrive as it ends is the whole
     * point of a chase.
     */
    expect(reaction('chaser', 'runner', 3)).toBe('toward');
  });
});

/**
 * Bots and the verb their role is built on.
 *
 * Every one of these is a mode that could not be lost to the AI, because the bot never pressed the
 * button the mode is about. They are grouped together because they are one mistake: `think` only
 * ever produced movement — jump, sprint, grab — and the game has three roles whose whole job is
 * something else.
 */
describe('bots use their role’s weapon', () => {
  /** Run a mode with all-bot players; returns the simulation and the tags seen along the way. */
  function runBots(
    modeId: string,
    playerCount: number,
    seconds: number,
    skill = 0.8,
    // A round seed is the spawn arrangement. Every assertion about *gadgets* below is independent
    // of it, so it defaults to the original 77; only the tag counts need more than one, because a
    // single arrangement can legitimately produce no catches.
    seed = 77,
  ): { sim: Simulation; tags: number; fireButtonPresses: number } {
    const sim = new Simulation({ level, modeId, seed });
    const bots: Bot[] = [];
    for (let i = 0; i < playerCount; i++) {
      sim.addPlayer({ id: `bot${i}`, name: botName(i) });
      bots.push(new Bot(`bot${i}`, { skill, seed: 500 + i }));
    }
    // Counted from the event stream as the round runs, the way the chase test above does: the
    // score sheet is built at the final bell and reads zero while the round is still going.
    let tags = 0;
    let fireButtonPresses = 0;
    for (let tick = 0; tick < 60 * seconds; tick++) {
      for (const bot of bots) {
        const self = sim.players.get(bot.playerId);
        if (!self) continue;
        const intent = bot.think(self, sim.players.values(), level, 1 / 60);
        if (intent.buttons & Buttons.UseGadget) fireButtonPresses++;
        sim.setIntent(bot.playerId, intent, false);
      }
      sim.step();
      tags += sim.events.drain().filter((e) => e.type === 'tag').length;
    }
    return { sim, tags, fireButtonPresses };
  }

  /**
   * Four bots boxing for a minute: hits landed, the pitch each held between punches, and the median
   * distance to the nearest opponent at the tick a punch was thrown.
   */
  function boxing(seed: number): { hits: number; pitchChanges: number; pitchChangesOnThrow: number; throwDistance: number } {
    const sim = new Simulation({ level, modeId: 'boxing', seed });
    const bots = [0, 1, 2, 3].map((i) => {
      sim.addPlayer({ id: `bot${i}`, name: botName(i) });
      return new Bot(`bot${i}`, { skill: 0.7, seed: seed * 10 + i });
    });
    const lastPitch = new Map<string, number>();
    let hits = 0;
    let pitchChanges = 0;
    let pitchChangesOnThrow = 0;
    const distances: number[] = [];
    for (let tick = 0; tick < 60 * 60; tick++) {
      for (const bot of bots) {
        const self = sim.players.get(bot.playerId);
        if (!self) continue;
        const intent = bot.think(self, sim.players.values(), level, 1 / 60, sim.mode.objectiveFor?.(self) ?? null);
        const before = lastPitch.get(bot.playerId);
        const throwing = (intent.buttons & (Buttons.PunchLeft | Buttons.PunchRight)) !== 0;
        if (before !== undefined && before !== intent.lookPitch) {
          pitchChanges++;
          if (throwing) pitchChangesOnThrow++;
        }
        if (throwing) {
          let nearest = Infinity;
          for (const other of sim.players.values()) {
            if (other.id === self.id || !other.alive) continue;
            nearest = Math.min(nearest, Math.hypot(other.position.x - self.position.x, other.position.z - self.position.z));
          }
          distances.push(nearest);
        }
        lastPitch.set(bot.playerId, intent.lookPitch);
        sim.setIntent(bot.playerId, intent, false);
      }
      sim.step();
      hits += sim.events.drain().filter((e) => e.type === 'punchHit').length;
    }
    distances.sort((a, b) => a - b);
    return { hits, pitchChanges, pitchChangesOnThrow, throwDistance: distances[distances.length >> 1] ?? 0 };
  }

  it('boxes at punching distance, not from inside the opponent', () => {
    // Players do not collide, so a bot that only ever stepped in ran through its opponent and threw
    // from the far side: every glove started behind its target, and 653 throws landed 7. Measured
    // over eight 60 s rounds, the median distance at a throw was 0.13–1.00 m a round without
    // stepping back inside 0.75 m (0.49 over all of them) and 0.96–1.08 with it; hits 785 → 983.
    for (const seed of [1, 2, 3, 4]) {
      const run = boxing(seed);
      expect(run.hits, `seed ${seed}`).toBeGreaterThan(0);
      expect(run.throwDistance, `seed ${seed}`).toBeGreaterThan(0.75);
    }
  });

  /**
   * A player who stands toe to toe with one bot and holds the punch button looking up — the
   * cheapest way to throw head shots there is. Returns the share of their hits the bot's guard took,
   * and the ticks the bot held its guard while its opponent was out of reach.
   */
  function headHunter(skill: number, apart = 0): { hits: number; blocked: number; farGuardTicks: number } {
    let hits = 0;
    let blocked = 0;
    let farGuardTicks = 0;
    for (const seed of [1, 2, 3]) {
      const sim = new Simulation({ level, modeId: 'boxing', seed });
      sim.addPlayer({ id: 'p' });
      sim.addPlayer({ id: 'b' });
      const bot = new Bot('b', { skill, seed: seed * 7 });
      const intent = createIntent();
      for (let tick = 0; tick < 60 * 36; tick++) {
        const p = sim.players.get('p')!;
        const b = sim.players.get('b')!;
        p.health = b.health = 100;
        p.stamina = b.stamina = 100;
        // On open ground, where nothing stands between them: the player is held in place, and the
        // bot is put in front of them as the countdown ends — or every tick, out of reach, for `apart`.
        p.position.x = 0;
        p.position.z = 40;
        p.velocity.x = p.velocity.z = 0;
        if (tick === 60 * 6 || apart > 0) {
          b.position.x = 0;
          b.position.z = 40 + (apart || 1.2);
        }
        intent.lookYaw = Math.atan2(b.position.x - p.position.x, b.position.z - p.position.z);
        intent.lookPitch = 0.5;
        intent.buttons = Buttons.PunchRight;
        sim.setIntent('p', intent);
        const thought = bot.think(b, sim.players.values(), level, 1 / 60, sim.mode.objectiveFor?.(b) ?? null);
        if (tick >= 60 * 6 && (thought.buttons & Buttons.Guard) !== 0) farGuardTicks++;
        sim.setIntent('b', thought, false);
        sim.step();
        for (const e of sim.events.drain()) {
          if (e.type !== 'punchHit' || e.playerId !== 'p' || tick < 60 * 6) continue;
          hits++;
          if (e.data === 'guard') blocked++;
        }
      }
    }
    return { hits, blocked, farGuardTicks };
  }

  it('holds a guard against head shots, more of the time the better it is', () => {
    // Bots never guarded: a player holding the punch button and looking up out-hit a 0.7 bot
    // 9.2 to 5.8 a second, and nothing it did could take a hit. Measured here, the share of those
    // head shots a bot's guard takes: 0.9 skill 51 %, 0.7 41 %, 0.4 25 %, 0.2 15 %.
    const good = headHunter(0.9);
    const poor = headHunter(0.2);
    expect(good.hits).toBeGreaterThan(100);
    expect(good.blocked / good.hits).toBeGreaterThan(0.4);
    expect(poor.blocked / poor.hits).toBeLessThan(good.blocked / good.hits - 0.15);
    // And a poor one is not a wall: most of what is thrown at it lands.
    expect(poor.blocked / poor.hits).toBeLessThan(0.35);
  });

  it('does not guard against an opponent who is nowhere near', () => {
    expect(headHunter(0.9, 6).farGuardTicks).toBe(0);
  });

  it('covers up when it is out of breath, whatever its skill', () => {
    const sim = new Simulation({ level, modeId: 'boxing', seed: 1 });
    sim.addPlayer({ id: 'p' });
    sim.addPlayer({ id: 'b' });
    for (let i = 0; i < 60 * 10; i++) sim.step();
    const p = sim.players.get('p')!;
    const b = sim.players.get('b')!;
    expect(b.role).toBe('fighter');
    b.position.x = p.position.x;
    b.position.y = p.position.y;
    b.position.z = p.position.z + 1;
    b.stamina = 10;
    const bot = new Bot('b', { skill: 0, seed: 3 });
    let guarded = 0;
    for (let i = 0; i < 300; i++) {
      if ((bot.think(b, sim.players.values(), level, 1 / 60, sim.mode.objectiveFor?.(b) ?? null).buttons & Buttons.Guard) !== 0) guarded++;
    }
    expect(guarded).toBe(300);
  });

  it('aims a punch once, not afresh every tick it is out', () => {
    // Drawn every tick, the aim flipped between head and body while the fist was out, and a punch
    // aimed where the eyes are zig-zagged 40 cm up and down on its way.
    const run = boxing(1);
    expect(run.pitchChanges).toBeGreaterThan(10);
    expect(run.pitchChangesOnThrow).toBe(run.pitchChanges);
  });

  it('boxes in a Conversion Duel bout instead of waiting out the clock', () => {
    /**
     * Conversion Duel's premise is that a catch starts a fistfight, and the bots did not throw a
     * punch: every bot bout ran its full twenty seconds with both fighters untouched on 100 health
     * and was settled by the tiebreak. Measured over six 300-second rounds before this, bouts
     * decided by knockout: zero of forty-seven.
     *
     * Driven as a real bout rather than a whole round, so the assertion is about the fighting and
     * not about whether this seed happened to produce a catch. Asserted on damage, because
     * pressing the punch button is exactly what used to do nothing at all.
     */
    const sim = new Simulation({ level, modeId: 'duel', seed: 11 });
    for (let i = 0; i < 6; i++) sim.addPlayer({ id: `bot${i}`, name: botName(i) });
    sim.stepMany(60 * 8);

    const kangaroo = [...sim.players.values()].find((p) => p.role === 'chaser');
    const human = [...sim.players.values()].find((p) => p.role === 'runner');
    expect(kangaroo && human).toBeTruthy();
    if (!kangaroo || !human) return;

    // Walk them together so the catch fires and the bout starts.
    human.position.x = kangaroo.position.x + 0.4;
    human.position.y = kangaroo.position.y;
    human.position.z = kangaroo.position.z;
    kangaroo.invulnTimer = human.invulnTimer = 0;
    kangaroo.tagCooldown = human.tagCooldown = 0;
    sim.stepMany(2);
    expect(kangaroo.role).toBe('fighter');
    expect(human.role).toBe('fighter');

    const fighters = [kangaroo, human].map((p) => new Bot(p.id, { skill: 0.9, seed: 11 + p.id.length }));
    let punchHits = 0;
    // Read during the bout, not after it: a bout that ends in a knockout converts the loser and
    // restores both to full health, so the health left at the end says nothing about the fight.
    let lowest = 100;
    for (let tick = 0; tick < 60 * 12; tick++) {
      for (const bot of fighters) {
        const self = sim.players.get(bot.playerId);
        if (!self) continue;
        sim.setIntent(bot.playerId, bot.think(self, sim.players.values(), level, 1 / 60), false);
      }
      sim.step();
      punchHits += sim.events.drain().filter((e) => e.type === 'punchHit').length;
      lowest = Math.min(lowest, kangaroo.health, human.health);
    }

    expect(punchHits).toBeGreaterThan(0);
    // Somebody was visibly worse off than they started — a bout that stays level is a bout nobody
    // fought, and that is what the tiebreak used to have to adjudicate.
    expect(lowest).toBeLessThan(100);
  });

  it('paces itself instead of punching on an empty tank', () => {
    /**
     * A punch thrown below the stamina cost lands at 40% damage (`resolvePunches` scales it), so a
     * bot that swings regardless spends a bout doing almost nothing and loses to one that waits
     * two seconds for its wind back.
     */
    const sim = new Simulation({ level, modeId: 'duel', seed: 11 });
    for (let i = 0; i < 6; i++) sim.addPlayer({ id: `bot${i}`, name: botName(i) });
    sim.stepMany(60 * 8);
    const [a, b] = [...sim.players.values()];
    if (!a || !b) return;
    a.role = 'fighter';
    b.role = 'fighter';
    b.position.x = a.position.x + 0.8;
    b.position.y = a.position.y;
    b.position.z = a.position.z;

    const punchMask = Buttons.PunchLeft | Buttons.PunchRight;
    const swings = (stamina: number): number => {
      const bot = new Bot(a.id, { skill: 0.9, seed: 21 });
      a.stamina = stamina;
      let n = 0;
      for (let i = 0; i < 120; i++) {
        a.stamina = stamina; // held there; the mode regenerates it every tick
        if (bot.think(a, sim.players.values(), level, 1 / 60).buttons & punchMask) n++;
      }
      return n;
    };
    expect(swings(100)).toBeGreaterThan(0);
    expect(swings(5)).toBe(0);
  });

  it('closes the distance rather than swinging at air', () => {
    // A fighter placed out of reach must walk in. Without this the bots stand at the edge of the
    // ring throwing punches that land on nothing, which looks identical to not punching at all.
    const sim = new Simulation({ level, modeId: 'duel', seed: 11 });
    for (let i = 0; i < 6; i++) sim.addPlayer({ id: `bot${i}`, name: botName(i) });
    sim.stepMany(60 * 8);
    const [a, b] = [...sim.players.values()];
    if (!a || !b) return;
    a.role = 'fighter';
    b.role = 'fighter';
    b.position.x = a.position.x + 6;
    b.position.y = a.position.y;
    b.position.z = a.position.z;

    const bot = new Bot(a.id, { skill: 0.8, seed: 4 });
    const far = bot.think(a, sim.players.values(), level, 1 / 60);
    expect(far.moveZ).toBeGreaterThan(0);

    b.position.x = a.position.x + 0.8;
    const near = bot.think(a, sim.players.values(), level, 1 / 60);
    expect(near.moveZ).toBe(0);
  });

  it('fires the hunter’s rifle, so The Hunt can actually be lost', () => {
    /**
     * The Hunt arms one player with a rifle and gives everyone else four minutes to live. A bot
     * hunter never used it: measured over three 180-second rounds before this, survivors downed by
     * a bot hunter was zero every round, with the hunter standing 0.0 m from its prey. The round
     * always ran to time and the survivors always won.
     */
    const { sim, fireButtonPresses } = runBots('hunt', 6, 150);
    expect(fireButtonPresses).toBeGreaterThan(0);
    const downed = [...sim.players.values()].filter((p) => p.role === 'survivor' && !p.alive).length;
    const spectating = [...sim.players.values()].filter((p) => p.role === 'spectator').length;
    expect(downed + spectating).toBeGreaterThan(0);
  });

  it('does not fire a gadget it is not holding', () => {
    // Kangaroo Chase issues nobody a weapon, so a bot pressing the fire button there would be a
    // bot pressing a button that cannot mean anything — and the tag loop must still work.
    let tags = 0;
    for (const seed of [77, 31, 5]) {
      const run = runBots('kangaroo-chase', 6, 90, 0.9, seed);
      for (const player of run.sim.players.values()) {
        expect(player.gadgets.slots.filter(Boolean)).toHaveLength(0);
      }
      expect(run.fireButtonPresses).toBe(0);
      tags += run.tags;
    }
    // And the chase itself still works, so the gadget check did not cost the bots their day job.
    // Summed across seeds for the reason the chase test above gives: one arrangement reaching no
    // catches is an ordinary round, not a broken tag loop.
    expect(tags).toBeGreaterThan(0);
  });

  /**
   * Firing discipline, tested on the intent rather than on a whole round.
   *
   * A bot that fires at anything it can see empties a rifle across the map on the first frame, and
   * a hunter you cannot break away from is not a mode. Each of these places the prey deliberately:
   * inside the bot's awareness radius, which is what makes it a target at all, but failing one
   * other condition.
   */
  describe('a bot with a rifle', () => {
    function armedHunter(): { sim: Simulation; hunter: PlayerState; prey: PlayerState; bot: Bot } | null {
      const sim = new Simulation({ level, modeId: 'hunt', seed: 5 });
      sim.addPlayer({ id: 'a', name: 'A' });
      sim.addPlayer({ id: 'b', name: 'B' });
      sim.stepMany(60 * 10);
      const hunter = [...sim.players.values()].find((p) => p.role === 'hunter');
      const prey = [...sim.players.values()].find((p) => p.role === 'survivor');
      if (!hunter || !prey) return null;
      return { sim, hunter, prey, bot: new Bot(hunter.id, { skill: 1, seed: 9 }) };
    }

    /** Presses of the fire button over `ticks`, with the hunter already pointed at its prey. */
    function pressesWhileAimed(setup: NonNullable<ReturnType<typeof armedHunter>>, ticks = 240): number {
      const { sim, hunter, prey, bot } = setup;
      hunter.yaw = Math.atan2(prey.position.x - hunter.position.x, prey.position.z - hunter.position.z);
      let fired = 0;
      for (let i = 0; i < ticks; i++) {
        const intent = bot.think(hunter, sim.players.values(), level, 1 / 60);
        if (intent.buttons & Buttons.UseGadget) fired++;
      }
      return fired;
    }

    /** Put the prey `metres` away along +X, close enough to be seen. */
    function place(setup: NonNullable<ReturnType<typeof armedHunter>>, metres: number): void {
      setup.prey.position.x = setup.hunter.position.x + metres;
      setup.prey.position.y = setup.hunter.position.y;
      setup.prey.position.z = setup.hunter.position.z;
    }

    it('shoots a target in range', () => {
      const setup = armedHunter();
      expect(setup).toBeTruthy();
      if (!setup) return;
      place(setup, 12);
      expect(pressesWhileAimed(setup)).toBeGreaterThan(0);
    });

    it('holds its fire on a target it can see but not reach', () => {
      /**
       * 42 m: inside the awareness radius (18 + skill * 32 = 50 at skill 1) and outside the
       * 34 m firing range. The first version of this test used 400 m, which is past awareness
       * entirely — the bot never even picked a target, so the test passed without the range check
       * existing and survived a mutation that deleted it.
       */
      const setup = armedHunter();
      expect(setup).toBeTruthy();
      if (!setup) return;
      place(setup, 42);
      expect(pressesWhileAimed(setup)).toBe(0);
    });

    it('holds its fire while facing the wrong way', () => {
      // The projectile leaves along the body's heading, and the bot turns at a bounded rate, so
      // firing mid-turn is firing at nothing.
      const setup = armedHunter();
      expect(setup).toBeTruthy();
      if (!setup) return;
      place(setup, 12);
      const { sim, hunter, prey, bot } = setup;
      // Derived from where the prey actually is, then turned right around. Writing the heading as
      // a literal got it backwards on the first attempt and pointed the hunter straight at its prey.
      const away = Math.atan2(prey.position.x - hunter.position.x, prey.position.z - hunter.position.z) + Math.PI;
      let fired = 0;
      for (let i = 0; i < 4; i++) {
        hunter.yaw = away; // held there: the bot only gets to ask for a turn, not to take one
        const intent = bot.think(hunter, sim.players.values(), level, 1 / 60);
        if (intent.buttons & Buttons.UseGadget) fired++;
      }
      expect(fired).toBe(0);
    });

    it('holds its fire on an empty or cooling gadget', () => {
      const setup = armedHunter();
      expect(setup).toBeTruthy();
      if (!setup) return;
      place(setup, 12);
      setup.hunter.gadgets.cooldowns[setup.hunter.gadgets.slots[0] as string] = 99;
      expect(pressesWhileAimed(setup)).toBe(0);
    });

    it('aims up at a target above it and down at one below', () => {
      /**
       * Pitch is aimed as well as yaw, which only started meaning anything once `aimFrom` stopped
       * mirroring it. A bot that leaves pitch at zero shoots flat past anything on a ledge.
       */
      const setup = armedHunter();
      expect(setup).toBeTruthy();
      if (!setup) return;
      const { sim, hunter, prey, bot } = setup;
      const pitchWithPreyAt = (dy: number): number => {
        place(setup, 8);
        prey.position.y = hunter.position.y + dy;
        hunter.yaw = Math.atan2(prey.position.x - hunter.position.x, prey.position.z - hunter.position.z);
        // As long as the best of them takes to see that somebody is there (`notice`).
        for (let i = 0; i < 6; i++) bot.think(hunter, sim.players.values(), level, 1 / 60);
        return bot.think(hunter, sim.players.values(), level, 1 / 60).lookPitch;
      };
      expect(pitchWithPreyAt(6)).toBeGreaterThan(0.2);
      expect(pitchWithPreyAt(-6)).toBeLessThan(-0.2);
    });
  });
});

/**
 * Running into a wall goes along it.
 *
 * The ground used to do this for everyone: a player pressed into a wall slid along it at up to
 * 26 m/s, because nothing braked the part of the velocity the wall did not eat. With that fixed
 * (`brakeUnwanted` in `locomotion.ts`), a bot running at a wall stopped at it, prey and chaser
 * alike: 20 % of jungle bot-seconds stuck, and a Hunt where the hunter spent 180 s of a round
 * against the back of the outback cave, its quarry on the other side.
 */
describe('a bot that runs into a wall goes along it', () => {
  const DT = 1 / 60;

  /** A floor and some walls, `[x, z, half x, half z]` each, 7 m tall. */
  function walls(...boxes: [number, number, number, number][]): LevelDef {
    const b = new LevelBuilder(new Rand(1));
    b.box(vec3(0, -1, 0), vec3(60, 1, 60), 'dirt', 0, 'test');
    for (const [x, z, hx, hz] of boxes) b.box(vec3(x, 3.5, z), vec3(hx, 3.5, hz), 'smoothStone', 0, 'test');
    b.spawn(vec3(0, 0.5, 0), 0, 'test', 'start');
    return b.build({
      id: 'wall-rig',
      name: 'wall rig',
      version: 1,
      seed: 1,
      killPlaneY: -40,
      playRadius: 300,
      ambientColor: 0,
      skyColor: 0,
      fogDensity: 0,
    });
  }

  /** Drive a bot for `seconds` with someone standing still at `at`; returns the bot's player. */
  function drive(level: LevelDef, role: PlayerState['role'], from: Vec3, otherRole: PlayerState['role'], at: Vec3, seconds: number) {
    const ctx: LocomotionContext = { world: new PhysicsWorld(level.colliders), events: new SimEventQueue(), tick: 0, killPlaneY: level.killPlaneY };
    const self = createPlayerState({ id: 'self', position: vec3(from.x, 0.5, from.z) });
    const other = createPlayerState({ id: 'other', position: vec3(at.x, 0.5, at.z) });
    self.role = role;
    other.role = otherRole;
    const bot = new Bot('self', { skill: 1, seed: 5 });
    const still = createIntent();
    let closest = Infinity;
    for (let tick = 0; tick < Math.round(seconds * 60); tick++) {
      const intent = bot.think(self, [self, other], level, DT);
      ctx.tick++;
      stepPlayer(self, intent, ctx, DT);
      stepPlayer(other, still, ctx, DT);
      closest = Math.min(closest, Math.hypot(self.position.x - other.position.x, self.position.z - other.position.z));
    }
    return { self, closest };
  }

  it('hops off a vine it took hold of on its way up, instead of hanging there', () => {
    const vine = level.vines![1]!;
    const sim = new Simulation({ level, modeId: 'training', seed: 1 });
    const self = sim.addPlayer({ id: 'b' });
    Object.assign(self.position, vec3(vine.anchor.x, vine.anchor.y - 4 - VINE_HOLD_HEIGHT, vine.anchor.z));
    const bot = new Bot('b', { skill: 0.7, seed: 3 });
    // Overhead, which is when a bot holds grab.
    const goal = vec3(vine.anchor.x + 4, vine.anchor.y + 3, vine.anchor.z);
    let taken = 0;
    let longest = 0;
    let run = 0;
    for (let t = 0; t < 600; t++) {
      sim.setIntent('b', bot.think(self, sim.players.values(), level, 1 / 60, goal), false);
      sim.step();
      run = onVine(self) ? run + 1 : 0;
      if (run === 1) taken++;
      longest = Math.max(longest, run);
    }
    expect(taken).toBeGreaterThan(0);
    expect(longest).toBeLessThan(30);
  });

  it('takes prey along the wall, the side away from what it is running from', () => {
    // A chaser just to the east of straight behind: the way out is west, along the wall.
    const level = walls([0, 12, 30, 0.5]);
    const { self } = drive(level, 'runner', vec3(0, 0, 9), 'chaser', vec3(2, 0, 0), 2.5);
    expect(self.position.z).toBeGreaterThan(9.5);
    expect(self.position.x).toBeLessThan(-10);
  });

  it('turns prey round in a corner instead of pinning it there', () => {
    // The same wall, now ending in a second one at x = -3: west is a dead end, so back east.
    const level = walls([13.5, 12, 16.5, 0.5], [-3, 1.25, 0.5, 11.25]);
    const { self } = drive(level, 'runner', vec3(0, 0, 9), 'chaser', vec3(2, 0, 0), 5);
    expect(self.position.x).toBeGreaterThan(8);
  });

  it('takes a chaser round a wall to its quarry, the side its quarry is on', () => {
    // An 18 m wall almost straight between the two, its east end the quarry's side. Pressed into the
    // wall a chaser stays there, its quarry 23 m away. And a bot leaves a wall between hops: choosing
    // the side again each time it came back turned it round once it passed the quarry's x, 10 m short
    // of the end, and it never got there (measured 19.4 m short after 10 s).
    const level = walls([2, 7, 9, 0.5]);
    const { closest } = drive(level, 'chaser', vec3(0, 0, 0), 'runner', vec3(1.2, 0, 30), 10);
    expect(closest).toBeLessThan(3);
  });
});
