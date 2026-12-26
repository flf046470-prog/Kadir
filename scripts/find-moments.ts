/**
 * What happens in a practice round, and when: the tags, the knockouts, the goals and the dives of one that is
 * filmed (`GameClient.film`), played without a picture.
 *
 *   node_modules/.bin/tsx scripts/find-moments.ts <level id> <mode id> <first round> <last round> [seconds]
 *
 * Prints a line an event: round, tick, what, who. `scripts/lib/shorts.mjs` names the ones that were filmed.
 */
import { Bot, Simulation, botSkill, buildLevel } from '../packages/core/src/index.js';
import { practiceSeed } from '../packages/client/src/game/practice.js';

const [levelId = '', modeId = '', from = '0', to = '6', seconds = '90'] = process.argv.slice(2);
const level = buildLevel(levelId);
for (let round = Number(from); round < Number(to); round++) {
  const seed = practiceSeed(round);
  const sim = new Simulation({ level, modeId, seed });
  sim.addPlayer({ id: 'local', name: 'Roo' });
  const bots = [new Bot('local', { skill: 0.75, seed: seed - 400, arms: true })];
  for (let i = 0; i < 5; i++) {
    sim.addPlayer({ id: `bot${i}` });
    bots.push(new Bot(`bot${i}`, { skill: botSkill(i), seed: seed - 334 + i * 17, arms: true }));
  }
  for (let t = 0; t < 60 * Number(seconds); t++) {
    for (const bot of bots) {
      const self = sim.players.get(bot.playerId);
      if (self) sim.setIntent(bot.playerId, bot.think(self, sim.players.values(), level, 1 / 60, sim.mode.objectiveFor?.(self) ?? null), false);
    }
    sim.step();
    for (const e of sim.events.drain()) {
      const big = e.type === 'tag' || e.type === 'goal' || e.type === 'roundState' || e.type === 'secret' || (e.type === 'splash' && e.magnitude > 8) || (e.type === 'punchHit' && (e.data === 'knockout' || e.magnitude >= 100)) || (e.type === 'roleChange' && e.data === 'down');
      if (big) console.log([modeId, levelId, round, sim.tick, e.type, String(e.data ?? ''), e.playerId, e.otherId ?? '', `${e.position.x.toFixed(0)},${e.position.y.toFixed(0)},${e.position.z.toFixed(0)}`, e.magnitude.toFixed(1)].join('\t'));
    }
  }
}
