import { getCosmetic } from '@kc/core';
import { describe, expect, it } from 'vitest';

import type { SafetyPlayer } from '../game/GameClient.js';
import { FOUNDER_SKIN, HAMMER, Standing, type StandingView } from './standing.js';

const player = (id: string, moderator = false): SafetyPlayer => ({ id, name: id.toUpperCase(), animalId: 'kangaroo', moderator, muted: false, blocked: false });
const view = (over: Partial<StandingView> = {}): StandingView => ({ rank: 'founder', worn: {}, players: [player('ayse'), player('mod', true)], who: (_, name) => name, ...over });
const ids = (s: Standing, v = view()): string[] => s.content(v).buttons.map((b) => b.id);

describe('the panel of whoever keeps order', () => {
  it('gives the founder the coat and the hammer, and takes them off again', () => {
    const s = new Standing();
    s.open();
    expect(ids(s)).toEqual(expect.arrayContaining([`skin:${FOUNDER_SKIN}`, 'hammer']));
    expect(s.choose('hammer', {})).toEqual({ kind: 'wear', slot: 'hands', id: HAMMER });
    expect(s.choose('hammer', { hands: HAMMER })).toEqual({ kind: 'wear', slot: 'hands', id: null });
    expect(s.choose(`skin:${FOUNDER_SKIN}`, { skin: FOUNDER_SKIN })).toEqual({ kind: 'wear', slot: 'skin', id: null });
    expect([getCosmetic(HAMMER)?.unlock, getCosmetic(FOUNDER_SKIN)?.unlock]).toEqual(['founder', 'founder']);
  });

  it('offers a moderator neither, nor the making of moderators', () => {
    const s = new Standing();
    s.open();
    const v = view({ rank: 'moderator' });
    expect(ids(s, v)).not.toContain('hammer');
    expect(ids(s, v)).not.toContain(`skin:${FOUNDER_SKIN}`);
    s.choose('players', {});
    s.choose('player:ayse', {});
    expect(ids(s, v)).toContain('do:kick');
    expect(ids(s, v)).not.toContain('do:appoint');
  });

  it('asks what for when the hammer comes down, and does nothing until told', () => {
    const s = new Standing();
    s.strike('ayse');
    expect(s.content(view()).title).toBe('AYSE');
    expect(s.choose('back', {})).toEqual({ kind: 'back' });
    s.strike('ayse');
    expect(s.choose('do:ban:0', {})).toEqual({ kind: 'act', action: { kind: 'mod', action: 'ban', id: 'ayse', minutes: 0 } });
    // Nothing to do to another moderator but stop them being one, and nothing at all to somebody who has gone.
    s.strike('mod');
    expect(ids(s)).toEqual(['do:dismiss', 'back']);
    s.strike('gone');
    expect(ids(s)).toEqual(['back']);
  });

  it('fits a headset’s panel with a full room', () => {
    const s = new Standing();
    const v = view({ players: Array.from({ length: 31 }, (_, i) => player(`p${i}`)) });
    s.choose('players', {});
    const seen = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const { buttons } = s.content(v);
      expect(buttons.length).toBeLessThanOrEqual(12);
      for (const b of buttons) if (b.id.startsWith('player:')) seen.add(b.id);
      s.choose(buttons.find((b) => b.id.startsWith('more:'))!.id, {});
    }
    expect(seen.size).toBe(31);
  });
});
