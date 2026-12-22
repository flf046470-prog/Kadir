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
