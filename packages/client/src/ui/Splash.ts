/**
 * What stands on a flat screen while the page can draw nothing else: a kangaroo hopping on the spot,
 * and a line saying what is being waited for.
 *
 * Building a map and compiling its shaders holds the page's one thread for seconds. Pressing Start
 * left the name screen standing there, dead, until it was over, and somebody coming back to the game
 * looked at an empty dark page: a game that does not open. The markup and the animation are in
 * `index.html`, up before any of this code has arrived.
 */
export class Splash {
  private readonly line: HTMLElement | null;

  constructor(private readonly element: HTMLElement | null) {
    this.line = element?.querySelector('p') ?? null;
  }

  /** Up, saying this, and on the glass by the time it resolves: what follows may hold the page up. */
  async show(text: string): Promise<void> {
    this.line?.replaceChildren(text);
    this.element?.classList.remove('kc-gone');
    await painted();
  }

  hide(): void {
    this.element?.classList.add('kc-gone');
  }

  get shown(): boolean {
    return this.element !== null && !this.element.classList.contains('kc-gone');
  }
}

/** How long to wait for a frame from a page that may not be getting any (a tab in the background). */
const NO_FRAME_MS = 250;

/**
 * What is on the page now has been drawn. The second of two frames: the first is asked for before the
 * change is drawn and runs just ahead of it.
 */
export function painted(frame: (run: () => void) => unknown = requestAnimationFrame): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, NO_FRAME_MS);
    frame(() =>
      frame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });
}
