import { describe, expect, it } from 'vitest';
import { listLevels, listModes } from '@kc/core';

import { SnapMenu } from './snapMenu.js';
import { MAX_BUTTONS } from './VRPanels.js';

const view = { maps: listLevels(), games: listModes(), online: false, people: 0 };

describe('the menu a snap opens', () => {
  it('can choose every map and every game there is', () => {
    const picked = new Set<string>();
    for (const [page, list] of [['maps', view.maps], ['games', view.games]] as const) {
      for (const wanted of list) {
        const menu = new SnapMenu();
        menu.open('jungle-world', 'training');
        expect(menu.choose(page, view)).toBeNull();
        for (let i = 0; i < 5 && !menu.content(view).buttons.some((b) => b.id === `pick:${wanted.id}`); i++) menu.choose('more', view);
        const rows = menu.content(view).buttons;
        expect(rows.length).toBeLessThanOrEqual(MAX_BUTTONS);
        expect(rows.map((b) => b.id)).toContain(`pick:${wanted.id}`);
        menu.choose(`pick:${wanted.id}`, view);
        const go = menu.choose('play', view);
        expect(go).toMatchObject(page === 'maps' ? { kind: 'play', mapId: wanted.id } : { kind: 'play', gameId: wanted.id });
        picked.add(wanted.id);
      }
    }
    expect(picked.size).toBe(view.maps.length + view.games.length);
  });

  it('opens on what is being played, and offers a vote only among other people', () => {
    const menu = new SnapMenu();
    menu.choose('games', view);
    menu.open('glacier-world', 'hunt');
    const rows = (online: boolean) => menu.content({ ...view, online }).buttons;
    expect(rows(false).find((b) => b.id === 'maps')?.value).toBe(view.maps.find((m) => m.id === 'glacier-world')?.name);
    expect(rows(false).some((b) => b.id === 'vote')).toBe(false);
    expect(rows(true).some((b) => b.id === 'vote')).toBe(true);
    expect(menu.choose('vote', view)).toEqual({ kind: 'vote', mapId: 'glacier-world', gameId: 'hunt' });
  });
});
