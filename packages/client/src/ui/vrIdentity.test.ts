import { describe, expect, it } from 'vitest';

import { MAX_BUTTONS } from './VRPanels.js';
import { NAME_LENGTH, SWATCHES, VrIdentity } from './vrIdentity.js';

describe('a name and a colour set in a headset', () => {
  it('offers colours that are colours, and each only once', () => {
    for (const hex of SWATCHES) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(SWATCHES).size).toBe(SWATCHES.length);
    const me = new VrIdentity();
    me.open('Roo');
    const { buttons, columns } = me.content(SWATCHES[3]);
    expect(buttons.length).toBeLessThanOrEqual(MAX_BUTTONS * columns);
    expect(buttons.find((b) => b.label === '✓')?.swatch).toBe(SWATCHES[3]);
    expect(me.choose(`colour:${SWATCHES[7]}`)).toEqual({ kind: 'colour', colour: SWATCHES[7] });
  });

  it('spells a name out with every key on the panel', () => {
    const me = new VrIdentity();
    me.open('X');
    me.choose('name');
    const { buttons, columns } = me.content(undefined);
    expect(buttons.length).toBeLessThanOrEqual(MAX_BUTTONS * columns);
    me.choose('rub');
    expect(me.content(undefined).buttons.find((b) => b.id === 'save')?.disabled).toBe(true);
    for (const id of ['space', 'key:B', 'key:I', 'key:G', 'space', 'key:R', 'key:O', 'key:O', 'key:7', 'rub']) expect(me.choose(id)).toBeNull();
    expect(me.choose('save')).toEqual({ kind: 'name', name: 'Big Roo' });
    me.choose('name');
    for (let i = 0; i < 30; i++) me.choose('key:A');
    expect(me.name.length).toBe(NAME_LENGTH);
  });
});
