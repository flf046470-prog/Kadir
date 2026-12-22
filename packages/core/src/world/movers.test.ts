import { describe, expect, it } from 'vitest';
import { createIntent } from '../input/intent.js';
import '../modes/index.js';
import type { BoxCollider } from '../physics/types.js';
import { respawnPlayer } from '../player/state.js';
import { Simulation, TICK_DT } from '../sim/simulation.js';
import { applySnapshot, snapshotPlayer } from '../sim/snapshot.js';
import { vec3 } from '../math/vec3.js';
import { buildLevel, listLevels } from './index.js';
import { moverOffset, moverSpeed } from './movers.js';
import type { MoverDef } from './level.js';

const levels = listLevels().map((l) => buildLevel(l.id));
const moverBox = (sim: Simulation, m: MoverDef): BoxCollider => sim.world.colliders[m.collider] as BoxCollider;

/** Somebody standing on a mover, doing nothing, for `seconds`. Returns how far they drifted on it. */
function ride(level: (typeof levels)[number], mover: MoverDef, seconds: number) {
  const sim = new Simulation({ level, modeId: 'training', seed: 1 });
  const player = sim.addPlayer({ id: 'a' });
  sim.step();
  const at = (): BoxCollider => moverBox(sim, mover);
  respawnPlayer(player, vec3(at().center.x, at().center.y + at().half.y + 0.02, at().center.z), sim.tick);
  let drift = 0;
  let moved = 0;
  let last = { ...player.position };
  for (let i = 0; i < seconds * 60; i++) {
    sim.step();
    const c = at();
    drift = Math.max(drift, Math.hypot(player.position.x - c.center.x, player.position.z - c.center.z), Math.abs(player.position.y - c.center.y - c.half.y));
    moved += Math.hypot(player.position.x - last.x, player.position.y - last.y, player.position.z - last.z);
    last = { ...player.position };
  }
  return { drift, moved, sim, player };
}

describe('movers', () => {
  it('every map has some, and none is faster than a kangaroo can judge', () => {
    for (const level of levels) {
      expect(level.movers?.length ?? 0, level.id).toBeGreaterThan(0);
      for (const m of level.movers ?? []) {
        expect((level.colliders[m.collider] as BoxCollider).drawAs, `${level.id} ${m.group}`).toBe('mover');
        expect(moverSpeed(m), `${level.id} ${m.group}`).toBeLessThan(3.2);
      }
    }
  });

  it('carry somebody standing still, wherever they go', () => {
    for (const level of levels) {
      const seen = new Set<string>();
      for (const m of level.movers ?? []) {
        // One plank of each bridge, from the middle, is enough.
        if (m.rig === 'bridge' && Math.hypot(m.amplitude.x, m.amplitude.z) < 0.19) continue;
        // A lily pad sinks under whoever is on it: that is the point of it.
        if (m.rig === 'lily' || seen.has(m.group)) continue;
        seen.add(m.group);
        const { drift, moved } = ride(level, m, m.period);
        expect(drift, `${level.id} ${m.group}`).toBeLessThan(0.12);
        // Not by standing still themselves.
        expect(moved, `${level.id} ${m.group}`).toBeGreaterThan(m.rig === 'bridge' ? 0.5 : 8);
      }
      expect(seen.size, level.id).toBeGreaterThan(0);
    }
  });

  it('are where the tick says, after a rewind as before it, and never in the shared level', () => {
    const level = buildLevel('jungle-world');
    const raft = level.movers!.find((m) => m.rig === 'raft')!;
    const rest = { ...(level.colliders[raft.collider] as BoxCollider).center };
    const server = new Simulation({ level, modeId: 'training', seed: 1 });
    const client = new Simulation({ level, modeId: 'training', seed: 1 });
    for (const sim of [server, client]) sim.addPlayer({ id: 'a' });
    server.stepMany(300);
    client.stepMany(317);
    expect(level.colliders[raft.collider]).toMatchObject({ center: rest });
    const offset = moverOffset(vec3(), raft, 317);
    expect(moverBox(client, raft).center.x).toBeCloseTo(rest.x + offset.x, 6);
    // What `PredictionBuffer` does: the server's player, the server's tick, and the replay.
    const rider = server.players.get('a')!;
    const top = moverBox(server, raft);
    respawnPlayer(rider, vec3(top.center.x, top.center.y + top.half.y + 0.02, top.center.z), server.tick);
    server.step();
    applySnapshot(client.players.get('a')!, snapshotPlayer(rider));
    client.tick = server.tick;
    client.stepMany(12);
    server.stepMany(12);
    const a = client.players.get('a')!.position;
    expect(Math.hypot(a.x - rider.position.x, a.y - rider.position.y, a.z - rider.position.z)).toBeLessThan(0.02);
  });

  it('do not count as travel', () => {
    const level = buildLevel('jungle-world');
    const raft = level.movers!.find((m) => m.rig === 'raft')!;
    const { sim } = ride(level, raft, raft.period);
    expect(sim['travel'].get('a')?.distance ?? 99).toBeLessThan(3);
  });

  it('are walked across like ground, uphill and down', () => {
    for (const id of ['jungle-world', 'outback-station']) {
      for (const back of [false, true]) {
        const level = buildLevel(id);
        const planks = level.movers!.filter((m) => m.rig === 'bridge');
        if (back) planks.reverse();
        const sim = new Simulation({ level, modeId: 'training', seed: 1 });
        const player = sim.addPlayer({ id: 'a' });
        sim.step();
        const first = moverBox(sim, planks[0]!);
        const last = moverBox(sim, planks[planks.length - 1]!);
        respawnPlayer(player, vec3(first.center.x, first.center.y + 0.1, first.center.z), sim.tick);
        const intent = createIntent();
        intent.moveZ = 1;
        let under = 0;
        let best = Infinity;
        for (let i = 0; i < 60 * 6 && best > 0.8; i++) {
          intent.lookYaw = Math.atan2(last.center.x - player.position.x, last.center.z - player.position.z);
          sim.setIntent('a', intent);
          sim.step();
          const here = planks.map((m) => moverBox(sim, m)).sort((p, q) => Math.hypot(p.center.x - player.position.x, p.center.z - player.position.z) - Math.hypot(q.center.x - player.position.x, q.center.z - player.position.z))[0]!;
          under = Math.max(under, here.center.y + here.half.y - player.position.y);
          best = Math.min(best, Math.hypot(last.center.x - player.position.x, last.center.z - player.position.z));
        }
        expect(best, id).toBeLessThan(0.8);
        // Never more than a plank's step under the plank nearest.
        expect(under, id).toBeLessThan(0.25);
      }
    }
  });

  it('take the hold of a hand, and the feet, exactly as far as they went', () => {
    const level = buildLevel('outback-station');
    const lift = level.movers!.find((m) => m.rig === 'hoist')!;
    const sim = new Simulation({ level, modeId: 'training', seed: 1 });
    const player = sim.addPlayer({ id: 'a' });
    sim.stepMany(200);
    const box = moverBox(sim, lift);
    const before = { ...box.center };
    respawnPlayer(player, vec3(before.x, before.y + box.half.y, before.z), sim.tick);
    const hand = player.hands[0]!;
    Object.assign(hand, { anchored: true, anchorCollider: lift.collider, anchor: { ...before } });
    sim.movers.advance(sim.tick + 1);
    sim.movers.carry(player);
    const went = box.center.y - before.y;
    expect(Math.abs(went)).toBeGreaterThan(0.01);
    expect(hand.anchor.y - before.y).toBeCloseTo(went, 9);
    expect(player.position.y - before.y - box.half.y).toBeCloseTo(went, 9);
  });

  it('keeps time with the simulation', () => {
    const m = levels[0]!.movers!.find((d) => d.rig === 'raft')!;
    const quarter = Math.round(((0.25 - m.phase) * m.period) / TICK_DT);
    const o = moverOffset(vec3(), m, quarter);
    expect(Math.hypot(o.x, o.y, o.z)).toBeCloseTo(Math.hypot(m.amplitude.x, m.amplitude.y, m.amplitude.z), 2);
  });
});
