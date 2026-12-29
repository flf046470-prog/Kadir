import { stanceEyeHeight } from '@kc/core';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HAND_ORDER, PANEL_ORDER } from '../render/order.js';
import type { Renderer } from '../render/Renderer.js';
import { panelHeight, VRMenu } from './VRPanels.js';

/** Half of a panel's height, m, as it is drawn. */
const HALF = 0.675;

describe('a panel in a headset', () => {
  it('stands clear of the ground, whoever is looking at it', () => {
    // The ground is brought up to the arms, and at one height for everybody the lowest rows were in it.
    for (const eye of [1.1, 1.2, 1.4, 1.634, 1.77, 1.9]) {
      const ground = eye - stanceEyeHeight(eye);
      expect(panelHeight(ground) - HALF, `eyes at ${eye} m`).toBeGreaterThan(ground);
      // And is not looked up at: its middle is no more than a hand over the eyes.
      expect(panelHeight(ground) - eye, `eyes at ${eye} m`).toBeLessThan(0.26);
    }
  });

  it('is behind the hands that point at it, and over all the rest', () => {
    expect(PANEL_ORDER).toBeGreaterThan(1000); // the sky's, which is the last of the world
    expect(HAND_ORDER).toBeGreaterThan(PANEL_ORDER);
  });
});

/** A menu with no browser under it: its canvases, its hands, and what was chosen. */
function build() {
  const pages: { width: number; height: number; drawn: number }[] = [];
  vi.stubGlobal('document', {
    createElement: () => {
      const page = { width: 0, height: 0, drawn: 0, getContext: () => ctx };
      const ctx = new Proxy({}, { get: (_, key) => (key === 'measureText' ? () => ({ width: 1 }) : () => void page.drawn++), set: () => true });
      pages.push(page);
      return page;
    },
  });
  const hands = [new THREE.Group(), new THREE.Group()];
  const renderer = { rig: new THREE.Group(), renderer: { xr: { getController: (i: number) => hands[i] } } } as unknown as Renderer;
  const chosen: string[] = [];
  const menu = new VRMenu({ renderer, onSelect: (id: string) => chosen.push(id) } as ConstructorParameters<typeof VRMenu>[0]);
  return { menu, pages, hands, chosen };
}

describe('a panel nobody is looking at', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps no picture of itself, and has one again when it is shown', () => {
    const { menu, pages } = build();
    const page = pages[0]!;
    menu.setContent('Play', '', [{ id: 'go', label: 'Go' }]);
    expect([page.width, page.height, page.drawn]).toEqual([1, 1, 0]);
    menu.show();
    expect(page.width * page.height).toBeGreaterThan(500_000);
    expect(page.drawn, 'and it is not a blank one').toBeGreaterThan(5);
    menu.hide();
    expect([page.width, page.height]).toEqual([1, 1]);
  });
});

describe('a trigger pulled on a panel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is one press for 300 ms, whichever hand it was, and only on what that hand points at', () => {
    const { menu, hands, chosen } = build();
    let now = 100_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    menu.setContent('Play', '', [{ id: 'go', label: 'Go' }]);
    menu.show();
    const point = (at: [number, number]) => ((menu as unknown as { hovered: number[] }).hovered = at);
    const pull = (hand: number) => hands[hand]!.dispatchEvent({ type: 'selectstart' } as never);
    point([0, -1]);
    pull(1);
    expect(chosen, 'the other hand points at nothing').toEqual([]);
    pull(0);
    now += 290;
    point([0, 0]);
    pull(0);
    pull(1);
    expect(chosen).toEqual(['go']);
    now += 20;
    pull(1);
    expect(chosen).toEqual(['go', 'go']);
  });
});
