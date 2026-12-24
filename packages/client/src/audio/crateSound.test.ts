import { CRATE_RARITIES } from '@kc/core';
import { describe, expect, it } from 'vitest';
import type { CrateBeat } from '../render/CrateReveal.js';
import { crateRecordings, crateSound } from './crateSound.js';

describe('what a crate sounds like', () => {
  it('has something for every beat, none of it over full level or outside hearing', () => {
    for (const rarity of CRATE_RARITIES) {
      for (const beat of ['lit', 'rock', 'burst', 'shown'] as CrateBeat[]) {
        const parts = crateSound(beat, rarity);
        expect(parts.length, beat).toBeGreaterThan(0);
        const edges = parts.flatMap((p) => [p.at, p.at + p.attack + p.decay]);
        // The loudest it can be at once: every part that is sounding, at its peak.
        for (const t of edges) expect(parts.filter((p) => p.at <= t && t < p.at + p.attack + p.decay).reduce((sum, p) => sum + p.level, 0), `${rarity} ${beat}`).toBeLessThan(1.7);
        for (const p of parts) for (const f of [p.from, p.to]) expect(f > 30 && f < 12_000, `${beat} ${f}`).toBe(true);
      }
    }
  });

  it('has recordings for all but the chord, and coins only where coins came out', () => {
    for (const beat of ['lit', 'rock', 'burst'] as CrateBeat[]) expect(crateRecordings(beat, false).length, beat).toBeGreaterThan(0);
    expect(crateRecordings('shown', true)).toEqual([]);
    const heard = (coins: boolean) => crateRecordings('burst', coins).some((r) => r.family === 'coins');
    expect([heard(true), heard(false)]).toEqual([true, false]);
  });

  it('makes more of a rarer thing', () => {
    const notes = CRATE_RARITIES.map((r) => crateSound('shown', r).length);
    expect(notes).toEqual(notes.toSorted((a, b) => a - b));
    expect(new Set(notes).size).toBe(4);
  });
});
