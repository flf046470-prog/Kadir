/**
 * Service worker.
 *
 * Two jobs, and one deliberate non-job.
 *
 *  1. Offline start. A Horizon Store PWA is launched from the headset's library and has to come
 *     up without assuming a network, so the app shell is served from cache when the network is
 *     unavailable.
 *  2. Cheap repeat launches. Vite emits content-hashed filenames under /assets/, so those are
 *     immutable and can be cached indefinitely — a new build produces new URLs.
 *
 * The non-job: **models are never precached.** A WebXR PWA launches straight into immersive
 * mode, and anything fetched before the session is up counts against Meta's startup-time
 * requirement (Quest.Performance.3). Art packs are optional anyway — the game renders
 * procedurally without them — so they are fetched lazily and only cached once actually used.
 *
 * Art keeps its file names from one version to the next, so it is asked for every time (the server
 * answers "the one you have" where nothing changed) and the copy kept here is for having no network.
 * It was served from here first: whoever had opened the game once saw that day's kangaroo for ever.
 *
 * Nothing under /api or /ws is ever cached: match results, profiles, purchases and leaderboards
 * are server-authoritative, and a stale cached answer to any of them is a correctness bug.
 */

const VERSION = 'kc-v2';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;
const ART_CACHE = `${VERSION}-art`;
const CACHES = new Set([SHELL_CACHE, ASSET_CACHE, ART_CACHE]);
const ART = /^\/(models|textures|audio|sky)\//;

/** Fallback list, used only when precache.json is unavailable (e.g. the dev server). */
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png'];

/**
 * Precache from the generated list rather than caching on first fetch.
 *
 * A worker activates *after* the page that registered it has already loaded its scripts, so
 * those first requests never pass through `fetch` here. Relying on runtime caching alone would
 * leave the content-hashed bundle uncached until a second visit — and an offline reload before
 * then serves the shell with a dead <script>, which looks broken rather than offline.
 * `scripts/build-precache.mjs` writes the hashed filenames after each build.
 */
async function precacheUrls() {
  try {
    const response = await fetch('/precache.json', { cache: 'no-cache' });
    if (!response.ok) return SHELL;
    const body = await response.json();
    return Array.isArray(body.urls) && body.urls.length > 0 ? body.urls : SHELL;
  } catch {
    return SHELL;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const urls = await precacheUrls();
      const shell = await caches.open(SHELL_CACHE);
      const assets = await caches.open(ASSET_CACHE);
      // Individually, so one 404 cannot fail the whole install.
      await Promise.all(
        urls.map((url) => (url.startsWith('/assets/') ? assets : shell).add(url).catch(() => undefined)),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => !CACHES.has(name)).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

/** The server's copy where there is a server, and the last one seen where there is not. */
async function freshFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const kept = await cache.match(request);
  try {
    // `no-cache` asks the server even where an older build told the browser to keep the file for a year.
    const response = await fetch(request, { cache: 'no-cache' });
    const tag = response.headers.get('etag');
    if (response.ok && (!kept || !tag || kept.headers.get('etag') !== tag)) cache.put(request, response.clone());
    return response;
  } catch {
    return kept ?? Response.error();
  }
}

/** The kept copy at once, and the server's for next time: the loading screen waits behind one of these. */
async function keptThenFresh(event, cacheName) {
  const cache = await caches.open(cacheName);
  const kept = await cache.match(event.request);
  const fresh = fetch(event.request, { cache: 'no-cache' }).then((response) => {
    if (response.ok) cache.put(event.request, response.clone());
    return response;
  });
  if (!kept) return fresh;
  event.waitUntil(fresh.catch(() => undefined));
  return kept;
}

/** Navigations go to the network first so a deploy is picked up, with the shell as the fallback. */
const PAGES = /^\/(privacy|terms|support)(\.html)?$/;

async function navigate(request) {
  try {
    const response = await fetch(request);
    // Only the game itself is kept for a day without a connection. The help and privacy pages were kept in its
    // place too, so whoever had read one of them last found it where the game should have been.
    if (response.ok && !PAGES.test(new URL(request.url).pathname)) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put('/', response.clone());
    }
    return response;
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    return (await cache.match('/')) ?? Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Server-authoritative data and the game socket must never be served from cache.
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/ws')) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigate(request));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request, ASSET_CACHE));
    return;
  }
  if (ART.test(url.pathname)) {
    event.respondWith(freshFirst(request, ART_CACHE));
    return;
  }
  if (url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest' || url.pathname === '/favicon.svg') {
    event.respondWith(keptThenFresh(event, SHELL_CACHE));
  }
});
