import { crateOddsLabel, getCosmetic } from '@kc/core';
import type { CrateDraw } from '@kc/core';

/** What a draw is called, and the line under it. */
export function drawWords(draw: CrateDraw): { title: string; line: string } {
  const item = draw.cosmeticId ? getCosmetic(draw.cosmeticId) : undefined;
  return {
    title: item?.name ?? `${draw.coins} coins`,
    line: `${draw.rarity} · ${crateOddsLabel(draw.rarity)}${!item && draw.rarity !== 'common' ? ' · you have every one of these' : ''}`,
  };
}
