/**
 * Where a store picture is worth taking out of the player's eyes: a round played without a picture, and the
 * moments when they are on their arms with others close in front of them, in the open.
 *
 *   node_modules/.bin/tsx scripts/find-stills.ts <level id> <mode id> <first round> <last round> [body kind]
 *
 * Prints the best: score, round, tick, whom to look at, how many are in the picture and how near.
 * `assets/trailer/stills.json` names the ones taken (`pack-shorts.mjs --stills`).
 */
import { Bot, Simulation, botSkill, buildLevel, makeRaycastResult } from '../packages/core/src/index.js';
import { practiceSeed } from '../packages/client/src/game/practice.js';

const [levelId = '', modeId = '', from = '0', to = '4', kind = ''] = process.argv.slice(2);
const level = buildLevel(levelId);
const found: { score: number; line: string; key: string }[] = [];
for (let round = Number(from); round < Number(to); round++) {
  const seed = practiceSeed(round);
  const sim = new Simulation({ level, modeId, seed });
  sim.addPlayer({ id: 'local', name: 'Roo' });
  const bots = [new Bot('local', { skill: 0.75, seed: seed - 400, arms: true })];
  for (let i = 0; i < 5; i++) {
    sim.addPlayer({ id: `bot${i}` });
    bots.push(new Bot(`bot${i}`, { skill: botSkill(i), seed: seed - 334 + i * 17, arms: true }));
  }
  const ray = makeRaycastResult();
  for (let t = 0; t < 60 * 80; t++) {
    for (const bot of bots) {
      const self = sim.players.get(bot.playerId);
      if (self) sim.setIntent(bot.playerId, bot.think(self, sim.players.values(), level, 1 / 60, sim.mode.objectiveFor?.(self) ?? null), false);
    }
    sim.step();
    sim.events.drain();
    const me = sim.players.get('local');
    if (!me || t % 6 !== 0 || !me.alive || me.hands.every((hand) => !hand.tracked)) continue;
    const eye = { x: me.position.x, y: me.position.y + me.headHeight, z: me.position.z };
    const seen = (p: { x: number; y: number; z: number }): { d: number; a: number } | null => {
      const [dx, dy, dz] = [p.x - eye.x, p.y + 0.4 - eye.y, p.z - eye.z];
      const d = Math.hypot(dx, dy, dz);
      if (d < 1.4 || d > 14 || Math.abs(dy) > d * 0.4) return null;
      sim.world.raycast(ray, eye, { x: dx / d, y: dy / d, z: dz / d }, d - 0.4);
      return ray.hit ? null : { d, a: Math.atan2(Math.sin(Math.atan2(dx, dz) - me.yaw), Math.cos(Math.atan2(dx, dz) - me.yaw)) };
    };
    const others = [...sim.players.values()].filter((p) => p.id !== 'local' && p.alive).flatMap((p) => {
      const s = seen(p.position);
      return s && Math.abs(s.a) < 0.7 ? [{ id: p.id, ...s }] : [];
    });
    const ball = kind ? sim.bodies.bodies.find((b) => b.kind === kind) : undefined;
    const b = ball ? seen(ball.position) : null;
    if (kind && !(b && b.d < 7 && Math.abs(b.a) < 0.5)) continue;
    if (others.length === 0) continue;
    others.sort((p, q) => p.d - q.d);
    const near = others[0]!;
    const score = Math.min(3, others.length) + (near.d > 1.8 && near.d < 4.5 ? 2.5 : near.d < 7 ? 1 : 0) + (Math.abs(near.a) < 0.35 ? 1 : 0) + (b ? 1.5 : 0);
    found.push({ score, key: `${round}:${Math.floor(sim.tick / 180)}`, line: [score.toFixed(1), round, sim.tick, b ? `body:${kind}` : near.id, others.map((o) => `${o.id}@${o.d.toFixed(1)}/${o.a.toFixed(2)}`).join(' '), me.role].join('\t') });
  }
}
const said = new Set<string>();
for (const one of found.sort((a, b) => b.score - a.score)) {
  if (said.has(one.key)) continue;
  said.add(one.key);
  console.log(one.line);
  if (said.size >= 6) break;
}
