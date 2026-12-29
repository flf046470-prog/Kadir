import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Splash, painted } from './Splash.js';

/** The two things a splash touches: its class list and its line of text. */
function element() {
  const classes = new Set<string>();
  const line = { text: '', replaceChildren: (text: string) => void (line.text = text) };
  return {
    line,
    classes,
    classList: { add: (c: string) => void classes.add(c), remove: (c: string) => void classes.delete(c), contains: (c: string) => classes.has(c) },
    querySelector: (what: string) => (what === 'p' ? line : null),
  };
}

const asElement = (e: ReturnType<typeof element>): HTMLElement => e as unknown as HTMLElement;

describe('the loading screen', () => {
  const frames: (() => void)[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    frames.length = 0;
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const drawFrame = async (): Promise<void> => {
    for (const run of frames.splice(0)) run();
    await Promise.resolve();
    await Promise.resolve();
  };

  it('is on the glass before what it covers begins: not until the frame after the one that draws it', async () => {
    const e = element();
    e.classes.add('kc-gone');
    const splash = new Splash(asElement(e));
    let up = false;
    void splash.show('Building the world…').then(() => (up = true));
    expect(splash.shown).toBe(true);
    expect(e.line.text).toBe('Building the world…');
    await drawFrame();
    expect(up).toBe(false);
    await drawFrame();
    expect(up).toBe(true);
    splash.hide();
    expect(splash.shown).toBe(false);
  });

  it('does not wait for ever in a tab that is drawing nothing', async () => {
    let done = false;
    void painted().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
  });

  it('is nothing at all on a page without one', async () => {
    const splash = new Splash(null);
    const shown = splash.show('Loading…');
    await vi.advanceTimersByTimeAsync(300);
    await shown;
    expect(splash.shown).toBe(false);
    expect(() => splash.hide()).not.toThrow();
  });
});
