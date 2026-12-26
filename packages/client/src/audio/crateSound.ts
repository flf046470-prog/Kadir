import type { CrateRarity } from '@kc/core';
import type { CrateBeat } from '../render/CrateReveal.js';
import type { SampleFamily } from './samples.js';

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

/** A recording in a beat. Slower is heavier: these are doors, and this is an oak chest. */
export interface CrateRecording {
  family: SampleFamily;
  at: number;
  level: number;
  rate: number;
}

/** What a beat is made of where the recordings have arrived; nothing for the last one, which is only the chord. */
export function crateRecordings(beat: CrateBeat, coins: boolean): CrateRecording[] {
  switch (beat) {
    case 'lit':
      return [{ family: 'lantern', at: 0, level: 0.5, rate: 0.9 }];
    case 'rock':
      return [
        { family: 'knock', at: 0, level: 0.75, rate: 0.72 },
        { family: 'latch', at: 0.09, level: 0.16, rate: 0.8 },
        { family: 'knock', at: 0.14, level: 0.3, rate: 0.84 },
      ];
    case 'burst':
      return [
        { family: 'latch', at: 0, level: 0.7, rate: 0.75 },
        { family: 'lid', at: 0.05, level: 0.5, rate: 0.7 },
        // The lid on its stays.
        { family: 'knock', at: 0.42, level: 0.8, rate: 0.62 },
        ...(coins ? [0.2, 0.55, 0.95].map((at, i): CrateRecording => ({ family: 'coins', at, level: 0.7 - i * 0.18, rate: 1 - i * 0.06 })) : []),
      ];
    case 'shown':
      return [];
  }
}

/** What a beat of a crate opening sounds like without them, and the chord at its end. */
export function crateSound(beat: CrateBeat, rarity: CrateRarity): SoundPart[] {
  switch (beat) {
    case 'lit':
      // The lantern coming up: its glass, and the flame taking.
      return [{ kind: 'triangle', at: 0, from: 2300, to: 2150, level: 0.05, attack: 0.002, decay: 0.09 }, { kind: 'noise', at: 0.04, from: 420, to: 900, level: 0.08, attack: 0.05, decay: 0.35, q: 0.6 }];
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
