import type { VrButton } from './VRPanels.js';

/** Games to a page. With the way back and the way on, what a panel this small can show legibly. */
export const GAMES_A_PAGE = 7;

export interface SnapChoice {
  id: string;
  name: string;
}

export interface SnapView {
  maps: readonly SnapChoice[];
  games: readonly SnapChoice[];
  /** Playing with other people, who have a say in what comes next. */
  online: boolean;
  /** Other people in the room, not counting bots. */
  people: number;
  /** A party somebody has asked them into. */
  invite?: { partyId: string; from: string };
}

export type SnapAction = { kind: 'play' | 'vote'; mapId: string; gameId: string } | { kind: 'menu' } | { kind: 'people' } | { kind: 'join'; partyId: string };

/**
 * The little menu a snap of the fingers opens: which map, which game, go. It took the place of the ring
 * of doors in the lobby, which a player had to walk to and could only find in one mode.
 *
 * Pure: what it shows is a list of rows, and choosing one either turns its page or is something to do.
 */
export class SnapMenu {
  private page: 'top' | 'maps' | 'games' = 'top';
  private from = 0;
  mapId = '';
  gameId = '';

  /** Opened again: on the first page, with what is being played already chosen. */
  open(mapId: string, gameId: string): void {
    this.page = 'top';
    this.from = 0;
    this.mapId = mapId;
    this.gameId = gameId;
  }

  content(view: SnapView): { title: string; subtitle: string; buttons: VrButton[] } {
    const name = (list: readonly SnapChoice[], id: string): string => list.find((c) => c.id === id)?.name ?? '—';
    if (this.page === 'top') {
      return {
        title: 'Where to?',
        subtitle: 'Touch a row, or point and pull the trigger',
        buttons: [
          ...(view.invite ? [{ id: 'join', label: `Join ${view.invite.from}'s party`, sign: 'warn' as const }] : []),
          { id: 'maps', label: 'Map', value: name(view.maps, this.mapId) },
          { id: 'games', label: 'Game', value: name(view.games, this.gameId) },
          { id: 'play', label: 'Go' },
          ...(view.online ? [{ id: 'vote', label: 'Ask for it next round here' }] : []),
          ...(view.online ? [{ id: 'people', label: 'Players here', value: String(view.people) }] : []),
          { id: 'menu', label: 'Main menu' },
        ],
      };
    }
    const maps = this.page === 'maps';
    const list = maps ? view.maps : view.games;
    const chosen = maps ? this.mapId : this.gameId;
    const shown = list.slice(this.from, this.from + GAMES_A_PAGE);
    return {
      title: maps ? 'Map' : 'Game',
      subtitle: list.length > GAMES_A_PAGE ? `${this.from / GAMES_A_PAGE + 1} of ${Math.ceil(list.length / GAMES_A_PAGE)}` : '',
      buttons: [
        ...shown.map((c) => ({ id: `pick:${c.id}`, label: c.name, value: c.id === chosen ? '✓' : '' })),
        ...(list.length > GAMES_A_PAGE ? [{ id: 'more', label: 'More…' }] : []),
        { id: 'back', label: 'Back' },
      ],
    };
  }

  /** A row was chosen. What to do about it, or null if the menu has only turned its page. */
  choose(id: string, view: SnapView): SnapAction | null {
    if (id === 'play' || id === 'vote') return { kind: id, mapId: this.mapId, gameId: this.gameId };
    if (id === 'menu' || id === 'people') return { kind: id };
    if (id === 'join') return view.invite ? { kind: 'join', partyId: view.invite.partyId } : null;
    if (id === 'maps' || id === 'games') {
      this.page = id;
      this.from = 0;
    } else if (id === 'more') this.from = this.from + GAMES_A_PAGE < view.games.length ? this.from + GAMES_A_PAGE : 0;
    else {
      if (id.startsWith('pick:')) {
        if (this.page === 'maps') this.mapId = id.slice(5);
        else this.gameId = id.slice(5);
      }
      this.page = 'top';
    }
    return null;
  }
}
