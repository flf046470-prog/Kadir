import { BOT_LEVELS, isBotLevel } from '../ai/bot.js';
import type { BotLevel } from '../ai/bot.js';
import { DEFAULT_MOVEMENT } from '../player/config.js';
import type { MovementConfig } from '../player/config.js';

/**
 * What friends change about a room of their own: who makes up the numbers, how hard everybody falls and how fast
 * they go. For any mode, beside a mode's own house rules (`ModeConfig`), and the same for everybody in the room.
 */
export interface RoomRules {
  bots: 'off' | BotLevel;
  gravity: keyof typeof GRAVITIES;
  speed: keyof typeof SPEEDS;
}

/** What gravity is multiplied by. */
export const GRAVITIES = { normal: 1, low: 0.6, moon: 0.35 } as const;
/** What running, and an arm's throw, are multiplied by. */
export const SPEEDS = { normal: 1, fast: 1.25, faster: 1.5 } as const;

export const PLAIN_RULES: Readonly<RoomRules> = { bots: 'off', gravity: 'normal', speed: 'normal' };
export const ROOM_BOTS: readonly RoomRules['bots'][] = ['off', ...BOT_LEVELS];

/** Whatever a client sent, as rules a room can run on. Anything it does not know is as it always was. */
export function sanitiseRoomRules(raw: unknown): RoomRules {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const one = <T extends object>(table: T, value: unknown): keyof T | 'normal' =>
    typeof value === 'string' && Object.hasOwn(table, value) ? (value as keyof T) : 'normal';
  return {
    bots: isBotLevel(input.bots) ? input.bots : 'off',
    gravity: one(GRAVITIES, input.gravity),
    speed: one(SPEEDS, input.speed),
  };
}

/** Whether bodies move as they do everywhere else. Where they do not, nothing is earned and no record is set. */
export const movesAsUsual = (rules: RoomRules): boolean => rules.gravity === 'normal' && rules.speed === 'normal';

/** How a body moves in a room with these rules. */
export function movementFor(rules: RoomRules): MovementConfig {
  if (movesAsUsual(rules)) return DEFAULT_MOVEMENT;
  const fall = GRAVITIES[rules.gravity];
  const go = SPEEDS[rules.speed];
  const base = DEFAULT_MOVEMENT;
  return {
    ...base,
    gravity: base.gravity * fall,
    armGravity: base.armGravity * fall,
    maxSpeed: base.maxSpeed * go,
    acceleration: base.acceleration * go,
    armThrow: base.armThrow * go,
    maxThrow: base.maxThrow * go,
  };
}

/** Said to everybody who comes in, or null in a room that is like any other. */
export function describeRoomRules(rules: RoomRules): string | null {
  if (movesAsUsual(rules)) return null;
  const parts = [
    ...(rules.gravity === 'normal' ? [] : [rules.gravity === 'moon' ? 'moon gravity' : 'low gravity']),
    ...(rules.speed === 'normal' ? [] : [rules.speed === 'faster' ? 'very fast' : 'fast']),
  ];
  return `This room has its own rules: ${parts.join(', ')}. Nothing is earned and no record counts here.`;
}
