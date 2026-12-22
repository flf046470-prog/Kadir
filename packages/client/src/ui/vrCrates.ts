import { CRATE_GUARANTEE, CRATE_PRICE_COINS, CRATE_RARITIES, crateItems, crateOddsLabel } from '@kc/core';
import type { CrateDraw, PlayerProfile } from '@kc/core';
import { drawWords } from './crateWords.js';
import type { VrButton } from './VRPanels.js';

/** The crates panel in a headset: the same crates, prices and odds as the flat screen's, as rows. */
export function vrCratesContent(profile: Pick<PlayerProfile, 'coins' | 'crates' | 'ownedCosmetics'>, drawn: CrateDraw | null, busy: boolean): { title: string; subtitle: string; buttons: VrButton[] } {
  const { unopened, dry } = profile.crates;
  const words = drawn && drawWords(drawn);
  return {
    title: words ? words.title : 'Crates',
    subtitle: words ? words.line : `Legendary in ${CRATE_GUARANTEE - dry} at the latest`,
    buttons: [
      ...(drawn?.cosmeticId ? [{ id: 'wear', label: 'Wear it', disabled: busy }] : []),
      { id: 'open', label: drawn ? 'Open another' : 'Open a crate', value: `${unopened} left`, disabled: busy || unopened < 1 },
      { id: 'buy', label: 'Get a crate', value: `${CRATE_PRICE_COINS} · you have ${profile.coins}`, disabled: busy || profile.coins < CRATE_PRICE_COINS },
      ...CRATE_RARITIES.map((rarity) => {
        const items = crateItems(rarity);
        const have = items.filter((c) => profile.ownedCosmetics.includes(c.id)).length;
        return { id: `odds:${rarity}`, label: `${rarity[0]!.toUpperCase()}${rarity.slice(1)}${items.length ? ` · ${have} of ${items.length}` : ' · coins'}`, value: crateOddsLabel(rarity), disabled: true };
      }),
      { id: 'back', label: 'Back', disabled: busy },
    ],
  };
}
