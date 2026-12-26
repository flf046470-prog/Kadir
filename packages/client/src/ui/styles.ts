/**
 * One stylesheet for PC and Mobile. Touch targets are sized for thumbs everywhere (44 px
 * minimum), and layout uses safe-area insets so notches and home indicators never cover a
 * control.
 */
export const UI_CSS = `
.kc-root { position: fixed; inset: 0; pointer-events: none; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.kc-root * { pointer-events: auto; }
.kc-hidden { display: none !important; }
/*
 * The hidden attribute has to win.
 *
 * A browser hides [hidden] from its own stylesheet, which any author rule beats — so an element
 * given display:flex here stays on screen however many times the code sets el.hidden = true. The
 * duel's fight panel was written that way and rendered as an empty gold-bordered box in the middle
 * of every mode in the game. Found by driving a real match and reading the panel's text, which was
 * blank while the element reported itself visible.
 */
[hidden] { display: none !important; }

.kc-btn {
  font: 600 15px/1.2 system-ui, sans-serif; color: #f2f7f0; background: rgba(28,48,32,0.82);
  border: 1px solid rgba(255,255,255,0.16); border-radius: 12px; padding: 12px 18px; min-height: 44px;
  cursor: pointer; transition: transform .08s ease, background .15s ease; backdrop-filter: blur(8px);
}
.kc-btn:hover { background: rgba(45,74,50,0.9); }
.kc-btn:active { transform: scale(0.97); }
.kc-btn--primary { background: linear-gradient(180deg,#4caf50,#2f7d36); border-color: rgba(255,255,255,0.28); }
.kc-btn--primary:hover { background: linear-gradient(180deg,#5cc460,#37913f); }
.kc-pad-focus, .kc-pad-focus:focus { outline: 3px solid #ffd166; outline-offset: 3px; box-shadow: 0 0 0 6px rgba(255,209,102,0.25); }
.kc-btn--danger { background: rgba(140,40,40,0.85); }
.kc-btn:disabled { opacity: .45; cursor: not-allowed; }

.kc-screen {
  /* safe center: centred while the content fits, top-aligned once it does not. Plain center
     overflows *upwards* too, and that half cannot be scrolled to — measured, the season screen's
     title was cut off at the top once its coin shelf made it taller than a 720 px window. The
     second declaration is ignored by any browser that does not know "safe". */
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; justify-content: safe center;
  gap: 18px; background: radial-gradient(120% 80% at 50% 0%, rgba(24,48,28,.86), rgba(8,14,10,.95));
  padding: max(24px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom));
  overflow-y: auto;
}
.kc-title { font-size: clamp(30px, 7vw, 58px); font-weight: 800; letter-spacing: -0.02em; margin: 0; text-align: center;
  background: linear-gradient(180deg,#ffd166,#e0a45e); -webkit-background-clip: text; background-clip: text; color: transparent; }
.kc-subtitle { margin: 0 0 8px; opacity: .75; font-size: 15px; text-align: center; max-width: 46ch; }
.kc-menu { display: flex; flex-direction: column; gap: 10px; width: min(420px, 92vw); }
.kc-row { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; }
.kc-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; width: min(860px, 94vw); }
.kc-card { background: rgba(18,30,20,.85); border: 1px solid rgba(255,255,255,.12); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
.kc-card h3 { margin: 0; font-size: 16px; }
.kc-card p { margin: 0; font-size: 13px; opacity: .72; line-height: 1.4; }
.kc-card--selected { outline: 2px solid #ffd166; }
.kc-shop-shelf { display: flex; flex-direction: column; gap: 10px; flex: none; }
.kc-shop-shelf h2 { margin: 14px 0 0; font-size: 20px; }
.kc-shop-shelf .kc-grid { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); }
.kc-shop-stage { position: sticky; top: -20px; z-index: 2; flex: none; width: min(1080px, 100%); height: clamp(230px, 46vh, 520px); border-radius: 18px; overflow: hidden; background: #0b0806; box-shadow: 0 10px 30px rgba(0,0,0,.5); }
.kc-shop-canvas { width: 100%; height: 100%; display: block; cursor: grab; touch-action: pan-y; }
.kc-shop-canvas:active { cursor: grabbing; }
.kc-shop-canvas:focus-visible { outline: 3px solid #ffd166; outline-offset: -3px; }
#kc-identity { align-items: center; flex: none; }
#kc-identity input[type=text] { min-height: 44px; width: 200px; padding: 0 14px; border: 1px solid rgba(255,255,255,.2); border-radius: 12px; background: rgba(12,20,15,.8); color: inherit; font: inherit; font-weight: 600; }
#kc-identity input[type=color] { width: 52px; height: 44px; padding: 4px; border: 1px solid rgba(255,255,255,.2); border-radius: 12px; background: rgba(12,20,15,.8); cursor: pointer; }
#kc-identity input:focus-visible { outline: 3px solid #ffd166; outline-offset: 2px; }
.kc-rail { display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; flex: none; }
.kc-rail-tab { min-height: 44px; padding: 8px 16px; border: 1px solid rgba(255,255,255,.16); border-radius: 999px; background: rgba(12,20,15,.7); color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
.kc-rail-tab[aria-selected=true] { background: #ffd166; border-color: #ffd166; color: #17130a; }
.kc-rail-tab:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
.kc-wardrobe { grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); flex: none; }
.kc-hanger { --rarity: #8fa39a; border-top: 4px solid var(--rarity); }
.kc-hanger--rare { --rarity: #4cc9f0; }
.kc-hanger--epic { --rarity: #b794ff; }
.kc-hanger--legendary { --rarity: #ffc53d; }
.kc-hanger .kc-tag { color: var(--rarity); opacity: 1; font-weight: 700; }
.kc-hanger--locked .kc-shop-try { filter: saturate(.45) brightness(.7); }
.kc-hanger--locked .kc-shop-try:hover, .kc-hanger--locked .kc-shop-try[aria-pressed=true] { filter: none; }
.kc-hanger-swatch { display: block; width: 100%; aspect-ratio: 1; }
.kc-shop-try { padding: 0; border: 0; background: none; cursor: pointer; display: block; width: 100%; }
.kc-shop-try[aria-pressed=true] { box-shadow: inset 0 -4px 0 #7df0d2; }
.kc-shop-try:focus-visible { outline: 3px solid #ffd166; outline-offset: -3px; }
.kc-shop-card { padding: 0 0 14px; overflow: hidden; }
.kc-shop-card > :not(.kc-shop-try) { margin-left: 14px; margin-right: 14px; }
.kc-shop-card > .kc-btn { margin-top: auto; }
.kc-shop-picture { width: 100%; height: auto; aspect-ratio: 1; object-fit: cover; display: block; }
.kc-shop-picture--large { width: min(420px, 80vw); border-radius: 18px; flex: none; }
.kc-perks { margin: 0; padding-left: 16px; font-size: 13px; line-height: 1.45; opacity: .85; }
.kc-opal-count { padding-top: 16px; font-size: 38px; font-weight: 800; line-height: 1; background: linear-gradient(100deg, #7df0d2, #7ab8ff 35%, #d59bff 65%, #ffb38a); -webkit-background-clip: text; background-clip: text; color: transparent; }
.kc-opals { color: #a8f3e2; }
.kc-swatch { height: 54px; border-radius: 10px; }
.kc-tag { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; opacity: .8; }
.kc-panel { background: rgba(12,22,15,.9); border: 1px solid rgba(255,255,255,.12); border-radius: 16px; padding: 18px; width: min(620px, 94vw); display: flex; flex-direction: column; gap: 12px; max-height: 76vh; overflow-y: auto; }
.kc-odds { display: grid; grid-template-columns: 92px 1fr auto; gap: 12px; align-items: baseline; font-size: 14px; border-left: 4px solid var(--rarity); padding: 4px 0 4px 10px; }
.kc-odds b:first-child { color: var(--rarity); text-transform: capitalize; }
.kc-odds--common { --rarity: #e9e2d0; } .kc-odds--rare { --rarity: #6bb8ff; } .kc-odds--epic { --rarity: #c98bff; } .kc-odds--legendary { --rarity: #ffb52e; }
.kc-crate-screen { padding: 0; background: #0a0f0c; }
.kc-crate-stage { position: absolute; inset: 0; }
.kc-crate-canvas { width: 100%; height: 100%; display: block; }
.kc-crate-words { position: absolute; left: 0; right: 0; bottom: 0; padding: 90px 16px 108px; background: linear-gradient(transparent, rgba(6,10,8,.9) 55%); text-align: center; text-shadow: 0 2px 14px #000; pointer-events: none; animation: kc-prize .45s ease-out; }
.kc-crate-words h2 { margin: 0; font-size: clamp(28px, 6vw, 52px); }
.kc-crate-words p { margin: 4px 0 0; font-size: 16px; text-transform: capitalize; opacity: .85; }
.kc-crate-row { position: absolute; left: 0; right: 0; bottom: max(36px, env(safe-area-inset-bottom)); }
@keyframes kc-prize { from { transform: scale(.7); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .kc-crate-words { animation: none; } }
.kc-field { display: flex; align-items: center; justify-content: space-between; gap: 14px; font-size: 14px; }
.kc-field input[type=range] { flex: 1; accent-color: #4caf50; }
/* A field whose control is a row of buttons rather than one widget: side by side it squeezes the
   buttons into a column on a phone, so it stacks instead and keeps the label above them. */
.kc-field-stack { flex-direction: column; align-items: stretch; gap: 8px; }
.kc-field input[type=text] { background: rgba(0,0,0,.4); border: 1px solid rgba(255,255,255,.2); color: inherit; border-radius: 8px; padding: 10px; font: inherit; min-width: 0; }
.kc-note { font-size: 12px; opacity: .6; line-height: 1.5; }
.kc-notice { margin: 0; font-size: 14px; opacity: 1; color: #ffd9a0; max-width: 60ch; text-align: center; }
.kc-refusal { margin: 0; font-size: 14px; line-height: 1.45; color: #ffb4a2; }

/* Microphone test meter. The bar moves with your voice; it turns green only while audio is
   actually leaving the machine, which is what separates "my mic works" from "they can hear me".
   flex: none is load-bearing: .kc-panel is a column flex box that overflows, so every child is a
   shrinkable flex item, and the 10px bar collapsed to a measured height of exactly 0 while the
   JavaScript behind it cheerfully reported 86%. */
.kc-mic-meter { position: relative; flex: none; height: 10px; border-radius: 5px; background: rgba(255,255,255,.12); overflow: hidden; margin: 2px 0 8px; }
.kc-mic-fill { height: 100%; width: 0; border-radius: 5px; background: #9aa5b1; transition: width .05s linear, background-color .12s ease; }
.kc-mic-fill.is-live { background: #4ade80; }
/* Where the voice-activation threshold sits, on the meter's own scale, so a player can line the
   slider up against how loud they actually are instead of guessing at a number. */
.kc-mic-marker { position: absolute; top: -2px; bottom: -2px; width: 2px; background: #ffd166; }

/* The in-match indicator. Only the live state pulses: a muted badge is a reassurance and a live
   badge is a warning, and they should not compete for attention. */
.kc-crosshair { position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 3px;
  background: rgba(255,255,255,.9); box-shadow: 0 0 0 1.5px rgba(0,0,0,.45); pointer-events: none; }
.kc-crosshair[hidden] { display: none; }
.kc-mic-pill { display: grid; flex: none; place-items: center; width: 34px; height: 34px; border-radius: 17px; font-size: 15px; background: rgba(12,16,22,.55); border: 1px solid rgba(255,255,255,.14); opacity: .5; }
.kc-mic-pill.is-live { opacity: 1; border-color: #4ade80; box-shadow: 0 0 10px rgba(74,222,128,.55); animation: kc-mic-pulse 1.4s ease-in-out infinite; }
.kc-mic-pill.is-muted { opacity: 1; border-color: #f87171; }
.kc-streamer-badge { flex: none; align-self: center; padding: 6px 10px; border-radius: 14px; background: rgba(147,51,234,.75); color: #fff; opacity: 1; font-weight: 700; }
.kc-streamer-badge[hidden] { display: none; }
@keyframes kc-mic-pulse { 0%, 100% { box-shadow: 0 0 6px rgba(74,222,128,.35); } 50% { box-shadow: 0 0 14px rgba(74,222,128,.75); } }
@media (prefers-reduced-motion: reduce) { .kc-mic-pill.is-live { animation: none; } }
.kc-credit { border-bottom: 1px solid rgba(255,255,255,.07); padding-bottom: 8px; font-size: 13px; line-height: 1.5; }
.kc-credit:last-child { border-bottom: 0; }
.kc-safety-row { border-bottom: 1px solid rgba(255,255,255,.08); padding: 10px 0; display: flex; flex-direction: column; gap: 8px; }
.kc-safety-row:last-child { border-bottom: 0; }
.kc-safety-row .kc-row { justify-content: flex-start; }
.kc-tag--mod { display: inline-block; margin-left: 8px; padding: 2px 6px; border-radius: 4px; background: #2f7d4a; color: #fff; opacity: 1; font-weight: 700; }
/* A badge is a direct child of a column row, and a column stretches its children: MOD (and LEADER,
   PARTY) rendered as a green bar the full width of the panel. */
.kc-safety-row > .kc-tag { align-self: flex-start; margin-left: 0; }
/* A titled group inside a panel. flex: none for the same reason as the mic meter: the panel is an
   overflowing column, and a shrinkable section collapses instead of scrolling. */
.kc-section { display: flex; flex-direction: column; gap: 4px; flex: none; }
/* A panel that keeps its own height on a screen with other content: the screen scrolls instead
   of squeezing the panel into an empty strip (measured: the coin shelf rendered 36 px tall). */
.kc-panel--natural { flex: none; }
.kc-section + .kc-section { border-top: 1px solid rgba(255,255,255,.12); padding-top: 10px; }
.kc-section h3 { margin: 0 0 4px; font-size: 16px; }
.kc-row--mod .kc-btn { min-height: 36px; font-size: 13px; }
.kc-select { min-height: 44px; border-radius: 8px; padding: 0 10px; background: rgba(255,255,255,.08); color: inherit; border: 1px solid rgba(255,255,255,.18); }
.kc-credit .kc-note { word-break: break-word; }

.kc-hud { position: absolute; inset: 0; pointer-events: none; }
.kc-hud > * { pointer-events: none; }
/* Anything inside the HUD that exists to be pressed takes pointer events back.
   The HUD is deliberately transparent to them so the canvas underneath can be swiped, and the
   property inherits — so every control in here starts out dead and has to opt in. This is
   written once, against what an element *is* rather than what it is called, because doing it
   per-class has already gone wrong twice: the touch buttons did nothing on a phone, and the
   Menu button did nothing anywhere, which on a phone meant no way out of a match at all. */
.kc-hud button, .kc-hud input, .kc-hud [data-ui] { pointer-events: auto; }
.kc-hud-centre {
  position: absolute; top: max(12px, env(safe-area-inset-top)); left: 50%; transform: translateX(-50%);
  display: flex; flex-direction: column; align-items: center; gap: 12px;
  max-width: min(92vw, 520px);
}
.kc-hud-top { text-align: center; }
.kc-headline { font-size: clamp(18px, 4vw, 28px); font-weight: 800; text-shadow: 0 2px 10px rgba(0,0,0,.7); }
/* Population by side. Sits under the round clock because it is the other half of the score. */
.kc-tally { display: flex; gap: 10px; justify-content: center; margin-top: 4px; }
.kc-tally-item { font-size: 12px; font-weight: 700; letter-spacing: .08em; padding: 2px 8px; border-radius: 999px; background: rgba(0,0,0,.45); text-shadow: 0 1px 4px rgba(0,0,0,.8); }
.kc-tally--chaser { color: #ffb4a2; }
.kc-tally--runner { color: #a8e6a3; }
.kc-tally--fighter { color: #ffd166; }
.kc-tally--red { color: #ff8a80; }
.kc-tally--blue { color: #8ab4ff; }
/* The fight panel. Centred and high-contrast: for twenty seconds it is the only thing that
   matters, and a player in a bout has stopped reading anything at the edges of the screen. */
.kc-bout { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 10px 22px; border-radius: 14px; background: rgba(24,8,8,.72); border: 1px solid rgba(255,209,102,.55); }
.kc-bout-label { font-size: 13px; font-weight: 800; letter-spacing: .1em; color: #ffd166; }
.kc-bout-clock { font-size: clamp(26px, 6vw, 40px); font-weight: 800; font-variant-numeric: tabular-nums; }
.kc-timer { font-size: 15px; opacity: .85; font-variant-numeric: tabular-nums; }
.kc-role { display: inline-block; margin-top: 6px; padding: 4px 12px; border-radius: 999px; font-size: 13px; font-weight: 700; }
.kc-role--chaser { background: #d33; } .kc-role--runner { background: #2b7fd4; } .kc-role--other { background: #555; }
.kc-scores { position: absolute; top: max(12px, env(safe-area-inset-top)); right: max(12px, env(safe-area-inset-right)); font-size: 13px; text-align: right; background: rgba(0,0,0,.35); padding: 8px 12px; border-radius: 10px; min-width: 130px; }
.kc-scores div { display: flex; justify-content: space-between; gap: 12px; }
.kc-status { position: absolute; bottom: max(10px, env(safe-area-inset-bottom)); left: max(10px, env(safe-area-inset-left)); font-size: 12px; opacity: .6; font-variant-numeric: tabular-nums; }
.kc-chat { position: absolute; bottom: 70px; left: max(12px, env(safe-area-inset-left)); width: min(420px, 46vw); font-size: 13px; display: flex; flex-direction: column; gap: 4px; pointer-events: none; }
.kc-chat-log { display: flex; flex-direction: column; gap: 3px; max-height: 30vh; overflow-y: auto; scrollbar-width: none; }
.kc-chat-log::-webkit-scrollbar { display: none; }
.kc-chat-line { transition: opacity .4s linear; align-self: flex-start; background: rgba(0,0,0,.45); padding: 4px 8px; border-radius: 8px; max-width: 100%; word-break: break-word; }
.kc-chat-line b { color: #a5b4fc; font-weight: 600; }
.kc-chat-line--team b { color: #6ee7b7; }
.kc-chat-line--own b { color: #fcd34d; }
.kc-chat-line--system { background: rgba(120,20,20,.55); font-style: italic; }
/* The composer only exists while it is open: an invisible-but-present input steals taps on
   touch and tab-focus on desktop, both of which look like the game freezing. */
.kc-chat-form { display: none; gap: 6px; pointer-events: auto; }
.kc-chat[data-open='true'] .kc-chat-form { display: flex; }
.kc-chat[data-open='true'] .kc-chat-log { background: rgba(0,0,0,.25); border-radius: 8px; }
.kc-chat-input { flex: 1; min-width: 0; background: rgba(0,0,0,.72); color: #f8fafc; border: 1px solid rgba(255,255,255,.25); border-radius: 8px; padding: 7px 10px; font: inherit; }
.kc-chat-input:focus { outline: 2px solid #818cf8; outline-offset: 1px; }
.kc-chat-channel { background: rgba(99,102,241,.85); color: #fff; border: 0; border-radius: 8px; padding: 0 10px; font: inherit; font-weight: 700; cursor: pointer; }
.kc-photo { position: absolute; inset: auto 0 max(14px, env(safe-area-inset-bottom)) 0; display: grid; gap: 6px; justify-items: center; pointer-events: none; }
.kc-photo.kc-hidden { display: none; }
.kc-photo > div { background: rgba(0,0,0,.62); color: #f8fafc; padding: 6px 14px; border-radius: 10px; font-size: 14px; text-align: center; max-width: calc(100% - 32px); }
.kc-photo-status { font-weight: 700; }
.kc-toast { background: rgba(0,0,0,.6); padding: 10px 18px; border-radius: 12px; font-weight: 600; text-align: center; }
.kc-charge { position: absolute; bottom: max(16px, env(safe-area-inset-bottom)); left: 50%; transform: translateX(-50%); width: min(240px, 46vw); height: 8px; background: rgba(0,0,0,.45); border-radius: 999px; overflow: hidden; }
.kc-charge i { display: block; height: 100%; width: 0; background: linear-gradient(90deg,#ffd166,#ef476f); }

/* Gadget strip: sits just above the hop-charge bar, out of the middle of the screen. */
.kc-gadgets { position: absolute; bottom: calc(max(16px, env(safe-area-inset-bottom)) + 18px); left: 50%; transform: translateX(-50%); display: flex; gap: 8px; align-items: center; pointer-events: none; max-width: 96vw; flex-wrap: wrap; justify-content: center; }
.kc-slot { display: flex; align-items: baseline; gap: 6px; background: rgba(0,0,0,.42); border-radius: 999px; padding: 7px 13px; font-size: 13px; border: 1px solid transparent; }
.kc-slot b { font-weight: 600; }
.kc-slot i { font-style: normal; opacity: .75; font-variant-numeric: tabular-nums; }
/* The selected slot is the one the fire button uses, so it is the one that must be unmistakable. */
.kc-slot--on { border-color: #ffd166; background: rgba(255,209,102,.18); }
.kc-slot--cooling { opacity: .55; }
.kc-breath { background: #5cc8ff !important; }
.kc-pill--warn { background: rgba(239,71,111,.85); }

/* In-round shop. Anchored right so it never covers the headline or the player. */
.kc-shop { position: absolute; right: max(12px, env(safe-area-inset-right)); top: 50%; transform: translateY(-50%); width: min(260px, 62vw); max-height: calc(100% - 24px); overflow-y: auto; background: rgba(12,20,15,.92); border-radius: 14px; padding: 10px; display: flex; flex-direction: column; gap: 6px; pointer-events: auto; }
.kc-shop-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-weight: 700; padding: 2px 6px 6px; border-bottom: 1px solid rgba(255,255,255,.12); }
.kc-shop-close { margin-left: auto; width: 30px; height: 30px; flex: none; border: 0; border-radius: 8px; background: rgba(255,255,255,.1); color: inherit; font: inherit; line-height: 1; cursor: pointer; }
.kc-shop-close:hover { background: rgba(239,71,111,.5); }
.kc-shop-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; min-height: 44px; padding: 8px 12px; border: 0; border-radius: 10px; background: rgba(255,255,255,.08); color: inherit; font: inherit; cursor: pointer; }
.kc-shop-row:hover:not(:disabled) { background: rgba(255,209,102,.22); }
.kc-shop-row:focus-visible { outline: 2px solid #ffd166; outline-offset: 2px; }
.kc-shop-row--poor { opacity: .45; cursor: not-allowed; }
/* The lobby sits opposite the shop so the two can never cover each other. */
.kc-lobby { position: absolute; left: max(12px, env(safe-area-inset-left)); top: 50%; transform: translateY(-50%); width: min(260px, 62vw); max-height: calc(100% - 24px); overflow-y: auto; background: rgba(12,20,15,.92); border-radius: 14px; padding: 10px; display: flex; flex-direction: column; gap: 6px; pointer-events: auto; }
.kc-lobby-head { display: flex; align-items: center; gap: 8px; font-weight: 700; padding: 2px 6px 6px; border-bottom: 1px solid rgba(255,255,255,.12); }
.kc-lobby-count { font-weight: 400; opacity: .75; font-size: 12px; }
.kc-lobby-row { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 4px 8px; border-radius: 8px; background: rgba(255,255,255,.06); }
.kc-lobby-row--ready { background: rgba(76,175,80,.22); }
.kc-lobby-tick { width: 14px; flex: none; text-align: center; opacity: .8; }
.kc-lobby-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kc-xpbar { position: relative; height: 22px; border-radius: 11px; background: rgba(255,255,255,.1); overflow: hidden; display: flex; align-items: center; justify-content: center; }
.kc-xpbar i { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg,#4caf50,#8bc34a); }
.kc-xpbar span { position: relative; font-size: 12px; font-weight: 700; }
.kc-goal .kc-xpbar { height: 18px; }
.kc-goal--done .kc-xpbar i { background: linear-gradient(90deg,#d4a017,#f5d05e); }
.kc-unlock { font-weight: 700; margin: 2px 0; }
.kc-track { display: flex; flex-direction: column; gap: 4px; width: 100%; max-width: 420px; align-self: center; }
.kc-track-head, .kc-track-row { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 8px; width: 100%; max-width: 420px; align-self: center; box-sizing: border-box; }
.kc-track-head { font-weight: 700; font-size: 12px; opacity: .8; }
.kc-track-row { background: rgba(255,255,255,.05); opacity: .5; }
.kc-track-row--reached { background: rgba(255,255,255,.1); opacity: 1; }
.kc-track-level { width: 46px; flex: none; font-weight: 700; font-size: 12px; }
.kc-track-free, .kc-track-premium { flex: 1; font-size: 12px; text-transform: capitalize; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kc-track-premium { color: #ffd166; }
.kc-track-premium--locked { opacity: .45; }

.kc-touch { position: absolute; inset: 0; }
.kc-stick { position: absolute; width: 110px; height: 110px; margin: -55px 0 0 -55px; border-radius: 50%; border: 2px solid rgba(255,255,255,.28); background: rgba(0,0,0,.22); opacity: 0; transition: opacity .12s; }
.kc-stick i { position: absolute; left: 50%; top: 50%; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%; background: rgba(255,255,255,.4); }
.kc-touchbtns { position: absolute; right: max(16px, env(safe-area-inset-right)); bottom: max(20px, env(safe-area-inset-bottom)); display: grid; grid-template-columns: repeat(2, 76px); gap: 12px; }
/* Gear cluster: top-right, away from the movement pad so a thumb reaching for HOP mid-chase
   cannot fire a freeze gun by accident. Smaller, because it is used deliberately, not in a panic. */
.kc-touchbtns--gear { top: max(64px, env(safe-area-inset-top)); bottom: auto; grid-template-columns: repeat(2, 62px); gap: 10px; }
/* These take pointer events from the rule beside the HUD root, not from here. The gaps between
   them stay transparent on purpose — swipe-to-look has to keep working in the space around. */
.kc-touchbtn { width: 76px; height: 76px; border-radius: 50%; border: 1px solid rgba(255,255,255,.2); background: rgba(20,40,24,.72); color: #fff; font: 700 13px system-ui; display: flex; align-items: center; justify-content: center; user-select: none; }
.kc-touchbtn--big { width: 92px; height: 92px; grid-column: 2; background: rgba(46,110,52,.8); }
.kc-touchbtn:active, .kc-touchbtn[data-active="true"] { background: rgba(90,180,96,.9); transform: scale(.96); }

.kc-topbar { position: absolute; top: max(10px, env(safe-area-inset-top)); left: max(10px, env(safe-area-inset-left)); display: flex; gap: 8px; }
.kc-pill { display: inline-flex; align-items: center; background: rgba(0,0,0,.42); border-radius: 999px; padding: 8px 14px; font-size: 13px; font-weight: 600; }
.kc-currency { display: flex; align-items: center; gap: 6px; }
.kc-daily { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; }
.kc-daily div { background: rgba(255,255,255,.08); border-radius: 8px; padding: 8px 4px; text-align: center; font-size: 12px; }
.kc-daily div.claimable { background: rgba(76,175,80,.5); outline: 1px solid #ffd166; }
.kc-results { width: min(560px, 94vw); }
.kc-results table { width: 100%; border-collapse: collapse; font-size: 14px; }
.kc-results td, .kc-results th { padding: 6px 8px; text-align: left; border-bottom: 1px solid rgba(255,255,255,.08); }
.kc-results tr.me { background: rgba(255,209,102,.16); }
@media (max-width: 520px) { .kc-touchbtn { width: 66px; height: 66px; } .kc-touchbtn--big { width: 82px; height: 82px; } }

/* Buttons run down the right of a thumb's HUD, so who is winning goes on the left, under Menu. */
.kc-hud--touch .kc-scores { left: max(12px, env(safe-area-inset-left)); right: auto; top: calc(max(10px, env(safe-area-inset-top)) + 54px); }
/* A phone held upright has no room beside anything, and plenty below: Menu, then the clock, then the
   scores and the gear side by side, with what is carried in the corner no thumb is in. */
@media (max-width: 520px) {
  .kc-hud-centre { top: calc(max(10px, env(safe-area-inset-top)) + 54px); }
  .kc-hud--touch .kc-scores { top: calc(max(10px, env(safe-area-inset-top)) + 140px); }
  .kc-touchbtns--gear { top: calc(max(10px, env(safe-area-inset-top)) + 140px); grid-template-columns: 66px 82px; gap: 8px; justify-items: end; }
  .kc-hud--touch .kc-gadgets { left: max(12px, env(safe-area-inset-left)); transform: none; flex-direction: column; align-items: flex-start; bottom: calc(max(8px, env(safe-area-inset-bottom)) + 36px); }
  .kc-hud--touch .kc-charge { left: max(12px, env(safe-area-inset-left)); transform: none; width: 38vw; bottom: calc(max(8px, env(safe-area-inset-bottom)) + 20px); }
  .kc-hud--touch .kc-status { bottom: max(8px, env(safe-area-inset-bottom)); }
  .kc-hud--touch .kc-chat { bottom: 210px; }
  /* A notice sits under the crosshair: beside the scores and the gear there is no room for one. */
  .kc-hud--touch .kc-toast { position: absolute; top: calc(50vh - 30px); left: 50%; transform: translateX(-50%); width: max-content; max-width: 80vw; }
}

/* The controls: never squeezed to a single row, and in two columns wherever one would push "Got it"
   off the bottom of the window. */
.kc-hints { min-height: 140px; }
@media (max-height: 800px) and (min-width: 700px) {
  .kc-hints { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 36px; width: min(860px, 94vw); }
  .kc-hints .kc-field strong { text-align: right; }
}

/* Landscape phones are short: shrink the control cluster and the scoreboard so they never
   overlap. A control the player cannot reach is worse than a control they cannot read. */
@media (max-height: 480px) {
  /* Four across, two rows: a third row (GUARD made six buttons) reached 16px into the gear
     cluster above it on an 844x390 phone. */
  .kc-touchbtns { grid-template-columns: repeat(3, 60px) 72px; gap: 8px; }
  .kc-touchbtns--gear { grid-template-columns: repeat(2, 60px); gap: 6px; }
  .kc-touchbtn { width: 60px; height: 60px; font-size: 11px; }
  .kc-touchbtn--big { width: 72px; height: 72px; grid-column: 4; grid-row: 1 / span 2; align-self: end; }
  .kc-touchbtns--gear .kc-touchbtn--big { grid-column: 3; }
  .kc-scores { font-size: 11px; padding: 6px 9px; min-width: 108px; max-height: 34vh; overflow: hidden; }
  .kc-headline { font-size: 20px; }
  .kc-screen--hints { gap: 10px; padding-top: max(14px, env(safe-area-inset-top)); padding-bottom: 12px; }
  .kc-screen--hints .kc-title { font-size: 34px; }
  .kc-screen--hints .kc-subtitle { max-width: none; margin: 0; }
  .kc-hints { gap: 6px 32px; padding: 12px 18px; width: min(760px, 94vw); }
  .kc-chat { bottom: 96px; font-size: 11px; width: 62vw; }
  /* The shop moves off the right-hand side entirely. Right-anchored it covered both control
     clusters and ran off the top and bottom of a 360px-tall screen; here it sits bottom-left,
     clear of the Menu button above it and of every touch control to its right, and scrolls. */
  .kc-shop { left: max(12px, env(safe-area-inset-left)); right: auto; top: auto; bottom: max(10px, env(safe-area-inset-bottom)); transform: none; width: min(240px, 40vw); max-height: calc(100% - 92px); }
  .kc-shop-row { min-height: 38px; padding: 5px 10px; font-size: 12px; }
  .kc-shop-close { width: 26px; height: 26px; }
}
`;

export function injectStyles(): void {
  if (document.getElementById('kc-styles')) return;
  const style = document.createElement('style');
  style.id = 'kc-styles';
  style.textContent = UI_CSS;
  document.head.append(style);
}
