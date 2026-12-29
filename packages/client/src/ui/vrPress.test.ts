import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Renderer } from '../render/Renderer.js';
import { hungFor, sidePlace, VRMenu } from './VRPanels.js';

/** A panel in a room with two controllers, and no canvas: what is pressed does not depend on how it is drawn. */
function room() {
  const controllers = [new THREE.Group(), new THREE.Group()];
  const rig = new THREE.Group();
  rig.add(...controllers);
  // The eyes this high hang a panel's middle at 1.35 m.
  const eyes = new THREE.PerspectiveCamera();
  eyes.position.y = 1.57;
  const renderer = { rig, groundInRoom: 0, renderer: { xr: { getCamera: () => eyes, getController: (i: number) => controllers[i], getHand: () => ({ joints: {} }) } } } as unknown as Renderer;
  /** Point a hand at a height in the room on the panel straight ahead, or away from it. */
  const point = (hand: number, y: number | null): void => {
    const c = controllers[hand]!;
    c.position.set(0, y ?? 1.3, 0);
    c.rotation.set(0, y === null ? Math.PI : 0, 0);
    rig.updateMatrixWorld(true);
  };
  const pull = (hand: number): void => {
    (controllers[hand] as unknown as THREE.EventDispatcher<{ selectstart: object }>).dispatchEvent({ type: 'selectstart' });
  };
  return { renderer, controllers, eyes, point, pull };
}

const rows = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }, { id: 'off', label: 'Off', disabled: true }];
/** Rows are 68 px of a 660 px panel 1.35 m high, from 132 px down, its middle at 1.35 m. */
const at = (row: number): number => 1.35 + 0.675 - ((132 + 68 * (row + 0.5)) / 660) * 1.35;

describe('a sign on a panel', () => {
  let now = 0;
  beforeEach(() => {
    now += 10_000;
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    VRMenu.onPress = null;
  });

  function open() {
    const pressed: string[] = [];
    const hands: number[] = [];
    const place = room();
    const menu = new VRMenu({ renderer: place.renderer, onSelect: (id) => pressed.push(id) });
    VRMenu.onPress = (hand) => hands.push(hand);
    menu.setContent('Panel', '', rows);
    menu.show();
    return { ...place, menu, pressed, hands };
  }

  it('is pressed by the hand that points at it, and not by the other', () => {
    const { menu, point, pull, pressed, hands } = open();
    point(0, null);
    point(1, at(0));
    menu.update();
    pull(0);
    expect(pressed).toEqual([]);
    pull(1);
    expect(pressed).toEqual(['one']);
    expect(hands).toEqual([1]);
  });

  it('is the one each hand is on, with both on the panel', () => {
    const { menu, point, pull, pressed, hands } = open();
    point(0, at(1));
    point(1, at(0));
    menu.update();
    pull(0);
    now += 400;
    pull(1);
    expect(pressed).toEqual(['two', 'one']);
    expect(hands).toEqual([0, 1]);
  });

  it('is pressed once by two presses within 300 ms, on whichever panel the second lands', () => {
    const { menu, renderer, point, pull, pressed } = open();
    const next: string[] = [];
    const other = new VRMenu({ renderer, onSelect: (id) => next.push(id) });
    other.setContent('Other', '', rows);
    other.show();
    point(0, null);
    point(1, at(0));
    menu.update();
    other.update();
    // One trigger reaches every panel that is up.
    pull(1);
    expect([pressed, next]).toEqual([['one'], []]);
    now += 299;
    pull(1);
    expect(pressed).toEqual(['one']);
    now += 1;
    pull(1);
    expect(pressed).toEqual(['one', 'one']);
  });

  it('gives no knock where nothing was pressed', () => {
    const { menu, point, pull, pressed, hands } = open();
    point(0, null);
    point(1, at(2));
    menu.update();
    pull(1);
    expect([pressed, hands]).toEqual([[], []]);
  });

  it('forgets what was pointed at while it was away, and a hand that is not tracked', () => {
    const { menu, controllers, point, pull, pressed } = open();
    point(0, null);
    point(1, at(0));
    menu.update();
    menu.hide();
    menu.show();
    pull(1);
    expect(pressed).toEqual([]);
    controllers[1]!.visible = false;
    menu.update();
    expect(menu.hoveredId).toBeNull();
  });
});

describe('where the panels hang', () => {
  let now = 1e6;
  beforeEach(() => {
    now += 10_000;
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const height = (menu: VRMenu): number => (menu.group.children[0] as THREE.Mesh).position.y;

  it('is by the eyes as the first of them opens, and stays when the player ducks or another opens', () => {
    const { renderer, eyes } = room();
    const [first, second] = [new VRMenu({ renderer, onSelect: () => undefined }), new VRMenu({ renderer, onSelect: () => undefined })];
    eyes.position.y = 1.2;
    first.show();
    first.update();
    expect(height(first)).toBeCloseTo(hungFor(1.2));
    eyes.position.y = 1.7;
    now += 5000;
    first.update();
    expect(height(first)).toBeCloseTo(hungFor(1.2));
    first.hide();
    second.show();
    second.update();
    expect(height(second)).toBeCloseTo(hungFor(1.2));
    second.hide();
    now += 5000;
    first.show();
    first.update();
    expect(height(first)).toBeCloseTo(hungFor(1.7));
  });

  it('waits for the first pose, and leaves nobody a panel over their head or at their feet', () => {
    const { renderer, eyes } = room();
    const menu = new VRMenu({ renderer, onSelect: () => undefined });
    eyes.position.y = 0;
    menu.show();
    menu.update();
    eyes.position.y = 1.4;
    menu.update();
    expect(height(menu)).toBeCloseTo(hungFor(1.4));
    expect(hungFor(0.5)).toBeGreaterThanOrEqual(0.8);
    expect(hungFor(2.6)).toBeLessThanOrEqual(1.75);
  });

  it('puts one to each side, clear of the middle one and turned to the player', () => {
    for (const side of ['left', 'right'] as const) {
      const { x, z, turn } = sidePlace(side);
      const facing = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
      const home = new THREE.Vector3(-x, 0, -z).normalize();
      expect(Math.sign(x)).toBe(side === 'left' ? -1 : 1);
      expect(facing.angleTo(home)).toBeLessThan(0.1);
      expect(Math.abs(turn)).toBeCloseTo((35 * Math.PI) / 180);
      // Its inner edge against the outer edge of the one in the middle.
      expect(Math.abs(x) - Math.cos(turn) * 0.35).toBeGreaterThan(1.05 / 2);
    }
  });

  it('brings its neighbours with it and takes them away, and draws one line from a hand', () => {
    const { renderer, controllers } = room();
    const [home, left] = [new VRMenu({ renderer, onSelect: () => undefined }), new VRMenu({ renderer, side: 'left', onSelect: () => undefined })];
    home.beside.push(left);
    home.show();
    expect(left.isVisible).toBe(true);
    expect(controllers[0]!.children.filter((line) => line.visible)).toHaveLength(1);
    home.hide();
    expect(left.isVisible).toBe(false);
    expect(controllers[0]!.children.filter((line) => line.visible)).toHaveLength(0);
  });
});
