# Kangaroo Chase

A physical-movement social tag game. Hop, climb, swing and chase across a stylised jungle —
on **Mobile**, **PC** and **VR**, in the same match, from one codebase.

```bash
npm install
npm run dev          # client on http://localhost:5173
npm run dev:server   # authoritative server on :8787 (the client proxies to it)
npm run verify       # lint + typecheck + tests + production builds
```

Then open the client, pick a name, and press **Play**. With no server running the game still
starts: it drops into solo practice against bots.

## What it is

* **Kangaroo Chase** — chasers tag runners; being tagged makes *you* the chaser.
* **Infection** — one infected, everyone caught joins them, last survivor wins.
* **VR Boxing** — physics-driven punches with stamina and knockback.
* **Parkour Race** — a checkpoint route through jungle, canopy, canyon and cave.

Everyone is a kangaroo, with the same speed, jump and hitbox. What differs is the coat, the joey in
the pouch and what hangs on them, and all of that is looks only.

**The game is free, and everything you play with is free.** Every gadget, map and mode is there from
the moment an account is created. Money buys **opals** and nothing else, and opals buy looks and passes
and nothing else (`content/shop.ts`): packs from $0.99, passes from 100 opals, 100 opals to start with
and 20 free every day. They never buy crates or coins, so nobody pays for a chance. `validateCatalog()`
and `validateGadgets()` refuse to boot the server on any price that breaks this. Coins are earned in
rounds, and buy each season's own outfits.

Crates are earned the same way: one for every three rounds played, or for coins. The draw is made on
the server, the odds are printed on the crates screen (a legendary is 0.5 %, and comes by the 200th
crate at the latest), and nothing in one can be bought with money or changes how anybody plays.

## How it fits together

```
packages/core     deterministic gameplay: physics, movement, modes, content, progression
packages/net      binary protocol, delta snapshots, interpolation, prediction
packages/server   authoritative rooms, matchmaking, persistence, purchases, voice signalling
packages/client   three.js + WebXR renderer, PC/Mobile/VR platform layers, UI, audio
packages/shell    desktop-shell logic for the Steam build: OpenXR discovery, VR handoff
```

The simulation in `@kc/core` runs **unchanged on the server and on every client**: the server
is the referee, the client predicts. Platforms only supply an `InputIntent` — that single
boundary is what makes a phone, a desktop and a headset play the same match.

## Shipping

```bash
npm run assets:fetch     # optional CC0 art packs (the game renders procedurally without them)
npm run build            # client + server + desktop shell
npm run check:smoke      # drive the real game in a browser, desktop + landscape phone
npm run check:pwa        # prove the PWA still starts with the network gone

npm run pack:quest -- --domain <host>   # Meta Horizon Store (Bubblewrap / immersive WebXR PWA)
npm run pack:phone -- --domain <host>   # Google Play (Bubblewrap / landscape touch)
npm run pack:msstore -- --domain <host> # Microsoft Store (hosted PWA / MSIX; also needs an identity)
npm run pack:steam -- --online <origin>  # Steam/Epic (Electron shell, SteamVR via OpenXR)
```

`docs/STORES.md` covers what each store needs and which constraints are forced by the
technology rather than chosen — including why the Steam build hands VR off to a browser
(Electron compiles Chromium with `enable_vr=false`, so it cannot host a WebXR session).

Read `ARCHITECTURE.md` for the design and the reasoning, `ROADMAP.md` for the plan, `TODO.md`
for honest status, and `docs/ASSETS.md` before adding art.

## Controls

| | Move | Look | Hop | Grab / climb | Punch |
| --- | --- | --- | --- | --- | --- |
| PC | W A S D | Mouse | Space (hold to charge) | Right mouse | Left mouse |
| Mobile | Floating stick | Swipe right side | HOP button | GRAB button | PUNCH button |
| VR | Push the ground and walls with your open hands | Headset | Push off with both hands | Press your palms to it and pull, no button | Throw a real punch |

VR locomotion is the heart of the game: grab a surface and your body moves the way your hand
pulls, and the momentum you build is kept when you let go.

## Deployment

```bash
npm run build      # dist/client (static) + dist/server/main.js
KC_SESSION_SECRET=... KC_PUBLIC_DIR=dist/client node dist/server/main.js
```

The server hosts the client and the API, and accepts WebSocket connections on `/ws`.
Environment: `PORT`, `HOST`, `KC_DATA_DIR`, `KC_SESSION_SECRET` (required in production),
`KC_MAX_ROOMS`, `KC_MAX_PLAYERS`, `KC_BOT_FILL`, `KC_ALLOWED_ORIGINS`. The whole list, with what each one
does, is in `docs/DEPLOY.md`.

### Static hosting (Vercel previews)

`vercel.json` builds **only the client** and publishes `dist/client`. That is deliberate: the
authoritative server is a stateful 60 Hz process with WebSocket connections, which static hosting
cannot run — it belongs on a container or VM. A static deployment is still playable: with no
server reachable the client drops into solo practice against bots, which is exactly what the
preview links show.
