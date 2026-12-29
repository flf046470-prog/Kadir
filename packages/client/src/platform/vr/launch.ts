/**
 * The game started from its own icon on a headset, as the Horizon Store installs it.
 *
 * There the page is never on show: an app sold as immersive goes straight into VR, so anything that waits
 * for a press on the page waits for ever. The store's own goods service is on `window` only inside such an
 * app, and is how Meta's guide says to tell (developers.meta.com, "Getting Started with WebXR PWAs").
 *
 * The native app (`packages/native`) has no page at all, and says so itself.
 */
export function launchedAsApp(kind: string, page: object = globalThis): boolean {
  return kind === 'vr' && (isNative(page) || typeof (page as { getDigitalGoodsService?: unknown }).getDigitalGoodsService === 'function');
}

/** Running in the native app, without a browser (`packages/native/host/main.mjs`). */
export function isNative(page: object = globalThis): boolean {
  return typeof (page as { kcNative?: unknown }).kcNative === 'object';
}

/** A name for somebody who has had nowhere to type one. "Name and colour" in the headset's menu changes it. */
export function starterName(random: () => number = Math.random): string {
  return `Roo${1000 + Math.floor(random() * 9000)}`;
}
