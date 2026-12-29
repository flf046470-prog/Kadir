/**
 * The wind over a map: one, for everything it moves — leaves, grass, the clouds and their shadows, dust,
 * rain, and what is heard. It comes in gusts with lulls between them, and more of it with a shower.
 */

/** Gusts, 0 (a lull) to 1 (the strongest there is), at a time in seconds. */
export function gustAt(time: number): number {
  // Three waves that never line up: a slow swell that decides whether there is wind at all, and gusts on it.
  const swell = 0.5 + 0.5 * Math.sin(time * 0.071 + 1.3);
  const gust = 0.5 + 0.5 * Math.sin(time * 0.31 + 2.1 * Math.sin(time * 0.113));
  const flurry = 0.5 + 0.5 * Math.sin(time * 1.07 + 1.7 * Math.sin(time * 0.29));
  return Math.min(1, swell * (0.25 + 0.6 * gust * gust + 0.15 * flurry) + 0.08);
}

/** Which way it blows: towards the east and a little south, on every map. */
export const WIND_WAY = { x: 0.88, z: 0.475 } as const;

/** How far leaves and grass lean, against what they did when the wind was always the same. */
const CALM = 0.45;
const GALE = 2.1;
/** How fast what is loose in the air goes, metres a second, in a lull and in the strongest gust. */
const DRIFT = 0.5;
const RUSH = 7;

/** Shared by every material that the wind moves: each reads `.value` as it is drawn. */
export const WIND = {
  /** What a leaf's lean is multiplied by. */
  gale: { value: 1 },
  /** How far the air has gone since the game was opened, in metres, kept small enough for a float to count. */
  gone: { value: 0 },
  /** 0..1, for what is only seen in a gust. */
  gust: { value: 0 },
};
const GONE_WRAP = 2600;

let last = 0;

/** Once a frame. `shower` is how much of a shower is overhead, 0..1. */
export function blow(time: number, shower = 0): void {
  const dt = Math.min(0.1, Math.max(0, time - last));
  last = time;
  const gust = Math.min(1, gustAt(time) + shower * 0.35);
  WIND.gust.value = gust;
  WIND.gale.value = CALM + (GALE - CALM) * gust;
  WIND.gone.value = (WIND.gone.value + (DRIFT + (RUSH - DRIFT) * gust) * dt) % GONE_WRAP;
}
