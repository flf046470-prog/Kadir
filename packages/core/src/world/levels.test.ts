import { describe, expect, it } from 'vitest';

import { capsuleFits } from '../physics/character.js';
import { SurfaceFlags } from '../physics/types.js';
import type { Collider, RaycastResult } from '../physics/types.js';
import { PhysicsWorld } from '../physics/world.js';
import { heightfieldHeight, heightfieldMaxX, heightfieldMaxZ } from '../physics/heightfield.js';
import { vec3 } from '../math/vec3.js';
import type { Vec3 } from '../math/vec3.js';
import { Rand } from '../math/rand.js';
import { Buttons, createIntent } from '../input/intent.js';
import { respawnPlayer } from '../player/state.js';
import { Simulation } from '../sim/simulation.js';
import '../modes/index.js';
import { LevelBuilder, SURFACES } from './builder.js';
import { buildLevel, listLevels } from './registry.js';
import { buildOutbackWorld } from './outback.js';
import { zoneAt } from './zone.js';
import './index.js';

/**
 * Rules every map has to obey, checked against every map that exists.
 *
 * Written after building the third one, because both of the real bugs in it were things the
 * existing tests had no opinion about — and both were found by *driving* the map rather than by
 * reading it, which is exactly the kind of thing that should not need finding twice.
 */

/** Is `point` inside this collider? Exact for boxes, including yawed ones. */
function inside(collider: Collider, point: Vec3): boolean {
  if (collider.kind === 'sphere') {
    return (
      Math.hypot(point.x - collider.center.x, point.y - collider.center.y, point.z - collider.center.z) < collider.radius
    );
  }
  if (collider.kind === 'cylinder') {
    return (
      Math.hypot(point.x - collider.center.x, point.z - collider.center.z) < collider.radius &&
      Math.abs(point.y - collider.center.y) < collider.halfHeight
    );
  }
  if (collider.kind === 'heightfield') {
    const inX = point.x > collider.minX && point.x < heightfieldMaxX(collider);
    const inZ = point.z > collider.minZ && point.z < heightfieldMaxZ(collider);
    return inX && inZ && point.y > collider.bottom && point.y < heightfieldHeight(collider, point.x, point.z);
  }
  // Box: rotate the point into the collider's frame, then compare against the half extents.
  const dx = point.x - collider.center.x;
  const dz = point.z - collider.center.z;
  const cos = Math.cos(-collider.yaw);
  const sin = Math.sin(-collider.yaw);
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return (
    Math.abs(lx) < collider.half.x && Math.abs(point.y - collider.center.y) < collider.half.y && Math.abs(lz) < collider.half.z
  );
}

describe('every map', () => {
  it('offers a spawn for each role a mode will ask for', () => {
    /**
     * Outback Station shipped its first build with exactly one spawn — the lobby — while the other
     * two maps had twelve and thirteen. Nothing failed: every mode simply fell back to that single
     * point, so a round of King of the Hill put six players inside each other and read
     * "Contested by 6" from the bell to the final whistle. A missing spawn is silent, which is why
     * it needs a test rather than a play-through.
     */
    for (const entry of listLevels()) {
      const level = buildLevel(entry.id);
      const tags = new Set(level.spawns.map((s) => s.tag));
      for (const tag of ['lobby', 'start', 'runner', 'chaser'] as const) {
        expect(tags.has(tag), `${entry.id} has no '${tag}' spawn`).toBe(true);
      }
    }
  });

  it('never starts a player inside the scenery', () => {
    // A spawn buried in a wall is a player who cannot move, and it is invisible until someone
    // rolls that spawn point in a live match.
    for (const entry of listLevels()) {
      const level = buildLevel(entry.id);
      for (const spawn of level.spawns) {
        // Checked at chest height as well as at the feet: standing in a knee-high rock is fine and
        // normal, standing in a wall is not.
        for (const lift of [0.9, 1.5]) {
          const point = { x: spawn.position.x, y: spawn.position.y + lift, z: spawn.position.z };
          const hit = level.colliders.find((c) => inside(c, point));
          expect(hit, `${entry.id}: ${spawn.tag ?? 'untagged'} spawn at ${JSON.stringify(spawn.position)} is inside collider ${hit?.id}`).toBeUndefined();
        }
      }
    }
  });

  it('gives every mode portal ground to stand on', () => {
    // The doors are placed on a ring by maths, not by hand, so a map whose lobby sits near an edge
    // can put one of them over nothing.
    for (const entry of listLevels()) {
      const level = buildLevel(entry.id);
      for (const portal of level.portals) {
        const below = level.colliders.some(
          (c) =>
            inside(c, { x: portal.position.x, y: portal.position.y - 1.2, z: portal.position.z }) ||
            inside(c, { x: portal.position.x, y: portal.position.y - 2.2, z: portal.position.z }),
        );
        expect(below, `${entry.id}: the ${portal.modeId} door has no floor under it`).toBe(true);
      }
    }
  });

  it('has no edge a player can walk off into the kill plane', () => {
    /**
     * Six bots lost 19, 26 and 10 of themselves a round (jungle, glacier, outback) off floor edges,
     * through an 88 m slot along the gorge's west wall and under the outback's scree stair —
     * `LevelBuilder.enclose` and two geometry fixes took all three to 0. This steps just past every
     * side of every box at its own top and asks whether a player's capsule could fall from there all
     * the way down: a point ray alone reports slots a body cannot fit through.
     */
    const ray = (): RaycastResult => ({
      hit: false, distance: 0, point: vec3(), normal: vec3(), colliderIndex: -1, surface: SURFACES.rock,
    });
    const body = { radius: 0.35, height: 1.5 };
    for (const entry of listLevels()) {
      const level = buildLevel(entry.id);
      const world = new PhysicsWorld(level.colliders);
      const drops: string[] = [];
      for (const c of level.colliders) {
        if (c.kind !== 'box' || c.zone === 'edge') continue;
        const top = c.center.y + c.half.y;
        const cos = Math.cos(c.yaw);
        const sin = Math.sin(c.yaw);
        for (const [axis, side] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]] as const) {
          const along = axis === 'x' ? c.half.z : c.half.x;
          const out = (axis === 'x' ? c.half.x : c.half.z) + 0.4;
          for (let t = -along; t <= along + 1e-6; t += (2 * along) / Math.max(1, Math.ceil(2 * along))) {
            const [lx, lz] = axis === 'x' ? [side * out, t] : [t, side * out];
            const p = vec3(c.center.x + lx * cos + lz * sin, top + 0.05, c.center.z - lx * sin + lz * cos);
            if (!capsuleFits(world, p, body)) continue;
            if (world.raycast(ray(), p, vec3(0, -1, 0), p.y - level.killPlaneY).hit) continue;
            let fell = true;
            for (let y = p.y - 0.25; y > level.killPlaneY && fell; y -= 0.25) fell = capsuleFits(world, vec3(p.x, y, p.z), body);
            if (fell) drops.push(`${c.zone ?? '-'} top ${top.toFixed(1)} at (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
          }
        }
      }
      expect(drops.slice(0, 5), `${entry.id}: ${drops.length} death drops`).toEqual([]);
    }
  });

  it('never stands a boundary wall on ground a player can walk on', () => {
    /**
     * `enclose` pads each wall 1.5 m past the ends of its run so two walls meet at a corner, and a
     * run also ends where the void beside it turns into floor. Padded there, the wall stood on that
     * floor: on the jungle it closed the 2 m gap between the canyon's west wall and the map's edge to
     * 0.5 m, so the slot behind that wall was a dead end. Checked with the walls taken away: under
     * every wall, nowhere a body fits on ground at the level of the floor the wall stands beside —
     * `enclose` builds each wall from 8 m under that floor, and within a step above it is where a
     * player walking along it would be. The 0.2 m each wall overlaps its own floor's edge by is left
     * out. (A raised surface a pad covers — the end of the outback station's 1.5 m rail — is not a
     * way anywhere and is not counted.)
     */
    const ray = (): RaycastResult => ({
      hit: false, distance: 0, point: vec3(), normal: vec3(), colliderIndex: -1, surface: SURFACES.rock,
    });
    const body = { radius: 0.35, height: 1.5 };
    for (const entry of listLevels()) {
      const level = buildLevel(entry.id);
      const ground = new PhysicsWorld(level.colliders.filter((c) => c.zone !== 'edge'));
      const blocked: string[] = [];
      for (const c of level.colliders) {
        if (c.kind !== 'box' || c.drawAs !== 'cliff') continue;
        const bottom = c.center.y - c.half.y;
        const floor = bottom + 8;
        for (let x = c.center.x - c.half.x + 0.35; x <= c.center.x + c.half.x - 0.35; x += 0.5) {
          for (let z = c.center.z - c.half.z + 0.35; z <= c.center.z + c.half.z - 0.35; z += 0.5) {
            const hit = ray();
            if (!ground.raycast(hit, vec3(x, floor + 0.6, z), vec3(0, -1, 0), floor + 0.6 - bottom).hit || hit.normal.y < 0.7) continue;
            if (!capsuleFits(ground, vec3(x, hit.point.y + 0.05, z), body)) continue;
            blocked.push(`wall #${c.id} on ground at (${x.toFixed(1)}, ${hit.point.y.toFixed(1)}, ${z.toFixed(1)})`);
          }
        }
      }
      expect(blocked.slice(0, 5), `${entry.id}: ${blocked.length} points of walkable ground under a wall`).toEqual([]);
    }
  });
});

describe('water', () => {
  it('never lies in the plane of the ground under it, on any map', () => {
    /**
     * The outback's creek had its top at y −15 over a bed whose top was y −15, on 96 % of its area.
     * Two surfaces in one plane: the renderer drew whichever won each pixel, a jagged shoreline
     * that flickered as the camera moved, and physics stood every player on the rock, so the water
     * was never the ground. Rays down every half metre of every pool, past the water, must find the
     * solid under it clearly below the surface (or clearly above it: a rock standing in a pool).
     *
     * Authored solids only. The terrain grid lays a flat triangle in the jungle river's plane at two
     * of its corners (about 2 m² each), where a 2 m cell's diagonal runs along the corner so all three
     * vertices sit on the bank at height 0; avoiding it would narrow the river by a cell. The
     * renderer draws water in front of ground at the same depth for that (`LevelRenderer.material`).
     * A face pointing down is a trunk's base inside the pool, which nobody can see.
     */
    const ray = (): RaycastResult => ({
      hit: false, distance: 0, point: vec3(), normal: vec3(), colliderIndex: -1, surface: SURFACES.rock,
    });
    for (const entry of listLevels()) {
      const level = buildLevel(entry.id);
      const world = new PhysicsWorld(level.colliders);
      const coplanar: string[] = [];
      for (const w of level.colliders) {
        if (w.kind !== 'box' || !(w.surface.flags & SurfaceFlags.Water)) continue;
        const top = w.center.y + w.half.y;
        for (let x = -w.half.x + 0.25; x < w.half.x; x += 0.5) {
          for (let z = -w.half.z + 0.25; z < w.half.z; z += 0.5) {
            const from = vec3(w.center.x + x, top + 3, w.center.z + z);
            const hit = world.raycast(ray(), from, vec3(0, -1, 0), 6, { rejectFlags: SurfaceFlags.Water });
            if (!hit.hit || level.colliders[hit.colliderIndex]?.kind === 'heightfield' || hit.normal.y < 0.5) continue;
            if (Math.abs(hit.point.y - top) < 0.05) coplanar.push(`(${from.x}, ${from.z})`);
          }
        }
      }
      expect(coplanar.slice(0, 5), `${entry.id}: ${coplanar.length} points where water and ground share a plane`).toEqual([]);
    }
  });
});

describe('pools', () => {
  const pooled = listLevels()
    .map((entry) => buildLevel(entry.id))
    .filter((level) => (level.pools ?? []).length > 0);
  const ray = (): RaycastResult => ({
    hit: false, distance: 0, point: vec3(), normal: vec3(), colliderIndex: -1, surface: SURFACES.rock,
  });

  it('are deep, empty of solid water, and have a bed under every metre', () => {
    expect(pooled.map((l) => l.id)).toContain('jungle-world');
    for (const level of pooled) {
      const world = new PhysicsWorld(level.colliders);
      for (const pool of level.pools ?? []) {
        let deepest = 0;
        for (let x = pool.minX + 0.25; x < pool.maxX; x += 0.5) {
          for (let z = pool.minZ + 0.25; z < pool.maxZ; z += 0.5) {
            const hit = world.raycast(ray(), vec3(x, pool.surfaceY + 0.5, z), vec3(0, -1, 0), 10);
            const at = `${level.id} (${x}, ${z})`;
            expect(hit.hit, `${at}: no bed`).toBe(true);
            expect(hit.surface.flags & SurfaceFlags.Water, `${at}: water to stand on`).toBe(0);
            expect(hit.point.y, at).toBeGreaterThanOrEqual(pool.bottomY - 1e-6);
            // Nothing hangs over the bed: what a ray up from it meets first is the open air.
            expect(world.raycast(ray(), vec3(x, hit.point.y + 0.01, z), vec3(0, 1, 0), pool.surfaceY - hit.point.y).hit, `${at}: something in the water`).toBe(false);
            deepest = Math.max(deepest, pool.surfaceY - hit.point.y);
          }
        }
        // The crocodile's is there to swim in, not to dive into.
        expect(deepest, level.id).toBeGreaterThan(pool === level.crossing?.pool ? 1.3 : 2.5);
      }
    }
  });

  it('let somebody with nothing but a stick walk out in any direction, from the bed up', () => {
    for (const level of pooled) {
      for (const pool of level.pools ?? []) {
        for (let k = 0; k < 16; k++) {
          const sim = new Simulation({ level, modeId: 'training', seed: 1 });
          const player = sim.addPlayer({ id: 'a' });
          sim.step();
          respawnPlayer(player, vec3((pool.minX + pool.maxX) / 2, pool.bottomY + 0.05, (pool.minZ + pool.maxZ) / 2), sim.tick);
          const intent = createIntent();
          intent.moveZ = 1;
          // A tank's side is climbed, by the same grab as any wall.
          if (pool.walled) intent.buttons = Buttons.GrabLeft | Buttons.GrabRight;
          intent.lookYaw = (k / 16) * Math.PI * 2;
          let ticks = 0;
          const past = (): boolean => player.position.x < pool.minX - 0.4 || player.position.x > pool.maxX + 0.4 || player.position.z < pool.minZ - 0.4 || player.position.z > pool.maxZ + 0.4;
          const out = (): boolean => (pool.walled === true && past()) || (player.grounded || (pool.walled === true && player.climbing)) && player.position.y > pool.surfaceY;
          for (; ticks < 600 && !out(); ticks++) {
            sim.setIntent('a', intent);
            sim.step();
          }
          expect(out(), `${level.id}: still in the water after 10 s heading ${((k / 16) * 360).toFixed(0)} degrees`).toBe(true);
        }
      }
    }
  });
});

describe('Outback Station', () => {
  it('leaves the gorge open to the sky', () => {
    /**
     * The flat's floor was a square centred on the origin, which reached seven metres past the
     * gorge's eastern lip — so the canyon had a lid, and the only enclosed part of the map was
     * enclosed from above by the map itself. Nothing complained: the colliders were all valid and
     * the level built fine.
     *
     * Sampled up the full height of the cut rather than at one point, because a lid two metres
     * above the creek and a lid at ground level are the same bug at different depths.
     */
    const level = buildOutbackWorld();
    for (const z of [-30, -15, 0, 15, 30]) {
      for (let y = -12; y <= 2; y += 2) {
        const point = { x: -74, y, z };
        const hit = level.colliders.find((c) => inside(c, point));
        expect(hit, `roofed at z=${z}, y=${y} by collider ${hit?.id}`).toBeUndefined();
      }
    }
  });

  it('puts a floor under the whole creek bed', () => {
    // The other half of the same mistake: a gorge with no bottom is a hole, not a room.
    const level = buildOutbackWorld();
    for (const z of [-40, -20, 0, 20, 40]) {
      const supported = level.colliders.some((c) => inside(c, { x: -74, y: -16, z }));
      expect(supported, `no creek bed at z=${z}`).toBe(true);
    }
  });

  it('costs no more than the maps it ships beside', () => {
    /**
     * The budget is a Quest drawing every other player in the room at 72 Hz, and a map is the one
     * thing in the frame whose cost is decided entirely at authoring time. Held against the
     * heaviest existing map rather than a number picked from the air, so the bar moves only when
     * somebody deliberately moves it.
     */
    const outback = buildOutbackWorld();
    const others = listLevels()
      .filter((e) => e.id !== 'outback-station')
      .map((e) => buildLevel(e.id));
    // Authored geometry only. The walled edge (`LevelBuilder.enclose`) is generated from the map's
    // perimeter, and this one has the longest by design: 145 cliff pieces against the jungle's 91,
    // which as drawn is ~700 more triangles in the same instanced batch — against a Quest frame of
    // 410k–1M. Counting them here would make "the long view" the thing this test forbids.
    //
    // Terrain is one collider and thousands of triangles, so it is counted as the boxes it costs to
    // draw (a box is 12 triangles). Counted as one, the jungle got *cheaper* by gaining 8k triangles
    // of ground — the metric has to follow the geometry, not the object count.
    const cost = (c: Collider): number => (c.kind === 'heightfield' ? ((c.cols - 1) * (c.rows - 1) * 2) / 12 : 1);
    const authored = (l: { colliders: readonly Collider[] }): number =>
      l.colliders.filter((c) => c.zone !== 'edge').reduce((sum, c) => sum + cost(c), 0);
    const worstColliders = Math.max(...others.map(authored));
    const worstProps = Math.max(...others.map((l) => l.props.length));
    expect(authored(outback)).toBeLessThanOrEqual(worstColliders);
    expect(outback.props.length).toBeLessThanOrEqual(worstProps);
  });

  it('builds byte-identically from the same seed', () => {
    // The whole reason a map is a seed and not a download: the server and every client have to
    // agree on the world without exchanging any of it.
    expect(JSON.stringify(buildOutbackWorld())).toBe(JSON.stringify(buildOutbackWorld()));
  });
});

/**
 * The leash, pinned from both sides.
 *
 * `playRadius` is the only field that decides how far apart six players end up, because the bot
 * turns back toward the centre past `playRadius * 0.75` and nothing else reads it. All three maps
 * shipped at 150, putting that turn at 112 m and six players on a 700 m circle: on
 * `outback-station` that measured as 48 % of the round spent on the empty apron, a median 43 m to
 * the nearest other player, and 14 % of a *tag game* spent within 15 m of anybody. At 90 the same
 * map reads 3 % apron, 16.9 m, and 47 %.
 *
 * Both bounds matter and they pull opposite ways, which is why this is not a one-sided assertion.
 * Smaller is not safer: below 70 every map collapses into its largest zone — glacier goes to
 * `shelf 100 %, crevasse 0 %, seracs 0 %` — so the density numbers improve by deleting the map.
 * A test that only had a ceiling would wave that through.
 */
describe('how far a map spreads its players', () => {
  it('reaches more than one of the places it built', () => {
    /**
     * The floor on the leash, and the reason it is not a number.
     *
     * This was `playRadius >= 75`, copied off the maps as they stood — which made it impossible to
     * rescale one without the test calling the smaller map broken, and it would have said nothing
     * at all about a map authored at a different size in the first place. What actually matters is
     * that the leash reaches somewhere other than the middle: below that, every map collapses into
     * its largest zone (glacier read `shelf 100 %, crevasse 0 %, seracs 0 %`) and every density
     * figure improves by deleting the map.
     *
     * The ceiling needs no assertion of its own — the ambience test samples the whole leash disc,
     * so a leash that grows past the zones fails there.
     */
    for (const entry of listLevels()) {
      const level = buildLevel(entry.id);
      const leash = level.playRadius * 0.75;
      const reachable = level.zones.filter((z) => Math.hypot(z.center.x, z.center.z) - z.radius < leash);
      expect(
        reachable.map((z) => z.name),
        `${entry.id}: the leash only reaches one place, so the map is that place`,
      ).not.toHaveLength(1);
    }
  });

  it('has an ambience everywhere a player can be', () => {
    /**
     * Outside every zone, `updateZone` calls `setAmbience(null)` and the bed stops — the world
     * goes silent. Every map's primary zone ended at 60–66 m while the leash puts players at
     * 67.5 m, so there was a ring right where they spend their time with no ambience in it at
     * all: measured at 29 % of an Outback round and 20 % of a glacier one.
     *
     * Sampled across the disc the bots actually stay inside, and at height, because `zoneAt`
     * measures in three dimensions — a player on a tree platform is further from a zone's centre
     * than the map from above would suggest.
     */
    for (const entry of listLevels()) {
      const level = buildLevel(entry.id);
      const leash = level.playRadius * 0.75;
      for (let ring = 0; ring <= 8; ring++) {
        const radius = (leash * ring) / 8;
        for (let step = 0; step < 16; step++) {
          const angle = (step / 16) * Math.PI * 2;
          for (const y of [0, 12, 24]) {
            const at = { x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius };
            expect(
              zoneAt(level, at),
              `${entry.id}: silence at (${at.x.toFixed(0)}, ${y}, ${at.z.toFixed(0)}), ${radius.toFixed(0)} m out`,
            ).toBeDefined();
          }
        }
      }
    }
  });

  it('reaches every zone it authored', () => {
    /**
     * The check that makes the lower bound mean something: a zone the leash cannot reach is a zone
     * nobody will ever see. Measured against the turn-back radius rather than `playRadius` itself,
     * because that is the circle bots actually stay inside.
     */
    for (const entry of listLevels()) {
      const level = buildLevel(entry.id);
      const leash = level.playRadius * 0.75;
      for (const zone of level.zones) {
        const distance = Math.hypot(zone.center.x, zone.center.z);
        // Reachable if any part of the zone falls inside the leash.
        expect(
          distance - zone.radius,
          `${entry.id}: the ${zone.name} zone sits ${distance.toFixed(0)} m out, past the ${leash.toFixed(0)} m leash`,
        ).toBeLessThan(leash);
      }
    }
  });
});


/**
 * A ramp has to arrive at the height it was asked for.
 *
 * `LevelBuilder.ramp()` used to add its minimum step thickness *upward*, about a centre of
 * `y / 2`, so any step whose top fell below 0.6 m rose above the height the ramp asked for. A
 * negative `y` lost the `Math.max` outright: the half-height pinned to 0.3 while the centre
 * stayed at `y / 2`, so the descent came out halved. Measured on the glacier's crevasse ramp,
 * which asks for -8: it bottomed out at **-3.70**, leaving a 4.3 m drop at the end of the only
 * way down. Crevasse occupancy was 9 %; it is 15 % now that the ramp is walkable.
 *
 * The jungle's two ramps had been authored against that bug — they said -8 over floors at -4,
 * and -8 halved is exactly what made them land right. They ask for -4 now.
 *
 * Tested on the builder rather than by scanning built levels: post-hoc, a ramp step is not
 * distinguishable from any other narrow box, and a heuristic that guesses wrong reports a map's
 * unrelated geometry as a broken ramp. This asks the one question that has a right answer.
 */
describe('LevelBuilder.ramp', () => {
  function tops(y0: number, y1: number): { top: number; bottom: number }[] {
    const b = new LevelBuilder(new Rand(1));
    const before = b.colliders.length;
    b.ramp(0, 0, 4, 12, y0, y1, 0, 'jungle');
    return b.colliders
      .slice(before)
      .filter((c): c is Extract<Collider, { kind: 'box' }> => c.kind === 'box')
      .map((c) => ({ top: c.center.y + c.half.y, bottom: c.center.y - c.half.y }))
      .sort((a, b2) => a.top - b2.top);
  }

  const MIN_STEP_THICKNESS = 0.6;

  it.each([
    ['uphill from the ground', 0, 6],
    ['downhill to the ground', 6, 0],
    ['downhill between two heights', 10, 6],
    ['downhill below the ground', 0, -8],
    ['a shallow climb, every step under the minimum thickness', 0, 1],
  ])('puts every step top exactly where asked: %s', (_label, y0, y1) => {
    const steps = tops(y0, y1);
    const lo = Math.min(y0, y1);
    const hi = Math.max(y0, y1);
    // The interpolation samples step centres, so tops land strictly inside the range.
    expect(Math.min(...steps.map((s) => s.top))).toBeGreaterThanOrEqual(lo - 1e-9);
    expect(Math.max(...steps.map((s) => s.top))).toBeLessThanOrEqual(hi + 1e-9);
    // The deepest and highest steps reach within one step of each end, so the ramp spans its run.
    const rise = (hi - lo) / steps.length;
    expect(Math.min(...steps.map((s) => s.top))).toBeLessThanOrEqual(lo + rise + 1e-9);
    expect(Math.max(...steps.map((s) => s.top))).toBeGreaterThanOrEqual(hi - rise - 1e-9);
  });

  it('never makes a step thinner than the solver can stop', () => {
    // A box with no thickness is a plane a capsule tunnels through at speed.
    for (const [y0, y1] of [[0, 1], [0, -8], [6, 0], [10, 6]] as const) {
      for (const s of tops(y0, y1)) {
        expect(s.top - s.bottom).toBeGreaterThanOrEqual(MIN_STEP_THICKNESS - 1e-9);
      }
    }
  });

  it('gives a step its thickness downward, which is what the bug got backwards', () => {
    // Mutation guard: `max(0.3, y/2)` about a centre of `y/2` pushed a low step's top up instead.
    const shallow = tops(0, 1);
    const highest = shallow[shallow.length - 1];
    expect(highest?.top).toBeLessThanOrEqual(1 + 1e-9);
    expect(shallow[0]?.bottom).toBeLessThan(0);
  });
});

describe('tree branches', () => {
  /**
   * A branch grows out of its trunk. `tree()` pushed each branch out along (sin a, cos a) and then
   * yawed a box that was long along X by −a — which points it along the trunk's tangent under
   * either rotation convention, so its inner end was half a branch-length from the bark. Listing
   * colliders that touch nothing found all 105 jungle branches and 53 outback ones floating.
   */
  it('starts at the bark of the trunk it belongs to, on every map', () => {
    for (const id of ['jungle-world', 'outback-station']) {
      const level = buildLevel(id);
      expect(level.id).toBe(id);
      const trunks = level.colliders.filter((c) => c.kind === 'cylinder' && c.surface.material === 'wood');
      const branches = level.colliders.filter(
        (c) => c.kind === 'box' && c.surface.material === 'wood' && Math.abs(c.half.y - 0.18) < 1e-9 && Math.abs(c.half.x - 0.28) < 1e-9,
      );
      expect(branches.length, `${id} has no branches to check`).toBeGreaterThan(20);
      const loose: string[] = [];
      for (const branch of branches) {
        if (branch.kind !== 'box') continue;
        // Local +Z is world (sin yaw, cos yaw): see `BoxCollider.yaw`.
        const innerX = branch.center.x - Math.sin(branch.yaw) * branch.half.z;
        const innerZ = branch.center.z - Math.cos(branch.yaw) * branch.half.z;
        const attached = trunks.some(
          (t) =>
            t.kind === 'cylinder' &&
            Math.hypot(innerX - t.center.x, innerZ - t.center.z) <= t.radius + 0.05 &&
            Math.abs(branch.center.y - t.center.y) <= t.halfHeight,
        );
        if (!attached) loose.push(`${id} #${branch.id}`);
      }
      expect(loose.slice(0, 5), `${loose.length} branches do not reach a trunk`).toEqual([]);
    }
  });
});
