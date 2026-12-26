/**
 * What the sky is doing: a time of day or a weather, the same for everybody in a round.
 *
 * Presentation only. Nothing in the simulation reads it: rain makes no ground slippery and night
 * hides nobody from the server. It is here because the server says which one it is, so that two
 * players are never in the same round under different skies.
 */
export const SKY_MOMENTS = ['day', 'sunset', 'night', 'rain', 'snow'] as const;
export type SkyMoment = (typeof SKY_MOMENTS)[number];

/** The round of skies each map goes through. Day comes up most: it is what the maps are drawn for. */
const CYCLES: Readonly<Record<string, readonly SkyMoment[]>> = {
  'jungle-world': ['day', 'rain', 'day', 'sunset', 'night'],
  'glacier-world': ['day', 'snow', 'day', 'sunset', 'night'],
  'outback-station': ['day', 'sunset', 'night'],
};

/** Modes that happen at one time only. */
const MODE_SKIES: Readonly<Record<string, SkyMoment>> = { bunyip: 'night', 'night-haul': 'night' };

/** The sky over the `round`th round on a map. */
export function skyAt(levelId: string, round: number, modeId = ''): SkyMoment {
  const fixed = MODE_SKIES[modeId];
  if (fixed) return fixed;
  const cycle = CYCLES[levelId] ?? ['day'];
  return cycle[((Math.floor(round) % cycle.length) + cycle.length) % cycle.length] as SkyMoment;
}

/** A sky as it came off the wire: anything unknown, or nothing from an older server, is day. */
export function asSkyMoment(value: unknown): SkyMoment {
  return (SKY_MOMENTS as readonly unknown[]).includes(value) ? (value as SkyMoment) : 'day';
}

/** Out of how many rounds under a clear day one has a shower go over, on each map. */
const SHOWERS: Readonly<Record<string, number>> = { 'jungle-world': 3, 'glacier-world': 3, 'outback-station': 3 };
/** Seconds a shower takes to come over, stays, and goes. */
export const SHOWER_COMES = 14;
export const SHOWER_STAYS = 45;
export const SHOWER_GOES = 22;

/** The second of the `round`th round at which a shower starts to come over, or null if none does. Only by day. */
export function showerStart(levelId: string, round: number, modeId = ''): number | null {
  const every = SHOWERS[levelId];
  if (!every || skyAt(levelId, round, modeId) !== 'day') return null;
  let h = Math.imul(Math.floor(round) + 1, 0x9e3779b1) ^ (levelId.length * 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = (h ^ (h >>> 13)) >>> 0;
  if (h % every !== 0) return null;
  return 20 + ((h >>> 8) % 45);
}

/** How much of a shower that starts at `start` is overhead `seconds` into the round, 0..1. */
export function showerAt(start: number | null | undefined, seconds: number): number {
  if (typeof start !== 'number' || !Number.isFinite(start)) return 0;
  const t = seconds - start;
  const smooth = (v: number): number => {
    const c = Math.min(1, Math.max(0, v));
    return c * c * (3 - 2 * c);
  };
  return Math.min(smooth(t / SHOWER_COMES), 1 - smooth((t - SHOWER_COMES - SHOWER_STAYS) / SHOWER_GOES));
}
