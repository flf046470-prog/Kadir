/**
 * What the game is sold as, where it is sold (`KC_SELL_FULL_GAME` on the server).
 *
 * Meta takes no price for a game made for the web, only a purchase inside it, so there the game is free to
 * install and this one thing opens the rest of it for good. Steam sells the game itself, and whoever has it
 * there has this. It is games and maps: never an edge in one, and a friend without it can still be brought
 * into any of them by whoever has it.
 */
export const FULL_GAME = 'full_game';

/** Played by everybody. */
export const FREE_MODES: readonly string[] = ['kangaroo-chase', 'freeze-tag', 'boxing', 'training'];
export const FREE_MAP = 'jungle-world';

/** How it is sold: not at all, some of it played for nothing first, or none of it (`KC_SELL_FULL_GAME`). */
export type Selling = 'no' | 'part' | 'all';

/** Whether starting this is part of what is sold. No map asked for is whichever is going, and that is free. */
export const needsFullGame = (selling: Selling, modeId: string, levelId = ''): boolean =>
  selling === 'all' || (selling === 'part' && (!FREE_MODES.includes(modeId) || (levelId !== '' && levelId !== FREE_MAP)));
