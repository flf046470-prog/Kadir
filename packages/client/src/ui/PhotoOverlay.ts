import { activeInput } from '../platform/activeInput.js';
import { el } from './dom.js';

const KEYS = 'Mouse: turn · W/S: nearer, further · A/D: frame · E/Q: zoom · Space: take · O: leave';
const PAD = 'Right stick: turn · Left stick: distance, framing · RB/LB: zoom · A / Cross: take · B / Circle: leave';

/** The one line of help over photo mode. Page, not canvas, so it is never in the picture. */
export class PhotoOverlay {
  readonly element = el('div', { class: 'kc-photo kc-hidden' });
  private readonly status = el('div', { class: 'kc-photo-status' });
  private readonly help = el('div', { class: 'kc-photo-help' });

  constructor() {
    this.status.setAttribute('role', 'status');
    this.element.append(this.status, this.help);
  }

  show(live: boolean): void {
    this.help.textContent = activeInput() === 'pad' ? PAD : KEYS;
    // Offline the round waits; online it does not, and somebody standing still ought to know.
    this.status.textContent = live ? 'Photo mode — the round goes on around you' : 'Photo mode';
    this.element.classList.remove('kc-hidden');
  }

  hide(): void {
    this.element.classList.add('kc-hidden');
  }

  say(text: string): void {
    this.status.textContent = text;
  }
}
