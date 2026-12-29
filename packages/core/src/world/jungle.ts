import { Rand, hashString } from '../math/rand.js';
import { vec3 } from '../math/vec3.js';
import { fractalNoise2 } from '../math/noise.js';
import { LOG_HALF_LENGTH, LOG_RADIUS, LevelBuilder } from './builder.js';
import { registerLevel } from './registry.js';
import { heightfieldHeight, heightfieldMaxX, heightfieldMaxZ } from '../physics/heightfield.js';
import type { ThingKind } from './things.js';
import type { BoxCollider, HeightfieldCollider } from '../physics/types.js';
import type { LevelDef, PropKind } from './level.js';

export const JUNGLE_SEED = hashString('kangaroo-chase/jungle-world/v1');

/**
 * Jungle World — the launch map.
 *
 * Three connected districts, each with a distinct movement vocabulary:
 *   Jungle  (x ≈ 0)    climbing trees, branch hopping, bouncy mushrooms — the tutorial ground.
 *   Cave    (x ≈ -70)  tight, dark, slippery: short sightlines favour the runner.
 *   Canyon  (x ≈ +75)  vertical walls and gaps: wall-bounce and long jumps rule here.
 *
 * Generated deterministically from a seed so client and server build an identical world
 * without shipping mesh data, and so a bug is always reproducible.
 */
export function buildJungleWorld(seed = JUNGLE_SEED): LevelDef {
  const rand = new Rand(seed);
  const b = new LevelBuilder(rand);

  const { ground, river } = buildTerrain(b);
  buildJungleDistrict(b, rand);
  buildCaveDistrict(b, rand);
  buildCanyonDistrict(b, rand);
  buildParkourRoute(b);

  /**
   * The lobby: where you land, ringed by a door into every mode.
   *
   * The ring stays centred on the origin — the landmark tree in the middle of it is the rally
   * point and looks like one. The *spawn* sits three metres south of it, because the origin is
   * the tree's own axis: the first version of this put every arriving player inside a 26-metre
   * trunk, dead centre, and left the physics to shove them out. Nothing failed loudly, which is
   * why it survived until a test went looking for spawns buried in scenery.
   */
  b.spawn(vec3(0, 0.5, 3), 0, 'jungle', 'lobby');
  b.lobbyToys(vec3(0, 0.5, 0), 0);
  // Three boards on the river's west bank, over its deep southern reach.
  for (const [z, height] of [[33, 3], [40, 6], [47, 9]] as const) b.board(34.6, z, 0, -0.15, height, Math.PI / 2, 7.4, 'jungle');
  // The fight cage, south-west of the doors on open ground (measured: the nearest clear 16 m disc).
  b.cage(-18, 0, -19, 'jungle');
  // Croc Crossing's pool, on open ground.
  // The twin cage, on the open floor north of the lobby (measured: clear, and level within half a metre).
  b.twinCage(-17, 0, 38, 'jungle');
  b.crossing(-12, -42, false, 0, 'jungle');

  // Everything that stands on the floor exists now, so the floor can take its shape round it; the
  // undergrowth is scattered after, onto the ground as it finally is.
  b.sculpt(ground, (x, z, free) => jungleFloorHeight(x, z, free, seed));
  // Somewhere to climb when you are chased, where there was nothing within 15 m (measured over the
  // whole leash: 28 % of the ground, 5 % with these). See `LevelBuilder.lookout`.
  for (const [x, z, turn] of [[-6, 54, 2], [54, -14, 0], [24, -52, 2], [-34, -46, 3], [-40, 46, 1]] as const) b.lookout(x, z, (turn * Math.PI) / 4, 'jungle');
  dressWorld(b, rand);
  // The river's southern reach is deep enough to swim in, behind a bar of ground; north of it, where
  // the way to the canyon crosses, it is the wade it always was. Dug last of all: see
  // `LevelBuilder.pool`. All 88 m of it deep was tried first, and took bot tags in a round of
  // Kangaroo Chase from 494 to 289 (48 seeds): every crossing was a swim, and a swim ended the chase.
  b.pool(ground, river, { minZ: 20, bar: 2, depth: 2.8, slope: 6, drop: 0.15 });

  b.zone('jungle', vec3(0, 0, 0), 72, 'jungle', 0.05);
  b.zone('cave', vec3(-72, 0, 0), 34, 'cave', 0.75);
  b.zone('canyon', vec3(76, 0, 6), 42, 'canyon', 0.15);

  // Last, so it measures every floor that exists: wall off each edge that drops straight to the
  // kill plane with a cliff nobody can jump or climb. See `LevelBuilder.enclose`.
  const killPlaneY = -35;
  b.enclose(killPlaneY, 'cliffRock');
  b.hideSecrets(90 * 0.75); // the bot leash: `playRadius` * 0.75
  buildVineRoutes(b);
  // A log ferry across the pool's north end, and a rope bridge over the canyon's top two ledges.
  // After the secrets are hidden and the edges walled, like the vines: neither is ground.
  b.raft(46, 23.4, -0.15, 7.6, Math.PI / 2, 18, 'jungle');
  b.ropeBridge(vec3(77.6, 22.35, 24), vec3(92.4, 24.75, 29.2), 0.6, 'canyon');

  buildLeftBehind(b);
  buildRaceClimbs(b);

  return b.build({
    id: 'jungle-world',
    name: 'Jungle World',
    // 2: the cave and canyon ramps reach their own floors. `ramp()` stopped inflating low steps
    // upward, and both ramps now ask for the -4 those floors actually sit at instead of the -8
    // that only looked right while the builder was halving it.
    // 3: yawed boxes collide where they are drawn (physics used the mirror rotation), and tree
    // branches run out of their trunks instead of across them.
    // 4: walled edges, and the cave and canyon ramps are solid to their floors.
    // 5: loose balls in the lobby.
    // 6: the floor is terrain. It rolls, it slopes down into the cave instead of dropping four
    // metres at its mouth, the river runs in a bed, and the canyon approach has no lip.
    // 7: fallen logs are solid and lie down — six were posts, and the undergrowth's could be walked through.
    // 8: boundary walls stop where their run ends instead of padding onto the floor beside it.
    //    It had closed the gap round the north end of the canyon's west wall to 0.5 m.
    // 9: a fight cage beside the lobby, and a tenth door (Cage Fight) in the ring.
    // 12: the river's southern reach is a pool 2.65 m deep, and swum.
    // 12: vines to swing on, over the river and between tree-village platforms, and their four trees.
    // 14: diving boards over the pool, and an eleventh door (Cannonball).
    // 15: a raft on the pool and a rope bridge across the canyon.
    // 18: barrels, crates and lanterns left by the cage, on the docks and on two platforms.
    // 19: a twin cage (Mob Brawl).
    // 20: lookouts round the edge, to climb when chased.
    // 21: the lighting rigs over the cages have legs.
    // 22: two rock stacks to climb, and the race ends on the cave's top ledge: its last leg but one hung
    //    between smooth walls, its finish in open air, and neither could be reached on the arms.
    version: 22,
    seed,
    killPlaneY,
    // 90 is the largest radius that abandons the empty margin and the smallest that keeps every
    // authored zone in play. See `LevelDef.playRadius`; measured per map, not chosen as a round number.
    playRadius: 90,
    ambientColor: 0x4c6b3f,
    skyColor: 0x8fd3ff,
    fogDensity: 0.0075,
  });
}

/**
 * The jungle floor, as terrain. See `jungleFloorHeight` for its shape.
 *
 * It was a 124 m slab of dirt at exactly y = 0, and everything that joined it to the districts
 * below was a box: the cave ramp was built *inside* the slab (every point over it read the slab's
 * own 0.00), so the real way into the cave was a 4 m sheer drop inside its mouth; and the upper
 * half of the canyon ramp was buried the same way, leaving a 2 m lip at the slab's edge.
 *
 * It reaches four metres further west than the slab did, into the cave's mouth, so the slope down
 * to the cave floor has room. `bottom` is the cave and canyon floors' own bottom, so where the two
 * meet the ground is solid all the way down.
 */
function buildTerrain(b: LevelBuilder): { ground: HeightfieldCollider; river: BoxCollider } {
  const ground = b.terrain({ minX: -66, maxX: 62, minZ: -62, maxZ: 62, cellSize: 2, base: 0, bottom: -8, surface: 'dirt', zone: 'jungle' });
  // Sand shoreline strip to the south — open ground where chasers can catch runners.
  b.box(vec3(0, -1.8, 70), vec3(62, 2, 12), 'sand', 0, 'jungle');
  // River between jungle and canyon: slows you down, so bridges and vines matter. Laid as a box of
  // water, so everything placed after it keeps out of it, and its deep end dug at the last (`LevelBuilder.pool`).
  const river = b.box(vec3(46, -1.6, 10), vec3(10, 1.6, 44), 'water', 0, 'jungle');
  // Canyon floor.
  b.box(vec3(84, -6, 6), vec3(30, 2, 40), 'rock', 0, 'canyon');
  // Cave floor (lower, wet).
  b.box(vec3(-78, -6, 0), vec3(28, 2, 30), 'wetRock', 0, 'cave');
  // Ramps connecting the three districts. Each ends at its district's floor: the canyon and cave
  // floors above are boxes centred at y -6 with a half-height of 2, so both walking surfaces are
  // at **-4**, and that is what a ramp down to them has to ask for.
  //
  // Both said -8 until now, and looked right anyway, because `LevelBuilder.ramp()` was halving
  // every descent: its step tops landed at `y/2 + 0.3`, so -8 drew a ramp bottoming out at -3.7,
  // a third of a metre above the -4 floor. The number in the level was tuned against the bug
  // rather than against the geometry. With `ramp()` fixed, -8 would drive the lower half of each
  // ramp underneath its own floor — walkable only down to -4, so the same drop covered in half
  // the run, twice as steep as the map has ever played.
  //
  // The cave ramp is gone: the ground slopes into the cave now. Only the canyon ramp's lower half
  // was ever above ground — from the slab's edge at x = 62 down to the canyon floor — and that is
  // the half kept; the terrain comes down to meet its top.
  b.ramp(68.5, 6, 14, 13, -2, -4, Math.PI / 2, 'canyon');
  return { ground, river };
}

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** 1 inside [lo, hi], falling to 0 over `blend` outside it. */
const band = (x: number, lo: number, hi: number, blend: number): number =>
  x < lo ? smooth(lo - blend, lo, x) : x > hi ? 1 - smooth(hi, hi + blend, x) : 1;

/** Mixed with the level seed, so a different seed is a different floor as well as different trees. */
const RELIEF_SALT = hashString('kangaroo-chase/jungle-world/relief');
/** The trunks the tree village's platforms stand on: a little thicker than a jungle tree's. */
const VILLAGE_TRUNK_RADIUS = 0.6;

/**
 * The shape of the jungle floor. Three terms, and only the first is held flat round the things
 * built on the ground (`free`, see `LevelBuilder.sculpt`):
 *
 * - **Relief**: swells up to about a metre, 30 m across, with smaller bumps on them. Gentle enough
 *   to run over flat out — nowhere near the capsule's 53° limit — and tall enough to break a
 *   sightline for a crouching player, which on a map about not being seen is worth having.
 * - **The cave mouth**: from the entrance pillars (x = -53) down to the cave floor at x = -66,
 *   between the cave's side walls. A slope instead of a 4 m drop.
 * - **The river bed** under the water, which used to sit exactly on the slab's top: two surfaces
 *   at the same depth, and the transparent one flickered over the dirt. The
 *   deep southern reach is dug out of it afterwards (`LevelBuilder.pool`).
 * - **The canyon notch**: from the river's bank down to the canyon ramp's top at the old edge,
 *   across the ramp's width.
 */
function jungleFloorHeight(x: number, z: number, free: number, seed: number): number {
  const relief = 1.1 * fractalNoise2(seed ^ RELIEF_SALT, x, z, 30, 3, 0.45);
  // Full depth to the cave walls' inner faces (|z| = 28), blended out inside the walls themselves.
  const caveMouth = -4 * smooth(-53, -66, x) * band(z, -28, 28, 3);
  const riverBed = -1.2 * band(x, 37.5, 54.5, 1.5) * band(z, -32.5, 52.5, 1.5);
  const canyonNotch = -2.09 * smooth(56.5, 62, x) * band(z, -1, 13, 4);
  return relief * free + Math.min(caveMouth, riverBed, canyonNotch);
}

/**
 * Scatter decorative props across a rectangle of ground.
 *
 * Shared by all three districts, because the alternative is three copies of the same loop that
 * drift apart — and the first version of this, written inline for the jungle, put fifteen props
 * off the edge of the map. A circular scatter of radius 78 around a floor that is a 62-metre
 * *square* leaves everything past the edge floating over nothing, which is invisible from the
 * middle of the map and obvious from anywhere near the rim.
 *
 * So the area is a rectangle, matching the floors, and every position is checked against the
 * ground it is supposed to be standing on. Two rules do the work:
 *
 *   - **Stand on something.** A position with no floor under it is rejected outright.
 *   - **Do not stand inside something.** A position under a wall, a pillar, a tree trunk or a
 *     boulder is rejected too, or bushes sprout through the rock.
 *
 * Weighted rather than uniform: a forest floor is mostly leaves with the occasional rock, and an
 * even mix of six kinds reads as a display case.
 */
function scatter(
  b: LevelBuilder,
  rand: Rand,
  options: {
    /** `log` is not a prop: a log is solid, and placed with `LevelBuilder.fallenLog`. */
    kinds: [PropKind | 'log', number][];
    count: number;
    /** Ground rectangle: [minX, maxX, minZ, maxZ]. */
    area: [number, number, number, number];
    /** Height the props sit at — the top of the floor they stand on. */
    y: number;
    scale: [number, number];
    tint?: number;
    /** Collider zone for the logs. */
    zone?: string;
  },
): number {
  const { kinds, count, area, y, scale } = options;
  const [minX, maxX, minZ, maxZ] = area;
  const total = kinds.reduce((sum, [, w]) => sum + w, 0);

  // `Collider` is a union and only the box arm has half-extents, so the narrowing is explicit.
  // Spheres and cylinders are skipped on purpose: every floor in this world is a box, and a
  // rounded obstacle is small enough that a bush beside it costs nothing.
  const boxes = b.colliders.filter((c): c is BoxCollider => c.kind === 'box');
  // A floor at the height being dressed, not any box lower down: with the jungle slab gone, "top at
  // or below y" also let the cave floor 4 m down count as ground for a bush meant for the jungle.
  const floors = boxes.filter((c) => Math.abs(c.center.y + c.half.y - y) <= 0.75);
  /**
   * Terrain is a floor at its own height, not at `y`: a bush on a swell stands on the swell. Within
   * a metre and a half of `y` it is the ground this scatter is dressing; well above `y` it is
   * ground over the floor being dressed — the jungle's over the cave's mouth — and a prop there
   * would be buried.
   */
  const terrains = b.colliders.filter((c): c is HeightfieldCollider => c.kind === 'heightfield');
  const terrainAt = (x: number, z: number): number | null => {
    for (const t of terrains) {
      if (x >= t.minX && x <= heightfieldMaxX(t) && z >= t.minZ && z <= heightfieldMaxZ(t)) return heightfieldHeight(t, x, z);
    }
    return null;
  };
  /**
   * Something solid standing in the space a prop would occupy — not merely something above it.
   *
   * The distinction is the whole rule. "Anything whose top is higher than the floor" also
   * describes a ceiling, and the cave has one covering every square metre of it: under that
   * reading the cave rejected all 150 attempts and came out as bare as before, which is exactly
   * the emptiness this was meant to fix. What matters is whether the box's *vertical span*
   * overlaps the couple of metres the prop stands in.
   */
  const standHeight = 2;
  const blocked = (x: number, z: number, at: number): boolean =>
    boxes.some(
      (c) =>
        c.center.y - c.half.y < at + standHeight &&
        c.center.y + c.half.y > at + 0.2 &&
        Math.abs(x - c.center.x) <= c.half.x + 0.4 &&
        Math.abs(z - c.center.z) <= c.half.z + 0.4,
    );
  const covers = (list: BoxCollider[], x: number, z: number, pad: number): boolean =>
    list.some((c) => Math.abs(x - c.center.x) <= c.half.x + pad && Math.abs(z - c.center.z) <= c.half.z + pad);

  let placed = 0;
  for (let i = 0; i < count; i++) {
    let x = 0;
    let z = 0;
    let at = y;
    let ok = false;
    // A bounded search, not a while(true): a badly chosen area must cost a few wasted rolls, not
    // hang the level build — and the caller finds out by getting fewer props than it asked for.
    for (let attempt = 0; attempt < 12 && !ok; attempt++) {
      x = rand.range(minX, maxX);
      z = rand.range(minZ, maxZ);
      const ground = terrainAt(x, z);
      if (ground !== null && Math.abs(ground - y) <= 1.5) {
        at = ground;
        ok = !blocked(x, z, at);
      } else {
        at = y;
        ok = (ground === null || ground < y) && covers(floors, x, z, -0.5) && !blocked(x, z, at);
      }
    }
    if (!ok) continue;

    let roll = rand.range(0, total);
    let kind = (kinds[0] as [PropKind | 'log', number])[0];
    for (const [candidate, weight] of kinds) {
      roll -= weight;
      if (roll <= 0) {
        kind = candidate;
        break;
      }
    }
    const yaw = rand.range(0, Math.PI * 2);
    const size = rand.range(scale[0], scale[1]);
    if (kind === 'log') {
      // Solid, so it may still be refused here: by ground too uneven to lie on, or by what is in its way.
      if (!b.fallenLog(x, at, z, yaw, LOG_HALF_LENGTH * size, LOG_RADIUS * size, options.zone)) continue;
    } else if (kind === 'rock' || kind === 'boulder') {
      // Solid too: a rock you could walk through, and the camera end up inside, was A32. Refused
      // the same way, and at the same cost in random draws, so nothing placed after it moves.
      // A `boulder` is a solid rock as well, not the 3 m pillar model: measured over 48 seeds,
      // solid pillars nobody can hop took bots from 2.6 % of the round stuck to 4.3 % (a round
      // collider, 3.4 %; 2.5 m of clearance, still worse), and solid rocks to 2.8 %.
      if (!b.solidRock(x, at, z, yaw, size, options.zone)) continue;
    } else {
      b.prop(kind, vec3(x, at, z), yaw, size, options.tint ?? i % 4);
    }
    placed++;
  }
  return placed;
}

function buildJungleDistrict(b: LevelBuilder, rand: Rand): void {
  // A ring of climbable trees. Branch grips form the aerial route across the district.
  const treeCount = 26;
  for (let i = 0; i < treeCount; i++) {
    const angle = (i / treeCount) * Math.PI * 2 + rand.range(-0.12, 0.12);
    const dist = rand.range(12, 52);
    const x = Math.sin(angle) * dist;
    const z = Math.cos(angle) * dist;
    b.tree(x, z, rand.range(9, 19), 'jungle', i % 3);
  }

  // Central landmark tree — tall, always visible, the natural rally point.
  b.tree(0, 0, 26, 'jungle', 0);
  for (let i = 0; i < 5; i++) {
    const y = 5 + i * 4;
    const angle = i * 1.9;
    b.platform(Math.sin(angle) * 4.5, y, Math.cos(angle) * 4.5, 3.4, 3.4, 'jungle', angle);
  }

  // Bouncy mushrooms: the fastest way up, and readable to a brand-new player.
  b.mushroom(-14, 0, 8, 1.6);
  b.mushroom(11, 0, -17, 1.4);
  b.mushroom(24, 0, 20, 1.5);
  b.mushroom(-28, 0, -22, 1.7);

  // Rocks for cover and short wall-bounce lines.
  b.rocks(18, 6, 5, 2.1);
  b.rocks(-22, 24, 6, 1.8);
  b.rocks(6, -32, 4, 2.6);

  // Fallen logs: knee-high obstacles to hop, or to run along. They used to be a log prop over a
  // *vertical* cylinder collider — a 4 m post nobody could see the log in.
  for (let i = 0; i < 6; i++) {
    const x = rand.range(-40, 40);
    const z = rand.range(-40, 40);
    const yaw = rand.range(0, Math.PI);
    b.fallenLog(x, 0, z, yaw, LOG_HALF_LENGTH, LOG_RADIUS, 'jungle');
  }

  // Tree village: linked one-way platforms high in the canopy.
  const villageRadius = 16;
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2;
    const x = -30 + Math.sin(angle) * villageRadius;
    const z = 10 + Math.cos(angle) * villageRadius;
    const y = 12 + (i % 3) * 2.2;
    b.platform(x, y, z, 5, 5, 'jungle', angle);
    b.prop('banner', vec3(x, y, z), angle, 1, i % 3);
    // The trunk each platform is built on, on its outer edge and standing a metre proud of it, so
    // climbing it ends in a mantle onto the boards. There was none: twelve to sixteen metres up
    // over open ground, the village — and the race's third checkpoint on it — could be reached
    // only by holding grab and jump, which launched a player off the floor fifteen times a second.
    // Under the middle of a platform a trunk would lead only to its underside. No random draws, so
    // nothing placed after the village moves.
    const out = 2.5 + VILLAGE_TRUNK_RADIUS;
    const top = y + 1;
    b.trunk(x + Math.sin(angle) * out, z + Math.cos(angle) * out, VILLAGE_TRUNK_RADIUS, top, 'jungle');
  }

  b.spawn(vec3(0, 0.5, -14), 0, 'jungle', 'runner');
  b.spawn(vec3(14, 0.5, 12), -2.2, 'jungle', 'runner');
  b.spawn(vec3(-16, 0.5, 6), 1.6, 'jungle', 'runner');
  b.spawn(vec3(8, 0.5, 26), 3.1, 'jungle', 'runner');
  b.spawn(vec3(-8, 0.5, 30), 3.0, 'jungle', 'runner');
  b.spawn(vec3(0, 0.5, 44), Math.PI, 'jungle', 'chaser');
  b.spawn(vec3(22, 0.5, -26), 0.6, 'jungle', 'chaser');
}

function buildCaveDistrict(b: LevelBuilder, rand: Rand): void {
  const cx = -78;
  // Cave shell: walls and ceiling made of large boxes; the mouth faces the jungle.
  b.box(vec3(cx, 6, -30), vec3(28, 14, 2), 'rock', 0, 'cave');
  b.box(vec3(cx, 6, 30), vec3(28, 14, 2), 'rock', 0, 'cave');
  b.box(vec3(cx - 28, 6, 0), vec3(2, 14, 30), 'rock', 0, 'cave');
  b.box(vec3(cx, 18, 0), vec3(28, 2, 30), 'rock', 0, 'cave');
  // Entrance pillars leave two gaps: a wide one and a crouch-only shortcut.
  b.box(vec3(cx + 27, 6, -12), vec3(2, 14, 12), 'rock', 0, 'cave');
  b.box(vec3(cx + 27, 10, 12), vec3(2, 10, 12), 'rock', 0, 'cave');

  // Stalagmites and stalactites: cover, and wall-bounce surfaces in a tight space.
  //
  // The range stops well short of the mouth on purpose. The jungle floor slab reaches x = -62 and
  // fills the four metres directly above the cave floor from there inwards, so a stalagmite in the
  // last stretch of the mouth grew straight into it — buried to the tip in rock nobody could see
  // it through. Ending at -66 leaves a couple of metres of margin and still gives forty metres of
  // cave to stand in.
  for (let i = 0; i < 22; i++) {
    const x = cx + rand.range(-24, 12);
    const z = rand.range(-26, 26);
    const h = rand.range(1.6, 5.2);
    b.cylinder(vec3(x, -4 + h / 2, z), rand.range(0.5, 1.1), h / 2, 'wetRock', 'cave');
    b.prop('stalagmite', vec3(x, -4, z), rand.range(0, Math.PI * 2), h / 3, 1);
  }

  // Crystal ledges — the climbing route to the upper tunnel.
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const x = cx - 18 + t * 34;
    const y = -3 + t * 12;
    const z = Math.sin(t * 5.5) * 16;
    b.box(vec3(x, y, z), vec3(2.6, 0.4, 2.6), 'rock', t * 0.7, 'cave');
    b.grip(vec3(x, y + 0.4, z), vec3(0, 1, 0), 'ledge');
    b.prop('crystal', vec3(x, y + 0.4, z), t * 3, 1 + t, 2);
  }

  // Underground pool: slows anyone who drops in, punishing a careless chase.
  b.box(vec3(cx - 10, -4.4, 14), vec3(8, 0.6, 8), 'water', 0, 'cave');

  b.spawn(vec3(cx + 10, -3.5, 4), -Math.PI / 2, 'cave', 'runner');
  b.spawn(vec3(cx - 12, -3.5, -10), Math.PI / 2, 'cave', 'runner');
}

/** The highest of the cave's crystal ledges, its middle. */
const CAVE_TOP = vec3(-62, 9, Math.sin(5.5) * 16);
/** Where the race goes up in the canyon. */
const CANYON_STACK = vec3(84, 12, 12);

/**
 * Something to climb under the two places the race goes up to. Both were made for legs that leapt from
 * ledge to ledge: the canyon's walls hold nobody, and the gaps are further than a pair of arms throws a
 * kangaroo.
 */
function buildRaceClimbs(b: LevelBuilder): void {
  const stack = (x: number, z: number, from: number, to: number, radius: number, zone: string): void => {
    b.cylinder(vec3(x, (from + to) / 2, z), radius, (to - from) / 2, 'rock', zone);
  };
  stack(CANYON_STACK.x, CANYON_STACK.z, -5, 10.5, 1.5, 'canyon');
  // Beside the ledge and as high as it is, so that whoever gets up one steps across to the other.
  stack(CAVE_TOP.x - 3.4, CAVE_TOP.z - 1, -5, CAVE_TOP.y + 0.4, 1.3, 'cave');
}

function buildCanyonDistrict(b: LevelBuilder, rand: Rand): void {
  const cx = 84;
  // Two tall canyon walls with a gap between: the wall-bounce corridor.
  b.box(vec3(cx - 12, 10, 6), vec3(3, 18, 38), 'smoothStone', 0, 'canyon');
  b.box(vec3(cx + 14, 10, 6), vec3(3, 18, 38), 'smoothStone', 0, 'canyon');
  // Climbable ledges staggered up both faces.
  for (let i = 0; i < 12; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const y = -2 + i * 2.4;
    const z = -28 + i * 5.2;
    const x = cx + side * (i % 2 === 0 ? 8.4 : 10.4);
    b.box(vec3(x, y, z), vec3(2.2, 0.35, 2.4), 'rock', 0, 'canyon');
    b.grip(vec3(x, y + 0.35, z), vec3(0, 1, 0), 'ledge');
  }

  // Floating rock islands across the gap — the long-jump gauntlet.
  for (let i = 0; i < 7; i++) {
    const y = 4 + i * 2.1;
    const z = -22 + i * 7.5;
    b.sphere(vec3(cx + (i % 2 === 0 ? -3 : 3), y, z), rand.range(2.2, 3.2), 'rock', 'canyon');
  }

  // Waterfall + plunge pool at the canyon head.
  b.box(vec3(cx, -4.4, 40), vec3(12, 0.6, 8), 'water', 0, 'canyon');
  // The rock the falls come over, solid like every other: drawn as the rock sphere it stands on.
  b.sphere(vec3(cx, -4 + 3.6 * 0.55, 44), 3.6, 'rock', 'canyon');
  b.prop('rock', vec3(cx, -4, 44), 0, 3.6, 1);

  // Ruined arch: a landmark that doubles as a climb.
  b.box(vec3(cx - 2, 2, -34), vec3(1.2, 6, 1.2), 'rock', 0.2, 'canyon');
  b.box(vec3(cx + 4, 2, -34), vec3(1.2, 6, 1.2), 'rock', -0.2, 'canyon');
  b.box(vec3(cx + 1, 8.5, -34), vec3(4.6, 0.9, 1.2), 'rock', 0, 'canyon');
  b.grip(vec3(cx + 1, 9.4, -34), vec3(0, 1, 0), 'ledge');

  b.spawn(vec3(cx, -3.5, -20), 0, 'canyon', 'runner');
  b.spawn(vec3(cx + 6, -3.5, 20), Math.PI, 'canyon', 'runner');
}

/**
 * Vines to swing on, each hung from a bough grown for it (`player/vine.ts`).
 *
 * After everything else, boundary and boomerangs included, and without one random draw: nothing
 * that was on the map before them moves. Heights are chosen from the ground a player leaves: the
 * end of each rope is a hand's reach over it, so a swing at the bottom of its arc clears the
 * river, and one off a platform comes down on the next.
 */
function buildVineRoutes(b: LevelBuilder): void {
  // Across the river, bank to bank, five metres apart: one swing's far end reaches the next. The
  // trees stand back from the banks, which leaves a run-up between trunk and rope.
  bough(b, 30.5, 28, 11, Math.PI / 2, 8, 15.5);
  bough(b, 60, 28, 11, -Math.PI / 2, 8, 14);
  for (const x of [38.5, 43.5, 48.5, 53.5]) b.vine(x, 7, 28, 6);

  // Between tree-village platforms (`buildJungleDistrict`), over the middle of the gap. Only gaps
  // that are level or go down: a swing gains nobody height.
  const gap = (i: number, height: number, out: number): void => {
    const angle = ((i + 0.5) / 7) * Math.PI * 2;
    const middle = 16 * Math.cos(Math.PI / 7);
    const at = (r: number): [number, number] => [-30 + Math.sin(angle) * r, 10 + Math.cos(angle) * r];
    const [tx, tz] = at(middle + out);
    const [x, z] = at(middle);
    bough(b, tx, tz, height + 9, angle + Math.PI, height + 7, out + 0.3);
    b.vine(x, height + 6, z, 5);
  };
  gap(6, 12, 6); // 12 m to 12 m
  gap(5, 16.4, 4); // 16.4 m down to 12 m
}

/** A tree with one long bough at `y`, out `length` from the middle of its trunk towards `angle`. */
function bough(b: LevelBuilder, x: number, z: number, height: number, angle: number, y: number, length: number): void {
  const radius = 0.6;
  // Two metres into the ground, which rolls: a trunk cut off at 0 would stand clear of a hollow.
  b.trunk(x, z, radius, height, 'jungle', -2);
  b.prop('tree', vec3(x, height * 0.78, z), angle, height / 13, 1);
  const half = (length - radius) / 2;
  const r = radius + half;
  const branch = b.box(vec3(x + Math.sin(angle) * r, y, z + Math.cos(angle) * r), vec3(0.28, 0.18, half), 'wood', angle, 'jungle');
  if (branch.kind === 'box') branch.drawAs = 'branch';
}

/** Parkour route: jungle floor → canopy → canyon walls → cave → finish. */
function buildParkourRoute(b: LevelBuilder): void {
  b.spawn(vec3(0, 0.5, -50), 0, 'jungle', 'start');
  b.checkpoint(vec3(0, 0.5, -50), 4);
  b.checkpoint(vec3(11, 1.4, -17), 3.5); // first mushroom
  b.checkpoint(vec3(0, 13, 4.5), 4); // central tree platforms
  b.checkpoint(vec3(-30, 12.6, 26), 4.5); // tree village
  b.checkpoint(vec3(62, 2, 6), 5); // canyon ramp
  b.checkpoint(CANYON_STACK, 5); // canyon ledges
  b.checkpoint(vec3(-51, -3, 0), 5); // cave entrance
  b.checkpoint(vec3(CAVE_TOP.x, CAVE_TOP.y + 0.4, CAVE_TOP.z), 4, true); // the cave's top ledge — finish
}

/**
 * Decorative ground cover, applied after every district is standing.
 *
 * Ordering is the whole reason this is its own pass. `scatter` avoids the colliders it can see,
 * and when the jungle dressed itself inside `buildJungleDistrict` the cave and canyon did not
 * exist yet — so ten props were placed straight through the cave entrance pillars, which are
 * built two functions later. Nothing about the scattering was wrong; it was simply asked the
 * question too early.
 */
function dressWorld(b: LevelBuilder, rand: Rand): void {
  const caveX = -78;
  const canyonX = 84;

  // Undergrowth. Square, not circular: the jungle floor is a 62-metre square, so a circle wide
  // enough to reach the corners spills off the edges — and one that fits inside leaves the corners
  // bare. The floors decide the shape.
  scatter(b, rand, {
    kinds: [
      ['bush', 34],
      ['flower', 22],
      ['mushroom', 14],
      ['rock', 14],
      ['log', 9],
      ['boulder', 7],
    ],
    count: 300,
    area: [-58, 58, -58, 58],
    y: 0,
    scale: [0.75, 1.4],
  });

  // The southern shoreline is its own strip of ground and was left completely bare. Sparser and
  // scrubbier than the forest floor, because sand is.
  scatter(b, rand, {
    kinds: [
      ['bush', 30],
      ['rock', 34],
      ['flower', 18],
      ['log', 18],
    ],
    count: 60,
    area: [-58, 58, 60, 80],
    y: 0.2,
    scale: [0.7, 1.2],
  });
  /**
   * Cave floor dressing.
   *
   * The cave was 22 stalagmites and eight crystal ledges on bare wet rock — readable, and
   * completely empty between the landmarks. Short sightlines are the point of this district, so
   * the floor is what a player actually sees: it gets rubble and small crystal clusters, with the
   * crystals frequent enough to give the dark a little glint without turning it into a cavern of
   * treasure.
   *
   * The area stops short of the shell walls on every side; `scatter` would reject anything inside
   * them anyway, but wasting eleven of twelve attempts per prop just to be told so is a poor way
   * to spend a level build.
   */
  scatter(b, rand, {
    kinds: [
      ['rock', 40],
      ['stalagmite', 22],
      ['crystal', 16],
      ['boulder', 14],
      ['mushroom', 8],
    ],
    count: 150,
    area: [caveX - 24, caveX + 24, -26, 26],
    y: -4,
    scale: [0.5, 1.05],
    tint: 2,
  });
  /**
   * Canyon floor dressing.
   *
   * Rubble and scrub, with almost no foliage: this is the dry district, and the point of contrast
   * with the jungle is that things do not grow here. Scattered across the whole canyon floor
   * rather than only the corridor between the walls, because the aprons outside them are ground a
   * player runs over on the way in and were bare.
   *
   * `scatter` keeps props out of the wall footprints itself, so the area can simply be the floor.
   */
  scatter(b, rand, {
    kinds: [
      ['rock', 44],
      ['boulder', 26],
      ['bush', 16],
      ['log', 8],
      ['flower', 6],
    ],
    count: 170,
    area: [canyonX - 28, canyonX + 28, -32, 44],
    y: -4,
    scale: [0.6, 1.25],
    tint: 1,
    zone: 'canyon',
  });
}

registerLevel({
  id: 'jungle-world',
  name: 'Jungle World',
  description: 'Climb the trees, hop the branches, bounce the mushrooms. The map the game teaches you on.',
  build: buildJungleWorld,
});

/** What the people who built the platforms left lying about: against walls and in corners, in nobody's way. */
function buildLeftBehind(b: LevelBuilder): void {
  // Stacked against the fight floor, on the side the lobby looks at.
  b.thing('barrel', -10.38, 0, -21.6, 0.4, 'jungle');
  b.thing('barrel', -10.36, 0, -20.78, 2.1, 'jungle');
  b.thing('bucket', -9.92, 0, -21.2, 0.9, 'jungle');
  b.thing('crate', -10.52, 0, -19.9, Math.PI / 2 + 0.04, 'jungle');
  b.thing('lantern', -10.5, 0.35, -19.75, 0.5, 'jungle');
  b.thing('tub', -10.42, 0, -19.05, 1.3, 'jungle');
  // On the far dock of the crossing, in the corners. The near one is where sixteen players start.
  b.thing('crate', -16.35, 1.75, -28.83, 0.05, 'jungle');
  b.thing('lantern', -16.5, 2.1, -28.83, 1.1, 'jungle');
  b.thing('bucket', -15.7, 1.75, -28.8, 2, 'jungle');
  b.thing('barrel', -7.65, 1.75, -28.95, 1, 'jungle');
  b.thing('tub', -8.45, 1.75, -28.88, 0, 'jungle');
  // Two platforms somebody slept on.
  corner(b, vec3(-23.1, 12.22, -4.4), 2.69, [['crate', -1.95, -2.1, 0], ['axe', -1.95, -2.1, 0.5], ['lantern', -1.3, -2.2, 0.8]]);
  corner(b, vec3(-17.5, 14.42, 20), 0.9, [['barrel', -2, -2, 0], ['bucket', -1.35, -2.2, 0.7]]);
}

/** Things on a platform turned by `yaw`, placed in its own directions. */
function corner(b: LevelBuilder, deck: { x: number; y: number; z: number }, yaw: number, things: readonly (readonly [ThingKind, number, number, number])[]): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const [kind, x, z, turn] of things) {
    b.thing(kind, deck.x + x * c + z * s, kind === 'axe' ? deck.y + 0.35 : deck.y, deck.z - x * s + z * c, yaw + turn, 'jungle');
  }
}
