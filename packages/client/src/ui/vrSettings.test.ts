import { DEFAULT_SETTINGS, mergeSettings } from '@kc/core';
import { describe, expect, it } from 'vitest';
import { MAX_BUTTONS } from './VRPanels.js';
import { VrLessons, VrSettings } from './vrSettings.js';

describe('the settings in a headset', () => {
  it('every row goes through all it can be and round again, and what it says survives being saved', () => {
    for (const page of ['comfort', 'sound', 'play']) {
      const menu = new VrSettings();
      const settings = structuredClone(DEFAULT_SETTINGS);
      menu.choose(`page:${page}`, settings);
      const rows = menu.content(settings).buttons.filter((b) => b.id !== 'back');
      expect(rows.length).toBeGreaterThan(3);
      expect(rows.length).toBeLessThan(MAX_BUTTONS);
      for (const { id } of rows) {
        const says = (from = settings): string => menu.content(from).buttons.find((b) => b.id === id)?.value ?? '';
        const seen = new Set<string>();
        for (let i = 0; i < 12; i++) {
          expect(menu.choose(id, settings)).toBe('changed');
          seen.add(says());
          expect(says(mergeSettings(JSON.parse(JSON.stringify(settings)))), `${page}: ${id}`).toBe(says());
          if (seen.size > 1 && [...seen][0] === says()) break;
        }
        expect(seen.size, `${page}: ${id}`).toBeGreaterThan(1);
      }
    }
  });

  it('erases an account only from the page that says what it costs', () => {
    const menu = new VrSettings();
    const settings = structuredClone(DEFAULT_SETTINGS);
    expect(menu.choose('erase', settings)).toBe('moved');
    menu.choose('page:delete', settings);
    expect(menu.content(settings).body).toMatch(/do not come back/);
    // What is nearest the thumb keeps it.
    expect(menu.content(settings).buttons[0]?.id).toBe('back');
    expect(menu.choose('erase', settings)).toBe('erase');
    expect(menu.choose('back', settings)).toBe('moved');
  });

  it('back goes up a page, and then out', () => {
    const menu = new VrSettings();
    const settings = structuredClone(DEFAULT_SETTINGS);
    menu.choose('page:sound', settings);
    expect(menu.choose('back', settings)).toBe('moved');
    expect(menu.choose('back', settings)).toBe('closed');
  });
});

describe('how to play, in a headset', () => {
  it('shows each thing once and is over after the last', () => {
    const hints = [{ action: 'Move', hint: 'Push the ground' }, { action: 'Climb', hint: 'Press and pull' }];
    const lessons = new VrLessons();
    expect(lessons.content(hints).title).toBe('Move');
    expect(lessons.choose('next', 2)).toBe(true);
    expect(lessons.content(hints)).toMatchObject({ title: 'Climb', body: 'Press and pull.' });
    expect(lessons.content(hints).buttons[0]?.label).toBe('Got it');
    expect(lessons.choose('next', 2)).toBe(false);
  });
});
