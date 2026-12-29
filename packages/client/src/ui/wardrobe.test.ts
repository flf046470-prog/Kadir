import { existsSync } from 'node:fs';

import { MODERATOR_COSMETICS, createProfile, listCosmetics, listStoreItems } from '@kc/core';
import { describe, expect, it } from 'vitest';

import { VrWardrobe, dressed, hanging, slots, type WardrobeView } from './wardrobe.js';

const view = (over: Partial<WardrobeView> = {}): WardrobeView => ({ rank: 'player', owned: createProfile('ayse', 'Ayşe').ownedCosmetics, worn: {}, cosmetics: listCosmetics(), store: listStoreItems(), season: [{ level: 3, ids: ['skin_frost'] }], ...over });

describe('the wardrobe', () => {
  it('hangs what is theirs first, and says where the rest is to be had', () => {
    for (const slot of slots(view())) {
      const items = hanging(view(), slot);
      expect(items.length, slot).toBeGreaterThan(0);
      const first = items.findIndex((i) => !i.owned);
      if (first >= 0) expect(items.slice(first).some((i) => i.owned), slot).toBe(false);
      for (const i of items) if (!i.owned) expect(i.how, i.def.id).not.toBe('');
    }
    expect(hanging(view(), 'skin').find((i) => i.def.id === 'skin_frost')?.how).toBe('Season level 3');
    expect(hanging(view(), 'skin').find((i) => i.worn)?.def.id).toBe('skin_red');
  });

  it('has a picture of every thing in it', () => {
    // Taken of the game's own kangaroo: `npm run shop:pictures -- <id>` for one that is new.
    const missing = listCosmetics().filter((c) => !existsSync(new URL(`../../public/shop/wear-${c.id}.webp`, import.meta.url)));
    expect(missing.map((c) => c.id)).toEqual([]);
  });

  it('shows a rank’s things to that rank and to nobody under it', () => {
    const all = (v: WardrobeView): string[] => slots(v).flatMap((s) => hanging(v, s).map((i) => i.def.id));
    expect(all(view())).not.toContain(MODERATOR_COSMETICS[0]!.id);
    expect(all(view({ rank: 'moderator' }))).toContain(MODERATOR_COSMETICS[0]!.id);
    expect(all(view({ rank: 'moderator' }))).not.toContain('hands_hammer');
    expect(all(view({ rank: 'founder' }))).toEqual(expect.arrayContaining(['hands_hammer', 'skin_founder', MODERATOR_COSMETICS[0]!.id]));
  });

  it('tries a thing on over the rest, turned round for one worn behind', () => {
    const pack = listCosmetics().find((c) => c.slot === 'backpack')!;
    expect(dressed({ skin: 'skin_grey' }, pack.id)).toEqual({ wear: { skin: 'skin_grey', backpack: pack.id }, behind: true });
    expect(dressed({ skin: 'skin_grey' }, null)).toEqual({ wear: { skin: 'skin_grey' }, behind: false });
  });

  it('fits a headset’s panel, wears what is theirs at a press and only looks at what is not', () => {
    const w = new VrWardrobe();
    const v = view();
    expect(w.content(v)).toMatchObject({ columns: 2 });
    const theirs = hanging(v, 'hat').find((i) => i.owned)!.def.id;
    const other = hanging(v, 'hat').find((i) => !i.owned)!.def.id;
    w.choose('slot:hat', v);
    for (let i = 0, more: string | undefined = 'more:0'; more && i < 9; i++) {
      w.choose(more, v);
      const { buttons } = w.content(v);
      expect(buttons.length).toBeLessThanOrEqual(12);
      more = buttons.find((b) => b.id.startsWith('more:') && b.id !== 'more:0')?.id;
    }
    expect(w.choose(`item:${theirs}`, v)).toEqual({ kind: 'wear', slot: 'hat', id: theirs });
    expect(w.choose(`item:${theirs}`, view({ worn: { hat: theirs } }))).toEqual({ kind: 'wear', slot: 'hat', id: null });
    expect(w.choose(`item:${other}`, v)).toBeNull();
    expect(w.tried(null)).toBe(other);
    expect([w.choose('back', v), w.choose('back', v), w.choose('back', v)]).toEqual([null, null, { kind: 'back' }]);
  });
});
