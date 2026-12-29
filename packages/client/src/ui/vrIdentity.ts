import type { VrButton } from './VRPanels.js';

const COLUMNS = 6;
/** Every way a name is ever spelled in a headset. The server cleans up what it is sent, as it does for a keyboard. */
const KEYS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'];
export const NAME_LENGTH = 16;

const HUES = 6;
const SHADES = [
  { s: 0.85, l: 0.72 },
  { s: 0.85, l: 0.55 },
  { s: 0.8, l: 0.4 },
  { s: 0.7, l: 0.24 },
  { s: 0.35, l: 0.5 },
];
const GREYS = [0.95, 0.75, 0.55, 0.35, 0.18, 0.05];

/** Thirty-six colours to point at: six hues, twice round, in shades down the panel, and greys. */
export const SWATCHES: readonly string[] = [
  ...SHADES.flatMap(({ s, l }, row) => Array.from({ length: HUES }, (_, i) => hslHex((i + (row % 2) * 0.5) / HUES, s, l))),
  ...GREYS.map((l) => hslHex(0, 0, l)),
];

/** A player's name and colour, set without taking the headset off. */
export class VrIdentity {
  private page: 'name' | 'colour' = 'colour';
  name = '';

  open(name: string): void {
    this.page = 'colour';
    this.name = name;
  }

  content(colour: string | undefined): { title: string; subtitle: string; buttons: VrButton[]; columns: number } {
    if (this.page === 'colour') {
      return {
        title: this.name || 'You',
        subtitle: 'Pick a colour for your coat',
        columns: COLUMNS,
        buttons: [
          ...SWATCHES.map((hex) => ({ id: `colour:${hex}`, label: hex === colour ? '✓' : '', swatch: hex })),
          { id: 'name', label: 'Name' },
          { id: 'back', label: 'Back' },
        ],
      };
    }
    return {
      title: this.name || '_',
      subtitle: `Spell your name — up to ${NAME_LENGTH} letters`,
      columns: COLUMNS,
      buttons: [
        ...KEYS.map((key) => ({ id: `key:${key}`, label: this.capital ? key : key.toLowerCase() })),
        { id: 'space', label: '␣' },
        { id: 'rub', label: '⌫' },
        { id: 'save', label: 'OK', disabled: this.name.trim() === '' },
        { id: 'colours', label: 'Back' },
      ],
    };
  }

  /** The next letter starts a word. */
  private get capital(): boolean {
    return this.name === '' || this.name.endsWith(' ');
  }

  /** What to do about a button, or null if it only changed what is on the panel. */
  choose(id: string): { kind: 'colour'; colour: string } | { kind: 'name'; name: string } | { kind: 'back' } | null {
    if (id.startsWith('colour:')) return { kind: 'colour', colour: id.slice(7) };
    if (id === 'back') return { kind: 'back' };
    if (id === 'name') this.page = 'name';
    else if (id === 'colours') this.page = 'colour';
    else if (id === 'rub') this.name = this.name.slice(0, -1);
    else if (id === 'save') {
      this.page = 'colour';
      return { kind: 'name', name: this.name.trim() };
    } else if (this.name.length < NAME_LENGTH) {
      if (id === 'space' && this.name !== '') this.name += ' ';
      else if (id.startsWith('key:')) this.name += this.capital ? id.slice(4) : id.slice(4).toLowerCase();
    }
    return null;
  }
}

function hslHex(h: number, s: number, l: number): string {
  const channel = (n: number): string => {
    const k = (n + h * 12) % 12;
    const value = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}
