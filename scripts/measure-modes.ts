/**
 * Every mode on every map, played by six bots: `npx tsx scripts/measure-modes.ts [seeds] [level|all] [mode,mode|all] [easy|medium|hard|mixed]`.
 *
 * Prints a table: how long a round lasts of what it is allowed, how often it ended before its clock, what
 * happened in it (catches, or what stands for one: goals, checkpoints, knock-outs), how long the longest
 * quiet stretch was, and the share of bot-seconds spent pressing against something. The bots are the ones
 * the game puts in a room (`botSkill`, on their arms), so this is how a round with nobody in it but them
 * goes; a round of people is not measured by it.
 *
 * `--json` prints the numbers instead, which is how the maps are run side by side.
 */
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { Bot, Simulation, botLevelSkill, botSkill, buildLevel, listLevels, listModes } from '@kc/core';
import type { BotLevel, SimEvent } from '@kc/core';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const seeds = Number(args[0] ?? 4);
const levels = !args[1] || args[1] === 'all' ? listLevels().map((l) => l.id) : args[1].split(',');
const modes = !args[2] || args[2] === 'all' ? listModes().filter((m) => m.roundSeconds > 0).map((m) => m.id) : args[2].split(',');
const strength = (args[3] ?? 'mixed') as BotLevel | 'mixed';
for (const id of levels) if (!listLevels().some((l) => l.id === id)) throw new Error(`unknown level "${id}"`);
for (const id of modes) if (!listModes().some((m) => m.id === id)) throw new Error(`unknown mode "${id}"`);

const BOTS = 6;
/** Moved less than this in this many ticks while pushing the stick: stuck. As `measure-stuck.ts`. */
const WINDOW = 72;
const MIN = 1.4;

export interface Row {
  mode: string;
  level: string;
  /** Mean seconds of play, of how many allowed, and the share of rounds that ended before the clock. */
  seconds: number;
  allowed: number;
  early: number;
  /** Things that happened, a minute, and the longest wait for one, seconds. */
  happened: number;
  quiet: number;
  /** Rounds in which nobody did anything that counts, as a share. */
  empty: number;
  /** The winners' share of the players. */
  winners: number;
  stuck: number;
}

/** What counts as something happening, a mode: somebody caught, knocked out, eaten or frozen, a goal, a checkpoint. */
const HAPPENS: Readonly<Record<string, (e: SimEvent) => boolean>> = {
  duel: (e) => e.type === 'roundState' && e.playerId !== 'system',
  'freeze-tag': (e) => e.type === 'status' && e.magnitude === 1,
  // Somebody shot, and somebody down.
  hunt: (e) => (e.type === 'gadgetHit' && e.otherId !== undefined && e.magnitude > 1) || (e.type === 'roleChange' && e.data === 'spectator'),
  parkour: (e) => e.type === 'checkpoint' || e.type === 'lapComplete',
  'roo-ball': (e) => e.type === 'goal',
  cannonball: (e) => e.type === 'goal',
  'croc-crossing': (e) => e.type === 'roleChange' && e.data === 'spectator',
  'night-haul': (e) => e.type === 'goal' || e.type === 'tag',
};
for (const id of ['boxing', 'cage-fight', 'last-roo', 'mob-brawl']) (HAPPENS as Record<string, (e: SimEvent) => boolean>)[id] = (e) => e.type === 'punchHit' && e.magnitude === 100;

function measure(modeId: string, levelId: string): Row {
  const def = listModes().find((m) => m.id === modeId)!;
  const level = buildLevel(levelId);
  let [seconds, early, happened, quiet, empty, winners, busy, stuck] = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let seed = 1; seed <= seeds; seed++) {
    const sim = new Simulation({ level, modeId, seed });
    const bots: Bot[] = [];
    const trail: { x: number; z: number }[][] = [];
    for (let i = 0; i < BOTS; i++) {
      sim.addPlayer({ id: `p${i}`, name: `P${i}` });
      bots.push(new Bot(`p${i}`, { skill: strength === 'mixed' ? botSkill(i) : botLevelSkill(strength, i), seed: 900 + i * 17 + seed, arms: true }));
      trail.push([]);
    }
    let [played, last, waited, did] = [0, 0, 0, 0];
    let total = 0;
    for (let tick = 0; tick < 60 * (def.roundSeconds + def.countdownSeconds + 10) && !sim.finished(); tick++) {
      const pushing: boolean[] = [];
      bots.forEach((bot, i) => {
        const self = sim.players.get(`p${i}`)!;
        const intent = bot.think(self, sim.players.values(), level, 1 / 60, sim.mode.objectiveFor?.(self) ?? null);
        intent.tick = sim.tick + 1;
        sim.setIntent(`p${i}`, intent);
        pushing.push(Math.hypot(intent.moveX, intent.moveZ) > 0.5);
      });
      sim.step();
      const state = sim.mode.state();
      const events = sim.events.drain();
      if (state.phase !== 'playing') continue;
      played++;
      let n = events.filter(HAPPENS[modeId] ?? ((e) => e.type === 'tag')).length;
      if (modeId === 'hill') {
        // A point is a second somebody holds the ring alone.
        const now = Object.values(state.scores).reduce((x, y) => x + y, 0);
        n = now > total ? 1 : 0;
        total = now;
      }
      if (n > 0) {
        did += n;
        waited = Math.max(waited, played - last);
        last = played;
      }
      bots.forEach((_, i) => {
        const p = sim.players.get(`p${i}`)!;
        const t = trail[i]!;
        t.push({ x: p.position.x, z: p.position.z });
        if (t.length > WINDOW) t.shift();
        if (!p.alive || t.length < WINDOW) return;
        busy++;
        // A fighter stands where it fights.
        if (pushing[i] && !['fighter', 'red', 'blue'].includes(p.role) && Math.hypot(p.position.x - t[0]!.x, p.position.z - t[0]!.z) < MIN) stuck++;
      });
    }
    seconds += played / 60;
    if (played / 60 < def.roundSeconds - 2) early++;
    happened += did;
    quiet += Math.max(waited, played - last) / 60;
    if (did === 0) empty++;
    winners += sim.results().winnerIds.length / BOTS;
  }
  return {
    mode: modeId, level: levelId, seconds: seconds / seeds, allowed: def.roundSeconds, early: early / seeds,
    happened: (happened / Math.max(1, seconds)) * 60, quiet: quiet / seeds, empty: empty / seeds, winners: winners / seeds, stuck: stuck / Math.max(1, busy),
  };
}

if (process.argv.includes('--json')) {
  for (const level of levels) for (const mode of modes) console.log(JSON.stringify(measure(mode, level)));
} else {
  const jobs = levels.flatMap((level) => modes.map((mode) => ({ level, mode })));
  const rows: Row[] = [];
  const run = async (): Promise<void> => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { level, mode } = job;
      const out = await new Promise<string>((done, fail) => {
        const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, String(seeds), level, mode, strength, '--json'], { stdio: ['ignore', 'pipe', 'inherit'] });
        let text = '';
        child.stdout.on('data', (d: Buffer) => (text += d.toString()));
        child.on('exit', (code) => (code === 0 ? done(text) : fail(new Error(`${mode} on ${level} failed`))));
      });
      rows.push(JSON.parse(out) as Row);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, cpus().length)) }, run));
  rows.sort((a, b) => modes.indexOf(a.mode) - modes.indexOf(b.mode) || levels.indexOf(a.level) - levels.indexOf(b.level));
  console.log(`${seeds} rounds each, ${BOTS} bots, ${strength}\n`);
  console.log('| Mode | Map | Lasts (s) | Ends early | Happens / min | Longest quiet (s) | Nothing at all | Win | Stuck |');
  console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|');
  const pc = (v: number): string => `${(v * 100).toFixed(0)}%`;
  for (const r of rows) console.log(`| ${r.mode} | ${r.level} | ${r.seconds.toFixed(0)} / ${r.allowed} | ${pc(r.early)} | ${r.happened.toFixed(1)} | ${r.quiet.toFixed(0)} | ${pc(r.empty)} | ${pc(r.winners)} | ${(r.stuck * 100).toFixed(1)}% |`);
}
