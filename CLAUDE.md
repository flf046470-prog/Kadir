# Kangaroo Chase — working memory

Read `ARCHITECTURE.md` for the design and `TODO.md`/`ROADMAP.md` for status. This file is the
short list of things that are **expensive to rediscover**: standing rules, API shapes that are not
what you would guess, and defects that were found by measuring rather than by reading.

## Standing rules

- **Do not ask what to do next; make the technical call and justify it with a measurement.**
- **No placeholders.** A system that does not work is not finished, and a control that is
  advertised to the player and read by nothing is a bug, not a stub.
- **Run `npm run verify` before every commit** (lint + asset/pack checks + typecheck + tests +
  all three builds + `check:hostile`). It must exit 0. CI does **not** call `verify` — it runs the
  same commands as separate steps so each failure names itself — so anything CI runs that `verify`
  does not is a hole in the only gate this file asks for. `check:hostile` was such a hole and cost
  a red CI; the browser checks cannot close theirs, because they need a Playwright download this
  container must never run.
- **Platform split is absolute.** Gameplay lives once in `@kc/core`. A platform supplies intent in
  and reads state out; a gameplay rule must never be written three times.
- **Priority is VR; there will be no mobile release** (owner, 2026-11-15). Spend effort on the
  headset first, PC second. The mobile platform code stays — it shares `@kc/core` and costs nothing
  to keep — but gets no new work, and nothing is deleted without the owner asking for it.
- **VR is OpenXR-compatible (WebXR) and hand/physics-driven.** The stick is an accessibility
  fallback, deliberately slower, never the primary locomotion.
- **Fairness is a hard constraint.** No pay-to-win and nothing random that is paid for. Money buys opals
  (owner, 2026-12-24), opals buy looks and passes and never crates or coins; crates are earned by playing
  and show their odds. Everything that touches play is free: premium content may differ *cosmetically only* —
  never speed, jump, health or attack. The server validates purchases, currency, wins, level, unlocks and
  round results. Never trust the client.
- **Git: develop and push only to `claude/kangaroo-chase-game-w62laa`.** Never push elsewhere
  without explicit permission.
- **Asset licences.** The game is web-delivered, so every served file is extractable. Only
  CC0/CC-BY/permissive packs clear `assets/packs.json`; the fetch script refuses Unity Asset
  Store, Synty and Fab-Standard by host.
- **Secrets.** Nothing in this game needs an API key — there is no LLM anywhere in it, and a key
  in a web build belongs to everyone who loads the page. Keys pasted into chat must be revoked by
  the user, never written to a file.
- **Update this file at the end of every task.**

## API shapes that are not what you would guess

- `Simulation`: the intent API is **`sim.setIntent(id, intent)`** — there is no `applyIntent`.
- **A facing set by the simulation reaches a flat-screen client only as a `placed` event**
  (`data` = yaw), which calls `PlatformInput.setLook`. Write `player.yaw` after `respawnPlayer` and
  it is reported; turn a player without placing them and the next intent undoes it. See "Cage Fight".
- **The body's right is `(-cos yaw, 0, sin yaw)`**, forward `(sin yaw, 0, cos yaw)`. It was the
  character's left until "Left and right were swapped on every platform". Anything that writes
  body-local x by hand must use it, and is checked against a three.js camera, never against a copy.
- Social HTTP: `GET /api/social` returns the whole `SocialView`; actions are `POST
  /api/friends/{request,accept,remove}` and `/api/party/{invite,accept,decline,leave,kick}` with
  `{playerId}` or `{partyId}`. A refusal is **409 with a body** (`{ok:false, message, view}`), not
  an exception to swallow — `Api.socialAction` returns it.
- `Bot`: **`new Bot(playerId: string, options: { skill: number; seed: number })`**. Passing a
  number where `BotOptions` belongs makes `1 - options.skill` NaN and the bot walks in a straight
  line forever — which silently invalidated a whole round of parkour measurements once.
- `@kc/core` has `main: ./src/index.ts` (TS source, no dist), so headless probes run through
  `node_modules/.bin/tsx`.
- `LevelDef` is **pure data built from a seed**. A level must not import gameplay modules; that is
  what lets the server, every client and a future map editor agree without downloading anything.
- **A fallen log is `LevelBuilder.fallenLog`, never a prop.** It returns `false` and places nothing
  where it does not fit; see "Fallen logs were posts, boxes and ghosts".
- `LevelBuilder.box(center, half, …)` takes **half extents**, like the collider it makes. Reading
  `vec3(2.2, 0.35, 2.4)` as a full size "proved" the canyon ledges hung 1 m off their walls; they
  overlap them by 1.6 m. Check against `level.colliders`, never against the call site.
- A box's `yaw` is the same rotation as a player's: local +Z faces (sin, 0, cos), local +X is
  (cos, 0, −sin) — what three.js draws. See "Boxes collided as their mirror image".
- `level.playRadius` is **only a bot-steering hint**. Nothing in physics or the simulation reads
  it, so it contains nobody — build real geometry if you want a boundary.
- Falling below `killPlaneY` sets `player.alive = false` and the sim respawns. This is normal.
- `LevelBuilder.ramp()` descends correctly now — see "A ramp that only went half way down" below.
  The old note here ("cannot descend … ends up buried inside the floor. Hand-step it instead")
  was a wrong diagnosis of a real bug, and it sent two maps down a workaround they did not need.
- The renderer colours geometry **by `SurfaceMaterial`**, not by preset name — a new look needs a
  new material (this is why `redEarth`/`redRock` exist alongside `rock`).
- `hand.punchCooldown` is set by `combat.ts` when a punch *resolves*, never by `locomotion.ts`. A
  locomotion-only test harness therefore never produces one, and punch pacing cannot be observed
  there without setting it by hand.
- WebAudio: `track.enabled = false` silences an analyser reading that track (**measured 0.000**);
  a `GainNode` at 0 does **not** (**measured 0.76**). Gate the mic with a gain node, or open mic
  deadlocks.

## Controls

Every bit in `Buttons` must be **produced** somewhere (a platform, or the AI) and **read**
somewhere else. `packages/core/src/input/intent.test.ts` scans the source and enforces this.

- `sanitizeIntent` masks with `BUTTON_MASK`, **derived from the `Buttons` table**. Do not replace
  it with a literal: the old hand-written `0x1fff` had to be widened by hand, and forgetting would
  silently strip a new button from every intent that crossed the wire.
- **Bit 5 is free.** It was `Interact` — sent by PC (`KeyE`), gamepad button 2 and a `USE` button
  in the phone's thumb cluster, and read by nothing. Measured: held for 900 ticks across four
  modes it moved no position, health, stamina or gadget charge and emitted no event. Removed; left
  as a hole so recorded intents still decode.
- **`Guard` is bit 13** (PC `KeyE`, pad button 6, mobile GUARD; VR sends none — a tracked glove
  guards where it is). See "A glove in the way takes the punch".
- `PunchLeft` is sent by **no platform** — PC and mobile have one punch button and it says right.
  The bot's coin flip is the only producer. `locomotion.ts` therefore lets a held punch button
  fall back to the free fist **once the named one has finished its throw** (not merely while it is
  unavailable — that measured as both arms out one tick apart, a windmill). Measured toe to toe:
  one hand landed 13 punches in 8 s, two landed 20; after the fix all three input styles land 102
  over 40 s.
- Gamepad: **one pad button, one action.** Gadget fire sat on button 5 beside the right-hand grab,
  so every ledge grab also fired the gadget — measured as one `gadgetUse` and a freeze-gun charge
  (a quarter of the round's ammunition) per grab. It is on button 2 now, and a test sweeps all 17
  indices.

## Settings

Every field in `Settings` must be read by something other than `settings/index.ts`.
`packages/core/src/settings/coverage.test.ts` scans for ones that are not.

Five shipped declared, defaulted, merged from storage and clamped — every ceremony a working
setting performs — and read by **nothing**: `spatialVoice`, `holdToGrab`, `hapticStrength`,
`colorblindSafe` and `locale`. Two of them were the accessibility controls. They are implemented
now, except `locale`, which was removed because there is no i18n system for it to configure; it
comes back with one.

- `spatialVoice` switches the panning model (HRTF ↔ equalpower), **not** whether distance
  attenuates. Bypassing the panner would be a cheat — see the voice note below.
- `colorblindSafe` swaps the role-ring palette for blue/orange/white. The ring also encodes role in
  **size** now, always and for everyone — chaser 1.5×, fighter 1.25×, runner 1× — because hue alone
  put the chaser's red and the fighter's yellow on the axis protanopia compresses, and those are
  the two most urgent states in the game.
- `holdToGrab` uses `platform/latch.ts`, shared by PC and mobile so the rule is not written twice.
  VR has no use for it: a hand grabs because it is closed, and there is no button to hold.

## Music

There was none. The `music` bus carried only the per-zone ambience beds — filtered noise, which is
what a *room* sounds like — so the Music slider controlled silence.

`audio/score.ts` composes bars as data: arithmetic over a seed, no `AudioContext`, unit tested for
the things a listener notices and a type checker cannot (an empty bar, a note overrunning its bar,
an off-key pitch, a chase sparser than the menu). `audio/Music.ts` only turns notes into
oscillators, scheduled ahead on WebAudio's own clock rather than per frame — a Quest holding 72 Hz
with a full room will stall the render thread, and music driven off `requestAnimationFrame` stutters
exactly when the scene gets busy.

Mood comes from the **local player's role**, not the mode id: the question a soundtrack answers is
"is something after me", and modes disagree about which role that is (prey is `runner` in Kangaroo
Chase and `survivor` in the Hunt). A per-mode table would need extending for every new mode and
would be wrong until somebody noticed.

Measured in a real browser: 13 notes over 8 s, 8 distinct pitches, 98–587 Hz, all three voices.

## Voice

`proximityGainAt(distance)` in `social.ts` is the game's falloff rule — full volume to
`VOICE_NEAR` (6 m), silence past `VOICE_FAR` (22 m), linear between — and `VoiceChat` applies it as
a gain node per peer. It used to exist only as `proximityGain(a, b)`, exported, documented, unit
tested and **called by nobody**, because the client has positions rather than `PlayerState`s. So
the documented rule was not the rule that ran: the only falloff was the `PannerNode`'s inverse
curve at `refDistance 4` / `maxDistance 45`, and two players forty metres apart could talk.

**This is not enforceable and must not be described as if it were.** Voice is a WebRTC mesh: every
peer already receives every stream, so a modified client can simply not turn its own gain down, and
`spatialVoice` must never be implemented as a panner bypass for the same reason. Enforcing
proximity means putting the server in the audio path — the SFU already listed as a known gap.

The unit suite covers the curve, not the wiring: deleting the one line in `updatePositions` that
applies it passes every test, because `VoiceChat` needs WebAudio. `npm run check:voice` exercises
the real path.

**The mesh is bounded by distance now, not by the room** (`audio/voiceRange.ts`). A client calls
only players inside `VOICE_CONNECT_RADIUS` (`VOICE_FAR` + 10 = 32 m), nearest `MAX_VOICE_PEERS`
(10) first, and hangs up past `VOICE_DROP_RADIUS` (40 m) with a `leave` so the far side frees its
end at once. Nothing audible is lost — gain is already 0 past 22 m — and the cost stops growing
with the room: the full mesh uploaded 15 Opus streams per client at 16 players. The rule is
symmetric (both ends measure the same distance), incoming calls are still answered up to
`MAX_VOICE_PEERS + 4`, and a refusal backs the caller off 4 s. Opus is tuned in the SDP
(`tuneOpus`: DTX, in-band FEC, mono, 28 kbps) — measured on `check:voice`, ~17 B per packet while
the gate is shut.

- **`check:voice` must run in the Training Room.** Round modes spawn players across the map;
  measured on the jungle the two check players landed **40.8 m apart** and correctly never called
  each other. The lobby mode puts everyone on the one `lobby` spawn.
- **Private rooms ignored the chosen mode.** `onCreatePrivate` never passed the Game modes
  selection, so every private room opened as Kangaroo Chase; found because the check above could
  not get into the Training Room. The room screen now says which mode it will create.
- **TURN is configuration.** STUN alone cannot connect two players both behind symmetric NAT (most
  mobile carriers). The server hands `KC_ICE_SERVERS` and/or per-player coturn REST credentials
  (`KC_TURN_URLS` + `KC_TURN_SECRET`) out in `welcome` (`server/src/ice.ts`); none is running.
- The first interpolation sample of a newly-seen player can be a placeholder position, so a call
  may open for a frame and drop — harmless, and the reason run 1 of the debugging looked asymmetric.

## Capacity

Measured per room (jungle, bots, 20 Hz delta snapshots, far players at quarter rate): 16 players
**1.4 %** of a core and **3.3 KB/s** down per client; 32 players **1.8 %** / **6.4 KB/s**; 48
players 3.2 % / 9.9 KB/s. The server was never the limit — the voice mesh was. `KC_MAX_PLAYERS`
defaults to **32**, and `Room.isFull` also honours the mode's own `maxPlayers` (boxing 8, hunt 12,
hill 24), which used to be read only by the menu that printed "2-8 players".

## Moderation

Every piece existed and none connected: the server handled `report`/`moderate` and the client
**never sent either** (no mute, block or report anywhere in the UI); `SanctionStore` had
`kick`/`mute`/`ban` but each room built its own empty store; nothing issued a sanction, nothing
checked a ban at login, and reports went to a list no one could read.

- **Players & safety** (in-match menu): mute (voice gain 0, call kept up so unmute is instant),
  block, report with a reason. Moderators also get Kick / Mute 10 min / Ban 1 day / Ban forever /
  Unban on each player and a live report queue.
- **Moderators are `KC_MODERATORS`** (player ids), decided from the verified session in
  `server/src/moderation.ts`; a client cannot claim it. They wear a `MOD` badge in the roster.
- **Bans and mutes are written onto the target's profile** (`banUntil`, `muteUntil`) so they
  survive restarts — and they must be written to the **live** profile object the room holds:
  applied to a copy from the store, a ban vanished when the kick after it saved the room's stale
  profile (caught by `moderation.test.ts`).
- A server mute refuses the muted player's call signalling and sends `leave` both ways, because a
  connected call is peer-to-peer and never touches the server again.
- **Auto-mute** for when nobody is online: distinct reporters within 10 min reaching
  `max(3, 30 % of the rest of the room)` mutes for 10 min and tells moderators.
- Kicked/banned sockets close with 4010/4011 and `NetClient` does **not** reconnect on them.

## Friends and parties

`server/src/social.ts` (`rooms.social`), rules in `core/src/social/friends.ts`, wire shapes in
`net/src/social.ts`, client in `client/src/social/SocialClient.ts`. `npm run check:party` proves the
whole loop with two real browsers: add from Players & safety → accept → invite → the member
follows the leader into a new private room on their own (measured 2.6–4.8 s; the poll is 5 s).

- **HTTP edited a stale profile copy, and the room undid it.** Every authenticated route did
  `accounts.loadOrCreate(id)`; a player in a match has a *live* object in their room, which the
  room saves on leave. Measured: equip `wolf` from the in-match Customise screen → store says
  `wolf` → leave → store says `kangaroo`. Routes now use `rooms.liveProfile(id) ?? loadOrCreate`,
  the same rule `moderation.ts` already followed. Anything new that edits a profile must too.
- **Friendships are written to both profiles**, under a per-player promise chain in
  `SocialService`: twelve simultaneous requests to one offline player kept 1 of 12 without it
  (mutation-tested). `accounts.find` never creates — a request to an id nobody owns must not bring
  an account into existence.
- **A party follows `roomSeq`, not `roomCode`.** The room calls `social.enteredRoom` on join; a
  leader's move increments the count, and a member follows when it passes the last value they
  acted on. Following on "leader is somewhere else" would drag a member who left a round on
  purpose straight back on the next poll. Quick play for a leader asks `matchmake` for
  `seats = party size` (`Room.hasRoomFor`).
- A friend's **private** room is shown without its code; only the leader's own party sees it.
- **`NetClient` used to honour the close event of a socket it had already replaced.**
  `disconnect()` then `connect()` (a member following) opened socket 2 before socket 1's close
  arrived; that late event nulled out socket 2 and scheduled a reconnect — a third socket beside
  the second. Events from any socket but the current one are ignored now (`NetClient.test.ts`).
- `RoomManager.roomOf` is an index now, not a scan: a friends poll asks it once per friend, and
  at 200 rooms × 100 friends the scan was ~25M checks/s at full load.
- **UI traps found only in a browser:** `.kc-screen` shrinks each scrolling `.kc-panel` to fit, so
  a screen of several panels became several scroll boxes one row tall — use one panel with
  `.kc-section`s. And a badge that is a direct child of a column row stretches to full width —
  the existing MOD badge was a full-width green bar too (`.kc-safety-row > .kc-tag`).
- **Two game pages in swiftshader starve each other.** An `evaluate` took up to 3.3 s and a click
  timed out waiting for a stable element; `check:party` seeds lowest graphics via
  `localStorage['kc.settings.v1']`. A run killed by `timeout` left its server child on the port,
  and the next run silently tested the stale server (`EADDRINUSE` in the log was the only sign);
  the check kills its child on exit now. And `pkill -f "dist/server/main.js"` kills **your own
  shell**, whose command line contains the pattern — use `pkill -f "server/mai[n].js"`.



## The economy paid out nothing

When the game was made free (`5d88c05`) every account was given everything at creation — and the
reward loop was left running on top of it. Measured on a fresh profile: **9 of the season pass's
13 rewards and 4 of the 7 daily rewards were items the account already owned**, so claiming them
granted nothing, and the coins the rest paid out had **no sink at all** (the only one was
`purchaseWithCoins` against an empty store; the README even said so). A primary "Claim daily
reward" button in the main menu paid out a number that bought nothing.

- **Nothing is sold for money, still.** What changed is that a season brings cosmetics of its own
  (`SEASON_ONE_COSMETICS`, `unlock: 'season'`) that are **earned** — on its reward track, or for
  coins on `SEASON_SHELF` (900 / 1600 / 2600 by rarity). Every animal, gadget and launch cosmetic is
  still owned from creation. If this is ever reversed, it is one line: grant non-starter cosmetics
  in `createProfile`.
- **`isStarterCosmetic` is the one rule** for what creation, the 2→3 migration and the re-grant on
  every load hand out. The re-grant used to walk the whole catalog, which is exactly how every
  season reward became pre-owned; `progression.test.ts` now asserts no season cosmetic is granted
  by any of the three.
- `validateCatalog` refuses a coin price on anything but a season cosmetic — a coin price on an
  animal or gadget would be a price on something everyone owns, and on a gadget a price on play.
- **`season-pass.test.ts` holds the defect itself**: every content reward on the track and in
  `DAILY_REWARDS` must be something a *new* account does not own. Mutation: putting
  `glasses_star` back on the track fails it.
- **The server used to wear whatever a client claimed.** `hello.cosmetics` went straight into the
  roster everyone else sees; harmless while everything was owned, a free reward the moment
  anything is earned. `Room.join` filters it through `verifiedCosmetics` (owned, known, right slot);
  `season-shelf.test.ts` proves a cheat's claimed propeller hat is dropped and a bought one shown.
- Each season cosmetic is its own recipe in `render/cosmetics.ts` (`cosmetics.test.ts` refuses two
  items with the same meshes) and was checked on a kangaroo, a wolf and a penguin in a render.
- **`justify-content: safe center`** on `.kc-screen`: plain `center` overflows upwards too, and that
  half cannot be scrolled to — the season screen's title was cut off once the shelf made it taller
  than a 720 px window. `.kc-panel--natural` keeps a panel from being squeezed to a 36 px strip.
- Events and the achievements' pre-owned cosmetic rewards: fixed, see the next section.

## Achievements nobody could see, and a climb nobody measured

Three separate halves of one feature, none connected to the next:

- **`climbMetres` and `distanceMetres` were fed by nothing.** `addMetric` had no callers for
  either, so "Master Climber" (1,000 m) could not be earned by any amount of climbing — in a game
  whose VR locomotion *is* climbing. `Simulation.step` now measures each player across the
  `stepPlayer` call only, which is the whole reason it needs no teleport guard: a kill-plane
  respawn and a mode's kickoff both move the player *outside* that window (a guard that was
  written first had its mutation survive, and was deleted as dead). Climb counts only rising while
  `isGrabbing` — a hop is not a climb. Measured with six bots over a round on every map: 115–2,678 m
  of distance, 0 m of climb (bots never grab), so `travel.test.ts` proves climbing on a wall rig.
- **No screen listed achievements.** The results said "1 achievement(s) unlocked" and nothing
  said which, what was left or how close. **Challenges** (main menu, not the pause menu) shows the
  running event — or the next one, so the screen is never empty — and every achievement with a
  bar in readable units (`ui/progress.ts`: hours, km; a best lap of `-1` means *no lap*, which
  read as a number is the best lap anyone could run). The results screen names what unlocked.
- **`EVENTS` was read by nothing**, and its `cosmeticIds` and `decoration` promised launch items
  everyone owns and a decoration no renderer drew; both fields are gone. Challenges pay coins.

Event rules (`progression/events.ts`), each mutation-tested:

- **Progress is the rise since the player joined the event**, captured by `enterActiveEvents`. A
  veteran with 40 km on the clock would otherwise be paid Snow Miles on login.
- **The room joins the event *before* applying the round's stats** (`Room.finishRound`), so the
  round that first touches an event counts. `/api/profile` joins it too, so the screen starts at 0
  from the moment the game is opened rather than from the first round.
- **Records are keyed by occurrence** (`halloween@2026`), and every shipped event is `yearly`.
  Keyed by id, last October's paid challenges would still be "done" this October; and without
  recurrence the whole system went dark after 5 January 2027, the last dated end.
  `occurrencesNear` checks last year's occurrence too, because Frozen Canopy spans New Year.
- A record carries its own `endsAt` and is dropped 30 days after it; `migrateProfile` keeps only
  records with a numeric end and baseline, skips `__proto__`.
- **Events only count totals.** `bestLapSeconds` is a best: "the rise since the event began" is
  meaningless for it (a faster lap *lowers* it). A catalog test refuses a challenge on it.

**Showing a bar exposed a goal that lied.** "Survivor — be the last survivor in Infection 10 times"
counted `escapes`, which chase, hunt, freeze tag and the duel all increment: on the new screen an
escape in Kangaroo Chase visibly moved a bar that names Infection. It has its own
`infectionSurvivals` now. A description is a claim; once it is on screen next to a number, the two
have to agree.

**The menu's coins were stale for the whole session.** Every `getProfile` call site is boot, a
claim or a purchase — never the end of a round, so everything a round paid was invisible until a reload — and the coin
shelf offered "Buy" by the old balance. `showResults` refreshes it now.

## VR

There is no headset in CI and there never will be, so the VR entry path is exercised by
`platform/vr/session.test.ts` against a stubbed `navigator.xr`: capability probe, session request,
refusal, and exit. That covers the decisions. It does **not** cover three.js presenting to a real
`XRSession`, projection matrices, hand meshes, comfort or frame rate — a green suite is not "VR
works".

`VR_BINDINGS` in `VRInput.ts` is the single table for controller buttons: the sampling loop and the
tutorial's hint list are both derived from it. They used to be two lists and had already drifted —
the right thumbstick click was bound to Sprint and the hints never said so, which is the same
defect as a button that does nothing, in the other direction. Arms-first masks `Buttons.Jump` out
of the intent, so the hop is the one binding correctly absent from the hints there.

Two controls are real but have no button, so they live in the prose half of the list: **crouch is
ducking your head** (`locomotion.ts` crouches a tracked player below 1.15 m) and punching is
throwing a punch. Crouch had no entry at all — on maps about not being seen, the one way to break
a sightline was undiscoverable.

## The frame budget

**A headset must hold 72 Hz at every tier, and the number that says so has to reach the governor.**
`profileFor` set `targetFps = 72` for VR and overwrote it four lines later with the player's
setting (default 60) — and nothing read `PerformanceProfile.targetFps` at all, because the governor
computed its own budget from `TARGET_FPS[tier]`. So a Quest was judged against a flat-screen table
and had to fall to **44 fps** before it dropped a tier. `GovernorInput.floorFps` carries the
profile's target now and `budgetMs(tier, floorFps)` takes the larger of the two; the threshold is
**53 fps**. `DEMOTE_FACTOR` is still the shared 1.35, so a sustained 60 fps in a headset is still
tolerated — narrowing that is a decision for a real device, not an assumption.

`fpsFloor(kind)` is the *minimum* a headset is held to (72). The player's `targetFps` is floored
by it rather than overriding it: in VR "target 60" is not a request for less work, it is a request
to stop noticing. The display's *actual* rate comes from `platform/vr/displayRate.ts`; see
"A 90 Hz headset was held to 72" below.

**Geometry, counted in a real browser** by patching `gl.drawElements`/`drawElementsInstanced`/
`drawArrays` in the page. `jungle-world`, six players, per **scene pass**:

| tier | draw calls | triangles |
| --- | --- | --- |
| low | 44 | 410k |
| medium | 90 | 1,131k |
| medium, shadows off | 46 | 633k |
| medium, `drawDistance` 70 | 90 | 1,131k |
| high | 105 | 1,302k |

A headset draws the **scene pass twice** (one per eye) and the **shadow map once** — doubling
everything overstates it. `suggestQuality` hands a Quest `medium` (cores ≥ 8), so a headset was
being asked for ≈136 calls / 1.76M triangles a frame against Meta's published Quest 2 budget of
750k–1M. The VR branch now drops shadows and clamps `foliageBudget` to `VR_FOLIAGE_BUDGET` (60, the
low tier's figure) below `high`: **measured 45 / 410k**, i.e. ≈90 / 820k in stereo, while keeping
medium's `renderScale` 0.9, its antialias and its ten detailed avatars — the two things you look at
in a headset are the pixels and the other players, not the ferns. Shadows stay on at `high` because
nothing *suggests* high for VR and the governor only climbs into it after seeing 103 fps of
headroom, which means a tethered headset.

**Turning shadows off used to turn the textures off with them.** `surfaceQualityFor` chose the
texture tier from `profile.shadows` and `profile.shadowMapSize` — "a device too weak for shadows is
too weak for a normal map", true of the tier table and false of any platform that drops shadows for
its own reasons. Dropping the VR shadow pass therefore returned `textures: false` and would have
handed a headset flat untextured colour: the entire procedural PBR pipeline, undone by a line about
shadow maps, from a profile that reads as reasonable. `PerformanceProfile.textureDetail`
(`none`/`basic`/`full`) states it instead, and `worldNeedsRebuild` compares that rather than
`shadowMapSize` — which is applied live and bakes nothing. **A field inferred from another field is
a defect waiting for the day the two stop meaning the same thing.**

**`drawDistance` culls nothing.** 120 → 70 changed the frame by zero draw calls and zero triangles.
Its only effect is `camera.far = max(200, drawDistance * 2.2)`, already past every map's geometry
at the lowest tier; `LevelRenderer` thins props by count (`foliageBudget`, applied **per prop
kind**, taking the first N in level order) and never by distance. It is a tier constant now with
no setting behind it.

The slider that used to drive it is **`Settings.sceneryDetail`**, which scales `foliageBudget` —
the thing that actually moves. Measured on `jungle-world` at medium, per scene pass:

| scenery | draw calls | triangles |
| --- | --- | --- |
| 1.0 | 90 | 1,131k |
| 0.5 | 90 | 886k |
| 0.25 | 90 | 585k |

Draw calls do not move, and that is correct: the props are instanced, so thinning them puts fewer
instances through the same call. The saving is vertex work, not batches. It **thins only**, and is
applied after the platform branches so a headset cannot be talked back over `VR_FOLIAGE_BUDGET` —
that clamp is a frame-time promise, not a preference. Distance culling was the other candidate and
was rejected: it would introduce pop-in to a game that has none, for a saving this already gets.

## Shipping to the Quest

The Meta package is a **Bubblewrap TWA**: an Android app that loads the site over HTTPS. So the
blocker for a Meta release is not the APK — that has built here — it is an origin. And the origin
cannot be Vercel: a room is a 60 Hz loop holding open WebSockets in memory (`docs/DEPLOY.md`), so
the server needs a container host, and it serves `dist/client` itself via `KC_PUBLIC_DIR`. One
deployment is both the client the TWA loads and the server it plays on.

**`/.well-known/assetlinks.json` returned the app shell.** `serveStatic`'s SPA fallback answered
*every* missing path with `index.html` — measured 200, `text/html`, 1241 bytes — and Android's
Trusted Web Activity verifier fetches that URL and parses it as JSON. Verification failed, so the
app launched with a browser URL bar across the top, which the Horizon Store rejects outright for an
immersive title. **The 200 is what hid it**: any check that asks "does the URL answer" passes, and
the first thing that disagrees is a headset on submission day.

- `KC_ASSETLINKS` is a **comma-separated** list, served merged. `build:quest` and `build:phone`
  each write a single-element array signed with their own key; one origin serving both apps needs
  both statements, and serving one file verifies one app and silently fails the other.
- Anything else under `/.well-known/` 404s. RFC 8615 paths are machine-readable; a missing one has
  to say it is missing.
- The SPA fallback now applies **only to extension-less paths**. It used to hand `GLTFLoader` an
  HTML document for a missing `.glb`, so a path typo surfaced as a parse error inside three.js.

`packageId` and the signing key are permanent, and `horizonOSAppMode: immersive` is a different
product type from 2D — see `docs/STORES.md`.

`KC_ASSETLINKS` takes **either** the JSON array itself **or** a comma-separated list of files. Both
forms are needed: `build:quest`/`build:phone` write a file each next to the keystore that signed
it, those files are gitignored and never enter the image, and a container host has nowhere to put
one. A path cannot start with `[`, so the two do not collide.

### The live deployment

**Live since 2026-12-22 on Render, free plan: `https://kangaroo-chase.onrender.com`** (service
`srv-dcl5d5navr4c73ejtot0`, workspace `tea-dan3am3m8hqs739t1tbg`, Frankfurt, this branch's `Dockerfile`,
health check `/api/health`). Measured with two real sockets: one room, 20.0 snapshots/s each, 125 ms round
trip from this container. **A push does not redeploy it**, whatever `autoDeploy: yes` says (only the first
commit was ever built that way): call the Render connector's `trigger_deploy`, then ask `/api/content` for
something only the new commit has. A deploy drops whoever is playing.

- **It is a trial, not a release host.** The free plan sleeps when idle, so the first visit waits for a boot,
  and it has no disk: profiles, coins and leaderboards are files in `/data` and go at every restart. A release
  needs a paid plan and `KC_DATABASE_URL`, both the owner's to buy.
- `KC_SESSION_SECRET` is set there only. Do not build a Quest package on this host's name: the package id is
  permanent (see "Release identity").

What follows is the Railway deployment before it. **That one is down, and only the account holder can bring it back.** Railway's trial expired on
**2026-09-22 at 00:04 UTC**; the last deployment (`61a7fe1`) went to `REMOVED` at that timestamp
and `https://game-server-production-d3a6.up.railway.app/api/health` answers
`404 {"status":"error","code":404,"message":"Application not found"}`. Any write through the
Railway MCP returns *"Your trial has expired. Please select a plan to continue using Railway."*,
so `connect-service-source` cannot trigger a build and nothing here can restart it. The project,
the service and their ids below still exist — this is a billing state, not a deleted project.

Everything in this section describes how that deployment worked and is still accurate for when it
comes back. **Do not spend a probe on the URL before checking that a plan is active**: a dead
origin and a stale deploy look nothing alike, but a 404 will be read as the latter by anyone who
remembers the "it does not redeploy on push" note below.

Railway project `kangaroo-chase` (workspace `flf046470-prog's Projects`): a `Postgres` service and
`game-server`, built from this branch's `Dockerfile`, at
`https://game-server-production-d3a6.up.railway.app`. It is the client the TWA will load *and* the
server matches run on — one deployment, because `KC_PUBLIC_DIR` serves `dist/client`.

Two things cost a deploy each and will again:

- **Railway injects `PORT`** (it used 8080) and the generated domain targets whatever port you
  asked for. The Dockerfile's `ENV PORT=8787` loses, so the service came up healthy on 8080 while
  the domain routed to 8787 and every request 502'd — **the logs say "listening on :8080" and look
  completely fine**. `PORT` is pinned to 8787 as a service variable now.
- **This repo holds more than one project.** Branches like
  `claude/patagonia-underground-redesign` live here too, and a Railway service whose source has no
  branch pinned builds whichever branch was pushed last — three deploys built a Next.js site from
  another branch, and one of them became the live one. `describe-service` reports
  `source: {repo}` with **no branch field even when a branch is set**, so it cannot confirm the
  pin; check `list-deployments` and read `meta.branch` instead.
- **It does not redeploy on push.** Four consecutive pushes were never built; the live service sat
  on a commit from the previous day while every one of them was green in CI. Nothing reports this
  — the site is up, it just serves old code, so the only way to catch it is to check
  `list-deployments` for the commit hash that is actually running. `connect-service-source` with
  the repo and branch triggers a build and is the way to force one; `redeploy` is not, because it
  re-runs the last deployment's **existing build**. Verify a deploy landed by asking the live
  server for something only the new commit has, never by the deploy reporting success.

Verified against the live deployment, not inferred: `/api/health` 200 JSON; `/api/content` lists
all three levels, 9 modes, 7 animals, 9 gadgets; `/.well-known/assetlinks.json` and a missing
`.glb` 404 as `text/plain` while `/play/<level>` still gets the shell; and a real socket client
joined, was put in a room and received **286 snapshots in 15 s (~19/s against the configured
20 Hz)**, first one 707 ms after connecting.

Nothing on the storefront has a money price, and that is correct, not a regression:
`LAUNCH_STORE` is `[]`, the only shelf is `SEASON_SHELF` (season cosmetics for coins), and
`validateCatalog` refuses any price in cents at boot — the free-game rule enforced rather than
remembered. (At the time of this deployment the shelf did not exist yet; see "The economy paid
out nothing".)

**Every deployment shipped with no art, and nothing said so.** `.gitignore` excluded
`packages/client/public/models/` wholesale, so all 7 animal meshes and 46 prop meshes were absent
from a fresh checkout — which is what CI runs and what the Docker image is built from. Measured
against the live server: `/models/kangaroo.glb`, `/models/fox.glb` and `/models/props/tree-1.glb`
all 404. Nothing breaks, because `loadGeometry` returns null and the renderer falls back to
procedural geometry, so the game *ran* and looked like boxes. A local `docker build` **does**
include the art, because Docker reads `.dockerignore` rather than `.gitignore` — so the machine you
test on disagreed with the machine that ships, which is why it survived this long.

**Two pipelines write to that one directory, and only one of them can be committed.** Ours —
`tools/blender/{build,props}.py` — generate every animal and every prop from `animals.json`
and `assets/meshy/`, both tracked; that is output of tracked sources and ours to redistribute.
(Deterministic in the geometry, **not** byte-for-byte — see "Blender *is* here" below before
reading a rebuild's `git status` as a change to the art.) Theirs — `npm run assets:fetch` from `assets/packs.json` — is **five `source:
manual` packs out of six**: Quaternius and Kenney are click-through downloads, so no build machine
can fetch them and they are not ours to commit. Only the Khronos Fox is a direct URL.

Ours are tracked now; only the names nothing but a pack can produce stay ignored. The six animals
a pack would install collide with ours by filename and cannot be separated in `.gitignore` —
installing those packs overwrites tracked files, and `git status` saying so is the point.

Provenance was checked rather than assumed: the seven animals on disk are exactly
`animals.json`'s list including `human.glb`, which `packs.json` never mentions, and the pack-only
names (`bear.glb`, `deer.glb`, `fox-quaternius.glb`, `anim/`, `audio/`) are absent. The packs have
never been installed here.

**The error that nearly went in:** a first pass reported all six packs as automatic, because the
probe asked `p.get('manual', False)` for a key that does not exist — the field is `source`. Every
pack answered `False` for the same reason, and that is the tell this file already warns about:
identical results from different inputs. It was wrong in CLAUDE.md and in a commit message before
a second look caught it.

`check:smoke` exempts `/models/` 404s **only when the build has no art at all**, which is a
property of the whole build. With art installed a mistyped model URL still fails, and keying the
rule per-file instead would have made those two indistinguishable forever.

**`ClientMessage`'s discriminator is `t`, not `type`, and the join message is `hello`** — with
`protocol` (`PROTOCOL_VERSION`, currently 4), `name`, `animalId`, `cosmetics`, `platform`,
`crossPlay` and `token` all required. A guessed `{type:'join'}` connects, is ignored, and sends
nothing back for as long as you care to wait, which looks exactly like a broken server.

## Crash reporting

There was none, and there was no global error handler either — an unhandled error in the client
went nowhere at all, so the only way to learn the game had broken on a device was to be told.
`telemetry/errors.ts` is Sentry, wired under three constraints that all come from this project:

- **Off the boot path.** The SDK is behind a dynamic `import()` and a named `sentry` chunk.
  Measured: the entry chunk has zero Sentry in it, precache is 12 entries / 959 kB — the same as
  before it was added — and in a real browser with no DSN the chunk is never fetched and
  `sentry.io` is never contacted.
- **Nothing about a person.** `scrubEvent`/`scrubBreadcrumb` are pure and unit tested rather than
  trusted to a vendor default: the user object and request headers are deleted, query strings
  (where the guest token travels) are stripped, room codes become `<room>` so one route stays one
  issue, and **console and `ui.*` breadcrumbs are dropped as whole categories** — a filter would
  be a list of the leaks somebody thought of, and chat, voice state and names all pass through
  code that could one day log them.
- **The DSN is not a secret; the auth token is.** A DSN is a write-only ingest address that every
  web build ships in the clear, so it does not contradict the rule about keys in web builds. The
  token that uploads source maps is a real secret and never goes near the client.

Two back doors were found by measuring rather than by reading, and both would have undone the
first constraint silently:

- **`build-precache.mjs` sweeps `assets/` wholesale**, so it precached the 444 kB Sentry chunk —
  the service worker would have downloaded the crash reporter during install, which is exactly
  what the lazy import exists to prevent. It also precached **6.4 MB of source maps** the moment
  `sourcemap: 'hidden'` was turned on. Both are excluded by name now, which is why `sentry` is a
  named chunk rather than a hashed one.
- The maps are deleted from the image after the build. They exist to be uploaded from the build
  machine; the upload step goes immediately above that deletion in the `Dockerfile`.

`Settings.errorReports` is the opt-out, on by default, and a build with no `VITE_SENTRY_DSN`
sends nothing whatever it says.

**Telling an issue tracker and telling the player are different jobs, and only the first one was
being done.** Sentry installs its handlers when it initialises, so with no DSN — which is every
build until one is configured — *nothing* handled an error after boot. `main().catch` covers a
rejected boot promise and said "Kangaroo Chase failed to start. Check the console for details",
which is advice for somebody at a desk and a dead end for somebody in a headset. So
`installCrashSurface` is installed at import time, before `main()` runs, always, with or without
a DSN.

- **A throw in the render loop is permanent.** three.js's `WebGLAnimation` re-requests the next
  frame *after* the callback returns (`node_modules/three/src/renderers/webgl/WebGLAnimation.js`),
  so one throw ends the loop. The picture freezes and the game says nothing — which reads as the
  game having stopped responding rather than as an error, the same failure mode as the dropped
  gadget events.
- **In an immersive session the DOM is not on screen**, so the overlay ends the XR session first
  (`vrInput.exitVr()`) or the player never sees it.
- **Once.** At 72 Hz a throwing loop is seventy-two identical notices a second.
- The overlay is appended over the page with inline styles, never written into `#app`: replacing
  `#app` destroys the canvas (wrong if the throw came from a UI handler and the game is still
  running), and a boot that fails before `injectStyles()` has no stylesheet for `kc-btn` to use.
  It carries a **Reload button**, because "reload to start again" is an instruction and the
  player it is written for has no address bar, no keyboard and no console.
- `installCrashSurface(announce, target)` takes its `EventTarget`. Not for tidiness: a bare
  `addEventListener` is a browser global and made the whole thing untestable under Node.

Measured in a real browser against the built client: no overlay during play (canvas present),
then a real uncaught error from a timer produces one full-viewport panel — `elementFromPoint` at
the centre returns it, so it is genuinely on top of the canvas rather than merely in the DOM —
and five further throws plus an unhandled rejection leave `#kc-crash` at **one** panel still
showing the first message.

## Events

`AudioSystem.handleEvent` and `GameClient.playHaptics` are both a `switch` ending in
`default: break`, so an event nobody wrote a case for is **silently discarded** — the code looks
complete and the player gets nothing. `packages/client/src/game/event-coverage.test.ts` scans for
event types with no consumer at all. (It cannot see a *partial* regression: dropping a sound while
the haptic case survives still passes.)

Five were being dropped at once and together they were the whole gadget layer: `gadgetUse`,
`gadgetHit`, `gadgetExpire`, `status` and `roundState`. Firing a freeze gun, being hit by one, and
being **frozen in place for three seconds** all produced no sound and no pulse — which reads as
the game having stopped responding, not as a mechanic. `roundState` also carries Conversion Duel's
bell (`data: 'bout'`), so the fistfight that mode is built on started in silence.

The HUD's `FROZEN 2.4s` pill is polled from `PlayerState.gadgets`, not driven by the `status`
event — so a visible indicator existing is not evidence that the event has a consumer.

**The HUD is not a channel a headset can see, and the coverage guard did not know that.**
`event-coverage.test.ts` asked "does anything mention this type" — and the HUD's own toast
counts as a mention, so `roleChange` passed the guard while reaching **only** the HUD: no case in
`AudioSystem.handleEvent`, none in `playHaptics`. Measured with six bots over 90 s on
`jungle-world`: 6 silent role assignments at every round start in every mode, and in Conversion
Duel **24 of 24 silent**, including being beaten in a fight and converted to the other species —
the mode's entire premise. The guard now has a second check: every event the HUD's own switch
announces must also have a sound or a haptic case, found by walking each switch's braces rather
than grepping for the type name (grepping the call site `this.playHaptics(event, isLocal)` for
`playHaptics(` reports zero cases and looks exactly like an empty switch).

**`setFirstPerson` (the local-avatar-in-VR flag) was `group.visible = false`.** The comment said
"hide the head so it never blocks the view"; the code hid the whole group, which is also where
the tracked hands and the role ring live. No VR-specific hand model exists elsewhere — `VRInput`
adds three.js's controller/grip/hand objects to the rig as empty groups — so a headset player saw
no hands at all in a game whose locomotion is climbing with your arms, and lost the one role
indicator a headset can see (the HUD is DOM) along with them. It now hides `body` only; the hands
and the ring are not a guess about an untracked limb the way legs are, so there was never a reason
to hide them.

`roleChange` now gets a role-shaped cue in both channels — a low hard tone/pulse for becoming the
threat, bright and quick for becoming the prey, a thud for a Conversion Duel loss — local player
only, since six roles assigned at once would otherwise replace silence with a chord.

## Measurement hazards

These silently invalidated real measurements in this repo. Check them before believing a number.

- **The level ids are `jungle-world`, `glacier-world`, `outback-station`.** `buildLevel(id)` falls
  back to the default level for anything it does not know, rather than throwing — right for the
  runtime (a client asked for a map it lacks should not crash), fatal for a probe. Guessing
  `jungle-lobby` / `glacier-ridge` measured the *same* map three times and produced identical
  numbers across supposedly different worlds. Identical results from different inputs is the tell.
- **Each landed projectile emits two `gadgetHit` events** — one from `applyPayload` carrying the
  damage dealt, one from `detonate` with magnitude 1 meaning "direct hit". Counting events as hits
  reports a 100 % hit rate; the real figure is about half.
- **Surface friction used to act only when the stick was released**, so a friction change could not
  move a bot A/B. Since "The ground held nobody to a speed" it also brakes the speed a held stick is
  not asking for, so it does move bots now — but only through turns and excess speed. A bot running
  straight at the cap still never feels it: count what the change touches before reading a tie.
- Roles are assigned when the round starts, not in `addPlayer`. Read `player.role` before the
  countdown ends and everyone is `idle`.
- A mode's countdown freezes players, and a round reset restores the state you were watching. Both
  will hide an effect inside a long run.

## Water

Asked to make the maps "more realistic" (`Haritaları daha iyi gerçekçi geliştirebilir misin`), the
terrain itself was **not** the defect: `glacier-world`'s ice shelf and `outback-station`'s Gum Flat
are deliberately flat — see Map density below — and `LevelBuilder` has no heightmap/terrain
primitive to add texture to anyway, only box/cylinder/sphere/ramp. What was actually wrong,
measured rather than assumed: every water surface (jungle's river and cave pool, its canyon plunge
pool, outback's creek) was **completely static**. `textures.ts`'s water recipe is nearly smooth
(`roughness: [0.14, 0.04]`) specifically so it reads as wet, glossy and specular — and a specular
surface with a frozen ripple normal map reads as varnished glass, not moving water, because the
one thing that would show motion is exactly the thing that never moved.

`applyTriplanar` (`surfaces.ts`) now gives every triplanar material a `uFlowOffset` vec2 uniform,
added to all three triplanar sample coordinates (`triSample`, and the whiteout normal-map block) —
kept generic rather than gated behind a boolean, because the cost is one vector add before a
texture fetch that already happens, and a second compiled shader variant to omit it would double
the program count for nothing measurable. `LevelRenderer.material()` records every material built
for `'water'` in `waterMaterials`; `animate(time)` — the same per-frame hook that already breathes
the portal veils and spins checkpoint rings — is the **only** place that ever writes to it, at
`(time*0.035, time*0.05)`, different rates per axis so it reads as a current rather than a
repeating texture sliding diagonally. Every other triplanar material's offset stays at its default
zero.

`onBeforeCompile` — where `flowOffset` actually attaches to `material.userData` — only fires once
a real renderer compiles the material, which vitest's headless run never does (`surfaces.test.ts`
already documents this). `LevelRenderer.water.test.ts` stands in for that compile step by
attaching a stub uniform object by hand, then checks that `animate` moves every water material's
offset and nothing else's — mutation-tested by deleting the update loop (test failed: offset stuck
at zero) and by making `material()` push every material into `waterMaterials` instead of only
water (test failed: a rock material got moved too). The visible effect was checked the way
`surfaces.test.ts` says a shader compile has to be — in a browser: a standalone probe page loaded
the real `createSurfaceMaterial('water', …)` through Vite, not the full game, rendered it at
`t=0` and `t=6`, and diffed the two frames — 205,297 of 360,000 pixels moved (measured, not
inferred from the shader text compiling). No geometry, instance count, or texture changed, so the
frame budget is unaffected by construction; nothing here needed re-measuring against the Quest
draw-call table.

## Lighting

Asked next to make lighting "daha gerçekçi" (more realistic) too. Two plausible leads turned out
to be false alarms, found by measuring rather than by stopping at the first plausible story:

- **Shadows looked absent in a lobby screenshot** (floating boulders over water with no shadow
  under them). Not a bug: an isolated probe (a lone box on `jungle-world`'s dirt) cast a clean,
  correctly-offset shadow, and every `InstancedMesh` collider carries `castShadow`/`receiveShadow`
  from `profile.shadows` correctly. Those particular boulders are simply far outside the shadow
  camera's ±70 m frustum, which is centred on the player, not on decorative background geometry —
  expected behaviour for a single-cascade shadow map, not a defect.
- **`sky.ts`'s `sunStrength` parameter is genuinely dead** — documented ("dropped in enclosed
  places so a cave does not reflect an outdoor sun"), plumbed as a uniform, and never once passed a
  value by any caller, so every level's cave/crevasse zone reflects the same full-strength outdoor
  sun as the open air outside it, just dimmed uniformly by `envIntensity` along with everything
  else. Real, but **measured and left alone**: an A/B render of the glacier crevasse's ice columns
  at `sunStrength` 1 vs 0 changed 24,813 of 360,000 pixels by a maximum channel delta of 10 — not a
  visible difference in an ordinary view, because the reflected sun lobe is a narrow cone that this
  camera angle rarely catches. Rebuilding a second PMREM environment per level to fix an effect
  nobody can see was not worth the added state; noted here so nobody re-derives the same dead end.

**What actually was wrong: the sun sat at 55.7° elevation** (`atan(80 / hypot(48, 26))`), close
enough to straight overhead that every cast shadow was short enough to hide behind the caster's own
silhouette from an ordinary play-height camera. Confirmed by isolating the variable: a lone sphere
held clear of `glacier-world`'s ice floor (no geometry intersection to confuse the result) cast a
shadow occupying 74,903 shadow-coloured pixels of an 800×450 frame; lowering the light to 34.6°
elevation (same probe, same camera, same frame) raised that to 98,450 — an unmistakable elongated
patch instead of a sliver mostly hidden behind the object. Every object on every map now visibly
sits on the ground it stands on rather than looking pasted onto it — boulders on `glacier-world`'s
ice shelf, trees on `jungle-world` and `outback-station`, all from one shared light.

`Renderer.ts`'s sun position was two hand-written literals agreeing by coincidence — `(48, 80, 26)`
in the constructor, `x + 48, 80, z + 26` in `updateShadowFocus` — the same defect shape as
`VR_BINDINGS`' two lists that had already drifted once in this project. Replaced with one `SUN_OFFSET`
constant and a pure, exported `sunPositionFor(targetX, targetZ)` that both call, so the two paths
cannot disagree again; `sun.test.ts` checks the angle and the offset-consistency property without a
GL context, the same split `darkness.test.ts` already uses for the half of the renderer that has a
right answer. Azimuth was kept close to the original (27.3° vs 28.5°) deliberately — the change is
depth, not direction, so it does not relight any level from a new compass bearing. Pure light-angle
change: no geometry, instance count or texture moved, so, as with the water fix, the Quest draw-call
table did not need re-measuring — confirmed anyway at `high` tier with post-processing on, no bloom
or exposure regression.

## Locomotion feel

Asked to make the kangaroo's movement itself more realistic — jumps, landings, acceleration,
turning, tail balance, animation blending, foot sliding, a landing camera reaction, surface-
appropriate audio. Read `locomotion.ts`, `Avatar.ts` and the camera/audio wiring in `GameClient.ts`
before touching anything, per the standing instruction not to rewrite a working system. Most of
this was already real and already tuned, not a pile of stubs:

- Charge-jump, long-jump, wall-bounce, coyote time and jump buffering all exist and interact
  correctly (`applyGroundAndAir`, `doJump`, `doWallJump`).
- `frictionOfGround` already reads each collider's own `friction` (ice 0.35, snow 1.05, sand
  1.15…) rather than a hard-coded constant — this was previously broken and fixed in an earlier
  pass; still correct now.
- Tail balance is a live, meaningfully-tuned stat (`tailBalance: 0.75` in the default config,
  ±0.01–0.03 per animal inside the fairness band), not a neglected default: it already cuts stagger
  duration by up to 60% on a hard landing, and `Avatar.ts` already swings the tail as a physical
  counterweight with a travelling wave down the chain, plus asymmetric squash-on-land/stretch-in-
  air. Left alone rather than "improved" — nudging a fairness-banded stat without a measured
  complaint would be tuning by feel on a number the ±3% animal-parity tests exist specifically to
  pin down.
- Remote-player turning already interpolates through the short way around the circle
  (`lerpAngle` in `packages/net/src/interpolation.ts`), so the classic "spins the long way past
  180°" bug was already handled — checked because it is the single most common cause of a
  turning complaint, and worth ruling out before inventing a different one.
- Gait blending (`locomotionBlend`) and stride rate (`strideRate`) already exist specifically to
  stop the walk/run seam from skating; the actual foot-plant stride length is baked into the
  `kangaroo.glb` animation clips exported by the Blender pipeline (`tools/blender/build.py`), not
  generated in this repository, so recalibrating it is a Blender-side change this pass did not
  attempt rather than a code fix that was skipped.

Two real gaps, both found by reading every material/event branch rather than by guessing, and both
fixed:

- **`materialPitch` (`AudioSystem.ts`) had no cases for `redEarth`/`redRock`.** Those two materials
  exist specifically so `outback-station` is not "a pale yellow beach between concrete-grey walls"
  reusing `sand` and `rock` — see the `SurfaceMaterial` doc comment. The landing/hop sound ignored
  that split and fell through to the neutral default, so every hop and every landing anywhere on
  the entire Outback map sounded exactly like landing on jungle dirt, the one thing the renderer
  side was built to avoid, reintroduced one layer up. Now exported and given its own values
  (`redRock: 30`, near `rock`'s 40 but softer; `redEarth: -10`, firmer than `sand`'s -15) — tested
  in `AudioSystem.test.ts` and mutation-tested by deleting the two cases (test failed both ways:
  Outback no longer distinct from dirt, and no longer in the expected hard/soft family).
- **Nothing reacted to a hard landing but the haptic pulse.** `playHaptics` already reserves its
  heavy pulse for `magnitude > 12`; the camera did nothing at all. Added `landingKickFor` (pure,
  exported from `GameClient.ts` next to `sunPositionFor`/`darknessValues` for the same reason —
  testable without standing up a renderer) and a small decaying `landingKick` state applied as a
  camera-height dip, **PC/Mobile only**. VR gets the same information through the haptic pulse
  that already exists rather than a forced camera displacement: the brief's own comfort rule
  ("never sacrifice comfort for drama") and this codebase's existing pattern (the comfort vignette
  reacts to speed/turning/airborne state, never moves the camera itself) both point the same way,
  so the dip is gated on `this.input.kind !== 'vr'` by living entirely in the branch that already
  excludes VR. Floored at 5 m/s of impact so it stays silent on an ordinary hop — this game's whole
  locomotion is hopping, so without a floor every landing would nudge the camera and "landing
  reaction" would really mean "constant low-grade wobble". Capped at 0.16 m of dip, deliberately
  small: `LANDING_DIP_HEIGHT`'s own comment says why — a dramatic version of this is camera shake,
  and shake is the one landing cue VR can never get, so it was never a candidate to begin with.

## Map density — the number that decides whether it feels like a game

Median distance to the *nearest* other player, six players, sampled once a second from t=10 s, and
the share of the round spent within 15 m of anybody. `playRadius` is the only lever: the bot turns
back toward the centre past `playRadius * 0.75`, and nothing else reads the field.

| map | shipped | now |
| --- | --- | --- |
| `jungle-world` | 18.2 m / 44 % | 13.7 m / 50 % |
| `glacier-world` | 32.1 m / 20 % | 14.0 m / 54 % |
| `outback-station` | 43.2 m / 14 % | 15.9 m / 50 % |

`playRadius: 150` put the leash at 112 m and six players on a 700 m circle; on Outback that was
48 % of the round spent on the empty apron. Nobody falls off at the tighter values — measured 0
kill-plane crossings throughout.

**Smaller is not automatically safer.** Cutting the leash alone collapses a map into its largest
zone (glacier at 45 read `shelf 100 %, crevasse 0 %, seracs 0 %`), which improves every density
figure by deleting the map. `levels.test.ts` asserts the leash reaches more than one zone, and the
ambience test caps it from the other side.

**Players are as close together as the space they are standing in is small.** Median distance to
the nearest other player, by the zone they are in: outback cave (r 14) **3.2 m**, jungle cave
(r 34) 6.0 m, outback gorge (r 34) 9.3 m, jungle canyon (r 42) 16.0 m, and every map's open
primary zone 15–46 m. A map's overall density is therefore set by **how much of the round is spent
in its biggest open area** — jungle 13 %, outback 43 %, glacier 59 % before the rescale.

That is why `glacier-world` was rebuilt at 0.6 of its horizontal size (version 1 → 2). Its rink was
124 m across — the whole of Gorilla Tag's forest several times over — and 59 % of the round was
spent on it. Scaling positions and floor extents while keeping every object's own size packs the
same sixteen towers and fourteen boulders into 0.36 of the ground: 22.3 m / 31 % → 14.0 m / 54 %,
with the zone mix intact (shelf 61 %, seracs 25 %, crevasse 9 %) and 0 % of the round outside a
zone. Shrinking a map is the lever; cutting its leash is not.

Two things bite when a map is tightened, both caught by tests rather than by looking: a scattered
object lands on a spawn (a serac tower, and before it an Outback boulder), and a literal in a test
stops matching the geometry it was copied from (`half.x > 20` for the crevasse floor,
`playRadius >= 75`). Identify things by rank or role, never by a measurement of the current map.

**Outback's station has been measured and left alone — do not "fix" it again.** It is the loneliest
place in the game (median 42.2 m to the nearest other player) and takes only 9 % of the round, and
the geometry explains why: players in it sit at a median 65.1 m from the origin against a 67.5 m
leash, reaching a median depth of 0.61 into a zone whose water tank is at x = 92. They graze its
near half and turn back. Moving it inward is the obvious fix and it is wrong — measured at three
settings, every one made the **map** worse while improving the station: centre 76 → 56 takes the
station from 9 %/42.2 m to 18 %/24.0 m and the map from 15.1 m/50 % to 20.0 m/41 %. Outback is
already at target, and on a map whose whole subject is being seen, a far corner where you are alone
is a destination rather than a defect.

A zone outside the leash is dead content. Outback's cave sat on the west wall with its nearest edge
74.7 m out — past any leash worth having, since the smallest radius that reaches it is 100 and 100
measures a third worse on density. Moving it to the gorge's east face took it from `cave 0 %` to
`cave 10 %`, and the time came out of the gorge (39 % → 24 %), which is the second place to be that
the gorge wanted.

**Measure zone occupancy with `zoneAt`, never with your own loop.** It is 3D and it picks the
*smallest* zone containing the point; a first-match-in-declaration-order loop reports something
else entirely, and once a primary zone is widened it reports nonsense. That bug made the cave look
unvisited at 0 % when it was at 10 %, and it made every zone look swallowed by `flat`.

Ambience is not a background detail: outside every zone `updateZone` calls `setAmbience(null)` and
the bed **stops**. Every map's primary zone used to end at 60–66 m while the leash puts players at
67.5 m, leaving a silent ring exactly where they spend their time — 29 % of an Outback round, 20 %
of a glacier one. Primary zones are 72 m now and `levels.test.ts` samples the whole disc, at three
heights, for holes.

## Gadgets were invisible

Every gadget in the game — a freeze-gun bolt, the hunter's rifle round, a thrown smoke bomb, a
placed snare — fired, flew, hit and, in the trap's case, sat on the ground for up to 90 seconds,
completely unseen. `Snapshot.entities` (`@kc/core`) has always carried this: id, kind
(`projectile`/`placed`/`cloud`), position, radius, sent **whole every tick** rather than
delta-encoded, and its own doc comment already says why — "a missed trap is a player standing on
something they cannot see". `AudioSystem.gadgetFire`'s own comment already claims a gadget is
"picked from the gadget's `visual` rather than its id, which is the same hint **the renderer**
chooses a mesh from." No renderer anywhere used `.visual` for a mesh. Both comments described an
architecture that was half built.

The actual break was one line before it ever reached `GameClient`: `decodeSnapshot` produces
`entities` correctly (encode/decode round-trips were already covered in `packages/net/src/net.test.ts`),
but `NetClient.handleBinary` forwarded only `decoded.tick` and `decoded.players` to
`onSnapshot` — `entities` was decoded and dropped on the floor. Grepping the entire client for the
word "entities", case-insensitive, returned **zero matches**. Firing a gadget already produced a
sound (`gadgetUse` → `AudioSystem.gadgetFire`) and being hit by one already produced a sound and a
haptic pulse (`gadgetHit`) — those are ordinary `SimEvent`s and were already covered by the Events
section's guard — but nothing between those two moments ever moved through the air, sat on the
ground, or hung as a cloud, because the entity itself never reached the renderer. Exactly the same
failure shape as the five dropped events above, just invisible to `event-coverage.test.ts`: entities
are not `SimEvent`s, so that guard has nothing to scan for them.

`GadgetEntities.ts` (`GadgetEntityView`) is a fixed 64-slot pool of unlit spheres — capped to match
`MAX_ENTITIES` in `snapshot-codec.ts`, so the pool is never itself the reason something goes
unrendered — scaled per instance and flattened into a disc for a trap lying flush with the ground.
Styled from `kind` and the gadget's own `visual` tag, the exact pairing `AudioSystem.gadgetFire`'s
comment already promised, so a gadget added to the catalog is visible the moment it is audible with
no second table to keep in step. `NetClient`'s `onSnapshot` now forwards `entities`; `GameClient`
draws them the same online/solo split `updateAvatars` already uses for players — the decoded
snapshot list online, `this.sim.snapshot().entities` directly in solo practice, since there is no
socket to round-trip through. Steady-state cost when nothing is in flight is zero draw calls: an
invisible `THREE.Mesh` issues none.

Caught by grepping for a bug rather than by a failing test, because nothing was failing —
`gadgets.test.ts`'s 40 tests all pass today and were passing before this fix, since every one of
them checks the *simulation's* entity list, never whether a client ever saw it. Verified in a real
browser rather than trusted from the type-checker: practice mode, fire the default freeze gun
(`KeyF`), screenshot every ~150–300 ms — a small cyan sphere appears at the muzzle the frame after
firing and is gone within about a second, matching the freeze gun's own 1.6 s projectile lifetime.
Removing `NetClient`'s forwarded `entities` argument is itself a compile error (`onSnapshot`'s
third parameter is required, not optional) — a rare case where TypeScript is the regression test
for a wiring bug, checked by actually deleting the argument and watching `tsc` reject it before
restoring. The pool's own book-keeping (hide leftovers when the list shrinks, never scale a shared
geometry to zero) is unit- and mutation-tested in `GadgetEntities.test.ts` without a GL context, the
same split `LevelRenderer.water.test.ts` already uses for the half of a shader-driven feature that
has a right answer before a renderer ever compiles it.

## Two VR comfort settings had no slider, and one of them was inverted

`ComfortSettings.smoothTurnSpeed` and `.sensitivity` were declared, defaulted, merged from storage
and (for `sensitivity`) clamped — every ceremony a working setting performs — and read in
`VRInput.ts`. The Settings coverage guard (see the Settings section above) passed on both, because
it only asks "is this read by something other than `settings/index.ts`", and both were. Neither had
a slider anywhere in `Shell.ts`'s Comfort (VR) section, so no player could ever change either one —
a variant of "advertised and read by nothing" this codebase's guards do not catch, because the
control was never advertised in the first place. `smoothTurnSpeed` sat permanently at its default
120°/s; anyone who turned off snap turn to use smooth turning got exactly one speed, forever, with
no way to tune the very comfort trade-off the whole section exists for.

`sensitivity` was worse than unreachable: its only read was `intentHand.grip > settings.comfort
.sensitivity * 0.4`, so turning the number *up* raised the grab threshold and made a grab *harder*
to trigger — backwards from what "sensitivity" means to anyone who might have read the field name,
and unfalsifiable by playing, since there was no slider to try it with. Renamed to
`grabSensitivity` and rewired through a new pure `grabThresholdFor(sensitivity)` in `comfort.ts`
(`GRAB_THRESHOLD_BASE / s`, clamped to `[0.12, 0.6]` so grip's own 0..1 range can never make a low
setting disable grabbing outright, and so the untouched default still reproduces the original 0.4
threshold exactly — no behaviour change for the 100 % of sessions that never had a way to touch
this). Mutation-tested by flipping the division back to a multiplication: the new
`comfort.test.ts` cases caught it (`expected 0.6 to be less than 0.2`). Also gave
`mergeSettings` a clamp for `smoothTurnSpeed` (60–240), which had none — every other numeric
comfort field is clamped against a corrupt or hand-edited store, and this one wasn't: a stored NaN
or negative value reaches `THREE.MathUtils.degToRad` in `updateTurn` and poisons `turnOffset`
permanently, freezing the camera's yaw for the rest of the session. Both fields now have sliders in
the Comfort (VR) section — verified rendering in a real browser, values and labels intact.

**Superseded in part:** that threshold reached no hand, only the magnet grab. It is `0.55 ** s` and
moves the hand's own grip now — see "A VR grab, from the trigger to the river".

## A respawn used to teleport the body without telling the hands

Grabbing is real, collision-based physics (`updateHandGrips`/`updateClimb` both call
`world.closestSurface`, gated by `isGrabbable` — a hand also holds the floor under its own feet,
see "A VR grab, from the trigger to the river"), not a velocity trick — there is no separate
movable-object system in this game beyond gadgets (`PhysicsWorld` says so outright: *"Dynamic
entities (players) are handled separately"*), and there is no distinct ledge-grab mechanic despite
`LevelDef.grips`/`GripKind` (`branch`/`ledge`/`vine`/`rock`/`root`) being authored into every map:
`grips` is written by every level builder and read only by a test's level-stats count. Branch,
ledge, vine and rock climb identically, keyed purely on `SurfaceFlags.Climbable` — the promised
highlighting and per-grip feel do not exist. Left alone rather than built out: inventing that
system was not asked for, and this pass exists to find what is broken, not to add scope.

Two things were broken, found while writing the first test `applyPalmPush` ever had (the "shove a
wall with an open hand" mechanic `VRInput`'s own control hints advertise — a real, live-effect
function with zero coverage, unlike the level-grip data above which is genuinely inert):

- **`MovementConfig.wallPush`** was declared, defaulted (6.5) and exposed as a live "Wall shove"
  slider in the solo-practice tuning panel (`tuning.ts` → `TuningStore.ts`) — read by nothing. The
  doc comment claimed it covered "shoving off a wall with a hand (VR) or wall-jumping
  (PC/Mobile)", but both of those already had their own fields (`handPushForce` for
  `applyPalmPush`, `wallJumpForce`/`wallJumpHorizontal` for `doWallJump`) fully wired and correct.
  `wallPush` was leftover from before those existed — a slider a tester could drag with no effect
  whatever, the tuning-panel equivalent of the settings the Settings section already documents,
  except the tuning module has no coverage guard for it. Deleted rather than wired up, since the
  behaviour it claimed already exists correctly under two better-named fields.
  `HandState.anchorMaterial` was the same shape at a smaller scale — set once per grab, read by
  nothing, since the `grab` event already carries `material` for anyone who needs it (`AudioSystem`
  reads it from there). Deleted too.

- **The real one, caught by the new test rather than guessed at**: `HandState.world`/`prevWorld`
  default to the world origin and were left untouched by `respawnPlayer`. The tick a hand's pose is
  first computed — at spawn, and again the tick right after *every* respawn, which "is normal" and
  constant per this file's own Measurement hazards section — read as `(new position − stale
  position) / dt` across the teleport. Measured with the actual respawn path (`respawnPlayer` to a
  point 40+ m away): **3,047–3,267 m/s** of pure phantom hand velocity, from a player who pressed
  nothing. That trivially clears `resolvePunches`' 3.4 m/s punch-speed threshold (it exceeded it by
  three orders of magnitude) and `applyPalmPush`'s launch trigger — a full-power phantom punch on
  anyone standing near the new spawn point, or a random launch off any geometry within palm range
  of it, on every respawn, attributable to nothing the player did. `applyHandCorrection` already
  had an "anti-teleport" clamp (then `maxHandCorrection`, now `maxHandSpeed` — see "A hand that
  jumps is not a pull") for exactly this class of problem on the anchored-hand path; the palm-push and punch paths had no equivalent.

  `HandState.posed` (false by default) is the fix: `updateHandPoses` snaps `prevWorld` to the
  freshly computed `world` on the tick `posed` is false, so that tick's velocity reads as exactly
  zero instead of a teleport delta, then sets it true. `respawnPlayer` resets it to false on both
  hands, so the guard re-arms on every single respawn, not only the player's first spawn — one
  flag, one snap site, both call sites. Mutation-tested each half independently: removing the
  `updateHandPoses` snap reproduced the 3,000+ m/s spike on both the first-ever tick and the
  post-respawn tick; removing only the `respawnPlayer` reset reproduced it on respawn alone while
  leaving the first-spawn case correctly fixed — confirming the flag actually gates what it claims
  to on each path independently, not just in combination.

## Mobile had no crouch, and "Look sensitivity" only worked with a gamepad

Audited the mobile platform specifically, since VR and PC had both had a full pass this session
and mobile had not. Grab/climb, hand semantics, gamepad-style one-button-one-action mapping and the
thumb cluster's own layout were all already correct — no double-bound touch button, no PunchLeft-
shaped gap. Three real problems, all in the same family as the settings/controls bugs already
catalogued above: something declared and even reachable in one narrow path, silently missing or
inert everywhere else it was supposed to work.

- **Mobile had no way to crouch at all.** `MobileButtonState` had no `crouch` field, `sample()`
  never produced `Buttons.Crouch`, and no button existed in the touch cluster or the tutorial. PC
  has a key and a gamepad button for it; VR gets it for free from ducking your head below 1.15 m;
  mobile had nothing. Not cosmetic — `locomotion.ts` ties crouch to a real 0.55× speed cap, a
  smaller capsule, sprint being disabled, and a 1.08× jump boost — so stealth and crouch-jumping
  were PC/VR-only in a cross-play game. The "every button produced and read" guard
  (`intent.test.ts`) didn't catch it because it only asks whether *some* platform produces a
  button, not whether every platform does — exactly the blind spot its own text-scan approach has
  everywhere else. Added a `CROUCH` button to the touch cluster; it slotted into the existing 2- and
  3-column grid layouts with zero CSS changes (verified — screenshotted in a real mobile-emulated
  browser, sitting cleanly below GRAB).
- **`controls.lookSensitivity` and `.invertY` only worked through an optional input path on each
  platform.** PC's gamepad-look (`readGamepad`) and VR both read them correctly. PC's *mouse*-look
  — `onMouseMove`, both the pointer-locked branch and the no-pointer-lock drag fallback, i.e. the
  way essentially every PC player actually looks around — hardcoded `sensitivity = 0.0022` and
  never touched either setting. Mobile's swipe-look hardcoded `0.0055 * 1`, where the bare `* 1` is
  the shape of a `(settings.controls.invertY ? -1 : 1)` ternary with the branch itself deleted. So
  the two sliders shown to every platform in one unconditional Controls section did nothing unless
  you happened to be a PC player with a gamepad plugged in. Both `MobileInput` and `PCInput` now
  cache `lookSensitivity`/`invertY` from `sample()`'s `settings` each tick — the same reason
  `VRInput` already caches `hapticScale`/`armsOnly` — for their pointer-event handlers to read,
  which only ever see the raw DOM event and never `settings` directly. Mutation-tested on both
  platforms independently (reverting either the sensitivity multiplier or the invert branch
  reproduces the dead-slider behaviour and fails the new tests).
- **A stale tutorial hint.** "Next gadget: Tap the gadget name" described a gesture nothing ever
  wired up — the real, working control is the separate NEXT button. Reworded to name the actual
  button, the same way every sibling hint does (`'Grab button'`, `'Shop button'`), rather than
  inventing the tap gesture the hint had always promised. Also added a "Punch" row, present on PC
  and VR's hint lists but silently missing from mobile's despite the button being fully wired.

`Settings.controls.joystickSize` was checked too and is **not** part of this bug: its own math
(`stickRadius = joystickSize * 0.5`) genuinely drives the deadzone and normalisation `MobileInput`
uses for `moveX`/`moveZ`. What it does *not* drive is the drawn ring's own diameter — `.kc-stick`
in `styles.ts` is a fixed 110px CSS rule, so the visual joystick and the functional one only agree
at the setting's default. Measured, real, and left alone this pass: fixing it needs the HUD to
observe a live settings change mid-match, which the joystick radius clamp itself never needed,
and the payoff is cosmetic rather than a control that does nothing — noted here so it is not
mistaken for the same class of bug as the other three.

## Projectiles were drawn in a different time frame from the players they hit

Auditing the netcode after the entity-rendering fix above. Prediction and reconciliation are
sound: `PredictionBuffer` records every intent, rewinds the local player to the authoritative
snapshot, replays the unacknowledged ones through the *same* `Simulation` the server ran, and the
`smoothingOffset` it computes is genuinely consumed — by the local avatar's snapshot and by the
camera, not merely calculated. `lerpSnapshot` interpolates position, velocity, yaw (wraparound-safe
via `lerpAngle`), pitch, head height and both hand positions, with extrapolation capped so a
guessed position never becomes a ghost tag. None of that needed touching.

What was wrong sat one line away from the gadget-visibility fix. `InterpolationBuffer` renders
remote players **`delayMs` (100 ms) in the past** on purpose, so there are always two snapshots to
interpolate between. Gadget entities skipped it entirely — `handleSnapshot` did
`this.remoteEntities = entities` straight from the newest snapshot, and `updateGadgetEntities` drew
that list. So the two halves of the same world were rendered at two different instants. Measured
against the real catalog speeds:

| gadget | speed | drawn ahead of the world |
| --- | --- | --- |
| hunter rifle round | 60 m/s | **6.00 m** |
| freeze-gun bolt | 26 m/s | 2.60 m |
| hunter net | 20 m/s | 2.00 m |
| thrown smoke bomb | 12 m/s | 1.20 m |

A player capsule is 0.35 m in radius, so the rifle round was drawn something like seventeen
player-widths past its victim: it visibly passed through and well beyond them before they reacted,
and the reaction was not late — the *round* was early. The second symptom was plain stutter, since
nothing interpolated it at all: at 20 Hz snapshots against a 72 Hz headset each entity held still
for ~3.6 frames and then jumped up to 3 m in one.

Entities ride the same buffer now (`push(tick, players, entities)`, `sampleEntities()`), resolved
through one shared private `pair(now)` helper that both samplers call, so the player list and the
entity list cannot be resolved against different instants again — the same "one source, two
callers" shape as `SUN_OFFSET`/`sunPositionFor` and `grabThresholdFor`. `EntitySnapshot` carries no
velocity, so there is nothing to dead-reckon from and nothing that wants it: the delay buffer
exists precisely so extrapolation is unnecessary. Two edges that are easy to get wrong and are
pinned by tests: an entity in only the **newer** snapshot has just spawned and is drawn at its
spawn point rather than lerped from a position it never occupied (lerping from a default would
throw it halfway across the map on its first frame), and one in only the **older** has expired and
is dropped rather than left frozen in the air for a frame — a projectile that stops dead reads
worse than one that is simply gone. `radius` is interpolated along with position, because a smoke
cloud grows and stepping its size is as visible as stepping its position.

`GameClient.remoteEntities` is gone rather than left holding a stale copy nothing reads — the same
call this file's physics section makes about `wallPush` and `anchorMaterial`.

**Verifying this in a browser cost four failed probes, and the lesson is worth more than the
fix.** Counting the entity's own draw calls (`SphereGeometry(1, 12, 8)` = **504 indices**,
confirmed against three.js rather than derived on paper) read **zero** while firing. Every
tempting conclusion from that was wrong:

- The first probe fired during the countdown, which freezes players — this file's own Measurement
  hazards section says so, and it still caught me.
- The second fired in **practice mode**, where the HUD gadget bar is *empty*: measured
  `slots: []`. So `KeyF` had nothing to fire, and 0 was the honest answer to a question about
  nothing. **This also corrects the Gadgets-were-invisible section above**, which claims that fix
  was verified by firing the default freeze gun in practice mode — practice mode on
  `jungle-world` grants no gadget, so whatever that probe showed, it was not a freeze-gun bolt.
- An A/B against the previous commit's build settled the only question that actually mattered:
  the pre-change build reads **0 too**, so the zero is not a regression this change introduced.

What finally answered it was dropping the browser entirely and speaking the real protocol over a
raw socket (`{t:'hello', protocol: PROTOCOL_VERSION, …}`, `encodeIntent` with `Buttons.UseGadget`,
`decodeSnapshot` on the way back). Two clients, round running: the server granted
`freeze_gun`/`smoke_bomb`/`steel_vest` with 3/3/1 charges, the charge count dropped 4 → 3 on
firing, and the decoded snapshots carried **max 1 entity** while the bolt was alive. Server
produces it, the wire carries it, the client's decoder surfaces it — end to end, with numbers, and
no frustum, no keypress delivery and no 1.6 s projectile lifetime in the way. **When a browser
probe reports zero, prove the thing you are counting exists before believing the count.**

## The wire carried a hand velocity nothing read

Audited the trust boundary next, because "never trust the client" is one of this file's hard
rules and `check:hostile` says in its own header that it does **not** test it: its pass condition
is that a bystander keeps receiving snapshots, not that the attacker is rejected. So the question
"can a modified client gain an advantage" had never been asked.

`sanitizeIntent` turned out to be thorough — axes clamped, angles wrapped, pitch and head height
bounded, buttons masked to `BUTTON_MASK`, voice clamped, hand positions clamped into a human
reach envelope. And the security property `VRInput`'s comment claimed is real: hand speed is
derived in `locomotion.ts` from consecutive world positions, so `combat.ts` resolves a punch from
the server's own arithmetic. `simulation.test.ts` had been demonstrating this the whole time
without saying so — its punch test sets `vel` to zeros and drives the hit by moving `hand.pos`
between ticks.

Which is exactly the problem. **`HandIntent.vel` was produced by `VRInput`, copied by
`copyIntent`, clamped by `sanitizeIntent`, quantised onto the wire and dequantised off it — and
read by no gameplay code on either side.** Grepping every package for `.vel` outside tests
returns only those five: producer, copier, clamp, encoder, decoder. Nothing consumes it. The
comment justifying it said "sent for client-side prediction only", and that is not true either:
the client's prediction replays the same `Simulation`, which derives velocity the same way.

Measured with the real codec:

| frame | before | after |
| --- | --- | --- |
| PC/Mobile (no hands) | 16 B | 16 B |
| VR, one hand tracked | 29 B | 23 B |
| VR, both hands | 42 B | **30 B** |
| marginal cost of one tracked hand | 13 B | 7 B |

So 6 B per hand — **46 % of a tracked hand's payload**, and 864 B/s (29 %) of a VR player's
entire upstream at 72 Hz, 13.5 KB/s inbound for a full 16-player VR room — decoded, clamped and
thrown away. It was also a loaded gun: a client-controlled number sitting in the same struct as
`pos`, *sanitised* so it reads as vetted, next to a combat resolver that punches on "hand
velocity". `sanitizeIntent` clamped it to 20 m/s against `DEFAULT_COMBAT.punchSpeed` of 3.4, so
anything that ever read it would have handed every modified client a six-times-threshold punch on
demand — and the only warning was a comment in a *client* file.

Removed. That changes the fixed-layout binary frame, so **`PROTOCOL_VERSION` is 3**. Unlike
`Buttons.Interact`, whose removed bit could be left as a hole in a mask so recorded intents still
decode, a binary frame has no gap old and new readers both agree on — which is what a version
number is for. The client and server ship from one image (`KC_PUBLIC_DIR` serves `dist/client`),
so they cannot drift; a stale cached PWA client gets `gateway.ts`'s clean "Server speaks protocol
N" refusal instead of misparsing every frame.

The type checker found all eight call sites on its own, which is the same property the gadget
section notes: for a wiring change, `tsc` is the regression test. `HandIntent`'s doc comment now
carries the reason it must stay gone, at the field rather than in a client file, and
`net.test.ts` pins it by asserting the decoded hand has exactly `tracked`/`pos`/`grip` — mutation
tested by putting `vel` back (`expected [ 'grip', 'pos', 'tracked', 'vel' ] to deeply equal
[ 'grip', 'pos', 'tracked' ]`). Verified end to end on a real socket at protocol 3: two clients,
round `playing`, a both-hands intent measured at 30 B on the wire, the freeze gun still firing
and the server still producing its entity.

`toBodyLocalDirection` went with it — removing the velocity left it exported and called only by
its own test, which is the same "exists to be tested" shape as `wallPush` and `anchorMaterial`.

## Hunt

The hunter's rifle works — on `jungle-world` it lands for the full 55 and clears five survivors by
~t=125 s. The older note that "eliminations come from prey getting wedged rather than from the
rifle" no longer reproduces; the bot obstacle-avoidance change fixed the wedging. On the two
sparser maps the hunter simply cannot find people, which is a density problem, not a weapon one.

## The Meta Horizon Store listing

`docs/META_LISTING.md` and `npm run pack:meta:listing` produce the actual submission — copy and
art — separately from `docs/STORES.md`'s packaging steps, which only get the app *installed*, not
found or approved.

- **"24-bit PNG" is a bit-depth term, not "looks opaque".** Meta's asset guidelines ask for it on
  the icon, every screenshot and every piece of key art. An RGBA image with alpha permanently 255
  everywhere is still 32-bit and fails that literally, so `pack-meta-listing.mjs` writes every
  image through a new `encodePngRGB` (colour type 2) in `scripts/lib/png.mjs`, not the RGBA
  `encodePng` the Microsoft Store script uses. Tested by reading the IHDR byte back and by
  measuring the file is smaller than the RGBA encoding of the same pixels, then mutation tested:
  changing the colour-type byte back to 6 fails both.
- **Composing the flat 512×512 icon from the raw `icon-1024.png` under-fills the canvas.** That
  source already carries its own safe-zone padding, drawn to survive an OS cropping it into a
  rounded square or a circle — which Meta's flat, uncropped icon slot never does. Handing it
  straight to `compose()` pads an already-padded glyph, leaving the kangaroo under a third of the
  canvas. Fixed by keying out the background and trimming to the glyph's own bounds first, the
  same treatment the cover art already used.
- **A row layout for the key art broke two different ways depending on aspect ratio.** Giving the
  text a fixed height share and the kangaroo `flex: 1` for whatever was left squeezed it into a
  sliver on the square and portrait sizes; giving the image `height: 100%` outright on the wide
  hero size let it touch the top and bottom edges with no margin. A single flex *column* — text,
  then kangaroo at `flex: 1` — fixes both, because the image always gets exactly what the text
  did not use rather than a number guessed per shape. Only the two most extreme ratios (10:3
  hero, 3:1 mini banner) go side by side instead, with the image given a real fixed box so it
  still gets margin.
- **There is no first-person capture, and it is documented as a gap rather than faked.** Meta
  prefers first-person POV screenshots; there is no headset here and, per this file's own VR
  section, there never will be. The five required screenshots are the desktop third-person camera
  every non-VR platform actually uses — genuine gameplay, not a mockup, but not the headset's own
  view. Likewise the trailer *video* Meta wants (30s–2min MP4/H.264/AAC): `capture:trailer`
  produces a 12 fps GIF from swiftshader frames, which is real footage in the wrong container and
  frame rate. Only the static trailer *cover image* is generated. Both gaps are named in
  `docs/META_LISTING.md` rather than left for a reviewer to discover.
- **The listing copy's claims are checked against the code, not merely written to sound right**:
  nine mode files, `KC_MAX_PLAYERS` (32), `proximityGainAt` for voice falloff, `LAUNCH_STORE`
  empty plus `validateCatalog` refusing any priced item at boot, and the actual field names of
  `ComfortSettings` — all cited by file, all read by something (per the Settings section above).
- **The privacy policy, IARC filing and developer account are not build steps.** They need a
  live URL, a real submission and an account holder, respectively, and `META_LISTING.md` says so
  rather than inventing placeholder text that would look finished and not be.

## Leaderboards

A record is filed under **the course it was run on**, not the map's name: `Leaderboard` keys every
call `"<levelId>@v<version>"`. Maps are generated from a seed, so editing one changes the course
everybody runs while the id stays put — and the old course's times would sit on the board beside
the new one's, with nothing in the rows to say so. **Bump a map's `version` whenever its geometry
changes**; that starts a clean board and leaves the old one intact under its own key.

The key is resolved inside the class, not at the three call sites (the room and two HTTP routes),
because a board is only trustworthy if none of them can forget. `levelVersion(id)` memoises the
built level's own `version` rather than declaring it a second time on the registry entry, and
returns **0** for an unknown id so a nonexistent map's times cannot land on a real map's board —
`buildLevel`'s fallback would otherwise stamp them with the jungle's version.

## A stale literal made the hostile check report seventeen security failures

Bumping `PROTOCOL_VERSION` 2 → 3 turned `check:hostile` red with **seventeen failures** — every
attack it runs, including prototype pollution, flooding and claiming another player's id. Not one
of them was real. The probe's own `const PROTOCOL = 2` was never bumped, so its **victim** was
refused with `4001 protocol` before a single attack was sent, and all fourteen attacks were then
scored against a client that had never joined a room. `browser` and `postgres` were green on the
same commit, which is what said the protocol change itself was sound: `check:smoke` drives the
real built client against the real built server over a real socket.

Two independent defects, mutation-tested one at a time:

- **The version was written down twice.** The same shape as `VR_BINDINGS`' two lists and
  `Renderer.ts`'s two sun positions, both of which this file already records as having drifted —
  and the same fix: `scripts/check-hostile.mjs` imports `PROTOCOL_VERSION` from `@kc/net`. That
  import is why `check:hostile` runs under **`tsx`** rather than plain `node`: `@kc/net` has
  `main: ./src/index.ts`, so `node` cannot load it. (Measured: `tsx` runs a `.mjs` with top-level
  await fine — the `ERR_REQUIRE_ASYNC_MODULE` this file's probes have hit before is a different
  path.) Mutation: pinning `protocol: 2` back reproduces the refusal exactly.
- **The probe measured a corpse and reported it as a security result.** The victim is the
  *instrument* — every attack is scored as "did the bystander keep receiving snapshots" — so a
  victim that never joined scores every attack as a failure, and fourteen identical
  `victim +0 snapshots` lines bury the one fact that mattered. It now stops before the first
  attack and prints the cause (`closed(4001 protocol)`, `server replied: protocol — Server speaks
  protocol 3`) as one failure. Mutation: removing the guard while leaving the stale literal
  reproduces the original 17-line cascade exactly.

**`socket.open` is not evidence a client joined.** The WebSocket handshake succeeds and the server
closes the socket *afterwards* if it dislikes the `hello`, so a refused client looks perfectly
healthy at the moment of connection — which is why the old `if (!victim.open) exit` guard sat
directly above this bug and passed. The `welcome` message is the first real evidence.

The general rule, and the reason this is worth the space: **a probe whose instrument is dead must
say so and stop, not score every measurement as a failure.** Seventeen red lines for one stale
literal is a check people learn to skim, which is worse than no check — and this file's own
Measurement hazards section already gives the tell, identical results across supposedly different
inputs, which fourteen byte-identical failure lines are about as loudly as it can be given.

## A punch that missed was silent in every channel

`SimEventType` declares 23 events. Enumerating every `.emit(` call site in `@kc/core` — they are
all string literals, so the list is exhaustive — **20 are emitted. `punch`, `chat` and `voice`
are not.** `chat` and `voice` are inert type members with no producer and no consumer; `punch`
had a live consumer waiting for it, `case 'punch':` sharing a fall-through with `punchHit` in
`GameClient.playHaptics`, for an event nothing in the game ever emitted.

`combat.ts` emits `punchHit` only when a punch *connects*. So a swing that missed produced no
sound, no pulse and nothing on the HUD. Measured toe to toe, holding the button for 20 s:
**87 swings thrown, 3 landed — 84 of 87 silent.** On a button platform a whiff is then
indistinguishable from a button that is not bound, which is the same "reads as the game having
stopped responding" failure as the dropped gadget events. It is emitted in `startPunchThrows` now,
`AudioSystem` gained a `whoosh` case, and the haptic case started firing after two years of
being unreachable.

**The obvious emit site is wrong, and only measuring showed it.** The natural place is
`resolvePunches`, at the moment hand speed crosses `DEFAULT_COMBAT.punchSpeed` — that is, after
all, the game's own definition of a punch. Measured over 60 s of boxing: a player's
procedurally-placed hands cross that threshold **1056 times**, and **masking the punch buttons
off entirely changed the count by zero** — 1056 either way, this file's own "identical results
from different inputs" tell, here proving the crossings are ordinary hopping. A cue there is a
seventeen-a-second buzz for a player who pressed nothing. `startPunchThrows` is the only place a
punch is *deliberately started*, and its existing `ready()` gate already rate-limits it to the
throw's own cadence: measured 4.30/s while holding, and **mashing the button every other tick
gives exactly the same 4.30/s**, which is the documented "mashing cannot beat it" rule holding for
the cue too.

Two smaller things the measurement settled:

- **VR gets no `punch` event, deliberately.** `startPunchThrows` returns early on tracked hands —
  a headset player's arm *is* the punch, so there is no button press to announce and they already
  know they swung. Same reasoning this file already applies to the landing camera dip and to
  crouch-by-ducking.
- **`punch` had to leave the fall-through it shared with `punchHit`.** That case scales by
  `event.magnitude / 6`, and a throw carries no damage to scale by, so every swing would have been
  a zero-strength pulse — silence with extra steps. It is a fixed 0.45 now, below a hit's, and
  sent to the fist that actually threw it (`data` carries `'left'`/`'right'`) rather than to both.

**Ruled out by measuring, so nobody re-derives it:** those 1056 threshold crossings do *not* let a
hopping player punch someone by accident. Two players standing adjacent for 20 s, one hopping,
punch button never pressed: 0 `punchHit`, victim health 100.0 → 100.0. Two capsules touching are
0.70 m apart against a 0.42 m `punchRadius`, so the hands never reach. The geometry protects it.

**The guard for this lives in `simulation.test.ts`, not `locomotion.test.ts`, and that is the
point.** A hopping-stays-silent test at the locomotion level runs `stepPlayer` only — it cannot
see an emit added to `resolvePunches` and passes happily while the buzz ships. Confirmed by
mutation: putting the emit back at the speed threshold left every locomotion test green and failed
the simulation-level one with `expected 56 to be less than 8`. Three mutations, each applied and
reverted on its own: removing the emit (2 tests fail), emitting per held tick instead of per throw
(the cadence test fails), and emitting at the speed threshold (the hopping guard fails).

## Release identity is one irreversible decision, and it is not made yet

`pack:quest`/`pack:phone` derive `packageId` by **reversing `--domain`** (`packageIdForHost`), so
the domain chosen for the site decides the Android app's permanent identity — and CLAUDE.md's
Quest section already records that `packageId` and the signing key can never change afterwards.
The packaging is parameterised correctly; what is unsettled is the input.

Measured on disk: the artefacts in `packaging/` say **`com.example.kangaroo_chase`**, left over
from a build run with a placeholder domain. `com.example.` is a reserved example namespace and
both Meta and Google Play reject it. The generated Railway host would produce a *valid* id that is
a *bad permanent* one, because it names a hosting provider's throwaway subdomain.

So `/.well-known/assetlinks.json` 404ing on the live deployment is currently **correct**, not a
gap to close in a hurry. The only statements that exist are for that placeholder package, signed
by keystores that are gitignored and live in an ephemeral container. Publishing them would verify
nothing and would have to be undone. `KC_ASSETLINKS` gets the merged JSON array — the file-path
form cannot work on a container host — once a real domain, package id and safely-stored keystore
exist, and not before.

**Do not "fix" the 404 by setting `KC_ASSETLINKS` from whatever is in `packaging/`.** That was the
obvious move and it is wrong for a reason that only shows up months later, when the app cannot be
updated because its identity was chosen by a leftover test build.

## A ramp that only went half way down

`LevelBuilder.ramp()` gave each step a minimum thickness by taking `max(0.3, y / 2)` as its
half-height about a centre of `y / 2`. That adds the thickness **upward**, so any step whose top
fell below 0.6 m rose above the height the ramp asked for — and a *negative* `y` lost the `max`
outright: the half-height pinned to 0.3 while the centre stayed at `y / 2`, so the descent came
out **halved**.

Measured on a 12 m probe ramp, worst error per case:

| ramp | before | after |
| --- | --- | --- |
| uphill from the ground (0 → 6) | 0.00 m | 0.00 m |
| downhill between two heights (10 → 6) | 0.00 m | 0.00 m |
| downhill to the ground (6 → 0) | +0.15 m — a lip at the bottom of a slope down | 0.00 m |
| shallow climb (0 → 1) | +0.28 m on 6 of 10 steps | 0.00 m |
| below the ground (0 → −8) | **halved**, bottoming out at −3.70 | 0.00 m |

**The old note in this file was a wrong diagnosis of a real bug**, and that is the expensive part.
It said ramps "cannot descend" and "end up buried inside the floor", so the advice was to hand-step
them. Direction was never the variable: a descent between two heights is exact. *Altitude* is —
how close to the floor a step lands — which is why it showed up on descents, since those are the
ramps that reach ground level.

The minimum thickness goes downward now (`MIN_STEP_THICKNESS`), so a step's top is always exactly
the height asked for and its skirt is buried instead. For every step at or above that thickness the
geometry is bit-for-bit unchanged, which is why `outback-station` moved by **0 colliders**.

**Two maps had been authored against the bug, and they needed opposite fixes.** Both were caught by
diffing every collider of all three maps before and after, not by reading:

- `glacier-world`'s crevasse ramp asked for −8 and its floor *is* at −8. It bottomed out at −3.70,
  leaving a **4.3 m drop at the end of the only way down**. The fix alone repairs it: measured
  crevasse occupancy **9 % → 15 %**.
- `jungle-world`'s cave and canyon ramps asked for −8 over floors at **−4** — and −8 halved is
  −3.7, which is what made them land right. The number in the level was tuned against the builder's
  arithmetic. Fixing the builder alone would have buried their lower halves and left the walkable
  part covering the same 4 m in half the run, twice as steep as the map has ever played. Both ask
  for −4 now.

Both maps' `version` is bumped (jungle 1 → 2, glacier 2 → 3) per the Leaderboards rule.

Behaviour re-measured after, six bots, 90 s: **0 kill-plane crossings on all three maps**, jungle
`canyon 49 % / cave 43 % / jungle 7 %`, glacier `shelf 60 % / seracs 24 % / crevasse 15 %`, outback
unchanged.

**The guard is on the builder, not on the built maps.** A first attempt scanned every level for
"the lowest box in a zone" and called it a ramp's deepest step — which reported `outback-station`'s
cave as broken, a map this change does not touch at all and which contains no `ramp()` call.
Post-hoc, a ramp step is not distinguishable from any other narrow box. `levels.test.ts` asks the
builder the question that has a right answer, and is mutation-tested: restoring `max(0.3, y * 0.5)`
fails exactly the below-ground and shallow-climb cases.

**Two bot tests then failed, and the seed was the instrument, not the map.** Both hardcoded
`seed: 77` and asked for at least one tag in 90 s. A round seed is the *spawn arrangement*.
Measured over eight seeds right after the geometry change: 77 gave **0** and the other seven gave
7, 11, 15, 18, 21, 24 and 24. Tagging was fine; one arrangement was unlucky. They sum over three
seeds now, which is a stronger claim than the original made — a change that broke tagging in
general fails it, where before it could pass on whichever single seed still happened to work.

## Gait clips were sine-driven, so "the speed a clip was authored for" was not a real number

**Superseded: every walk and run is a planted stride now.** See "Planted strides" below. This section
is kept for the reasoning, which is why the fix had to be in the generator.

`Avatar.strideRate(speed)` is `clamp(speed / 4.6, 0.55, 1.8)` — **one constant for every animal and
both gaits**, while `tools/blender/characters.py` generates each clip from that animal's own body
plan at a fixed swing angle (walk 22°, run 38°). Those cannot all be authored for the same speed,
so foot slip is real and varies per animal.

**Measured and left alone, because the measurement would not hold still.** Authored ground speed
was estimated two independent ways from the real glTF via three.js FK — the mean over a stance
window, and the instantaneous central difference at the lowest-foot sample. They disagreed by
**17–77 %**, and the window figure moved with the window size. The reason is in `characters.py`'s
own comment: the gaits are *sine-driven rather than hand-posed*, so the foot traces a smooth loop
with **no constant-velocity stance phase** at all. There is no single speed a clip is authored for,
which is precisely what the two estimators were disagreeing about.

Same call as `sky.ts`'s `sunStrength`: a real defect whose magnitude could not be measured
honestly, so no number was changed. Fixing it properly means deriving the rate per clip at load
time, which needs exactly the robust stance measurement that does not exist for these clips —
more likely it means authoring gaits with a real stance phase, which is a Blender-side change.

**three.js strips dots from glTF node names** — `foot.L` is `footL`, `tail.1` is `tail1`. Matching
the glTF spelling finds nothing and reports it identically for every animal, which looks like a
result rather than a miss. It cost a full probe run here.

## The wolf was a recoloured fox

Asked for character work. The seven animals that exist were worth measuring, and one of them was
not really there.

Reading each `.glb` directly: every animal has its own geometry buffer, so none is a straight copy.
That was the first answer and it was too coarse. **`fox.glb` and `wolf.glb` have byte-identical
`POSITION` and `NORMAL` data — maximum absolute difference 0.0000 across 8,448 values.** Only the
material colours differ (orange vs grey-blue). The cause is in the data rather than the pipeline:
`animals.json` gives both `ears: pointed, tail: bushy, snout: long`, so `characters.py` builds one
shape twice. Tiger declares `round`/`thick`/`short` and really is a different mesh.

| | fox | wolf | tiger |
| --- | --- | --- | --- |
| vertices | 2816 | 2816 | 3416 |
| bones | 21 | 21 | 22 |
| bbox | 0.52×1.58×1.81 | 0.52×1.58×1.81 | 0.52×1.55×1.87 |
| `visual.scale` | 0.95 | 1.02 | 1.06 |

So the only two things that were ever going to separate a fox from a wolf are colour and
`visual.scale` — **and `visual.scale` was read by nothing.** Declared in `AnimalVisual`, documented
("Overall scale multiplier. Hitboxes are NOT affected — fairness"), given seven distinct values
from 0.90 to 1.06, and never applied: `Avatar.build()` reads `visual.body`, `.accent`, `.belly` and
`.build` and stops there. Every animal in the game rendered at exactly the same size. No guard
covers it — the Settings coverage test scans `Settings`, not `AnimalVisual`.

**It cannot go on `body`, which is the trap.** `body.scale` is rewritten every frame: `applySquash`
sets all three axes absolutely and the breath loop puts `x`/`z` back to 1. A size assigned there is
gone on the next tick — mutation-tested, and it fails the *first* test rather than the squash one,
because the test harness runs 120 frames before measuring anything.

It goes on a `bodyScale` group wrapping `body` alone. Not `group`: the hands are siblings because
in VR they track real controllers, and the role ring is a sibling because its radius encodes
**role** — chaser 1.5×, fighter 1.25× — and is the colourblind-safe channel, so a big animal
reading as a more urgent role would be a worse bug than the one being fixed. Mutation-tested all
three ways: no scale, scale on `body`, scale on `group` — each fails a different test.

`animalScaleFor` clamps to 0.85–1.15. Size is not on the cosmetic-only list's "never speed, jump,
health or attack", but on maps whose whole subject is being seen a much smaller silhouette is
harder to spot, which is an advantage however it arrived. The band holds the whole shipped roster
untouched — asserted per animal, so the clamp can never quietly retune one.

## Blender *is* here, and `which blender` is the wrong question

**Correcting a claim this file carried for one commit: "Blender is not installed here" is false.**
It came from running `which blender`, which looks for the GUI application. This project never uses
that. `build.py`'s own header says so in its third paragraph — *"Blender runs as a Python module
(`pip install bpy`), so there is no Blender application to install and no GUI"* — and the module is
present and working: **bpy 5.0.1**, verified by actually creating a mesh rather than by importing
it, and then by running `npm run assets:build` to completion (7 models, exit 0).

So the animal and prop pipelines both run in this container. Generating the nine roadmap animals is
**not** blocked the way a headset is. It is ordinary work: entries in the animal data, then the
pipeline.

The lesson is the one this file keeps relearning in new clothes: a negative result from a probe
that was never measuring the right thing looks exactly like a real limit. `which blender` returns
nothing whether Blender is absent *or* installed as a library, and only one of those is a blocker.

**Every animal is a Meshy sculpt now** (see "Sixteen sculpted animals"). The procedural body plans
in `characters.py` remain as the fallback when a source file is missing, and they are still what
the client's procedural avatar draws before a model loads.

`scripts/meshy-generate.mjs` handles its credential correctly and should stay that way: read from
`process.env.MESHY_API_KEY`, never written anywhere, with the error message telling the caller to
export it for one shell. Per this file's Secrets rule, a key that reaches a chat transcript is
burned and has to be rotated — supply it as an environment variable on the environment instead.

**`assets:build` is deterministic in the geometry and not in the bytes.** A rebuild with no source
change rewrites 6 of the 7 models at *identical file sizes*. Measured: the glTF JSON chunk is
byte-identical, `POSITION` differs by **0.000e+0** across 8,448 values, and only **6 of 273
bufferViews** move — all of them `WEIGHTS_0` and `INDICES`. The cause is in the build's own log:
*"There are more than 4 joint vertex influences. The 4 with highest weight will be used"*, so which
four win a tie, and the order triangles come out in, are not stable.

Nothing visible changes. What it means in practice: **running `assets:build` and committing the
result adds ~1.7 MB of meaningless binary diff**, and `git status` after a rebuild is not evidence
that the art changed. Check `POSITION` before believing a model moved — **as a sorted set of
vertices, not as bytes**: a later rebuild of the untouched kangaroo, frog and raptor reordered
their `POSITION` arrays (byte comparison said "changed", 4396 = 4396 vertices as a set said
identical), so an order-sensitive check reports churn as a change. It also softens this file's
claim elsewhere that the pipeline is "deterministic output of tracked sources" — deterministic
enough to justify committing the output, not deterministic enough to reproduce a byte.

## The roster is sixteen, and two renderers had invented different defaults

Registering the nine roadmap animals turned up the same defect shape three times: **a field whose
declared vocabulary is wider than the vocabulary anything actually reads**, with a silent fallback
hiding the gap.

- **`AnimalVisual.build` was optional, and the two renderers chose different fallbacks.**
  `Avatar.ts` did `PLANS[visual.build ?? 'upright']`; `characters.py` did
  `PLANS.get(plan_name, build_quadruped)` with no `quadruped` key at all. Wolf, fox and tiger were
  the only three that omitted the field — so they walked on four legs when their `.glb` loaded and
  stood up on two when it did not. Measured on the shipped art: HEAD's `wolf.glb` carries
  `frontpaw.L/R`+`backpaw.L/R` and no arms. Neither default was wrong on its own; having two was.
  `build` is **required** now, `'quadruped'` is in the union, both tables have an explicit row, and
  the generator raises on an unknown plan.
- **`characters.py` built three of the five tails `AnimalVisual` declares.** Its if/elif chain
  ended in a bare `else`, so `thin` and `fin` both silently became `thick`, and `ears: 'fin'`
  silently became no ears. `_trait(spec, field, handled)` now refuses any value it has no branch
  for, which is the only way the declared vocabulary and the built one stay the same size.
- **My own first fix made it worse and a test passed anyway.** Writing a shape guard that compared
  the declared `ears/tail/snout/build` strings, I then added `build: 'upright'` to wolf, fox and
  tiger *to satisfy it* — standing all three up on their hind legs. The guard went green. **A guard
  on the data can only ever see what the data says.**

So the real guard is `packages/client/src/render/animal-geometry.test.ts`, which hashes
**POSITION+NORMAL out of every shipped `.glb`** and refuses two animals with the same hash. Not the
whole file: `assets:build` is deterministic in the geometry and not in the bytes (this file's
Blender section measures `WEIGHTS_0`/`INDICES` moving on every rebuild), so a file hash would fail
on every rebuild and teach everyone to ignore it. Measured after the fix: **16 models, 16 distinct
shapes.** Mutation-tested in two independent halves, each applied and reverted on its own:
collapsing every tail to `stub` reproduces `wolf = fox` — the original documented clone — and
pointing `PLANS["quadruped"]` at `build_upright` fails the limb check with
`wolf declares quadruped: expected false to be true` while the *hash* test stays green, which is
why the limb check is a separate assertion rather than left to the hash.

`animals.shape.test.ts` (the trait-string version) is kept as the cheap check that names a
colliding pair before anything is built, with its own doc saying why it is not sufficient alone.

**Two of the sixteen were gitignored.** `bear.glb` and `deer.glb` sat in `.gitignore` as pack-only
names — true while they were roadmap data, false the moment our own pipeline generated them. They
would have been absent from CI and from the Docker image: the "every deployment shipped with no
art" failure in this file's Quest section, at one ninth the size and correspondingly harder to
notice. The geometry guard catches it (it reads every model an animal claims), which is the first
time one of these guards has caught a **packaging** regression rather than a content one.

Three roster-wide numbers moved and each broke a test that had hard-coded the old one:

- **`Avatar.test.ts`'s height-fairness bound** (no animal a different standing height by more than
  a hand) failed at **0.758 against 0.75**. Real, not a stale literal: `animalScaleFor` now applies
  `visual.scale`, and the roadmap nine had been written with scales up to 1.12 against a shipped
  roster of 0.90–1.06. **The data was fixed, not the bound** — a smaller silhouette is harder to
  spot on maps whose whole subject is being seen, which is an advantage however it arrived. Pulled
  back into the shipped band (lion 1.08→1.04, bear 1.12→1.06, panda 1.05→1.02, deer 1.04→1.00,
  koala 0.93→0.94, shark 1.06→1.00, dragon 1.10→1.04): spread **0.653**.
- **Two progression tests used `'dragon'` as a stand-in for "an id that does not exist".** It
  exists now, so they stopped asking whether an unknown id is refused and started asking whether a
  *known* one is. They use a `no_such_animal` sentinel now — the same lesson as the map section's
  "identify things by rank or role, never by a measurement of the current map", applied to content.
- **The compact-profile bound was seven bytes from failing.** `ownedAnimals` is 131 bytes at
  sixteen free animals and the serialised profile measured 1193 against a `< 1200` limit. A test
  that close to its bound breaks on the next animal and says nothing useful when it does; raised to
  2000, which states the property (a profile is a small value, not a document).

## Steam needs no origin; Meta cannot not need one

Asked to target Steam and Meta and "forget the web" (`Steam meta uyumlu yap web boşver`). The two
packages sit on opposite sides of that question and only one of them has a choice.

**The Steam package is already a complete offline game, and this was measured rather than
assumed.** `pack:steam` produces `dist/steam-app` (13.8 MB: client 13.5 MB, server 295 kB, shell
3 kB) and `main.cjs` spawns the bundled server with `KC_PUBLIC_DIR` pointed at the bundled client,
served over **localhost, not `file://`**. Running that server directly — the same command line the
shell uses — and probing it:

- `/api/health` 200, `/api/content` 200 listing **16 animals, 3 levels, 9 modes, 9 gadgets**
- `/models/wolf.glb`, `/models/dragon.glb`, `/models/bear.glb`, `/models/deer.glb` all 200
  `model/gltf-binary` off local disk
- two real socket clients at `PROTOCOL_VERSION` 3 (one on `dragon`, one on `bear`) both joined,
  each saw **2 players**, and each received **240 snapshots in 12 s — exactly 20.0/s** against the
  configured 20 Hz

No internet, no origin, no DNS. So for Steam "forget the web" is already the shipped design — for
offline play. Playing *with other people* needs the hosted server; see "The PC build played alone".

**Correction: that measurement could not have failed, and the package was broken.** It ran the
server from `dist/steam-app`, *inside this repo*, where Node finds the server's one external
package (`ws`) by walking up into the repo's own `node_modules`. An installed app has no such
folder: packed anywhere else, the server died with `Cannot find package 'ws'` and the window would
have shown "The game server stopped unexpectedly". `pack:steam` now copies the server bundle's bare
imports and their dependencies into `resources/server/node_modules`, and refuses a package where
one is missing — checked by looking inside the package, never by resolving, since resolving walks
out of it. `check:shell` packs into a scratch folder outside the repo, which is how it was found.
**Run a package from where it will be installed, not from where it was built.**

**Electron cannot host a WebXR session, and that is a compile-time property of the binary.**
Electron sets `checkout_webxr` false in its DEPS, leaving `enable_vr=false` in its Chromium, so
`navigator.xr` never exposes an immersive device whatever runtime is installed — no flag fixes it.
`packages/shell/src/openxr.ts` is the consequence: the Electron window is flat play, and "Play in
VR" hands off to Chrome/Edge in app mode against the same local server, where SteamVR's OpenXR
runtime drives WebXR. **A Steam VR listing therefore promises something the launcher cannot do
directly**, and the store page has to be honest about it or the reviews will be.

**The Meta package is a TWA, and a TWA is by construction an app that loads a URL.**
`pack:quest` refuses to render without one — *"`--domain` is required to render the Bubblewrap
config (the TWA is bound to one origin)"*. There is no "forget the web" here: the only ways off an
origin are a locally-bundled Android WebView app (Capacitor, which `TODO.md` lists as not set up)
or a native rewrite, and **whether a plain Android WebView can enter `immersive-vr` on a Quest at
all is the question that decides if the first is even viable** — the TWA path works precisely
because it runs in the headset's own browser engine. Do not start that migration without answering
it first.

So the domain and the hosting are **not optional for Meta** and never were, and they are **not
required for Steam at all**. Anyone planning spend should know which of those two lines they are on.

## A penguin's hat sat at chest height

Before adding accessories, the question is whether the existing ones land — and on the nine new
animals they had never been looked at. They do not land, and it was true of the original seven too.

Cosmetic sockets are built from the **procedural** rig. `attachModel` hid the procedural meshes and
left the sockets alone, with a comment saying their positions were "still the right place to hang a
hat". Measured against the real art — each animal's procedural hat socket versus its own `.glb`
bounding box:

| | penguin | panda | fox | bear | wolf | human | lion |
| --- | --- | --- | --- | --- | --- | --- | --- |
| socket − model top | −0.400 | −0.385 | −0.370 | −0.335 | −0.280 | **+0.030** | **+0.005** |

A penguin's hat forty centimetres below the top of the penguin; a human's and a lion's floating
clear above their own model.

**The cause is `PLANS` and `characters.py` being two independent implementations of one body plan,
in two languages** — this file's recurring "two lists that drift" defect across a language
boundary, where neither `tsc` nor any test could see it. The waddlers are worst because that is
where the two disagree most: `PLANS.waddler` drops the hip to 0.29 m and shortens the legs, while
`build_upright(wide=True)` keeps a normal upright's bone heights and only *widens* the body. So the
procedural penguin is **1.167 m** tall and `penguin.glb` is **1.540 m** — the same animal, 32 %
apart, one of them invisible.

`moveSocketsOntoModel` re-parents each socket onto the loaded model's own bone (`head`, `spine`,
`tail1`), so a socket follows the body that is actually on screen. Two things it does not do
naively:

- **The hat socket's `+0.2` is not carried over.** It was tuned against the procedural skull, and
  `characters.py` puts the head *bone* at 1.16–1.20 with the head *sphere* centre at 1.30–1.38, so
  the same number lands a hat inside the head. The crown comes from the model's own bounding box
  instead, converted into whatever local frame the head bone is in — which matters because the
  quadruped rigs carry the head forward on a rotated neck (`wolf.glb`'s head bone is at
  `(0, 1.18, −0.48)`), so a hand-written local offset would have to know its own body plan.
- **A missing bone leaves that socket on the procedural rig**, because an art pack may ship an
  incomplete skeleton and the failure mode has to be "slightly wrong" rather than "on the floor at
  the model origin".

**`updateMatrixWorld` was the wrong call and cost a real 0.03 m.** It only walks *down*, so it
composes against whatever the ancestors last held — and `attachModel`'s own doc says it can be
called on an avatar already in a scene and already being updated every frame. `updateWorldMatrix
(true, true)` walks up as well. A 3 cm error reads as a tuning question rather than the bug it is,
which is exactly why it nearly survived.

Tested without a GL context against a stand-in rig carrying the bone names the pipeline writes —
the same split `LevelRenderer.water.test.ts` and `GadgetEntities.test.ts` use. Mutation-tested in
two independent halves: removing the re-parenting reproduces **0.417 m** on a penguin and
**0.304 m** on a wolf, which is an independent rediscovery of the −0.400 / −0.280 measured on the
real art; disabling only the crown placement leaves 0.244 m and 0.330 m.

**`visual.scale` is respected and the test had to be corrected to say so.** A first version
asserted the hat lands at the stub's own 1.66 and failed at 1.5604 — which is 1.66 × 0.94, the
penguin's `visual.scale` applied by `bodyScale`. The code was right: the hat belongs on the crown
of the body as drawn, and asserting the unscaled number would have asserted that a hat ignores how
big the animal is.

## Every generated animal ran backwards

Measured by loading the real files through three.js's own `GLTFLoader`, attaching them to an
`Avatar`, and reading bones in body space, where gameplay forward is +Z (`locomotion.ts`:
`_forward = (sin yaw, 0, cos yaw)`; `body.rotation.y = yaw`):

| model | hips z | head z | snout (`jaw`) z | mesh z range |
| --- | --- | --- | --- | --- |
| wolf | +0.34 | −0.48 | **−0.63** | tail reaches **+1.03** |
| kangaroo | 0.00 | 0.00 | **−0.09** | tail reaches **+0.71** |

Every builder works facing Blender +Y; the exporter maps +Y to glTF −Z; the glTF convention is that
an asset's front faces +Z. So all sixteen animals ran tail first. **Nothing caught it because
nothing asked which way the nose points** — `animal-geometry.test.ts` hashes positions, and a
turned-round mesh hashes the same.

Fixed in the generator, not by a flip on load: an art pack authored to the spec already faces +Z,
and a client-side rotation would turn every correct model round to fix ours. `build_animal` rotates
the armature object π about Z; the skinned mesh and the sockets are its children, and clips are
keyed bone-locally, so nothing else moves. After: wolf snout **+0.63**, rump −0.34.

`animal-orientation.test.ts` loads every shipped `.glb` through `GLTFLoader` — node transforms
included, as the game sees them — and checks the snout is ahead of the rump. Mutation-tested by
removing the rotation and rebuilding: it names all sixteen, wolf at the original −0.63.

**`bpy` does not survive a container reset.** `npm run assets:build` needs `pip install bpy==5.0.1`
(~300 MB) in every fresh container. `ModuleNotFoundError: No module named 'bpy'` means that, not a
broken pipeline.

### Sockets come from the generator

The hat socket from `579c255` sat on the kangaroo's **ear tips**: it used the model's bounding-box
top, which on a hopper is 30 cm of ear above the skull, and on a quadruped the head bone points
forward, so a hat parented to it tilted ~60° onto the nose.

`characters.py` now exports `socket_head` / `socket_face` / `socket_back` (`lib.bone_socket`),
computed from the same `top`/`forward` numbers that build the head and torso — one source. The
client prefers them (`DEFAULT_MODEL_SOCKETS`, renamable per animal through `AnimalModelRef.sockets`,
which was declared and read by nothing until now, as was `AssetLibrary.findSocket`), falls back to
the bone for art packs without them, and orients head/face/back sockets from the **body** once at
rest so a hat stays upright on a forward-pointing bone and still follows the head through an emote.

Two mistakes on the way, both caught by measurement and both now guarded:

- **`lib.sphere`'s size is a diameter** — it scales a radius-0.5 sphere. Reading it as a radius put a
  human's hat socket at 1.70 m on a model whose top vertex is 1.54 m.
- **A bone-parented object is placed against the bone's current pose.** Placing the sockets after
  `animate()` froze the last clip's frame into rest: a human's hat socket 0.24 m behind the skull,
  a penguin's glasses 9 cm off the midline. They go on before any clip is keyed.

After: kangaroo hat at 1.50 m under 1.75 m ear tips, human at 1.54 m (its top), wolf's pack on top
of the barrel at 1.13 m. Mutation-tested on both sides: three generator mutations (no rotation,
radius-not-diameter, sockets after animate) each fail the test named for them; two client
mutations (ignore authored nodes, drop the orientation fix) each fail theirs.

## The rig never bounced, and the kangaroo was a robot on stilts

Found by **looking at real gameplay frames** (swiftshader, practice round) and then measuring every
clip through three.js's own `AnimationMixer` — no test had ever played a clip.

- **The player's kangaroo was a vertical stack of balls on two straight boxes.** `build_hopper`
  used axis-aligned boxes for every limb, and an axis-aligned box can only point straight down,
  so there was no way to draw the Z-folded leg `PLANS.hopper` already describes for the fallback.
  Rebuilt with `_limb`/`_segment` (a box or ellipsoid laid along the segment between two joints —
  the rig and the mesh are described by the same two points) and `_kangaroo_tail` (four joints
  down to the ground: the third leg of the tripod). Frog and raptor share the plan and were
  checked in renders too. `lib.sphere` takes an optional rotation; every existing call keeps its
  geometry (wolf still 1404 triangles).
- **`Clip.key(loc=…)` wrote into the bone's own frame.** The root bone points up, so its local Z is
  horizontal: through the whole run the hips rose **0.000 m** and slid **0.19 m backwards** at
  mid-hop. Every bounce, jump crouch, sit, sleep and backflip rise in the game was a slide along the
  floor. `loc` is now an armature-space offset converted through the bone's rest matrix, which is
  what all twenty call sites already assumed. After: the kangaroo rises 0.192 m mid-hop, drifts 0.
- **Positive spine pitch is backwards on these rigs.** The run keyed `+lean` (kangaroo head 0.225 m
  behind idle — braking, not running) and the hit keyed `−24` (head 0.07 m *into* the blow). Both
  flipped. Emote poses were not re-audited for this; do that before trusting a new one.
- **Eyes and round ears were bound to nothing.** Heat-diffusion weighting skips small detached
  islands and the exporter binds them to `neutral_bone`: 440 eye vertices on every animal, plus the
  ears of every round-eared one, stayed put while the head moved. `lib.pin(part, bone)` marks a
  part before `join` (a `pin:<bone>` vertex group survives joining and auto-weighting),
  `apply_pins` resolves it, and `build_animal` **refuses to export** a model with any unweighted
  vertex — which is how the ears were found, one rebuild after the eyes.

`animal-motion.test.ts` plays the real clips: no vertex on `neutral_bone`, hips rise and do not
slide in the run, the head leans into the run and reels back from a hit, the kangaroo's tail
reaches the ground. Mutation-tested in one rebuild with all three bugs restored: each test fails
with its own message and reproduces the original numbers (rise 0, lean −0.2247, eyes 440).

**Viewing a model**: `.viewer.html` (untracked, in `.git/info/exclude`) plus a static server and
Playwright renders any `.glb` with any clip at any time from any yaw. A render caught the loose
tail lumps, the caterpillar back, the backwards lean and the floating eyes before any number did.

`.viewer.html`'s `yaw` is in **degrees** (default 90 = side). Passing 0.6 and 2.2 thinking them
radians renders two identical front views and reads as "the side view looks the same".

## Every body plan, rendered: what the numbers never showed

The upright, waddler and quadruped plans were rebuilt the way the hopper was (limbs laid along
the segment between two joints), and each step was checked in a render, not in a table.

**Parts that float and parts that are buried are both refused at build time now.** Every part the
generator makes is convex, so `lib.hidden_parts` / `lib.detached_parts` test containment *exactly*:
a point is inside a convex solid iff it is behind every face plane. Measured on the art as it
shipped, `detached_parts` finds every upright and waddler animal's **arms**, all four **paws** of
every quadruped (a 5 cm gap under each shin) and the shark's **tail fluke** floating free — none of
which any number in the build log hinted at. A first version compared each vertex with the nearest
face's normal and reported one eye hidden and its twin not, on a symmetric head: wrong at edges,
where the nearest face is not the face a point is behind.

**A hidden part is not just waste — it breaks skinning, nondeterministically.** A draft of the
upright plan had a neck entirely inside the shoulders and skull. Heat-diffusion weighting cannot see
a closed island no bone reaches, which makes its linear system singular, and whether the factorisation
then fails depends on floating-point summation order: **3 skins in 320** failed, each leaving over a
thousand vertices on `neutral_bone`, and a different animal each time. Retrying in the same process
**never recovered** (both failing raccoons failed all four attempts), so a retry was written, measured
and removed. Deleting the island took it to **0 in 320**. The build's existing unweighted-vertex
check is what caught it; nothing would have caught it at 1 in 100 without that check.

**The descriptions promised geometry that did not exist.** The lion's copy is "a mane you can see
from the far ridge"; the dragon is "long-necked"; the panda's "flat face reads at any distance" — on
a plain white body, i.e. a polar bear. `AnimalVisual.feature` (`mane`, `patches`, `mask`, `dorsal`,
`antlers`, `longneck`) is the one mark an animal is recognised by, read by `characters.py` and
refused there when it has no branch. `ANIMAL_FEATURES` is a runtime list so `animals.shape.test.ts`
can hold it against the generator's `FEATURES` set — mutation: adding `'wings'` on the TS side
alone fails it. Fins are a real `lib.wedge` now, wound outward because the containment tests
depend on face planes; as boxes, a shark read as three dark squares from the side.

Also fixed by looking: the penguin's white front was 98 % inside its body; its flippers were in the
beak's yellow and splayed at the top like a V; every waddler's stub tail hung 12 cm behind the body
(the egg narrows at hip height); the panda's eye patches, centred on the eyes, reached past the
skull and read as a second pair of ears. The quadrupeds were three equal spheres on square pillars —
a caterpillar on table legs — and are one barrel on tapered legs now, on the same joints, so no bone
or clip moved.

**`tools/blender/build.py` never reads or writes `__pycache__`.** A `.pyc` is trusted while the
source's size and whole-second mtime match, and a mutation that swaps a number for one of the same
width and is restored within a second leaves the *mutant's* bytecode valid. Measured: a mutant passed
the check it should have failed, and three animals later failed on geometry that was no longer in the
file. Scratch probes that import `characters` should set `PYTHONDONTWRITEBYTECODE=1` for the same
reason. And never run an `Edit` and a `Bash` that reads the same file in the same parallel batch.

**Pinned parts stay out of the heat solve.** `lib.pin` relabels weights *after* weighting, so a
pinned part used to be solved anyway. Giving the dragon a long neck made the whole solve fail on
**9 roster builds in 40** (every other animal: 0 in 640), coming and going with build order and
process state. Three wrong fixes were measured and dropped: scaling the rig ×10 before weighting
(far worse — partial failures on nearly every biped), retrying on the same mesh (never recovered),
and "pinning" the neck (unchanged, for the reason above). A neck bone of its own got it to 2 in 40;
`characters.skin_parts` joining pinned parts in only *after* `skin` got it to **0 in 960**. Probe
scripts must call `skin_parts` rather than re-implementing join/skin/pin, or they measure a
different pipeline from the one that ships. And never name a scratch script after a stdlib module:
`bisect.py` shadowed `bisect`, bpy imported it and re-imported itself, and it died with "You called
InitGoogleLogging() twice" — which looks like a Blender bug and is not.

## Cosmetics: every item is its own object, and the gloves were never drawn

`render/cosmetics.ts` is one recipe per `visual.shape`, each returning every geometry and material
it made, so `Avatar.setCosmetics` frees the last set before building the next. Before it, 17 visual
items drew **9 distinct meshes** — both effects and both trails were the same static torus lying at
the hips — and gloves leaked onto the hand groups on every equip (`5/5` children after three
swaps). `cosmetics.test.ts` builds all 17 and refuses two with the same meshes, and pins the leak.

Found only by rendering the real `Avatar` in a browser (a throwaway page served by the client's own
Vite config, so `@kc/core` resolves):

- **Gloves were invisible on every player without a headset.** On the loaded-model path `update`
  sets the avatar's hand groups `visible = false` ("the model has its own arms"), and that is where
  gloves hung. The generator exports `socket_hand_L`/`_R` at the end of every forelimb now (paw,
  hand, flipper tip, a quadruped's front paw), and `placeHandCosmetics` hangs gloves there unless
  the hands are tracked, when they move onto the tracked hands — re-placed when tracking changes.
- **Tail cosmetics were inside the tail.** A 0.1 m tube on a socket where the kangaroo's own tail
  is 0.12 m in radius drew nothing at all on the default animal. They are sleeves wider than it.
- **`update` returns early on the model path**, so per-frame cosmetic motion runs before that
  branch. The test for it was vacuous at first: `attachModel` with no clips makes no mixer, the
  model branch never ran, and the mutation it exists for passed. It carries a clip now and asserts
  the mixer exists. Same shape as this file's "prove the thing you are counting exists" rule.

Trails keep a world-space history of the feet and draw it in the node's own frame each tick, so
they lie *behind* a moving avatar and vanish when it stops; dust only while grounded. Unknown shapes
(a CDN item) borrow their slot's recipe rather than vanishing, and the test asserts no catalog item
does.

## Boxes collided as their mirror image

Asked why slabs and rocks hung in the air in real gameplay frames, the first answer — "the canyon
ledges float 1 m off their walls" — was arithmetic on a call site that takes half extents, and was
wrong. What was actually wrong was found by **listing every collider that touches no other**
(AABB overlap is necessary for contact, so the list has no false floaters): 105 of the jungle's and
53 of the outback's were tree branches, all nowhere near their trunks.

The cause was not the branches. **Physics rotated a yawed box by −yaw while `LevelRenderer` drew
it at +yaw.** Sampling points inside each drawn box and asking `closestPointOnBox`: 47 % (jungle),
64 % (glacier), 45 % (outback) agreement, 33 % on the worst boxes — and 100 % on all three with the
drawn rotation negated. 222 boxes collided somewhere other than where they were drawn; you could
stand on air beside a branch and fall through the one you were looking at. Everything else in the
game (player yaw, props, three.js) already used the rotation the renderer draws, so physics joined
it (`sin` negated in `closestPointOnBox` and `rayBox`), and `colliderMatrix` — now exported from
`LevelRenderer` and used by it — is held against the physics on every yawed box of every map by
`collider-render-agreement.test.ts`. Mutating either physics function fails it.

**Content had been authored against both conventions**, so flipping one side breaks whatever was
authored against it. Every yawed-box call site was reviewed:

- `tree()` branches were long along X at −angle — tangent to the trunk under *either* rotation.
  Now long along Z at +angle. `levels.test.ts` checks every branch starts at bark.
- The glacier's bridges were long along X at `atan2(dz, dx)`: right under the old physics, so they
  *collided* across their towers while being *drawn* pointing elsewhere — the one site the physics
  fix would have broken. Now long along Z at `atan2(dx, dz)`; `glacier.test.ts` checks both ends
  rest on a tower. (Its first version filtered towers by `glazedIce`, the surface preset — the
  material is `ice` — found none, and failed every bridge including correct ones.)
- `ramp()` steps along `(sin yaw, cos yaw)`: already the new convention (all ramps use 0 or π/2).
- Random yaws (towers, ridges, crates, crystal ledges, arch pillars) and square platforms carry no
  direction; they simply collide as drawn now. Two glacier drifts hovered 0.8 m up and sit on the
  ice now. All three maps' `version` is bumped.

Measured with six bots, `kangaroo-chase`, 90 s, twelve seeds, HEAD against the fix: the jungle is
**byte-identical** (bots never reach a branch — they start 4 m up), glacier seracs occupancy moves
24 % → 16 % (towers now block where they are drawn), and tag counts differ within noise (per-seed
0–29 on the outback; t ≈ 1.3). The bridges changed nothing measurable, for the same reason as the
branches.

## The world had edges you could walk off, and the bots had learned to use them

Six bots, three seeds, 90 s: **19 / 26 / 10 falls** to the kill plane (jungle / glacier / outback).
Now **0 / 0 / 0**, and an exact probe — a player capsule lowered off every side of every box — finds
no drop anywhere (`levels.test.ts`, mutation: removing `enclose` from the glacier reports 434).

- **`LevelBuilder.enclose(killPlaneY, surface)`** walls every edge that drops to the kill plane with
  a no-grip cliff, measured from a 1 m grid of multi-layer columns rather than hand-placed. Call it
  last. Cliffs carry zone `edge`; their height is `CLIFF_CLEARANCE` (6 m) over the highest thing
  within 8 cells, so nothing standing near an edge can hop over. **A ray that starts inside a
  solid** (distance 0) is the same mass as the solid above it — merge it, never skip it; skipping
  dropped a cave's back wall out of its column and grew a cliff in the middle of the room.
- Two holes were geometry, not edges: the outback's gorge bed stopped 1.5 m short of its west wall
  (an 88 m slot to the kill plane), and its scree stair was slabs over nothing.
- **`ramp()` is solid down to its low end** (`min(0, y0, y1, …)`); a ramp into a pit was a stair of
  floating slabs you could walk under. Ramps from the ground up are unchanged.
- **Walling the edges exposed that the bots had never climbed out of a pit** — they fell off its far
  end and respawned. The glacier's crevasse ran 7 m under the rink into a pocket, its ramp was
  mostly under the lip, **and the rink's rim ran straight across the ramp's top**: the way down
  led into the underside of a wall. Rebuilt (ends at the rim, 12 m solid ramp, gap in the rim).
- **`ZoneDef.exits` / `b.exit(zone, foot, top)`** declare a pit's way out; `Bot.routeOut` walks to
  the foot then pure-pursuits up the line (aimed at the top it fell off the ramp's sides 3/3).
  "In a pit" is a height test, not a zone test — zones nest, and the outback's first checkpoint
  on the flat is inside the gorge zone's sphere.
- **The bot's detour never changed side**, though its comment said it did; and **the play-area
  leash overrode checkpoints** 40.5 m out while the crevasse checkpoint is 58 m out. Both fixed.
  Measured: a glacier racer that sat in the crevasse for 90 s is on the seracs by t = 40 s.
- Still weak: a bot rarely climbs the outback's scree (1.3 m risers, 57°). It roams rather than
  wedges, which is what the navigation test asks, but it is not a good racer there.

## The hero kangaroo is a sculpted mesh

The procedural kangaroo read as a figurine of stacked ellipsoids from behind — the view a flat-screen
player sees all game. `assets/meshy/animals/kangaroo.glb` (Meshy text-to-3d preview, 20 credits,
provenance in `assets/meshy/provenance.json`, picked from three candidates by rendering front/side/back)
is rigged onto the **same hopper skeleton** by `characters.SOURCE_MESHES`: `_import_source` merges
Meshy's UV-seam splits (1,200 islands → 1 surface; heat weighting cannot skin the unmerged file),
faces it +Y, scales to 1.75 m and decimates to 3,900 tris (`TRIANGLE_BUDGET` 4,000); joint positions
were read off gridded orthographic renders of the normalised mesh; `_paint_source` colours regions
from the animal palette. Bone names are unchanged, so every clip and socket still works. A fourth
tail bone was needed: the tail runs 0.4 m along the ground and one bone made it a stick.

Third-person camera: it sat at head height looking level, half the frame sky. It now orbits
`CAMERA_ELEVATION` (0.24 rad) above the player's pitch, looks ahead (more at speed) and widens FOV
up to +7° with speed — flat screens only; VR never touches the camera.

## Recorded sound (ElevenLabs), with synthesis as the fallback

Every sound used to be oscillators and one second of white noise; the zone beds were filtered noise.
`audio/samples.ts` plays recordings from `public/audio/` (ElevenLabs Sound Effects v2, prompts and
licence note in `assets/audio/provenance.json` — **commercial use needs the account to have been on
a paid plan**): four landing families (dirt / leaves / snow-ice / hard, two variants each, random
pitch ±5 %, pitched down and louder with impact speed), the tag, and five 20 s seamless beds.

- A zone's `ambience` kind is **not** a place: the outback flat is declared `jungle`. `loopFor(levelId,
  kind)` picks the bed per map, so `AudioSystem.setLevel` must be called (GameClient does it in
  `updateZone`). Only the current map's beds are fetched.
- Generated files arrive with up to 0.41 s of leading silence and levels 25× apart; `measure`
  trims and levels at decode, so a regenerated file needs no hand editing.
- The sound-effects model defaults to ~1–2 s clips. Beds need `duration_seconds` and `loop: true`
  set on the flow node (`creative_update_node`) — the prompt text alone does not lengthen them.
- Missing or undecodable files fall back to the synthesis; water and metal landings stay synthesised.
- Measured in the built game (jungle practice, 8 s hopping): 12 files fetched 200, 2 recorded beds
  and 21 recorded landings started.

## Every Meshy prop shipped with holes, and boulders were grey balls

**A Meshy file is not one surface.** Every UV island is its own set of vertices, so a rock arrives
as ~400 patches that only look joined. `props.py`'s `_clean_loose` (separate by loose parts, drop
anything under 8 % of the biggest) read those patches as floating specks and deleted them.
Measured per source file: banner **34 %** of its faces, tree-1 23 %, ledges 16–17 %, logs 8–12 %,
every rock 7–8 %, mushroom-2 21 %. The banners had lost their finial, crossbar caps and tassels;
the decimator then collapsed each patch on its own, so a rock cut to 320 triangles came apart
into shards (seen in a render, not a number). `_weld` merges the seam copies first: every rock,
log, ledge and banner is **one piece**, nothing is dropped, and the prop set went 2.0 MB → 996 KB
because vertices are shared. `keep_fraction` is 2 % now — welded vine leaves are real separate
pieces at 3.4–12 % of the vine, and 8 % would delete half of them.

**Boulders:** 190 rock sphere colliders (144 on the glacier) were drawn as smooth icosahedra, and
169 of them *also* had a rock prop drawn through them by `LevelBuilder.rocks`. With models,
`upgradeRockSpheres` draws each as `rockball-N` (the same Meshy rock at 320 triangles, built by
`props.py`'s `LOW_VARIANTS`), stretched by `fillUnitCube` to the collider's own extents so its top
is the sphere's top — a player stands on what they see — and the co-located rock prop is skipped.
Without models (no `AssetLibrary`) nothing changes: the ball stays and the prop is what reads as a
rock. `LevelRenderer.rocks.test.ts` pins all three halves, each mutation-tested.

An `IcosahedronGeometry` clones as an `IcosahedronGeometry`, so a test stub built from one is
counted as the ball it replaces. Build stubs as plain `BufferGeometry`, as `GLTFLoader` returns.

## World effects existed nowhere

No event produced anything on screen. A landing, a punch connecting, a freeze bolt, a tag: sound
and (local player only) a haptic pulse, and the ground never reacted. `render/Effects.ts` is the
whole FX layer: two `THREE.Points` (soft/normal-blended and glow/additive), fixed typed-array
pools, so every particle in the game is **two draw calls** and nothing allocates per burst. Driven
from `GameClient.handleEvents` for **every** player's events, culled past `FX_RANGE` (70 m), thinned
to 0.6 where `foliageBudget < 160` (low tier, headset below high).

- **Point size is a true world diameter**: the shader multiplies by `projectionMatrix[1][1]`,
  which three.js's own `scale / -z` attenuation omits — without it "0.3 m" is 0.3 m only at 90° FOV.
- **Dust is paler than its ground, and grit alone is invisible.** Both measured in a render: red
  dust coloured like red earth vanished into it, and 7 cm rock chips were a few pixels at 7 m. Each
  surface is a `puff` (soft cloud) plus `chips` layer; a test holds every dusty material's puff
  lighter than `MATERIAL_COLORS` for its ground.
- **A landed projectile reports twice** (Measurement hazards): `WorldEffects` keys `gadgetHit` by
  shooter/victim/gadget per tick and bursts once.
- `rockball` geometry needs `computeVertexNormals()`: the collider material blends its triplanar
  normal map by the vertex normal and falls back to "up" without one — every rock lit as one flat
  top, white in the lab and **black in the game's canyon**. Found in a real-game screenshot.

## Photographed skies (Poly Haven, CC0)

The sky was a flat `level.skyColor` and the environment a two-colour gradient (`sky.ts`). Each map
now loads one Poly Haven *pure-sky* HDRI (`render/hdriSky.ts`, `public/sky/`, 1.1–1.5 MB each,
only the current map's is fetched, skipped on `textureDetail: 'none'`): background, PMREM
environment and fog colour, with the gradient kept until the file arrives.

- **The panorama is turned to our sun, not ours to it.** `analyseSky` finds the brightest texel and
  `skyRotation` sets `scene.backgroundRotation`/`environmentRotation` so it sits on `SUN_OFFSET`'s
  azimuth; three.js negates that Euler before use, and the test replays the negation. Elevation is
  not matched (tilting a photo tilts its horizon): the photos' suns are 29–48° against our 34.6°.
- **The sun is clamped to `SUN_CLAMP` (24) before PMREM** — the directional light carries the sun,
  the environment carries the sky; unclamped, every surface would be lit by the sun twice.
- **Fog is the horizon's hue capped at luminance 0.5.** Measured horizons: jungle 0.47, glacier
  0.48, outback **0.92** — fogged to that, the outback's walls went near-white while its ground
  contrast had actually risen (lower-half std 0.095 → 0.108). Measure before "fixing" contrast.
- **Unity Asset Store and Fab (Epic) Standard-licence content cannot ship here**, read from the
  licences themselves: Fab requires that you "restrict end users from extracting" the content and
  forbids it in level-editing tools; Unity licenses assets only "as an embedded component". A web
  build serves raw files. Fab's CC0/CC-BY listings are fine but need an Epic login to download.

## Photographed surfaces (ambientCG, CC0)

Eight surfaces — dirt, rock, stone, sand, wood, snow, redEarth, redRock — are photo-scanned PBR
sets now (`render/photoSurfaces.ts`, `public/textures/<material>_{color,normal,orm}.jpg`, 512², ~2 MB
for all nine, only a map's own surfaces fetched, not precached). Water, metal and foliage stay
procedural, and so does **ice**: every ambientCG ice scan is a fractured mosaic, and on the
glacier's 20 m walls and rink it read as swimming-pool tiles in a real game frame (Ice003 shipped
for one commit). The procedural set is still the first frame and the fallback: `createSurfaceMaterial`
registers each material on its cache entry and `adoptPhotoSet` swaps the textures into every one
when the files arrive — same slots, so no recompile — and a missing file leaves the procedural look.

- **Regraded offline, not shipped as downloaded** (the packing script lives in the session scratch,
  the rules in `photoSurfaces.ts`): each channel's mean is moved onto the procedural set's mean, the
  palette every map's fog, exposure and dust were measured against, keeping the photo's detail.
  Roughness means were moved too — measured 0.1–0.4 lower than the tuned sets (dirt 0.57 vs 0.94),
  which reads as wet ground under a photographed sky.
- **Neutral surfaces take only their brightness from the palette.** Rock, stone and snow are graded
  by luminance and keep the photograph's own hue. Per-channel matching dragged Rock030's warm grey
  granite onto the palette's cool blue-grey, and on the jungle's 30 m cave walls it read as blue
  marble (fixed-camera A/B). Coloured surfaces (red earth, red rock, dirt, sand, bark) still match
  per channel, because their hue *is* the map's identity.
- **Low-contrast scans read as flat colour at play distance.** Ground088 (luminance std 0.025) left
  the outback's biggest surface featureless in a fixed-camera A/B; Ground067 (0.051) replaced it.
  Compare candidates graded, side by side, before packing one.
- **Normals are GL-convention uploaded with `flipY`** — the same meaning as the procedural
  generator's unflipped `(-dh/du, -dh/dv, 1)`, so the triplanar whiteout blend reads both alike.
- A random spawn makes in-game A/B frames incomparable (two runs, two different places). The
  fixed-camera probe page (`probe-surfaces.html`, untracked, `?photos=0|1`) is the comparison.
- Adobe's connector is Photoshop/Express-class tooling, not Substance 3D, and Substance 3D Assets
  would need its licence read against a web build's extractability first, the same test Fab and the
  Unity store failed.

## Ground stopped tiling, and ice stopped being a swimming pool

Asked for ground, ice and the rest to look like the real world (`Gerçek dünya gibi olsa`). Judged on
the fixed-camera probe (`packages/client/probe-surfaces.html`, untracked; `?wide=<material>` lays one
material over a 160 m floor with a 22 m wall, `&view=high` looks down from 30 m), before against
after:

- **Every surface was a grid.** One 3–6 m tile repeated across an 80 m floor is a lattice the eye
  finds at once. At the full tier (`TRI_VARIED`, world materials only, never props) each map is read
  as laid *and* turned 38° and offset at the **same** scale, crossed by a world-space noise (9 m),
  with a third read at 3.4× scale taking over from 18 to 55 m, and a broad 41 m / 13 m brightness
  swell. The second read at a *larger* scale was tried first: its coarser grain showed as blotches
  of a different material. Cost is paid for by reading the packed ORM texture **once**: it was read
  three times (roughness, metalness, occlusion), nine fetches a pixel for one texture.
- **Ice read as the light on a pool floor.** Ridged fBm creases follow the contours of smooth noise,
  so they wander and loop. Ice is now a clear blue, glossy sheet (`shade` writes colour and roughness
  directly), with open fractures from `worleyEdge` (cell edges run straight and meet at angles,
  masked so they stay lines, not a pavement), and bubbles.
- **Frost cannot live in the tile.** Put there first, the glacier came out stamped with the same white
  cloud every six metres — the largest feature a surface has is the one that shows its period. It is
  laid in world space by the shader (`TRI_FROST`, ice only), warped so its edges wander, mostly on
  what faces up, matte, and it flattens the normal (frost fills the cracks). Ice walls get faint
  horizontal layers. A pattern on a wall uses `triPlace` (along the wall, up it): the first version
  folded height into x/z and smeared it diagonally into camouflage stripes.
- **The seam test was wrong for thin lines, not the ice.** It held the seam row to 1.6× the mean
  adjacent-row difference; a fracture running along the seam put it at 15.1 against an interior
  median of 5.9 and interior worst of 14.9, while the field is periodic to floating point. The seam
  is now held within the interior lines' own spread as well.
- **Poly Haven `snow_02` (CC0) was tried and rejected**: regraded onto the palette, its footprint
  shadows read as ink scribbles. Snow stays `Snow006`. Poly Haven has no ice texture.

Six mutations, each caught by its own test (`surfaces.test.ts` patches three.js's real standard
shader source in node): no `TRI_VARIED`, ORM read per channel, frost on nothing, ice without
`shade`, an unperiodic term in the ice, and `worleyEdge` taking the nearest point twice.

## Trees were posts with planks nailed round them

Seen in a real game frame: every jungle branch was drawn as the box it collides as — 56 × 36 cm,
square, flat-ended — and every trunk as an eight-sided post. `LevelBuilder.tree` marks branches
`drawAs: 'branch'` and `LevelRenderer.buildBranches` draws them as one instanced mesh of oval boughs
inscribed in their boxes (`branchMatrix`): the top is the box's top where the branch leaves the
trunk, tapering `BRANCH_TAPER` towards the tip (2.7 cm lower there), and carried `BRANCH_ROOT` back
into the trunk — a flat end against round bark left a ~7 cm gap either side of every branch.
Collision is untouched, so no map `version` moves. Trunks (every collider cylinder) have twelve sides.
`LevelRenderer.branches.test.ts` puts every vertex of every drawn branch into its box's frame; four
mutations (no root, round instead of oval, not marked, root extended outwards) each fail it.

## Planted strides: every walking animal's feet stay where they land

Roadmap item A2. Measured first: every non-bounding walk and run slid its lowest foot at about the
body's speed, 1.9–2.4 m/s in a 2.4 m/s walk and up to 7.7 m/s in a 7 m/s run. Now, driven through
three.js the way the game drives it, every walking animal's down foot moves **0.01–0.09 m/s**
(median) from 1.5 m/s to the 7.2 m/s run, and a stance slides **0–7 mm** in all, mostly under 2.
`Avatar.gait.test.ts` holds both, plus cadence, landing speed and footfalls, for every shipped
animal at 1.5 / 2.4 / 4 / 7.2 / 9.7 m/s (9.7 is the sprint: `maxSpeed` × `sprintMultiplier`).

**The generator** (`characters.stride_gait`) keys the stance by IK: toes held while the body
passes over them, a Hermite swing, the body lowered as far as the stride needs (the sculpts stand
with straight legs). Three things it needed beyond the parked patch:

- **The foot is held across the body, not only in the side view.** The planar IK left the third
  axis free, and a leg whose pitch axis is not straight across carries the foot sideways as it
  swings: a running human's planted foot was still to 0.05 m/s along and moving **0.5 m/s across**.
  `_solve_leg_3d` adds the thigh's splay (local Z) and the foot's turn, solved by damped least
  squares. Plain Newton oscillated near full reach (the dragon's run, splay jumping 0 ↔ −8°).
- **Only while the foot is down.** Holding the line through the swing asked the dragon for 60° of
  splay at the top of its stride and still missed by 2 cm. `hold` is 1 in the stance and eases to 0
  mid-swing and back.
- **Reach counts the sideways offset** (`across`). It changes the planned stride 28 times across
  the roster. The build refuses an ankle 2 mm off its plan or off its line in a stance, and toes
  that slide 6 mm in one; without the foot's turn, wolf, fox and dragon fail at 7–9 mm.

**The client** (`Avatar.ts`) places the stride rather than playing it:

- `measureGait` reads each gait's stride and flights out of the clip. Its ground is the stance's
  height (a quantile), not the lowest the foot goes: the fox's back paw dips 9 mm under the stance
  just after lift-off, and measured from that dip the whole stance was "off the ground" and the
  walk read as null. A foot within 12 mm of landing counts as down (`GAIT_NEAR`), so the landing is
  played by distance like the stance it starts. Without it the median landing speed roughly doubles
  (human at 9.7: 2.9 → 8.4 m/s).
- `plantedBlend`: the idle is gone by 0.9 m/s and the walk turns to the run over 0.8 m/s from
  `plantedRunStart`, the speed where the walk would pass `WALK_CADENCE_MAX` (2.2 strides/s). The
  old long ramps slid a planted foot by the other clip's share: 0.65–0.87 m/s at 1.5, and a penguin
  walking to 2.4 m/s took fourteen steps a second.
- `plantedRate`: the stance is divided by the gaits' strides **weighted as drawn**. Averaging their
  own rates moves the blended foot faster than the body by the gap between them.
- `advancePlanted` integrates piece by piece across flight edges. Stepped whole, a sprinting
  penguin moved a tenth of a cycle a frame, jumped most of each 0.12 s flight on entering it, and
  its "planted" foot moved at 9.65 m/s.
- The run's touchdowns are footfalls (`GaitCycle.touchdowns`): the walkers' runs had no thump and
  no dust. Not the walk.

Seven client mutations, each failing its own test: rates averaged, ground at the lowest, no landing
rule, one step a frame, the old blend, walking to `WALK_FULL`, a silent run.

`animal-motion.test.ts` asked the run to lift the hips 2 cm above standing; a planted run is
crouched by design, so it now asks for the bounce within the run (2.0–6.9 cm measured, > 1.5 cm
required). Restoring the old root-location bug no longer reaches that test: the generator refuses
the model first, its ankle 5 cm off the plan.

**Measuring a foot.** At a sprint a short-legged animal's stance is over in 8–16 ms (2–4 frames at
240 Hz) and the flight lasts the full 0.12 s with the next foot descending through it. A
quantile-based "ground" then lands on that descending foot and reports body speed as slip. Detect a
down foot as the lowest it goes with near-zero vertical speed (as `Avatar.bound.test.ts` does), and
judge sprints by how far a stance slides (0.1–0.3 mm), not by its rate (0.12–0.23 m/s).

**Not done, and next:** short-legged animals (run stride under 0.5 m: penguin, panda) land at about
the body's speed at a sprint, 11 m/s for the penguin whichever way the landing is played. The bound
solved this with a swing drawn back to a fixed match speed (`BOUND_MATCH_SPEED`); the stride swing's
`match` is a share of the ground speed in clip units, and the flight is played by time, so it does
not carry over. The test asks landing speed only of long-legged runs, and says why.

## Loose balls you can kick, catch and throw (Escape Simulator 2's lesson)

ES2's appeal is a room made of things that answer your hands; this game's VR is climbing with
your arms and there was nothing loose for them to hold — a ball was a collider-less prop you hopped
through. `@kc/core` `bodies/` is a server-authoritative `BodySystem` stepped in `Simulation.step`
after players: spheres only (`football` r 0.11, `beachball` r 0.3, real sizes), gravity 12,
per-surface restitution and rolling resistance, ball–ball impulses, sleeping when still, reset
home when lost. Placed by `LevelBuilder.lobbyToys` beside every lobby spawn (+2 on the outback
flat); `LevelDef.bodies`, types in `level.ts` so levels stay pure data. All three maps' versions
bumped.

- **Kick:** a moving capsule gives the ball its closing speed along the contact normal plus lift.
- **Catch/throw:** a rising `hand.gripHeld` within reach grabs (PC/mobile: the grab buttons, reach
  1.1 m; VR: tracked hand within 18 cm). PC throws along `aimFrom` (the gadgets' aim) at 9 m/s;
  VR throws with the **smoothed hold velocity** (`carry`, ~4 ticks) — measured, the hand's speed
  on the release tick was **0** for a 5.4 m/s swing, because opening the fingers is when a real
  hand slows. Derived server-side from hold positions, capped at 18 m/s; never a client number.
- **`closestPointOnCollider` returns "the point is inside", not "there is a contact".** Read the
  other way every resting contact was skipped, footballs sank into the floor slab and escaped out
  of its underside (−3.89 m on the jungle). The settle test catches it.
- **Wire:** entity kind `body` (**`PROTOCOL_VERSION` 4**), its gadget byte a `BodyKind`. Balls are
  **delta-encoded** (only ones that moved since the baseline) and `NetClient` keeps the rest —
  whole-every-frame took an idle 16-player frame from 58 B to 94 B against the < 70 B budget.
- **Client:** `render/Bodies.ts`, one `InstancedMesh` per kind (2 draw calls), rolled from
  consecutive positions (no spin on the wire). `bodyHit` (`kick`/`catch`/`throw`/`bounce`) drives a
  pitched-up knock, a light haptic for your own touches, and dust on bounces.

## Roo Ball, and the hill nobody could see

**King of the Hill's ring was never drawn.** It existed only as a `checkpoint` event with
`data: 'hill'` — no renderer drew it, and the HUD read the data as a checkpoint *number*, so the
toast said "Checkpoint NaN". `ModeStateView.markers` (broadcast twice a second, so a late joiner
gets them) now carries mode places; `render/ModeMarkers.ts` draws the hill ring and beam, Roo Ball's
goals and its corner flags.

**Roo Ball** (`modes/rooball.ts`, id `roo-ball`, a lobby door): two teams (roles `red`/`blue`,
appended to the wire's `ROLES`), goals found on any map by `findPitch` (two spawns 22–50 m apart,
level, open ground between — deterministic, so server and solo agree), a `goal` event with sound,
haptic, HUD toast and sparks. Every number below was measured with six bots over full rounds:

- **A real football cannot be played by a kangaroo.** A kick is capsule-on-ball contact and a hop
  lifts the feet clear of a 22 cm ball: 1–4 touches a round. The match ball is `rooball`
  (r 0.55, not `holdable` — a ball you can carry is carried into the goal).
- **No touchlines, no game.** The ball rolled 30 m off the pitch into the jungle and slept there
  for 94 % of a round. Out of play (±`PITCH_HALF_WIDTH`, 3 m past a goal line, or 2 m below the
  pitch) restarts it on the centre line level with where it left — the one strip `findPitch`
  checked.
- **Bots orbited the ball at 17–21 m/s.** A bot runs flat out and cannot turn mid-hop; on ice it
  circled its objective at 10–20 m all round. `Objective.arrive` (opt-in, set by Roo Ball) makes
  `Bot.think` steer the *velocity* onto the target, brake on a large slip, and slow near it.
  **Turning it on for every mode wedged parkour racers** that the old steering never wedged
  (`navigation.test.ts`), which is why it is opt-in — and every single one of the three parts,
  disabled alone, still failed that test, so none of them is safe globally.
- **Kicks were a coin toss.** Along the contact normal alone, 51 % of kicks went towards the
  kicker's attacking goal even though 64 % were struck from behind. The kick now blends the
  runner's heading with the normal (every ball, lobby toys too), and the bot's kick cone and detour
  round the ball were narrowed/widened: 57 % towards goal, own goals 44 % → 28 %.
- Result: 367 kicks and 22 goals over six 120 s matches (`rooball.test.ts`, mutation-tested by
  disabling the steering — 74 kicks — the touchlines and the big ball).

## VR comfort: a physics bug was jolting the headset

Asked to watch for motion sickness. `rig.position` followed the capsule exactly, so every vertical
discontinuity reached the eyes in one frame. Measured with VR-shaped intents (tracked hands, stick
forward): walking the glacier produced **41 one-frame 45 cm jumps in 38 s**, jungle 84.

- **The cause was physics, not the camera.** `moveCapsule`'s auto step-up accepted any 0.45 m lift
  that did not overlap — with nothing to stand on up there. Sliding along a wall is "blocked" every
  substep, so the body was lifted beside the wall and fell back, over and over. `stepTop` now
  requires walkable ground under the lifted capsule (centre, and just past its front — at 0.8 r the
  probe missed a kerb the capsule had already touched, and it rolled up the edge to 0.42 m) and puts
  the feet *on* it: a 0.3 m kerb lifts 0.3 m. Snaps: glacier/outback 41/22 → **0**, jungle 84 → 5
  (real 18 cm steps). Also stops stepping onto 0.7 m ledges, which the old lift allowed. Every
  navigation and bot test still passes. `physics.test.ts` pins all three; the old controller fails
  all three.
- **`easeRigHeight`** (`platform/vr/comfort.ts`) eases only what the body's velocity does not
  explain (a real step) over 0.12 s, ≤ 0.6 m behind; hops, falls and climbs are shown exactly — the
  hand-climbing path produced **0** unexplained snaps, so climbing stays 1:1 with the hands. Worst
  one-frame step in a headset: 18 cm → 3.3 cm. **Landings are deliberately not smoothed**: comfort
  guidance prefers an instant velocity change to a stretched acceleration.
- **Teleports blink** (`isTeleport`, `Vignette.blink`): a respawn or a kickoff moved the world round
  a still head in one frame; now it cuts to black and fades in over 0.25 s, even with the vignette
  setting off.

## The land beyond the map

Every map is a rectangle walled by `enclose`, and above the walls there was only sky — a pure-sky
HDRI has no ground — so each world read as a yard with a fence round it. `render/DistantLand.ts` is
a ring of hills (jungle), snow peaks (glacier) or flat-topped mesas (outback) from 20 m past the
map's corner out 420 m: one draw call, ≈2.7k triangles, vertex colours only, no shadows or
colliders. It is fogged at `DISTANT_LAND_FOG_SCALE` (0.35) of the scene's density — at full density
the glacier's 0.011 exp2 fog is 93 % opaque at 150 m and the land came out as sky — and it needs a
far plane beyond the old `max(200, drawDistance × 2.2)`, so `Renderer.setViewReach` takes the ring's
`reach`. The older flat `buildBackdrop` plain under the map is unrelated and stays.

## Terrain: the jungle floor rolls, and the way into the cave was buried

`HeightfieldCollider` (`physics/heightfield.ts`) is a grid of heights, solid down to `bottom`, and
the jungle floor is one now (`LevelBuilder.terrain` + `sculpt`). Measured before it, by raycasting
the ground along the approaches: **the cave ramp was built inside the jungle slab** — every point
over it read the slab's 0.00 — so the real way into the cave was a **4 m sheer drop** at x = -62;
and the upper half of the canyon ramp was buried the same way, leaving a **2.1 m lip** at the
slab's edge. Now the ground slopes 0 → -4 through both gaps in the cave mouth (largest step
0.11 m), comes down 0 → -2.09 to meet the canyon ramp (largest step 0.18 m, the ramp's own riser),
runs the river in a bed (water and dirt at the same height used to fight for the same pixels), and
rolls up to ±0.9 m elsewhere, max 30° on the open floor.

- **Cells split on the (0,0)–(1,1) diagonal, in physics and in `render/Terrain.ts` alike.** The
  other diagonal is a different surface up to a quarter of the height difference away.
  `Terrain.test.ts` raycasts the drawn mesh with three.js against the physics; flipping the
  renderer's diagonal fails it.
- **Every fast path is tested against a slow one.** Closest point (a window of cells, capped at
  `HEIGHTFIELD_SEARCH`) and the ray (a grid walk, plus sides and underside) are compared with
  every triangle of the grid by different arithmetic, 1,600 points and 2,000 rays.
- **`sculpt(hf, height(x, z, free))`** runs after everything is placed: `free` is 0 within
  `TERRAIN_CLEARANCE` of anything built on the old plane (spawns, doors, checkpoints, balls, pit
  exits, colliders in the floor band, the footprint's edge) and 1 past `TERRAIN_BLEND` beyond, so
  relief never buries a spawn or hangs a mushroom over a hollow. Deliberate carving (the cave slope)
  is a term `free` does not scale. Props on the old plane are set down on the surface.
- **Scatter only counts a floor at the height it dresses.** "Top at or below y" let the cave floor
  4 m down count as ground for a jungle bush once the slab was gone — measured, a mushroom floating
  1.54 m over the cave slope.
- **`scatter` runs after `sculpt`** in the jungle, so undergrowth lands on the final ground.
- **The relief is seeded from the level seed** through `math/noise.ts` (integer hashing only), so it
  consumes no `Rand` and does not move the trees placed after it. The fingerprint mixes every height.
- Box-count cost tests count a heightfield as its triangles / 12; counted as one collider, the
  jungle got "cheaper" by gaining 8k triangles. It is one draw call and ~8.4k triangles against a
  measured 709k-triangle frame.

Two things the solver had never met, because boxes have vertical walls and no slopes:

- **Walking into a 60° slope climbed it** — 10 m in 4 s — because a contact resolved along a
  steep normal lifts the capsule and keeps `ny` of the speed going up. Steep *terrain* (normal y
  under `minGroundNormalY`) is now resolved as a vertical wall. Boulders and box edges are not
  touched: rolling up over a lip on an oblique contact is how the game has always played.
- **Walking up any slope flickered airborne every other tick** — the probe skipped anything rising
  faster than 0.5 m/s, and the slope itself makes you rise. Grounded last tick, the ground's own
  slope now explains `along` of rise and only the excess is a launch (a punch, a palm push). Measured
  with the real locomotion over the relief: 171 m walked, 0 airborne ticks, 1 landing event.

**What it did to the bots, measured over 16 seeds × 90 s** (A/B against the previous commit —
and note the worktree trap below): falls 0 → 0; stuck bot-seconds 14.1 % → 9.8 % (the base of
the old 4 m drop at (-64, ±24) was a trap and is gone); cave occupancy 26 % → 11 %; tags 299 → 200;
median nearest player 14.5 m → 16.2 m. The tag count per seed ranges 0–37 on *both* sides, and
changing only the physics on the old map moved 4 of 16 seeds by up to 22 each way — the chase is
chaotic, and the honest reading is that the cave stopped being a pit that cornered runners. Relief
is not the cause: without it, 145 tags; without the cave slope, 204.

**A git worktree does not isolate `@kc/core`.** `node_modules/@kc/core` is a symlink to the main
tree's `packages/core`, so a probe importing `@kc/core` from a worktree of HEAD measures the working
tree — it reported byte-identical numbers for "before" and "after". Import
`./packages/core/src/index.ts` by relative path in A/B probes. (Also: there is no `rsync` here.)

Left alone: the canyon ramp's lower steps still run into the canyon's west wall, and the corner
where its side meets the jungle's edge wall catches a bot now and then (15 bot-seconds in 16 rounds).

## Sixteen sculpted animals

All sixteen bodies are Meshy text-to-3D previews (`tools/meshy/animals.json`, `npm run assets:meshy
-- --set animals`, 20 credits each, prompts and task ids in `assets/meshy/provenance.json`), rigged
onto their own body plan's skeleton by `characters.SOURCE_MESHES`, so every clip, socket and bone
name is the plan's. Measured: 16 models 5.72 MB → 4.95 MB at 3,900 triangles each.

- **Ask for the pose the rig needs.** Legs apart and straight, arms clear of the body (`pose_mode:
  a-pose` is accepted for bipeds), tail out behind. Even so, 3 of 15 came back wrong: the deer was a
  centaur (regenerated with "four legs, centaur" in the negative), the dragon had wings the negative
  prompt refused (kept, pinned — below), and the frog's forearms are moulded onto its belly
  (`arm: None`: they ride the spine, and so do its hand sockets). Look at every one before rigging.
- **`tools/blender/landmarks.py` proposes the joints**; an entry is art data checked on a gridded
  render with the joints overlaid. It fills the mesh with 2 cm voxels by **ray parity voted across
  three axes** — "the nearest face points away" put solid cells in the air, because Meshy fur has
  flipped normals — and follows legs up from a ground slab until they merge into the body.
  Traps it hit: a **tail on the ground is a leg** to the biggest-blobs rule (the fox's brush), so
  legs are picked either side of the midline; **arms must be 3D blobs** (2D slices stopped the
  human's hand at 0.30 m of a 0.56 m reach); a **plantigrade calf reads as a knee bend**; and the
  raptor, shark, dragon, penguin and frog were measured by hand.
- **Meshy symmetry is not a mirror.** The wolf's, tiger's and raptor's legs stand a pace apart, so a
  limb is the left side mirrored *or* `{"L", "R"}` measured separately.
- **`center_y`** puts the feet over the capsule. Meshy centres the bounding box, which for the raptor
  is half way down its tail.
- **Paint is first-match rules** (`_matches`: sphere, box, capsule, plane, normal, stripes; mirrored
  unless `mirror: False`). The kangaroo's hand-written painter was converted to rules and proven
  identical before anything else changed: per material 2956 / 210 / 663 / 71 triangles, both builds.
- **`arm_rest`**: an A-pose sculpt stands at rest like a scarecrow, so the arms are posed down
  through their own weights, baked, and made the rest pose (`rest_arms`); hand sockets move with them.
- **`pins` cut faces out of the heat solve** onto one bone — the dragon's wings ride the spine. A
  membrane that thin is the singular-solve case `skin_parts` already documents.
- **Upright heads need a jaw from the nose.** Derived from the head bone, which points up at the
  crown, the jaw sat behind the face: `animal-orientation.test.ts` read five animals as running tail
  first (snout z −0.01 to −0.07). The renderer opens this bone to the speaker's voice.
- **Every rig needs `tail1`**, a stub inside the back if the animal has no tail: tail cosmetics hang
  on it and the orientation test measures the rump by it.
- **Meshy is credited.** Its free tier licenses output under CC BY 4.0, and the props had shipped
  with no credit at all; `BUNDLED_ASSET_CREDITS` names it and the animals' `credit` says so.

## Fallen logs were posts, boxes and ghosts

Every log in the game was wrong in one of three ways, and a render showed all three at once:

- **The jungle's six "fallen logs" collided as posts.** `b.cylinder(vec3(x, 0.55, z), 0.55, 3.4)`
  is a *vertical* cylinder (the only kind there is), so each was a 6.8 m pole — drawn by the
  renderer, which draws every collider, as a 4 m wooden post standing out of the log prop at its
  foot.
- **The outback's fallen gum was a box with a log inside it.** A 14 m box (drawn) and a 9 m log
  prop at scale 2.2, 2.6 m short of each end.
- **The undergrowth's 37 logs and the station's 7 had no collider at all** — a 1.4 m log you
  walked through.

`LevelBuilder.fallenLog(x, y, z, yaw, halfLength, radius, zone)` is now the only way to lay one: a
yawed box, long along its local X, marked `BoxCollider.drawAs = 'log'`. **`'log'` is no longer a
`PropKind`** — a log is solid or it does not exist. `LevelRenderer` skips those boxes and draws
`log-1.glb` fitted to them (`fitLogBody`), with a horizontal cylinder inscribed in the box until it
loads, so a player stands on what they see. Same idea as the rock spheres: the collider is drawn
as the model, never the model with a collider somewhere near it.

- **Fit by the bark, not the bounds or the bumps.** `log-1` has a knot reaching 1.03 m over bark at
  0.96, so `fillUnitCube` sank the bark inside the box; the first fit, by the highest vertex of each
  stretch, measured 1.5–11 % of the radius low and 5–21 % narrow. `fitLogBody` casts rays down onto
  the centreline and in at mid-height at sixteen stations and takes the medians: −7…+2 % on top,
  −13…+5 % at the sides, which is the log's own irregularity. `log-2`/`log-3` have root flares and
  stubs a box cannot follow and are not used.
- **Placement is measured, and refuses rather than floats.** Rays down the footprint (0.25 m along,
  five across): the log rests on the lowest ground, turned in 45° steps to lie flattest; refused
  where ground rises more than a third of its radius into it, over a drop, in water, on top of
  something standing on its ground (it stacked one log on another until that rule), through any
  solid (2-D rectangle tests against spheres, cylinders and yawed boxes), or on a site's pad —
  `LevelBuilder.sites()`, now the one list `sculpt` uses too. 30 of 37 undergrowth logs are laid.
- `scatter` takes `'log'` in its kinds and calls `fallenLog`; a refused log costs the same random
  draws, so nothing after it moves. Jungle `version` 7, outback 5; the glacier has no logs and its
  fingerprint is unchanged.

Measured with six bots × 16 seeds × 90 s, HEAD against the change: jungle falls 0 → 0, stuck
9.6 % → 7.8 %, tags 200 → 197. The outback's first 16 seeds read 264 → 195 tags with all seven
changed seeds lower — which looked systematic, so 48 fresh seeds were run: **952 → 942**, changes
both ways, stuck 16.8 % on both. The chase is chaotic; a sign test on seven seeds is not evidence.

**The glacier's crevasse wedge — fixed in version 7.** Bots spent 26 % of bot-seconds stuck, almost
all at (−38.4, −8, ±11.1): the corners of two dead-end pockets beside the top of a 12 m ramp in a
23 m crevasse, which the ramp's 7 m side walled off from each other. Mostly runners, each pressed
into a corner, fleeing a chaser in the *other* pocket who pressed into the ramp's side towards
them; and where they did meet, the role-swap tag ping-ponged — **425 of 468 tags were the same two
bots again within 6 s**, so the glacier's tag count was a measurement of the trap, not of chasing.
`routeOut` never ran for them: it only steers bots with an *objective* and no target, and in
Kangaroo Chase every bot has a target. The ramp is the crevasse's full width now (`.probe/stuck.ts`,
6 bots × 16 seeds × 90 s): 6.0 % stuck, crevasse 52 % → 15 % of the round, 39 tags of which 12
repeats. Real chases on the glacier are rare (about 1.7 a round) — that is the ice, and a separate
question from this. `glacier.test.ts` raycasts across the crevasse near the ramp's top.

## The kangaroo bounds: planted feet, a ballistic flight, and a thump

Measured through three.js on the shipped `kangaroo.glb` at 7.2 m/s, the old sine run moved the
foot nearest the ground **forward at up to 13.8 m/s** — skating — and the feet were at their
*lowest* at the top of the hop (hips 0.93 m, ankle 0.29 m): a body stretching up and down that
never left the ground. `animal-motion.test.ts` passed throughout, because it asked whether the
hips rose, never where the feet were.

`characters.bound` keys the hopper's run as a real bound: the toes planted for the first
`BOUND_STANCE` (⅓) of the cycle while the body passes over them, the heel lifting over the stance's
last third, then a parabolic flight with the feet tucked, swung forward and **drawn back to meet the
ground** (a Hermite swing matched to 5 m/s, `BOUND_MATCH_SPEED`). The feet are placed by two-bone IK
refined by Newton steps on the posed rig, because a frog's splayed legs do not turn in the side view
and the planar answer missed by centimetres. Every frame is then played and the ankle and the
planted toes measured; the build refuses a bound that slides. The tail is carried as a curve
(`TAIL_CARRY`): lifting only its root turned the part lying along the ground into a hook.

`Avatar` plays it rather than running it: the stance advances by **distance** (`advanceBound`), so
the toes stay where they landed at any speed, and the flight by **time** — the 0.258 s of a 0.2 m
fall under the game's 24 m/s². Faster is a shorter stance and a quicker cadence: 2.4 hops a second
at 3 m/s, 3.1 at 7.2. Each touchdown is a quiet recorded thump (`FOOTFALL_LEVEL`) and a puff of
dust from the ground under it, found by a raycast because a run carries no surface on the wire.
**The run had no sound at all before.** A headset player gets neither.

- **The capsule does not bound and must not.** Bouncing it needs an exception in every grounded
  rule `locomotion.ts` has (sprint, charge, jump, wall bounce, friction, step-up), bobs the camera,
  and must never happen to a VR player. The avatar shows the whole of it alone.
- **The stride is read out of the clip** (`measureBound`), never a constant: the generator shortens
  `BOUND_STRIDE` (0.6 m) to what each rig reaches on every frame — the kangaroo 0.50 m, the frog
  0.25 m. A run whose ankle is not on one height through the stance is not a bound, so the **raptor**
  (its sculpt stands mid-stride with one foot 8 cm up, legs 0.72 m and 0.67 m) keeps the old run
  with no flag saying so.
- Measured after: planted-foot slip median 0.01–0.02 m/s, worst 0.06; touchdown 0.62 / 1.38 / 4.46
  m/s at 3 / 5 / 7.2 (3.43 / 5.45 / 7.45 without the draw-back); feet 0.35 m off the ground at the
  top. `Avatar.bound.test.ts`, mutation-tested six ways (stance by time, fixed stride, bound ignored,
  sine run regenerated, no slide-to-zero, no draw-back) — each fails it.

**Every looping clip held its first frame once a lap.** Clips are keyed from Blender frame 1; the
exporter wrote their keys from 1/24 s while three.js starts a clip at 0, so every gait paused a
frame per stride and any phase read off a clip was a frame out (the bound's sweep measured 6.6 cm
off straight because of it). `export_anim_slide_to_zero` fixes it; `animal-motion.test.ts` checks
every track of every clip starts at 0. All sixteen animals were rebuilt for it, with geometry
identical as sorted vertex sets.

## The outback's apron is terrain

The frame of ground round the outback's play area was four flat slabs running to a straight wall,
and from the flat it read as a car park with a fence. It is four heightfields now (cell 4 m),
sculpted after everything else (`apronHeight`): flat where it meets the play area, swells of about a
metre — a quarter of a kangaroo, because on a map about being seen a hollow deep enough to lie in is
a hiding place — and a 4 m rise over the last 30 m to the edge, so the boundary stands on a slope.

Two `sculpt` rules had to change, and both were silent at one terrain per map:

- **Other terrain is not something built on the plane.** `sculpt` flattened ground round every
  collider in the floor band, and a neighbouring heightfield is one — so two pieces of terrain were
  each flattened along their shared seam, a straight valley neither was shaped to have (measured at
  the north/east seam: 0 m where the function asks ~3).
- **`flatEdges: false`** for an edge nothing meets but `enclose`'s cliff. The default still treats
  a footprint's edge as a feature, which is right for the jungle, whose edges meet slabs.

Jungle and glacier fingerprints are unchanged; outback `version` 6. Six bots × 16 seeds: falls 0,
tags 195 → 193, stuck 16.2 % → 16.9 %, zone shares unchanged — bots never reach the apron.

## The walls round every map are drawn as rock

`enclose`'s cliffs — runs of thin boxes 8–14 m long, each with its own random height — were drawn as
the boxes they are: a flat slab with a crenellated top, a castle wall round the jungle, the glacier
and the outback, and in view from nearly everywhere. Measured, their tops step by more than 3 m
in half a metre on every map. `enclose` marks them `drawAs: 'cliff'` (plugs, which are floor, are not)
and `render/Cliffs.ts` draws them as one mesh of carved rock per surface:

- **Carved, never built out.** Faces only move *into* their box, so the rock never stands in front
  of what you collide with. At most a third of the wall's thickness: `enclose` leaves slivers 1 cm
  wide at the ends of runs, and a full-depth carve went through one and out the far side.
- **Never lower than the wall.** The crest only rises (`CREST`, 2.5 m ragged edge) over a skyline
  that follows the tallest wall nearby and falls away at most `SKYLINE_FALL` (35°) — no steps. Rock
  below the box top would leave an invisible wall above the visible one.
- **Joins are flush.** Carving fades out at each end of a face; carved right up to a join, the next
  wall's uncarved end stood proud of the hollow and every join showed as a thin vertical fin. Rows sit
  at fixed *world* heights, so two walls side by side share their edge's vertices.
- Wound so (along × up) is outward, and checked by raycasting front faces only — a face wound
  backwards is culled and the ray goes through.

Cost: +6k / +13k / +17k triangles (glacier / jungle / outback) and one draw call per map; the test
holds each under 40k. Collision is untouched and so are the fingerprints — no version bump. The
distant land's "clears the walls" test now measures against the drawn crest, not the box tops.

## Steam and Epic: Coming Soon, and the twelve months after it

`npm run pack:pc:listing` draws both stores' art; `docs/PC_LISTINGS.md` has the copy;
`ROADMAP.md` → "The next twelve months" is the dated plan. Three things found doing it, and
each one would have shipped:

- **A Steam or Epic player could not meet another player** — each install played on its own
  `127.0.0.1`. Fixed in code; see "The PC build played alone, and forgot its player every launch".
  What remains is a hosted server to point it at, which is the account holder's.
- **The Meta long description was 27 characters over Meta's limit**: 1527 against 1500, with
  "1424" written beside it. It also said "up to sixteen people per room" while the spec list
  further down said 32. `scripts/lib/copy.test.ts` now parses every fenced block under a
  `## heading` in `docs/META_LISTING.md` and `docs/PC_LISTINGS.md`. It holds each block to its
  stated limit and to its stated count, and holds every number the copy claims (modes, animals,
  worlds, gadgets, players per room, the feel band) to the code. A line break counts as two,
  because a form submits CRLF and no store says what it counts. Mutation-tested: put "sixteen"
  back, or lengthen the Steam short description, and it fails.
- **Every Meta cover drew the kangaroo in a dark box.** The keyed glyph went through
  `encodePngRGB`. That drops the alpha `keyOut` had just cleared, and `keyOut` leaves the colour
  under a cleared pixel unchanged. Measured on the square cover: (29, 58, 36) inside the glyph's
  rectangle, (42, 96, 54) just outside it. It was fixed by encoding the glyph with RGBA. Keying
  is gone now; the art reads the cut-out file instead (see "The app icon was a blot"). The PC art
  never used the icon at all: `renderModel` poses the shipped `kangaroo.glb` from its own run
  clip, on a page served with `three` from `node_modules`.

How the shared capture code behaves (`scripts/lib/listing.mjs`, used by both store scripts):

- **Hold the clock for every store capture, not only the trailer.** With the clock running at the
  fixed high tier, a 2560x1440 screenshot took 29.6 s (Playwright's default timeout is 30 s), each
  click or key waited behind a drawn frame, and the game advanced 0.1 s per frame. So "seven
  candidate frames" were seven copies of one moment. Getting into a round took 92 s. Held
  (`enterMatch(..., { held: true })`, `captureBestHeldFrame`), the menus run on an idle page,
  every candidate is 0.8 s of real play apart, and the window grows only for the frame kept.
- **Choose frames by `frameScore`, not by file size.** "The biggest PNG" ranks fine detail, and
  the most fine detail in this game is a photographed rock wall a metre from the camera. Of the
  five Steam screenshots it chose, the one staring at a canyon wall was the largest file (5.4 MB
  against 2.8–3.4 MB). `frameScore` is the spread of brightness at 96x54, where a wall is one
  grey: it gave that frame 18.7 against 31.8–54.6 for the rest.
- **Detect the round's start from the HUD timer turning into a clock**, not from the role badge.
  The badge waited for the role to leave WARM-UP, which in the Hunt it never did (next point).
- Steam capsules carry the name and artwork only. `renderCover` takes `tagline: null` for Steam,
  and the library hero is a gameplay frame with the interface hidden (`hideInterface`).
- Epic's offer images need "the product logo … in the center of the image", so they are
  `renderLogo` centred over a frame, not covers.
- Playwright's bundled ffmpeg encodes VP8 only. `pip install imageio-ffmpeg` brings a static
  ffmpeg 7 that has libx264 and AAC, and `findFfmpeg` asks each candidate for both encoders
  instead of trusting the name.

**The Hunt was played with its role badge reading WARM-UP.** The HUD's `roleLabel` was a `switch`
ending in `default: return 'WARM-UP'`, and the Hunt's `hunter` and `survivor` were never added. A
store screenshot showed it at 3:44 left with four survivors standing. The hunter was never told
they were the hunter, and the role-change toast said "You are now WARM-UP". `ui/roles.ts` is a
`Record<PlayerRole, …>` now, so a role without a badge is a type error, and `roles.test.ts` walks
the wire's `ROLES`. Mutation: deleting `hunter` fails both the test and `tsc`. The Hunt's `down`
event, which is not a role, has its own toast.

**The first full capture filmed walls.** Of the five Steam screenshots, three looked at rock or ice,
and none showed another player. The covers stood on a grey canyon wall, and four filmed trailer
shots stared at walls too. The capture had sprinted the kangaroo forward blind. Players start a
round spread across the map: measured headless with the client's own practice setup, an idle local
player had nobody within 25 m in sight for a whole 90 s round in Kangaroo Chase on the jungle and
in the Hunt on both maps. Running at the nearest player, somebody was in sight after 1–26 s in all
nine shots.

- `GameClient.captureView()` (`game/captureView.ts`) reports each other player's bearing,
  distance and line of sight (a physics ray, head to head). It is exposed as `window.__kcView`
  only when `navigator.webdriver` is set. It reads and never writes.
- `scripts/lib/listing.mjs` has `Steering`, `seekPlayers` and `playersInShot`. A candidate frame is
  ranked by the players in it first, then by `frameScore`.
- **The first drag after the mouse button goes down carries a stale delta.** It comes from wherever
  the pointer last was, about 356 px of it. Measured in headless Chromium, 100 px turned the view
  0.99 rad and 40 px turned it 0.86 rad. Those two only agree as `PCInput`'s own 0.0022 rad/px
  plus that jump. This file briefly said a drag turns 4.5× what the arithmetic gives; that was
  the stale delta read as a gain. The bad gain made the camera crawl, and four candidate frames
  in a row lost a player it had found. `Steering.calibrate` now drags twice and measures the
  second drag.
- **The stale delta has a vertical half, and it went into the pitch.** Measured on Roo Ball:
  **0.724 rad** (41° up) after calibration, so the camera sat below the kangaroo looking up a
  tree trunk, and the ball and the goals were out of frame. Every shot inherited whatever tilt
  its last menu click left. `steer` now levels the pitch too (`levelPixels`, read from
  `CaptureView.pitch`): 0.000 after twelve steps, and the same shot then had the ball, a goal,
  the corner flags and four players in it.

**The covers stood the kangaroo in front of a blurred copy of itself.** Their backdrop is a frame
of the game, and the third-person camera puts the player's own kangaroo, from behind, bottom
centre — exactly where the vertical capsule and the library capsule stand the rendered one. The
backdrop is taken with `__kcHideSelf` (webdriver only, like `__kcView`; it changes what the tab
draws and nothing the simulation knows). `pack:pc:listing -- --art` redraws the key art and
icons without re-shooting the five screenshots, which are most of a run's hour.

**Conversion Duel's badge said RUNNER under a tally of KANGAROO 3 · HUMAN 3.** The mode runs its
species on `chaser`/`runner`, and the badge and the role-change toast read the role's own name
while the tally and the headline used the mode's. `MODE_ROLE_NAMES` in `ui/roles.ts` is the one
table; `roleBadge(role, modeId)` and the tally both read it.

**Which map a screenshot is shot on is measured.** Share of player-seconds with somebody within
12 m and in sight (`.probe/close.ts`): Conversion Duel jungle 31 %, glacier 44 %, outback 26 %;
King of the Hill 43 / 71 / 62 %. The duel's outback screenshot was red earth and a speck, so the
two modes swapped maps.

**A speck counted as a player.** Candidates were ranked by how many players were in the middle of
the frame, and one 20 m away counted as much as one at 6 m: the Conversion Duel screenshot was a
field of red earth with a penguin on the horizon. `shotScore` adds nearness under the count, and a
candidate is cut early only for somebody within `CLOSE_SHOT` (12 m), or for anybody after 24 frames.

**Roo Ball's score broke across lines.** A goal flash ("BLUE SCORES — Joey · RED 0 – 1 BLUE")
wrapped in the HUD's 520 px headline with "BLUE" alone on the second line. The score is written
with no-break spaces now, as ` ` escapes: an Edit wrote the literal character the first
time, which is invisible in source and made the first mutation a no-op that "passed".

**The scoreboard printed ids, not names.** `Hud` showed `shortId(id)`: `bot0`…`bot4` in practice,
beside avatars whose name tags said Bounce and Digger, and seven characters of an account id
online. The Steam screenshots showed it. `ui/scores.ts` takes the name from the roster that labels
the avatar (`GameClient.nameOf`), and keeps the short id only for a player the roster has not
reached yet.
- **`Bot` stores its id as `playerId`, not `id`.** A probe that looked bots up by `bot.id` got
  `undefined`, skipped every `think`, and measured a round of bots standing still. Its first
  numbers said seeking never met anybody on the glacier; with the bots driven, it took 1.8 s.

**The app icon was a blot.** `icon-1024.png` was a flat orange shape drawn off to one side of its
square, and `favicon.svg` was the same shape. At Steam's 184 px app icon, and on a home screen, it
did not read as a kangaroo. `npm run icons` (`scripts/make-icons.mjs`) renders the shipped
`kangaroo.glb` from its own run clip. It writes the cut-out to `assets/brand/kangaroo.png` and
composes the four manifest icons from it. The favicon is `icon-192.png`, and the SVG is gone. It was
also in the manifest as a `sizes: any` icon, which a browser may choose over the PNGs.

- **The store scripts read the cut-out; they no longer key the icon.** `keyOut` removed the green
  by colour, which works on a flat shape. On the lit model, 12.5 % of the kangaroo's opaque pixels
  are within its reach of the green: shaded fur, and the eyes. `keyOut` had no other caller, so it
  is gone.
- The four icons are precached, and they went from 50 kB to 426 kB. That is the price of a shaded
  model over a flat shape. It is paid once, at install.

**Neither store page can be put up from here, so do not offer to "upload and publish" it.**
Epic's Developer Portal has no API for store pages: it is a dashboard behind the account holder's
own login. Onboarding means accepting the Distribution Agreement as a named person, paying $100
and passing trader, tax and payout checks. Pushing to Live makes the page public and indexable.
Steamworks is the same. Nothing that would let a session act for the account holder exists here,
and a password must never be asked for. `docs/PC_LISTINGS.md` →
"Putting the Epic page up, in the portal's own order" maps every portal step to a file or a block
of copy. For Coming Soon, choose *Launch date unknown*: *Specific* needs a release binary, and
the PC build has no online play to release yet.

**Offline, two of the three maps could not be played.** Practice played whatever map was loaded.
The only map picker was on the private-room screen, which is shown only online. So an offline
player, which today means every Steam install, could only ever play the jungle. The Game modes
screen now shows the picker as well, and `practiceLevelFor` turns its value into a map: a known id
switches to it, and anything else keeps the loaded map — `''` (nothing picked) as well as an id
this build does not know. That last rule matters because `buildLevel` falls back to the jungle for
an unknown id, which would make a stale choice look like it had worked. Restarting the round keeps
the map.

**`''` briefly meant "a different map each time", as it does for a private room, and turned CI's
`check:smoke` red.** The main menu's "Practice with bots" sends the picker's value, which is `''`
by default, so every press rebuilt the world — level (measured 0.70 s jungle, 0.51 s outback),
renderer and textures — synchronously inside the click handler, and under swiftshader Playwright's
click had not returned after 30 s. Change a map when a player asks for one, never as a side effect
of pressing Play; `practice.test.ts` pins it, mutation-tested by making `''` pick another map.

**The trailer (`npm run pack:trailer`) films the game one stepped frame at a time.** Under
swiftshader the game draws about a frame a second, and `GameClient.frame` caps a frame's step at
100 ms, so footage recorded in real time is slow motion. `timeControlSource` replaces
`performance.now` and `requestAnimationFrame`. Once held, every `step(ms)` runs exactly one game
frame `ms` later, however long it takes to draw. A callback that asks for the next frame waits for
the next step (`trailer.test.ts`; a mutation that reads the real clock fails it). The countdown
is rolled past at 1280x720 in unfilmed 100 ms steps, and only the filmed frames are drawn at
1920x1080. The score is `scheduleBar` (extracted from `MusicPlayer` so an `OfflineAudioContext`
can render it) bundled with esbuild into the page. The recorded effects are left out because of
their ElevenLabs licence. The captions live in `docs/PC_LISTINGS.md`, so `copy.test.ts` checks
their numbers.

**The first full trailer filmed rock.** Shots 1, 2, 4 and 5 opened on a canyon wall or a boulder
and mostly showed nobody; the Hunt's never found anyone in 30 s. Two causes, each measured:
filming began the moment `seekPlayers` saw anybody within 20 m, often behind the camera, which
then turns at 1 rad/s — so `frameUp` now runs and turns unfilmed until `inFrame` (within 12 m,
in the middle of the view); and the maps were chosen for variety alone, the Hunt on the jungle at
17 % close-and-in-sight against 31 % on the glacier. Each trailer shot is on its mode's best map now
(the table is in `pack-trailer.mjs`).

**Framed, then outrun.** With `frameUp` every shot opened on somebody near — and then the filming
kangaroo, holding sprint for the whole shot, overtook them within a second and filmed the empty
forest or the boulders beyond (Roo Ball: the ball and the pitch for one second of six). `pursuit`
decides per frame: run at them past 8 m, sprint past 12, stand and watch inside 6, with the gap
between as hysteresis so it does not stutter.

**`pursuit` never fired in King of the Hill, and the frames proved it.** The second take of that
shot was frame-for-frame the first: the simulation is deterministic, so identical frames meant the
keys never changed — the target stayed past 12 m for the whole shot, a bot running across the ice
exactly as fast as the kangaroo filming it, while everybody else was at the hill. `captureView`
now reports the mode's `focus` (`captureFocusOf`: the hill marker, else Roo Ball's match ball), and
`subjectOf` films somebody near and in sight, else the focus, else whoever is nearest.
**A re-run that matches an earlier one frame for frame is a measurement:** the change it was meant
to test did nothing.

**A mode where one side runs from the other films badly, whatever its average.** The Hunt's two
takes and Infection's one (40 % close-and-in-sight on the glacier, the best of the tag modes) were
each a kangaroo alone: framed on somebody, who then ran — as fast as the kangaroo filming them.
The trailer closes on Roo Ball at the outback instead (96 %; the ball is a focus everybody runs
at), and the end card's backdrop is found by mode (Roo Ball's first frame), not by position —
`taken[2]` silently stopped being Roo Ball when the shots were reordered.
Finished shots can be reordered by renaming their `shot-N.*` files: the marker carries mode and
map, so `--resume` keeps them in their new places.

**The end card's line was 21 px tall on a 1080p frame.** Stacked, `renderCover` gives the name
and the line under it 38 % of the height, and its `cqmin` units resolve against that strip. The
trailer's end card uses the side-by-side layout the Steam main capsule uses (58 px), and a tagline
breaks after each sentence — balanced wrapping alone gave "No loot / boxes".

**A bots' average does not say where the filming player starts.** King of the Hill measured 62 %
close-and-in-sight on the outback, and its screenshot there had the player start 140 m from
everybody, pinned in a rock corner for the whole capture (`seekPlayers` runs straight at the
nearest player and cannot path round a wall). It went back to the glacier (71 %), where it had
already been shot well.

**A trailer run takes about two hours, and a background job here is killed at two.** One died in
its fifth shot with nothing kept: the finished shots' videos were in `dist/trailer-work/`, but their
first frames — which the title and end cards are drawn over — were only ever in memory. Each
finished shot now writes `shot-N.jpg` and, last, a `shot-N.json` marker; `pack:trailer -- --resume`
keeps every shot whose marker names the same mode and map, and films the rest.

## A hand that jumps is not a pull (the Gorilla Tag lab's P0 gates)

The owner asked for the `godot-vr-autonomous-forge` skill. Its tooling is for Godot projects
(`forge.py`, the Godot/XR project audits, a Docker runner) and does not apply to a three.js/WebXR
game; nothing was ported and no paid model was called. What does apply is its Gorilla Tag lab:
P0 gates for arm locomotion (no thrust from a tracking discontinuity, no fling from a turn, the same
motion at 72–144 Hz, two hands not doubling speed, the server bounding what a client can claim)
and `scripts/vr_locomotion_replay.py`, a JSONL invariant checker. Each gate was measured on this
game's own `stepPlayer` (`.probe/gt-*.ts`, `.probe/stroke.ts`, `.probe/snapdrop.ts`, untracked)
before anything changed:

| gate | before | after |
| --- | --- | --- |
| 0.5 m pose jump while holding a wall (a controller back from lost tracking) | 30 m/s for a tick; let go then: **19 m** up | nothing moves |
| 30° snap turn while holding on, then let go | 22.9 m/s lurch, kept | 0 |
| hand closes 0.2 m short of a wall | body yanked 0.2 m in one tick (12 m/s) | 0 |
| modified client, hand yanked 0.55 m a tick along a wall | **17.3 m/s** (fast human 5.1, run 7.2) | 0 |
| best spoof left (just under a pose jump) | 9.1 m/s | 9.1 m/s |
| release speed of a steady 2 m/s pull, 72–144 Hz vs 60 | up to 21 % off (42 % at 90 Hz) | under 10 % |
| two hands vs one, same pull | 1.3× on the first tick, then equal | equal from the first tick (see "Two hands were a spring") |

The replay tool on the same scripted session (hang, pull, re-reach, 0.5 s occlusion, snap, let go;
`--max-reach 2.0`, this game's envelope, `--max-speed 12`): before **fail** — `SPEED_LIMIT` ×3 at
the re-reach, the tracking return and the snap, `TRACKING_LOSS_MOVEMENT` ×1, peak 30 m/s; after
**pass**, peak 9.2 m/s (a free fall).

The rules, all in `locomotion.ts`:

- **A pose jump** (`HandState.jumped`) is a tracked hand that moved relative to the body faster
  than `maxHandSpeed` in one tick, or one a turn faster than a head turns (`HEAD_TURN_LIMIT`,
  720°/s) carried more than a centimetre. Its velocity reads zero and an anchored hand re-grips
  where it now is if a grabbable surface is within `handGrabRadius`, else lets go. Measured in
  world axes against the body (`stepAgainstBody`), not `localVelocity`: the body frame turns with a
  snap, so a snap is invisible there. A jump only ever removes motion, so a client cannot use one.
- **A grab anchors where the hand closed**, not on the nearest surface point. The surface only
  decides whether the grab counts.
- **`maxHandSpeed` replaced `maxHandCorrection`** (0.55 m a tick = 33 m/s). It caps the body's
  hand-driven speed too, and is `HUMAN_HAND_SPEED` (12), the same constant `DEFAULT_COMBAT.maxSpeed`
  now reads — one number for what a hand can do.
- **Letting go keeps the mean of the last `PULL_WINDOW` (6) hand-driven ticks** (`PlayerState.pull`;
  jump ticks are not recorded; respawn clears it). Besides the refresh rate it fixed the stroke: a
  0.3 s eased stroke released at its end kept −0.28 m/s (the hand was already stopping, which is
  when a real hand opens) and keeps 1.10 now. A 0.2 s flick released early lost 13 % (4.39 → 3.83).

**A snap turn can drop you, and that was chosen.** Holding a wall: 15° and 30° (the default) hold
30 of 30 hand placements; 45° holds 18, 90° holds 6 — the turned hand is no longer near the wall,
which is also where the player sees it. The alternatives were measured or reasoned out: orbiting the
body round the old anchor is the 22.9 m/s lurch, and keeping an anchor the hand has left lets snap,
pull, snap, pull walk a player across open air.

**The lab's 5 % for 72–144 Hz is met now**: see "A headset's frames are not the simulation's ticks".
**Room-scale head penetration is covered now**: see "A head leaned into a wall saw through it".

**Tracking loss is left as a frozen pose.** `VRInput` sets `tracked` from connect/disconnect only;
three.js keeps a lost controller's last `grip.matrix` (and sets `visible = false`). Holding through
an occlusion is what that gives, and the return is now a jump. Reporting it untracked would drop
the anchor instead — a fall every time a hand leaves the cameras' view while climbing.

**The tuning panel showed four hand sliders on PC that moved nothing.** `pushForce`,
`handGrabRadius`, the pull limit and `handTwoHandMultiplier` are read only by tracked-hand code, and
PC, mobile and bots send `hands: null`; a test pinned the opposite claim. `tuning.test.ts` now runs
a handless player through sprint, coast, hop, climb and launch at each slider's two ends and
requires `vrOnly` exactly where the runs match (mutation: friction marked VR-only, or `pushForce`
unmarked, fails it).

Mutations, each failing its own test: no pose-jump rule (3), anchor on the surface point, the old
0.55 m limit, release keeping the last tick (2), re-grip keeping the old anchor, the jump test blind
to turning, no turn-rate rule (the 15° case).

## The store kit: art goes stale silently, and lives only in the container

Asked to prepare the Steam and Epic Coming Soon files (`Steam ve epic games coming soon dosyalarını
hazırla`). The art already existed — and was two weeks behind the game: shot on 2026-10-04, before
tree boughs, the ground and ice rework, the water fix and planted feet. Nothing said so. And it is
gitignored (`packaging/*/listing/`) in a container that is thrown away, so the owner had no copy.

`npm run pack:pc:kit` (`scripts/pack-pc-kit.mjs`, maps in `scripts/lib/kit.mjs`) copies the art into
`dist/store-kit/{steam,epic}/` in folders numbered in portal order, cuts the paste-ready `.txt`
files from `docs/PC_LISTINGS.md`'s blocks with the same parser `copy.test.ts` uses, writes a
`CHECKLIST.md` from that doc's own sections, and zips each. It **refuses** a missing file and
**warns** for every file older than the last commit touching `packages/client`, `packages/core` or
`assets` — measured, it named exactly the two trailer files while the trailer was being re-filmed.
`copy.test.ts` holds every heading the kit names against the doc (mutation: renaming one fails both
stores). **The first kit was lost before it reached anyone**: built on 2026-10-18, it sat in `dist/` and
`packaging/` of a container that was reset before the zips were sent. Send the zips the moment they
are built; a container is not storage. `PC_LISTINGS.md` now has the Steamworks steps too, read from Valve's docs on 2026-10-18:
review 3–5 business days, submit 7 ahead, page public ≥ 2 weeks before release, **21 days** from
paying the app fee to release, tax verification up to 30 days.

## The PC build played alone, and forgot its player every launch

Steam and Epic installs serve the game from a server bundled into the app (`main.cjs`), and the
page played on whatever served it, so every install was its own world. Now that server writes
`<meta name="kc-online-origin">` into the page (`KC_ONLINE_ORIGIN`, packed in by
`pack:steam --online <origin>`), and the page (`net/servers.ts`) plays there if `/api/health`
answers **with this build's `PROTOCOL_VERSION`**. Otherwise it plays on the bundled server, and the
menu is the offline one with the reason on it (`fallbackNotice`): server rooms have no bots, so
"Play" there was a room nobody would ever join. `npm run check:crossplay` (CI, browser job) puts a
PC page and a browser player in one room, then kills the hosted server and watches the PC page
fall back in ~0.7 s.

- **The backend is the server's setting, never the page's.** A URL parameter naming it would let a
  link point a player, and their microphone, at a server nobody moderates. And a page whose server
  named nobody is not probed at all — the browser build pays nothing.
- **A loopback origin is always allowed**, even under `KC_ALLOWED_ORIGINS` (`origins.ts`, one rule
  for CORS and the socket). Restricting origins stops *another website* driving the server; a
  `127.0.0.1` page is software on the player's machine, which could connect with no Origin at all.
  Mutation: dropping the allowance turns the PC page's health probe into a CORS failure and the
  check reports the fallback.
- **Sessions are keyed by server** (`sessionKeyFor`): a token only works where it was issued, and a
  PC build has two. The page's own server keeps `kc.session.v1`, so no web player is signed out.
  Keying them made a new regression, found reading the diff: a name but no session *for this
  server* went to the name screen, so a player who once fell back was asked for their name again.
  A saved name now creates the session itself; `check:crossplay` asserts no name prompt and one
  session per server after the fallback.

Doing it found the worse bug. **Every Steam launch made a new account.** `main.cjs` asked the OS
for a new port each launch, and the port is part of the origin, so storage started empty: measured
over three launches with one persistent profile — asked for a name 3 times, **3 accounts** on the
bundled server, service-worker cache 1.9 → 3.7 → 5.6 MB. And a stable port alone would not have
fixed it: the server was also given a **new random `KC_SESSION_SECRET` each launch**, so the kept
token was signed with a key the next server did not have. Now (`@kc/shell` `launch.ts`):

- The last port used, else 21787–21796 — under both OSes' ephemeral ranges, clear of Steam's
  27015–27050 and of 8787. Only a fixed port is saved; saving the OS's own last-resort pick would
  send every later launch to an origin with nothing in it.
- The secret is generated once, kept in `userData/session-secret` (0600).
- One instance (`requestSingleInstanceLock`): a second would get another port and a stranger's menu.
- **The server exits when the launcher does** (spawned with an `ipc` channel, `disconnect` →
  shutdown). An orphan from a crashed launcher kept the port, the next launch moved to another, and
  that is a new origin again — measured by the mutation: "the launch after a crash is still on the
  same origin" fails along with the orphan check.

`npm run check:shell` (in `verify` and CI) runs the real `main.cjs` under a stand-in Electron
written to a scratch `node_modules` — `app`, `BrowserWindow`, `dialog`, `Menu`, `shell` with only
the methods it calls — twice, with one user folder. Four mutations, each failing its own line: OS
port every launch, random secret (`HTTP 401`), no IPC channel, origin not passed. **The launcher's Help → Credits & licences did nothing.** It dispatches `kc:credits` into the page
and nothing listened; `executeJavaScript` succeeds either way, so no error anywhere — and that
screen is where the CC-BY authors are named. `main.ts` listens now (measured in a browser: the
event opens Credits from the menu and mid-practice), and `launcher-events.test.ts` reads every
`new Event(…)` out of `main.cjs` and refuses one with no `addEventListener` in the client
(comments stripped). It asserts it found `kc:credits` first, so a regex that matches nothing cannot
pass as "every event is handled".

It packs into its
scratch folder with `pack:steam --out`, because a copy with a test origin must never sit in
`dist/steam-app` — and running it there, outside the repo, is what found the missing `ws` (see
"Steam needs no origin" → Correction).

## Turning was a punch, and a cheat's punch had no ceiling

Phase 1's first item, and the measurement for it found a worse bug than the one it was looking
for. `combat.ts` took punch speed as the hand's world speed less the body's. Turning swings a hand
held still through an arc, so **turning was punching**: beside an opponent, punch button never
pressed, a PC player flicking ±90° landed **58 hits / 740 damage in 20 s** (37 dps, more than the
cheat below). A steady 480°/s mouse turn landed 26, 720°/s landed 66, and a VR snap turn with the
hands out landed 58. The control — the same flick with the opponent 3 m away — landed 0.
This is also what the "1056 threshold crossings while hopping" in the punch-cue section were:
bots turn while they hop.

The obvious fix — speed in the body's own frame (`HandState.local`/`localVelocity`) — is wrong
for VR on its own. Tracked hands arrive relative to the *head's* yaw, so a fast glance with the
hands held still in the room moves them through that frame. `punchSpeedOf` takes the **smaller**
of the two frames: each frame mistakes a different non-punch for a punch, and a real punch is fast
in both.

It is capped at `maxSpeed` (12 m/s), and `speedFactor` stops at 1. The config always said damage
"scales with speed up to `maxSpeed`"; the clamp let it reach 1.4. Hand *positions* are not
limited — that would slow VR throws and grabs. Only what a hand's speed is worth is limited.
Measured, Boxing, toe to toe, 20 s, damage per second:

| input | before | after |
| --- | --- | --- |
| PC button | 11.3 | 11.3 |
| honest VR jab, 6 m/s | 12.5 | 12.5 |
| fast honest VR jab, 10 m/s | — | 20.8 |
| hand teleported each tick (cheat) | 34.8 | 24.9 |
| flick / snap turn, no punch | 37.0 | **0** |

A cheat is now at most a perfect human. That is the honest bound: no rule on positions can tell a
flawless 12 m/s puncher from a client claiming to be one. (Since "A hand that jumps is not a pull",
the teleported hand in the table lands **nothing** — it is a pose jump — and the bound applies to a
spoof that stays just under one: `simulation.test.ts` holds both.) Doing better is the statistical
detection in roadmap Phase 12.

A hand that gains or loses tracking is a pose jump like a respawn, so it snaps `prevWorld` and
`prevLocal` too. A flickering controller inside an opponent's head was otherwise a punch a tick.

`simulation.test.ts` → "punch speed" covers each case. Four mutations, each failing only its own
test:
- world speed only (the old rule): the PC flick and snap-turn tests;
- body-frame speed only: the head-glance test;
- no cap: the spoof test;
- no snap on a tracking change: the controller test.

Probes: `.probe/punch.ts`, `.probe/flick.ts`.

## A 90 Hz headset was held to 72

Phase 1's third item. `VR_DISPLAY_HZ` (72, a Quest's default) was the only display rate, so every
headset was judged against it. PC headsets run at 80–144 Hz and a Quest can be set to 90 or 120.
Concretely, a 90 Hz headset holding 60 fps reprojects every third frame, and the governor passed
it: 16.7 ms against 72's threshold of 13.9 × 1.35 = 18.75. Against its own 90 Hz, the threshold
is 11.1 × 1.35 = 15.0, and it drops a tier.

`displayRateOf(session.frameRate, meter.rate())` gives the rate to hold. `VRInput.updateTracking`
hands it to `Renderer.setDisplayRate` every XR frame, and the governor holds
`max(profile.targetFps, displayHz)`.
- **The session's own rate wins** where the browser reports one (the WebXR frame-rate API).
- **Otherwise the frames are the evidence, read from the fastest ones.** The *average* interval is
  the game's rate, not the display's, and a game that cannot keep up reads as a slow display — the
  very failure this exists to catch. So `FrameRateMeter` takes the 10th-percentile interval and
  only believes it if it lands within 4 % of a rate headsets ship at (72/80/90/120/144). A game
  reprojecting at 45 Hz reads as no rate at all and holds the floor.
- **Never below 72**, whatever is reported.
- **Nothing asks the headset to change its rate.** 72 → 90 on a Quest costs a quarter more GPU
  time against a budget measured at 72. That trade needs a real device, not a default.

`displayRate.test.ts` and `session.test.ts` cover it. Four mutations, each failing only its own
test:
- not wired into `VRInput`;
- no 72 floor;
- the average interval instead of the fastest;
- no snapping to known rates.

**The fake renderer in `session.test.ts` has no `rig.rotation`.** Entering and leaving a session
never needed one, but `updateTracking` turns the rig. A test that steps tracking must add it, or it
throws and every mutation "fails" for the wrong reason, which is what happened first.

## The hunter is no longer sent who they cannot see — and far players stopped blinking

Phase 1's second item. In the Hunt the server sent every survivor to the hunter, and 56–77 % of
those were out of sight, so a wallhack was a renderer change. `sim/concealment.ts`
(`concealedFrom`) now decides who a client is not sent. The mode declares who counts as an
opponent (`GameMode.conceals`); only Hunt does, for the same pairs as `canDamage`.

**The rule is generous on purpose.** Withholding someone the screen could legitimately show is
worse than the leak: they pop out of a view they were standing in.
- **Within `CONCEAL_GRACE` everyone is sent.** It is `VOICE_FAR` (22 m): a voice carries that far,
  so the position is not a secret. Measured, only 4–8 % of hidden pairs are that close.
- **Sight is tested from everywhere the flat-screen camera can be**, not only the eyes. That means
  the head, a point straight up, and two rings of eight and four directions, each at
  `THIRD_PERSON_CAMERA_DISTANCE` and pulled in by walls as the client's camera is. The constant
  moved into core, and `GameClient` imports it, so the two cannot drift. Looking down lifts the
  camera ~5 m over the head, so a PC player legitimately sees over low walls.
- **Targets are head and chest.**

Measured with six bots, Hunt, 4 seeds × 90 s (`.probe/conceal.ts`):

| | jungle | glacier | outback |
| --- | --- | --- | --- |
| hidden from the eyes | 58 % | 59 % | 66 % |
| of those, still sent (the camera can see them) | 43 % | 70 % | 21 % |
| seen by the eyes but withheld | **0** | **0** | **0** |
| cost, 6-player room | 0.70 % of a core | 0.21 % | 0.82 % |

What is still sent is what a PC camera can show. That is a crossplay-fairness question for
Phase 12, not a leak.

**Hiding the snapshot alone hid nothing.** Every hop is a `jump` and a `land` with a position on
it, broadcast to the room. In a mode that conceals, `Room.sendEventsInSight` withholds events about
a client's concealed opponents. It still delivers any event that names that client as `otherId`,
because you know where the shot that hit you came from.

### Found on the way: far players were drawn on half the frames

The server sends a player beyond `NEAR_DISTANCE` (45 m) in one snapshot of four. The client
sampled only the two snapshots either side of the render time and hid any avatar with no sample.
Measured on the real buffer, a far player was drawn on **50 %** of frames, blinking at ~5 Hz and
jumping when it came back. `InterpolationBuffer.sample` now interpolates between the snapshots
*that contain that player*: **100 %** of frames, 0 jumps.

A player missing from snapshots that keep arriving for `staleMs` (2.5 far gaps, 500 ms) is no
longer drawn. That is how a concealed opponent leaves the screen. It is measured against the newest
snapshot received, not the clock, so a stalled connection freezes everyone instead of making them
vanish.

### Found on the way: a far newcomer was drawn at the origin

`mergeBaseline` recorded a skipped player's *current* state whenever the client had nothing for
them. That covers every newcomer more than 45 m away, since three snapshots in four skip far
players. The next frame then carried only what had changed, which for somebody standing still is
nothing, so the client drew them at (0, 0, 0). A skipped player the client was never sent is now
left out of the baseline, so their first appearance is a whole record.

### Guards

Each of the following mutations fails its own test:

| mutation | test that fails |
| --- | --- |
| camera vantages removed (eyes only) | the low-wall test |
| no grace distance | the voice-range test |
| camera not pulled in by walls | the roof test |
| snapshot skip removed | room test (server) |
| events unfiltered | room test (server) |
| old baseline rule | newcomer test, which reads the newcomer at x = 0 |
| old sampler | far-player test and withheld-player test |
| no stale rule | withheld-player test |

Where they live:
- `sim/concealment.test.ts`: low-wall, voice-range and roof tests.
- `server/src/concealment.test.ts`: the room test (snapshot and events) and the newcomer test.
- `net.test.ts`: the far-player and withheld-player tests.

The roof test's first version could not fail: its 40 m wall blocked a camera above the roof just
as well as one below it. It uses a low wall now.

Known limits:
- A dead player sees everyone. A spectator is not in the fight, and anything they relay by voice
  is ghosting, which only an SFU-side rule could stop.
- The `.probe/leak.ts` numbers above are "from the eyes", so they overstate what a PC player
  could not legitimately see.

## Ultimate Edition: the Phase 0 audit

The owner's "PC + VR Ultimate Edition" directive runs in phases 0–15. **Phase 0 is done, and the
owner approved Phase 1 in full on 2026-10-10** ("her şeyi şimdiden onaylıyorum"). The audit is `docs/ULTIMATE_EDITION_AUDIT.md`
and the sized phases are in `docs/ULTIMATE_EDITION_ROADMAP.md`. Four findings are new and measured
(probes `.probe/punch.ts` and `.probe/leak.ts`, both untracked).

- **A modified client punches 2.8× harder.**
  - Mechanism: `sanitizeIntent` clamps each hand into the reach envelope but never bounds how far
    it moves per tick, and `combat.ts` takes punch speed from that displacement. A hand teleported
    across the envelope every tick sits at `speedFactor` 1.4.
  - Toe to toe in Boxing, 20 s:

    | input | damage per second |
    | --- | --- |
    | PC button | 11.3 |
    | honest VR jab | 12.5 |
    | spoof | **34.8** |

  - The server accepts `hands` from any platform, so this is not a VR-only exploit.
  - The probe was proved live by sweeping hand height: −0.6 m gives 0 hits, 0 m gives body shots,
    1.1 m gives head shots. All heights from 0.6 to 1.7 m gave *identical* numbers, because they all
    saturate the speed and head-radius caps. That looked like this file's "identical results"
    warning, and the sweep is how it was told apart from a dead probe.
- **The hunter is sent survivors they cannot see.** `broadcastSnapshots` sends every player to
  every client, with far players only throttled. Head-to-head line-of-sight rays in the Hunt (six
  bots, 4 seeds × 90 s) find no sight on 63 % of samples on the jungle, 56 % on the glacier and
  77 % on the outback. A wallhack needs only a renderer change and leaves nothing on the server to
  detect.
- **Every headset is judged against 72 Hz.** `VR_DISPLAY_HZ = 72` is the only display rate. Nothing
  reads `XRSession.frameRate` or calls `updateTargetFrameRate`, so a 90/120/144 Hz PCVR session
  can reproject without the governor noticing.
- **A headset player has no HUD.** Timer, score, role badge, gadget charges and toasts are DOM
  only. `VRPanels.ts` holds menus, not a play HUD.
- **Classic `WebGLRenderer` has no multiview in three 0.182.** Only the node `Renderer` does, and
  the triplanar `onBeforeCompile` patches cannot move there for free. Stereo stays two scene
  passes.
- **No KTX2 and no LODs exist in the client.** Any texture above today's 512² needs them first. A
  4K PBR set for all 16 animals is ≈ 4.3 GB uncompressed, ≈ 1 GB as ASTC.
- **Meshy API prices** (checked 2026-10-09):

  | operation | credits |
  | --- | --- |
  | preview | 20 |
  | refine (texture), 2K/4K | 10 |
  | refine, 8K | 15 |
  | retexture | 10 |
  | remesh | 5 |
  | rig | 5 |

  The account held **2,020** credits. The key the owner pasted in chat was used once,
  read-only, from an environment variable, and is written nowhere; it must be rotated.
- **Unreal for the maps was declined, with reasons, in the roadmap.** A glTF export loses Lumen,
  Nanite and the material layering that make Unreal look real. Megascans/Fab-Standard licences
  forbid extractable delivery.

## Water sat in the plane of its bed, and nobody ever stood in it

Roadmap item A1. The outback creek's top was y −15, and so was the rock bed under it, on 96 % of
the water's area (rays down every half metre, past the water). Two surfaces in one plane: the
renderer drew whichever won each pixel, and physics stood every player on the rock.

That second half was a **physics bug, not a level bug**, and it was in every pool. `probeGround`
reaches `groundProbe + stepOffset / 2` (0.345 m) below a grounded body's feet, so the floor under a
shallow pool is in it too. Between equally flat contacts it kept the **first in collider order**,
and a bed is built before its water. Measured: standing in the jungle's cave pool read water for 2
ticks, then rock for 103; so did the canyon pool; the creek read rock throughout. Only the jungle
river, whose bed is over 0.345 m down, was ever water. Now the higher of two equally flat contacts
wins (`GROUND_TIE`), which is the one the snap puts the feet on anyway. `physics.test.ts`: a pool
over a bed listed first reads water every tick (the old rule read dirt on 156 of 159).

- The creek runs in a channel 0.3 m deep, the bed split in three (outback `version` 7). The cave
  mouth's floor slab also ran 3.5 m into the creek at y −15; it stops at the bank now.
- **The terrain grid lays two flat triangles in the jungle river's plane** (NW and SE corners,
  ~2 m² each): a 2 m cell's diagonal runs along the corner, so all three vertices sit on the bank at
  0. Avoiding it would narrow the river by a cell. Water materials get `polygonOffset` (−1, −1) so
  water wins the depth tie; it is GL state, so no second program. `levels.test.ts` still refuses any
  **authored** solid in a pool's plane, and says why terrain is exempt.
- **Surface friction acted only on a released stick** at the time (`locomotion.ts`, the `throttle ≤ 0.02`
  branch; see "The ground held nobody to a speed" for what changed). Bots always steer, so the bot
  A/B came out **byte-identical** on all three maps, after a
  wet-tick count proved bots do stand in the creek (0 → 1,243 grounded ticks on water in two rounds).
  That is the "identical results" tell explained, not ignored: a friction change cannot move a bot.
  A player who lets go in the creek now coasts 6.1 m instead of 1.8 m, and a landing in any of
  the three pools throws spray (`Effects.ts`'s `water` entry) instead of rock dust.
- The outback's design text called the creek "the slowest surface". Water has never changed
  anyone's speed: it is the slipperiest footing in the game (0.3; ice is 0.35). Whether wading should
  slow you is a design question, measured on the jungle river, and it is in roadmap item A6.

Mutations, each failing its own test: the channel flat again (3,032 coplanar points), the cave slab
back (42), the tie rule off (dirt 156 of 159), and no depth offset.

## The ground held nobody to a speed, and steering was free speed

Found measuring roadmap item A3 (PC against VR movement). Friction braked only a **released** stick,
so a player who kept steering — every bot, nearly every person — was never slowed by anything.
Measured on the commit before, each of these kept its old speed for as long as the stick stayed
down: letting go of sprint 9.72 m/s, an empty stamina bar 9.72, crouching 7.20, a snare 7.20 (the
catalog says it halves your speed); a 90° turn kept the old direction and added the new one,
10.18 for ever; weaving the view ±60° reached 14.40 without sprinting. Six bots averaged 10.2 m/s
and touched the 26 m/s ceiling on every map. `locomotion.ts` now:

- **`brakeUnwanted`**: on the ground, the velocity across the wish, and along it above the cap, is
  braked at the friction a released stick gets (`groundGrip`: config × surface). Speed the stick
  is asking for is still the acceleration's alone, so starting, stopping, reversing and charging a
  hop are unchanged (measured the same before and after: 90 % of a run in 0.167 s, at rest
  0.517 s after letting go). Ice keeps its slide: the old direction dies in 0.48 s on dirt, 1.38 s
  on ice.
- **A snare scales the speed cap**, not just `control`.
- **`winded`**: stamina ≤ 5 stops sprinting until it is back to 25. Without the gap a held sprint
  chattered at the floor (39 % of ticks sprinting), and the acceleration of those ticks outran the
  braking of the rest: 9.5 m/s for ever on an empty bar. It is history, not a function of stamina,
  so it rides the last free snapshot flag bit (`SnapFlags.Winded`, bit 15) — a rewound client could
  not work it out and mispredicted every sprint's end by a round trip.
- **`steerWithoutGaining`**: steering turns the speed a player has; it never adds to it. A turn
  used to add the new direction (growing at the acceleration's rate) to the old (dying at the
  ground's), and in the air nothing took the old one away at all — **air strafing**. Measured with
  PC input, hopping every landing at a sprint: straight 9.6 m/s of progress, weaving ±45° 11.5,
  sweeping A/D with the mouse **17.3** — nearly twice a sprint, for a keyboard and not a headset.
  Now neither beats straight. On the ground the push is *cut short* rather than the speed scaled
  down: scaling killed the old direction too, and ice stopped sliding after 0.57 s instead of 1.38.
  In the air the push turns the speed round (rescale). A launch above the cap (long jump, wall
  bounce) keeps its speed either way.

**Bots had been using the bug as their wall response.** With it fixed, a bot running at a wall
stopped there: jungle stuck 3.6 % → 13.9 %, and a Hunt where the hunter spent 180 s against the back
of the outback cave with its quarry on the other side. `Bot.slideAlongWall` (prey and chasers):
along the wall away from the threat / towards the quarry; **back the other way at a corner** (the
trench behind the jungle canyon's west wall trapped 470 bot-seconds in its two end corners, each wall
in turn sending the bot into the other); **the same side across hop gaps** (`SIDE_MEMORY`: a bot
leaves the wall between hops, and choosing again turned a chaser round once it passed its quarry's
x — measured 19.4 m short after 10 s).

**`enclose` padded walls onto floor.** Each wall runs 1.5 m past its run so corners overlap, and a run
also ends where the void beside it turns into floor — the pad then stood on that floor. On the
jungle it closed the 2 m gap round the north end of the canyon's west wall to 0.5 m, so the trench
behind it was a 31 m dead end. Such an end now keeps to its run; the segments are still laid over
the padded length so every random draw, and every other cliff, is unchanged (12 / 16 / 20 boxes
moved on jungle / glacier / outback). All three maps are version 8. `levels.test.ts` checks no wall
stands on ground at its own floor level.

Measured after, six bots × 16 rounds × 90 s, HEAD before all of this in brackets: stuck 1.5 % (3.6) /
3.4 % (6.1) / 2.8 % (3.9), 0 falls; tags 151 (180) / 48 (42) / 275 (220); mean speed 7.6 / 7.2 / 7.1
(10.2), fastest 13–17.5 m/s (26, the ceiling). The Hunt, 24 rounds a map, survivors downed per
round: 4.21 (3.67) / 3.96 (2.67) / 3.96 (4.13). And a bot chaser now catches someone standing still:
on the old physics it orbited at 1.3–4.9 m and never came within the 1.25 m tag radius in 15 tries.

Not done: long jumps chained off every landing still reach 26 m/s (a charged jump adds speed to the
speed it has; that is a launch, and whether it should chain is a design call). Probes:
`.probe/{ground,airstrafe,startstop,static-target,side-memory,bots,hunt}.ts`.

## The Meta store reviews, and what they found in this game

`docs/META_STORE_RESEARCH.md` (read 2026-10-24): eleven games next to ours on the Meta store, their
star histograms and the 55 reviews the store ranks first. Design-level only — store copy and
reviews, nothing of anyone's code or assets. Three of its findings were defects here, measured:

- **Boxing paid for flailing.** A punch counted a hand's speed in any direction inside a hit zone
  0.74 m from the head's centre: 12 cm circles at 14 Hz at your *own* guard did **32.8** damage a
  second against a committed 8 m/s jab's 14.6 — the complaint that took The Thrill of the Fight 2 to
  3.1 stars (35 % one-star). `closingShare` now scores a **tracked** glove by the speed it closes on
  what it hits (full within 35°, none past 80°), and head or body by which of the two it is closing
  on. Flail 32.8 → 4.9, an 8 cm flail 19.0 → 0, jabs unchanged. **Button punches are exempt on
  purpose**: our own throw runs on through a target toe to toe, and judged the same way PC lost two
  thirds of its damage at 0.7 m (18.6 → 6.3 a second); bot Boxing is identical (1897 a round).
- **A party could auto-mute anyone.** The 30 % rule only bites in big rooms; up to twelve players the
  threshold is three, and three friends could mute a stranger — the mass-report abuse the Yeeps and
  Gym Class reviews describe. `ReportTracker` counts by group, and a group is the reporter's party.
- **A timed ban gave no reason** at login (a permanent one did). Both do now.

Already structural, and the reviews say keep it: no money prices; a client that can only send
intent, so the "modder kicked and teleported everyone" reviews (Animal Company, POP: ONE, Capuchin)
describe something this server cannot be told to do. Voice *content* (soundboards) is the one thing
nothing here can police. New backlog: A27 guard, A28 repeated targeting, A29 prey that fights back,
A30 "can't get in", B8 an appeal contact.

**How the store pages read.** Firecrawl's JSON extraction of `meta.com/experiences/<slug>/<id>/`
with `waitFor` 4000 returns the rating, the histogram and the five ranked reviews; the page shows no
more without interaction, so a sample is five a game. Probes: `.probe/{flail,pcpunch}.ts`.

## A glove in the way takes the punch (A27), and a button punch landed on its way back

Gloves stopped nothing: a VR player holding a textbook guard took a jab to the face at full damage,
and PC and mobile had no hands to raise. `combat.ts` → `guarded` now asks whether one of the
victim's gloves is within `guardRadius` (0.15) of the line a punch travels to what it is closing on —
from `STRIKE_TRAIL` (0.5 m) back along its path, not from where it was last tick, because the hit
zone is generous and a punch registers after it has passed the guard (measured: every button punch
into a guard got through with the line starting a tick back). The glove must be within `guardReach`
(0.45) of what it covers, so an arm held out is not a guard. A blocked punch does `guardShare` (0.2)
of the damage and knockback, and `punchHit` carries `data: 'guard'` (a dull knock, a pale puff,
"Blocked" on the HUD). The line decides, so a guard covers what is behind it from the side the punch
comes from: a straight into raised gloves is stopped, a hook from the side and a body shot are not.

- **PC and mobile get `Buttons.Guard`** (bit 13: `E`, pad button 6 — the left trigger, beside the
  punch on 7 — and a GUARD touch button). It raises the placed gloves in front of the face, and a
  punch goes straight out from there and back to it. **A placed glove counts only while the guard is
  held**: it sits at the chest whether or not anyone is defending. A tracked hand always counts. VR
  needs no button, and its hint says to hold the gloves up. On a landscape phone the action cluster
  is four across now: a sixth button in three columns made a third row, which reached 16 px into the
  gear cluster on an 844×390 screen (measured from the buttons' rects in a practice match).
- **Measured, toe to toe** (`.probe/a27-guard.ts`), damage a second: jab into an open face 8.96;
  into a raised VR guard 1.79 (16 of 16 blocked); gloves at arm's length 8.96, none blocked; into a
  PC guard 1.79; a body dig under a PC guard 6.65, a 90° hook round either guard 8.96, neither
  blocked; a PC punch looking up 23.6, into a guard 4.7–4.9; thrown from the guard 17.0.

Doing it found the button punch was not what it looked like:

- **It landed on the way back.** Toe to toe, 72 of 74 button hits were the fist retracting — still
  past `punchSpeed`, and not a punch. `HandState.striking` is set by `locomotion.ts`: a placed hand
  only during its throw's extension, a tracked hand always. It also ended the **grab toggle**:
  pulling the placed hands out to climbing reach in one tick, every tick, landed 40.9 damage a
  second with no punch button, twice the punch button's own.
- **A level punch was a head shot every time** (64 of 64): button punches were exempt from
  `closingShare`, so head and body tied, and a tie went to the head. They are judged by closing now,
  and a tie goes to the head only at head height — in bot Boxing 19 % of hits are ties, 3 % of all
  hits below the chin. A level PC punch is a body shot at 11.0 a second, looking up a head shot.
- **The aim jumped.** `sin(pitch) * reach` switched on whole as a throw started: 13 cm in one tick
  looking up, 10.8 m/s against the throw's 7.6. It grows with the throw now. A straight line up is
  still 1.19× the speed of one level, because it is 0.80 m against 0.67 in the same time.
- **Bots boxed from inside each other.** Players do not collide, so a bot that only stepped in ran
  through its opponent: median distance at a throw 0.49 m over eight rounds (0.13 on the worst).
  `PUNCH_STANDOFF` steps back inside 0.75 m: 0.96–1.08 m. And the head/body aim is drawn once a
  punch (`aimHigh`), not every tick, which zig-zagged the fist 40 cm on its way.

Bot Boxing, 4 bots × 16 rounds × 90 s, before → after: 128 → 150 hits a round, 10 % → 0 % on the way
back, 73 % → 49 % head shots, 1,923 → 1,716 damage. Bots guard now: see "Bots hold a guard".

`combat.test.ts` sets gloves up exactly where a rule has to decide (the tie, the guard gate) —
the cases a whole fight cannot reach on purpose. Thirteen mutations, each failing its own test;
four survived the first test set (placed gloves always guarding, the old tie, the old aim, no
standoff) and each has a test now.

## A VR grab, from the trigger to the river

Roadmap A3's measurements (`docs/PERFORMANCE_BUDGETS.md` has the whole table) found four defects
between the controller and the simulation, where neither half's own tests could see.
`VRInput.test.ts` drives the real `VRInput` over three.js groups standing in for the XR spaces
(parented to the rig, as three.js parents them — set them in world space and the hands land a body
away) and feeds its intent to the real `stepPlayer`.

- **The magnet grab.** `VRInput` set `GrabLeft`/`GrabRight` whenever a hand was squeezed. A tracked
  hand never reads them (`locomotion.ts` closes it on its own grip value), so all they drove was
  the assisted climb, PC's stick climb, which takes any wall within `gripReach` (1.35 m). A fist
  closed in mid-air a metre from a wall held the player there: no fall in 2 s, where it falls 6 m.
  Arms-first sends no Grab bits now. Assisted mode keeps them, because the stick climb is that
  mode's accessibility path (seated, limited reach); any client may choose assisted mode, so there
  is no server rule to add.
- **The trigger was a grip.** The grip sent was `max(squeeze, trigger)`, and the trigger is the
  gadget (`VR_BINDINGS`): firing the freeze gun closed the right hand on whatever it was near, a
  wall on 60 ticks of 60. The squeeze alone closes a controller hand; a bare hand's pinch is its
  squeeze.
- **Grab sensitivity reached no hand.** It set the Grab bits' threshold, the magnet's (0.4 at the
  default, while the hand closed at 0.55). `shapeGrip` reshapes the grip sent so the simulation's
  one `gripThreshold` falls at the player's squeeze, the way a stick's response curve works; the
  server still runs one threshold. `grabThresholdFor` is `0.55 ** s` (0.89 at 0.2, 0.17 at 3): as
  `0.55 / s` the bottom third of the slider clamped to one value.
- **Water held anyone who moved with their arms.** No hand could hold a floor that is not
  climbable, and arms-first has no stick and no hop. An arms-first player who stopped in the jungle
  river stayed there: 0.00 m in 15 s at 8 m/s strokes, and one walking in from the bank stopped 8 m
  out. `closestHold` lets a hand hold the floor under the player's own feet (grounded, a walkable
  face, within a step of them) whatever it is made of, and nothing else that is not climbable — so
  NoGrip still means no climbing, and a glazed serac's top holds only once you stand on it. The
  climbable query runs first and alone where it finds something, so every older hold is unchanged.
  Four mutations, each failing its own test; the grounded check's first test could not fail (the
  step band rejected the same case) and was rebuilt with the feet a step below the ledge's top.

The gamepad sticks were read per axis (`|v| < 0.18 ? 0 : v`): at full deflection 20.8 % of angles
landed more than 1° off the heading pushed (up to 10.3°), the dead zone was a square (0.18 on an
axis, 0.255 on a diagonal), and the first step past it was 18 % of full speed. `platform/stick.ts`
(`shapeStick`, shared by the PC pad and the VR assisted stick) is radial with a rescale, and look
has a curve of 2: turns of 30°/s or less get 46 % of the live travel instead of 3.6 %, at the same
top speed. VR's turn stick reads its own thresholds off the raw x.

**The chase gap is the headline, and it is A20's to decide.** Three PC bots against three synthetic
arms-first players built from the same bot's decisions (`.probe/a3-chase.ts`): VR is the chaser
20–26 % of the round against a fair 16.7 %, PC 7–13 %, and VR catches PC less often than PC catches
VR on every map at every stroke speed. A relaxed 4 m/s stroke runs at half a PC run; on a wall a
4 m/s stroke out-climbs PC. The synthetic player cannot vault or fling, so its numbers are a lower
bound — but on the outback, where little blocks it, the gap is as wide as anywhere.

## The desktop VR simulator found three VR bugs no test could

`?xrsim` installs IWER (Meta's Immersive Web Emulation Runtime, `iwer@2.5.0`, MIT) as
`navigator.xr` before `detectDevice` runs, so the game boots as VR on a desktop and runs the code a
headset runs. `platform/vr/desktopXr.ts` turns keys and the mouse into a head and two Touch
controllers (pure, unit tested; its button keys are checked against `VR_BINDINGS`), and
`desktopXrRuntime.ts` copies that onto the device every frame. Guide: `docs/DESKTOP_VR_SIMULATOR.md`.
`npm run check:xrsim` (CI browser job) drives it and reads the outcome from `__kcSelf`.

- **It never installs over a device that can present** (a headset, or Meta's Immersive Web Emulator
  extension, which is IWER too) and says so. IWER is a dynamic import in the named `xrsim` chunk,
  excluded from the precache like `sentry`. `@iwer/devui` was not used: it brings React and a
  second three.js (0.184 against our 0.182).
- **Desktop Chrome has a `navigator.xr` that cannot present**, and IWER declines to replace a
  native one unless `forceInstall`. Ask `isSessionSupported('immersive-vr')` first, then force.

What it found, every one invisible to the VR unit tests because their harness made the same
assumptions as the code:

- **The body faced the player's back.** A WebXR viewer and a three.js camera look down -z; the
  game's yaw faces +z. `bodyYaw` was the head's yaw unchanged, so the stick pushed forward walked
  **-1.00 along the view**, everyone else saw a VR avatar facing away from where it looked, and
  hands in front of the face were behind the body. Half a turn in `VRInput.sample`; the harness
  now turns its camera the same way. Three tests, mutation-tested.
- **Head height was measured from the world's y = 0.** It was the XR camera's pose less the rig's
  height — but the pose is already rig-relative (three.js keeps the XR camera out of the scene
  graph). Standing in the jungle cave 4 m down read **5.6 m**, so ducking could never crouch there
  and a face was 4 m above its body; on a ledge over 1.2 m it read the 0.4 m floor, crouched
  whatever the player did. It is `xrCamera.position.y` now. Two tests, mutation-tested.
- **"Enter VR" sat on the tutorial's "Got it"** and took its clicks: a PCVR player in a desktop
  browser could not get past the first screen. It is in the corner now.

And one that is not VR's alone: **strafing was mirrored on every platform** — D moved the PC
player **-1.00 along the camera's right**. Fixed; see "Left and right were swapped on every
platform".

Also from this work: **a VR start that fails says so** (it was a console warning, on a page booted
as VR with no keyboard input), with **Play on desktop** → `?platform=pc` (`platformFromQuery`) and
**Back to VR**. A PC with an OpenXR runtime installed reports `immersive-vr` support with the
headset off, which is how a player lands there.

**Under swiftshader a session draws ~2 frames a second** and each frame steps at most 100 ms of
game, so the check polls for outcomes rather than timing them, and a one-frame J/K jab cannot be
sampled there; its 6–12 m/s profile is a unit test. **A captured mouse sends every click to the
canvas**: release pointer lock before clicking the simulator's own buttons, as a tester presses Esc.

**Playwright's default headless shell garbles a pointer-locked mouse.** CI ran `check:xrsim` there
(no `PLAYWRIGHT_CHROMIUM_PATH`) and it failed, 27/28, on a run that passed here. Logged move by
move, a 20 px move under lock arrives as `+860` then `-860`, a jump to the page's origin and back;
the emulated head ended at yaw 9.3 rad and a hand went 1.08 m the wrong way. The full Chromium build
reports the 20 px. The check launches `channel: 'chromium'` (new headless, the full browser) for that
reason. Any other check that captures the mouse needs the same.

## Left and right were swapped on every platform

`locomotion.ts`'s body axis `_right` was `(cos yaw, 0, -sin yaw)`. In this right-handed, y-up world
that is the character's **left**: right is `forward × up` = `(-cos yaw, 0, sin yaw)`, and an object
facing +Z has its own +X on its left. Everything built on the axis agreed with everything else, so
nothing inside the simulation could see it — and `vr-transform.test.ts` asserted it outright
("facing +x, a hand at -z is to the player's right"). Each defect, measured against the x axis of a
three.js camera looking where the player looks (`handedness.test.ts`):

- **D, or the stick pushed right, walked -1.00 along the screen's right** — PC, mobile and VR's
  assisted stick. The browser had said the same.
- **The stick climb slid the other way (-1.00).** Its tangent `(-nz, 0, nx)`, from a normal that
  points out of the wall at the climber, is the climber's left too.
- **Procedural hands were held, and their fists thrown, from the opposite shoulder** — PC, mobile,
  bots — and `Avatar` drew its fallback hands there.
- **VR hands were where they belonged in the world, and on the wrong side of the body frame.**
  `toBodyLocal` was the exact inverse of the mirrored mapping, so the round trip hid it, while
  `hand.local.x` meant left on a headset and right everywhere else.

One fix each: `_right`, the climb tangent `(nz, 0, -nx)`, `toBodyLocal`, `stepAgainstBody` (which
had the old axes written out by hand) and `Avatar`'s fallback hands. Bots never send `moveX`, so
**Kangaroo Chase is byte-identical** before and after (six bots × 4 seeds, jungle and outback). Bot
Boxing went 111 → 109 hits a round over 32 seeds, which is noise: the first 8 seeds read 127 → 117.

- **A mirrored inverse still round-trips.** `toBodyLocal` passed its round-trip test throughout,
  because that test copied the simulation's axes. A test that two halves agree cannot say either
  is right. Only an outside reference can, and for left and right that is three.js's camera.
- **`stepAgainstBody`'s revert survived all 704 core and VR tests.** It is caught by a head turning
  at 600°/s with the hands still in the room. Read with the old axes, a hand 0.7 m out moved
  0.24 m a tick: a pose jump on 39 ticks of 39, which lets go of a wall.
- `check:xrsim` holds D to the drawn camera's right on its desktop page. `__kcSelf().screenRight`
  is read from `renderer.camera.matrixWorld`, never from the yaw.

Five mutations, each reverting one fix alone and failing its own test: the axis (three tests), the
climb tangent, `toBodyLocal` (three), `stepAgainstBody` and the avatar's hands.

## Cage Fight: team boxing in a steel cage, and a facing nobody received

The owner asked for 1v1 up to 4v4 boxing in a cage (`Bir yeni mod ekleyelim … kafes dövüşü`). Mode
`cage-fight` (`modes/cage.ts`), a tenth lobby door. The cage is **level geometry**, not something a
mode spawns: `LevelBuilder.cage` lays a wood floor, eight `cageMesh` panels (`NoGrip`, so a VR player
cannot climb out) and eight posts, and records an `ArenaDef`. Physics, the renderer and prediction
needed nothing new, and a room can change mode between rounds without changing map. Each map has one
(`version` 9 everywhere), placed where `levels.test.ts`'s site rules and the cage's own tests pass.

- **Rules.** Corners are fixed for the round. The card climbs 1v1, 2v2… up to the smaller team, at
  most 4v4 (`fightCard`), and cycles. The bench is picked by fewest fights fought, then by a shuffle.
  A knockout or leaving the cage (`outsideCage`: the octagon itself, +0.3 m, or 1.2 m below the floor)
  sends a fighter cageside. A fight goes to the corner left standing; at 45 s, to more standing, then
  to more health between them. `canDamage` allows only standing fighters of opposite corners, during
  the fight.
- **A knockout is credited only to the other corner of this fight.** `lastTaggedBy` outlives a fight,
  and a fighter who stepped out untouched used to score a knockout for whoever hit them last, perhaps
  from the bench. That ring-out was also sent as `punchHit` from the victim to the victim, so their own
  client played the hardest hit cue in the game as the puncher. Now nothing punch-shaped is sent, and
  going cageside is a `roleChange` to `spectator`: the quiet chime and "You are now CAGESIDE".
- **Bots brawl through `Objective.brawl`.** `Bot.fight(…, teams)` takes the nearest standing player
  of the other team colour.
  - Measured with 8 bots, 2 rounds a map: 31 / 34 / 35 fights, 28 / 32 / 33 of them by knockout.
  - Median fight 7.8–8.9 s; every size was played.
  - 0 friendly hits, and 0 fighter-ticks outside the fence out of 288k.
- **`cage()` clears loose boulders and props from its footprint, and nothing else.** A sphere is
  cleared if it reaches the footprint and a prop only if it stands in it, so the rock drawn on a big
  boulder just outside could stay behind with no collider. Now both go together. It also resets the
  builder's probe cache, which is keyed on the collider count, a count that removals had just made
  meaningless. `cage.test.ts` fits a capsule every half metre on each fight floor, because a trunk or
  crate there would stand through the floor mid-fight. Mutation: one trunk in the jungle cage fails it.

### The fence was invisible from the lobby

The chain-link was alpha-tested at 0.5, and under a third of its tile is wire, so from the third mip
level on the average alpha is below any cut-off that keeps the holes open up close. Measured with a
fixed camera (`probe-cage.html`, untracked) as fence pixels at each distance:

| | 6 m | 20 m | 30 m | 45 m | 60 m |
| --- | --- | --- | --- | --- | --- |
| alpha-tested | 84k | 11k | 1.7k | **0** | **0** |
| blended | 126k | 34k | 14k | 5.9k | 3.2k |

Up close the total contrast is unchanged (6,347 vs 6,360). In the game, from the jungle spawn 44 m
away, only the two rails were drawn: a cage of floating bars.

The fence is blended now, with no depth write and one pass for both sides. Every texel is the same
grey, holes included, because black under the holes darkened the far haze; and since every texel is
that one grey, the order the panels blend in cannot show. The mesh sits at the cage rather than at the
origin, because transparent objects are sorted by their own position. `Cage.test.ts` has 4 mutations.

### The facing a spawn gives never reached a flat-screen player

Every spawn point has a `yaw`, and every mode sets one when it places somebody: the kickoff, the
corner, the bench. **None of it ever reached a PC or mobile player.** Their intent carries their
view's yaw, so the tick after the placement turned them straight back. `PCInput.setLook` existed,
documented as "applied by the settings screen", and nothing called it.

`respawnPlayer` sets `PlayerState.placed`. `Simulation.step` reports it once as a `placed` event
whose `data` is the yaw, and `GameClient` calls `input.setLook(yaw, 0)` for the local player. Two
details matter:

- **The report runs at the top of `step` as well as at the end.** A placement between steps
  (`addPlayer`) was otherwise reported after the first intent had already turned the player back,
  and it carried the intent's yaw. The trace showed every join reported at yaw 0.
- **VR does not implement `setLook`, on purpose.** A headset's yaw is the player's own head.

Measured in a real browser, Cage Fight on the jungle, angle between the view and the cage:

| | before | after |
| --- | --- | --- |
| cageside | 2.75 rad (the cage behind them) | 0.00 |
| in a corner | 2.90 rad | 0.15–0.24 (facing the other corner, off the middle by their slot) |

A teleport also cuts the flat-screen camera now: eased at `dt * 16`, it flew through whatever stood
between the old place and the new one for about ten frames.

The `code-review` skill's findings on this work were each checked before acting. Seven were fixed:
the fence, the stale credit, the self-knockout cue, the boulder props, the probe cache, the pitch
easing written twice, and a redundant check. One was false. "Roles carry over between rounds" is
wrong because every round is a new `Simulation` (`Room.startNextRound`), with its players created
`idle`. Mutation testing found one further gap: removing "more fighters standing wins at the bell"
passed every test, because the test's winners also had more health. It is tested on its own now.
21 core mutations and 4 render mutations each fail their own test.

**Found, not fixed:** the jungle's 83 scattered `boulder` props (up to 1.39 scale) and its undergrowth
rocks have no collider. A spectator's camera ended inside one beside the cage. Roadmap A32.

## The world behind a menu was drawn at full cost

Every menu screen is a `.kc-screen` whose background is 86–95 % opaque, and the world behind it was
still drawn every frame — measured in swiftshader on the jungle, ~2 s a frame on the main menu, the
same as in play. On a phone that is battery spent on a tint. It also made `check:smoke` fragile:
Playwright's `click` waits on about ten of the page's frames (a real click measured 17.6 s of its
30 s limit), and when Cage Fight's spawn facing turned the backdrop from the map's edge wall towards
its busy middle (+50 % frame time), the practice click timed out in CI after "click action done" /
"waiting for scheduled navigations to finish" — a line that says nothing about frames.

`game/backdrop.ts`: under a menu (`GameCallbacks.worldCovered`, wired to
`shell.currentScreen !== 'none'`) the world is drawn one frame in `BACKDROP_EVERY` (4), starting with
the first; the simulation, camera and sound still run every frame. Never in a headset — an undrawn
XR frame is a reprojected one. Measured, Playwright's own clicks: practice 22.5 s → 7.6 s, leave
match 21.1 s → 4.7 s; `check:smoke` passes locally on all three viewports.

**A fixed sleep turned `check:smoke` red twice after first person landed.** It waited 4.5 s after
"Create room" for the room code; measured locally the welcome reaches the HUD in 4.1–4.5 s, so the
slower CI runner missed it every time (`created=false`), and the next click then timed out on a
menu button that was not there, hiding the cause. It polls for up to 20 s now, prints `welcomeMs`,
and stops with the collected errors when it is not back at the menu.

**The governor needs 120 frames before it will judge** (`MIN_SAMPLES`, "roughly two seconds at
60 fps"). At 2 s a frame that is four minutes at a tier the device cannot hold, and at 10 fps it is
twelve seconds — the devices that most need a lower tier wait longest. Not changed here; noted.

## First person, bare hands, and no legs

The owner asked for all three at once (`Fpv olsun ve hand tracking ekle ve kangurunun bacaklarını
kaldır`).

- **First person is the default on flat screens** (`Settings.controls.view`, `'first' | 'third'`;
  P switches in a match, a toggle in Settings → Controls). The eyes are `PlayerState.head`, the view
  is this frame's input (`intent.lookYaw/lookPitch`), neither eased — a camera that trails the mouse
  is input lag. The body is hidden (`setFirstPerson`), and since an authored model's arms go with it,
  the simulation's *placed* hands are drawn instead (`game/firstPerson.ts`): the fists come into view
  when thrown or raised, exactly where `combat.ts` resolves them. A dot marks the middle
  (`Hud.setCrosshair`). It also puts flat screens on a headset's footing: a third-person camera sees
  over walls. Store captures pin `view: 'third'` (`scripts/lib/listing.mjs`), because every shot was
  composed around the kangaroo in frame. Measured in a browser: crosshair on, a punch puts a glove at
  the bottom of the view, P switches and is saved.
- **Every avatar is legless, every animal, every platform.** It cannot be the kangaroo alone: a body
  without legs is a smaller silhouette to spot, which on maps about being seen is an advantage. It
  uses the VR rule that already existed (`Avatar.setLegless`, leg bones scaled to 0.001). The bound,
  the footfall thumps and the dust still play. Reverting is the two `setLegless(true)` calls.
- **Bare-hand tracking never worked, three ways at once** — found by giving the desktop simulator
  bare hands (`Y`; IWER's `primaryInputMode = 'hand'`) and reading `__kcSelf`:
  - **The hands sat where the grip space was left.** three.js poses the joints of an input source
    with a `hand` and never updates its grip group, so a hand read from `grip` sat at the rig's origin
    (the feet) if it had never been a controller, or froze where the controller was. Read from the
    palm's joints now (`readPalm`).
  - **A bare hand could not close.** The Quest's hands, and IWER's, carry a gamepad — one button, the
    pinch, at index 0 — and `VRInput` read any gamepad's button 1 as the grip: always 0. A bare hand
    is closed by its fingers now: the larger of a pinch and a fist (`fistStrength`, four tips' curl to
    the wrist, scaled to the hand).
  - **Every pinch would have fired the gadget**: that one button sits at the trigger's index, which
    `VR_BINDINGS` binds to Use / Next gadget. Bare hands take no bindings.
  `check:xrsim` drives it (33 checks); putting the grip back fails "a bare hand follows the hand".
  Four unit mutations each fail their own `VRInput.test.ts` case.
- **T is the game's chat key**, so it cannot be a simulator key: pressing it in a session opened an
  invisible composer and suspended input, which read as hands that stopped answering.

## The plan has two tracks, and only one of them waits on the owner

The scheduled sessions spent five runs reporting "nothing safe and useful is left to do" while most
of the Ultimate Edition phases were untouched. The reason was the old twelve-month plan, which listed
only store milestones, every one of them gated on an account. `ROADMAP.md` → "The next twelve months"
now has **Track A**, an ordered list (A1, A2, …) that needs no account, key or hardware except
A13/A16 (Meshy). It also has **Track B**, the account holder's items by month. A session takes the
first unticked Track A item, finishes it to its exit test and ticks it. Track B being blocked is
never a reason to stop.

The two routines, measured on 2026-10-16 (`list_triggers`):
- "Kangaroo Chase" failed on the usage limit.
- "derinlik oyun" sends only "devam et" to a fresh session, which has no context to continue from,
  and its last run finished in 26 s.

Changing them is the owner's call (B3).

## How to find defects here

Measurement beats reading the code, every time. What has actually worked:

- Headless full-speed simulation with the real `Simulation` and `Bot` via `tsx`.
- A/B screenshots compared with Pillow; Playwright + Chromium at `/opt/pw-browsers/chromium` (a
  symlink; the build behind it changes between containers — it was `chromium-1194`, then
  `chromium-1243`) with `--use-gl=swiftshader`. A fresh container has no `node_modules`, no
  `playwright` package (`npm i --no-save playwright`; the browser download is skipped by the
  environment) and no `imageio-ffmpeg` (`python3 -m pip install imageio-ffmpeg` — plain `pip`
  installs for another Python here).
- Two real browser clients over real WebRTC, measuring RMS on the listener — `npm run check:voice`,
  which in this container needs `PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium`
  because Playwright looks for a `chrome-headless-shell` build that is not installed. Never run
  `npx playwright install`.
- **Mutation testing on every fix** — break the fix, confirm the new test fails, restore.
  Back the file up with `cp`, never `git checkout`: the working tree usually holds other
  uncommitted work, and a checkout takes that with it. It cost two finished edits once.
  Verify the mutation actually applied before believing a green result — a `perl -0pi -e` whose
  pattern did not match reports nothing and looks exactly like a surviving mutant.

**A source scan must strip comments first.** All three of the "declared but never read" guards
(buttons, events, settings) search source text, and the doc comment explaining *why* a thing must
be read contains its name — so deleting the only real use still passes. Measured: removing the
sole read of `hapticStrength` left the settings guard green, vouched for by the comment above the
line that had just been deleted.

Watch for harness artefacts before believing a result: a probe that reports "no difference" may be
measuring the wrong event name, running a mode whose countdown freezes the player, or crossing a
round reset that restores the state you were watching. All three have happened.

## Golden boomerangs (easter eggs), modelled in Blender

Three per map (`SECRETS_PER_MAP`), chosen from the built geometry by `LevelBuilder.hideSecrets`
after `enclose`: the highest climbable box or trunk tops 3–16 m over the ground beside them, with
nothing above, spread `0.4 × reach` apart. No colliders and no random draws, so fingerprints and
map versions do not move. The glacier searches 62 m, not its 40.5 m bot leash: every climbable
serac stands 33–61 m out, and at the leash it found one perch.

- **Found by the server's simulation only** (`Simulation.findSecrets`, `SECRET_REACH` 1.6 m, inside
  the `stepPlayer` window like travel, so a respawn cannot land you on one). A `secret` event, and
  `Room.creditSecret` writes it to the profile **the tick it happens** — the lobby never ends a round
  and a player who leaves mid-round gets no results. `applyMatchStats` records it again from the
  result; `recordSecret` is idempotent.
- `PlayerProfile.secretsFound` (`<levelId>:<id>`) is the record; `stats.secretsFound` is only its
  length and is recomputed on load, so an edited stat unlocks nothing. Two hidden achievements.
- The model is `tools/blender/boomerang.py` (`npm run assets:boomerang`, needs `pip install
  bpy==5.0.1`): an outline offset from a bent centreline, extruded and bevelled, metallic gold with
  a red band on each arm, 692 triangles. **Import `bmesh` after `bpy`** — bpy puts it on the path.
  Two materials make two glTF primitives, so `AssetLibrary.loadGeometry` (one mesh, for instancing)
  refuses it; `render/Secrets.ts` uses `load` and clones. A gold V of two boxes draws until it loads.
- Only the finder's own client hides one it has found; the sound is the finder's alone, the sparks
  are everyone's.

## Rocks are solid (A32), and a pillar is the wrong thing to scatter

The jungle's scatter laid 243 `rock` and 83 `boulder` props with no collider. `scatter` now sends
both to `LevelBuilder.solidRock`: a rock sphere with its rock prop on it, the `rocks()` convention,
so the renderer draws the sphere as a fitted Meshy rock and skips the prop. **The collider is what is
drawn, never a prop:** props are thinned per kind by `foliageBudget`, and a solid prop the renderer
skipped would be an invisible wall. Refused (same random draws, nothing after it moves) over water or
a drop, more than 0.5 m off the ground meant for it, on a site's pad, and within `SOLID_ROCK_GAP`
(1 m) of another solid. Jungle `version` 10; 190 rock props, each on its own sphere
(`rocks.test.ts`, mutation-tested both ways).

Measured, six bots × 48 seeds × 90 s, jungle: stuck 2.6 % → 2.8 %, falls 0, tags 562 → 445 (cover).
**Solid 3 m boulder pillars were tried and dropped**: 4.3 % stuck; as round cylinders 3.4 %; with
2.5 m of clearance still worse. A thing nobody can hop, scattered at random, makes traps.
`navigation.test.ts`'s roam bound went 15 → 6 m for a reason written beside it: a racer now reaches
a checkpoint 13 m up a tree no bot can climb before the measurement starts, and circles under it.

## The glacier's ice towers are Blender models fitted to their boxes

The serac field's 16 towers were drawn as the yawed boxes they collide as. `glacier.ts` marks them
`drawAs: 'serac'` and `LevelRenderer` draws each as `serac-1..3.glb` (`tools/blender/serac.py`,
`npm run assets:serac`, 524 triangles / 7 KB each) stretched to fill its box — the box first, until
the models load. The same rule as logs and cliffs: **the collider is what is drawn.**

- **Carved inwards only**, and every sixth column of the ring is left at full width so each side
  keeps a ridge: the model's bounding box is the whole box. `serac.py` refuses a build whose box is
  not exactly −1..1 × 0..1, because `fillUnitCube` would stretch a short model *out* of its collider.
- **The top is the box's top**, chamfered only at the lip; `LevelRenderer.seracs.test.ts` holds the
  flat cap to two thirds of the footprint (mutation: a 0.3 lip chamfer fails it at 1.85 of 2.64).
- **Faceted by splitting the geometry** (`fitSerac`: `toNonIndexed` then normals). `fillUnitCube`'s
  shared normals melted the facets into wax; removing the split fails the same test.
- Collision is unchanged, so no map version moved. Checked in a Cycles render, not yet in the game.

## Streamer mode

`Settings.streamerMode` (Settings → Match). `ui/streamer.ts`'s `StreamerMask` is one object, made in
`main.ts` and shared by `Shell`, `Hud` and `GameClient`, so a player is the same "Player N" on the
nameplate, the scoreboard, the lobby, the results, the safety and friends screens. Room codes print
as `KANG-••••`, other players' chat lines as "message hidden (streamer mode)" (own lines and system
notices stay), and a purple STREAMER badge sits in the top bar while it is on. Presentation only:
nothing reaches the simulation or the server.

- **Text built elsewhere with names inside it** (the headline, toasts, notices) is masked by
  whole-word replacement from the names the mask has been asked about. A name it has never seen
  passes through, so anything that prints a name nobody routed through `name()` must say something
  neutral instead — the party-follow toast says "your party leader", a moderator's report queue
  "a player".
- Names that are game words (`Roo`, the default name) are not replaced: "Roo Ball" would become
  "Player 1 Ball".
- Measured in a real browser: with it on, a private room's status read `KANG-•••• (private)` and
  no `KANG-XXXX` appeared anywhere in the page; practice scores read `Player 1…5`, and `Skippy,
  Bounce, Joey, Hopper, Digger` with it off (`.probe/streamer*.mjs`, untracked).
- The unit suite covers the mask (5 mutations, each failing it); the wiring has no DOM test — the
  client tests run in node with no DOM library — so the browser probe is its evidence.

## A head leaned into a wall saw through it

The headset camera is the rig plus the head's real offset, and nothing stopped it: leaning into a
wall put the eyes inside it — a see-through wall in the Hunt. `PhysicsWorld.solidClearance(eye)` is
the signed distance to the nearest wall (water and one-way ledges are not walls), and
`eyeCoverFor` (`platform/vr/comfort.ts`) turns it into darkness: none past 0.2 m, total by 0.08 m —
the near plane is 0.05 m and its corners reach ~0.09 m at a headset's field of view, so nothing
behind a wall is ever drawn. `Vignette.setEyeCover` rises the same frame (one frame of the far side
is what a peeker wants) and clears over 0.15 s. Black rather than pushing the body back: moving the
world against a still head is what the comfort rules forbid. VR only; client-side, so a modified
client could skip it — the server-side answer is `concealment.ts`, which already withholds
opponents the eyes cannot see.

- The simulator has **L** (`LEAN_REACH` 0.7 m, level, where the head looks), and `check:xrsim`
  walks into a wall and leans: measured eye −0.28 m, cover 1.00, cleared on standing straight
  (36/36). `__kcSelf().eye` reports the eye, its clearance and the cover.
- Six mutations, each failing its own test: water counted, distance unsigned, full cover at 0.03 m,
  the cover not drawn, the cover eased in, the lean following pitch.

## A headset's frames are not the simulation's ticks

The simulation steps at 60 Hz and a headset draws at 72–144 Hz. Every tick in a frame read the pose
sampled at the *frame*, so the hand moved unevenly from tick to tick — at 72 Hz most ticks got one
frame's motion and one in five got two — and a climb's release speed (the mean of the last
`PULL_WINDOW` ticks) came out wrong by where the release fell. Measured with the real `stepPlayer`
(`tickResample.test.ts`, `.probe/rate.ts`), worst over frame phase and release moment, against the
same pull at 60 Hz: **72 Hz 13.9 %, 144 Hz 5.2 %**, 80/90/120 Hz 0 %. `TickResampler` reads the
head's yaw and height and each tracked hand's position at the tick's own time, between the previous
frame's sample and this one's (`tickAlpha` from the accumulator): **0 % at every rate**. VR only, off
after a pause or a hitch frame, and a hand is never blended from before it was tracked.

- **The grip is not resampled.** Blending it survived its mutation — nothing says where between two
  frames a hand opened — so it was removed rather than kept as an untested claim.
- The intent is put back to the frame's own sample after the ticks, so the rendered hands and
  anything else reading it see the frame, not the last tick's blend.
- Four mutations, each failing its own test: yaw blended the long way round ±π, a hand blended
  from a stale untracked pose, the intent not restored, the tick always at the frame.

## Bots hold a guard

Bots never pressed `Buttons.Guard`, so nothing a bot did could take a hit: a player holding the
punch button and looking up — the cheapest head shot there is — out-hit a 0.7 bot 9.2 to 5.8 a
second (`.probe/vsbot.ts`, 8 seeds × 60 s). A punch is out in 0.09 s (`PUNCH_EXTEND`), faster than
anyone reacts, so the guard is not raised *at* a punch: `Bot.fight` holds it in stretches of
0.6–1.4 s, up with probability `0.15 + 0.6 × skill`, within 2.5 m of the opponent, and always when
winded (stamina < 25). The share of those head shots blocked: skill 0.9 51 %, 0.7 41 %, 0.4 25 %,
0.2 15 %.

- Against a 0.7 bot: head shots 9.2 → 6.1 a second, level body shots 4.9 → 5.0 (a guard covers what
  is behind it), a VR head jab 3.3 → 1.4. What the bot deals barely moves (5.8 → 5.6), so the guard
  is a choice for the player — head or body — and not a nerf to the bot.
- Bot Boxing (4 × 0.7, 8 seeds × 90 s): damage a round 1,445 → 1,467; hits counted 131 → 199,
  because blocked punches are hits too (`data: 'guard'`).
- Cage Fight uses the same `fight`, so its bots guard too; its tests pass unchanged.
- `bot.test.ts`: head-hunter share by skill, no guard out of reach, cover-up when winded. Four
  mutations (no guard, guard ignoring skill, no range, no winded rule), each failing its own test.
- **Distance in `fight` is 3-D** (`v3distance`): a test that puts a bot "1 m in front" without
  matching `y` puts it in a pit 4 m below and out of range.


## A headset's round ended on nothing

Found driving the end of a round through the desktop simulator. Three defects in `main.ts`, none of
which any unit test could see, because each is the wiring between panels rather than a panel:

- **The results screen is DOM, and a headset never draws DOM.** `onResults` called
  `shell.showResults` and nothing else, so a headset player whose round ended stood in a finished
  world with nothing in front of them and no way on but to take the headset off. `resultsMenu` is a
  `VRMenu` filled by `ui/vrResults.ts` (`vrResultsContent`, pure, tested): win or not, placement,
  coins and XP, the top six of the scoreboard, what the round unlocked, then **Play again** (the
  flat screen's own `playAgain`) and **Menu**. The two buttons are kept however long the list is —
  `VRMenu` drops rows past `MAX_BUTTONS` (12), and a 32-player scoreboard would have dropped them.
- **The wrist HUD was shown once, at boot, and hidden by the first results.** Nothing showed it
  again, so every round after the first was played with no HUD in a headset — and it had been on
  the wrist in the menu, with a stale round on it. It follows `setInMatch` now, with the DOM HUD.
- **The friends panel had no hover.** The XR loop called `update()` on the main and tuning panels
  only, so the friends panel never knew where a controller pointed and its trigger chose nothing.
  Every panel is updated now, from one list. (Not driven in the simulator: friends need a server
  session; the fix is the list itself.)

`check:xrsim` (41/41): wrist strapped on and shown in a round; `__kcEndRound` (webdriver only, a
practice round ends as its clock would — a round lasts minutes and the check runs at 1–2 frames a
second) → the results panel is up and the wrist hidden → the head is turned to the panel and tilted
down the rows until the ray hovers **Play again** (`__kcVr().hovered`) → the left mouse (right
trigger) starts the next round with the wrist back. Mutation: taking the wrist out of `setInMatch`
fails two checks (39/41): no wrist in the round, none after Play again.

## Holding grab and jump was a rocket, and it hid five climbing bugs

Found by a soak of every mode on every map (`.probe/soak.ts`): parkour on the outback emitted
**18,302 grabs and 18,302 launches** in one race. Launching off a grip read jump as *held*, and a
held grab re-gripped the next tick, so grab + jump held launched a player off any climbable wall —
or the floor — every tick: 7.4 m of rise in 3 s where climbing the same wall rose 0.3 m. It was the
only way bots ever climbed. Launching is a press now (`PlayerState.jumpHeld`). With the rocket gone,
what it had been covering:

- **The assisted climb gripped the floor.** The nearest climbable surface to the chest is often the
  ground a metre below; a PC player holding grab mid-floor froze. Floors (`isFloor`) and undersides
  (`isCeiling`) are never taken; at the foot of a wall the floor is skipped and the hand stays on the
  wall's plane.
- **A point exactly on a face has no normal side**: `closestSurface` answered straight up, which
  read the wall as a floor. The climb asks from `CLIMB_PROBE_OFF` (0.1 m) off the wall.
- **A held grab killed every launch** by re-gripping the next tick, and re-took a boulder right
  after mantling onto it (a grab and a mantle every other tick). `regripTimer`
  (`REGRIP_AFTER_LAUNCH`, 0.3 s) after either.
- **A mantle could not clear the lip**: a flat `jumpForce × 0.55` rose 0.4 m from 1.1 m below it.
  It now lifts the feet over the lip plus `MANTLE_CLEARANCE`, capped at a jump.
- **The jungle's tree village could not be reached** — platforms 12–16 m over open ground, the race's
  third checkpoint on one. Each now stands on a trunk at its outer edge (jungle `version` 11); a bot
  heads for the foot of something climbable under an overhead objective (`Bot.climbFoot`).

Six bots, 4 seeds × 200 s of parkour: jungle median furthest checkpoint 2 → 4, glacier and outback
unchanged at 4 and 3; launches without a press 0. `navigation.test.ts` → "a racer climbing" and four
locomotion tests hold it; seven mutations each fail one.

## A hand that closed mid-sweep stopped the body dead

VR core movement, measured on `stepPlayer` with synthetic arm strokes (`.probe/vr-core.ts`). The
model itself is Gorilla Tag's: while a hand holds, the body moves exactly against the hand's motion
relative to it, and a flight keeps its speed (no air drag). What was wrong was the tick a hand
closes. The anchor was set where the hand *ended* that tick, so the correction for it was zero and
`applyHandCorrection` **set** the body's velocity to zero: flying at 7.9 m/s, a hand planted while
already sweeping back at 6 m/s stopped the body for a tick, every plant. In a knuckle-walk the
fresh hand's zero was averaged with the holding hand's pull and halved that tick; the zero then sat
in the release's `PULL_WINDOW`.

`keepSweep` moves a fresh anchor back by the part of that tick's motion, against the body, that ran
**along** the surface, so the next correction carries it on. Motion **into** the surface is thrown
away: kept whole, a hand slapping down onto the floor as it closed bounced the body up (the
synthetic knuckle-walker hovered 0.3 m up, airborne 100 % of the time). Measured at the old yaw, as
`stepAgainstBody` is, so a head turn is not a sweep; skipped on a pose jump, whose `prevLocal` is
snapped but whose yaw is not (a 30° snap otherwise read as a 12 m/s sweep).

| arm stroke | knuckle-walk before → after | gallop (both hands, flights) before → after |
| --- | --- | --- |
| 3 m/s | 2.79 → 3.00 | 2.37 → 2.45 |
| 4 m/s | 3.62 → 3.81 | 3.60 → 3.75 |
| 6 m/s | 5.14 → 6.00 | 5.02 → 5.94 |
| 8 m/s | 6.48 → 6.86 | 5.17 → 8.38 |

A catch is unchanged: a hand still against the body that closes on a branch stops a falling or
flying body as before. Every Gorilla Tag P0 gate probe (`gt-gates*`, `gt-spoof`, `snapdrop`,
`rate`) prints byte-identical output before and after, and the climb-rate table did not move.
`locomotion.test.ts` → "a hand keeps the sweep it closed in"; three mutations (no sweep, motion into
the surface kept, no pose-jump guard) each fail only their own test.

`regripTimer` (from "Holding grab and jump was a rocket") does not reach arms-first VR: only a jump
press off a grip and the assisted climb's mantle set it, and arms-first sends no Jump.

### Two hands were a spring

`handTwoHandMultiplier` (1.3) scaled the hand correction when both hands held. The anchors are
fixed, so the extra 30 % is paid back by the error it leaves: a damped ring, not strength. A steady
two-hand pull measured exactly a one-hand pull, and each two-hand plant overshot for a tick and rang
for four (7.44 / 5.21 / 5.88 / 5.68 m/s against a 5.73 m/s gallop) — a jolt in the headset on every
plant. Worse, it paid to mash: opening and closing both hands every 3 ticks while pulling at 6 m/s
ran 6.07 m/s against 5.49 held (`.probe/regrip.ts`). At **1** the plant is flat (5.73 every tick)
and mashing buys nothing (5.25–5.42 against 5.33). The galloping figures above become 7.64 at
8 m/s strokes (8.38 was the overshoot); the knuckle-walk and every Gorilla Tag gate are unchanged
except E2, which reads 2.00 from the first tick. The slider stays in the tuning panel.
`locomotion.test.ts` → "takes hold with two hands without overshooting them"; the default back at
1.3 fails it (2.6 against 2.0).

## Crossplay: decided, and a VR speed multiplier was measured and refused (A20)

Full crossplay, no input-based queues until a ranked mode exists, no VR release multiplier. The
knuckle-walk chase table made arms-first look 1.2–1.6× over its chaser share, but a knuckle-walk
never flies; galloping (both hands together, `.probe/a3-chase.ts` with `GAIT=gallop`) at 8 m/s
strokes is already at parity (VR chaser 9–20 %, VR catches PC as often as PC catches VR). Gorilla
Tag's lever, the release speed × a constant, was patched into `releasePull` for the probe only:
×1.3 turned the gap round for vigorous players (VR 8.6 m/s mean against PC 7.2) and moved
6 m/s strokes inside the noise. It pays effort, not need. **Each chase cell is ±6 points at 16
seeds** — a lone row moving 5 points is not a result. Table and the condition that would overturn
it (real-headset stroke speeds): `docs/PERFORMANCE_BUDGETS.md`, "The crossplay decision (A20)".

## The third-person camera stood in walls (A4)

Measured on the real `PhysicsWorld` with six bots (`.probe/a4-occlusion.ts`, which imports the
shipped `game/thirdPersonCamera.ts`): the camera was within 10 cm of a wall on 3.7 % / 1.2 % /
3.4 % of frames (jungle / glacier / outback) and the player was hidden from it on 3.1 / 1.4 /
2.7 %. Now 0 % and 0.06 / 0.14 / 0.06 %. Three causes, one test each, each mutation-tested:

- **The pull-in ray tested a different line from the one the camera stood on** (orbit direction
  tilted up 0.12; the camera was then raised a quarter of `CAMERA_HEIGHT`). It is cast along the
  camera's own line.
- **A ray is not a camera**: running beside a wall the line misses it by centimetres and the camera
  stands in it. The point walks in until it is `CAMERA_CLEARANCE` (0.2 m) from every solid.
- **The 16/s ease dragged the camera through corners.** An eased point that is not clear takes the
  target. And with no room behind at all (backed into a corner, which was every remaining frame)
  it rises over the head and looks down, `LIFTS` 0.5 / 0.9 / 1.3 rad.

The camera only ever stands nearer the head than `THIRD_PERSON_CAMERA_DISTANCE`, so concealment's
vantages (which assume it can be anywhere out to that distance) still cover it. First person, the
default, never reaches this code.

## The whole game from a controller (console and Microsoft Store readiness)

A pad drove a round and nothing else. No pad button opened the menu (Start and Back/Share were bound
to nothing) and no menu read the pad, so a controller-only player stopped at the name screen. And a
menu opened over a match still fed the pad to the simulation: the A that confirms a menu row jumped
the player behind it. `ui/padNav.ts` (`PadMenuNavigator`, its own rAF, so it works before a match
exists) moves focus with the D-pad or left stick; A clicks; B clicks the screen's Back button (else
closes the menu in a match); Start toggles the menu, as Escape does. Left/right adjust a slider or a
drop-down. Not in VR, whose menus are 3-D panels.

- **A flat-screen menu owns the controls** (`GameClient.frame`, `menuOwnsInput`): under any shell
  screen the intent is zeroed, not sampled. VR excluded.
- **The press that closes a menu is the menu's** (`heldFromMenu`): whatever is held on the first frame
  of play is masked until released. Without it, A on Resume closed the menu and jumped; a mouse click
  on Resume would have been a punch.
- **`pickNext` scores edge gaps, not centres.** By centres, Down on Settings never landed on a slider
  in fifteen presses: a wide bar's centre is far off to the side of the checkbox above it.
- **`PAD_BINDINGS`** in `PCInput.ts` is the one table `readGamepad` reads and the tutorial lists
  (shown when a pad is connected), naming both pads ("A / Cross").
- `npm run check:pad` (CI browser job) stubs `navigator.getGamepads` and uses no keyboard or mouse.
  It sweeps all 8 screens off the main menu with `__kcPadNav.unreachable()` (webdriver only: a BFS
  over the same `pickNext` graph) and finds nothing unreachable. It then plays, pauses, changes a
  slider, backs out and resumes: 21/21. Three mutations each fail only their own check: no
  menu gating, no held-press mask, centre scoring (a unit test).
- **PlayStation is a native port behind a Sony partner account**, not a package. See `docs/STORES.md`
  → PlayStation Store and ROADMAP B9. PS VR2 players reach the VR game today through Sony's PC
  adapter and SteamVR, but that route has not been tried on a real headset here.

## Meta's focus checks: the Universal Menu paused nothing

Read from Meta's own list of common VRC failures (2026-11-20). Two checks failed by construction,
because nothing read a WebXR session's `visibilityState`. It goes to `visible-blurred` when the
Universal Menu opens, and to `hidden` when the headset comes off.

- **VRC.Quest.Input.4**: without input focus, ignore all input and stop drawing tracked hands.
  `VRInput.focused` is the state, and `sample` then zeroes buttons and movement and keeps the last
  pose, so a hand on a wall still holds and nobody falls for opening a menu. `GameClient` hides the
  local avatar's hands after `update`, which shows them again every frame.
- **VRC.Quest.Functional.2**: a single-player app pauses. A solo practice round stops the
  simulation (the accumulator stays at 0) and suspends the `AudioContext` (`AudioSystem.setPaused`).
  Online the room cannot wait; only the input is ignored.
- The desktop simulator's **M** is the Meta button (`device.updateVisibilityState`). `check:xrsim`
  checks four things while it is open: the round pauses, the tick stands still, the hands are hidden
  and a Space press reaches nothing. Closing it resumes the round (46/46). Two mutations each failed
  their own test: no input guard (unit), and the accumulator still running (`tick 2176 → 2206`).
- **`npx tsc -b` at the repo root writes `.js` next to every `.ts`, and vitest then imports the
  stale `.js`.** A mutant "survived" that way until the 327 emitted files were deleted. Use
  `npm run typecheck`, never a bare `tsc -b`. If a mutant survives against reason, run
  `git status --untracked-files=all | grep '\.js$'`.
- **Unreal / an Unreal MCP cannot run here.** UE5 on Linux is built from source in Epic's private
  GitHub org, which needs an Epic account linked. It also needs about 100 GB (28 GB free) and a GPU
  (none). Nothing in this session is connected to an Unreal Editor, and no report should say so.

## The Meta and Steam Deck checklists, measured (2026-11-20)

`docs/STORES.md` has both tables, each item with its evidence or "unknown".

- **VRC.Quest.Asset.2**: the Meta covers carried a tagline, which is the failure word for word.
  It was removed (`TAGLINE = null`). Do not put one back.
- **VRC.Quest.Functional.7**: going offline fell back to practice silently. A headset saw nothing,
  because the HUD is DOM. `connectionNotice` now puts a line on the wrist panel (`connection` is in
  `WRIST_FIELDS`) and shows a flat toast. Mutation: deleting the wrist line fails `wristPanel.test.ts`.
- **VRC.Quest.Input.6**: a bare hand three.js has lost (its joints are `visible: false`) is held
  where it was, so a climber does not drop, and it is not drawn (`VRInput.handVisible`). Mutation:
  reading invisible joints fails `VRInput.test.ts`.
- **Glyphs follow the input in use, not what is plugged in** (`platform/activeInput.ts`, set by
  `PCInput` key/mouse/pad activity and by `padNav`). Mutation: hints keyed on "a pad is connected"
  fails `PCInput.test.ts`.
- **Steam Deck**: `check:pad` runs at the Deck's 1280x800 and fails on text under 12 px, Valve's
  recommendation (9 is required). Five 11 px styles were raised to 12. A Linux build is in
  `pack:steam`.
- Unknown until a headset: Input.8 (the system gesture). **Security.1 (entitlement check) is not
  required**: Meta's VRC table marks it recommended, and it guards purchases a free game does not have.

## The high tier drew without antialiasing, and at four times the pixels

Asked for realism and light (`Gerçekçilik, ışıklar`). Reading the post-processing chain found two
defects before anything was added, both pinned in `render/postChain.test.ts`:

- **`antialias: true` multisamples the canvas only.** With post-processing on, the scene is drawn
  into `EffectComposer`'s own target, created with no samples, so the high tier — the only one that
  both antialiases and post-processes — had the hardest edges in the game. The target carries
  `COMPOSER_SAMPLES` (4) now.
- **The pixel ratio was applied twice.** `EffectComposer.setSize` multiplies by its own pixel ratio;
  `Renderer.onResize` passed it device pixels, so a 2× display drew the chain at 4× the canvas's
  pixels (and bloom, resized separately, at another size). `resizePostChain` passes CSS pixels.
- `EffectComposer.dispose` frees its own buffers, not its passes': bloom's mip chain leaked on every
  governor tier change. `disposePostChain` frees every pass.

**Ambient occlusion** (`SolidGtaoPass`, three's GTAO, `AO_RADIUS` 0.9 m world-space, blend 0.85) runs
on the high tier only, never in VR (`profileFor` has no post-processing there). Its normal pass
draws everything opaque, so `skipInNormalPass` hides what is not drawn as a solid surface: anything
transparent or not writing depth (the VR vignette quad, the cage fence, a role ring at opacity 0,
water) and sprites (name tags). Four mutations, each failing its own test.

**The first A/B frame found the AO pass painting every log and bush black.** Props and logs ship
without a normal attribute and are drawn with `flatShading`; GTAO's own `MeshNormalMaterial` is not
flat, read the missing attribute as zero, and scored them fully occluded (jungle canyon, fixed
camera: the fallen log went from tan to near black, the ferns dark green to black). Its normal
material is flat now (`postChain.test.ts`). **Any override-material pass must handle normal-less
geometry** — `.probe/ao-ab.mjs` (`window.__kcAo`, webdriver only) is the check.

## Gorilla Tag parity: a hand that tags, and a hand that knocks

Asked that nothing Gorilla Tag has be missing (`Gorilla tag oyundan eksik kalan özellikleri olmasın`).
Compared at the design level only — what a player can do, never code or art. Already here: arm
locomotion and climbing, bouncy mushrooms, tag / infection / hunt / freeze tag, room codes,
proximity voice, friends and parties, cosmetics, throwable balls. Missing, in the order taken:

1. **A hand never tagged.** `findTags` measured body centres only, so a headset player's arms did
   nothing in tag. `handGap` now tags with a hand within `HAND_TAG_REACH` (0.12 m) of the target's
   capsule surface: a tracked hand unless it is a pose jump, a placed hand during a throw (`striking`
   — the punch button is the PC/mobile swipe). Server positions only; the envelope `sanitizeIntent`
   clamps hands into bounds what a modified client can reach. Bots are byte-identical (they neither
   track hands nor throw in chase: 75 / 131 tags over 8 seeds on jungle / outback, both ways).
2. **A hand on a surface made no sound.** `detectHandTaps` (`locomotion.ts`) emits `handTap` once per
   arrival of a tracked, unanchored hand within `HAND_TAP_DISTANCE` (6 cm) at ≥ `HAND_TAP_SPEED`
   (0.7 m/s), re-armed past `HAND_TAP_RELEASE` (12 cm). Audible from everyone in earshot (the
   material's landing recording, quiet and bright, `handTapLevel`), and a short pulse in that hand.
   Three mutations each fail `locomotion.test.ts` → "reports one hand tap per arrival"; the speed
   rule's first test could not fail — its slow hand never reached the wall — and was lengthened.

Still to do, in order: swinging vines (`GripKind 'vine'` is authored and inert), swimming (water is
only slippery floor), moving platforms.

## Baked ground occlusion: every tier, every frame, VR included

Asked for realism on every frame (`Gerçekçiliği arttır oyunun her karesi için`). Screen-space AO
(`postChain.ts`) is high tier only and never in a headset, so on every other frame ground under a
tree, against a cliff or beside a boulder was lit by the sky as brightly as a clearing.
`render/groundOcclusion.ts` bakes it at load from the level's own `PhysicsWorld`: 19 fixed rays per
terrain vertex (`GROUND_AO_DIRECTIONS`, `GROUND_AO_REACH` 8 m, quadratic falloff), stored as a
`groundAo` attribute; `withGroundOcclusion` multiplies **indirect light only** by it (direct sun is
the shadow map's). Zero per-frame cost. Measured: jungle 110 ms / outback 63 ms at load (desktop),
36 % / 11.5 % of the ground below 0.9. The glacier has no terrain and is not touched.

Three sampling mistakes, each found by the wall test and now pinned:

- **Rays weighted by elevation alone undercount a wall.** Each band carries its share of the
  cosine-weighted sky (sin²b − sin²a), so the weights sum to 1.
- **Band offsets decide what an axis-aligned wall catches.** Stepped 0.7 rad per band the foot of a
  wall caught 3 of 8, 2 of 6 and 1 of 4 rays; a half step still put two of six along the wall. A
  quarter step (π / 2n) splits every band exactly in half on both axes, with no ray along one.
- **A linear falloff at 4 m left the foot of a 6 m wall at 0.87.** Quadratic at 8 m blocks 0.38 of
  the sky there against the geometry's 0.48, and fades with no edge.

The terrain material gets its own program key: surface materials share `triplanar:…`, and a box
handed the terrain's program reads the missing attribute as 0 and goes black. Seven mutations, each
failing `groundOcclusion.test.ts`. Not yet checked in a rendered frame.

## Hands with fingers, arms, and legs that had never come off

What anyone saw of a hand was a 9 cm ball: in a headset, in first person, on every VR player.
`render/HandRig.ts` is an arm and a five-fingered hand as **one skinned mesh** (18 bones, every part
rigid to one bone, one draw call an arm), built the first time a hand is shown, in the animal's
colours. Rendered and looked at for seven animals, open, pointing, in a fist and gloved.

- **Bare hands draw the runtime's own joints**; a controller draws its trigger as the index finger,
  its squeeze as the other three and a thumb touch as the thumb (`platform/handPose.ts`,
  `VRInput.handPose`). Presentation only: nothing of it is sent, and a remote player's hand is turned
  along their arm (`reachQuaternion`), closed when the snapshot says anchored.
- **Frames.** The hand is +Z to the fingers, +Y out of its back (the gloves' frame); WebXR joints are
  -Z along the bone, half a turn away. A *grip* space is neither: -Z towards the thumb, +X out of the
  back of the right hand and -X of the left's, fingers along -Y. The palm is -Y, so a finger closes
  about +X.
- **Tracked arms replace the model's own** (`ARM_BONES`), starting at the model's shoulder bone. The
  frog has no arm bones; its forearms are moulded on.
- **First person rests the hands in the corners of the view** (`ViewHands`) and takes them to where
  the simulation has them within 0.05 s of a throw, guard or grab (a throw extends in 0.09 s).
- **The legs had never come off a real animal.** `setLegless` looked up `thigh.L`; three.js loads it
  as `thighL` — the trap this file already names. And fixing the name was not enough: every shipped
  clip keys the *scale* of every bone, so a bone collapsed once is back next frame; `hideLimbs` runs
  after each mixer update. The old test built its own skeleton, dots in, no clips. `HandRig.test.ts`
  loads all sixteen files with their clips playing. Quadrupeds lose their back legs and keep the
  front pair, which are their arms. Found by looking at a store screenshot.
- **Left was whichever controller connected first.** three.js numbers controllers by connection and
  the trackers' order was read as left and right; `VRInput.handAt` goes by `handedness`.

Eleven mutations, each failing its own test (one more survived until the single-hand case was asked).

## Coats, eyes, gloves, the cage and water: what a flat colour was hiding

The owner asked for everything to look real. Each of these was judged by rendering it and looking
(`probe-hands.html`, `probe-glove.html`, `probe-level.html?level=&tier=`, untracked, served by the
client's own vite; `.probe/level.mjs` shoots fixed cameras through the real `Renderer`).

- **Animals** (`render/dressModel.ts`, `coat.ts`), done once a model on load:
  - The generator paints whole triangles, so every colour boundary was a saw blade. Colours are
    averaged onto welded vertices (parts share a place, not a vertex). That rubs out one-triangle
    stripes, so the tiger's and raptor's are drawn by the shader.
  - **Fur, scales, feathers, skin or cloth by the bind-pose position**, three reads of one 256² height
    tile, relief from its screen derivatives: no UVs, and it moves with the skin.
  - **Eyes were flat black polygons, and eight of the sixteen lacked a pair** (four had one eye, four
    none). Mirrored patches become wet balls; a lone one is mirrored; bear, panda, raccoon and dragon
    are placed by hand (`PLACED`). Each is put on the skin itself, because no sculpt is a mirror image.
  - **Skinning ignores the mesh's node.** Taken through `matrixWorld`, the eyes floated a metre behind
    the head; a point of the sculpt goes to a bone by `boneInverse × bindMatrix`.
- **Boxing gloves** (`render/gloves.ts`): a smooth union of pads with its skin walked in from outside,
  2,080 triangles, sewn leather, laces. The mitts are the same shape at 0.72.
- **The cage** (`Cage.ts`): canvas lid with a paw, red and blue corners where the teams stand
  (red on -Z), padded posts, round woven wire. The fence keeps its one flat colour; the relief is in
  a normal map, so the far haze did not darken.
- **Water** (`render/Water.ts`): two ripple layers along the channel, clear at the bank and dark in the
  middle, foam at the edge, a mirror at a glance. Bank distance is arithmetic on the box, never a
  depth read. The triplanar `uFlowOffset` it replaced is gone.
- **Shadows** covered 140 m in one map, 7 cm a texel at high and 14 at medium: staircases.
  `shadowFocusFor` covers 90 m, led 22 m ahead, moving in whole texels as the light sees them so edges
  do not crawl. `PCFSoftShadowMap` is deprecated in three 0.182 and falls back with a warning.

- **Fallen logs** wear the trees' bark over their own paint, smooth-shaded: drawn as a prop they were tan
  clay. Paint times bark is dark and red, so the material's colour is over 1 to bring it back.
- **A store shot with nobody in it is another round's turn** (`pack-meta-listing.mjs`, three tries): a run
  stuck against a ledge for its whole search used to hand back rock.

Built on load (container CPU): canvas 205 ms, fur 155, leather 81, water 50, scales 9.

**A surface whose photograph is coming is generated at 128², not 512²** (`STAND_IN_SIZE`): it shows for a
second or two, and full size cost a quarter of the first map build (2.13 → 1.62 s). That build is also
why the test timeout is 20 s: it passed 5 on a busy CI runner and failed a test with nothing wrong.

## Trees are built from their colliders, in code

`render/Trees.ts` builds every trunk, bough, limb, crown and bush of a map into **two meshes** (wood,
leaves) from the level's colliders (`drawAs: 'trunk'` via `LevelBuilder.trunk`, `'branch'`) and the
`tree`/`bush` props. Nothing is downloaded: no `tree-N.glb` or `bush-N.glb` on a map with trunks.
`treeSpeciesFor(level.id)`: outback = river red gum, else broadleaf. `treeDetailFor`: foliage budget
≥ 160 full, below it (low tier, headset) lite. This replaces "Trees were posts with planks".

- **Bark keeps to the cylinder** over the climb: +3.2 / −7.9 cm. Roots flare 0.30 m, gone by 0.8 m;
  caps are the collider's top; bough tops within 3 cm. Leaves keep out of `keepClear` (2.1 m over trunk
  tops, platforms and boughs).
- Triangles, trees + bushes: jungle 113k full / under 35k lite (the four vine trees are 12k of it),
  outback 43k / 14k, replacing 125k / 82k and 94k / 65k of models. Quest overdraw is **not measured**.
- **A trunk laid with `cylinder` is a post, and its boughs are then nobody's**: the vine trees came
  back from their branch that way, and the count tests caught it.
- Leaf cards are lit by the crown's normal, not their own, with the back-face flip undone.
- **A cut-out leaf's alpha must not reach the picture.** `alphaToCoverage` wrote it, and the high tier's
  post chain turned it into a white outline round every leaf. Custom blending replaces colour and
  keeps the target's alpha.
- The AO normal pass skips `alphaTest` materials, or each leaf occludes as its whole square card.
- Only leaves carry the `sway` attribute; wood never moves, because it is climbed.

## Small plants, bounce pads and termite mounds are built in code

`render/Plants.ts`: mushrooms, flowers, crystals and stalagmites (three shapes a kind, no downloads;
`mushroom-N`, `flower-N`, `crystal-N` and `stalagmite-N.glb` are no longer loaded), and two colliders drawn
as what they are. A bounce pad was the bare green cylinder with a small mushroom on top; it is a giant
toadstool filling that cylinder now, snow-capped on the glacier. A termite mound
(`LevelBuilder.mound`, `drawAs: 'mound'`) was a dirt drum with a spike in it.

- Pads and mounds are a unit cylinder shape stretched by `fitToCylinders`: carved inwards only, crown at
  the collider's top. Triangles are held to what the sculpts cost, under half of it at the lite detail.
- **`LevelBuilder.rocks` only knew y = 0**, so the outback gorge's eleven boulders, meant for its bed,
  hung 15 m over it; the jungle canyon's falls rock hung 2 m over its pool. `rocks` takes `floorY`, and
  `rocks.test.ts` refuses a boulder with air under it (the canyon's seven jump islands are the
  exception, and deliberate). Jungle `version` 13, outback 10. Bots, 12 seeds: 0 falls, stuck
  29 → 32 of 5,688 on the outback, jungle unchanged.
- The gorge's loose rocks are `solidRock` now; the road's pebbles wear the map's own red stone, not moss.

## Deep water, and swimming in it

`LevelDef.pools` is water you are *in*: a volume with a surface drawn as ordinary water and colliding
with nothing, over a solid bed. `player/swim.ts` has all of it. The jungle river's southern reach
(z 20–54, 2.65 m) is the one pool; jungle `version` 12. Shallow water elsewhere is unchanged.

- **Swimming is a function of position** (feet over `SWIM_DEPTH` 0.8 m under), so nothing is on the
  wire and `PlayerState.swimming` is recomputed at the top of every tick.
- **The pool is dug last** (`LevelBuilder.pool`, after the scatter), so every random draw is the same.
- **Measure whether anyone goes there first.** The cave pool was dug first: bots spent 0 s in it, past
  the 67.5 m leash. All 88 m of river deep cost tags (494 → 289 over 48 seeds); with the northern
  crossing shallow, 993 → 932 over 96, about one standard error.
- A still player's eyes settle 0.25 m over the surface; stick 3.6 m/s, half a run; arms at 4 m/s pull /
  1.5 m/s recovery 2.5 m/s. **A stroke needs the square of the palm's speed**: in proportion to it, a
  pull and its return cancel however they are swum.
- **`touchingWall` is true one tick in twelve** for a body pressed on a wall, so a hop at a sheer bank
  usually did nothing. `besideWall` asks the world instead; `atPoolEdge` refuses the wall jump back in.
- Bots make for the bank they beat their chaser to, chosen once per swim. Stuck 2.21 → 2.02 %, 0 falls.
- Open: no swim animation, and no drowning, so a diver holding crouch can stay down (the owner's call).

## Something going into water

`render/WaterSurface.ts`, presentation only, nothing on the wire. A `land` on water carries the fall's
real speed in `data` (its `magnitude` stays capped at `SPLASH_MAX`, for the body); `splashSize` is that
over 12 m/s. In order: a crown of drops, the jet when the hole closes (`WorldEffects.splash` queues it),
rings running out at 1.5 m/s, foam, and bubbles where there is depth. `WaterContacts` follows bodies
frame to frame for wakes, breath, drips (4 s after climbing out) and balls.

- Rings are 16 `vec4`s in the water's fragment shader; with none live the loop ends at once. The low
  tier draws untextured water and has the spray without the rings.
- **Compute the open-water foam from the ripples before the rings are added.** Taken after, every ring
  crest was steep enough to count as a whitecap and a splash was a flat white target.
- `splashPlan` is the sound, pure: slap, rush, the rising note of the cavity closing, drops. With the eye
  under, everything but voices goes through a 520 Hz low-pass (`setUnderwater`).
- Drops live exactly as long as their arc (`airTime`), so none is seen falling through the surface.

## Cannonball, breath and thrown water

- **Cannonball** (`modes/cannonball.ts`, twelfth mode, eleventh door): the best single dive of the round
  wins. Metres fallen × 8, tuck (crouch in the air) ×1.25, inside the floating ring ×1.2, +6 for each
  player within 4 m. It is played off `LevelDef.boards` (3, 6 and 9 m, `LevelBuilder.board`) over the
  jungle's pool and, on the two maps whose floor is a box and cannot be dug, a walled `tank`.
- **Breath is `stamina`**: 20 s under, back in about 3 at the surface, and at nothing the swimmer is
  `winded` and floats up whatever they hold. Nobody drowns; it ends sitting on the bed for a round. Both
  were already on the wire, so nothing was added to it. The HUD's charge bar shows it, the wrist too.
- **`splash`**: a tracked hand, or a button player's punch, driven through the surface at 2.6 m/s throws
  water along its own direction. Whoever is in the way drips, and gets it in the face.
- A bot swimming to an objective holds jump: `swim` reads that as up, and out over an edge.

## Timber

Every wooden box nothing else draws (`isTimber`) is boards now (`render/Timber.ts`): decks on bearers,
or siding nailed between corner posts, inside the box and flush with its top. They were drawn in the
`wood` surface, which is bark. `metal` is corrugated iron, ribs up the wall, and opts out of
`TRI_VARIED`, whose turned second read would weave them.

## Swinging vines

`LevelDef.vines` are ropes with no collider, hung by `LevelBuilder.vine`, which refuses one with
nothing solid over it or anything within 0.6 m of the rope. `player/vine.ts` is the mechanic. A held
vine is a pendulum hung from the *hand*: a tracked arm hauls the body up it, a button player's arm is
fixed. Grab takes one within 1 m, the stick pumps it, jump leaves with a hop, letting go keeps the
velocity.

- **Nothing is on the wire.** `Climbing` with an anchored hand was a state no player could be in, so
  the two flags together say "on a vine"; anything new that sets both breaks this. Worst correction
  100 ms behind at 20 Hz: 1.1 cm (button), 1.2 cm (headset).
- Energy only falls. The stick pumps to 35° in 4 s, 50° in 8 s, no further; fastest 9.3 m/s.
- Six on the jungle: four over the river at z = 28, two between tree-village platforms, built after
  `enclose` and `hideSecrets` with no random draws. A swing is not a climb (`measureTravel`), or holding
  W on a vine earned Master Climber.

**`applySnapshot` never restored `hand.local`**, found by the vines: every rewind started a tracked arm a
round trip ahead of itself, and a fast pull on a wall read as a pose jump. Measured through the codec,
a headset climber was corrected by 14.9 cm; under 5 now (`vine-prediction.test.ts`).

## Contact shadows where there is no shadow map

Every headset below the high tier and the low tier on every flat screen draw no shadow map
(`profileFor`), so a player, a ball or a legless torso had nothing under it. `render/ContactShadows.ts`
lays a soft patch straight down under every drawn body and every ball — the sky's shadow, not the
sun's — one instanced draw call, one physics ray each, only while `currentProfile.shadows` is false
(with it on, a second patch under a jumping player would be a second sun). It fades out by 5 m of
height and widens as its caster rises; it fades into fog with the ground it darkens.

- **The footprint is measured, not tabled** (`measureFootprint`, 5th–95th percentile of the model's
  vertices in the body's frame, at build and again when the model lands). Measured per animal: the
  quadrupeds are 0.21 m across and 0.73 m along, centred 0.24 m behind; the waddlers 0.45 m across;
  the shark's and the dragon's tails lie 0.9–1.2 m behind them.
- **The patch's basis is (normal × forward, normal, forward)**, which is the body's *left*. The
  body's right would mirror the matrix, flip the winding and cull every patch; `ContactShadows.test.ts`
  holds the determinant positive at four yaws (mutation: crossing the other way fails it).
- **Drawn the body's own size it was invisible**: the first real frame changed 64 pixels under a
  kangaroo, nearly all hidden behind it from the third-person camera. It reaches
  `CONTACT_SHADOW_REACH` (1.35×) past the body now, with a single smoothstep falloff: 215–298 pixels.
  From behind it is still subtle; it is for seeing other players and balls, and above all for judging
  a jump's landing in a headset, which nothing here can look at.
- `window.__kcContactShadows(on)` (webdriver only) toggles it and returns how many patches the last
  frame drew, the caster count and whether a shadow map is on — `.probe/cs-ab.mjs` is the A/B.
- Seven mutations each fail their own test: no height fade, a mirrored basis, yaw ignored, normal
  ignored, no fog fade, no spread, no wall guard.

**A container reset takes uncommitted work with it.** This whole change was written once, lost when
the container was reclaimed after a month idle, and written again from the conversation. Commit
before waiting on anything long.

## Movers: rafts, hoists and rope bridges

`LevelDef.movers` move boxes as a sine of the tick (`world/movers.ts`), so nothing is on the wire: a
client rewound to a snapshot's tick has them where the server had. Each `Simulation` moves its own
copies (`ownMovers`); a level is shared by every room. `Movers.carry` takes a rider and any hand holding
one along *outside* the `stepPlayer` window, so a ride is not travel. `render/MoversView.ts` draws them
from the colliders of this client's own simulation.

- **A one-way platform lets through a body more than 9 cm under its top.** Bridge planks were one-way,
  and where the bridge climbed each plank was that far above the one before: a runner sank through it.
  They are solid `wood` now; rafts and hoists stay one-way, so a hoist coming down passes you.
- Bots never ride them: 12 seeds a map read identical to the commit before.

## Croc Crossing, from Gilla's Don't Splash

GILLA (gillavr.com, read 2026-12-21) has three modes: hauling loot past a monster that hears you talk,
one player as the monster with sonar, and a flooded hall of sinking platforms with something in the
water. Mechanics only were taken, never names, art or maps. `modes/crocodile.ts` is the third: seven
crossings of `LevelBuilder.crossing`'s pool, 26 s for the first and 14 for the last.

- **Pads sink by the clock, not under a foot** (`MoverDef.wave: 'dip'`), so nothing is on the wire, a
  client predicts them exactly, and nobody is drowned by another player's hop. Two a row, half a lap
  apart: a row always has one up.
- **The crocodile is a `driven` body**: position on the ball channel, no physics. Balls are never removed
  from the wire, so a finished round puts it at y −90 and the client does not draw it there.
- It hears a swimmer after 1 s (`HEARD_SECONDS`). Without it, six bots lost two or three in the first two
  seconds. It is slower than a swimmer on the first crossing only.
- **A bot told to wait where it stands walks away**: an `arrive` objective at its own feet creeps at
  2.5 m/s for ever. Give it a fixed place.
- `LevelDef.pools` keeps the crossing's pool last; tests and Cannonball read `pools[0]` as the map's own.
- `PROTOCOL_VERSION` 5 (a body kind was added).

## Bunyip, from Gilla's Be the Monster

`modes/bunyip.ts`: one player hunts by ear for 140 s. Sprinting (> 7.6 m/s), a hard landing (> 9 m/s) or
talking (`voiceLevel` > 0.25) leaves a `mark` where you were; every 20 s it calls and everybody's goes up.
The marks are `ModeStateView.markers`, so everyone sees them and nothing new is on the wire; positions
stay withheld by `conceals`. Bots, 8 rounds a map × 6: it caught 2–5 of 5, and all five in 2 of 24 rounds.

- `render/bunyipDress.ts` is a coat over the player's own animal. **`Material.clone` drops
  `onBeforeCompile`**: copy it, or the fur comes back as plastic.
- `voiceLevel` comes from the client, so a modified one can talk unheard. It is not a security boundary.

## Skies: sunset, night, rain and snow

`skyAt(levelId, round, modeId)` (`core/world/skies.ts`) says which sky a round is under; the server sends it
in `welcome` and `room` (`sky`), practice counts its own rounds and opens by day. Looks only: rain makes
nothing slippery. `render/moments.ts` holds each one's photograph, light and fog; the Bunyip is always night.

- Three Poly Haven skies shared by all maps, fetched only when needed. A night at a photograph's own
  brightness was black on the ground; it is about a quarter of a day.
- The sunset's light is 21° up, not the photograph's 2°: lower, every floor is in its walls' shadow.
- `render/Weather.ts` drops end at a measured roof map, so it rains on the forest and not in the cave, and
  the sound goes dull under a roof. `WETNESS` and `RAIN_ON_WATER` are single uniform objects every
  world material shares. All of it is one or two draw calls.

## Night Haul, from Gilla's Base

`modes/haul.ts`: co-op, 4 + 3 a player nuggets carried to camp in 240 s, always at night. Nuggets are ordinary
holdable bodies; the yowie is a `driven` one that walks by rays (`walk`: straight on, else the least turn with
room). It goes to a voice (45 m), a sprint, a hard landing or thrown gold, and chases what it can see within
11 m at 6.6 m/s against a run's 7.2. Being caught costs six seconds. Six bots, 4 rounds a map: all 12 won, in
76–188 s; bots do not avoid it.

- Bots took no gold until `Objective.hold` closed their hand, and drew the yowie until `Objective.quiet`
  stopped them sprinting.
- `render/Yowie.ts` is an `Avatar` fed a made-up snapshot, scaled up. Sounds of a monster calling must not
  throw `checkpoint` sparks: they pointed at it.

## Every headset frame, stepped: the view stuttered twelve times a second

`npm run check:headset` runs the built game in the emulated headset (`?xrsim=stereo`) on a held clock, one
frame per 1/72 s (`--hz 90`, `--shots <dir>`, `--only rain`), and counts what each frame would hand a Quest.
Draws are counted and not made, except into textures and for photographs, so 1,700 frames take a minute.
It cannot say a Quest's frame rate. Over both eyes, worst scene: 238 calls, 640k triangles; rain adds 4 and 7k.

- **The view was drawn where the last 60 Hz tick left it**: walking at 72 Hz, 36 frames of 216 stood dead
  still. `game/tickMotion.ts` draws the body, bots, balls and movers between the last two ticks (0 frames now,
  speed change 41 % → 0.4 % a frame). A free hand is this frame's controller, a holding one stays on its
  hold. Anything new drawn from `sim` directly will shake beside them: go through `drawn`/`sceneMotion`.
- Steps are eased by the tick, not the frame, or an interpolated landing reads as an unexplained snap.
- `TRI_BROKEN` hides the tile at the basic tier (what a headset runs) in the reads it already made.
- **A shader that fails to compile passes every number**: the ground was missing and all six scenes were
  green. The check counts console errors; and look at the pictures.
- A probe that skips draws must not skip those into a framebuffer: the sky map is made once, and was black.

## Bedrock: the rock inside a map is laid in beds, and the land beyond it has something on it

`render/Bedrock.ts` draws every unmarked rock, stone or red-rock box (`isBedrock`) as one mesh a surface:
beds set back by up to 0.3 m with a line of shade under each, worn rims, stains, and moss on the jungle.
Carved, never built out; tops are the box's tops. The edge walls take the same colours (`stainRock`).

- **Everything is a function of the place, not the box**, so two boxes that make one wall show no join. A side
  against another solid is not cut; ask that from just off a corner, because a point on a surface is in nothing.
- Dead level lines read as masonry: `bedWander` bends them. Triangles, full / headset: 55k / 21k on the jungle.
- A slab of 60 m² or more in the open is a floor (level, tinted with silt, damp and shade at the walls,
  `floorTint`) or a roof (worn up by at most `BED_DEPTH`). `dripstoneGeometry` hangs from roofs and collides with
  nothing, so it keeps `DRIP_CLEAR` (5 m) of air under its whole root. `columnGeometry` draws rock cylinders.
  All of it is in the one mesh a surface: jungle 78k triangles full, 27k in a headset.
- `DistantLand`'s `LAND_GLSL` puts treetops, snow and rock ribs, or strata on the ring, worked out in the shader
  round the ring and up the slope. Laid on the plan, each crown on a steep hill was drawn out into a scale; and with one size of noise the
  forest was tiled and the snow a zebra, so edges use `landRough` (three sizes, one in a headset: `LAND_LITE`).
- Practice was the same round for ever: one seed. `practiceSeed(round)`; the first of a session is still 1234.
- `LevelBuilder.boulder` is what a map's loose rocks are made of: grey ones stood in the red gorge.

## Photo mode

`O`, or Photo mode in the pause menu (`game/photoMode.ts`, PC only). The camera goes round the player on the
third-person camera's own line, at its distance or nearer, because the server sends whoever *that* camera could
see (`concealment.ts`): a free camera would look over walls. Solo rounds freeze; online ones do not, and the
player stands still. The controls are sampled into `photoIntent`, which never reaches the game, and the look is
handed back on leaving. `Renderer.photograph` draws one frame 2560 px long and calls `toBlob` in the same turn:
the canvas keeps nothing after a frame is shown. Names and role rings are left out. `check:pad` takes a photo.

## Everyone is a kangaroo, and the coat is what differs

The owner removed every other animal (2026-12-22): `LAUNCH_ANIMALS` is the kangaroo alone, and only its
sculpt, provenance and `.glb` are left. Older sections still name sixteen animals. `characters.py` keeps
its other body plans; nothing builds them.

- Looks are the `skin` and `pouch` cosmetic slots. `render/hides.ts` paints a coat vertex by vertex from
  where a point is on the body; the first eight are real kangaroos, from photographs. `teamCoat` puts
  Conversion Duel's sides in red and grey, whatever the player wears. A pouch joey is the kangaroo's own
  head, scaled. The yowie is a black kangaroo at 1.45x.
- `dressModel(...).wear(fur)` repaints the model that is on: the refined sculpt is made once and cached, and
  each coat is one painted copy. `Room.redress` tells the room at once (a `joined` for a player already there).
- **Aurora, Magma and Nebula are moderators' only** (`unlock: 'moderator'`). `mayWear` asks the server's
  `KC_MODERATORS` list, never the profile: nothing grants or sells them, an id written into a save is
  dropped, and one is off a demoted moderator at the next room. Their light is GLSL in `coat.ts`, on `COAT_TIME`.
- `render/refine.ts` welds the sculpt's four parts and, at `full` detail, cuts each triangle in four on the
  curve of its corners. A headset and the low tier get `lite`: same colours and eyes, the file's triangles.
- Hair is 14 instanced layers (`fur` mesh), half of them past 3.5 m, none past 10; `furLayers`. Never in VR.
- **A shrunk leg bone leaves threads**: a vertex only partly on a shin or a foot hung between the two. It goes
  wholly to the leg now. Snapping the thighs as well opened a hole at the tail.
- **The yowie never got its sculpt in the game**: `upgradeToModel` asked whether the avatar was a player's. It
  asks whether it is still in the scene.

## Crates

`content/crates.ts` has what is in one and the odds (70 / 24.5 / 5 / 0.5 %), `progression/crates.ts` the draw.
One for every three rounds of 45 s or more, or 500 coins. **Never for money, looks only, odds on the screen**;
if coins are ever sold, the rating answers in `docs/STORES.md` change with it. The draw is the server's
(`crypto.randomInt`, `POST /api/crates/open`), a legendary comes by the 200th without one, and a rarity gives
something the player lacks while there is any.

- `render/CrateReveal.ts` is a `THREE.Group` that knows nothing of where it stands: `ui/CrateStage.ts` gives it
  its own canvas on a flat screen, `main.ts` puts it in front of the player in a headset; see "The hut a crate is opened in".
- **Every hat, pack and wing vanished a few seconds after joining.** `attachModel` hid every mesh of the
  stand-in body, and the cosmetics already hung on it; the game always dresses first and loads second. Every
  test and probe did it the other way round. Test the order the game uses.

## A test link one person can play

The owner opens the live link alone, usually on a phone. Each of these made that useless, and none of them
failed a test:

- **Play alone was "Waiting for players (1/2)" for ever.** Public rooms seat bots now (`Room.seatBots`,
  `KC_BOT_FILL`, 6 in all): five seconds after somebody arrives, only before a round starts, one fewer for each
  person who joins, home with the last person to leave. Their ids are `bot:N` and their names end in "(bot)".
  `playerCount` and `players` are people only; `RosterEntry.bot` keeps them out of voice and Players & safety.
  Private rooms and modes with no clock have none. About 1.9 % of a core a room.
- **The first visitor waited for maps nobody had asked for.** The server listens first and builds them after
  (`RoomManager.warmUp`): at the free plan's 0.15 of a core they were about 16 of the 28 s a sleeping server
  took to answer.
- **Whoever had opened the game once saw that day's kangaroo for ever.** Models, textures, sounds and skies keep
  their names, and were sent as `immutable` for a year and served from the worker's cache first. Only
  `/assets/*` has a hash in its name. The rest go out `no-cache` with an ETag of their content, and the worker
  asks the server first (`freshFirst`, held by `check:pwa`).
- **A phone's HUD** (`kc-hud--touch`): scores on the left under Menu, the gear below the clock when it is held
  upright. `.probe/phone.mjs` lists every pair of HUD parts that overlap, and any part off the screen.
- **Pressing Start left a dead name screen for the 7 s it took to build the world**, and coming back showed an
  empty dark page: three frames painted from the press to the menu. `ui/Splash.ts` is a hopping kangaroo in
  `index.html` itself, up before any code; it moves only `transform` and `opacity`, which the browser animates
  while the page is busy (459 frames, longest gap 44 ms). `cover()`/`uncover()` in `main.ts` put it up round
  anything that builds a world, a room on another map included. **Await `painted()` before the work**: put up and
  worked behind in one turn, nothing is ever drawn. A headset has `LoadingCard` instead, words in the dark.
- `Renderer.prepare` asks for every shader at once and polls. This container's software GL has no
  `KHR_parallel_shader_compile`, so what that saves on a real graphics card is **not measured**.
- **A mistyped room code** was sent six more times over twenty seconds and ended in a practice round, with nothing
  said. Close code 4004 is an answer now: back to the room screen, the code in its box and the reason under it.
- **The blink, the wall cover and the vignette stopped 50 degrees out**; a Quest 3 sees to about 55. Found in a
  screenshot of the headset. `Vignette.test.ts` holds the pane to 65.

## Everybody gets about on their arms

The owner, 2026-12-22: no WASD, arms as in the arm-locomotion games, VR first and only. `player/hands.ts`
replaces every older note here about grips, palm push and "a hand holds the floor under its own feet".

- A palm holds whatever it touches with no button and **only ever pushes**; squeezing does nothing on a wall
  (owner, 2026-12-24: no grip, nothing that sticks). On a climbable face it holds while it is pressed in, up to `PRESS`
  (8 cm) before it shoves, and is off a centimetre after: pressed strokes climb at the arm's speed, a hand that only
  touches falls. Closing a hand is for balls, nuggets and ropes. Below friction 0.6 (ice, water) a palm slides and drags;
  on a smooth wall it only pushes off. A hand brushing forward over the ground does not hold (`skims`).
- **Nobody's arms reach the ground they stand on** (an adult's palms stop at 0.77 m), so nobody could move in
  the shipped game with open hands: 0.00 m/s. `stanceEyeHeight` puts eyes at 0.47 of their real height, and
  `vr/stance.ts` sinks the room's floor by the rest. `person.fixture.ts` has four people's arms; test with them.
- Players with tracked hands (`onArms`) fall at `armGravity` 12 and are as tall as their head is high.
- **The body follows the head** (`walkAbout`, `InputIntent.walkX/Z`, protocol 6): a step in the room is not a
  pull, so it is taken out of the hand's last pose before anything measures an arm by it.
- `.probe/mut-hands.py` mutates all of it; every one is caught.

## Online, the client and the server never agreed on which input was which

The client took the server's tick for its own clock, so by the time a snapshot came every input was
"acknowledged" and nothing was ever replayed: input took a round trip to stick, and somebody on their arms had
the view moved 8 cm twenty times a second (30–55 at worst). Now a snapshot says which input it has in it (`ack`),
`InputQueue` uses each once and in order (waiting up to 250 ms in all for a late one), and the client keeps its
whole state before every input: if that agrees with the server nothing is touched. Corrections: 0.0 cm at any
distance, uneven or not (`arms-prediction.test.ts`).

- Predict with what `record` returns: the input rounded as the wire rounds it. Unrounded, the two drift.
- `copyPlayerState` copies every field, so a new one on `PlayerState` cannot be the one a rewind forgets.
- A player's own taps, grabs, jumps and landings come from the prediction (`FELT_AT_ONCE`), not a round trip later.

## A snap of the fingers, a name, a colour, and who is a moderator

- The ring of doors is gone. Y on the left controller, or a bare hand's own snap (`vr/snap.ts`), opens `SnapMenu`
  over that hand: map, game, go. A panel with a `scale` can be touched as well as pointed at. Emote is B only.
- `skin_own` is a coat of any colour (`EquippedLoadout.colour`, `/api/profile/colour`), and names can be changed:
  in Customise, or in a headset from "Name and colour" (`vrIdentity.ts`).
- **`KC_OWNERS`** (player ids) make and unmake moderators from Players & safety; it is kept on the profile, so on
  a host without a disk it goes at every restart, where `KC_MODERATORS` does not. The code is shown on that screen.

## Drawn only where it is looked at, and pictures the chip keeps squeezed

`render/pack.ts` turns everything still and opaque in a map into one `BatchedMesh` a material, cut into 14 m
pieces, each tested against the view: the jungle's worst headset frame went 721k triangles / 214 calls to 628k /
186, and 241k / 87 on average. Add plain meshes to the level's group and it does the rest; it reads
`userData.far = { geometry, from }`, `until` (metres) and `loose` (leave alone: it moves). It runs after the
models have replaced their stand-ins (`LevelRenderer.pack`); a shader of ours needs `USE_BATCHING` beside
`USE_INSTANCING`. `scan.ts` / `scripts/scan.mjs` are KTX2: 1024² is about 0.25 MB, against 5.6 MB of memory as a
JPEG. Make a file with `--flip` for the world's surfaces, without for a model's own UVs.

- `scripts/look.mjs` takes pictures of a map from fixed cameras (`packages/client/look.html`, never built).
- **Push a commit the moment it is made.** A container was replaced with a day's work in it: one commit, the
  crate models and six agents' folders. What was got back came from the commands in the conversation.

## The hut a crate is opened in

`tools/treasure/` builds it from Poly Haven scans (CC0) with Cycles (`python3.11`, bpy 5.0.1): chest, coins, and a
hut whose light is worked out once, into two pictures a piece: `lamp` (lantern and moon) and `glow` (a white light in
the open chest, multiplied by the rarity's colour). `render/treasure.ts` adds the two, so a headset draws bounced
light for two texture reads: 44 calls and 102k triangles over both eyes, held by `check:headset`'s two crate scenes.

- **Nothing in it may move but the chest, the coins and the kangaroo.** The chest used to be dropped in; in the air it
  showed the black patch baked under it. It stands there now, and the lantern comes up.
- Delete faces nobody indoors can see before unwrapping: the outside of the posts was half the picture and bled in.
- `filled()` spreads each piece's colour into the gaps, or small copies of the picture darken at every seam.
- Coins fall through a sheet: give them a thick floor (820 dropped, 543 left, and a hole in the middle).
- `Renderer.room` hides the world while it is up. `scripts/look.mjs crate` takes the pictures; `EXPOSURE`, `ROOM`
  and the shader's toe set the mood. `window.__kcShowCrate(draw)` (webdriver only) shows one and grants nothing.
- Sounds are Kenney's RPG pack (CC0), with the old synthesis where they have not arrived.
- **Six agents at once spend the account's five-hour limit in a quarter of an hour.** Two at a time.

## Photographed ground and boulders

`render/ground.ts` lays two photographed grounds on every dirt, sand, red-earth and snow floor (`tools/ground/pack.py`),
mixed by which stands higher, in at most five reads a pixel; `layGround(levelId)` must run before a map's materials are
made. `render/Boulders.ts` draws every rock sphere as one of four scans a map (`tools/blender/scans.py`), at most 6.5 %
of its radius outside its collider, and replaces the `rockball-N` models older sections name. `userData.far` may be a
list, nearest first, and `pack.ts` measures to where a piece is drawn. Sources: `assets/scans/*.json`, all CC0.

## Scanned rock, and light worked out once

- `render/rockFace.ts` draws bedrock, columns, dripstone and edge cliffs with one material a map: two scans, far and
  near, over geometry (`rockBoxes.ts`) cracked and carved at most 0.45 m into its collider. The glacier's edge walls are
  snowy rock to look at and still ice to touch (they cannot be held either way).
- `render/lightVolume.ts` reads `public/light/<level>.light`: a grid of sky and bounced light and a sun depth picture,
  put into three.js's own lighting chunks, for three reads a pixel. **Change a map's solids and its test fails until
  `node_modules/.bin/tsx scripts/bake-light.ts <level id>` is run** (18–101 s a map). `&light=0` in `look.html` shows it off.
- Worst headset frame after ground, boulders, rock and light: 182 calls, 603k triangles over both eyes (budget 265, 750k).

## The horizon is real land, and boards, iron and logs are photographs

- `tools/horizon/` renders surveyed mountains (USGS heights, Poly Haven rock, snow and trees) all the way round with Cycles,
  7–10 minutes a map: `fetch.py`, `render.py`, `pack.py`, then `scripts/scan.mjs`. `render/Horizon.ts` draws it at infinity, so
  it costs one call, and puts the colour, sun, sky and air together under whatever sky is up. `DistantLand` is only its stand-in.
- **Three unrelated channels in one ETC1S file bleed into each other** (far trees went black): give such a picture `--uastc`.
- `tools/timber/pack.py` cuts photographs into eight boards a sheet; a board in `Timber.ts` is one of them, never stretched.
  `tools/blender/log.py` unrolls a scanned trunk the way `scans.py` does a boulder; `log-1.glb` is no longer drawn.

## Opals, costumes and game passes

`content/shop.ts` has every pack, costume, pass and price; `validateCatalog` and `shop.test.ts` hold what money may
buy. It replaces every older note here that says nothing is sold. `npm run check:shop` buys, wears and reloads.

- **A receipt is spent once, on one account** (`RedemptionLedger`, kept beside the profiles). Meta's receipt is only
  "this person owns this", so `grant_time` is part of its id: without it a second pack gave nothing. Read it *before*
  `consume_entitlement`.
- The page finds a pack that was paid for and never granted when the shop opens (`Billing.unspent`), so a dropped
  connection costs nobody their money. `payments` in `/api/profile` says what the server can check; empty, no pack
  can be pressed. **Never run against Meta or Steam**: no account exists. The owner's steps are in `docs/STORES.md`.
- Fine coat patterns go in the coat's shader (`MARKS` in `coat.ts`); painted per vertex they were shards.
- `npm run shop:pictures` photographs what is on the shelf (needs `node scripts/look.mjs serve 5199`); a new item without its
  picture fails `vrShop.test.ts`.
- A shape bent onto a round body needs small triangles first (`TessellateModifier`): the pumpkin's mouth was three chords
  through the pumpkin. `flock` in `cosmetics.ts` is butterflies and bats; give it a wing and colours for more.

## Ice, cliffs and things (round two)

- `render/ice.ts` reads one drawn picture at three depths (`tools/ice/make.py`): surface, fractures under it, bubbles
  deep. `Creepers.ts` hangs green off the jungle's edge walls inside the tree-leaf mesh, so it is no draw call.
- `LevelBuilder.thing` stands scanned crates, barrels and tools about (`world/things.ts`, `render/Things.ts`), each with its
  own collider, and they are solids: bump the map and bake its light again after moving one.

## The shop is a room, and arms can be made longer

- `tools/shop/store.py` builds an outfitter's from Poly Haven scans with `tools/treasure/hut.py`'s workshop (fetch, `mesh`,
  `bake floor|room|goods`, `probe`, `grade`, then `scripts/scan.mjs`); one light sheet a piece, three calls to draw.
  `render/ShopRoom.ts` stands the player's kangaroo on its stand in whatever `triedOn` says: the card pressed on a flat
  screen (`ui/ShopStage.ts`), the row pointed at in a headset, where it takes the place of the world (`Renderer.room`).
  `scripts/look.mjs shop` takes pictures; `check:headset --only shop` counts it. The stage outlives each redraw of the screen.
- `comfort.armLength` (0.85-1.15) stretches the hands out from between the shoulders in `VRInput.reach`, for the picture
  and the simulation alike. In a headset: menu, Arm length, push a stick. The band is narrow because reach is stride.
- `check:smoke` waits for three frames before its first click: on a slow CI runner the first picture outlasted a click's 30 s.

## Bots run on their arms too, and a body on its arms is drawn down on them

- `ai/arms.ts` (`BotArms`, `new Bot(id, { arms: true })`) turns a bot's wish into two swinging hands: 91-94 % of a chase on its arms at
  3.6-5.1 m/s, where legs did 6.5-7.2. It goes back to its legs for 0.9 s to climb, swim, hop a wall or carry gold.
  Anything that measures a chase by speed must allow for both: the bunyip hears `pounding`, the yowie runs at 0.92 of its prey's own speed.
- `Avatar.standOnArms` puts the sculpt's eyes where the player's are (0.77 m, half its height) and lays its tail on the ground; it used to
  stand over them on stilts, and a hand that touched its chest touched nobody. `Avatar.arms.test.ts` measures the eyes themselves.
- Hats are cut to the skull as it is measured (`wearForm.ts`, `wearFit.test.ts`), so one put on before the sculpt arrives is made again after it.
- **A word used in one tier's shader and declared in another's does not compile, and the thing is not drawn**: gums were missing on the low
  tier. Only `check:smoke` at the phone's size saw it.
- The black dashes along the shop's shelves were bevels thinner than a texel, showing what lay beside them on the sheet:
  `tools/shop/slivers.py` gives each the colour of the nearest broad face. Welding the scans first was tried and broke the clock.

## The founder, the wardrobe, and one panel for whoever keeps order

- Three ranks, `Rank`: player, moderator, founder (`ModerationService.rankOf`; `KC_OWNERS` is the founder). `byRank` things are worn by what
  somebody is and never owned: `skin_founder` (black mended with gold, a medal on the breast, `CREST` in `hides.ts`) and `hands_hammer`.
- The hammer is a glove-slot cosmetic, so everybody sees it for nothing new on the wire. `GameClient.swingHammer` only notices the hit and asks
  (`ui/standing.ts`); a ban or a kick by the founder sends `struck`, and a bolt comes down. `npm run check:founder` plays the whole of it.
- `ui/standing.ts` and `ui/wardrobe.ts` say what is on a panel for a screen and a headset alike. Until them a headset could neither dress
  nor moderate. The wardrobe stands in the shop's room; its pictures are `public/shop/wear-<id>.webp` from `npm run shop:pictures`.
- `Uint8Array` wraps: a colour brightened past 1 came out another colour (gold eyes were green). Clamp before `* 255`.

## Menus are road signs

- `ui/signs.ts` is the look of every word in the game, page and headset panel alike: Overpass (OFL, `public/fonts`), and a road's own colours with
  their own meaning. Yellow is play, green leads somewhere, brown is where a visitor stops (shop, wardrobe, crates), white is a rule (settings), red
  stops. No gradients, glass, pills or emoji: the owner asked for menus that do not look machine-made.
- Behind the first screen is `game/titleScene.ts`: a body of its own, because nobody is in the world yet, in what the player wears, at the start
  with the best view (`titleCamera.ts`). It is what is drawn until a round or a headset takes over.
- Settings and how to play are in the headset too (`ui/vrSettings.ts`): a row is stepped round by the trigger. They were on the flat page only.
  `VRMenu.setContent` takes a `body` of a few sentences, and draws at twice its own numbers, because one to one was soft at 1.25 m.
- **Last Roo In** (`modes/lastroo.ts`): two in the cage, another every ten seconds, last one standing; the line turns round for the next one.
- What is drawn behind a menu is paced by time and not by frames (`BackdropPace`): on a machine with no graphics card every other frame of the
  first screen left a press of a button unanswered for thirty seconds (red `check:smoke`). A slow frame is followed by eight times as long without one.
- **Mob Brawl** (`modes/mobbrawl.ts`): two teams in a twin cage, one more walking in every 8 s by turns, whoever lost the last brawl first. `LevelBuilder.twinCage` puts two
  rings after the map's own cage in `arenas`; `ArenaDef.open` is the side without a panel. `raycast(out, origin, dir, max)`: with its arguments in another order it
  hits nothing and says so of every place, which is how a site on top of the old cage measured as clear.
- The simulator's own box covered the map and Practice buttons of the game modes screen, and `check:headset` read as four slow clicks. Out of VR it is a line at the
  foot that a press goes through. A click that times out names what was in its way a few lines into the error: print those.

## Lookouts, and bots that climb after you

- `LevelBuilder.lookout` is two posts, two decks and a walk between: two ways up, so whoever follows one can be left by the other. Twelve of them, put where nothing
  climbable was within 15 m (28 / 13 / 32 % of the ground, now 5 / 4 / 7). On terrain call it after `sculpt`: before, the floor is laid flat round every post.
- **No bot had ever climbed after anybody**, so a player on any branch or deck was safe for the round. `isUp` + `climbFoot` in `Bot`: 36 of 36 reached, 2.6-8.3 s.

## The air moves

- `render/wind.ts` is one wind (`WIND`) for leaves, grass, rain, dust and what is heard. `SkyDome` replaced `scene.background`: the panorama's clouds slide, its sun does not,
  because the shadows on the ground are the sun's. `scene.background` is only the fog's colour now. Cloud shadows are in `lightVolume`'s chunk, for every lit thing.
- A shower comes over some rounds that began clear (`showerStart` / `showerAt`, `shower` on the wire, looks only). The light keeps the day's direction through it.
- `Renderer` reads `this.look`, never `SKY_LOOKS[moment]`: a shower is in between two. `look.html?shower=&gust=` shows them.

## The show over a cage

- `render/CageShow.ts`: a truss rig, sweeping beams, a score cube, light round the apron, fire at the bell, paper for the winner; three calls a cage, on only for `CAGE_MODES`.
  Its legs are colliders (`drawAs: 'tower'`). Its lamps are `uLightRigs` in `lightVolume`'s chunk, so everything under them is lit, players too, with no light added.
- A map has two cages: from cageside of one, a lit rig 57 m off is the other, and not a player put in the wrong place. `look.html?fight=cage-fight&won=red` shows it.
- The crowd is filtered noise (`setCrowd`, `cheer`); nobody is drawn.

## Effects and trails, and a shop that shows them

- `render/wearEffects.ts` is what goes about with a player and what is left behind one: `motes` (one draw call of points, size in metres) and `ribbon`. One draw call or two each.
- A trail is only drawn behind somebody moving, so seven trails in the shop had one and the same picture, and trying one on showed nothing. `ShopRoom` lays it: the avatar is moved to where
  its run would be for `update`, and put back on the stand to be drawn. Only while the trail itself is looked at (`behind`).

## Privacy, and deleting an account

- `/privacy` is `public/privacy.html` and says what the server really keeps. Anything new that is kept goes in it, and into `RoomManager.eraseAccount`, in the same commit.
- Erasing closes the id first (`AccountService.close`): whoever leaves a room is saved, and the file came back. A running ban stays, with nothing beside it; payment numbers stay so a receipt
  is spent once. Meta requires the way to it (VRC.Quest.Privacy.4). `erase.test.ts`, and the end of `check:shop`.
- `KC_DIST=<copy of dist/client>` lets `pack:meta:listing` photograph one build while another is made.

## The covers are the game

- `node scripts/key-art.mjs [wide|hero|square|tall|icon]` photographs three kangaroos in the jungle through `look.html` (`&cast=`), a picture a shape, into `assets/brand/scene-*.jpg`; `renderScene` lays the name
  over it on the game's own sign, and nothing else (Meta's VRC.Quest.Asset.2). `pack:meta:listing -- --art` makes the covers without the screenshots. The Steam and Epic art still uses the old cut-out (`brandGlyph`).
- The address is `kanguru.fiorematch.com`, so the Android package is `com.fiorematch.kanguru` for ever (owner, 2026-12-26). Its DNS is at GoDaddy, a CNAME to `kangaroo-chase.onrender.com`.

## A Quest package is made with Meta's tool, and starts in VR by itself

- `build:quest` uses `@meta-quest/bubblewrap-cli`: Google's drops `horizonOSAppMode` without a word and builds a flat app. `scripts/lib/quest.mjs` then writes what Meta's own leaves out (target SDK 34,
  head tracking required, the headsets, `mavenCentral`), and stops on a project it does not recognise. `enableMicrophone` is on, or there is no voice.
- In an installed immersive app the page is never on show. `platform/vr/launch.ts` tells it by `getDigitalGoodsService`; `main.ts` then names a new player itself and enters VR with nothing pressed (`check:xrsim --launch`).
- **The package id and the address are two things**: `--domain <host> --package-id com.fiorematch.kanguru`. The host may change in an update; the id and the signing key never. An immersive app whose
  `assetlinks.json` does not verify does not start at all.
- Maven Central answers 429 to Gradle's parallel downloads from here: `org.gradle.workers.max=1` in `~/.gradle/gradle.properties`, and run it again; what came is kept.
- The permanent key was made on 2026-12-26 and given to the owner: SHA-256 `34:B3:16:A9…0F:F5:0E`. It is in no repository and does not outlive a container, so ask the owner for it before building an update.
  `KC_ASSETLINKS` must carry the statement of whichever key a package is signed with; several may be in the list. The version code is the hour of the build (`versionCodeAt`).

- **It is on Meta's side now** (2026-12-27): App ID `1573471485849215` (not secret), unpublished, owned by the owner's one organisation, and 0.1.0 is in its `shared-link` channel.
  The next build goes to the same link with `npx metavr --format json store share <apk> --org-id <id> --app-id 1573471485849215`, once the owner has signed in with the code `metavr auth login` prints.
  Never without `--app-id`: that opens a second app, and the first call answered `APP_CREATE_INDETERMINATE` although it had made one (look with `store dist apps`). The store page and the review are done by hand, on the site.

- **`enableNotifications` is what lets the page reach the store.** Off, as it was in the first 0.1.0, Android's delegation service is disabled: no purchases, and perhaps no
  `getDigitalGoodsService`, which is how `launch.ts` knows it was started as an app. The purchase library brings four processors' code and a notification permission; `quest.mjs` takes both out again.

## Promo videos, and what Meta takes besides

- `find-moments.ts` plays a round without a picture and says when things happen; `pack-shorts.mjs` films those moments (`assets/trailer/shots.json`) in the built game with a free
  camera (`scripts/lib/shorts.mjs`), and `edit-shorts.mjs` cuts them (`cuts.json`) in English and Turkish. `GameClient.film` exists only under automation and in a solo round.
- `--test` draws one frame in fifteen: look at that before filming anything whole. The medium tier is 0.8 s a frame against 2.0. `KC_DIST` films one build while another is made.
- `store-extras.mjs` makes the 360 picture, the logo with nothing behind it and the icon in two layers. Meta's limit for the 360 is 2.3 MB, and grain is what weighs (`pack-panorama.py`).
- **Filming found a bug players saw**: `setDetailed` turned the hands back on after `update` had put them away, so whoever stood up left a pair of arms on the ground.
- `npm run pack:meta:kit` puts everything Meta's form asks for, optional parts too, into one zip in the form's order, with a Turkish guide. It refuses a missing file, a wrong size,
  a see-through picture where Meta wants 24-bit, a text over its limit and a film that is not 30 to 120 s of H.264 and AAC. Answers for the rating, data use and add-ons are `assets/store/meta/`: change them with the game.
- The store film is the cut `cinema`: `tools/film/opening.py` lays the owner's own clips and a real kangaroo fight in front of `cage-ko`, crops both pairs until they lie on
  each other and lets the game out of the blow; `edit-shorts.mjs --only cinema` cuts the rest on. The clips are not committed (`assets/trailer/footage.json`). Mixkit's kangaroos are
  under its *Restricted* licence, not for selling anything. Meta wants a trailer to look like the app: the opening stays under ten seconds and says that it is not game footage.
- `/support` shows an address only when `KC_SUPPORT_EMAIL` is set on the server; never put the owner's own there unasked. `sw.js` kept whatever page was opened last as the game to
  open offline: a new page beside the game goes in its `PAGES` as well as in the server's.

## Every mode, played to its end

- 17 modes × 3 maps with six bots on their arms, then the 16 that end, in the emulated headset, from the menu to the results the round itself reaches.
  Every check had passed for weeks over what it found: no race had ever had a finisher, because its last places could not be reached on the arms
  (`buildRaceClimbs`, the glacier's post, the outback's pole; `whole-round.test.ts`). **A checkpoint needs something to climb under it, and a bot that gets there.**
- `Bot.think` reads `others` once: callers pass `players.values()`, and an iterator is empty the second time.
- A headset's panels stand clear of the ground (`panelHeight`, `Renderer.groundInRoom`) and are drawn over the world, with the player's own hands over them
  (`render/order.ts`). At one height for everybody, "Menu" was under the grass at the end of every round.
- Names are hidden by walls now. They were drawn over everything, and pointed at whoever was hiding.
- A picture with two flat squares for a floor is swiftshader with the eye exactly over a vertex and level: turn the head by a thousandth and it is gone.

## Several players in one room, over a round's end

- Eight sockets on the live site and sixteen here, each predicting itself and moved by a bot's arms, told each other's places without one difference in 131,000 comparisons;
  one joins late, one is cut off and comes back as themself, one leaves. Private rooms seat no bots, so they are where to test.
- **A client stayed in the game it had joined.** A room plays what was voted for when a round ends and says so in `room`; `simulationFor` (`game/onlineRound.ts`) takes the player and the clock into a
  simulation of that game. Until then the coats of the two sides, the bunyip's and the menu on the hand were the last game's.
- **A round that ended kept the mouse**, so on a computer neither button on the results could be pressed. Whatever puts a screen up over play must `releasePointerLock`. `check:smoke` ends a round and presses one.

## A mode is chosen from its picture, by the hand that is on it

- "Mode and map" on the headset's menu (`ui/modeCards.ts`, `ModePicker`; no three.js in it): 17 cards, six a page, a sentence each that must fit two lines of 23 letters
  (`modeCards.test.ts`). The choice is `kc.choice.v1`, is on the Play row, and Practice and the menu on the hand use and keep the same one. The flat menu is untouched.
- **A trigger pressed whatever the other hand was pointing at.** `VRMenu` keeps a `hovered` for each hand and `click(hand)` presses that one; `PRESS_GAP` (300 ms) is shared by all
  panels, since the press that closes one lands on the next. `VRMenu.onPress` gives that hand its pulse and the click its sound. A controller that is not tracked points at nothing.
- The pictures are one ETC1S sheet, `public/textures/cards.ktx2` (2000x1024, 418 kB, one draw call): `node scripts/pack-shorts.mjs --cards` films `assets/trailer/cards.json` in the
  built game, `node scripts/pack-cards.mjs` packs them. `sharp().gamma()` works the other way round from its name on a dark picture; the script has its own curve.
- The menu costs 84 calls and 315k triangles an eye with the cards open (82 and 308k before).
- The picker's lowest row stands 0.04 rad high, less than the 0.05 that `check:xrsim` stepped by, so the check walked over "Back". Give `aimAt` its sides there; it steps by 0.03 then.
- `page.screenshot` of the menu can end the browser under swiftshader. Hold the clock (`timeControlSource`) with drawing off, step, then draw one frame and read the canvas.

## Three panels, hung by the eyes, and a first half minute

- The first panel stands 1.3 m off with a neighbour to each side (`VRMenu.beside`, `sidePlace`): 0.7 m broad, turned 35 degrees, friends to the left, wardrobe, shop and crates to the
  right. They come and go with it. Only the middle one draws the line from a hand.
- **Panels hang where the eyes were as the first of them opened** (`hungFor`, `VRMenu.unhung`), then stay: not with each panel, or a player who ducks to press a row finds the next one
  lower. The eyes are at 0 before the first pose, so it waits for one. The ground still lifts a panel clear of itself.
- With no server the side panels say so; they are not left out, and no row on them does nothing.
- **`game/drill.ts`: walk 4 m, climb 1 m, catch one.** The first entry into VR starts it (`kc.drill.v1`), one press leaves it, "How to play" has it again. It is a Training Room round with the
  one bot's brain taken out, and turns the room so the player looks down the start's open side (`VRInput.faceTo`): a headset
  ignores a spawn's facing on purpose, and the jungle's put a new player's nose 2 m from a root. A browser check that enters VR must seed `kc.drill.v1`, or it stands in the lesson and waits for a menu.

## What an arm, a hold and a catch feel like

- **A hand's hold is drawn where the arm is this frame** (`ArmLead`, `game/tickMotion.ts`): the body was drawn between the last two ticks while the arm came from this frame, so a hold
  slid 2.8 cm and more under a hand in a 1.9 m/s stroke. Under 2 mm now. It is drawing only; the simulation takes the arm at its own tick as before.
- **What a hand has hold of is asked of the world, not of the map's `grips`** (`holdAt`, `game/holds.ts`): branch, vine, rock, ledge, root, each with a pulse pattern (`HapticPulse.after`) and a
  sound of its own, in the hand that took it. It agrees with 174 of the 175 branches the maps mark. Every kind holds alike: this is what the hand is told, not what it can do.
- `handTap` comes from a wall gripped gently too (`hand.gripHeld`); an open palm settling on one is still silent, which `locomotion.test.ts` holds.
- **A headset had no words at all for a catch**: they were on the page. `HUD.onToast` gives every one of the HUD's announcements to `VRToast`, a road sign 1.5 m off that hangs in the room,
  waits through a glance and comes round after a turn. Anything new that calls `showToast` reaches a headset by itself. `tag` sounds three ways: made it, was caught, saw it.
- **The vignette's edge is a critically damped spring** and turns by the room (stick or snap), never by the head. It had changed direction four times a second in a run of hops.
- An `expect` inside a loop over a map is slow enough to time a test out: `Grass.test.ts` made millions and took 40 s. Collect what is wrong and assert once.

## A permanent server

- **A database that closed one idle connection ended the server**, and every room in it: `pg`'s pool says so with an `error` event nobody heard. `createSqlClient` listens now (`storage.pg.test.ts`). Hosted databases that sleep (Neon) do it every few minutes.
- One instance needs no database: a paid Render service with a disk on `/data` keeps the same files. Render's Hobby plan includes 5 GB out a month, then $0.15 a GB; without a card on file the service is stopped instead.

## A restart, a payment and a session

`npm run check:restart` starts the built server with a pretend store, buys, plays, kills it and starts it again; with
`KC_TEST_DATABASE_URL` it does that on Postgres. The server before this one, run through it, took 100 opals' money
and never gave the opals (`KC_SERVER=<main.js>` runs an old build).

- **A payment is written down before the store is told it is used up** (`RedemptionLedger.claim`, `open_payments` in
  SQL, `redeemed/open/` in files) and closed after the profile is saved. Consumed first and granted after, a server
  that died in between had taken the money. `/api/profile` finishes whatever is open and says so in `recovered`.
- **One player's purchases run one after another** (`PurchaseService.inTurn`), each on the profile as it is then.
  The same receipt twice, or twice at once, gives its opals once.
- **A store that does not answer is not a store that says no**: `StoreSilent` → 503 `store-unavailable`, and the
  payment stays open. Only a clear answer refuses one.
- **One live copy of a profile** is held for 60 s and saved from there (`accounts.saveSoon`, `flush` at shutdown, tried
  again after 5 s). Two requests used to edit a copy each, and the later save dropped the earlier one's change.
- A session lasts 365 days and is renewed after a tenth of that, in `/api/profile`. At 30 days with no renewal, a
  guest who was away a month was a new player with nothing.

## Being bothered, in a headset

- **Players here** (snap your fingers, second row) is `ui/people.ts`: name, Mute, Block, Report, nearest first. Two presses
  to any of them. A report goes in at the press; the reason is asked after, and it is sent as `other` if none comes in
  8 s or the panel is shut. `docs/META_RULES.md` says what Meta wants besides.
- **Somebody else's body thins out from 0.85 m and is gone at 0.35 m** (`render/nearFade.ts`): a dither in the fragment,
  so nothing is sorted and no material turns transparent. It wraps `onBeforeCompile` **and** `customProgramCacheKey`;
  without the key three.js hands a faded material the plain program. Never on the player's own hands.
- An invitation is a toast in the headset and the first row of the snap menu; the page's banner is not seen there.
- `npm run check:people` does it all in an emulated headset against a real server: block, report and answer an invitation,
  with a moderator on another socket saying what arrived. **A second client of a check has to send intents**: one the server
  hears nothing from for 30 s has left. `__kcVr().hands` says which hand is on a row; only that hand's trigger presses it.
- Words sold to Meta name no other platform: `copy.test.ts` reads the listing, the manifest and the page.

## A full room, and what is paid for but not seen

`npm run measure:crowd` puts twelve players in front of the eyes at every place of every map and says what each object
costs. `check:headset` has the player alone, and said nothing of 286 calls against a budget of 265. Numbers before and after:
`docs/PERFORMANCE_BUDGETS.md`.

- Its pictures (`--shots`) are taken 0.8 s after the view moves (a teleport darkens it, and two dark pictures always agree),
  and 7 cm off the spawn: software GL draws a tile of the ground flat when the eye is exactly over its corner.
- **A hidden panel held 7 MB on the graphics chip and as much off it**, and there are seventeen. `VRMenu` has a one-pixel
  canvas until it is shown; `draw()` does nothing while it is hidden.
- **Role rings are one draw** (`render/RoleRings.ts`). An avatar still keeps its ring as the state (`roleMark`), with a material
  that is not visible. Whatever hides a ring or its player is honoured there.
- **`render/plainer.ts` takes triangles out for whoever is far off** (meshoptimizer, 0.22): a player past 5 m, and past 24 and
  42 m each piece of a merged mesh (`PLAINER` in `pack.ts`). Open edges are locked, so pieces still meet; cut-out leaves and
  two-sided things are left alone. The error it is given is a mean and not a most: a third more was measured. It is
  WebAssembly, so `pack()` waits for `plainerReady`; without it everything is drawn whole.
- **The first map built is the one chosen last** (`GameClientOptions.levelId`). It was always the jungle, 8 to 13 MB of it, and
  then the map that was wanted, behind it.

## Bots that look for each other, and what a mode is like with nobody else in it

`scripts/measure-modes.ts` plays every mode on every map with six bots and prints a table (`docs/MODES_MEASURED.md`). Run it
before and after anything in `ai/`; one seed says nothing, four are the least.

- **`think` is handed a map's `values()`, which can be read once.** It is copied at the top. Before that, `listen` and `hide`
  read an empty list after `pickTarget` had been through it: no bot ever hid or heard anybody, and nothing failed.
- `notice` is how long it takes to see somebody, `slip` a wrong turn, `listen` a hunter going to where it heard prey, `hide`
  prey getting behind something. All of them by skill. An objective with `dare` lets prey come that near a hunter for a friend.
- **A bot on its arms is seldom `grounded`.** Asking for it is asking for something that is hardly ever so.
- `overLedge`: up a long ledge (6 m either way, 2.2 m high at most), one go in six seconds. Short ones are gone round; tried on
  every crate, boxers stood still for 44 % of a round. It is what gets racers and hunters over the glacier rink's step.
- `botLevel` (easy, medium, hard) is for practice. Rooms with people in them keep the mix of `botSkill`.
- Rules changed for the sake of a round: a croc's first bite sends you back to the bank and the second is out; a frozen player
  cannot be frozen again, and the nearest free one is sent to thaw them.

## Sound of the ground, and of being caught up with

- `landingFamily` picks from stone, sand, wood, metal, ice, snow, dirt and so on. Everything is CC0; `provenance.json` says whose.
- `tensionAt(distance)` is 0 at 22 m and 1 at 5 m; `Music.setTension` brings a second layer in over the same beat. Prey only.

## Whose voices

`settings.voiceFrom` is `everyone` or `friends` (friends and party, `voiceFriends`), chosen in the headset's sound settings.
`VoiceChat.setOnly` holds calls to them **both ways**, and hangs up on the rest. A stranger is told `leave`, or they would hold
one of their ten places for a call that never comes; somebody blocked is told nothing. With no social view it lets nobody in.

## Rules of a private room, and what the game is sold as

- **A room of friends has rules of its own** (`core/src/sim/roomRules.ts`): bots (off, easy, medium, hard), gravity and
  speed. Made from the headset (`ui/vrRoom.ts`), private rooms only. `movementFor` has to give the client and the server
  the same numbers, so the rules come back in `welcome.roomRules`. Nothing is earned where the moves are not the usual ones.
- **`KC_SELL_FULL_GAME`** (`part` or `all`; anything else, and unset, is not sold). `needsFullGame` is the one question,
  asked by `rooms.ts` (matchmaking), `room.ts` (votes) and `Shell.locked` (the page and practice). `part`: four games on
  the jungle map for everybody, and a friend may join any room by its code. `all`: nothing is played without it.
  Leave it off until there is somewhere to buy it, or everybody is locked out. A page that cannot reach a server does not
  know the game is sold and plays offline.
- **`full_game` is never consumed**, and is on one account at a time (`PurchaseService.hold`, `RedemptionLedger.move`):
  whoever starts over on a new account gets it back, and one copy shown around does not open the game for everybody.
- **Steam says who has it** by a ticket (`steam:ticket.<hex>`): `main.cjs` asks Steam for it, the page hands it over
  (`SteamBilling`), and the server asks Steam whether that person owns the game for good. Never tried against real Steam:
  that needs the App ID and a publisher key. `STEAM_IDENTITY` is written in both `main.cjs` and `receipts.ts`.
- **An unanswered report goes by the clock on the wall**, not the capped frame time (`people.late(passed)` in main.ts):
  at one or two frames a second the eight seconds took over a minute, and CI saw no report at all.

## The Quest app without a browser

- **`packages/native`, `docs/NATIVE.md`.** Meta gives a PWA no price of its own, and the game is sold, so the store app is native:
  the same `main.ts` in Node, on an addon of our own (GL, OpenXR, sound). Not a second game: change the client, not the host, unless
  the browser's shape is what is missing.
- **A thing the client starts using from the browser has to exist in `packages/native/host`** too. `npm run check:native` says so.
- **Its check makes up the hands** (`packages/native/check.cjs`) over the block `addon/xr.cc` fills. Three things it got wrong first:
  a round beginning moves everyone 35 m and looked like walking; and at ten frames a second a hand at a normal speed crosses more
  than `isPoseJump` lets it, so a push has to be made slowly. And the
  ground is `headHeight` below the eyes, not 1.65 m: hands put on the room's floor are under the game's, and hold nothing.
- **`getString` takes the driver's number**: `EXTENSIONS` is not a constant WebGL has, and asked as `undefined` every extension
  was off, compressed textures included, with nothing on the screen to say so.
- **`npm run check:quest-native` runs the package's own ARM files** (qemu, Android's own linker and libc, a made-up chip and
  OpenXR runtime in `packages/native/arm`). The package had never once started, and `check:native` had passed all along: its Node
  is a whole one. Three faults, the first two fatal, all before the first frame: nodejs-mobile has **no ICU**, so one `\p{L}` keeps the
  whole script from being read (`build-native.mjs` writes the ranges out and refuses what is left; no `Intl` either);
  `libkccanvas.so` finds Node's functions only if it names `libnode.so` itself, since Android does not hand them on; and
  `icons/hop.webp` was left out as a page's icon. Run it after any change to the host, the addon or the build.
- **Node's `fetch` sends a request down a connection the server has hung up on** if the game stood still in between: "other side
  closed", 1 in 3 with a server that waits 3 s and a script that blocks for 4.5. The host opens a connection for each request.
- **Under qemu the sound thread takes longer than the sound lasts**, holds its lock for good and stops the game: hence `KC_QUIET`.
  It is not the headset's trouble: a second of sound is 13–27 ms of work on this machine.
- **Never run on a headset yet**, and no voice, no opals for money and no entitlement check in it.
- **`check:people` outlasts a round on CI** (240 s), and with the results up a snap opens nothing: it presses Play again first.
- `npm install` removes the link at `node_modules/playwright`, and the browser checks then skip and still exit 0.
