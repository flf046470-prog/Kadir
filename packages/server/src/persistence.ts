import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import type { Payment, RedemptionLedger } from './purchases.js';
import type { PlayerProfile, SaveStore } from '@kc/core';
import type { SqlClient } from './leaderboard-store.js';
import { parseProfile, serializeProfile } from '@kc/core';

/**
 * File-backed profile store.
 *
 * Deliberately behind the same `SaveStore` interface the rest of the code uses, so swapping in
 * Postgres/DynamoDB later is a one-file change. Writes go through a temp file + rename so a
 * crash mid-write can never corrupt a player's inventory.
 */
export class FileSaveStore implements SaveStore {
  private writing = new Map<string, Promise<void>>();

  constructor(private readonly dir: string) {}

  private path(playerId: string): string {
    const safe = playerId.replace(/[^a-zA-Z0-9_-]/g, '_');
    // Shard by prefix so a large player base does not produce one huge directory.
    return join(this.dir, safe.slice(0, 2) || '__', `${safe}.json`);
  }

  async load(playerId: string): Promise<PlayerProfile | null> {
    try {
      const raw = await readFile(this.path(playerId), 'utf8');
      return parseProfile(raw, playerId);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async save(profile: PlayerProfile): Promise<void> {
    // Serialise concurrent writes for the same player: last write wins, none interleave.
    const previous = this.writing.get(profile.playerId) ?? Promise.resolve();
    const next = previous.then(() => this.writeNow(profile));
    this.writing.set(profile.playerId, next.catch(() => undefined));
    return next;
  }

  async delete(playerId: string): Promise<void> {
    // After whatever is being written, or the file would be back a moment later.
    const previous = this.writing.get(playerId) ?? Promise.resolve();
    const next = previous.then(() => rm(this.path(playerId), { force: true }));
    this.writing.set(playerId, next.catch(() => undefined));
    return next;
  }

  private async writeNow(profile: PlayerProfile): Promise<void> {
    const target = this.path(profile.playerId);
    await mkdir(dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.tmp`;
    await writeFile(temp, serializeProfile(profile), 'utf8');
    await rename(temp, target);
  }
}

/**
 * SQL-backed profile store, for deployments running more than one server.
 *
 * The file store is correct only while one process owns the directory. Two instances serving
 * the same player — which is the normal case behind a load balancer — would each hold their own
 * copy and overwrite the other's, quietly losing purchases and progression.
 *
 * Profiles are stored as the same serialized form the file store writes, so `parseProfile` and
 * `serializeProfile` stay the single definition of what a profile is on disk, and switching
 * drivers cannot change what a save means.
 */
export const PROFILE_SCHEMA = `
CREATE TABLE IF NOT EXISTS player_profiles (
  player_id  TEXT PRIMARY KEY,
  data       TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);
`;

export class SqlSaveStore implements SaveStore {
  constructor(private readonly sql: SqlClient) {}

  /** Create the table if it does not exist. Safe to call on every boot. */
  async migrate(): Promise<void> {
    await this.sql.query(PROFILE_SCHEMA);
  }

  async load(playerId: string): Promise<PlayerProfile | null> {
    const result = await this.sql.query('SELECT data FROM player_profiles WHERE player_id = $1', [playerId]);
    const raw = result.rows[0]?.data;
    return typeof raw === 'string' ? parseProfile(raw, playerId) : null;
  }

  async save(profile: PlayerProfile): Promise<void> {
    // A single upsert: no read-modify-write, so two instances saving the same player cannot
    // interleave into a half-applied profile.
    await this.sql.query(
      `INSERT INTO player_profiles (player_id, data, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (player_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
      [profile.playerId, serializeProfile(profile), Date.now()],
    );
  }

  async delete(playerId: string): Promise<void> {
    await this.sql.query('DELETE FROM player_profiles WHERE player_id = $1', [playerId]);
  }
}

/**
 * One file a payment, made only if it is not there: two requests at once cannot both make it. Beside them,
 * a file for each payment still open, in a folder for each player, which goes when it is settled.
 */
export class FileLedger implements RedemptionLedger {
  constructor(private readonly dir: string) {}

  private openDir(playerId: string): string {
    return join(this.dir, 'redeemed', 'open', digest(playerId));
  }

  async claim(payment: Payment, playerId: string): Promise<boolean> {
    const name = digest(payment.transactionId);
    const file = join(this.dir, 'redeemed', `${name}.txt`);
    await mkdir(dirname(file), { recursive: true });
    try {
      await writeFile(file, playerId, { encoding: 'utf8', flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if ((await readFile(file, 'utf8')) !== playerId) return false;
    }
    const open = join(this.openDir(playerId), `${name}.json`);
    await mkdir(dirname(open), { recursive: true });
    await writeFile(`${open}.tmp`, JSON.stringify(payment), 'utf8');
    await rename(`${open}.tmp`, open);
    return true;
  }

  async move(transactionId: string, playerId: string): Promise<string | null> {
    const file = join(this.dir, 'redeemed', `${digest(transactionId)}.txt`);
    await mkdir(dirname(file), { recursive: true });
    const holder = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return playerId;
      throw error;
    });
    await writeFile(`${file}.tmp`, playerId, 'utf8');
    await rename(`${file}.tmp`, file);
    return holder === playerId ? null : holder;
  }

  async open(playerId: string): Promise<Payment[]> {
    const dir = this.openDir(playerId);
    const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return Promise.all(names.filter((n) => n.endsWith('.json')).map(async (n) => JSON.parse(await readFile(join(dir, n), 'utf8')) as Payment));
  }

  async settle(transactionId: string, playerId: string): Promise<void> {
    await rm(join(this.openDir(playerId), `${digest(transactionId)}.json`), { force: true });
  }
}

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export class SqlLedger implements RedemptionLedger {
  constructor(private readonly sql: SqlClient) {}

  async migrate(): Promise<void> {
    await this.sql.query('CREATE TABLE IF NOT EXISTS redeemed_payments (transaction_id TEXT PRIMARY KEY, player_id TEXT NOT NULL, at BIGINT NOT NULL)');
    await this.sql.query(
      'CREATE TABLE IF NOT EXISTS open_payments (transaction_id TEXT PRIMARY KEY, player_id TEXT NOT NULL, item_id TEXT NOT NULL, receipt TEXT NOT NULL, at BIGINT NOT NULL)',
    );
    await this.sql.query('CREATE INDEX IF NOT EXISTS open_payments_player ON open_payments (player_id)');
  }

  async claim({ transactionId, itemId, receipt }: Payment, playerId: string): Promise<boolean> {
    await this.sql.query('INSERT INTO redeemed_payments (transaction_id, player_id, at) VALUES ($1, $2, $3) ON CONFLICT (transaction_id) DO NOTHING', [transactionId, playerId, Date.now()]);
    const result = await this.sql.query('SELECT player_id FROM redeemed_payments WHERE transaction_id = $1', [transactionId]);
    if (result.rows[0]?.player_id !== playerId) return false;
    await this.sql.query('INSERT INTO open_payments (transaction_id, player_id, item_id, receipt, at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (transaction_id) DO NOTHING', [transactionId, playerId, itemId, receipt, Date.now()]);
    return true;
  }

  async move(transactionId: string, playerId: string): Promise<string | null> {
    const { rows } = await this.sql.query('SELECT player_id FROM redeemed_payments WHERE transaction_id = $1', [transactionId]);
    await this.sql.query('INSERT INTO redeemed_payments (transaction_id, player_id, at) VALUES ($1, $2, $3) ON CONFLICT (transaction_id) DO UPDATE SET player_id = EXCLUDED.player_id, at = EXCLUDED.at', [transactionId, playerId, Date.now()]);
    const holder = rows[0]?.player_id;
    return holder === undefined || holder === playerId ? null : String(holder);
  }

  async open(playerId: string): Promise<Payment[]> {
    const { rows } = await this.sql.query('SELECT transaction_id, item_id, receipt FROM open_payments WHERE player_id = $1 ORDER BY at', [playerId]);
    return rows.map((r) => ({ transactionId: String(r.transaction_id), itemId: String(r.item_id), receipt: String(r.receipt) }));
  }

  async settle(transactionId: string): Promise<void> {
    await this.sql.query('DELETE FROM open_payments WHERE transaction_id = $1', [transactionId]);
  }
}
