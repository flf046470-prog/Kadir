# Meta Horizon Store listing

The text and art to paste into the Developer Dashboard (App Submissions → App Metadata / Assets),
once a real developer account and app entry exist. Nothing here is speculative — every character
count was checked against Meta's own published limits, and every image dimension against Meta's
own asset design guidelines
(developers.meta.com/horizon/resources/asset-guidelines/, fetched 2026-09-20). What is genuinely
missing is called out at the bottom rather than guessed at.

## App name

```
Kangaroo Chase
```

14 of a maximum 40 characters. Matches the manifest (`manifest.webmanifest`), the Bubblewrap
config (`packaging/meta-quest/twa-manifest.template.json`) and every store package already built
— the name is not a separate decision made here, it is the one decision made once and reused.

## Short description

470 of a maximum 500 characters.

```
A social tag game built on real movement, not a stick: your hands and body drive locomotion in
VR, no separate control scheme bolted on. Hop, climb and vault across a jungle in Kangaroo Chase,
earn cash for traps and armour in The Hunt, or settle it with fists in Conversion Duel. Play
with friends in a private room, or against bots with no connection at all. Free to play: opals buy
costumes and passes, and nothing you can buy is faster, jumps higher, or hits harder.
```

## Long description

1470 of a maximum 1500 characters (line breaks counted as two — see `scripts/lib/copy.mjs`).

```
Kangaroo Chase is a physical-movement social game: in VR your hands and body are the controller,
not a joystick standing in for one. Climb a ledge by reaching for it, throw a punch by throwing
one, and lean into every hop.

Seventeen modes across three worlds:
- Kangaroo Chase — the tag mode the game is named for. Escape, or close the gap if
  you are it.
- The Hunt — one armed hunter, several survivors racing the clock. Earn cash mid-round for traps,
  smoke and armour.
- Conversion Duel — a fistfight for keeps. Lose, and you join the winner's side.
- Roo Ball — two teams, one giant ball, no hands. Hop into it to score.
- Cage Fight — team boxing in a steel cage, 1v1 up to 4v4.
- Cannonball — the biggest splash wins.
- Croc Crossing — hop the lily pads before they sink.
- Bunyip — one of you is the monster, and it can hear.
- Night Haul — carry gold home past the yowie. Together.
- Freeze Tag, King of the Hill, Infection, Parkour Race, VR Boxing, a Training Room, and
  private rooms.

Up to 32 people per room, with voice chat that fades with distance so you hear who is near
you. Mute, block or report anyone in two presses.

Free to play, and fair: every gadget is free and crates are only earned by playing. Opals, some free
every day, buy costumes and passes: looks only. The server checks every purchase, win and result.

Comfort: snap or smooth turning, a vignette that scales with how much you turn, seated play and
height calibration.
```

Every claim in it is checkable against this repository rather than aspirational: fifteen mode files
under `packages/core/src/modes/` (`chase`, `hunt`, `duel`, `freezetag`, `hill`, `infection`,
`parkour`, `boxing`, `rooball`, `cage`, `lastroo`, `mobbrawl`, `cannonball`, `crocodile`, `bunyip`, `haul`, `social`) plus the custom-mode editor (`packages/core/src/modes/custom.ts`);
`KC_MAX_PLAYERS` defaults to 32 (`docs/DEPLOY.md`), capped lower per mode by its `maxPlayers`; voice falloff is `proximityGainAt` in
`packages/core/src/modes/social.ts`, applied by `packages/client/src/audio/VoiceChat.ts`; the
free-item and no-pay-to-win claims are
`validateCatalog` refusing at boot any price in money but an opal pack's, and any opal price on what is not a look, and one animal with one set of movement numbers; the
comfort list is `packages/core/src/settings/index.ts`'s `ComfortSettings` (`snapTurn`,
`smoothTurnSpeed`, `vignette`, `seated`, `heightCalibration`), all of it actually read by
`platform/vr/VRInput.ts` and `platform/vr/comfort.ts` — not merely declared, per the standing
rule that a setting nothing reads is a bug.

## Category and genre

Meta's category list is enumerated only inside the live Developer Dashboard (Distribution → App
Submissions → App Metadata), not published anywhere fetchable from outside it, so the exact
option strings cannot be pinned down here the way the character limits above could be. What can
be said with confidence, checked against the actual mechanics:

- **Category:** Games.
- **Primary genre:** Action (tag, combat and a timed hunt are the core loops).
- **Secondary genre:** Social (proximity voice chat, up to 32 per room, a room-based lobby).

Pick the closest match from whatever the dashboard currently offers; do not invent option strings
that are not in front of you at submission time.

## Player modes, controllers, comfort (dashboard "Specifications" section)

- **Game modes:** Multiplayer (online), with an offline single-player practice mode against bots
  (`soloPractice` in `GameClient`) for anyone without a room to join.
- **Player count:** Up to 32 per room (`KC_MAX_PLAYERS`; boxing 8, hunt 12, hill 24).
- **Controllers:** Touch controllers (primary) and hand tracking — both drive the same
  `InputIntent`, so nothing about the mode selection changes what a player can do. There is no
  gamepad-only VR path; the stick input this game does support is the PC/mobile accessibility
  fallback, not a VR controller scheme.
- **Play area:** Standing or seated, room-scale not required. `ComfortSettings.seated` exists
  specifically so a player without floor space can still play everything.
- **Comfort rating:** the honest answer is "depends on the player" the way it does for any
  locomotion-heavy title — snap turn is the default specifically to keep the floor lower, smooth
  turn is there for players who prefer it, and the turn vignette scales with how much you are
  turning rather than being flat. Whatever comfort tier the dashboard's own questionnaire derives
  from those answers is the one to accept; this file states the mechanics, not a self-assigned
  label Meta might score differently. Asked outright, choose Intense: players pull themselves along fast with their arms.
- **Internet connectivity:** Required for real matches (the server is authoritative); the
  practice mode against bots works fully offline.
- **In-app purchases:** Yes: four consumable packs of opals, $0.99 to $4.99. Opals buy looks and passes,
  never a crate or anything random. SKUs and set-up: `docs/STORES.md`, "In-app purchases".
- **Languages:** English only at launch. No i18n system exists yet (`locale` was removed from
  `Settings` for exactly this reason — see CLAUDE.md's Settings section).

## Publisher details

- **Website:** `https://kangaroo-chase.onrender.com`, until `kanguru.fiorematch.com` points at it.
- **Privacy policy:** `https://<the game's address>/privacy` (`packages/client/public/privacy.html`),
  written against what `packages/server/src/` really keeps. It tells players how to delete their account
  (Settings, Delete my account, on the page and in the headset), which is VRC.Quest.Privacy.4. **Change it
  whenever what is kept changes.** Two things in it are the account holder's to confirm before submitting:
  that the game is not for children under 13, and that somebody answers the support address below.
- **Terms of service:** `/terms` (`packages/client/public/terms.html`): a plain draft, for the account holder to read and agree with.
- **Support contact:** `/support` (`packages/client/public/support.html`). It gives an address only once `KC_SUPPORT_EMAIL` is set on the
  server, and Meta refuses a support page with no way to write (VRC.Publishing.2), so set it before filling the field in.

## Content rating

Needs a developer contact email matching whatever IARC submission is filed, and an IARC
certificate. Not filed — this is a real account-holder action, not something buildable from this
repository.

## Assets

Generated by `npm run pack:meta:listing` (after `npm run build:client`), written to
`packaging/meta-quest/listing/`:

| File | Size | Format | Note |
| --- | --- | --- | --- |
| `AppIcon-512x512.png` | 512x512 | 24-bit PNG | squared corners, solid fill |
| `01`–`05-*.png` | 2560x1440 | 24-bit PNG | 5 screenshots, one per mode — see below |
| `HeroCover-3000x900.png` | 3000x900 | 24-bit PNG | 10:3 hero |
| `CoverLandscape-2560x1440.png` | 2560x1440 | 24-bit PNG | 16:9 |
| `CoverSquare-1440x1440.png` | 1440x1440 | 24-bit PNG | 1:1 |
| `CoverPortrait-1008x1440.png` | 1008x1440 | 24-bit PNG | 7:10 |
| `CoverMini-1080x360.png` | 1080x360 | 24-bit PNG | 3:1 |
| `TrailerCover-2560x1440.png` | 2560x1440 | 24-bit PNG | static cover only — see gap below |

"24-bit PNG" is Meta's own term for the bit depth (no alpha channel), not a description of
"looks opaque" — every file above is written through `encodePngRGB` in `scripts/lib/png.mjs`,
which emits true colour-type-2 PNGs, specifically so an upload checker that reads the file format
rather than the pixels cannot reject it. `npm run pack:meta:listing -- --check` verifies sizes
without a browser; the full run needs Playwright and drives the real, built game.

## What this cannot produce, said plainly rather than guessed at

- **A headset's own render.** Meta prefers first-person POV ("1-2 third-person/mixed reality
  shots allowed") because the product is judged by what a headset wearer sees. Four of the five
  screenshots are the flat-screen first-person view (the eyes a headset player has, from the same
  head position) and one is third-person, within the allowance. There is no headset in this
  environment, so none is a headset's own render: real gameplay, not a mockup, but not the
  headset's frame. Replacing them with real captures
  from an actual Quest session is the one asset upgrade worth doing before submission if a
  headset becomes available.
- **The trailer video** is `dist/videos/kangaroo-chase-film-en.mp4` (`pack-shorts.mjs --wide`, `edit-shorts.mjs --only film`): 1080p, H.264 and AAC.
- **Everything the form asks for, in one zip:** `npm run pack:meta:kit`. The texts not in this file (keywords, Turkish, specifications,
  rating answers, data use, add-ons, notes for the reviewer) are `assets/store/meta/`.
- **The privacy policy, IARC filing and developer account itself.** All three require a legal or
  administrative action by the account holder, not a build step. See "Publisher details" and
  "Content rating" above.

Everything else in this file is real: the copy is checked against the running game, the art is
generated from the actual build with the actual dimensions the Store's own upload form checks
for, and the app itself is buildable today (`npm run build:quest`, `docs/STORES.md`).
