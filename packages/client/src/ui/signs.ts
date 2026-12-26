/**
 * What the game's words are written on: Australian road signs.
 *
 * The one thing everybody knows about kangaroos and roads is a yellow diamond with one on it, so every
 * menu, on a screen and in a headset, is signs. The colours are the road's own and mean what they
 * mean there, which is why a player can find a button before reading it: yellow is the warning that
 * there are kangaroos about (play), green points somewhere (a mode, a room, a friend), brown is where
 * a visitor stops (the shop, the wardrobe, crates), white states a rule (settings), red is a stop.
 *
 * The type is Overpass, drawn from the alphabet road signs are lettered in (SIL Open Font License).
 */
export const SIGN = {
  yellow: '#f5b800',
  ink: '#15120d',
  green: '#0a5c43',
  greenLit: '#0e7a59',
  brown: '#5b3517',
  brownLit: '#7a4a22',
  white: '#f4f4ef',
  red: '#b4281b',
  redLit: '#d23a2a',
  /** The road: behind a screen of signs. */
  asphalt: '#1d1c1a',
  slab: '#2a2926',
  line: '#4a4843',
} as const;

export const SIGN_FONT = 'Overpass, "Highway Gothic", Arial, sans-serif';

/** Which sign a thing is written on. */
export type SignKind = 'warn' | 'go' | 'stop' | 'visit' | 'rule';

/** For a canvas, which takes a font without waiting for it: the file, once, before the first panel is drawn. */
export function loadSignFont(): Promise<void> {
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  if (!fonts) return Promise.resolve();
  return Promise.all([fonts.load(`800 40px ${SIGN_FONT}`), fonts.load(`800 40px ${SIGN_FONT}`, 'ğşİ')]).then(
    () => undefined,
    () => undefined,
  );
}

/** A plate: its colour to the edge, and the line a road sign has just inside it. */
export function plate(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string, line: string | null, radius = 10, inset = 5): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
  if (!line) return;
  ctx.strokeStyle = line;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(x + inset, y + inset, w - inset * 2, h - inset * 2, Math.max(1, radius - inset));
  ctx.stroke();
}
