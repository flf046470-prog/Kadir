import { COSMETIC_SLOTS, PASSES, byRank, crateOddsLabel, getCosmetic, outranks } from '@kc/core';
import type { CosmeticDef, CosmeticSlot, CrateRarity, Rank, StoreItem } from '@kc/core';
import type { VrButton } from './VRPanels.js';

export const SLOT_NAMES: Record<CosmeticSlot, string> = {
  skin: 'Coat', pouch: 'Pouch', hat: 'Hat', mask: 'Mask', glasses: 'Glasses', backpack: 'Backpack', tail: 'Tail', hands: 'Hands', effect: 'Effect', trail: 'Trail', emote: 'Emote',
};

/** Worn where it cannot be seen from the front. */
const BEHIND: ReadonlySet<CosmeticSlot> = new Set<CosmeticSlot>(['backpack', 'tail', 'trail']);
const RARITY = ['legendary', 'epic', 'rare', 'common'];

export interface WardrobeView {
  rank: Rank;
  owned: readonly string[];
  /** What the player has on, by slot. */
  worn: Readonly<Record<string, string>>;
  cosmetics: readonly CosmeticDef[];
  /** The coin shelf, and what each level of the season gives. */
  store: readonly StoreItem[];
  season: readonly { level: number; ids: readonly string[] }[];
}

export interface WardrobeItem {
  def: CosmeticDef;
  owned: boolean;
  worn: boolean;
  /** For one that is not theirs: where it is to be had. */
  how: string;
  coins?: { id: string; price: number };
}

/** Everything for one place on the body: what is theirs first, and the rarest of it at the front. */
export function hanging(view: WardrobeView, slot: CosmeticSlot): WardrobeItem[] {
  // A kangaroo always has a coat on: with none chosen it is a red.
  const on = view.worn[slot] ?? (slot === 'skin' ? 'skin_red' : undefined);
  return view.cosmetics
    .filter((c) => c.slot === slot && (!byRank(c.unlock) || outranks(view.rank, c.unlock)))
    .map((def): WardrobeItem => {
      const owned = byRank(def.unlock) || view.owned.includes(def.id);
      const shelf = owned ? undefined : view.store.find((i) => i.priceCoins > 0 && i.grants.includes(def.id));
      return { def, owned, worn: on === def.id, how: owned ? '' : howToGet(view, def), ...(shelf ? { coins: { id: shelf.id, price: shelf.priceCoins } } : {}) };
    })
    .sort((a, b) => Number(b.owned) - Number(a.owned) || Number(b.def.unlock === 'founder') - Number(a.def.unlock === 'founder') || RARITY.indexOf(a.def.rarity) - RARITY.indexOf(b.def.rarity));
}

function howToGet(view: WardrobeView, def: CosmeticDef): string {
  if (def.unlock === 'crate') return `Out of a crate, ${crateOddsLabel(def.rarity as CrateRarity)}`;
  if (def.unlock === 'shop') return 'In the opal shop';
  if (def.unlock === 'pass') return `With the ${PASSES.find((p) => p.gives().includes(def.id))?.name} pass`;
  const level = view.season.find((l) => l.ids.includes(def.id))?.level;
  return level === undefined ? 'Not to be had just now' : `Season level ${level}`;
}

/** What it says under the name. */
export function tagOf({ def }: WardrobeItem): string {
  return def.unlock === 'founder' ? 'founder only' : def.unlock === 'moderator' ? 'moderators only' : def.rarity;
}

/** The kangaroo with this on over the rest of what it wears, turned round for what is worn behind. */
export function dressed(worn: Readonly<Record<string, string>>, id: string | null): { wear: Record<string, string>; behind: boolean } {
  const def = id ? getCosmetic(id) : undefined;
  return def ? { wear: { ...worn, [def.slot]: def.id }, behind: BEHIND.has(def.slot) } : { wear: { ...worn }, behind: false };
}

export type WardrobeChoice = { kind: 'wear'; slot: CosmeticSlot; id: string | null } | { kind: 'buy'; id: string; name: string } | { kind: 'shop' | 'crates' | 'identity' | 'back' } | null;

const PAGE = 8;

/** The wardrobe on a headset's panel, beside the kangaroo that is trying it on. */
export class VrWardrobe {
  private slot: CosmeticSlot | null = null;
  private from = 0;
  /** One that is not theirs, being looked at. */
  private looking = '';

  open(): void {
    [this.slot, this.from, this.looking] = [null, 0, ''];
  }

  /** What the kangaroo should be trying on: what is being looked at, or else pointed at. */
  tried(hovered: string | null | undefined): string | null {
    return this.looking || (hovered?.startsWith('item:') ? hovered.slice(5) : null);
  }

  content(view: WardrobeView, notice = ''): { title: string; subtitle: string; buttons: VrButton[]; columns: number } {
    const back = { id: 'back', label: 'Back' };
    if (!this.slot) {
      const worn = (slot: CosmeticSlot): string => getCosmetic(view.worn[slot] ?? (slot === 'skin' ? 'skin_red' : ''))?.name ?? '';
      return { title: 'Wardrobe', subtitle: notice || 'Looks only: nobody is faster for them', buttons: [{ id: 'identity', label: 'Name and colour' }, ...slots(view).map((slot) => ({ id: `slot:${slot}`, label: SLOT_NAMES[slot], value: worn(slot) })), back], columns: 2 };
    }
    const items = hanging(view, this.slot);
    const one = items.find((i) => i.def.id === this.looking);
    if (one) {
      return {
        columns: 1,
        title: one.def.name,
        subtitle: notice || one.how,
        buttons: [
          ...(one.coins ? [{ id: `buy:${one.coins.id}`, label: 'Buy', value: `${one.coins.price} coins` }] : []),
          ...(one.def.unlock === 'shop' || one.def.unlock === 'pass' ? [{ id: 'shop', label: 'Go to the opal shop' }] : []),
          ...(one.def.unlock === 'crate' ? [{ id: 'crates', label: 'Go to the crates' }] : []),
          back,
        ],
      };
    }
    const at = this.from < items.length ? this.from : 0;
    return {
      columns: 1,
      title: SLOT_NAMES[this.slot],
      subtitle: notice || `${items.filter((i) => i.owned).length} of ${items.length} are yours`,
      buttons: [
        ...(this.slot === 'skin' || !view.worn[this.slot] ? [] : [{ id: 'none', label: 'Nothing' }]),
        ...items.slice(at, at + PAGE).map((i) => ({ id: `item:${i.def.id}`, label: i.def.name, value: i.worn ? 'On' : i.owned ? tagOf(i) : 'Locked' })),
        ...(items.length > PAGE ? [{ id: `more:${at + PAGE < items.length ? at + PAGE : 0}`, label: 'More' }] : []),
        back,
      ],
    };
  }

  choose(pressed: string, view: WardrobeView): WardrobeChoice {
    const [what, rest = ''] = [pressed.split(':')[0], pressed.slice(pressed.indexOf(':') + 1)];
    if (what === 'slot') [this.slot, this.from] = [rest as CosmeticSlot, 0];
    else if (what === 'more') this.from = Number(rest) || 0;
    else if (what === 'none' && this.slot) return { kind: 'wear', slot: this.slot, id: null };
    else if (what === 'item' && this.slot) {
      const item = hanging(view, this.slot).find((i) => i.def.id === rest);
      if (item?.owned) return { kind: 'wear', slot: this.slot, id: item.worn && this.slot !== 'skin' ? null : rest };
      this.looking = rest;
    } else if (what === 'buy') return { kind: 'buy', id: rest, name: getCosmetic(this.looking)?.name ?? '' };
    else if (what === 'shop' || what === 'crates' || what === 'identity') return { kind: what };
    else if (what === 'back') {
      if (this.looking) this.looking = '';
      else if (this.slot) this.slot = null;
      else return { kind: 'back' };
    }
    return null;
  }
}

/** Every place on the body there is something for. */
export function slots(view: WardrobeView): CosmeticSlot[] {
  return COSMETIC_SLOTS.filter((slot) => view.cosmetics.some((c) => c.slot === slot));
}
