/**
 * What Meta asks of a package and its own tool does not write.
 *
 * Read from "Application Manifests for Release Builds" and "Package a PWA" (developers.meta.com, December
 * 2026) and held against `@meta-quest/bubblewrap-cli` 1.24.1, which generates the Android project these
 * two texts belong to. Each edit refuses a text it does not recognise: a later version of the tool may
 * already do it, or do it differently, and a silent no-op would be found by the store's review.
 */
export const META_CLI = '@meta-quest/bubblewrap-cli@1.24.1';
export const TARGET_SDK = 34;
export const DEVICES = 'quest2|questpro|quest3|quest3s|vrglasses';

function swap(text, from, to, what) {
  if (!from.test(text)) throw new Error(`the generated project has no ${what} where it was expected; read scripts/lib/quest.mjs against this version of the tool`);
  return text.replace(from, to);
}

/** `app/build.gradle`: the one target a new immersive app may have, and the one processor a headset has. */
export function questGradle(text) {
  let out = swap(text, /compileSdkVersion \d+/, 'compileSdkVersion 36', 'compileSdkVersion');
  out = swap(out, /targetSdkVersion \d+/, `targetSdkVersion ${TARGET_SDK}`, 'targetSdkVersion');
  // The purchase library comes for four processors, and Meta takes a package for arm64 and nothing else.
  return swap(out, /defaultConfig \{/, "defaultConfig {\n        ndk { abiFilters 'arm64-v8a' }", 'defaultConfig');
}

/** The top `build.gradle`: jcenter is gone, and the build stops on it. */
export function questRepositories(text) {
  return text.replaceAll('jcenter()', 'mavenCentral()');
}

/** `AndroidManifest.xml`: a headset is needed, which ones, and where it may be installed. */
export function questManifest(text) {
  // The service that reaches the store is switched on together with notifications, and the game sends none.
  const asked = text.replace(/\s*<uses-permission android:name="android\.permission\.POST_NOTIFICATIONS"\s*\/>/, '');
  let out = swap(asked, /(android:name="android\.hardware\.vr\.headtracking"\s+android:required=)"false"/, '$1"true"', 'head tracking feature');
  out = swap(out, /<manifest /, '<manifest android:installLocation="auto" ', 'manifest element');
  out = swap(out, /(<activity android:name="LauncherActivity")/, '$1\n            android:excludeFromRecents="true"', 'launcher activity');
  return swap(out, /(<application\b[^>]*>)/, `$1\n        <meta-data android:name="com.oculus.supportedDevices" android:value="${DEVICES}" />`, 'application element');
}
