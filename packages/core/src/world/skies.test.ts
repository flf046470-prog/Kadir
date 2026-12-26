import { describe, expect, it } from 'vitest';
import { listLevels } from './index.js';
import { asSkyMoment, skyAt } from './skies.js';

describe('skies', () => {
  it('open every map by day, come round to night, and rain or snow only where it would', () => {
    for (const { id } of listLevels()) {
      const seen = Array.from({ length: 10 }, (_, i) => skyAt(id, i));
      expect(seen[0], id).toBe('day');
      expect(seen, id).toContain('night');
      expect(seen, id).toContain('sunset');
      expect(seen.includes('rain'), id).toBe(id === 'jungle-world');
      expect(seen.includes('snow'), id).toBe(id === 'glacier-world');
    }
    expect(skyAt('no-such-map', 7)).toBe('day');
  });

  it('are dark for the bunyip, whatever the round', () => {
    expect(new Set([0, 1, 2, 3].map((r) => skyAt('outback-station', r, 'bunyip')))).toEqual(new Set(['night']));
  });

  it('are day when what the server said means nothing here', () => {
    for (const bad of [undefined, null, 'hail', 3]) expect(asSkyMoment(bad)).toBe('day');
    expect(asSkyMoment('rain')).toBe('rain');
  });
});
