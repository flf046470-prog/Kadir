import { createHash, randomInt } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buyCrate,
  defaultLevelId,
  openCrate,
  claimDaily,
  claimSeasonRewards,
  dailyPreview,
  achievementProgress,
  enterActiveEvents,
  eventProgress,
  equipAnimal,
  verifiedCosmetics,
  wearColour,
  equipCosmetic,
  equipGadgets,
  listGadgets,
  getSeasonProgress,
  listAnimals,
  listCosmetics,
  listLevels,
  listModes,
  listStoreItems,
  sanitizeName,
} from '@kc/core';
import type { CosmeticSlot, PlayerProfile } from '@kc/core';
import { PROTOCOL_VERSION } from '@kc/net';
import type { SocialActionResult } from '@kc/net';
import type { AccountService } from './accounts.js';
import type { ServerConfig } from './config.js';
import type { Leaderboard } from './leaderboard.js';
import type { RoomManager } from './rooms.js';
import type { PurchaseService } from './purchases.js';
import { originPermitted, withOnlineOrigin, withSupportEmail } from './origins.js';

export interface HttpDeps {
  config: ServerConfig;
  accounts: AccountService;
  rooms: RoomManager;
  leaderboard: Leaderboard;
  purchases: PurchaseService;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ktx2': 'image/ktx2',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  // The models. Served as `application/octet-stream` until now, which `GLTFLoader` tolerates —
  // it sniffs the glTF magic rather than trusting the header — but a CDN, a proxy or a store
  // packager reading the type gets the wrong answer, and the fallback is what a file the table
  // has never heard of looks like.
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

/**
 * HTTP API.
 *
 * Everything that changes a profile lives here rather than on the game socket, because these
 * are transactional operations that must be authenticated per request and are safe to retry.
 */
export function createHttpHandler(deps: HttpDeps) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const path = url.pathname;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (req.method === 'OPTIONS') {
      applyCors(res, deps.config, req);
      res.writeHead(204).end();
      return;
    }

    if (path.startsWith('/api/')) {
      applyCors(res, deps.config, req);
      try {
        await handleApi(deps, req, res, path, url);
      } catch (error) {
        json(res, 500, { error: 'internal', message: (error as Error).message });
      }
      return;
    }

    if (path.startsWith('/.well-known/')) {
      await serveWellKnown(deps.config, path, res);
      return;
    }

    await serveStatic(deps.config, path, req, res);
  };
}

/**
 * `/.well-known/` paths, which are machine-readable and must never fall back to the app shell.
 *
 * Android verifies a Trusted Web Activity by fetching `/.well-known/assetlinks.json` and parsing
 * it as JSON. Left to `serveStatic` it hit the SPA fallback and got `index.html` — 200, HTML,
 * 1241 bytes — so verification failed and the app launched with a browser URL bar on top of it,
 * which the Horizon Store rejects for an immersive title. The 200 is the trap: a smoke check that
 * asserts the URL answers passes, and only a real headset install shows the URL bar.
 *
 * So everything under `/.well-known/` 404s when it is not configured, per RFC 8615. A missing
 * machine-readable endpoint has to say it is missing.
 */
async function serveWellKnown(config: ServerConfig, path: string, res: ServerResponse): Promise<void> {
  if (path !== '/.well-known/assetlinks.json' || !config.assetLinksFile) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
    return;
  }
  const statements = await assetLinkStatements(config.assetLinksFile);
  if (statements.length === 0) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' });
  res.end(JSON.stringify(statements, null, 2));
}

/**
 * Every asset-link statement the configured value yields, merged and de-duplicated.
 *
 * The value is **either** a JSON array of statements, used as it stands, **or** a comma-separated
 * list of files to read. A path cannot begin with `[`, so the two never collide, and the array
 * form is not comma-split — the commas inside it are its own.
 *
 * Both forms exist because the file and the deployment are in different places. `build:quest` and
 * `build:phone` write a file each, next to the keystore that signed it, and those files are
 * gitignored and never enter the image; a container host has no filesystem to put them on, so a
 * path-only setting would be a setting that cannot be used where it is needed. Locally the paths
 * are what you have.
 *
 * Merged, because one origin can serve more than one app — the Quest TWA and the Play TWA are
 * built from the same `dist/client` and both point at it — and each build writes a
 * **single-element** array signed with its own key. Serving one of them verifies one app and
 * silently fails the other, which shows up as a URL bar on whichever one you did not think of.
 *
 * Read per request rather than cached: the file changes when a build is signed, which is exactly
 * when nobody wants to have to remember to restart the server. It is one small file.
 */
async function assetLinkStatements(value: string): Promise<unknown[]> {
  const trimmed = value.trim();
  const sources: (() => Promise<string>)[] = trimmed.startsWith('[')
    ? [async () => trimmed]
    : trimmed
        .split(',')
        .map((file) => file.trim())
        .filter(Boolean)
        .map((file) => () => readFile(resolve(file), 'utf8'));

  const out: unknown[] = [];
  const seen = new Set<string>();
  for (const read of sources) {
    try {
      const parsed: unknown = JSON.parse(await read());
      // Malformed or not an array: Android's verification fails on it in a way that reads as a
      // networking problem. Skipped rather than served, so the 404 says something is wrong.
      if (!Array.isArray(parsed)) continue;
      for (const statement of parsed) {
        const key = JSON.stringify(statement);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(statement);
      }
    } catch {
      continue;
    }
  }
  return out;
}

async function handleApi(
  deps: HttpDeps,
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  url: URL,
): Promise<void> {
  const method = req.method ?? 'GET';

  if (path === '/api/health') {
    // `protocol` lets a PC build decide whether to play here before it opens a socket: a client a
    // version behind is refused at `hello`, and it is better told at boot, while it can still
    // fall back to the server it carries, than mid-menu with nowhere to go.
    json(res, 200, { ok: true, protocol: PROTOCOL_VERSION, rooms: deps.rooms.roomCount, uptime: process.uptime() });
    return;
  }

  if (path === '/api/content' && method === 'GET') {
    json(res, 200, {
      animals: listAnimals(),
      cosmetics: listCosmetics(),
      gadgets: listGadgets(),
      store: listStoreItems(),
      modes: listModes(),
      levels: listLevels().map((l) => ({ id: l.id, name: l.name, description: l.description })),
    });
    return;
  }

  if (path === '/api/rooms' && method === 'GET') {
    json(res, 200, { rooms: deps.rooms.list().filter((r) => !r.isPrivate) });
    return;
  }

  if (path.startsWith('/api/leaderboard/') && method === 'GET') {
    const levelId = decodeURIComponent(path.slice('/api/leaderboard/'.length));
    json(res, 200, { entries: await deps.leaderboard.top(levelId, 20) });
    return;
  }

  if (path === '/api/guest' && method === 'POST') {
    const body = await readJson(req);
    const name = sanitizeName(String(body.name ?? 'Roo'));
    const guest = await deps.accounts.createGuest(name);
    json(res, 200, { playerId: guest.playerId, token: guest.token, profile: guest.profile });
    return;
  }

  // Everything below requires a valid session token.
  const playerId = authenticate(deps, req);
  if (!playerId) {
    json(res, 401, { error: 'unauthorized' });
    return;
  }
  // The room's own object when the player is in one: it saves that object when they leave, so an
  // edit made to a stored copy here — equipping from the in-match Customise screen — was saved and
  // then quietly undone the moment the round ended. Measured: `wolf` in the store, `kangaroo` after.
  const profile = deps.rooms.liveProfile(playerId) ?? (await deps.accounts.loadOrCreate(playerId));
  deps.rooms.social.touch(playerId);

  if (path === '/api/social' && method === 'GET') {
    json(res, 200, await deps.rooms.social.view(playerId));
    return;
  }

  if (path.startsWith('/api/friends/') || path.startsWith('/api/party/')) {
    if (method !== 'POST') {
      json(res, 405, { error: 'method-not-allowed' });
      return;
    }
    const body = await readJson(req);
    const target = idValue(body.playerId);
    const partyId = idValue(body.partyId);
    const social = deps.rooms.social;
    const needsTarget = (run: (id: string) => Promise<SocialActionResult>) =>
      target ? run(target) : Promise.resolve(null);
    // `undefined` is "no such route", `null` is "that route needs an id you did not send".
    const outcome: SocialActionResult | null | undefined = await (() => {
      switch (path) {
        case '/api/friends/request':
          return needsTarget((id) => social.requestFriend(playerId, id));
        case '/api/friends/accept':
          return needsTarget((id) => social.acceptFriend(playerId, id));
        case '/api/friends/remove':
          return needsTarget((id) => social.removeFriend(playerId, id));
        case '/api/party/invite':
          return needsTarget((id) => social.invite(playerId, id));
        case '/api/party/kick':
          return needsTarget((id) => social.kick(playerId, id));
        case '/api/party/accept':
          return partyId ? social.acceptInvite(playerId, partyId) : Promise.resolve(null);
        case '/api/party/decline':
          return partyId ? social.declineInvite(playerId, partyId) : Promise.resolve(null);
        case '/api/party/leave':
          return social.leaveParty(playerId);
        default:
          return Promise.resolve(undefined);
      }
    })();
    if (outcome === undefined) {
      json(res, 404, { error: 'not-found' });
      return;
    }
    if (!outcome) {
      json(res, 400, { error: 'bad-request' });
      return;
    }
    json(res, outcome.ok ? 200 : 409, outcome);
    return;
  }

  if (path === '/api/profile' && method === 'GET') {
    // Opening the game during an event joins it, so the challenges screen counts from here.
    const now = Date.now();
    deps.rooms.moderation.know(profile);
    const rank = deps.rooms.moderation.rankOf(playerId);
    // Somebody who moderates no longer is not left wearing the coat that says they do.
    const worn = verifiedCosmetics(profile.equipped.cosmetics as Record<string, string>, profile, rank);
    delete worn.colour; // kept beside the slots, not among them
    const undressed = Object.keys(worn).length !== Object.keys(profile.equipped.cosmetics).length;
    if (undressed) profile.equipped.cosmetics = worn;
    if (enterActiveEvents(profile, now) || undressed) await deps.accounts.save(profile);
    // Anything paid for that never came is here before the balance is shown.
    const recovered = await deps.purchases.recover(profile);
    const token = deps.accounts.renew(bearer(req));
    json(res, 200, {
      profile,
      ...(token ? { token } : {}),
      ...(recovered.length > 0 ? { recovered } : {}),
      ...(rank === 'player' ? {} : { rank }),
      payments: deps.purchases.platforms,
      ...(deps.config.selling && deps.config.selling !== 'no' ? { selling: deps.config.selling } : {}),
      daily: dailyPreview(profile),
      season: getSeasonProgress(profile),
      achievements: achievementProgress(profile),
      events: eventProgress(profile, now),
    });
    return;
  }

  if (path === '/api/profile/name' && method === 'POST') {
    const body = await readJson(req);
    profile.name = sanitizeName(String(body.name ?? profile.name), profile.name);
    await deps.accounts.save(profile);
    deps.rooms.roomOf(playerId)?.redress(playerId);
    json(res, 200, { profile });
    return;
  }

  if (path === '/api/profile/delete' && method === 'POST') {
    // Said in the body as well, so that nothing which merely posts here can do it.
    if ((await readJson(req)).confirm !== 'delete') {
      json(res, 400, { error: 'not confirmed' });
      return;
    }
    await deps.rooms.eraseAccount(profile);
    json(res, 200, { deleted: true });
    return;
  }

  if (path === '/api/profile/colour' && method === 'POST') {
    const outcome = wearColour(profile, (await readJson(req)).colour);
    if (!outcome.ok) {
      json(res, 400, { error: outcome.error });
      return;
    }
    await deps.accounts.save(profile);
    deps.rooms.roomOf(playerId)?.redress(playerId);
    json(res, 200, { equipped: profile.equipped });
    return;
  }

  if (path === '/api/equip' && method === 'POST') {
    const body = await readJson(req);
    const outcome = body.animalId
      ? equipAnimal(profile, String(body.animalId))
      : equipCosmetic(profile, String(body.slot) as CosmeticSlot, body.cosmeticId === null ? null : String(body.cosmeticId), deps.rooms.moderation.rankOf(playerId));
    if (!outcome.ok) {
      json(res, 400, { error: outcome.error });
      return;
    }
    await deps.accounts.save(profile);
    deps.rooms.roomOf(playerId)?.redress(playerId);
    json(res, 200, { equipped: profile.equipped });
    return;
  }

  if (path === '/api/loadout' && method === 'POST') {
    const body = await readJson(req);
    // `equipGadgets` filters the request against the owned inventory, so a client asking for
    // something it does not own gets an empty slot and a stated reason — never a 500, and never
    // the gadget. The room revalidates again on join.
    const outcome = equipGadgets(profile, {
      primary: slotValue(body.primary),
      secondary: slotValue(body.secondary),
      armour: slotValue(body.armour),
    });
    await deps.accounts.save(profile);
    json(res, 200, { gadgets: profile.equipped.gadgets, rejected: outcome.problems });
    return;
  }

  if (path === '/api/gadgets' && method === 'GET') {
    json(res, 200, { gadgets: listGadgets(), owned: profile.ownedGadgets, equipped: profile.equipped.gadgets });
    return;
  }

  if (path === '/api/purchase' && method === 'POST') {
    const body = await readJson(req);
    const outcome = await deps.purchases.purchase(profile, String(body.itemId), String(body.receipt ?? ''));
    // Whichever is the player's own by now: they may have gone into a room while the store was asked.
    await finishPurchase(deps, res, deps.rooms.liveProfile(playerId) ?? (await deps.accounts.loadOrCreate(playerId)), outcome);
    return;
  }

  if (path === '/api/purchase/coins' && method === 'POST') {
    const body = await readJson(req);
    const outcome = deps.purchases.purchaseWithCoins(profile, String(body.itemId));
    await finishPurchase(deps, res, profile, outcome);
    return;
  }

  if (path === '/api/purchase/opals' && method === 'POST') {
    const body = await readJson(req);
    const outcome = deps.purchases.purchaseWithOpals(profile, String(body.itemId));
    await finishPurchase(deps, res, profile, outcome);
    if (outcome.ok) deps.rooms.roomOf(playerId)?.redress(playerId);
    return;
  }

  if (path === '/api/crates/buy' && method === 'POST') {
    if (!buyCrate(profile)) {
      json(res, 409, { error: 'insufficient-coins' });
      return;
    }
    await deps.accounts.save(profile);
    json(res, 200, { crates: profile.crates, coins: profile.coins });
    return;
  }

  if (path === '/api/crates/open' && method === 'POST') {
    const draw = openCrate(profile, () => randomInt(2 ** 32) / 2 ** 32);
    if (!draw) {
      json(res, 409, { error: 'no-crate' });
      return;
    }
    await deps.accounts.save(profile);
    json(res, 200, { draw, crates: profile.crates, coins: profile.coins });
    return;
  }

  if (path === '/api/daily/claim' && method === 'POST') {
    const claim = claimDaily(profile);
    await deps.accounts.save(profile);
    json(res, claim.ok ? 200 : 409, { claim, coins: profile.coins, opals: profile.opals });
    return;
  }

  if (path === '/api/season/claim' && method === 'POST') {
    const claimed = claimSeasonRewards(profile);
    await deps.accounts.save(profile);
    json(res, 200, { claimed, season: getSeasonProgress(profile) });
    return;
  }

  if (path === '/api/leaderboard/self' && method === 'GET') {
    const levelId = url.searchParams.get('level') ?? defaultLevelId();
    json(res, 200, {
      personal: await deps.leaderboard.personalBest(levelId, playerId),
      world: await deps.leaderboard.best(levelId),
    });
    return;
  }

  json(res, 404, { error: 'not-found' });
}

async function finishPurchase(
  deps: HttpDeps,
  res: ServerResponse,
  profile: PlayerProfile,
  outcome: { ok: boolean; error?: string; granted: string[] },
): Promise<void> {
  if (!outcome.ok) {
    json(res, outcome.error === 'store-unavailable' ? 503 : 400, { error: outcome.error });
    return;
  }
  await deps.accounts.save(profile);
  json(res, 200, {
    granted: outcome.granted,
    coins: profile.coins,
    opals: profile.opals,
    passes: profile.passes,
    ownedAnimals: profile.ownedAnimals,
    ownedCosmetics: profile.ownedCosmetics,
  });
}

function authenticate(deps: HttpDeps, req: IncomingMessage): string | null {
  return deps.accounts.verifyToken(bearer(req));
}

function bearer(req: IncomingMessage): string {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : '';
}

function applyCors(res: ServerResponse, config: ServerConfig, req: IncomingMessage): void {
  const origin = req.headers.origin;
  if (!origin) return;
  if (!originPermitted(config.allowedOrigins, origin)) return;
  if (config.allowedOrigins.length > 0) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    // The answer depends on who asked, so a cache must not hand one origin's answer to another.
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) throw new Error('payload too large');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(payload);
}

/** Each file's tag, remembered until the file is another size or was written at another time. */
const etags = new Map<string, { stamp: string; tag: string }>();

/** What a file is, by its content: the date it was written changes with every image built, the content seldom does. */
async function etagOf(file: string, info: { size: number; mtimeMs: number }): Promise<string> {
  const stamp = `${info.size}:${info.mtimeMs}`;
  const known = etags.get(file);
  if (known?.stamp === stamp) return known.tag;
  const tag = `"${createHash('sha256').update(await readFile(file)).digest('base64url').slice(0, 22)}"`;
  etags.set(file, { stamp, tag });
  return tag;
}

/** Pages with a name of their own, for people who are not in the game. */
const PAGES: Record<string, string> = { '/': '/index.html', '/privacy': '/privacy.html', '/terms': '/terms.html', '/support': '/support.html' };

async function serveStatic(config: ServerConfig, path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const root = resolve(config.publicDir);
  const requested = PAGES[path] ?? path;
  const target = resolve(join(root, normalize(requested)));
  // Path traversal guard: the resolved file must stay inside the public root.
  if (!target.startsWith(root)) {
    res.writeHead(403).end('forbidden');
    return;
  }

  try {
    const info = await stat(target);
    if (!info.isFile()) throw new Error('not a file');
    if (target === resolve(join(root, 'index.html'))) {
      await serveIndex(config, target, res);
      return;
    }
    if (requested === '/support.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      res.end(withSupportEmail(await readFile(target, 'utf8'), config.supportEmail ?? ''));
      return;
    }
    // Vite writes a hash of the content into every name under `/assets/`, so those never change. The
    // models, textures, sounds and skies keep their names from one version to the next, and were sent
    // out as `immutable` for a year too: whoever had opened the game once would have gone on seeing
    // the old kangaroo however often it was redrawn. A browser asks about them now, and is told
    // "the one you have" (304) without the file being sent again.
    const type = MIME[extname(target)] ?? 'application/octet-stream';
    if (requested.startsWith('/assets/')) {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' });
    } else {
      const etag = await etagOf(target, info);
      const headers = { 'content-type': type, 'cache-control': 'no-cache', etag };
      // Compared without the `W/` a proxy that compresses on the way puts in front of it.
      const theirs = (req.headers['if-none-match'] ?? '').split(',').map((tag) => tag.trim().replace(/^W\//, ''));
      if (theirs.includes(etag)) {
        res.writeHead(304, headers).end();
        return;
      }
      res.writeHead(200, headers);
    }
    createReadStream(target).pipe(res);
  } catch {
    /**
     * SPA fallback, for **navigations only**.
     *
     * It used to answer every missing path with `index.html`, which meant a mistyped or
     * not-yet-built asset came back as 200 `text/html`. A missing `.glb` handed `GLTFLoader` an
     * HTML document to parse, so the error a developer saw was a parse failure inside three.js
     * rather than "that file is not there", and a missing texture or JSON did the same.
     *
     * A request with a file extension is asking for a file; only an extension-less path is a
     * route the client's own router should get a chance at.
     */
    if (extname(requested)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    try {
      await serveIndex(config, resolve(join(root, 'index.html')), res);
    } catch {
      res.writeHead(404).end('not found');
    }
  }
}

/**
 * The app shell, read per request so it can carry `KC_ONLINE_ORIGIN`.
 *
 * Read rather than streamed because of that one line, and only navigations reach it — the service
 * worker serves them network-first, so the line is never older than the server that wrote it.
 */
async function serveIndex(config: ServerConfig, file: string, res: ServerResponse): Promise<void> {
  const html = withOnlineOrigin(await readFile(file, 'utf8'), config.onlineOrigin);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  res.end(html);
}

/**
 * A player or party id from an untyped request body. Ids are short and printable; anything else —
 * an object, an array, a novel — is not an id and never reaches a lookup.
 */
function idValue(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null;
}

/** One loadout slot from an untyped request body: a string, or nothing. */
function slotValue(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
