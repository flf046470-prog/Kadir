import type { CrateRarity } from '@kc/core';
import type { CrateBeat } from '../render/CrateReveal.js';

/** One sound in a beat: a tone or a band of noise that starts, swells and dies away. */
export interface SoundPart {
  kind: 'noise' | 'sine' | 'triangle';
  /** Seconds after the beat. */
  at: number;
  from: number;
  to: number;
  level: number;
  attack: number;
  decay: number;
  q?: number;
}

/** Semitones over G3 for what came out: two notes for coins, a whole rising chord for a legendary. */
const CHORDS: Readonly<Record<CrateRarity, readonly number[]>> = {
  common: [0, 7],
  rare: [0, 4, 7, 12],
  epic: [0, 4, 7, 11, 14, 19],
  legendary: [0, 4, 7, 12, 16, 19, 24, 28],
};
const note = (semitones: number): number => 196 * 2 ** (semitones / 12);

/** Wood struck: a knock with no pitch to speak of, and the hollow of the box under it. */
const knock = (at: number, weight: number, pitch: number): SoundPart[] => [
  { kind: 'noise', at, from: 900 * pitch, to: 260 * pitch, level: 0.3 * weight, attack: 0.002, decay: 0.07, q: 1.4 },
  { kind: 'sine', at, from: 128 * pitch, to: 74 * pitch, level: 0.42 * weight, attack: 0.003, decay: 0.16 },
  { kind: 'triangle', at: at + 0.004, from: 312 * pitch, to: 270 * pitch, level: 0.08 * weight, attack: 0.002, decay: 0.06 },
];

/** What a beat of a crate opening sounds like. */
export function crateSound(beat: CrateBeat, rarity: CrateRarity): SoundPart[] {
  switch (beat) {
    case 'land':
      return [...knock(0, 1, 0.8), ...knock(0.24, 0.35, 0.95), { kind: 'noise', at: 0.01, from: 420, to: 120, level: 0.12, attack: 0.02, decay: 0.4, q: 0.6 }];
    case 'rock':
      // From edge to edge and back, each lighter than the last, with the thing inside it stirring.
      return [...knock(0, 0.6, 1.1), ...knock(0.11, 0.45, 1.25), ...knock(0.21, 0.32, 1.12), { kind: 'sine', at: 0, from: 220, to: 330, level: 0.03, attack: 0.25, decay: 0.3 }];
    case 'burst':
      return [
        ...knock(0, 1, 1.3),
        { kind: 'noise', at: 0, from: 500, to: 5200, level: 0.24, attack: 0.03, decay: 0.55, q: 0.7 },
        { kind: 'sine', at: 0, from: 92, to: 38, level: 0.5, attack: 0.004, decay: 0.5 },
        // Shavings coming down.
        ...[0.35, 0.47, 0.66].map((at): SoundPart => ({ kind: 'noise', at, from: 2600, to: 1500, level: 0.03, attack: 0.002, decay: 0.04, q: 3 })),
      ];
    case 'shown': {
      const chord = CHORDS[rarity];
      const step = rarity === 'legendary' ? 0.085 : 0.07;
      return chord.flatMap((semitones, i): SoundPart[] => {
        const f = note(semitones);
        const ring = 0.9 + chord.length * 0.16;
        return [
          { kind: 'triangle', at: i * step, from: f, to: f, level: 0.11, attack: 0.012, decay: ring },
          { kind: 'sine', at: i * step, from: f * 2, to: f * 2, level: 0.05, attack: 0.008, decay: ring * 0.7 },
        ];
      });
    }
  }
}
