import type { ReportReason } from '@kc/core';
import type { SafetyAction, SafetyPlayer } from '../game/GameClient.js';
import type { VrButton } from './VRPanels.js';

export interface PeopleView {
  /** Nearest first: whoever is bothering somebody is seldom at the far end of the map. */
  players: readonly SafetyPlayer[];
  /** As the player may see it: a name, or "Player 3" on a stream. */
  who(id: string, name: string): string;
}

/** A name and three things to do about it. */
export const PEOPLE_COLUMNS = 4;
const PAGE = 6;
/** How long a report waits to be told what it was for before it goes without. */
export const REPORT_WAITS = 8;

const REASONS: readonly [ReportReason, string][] = [
  ['voice-abuse', 'What they say'],
  ['harassment', 'Bullying'],
  ['cheating', 'Cheating'],
  ['inappropriate-name', 'Their name'],
  ['griefing', 'Spoiling the game'],
  ['other', 'Something else'],
];

/**
 * Who is here, and mute, block and report beside each name.
 *
 * All three were only ever on the page, so a headset had to come off to stop hearing somebody. From the
 * menu a snap opens it is two presses: "Players here", then the button. A report is made by the second one;
 * what for is asked after, and it goes without an answer if none comes.
 */
export class People {
  private from = 0;
  private reporting: { id: string; name: string; waited: number } | null = null;

  open(): void {
    this.from = 0;
  }

  content({ players, who }: PeopleView): { title: string; subtitle: string; buttons: VrButton[]; columns: number } {
    if (this.reporting) {
      return {
        title: `${this.reporting.name} is reported`,
        subtitle: 'What was it? You can also leave it at that.',
        buttons: [...REASONS.map(([id, label]) => ({ id: `why:${id}`, label })), { id: 'back', label: 'Done' }],
        columns: 1,
      };
    }
    const at = this.from < players.length ? this.from : 0;
    const rows = players.slice(at, at + PAGE).flatMap((p): VrButton[] => [
      { id: `name:${p.id}`, label: who(p.id, p.name), disabled: true },
      { id: `${p.muted ? 'unmute' : 'mute'}:${p.id}`, label: p.muted ? 'Unmute' : 'Mute', disabled: p.blocked },
      { id: `${p.blocked ? 'unblock' : 'block'}:${p.id}`, label: p.blocked ? 'Unblock' : 'Block', sign: 'warn' },
      { id: `report:${p.id}`, label: 'Report', sign: 'stop' },
    ]);
    return {
      title: 'Players here',
      subtitle: players.length === 0 ? 'Only bots are here with you.' : 'Mute: you stop hearing them. Block: no voice, chat or invitations from them.',
      buttons: [...rows, { id: 'back', label: 'Back' }, ...(players.length > PAGE ? [{ id: `more:${at + PAGE < players.length ? at + PAGE : 0}`, label: 'More' }] : [])],
      columns: PEOPLE_COLUMNS,
    };
  }

  choose(pressed: string, view: PeopleView): SafetyAction | { kind: 'back' } | null {
    const cut = pressed.indexOf(':');
    const what = cut < 0 ? pressed : pressed.slice(0, cut);
    const rest = cut < 0 ? '' : pressed.slice(cut + 1);
    switch (what) {
      case 'mute':
      case 'unmute':
      case 'block':
      case 'unblock':
        return { kind: what, id: rest };
      case 'report': {
        const player = view.players.find((p) => p.id === rest);
        if (player) this.reporting = { id: rest, name: view.who(rest, player.name), waited: 0 };
        return null;
      }
      case 'why':
        return this.send(rest as ReportReason);
      case 'more':
        this.from = Number(rest) || 0;
        return null;
      case 'back':
        return this.send('other') ?? { kind: 'back' };
      default:
        return null;
    }
  }

  /** A report nobody has said anything more about, once it has waited long enough; at once if the panel is shut. */
  late(dt: number, shut: boolean): SafetyAction | null {
    if (!this.reporting) return null;
    this.reporting.waited += dt;
    return shut || this.reporting.waited >= REPORT_WAITS ? this.send('other') : null;
  }

  private send(reason: ReportReason): SafetyAction | null {
    if (!this.reporting) return null;
    const { id } = this.reporting;
    this.reporting = null;
    return { kind: 'report', id, reason };
  }
}
