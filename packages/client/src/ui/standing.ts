import { FOUNDER_COSMETICS, MODERATOR_COSMETICS } from '@kc/core';
import type { Rank } from '@kc/core';
import type { SafetyAction, SafetyPlayer } from '../game/GameClient.js';
import type { VrButton } from './VRPanels.js';

export const FOUNDER_SKIN = FOUNDER_COSMETICS.find((c) => c.slot === 'skin')!.id;
export const HAMMER = FOUNDER_COSMETICS.find((c) => c.slot === 'hands')!.id;

/** What the panel needs to know of the room. */
export interface StandingView {
  rank: Rank;
  /** What the player has on, by slot. */
  worn: Readonly<Record<string, string>>;
  players: readonly SafetyPlayer[];
  /** As the player may see it: a name, or "Player 3" on a stream. */
  who(id: string, name: string): string;
}

export type StandingChoice = { kind: 'wear'; slot: 'skin' | 'hands'; id: string | null } | { kind: 'act'; action: SafetyAction } | { kind: 'back' } | null;

const PAGE = 8;

/**
 * What a moderator and the founder can do, on one panel: their coats, the hammer, and the players here.
 *
 * It is the same panel in a headset and on a screen, because until there was one a headset had none: the
 * coats could be put on, and anybody kicked, only by taking it off. Every button only asks; the server
 * looks the asker up in its own lists.
 */
export class Standing {
  private page: 'home' | 'players' | 'player' = 'home';
  private from = 0;
  private target = '';
  private struck = false;

  open(): void {
    this.page = 'home';
    this.struck = false;
  }

  /** The hammer has come down on somebody: what for is the next thing asked, and nothing happens until it is said. */
  strike(id: string): void {
    this.page = 'player';
    this.target = id;
    this.struck = true;
  }

  content({ rank, worn, players, who }: StandingView): { title: string; subtitle: string; buttons: VrButton[] } {
    const back = { id: 'back', label: 'Back' };
    if (this.page === 'player') {
      const player = players.find((p) => p.id === this.target);
      if (!player) return { title: 'Gone', subtitle: 'They have left the room.', buttons: [back] };
      const spared = player.moderator;
      return {
        title: who(player.id, player.name),
        subtitle: spared ? 'A moderator' : this.struck ? 'Struck. What for?' : 'What should happen to them?',
        buttons: [
          ...(spared
            ? []
            : [
                { id: 'do:kick', label: 'Out of this room' },
                { id: 'do:mute:10', label: 'Mute', value: '10 minutes' },
                { id: 'do:unmute', label: 'Let them talk again' },
                { id: 'do:ban:1440', label: 'Ban', value: '1 day' },
                { id: 'do:ban:0', label: 'Ban', value: 'for ever' },
              ]),
          ...(rank === 'founder' ? [spared ? { id: 'do:dismiss', label: 'Stop being a moderator' } : { id: 'do:appoint', label: 'Make a moderator' }] : []),
          { ...back, label: this.struck ? 'Let them go' : 'Back' },
        ],
      };
    }
    if (this.page === 'players') {
      const at = this.from < players.length ? this.from : 0;
      return {
        title: 'Players here',
        subtitle: players.length === 0 ? 'Nobody else is here. Bots cannot be banned.' : `${players.length} in this room`,
        buttons: [
          ...players.slice(at, at + PAGE).map((p) => ({ id: `player:${p.id}`, label: who(p.id, p.name), ...(p.moderator ? { value: 'Moderator' } : {}) })),
          ...(players.length > PAGE ? [{ id: `more:${at + PAGE < players.length ? at + PAGE : 0}`, label: 'More' }] : []),
          back,
        ],
      };
    }
    const coat = (id: string, name: string): VrButton => ({ id: `skin:${id}`, label: `${name} coat`, value: worn.skin === id ? 'On' : 'Put on' });
    return {
      title: rank === 'founder' ? 'Founder' : 'Moderator',
      subtitle: rank === 'founder' ? 'Hit somebody with the hammer to choose what happens to them' : 'Only you and the other moderators have these',
      buttons: [
        ...(rank === 'founder'
          ? [
              { id: `skin:${FOUNDER_SKIN}`, label: 'Founder coat', value: worn.skin === FOUNDER_SKIN ? 'On' : 'Put on' },
              { id: 'hammer', label: 'Ban hammer', value: worn.hands === HAMMER ? 'In your hand' : 'Take out' },
            ]
          : []),
        ...MODERATOR_COSMETICS.map((c) => coat(c.id, c.name)),
        { id: 'players', label: 'Players here', value: String(players.length) },
        back,
      ],
    };
  }

  /** What a press asks for, or null where it only turns the page. */
  choose(pressed: string, worn: Readonly<Record<string, string>>): StandingChoice {
    const [what, rest = ''] = [pressed.split(':')[0], pressed.slice(pressed.indexOf(':') + 1)];
    if (what === 'skin') return { kind: 'wear', slot: 'skin', id: worn.skin === rest ? null : rest };
    if (what === 'hammer') return { kind: 'wear', slot: 'hands', id: worn.hands === HAMMER ? null : HAMMER };
    if (what === 'players') [this.page, this.from] = ['players', 0];
    else if (what === 'more') this.from = Number(rest) || 0;
    else if (what === 'player') [this.page, this.target, this.struck] = ['player', rest, false];
    else if (what === 'do') {
      const [action, minutes] = rest.split(':');
      const id = this.target;
      const struck = this.struck;
      this.page = struck ? 'home' : 'players';
      this.struck = false;
      return { kind: 'act', action: { kind: 'mod', action: action as Extract<SafetyAction, { kind: 'mod' }>['action'], id, ...(minutes === undefined ? {} : { minutes: Number(minutes) }) } };
    } else if (what === 'back') {
      if (this.page === 'home' || this.struck) {
        this.open();
        return { kind: 'back' };
      }
      this.page = this.page === 'player' ? 'players' : 'home';
    }
    return null;
  }
}
