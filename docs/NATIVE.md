# The Quest app without a browser

Meta lets a web app charge only for things inside it ([monetization](https://developers.meta.com/vr/documentation/web/ps-monetization-overview)),
so a game with a price of its own has to be a native app. This is one: the same client, the same rules and the same art, with no
browser under it. Nobody can install it from the store without buying it, once a price is set on it in the dashboard.

| What a browser did | What does it here |
| --- | --- |
| Run the script | Node 18 inside the app (`nodejs-mobile`) |
| WebGL 2 | `addon/gl.cc`: OpenGL ES 3.2, called directly. `host/gl.mjs` gives it WebGL's shape |
| WebXR | `addon/xr.cc`: OpenXR. `host/webxr.mjs` gives it WebXR's shape: controllers, bare hands, vibration, refresh rate, foveation |
| Web Audio | `addon/audio.cc`: a mixer on miniaudio, with sound from its own direction |
| Canvas and pictures | Skia (`@napi-rs/canvas`), `host/pictures.mjs` |
| The page, storage, `fetch` | `host/page.mjs`: linkedom, `kept.json` in the app's own folder, files from inside the APK |

`packages/client/src/main.ts` is the entry of both. `isNative()` (`platform/vr/launch.ts`) is the one thing it asks.

## Building it

```bash
npm run build
export ANDROID_HOME=… ANDROID_NDK=… KC_NATIVE_LIBS=…     # what goes in the last: the head of scripts/build-quest-native.mjs
export KC_KEYSTORE=… KC_KEY_ALIAS=… KC_KEYSTORE_PASSWORD=…  # leave out for an unsigned one
npm run build:quest-native -- --version-name 1.0.0 --version-code 26122901 --online https://the-game-server
```

`com.fiorematch.kanguru` is already in the store: an update has to be signed with the key the last one was, and its version code
has to be higher (the last was 26122712). Without `--online` the app plays with bots only.

## Checking it

`npm run check:native` plays the same script in a simulated headset (Monado) on Linux, alone and on a server: into VR by itself, the
two eyes, pointing and pinching, a round, palms on the ground, sound, saving. `KC_NODE` picks the Node; the app has 18, so check with 18.

Not covered by it: the APK itself, a headset's own driver and OpenXR runtime, the controller bindings, and speed there.

`npm run check:quest-native` plays the package `build:quest-native` made: its own ARM libraries, Node and script, unpacked, on
Android 12L's own linker and C library under qemu, started through `ANativeActivity_onCreate` as the system starts it. The graphics
chip and the OpenXR runtime are made up (`packages/native/arm`): the first draws nothing and holds every compressed picture to its
size, the second has Quest's extensions and complains of calls out of order. It wants `KC_ANDROID_ROOT`, and takes minutes.
Still only a headset can say: its real runtime and driver, the controllers, the speed, the sound through its speakers.

## What a frame costs

On the machine this was written on, with drawing left out: 5.7 ms a frame in the middle, 1,800 GL calls. A headset's processor is
slower, and nobody has measured it there. `WEBGL_multi_draw` is looped in the addon because a draw costs far less there than from
the script: 574 draws a frame from the script became 77.

## What it does not have

- **It has never run on a headset.** That comes before anything else.
- **Voice chat.** There is no microphone behind it, and the app does not ask for one.
- **Opals for money.** That is the browser's goods service. The shop shows none for sale; what is earned by playing works.
- **An entitlement check.** Meta [recommends one](https://developers.meta.com/vr/documentation/native/ps-entitlement-check) against
  copies and does not require it. It needs Meta's Platform SDK in the app.
- **Starting over in place.** Where the page would reload (after an account is deleted), the app closes.

## Licences

Node.js and nodejs-mobile, MIT (with the notices in Node's own `LICENSE`); the OpenXR loader, Apache-2.0; miniaudio, public domain or MIT-0;
`@napi-rs/canvas`, MIT, with Skia, BSD-3-Clause; linkedom, ISC; three.js, MIT.
