import * as THREE from 'three';
import { ARM_LENGTH, getStoreItem, asSkyMoment, listLevels, listModes, sanitizeName } from '@kc/core';
import type { CrateDraw, RoomRules, Settings } from '@kc/core';
import { NEW_PRIVATE_ROOM } from '@kc/net';
import { Api, localContent } from './net/Api.js';
import { chooseServer, fallbackNotice, onlineOriginOf, probeServer, socketUrlFor } from './net/servers.js';
import { GameClient } from './game/GameClient.js';
import { VoiceChat } from './audio/VoiceChat.js';
import { MobileInput } from './platform/mobile/MobileInput.js';
import { PCInput } from './platform/pc/PCInput.js';
import { launchedAsApp, starterName } from './platform/vr/launch.js';
import { VRInput } from './platform/vr/VRInput.js';
import { detectDevice, overridePlatform, platformFromQuery, withPlatform } from './platform/detect.js';
import { showDesktopXrNotice, startDesktopXr, wantsDesktopXr } from './platform/vr/desktopXrRuntime.js';
import { profileFor } from './platform/Platform.js';
import type { PlatformInput } from './platform/Platform.js';
import { Renderer } from './render/Renderer.js';
import { LocalStore } from './storage/LocalStore.js';
import { CrateReveal } from './render/CrateReveal.js';
import type { CrateRevealOptions } from './render/CrateReveal.js';
import { CrateStage } from './ui/CrateStage.js';
import { ShopStage } from './ui/ShopStage.js';
import { ShopRoom, loadShop } from './render/ShopRoom.js';
import { loadTreasure } from './render/treasure.js';
import { vrCratesContent } from './ui/vrCrates.js';
import { triedOn, vrShopContent, vrShopItem } from './ui/vrShop.js';
import type { ShopPage } from './ui/vrShop.js';
import { Hud } from './ui/Hud.js';
import { resolveAssetUrl } from './render/AssetLibrary.js';
import { PadMenuNavigator } from './ui/padNav.js';
import { Shell, wornBy } from './ui/Shell.js';
import { TuningStore } from './game/TuningStore.js';
import { SocialClient, parseSocialRow, voiceFriends, vrSocialRows } from './social/SocialClient.js';
import { VRMenu } from './ui/VRPanels.js';
import { ModePicker } from './ui/modeCards.js';
import type { PickView } from './ui/modeCards.js';
import { VrWardrobe, dressed } from './ui/wardrobe.js';
import { People } from './ui/people.js';
import { VrRoom } from './ui/vrRoom.js';
import { vrFullGameContent } from './ui/vrFullGame.js';
import { SnapMenu } from './ui/snapMenu.js';
import type { SnapView } from './ui/snapMenu.js';
import type { PeopleView } from './ui/people.js';
import { VrIdentity } from './ui/vrIdentity.js';
import { roomLine } from './ui/roomLine.js';
import { vrResultsContent } from './ui/vrResults.js';
import { VRToast } from './ui/VRToast.js';
import type { ToastTone } from './ui/VRToast.js';
import { VRWristHud } from './ui/VRWristHud.js';
import { buildHudModel, connectionNotice } from './ui/hudModel.js';
import { button, el, saveFile } from './ui/dom.js';
import { PhotoOverlay } from './ui/PhotoOverlay.js';
import { loadSignFont } from './ui/signs.js';
import { VrLessons, VrSettings } from './ui/vrSettings.js';
import { injectStyles } from './ui/styles.js';
import { Splash, painted } from './ui/Splash.js';
import { StreamerMask } from './ui/streamer.js';
import { crashNotice, installCrashSurface, configuredRelease, setRoundContext, startErrorReporting } from './telemetry/errors.js';

/**
 * The VR input layer, once one exists, so a crash can get the player out of the headset.
 *
 * Module scope rather than `main()`'s, because the crash surface is installed before `main()` is
 * called — an error thrown during boot is the one most worth catching, and a handler installed at
 * the end of a successful boot cannot catch it.
 */
let vrInput: VRInput | null = null;

/**
 * Put a crash where the player can see it.
 *
 * Appended over the page rather than written into `#app`, for two reasons. Replacing `#app`
 * destroys the canvas, which is the wrong thing to do if the throw came from a UI handler and the
 * game behind it is still running; and the boot path can fail before `injectStyles()` has run, so
 * anything that relies on the stylesheet would be invisible exactly when it is needed. Every
 * style here is inline for the same reason.
 *
 * The reload button is the point. "Reload to start again" is an instruction, and an instruction
 * given to somebody wearing a headset — who has no address bar, no keyboard and no console — is
 * not the same thing as a way out.
 */
function showCrashOverlay(message: string): void {
  // A throw inside the render loop stops it for good: three.js's WebGLAnimation re-requests the
  // next frame *after* the callback returns, so nothing re-requests. In an immersive session that
  // leaves the headset on a frozen frame with no DOM in front of it, so the only way the player
  // ever sees this notice is to end the session first.
  void vrInput?.exitVr();

  const existing = document.getElementById('kc-crash');
  if (existing) {
    existing.querySelector('p')?.replaceChildren(message);
    return;
  }

  const panel = el(
    'div',
    {
      id: 'kc-crash',
      style: {
        position: 'fixed',
        inset: '0',
        // Above everything, including the HUD and any panel that was open when it happened.
        zIndex: '2147483647',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '16px',
        padding: '32px',
        textAlign: 'center',
        background: '#0b120e',
        color: '#f2f7f0',
        font: '15px/1.5 system-ui, sans-serif',
      },
    },
    el('h1', { style: { margin: '0', fontSize: '22px' } }, 'Kangaroo Chase stopped'),
    el('p', { style: { margin: '0', maxWidth: '34em', opacity: '0.85' } }, message),
    // Not `button()` from ui/dom: that one is styled by the injected stylesheet, and this panel
    // has to render when the failure happened before the stylesheet existed.
    el(
      'button',
      {
        onClick: () => location.reload(),
        style: {
          padding: '12px 26px',
          fontSize: '16px',
          cursor: 'pointer',
          borderRadius: '8px',
          border: '0',
          background: '#7cc96a',
          color: '#0b120e',
        },
      },
      'Reload',
    ),
  );
  document.body.append(panel);
}

/**
 * Watch for anything nothing else caught, from before boot until the tab closes.
 *
 * Installed at import time rather than inside `main()`: `main().catch` below only sees a rejected
 * boot promise, and neither of them saw an error thrown after boot at all, which is the case that
 * matters most — the render loop dies, the picture stops, and the game says nothing.
 */
installCrashSurface(showCrashOverlay);

/**
 * Application bootstrap.
 *
 * Detects the device, picks the matching platform layer, and wires the shared game client to
 * it. Everything below this file is platform-agnostic; everything platform-specific is chosen
 * exactly once, here.
 */
async function main(): Promise<void> {
  injectStyles();
  void loadSignFont();
  const root = document.getElementById('app');
  if (!root) throw new Error('missing #app');

  const store = new LocalStore();
  const settings: Settings = store.loadSettings();
  // `?platform=pc` is the way out of a VR start that failed (`platformFromQuery`).
  const forced = platformFromQuery(location.search);
  // The desktop VR simulator replaces `navigator.xr`, so it has to be in place before the device
  // probe asks it anything (`desktopXrRuntime.ts`). There is nothing to simulate on a page told to
  // play flat.
  if (wantsDesktopXr(location.search) && forced !== 'pc' && forced !== 'mobile') {
    const simulator = await startDesktopXr();
    if (!simulator.active) showDesktopXrNotice(simulator.message);
  }
  // Asked alongside device detection, so a PC build waiting on the hosted server costs no boot
  // time it was not already spending; a page nobody pointed elsewhere asks nothing at all.
  const [detected, server] = await Promise.all([
    detectDevice(),
    chooseServer(location.origin, onlineOriginOf(document), (origin) => probeServer(origin)),
  ]);
  const device = forced ? overridePlatform(forced, detected) : detected;
  /** The page's own server is `null` to the session store, which keeps its original key. */
  const sessionServer = server.origin === location.origin ? null : server.origin;
  const api = new Api(sessionServer ?? '');

  const quality = settings.graphics.quality === 'auto' ? device.suggestedQuality : settings.graphics.quality;
  const profile = profileFor(device.kind, quality, settings);

  const renderer = new Renderer({ container: root, platform: device.kind, profile, pixelRatio: device.devicePixelRatio });

  // Session: a guest account is created on first run and remembered locally.
  let session = store.loadSession(sessionServer);
  if (session) api.setToken(session.token);
  api.onToken = (token) => {
    if (!session) return;
    session = { ...session, token };
    store.saveSession(session, sessionServer);
  };

  const shellRoot = el('div');
  root.append(shellRoot);

  /** The picture a flat screen waits behind: in the page since before any of this ran (`index.html`). */
  const splash = new Splash(document.getElementById('kc-splash'));
  let covers = 0;
  /** Nothing half built or about to go is shown from here on: a flat screen has the picture, a headset the words. */
  async function cover(text: string): Promise<void> {
    covers++;
    game?.setCover(text);
    await splash.show(text);
  }
  /** The world again: the picture goes once a frame of it is behind it, unless something else has been covered since. */
  async function uncover(): Promise<void> {
    const mine = ++covers;
    game?.setCover(null);
    await painted();
    if (mine === covers) splash.hide();
  }

  const input: PlatformInput =
    device.kind === 'vr'
      ? new VRInput(renderer)
      : device.kind === 'mobile'
        ? new MobileInput(root)
        : new PCInput(renderer.renderer.domElement);
  // Handed to the crash surface, which is installed before this function runs and otherwise has
  // no way to end an immersive session.
  if (input instanceof VRInput) vrInput = input;

  // Created here rather than inside GameClient: tuning is a persisted user preference shared
  // with the menus, and the menus exist before the first match does.
  const tuning = new TuningStore();
  // Streamer mode's aliases, shared by the menus, the HUD and the nameplates so "Player 3" is the
  // same person everywhere (`ui/streamer.ts`). The game client keeps it in step with the setting.
  const streamer = new StreamerMask(session?.playerId ?? '');
  streamer.enabled = settings.streamerMode;

  /** The game's connection, for `connectionNotice` on the wrist and the HUD. */
  let netStatus = 'idle';
  function settingsChanged(next: Settings): void {
    store.saveSettings(next);
    game?.applySettings(next);
    streamer.enabled = next.streamerMode;
    hud?.refreshStreamer();
    showCrosshair(next);
    voiceCircle();
  }
  /** Holds voice to friends and party, or lets anybody near be heard, as the player set it. */
  function voiceCircle(): void {
    game?.voice.setOnly(settings.voiceFrom === 'friends' ? voiceFriends(social.view) : null);
  }
  function voiceToggled(enabled: boolean): void {
    if (!game) return;
    if (enabled) void game.enableVoice();
    else game.voice.disable();
  }
  const shell = new Shell(
    {
      root: shellRoot,
      api,
      platform: device.kind,
      controlHints: () => input.controlHints,
      devPurchases: import.meta.env.DEV,
      tuning,
      canTune: () => game?.canTune ?? false,
      onTuningChanged: () => game?.applyTuning(),
      streamer,
      crateSoon: () => void loadTreasure(game?.fineBodies ? 'full' : 'lite'),
      crateStage: (draw, onShown) =>
        new CrateStage({
          ...crateOptions(draw),
          onBeat: (beat) => {
            game?.audio.crate(beat, draw.rarity, !draw.cosmeticId);
            if (beat === 'shown') onShown();
          },
        }),
      shopStage: () => new ShopStage({ reduced: settings.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches, ...bodyOf() }),
      callbacks: {
        onQuickPlay: (modeId) => void startMatch({ modeId }),
        onPractice: (modeId, levelId) => void startPractice(modeId, levelId),
        onJoinRoom: (code) => void startMatch({ roomCode: code }),
        onCreatePrivate: (modeConfig, levelId, modeId) =>
          void startMatch({
            roomCode: NEW_PRIVATE_ROOM,
            ...(modeId ? { modeId } : {}),
            ...(modeConfig === undefined ? {} : { modeConfig }),
            ...(levelId ? { levelId } : {}),
          }),
        onRenamed: (name) => {
          store.saveName(name);
          game?.setName(name);
        },
        onCosmeticsChanged: (cosmetics) => game?.setCosmetics(cosmetics),
        onSettingsChanged: settingsChanged,
        onNameChanged: (name) => void createSession(name),
        onDeleteAccount: deleteAccount,
        onPlayAgain: () => playAgain(),
        onResume: () => closeMenu(),
        onEnterVr: () => enterVr?.(),
        onPhotoMode: () => {
          closeMenu();
          game?.setPhotoMode(true);
        },
        onLeaveMatch: () => {
          game?.leaveMatch();
          setInMatch(false);
          openMenu();
        },
        onVoiceToggle: voiceToggled,
        listMicDevices: () => VoiceChat.listInputs(),
        onMicDeviceChanged: (deviceId) => {
          void game?.voice.setInputDevice(deviceId);
        },
        micState: () => ({
          level: game?.micLevel ?? 0,
          open: game?.micOpen ?? false,
          enabled: game?.voice.isEnabled ?? false,
        }),
        safety: () => ({
          players: game?.safetyPlayers() ?? [],
          isModerator: game?.isModerator ?? false,
          isOwner: game?.isOwner ?? false,
          reports: game?.moderatorReports ?? [],
        }),
        onSafetyAction: (action) => game?.safetyAction(action),
        social: () => social.view,
        onSocialAction: (path, body) => social.act(path, body),
        onJoinFriend: (roomCode) => void switchRoom(roomCode),
        localId: () => session?.playerId ?? '',
      },
    },
    settings,
  );

  // On the bundled server the menu is the offline one. Its rooms are real but nobody else can reach
  // them, so Friends would lead nowhere and Play to a round that practice plays without a socket; the
  // profile, Customise and the pass still work, because that server keeps them.
  if (server.fallback) {
    shell.setOnline(false);
    shell.setNotice(fallbackNotice(server.fallback));
  }

  /**
   * Friends and party. Polled while there is a server session; the poll is also this player's own
   * presence, so friends see them as online in the menu and not only while a room holds them.
   */
  const social = new SocialClient(api, {
    onChange: () => {
      shell.socialChanged();
      voiceCircle();
      if (friendsMenu?.isVisible) drawFriends();
    },
    onFollow: (roomCode, leaderName) => {
      announce(`Following ${streamer.enabled ? 'your party leader' : leaderName} into ${roomCode}`);
      void switchRoom(roomCode);
    },
    onNews: (text) => {
      announce(text);
      // A menu's notice is on the page, and so is the HUD's in the lobby: a headset is told in the room.
      if (vrToast && renderer.renderer.xr.isPresenting) vrToast.show(streamer.text(text.endsWith('to their party') ? `${text}. Snap your fingers to answer` : text), 'plain', 6000);
    },
  });

  /** A line for the player wherever they are looking: the HUD during play, the menu otherwise. */
  function announce(text: string): void {
    if (inMatch && shell.currentScreen === 'none' && hud) hud.showToast(text, 4000);
    else shell.setNotice(streamer.text(text));
  }

  /** Into a room by code, leaving whatever round is running first — never two sockets at once. */
  async function switchRoom(roomCode: string): Promise<void> {
    if (!game) return;
    // A headset's panels float in the world, and following the leader must not leave one hanging
    // in front of the player in the new room.
    vrMenu?.hide();
    pickerMenu?.hide();
    friendsMenu?.hide();
    cratesMenu?.hide();
    shopMenu?.hide();
    wardrobeMenu?.hide();
    standingMenu?.hide();
    peopleMenu?.hide();
    closeVrShop();
    closeVrCrate();
    resultsMenu?.hide();
    if (inMatch) {
      game.leaveMatch();
      setInMatch(false);
    }
    await startMatch({ roomCode });
  }

  let game: GameClient | null = null;
  /** What a crate's opening needs to know, on a screen or in a headset. */
  const crateOptions = (draw: CrateDraw): Omit<CrateRevealOptions, 'onBeat' | 'treasure'> => ({
    draw,
    wearing: shell.account ? wornBy(shell.account.equipped) : {},
    reduced: settings.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches,
    ...bodyOf(),
  });
  /** The kangaroo as this device draws it. */
  function bodyOf(): Pick<CrateRevealOptions, 'model' | 'detail'> {
    return game ? { model: game.body(), detail: game.fineBodies ? 'full' : 'lite' } : {};
  }
  let hud: Hud | null = null;
  /** The first-person dot, on a flat screen only: a headset has no screen to put it on. */
  const photoOverlay = new PhotoOverlay();
  shellRoot.append(photoOverlay.element);
  const showCrosshair = (current: Settings): void => hud?.setCrosshair(device.kind !== 'vr' && current.controls.view === 'first');
  let vrMenu: VRMenu | null = null;
  let wristHud: VRWristHud | null = null;
  let vrToast: VRToast | null = null;
  let tuningMenu: VRMenu | null = null;
  let friendsMenu: VRMenu | null = null;
  /** What the player owns, to the right of the first panel as the friends are to its left. */
  let ownMenu: VRMenu | null = null;
  /** What to do next, beside a new player's hands and out of their way. */
  let drillMenu: VRMenu | null = null;
  let cratesMenu: VRMenu | null = null;
  let shopMenu: VRMenu | null = null;
  let armsMenu: VRMenu | null = null;
  let settingsMenu: VRMenu | null = null;
  let roomMenu: VRMenu | null = null;
  let fullMenu: VRMenu | null = null;
  const vrRoom = new VrRoom();
  const vrSettings = new VrSettings();
  let lessonsMenu: VRMenu | null = null;
  const vrLessons = new VrLessons();
  let enterVr: (() => void) | null = null;
  let wardrobeMenu: VRMenu | null = null;
  const wardrobe = new VrWardrobe();
  /** The founder's and the moderators' panel. */
  let standingMenu: VRMenu | null = null;
  /** Where in the shop a headset is: a page of it, how far down, and the one thing being looked at. */
  const shopAt = { page: 'home' as ShopPage, from: 0, item: '' };
  /** The crate standing beside the crates panel, and what was in it. */
  let vrCrate: CrateReveal | null = null;
  /** The shop round a player in a headset, and whether they are still there when it has come. */
  let vrShop: ShopRoom | null = null;
  let vrShopWanted = false;
  let vrProbe: THREE.WebGLRenderTarget | null = null;
  let vrDrawn: CrateDraw | null = null;
  /** The end of a round in a headset: the flat results screen is DOM, which a headset never draws. */
  let resultsMenu: VRMenu | null = null;
  /** Which game Play starts, and on which map: seventeen cards, six to a page. */
  let pickerMenu: VRMenu | null = null;
  const picker = new ModePicker();
  const pickView = (): PickView => ({ modes: listModes(), maps: listLevels(), locked: (modeId, mapId) => shell.locked(modeId, mapId) });
  picker.restore(store.loadChoice(), pickView());
  /** Opened by a snap of the fingers, over the hand that snapped. */
  let snapMenu: VRMenu | null = null;
  /** Who is here, and mute, block and report, one press from the snap menu. */
  let peopleMenu: VRMenu | null = null;
  const people = new People();
  const snapChoice = new SnapMenu();
  /** The headset's name and colour. */
  let identityMenu: VRMenu | null = null;
  const identity = new VrIdentity();
  /** Which way a tap on a tuning row moves the value. Flipped from a row in the panel. */
  let tuningStep = 1;

  const serverUrl = socketUrlFor(server.origin);

  async function createSession(name: string): Promise<void> {
    const clean = sanitizeName(name);
    store.saveName(clean);
    void cover('Loading…');
    try {
      const guest = await api.createGuest(clean);
      api.setToken(guest.token);
      session = { playerId: guest.playerId, token: guest.token };
      store.saveSession(session, sessionServer);
      await bootGame(clean);
    } catch (error) {
      // No server? Still let the player in — practice mode is fully offline.
      console.warn('[boot] guest creation failed, continuing offline:', (error as Error).message);
      session = { playerId: `local_${Math.random().toString(36).slice(2, 10)}`, token: '' };
      await bootGame(clean);
      shell.setOnline(false);
      shell.setNotice('Playing offline — the server could not be reached.');
    }
  }

  /** Erase the account on the server, then who is playing on this device, and begin again. Says why where it could not. */
  async function deleteAccount(): Promise<string> {
    if (!session?.token) return 'There is no account to delete: you are playing offline.';
    try {
      await api.deleteAccount();
    } catch (error) {
      console.warn('[account] not deleted:', (error as Error).message);
      return 'Your account could not be deleted just now. Please try again.';
    }
    store.forgetPlayer(sessionServer);
    location.reload();
    return '';
  }

  async function bootGame(name: string): Promise<void> {
    if (!session) return;

    let cosmetics: Record<string, string> = {};
    let animalId = 'kangaroo';
    let foundSecrets: string[] = [];
    try {
      const bundle = await api.getProfile();
      shell.setProfile(bundle);
      drawVrMenu();
      // Bought on Steam before it ever started, or here on an account since lost: found without anybody having to ask.
      if (shell.wantsFullGame) void shell.findFullGame().then(() => drawVrMenu());
      foundSecrets = bundle.profile.secretsFound;
      animalId = bundle.profile.equipped.animalId;
      cosmetics = wornBy(bundle.profile.equipped);
    } catch {
      // Offline: fall back to the free animal and no cosmetics.
    }
    try {
      shell.setContent(await api.getContent());
    } catch {
      // The catalogue is compiled into this build and registers itself on import, so an
      // unreachable server means the menus have no *server* content — not that they have none.
      // Handing them the local copy is the difference between a game that looks offline and one
      // that looks broken: without it, Game modes and Customise render as a title and a Back
      // button, with nothing saying why.
      shell.setContent(localContent());
    }

    // On the glass before the page is held up building the map: the name screen used to stand there
    // dead for as long as that took, and somebody coming back looked at an empty dark page.
    await cover('Building the world…');

    game = new GameClient({
      renderer,
      input,
      platform: device.kind,
      settings,
      profile: { playerId: session.playerId, name, animalId, cosmetics, ...(session.token ? { token: session.token } : {}) },
      profileForQuality: profile,
      tuning,
      ...(picker.choice.mapId ? { levelId: picker.choice.mapId } : {}),
      streamer,
      callbacks: {
        // Every screen is a near-opaque `.kc-screen` over the canvas; see `BACKDROP_EVERY`.
        worldCovered: () => shell.currentScreen !== 'none',
        onTitle: () => !inMatch && (shell.currentScreen === 'menu' || shell.currentScreen === 'name'),
        onPhotoMode: (open) => {
          if (open) photoOverlay.show(!(game?.isSoloPractice ?? false));
          else photoOverlay.hide();
          hud?.setVisible(!open && shell.currentScreen === 'none');
        },
        onPhoto: (photo, fileName) => {
          if (photo) saveFile(photo, fileName);
          photoOverlay.say(photo ? `Saved ${fileName}` : 'This browser would not save the photo');
        },
        onModeState: (state) => {
          hud?.update(state, game?.localPlayer);
          if (wristHud) {
            wristHud.update(
              buildHudModel({
                state,
                local: game?.localPlayer,
                localId: session?.playerId ?? '',
                nameOf: (id) => game?.nameOf(id),
                scoreLimit: 3,
                connection: connectionNotice(netStatus, navigator.onLine),
              }),
            );
          }
        },
        onResults: (result, rewards) => {
          // Held, the mouse sends every press to the canvas under the results, and neither button answers.
          if (input instanceof PCInput) input.releasePointerLock();
          hud?.setVisible(false);
          wristHud?.setVisible(false);
          // The round is over, so the menu is a title screen again rather than a pause menu —
          // the results screen owns what happens next, and "Resume" would resume nothing.
          setInMatch(false);
          shell.showResults(result, rewards, session?.playerId ?? '');
          if (resultsMenu) {
            const content = vrResultsContent(result, rewards, session?.playerId ?? '', (id, real) => streamer.name(id, real));
            resultsMenu.setContent(content.title, content.subtitle, content.buttons);
            // A snap opens nothing while the results are up, so what one had opened would stay over them for good.
            for (const menu of [vrMenu, snapMenu, peopleMenu]) menu?.hide();
            resultsMenu.show();
          }
        },
        onMicState: (enabled, open, muted) => hud?.setMicState(enabled, open, muted),
        onWorldReady: () => void uncover(),
        // Back to where a room is chosen from, with the reason: there is no round behind this menu.
        onJoinRefused: (reason) => {
          game?.leaveMatch();
          setInMatch(false);
          openMenu();
          if (triedCode) shell.refuseCode(triedCode, reason);
          else shell.setNotice(reason);
          if (vrMenu) {
            drawVrMenu(reason);
            vrMenu.show();
          }
          void uncover();
        },
        onNetStatus: (status) => {
          netStatus = status;
          // Whatever happens now it is not the room being waited for, and what does happen is on the HUD.
          if (status === 'reconnecting' || status === 'offline') void uncover();
          hud?.setStatus(`${status} · ${Math.round(game?.stats.fps ?? 0)} fps`);
          // The same sentence on a flat screen, once, when it changes.
          const notice = connectionNotice(status, navigator.onLine);
          if (notice) hud?.showToast(notice, 5000);
        },
        onChat: (from, text, channel, own) => hud?.pushChat(from, text, channel, own),
        onNotice: (text) => shell.setNotice(streamer.text(text)),
        onRoomRules: (text) => {
          if (renderer.renderer.xr.isPresenting) vrToast?.show(text, 'plain', 8000);
          else hud?.showToast(text, 8000);
        },
        onRoomState: (code, isPrivate, lobby, bots) => {
          hud?.setStatus(roomLine(code, isPrivate, lobby.length, bots));
          hud?.setLobby(code, isPrivate, lobby, bots);
        },
        onLocalEvent: (event) => hud?.handleEvent(event, session?.playerId ?? ''),
        onShopToggle: () => {
          hud?.setShop(game?.shopStock ?? []);
          hud?.toggleShop();
        },
        // A report arriving, or a moderator action coming back, while the safety screen is open.
        onStanding: () => void api.getProfile().then((bundle) => {
          shell.setProfile(bundle);
          drawVrMenu();
        }).catch(() => undefined),
        // The hammer has come down on somebody: ask what for, in front of whoever swung it.
        onHammer: (playerId) => {
          shell.standing.strike(playerId);
          if (device.kind === 'vr') {
            drawStanding();
            standingMenu?.show();
          } else {
            if (input instanceof PCInput) input.releasePointerLock();
            hud?.setVisible(false);
            shell.show('standing');
          }
        },
        onModeration: () => {
          if (shell.currentScreen === 'players') shell.show('players');
        },
      },
    });
    voiceCircle();
    // The store-capture scripts turn the camera towards other players with `__kcView`
    // (`captureView.ts`), and take the cover backdrops without the player's own kangaroo in them
    // with `__kcHideSelf`. Only under automation, which is the only thing that calls either. The
    // first only reads; the second changes what this tab draws and nothing the game simulates.
    // `__kcSelf` is the local player as the simulation holds them, for `check:xrsim`, which proves a
    // key or a mouse button reaches the simulation through the emulated headset. It only reads.
    if (navigator.webdriver) {
      const hooks = window as unknown as {
        __kcView?: () => unknown;
        __kcHideSelf?: (hidden: boolean) => void;
        __kcRound?: number;
        __kcSelf?: () => unknown;
        __kcVr?: () => unknown;
        __kcToast?: (text: string, tone: ToastTone) => void;
        __kcShowShop?: () => Promise<void>; __kcShowCrate?: (draw: CrateDraw) => Promise<void>;
        __kcEndRound?: () => void;
        __kcAo?: (enabled: boolean) => boolean;
        __kcContactShadows?: (enabled: boolean) => unknown;
        __kcSky?: (sky: unknown) => void;
        __kcScene?: () => unknown;
        __kcCrowd?: { fill(count: number): number; at(spot: number, yaw: number): boolean };
        __kcFilm?: unknown;
      };
      if (game && hooks.__kcRound) game.seedOffset = hooks.__kcRound;
      hooks.__kcView = () => game?.captureView() ?? null;
      hooks.__kcHideSelf = (hidden) => game?.setSelfVisible(!hidden);
      hooks.__kcSelf = () => game?.selfView() ?? null;
      // Ambient occlusion off and on for a fixed-camera A/B of the same frame; returns whether it is
      // drawn (false when the profile has no post-processing). Changes what this tab draws only.
      hooks.__kcAo = (enabled) => {
        renderer.setAmbientOcclusion(enabled);
        return renderer.ambientOcclusion;
      };
      // Contact shadows off and on, the same A/B for the shadowless tiers. Changes what this tab draws.
      hooks.__kcContactShadows = (enabled) => game?.setContactShadowsShown(enabled);
      // The sky over this round, for `check:headset`: practice opens by day, and rain and night have a
      // cost of their own. Looks only, as every sky is.
      hooks.__kcSky = (sky) => {
        game?.setSky(asSkyMoment(sky));
        if (sky === 'shower') game?.bringShower();
      };
      // A solo round filmed for a promo video (`scripts/pack-shorts.mjs`): `GameClient.film`.
      hooks.__kcFilm = {
        on: () => {
          if (game) game.film = { aim: null };
        },
        skip: (ticks: number) => game?.skip(ticks),
        view: () => game?.filmView() ?? null,
        clear: (from: THREE.Vector3Like, to: THREE.Vector3Like) => game?.clearTo(from, to) ?? 0,
        draw: (on: boolean) => {
          if (game?.film) game.film.undrawn = !on;
        },
        aim: (aim: NonNullable<GameClient['film']>['aim']) => {
          if (game?.film) game.film.aim = aim;
        },
      };
      // What is standing in the scene, to see where a frame's triangles go. Reads only.
      hooks.__kcScene = () => renderer.scene;
      hooks.__kcCrowd = { fill: (count) => game?.crowd(count) ?? 0, at: (spot, yaw) => game?.crowdAt(spot, yaw) ?? false };
      // The headset's panels and wrist, and a round ended on demand, for `check:xrsim`'s end-of-round
      // check. The first only reads; the second ends a practice round, as its clock would.
      hooks.__kcToast = (text, tone) => hud?.showToast(text, 4000, tone);
      hooks.__kcVr = () => ({
        wrist: wristHud?.state ?? null,
        toast: vrToast?.text ?? '',
        menu: vrMenu?.isVisible ?? false,
        modes: pickerMenu?.isVisible ?? false,
        play: picker.label(pickView()),
        results: resultsMenu?.isVisible ?? false,
        crates: cratesMenu?.isVisible ?? false,
        shop: shopMenu?.isVisible ?? false,
        drill: drillMenu?.isVisible ?? false,
        wardrobe: wardrobeMenu?.isVisible ?? false,
        settings: settingsMenu?.isVisible ?? false,
        room: roomMenu?.isVisible ?? false,
        fullGame: fullMenu?.isVisible ?? false,
        lessons: lessonsMenu?.isVisible ?? false,
        shopRoom: vrShop !== null,
        snap: snapMenu?.isVisible ?? false,
        people: peopleMenu?.isVisible ?? false,
        hands: (peopleMenu?.isVisible ? peopleMenu : resultsMenu?.isVisible ? resultsMenu : snapMenu)?.hoveredBy ?? [],
        crate: vrCrate ? (vrCrate.finished ? 'open' : 'opening') : null,
        hovered: snapMenu?.hoveredId ?? peopleMenu?.hoveredId ?? settingsMenu?.hoveredId ?? roomMenu?.hoveredId ?? fullMenu?.hoveredId ?? lessonsMenu?.hoveredId ?? wardrobeMenu?.hoveredId ?? standingMenu?.hoveredId ?? pickerMenu?.hoveredId ?? resultsMenu?.hoveredId ?? cratesMenu?.hoveredId ?? shopMenu?.hoveredId ?? vrMenu?.hoveredId ?? friendsMenu?.hoveredId ?? ownMenu?.hoveredId ?? drillMenu?.hoveredId ?? null,
      });
      hooks.__kcEndRound = () => game?.endSoloRound();
      // An opening shown for `check:headset`: a picture of a draw, and nothing is won by it.
      hooks.__kcShowShop = () => {
        shopMenu?.show();
        return openVrShop();
      };
      hooks.__kcShowCrate = (draw) => {
        cratesMenu?.show();
        return playVrCrate(draw);
      };
    }

    hud = new Hud({
      root: shellRoot,
      platform: device.kind,
      localId: session.playerId,
      nameOf: (id) => game?.nameOf(id),
      streamer,
      onMenu: () => openMenu(),
      onEmote: () => undefined,
      onReady: (ready) => game?.setReady(ready),
      // Give the cursor back for as long as a panel needs it. Without this the shop and the lobby
      // are drawn perfectly and cannot be clicked at all on desktop, because pointer lock sends
      // every mouse event to the canvas.
      onCursorNeeded: (needed) => {
        if (!(input instanceof PCInput)) return;
        if (needed) input.releasePointerLock();
        else if (shell.currentScreen === 'none') input.requestPointerLock();
      },
      onChat: (text, channel) => game?.sendChat(text, channel),
      onBuy: (gadgetId) => {
        game?.buy(gadgetId);
        hud?.setShop(game?.shopStock ?? []);
      },
      // While the composer has the keyboard the game must stop reading it, or typing "hey" hops
      // three times. The input layer is detached rather than filtered, so no key can leak through.
      onChatFocus: (focused) => game?.setInputSuspended(focused),
    });
    if (input instanceof MobileInput) hud.attachTouchControls(input);
    showCrosshair(settings);
    hud.setVisible(false);
    if (device.kind === 'vr') {
      wristHud ??= new VRWristHud(renderer);
      vrToast ??= new VRToast(renderer);
      const sign = vrToast;
      hud.onToast = (text, tone, ms) => {
        if (renderer.renderer.xr.isPresenting) sign.show(text, tone, ms);
      };
      // Shown in a round and hidden out of one, with the DOM HUD's own switch (`setInMatch`).
      wristHud.setVisible(inMatch);
    }

    game.setFoundSecrets(foundSecrets);
    await game.prepare();
    game.start();
    void game.audio.resume();

    /**
     * Crash reporting, started after the game is running and never awaited.
     *
     * An immersive PWA launches straight into the WebXR session and everything fetched before
     * that counts against Meta's startup requirement, so the SDK is a lazy chunk that arrives
     * whenever it arrives. It is inert in a build with no DSN — which is every build until one
     * is configured — and inert for a player who turned it off.
     */
    void startErrorReporting({ platform: device.kind, release: configuredRelease() }, settings.errorReports);

    if (device.kind === 'vr') setupVr();
    if (launchedAsApp(device.kind)) enterVr?.();
    // The way back from `?platform=pc` on a machine that can present VR: the switch is a reload
    // either way, so neither mode carries state the other has to undo.
    if (forced && forced !== 'vr' && detected.hasXr) {
      backToVr = button('Back to VR', () => location.assign(withPlatform(location.href, null)));
      Object.assign(backToVr.style, { position: 'absolute', right: '16px', bottom: '16px' });
      backToVr.style.display = inMatch ? 'none' : '';
      shellRoot.append(backToVr);
    }
    if (session.token) {
      social.start(session.playerId, () => (inMatch && game && !game.isSoloPractice ? game.currentRoomCode || null : null));
    }
    shell.show(store.tutorialSeen() ? 'menu' : 'tutorial');
    store.markTutorialSeen();
    void uncover();
  }

  /**
   * Redraw the VR tuning page from the current values.
   *
   * Only the first nine tunables are offered here. The panel is a fixed-size quad and a row has
   * to stay big enough to hit with a controller ray, so the list is capped; `TUNABLES` is
   * ordered by how much each one changes the feel, and the export lives on the desktop panel
   * because that is where the numbers get pasted into the source anyway.
   */
  function drawTuning(): void {
    if (!tuningMenu || !game) return;
    const store = game.tuning;
    const rows = store.tunables.slice(0, 9).map((tunable) => ({
      id: tunable.field,
      label: tunable.label,
      // A marker beats a colour here: the panel is drawn at a distance on a low-DPI quad.
      value: `${store.isOverridden(tunable.field) ? '\u2022 ' : ''}${store.value(tunable.field)}`,
    }));

    tuningMenu.setContent(
      'Movement tuning',
      game.canTune
        ? `Tap a row to move it by ${tuningStep > 0 ? '+' : '-'}1 step · ${store.modifiedCount} changed`
        : 'Solo practice only — the server owns movement in a match',
      [
        ...rows.map((row) => ({ ...row, disabled: !game?.canTune })),
        { id: 'direction', label: 'Direction', value: tuningStep > 0 ? '+1 step' : '-1 step' },
        { id: 'reset', label: 'Reset all', disabled: store.modifiedCount === 0 },
        { id: 'back', label: 'Back' },
      ],
    );
  }

  /** The headset's main panel, with a line under its title when there is something to say. */
  function drawVrMenu(notice = 'Point and pull the trigger'): void {
    const { rank } = shell.standingView;
    vrMenu?.setContent('Kangaroo Chase', notice, [
      { id: 'play', label: 'Play', value: picker.label(pickView()), sign: 'warn' },
      { id: 'modes', label: 'Mode and map' },
      { id: 'practice', label: 'Practice with bots' },
      ...(session?.token ? [{ id: 'room', label: 'Private room, with friends' }] : []),
      ...(shell.wantsFullGame ? [{ id: 'full', label: 'Full game', value: shell.fullGamePrice ?? '' }] : []),
      ...(rank === 'player' ? [] : [{ id: 'standing', label: rank === 'founder' ? 'Founder' : 'Moderator', sign: 'rule' as const }]),
      { id: 'settings', label: 'Settings', sign: 'rule' },
      { id: 'lessons', label: 'How to play', sign: 'rule' },
      { id: 'exit', label: 'Leave VR', sign: 'stop' },
    ]);
    drawFriends();
    drawOwn();
  }

  function keepChoice(): void {
    store.saveChoice(picker.choice);
    drawVrMenu();
  }

  /** Play, in a headset: the mode and the map its sign says, with whoever is in it. */
  function playChoice(room?: { roomCode: string; roomRules: RoomRules }): void {
    const { modeId, mapId } = picker.choice;
    // Nobody to meet without a server: the same game with bots, not a wait for a connection.
    if (!room && !session?.token) {
      void startPractice(modeId, mapId ?? undefined);
      return;
    }
    void startMatch({ modeId, ...(mapId ? { levelId: mapId } : {}), ...room });
  }

  /** The headset's friends panel, redrawn from the last social view. */
  function drawFriends(): void {
    if (!friendsMenu) return;
    if (!session?.token) {
      friendsMenu.setContent('Friends & party', 'Not connected', [], 1, 'Friends and parties need the game\'s server. Practice with bots works without it.');
      return;
    }
    const rows = vrSocialRows(social.view, session.playerId, 9).filter((row) => row.id !== 'back');
    const count = social.view?.friends.filter((f) => f.presence !== 'offline').length ?? 0;
    friendsMenu.setContent('Friends & party', social.view ? `${count} friend${count === 1 ? '' : 's'} online` : 'Asking the server…', rows, 1, rows.length ? '' : 'Nobody to join just now. In a match, add a friend from the pause menu, under Players & safety.');
  }

  /** The first panel's right-hand neighbour: what the player has and wears. */
  function drawOwn(): void {
    const { account } = shell;
    if (!session?.token || !account) {
      ownMenu?.setContent('Your things', 'Not connected', [], 1, 'The wardrobe and the shop open when the game reaches its server.');
      return;
    }
    ownMenu?.setContent('Your things', `${account.opals} opals, ${account.coins} coins`, [
      { id: 'wardrobe', label: 'Wardrobe', sign: 'visit' },
      { id: 'shop', label: 'Opal shop', sign: 'visit' },
      { id: 'crates', label: 'Crates', sign: 'visit' },
    ]);
  }

  function drawCrates(busy = false): void {
    if (!cratesMenu || !shell.account) return;
    const { title, subtitle, buttons } = vrCratesContent(shell.account, busy ? null : vrDrawn, busy);
    cratesMenu.setContent(busy ? 'Opening…' : title, subtitle, buttons);
  }

  /** Part of what is sold: said on the page, or offered in the room. False where it can be played. */
  function sold(modeId: string, levelId?: string): boolean {
    if (!shell.locked(modeId, levelId)) return false;
    if (renderer.renderer.xr.isPresenting) offerFullGame();
    else if (shell.selling === 'all') shell.setNotice('The game is sold on the Meta Horizon Store and Steam. Start it from there to play.');
    else shell.setNotice('That is part of the full game, sold on the Meta Horizon Store and Steam. A friend who has it can bring you in with a room code.');
    return true;
  }

  function drawFullGame(notice = ''): void {
    const { title, subtitle, body, buttons } = vrFullGameContent(shell.selling, shell.fullGamePrice, notice);
    fullMenu?.setContent(title, subtitle, buttons, 1, body);
  }

  function offerFullGame(): void {
    vrMenu?.hide();
    drawFullGame();
    fullMenu?.show();
    void shell.findFullGame().then(() => fullMenu?.isVisible && (shell.wantsFullGame ? drawFullGame() : fullGameHere('It is yours')));
  }

  /** Bought, or found: back to the menu, where nothing is locked. */
  function fullGameHere(notice: string): void {
    fullMenu?.hide();
    drawVrMenu(notice);
    vrMenu?.show();
  }

  function drawRoom(): void {
    const { title, subtitle, buttons, body } = vrRoom.content(picker.label(pickView()));
    roomMenu?.setContent(title, subtitle, buttons, 1, body);
  }

  function drawSettings(): void {
    const { title, subtitle, buttons, body } = vrSettings.content(settings);
    settingsMenu?.setContent(title, subtitle, buttons, 1, body);
  }

  function drawLessons(): void {
    const { title, subtitle, buttons, body } = vrLessons.content(input.controlHints);
    lessonsMenu?.setContent(title, subtitle, buttons, 1, body);
  }

  /** Longer or shorter arms, by the rows or by pushing a stick; felt at once, because the hands move with it. */
  function drawArms(): void {
    const { armLength } = settings.comfort;
    armsMenu?.setContent('Arm length', 'Push a stick forward for longer arms, back for shorter', [
      { id: '+', label: 'Longer', value: `${Math.round(armLength * 100)}%`, disabled: armLength >= ARM_LENGTH.max },
      { id: '-', label: 'Shorter', disabled: armLength <= ARM_LENGTH.min },
      { id: '1', label: 'My own length', disabled: armLength === 1 },
      { id: 'back', label: 'Back' },
    ]);
  }

  function setArms(length: number): void {
    settings.comfort.armLength = Math.round(Math.min(ARM_LENGTH.max, Math.max(ARM_LENGTH.min, length)) * 1000) / 1000;
    drawArms();
  }

  function drawShop(): void {
    const { account } = shell;
    if (!shopMenu || !account) return;
    const item = shopAt.item ? getStoreItem(shopAt.item) : undefined;
    const said = shell.takeNotice();
    const { title, subtitle, buttons } = item ? vrShopItem(account, item, said) : vrShopContent(account, shopAt.page, shell.opalPrices, shell.dailyWaiting, said, shopAt.from);
    shopMenu.setContent(title, subtitle, buttons);
    shopMenu.setPicture(item && !vrShop ? `shop/${item.id}.webp` : '');
  }

  function shopSelect(id: string): void {
    const [what, rest = ''] = [id.split(':')[0], id.slice(id.indexOf(':') + 1)];
    if (what === 'page') Object.assign(shopAt, { page: rest, from: 0, item: '' });
    else if (what === 'more') shopAt.from = Number(rest);
    else if (what === 'item') shopAt.item = rest;
    else if (what === 'daily') void shell.claimDaily().then(drawShop);
    else if (what === 'buy') void shell.buyWithOpals(rest).then(drawShop);
    else if (what === 'wear') void shell.wearItem(rest).then(drawShop);
    else if (what === 'pay') void shell.buyOpals(rest).then(drawShop);
    else if (what === 'back') {
      if (shopAt.item) shopAt.item = '';
      else if (shopAt.page !== 'home') Object.assign(shopAt, { page: 'home', from: 0 });
      else {
        shopMenu?.hide();
        closeVrShop();
        vrMenu?.show();
      }
    }
    drawShop();
  }

  /** What the shop's kangaroo has on: the item that is open, else the one pointed at, else what the player wears. */
  function dressVrShop(): void {
    if (!vrShop || !shell.account) return;
    if (wardrobeMenu?.isVisible) {
      const { wear, behind } = dressed(wornBy(shell.account.equipped), wardrobe.tried(wardrobeMenu.hoveredId));
      vrShop.wear(wear, behind);
      return;
    }
    const at = shopAt.item || (shopMenu?.hoveredId?.startsWith('item:') ? shopMenu.hoveredId.slice(5) : '');
    const { wear, behind } = triedOn(at ? getStoreItem(at) : undefined, wornBy(shell.account.equipped));
    vrShop.wear(wear, behind);
  }

  function drawWardrobe(): void {
    const view = shell.wardrobe;
    if (!wardrobeMenu || !view) return;
    const { title, subtitle, buttons, columns } = wardrobe.content(view, shell.takeNotice());
    wardrobeMenu.setContent(title, subtitle, buttons, columns);
  }

  function wardrobeSelect(id: string): void {
    const view = shell.wardrobe;
    if (!view) return;
    const choice = wardrobe.choose(id, view);
    if (choice?.kind === 'wear') void shell.wearOne(choice.slot, choice.id).then(drawWardrobe);
    else if (choice?.kind === 'buy') void shell.buyWithCoins(choice.id, choice.name).then(drawWardrobe);
    else if (choice) {
      wardrobeMenu?.hide();
      closeVrShop();
      if (choice.kind === 'identity') openIdentity();
      else if (choice.kind === 'shop') openShopPanel();
      else if (choice.kind === 'crates') openCratesPanel();
      else vrMenu?.show();
      return;
    }
    drawWardrobe();
  }

  function openWardrobe(): void {
    wardrobe.open();
    drawWardrobe();
    wardrobeMenu?.show();
    void openVrShop();
  }

  function openShopPanel(): void {
    Object.assign(shopAt, { page: 'home', from: 0, item: '' });
    drawShop();
    shopMenu?.show();
    void openVrShop();
    void shell.openShop().then(drawShop);
  }

  function openCratesPanel(): void {
    void loadTreasure('lite');
    drawCrates();
    cratesMenu?.show();
  }

  function openIdentity(): void {
    identity.open(shell.account?.name ?? '');
    drawIdentity();
    identityMenu?.show();
  }

  function drawStanding(): void {
    const { title, subtitle, buttons } = shell.standing.content(shell.standingView);
    standingMenu?.setContent(title, shell.takeNotice() || subtitle, buttons);
  }

  function closeVrShop(): void {
    vrShopWanted = false;
    if (!vrShop) return;
    vrShop.dispose();
    vrShop = null;
    vrProbe?.dispose();
    vrProbe = null;
    renderer.room = null;
    for (const panel of [shopMenu, wardrobeMenu]) if (panel) panel.group.rotation.y = 0;
  }

  /** Round the player, in place of the world: the stand a step and a half in front, the list turned aside. */
  async function openVrShop(): Promise<void> {
    vrShopWanted = true;
    const set = await loadShop();
    if (!set || !vrShopWanted || vrShop) return;
    vrShop = new ShopRoom({ set, reduced: settings.reduceMotion, ...bodyOf() });
    vrShop.group.position.set(0, 0, -2);
    renderer.rig.add(vrShop.group);
    for (const panel of [shopMenu, wardrobeMenu]) if (panel) panel.group.rotation.y = -0.8;
    const filter = new THREE.PMREMGenerator(renderer.renderer);
    vrProbe = filter.fromEquirectangular(set.probe);
    filter.dispose();
    renderer.room = { environment: vrProbe.texture };
    drawShop();
  }

  function closeVrCrate(): void {
    vrCrate?.dispose();
    vrCrate = null;
    vrDrawn = null;
    vrProbe?.dispose();
    vrProbe = null;
    renderer.room = null;
    if (cratesMenu) cratesMenu.group.rotation.y = 0;
  }

  async function openVrCrate(): Promise<void> {
    const draw = await shell.takeCrate();
    if (draw) return playVrCrate(draw);
    closeVrCrate();
    drawCrates();
  }

  /** The opening in a headset: on the ground the player is standing on, in the hut if it has come. */
  async function playVrCrate(draw: CrateDraw): Promise<void> {
    const vr = input as VRInput;
    closeVrCrate();
    vrDrawn = draw;
    drawCrates(true);
    const treasure = await loadTreasure('lite');
    vrCrate = new CrateReveal({
      ...crateOptions(draw),
      treasure,
      onBeat: (beat) => {
        game?.audio.crate(beat, draw.rarity, !draw.cosmeticId);
        for (const hand of [0, 1]) vr.pulse(hand, beat === 'burst' ? 0.9 : beat === 'shown' ? 0.35 : 0.5, beat === 'burst' ? 180 : 60);
        if (beat === 'shown') drawCrates();
      },
    });
    // Within reach, straight ahead, with the panel turned aside. In the hut if there is one; else in the world.
    vrCrate.group.position.set(0, 0, -1.65);
    renderer.rig.add(vrCrate.group);
    if (cratesMenu) cratesMenu.group.rotation.y = -0.95;
    if (treasure) {
      const filter = new THREE.PMREMGenerator(renderer.renderer);
      vrProbe = filter.fromEquirectangular(treasure.probe);
      filter.dispose();
      renderer.room = { environment: vrProbe.texture };
    }
  }

  /** What the snap menu can offer: a room full of people has a say, a practice round does not. */
  function snapView(): SnapView {
    const online = inMatch && game !== null && !game.isSoloPractice;
    const invite = social.view?.invites[0];
    return {
      maps: listLevels(),
      games: listModes(),
      online,
      people: online ? (game?.safetyPlayers().length ?? 0) : 0,
      ...(invite ? { invite: { partyId: invite.partyId, from: streamer.enabled ? 'somebody' : invite.fromName } } : {}),
    };
  }

  function peopleView(): PeopleView {
    return { players: game?.safetyPlayers() ?? [], who: (id, name) => streamer.name(id, name) };
  }

  function drawPeople(notice = ''): void {
    const { title, subtitle, buttons, columns } = people.content(peopleView());
    peopleMenu?.setContent(title, notice || subtitle, buttons, columns);
  }

  function drawIdentity(): void {
    const { title, subtitle, buttons, columns } = identity.content(shell.account?.equipped.colour);
    identityMenu?.setContent(title, subtitle, buttons, columns);
  }

  function drawSnapMenu(): void {
    const { title, subtitle, buttons } = snapChoice.content(snapView());
    snapMenu?.setContent(title, subtitle, buttons);
  }

  function setupVr(): void {
    const vrInput = input as VRInput;
    vrMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        if (id === 'play') playChoice();
        else if (id === 'practice') void startPractice(picker.choice.modeId, picker.choice.mapId);
        else if (id === 'modes') {
          vrMenu?.hide();
          picker.open(pickView());
          pickerMenu?.setCards(picker.content(pickView()));
          pickerMenu?.show();
          return;
        }
        else if (id === 'full') return offerFullGame();
        else if (id === 'room') {
          vrMenu?.hide();
          drawRoom();
          roomMenu?.show();
          return;
        }
        else if (id === 'exit') void vrInput.exitVr();
        else if (id === 'settings') {
          vrMenu?.hide();
          vrSettings.open();
          drawSettings();
          settingsMenu?.show();
          return;
        } else if (id === 'lessons') {
          vrMenu?.hide();
          vrLessons.open();
          drawLessons();
          lessonsMenu?.show();
          return;
        } else if (id === 'standing') {
          vrMenu?.hide();
          shell.standing.open();
          drawStanding();
          standingMenu?.show();
          return;
        }
        vrMenu?.hide();
      },
    });
    VRMenu.onPress = (hand) => {
      vrInput.pressed(hand);
      game?.audio.press();
    };

    pickerMenu = new VRMenu({
      renderer,
      wide: true,
      onSelect: (id) => {
        const did = picker.choose(id, pickView());
        if (did === 'chosen') keepChoice();
        if (did === 'chosen' || did === 'page') {
          pickerMenu?.setCards(picker.content(pickView()));
          return;
        }
        pickerMenu?.hide();
        if (did === 'play') playChoice();
        else vrMenu?.show();
      },
    });

    ownMenu = new VRMenu({
      renderer,
      side: 'right',
      onSelect: (id) => {
        vrMenu?.hide();
        if (id === 'wardrobe') openWardrobe();
        else if (id === 'shop') openShopPanel();
        else openCratesPanel();
      },
    });

    friendsMenu = new VRMenu({
      renderer,
      side: 'left',
      onSelect: (id) => {
        const action = parseSocialRow(id);
        if (!action) return;
        const done = (message: string): void => {
          announce(message);
          drawFriends();
        };
        switch (action.kind) {
          case 'back':
            return;
          case 'join':
            vrMenu?.hide();
            void switchRoom(action.roomCode);
            return;
          case 'accept-invite':
            // Accepting is followed by the poll's own follow decision, which takes the player to
            // the leader — the same path as every other member, rather than a second one here.
            void social.act('party/accept', { partyId: action.partyId }).then(done);
            return;
          case 'accept-friend':
            void social.act('friends/accept', { playerId: action.playerId }).then(done);
            return;
          case 'invite':
            void social.act('party/invite', { playerId: action.playerId }).then(done);
            return;
          case 'leave-party':
            void social.act('party/leave', {}).then(done);
            return;
        }
      },
    });

    vrMenu.beside.push(friendsMenu, ownMenu);
    drawVrMenu();

    shopMenu = new VRMenu({ renderer, onSelect: shopSelect });

    cratesMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        if (id === 'open') void openVrCrate();
        else if (id === 'buy') void shell.getCrate().then(() => drawCrates());
        else if (id === 'wear' && vrDrawn) void shell.wearPrize(vrDrawn).then(() => drawCrates());
        else if (id === 'back') {
          closeVrCrate();
          cratesMenu?.hide();
          vrMenu?.show();
        }
      },
    });

    drillMenu = new VRMenu({ renderer, side: 'left', onSelect: endDrill });

    resultsMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        if (id === 'again') {
          resultsMenu?.hide();
          playAgain();
        } else if (id === 'menu') {
          resultsMenu?.hide();
          game?.leaveMatch();
          setInMatch(false);
          openMenu();
          vrMenu?.show();
        }
      },
    });

    // Tuning is a separate panel rather than a sub-list of the main one, so leaving it does not
    // dump you back at the top of the menu after every single adjustment.
    tuningMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        if (id === 'back') {
          tuningMenu?.hide();
          vrMenu?.show();
          return;
        }
        if (id === 'direction') tuningStep = -tuningStep;
        else if (id === 'reset') game?.tuning.reset();
        else game?.tuning.nudge(id as Parameters<NonNullable<typeof game>['tuning']['nudge']>[0], tuningStep);
        game?.applyTuning();
        drawTuning();
      },
    });

    wardrobeMenu = new VRMenu({ renderer, onSelect: wardrobeSelect });

    standingMenu = new VRMenu({
      renderer,
      onSelect: (id) =>
        void shell.stand(id).then((done) => {
          drawStanding();
          if (!done) return;
          standingMenu?.hide();
          if (!inMatch) vrMenu?.show();
        }),
    });

    fullMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        if (id === 'back') return fullGameHere('');
        drawFullGame('Asking the store…');
        const asked = id === 'buy' ? shell.buyFullGame() : shell.findFullGame().then((found) => (found ? 'It is yours' : 'The store does not know of it on this account'));
        void asked.then((said) => (shell.wantsFullGame ? drawFullGame(said) : fullGameHere(said)));
      },
    });

    roomMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        const did = vrRoom.choose(id);
        if (did === 'changed') return drawRoom();
        roomMenu?.hide();
        if (did === 'open') playChoice({ roomCode: NEW_PRIVATE_ROOM, roomRules: { ...vrRoom.rules } });
        else vrMenu?.show();
      },
    });

    settingsMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        if (id === 'recenter') return vrInput.recenter();
        if (id === 'arms' || id === 'tuning') {
          settingsMenu?.hide();
          if (id === 'arms') drawArms();
          else drawTuning();
          (id === 'arms' ? armsMenu : tuningMenu)?.show();
          return;
        }
        const { voiceEnabled } = settings;
        const did = vrSettings.choose(id, settings);
        if (did === 'closed') {
          settingsMenu?.hide();
          vrMenu?.show();
          return;
        }
        if (did === 'erase') {
          void deleteAccount().then((problem) => settingsMenu?.setContent('Not deleted', problem, [{ id: 'back', label: 'Back' }]));
          return;
        }
        if (did === 'changed') {
          settingsChanged(settings);
          if (settings.voiceEnabled !== voiceEnabled) voiceToggled(settings.voiceEnabled);
        }
        drawSettings();
      },
    });

    lessonsMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        if (vrLessons.choose(id, input.controlHints.length)) return drawLessons();
        lessonsMenu?.hide();
        if (id === 'drill') return startDrill();
        vrMenu?.show();
      },
    });

    armsMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        if (id === '+' || id === '-') return setArms(settings.comfort.armLength + (id === '+' ? 0.02 : -0.02));
        if (id === '1') return setArms(1);
        store.saveSettings(settings);
        armsMenu?.hide();
        vrMenu?.show();
      },
    });

    identityMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        const action = identity.choose(id);
        drawIdentity();
        if (action?.kind === 'colour') void shell.wearColour(action.colour).then(drawIdentity);
        else if (action?.kind === 'name') {
          void shell.rename(action.name).then((name) => {
            identity.name = name ?? shell.account?.name ?? '';
            drawIdentity();
          });
        } else if (action) {
          identityMenu?.hide();
          openWardrobe();
        }
      },
    });

    peopleMenu = new VRMenu({
      renderer,
      onSelect: (id) => {
        const action = people.choose(id, peopleView());
        if (action?.kind === 'back') {
          peopleMenu?.hide();
          return;
        }
        if (action) game?.safetyAction(action);
        drawPeople(action?.kind === 'report' ? 'Thank you. A moderator will look at it.' : '');
      },
    });

    snapMenu = new VRMenu({
      renderer,
      scale: 0.27,
      onSelect: (id) => {
        const action = snapChoice.choose(id, snapView());
        if (!action) {
          drawSnapMenu();
          return;
        }
        snapMenu?.hide();
        if (action.kind === 'menu') vrMenu?.show();
        else if (action.kind === 'people') {
          people.open();
          drawPeople();
          peopleMenu?.show();
        } else if (action.kind === 'join') void social.act('party/accept', { partyId: action.partyId }).then(announce);
        else if (action.kind === 'vote') void (sold(action.gameId) || game?.vote(action.gameId));
        else {
          picker.choice = { modeId: action.gameId, mapId: action.mapId };
          keepChoice();
          if (game && !game.isSoloPractice && inMatch) playChoice();
          else void startPractice(action.gameId, action.mapId);
        }
      },
    });
    const panels = [vrMenu, pickerMenu, tuningMenu, friendsMenu, ownMenu, drillMenu, cratesMenu, shopMenu, resultsMenu, snapMenu, peopleMenu, identityMenu, armsMenu, settingsMenu, roomMenu, fullMenu, lessonsMenu, wardrobeMenu, standingMenu];
    vrInput.pointing = () => panels.some((panel) => typeof panel?.hoveredId === 'string');
    vrInput.onSnap = (hand) => {
      game?.audio.snap();
      vrInput.pulse(hand, 0.6, 25);
      if (snapMenu?.isVisible) {
        snapMenu.hide();
        return;
      }
      if (!renderer.renderer.xr.isPresenting || !game || resultsMenu?.isVisible || drillMenu?.isVisible) return;
      for (const panel of panels) panel?.hide();
      snapChoice.open(game.currentLevelId, game.currentModeId);
      drawSnapMenu();
      const eye = renderer.renderer.xr.getCamera().position.clone();
      renderer.rig.updateMatrixWorld();
      renderer.rig.localToWorld(eye);
      snapMenu?.showAt(vrInput.handPosition(hand, new THREE.Vector3()), eye);
    };

    enterVr = () => {
        /**
         * Start the audio here, on the one unambiguous user gesture in the VR path.
         *
         * Everything else that resumes audio is reached from the VR menu, which is a three.js
         * panel driven by the controller's `selectstart`. WebXR does count that as user
         * activation, so it ought to work — but "ought to" is the whole of the evidence, there is
         * no headset here to check it on, and the failure mode is a game with no sound at all in
         * the one place the sound matters most. A DOM click is not a judgement call.
         */
        void game?.audio.resume();
        void vrInput.enterVr().then((ok) => {
          if (ok) {
            vrFailed?.remove();
            shell.hide();
            hud?.setVisible(false);
            // Put on in the middle of a round, the headset shows the round: the menu used to stand
            // in front of the player's face over it.
            if (!inMatch && !store.drillSeen()) startDrill();
            else if (!inMatch) vrMenu?.show();
          } else {
            showVrFailed(vrInput.lastError);
          }
        });
    };
    const enterButton = button('Enter VR', () => enterVr?.(), 'primary');
    // The first screen has a sign of its own for it.
    enterButton.classList.add('kc-enter');
    // In the corner, clear of the menus' own column. Centred at the bottom it sat exactly on the
    // tutorial's "Got it" and took its clicks, so a PCVR player in a desktop browser could not get
    // past the first screen to the button that puts the headset on — found by `check:xrsim`.
    enterButton.style.position = 'absolute';
    enterButton.style.bottom = '16px';
    enterButton.style.right = '16px';
    shellRoot.append(enterButton);

    /**
     * A VR start that failed, said on the screen it failed on.
     *
     * It used to be a console warning and nothing else, on a page booted as VR because the
     * browser said it could present — which a PC with an OpenXR runtime installed says whether or
     * not the headset is on. That page had no keyboard or mouse input, so the player was left on a
     * menu they could not play from. Now they are told why and offered the desktop game.
     */
    let vrFailed: HTMLElement | null = null;
    const showVrFailed = (reason: string | null): void => {
      vrFailed?.remove();
      vrFailed = el(
        'div',
        { class: 'kc-panel kc-panel--natural', id: 'kc-vr-failed', style: { position: 'absolute', bottom: '72px', right: '16px', width: 'min(460px, 92vw)', zIndex: '20' } },
        el('h3', {}, 'VR could not start'),
        el('p', {}, reason ?? 'The browser refused the VR session.'),
        el('p', {}, 'Check that the headset is on and awake, and that its VR runtime (SteamVR, Meta Quest Link or Windows Mixed Reality) is running. Or play on this screen with a keyboard and mouse.'),
        el(
          'div',
          { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
          button('Try again', () => vrFailed?.remove()),
          button('Play on desktop', () => location.assign(withPlatform(location.href, 'pc')), 'primary'),
        ),
      );
      shellRoot.append(vrFailed);
    };

    vrInput.onSessionChange = (active) => {
      if (!active) {
        shell.show('menu');
        vrMenu?.hide();
        cratesMenu?.hide();
        closeVrCrate();
        shopMenu?.hide();
        closeVrShop();
        armsMenu?.hide();
        fullMenu?.hide();
        roomMenu?.hide();
        settingsMenu?.hide();
        pickerMenu?.hide();
        lessonsMenu?.hide();
        wardrobeMenu?.hide();
        standingMenu?.hide();
        if (drillMenu?.isVisible) {
          drillMenu.hide();
          game?.leaveMatch();
          setInMatch(false);
        }
      }
    };
  }

  /**
   * Whether a round is running, so the menu can be a pause menu rather than a title screen.
   *
   * Owned here rather than read off `GameClient`, because "in a match" is about what the player
   * is doing, not about the socket: solo practice has no socket, and an online match that is
   * mid-reconnect is still one they want to go back to.
   */
  let inMatch = false;
  let backToVr: HTMLButtonElement | null = null;
  function setInMatch(value: boolean): void {
    inMatch = value;
    // The wrist is the headset's HUD. It was shown once at boot and hidden by the first results,
    // and nothing showed it again: every round after the first was played with no HUD at all.
    wristHud?.setVisible(value);
    if (value) resultsMenu?.hide();
    if (backToVr) backToVr.style.display = value ? 'none' : '';
    shell.setInMatch(value);
  }

  /** The room code being tried, to go back in its box if there is no such room. Empty for any other way in. */
  let triedCode = '';

  async function startMatch(
    options: { modeId?: string; roomCode?: string; levelId?: string; modeConfig?: unknown; roomRules?: RoomRules },
  ): Promise<void> {
    if (!game) return;
    // Into somebody's room, with their code, is free whatever they play, unless nothing is.
    if ((shell.selling === 'all' || !options.roomCode || options.roomCode === NEW_PRIVATE_ROOM) && sold((options.modeConfig as { base?: string } | undefined)?.base ?? options.modeId ?? 'kangaroo-chase', options.levelId)) return;
    triedCode = options.roomCode && options.roomCode !== NEW_PRIVATE_ROOM ? options.roomCode : '';
    shell.hide();
    hud?.setVisible(true);
    setInMatch(true);
    resumeInput();
    // Up until the world of that room can be drawn (`onWorldReady`): it is another map as often as not,
    // and building it holds the page up from the moment the server answers.
    const covered = cover('Joining a room…');
    await game.audio.resume();
    if (settings.voiceEnabled) void game.enableVoice();
    await covered;
    game.connect(serverUrl, options);
  }

  /**
   * "Play again" on the results screen.
   *
   * It used to call `closeMenu()`, which only hid the shell — so after a solo round it dropped
   * the player back into the *finished* simulation, clock at zero, nothing happening. That was
   * invisible while the results screen only ever appeared after a server match; it stopped being
   * invisible when solo rounds started reporting results too.
   *
   * Online the server owns what comes next, so closing the menu is still the right move there.
   */
  function playAgain(): void {
    if (game?.isSoloPractice) void startPractice(game.currentModeId);
    else {
      setInMatch(true);
      closeMenu();
    }
  }

  async function startPractice(modeId: string, levelId?: string): Promise<void> {
    if (!game || sold(modeId, levelId)) return;
    shell.hide();
    hud?.setVisible(true);
    setInMatch(true);
    resumeInput();
    void game.audio.resume();
    const building = game.mustBuild(levelId);
    if (building) await cover('Building the world…');
    game.startSoloPractice(modeId, undefined, levelId);
    if (building) {
      await game.prepare();
      void uncover();
    }
    // Tag the round, so an issue says where it happened rather than only that it did. After the
    // call, because that is what settles which level is loaded.
    void setRoundContext(game.currentLevelId, modeId, renderer.tier);
  }

  /** The half minute of moves a new player starts with (`game/drill.ts`), or one who asked for it again. */
  function startDrill(): void {
    if (!game) return void vrMenu?.show();
    store.markDrillSeen();
    vrMenu?.hide();
    setInMatch(true);
    void game.audio.resume();
    game.startDrill((drill) => {
      if (drill.over) return endDrill();
      const { title, subtitle, buttons, body } = drill.content();
      drillMenu?.setContent(title, subtitle, buttons, 1, body);
      drillMenu?.show();
    });
  }

  function endDrill(): void {
    drillMenu?.hide();
    game?.leaveMatch();
    setInMatch(false);
    vrMenu?.show();
  }

  function resumeInput(): void {
    if (input instanceof PCInput) input.requestPointerLock();
  }

  /**
   * Opening the menu must release the pointer lock, or every menu click is swallowed by the
   * locked canvas and the player is stuck in the game with a menu they cannot press.
   */
  function openMenu(): void {
    if (input instanceof PCInput) input.releasePointerLock();
    shell.show('menu');
    hud?.setVisible(false);
  }

  function closeMenu(): void {
    shell.hide();
    hud?.setVisible(true);
    resumeInput();
  }

  // VR needs its tracking updated inside the XR frame loop; hook it to the renderer's loop.
  if (device.kind === 'vr') {
    const vrInput = input as VRInput;
    let lastTime = performance.now();
    const originalLoop = renderer.setAnimationLoop.bind(renderer);
    renderer.setAnimationLoop = (loop) => {
      originalLoop((time, frame) => {
        const passed = (time - lastTime) / 1000;
        const dt = Math.min(0.1, passed);
        lastTime = time;
        vrInput.updateTracking(dt, settings);
        // Every panel, or the one left out has no hover and its trigger selects nothing: the
        // friends panel was left out, and no row on it could be chosen.
        for (const menu of [vrMenu, pickerMenu, tuningMenu, friendsMenu, ownMenu, drillMenu, cratesMenu, shopMenu, resultsMenu, snapMenu, peopleMenu, identityMenu, armsMenu, settingsMenu, roomMenu, fullMenu, lessonsMenu, wardrobeMenu, standingMenu]) menu?.update();
        const push = armsMenu?.isVisible ? vrInput.stickPush() : 0;
        if (push !== 0) setArms(settings.comfort.armLength + push * dt * 0.12);
        vrToast?.update(dt);
        const report = people.late(passed, !peopleMenu?.isVisible);
        if (report) {
          game?.safetyAction(report);
          if (peopleMenu?.isVisible) drawPeople('Thank you. A moderator will look at it.');
        }
        vrCrate?.update(dt);
        if (vrShop) {
          dressVrShop();
          vrShop.update(dt);
        }
        loop?.(time, frame);
      });
    };
  }

  /**
   * The PC launcher's Help → Credits & licences (`packaging/steam/main.cjs`), which dispatches this
   * into the page. Nothing listened, so the menu item did nothing — and the credits are where a
   * CC-BY author is named. `launcher-events.test.ts` holds every event the launcher sends to a
   * listener here.
   */
  window.addEventListener('kc:credits', () => {
    if (input instanceof PCInput) input.releasePointerLock();
    hud?.setVisible(false);
    shell.show('credits');
  });

  document.addEventListener('keydown', (event) => {
    // O opens and closes photo mode, and Escape closes it. While it is open no other key of the
    // match's means anything: the player list and the composer would open over a hidden HUD.
    if (game?.photoOpen) {
      if (event.code === 'Tab') event.preventDefault();
      if (event.code === 'KeyO' || event.code === 'Escape') game.setPhotoMode(false);
      return;
    }
    if (event.code === 'KeyO' && inMatch && shell.currentScreen === 'none' && !hud?.chatFocused) {
      game?.setPhotoMode(true);
      return;
    }
    // Enter opens the chat composer, and T does the same — Enter is the reflex, T is the habit
    // from every other game. Both are ignored while a menu is up, where Enter means "confirm".
    if ((event.code === 'Enter' || event.code === 'KeyT') && shell.currentScreen === 'none' && hud) {
      event.preventDefault();
      hud.toggleChat();
      return;
    }
    /**
     * Tab opens the player list, the way it does in every other multiplayer game.
     *
     * Desktop needs a key rather than the button: pointer lock swallows mouse events for the whole
     * match, so the Players button in the HUD cannot be clicked *to release the lock* — the panel
     * that frees the cursor is behind a control that needs the cursor. The panel itself is
     * clickable once open, because opening it gives the cursor back.
     *
     * `preventDefault` because Tab is focus navigation, and moving focus to a hidden control
     * behind the canvas is its own small trap.
     */
    // Not while the composer has the keyboard: there, Tab is a text field's own key and hijacking
    // it is the same class of bug as typing "wasd" hopping the player three times.
    if (event.code === 'Tab' && shell.currentScreen === 'none' && hud && !hud.chatFocused) {
      event.preventDefault();
      hud.toggleLobby();
      return;
    }
    // P switches a flat screen between first and third person, and remembers it.
    if (event.code === 'KeyP' && shell.currentScreen === 'none' && hud && !hud.chatFocused && device.kind !== 'vr') {
      settings.controls.view = settings.controls.view === 'first' ? 'third' : 'first';
      store.saveSettings(settings);
      game?.applySettings(settings);
      showCrosshair(settings);
      hud.showToast(settings.controls.view === 'first' ? 'First-person camera' : 'Third-person camera', 1400);
      return;
    }
    if (event.code !== 'Escape') return;
    // Escape closes the composer before it opens the menu: the nearer thing first, which is what
    // a player pressing it while typing means.
    if (hud?.chatFocused) {
      hud.toggleChat();
      return;
    }
    if (shell.currentScreen === 'none') openMenu();
    // Escape only *closes* the menu when there is a round behind it. Off a match it used to hide
    // every screen and show the in-match HUD over a world nobody was playing in — a dead end with
    // no menu, no round and no way back except reloading.
    else if (inMatch) closeMenu();
  });

  // The whole game from a controller: Start/Options pauses (as Escape), the D-pad or stick moves
  // between controls, A/Cross chooses, B/Circle goes back. Not in a headset, whose menus are 3D
  // panels with their own ray.
  if (device.kind !== 'vr') {
    const padNav = new PadMenuNavigator({
      root: () => (shell.currentScreen === 'none' ? null : shell.element),
      onMenu: () => {
        if (game?.photoOpen) game.setPhotoMode(false);
        else if (hud?.chatFocused) hud.toggleChat();
        else if (shell.currentScreen === 'none') {
          if (inMatch) openMenu();
        } else if (inMatch) closeMenu();
      },
      onBack: () => {
        if (inMatch) closeMenu();
        else if (shell.currentScreen !== 'menu' && shell.currentScreen !== 'name') shell.show('menu');
      },
    });
    padNav.start();
    // `check:pad` asks which controls the D-pad cannot reach; webdriver only, reads only.
    if (navigator.webdriver) (window as unknown as { __kcPadNav?: PadMenuNavigator }).__kcPadNav = padNav;
  }

  const savedName = store.loadName();
  if (session && savedName) await bootGame(savedName);
  // A name but no session *for this server*: sessions are kept per server (`sessionKeyFor`), so a
  // PC player who once fell back to the bundled server has a name and no session there — or, back
  // online, none on the hosted one. They chose their name once; they are not asked again.
  else if (savedName) await createSession(savedName);
  // Started from its icon on a headset there is no page to type a name on.
  else if (launchedAsApp(device.kind)) await createSession(starterName());
  else {
    shell.show('name');
    splash.hide();
  }
}

/**
 * Register the service worker for offline start.
 *
 * Deliberately fired after `main()` has resolved and never awaited: a WebXR PWA launches
 * straight into immersive mode, so anything on the critical path counts against Meta's
 * startup-time requirement. Registration failing is not fatal — it only costs offline start.
 */
function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  // file:// (the Steam shell's fallback) cannot host a worker, and dev servers do not need one.
  if (!location.protocol.startsWith('http')) return;
  // Resolved against the build's own base for the same reason model paths are: `/sw.js` asks the
  // *host* root, so a build served from a sub-path registers a worker that is not there. The
  // failure is caught below and costs only offline start, but it still logs a console error on
  // every load, which is a permanent red herring in any deployment that is not at a root.
  navigator.serviceWorker.register(resolveAssetUrl('/sw.js')).catch((error: unknown) => {
    console.warn('[pwa] service worker registration failed:', error);
  });
}

main().then(registerServiceWorker).catch((error: unknown) => {
  console.error(error);
  // The console line stays — it is the useful one when the failure happens at a desk. What the
  // player is told is the overlay, because "check the console for details" is advice for somebody
  // who has a console, and the player this game is built for is wearing a headset.
  showCrashOverlay(crashNotice(error));
});
