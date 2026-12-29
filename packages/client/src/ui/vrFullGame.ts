import { FREE_MAP, FREE_MODES, listLevels, listModes } from '@kc/core';
import type { Selling } from '@kc/core';
import type { VrButton } from './VRPanels.js';

/** The one thing there is to buy, in a headset: what it opens, what it costs, and no hurry about it. */
export function vrFullGameContent(selling: Selling, price: string | null, notice = ''): { title: string; subtitle: string; body: string; buttons: VrButton[] } {
  const modes = listModes().filter((m) => !FREE_MODES.includes(m.id)).length;
  const maps = listLevels().filter((l) => l.id !== FREE_MAP);
  return {
    title: 'Full game',
    subtitle: notice || 'Paid once, yours for good',
    body: selling === 'all' ? `${listModes().length} games on ${listLevels().length} maps, alone with bots or with friends. One price, and nobody plays stronger for paying more.` : `${modes} more games, and ${maps.map((l) => l.name).join(' and ')}. Nobody plays stronger for it, and friends without it can join your room.`,
    buttons: [
      { id: 'buy', label: price ? 'Buy the full game' : 'Sold in the store version of the game', value: price ?? '', sign: 'warn', disabled: !price },
      { id: 'restore', label: 'I have bought it already', sign: 'rule' },
      { id: 'back', label: 'Back' },
    ],
  };
}
