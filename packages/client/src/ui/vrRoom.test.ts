import { sanitiseRoomRules } from '@kc/core';
import { describe, expect, it } from 'vitest';
import { VrRoom } from './vrRoom.js';

describe('a private room made in the headset', () => {
  it('begins with bots, so two friends have somebody to chase', () => {
    expect(new VrRoom().rules).toEqual({ bots: 'medium', gravity: 'normal', speed: 'normal' });
  });

  it('every row goes through all it can be and round again, in words the server knows', () => {
    const menu = new VrRoom();
    for (const [id, many] of [['bots', 4], ['gravity', 3], ['speed', 3]] as const) {
      const seen = new Set<string>();
      for (let i = 0; i < many; i++) {
        expect(menu.choose(id)).toBe('changed');
        seen.add(menu.content('Freeze Tag').buttons.find((b) => b.id === id)!.value!);
        expect(sanitiseRoomRules(menu.rules)).toEqual(menu.rules);
      }
      expect(seen.size).toBe(many);
    }
    expect(menu.rules).toEqual(new VrRoom().rules);
  });

  it('says before the room is opened that nothing is earned on the moon', () => {
    const menu = new VrRoom();
    expect(menu.content('').body).not.toContain('nothing is earned');
    menu.choose('gravity');
    expect(menu.content('').body).toContain('nothing is earned');
    expect(menu.choose('open')).toBe('open');
    expect(menu.choose('back')).toBe('back');
  });
});
