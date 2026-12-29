import { describe, expect, it } from 'vitest';
import { Bot, MOB_ENTRY_SECONDS, MobBrawlMode, PhysicsWorld, Simulation, buildLevel, capsuleFits, createIntent, outsideCage, ringsFor, vec3 } from '../index.js';

const MAPS = ['jungle-world', 'glacier-world', 'outback-station'] as const;

function brawl(level: string, players: number, seed = 1): { sim: Simulation; mode: MobBrawlMode; bots: Bot[] } {
  const sim = new Simulation({ level: buildLevel(level), modeId: 'mob-brawl', seed });
  const bots = Array.from({ length: players }, (_, i) => {
    sim.addPlayer({ id: `b${i}`, name: `B${i}` });
    return new Bot(`b${i}`, { skill: 0.7, seed: seed * 10 + i, arms: true });
  });
  const mode = sim.mode as MobBrawlMode;
  for (let t = 0; t < 60 * 10 && mode.brawl.standing.length < 2; t++) sim.step();
  expect(mode.brawl.standing).toHaveLength(2);
  return { sim, mode, bots };
}

function seconds(sim: Simulation, s: number, bots: Bot[] = [], each?: () => void): void {
  for (let t = 0; t < s * 60; t++) {
    for (const bot of bots) {
      const self = sim.players.get(bot.playerId);
      if (self) sim.setIntent(bot.playerId, bot.think(self, sim.players.values(), sim.level, 1 / 60, sim.mode.objectiveFor?.(self) ?? null), false);
    }
    sim.step();
    each?.();
  }
}

function putOut(sim: Simulation, victim: string, by: string | null): void {
  const player = sim.players.get(victim);
  if (!player) throw new Error(victim);
  player.lastTaggedBy = by;
  player.alive = false;
  sim.step();
}

const sides = (mode: MobBrawlMode): string => mode.brawl.standing.map((id) => mode.cornerOf(id)?.[0]).join('');

describe('every map has a twin cage', () => {
  for (const id of MAPS) {
    it(`${id}: clear floors, a way between them, and no other way out`, () => {
      const level = buildLevel(id);
      const rings = ringsFor(level);
      expect(rings).toHaveLength(2);
      const [west, east] = rings as [(typeof rings)[0], (typeof rings)[0]];
      const world = new PhysicsWorld(level.colliders);
      for (const ring of rings) {
        for (let dx = -ring.radius; dx <= ring.radius; dx += 0.5) {
          for (let dz = -ring.radius; dz <= ring.radius; dz += 0.5) {
            if (Math.hypot(dx, dz) > ring.radius - 0.6) continue;
            const at = vec3(ring.center.x + dx, ring.center.y + 0.05, ring.center.z + dz);
            expect(capsuleFits(world, at, { radius: 0.35, height: 1.6 }), `${dx}, ${dz}`).toBe(true);
          }
        }
      }
      // From the middle of the west ring, hopping at the fence every way: only east gets anywhere.
      for (let i = 0; i < 8; i++) {
        const sim = new Simulation({ level, modeId: 'boxing', seed: 3 });
        const p = sim.addPlayer({ id: 'p' });
        p.position.x = west.center.x;
        p.position.y = west.center.y + 0.05;
        p.position.z = west.center.z;
        const intent = createIntent();
        intent.lookYaw = (i / 8) * Math.PI * 2;
        intent.moveZ = 1;
        for (let t = 0; t < 60 * 4; t++) {
          intent.buttons = t % 20 < 2 ? 1 : 0;
          sim.setIntent('p', intent);
          sim.step();
        }
        expect(rings.every((r) => outsideCage(r, p.position)), `ran out at ${i}`).toBe(false);
        if (i === 2) expect(p.position.x).toBeGreaterThan(east.center.x);
      }
    });
  }
});

describe('Mob Brawl', () => {
  it('starts one against one, each in its own ring, and sends in the rest by turns', () => {
    const { sim, mode } = brawl('jungle-world', 6);
    const [west, east] = ringsFor(sim.level);
    for (const id of mode.brawl.standing) {
      const red = mode.cornerOf(id) === 'red';
      expect(sim.players.get(id)?.role).toBe(red ? 'red' : 'blue');
      expect(outsideCage((red ? west : east)!, sim.players.get(id)!.position)).toBe(false);
    }
    const first = mode.brawl.turn[0] as string;
    const second = first === 'r' ? 'b' : 'r';
    seconds(sim, 4 * MOB_ENTRY_SECONDS + 1);
    expect(sides(mode)).toBe(`rb${first}${second}${first}${second}`);
  });

  it('a mob with nobody left standing sends its next at once, and has lost when there is nobody to send', () => {
    const { sim, mode } = brawl('glacier-world', 4);
    const at = (corner: string) => mode.brawl.standing.find((id) => mode.cornerOf(id) === corner) as string;
    const red = at('red');
    putOut(sim, at('blue'), red);
    expect(mode.brawl.stage).toBe('brawl');
    expect(sides(mode)).toBe('rb');
    putOut(sim, at('blue'), red);
    expect(mode.brawl.stage).toBe('decided');
    expect(mode.brawl.wins).toEqual({ red: 1, blue: 0 });
    expect(mode.state().scores[red]).toBe(25 + 25 + 40);
    // Whoever lost has the first extra fighter in the next.
    seconds(sim, 5.1);
    expect(mode.brawl.turn).toBe('blue');
  });

  it('is fought by the same number a side, and who sits out goes round', () => {
    const { sim, mode } = brawl('outback-station', 5);
    const satOut = new Set<string>();
    for (let n = 0; n < 3; n++) {
      const fighting = [...mode.brawl.standing, ...mode.brawl.lines.red, ...mode.brawl.lines.blue];
      expect(fighting).toHaveLength(4);
      for (const id of sim.players.keys()) if (!fighting.includes(id)) satOut.add(id);
      for (let i = 0; i < 2; i++) putOut(sim, mode.brawl.standing.find((id) => mode.cornerOf(id) === 'blue') as string, null);
      expect(mode.brawl.stage).toBe('decided');
      seconds(sim, 5.1);
    }
    expect(satOut.size).toBe(3);
  });

  it('nobody hits their own mob, somebody just in, or anybody outside', () => {
    const { sim, mode } = brawl('jungle-world', 6);
    const [r, b] = ['red', 'blue'].map((c) => sim.players.get(mode.brawl.standing.find((id) => mode.cornerOf(id) === c) as string)!) as [never, never];
    expect(mode.canDamage(r, b)).toBe(false);
    seconds(sim, MOB_ENTRY_SECONDS * 2 + 2);
    expect(mode.canDamage(r, b)).toBe(true);
    const mates = mode.brawl.standing.filter((id) => mode.cornerOf(id) === 'red').map((id) => sim.players.get(id)!);
    expect(mode.canDamage(mates[0]!, mates[1]!)).toBe(false);
    expect(mode.canDamage(r, sim.players.get(mode.brawl.lines.blue[0] as string)!)).toBe(false);
  });

  it('somebody arriving in the middle is in the smaller mob from the next one, and leaving loses nobody a place', () => {
    const { sim, mode } = brawl('jungle-world', 5);
    const small = mode.brawl.mobs.red.length < mode.brawl.mobs.blue.length ? 'red' : 'blue';
    sim.addPlayer({ id: 'late', name: 'Late' });
    expect(mode.cornerOf('late')).toBe(small);
    expect(mode.brawl.lines[small]).not.toContain('late');
    sim.removePlayer(mode.brawl.lines.red[0] as string);
    expect(mode.brawl.mobs.red).toHaveLength(2);
  });

  it('bots clear the cage on every map, through the gap and inside the fence', () => {
    for (const level of MAPS) {
      const { sim, mode, bots } = brawl(level, 8, 3);
      const rings = ringsFor(sim.level);
      let out = 0;
      let ended = 0;
      let crossed = 0;
      let last = mode.brawl.stage;
      seconds(sim, 120, bots, () => {
        const now = mode.brawl;
        for (const id of now.standing) {
          const at = sim.players.get(id)!.position;
          if (rings.every((r) => outsideCage(r, at))) out++;
          if (outsideCage((mode.cornerOf(id) === 'red' ? rings[0] : rings[1])!, at)) crossed++;
        }
        if (now.stage === 'decided' && last !== 'decided') ended++;
        last = now.stage;
      });
      expect(ended, `${level}: brawls finished`).toBeGreaterThanOrEqual(2);
      expect(crossed, `${level}: ticks spent in the other mob's ring`).toBeGreaterThan(300);
      expect(out, `${level}: outside while standing`).toBe(0);
    }
  });
});
