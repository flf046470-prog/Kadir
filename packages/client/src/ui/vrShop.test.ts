import { existsSync } from 'node:fs';
import { OPAL_SHELF, OPAL_STORE, createProfile, getStoreItem, purchaseWithOpals } from '@kc/core';
import { describe, expect, it } from 'vitest';
import { MAX_BUTTONS } from './VRPanels.js';
import { SHOP_ITEMS, piecesOf, triedOn, vrShopContent, vrShopItem } from './vrShop.js';
import type { ShopPage } from './vrShop.js';

const profile = () => createProfile('p', 'P');
const prices = new Map(OPAL_STORE.map((i) => [i.id, '$1']));

describe('trying things on', () => {
  const worn = { skin: 'skin_wolf', colour: '#123456', hat: 'hat_crown', backpack: 'backpack_wings' };

  it('shows the item over your own coat, with nothing else of yours in the way', () => {
    const hat = OPAL_SHELF.find((i) => i.kind === 'cosmetic' && i.description === 'hat')!;
    expect(triedOn(hat, worn)).toEqual({ wear: { skin: worn.skin, colour: worn.colour, hat: hat.grants[0] }, behind: false });
    expect(triedOn(undefined, worn)).toEqual({ wear: worn, behind: false });
  });

  it('turns round what is worn behind, and has something to show for everything on the shelf', () => {
    for (const item of OPAL_SHELF) {
      const slots = Object.keys(piecesOf(item));
      expect(slots.length, item.id).toBeGreaterThan(0);
      if (slots.join() === 'backpack') expect(triedOn(item, {}).behind, item.id).toBe(true);
      if (slots.includes('hat')) expect(triedOn(item, {}).behind, item.id).toBe(false);
    }
  });
});

describe('the shop in a headset', () => {
  it('puts everything that is sold within reach, and never more rows than the panel has', () => {
    const seen = new Set<string>();
    for (const page of ['home', 'passes', 'costumes', 'pieces', 'opals'] as ShopPage[]) {
      let at = 0;
      do {
        const { buttons } = vrShopContent(profile(), page, prices, true, '', at);
        expect(buttons.length, page).toBeLessThanOrEqual(MAX_BUTTONS);
        expect(buttons.at(-1)?.id).toBe('back');
        for (const b of buttons) seen.add(b.id.replace(/^(item|pay):/, ''));
        at = Number(buttons.find((b) => b.id.startsWith('more:'))?.id.slice(5) ?? 0);
      } while (at > 0);
    }
    for (const item of [...OPAL_SHELF, ...OPAL_STORE]) expect(seen, item.id).toContain(item.id);
    expect(Object.values(SHOP_ITEMS).flat()).toHaveLength(OPAL_SHELF.length + OPAL_STORE.length);
  });

  it('sells no pack where none can be paid for, and says why', () => {
    const { subtitle, buttons } = vrShopContent(profile(), 'opals', null, false);
    expect(buttons.filter((b) => b.id.startsWith('pay:')).every((b) => b.disabled)).toBe(true);
    expect(subtitle).toContain('store version');
  });

  it('asks before it takes opals, says how many are short, and offers to wear what is yours', () => {
    const p = profile();
    const club = getStoreItem('pass_club')!;
    expect(vrShopItem(p, club).buttons.find((b) => b.id === 'buy:pass_club')).toMatchObject({ disabled: true, label: '100 opals short' });
    p.opals = 200;
    expect(vrShopItem(p, club).buttons.find((b) => b.id === 'buy:pass_club')?.disabled).toBe(false);
    purchaseWithOpals(p, 'pass_club');
    expect(vrShopItem(p, club).buttons.map((b) => b.id)).toContain('wear:pass_club');
  });

  it('has a picture of everything on the shelf', () => {
    for (const item of OPAL_SHELF) expect(existsSync(new URL(`../../public/shop/${item.id}.webp`, import.meta.url)), item.id).toBe(true);
  });
});
