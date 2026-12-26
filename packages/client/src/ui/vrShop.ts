import { OPAL_SHELF, OPAL_STORE, dailyOpals, getCosmetic, getPass, opalPrice, ownsAll } from '@kc/core';
import type { PlayerProfile, StoreItem } from '@kc/core';
import type { VrButton } from './VRPanels.js';

export type ShopPage = 'home' | 'passes' | 'costumes' | 'pieces' | 'opals';

/** What stands on each page, on a screen and in a headset. */
export const SHOP_ITEMS: Readonly<Record<Exclude<ShopPage, 'home'>, StoreItem[]>> = {
  passes: OPAL_SHELF.filter((i) => i.kind === 'pass'),
  costumes: [...OPAL_SHELF.filter((i) => i.kind === 'bundle'), ...OPAL_SHELF.filter((i) => i.description === 'skin')],
  pieces: OPAL_SHELF.filter((i) => i.kind === 'cosmetic' && i.description !== 'skin'),
  opals: OPAL_STORE,
};

export type ShopProfile = Pick<PlayerProfile, 'opals' | 'passes' | 'ownedCosmetics' | 'ownedAnimals' | 'ownedGadgets' | 'season'>;

/** Everything an item gives that can be worn at once, by where it is worn. */
export function piecesOf(item: StoreItem): Record<string, string> {
  const ids = item.kind === 'pass' ? (getPass(item.grants[0]!.slice(5))?.gives() ?? []) : item.grants;
  return Object.fromEntries(ids.flatMap((id) => (getCosmetic(id) ? [[getCosmetic(id)!.slot, id]] : [])));
}

/** What the kangaroo in the shop has on: the item, over the player's own coat and nothing else of theirs to hide it. */
export function triedOn(item: StoreItem | undefined, worn: Readonly<Record<string, string>>): { wear: Record<string, string>; behind: boolean } {
  if (!item) return { wear: { ...worn }, behind: false };
  const pieces = piecesOf(item);
  const { skin, colour } = worn;
  const slots = Object.keys(pieces);
  return { wear: { ...(skin ? { skin } : {}), ...(colour ? { colour } : {}), ...pieces }, behind: slots.length > 0 && slots.every((s) => s === 'backpack' || s === 'tail' || s === 'trail') };
}

/** What an item says beside its name: that you have it, or what it costs you. */
export function shopTag(profile: ShopProfile, item: StoreItem): { owned: boolean; price: number; short: number } {
  const price = opalPrice(profile, item);
  return { owned: ownsAll(profile as PlayerProfile, item.grants), price, short: Math.max(0, price - profile.opals) };
}

/** The shop as a headset's panel. `prices` is null where opals cannot be paid for. */
export function vrShopContent(profile: ShopProfile, page: ShopPage, prices: ReadonlyMap<string, string> | null, daily: boolean, notice = '', at = 0): { title: string; subtitle: string; buttons: VrButton[] } {
  const back = { id: 'back', label: 'Back' };
  const have = `You have ${profile.opals} opals`;
  if (page === 'home') {
    return {
      title: 'Opal shop',
      subtitle: notice || have,
      buttons: [
        { id: 'daily', label: 'Free opals today', value: daily ? `+${dailyOpals(profile)}` : 'Back tomorrow', disabled: !daily },
        { id: 'page:passes', label: 'Game passes' },
        { id: 'page:costumes', label: 'Costumes and coats' },
        { id: 'page:pieces', label: 'Single pieces' },
        { id: 'page:opals', label: 'Get opals' },
        back,
      ],
    };
  }
  if (page === 'opals') {
    return {
      title: 'Get opals',
      subtitle: notice || (prices ? have : 'Packs are sold in the store version of the game'),
      buttons: [...OPAL_STORE.map((item) => ({ id: `pay:${item.id}`, label: `${item.name} · ${item.description}`, value: prices?.get(item.id) ?? '—', disabled: !prices?.has(item.id) })), back],
    };
  }
  const items = SHOP_ITEMS[page];
  // The panel takes twelve rows: eight things, and where there are more, a way on.
  const start = at < items.length ? at : 0;
  return {
    title: page === 'passes' ? 'Game passes' : page === 'costumes' ? 'Costumes and coats' : 'Single pieces',
    subtitle: notice || `${have} · yours for good`,
    buttons: [
      ...items.slice(start, start + 8).map((item) => {
        const { owned, price } = shopTag(profile, item);
        return { id: `item:${item.id}`, label: item.name, value: owned ? 'Yours' : `${price} opals` };
      }),
      ...(items.length > 8 ? [{ id: `more:${start + 8 < items.length ? start + 8 : 0}`, label: 'More' }] : []),
      back,
    ],
  };
}

/** One thing, before it is paid for: nobody buys by pulling a trigger once. */
export function vrShopItem(profile: ShopProfile, item: StoreItem, notice = ''): { title: string; subtitle: string; buttons: VrButton[] } {
  const { owned, price, short } = shopTag(profile, item);
  const pass = item.kind === 'pass' ? getPass(item.grants[0]!.slice(5)) : undefined;
  return {
    title: item.name,
    subtitle: notice || (owned ? 'Yours' : `You have ${profile.opals} opals`),
    buttons: [
      ...(pass?.perks ?? (item.kind === 'bundle' ? [item.description] : [])).map((perk, i) => ({ id: `perk:${i}`, label: perk, disabled: true })),
      owned ? { id: `wear:${item.id}`, label: 'Wear it' } : { id: `buy:${item.id}`, label: short > 0 ? `${short} opals short` : 'Buy', value: `${price} opals`, disabled: short > 0 },
      ...(!owned && short > 0 ? [{ id: 'page:opals', label: 'Get opals' }] : []),
      { id: 'back', label: 'Back' },
    ],
  };
}
