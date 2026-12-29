import type { Settings } from '@kc/core';
import type { VrButton } from './VRPanels.js';

/**
 * The settings, in a headset.
 *
 * They were on the flat page only, so the player the comfort settings are for had to take the headset off
 * to find them. A row is a sentence and what it is now; the trigger moves it on to the next one, round
 * and round, so nothing here has to be dragged or typed.
 */
type Page = 'top' | 'comfort' | 'sound' | 'play' | 'delete';

/** What erasing an account costs, said before it is done. */
export const DELETE_WARNING = 'Your name, friends, coins, opals, passes, costumes and records go for good. Opals and passes that were paid for do not come back.';

interface Row {
  id: string;
  label: string;
  /** What it can be, in the words shown. */
  steps: readonly string[];
  at(s: Settings): number;
  set(s: Settings, step: number): void;
}

const LEVELS = [0, 0.25, 0.5, 0.75, 1] as const;
const nearest = (values: readonly number[], value: number): number =>
  values.reduce((best, v, i) => (Math.abs(v - value) < Math.abs(values[best]! - value) ? i : best), 0);

function choice(id: string, label: string, options: ReadonlyArray<readonly [string, (s: Settings) => boolean, (s: Settings) => void]>): Row {
  return {
    id,
    label,
    steps: options.map(([name]) => name),
    at: (s) => Math.max(0, options.findIndex(([, is]) => is(s))),
    set: (s, step) => options[step]![2](s),
  };
}

const toggle = (id: string, label: string, read: (s: Settings) => boolean, write: (s: Settings, on: boolean) => void): Row =>
  choice(id, label, [
    ['Off', (s) => !read(s), (s) => write(s, false)],
    ['On', read, (s) => write(s, true)],
  ]);

const amount = (id: string, label: string, values: readonly number[], names: readonly string[], read: (s: Settings) => number, write: (s: Settings, value: number) => void): Row => ({
  id,
  label,
  steps: names,
  at: (s) => nearest(values, read(s)),
  set: (s, step) => write(s, values[step]!),
});

const LOUD = ['Off', 'Quiet', 'Half', 'Loud', 'Full'] as const;

const PAGES: Record<Exclude<Page, 'top' | 'delete'>, { title: string; about: string; rows: readonly Row[] }> = {
  comfort: {
    title: 'Comfort',
    about: 'If you feel unwell, stop and take the headset off',
    rows: [
      choice('turn', 'Turning', [
        ...[30, 45, 90].map((angle) => [`Snap ${angle}°`, (s: Settings) => s.comfort.snapTurn && Math.abs(s.comfort.snapAngleDegrees - angle) < 8, (s: Settings) => void Object.assign(s.comfort, { snapTurn: true, snapAngleDegrees: angle })] as const),
        ...([['Smooth, slow', 90], ['Smooth, fast', 180]] as const).map(([name, speed]) => [name, (s: Settings) => !s.comfort.snapTurn && s.comfort.smoothTurnSpeed < 135 === speed < 135, (s: Settings) => void Object.assign(s.comfort, { snapTurn: false, smoothTurnSpeed: speed })] as const),
      ]),
      amount('vignette', 'Dark edges when moving', LEVELS, ['Off', 'Light', 'Medium', 'Strong', 'Strongest'], (s) => s.comfort.vignette, (s, v) => (s.comfort.vignette = v)),
      choice('walk', 'Getting about', [
        ['Arms only', (s) => s.comfort.vrLocomotion === 'arms', (s) => (s.comfort.vrLocomotion = 'arms')],
        ['Arms and stick', (s) => s.comfort.vrLocomotion === 'assisted', (s) => (s.comfort.vrLocomotion = 'assisted')],
      ]),
      toggle('seated', 'I am sitting down', (s) => s.comfort.seated, (s, on) => (s.comfort.seated = on)),
      choice('hand', 'Main hand', [
        ['Right', (s) => s.comfort.handedness === 'right', (s) => (s.comfort.handedness = 'right')],
        ['Left', (s) => s.comfort.handedness === 'left', (s) => (s.comfort.handedness = 'left')],
      ]),
      amount('grab', 'Squeeze to pick up', [0.5, 1, 2], ['Firm', 'Normal', 'Light'], (s) => s.comfort.grabSensitivity, (s, v) => (s.comfort.grabSensitivity = v)),
      amount('pulse', 'Vibration', LEVELS, ['Off', 'Weak', 'Half', 'Strong', 'Full'], (s) => s.controls.hapticStrength, (s, v) => (s.controls.hapticStrength = v)),
    ],
  },
  sound: {
    title: 'Sound and voice',
    about: 'Heard at once',
    rows: [
      amount('master', 'Everything', LEVELS, LOUD, (s) => s.audio.master, (s, v) => (s.audio.master = v)),
      amount('sfx', 'The world', LEVELS, LOUD, (s) => s.audio.sfx, (s, v) => (s.audio.sfx = v)),
      amount('music', 'Music', LEVELS, LOUD, (s) => s.audio.music, (s, v) => (s.audio.music = v)),
      amount('voice', 'Other players', LEVELS, LOUD, (s) => s.audio.voice, (s, v) => (s.audio.voice = v)),
      choice('chat', 'Voice chat', [
        ['Off', (s) => !s.voiceEnabled, (s) => (s.voiceEnabled = false)],
        ['Friends only', (s) => s.voiceEnabled && s.voiceFrom === 'friends', (s) => void Object.assign(s, { voiceEnabled: true, voiceFrom: 'friends' })],
        ['Everyone near', (s) => s.voiceEnabled && s.voiceFrom === 'everyone', (s) => void Object.assign(s, { voiceEnabled: true, voiceFrom: 'everyone' })],
      ]),
      choice('mic', 'My microphone', [
        ['While I hold talk', (s) => s.audio.micMode === 'push', (s) => (s.audio.micMode = 'push')],
        ['When I speak', (s) => s.audio.micMode !== 'push', (s) => (s.audio.micMode = 'open')],
      ]),
    ],
  },
  play: {
    title: 'Playing',
    about: 'Who you play with, and what is shown',
    rows: [
      choice('bots', 'Bots in practice', [
        ['Easy', (s) => s.botLevel === 'easy', (s) => (s.botLevel = 'easy')],
        ['Medium', (s) => s.botLevel === 'medium', (s) => (s.botLevel = 'medium')],
        ['Hard', (s) => s.botLevel === 'hard', (s) => (s.botLevel = 'hard')],
      ]),
      toggle('cross', 'Play with PC players', (s) => s.crossPlay, (s, on) => (s.crossPlay = on)),
      toggle('colour', 'Colour-blind colours', (s) => s.colorblindSafe, (s, on) => (s.colorblindSafe = on)),
      toggle('still', 'Less motion', (s) => s.reduceMotion, (s, on) => (s.reduceMotion = on)),
      toggle('stream', 'Hide names, I am streaming', (s) => s.streamerMode, (s, on) => (s.streamerMode = on)),
      toggle('crash', 'Send crash reports', (s) => s.errorReports, (s, on) => (s.errorReports = on)),
    ],
  },
};

export class VrSettings {
  private page: Page = 'top';

  open(): void {
    this.page = 'top';
  }

  content(settings: Settings): { title: string; subtitle: string; body?: string; buttons: VrButton[] } {
    if (this.page === 'delete') {
      return {
        title: 'Delete my account',
        subtitle: 'There is no way back',
        body: DELETE_WARNING,
        buttons: [
          { id: 'back', label: 'Keep it', sign: 'go' },
          { id: 'erase', label: 'Delete it for good', sign: 'stop' },
        ],
      };
    }
    if (this.page === 'top') {
      return {
        title: 'Settings',
        subtitle: 'Kept for next time',
        buttons: [
          ...(['comfort', 'sound', 'play'] as const).map((page) => ({ id: `page:${page}`, label: PAGES[page].title })),
          { id: 'arms', label: 'Arm length', sign: 'rule' },
          { id: 'recenter', label: 'Recentre view', sign: 'rule' },
          { id: 'tuning', label: 'Movement tuning, for practice', sign: 'rule' },
          { id: 'page:delete', label: 'Delete my account', sign: 'rule' },
          { id: 'back', label: 'Back' },
        ],
      };
    }
    const { title, about, rows } = PAGES[this.page];
    return {
      title,
      subtitle: about,
      buttons: [
        ...rows.map((row): VrButton => ({ id: row.id, label: row.label, value: row.steps[row.at(settings)] ?? '', sign: 'rule' })),
        { id: 'back', label: 'Back', sign: 'go' },
      ],
    };
  }

  /** A row was chosen: `changed` when a setting moved, `closed` when the panel is done with. */
  choose(id: string, settings: Settings): 'changed' | 'closed' | 'moved' | 'erase' {
    if (id === 'erase' && this.page === 'delete') return 'erase';
    if (id === 'back') {
      if (this.page === 'top') return 'closed';
      this.page = 'top';
      return 'moved';
    }
    if (id.startsWith('page:')) {
      this.page = id.slice(5) as Page;
      return 'moved';
    }
    const row = this.page === 'top' || this.page === 'delete' ? undefined : PAGES[this.page].rows.find((r) => r.id === id);
    if (!row) return 'moved';
    row.set(settings, (row.at(settings) + 1) % row.steps.length);
    return 'changed';
  }
}

/** How to play, a card at a time: words a headset's player can read standing up. */
export class VrLessons {
  private at = 0;

  open(): void {
    this.at = 0;
  }

  content(hints: ReadonlyArray<{ action: string; hint: string }>): { title: string; subtitle: string; body: string; buttons: VrButton[] } {
    const card = hints[Math.min(this.at, hints.length - 1)] ?? { action: 'How to play', hint: '' };
    const last = this.at >= hints.length - 1;
    return {
      title: card.action,
      subtitle: `How to play, ${Math.min(this.at, hints.length - 1) + 1} of ${hints.length}`,
      body: `${card.hint}.`,
      buttons: [
        { id: 'next', label: last ? 'Got it' : 'Next', sign: 'warn' },
        { id: 'before', label: 'Before', disabled: this.at === 0 },
        { id: 'drill', label: 'Try it: walk, climb, catch', sign: 'go' },
        { id: 'back', label: 'Back' },
      ],
    };
  }

  /** False once it is read to the end, or closed. */
  choose(id: string, count: number): boolean {
    if (id === 'before') this.at = Math.max(0, this.at - 1);
    else if (id === 'next' && this.at < count - 1) this.at++;
    else return false;
    return true;
  }
}
