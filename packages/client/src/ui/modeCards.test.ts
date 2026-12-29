import { readFileSync } from 'node:fs';
import { listLevels, listModes } from '@kc/core';
import { describe, expect, it } from 'vitest';

import { CARD_SHEET } from './VRPanels.js';
import { CARDS_A_PAGE, ModePicker } from './modeCards.js';

const view = { modes: listModes(), maps: listLevels() };

function allCards(picker: ModePicker) {
  const cards = [];
  for (let page = 0; page < 9; page++) {
    const { cards: shown, foot } = picker.content(view);
    expect(shown.length).toBeLessThanOrEqual(CARDS_A_PAGE);
    cards.push(...shown);
    if (foot.find((b) => b.id === 'next')?.disabled) break;
    picker.choose('next', view);
  }
  return cards;
}

describe('the cards a game is chosen from', () => {
  it('show every mode once, each with its own picture, how many can play and one sentence', () => {
    const cards = allCards(new ModePicker());
    expect(cards.map((c) => c.id)).toEqual(view.modes.map((m) => `mode:${m.id}`));
    expect(new Set(cards.map((c) => c.card?.tile)).size).toBe(cards.length);
    const filmed = JSON.parse(readFileSync(new URL('../../../../assets/trailer/cards.json', import.meta.url), 'utf8')) as { id: string; mode: string }[];
    for (const card of cards) {
      const mode = view.modes.find((m) => `mode:${m.id}` === card.id)!;
      // The sheet is laid out in the order its pictures were filmed in.
      expect(filmed[card.card!.tile]).toMatchObject({ id: mode.id, mode: mode.name });
      expect(card.card!.tile).toBeLessThan(CARD_SHEET.across * CARD_SHEET.down);
      expect(card.value).toBe(`${mode.minPlayers}\u2013${mode.maxPlayers}`);
      // Two lines of a card: 23 letters is what the narrower half of them take, measured in a headset's picture.
      const lines = card.card!.line.split(' ').reduce<string[]>((all, word) => {
        const last = all.at(-1);
        return last !== undefined && last.length + word.length < 23 ? [...all.slice(0, -1), `${last} ${word}`] : [...all, word];
      }, []);
      expect(lines.length, `${card.id}: ${lines.join(' / ')}`).toBe(2);
    }
  });

  it('take a mode and a map, and Play says both', () => {
    const picker = new ModePicker();
    expect(picker.label(view)).toBe('Kangaroo Chase \u2013 Any map');
    expect(picker.choose('mode:bunyip', view)).toBe('chosen');
    expect(picker.choose('map:outback-station', view)).toBe('chosen');
    expect(picker.label(view)).toBe('Bunyip \u2013 Outback Station');
    const { maps } = picker.content(view);
    expect(maps.filter((m) => m.sign === 'warn').map((m) => m.id)).toEqual(['map:outback-station']);
    picker.choose('map:', view);
    expect(picker.label(view)).toBe('Bunyip \u2013 Any map');
  });

  it('take up the last choice, but not one this build does not have', () => {
    const picker = new ModePicker();
    picker.restore({ modeId: 'night-haul', mapId: 'glacier-world' }, view);
    expect(picker.choice).toEqual({ modeId: 'night-haul', mapId: 'glacier-world' });
    picker.open(view);
    // Opened on the page it is on.
    expect(picker.content(view).cards.filter((c) => c.sign === 'warn').map((c) => c.id)).toEqual(['mode:night-haul']);
    picker.restore({ modeId: 'gone', mapId: 'patagonia' }, view);
    expect(picker.choice).toEqual({ modeId: 'kangaroo-chase', mapId: '' });
    picker.restore(null, view);
    expect(picker.choice).toEqual({ modeId: 'kangaroo-chase', mapId: '' });
  });

  it('turn no further than their first and last page', () => {
    const picker = new ModePicker();
    for (let i = 0; i < 9; i++) picker.choose('next', view);
    expect(picker.content(view).cards.length).toBeGreaterThan(0);
    for (let i = 0; i < 9; i++) picker.choose('prev', view);
    expect(picker.content(view).cards[0]?.id).toBe(`mode:${view.modes[0]!.id}`);
  });
});
