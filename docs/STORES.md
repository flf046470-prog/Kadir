# Shipping to stores

What each store actually needs, and which constraints are forced by the technology rather than
chosen. The game is one client; the store packages wrap it differently, and the Quest app runs it without a browser.

| Store | Package | VR | Status |
| --- | --- | --- | --- |
| Meta Horizon Store | **Native APK, sold for a price** (`docs/NATIVE.md`) | OpenXR | Buildable here; never run on a headset; needs the signing key and a developer account |
| Meta Horizon Store, before | Immersive WebXR PWA via Bubblewrap (TWA → APK/AAB) | WebXR | Buildable here. Meta lets a PWA charge only inside the app, so it cannot have a price of its own |
| Steam | Desktop shell + bundled-browser VR launch | SteamVR via OpenXR | Buildable here; needs a Steamworks appid |
| Google Play | Landscape TWA via Bubblewrap (APK/AAB) | — (phone is flat) | Buildable here; needs a signing key and a developer account |
| Microsoft Store | Hosted PWA as MSIX | — (desktop is flat) | Manifest, tile art, listing art and the `.msix` itself all buildable here (`pack:msstore:msix`, no Windows SDK); needs a Partner Center identity and a live origin |
| PlayStation Store | — (a native port; see below) | PS VR2 reaches the game today through SteamVR | Not buildable here: needs a Sony partner account, devkit and SDK |
| Apple App Store | — | — | Not set up |

---

## Meta Horizon Store

Meta supports WebXR PWAs as a first-class product type — no engine, no native code. A PWA is
packaged with Meta's Bubblewrap fork into an Android app that launches the site in a Trusted Web
Activity.


### Meta's common VRC failures, against this build

From Meta's list of the most often failed checks (developers.meta.com, "Common VRC failures",
updated 2026-05-01, read 2026-11-20):

| VRC | Status | Evidence |
| --- | --- | --- |
| Asset.2: no taglines on cover art | met | `pack-meta-listing.mjs` draws the name and the kangaroo only; the tagline it carried was removed |
| Asset.5: screenshots representative, no added logos/text | met | real gameplay frames with the game's own HUD |
| Functional.2: single player pauses on Universal Menu / headset off | met | `VRInput.focused`; `check:xrsim` opens the menu (M) and the tick stands still |
| Functional.7: say when the internet is needed and absent | met | `connectionNotice` on the wrist panel and as a flat toast |
| Input.2: grab with the grip, not the trigger | met | squeeze only (`VRInput.updateTracking`); the trigger is the gadget |
| Input.4: without focus, hide hands and ignore input | met | `VRInput.sample` and `GameClient`; `check:xrsim` |
| Input.6: hands hidden when not tracked | met for bare hands | a lost bare hand is held and not drawn (`VRInput.test.ts`) |
| Input.7: respect switching controllers ↔ hands | met | `check:xrsim` switches with Y |
| Input.8: the system gesture triggers nothing | unknown | WebXR exposes no system-gesture state; needs a headset |
| Security.1: entitlement check within 10 s | not required | Meta's VRC table marks it "+" (recommended), not "✓" (required), and its page says "entitlement checks are not required". It is anti-piracy, and the PWA is free: there is no purchase to verify (read 2026-11-21). The native app is sold and has no check yet: see `docs/NATIVE.md` |
| Security.2: minimum permissions | met | microphone only, for voice |
| Performance.1: 72 fps | budgeted, not measured on a device | CLAUDE.md, "The frame budget" |
| Tracking.1: declared play mode works | to declare | standing/roomscale; seated is a comfort setting |

### What is already in the repo

* `packages/client/public/manifest.webmanifest` — `display: fullscreen`, landscape, `id`, `scope`,
  and icons at 192/512/1024 plus a maskable 512.
* `packages/client/public/icons/` — the PNGs the manifest references.
* `packages/client/public/sw.js` — offline start. A headset launches the app from its library,
  so it has to boot without assuming a network.
* `scripts/build-precache.mjs` — writes `dist/client/precache.json` after each build.
* `packaging/meta-quest/twa-manifest.template.json` — the Bubblewrap project config.
* `npm run pack:quest -- --domain <host>` — renders the config and validates the PWA.
* `npm run check:pwa` — drives the built client in a real browser: worker reaches `activated`,
  then the server is killed and the app must still come up.

### Steps

```bash
npm run build                                   # dist/client + precache.json
npm run check:pwa                               # prove offline start actually works

export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk        # build-tools 36.1.0, platform 36
export KC_KEYSTORE_PASSWORD=…                   # generates the key on first run

npm run build:quest -- --domain play.example.net
adb install -r packaging/meta-quest/app-release-signed.apk   # sideload to test
```

`build:quest` runs `pack:quest` first, so the manifest and icon checks still gate the build. It
then writes `packaging/meta-quest/assetlinks.json` with the signing certificate's SHA-256 already
filled in — serve that at `https://<host>/.well-known/assetlinks.json`. Without it the app
launches with a browser URL bar, which the store rejects for an immersive title.

The game's package id is `com.fiorematch.kanguru`, passed with `--package-id`; the address it opens can change in a later
update, the id cannot.

The game server serves it, from `KC_ASSETLINKS`:

```bash
KC_ASSETLINKS=packaging/meta-quest/assetlinks.json,packaging/android-phone/assetlinks.json
```

Comma-separated and **merged**, because each build writes a single-element array signed with its
own key: one origin serving both the Quest app and the Play app needs both statements, and serving
one file verifies one app while silently failing the other.

Do not assume this works because the URL answers. It used to answer — 200, `text/html`, the app
shell — because every missing path fell through to the SPA fallback, and Android's verifier wants
JSON. Anything under `/.well-known/` 404s now when it is not configured, so a miss says it missed.
`curl -sI https://<host>/.well-known/assetlinks.json` must show `application/json`.

Three details in that script are not obvious, and each one cost a failed build:

* **Bubblewrap fetches the icons and web manifest over HTTP at generation time** and bakes them
  into the APK. Pointed at the real host you cannot build before the site is live, and then you
  ship whatever that host was serving. `build:quest` serves `dist/client` on loopback instead, so
  the APK carries the build you just made. `host` still names the real origin — that is what the
  intent filter and the asset-links check use.
* **`bubblewrap update --skipVersionUpgrade` writes an empty `versionName`** into `build.gradle`.
  The build succeeds and the store rejects the upload. The script passes `--appVersionName`.
* **Bubblewrap's SDK check predates the current SDK layout.** It looks for `<sdk>/tools` or
  `<sdk>/bin`; a modern install only has `<sdk>/cmdline-tools/latest/bin`, and the error it
  produces is the unhelpful "the provided androidSdk isn't correct". Symlink it:

  ```bash
  ln -s "$ANDROID_HOME/cmdline-tools/latest/bin" "$ANDROID_HOME/bin"
  ln -s "$ANDROID_HOME/cmdline-tools/latest/lib" "$ANDROID_HOME/lib"
  ```

### Things that are permanent

* **`packageId`** — how the store recognises an update. Change it and you have published a
  second, unrelated app.
* **The signing key** — the listing is bound to it forever. Lose it and this listing can never
  be updated again; leak it and someone else can publish updates as you. It is gitignored, and
  it belongs in a password manager or a KMS, not in the repo.
* **`horizonOSAppMode: immersive`** — immersive and 2D are different product types on the store.

### Startup budget

An immersive PWA launches straight into the WebXR session, so everything fetched before the
session is up counts against Meta's startup-time requirement (`Quest.Performance.3`). Two
decisions follow from that and should not be casually undone:

* `sw.js` precaches the app shell but **never** `/models/`.
* Art packs load lazily after the session starts. The game renders procedurally without them,
  so nothing blocks on art.

### In-app purchases

For the browser's version only (the Quest package that is sold, `docs/NATIVE.md`, has no in-app purchases): four packs of opals (`OPAL_PACKS` in `content/shop.ts`). The page
pays through Horizon Billing (`packages/client/src/net/billing.ts`: Digital Goods and Payment Request),
which exists only in the game as installed from the Meta store. The server asks Meta about every purchase,
uses it up and only then gives the opals (`receipts.ts`, `purchases.ts`). None of this has been run against
Meta: it needs the account holder to do the following first.

1. Turn on Horizon Billing in `bubblewrap init`, with the app's Horizon Application ID.
2. Add four **consumable** add-ons with exactly these SKUs:

   | SKU | Opals | Price |
   | --- | --- | --- |
   | `opals_100` | 100 | $0.99 |
   | `opals_220` | 220 | $1.99 |
   | `opals_350` | 350 | $2.99 |
   | `opals_625` | 625 | $4.99 |

3. Pass a Data Use Checkup for **User ID** and **In-App Purchases**, and upload a build: purchases do not work
   before both.
4. Set `KC_META_APP_ID` and `KC_META_APP_SECRET` on the server. Until then it says it can check nothing and
   no pack can be pressed.
5. Give the server a database (`KC_DATABASE_URL`). Opals and the list of payments already used are kept there; on
   a host whose disk is wiped, what people paid for goes with it.
6. Answer the rating questions with "in-app purchases: yes; random items for money: **no**" (crates cost only
   coins, which cannot be bought). If the target age is Mixed Ages, Meta also requires asking for the age
   category at each launch, which is not built.

### The Store listing

The APK above gets an app *installed*; a listing is what gets it found and approved. That is a
separate job with its own inputs — copy with character limits, art at fixed pixel dimensions and
a specific bit depth — none of which come from the build.

```bash
npm run build:client
npm run pack:meta:listing            # writes packaging/meta-quest/listing/
npm run pack:meta:listing -- --check # verify sizes without a browser
```

`docs/META_LISTING.md` has the actual submission text (app name, short and long description,
category/genre, comfort and controller fields, publisher details) checked character-by-character
against Meta's published limits, plus what the copy's own claims are backed by in this
repository. It also states plainly what a repository cannot produce on its own: first-person
screenshots (no headset exists to capture from), a trailer *video* meeting Meta's format (only a
GIF is buildable here), and the privacy policy, IARC filing and developer account, which are
account-holder actions rather than build steps.

"24-bit PNG", in Meta's asset guidelines, is a bit-depth term — no alpha channel — not a
description of "looks opaque". An opaque RGBA file is still 32-bit and fails that literally, so
`pack-meta-listing.mjs` writes every image through `encodePngRGB` in `scripts/lib/png.mjs`
(colour type 2), never the RGBA `encodePng` every other packaging script uses.

---

## Steam

See `packaging/steam/README.md`. The short version: Electron is compiled with `enable_vr=false`
(`checkout_webxr` is disabled in its DEPS), so the Electron window cannot host a WebXR session.
The desktop shell therefore serves flat play, and VR launches a Chromium-class browser in app
mode against the local server, where SteamVR's OpenXR runtime drives WebXR.

**The PC build plays online on the hosted server it is packed with** (`npm run pack:steam --
--online https://<origin>`), and on the server it carries when that cannot be reached. Packed
without `--online` it is offline practice with bots and nothing else, and `pack:steam` says so.
There is no hosted server running yet (`ROADMAP.md`, Q4 2026), so no release build can be packed.

### The Store listing (Steam and Epic)

```bash
npm run build:client && npm run pack:pc:listing   # packaging/steam/listing/ and packaging/epic/listing/
npm run pack:pc:listing -- --check                # the spec table and the shortcut icon, no browser
```

`docs/PC_LISTINGS.md` has the copy for both stores, the Steam tags, the release-date rules and
everything an account holder still has to do. The art is drawn from the game itself: the kangaroo
is `kangaroo.glb` posed from its own run clip, every backdrop is a frame of the built game, and
Steam's capsules carry the name and nothing else, as its rules require. `scripts/lib/copy.test.ts`
holds the copy in that file — and in `docs/META_LISTING.md` — to each store's limits and to the
game's own numbers.


### Steam Deck Verified, measured

Valve's review criteria (partner.steamgames.com/doc/steamdeck/compat, read 2026-11-20), against
this build:

| Criterion | Status | Evidence |
| --- | --- | --- |
| All content reachable with the default controller configuration | met | `check:pad`: every control on all 8 screens off the main menu, plus a round started, paused and resumed, with no keyboard or mouse |
| Glyphs match the active input; no keyboard glyphs on the controller | met for the tutorial and HUD | The tutorial shows `PAD_BINDINGS` while the pad is the input in use (`platform/activeInput.ts`: the last device touched, so a Deck sees buttons and a keyboard player with a pad plugged in sees keys). The HUD's gadget slots carry slot names, not keys |
| Text at least 9 px at 1280x800 (12 recommended) | 12 px everywhere | `check:pad` runs at 1280x800 and fails below 12 px |
| No text entry required | met | an empty name plays as "Roo"; chat is optional |
| Runs on the Deck | native Linux build | `pack:steam` targets `win32,linux` |
| Default settings run well on Deck hardware | not measured | needs a Deck (ROADMAP B6) |

## Epic Games Store

The same Electron build as Steam; Epic has no packaging requirement of its own for it. What Epic
adds is in its distribution rules, and both are answered by design rather than by code: online
multiplayer must cross-play with every other PC store the game is on (one hosted server for every
build), and achievements on another PC store require Epic achievements too (none are integrated
anywhere, so none are required). Listing copy and art: `docs/PC_LISTINGS.md`.

---

## Receipt verification

Every store verifies server-side. The client sends a receipt; the server asks the store that
took the money whether it is real, and only then grants anything. Receipts carry the platform
that issued them as a prefix — `meta:<userId>`, `steam:<orderId>`, `play:<purchaseToken>` — and
are routed to the matching verifier in `packages/server/src/receipts.ts`.

Three properties are enforced there and covered by tests:

* The SKU checked against the store is **the item the server is about to grant**, never
  anything the client named. Otherwise a receipt for a cheap item could be replayed against a
  $4.99 one.
* A **store with no credentials configured is absent from the routing table**, so its receipts
  are refused rather than accepted unverified. Boot logs which platforms are live.
* A Meta consumable is **consumed before the grant**. A failed consume means the purchase was
  not spent, so granting anyway would let the same receipt be redeemed again.

Configure with environment variables. None of these may ever reach the client bundle:

| Variable | Store |
| --- | --- |
| `KC_META_APP_ID`, `KC_META_APP_SECRET` | Meta Horizon (`graph.oculus.com` verify/consume) |
| `KC_STEAM_APP_ID`, `KC_STEAM_WEB_API_KEY` | Steam (`ISteamMicroTxn/QueryTxn`) |
| `KC_PLAY_PACKAGE_NAME` | Google Play (androidpublisher; also needs a service-account token provider) |

`dev:` receipts are accepted only when `NODE_ENV !== 'production'`. In production the dev
verifier is not registered at all, so a `dev:` receipt is refused like any unknown platform.

---

## Storage

Two drivers, chosen by `KC_DATABASE_URL`:

| Unset | Files under `KC_DATA_DIR`. Correct for **one writer only** — local dev and the Steam build's embedded server. |
| Set | Postgres, shared across instances. Tables are created on boot. |

This is not a size question. A profile save and a leaderboard submit are both read-modify-write
against shared state when done over a file, so two instances serving the same player each hold
their own copy and overwrite the other's — silently losing purchases and race times. The SQL
drivers do each as a single upsert (`ON CONFLICT ... DO UPDATE`), with the leaderboard's guard
`WHERE EXCLUDED.ticks < parkour_times.ticks` making "keep the better time" the database's
decision rather than a race between servers.

`pg` is an optional dependency of the *deployment*, not of this package, so the default build
runs with no database driver present. If `KC_DATABASE_URL` is set and `pg` is missing the server
refuses to start rather than falling back — a silent fallback would look like it worked and then
lose data the moment a second instance came up. The error never echoes the connection URL,
which carries the password.

```bash
npm install pg
KC_DATABASE_URL=postgres://user:pass@host:5432/kangaroo npm start
```

---

## Google Play

The same web build as the Quest package, wrapped for a phone instead of a headset. There is no
second codebase and no second deployment: both TWAs point at the same origin, and the touch
layout is the one the client already switches to when it sees a touchscreen.

```bash
npm run build
npm run pack:phone -- --domain kangaroochase.example    # render + validate the config
npm run build:phone -- --domain kangaroochase.example   # signed .aab + .apk
```

`build:phone` and `build:quest` are the same script (`scripts/build-android.mjs --target`), and
`pack:phone` and `pack:quest` share their manifest checks through `scripts/lib/twa.mjs`. That is
deliberate: the two packages differ in four lines of Bubblewrap config and in nothing that is
hard to get right, so a second copy would only drift — and the way it would drift is that a fix
made after a store rejection lands in one of them.

### What differs from the Quest package

| | Quest | Phone |
| --- | --- | --- |
| `isMetaQuest` | `true` | `false` |
| `horizonOSAppMode` | `immersive` | absent — there is no session to launch into |
| Orientation | landscape | landscape |
| Controls | hands / controllers | on-screen stick + button clusters |
| Upload | `.aab` to the Horizon Store | `.aab` to Play |

Orientation is landscape on the phone because the touch layout puts a stick under the left thumb
and the action cluster under the right. Portrait would need a second layout, and a chase game
read through a letterbox is worse than no phone build.

### Digital Asset Links

Same as the Quest package, and the same consequence: without a verified
`.well-known/assetlinks.json` the app launches with a browser URL bar across the top. Play
tolerates that; reviewers usually do not. `build:phone` writes the exact `assetlinks.json` to
serve, with the certificate SHA-256 already filled in.

### The package id is permanent

Play binds the listing to the package id *and* the signing key, forever. The id derived from the
host is the same one the Quest build derives; that is fine today because Play and Horizon are
separate namespaces, but pass `--package-id` if you ever need them to differ.

## Microsoft Store

Windows takes a Progressive Web App from the Store as a **hosted app**: the MSIX package carries
the app manifest and the tile art, and its `StartPage` points at the deployed origin. That is the
same shape as the Trusted Web Activity on Android — one origin, no bundled copy of the game — so
the same web build and the same deployment serve all three stores.

```bash
npm run build                       # dist/client, which is what the origin serves
npm run pack:msstore -- \
  --domain kangaroochase.example \
  --identity-name 12345Studio.KangarooChase \
  --publisher "CN=ABCDEF12-3456-7890-ABCD-EF1234567890" \
  --publisher-display "Your Studio"
```

That writes `packaging/microsoft-store/AppxManifest.xml` and generates all 17 tile, logo and
splash images from `packages/client/public/icons/icon-1024.png`. Both are gitignored: the
manifest carries a per-account identity, and the art is derived, so committing it would only let
it drift from the source icon.

### Get the identity first

`--identity-name` and `--publisher` are **not yours to choose**. Reserve the app name in Partner
Center, then read them off *Product → Product identity*:

- **Package/Identity Name** — something like `12345Studio.KangarooChase`.
- **Publisher** — the `CN=…` distinguished name. It is not your company name, and pasting the
  company name is the single most common reason a first upload is rejected. The script refuses
  anything that does not start with `CN=`.

The version is derived from `package.json` and widened to four parts with a trailing `0`, because
the Store reserves the revision field. Every submission must also *increase* the version, so bump
`package.json` before repackaging.

### Build the package

```bash
npm run pack:msstore:msix
```

That writes `packaging/microsoft-store/KangarooChase_<version>_neutral.msix` — the file you
upload — and needs no Windows SDK. `makeappx.exe` is the usual tool and only runs on Windows,
which would leave the one artifact a Windows submission needs unbuildable on the machine that
builds everything else. An MSIX is an OPC package: a ZIP carrying the app manifest, a
content-type map and a block map of SHA-256 hashes, and `scripts/lib/msix.mjs` writes one
directly. Everything is stored rather than deflated (the payload is PNG tile art, which does not
compress), which is `makeappx /nc` by another route.

The script then reads its own output back and checks it: the archive through the system `unzip`,
the block map by re-hashing the bytes actually stored, and the manifest by confirming every image
it names is really in the package. A package that is wrong in a way only Partner Center notices
costs a submission round trip.

Upload it to Partner Center **unsigned**. The Store re-signs with its own certificate; a
self-signed package is rejected. Sign only to sideload a test build, on Windows:

```powershell
signtool sign /fd SHA256 /a /f test.pfx /p <password> KangarooChase_0.1.0.0_neutral.msix
```

[PWABuilder](https://www.pwabuilder.com/) generates the same kind of package from the live URL if
you would rather not run any of this. These scripts exist so the manifest is ours rather than
whatever a generator inferred — in particular the two things below — and so the package can be
built in CI rather than on somebody's laptop.

### Store listing art

The package carries the tiles Windows draws once the app is installed. The listing page — what
someone sees before they install anything — takes a separate set, uploaded in Partner Center:

```bash
npm run build:client && npm run pack:msstore:listing
```

That writes `packaging/microsoft-store/listing/`:

| Image | Size | Made how |
| --- | --- | --- |
| `logos/PosterArt-720x1080.png` | 720 x 1080 (2:3) | drawn — the main logo image for a game |
| `logos/BoxArt-1080x1080.png` | 1080 x 1080 (1:1) | drawn — used when poster art is absent |
| `logos/AppTileIcon-300x300.png` | 300 x 300 (1:1) | drawn — takes priority over the package icon |
| `logos/SuperHeroArt-1920x1080.png` | 1920 x 1080 (16:9) | captured — no text, no UI; trailers need it |
| `screenshots/*.png` | 1366 x 768 | captured, one per mode, with the HUD |

Two kinds of image made two ways, because they answer different questions. Screenshots and hero
art are frames of the running game: Microsoft asks for "a dynamic image that relates to the app",
and a real frame is exactly that. Poster and box art are drawn from the app icon's own kangaroo —
for a game these are the Store's *logo* images, sitting small in a grid next to every other
listing, and a captured frame reads as mud at that size.

The captures walk the map, look around, hop, and keep the frame with the most detail in it, because
half the spawn points face the empty edge of the level and "minimize empty space" is in the
guidance. Everything drawn is confined to the top two-thirds: the Store writes its own text across
the bottom third.

Xbox art and the 2:1 holographic image are deliberately not generated — the manifest targets
`Windows.Desktop` only, and art for a device family the package does not declare is a
certification note rather than a bonus.

Captions for each screenshot are written to `listing/captions.txt`; Partner Center takes one per
screenshot, 200 characters or fewer.

### Two things that are not defaults

- **`ApplicationContentUriRules`.** Without a rule covering the origin, Windows treats the app's
  own pages as untrusted web content: WinRT access is refused and permission prompts behave
  differently. The rule is what makes the microphone capability usable at all.
- **The `microphone` capability.** Voice chat needs it. Declaring capabilities you do not use is
  a review risk; failing to declare one you do use means the feature silently never works, for
  everyone, with no error.

### Controller-only play

A Store player may never touch the keyboard: a Windows PC on a TV, an Xbox controller and nothing
else. Until 2026-11-20 they could not get past the name screen. A pad drove a round
(`PCInput.readGamepad`) and nothing else: no pad button opened the menu, and no menu read the pad.
Now `ui/padNav.ts` moves focus with the D-pad or left stick, A chooses, B goes back, and Menu pauses.
The tutorial lists the controller's buttons when one is connected, from `PAD_BINDINGS`, the same
table the game reads. `npm run check:pad` drives all of it with a stubbed pad and no keyboard or
mouse. It reaches all 8 screens off the main menu, finds no control the D-pad cannot reach on any
of them, and starts, pauses and resumes a round. It is in CI.

The Store's own "Xbox controller" input declaration in Partner Center is an honest tick for this
build now. It was not one before.

### What Windows players get

The flat desktop game — the same one Steam ships, running in the Store's PWA container instead of
Electron. No WebXR: a headset on Windows goes through the Steam build. The two are separate
listings of the same game and can be published independently.

## PlayStation Store

**Not buildable from this repository, and not a packaging step.** Every other store here takes the
web build in a wrapper: a TWA, an MSIX pointing at an origin, an Electron shell. A PlayStation title
is a native application built with Sony's SDK on a devkit. The SDK, the devkits and the
certification requirements (TRC) are under NDA and available only to registered partners.
Neither the PS5 browser nor any public web runtime is a route to the PlayStation Store for a game.
So this is a port, and it starts with an account, not with code:

1. **Register at PlayStation Partners** (partners.playstation.net) as a company. Sony approves
   developers individually, and the devkit is loaned or bought after approval.
2. **Choose the engine for the port.** The game's rules live in `@kc/core` as plain TypeScript with
   no DOM and no three.js (`ARCHITECTURE.md`), which is what makes a port possible at all. Sony
   supports Unity and Unreal on PS5. A port would reimplement rendering, input and the platform
   layer there and keep the simulation's rules, measured against `@kc/core` by replaying recorded
   intents. That is the "never rewrite gameplay three times" rule turned into a test rather than
   broken. Choosing an engine changes the whole project, so it is the owner's call (ROADMAP B9).
3. **PS VR2 on PS5** is a separate certification on top of the flat game.

**What is ready for it already:**

- **Controller-only play** (above, under Microsoft Store). The DualSense uses the same standard
  Gamepad mapping in a browser, so `check:pad` covers it too. Every binding names both pads
  ("A / Cross", "LT / L2").
- **PS VR2 players can play the VR game now, on PC.** Sony's PlayStation VR2 PC adapter (released
  2024) puts the headset on SteamVR, and the Steam build hands VR off to a browser on SteamVR's
  OpenXR runtime (`packages/shell/src/openxr.ts`). This route has not been tried on a real PS VR2
  here, because there is no headset here (CLAUDE.md, VR section). It is OpenXR doing what it is for.
- **Fairness and the economy** already meet what console stores look at hardest: no money prices,
  server-validated rewards, and crates that are earned by playing and cannot be bought, with coins
  or otherwise, for money. Their odds are published in the game (`CRATE_ODDS`). When a rating form
  asks about random items: yes, there are, and no, they are never paid for. If coins or crates are
  ever sold, that answer changes, and so do the rating and the countries the game may be sold in.

## Apple App Store

Not set up. WebXR is unavailable in Safari, so iOS would be flat-only, and Apple does not accept
a TWA-equivalent — it needs a real native wrapper (Capacitor around the same `dist/client` is the
intended route). Nothing in the codebase blocks it; it is simply not built.
