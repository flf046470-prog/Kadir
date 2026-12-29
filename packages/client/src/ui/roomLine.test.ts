import { describe, expect, it } from 'vitest';
import { roomLine } from './roomLine.js';

describe('the room line', () => {
  it('counts people and bots apart, and says nothing of bots where there are none', () => {
    expect(roomLine('KANG-7K2P', false, 1, 5)).toBe('KANG-7K2P · 1 player · 5 bots');
    expect(roomLine('KANG-7K2P', false, 5, 1)).toBe('KANG-7K2P · 5 players · 1 bot');
    expect(roomLine('KANG-7K2P', true, 2, 0)).toBe('KANG-7K2P (private) · 2 players');
  });
});
