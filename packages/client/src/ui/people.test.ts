import { describe, expect, it } from 'vitest';
import type { SafetyPlayer } from '../game/GameClient.js';
import { People, REPORT_WAITS } from './people.js';
import { SnapMenu } from './snapMenu.js';

const person = (id: string, more: Partial<SafetyPlayer> = {}): SafetyPlayer => ({ id, name: id.toUpperCase(), animalId: 'kangaroo', moderator: false, muted: false, blocked: false, ...more });
const view = (players: SafetyPlayer[]) => ({ players, who: (_: string, name: string) => name });

describe('the players here', () => {
  it('is one press from the menu a snap opens, and everything on it is one more', () => {
    const snap = new SnapMenu();
    snap.open('a', 'b');
    const offers = { maps: [], games: [], online: true, people: 2 };
    expect(snap.content(offers).buttons.map((b) => b.id)).toContain('people');
    expect(snap.choose('people', offers)).toEqual({ kind: 'people' });

    const here = view([person('ann'), person('bo')]);
    for (const what of ['mute', 'block'] as const) {
      const people = new People();
      expect(people.content(here).buttons.some((b) => b.id === `${what}:bo` && !b.disabled)).toBe(true);
      expect(people.choose(`${what}:bo`, here)).toEqual({ kind: what, id: 'bo' });
    }
    // The report is made by the press, whatever is or is not said after it.
    for (const then of ['why', 'back', 'wait', 'shut'] as const) {
      const people = new People();
      expect(people.choose('report:bo', here)).toBeNull();
      expect(people.content(here).title).toContain('BO is reported');
      if (then === 'why') expect(people.choose('why:cheating', here)).toEqual({ kind: 'report', id: 'bo', reason: 'cheating' });
      if (then === 'back') expect(people.choose('back', here)).toEqual({ kind: 'report', id: 'bo', reason: 'other' });
      if (then === 'shut') expect(people.late(0.01, true)).toEqual({ kind: 'report', id: 'bo', reason: 'other' });
      if (then === 'wait') {
        expect(people.late(REPORT_WAITS / 2, false)).toBeNull();
        expect(people.late(REPORT_WAITS, false)).toEqual({ kind: 'report', id: 'bo', reason: 'other' });
      }
      expect(people.late(100, true)).toBeNull(); // once
    }
  });

  it('offers the way back from what has been done', () => {
    const ids = new People().content(view([person('ann', { muted: true }), person('bo', { muted: true, blocked: true })])).buttons.map((b) => b.id);
    expect(ids).toEqual(expect.arrayContaining(['unmute:ann', 'block:ann', 'unblock:bo']));
  });

  it('reaches everybody in a full room, on pages a panel can show', () => {
    const here = view(Array.from({ length: 31 }, (_, i) => person(`p${i}`)));
    const people = new People();
    const seen = new Set<string>();
    for (let page = 0; page < 6; page++) {
      const { buttons, columns } = people.content(here);
      expect(buttons.length / columns).toBeLessThanOrEqual(7);
      for (const b of buttons) if (b.id.startsWith('mute:')) seen.add(b.id);
      people.choose(buttons.find((b) => b.id.startsWith('more:'))!.id, here);
    }
    expect(seen.size).toBe(31);
  });

  it('shows the name a stream may see', () => {
    const hidden = { players: [person('ann')], who: () => 'Player 1' };
    const people = new People();
    people.choose('report:ann', hidden);
    expect(people.content(hidden).title).not.toContain('ANN');
  });
});

describe('an invitation, from inside a headset', () => {
  it('is the first thing the menu offers, and is taken with one press', () => {
    const snap = new SnapMenu();
    snap.open('a', 'b');
    const offers = { maps: [], games: [], online: false, people: 0, invite: { partyId: 'p1', from: 'Ann' } };
    expect(snap.content(offers).buttons[0]).toMatchObject({ id: 'join', label: "Join Ann's party" });
    expect(snap.choose('join', offers)).toEqual({ kind: 'join', partyId: 'p1' });
  });
});
