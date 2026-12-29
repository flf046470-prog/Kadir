/**
 * What the client expects to find around it, without a browser: a document nobody sees, the game's own files behind
 * `fetch`, somewhere to keep settings, workers, and the clock. The headset's picture never comes from here.
 */
import { parseHTML } from 'linkedom';
import { WebSocket } from 'ws';
import { Worker as Thread } from 'node:worker_threads';
import { createImageBitmap, ImageBitmap, makeCanvas, makeImage } from './pictures.mjs';

const TYPES = { js: 'text/javascript', json: 'application/json', wasm: 'application/wasm', mp3: 'audio/mpeg', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', glb: 'model/gltf-binary', ktx2: 'image/ktx2', html: 'text/html', woff2: 'font/woff2' };
export const HOME = 'https://kangaroo.app';

/** @param {{read: (path: string) => ArrayBuffer | null, store: {load(): string | null, save(text: string): void}, webgl: (canvas: object) => object, xr: object, online: string | null, search: string, checked: boolean, cores: number}} from */
export function installPage({ read, store, webgl, xr, online, search, cores, checked, quit }) {
  const g = globalThis;
  const { window, document } = parseHTML('<!doctype html><html lang="en"><head><title>Kangaroo Chase</title></head><body><div id="app"></div><div id="kc-splash" role="status"><p></p></div></body></html>');
  if (online) { const meta = document.createElement('meta'); meta.setAttribute('name', 'kc-online-origin'); meta.setAttribute('content', online); document.head.append(meta); }

  // ---- files, and the world outside
  // A connection of its own for every request. Node keeps one open and sends the next request down it, and where the game stood
  // still meanwhile (a slow frame, the headset taken off) the server has hung up: the request fails. A browser asks again; Node does not.
  const AGENT = Symbol.for('undici.globalDispatcher.1'), ready = g.fetch('data:,').then(() => { g[AGENT] = new g[AGENT].constructor({ pipelining: 0 }); });
  const asked = g.fetch, network = async (input, init) => { await ready; return asked(input, init); };
  const blobs = new Map();
  const fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : (input.url ?? String(input)), location.href);
    if (url.protocol === 'blob:') { const blob = blobs.get(url.href); return blob ? new Response(blob) : new Response(null, { status: 404 }); }
    if (url.origin !== HOME) return network(input, init);
    if (url.pathname.startsWith('/api/')) throw new TypeError('Failed to fetch');  // nobody serves this page: it plays alone, or on the server it was given
    const bytes = read(decodeURIComponent(url.pathname.slice(1)));
    if (!bytes) return new Response(null, { status: 404 });
    const response = new Response(bytes, { headers: { 'content-type': TYPES[url.pathname.split('.').pop()] ?? 'application/octet-stream', 'content-length': String(bytes.byteLength) } });
    Object.defineProperty(response, 'url', { value: url.href });
    return response;
  };

  const Asked = g.Request;
  class Request extends Asked { constructor(input, init) { super(typeof input === 'string' ? new URL(input, HOME).href : input, init); } }

  // ---- elements that do something
  const create = document.createElement.bind(document);
  const createElement = (tag, ...rest) => { const e = create(tag, ...rest); const t = String(tag).toLowerCase(); return t === 'canvas' ? makeCanvas(e, webgl) : t === 'img' ? makeImage(e, fetch) : e; };
  Object.defineProperties(document, {
    createElement: { value: createElement },
    createElementNS: { value: (_ns, tag) => createElement(tag) },
    visibilityState: { get: () => (xr.session?.visibilityState === 'hidden' ? 'hidden' : 'visible') },
    hidden: { get: () => xr.session?.visibilityState === 'hidden' },
    fonts: { value: { add() {}, load: async () => [], ready: Promise.resolve() } },
    pointerLockElement: { value: null },
    hasFocus: { value: () => true },
  });

  // ---- keeping things
  const kept = new Map(Object.entries(parse(store.load())));
  let due = null;
  const flush = () => { if (due) { clearTimeout(due); due = null; store.save(JSON.stringify(Object.fromEntries(kept))); } };
  const later = () => { due ??= setTimeout(flush, 400); };
  const localStorage = {
    getItem: (k) => kept.get(String(k)) ?? null, setItem: (k, v) => { kept.set(String(k), String(v)); later(); }, removeItem: (k) => { if (kept.delete(String(k))) later(); },
    clear: () => { kept.clear(); later(); }, key: (i) => [...kept.keys()][i] ?? null, get length() { return kept.size; },
  };
  const session = new Map();
  const sessionStorage = { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)), removeItem: (k) => session.delete(k), clear: () => session.clear(), key: (i) => [...session.keys()][i] ?? null, get length() { return session.size; } };

  // ---- the frame before there is a headset's
  let nextFrame = 1; const frames = new Map();
  const requestAnimationFrame = (callback) => { const id = nextFrame++; frames.set(id, setTimeout(() => { frames.delete(id); callback(performance.now()); }, 12)); return id; };
  const cancelAnimationFrame = (id) => { clearTimeout(frames.get(id)); frames.delete(id); };

  // ---- workers made from a Blob of source, which is how three.js makes its own
  class Worker extends EventTarget {
    constructor(url) {
      super(); const waiting = []; this.thread = null; this.waiting = waiting;
      void blobs.get(String(url)).text().then((source) => {
        this.thread = new Thread(`const { parentPort } = require('node:worker_threads'); globalThis.self = globalThis; const heard = [];
          globalThis.addEventListener = (t, f) => { if (t === 'message') heard.push(f); }; globalThis.postMessage = (m, t) => parentPort.postMessage(m, Array.isArray(t) ? t : t?.transfer);
          Object.defineProperty(globalThis, 'onmessage', { set: (f) => heard.push(f) }); parentPort.on('message', (data) => { for (const f of heard) f({ data }); });
          (0, eval)(${JSON.stringify(`var process, require, module, exports;\n${source}`)});`, { eval: true });
        this.thread.on('message', (data) => { const e = Object.assign(new Event('message'), { data }); this.dispatchEvent(e); this.onmessage?.(e); });
        this.thread.on('error', (error) => { console.error('[worker]', error?.stack ?? error); this.onerror?.(error); });
        this.thread.unref();
        for (const [m, t] of waiting.splice(0)) this.thread.postMessage(m, t);
      });
    }
    postMessage(message, transfer) { const t = Array.isArray(transfer) ? transfer : transfer?.transfer; if (this.thread) this.thread.postMessage(message, t); else this.waiting.push([message, t]); }
    terminate() { void this.thread?.terminate(); }
  }
  let blobId = 0;
  URL.createObjectURL = (blob) => { const url = `blob:${HOME}/${++blobId}`; blobs.set(url, blob); return url; };
  // three.js forgets a worker's source the moment the worker exists; ours reads it a turn later.
  URL.revokeObjectURL = (url) => { setTimeout(() => blobs.delete(url), 1000); };

  const here = new URL(`/${search}`, HOME);
  const location = { get href() { return here.href; }, get origin() { return HOME; }, get search() { return here.search; }, get hash() { return ''; }, get pathname() { return '/'; }, get protocol() { return 'https:'; }, get host() { return here.host; }, get hostname() { return here.hostname; }, reload: () => quit('reload'), assign: (to) => quit(`go to ${to}`), replace: () => {}, toString: () => here.href };
  // The headset's Node has no Intl, and without it a number is written 12345.
  if (typeof Intl === 'undefined') Number.prototype.toLocaleString = function grouped() { const [whole, part] = String(this).split('.'); return whole.replace(/\B(?=(\d{3})+$)/g, ',') + (part ? `.${part}` : ''); };
  const navigator = { userAgent: 'KangarooChase (Horizon OS; native)', platform: 'Android', language: 'en', languages: ['en'], hardwareConcurrency: cores, maxTouchPoints: 0, onLine: true, xr, getGamepads: () => [], webdriver: checked, vendor: '' };
  class Image { constructor() { return createElement('img'); } }
  // Each of these is the page's; the rest (URL, TextDecoder, Blob, performance, crypto, structuredClone…) Node has.
  const own = {
    window: g, self: g, document, location, navigator, localStorage, sessionStorage, fetch, Request, requestAnimationFrame, cancelAnimationFrame, Worker, WebSocket, Image, ImageBitmap,
    createImageBitmap: (source, a, ...rest) => { if (typeof a === 'number') throw new Error('createImageBitmap: no part of a picture here'); return createImageBitmap(source, a, ...rest); },
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, isSecureContext: true, screen: { width: 1280, height: 720 }, history: { replaceState() {}, pushState() {} },
    matchMedia: (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => '' }), scrollTo() {}, open: () => null,
    FontFace: class { load() { return Promise.resolve(this); } }, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, HTMLCanvasElement: document.createElement('canvas').constructor, HTMLImageElement: document.createElement('img').constructor, HTMLInputElement: document.createElement('input').constructor,
    ProgressEvent: class extends g.Event { constructor(type, init = {}) { super(type); Object.assign(this, { lengthComputable: false, loaded: 0, total: 0 }, init); } }, KeyboardEvent: g.Event, PointerEvent: g.Event,
  };
  for (const [name, value] of Object.entries(own)) Object.defineProperty(g, name, { value, configurable: true, writable: true });
  // `window.addEventListener`: a page's own bus. (`resize`, `keydown` and the like never come.)
  const bus = new EventTarget();
  for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent']) Object.defineProperty(g, name, { value: bus[name].bind(bus), configurable: true, writable: true });
  return { flush };
}
function parse(text) { try { const o = JSON.parse(text ?? '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
