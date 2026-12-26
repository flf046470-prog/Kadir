/**
 * When, in a practice round, somebody standing still has other players right in front of them.
 *
 *   node_modules/.bin/tsx scripts/find-stills.ts <level id> <mode id> <first round> <last round>
 *
 * Plays each round as the client does, without a picture, and prints the round, tick and yaw to photograph
 * (`round`, `at`, `yaw` in `pack-meta-listing.mjs`). For Roo Ball the ball has to be in view as well.
 */
import { Simulation, Bot, botSkill, buildLevel, createIntent, makeRaycastResult, v3set } from '@kc/core';
import { practiceSeed } from '../packages/client/src/game/practice.ts';
const [levelId, modeId, from, to] = [process.argv[2], process.argv[3], +process.argv[4], +process.argv[5]];
const level = buildLevel(levelId); const ray = makeRaycastResult(); const a: any = {}, d: any = {};
const found: any[] = [];
for (let round = from; round < to; round++) {
  const seed = practiceSeed(round); const sim: any = new Simulation({ level, modeId, seed });
  sim.addPlayer({ id: 'local', name: 'You' }); const bots: any[] = [];
  for (let i = 0; i < 5; i++) { sim.addPlayer({ id: `bot${i}` }); bots.push(new Bot(`bot${i}`, { skill: botSkill(i), seed: seed - 334 + i * 17, arms: true } as any)); }
  const idle = createIntent();
  let start = -1;
  for (let t = 0; t < 60 * 45; t++) {
    const me0 = sim.players.get('local');
    idle.lookYaw = me0.yaw; sim.setIntent('local', idle, false);
    for (const b of bots) { const s = sim.players.get(b.playerId); sim.setIntent(b.playerId, b.think(s, sim.players.values(), level, 1 / 60, sim.mode.objectiveFor?.(s) ?? null), false); }
    sim.step(); sim.events.drain();
    if (start < 0) { if (me0.role !== 'idle' && sim.mode.view?.().phase === 'playing') start = t; else if (t > 60 * 12 && start < 0) start = t; continue; }
    if (t % 10) continue;
    const me = sim.players.get('local'); const w = sim.world; const eye = me.position.y + 1.2;
    const see = (x: number, y: number, z: number) => { const dx = x - me.position.x, dy = y - eye, dz = z - me.position.z; const r = Math.hypot(dx, dy, dz); v3set(a, me.position.x, eye, me.position.z); v3set(d, dx / r, dy / r, dz / r); w.raycast(ray, a, d, r); return ray.hit ? 0 : r; };
    const others: any[] = [];
    for (const p of sim.players.values()) { if (p.id === 'local' || !p.alive) continue; const r = see(p.position.x, p.position.y + 0.8, p.position.z); if (r > 1.8 && r < 14 && Math.abs(p.position.y - me.position.y) < 2.5) others.push({ id: p.id, r, b: Math.atan2(p.position.x - me.position.x, p.position.z - me.position.z), role: p.role }); }
    let ball: any = null; if (modeId === 'roo-ball') for (const b of sim.bodies.bodies ?? sim.bodies.list ?? []) if (b.kind === 'rooball') { const r = see(b.position.x, b.position.y + 0.3, b.position.z); if (r > 2 && r < 12) ball = { r, b: Math.atan2(b.position.x - me.position.x, b.position.z - me.position.z) }; }
    for (const o of ball ? [ball, ...others] : others) {
      const off = (x: any) => Math.abs(Math.atan2(Math.sin(x.b - yaw), Math.cos(x.b - yaw)));
      const yaw = o.b; const inn = others.filter((x) => off(x) < 0.5); if (!inn.length) continue;
      let clear = 9; for (let k = -4; k <= 4; k++) { const y = yaw + k * 0.17; v3set(a, me.position.x, eye, me.position.z); v3set(d, Math.sin(y), -0.05, Math.cos(y)); w.raycast(ray, a, d, 9); if (ray.hit) clear = Math.min(clear, ray.distance ?? ray.t); }
      if (clear < 2.2) continue;
      const near = inn.reduce((s, x) => s + 1 / Math.max(3, x.r), 0); const bs = ball && off(ball) < 0.5 ? 0.5 + 1 / Math.max(3, ball.r) : 0;
      if (modeId === 'roo-ball' && !bs) continue;
      found.push({ s: near + bs + clear * 0.01, round, t: sim.tick, yaw: +yaw.toFixed(3), clear: +clear.toFixed(1), role: me.role, in: inn.map((x) => `${x.id}:${x.role}@${x.r.toFixed(1)}`).join(' '), ball: ball && +ball.r.toFixed(1) });
    }
  }
}
found.sort((x, y) => y.s - x.s); const seen = new Set(); let n = 0;
for (const f of found) { if (seen.has(f.round)) continue; seen.add(f.round); console.log(levelId, modeId, JSON.stringify(f)); if (++n >= 5) break; }
console.log(levelId, modeId, 'candidates', found.length);
