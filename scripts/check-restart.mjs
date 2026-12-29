#!/usr/bin/env node
/**
 * What a player has, through the server being killed.
 *
 * Runs the built server against real storage, buys and earns over its real HTTP, ends it with SIGKILL
 * (nothing gets to tidy up) and starts another, which must know the same name, coins, opals and wardrobe.
 * The purchase is cut off half way as well: a stand-in for Meta's store takes the payment as spent and the
 * server is killed before it hears so, which is the moment money can be lost.
 *
 * Usage: npm run build && npm run check:restart
 *   KC_TEST_DATABASE_URL=postgres://…  to run it on Postgres; on files without one.
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const DATABASE = process.env.KC_TEST_DATABASE_URL ?? '';
const SERVER = process.env.KC_SERVER ?? 'dist/server/main.js';
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'kc-restart-'));
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** A payment is named by when it was made: the same moment in a second run would be the first run's payment. */
const RUN = Date.now();

/** Meta's two answers, from here. `onConsume` is told as the payment is used up, before the server is. */
const paid = new Map();
let onConsume = null;
const store = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const form = new URLSearchParams(body);
  const sku = form.get('sku');
  const at = paid.get(sku);
  const answer = at === undefined ? { success: false } : { success: true, grant_time: at };
  if (req.url.endsWith('/consume_entitlement')) {
    paid.delete(sku);
    if (onConsume) {
      onConsume();
      return; // and no answer
    }
  }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(answer));
});
await new Promise((r) => store.listen(0, '127.0.0.1', r));

let running = null;
const port = await freePort();
const base = `http://127.0.0.1:${port}`;

async function start() {
  const log = [];
  const child = spawn(process.execPath, ['--import', path.resolve('scripts/lib/fake-store.mjs'), SERVER], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      KC_DATA_DIR: dataDir,
      KC_DATABASE_URL: DATABASE,
      KC_SESSION_SECRET: 'check-restart',
      KC_META_APP_ID: '1',
      KC_META_APP_SECRET: 'x',
      KC_FAKE_STORE: `http://127.0.0.1:${store.address().port}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => log.push(String(d)));
  child.stderr.on('data', (d) => log.push(String(d)));
  running = { child, log };
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return log;
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`the server did not start:\n${log.join('')}`);
}

const stop = (signal) =>
  new Promise((resolve) => {
    if (running.child.exitCode !== null || running.child.signalCode !== null) return resolve(running.child.exitCode);
    running.child.once('exit', (code) => resolve(code));
    running.child.kill(signal);
  });

let token = '';
const call = async (route, body) => {
  const res = await fetch(`${base}${route}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
};
const has = async () => {
  const { profile } = (await call('/api/profile')).body;
  return { name: profile.name, coins: profile.coins, opals: profile.opals, owned: profile.ownedCosmetics.length, worn: profile.equipped.cosmetics.hat ?? null };
};

try {
  const log = await start();
  check('the server keeps things where it was told', log.join('').includes(DATABASE ? 'postgres at' : 'files in'), DATABASE ? 'Postgres' : 'files');
  const guest = await call('/api/guest', { name: 'Restarter' });
  token = guest.body.token;
  const fresh = await has();
  await call('/api/daily/claim', {});
  paid.set('opals_625', RUN);
  const bought = await call('/api/purchase', { itemId: 'opals_625', receipt: 'meta:42' });
  const worn = await call('/api/purchase/opals', { itemId: 'costume_patrol' });
  await call('/api/equip', { slot: 'hat', cosmeticId: 'hat_patrol' });
  const before = await has();
  check('opals are bought, spent on a costume, and it is worn', bought.status === 200 && worn.status === 200 && before.worn === 'hat_patrol' && before.opals < fresh.opals + 625, JSON.stringify(before));

  await stop('SIGKILL');
  await start();
  const after = await has();
  check('killed and started again: the same name, coins, opals and wardrobe', JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after));
  const replay = await call('/api/purchase', { itemId: 'opals_625', receipt: 'meta:42' });
  check('…and the payment from before is not taken twice', replay.status === 400 && (await has()).opals === before.opals, `${replay.status} ${replay.body.error}`);

  // Paid, used up at the store, and the server killed before it hears.
  paid.set('opals_100', RUN + 1);
  onConsume = () => running.child.kill('SIGKILL');
  const cut = await call('/api/purchase', { itemId: 'opals_100', receipt: 'meta:42' }).catch(() => null);
  onConsume = null;
  check('a server killed in the middle of a purchase answers nothing', cut === null && !paid.has('opals_100'));
  await start();
  const found = await has();
  check('…and the next one gives what was paid for, unasked', found.opals === before.opals + 100, `${before.opals} → ${found.opals}`);
  await call('/api/purchase', { itemId: 'opals_100', receipt: 'meta:42' });
  await stop('SIGKILL');
  await start();
  check('…once, whatever is sent again', (await has()).opals === before.opals + 100, String((await has()).opals));

  const t = Date.now();
  const code = await stop('SIGTERM');
  check('told to stop, it stops by itself', code === 0 && Date.now() - t < 5000, `exit ${code} in ${Date.now() - t} ms`);
} catch (error) {
  check('the check ran to the end', false, `${error?.stack ?? error}\n${running?.log.slice(-20).join('')}`);
} finally {
  if (running && running.child.exitCode === null) running.child.kill('SIGKILL');
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : `\nAll checks passed (${DATABASE ? 'Postgres' : 'files'})`);
process.exit(failed ? 1 : 0);
