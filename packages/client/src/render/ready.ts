/** A driver that never says a shader is ready is not waited for longer than this. */
export const READY_LIMIT_MS = 10_000;
/** How often to ask. */
const ASK_EVERY_MS = 10;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wait until everything in the set is ready, asking rather than blocking, and give up after a while:
 * a thing that is not ready by then is waited for by whoever uses it, as it would have been anyway.
 * True when all of it was.
 */
export async function untilReady<T>(
  waiting: Iterable<T>,
  ready: (item: T) => boolean,
  { now = () => performance.now(), wait = sleep, limitMs = READY_LIMIT_MS }: { now?: () => number; wait?: (ms: number) => Promise<void>; limitMs?: number } = {},
): Promise<boolean> {
  let left = [...waiting];
  const until = now() + limitMs;
  for (;;) {
    left = left.filter((item) => !ready(item));
    if (left.length === 0) return true;
    if (now() >= until) return false;
    await wait(ASK_EVERY_MS);
  }
}
