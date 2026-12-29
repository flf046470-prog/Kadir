import { canUse } from '../gadgets/loadout.js';
import { selectedGadget } from '../gadgets/state.js';
import { Rand } from '../math/rand.js';
import { v3distance } from '../math/vec3.js';
import { isGrabbable } from '../physics/types.js';
import { onVine } from '../player/vine.js';
import { BotArms } from './arms.js';
import { Buttons, createIntent } from '../input/intent.js';
import type { InputIntent } from '../input/intent.js';
import { SurfaceFlags } from '../physics/types.js';
import type { PlayerState } from '../player/state.js';
import { poolAt } from '../player/swim.js';
import type { LevelDef } from '../world/level.js';
import type { Vec3 } from '../math/vec3.js';

export interface BotOptions {
  /** 0..1 — reaction speed, aim accuracy and willingness to take risky routes. */
  skill: number;
  seed: number;
  /** Runs on its arms, as people in headsets do, where there is ground to run on (`BotArms`). */
  arms?: boolean;
}

/**
 * Simple intent-producing bot.
 *
 * It drives the *same* `InputIntent` a human platform produces, so bots exercise the real
 * movement code — they can hop, charge jumps, climb and be tagged exactly like players. Used
 * for solo practice, for filling a thin lobby, and as a headless load generator in tests.
 */
/**
 * Roles that hunt, and roles that are hunted.
 *
 * Stated as sets because the game has nine roles and only these five take part in a chase.
 * `fighter`, `racer`, `spectator` and `idle` are in neither: nobody should be pursuing them and
 * they have nobody to run from.
 */
export const THREAT_ROLES: ReadonlySet<PlayerState['role']> = new Set(['chaser', 'infected', 'hunter']);
export const PREY_ROLES: ReadonlySet<PlayerState['role']> = new Set(['runner', 'survivor']);

/** Beyond this a bot holds its fire rather than shooting at a dot on the horizon. */
/**
 * How long a bot has to make real ground before it decides it is stuck, and how much counts.
 *
 * Measured over a window rather than per tick, which is what the old check did: a bot pressed into
 * a wall does not stand still, it hops and jitters, and at 0.02 m per tick that jitter read as
 * travel. Driving the jungle course, all six racers reached checkpoint 0, walked to a canyon wall
 * at x = -68, and spent the remaining **260 seconds of a 300-second race** oscillating in place
 * 90 m from the next checkpoint, with the stuck timer never once firing.
 *
 * 1.2 s and 1.4 m: slower than a sprint, faster than a sidle, and long enough that a legitimate
 * climb — which is slow and nearly vertical — is not mistaken for being wedged.
 */
const PROGRESS_WINDOW = 1.2;
const PROGRESS_MIN = 1.4;
/** Roughly a right angle: enough to clear an obstacle, not so much that the bot doubles back. */
const DETOUR_ANGLE = 1.35;
const DETOUR_SECONDS = 1.4;
/** How long cornered prey in a pit heads for the way out before it goes back to fleeing. */
const PIT_ESCAPE_SECONDS = 6;
/** How long a bot keeps sliding along the wall it ran into: a hopping bot touches it only between hops. */
const WALL_MEMORY = 0.6;
/**
 * How long it keeps the way along that wall it chose. Longer than the slide, because a bot drops off
 * a wall between hops and comes back to it, and choosing again then turned it round: a chaser sent
 * along a wall towards the side its quarry was on chose again past the quarry, at the very end of
 * the wall, and slid all the way back.
 */
const SIDE_MEMORY = 2.5;
const FIRE_RANGE = 34;
/** Past this far apart a fighter closes the distance instead of swinging at air. */
const PUNCH_RANGE = 1.15;
/** Closer than this a fighter steps back: two capsules touch at 0.7 m. */
const PUNCH_STANDOFF = 0.75;
/** Metres from its opponent at which a boxer stops looking for a way to them and starts boxing. */
const SEEK_RANGE = 5;
/** Roughly where an opponent's head sits relative to the puncher, for the 1.6x head multiplier. */
const HEAD_AIM_PITCH = 0.5;
/** The share of stretches a fighter holds its guard: this, plus `GUARD_SKILL` times its skill. */
const GUARD_BASE = 0.15;
const GUARD_SKILL = 0.6;
/** Further than this from its opponent a fighter has nothing to guard against. */
const GUARD_RANGE = 2.5;
/** How far from under an overhead objective a bot looks for something to climb up to it. */
const CLIMB_FOOT_SEARCH = 10;

/** How far under its quarry's feet the top of what a chaser climbs may be: a post it can step off, not a deck's leg. */
const CHASE_FOOT_SLACK = 0.4;
/** Quarry this far overhead, and within this far along the ground, has gone up something and is followed. */
const CHASE_UP = 1.5;
const CHASE_UP_REACH = 12;
/** Off the ground it goes on climbing until its feet are this far over its quarry's: over the lip, not under it. */
const CHASE_OVER = -0.6;

/** Within this many metres of its objective a bot slows down rather than sprinting past. */
const ARRIVE_RADIUS = 4;

/**
 * Whether what a chaser is after is up something, and not only in the air over it. Bots never climbed
 * after anybody, so a player on any branch, boulder or deck sat out the round in full view of the chaser.
 */
function isUp(self: PlayerState, target: PlayerState): boolean {
  return (
    (target.grounded || target.climbing) &&
    target.position.y - self.position.y > (self.grounded ? CHASE_UP : CHASE_OVER) &&
    Math.hypot(target.position.x - self.position.x, target.position.z - self.position.z) < CHASE_UP_REACH
  );
}

/** Frozen and out of reach: Freeze Tag's own, till a friend thaws them. A chaser stood over the first it froze for the rest of the round. */
const isOut = (p: PlayerState): boolean => p.gadgets.frozen > 0 && p.invulnTimer > 0;

/** Out of sight this long, somebody is a surprise again. */
const FORGET_SECONDS = 1.5;
/** How far prey goes for something to hide behind, and how near the place is being there. */
const COVER_SEARCH = 22;
const COVER_THERE = 1.4;
/** The highest ledge a bot goes over rather than round. */
const LEDGE_TOP = 2.2;
/** Half as long as a ledge has to be for that. */
const LEDGE_LONG = 6;
/** Seconds before it tries another. */
const LEDGE_AGAIN = 6;

export class Bot {
  private rand: Rand;
  private readonly arms: BotArms | null;
  private intent: InputIntent = createIntent();
  /** Seconds left of getting up a ledge, and the way it faces to. */
  private ledgeTimer = -LEDGE_AGAIN;
  private ledgeYaw = 0;
  /** Whether it has taken in that somebody is there, how long until it does, and how long since anybody was. */
  private noticed = false;
  private reaction = 0;
  private alone = Infinity;
  /** Seconds until its next wrong turn, seconds left of this one, and how far off it is. */
  private nextSlip = 0;
  private slipping = 0;
  private slipYaw = 0;
  /** Where it last heard somebody, and when it listens again. */
  private readonly heard: Vec3 = { x: 0, y: 0, z: 0 };
  private listenTimer = 0;
  private readonly others: PlayerState[] = [];
  private hears = false;
  /** What it is hiding behind: where to stand, which way to look, and how much longer. */
  private cover: { x: number; y: number; z: number; look: number; arrive: true } | null = null;
  private coverTimer = 0;
  private wanderYaw = 0;
  private repathTimer = 0;
  private jumpTimer = 0;
  private grabTimer = 0;
  private punchTimer = 0;
  /** Whether the punch this bot is throwing is aimed at the head. */
  private aimHigh = false;
  /** Whether this bot is holding its guard up, and how long until it decides again. */
  private guardUp = false;
  private readonly climbFootPoint = { x: 0, y: 0, z: 0 };
  private guardTimer = 0;
  private fireTimer = 0;
  private aimError = 0;
  /** Where the bot was when the current progress window opened, and how long ago that was. */
  private progressX = 0;
  private progressZ = 0;
  private progressTimer = 0;
  /** Seconds left of the current detour, the heading it holds, and how long the next one lasts. */
  private detourTimer = 0;
  private detourSeconds = DETOUR_SECONDS;
  private detourYaw = 0;
  /**
   * Which way a bot turns when it meets something.
   *
   * One side, for every bot. Drawing it per bot from the seed was tried, on the reasoning that a
   * field should try both sides of a rock — measured, it moved the jungle the wrong way (eight
   * racers back at checkpoint 1, against none) while helping the outback by about as much, which
   * on three seeds is noise wearing a hypothesis. A constant is one less moving part and had the
   * clearest result in the data, so it is what ships until a wider sweep says otherwise.
   */
  private detourSign = 1;
  /** True while the bot is making no ground. Steering reads it; no button does. */
  private blocked = false;
  /** The way out of a pit the bot is taking, and whether it has reached the foot yet. */
  /** Prey pinned in a pit: its own progress window, and seconds left of heading for the way out. */
  private pitTimer = 0;
  private pitX = 0;
  private pitZ = 0;
  private pitEscape = 0;
  /** The wall the bot is sliding along, how long since it touched it, and which way along it it goes. */
  private wallX = 0;
  private wallZ = 0;
  private sinceWall = Infinity;
  private slideSide = 0;
  /** The heading to the bank a bot with nothing to swim to is making for, while it swims. */
  private bankYaw: number | null = null;
  private readonly pitSky: Vec3 = { x: 0, y: 1e3, z: 0 };
  private exitLeg: { foot: Vec3; top: Vec3; climbing: boolean; best: number } | null = null;
  private readonly carrot: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(
    readonly playerId: string,
    private readonly options: BotOptions,
  ) {
    this.rand = new Rand(options.seed);
    this.arms = options.arms ? new BotArms(options.skill) : null;
    this.wanderYaw = this.rand.range(-Math.PI, Math.PI);
  }

  /**
   * Produce this tick's intent. `others` is everyone the bot can see.
   *
   * `objective` is a place the mode wants this player to go — the next checkpoint in a race, the
   * ring in King of the Hill. Everything a bot knew how to want used to be another player, so in
   * those modes they simply wandered; see `GameMode.objectiveFor`.
   */
  think(
    self: PlayerState,
    players: Iterable<PlayerState>,
    level: LevelDef,
    dt: number,
    objective: { x: number; y: number; z: number; arrive?: boolean; brawl?: boolean; tuck?: boolean; hold?: boolean; quiet?: boolean; dare?: number } | null = null,
  ): InputIntent {
    // Kept: `players` is usually a map's `values()`, which can be read once, and looking for somebody,
    // listening for them and hiding from them each read it.
    const others = this.others;
    others.length = 0;
    for (const player of players) others.push(player);
    const intent = this.intent;
    intent.buttons = 0;
    intent.hands = null;
    intent.headHeight = 1.6;

    this.repathTimer -= dt;
    this.jumpTimer -= dt;
    this.grabTimer -= dt;

    // Inside the ring nothing else applies: a fighter has one opponent, cannot leave, and the
    // only thing that resolves the bout is damage.
    // Boxing is fought wherever its fighters come down, and that is all over the map: far from its
    // opponent a boxer finds its way there like any chaser. Walked straight at one through a wall,
    // six of them on the outback stood against six walls for the last two minutes of a round.
    const foe = self.role === 'fighter' ? this.nearestFoe(self, others, false) : null;
    const seeking = foe !== null && v3distance(self.position, foe.position) > SEEK_RANGE;
    if (self.role === 'fighter' && !seeking) return this.fight(self, foe, dt);
    // A team fight (Cage Fight): the same boxing, against the other corner.
    if (objective?.brawl) return this.fight(self, this.nearestFoe(self, others, true), dt);

    const chasing = seeking || THREAT_ROLES.has(self.role);
    let target = seeking ? foe : this.pickTarget(self, others, chasing);
    if (target && !chasing && objective?.dare !== undefined && v3distance(self.position, target.position) > objective.dare) target = null;
    if (!seeking) target = this.notice(target, dt);
    if (target) this.cover = null;
    else if (!objective && !seeking) {
      // Nobody in sight. Whoever hunts goes where it last heard somebody; whoever is hunted gets behind something.
      if (chasing) {
        // A pack finds people by being many. With every one of them listening, a glacier's Infection was over in 47 s of its 180.
        const pack = self.role === 'infected' && others.some((o) => o !== self && o.role === 'infected');
        if (!pack) objective = this.listen(self, others, dt);
      }
      else if (PREY_ROLES.has(self.role)) {
        const spot = this.hide(self, others, level, dt);
        if (spot && Math.hypot(spot.x - self.position.x, spot.z - self.position.z) < COVER_THERE) {
          // There: down, still, and looking the way it would come from.
          intent.lookYaw = approachAngle(self.yaw, spot.look, dt * 3);
          intent.lookPitch = 0;
          intent.moveX = 0;
          intent.moveZ = 0;
          intent.buttons = Buttons.Crouch;
          intent.tick = 0;
          return this.arms?.drive(intent, self, dt) ?? intent;
        }
        objective = spot;
      }
    }

    const precise = objective?.arrive === true;
    let desiredYaw = this.wanderYaw;
    let braking = false;
    // The point a chase steers by: what a chaser is heading for, or what prey is running from.
    let chasePoint: Vec3 | null = null;
    // Where a chaser is climbing to, when what it is after has gone up something.
    let up: Vec3 | null = null;
    if (target) {
      // A chaser down in a pit with its quarry up out of it heads for the way out first, exactly as
      // a racer does: straight at the quarry is straight into the pit's wall. `routeOut` used to
      // run only for bots with an objective and no target, and in Kangaroo Chase every bot has one.
      let goal = chasing ? this.routeOut(self, level, target.position) : target.position;
      if (chasing && !this.exitLeg && isUp(self, target)) {
        up = target.position;
        goal = this.climbFoot(self, level, up, CHASE_FOOT_SLACK);
      }
      chasePoint = goal;
      const dx = goal.x - self.position.x;
      const dz = goal.z - self.position.z;
      const toTarget = Math.atan2(dx, dz);
      // Chasers home in; runners flee, with a little noise so they are not perfectly predictable.
      desiredYaw = chasing ? toTarget : toTarget + Math.PI + this.rand.range(-0.5, 0.5) * (1 - this.options.skill);
    } else if (objective) {
      // Nobody to chase and somewhere to be. The wobble is skill-scaled so a weak bot still takes
      // a sloppy line rather than running the course on rails, which is what makes a race worth
      // entering.
      objective = this.routeOut(self, level, objective);
      objective = this.climbFoot(self, level, objective);
      const dx = objective.x - self.position.x;
      const dz = objective.z - self.position.z;
      const want = Math.atan2(dx, dz);
      /**
       * Steer the *velocity* onto the objective, not the nose.
       *
       * A kangaroo mid-hop cannot turn its momentum, and on ice it barely can on the ground either.
       * Measured on the glacier: a bot chasing a point at 17–21 m/s, heading 0.2–0.5 rad behind
       * the direction it wanted, orbiting its objective at 10–20 m for the whole round. Aiming
       * past the objective by part of the slip cancels the sideways drift instead of chasing it,
       * and a large slip at speed means brake — stop sprinting, stop hopping — and turn. Opt-in,
       * like the arrival below.
       */
      const speed = Math.hypot(self.velocity.x, self.velocity.z);
      let aim = want;
      if (precise && speed > 3) {
        const slip = shortestAngle(want - Math.atan2(self.velocity.x, self.velocity.z));
        aim = want + Math.max(-0.8, Math.min(0.8, slip * 0.6));
        braking = Math.abs(slip) > 0.6 && speed > 7;
      }
      desiredYaw = aim + this.rand.range(-0.25, 0.25) * (1 - this.options.skill);
    } else if (this.repathTimer <= 0) {
      this.repathTimer = this.rand.range(1.5, 4);
      this.wanderYaw += this.rand.range(-1.4, 1.4);
      desiredYaw = this.wanderYaw;
    }

    /**
     * Only a bot heading for a *place* goes round obstacles, and the scope is deliberate.
     *
     * The measured failure is entirely here: a racer or a hill-climber walks at a fixed point,
     * meets a cliff, and leans on it for the rest of the round — on the jungle course, 260 seconds
     * of a 300-second race spent against one wall, ninety metres short. A chaser has no such
     * problem, because the thing it steers at moves, so it is never pointed at the same rock for
     * long.
     *
     * Applying it to chases as well was tried and measured, and it changed a balance this has no
     * business changing: prey stopped cornering themselves, the closest a survivor came to a bot
     * hunter over a 150-second round went from 0.0 m to 3.1 m, and The Hunt went from four
     * survivors eliminated to none. That is arguably *better* prey AI, and it exposes something
     * real — a bot hunter's kills come from its prey getting wedged, not from its rifle. But it is
     * a separate problem from bots not finishing races, and fixing one should not quietly re-tune
     * the other.
     */
    desiredYaw = objective && !target ? this.avoidObstacle(self, desiredYaw, dt) : desiredYaw;

    if (target && !seeking && !up) desiredYaw += this.slip(dt);

    // Stay inside the play area — unless the mode sent the bot somewhere. A checkpoint is authored
    // route, and a leash that overrides it turns a racer round at the mouth of the glacier's
    // crevasse, 40.5 m out, with its next checkpoint 58 m out: measured, it hopped back and forth
    // across that line for the last ninety seconds of the race.
    const distanceFromCentre = Math.hypot(self.position.x, self.position.z);
    // Nor whoever is after somebody who is out there: the glacier's crevasse begins 40 m out, and a hunter
    // walked up and down that line for the last 140 seconds of a Hunt, ten metres from its quarry.
    const after = chasing && target !== null && Math.hypot(target.position.x, target.position.z) > level.playRadius * 0.7;
    if (!after && (target || !objective) && distanceFromCentre > level.playRadius * 0.75) {
      desiredYaw = Math.atan2(-self.position.x, -self.position.z);
    }

    // Running into a wall goes along it: prey away from what it is fleeing, a chaser towards what it
    // is after. See `slideAlongWall`.
    // Not when the wall is what it means to climb.
    // Nor a pit's way out, which is a stair on one map: a step is no wall to go round.
    const leashed = !after && (target || !objective) && distanceFromCentre > level.playRadius * 0.75;
    const ledge = !up && !this.exitLeg && (chasing || leashed || (objective !== null && !target)) && this.overLedge(self, level, desiredYaw, dt);
    if (ledge) desiredYaw = this.ledgeYaw;
    else if (!up && !this.exitLeg?.climbing) desiredYaw = this.slideAlongWall(self, desiredYaw, chasePoint, chasing ? 1 : -1, dt);

    // After the leash: the leash points at the middle of the map, which from the gorge floor is
    // through the gorge wall, and it was what pinned the prey there in the first place.
    if (!chasing) desiredYaw = this.escapePit(self, level, desiredYaw, dt);
    // In deep water with nothing to swim to, get out of it, by the bank chosen on the way in: chosen
    // again as the chaser ran round the pool, it sent the swimmer back and forth in the middle.
    if (!self.swimming || objective || (chasing && target)) this.bankYaw = null;
    else this.bankYaw ??= bankAwayFrom(self, level, target?.position ?? null);
    desiredYaw = this.bankYaw ?? desiredYaw;

    intent.lookYaw = approachAngle(self.yaw, desiredYaw, dt * (2.5 + this.options.skill * 4));
    // A boxer on the way to its opponent keeps its aim: a punch may still be out.
    intent.lookPitch = seeking && this.aimHigh ? HEAD_AIM_PITCH : 0;
    intent.moveX = 0;
    intent.moveZ = 1;

    /**
     * Arrive at a place rather than orbit it.
     *
     * A bot runs flat out and turns at a bounded rate, so a small target is circled: measured in Roo
     * Ball, bots within 1–24 m of a resting ball for twenty seconds, none touching it, because every
     * pass overshot and every hop carried them further. Near the objective they ease off, stop
     * sprinting and stop hopping, which tightens the turn to something that can land on a point.
     * Only for an objective that asks for it (`Objective.arrive`): a race and a hill keep the
     * unhurried version, because turning this on for them wedged a racer the old one never did.
     */
    let arriving = braking;
    if (braking) intent.moveZ = 0.25;
    if (precise && objective && !target) {
      const flat = Math.hypot(objective.x - self.position.x, objective.z - self.position.z);
      // Further out at speed: what matters is how long it takes to stop, not a fixed distance.
      const radius = Math.max(ARRIVE_RADIUS, Math.hypot(self.velocity.x, self.velocity.z) * 0.5);
      // Only on the level: an objective overhead is a climb, and a climb needs the run-up. Slowing
      // under a checkpoint twelve metres up wedged a jungle racer at the foot of its wall.
      if (flat < radius && Math.abs(objective.y - self.position.y) < 1.5) {
        intent.moveZ = Math.min(intent.moveZ, Math.max(0.35, flat / radius));
        arriving = true;
      }
    }

    // Shoot, if this role was handed something to shoot with.
    //
    // The Hunt gives one player a rifle and everyone else four minutes to live, and a bot hunter
    // never pressed the button: `think` produced jump, sprint and grab and nothing else. Measured
    // over three 180-second rounds before this, survivors downed by a bot hunter: zero, every
    // round, with the hunter standing 0.0 m away. The mode could not be lost.
    if (chasing && target && !seeking) this.aimAndFire(self, target, intent, dt);

    // Hop rhythmically; charge a bigger hop when chasing something far away.
    const distance = target ? v3distance(self.position, target.position) : 99;
    if (self.grounded && this.jumpTimer <= 0 && !arriving) {
      intent.buttons |= Buttons.Jump;
      if (distance > 12 && chasing) intent.buttons |= Buttons.Sprint;
      if (this.rand.bool(0.25 + this.options.skill * 0.3)) this.jumpTimer = this.rand.range(0.15, 0.5);
      else this.jumpTimer = this.rand.range(0.5, 1.4);
    }
    if (self.stamina > 40 && !arriving && (chasing || objective !== null || distance < 18)) intent.buttons |= Buttons.Sprint;

    /**
     * Climb when the objective is above you.
     *
     * The stuck check below only fires when a bot stops moving, and a bot standing under a ledge
     * does not stop — it hops on the spot and drifts, which reads as progress. Measured on the
     * jungle course, all six racers ended a full 300-second race parked at checkpoint 1 with the
     * next one twelve metres over their heads, one of them 2.4 m away horizontally: they had
     * arrived, and had no idea the route went up. Climbing is this game's core verb, so a bot that
     * cannot do it deliberately cannot play half the map.
     */
    // Not at a step on the way out of a pit: waist high is too low to hold and is hopped. Held at the
    // foot of one, a racer stood on the outback's stair till its race was over.
    const atStep = this.exitLeg?.climbing === true && self.grounded && self.touchingWall;
    // Nor anywhere on a stair: the point it steers by is always up ahead there, and a bot that took hold
    // of the treads and then ran at the risers on its arms slid back down the glacier's crevasse, where
    // a hunter spent the last 140 seconds of a Hunt.
    const way = this.exitLeg;
    const onStair = way?.climbing === true && way.top.y - way.foot.y < Math.hypot(way.top.x - way.foot.x, way.top.z - way.foot.z) * 0.8;
    const overhead = atStep || onStair ? null : (up ?? objective);
    if (overhead) {
      const rise = overhead.y - self.position.y;
      const flat = Math.hypot(overhead.x - self.position.x, overhead.z - self.position.z);
      if (rise > (up ? CHASE_OVER : 1.5) && flat < (up ? CHASE_UP_REACH : 10)) {
        // Climb the way a player does: hold grab and push up the wall. It used to hold jump as
        // well, which launched it off the wall every tick and re-gripped the next — a rocket up
        // any wall at 15 launches a second, and the only way a bot ever climbed. Launching is a
        // press now (`PlayerState.jumpHeld`), so the bot climbs, and mantles at the top.
        intent.buttons |= Buttons.GrabLeft | Buttons.GrabRight;
        intent.buttons &= ~Buttons.Jump;
        if (self.climbing) {
          intent.moveX = 0;
          intent.moveZ = 1;
        }
        // Grab held beside a vine took hold of it, and a bot does not know how to swing: it hung
        // there. It hops off towards what it was after.
        if (onVine(self)) intent.buttons |= Buttons.Jump;
      }
    }

    /*
     * Being blocked presses no buttons at all, and arriving at that took three attempts.
     *
     * Grab held: the bot anchored to the canyon face and froze at (-68, 14, 28) for 280 seconds.
     * Grab pulsed: it stopped anchoring and started yo-yoing, sliding between y = 7 and y = 14 on
     * the same wall for the rest of the race. Jump alone: this game has wall bounce, so spamming it
     * into a wall *ratchets the bot up it* — the same wall, the same 18 m, arriving at the top at
     * t = 180 s and staying there.
     *
     * Each was the same mistake: reading "I cannot go forward" as "the route is up". It is not. The
     * objective was ninety-one metres sideways and level with the bot's feet. Going up is already
     * handled above by the one signal that actually means up — the objective being above you and
     * within ten metres. Being blocked means go *round*, which is entirely a steering problem, and
     * the rhythmic hop already in `think` clears anything low enough to be worth clearing.
     */

    // Up, and out over the edge when there is one: `swim` reads the button as nothing else.
    // At the bank it is making for as well: a pool with a rim round it kept whoever fell in, leaning on
    // the boards, for the rest of a Hunt.
    if (self.swimming && ((objective && !target) || this.bankYaw !== null)) intent.buttons |= Buttons.Jump;
    if (objective?.hold) intent.buttons |= Buttons.GrabRight;
    if (objective?.quiet) intent.buttons &= ~Buttons.Sprint;
    if (objective?.tuck && !self.grounded && self.velocity.y < -3) intent.buttons |= Buttons.Crouch;

    if (ledge) {
      intent.moveX = 0;
      intent.moveZ = 1;
      intent.buttons |= Buttons.GrabLeft | Buttons.GrabRight;
      intent.buttons &= ~Buttons.Jump;
    }

    intent.tick = 0;
    return this.arms?.drive(intent, self, dt, onStair || ledge) ?? intent;
  }

  /**
   * Down in a pit with the objective up and out of it: head for the way out first.
   *
   * Straight at the objective is straight into the pit's wall. Measured on the glacier: a racer
   * down in the crevasse with the next checkpoint on the rink pinned itself against the crevasse's
   * east face for ninety seconds — the only way it had ever left before was by falling off the far
   * end, which `LevelBuilder.enclose` now walls. A pit declares its exit (`ZoneDef.exits`); the bot
   * walks to its foot, then up to its top, then carries on.
   */
  /**
   * The objective overhead and nothing in reach to climb: head for the foot of whatever climbable
   * thing stands under it — a trunk, a pillar, a wall — keeping the objective's height, so the
   * climb below still knows the way is up.
   *
   * A racer steered straight under a checkpoint 13 m up and ran rings there: before climbing was
   * a press, it got up by launching off the ground fifteen times a second, and once that was gone
   * the jungle's second and third checkpoints, each on a platform up a tree, could not be reached.
   */
  private climbFoot(self: PlayerState, level: LevelDef, objective: Vec3, slack = 4): Vec3 {
    if (self.climbing || objective.y - self.position.y <= 1.5) return objective;
    if (Math.hypot(objective.x - self.position.x, objective.z - self.position.z) > 12) return objective;
    let best: Vec3 | null = null;
    let bestDistance = CLIMB_FOOT_SEARCH;
    for (const collider of level.colliders) {
      if ((collider.kind !== 'box' && collider.kind !== 'cylinder') || !isGrabbable(collider.surface)) continue;
      const halfY = collider.kind === 'box' ? collider.half.y : collider.halfHeight;
      // Standing on the ground the bot is on, and rising to somewhere near the objective's height.
      if (collider.center.y - halfY > self.position.y + 1.5 || collider.center.y + halfY < objective.y - slack) continue;
      const d = Math.hypot(collider.center.x - objective.x, collider.center.z - objective.z);
      if (d < bestDistance) {
        bestDistance = d;
        best = collider.center;
      }
    }
    if (!best) return objective;
    this.climbFootPoint.x = best.x;
    this.climbFootPoint.y = objective.y;
    this.climbFootPoint.z = best.z;
    return this.climbFootPoint;
  }

  private routeOut(self: PlayerState, level: LevelDef, objective: Vec3): Vec3 {
    const p = self.position;
    // In a pit is a height, not a zone name: below the top of a way out of a zone you are inside,
    // with the objective up at that height rather than down here with you. Zones nest (the
    // outback's cave is inside its gorge) and a zone's sphere can reach the ground around it, so
    // "which zone is the objective in" gave the wrong answer on both maps.
    if (!this.exitLeg) {
      let best = Infinity;
      for (const zone of level.zones) {
        if (!zone.exits) continue;
        for (const exit of zone.exits) {
          if (p.y > exit.top.y - 2.5 || objective.y < exit.top.y - 2.5) continue;
          // The zone is a sphere and a gorge is a slot: the outback's runs 88 m along z and its
          // sphere only reaches z = ±29 at the foot of the wall, so bots on the far floor were
          // "not in the pit" while pinned against it. Below the exit's top and within reach of its
          // foot counts as down in it.
          if (v3distance(zone.center, p) > zone.radius && Math.hypot(exit.foot.x - p.x, exit.foot.z - p.z) > zone.radius * 1.4) continue;
          const d = Math.hypot(exit.foot.x - p.x, exit.foot.z - p.z);
          if (d < best) {
            best = d;
            this.exitLeg = { foot: exit.foot, top: exit.top, climbing: false, best: -Infinity };
          }
        }
      }
      if (!this.exitLeg) return objective;
    } else if (p.y > this.exitLeg.top.y - 1 || objective.y < this.exitLeg.top.y - 2.5) {
      // Out, or the objective has moved down into the pit: straight at it again.
      this.exitLeg = null;
      return objective;
    }
    const leg = this.exitLeg as { foot: Vec3; top: Vec3; climbing: boolean; best: number };
    if (!leg.climbing && Math.hypot(leg.foot.x - p.x, leg.foot.z - p.z) < 2.5) {
      leg.climbing = true;
      leg.best = p.y;
    }
    if (leg.climbing) {
      leg.best = Math.max(leg.best, p.y);
      // Fell off the side of the way up: from the floor the top is only a wall. Back to the foot.
      if (p.y < leg.best - 2) leg.climbing = false;
    }
    if (!leg.climbing) return leg.foot;
    // Steer at a point a few metres ahead on the line up, not at the top: a bot aimed at the top
    // from wherever momentum put it walks off the side of the ramp. Measured on the glacier, it
    // crossed the ramp side to side and fell off three times out of three.
    const ax = leg.top.x - leg.foot.x;
    const az = leg.top.z - leg.foot.z;
    const length = Math.hypot(ax, az) || 1;
    const along = ((p.x - leg.foot.x) * ax + (p.z - leg.foot.z) * az) / length;
    const t = Math.min(1, Math.max(0, (along + 4) / length));
    this.carrot.x = leg.foot.x + ax * t;
    this.carrot.y = leg.foot.y + (leg.top.y - leg.foot.y) * t;
    this.carrot.z = leg.foot.z + az * t;
    return this.carrot;
  }

  /**
   * Running into a wall, go along it instead: prey the side away from what it is running from, a
   * chaser the side its quarry is on; back the other way in a corner; and the same way along the
   * same wall between hops.
   *
   * Nobody had a wall response, and nobody seemed to need one, because the ground physics did it for
   * them: pressing diagonally into a wall slid a player along it at up to 26 m/s, the speed ceiling,
   * because the wall ate the part of the velocity the stick asked for and nothing braked the rest.
   * That was a bug, and fixing it (`brakeUnwanted`) pinned bots where they met a wall: 20 % of jungle
   * bot-seconds stuck, almost all prey on the canyon's west wall, and a hunter that spent 180 s of
   * a Hunt against the back wall of the outback cave with its quarry on the other side. Measured
   * after, six bots, 16 rounds a map: stuck 1.5 / 3.4 / 2.8 % (jungle / glacier / outback) against
   * 3.6 / 6.1 / 3.9 % on the old physics. This is not the obstacle detour `think` withholds from
   * chases — there is no look-ahead — only what a person does when the way they were going is a wall.
   */
  private slideAlongWall(self: PlayerState, desiredYaw: number, by: Vec3 | null, towards: 1 | -1, dt: number): number {
    this.sinceWall += dt;
    if (self.touchingWall) {
      const len = Math.hypot(self.wallNormal.x, self.wallNormal.z);
      if (len > 0.5) {
        const nx = self.wallNormal.x / len;
        const nz = self.wallNormal.z / len;
        // Which way along the wall this bot is already going, if it is.
        const along = this.slideSide * (-this.wallZ * nx + this.wallX * nz);
        if (this.slideSide === 0 || this.sinceWall > SIDE_MEMORY) {
          this.wallX = nx;
          this.wallZ = nz;
          this.slideSide = 0;
          this.sinceWall = 0;
        } else if (along < -0.5) {
          // A wall across the way it was sliding: a corner. That way is shut, so back along the
          // first wall the other way. Measured on the jungle before this, 470 bot-seconds in 16
          // rounds pinned in the two corners at the ends of the slot behind the canyon's west wall,
          // stepping from one wall to the other and back, because each wall in turn became the one
          // to slide along and each sent it into the other.
          this.slideSide = -this.slideSide;
          this.sinceWall = 0;
        } else if (along <= 0.5 && nx * this.wallX + nz * this.wallZ > 0) {
          // The same wall, or one that carries on from it: follow it round.
          this.wallX = nx;
          this.wallZ = nz;
          this.sinceWall = 0;
        }
        // Otherwise a wall the slide is leaving behind — the corner it turned round in, or the end
        // of the wall it is rounding — or the far side of a passage. None of them is in the way, so
        // none keeps the slide going.
      }
    }
    if (this.sinceWall > WALL_MEMORY) {
      if (this.sinceWall > SIDE_MEMORY) this.slideSide = 0;
      return desiredYaw;
    }
    const wx = Math.sin(desiredYaw);
    const wz = Math.cos(desiredYaw);
    // Only a wish that runs into the wall; one that already leaves it needs nothing.
    if (wx * this.wallX + wz * this.wallZ > -0.3) return desiredYaw;
    const tx = -this.wallZ;
    const tz = this.wallX;
    if (this.slideSide === 0) {
      const lean = by ? ((by.x - self.position.x) * tx + (by.z - self.position.z) * tz) * towards : 0;
      this.slideSide = Math.abs(lean) > 1 ? Math.sign(lean) : wx * tx + wz * tz >= 0 ? 1 : -1;
    }
    return Math.atan2(this.slideSide * tx, this.slideSide * tz);
  }

  /**
   * Prey pinned on the floor of a pit takes the way out.
   *
   * A runner flees *away* from its chaser, so in a gorge it runs into the nearest wall and stays
   * there: measured on the outback with six bots, 80 % of all stuck bot-seconds were runners, almost
   * all on the gorge floor pressed against one wall. Obstacle detours are deliberately not applied
   * to prey (see the note above `avoidObstacle`: cornered prey is what makes a Hunt winnable), so
   * this is scoped to the one place that is a trap rather than a corner: a zone that declares an
   * exit, below its top. Only after a full progress window without making ground, and only for a
   * few seconds, so prey that is merely running along a wall is left alone.
   */
  private escapePit(self: PlayerState, level: LevelDef, desiredYaw: number, dt: number): number {
    this.pitTimer += dt;
    if (this.pitTimer >= PROGRESS_WINDOW) {
      const net = Math.hypot(self.position.x - this.pitX, self.position.z - this.pitZ);
      if (net < PROGRESS_MIN && this.pitEscape <= 0) this.pitEscape = PIT_ESCAPE_SECONDS;
      this.pitX = self.position.x;
      this.pitZ = self.position.z;
      this.pitTimer = 0;
    }
    if (this.pitEscape <= 0) return desiredYaw;
    this.pitEscape -= dt;
    const goal = this.routeOut(self, level, this.pitSky);
    if (goal === this.pitSky) {
      // Not in a pit (or already out): nothing to escape.
      this.pitEscape = 0;
      return desiredYaw;
    }
    return Math.atan2(goal.x - self.position.x, goal.z - self.position.z);
  }

  /**
   * Notice when the way ahead is blocked, and go round it.
   *
   * The bot steers straight at whatever it wants and has no idea the world is solid, so anything
   * between it and its goal is a wall it leans on until the round ends. There was an escape hatch
   * for this, and it was dead code in precisely the case that needed it: it nudged `wanderYaw`,
   * which the heading only reads when there is *no* target and *no* objective — so a racer with a
   * checkpoint to reach, or a chaser with someone to catch, could never be shaken loose by it.
   *
   * The fix is deliberately not a navmesh. A* over this world would be a large system with its own
   * failure modes, and the measurement says the bots do not need to plan — they need to stop
   * pressing into a rock. Turning ninety degrees and committing to it for a second and a half is
   * what a person does, and it composes with the steering already here instead of replacing it.
   *
   * Two rules make it converge rather than dither. A detour that ends with the bot stuck again
   * within `PROGRESS_WINDOW` is a detour that went the wrong way, so the next one turns the other
   * way and lasts longer — which walks the bot along an obstacle instead of bouncing off it. And
   * the sign persists otherwise, so a bot that found a way round keeps using it.
   */
  private avoidObstacle(self: PlayerState, desiredYaw: number, dt: number): number {
    this.progressTimer += dt;

    if (this.progressTimer >= PROGRESS_WINDOW) {
      const net = Math.hypot(self.position.x - this.progressX, self.position.z - this.progressZ);
      const wasBlocked = this.blocked;
      this.blocked = net < PROGRESS_MIN;
      if (this.blocked) {
        // Stuck again straight after a detour: that way was wrong. The comment above always said
        // so, and nothing did it — the sign never changed, so a bot whose one side was a wall
        // turned into that wall forever. Measured on the glacier: a racer beside the crevasse ramp
        // spent ninety seconds turning into the ramp's side, one metre from a clear run to its foot.
        if (wasBlocked) {
          this.detourSign = -this.detourSign;
          this.detourSeconds = Math.min(this.detourSeconds * 1.5, DETOUR_SECONDS * 3);
        }
        this.detourYaw = desiredYaw + this.detourSign * DETOUR_ANGLE;
        this.detourTimer = this.detourSeconds;
      } else {
        this.detourSeconds = DETOUR_SECONDS;
      }
      this.progressX = self.position.x;
      this.progressZ = self.position.z;
      this.progressTimer = 0;
    }

    if (this.detourTimer > 0) {
      this.detourTimer -= dt;
      return this.detourYaw;
    }
    return desiredYaw;
  }

  /**
   * Up a ledge no higher than it can reach, when that is what stands between it and where it is going.
   * It only ever went along a wall: on the glacier a hunter walked up and down the rink's 1.8 m step for
   * a hundred seconds with its quarry in sight on the ice.
   */
  private overLedge(self: PlayerState, level: LevelDef, yaw: number, dt: number): boolean {
    this.ledgeTimer -= dt;
    if (this.ledgeTimer > 0) return true;
    // One go at it, and then round, like anybody.
    if (this.ledgeTimer > -LEDGE_AGAIN || !self.touchingWall || self.swimming) return false;
    const n = self.wallNormal;
    // Head on, or near it: past the end of a wall is not over it.
    if (Math.sin(yaw) * n.x + Math.cos(yaw) * n.z > -0.4) return false;
    const x = self.position.x - n.x * 0.8;
    const z = self.position.z - n.z * 0.8;
    let top = -Infinity;
    for (const c of level.colliders) {
      // What is short is quicker gone round.
      if (c.kind !== 'box' || Math.max(c.half.x, c.half.z) < LEDGE_LONG) continue;
      const [dx, dz] = [x - c.center.x, z - c.center.z];
      const [sin, cos] = [Math.sin(c.yaw), Math.cos(c.yaw)];
      if (Math.abs(dx * cos - dz * sin) > c.half.x || Math.abs(dx * sin + dz * cos) > c.half.z) continue;
      if (c.center.y - c.half.y > self.position.y + LEDGE_TOP || c.center.y + c.half.y <= top) continue;
      top = c.center.y + c.half.y;
      if ((c.surface.flags & SurfaceFlags.Climbable) === 0) top = Infinity;
    }
    if (top < self.position.y + 0.5 || top > self.position.y + LEDGE_TOP) {
      // Not looked for again this very moment.
      this.ledgeTimer = 0.25 - LEDGE_AGAIN;
      return false;
    }
    this.ledgeYaw = Math.atan2(-n.x, -n.z);
    this.ledgeTimer = 1.6;
    return true;
  }

  /** `target`, once it has been taken in: nobody turns the moment somebody comes round a rock. A good bot in a blink, a poor one in a second. */
  private notice(target: PlayerState | null, dt: number): PlayerState | null {
    if (!target) {
      this.alone += dt;
      if (this.alone > FORGET_SECONDS) this.noticed = false;
      return null;
    }
    if (!this.noticed && this.alone > 0) this.reaction = this.rand.range(0.5, 1.3) * (0.08 + 0.8 * (1 - this.options.skill) ** 1.5);
    this.alone = 0;
    this.noticed = true;
    this.reaction -= dt;
    return this.reaction > 0 ? null : target;
  }

  /** How far off its line it is just now: now and then it goes for the wrong side of something, and puts it right. */
  private slip(dt: number): number {
    if (this.slipping > 0) {
      this.slipping -= dt;
      return this.slipYaw;
    }
    this.nextSlip -= dt;
    if (this.nextSlip <= 0) {
      const { skill } = this.options;
      // Not in the first moment it is looked at: the first wait is a whole one too.
      if (this.nextSlip > -dt * 2 && this.slipYaw !== 0) this.slipping = this.rand.range(0.3, 0.9) * (1.3 - skill);
      this.slipYaw = this.rand.range(0.7, 1.4) * (this.rand.bool(0.5) ? 1 : -1);
      this.nextSlip = this.rand.range(0.6, 1.4) * (4 + 24 * skill);
    }
    return 0;
  }

  /**
   * Roughly where the nearest prey is, for a hunter that can see none: a kangaroo is heard further than
   * it is seen. A hunter with nobody inside its awareness used to wander at random, on maps 150 m
   * across: in The Hunt on the glacier, up to 133 seconds of a 240-second round passed with nobody hit.
   */
  private listen(self: PlayerState, others: Iterable<PlayerState>, dt: number): Vec3 | null {
    this.listenTimer -= dt;
    const there = this.hears && Math.hypot(this.heard.x - self.position.x, this.heard.z - self.position.z) < 5;
    if (this.listenTimer > 0 && !there) return this.hears ? this.heard : null;
    const { skill } = this.options;
    this.listenTimer = this.rand.range(4, 8);
    this.hears = false;
    let near = 40 + 80 * skill;
    for (const other of others) {
      if (other.id === self.id || !other.alive || !other.active || !PREY_ROLES.has(other.role) || isOut(other)) continue;
      const d = v3distance(self.position, other.position);
      if (d >= near) continue;
      near = d;
      this.hears = true;
      this.heard.x = other.position.x;
      this.heard.y = other.position.y;
      this.heard.z = other.position.z;
    }
    // Which way, and about how far: the further, the vaguer.
    const vague = (0.12 + 0.35 * (1 - skill)) * near;
    this.heard.x += this.rand.range(-vague, vague);
    this.heard.z += this.rand.range(-vague, vague);
    return this.hears ? this.heard : null;
  }

  /**
   * Somewhere behind something, out of sight of the nearest hunter, for a while: a rock, a trunk, a
   * crate that is tall enough and near enough. Null when it would rather keep moving, which it does in
   * between, so nobody sits a round out.
   */
  private hide(self: PlayerState, others: Iterable<PlayerState>, level: LevelDef, dt: number): typeof this.cover {
    this.coverTimer -= dt;
    if (this.coverTimer > 0) return this.cover;
    const was = this.cover;
    this.cover = null;
    this.coverTimer = this.rand.range(3, 7);
    // A better one thinks of it more often, and never twice running.
    if (was || self.swimming || !this.rand.bool(0.3 + 0.4 * this.options.skill)) return null;
    let threat: Vec3 | null = null;
    let near = 90;
    for (const other of others) {
      if (other.id === self.id || !other.alive || !other.active || !THREAT_ROLES.has(other.role)) continue;
      const d = v3distance(self.position, other.position);
      if (d < near) [near, threat] = [d, other.position];
    }
    if (!threat) return null;
    const p = self.position;
    let best = COVER_SEARCH;
    for (const c of level.colliders) {
      if (c.kind === 'heightfield') continue;
      const wide = c.kind === 'box' ? Math.hypot(c.half.x, c.half.z) : c.radius;
      const high = c.kind === 'box' ? c.half.y : c.kind === 'sphere' ? c.radius : c.halfHeight;
      if (wide < 0.5 || wide > 5 || c.center.y - high > p.y + 0.4 || c.center.y + high < p.y + 1.5 || (c.kind === 'box' && c.drawAs === 'mover')) continue;
      const [ax, az] = [c.center.x - threat.x, c.center.z - threat.z];
      const away = Math.hypot(ax, az) || 1;
      const x = c.center.x + (ax / away) * (wide + 0.9);
      const z = c.center.z + (az / away) * (wide + 0.9);
      const d = Math.hypot(x - p.x, z - p.z);
      // Not past the hunter to get there.
      if (d >= best || Math.hypot(x - threat.x, z - threat.z) < near * 0.7) continue;
      best = d;
      this.cover = { x, y: p.y, z, look: Math.atan2(-ax, -az), arrive: true };
    }
    if (this.cover) this.coverTimer = this.rand.range(5, 10);
    return this.cover;
  }

  /**
   * Point the selected gadget at a target and pull the trigger when the shot is worth taking.
   *
   * Pitch is aimed as well as yaw, which only became meaningful once `aimFrom` stopped mirroring
   * it: a shot fired while looking up used to travel *down*. Bots aim at the chest rather than the
   * head, so a player who breaks line of sight or closes the distance is rewarded.
   */
  private aimAndFire(self: PlayerState, target: PlayerState, intent: InputIntent, dt: number): void {
    const held = selectedGadget(self.gadgets);
    if (!held || !canUse(self.gadgets, held, self.role)) return;

    const dx = target.position.x - self.position.x;
    const dz = target.position.z - self.position.z;
    const flat = Math.hypot(dx, dz);
    if (flat > FIRE_RANGE) return;

    // Chest height, from the shooter's own eye line.
    const dy = target.position.y + target.height * 0.55 - self.head.y;
    const wanted = Math.atan2(dy, Math.max(0.2, flat));
    // Aim drifts by skill, so a weak bot sprays and a strong one does not. Sampled per shot rather
    // than per tick, or the noise would average out to a perfect shot.
    intent.lookPitch = Math.max(-1.4, Math.min(1.4, wanted + this.aimError));

    this.fireTimer -= dt;
    if (this.fireTimer > 0) return;
    // Facing matters: the projectile goes where the body is pointed, and the bot turns at a bounded
    // rate, so firing mid-turn would be firing at nothing.
    const offYaw = Math.abs(shortestAngle(Math.atan2(dx, dz) - self.yaw));
    if (offYaw > 0.35) return;

    intent.buttons |= Buttons.UseGadget;
    // Released next tick by the button reset at the top of `think`, which is what makes this a
    // press: the simulation fires gadgets on the rising edge, so a held button is one shot.
    this.fireTimer = this.rand.range(0.3, 1.6) * (1.5 - this.options.skill);
    this.aimError = this.rand.range(-1, 1) * 0.22 * (1 - this.options.skill);
  }

  /**
   * Box.
   *
   * Conversion Duel's whole premise is that a catch starts a fight, and until this existed the
   * bots did not throw a single punch: `think` only ever set jump, sprint and grab. Every bot bout
   * therefore ran its full twenty seconds with both fighters on 100 health and was decided by the
   * tiebreak — which by design goes to the human — so a kangaroo bot could not win a bout it had
   * started. Measured over six 300-second rounds, the kangaroos were wiped out in four of them.
   *
   * The opponent is the nearest other fighter. Bouts are separate events scattered across the map
   * and the two fighters are placed 1.6 m apart at the bell, so "nearest" is the opponent by a
   * wide margin; matching on the mode's bout list instead would mean handing the AI a view of
   * mode internals that no player has.
   */
  private fight(self: PlayerState, opponent: PlayerState | null, dt: number): InputIntent {
    const intent = this.intent;

    if (!opponent) {
      // A fighter with nobody to fight is a bout the mode is about to clean up. Stand still rather
      // than wandering out of the ring on the way.
      intent.moveZ = 0;
      intent.tick = 0;
      return intent;
    }
    const best = v3distance(self.position, opponent.position);

    const dx = opponent.position.x - self.position.x;
    const dz = opponent.position.z - self.position.z;
    intent.lookYaw = approachAngle(self.yaw, Math.atan2(dx, dz), dt * (6 + this.options.skill * 8));
    // Closing is worth more than circling: step in when out of reach, hold the stance when in it,
    // and step back out of the opponent. Players do not collide, so a bot running in at 7 m/s slid
    // through to the other side of its opponent and stayed there: measured, the median distance at
    // a throw was 0.20 m, every glove started behind the target, and 653 throws landed 7.
    intent.moveZ = best > PUNCH_RANGE ? 1 : best < PUNCH_STANDOFF ? -1 : 0;
    intent.moveX = 0;

    // Skill decides how often a bot is actually swinging rather than resetting its guard, so a
    // 0.45-skill bot is a soft touch and a 0.9 one is genuinely dangerous. Stamina matters too:
    // punching at empty stamina lands at 40% damage, so they pace themselves.
    this.punchTimer -= dt;
    const winded = self.stamina < 25;
    if (best <= PUNCH_RANGE && this.punchTimer <= 0 && !winded) {
      intent.buttons |= this.rand.bool(0.5) ? Buttons.PunchLeft : Buttons.PunchRight;
      // A skilled bot doubles up; a poor one leaves gaps the player can punish.
      this.punchTimer = this.rand.range(0.05, 0.75) * (1.4 - this.options.skill);
      // Head shots are worth 1.6x, and aiming for them is the skill the bot is being graded on.
      // Chosen once a punch: drawn every tick, the aim flipped head to body and back while the fist
      // was out, and a punch aimed where the eyes are zig-zagged 40 cm up and down on its way.
      this.aimHigh = this.rand.bool(this.options.skill);
    }
    intent.lookPitch = this.aimHigh ? HEAD_AIM_PITCH : 0;

    // The guard. A punch is out in 0.09 s, faster than anyone reacts, so a guard is not raised at
    // a punch: it is held, in stretches, and dropped in others — a skilled bot keeps it up most of
    // the time, a poor one leaves its face open. It covers what is behind it and nothing else, so a
    // body shot still lands (measured against a 0.7 bot: head shots 9.2 → 6.1 a second, body shots
    // 4.9 → 5.0), and it costs the bot little of its own punching (5.8 → 5.6). Out of breath it
    // covers up.
    this.guardTimer -= dt;
    if (this.guardTimer <= 0) {
      this.guardUp = this.rand.bool(GUARD_BASE + GUARD_SKILL * this.options.skill);
      this.guardTimer = this.rand.range(0.6, 1.4);
    }
    if ((this.guardUp || winded) && best <= GUARD_RANGE) intent.buttons |= Buttons.Guard;
    intent.tick = 0;
    return intent;
  }

  /** Whoever this fighter is to box: the nearest one still in it. Reads `others` to the end, and an iterator gives that once. */
  private nearestFoe(self: PlayerState, others: Iterable<PlayerState>, teams: boolean): PlayerState | null {
    let foe: PlayerState | null = null;
    let best = Infinity;
    for (const other of others) {
      if (other.id === self.id || !other.active || !other.alive) continue;
      // In a team fight the other corner is the opponent, and a team-mate is not; everyone else
      // (`spectator`, cageside) is not in the fight at all.
      if (teams ? (other.role !== 'red' && other.role !== 'blue') || other.role === self.role : other.role !== 'fighter') continue;
      const distance = v3distance(self.position, other.position);
      if (distance < best) {
        best = distance;
        foe = other;
      }
    }
    return foe;
  }

  private pickTarget(self: PlayerState, others: Iterable<PlayerState>, chasing: boolean): PlayerState | null {
    let best: PlayerState | null = null;
    let bestDistance = chasing ? Infinity : 0;
    const awareness = 18 + this.options.skill * 32;

    for (const other of others) {
      if (other.id === self.id || !other.alive || !other.active) continue;
      // Roles are matched against what they *are* rather than against what they are not.
      //
      // This used to be `if (chasing === otherIsThreat) continue`, with "threat" meaning chaser or
      // infected and everything else falling on the other side. Two things went wrong with that.
      //
      // Any pair where neither side was one of those two roles tested equal and was discarded, so
      // The Hunt — whose roles are named `hunter` and `survivor` — had no bot that ever saw
      // another: the hunter wandered past its quarry and the survivors strolled past the hunter.
      //
      // And "not a threat" swept in roles that are not prey either. In Conversion Duel a caught
      // player spends twenty seconds on role `fighter`, untouchable inside the ring; a kangaroo
      // bot read that as prey, so a bout acted as a decoy that soaked up every nearby chaser while
      // the actual humans went unbothered.
      if (chasing) {
        if (!PREY_ROLES.has(other.role) || isOut(other)) continue;
      } else if (!THREAT_ROLES.has(other.role)) {
        continue;
      }
      // Immunity is deliberately *not* a filter. Dropping a target the moment it becomes briefly
      // untouchable was tried and measured: runners pick up short immunities constantly during a
      // round, the chaser abandoned each one mid-pursuit, and the nearest chaser-to-runner distance
      // went from a few metres to seventy — a whole round with no tags at all. Immunity is short, so
      // the right move is to keep closing and arrive as it ends.
      const distance = v3distance(self.position, other.position);
      if (distance > awareness) continue;
      if (chasing ? distance < bestDistance : distance > bestDistance) {
        best = other;
        bestDistance = distance;
      }
    }
    // Runners only react to a chaser that is actually close.
    if (!chasing && best && bestDistance > awareness * 0.6) return null;
    return best;
  }
}

/**
 * The way to the bank a swimmer reaches furthest ahead of whoever is after them — the nearest, with
 * nobody after them — or null out of a pool.
 *
 * Straight away from the chaser is often straight down the length of the pool, at half a run, with
 * the chaser on the bank, and a bot with nobody near wandered about in the water: measured over 48
 * rounds, prey stayed in the jungle's river pool for up to 27 seconds at a time.
 */
export function bankAwayFrom(self: PlayerState, level: LevelDef, threat: Vec3 | null): number | null {
  const p = self.position;
  const pool = poolAt(level.pools, p.x, p.y, p.z);
  if (!pool) return null;
  let yaw = 0;
  let best = -Infinity;
  for (const [x, z] of [[pool.minX, p.z], [pool.maxX, p.z], [p.x, pool.minZ], [p.x, pool.maxZ]] as const) {
    const lead = (threat ? Math.hypot(threat.x - x, threat.z - z) : 0) - Math.hypot(x - p.x, z - p.z);
    if (lead <= best) continue;
    best = lead;
    yaw = Math.atan2(x - p.x, z - p.z);
  }
  return yaw;
}

/** The signed angle between two headings, in (-PI, PI]. */
function shortestAngle(delta: number): number {
  const TAU = Math.PI * 2;
  let d = delta % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** Turn towards a heading at a bounded rate, taking the short way round. */
function approachAngle(current: number, target: number, rate: number): number {
  const TAU = Math.PI * 2;
  let delta = (target - current) % TAU;
  if (delta > Math.PI) delta -= TAU;
  if (delta < -Math.PI) delta += TAU;
  const step = Math.max(-1, Math.min(1, rate)) * delta;
  let next = (current + step + Math.PI) % TAU;
  if (next < 0) next += TAU;
  return next - Math.PI;
}

const NAMES = ['Skippy', 'Bounce', 'Joey', 'Hopper', 'Digger', 'Nibbles', 'Zoom', 'Pouch', 'Thump', 'Roobarb', 'Boomer', 'Sprocket'];

export function botName(index: number): string {
  return `${NAMES[index % NAMES.length]}${index >= NAMES.length ? index : ''}`;
}

const LOOKS: Record<string, string>[] = [
  { skin: 'skin_grey' },
  { skin: 'skin_wallaby', pouch: 'pouch_joey' },
  { skin: 'skin_tree', hat: 'hat_explorer' },
  { skin: 'skin_white' },
  { skin: 'skin_black', glasses: 'glasses_round' },
  { skin: 'skin_blue', backpack: 'backpack_vine' },
];

/** What a bot wears, so that five kangaroos can be told apart. */
export function botLook(index: number): Record<string, string> {
  return LOOKS[index % LOOKS.length] ?? {};
}

/** How well the bot with this index plays: 0.45 to 0.9, so a round has an easy one and a hard one in it. */
export function botSkill(index: number): number {
  return 0.45 + (index % 4) * 0.15;
}

/** How good the bots are, as whoever practises picks. */
export type BotLevel = 'easy' | 'medium' | 'hard';
export const BOT_LEVELS: readonly BotLevel[] = ['easy', 'medium', 'hard'];
export const isBotLevel = (value: unknown): value is BotLevel => BOT_LEVELS.includes(value as BotLevel);

const LEVEL_SKILL: Readonly<Record<BotLevel, number>> = { easy: 0.2, medium: 0.65, hard: 0.89 };

/** How well the bot with this index plays at a level: no two in a row alike, and none out of its level. */
export function botLevelSkill(level: BotLevel, index: number): number {
  return LEVEL_SKILL[level] + ((index % 4) - 1.5) * 0.07;
}
