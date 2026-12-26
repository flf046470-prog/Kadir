import { describe, expect, it } from 'vitest';
import { READY_LIMIT_MS, untilReady } from './ready.js';

/** A clock that only moves when somebody waits. */
function clock() {
  let t = 0;
  return { now: () => t, wait: (ms: number) => Promise.resolve(void (t += ms)) };
}

describe('waiting for shaders', () => {
  it('waits for the last of them, and asks no more once one has said yes', async () => {
    const time = clock();
    const asked = new Map<string, number>();
    const readyAt: Record<string, number> = { bark: 0, rock: 40, water: 90 };
    const ok = await untilReady(
      Object.keys(readyAt),
      (name) => {
        asked.set(name, (asked.get(name) ?? 0) + 1);
        return time.now() >= readyAt[name]!;
      },
      time,
    );
    expect(ok).toBe(true);
    expect(time.now()).toBeGreaterThanOrEqual(90);
    expect(time.now()).toBeLessThan(110);
    expect(asked.get('bark')).toBe(1);
    expect(asked.get('water')).toBeGreaterThan(asked.get('rock')!);
  });

  it('does not wait at all for nothing', async () => {
    const time = clock();
    expect(await untilReady([], () => false, time)).toBe(true);
    expect(time.now()).toBe(0);
  });

  it('gives up on a driver that never answers, rather than leave the loading screen up for good', async () => {
    const time = clock();
    expect(await untilReady(['stuck'], () => false, time)).toBe(false);
    expect(time.now()).toBeGreaterThanOrEqual(READY_LIMIT_MS);
    expect(time.now()).toBeLessThan(READY_LIMIT_MS + 100);
  });
});
