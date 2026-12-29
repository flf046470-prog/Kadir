import type { VrButton } from './VRPanels.js';

/** Cards to a page of the picker, three across and two down. */
export const CARDS_A_PAGE = 6;

/** Where a mode's picture is on the one sheet they are all on (`scripts/pack-cards.mjs`), and what it is in a sentence. */
const CARDS: Record<string, { tile: number; line: string }> = {
  'kangaroo-chase': { tile: 0, line: 'Get tagged and you are the chaser.' },
  infection: { tile: 1, line: 'Everyone who is caught joins the hunt.' },
  boxing: { tile: 2, line: 'Throw real punches. Most knockouts wins.' },
  hunt: { tile: 3, line: 'One has a rifle. The rest can run.' },
  duel: { tile: 4, line: 'Win the fight and the loser joins you.' },
  'freeze-tag': { tile: 5, line: 'Stand by frozen friends to thaw them.' },
  hill: { tile: 6, line: 'Hold the glowing ring before it moves.' },
  training: { tile: 7, line: 'No clock. Climb, punch and look about.' },
  parkour: { tile: 8, line: 'Race the checkpoints. Beat your best.' },
  'roo-ball': { tile: 9, line: 'Two teams, one ball, and no hands.' },
  'cage-fight': { tile: 10, line: 'Two teams box it out in a steel cage.' },
  'last-roo': { tile: 11, line: 'More come in. Be the last one standing.' },
  'mob-brawl': { tile: 12, line: 'Two mobs, one cage. Clear them out.' },
  cannonball: { tile: 13, line: 'Dive in. The biggest splash wins.' },
  'croc-crossing': { tile: 14, line: 'Cross before the lily pads go under.' },
  bunyip: { tile: 15, line: 'It hunts by ear. Hide, keep quiet.' },
  'night-haul': { tile: 16, line: 'Carry the gold to camp past the yowie.' },
};

export interface PickMode {
  id: string;
  name: string;
  minPlayers: number;
  maxPlayers: number;
}

export interface PickView {
  modes: readonly PickMode[];
  maps: readonly { id: string; name: string }[];
  /** Part of what is sold, and not this player's yet. */
  locked?(modeId: string, mapId?: string): boolean;
}

export interface Choice {
  modeId: string;
  /** `''` is whichever map has a room with people in it. */
  mapId: string;
}

export interface PickerContent {
  title: string;
  subtitle: string;
  maps: VrButton[];
  cards: VrButton[];
  foot: VrButton[];
}

const DEFAULT_CHOICE: Choice = { modeId: 'kangaroo-chase', mapId: '' };
export const ANY_MAP = 'Any map';

/** What Play starts: a mode and a map, kept between visits, and the pages of cards it is chosen from. */
export class ModePicker {
  private page = 0;
  choice: Choice = { ...DEFAULT_CHOICE };

  /** Take up what was chosen last time, where this build still has it. */
  restore(kept: Partial<Choice> | null, view: PickView): void {
    const { modeId, mapId } = kept ?? {};
    this.choice = {
      modeId: view.modes.some((m) => m.id === modeId) ? modeId! : DEFAULT_CHOICE.modeId,
      mapId: view.maps.some((m) => m.id === mapId) ? mapId! : DEFAULT_CHOICE.mapId,
    };
  }

  /** Opened again: on the page the chosen mode is on. */
  open(view: PickView): void {
    this.page = Math.floor(Math.max(0, view.modes.findIndex((m) => m.id === this.choice.modeId)) / CARDS_A_PAGE);
  }

  /** What is chosen, in the words of the Play sign. */
  label(view: PickView): string {
    return `${view.modes.find((m) => m.id === this.choice.modeId)?.name ?? ''} \u2013 ${this.mapName(view)}`;
  }

  content(view: PickView): PickerContent {
    const { modeId, mapId } = this.choice;
    const pages = Math.ceil(view.modes.length / CARDS_A_PAGE);
    const sign = (on: boolean): 'warn' | 'go' => (on ? 'warn' : 'go');
    return {
      title: 'Mode and map',
      subtitle: `${this.label(view)}  (page ${this.page + 1} of ${pages})`,
      maps: [{ id: '', name: ANY_MAP }, ...view.maps].map((m) => ({ id: `map:${m.id}`, label: m.name, sign: sign(m.id === mapId) })),
      cards: view.modes.slice(this.page * CARDS_A_PAGE, (this.page + 1) * CARDS_A_PAGE).map((m) => ({
        id: `mode:${m.id}`,
        label: m.name,
        value: view.locked?.(m.id) ? 'Full game' : `${m.minPlayers}\u2013${m.maxPlayers}`,
        sign: sign(m.id === modeId),
        card: CARDS[m.id] ?? { tile: -1, line: '' },
      })),
      foot: [
        { id: 'back', label: 'Back' },
        { id: 'prev', label: 'Previous', disabled: this.page === 0 },
        { id: 'next', label: 'Next', disabled: this.page >= pages - 1 },
        { id: 'play', label: 'Play', sign: 'warn' },
      ],
    };
  }

  /** A sign was pressed: `chosen` when the choice is a new one to keep, or what to do about it. */
  choose(id: string, view: PickView): 'chosen' | 'page' | 'back' | 'play' {
    if (id === 'back' || id === 'play') return id;
    if (id === 'prev' || id === 'next') {
      const last = Math.ceil(view.modes.length / CARDS_A_PAGE) - 1;
      this.page = Math.min(last, Math.max(0, this.page + (id === 'next' ? 1 : -1)));
      return 'page';
    }
    if (id.startsWith('mode:')) this.choice.modeId = id.slice(5);
    else if (id.startsWith('map:')) this.choice.mapId = id.slice(4);
    return 'chosen';
  }

  private mapName(view: PickView): string {
    return view.maps.find((m) => m.id === this.choice.mapId)?.name ?? ANY_MAP;
  }
}
