import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { joinRefusal } from './refusals.js';

describe('being refused a room', () => {
  /** Every reason `RoomManager.matchmake` can give, read out of the server itself. */
  const reasons = [
    ...new Set(
      [...readFileSync(new URL('../../../server/src/rooms.ts', import.meta.url), 'utf8').matchAll(/return \{ error: '([\w-]+)' \}/g)].map((m) => m[1]!),
    ),
  ].filter((r) => r !== 'kicked');

  it('has words for every reason the server gives', () => {
    expect(reasons).toContain('not-found');
    expect(reasons.length).toBeGreaterThanOrEqual(4);
    for (const reason of reasons) {
      const text = joinRefusal('full', reason);
      expect(text, reason).toMatch(/^[A-Z].*\.$/);
      expect(text, reason).not.toContain(reason === 'full' ? '(full)' : reason);
    }
  });

  it('passes on a sentence the server wrote, and never leaves a refusal without one', () => {
    const removed = 'A moderator removed you from this room. Try again in a few minutes.';
    expect(joinRefusal('kicked', removed)).toBe(removed);
    expect(joinRefusal('teapot', 'teapot')).toBe('The server would not let you in (teapot).');
  });
});
