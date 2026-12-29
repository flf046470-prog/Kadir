import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  Buttons,
  DEFAULT_SETTINGS,
  LevelBuilder,
  PhysicsWorld,
  Rand,
  SimEventQueue,
  createIntent,
  createPlayerState,
  stanceEyeHeight,
  stepPlayer,
  vec3,
} from '@kc/core';
import type { InputIntent, LocomotionContext, PlayerState, Settings } from '@kc/core';

import type { Renderer } from '../../render/Renderer.js';
import { VRInput } from './VRInput.js';

/**
 * The VR input, from the controller to the simulation.
 *
 * Two defects lived in the space between them, where neither half's own tests could see:
 *
 * - **The magnet.** `VRInput` set the Grab bits whenever a hand was squeezed. A tracked hand never
 *   reads them — `locomotion.ts` closes it on its own grip value — so the only thing they drove was
 *   the assisted climb, PC's stick climb, which grabs any wall within 1.35 m. A fist closed in the
 *   air a metre from a wall held the player there: no fall in 2 s, where the same fist falls 6 m.
 * - **The trigger was a grip.** The grip sent was the larger of the squeeze and the trigger, and the
 *   trigger is the gadget. Firing it closed the hand on whatever it was near: a hand anchored to a
 *   wall on 60 ticks of 60 while the freeze gun fired.
 *
 * So these drive the real `VRInput` over stand-ins for three.js's XR spaces and feed its intent to
 * the real `stepPlayer`. What they do not cover is a runtime: the poses here are set by hand.
 */

const DT = 1 / 60;
/** How far under the ground the room's floor is for the 1.6 m head these tests have. */
const DROP = 1.6 - stanceEyeHeight(1.6);
/** The wall's face, at x = 5.4. */
const WALL_FACE = 5.4;

function rig(): LocomotionContext {
  const b = new LevelBuilder(new Rand(1));
  b.box(vec3(0, -1, 0), vec3(60, 1, 60), 'dirt', 0, 'test');
  b.box(vec3(WALL_FACE + 0.6, 15, 0), vec3(0.6, 15, 8), 'rock', 0, 'test');
  b.spawn(vec3(0, 0.5, 0), 0, 'test', 'start');
  const level = b.build({
    id: 'grab-rig',
    name: 'grab rig',
    version: 1,
    seed: 1,
    killPlaneY: -40,
    playRadius: 300,
    ambientColor: 0,
    skyColor: 0,
    fogDensity: 0,
  });
  return { world: new PhysicsWorld(level.colliders), events: new SimEventQueue(), tick: 0, killPlaneY: level.killPlaneY };
}

type Pad = { buttons: { value: number; pressed: boolean }[]; axes: number[] };

/**
 * Enough of three.js's WebXR manager for `VRInput` to run: real groups for each controller's
 * target-ray, grip and hand spaces, parented to the rig as three.js parents them, and a camera for
 * the head. `connected` is dispatched on the controller space, as three.js does.
 */
function headset(sources: ('pad' | 'hand')[] = ['pad', 'pad']) {
  const controllers = [new THREE.Group(), new THREE.Group()];
  const grips = [new THREE.Group(), new THREE.Group()];
  const hands = [new THREE.Group(), new THREE.Group()];
  const camera = new THREE.PerspectiveCamera();
  const body = new THREE.Group();
  const renderer = {
    renderer: {
      xr: {
        isPresenting: false,
        getController: (i: number) => controllers[i],
        getControllerGrip: (i: number) => grips[i],
        getHand: (i: number) => hands[i],
        getCamera: () => camera,
      },
    },
    rig: body,
    setDisplayRate: () => {},
  } as unknown as Renderer;
  const input = new VRInput(renderer);
  const pads: (Pad | null)[] = (['left', 'right'] as const).map((handedness, i) => {
    const gamepad: Pad | null =
      sources[i] === 'pad'
        ? { buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false })), axes: [0, 0, 0, 0] }
        : null;
    controllers[i]!.dispatchEvent({ type: 'connected', data: gamepad ? { handedness, gamepad } : { handedness } } as never);
    return gamepad;
  });
  return { input, camera, body, grips, hands, pads };
}
type Headset = ReturnType<typeof headset>;

function setButton(pad: Pad | null, index: number, value: number): void {
  const button = pad!.buttons[index]!;
  button.value = value;
  button.pressed = value > 0.5;
}
const TRIGGER = 0;
const SQUEEZE = 1;

/** Close a bare hand's thumb onto its index finger (`readPinch`), or open it. */
function pinch(set: Headset, i: number, closed: boolean): void {
  const thumb = new THREE.Object3D();
  const index = new THREE.Object3D();
  index.position.set(closed ? 0.01 : 0.08, 0, 0);
  Object.assign(set.hands[i]!, { joints: { 'thumb-tip': thumb, 'index-finger-tip': index } });
}

function settingsWith(comfort: Partial<Settings['comfort']>): Settings {
  return { ...DEFAULT_SETTINGS, comfort: { ...DEFAULT_SETTINGS.comfort, ...comfort } };
}

/**
 * One frame: the headset at the player's body facing `yaw`, each hand at a body-local
 * `[right, up, forward]`, then `updateTracking` and `sample` as `GameClient` calls them.
 */
function frame(set: Headset, player: PlayerState, yaw: number, hands: [number, number, number][], settings: Settings): InputIntent {
  const { x, y, z } = player.position;
  set.body.position.set(x, y, z);
  // The head as three.js poses its XR camera: in the reference space the rig carries, standing,
  // and looking down its own -z — so a head facing the game's `yaw` is turned half a turn from it.
  set.camera.position.set(0, 1.6, 0);
  set.camera.quaternion.setFromEuler(new THREE.Euler(0, yaw + Math.PI, 0, 'YXZ'));
  for (let i = 0; i < 2; i++) {
    const [right, up, forward] = hands[i]!;
    // Rig-relative, the space XR poses arrive in; the simulation's own body-local mapping.
    set.grips[i]!.position.set(
      -Math.cos(yaw) * right + Math.sin(yaw) * forward,
      up,
      Math.sin(yaw) * right + Math.cos(yaw) * forward,
    );
  }
  set.input.updateTracking(DT, settings);
  const intent = createIntent();
  set.input.sample(intent, DT, settings);
  return intent;
}

/** Facing the wall (+x). */
const FACING_WALL = Math.PI / 2;
/** Fists in front of the chest, short of anything. */
const FISTS: [number, number, number][] = [
  [-0.25, 1.2, 0.3],
  [0.25, 1.2, 0.3],
];

function run(set: Headset, player: PlayerState, hands: [number, number, number][], settings: Settings, ticks: number) {
  const ctx = rig();
  let grabBits = 0;
  let climbing = 0;
  let gadget = 0;
  let anchored = 0;
  for (let i = 0; i < ticks; i++) {
    const intent = frame(set, player, FACING_WALL, hands, settings);
    grabBits |= intent.buttons & (Buttons.GrabLeft | Buttons.GrabRight);
    if (intent.buttons & Buttons.UseGadget) gadget++;
    ctx.tick++;
    stepPlayer(player, intent, ctx, DT);
    if (player.climbing) climbing++;
    if (player.hands[1].anchored) anchored++;
  }
  return { grabBits, climbing, gadget, anchored };
}

describe('arm length', () => {
  it('is measured out from the shoulders, and leaves everybody else’s hands where they are', () => {
    const player = createPlayerState({ id: 'vr', position: vec3(3, 0, -2) });
    const at = (armLength: number, yaw: number) => {
      const set = headset();
      return frame(set, player, yaw, [[-0.2, 1.36, 0.5], [0.2, 0.86, 0]], settingsWith({ armLength })).hands!.map(({ pos }) => pos);
    };
    for (const yaw of [0, 1.1, -2.4]) {
      const [own, long, short] = [at(1, yaw), at(1.1, yaw), at(0.9, yaw)];
      expect(own[0]!.z).toBeCloseTo(0.5, 6);
      // At shoulder height it goes straight out; half a metre under them, 5 cm further down.
      expect(long[0]!.z).toBeCloseTo(0.55, 5);
      expect(long[0]!.x).toBeCloseTo(-0.22, 5);
      expect(long[0]!.y).toBeCloseTo(own[0]!.y, 5);
      expect(long[1]!.y).toBeCloseTo(own[1]!.y - 0.05, 5);
      expect(short[0]!.z).toBeCloseTo(0.45, 5);
    }
  });

  it('draws the hand where it is played', () => {
    const set = headset();
    const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
    frame(set, player, 0, [[0, 1.36, 0.5], [0, 1.36, 0.5]], settingsWith({ armLength: 1.1 }));
    expect(set.input.handPosition(1, new THREE.Vector3()).z).toBeCloseTo(0.55, 5);
  });

  it('reads whichever stick is pushed further, and neither at rest', () => {
    const set = headset();
    expect(set.input.stickPush()).toBe(0);
    set.pads[0]!.axes[3] = -0.8;
    expect(set.input.stickPush()).toBeCloseTo(0.8, 6);
    set.pads[1]!.axes[3] = 1;
    expect(set.input.stickPush()).toBeCloseTo(-1, 6);
  });
});

describe('a VR grab', () => {
  it('holds nobody to a wall a closed fist is not touching', () => {
    const set = headset();
    for (const pad of set.pads) setButton(pad, SQUEEZE, 1);
    const player = createPlayerState({ id: 'vr', position: vec3(WALL_FACE - 1.4, 6, 0) });
    const { grabBits, climbing } = run(set, player, FISTS, DEFAULT_SETTINGS, 120);
    expect(grabBits, 'arms-first sent the assisted climb its Grab bits').toBe(0);
    expect(climbing).toBe(0);
    expect(6 - player.position.y, 'held in the air by a wall the hands never touched').toBeGreaterThan(5);
  });

  it('hangs from a fist pressed to the wall, and not because it is closed', () => {
    const set = headset();
    for (const pad of set.pads) setButton(pad, SQUEEZE, 1);
    const player = createPlayerState({ id: 'vr', position: vec3(WALL_FACE - 0.8, 6, 0) });
    const onTheWall: [number, number, number][] = [
      [-0.25, 1.2, 0.83],
      [0.25, 1.2, 0.83],
    ];
    run(set, player, FISTS, DEFAULT_SETTINGS, 1);
    const { anchored } = run(set, player, onTheWall, DEFAULT_SETTINGS, 120);
    expect(anchored).toBeGreaterThanOrEqual(119);
    // The same fists 2 cm short of it hold nothing.
    const short = createPlayerState({ id: 'vr', position: vec3(WALL_FACE - 0.8, 6, 0) });
    expect(run(set, short, onTheWall.map(([x, y]) => [x, y, 0.78]), DEFAULT_SETTINGS, 60).anchored).toBe(0);
    expect(Math.abs(6 - player.position.y)).toBeLessThan(0.2);
  });

  it('keeps the assisted climb in assisted mode, closing at the same squeeze as the hand', () => {
    // The stick climb is that mode's accessibility path (seated play, limited reach): it is what
    // PC and mobile climb with, and it is slower than climbing with your arms.
    const assisted = settingsWith({ vrLocomotion: 'assisted' });
    const held = headset();
    for (const pad of held.pads) setButton(pad, SQUEEZE, 1);
    const player = createPlayerState({ id: 'vr', position: vec3(WALL_FACE - 1.4, 6, 0) });
    const { grabBits } = run(held, player, FISTS, assisted, 120);
    expect(grabBits).toBe(Buttons.GrabLeft | Buttons.GrabRight);
    expect(Math.abs(6 - player.position.y)).toBeLessThan(0.5);

    // The bit closes where the hand does, not on a lighter squeeze of its own.
    for (const [squeeze, sent] of [
      [0.5, false],
      [0.6, true],
    ] as const) {
      const set = headset();
      setButton(set.pads[1]!, SQUEEZE, squeeze);
      const intent = frame(set, createPlayerState({ id: 'vr', position: vec3(0, 0, 0) }), 0, FISTS, assisted);
      expect((intent.buttons & Buttons.GrabRight) !== 0, `squeeze ${squeeze}`).toBe(sent);
    }
  });

  it('fires the gadget with the trigger without closing the hand', () => {
    const set = headset();
    setButton(set.pads[1]!, TRIGGER, 1);
    const player = createPlayerState({ id: 'vr', position: vec3(WALL_FACE - 0.8, 0, 0) });
    const nearTheWall: [number, number, number][] = [
      [-0.25, 0.9, 0.2],
      [0.25, 1.2, 0.78],
    ];
    const { gadget, anchored } = run(set, player, nearTheWall, DEFAULT_SETTINGS, 60);
    expect(gadget).toBe(60);
    expect(anchored, 'the trigger closed the right hand on the wall').toBe(0);
  });

  it('closes a bare hand on a pinch', () => {
    // A hand-tracking source has no gamepad at all; the pinch is its grip.
    const set = headset(['hand', 'hand']);
    pinch(set, 1, true);
    pinch(set, 0, false);
    const ctx = rig();
    const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
    const intent = frame(set, player, 0, FISTS, DEFAULT_SETTINGS);
    stepPlayer(player, intent, ctx, DT);
    expect(player.hands[1].gripHeld).toBe(true);
    expect(player.hands[0].gripHeld).toBe(false);
  });

  it('closes the hand where the grab sensitivity says, not at a fixed squeeze', () => {
    // The slider used to move the magnet's threshold and no hand's. The simulation closes every
    // tracked hand at one `gripThreshold`; the sensitivity reshapes the grip it is sent.
    const cases: [sensitivity: number, squeeze: number, closes: boolean][] = [
      [1, 0.5, false],
      [1, 0.6, true],
      [3, 0.15, false],
      [3, 0.2, true],
      [0.2, 0.85, false],
      [0.2, 0.92, true],
    ];
    for (const [sensitivity, squeeze, closes] of cases) {
      const set = headset();
      setButton(set.pads[1]!, SQUEEZE, squeeze);
      const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
      const intent = frame(set, player, 0, FISTS, settingsWith({ grabSensitivity: sensitivity }));
      stepPlayer(player, intent, rig(), DT);
      expect(player.hands[1].gripHeld, `sensitivity ${sensitivity}, squeeze ${squeeze}`).toBe(closes);
    }
  });
});

/**
 * The assisted-mode stick, read whole (`platform/stick.ts`). Per axis, a stick pushed within 6.9°
 * of an axis ran along it, and the first speed past the dead zone was an eighth of full.
 */
describe('a hand holding a controller', () => {
  it('is drawn the way the grip space says it is held', () => {
    // The WebXR specification: -Z runs along a held rod towards the thumb, +X comes out of the back
    // of the right hand and -X of the left's, +Y runs back along the arm.
    const set = headset();
    const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
    frame(set, player, 0, [[0.2, 1.2, 0.3], [-0.2, 1.2, 0.3]], DEFAULT_SETTINGS);
    [0, 1].forEach((i) => {
      const pose = set.input.handPose(i)!;
      expect(pose.jointed).toBe(false);
      const grip = set.grips[i]!.getWorldQuaternion(new THREE.Quaternion());
      const fingers = new THREE.Vector3(0, 0, -1).applyQuaternion(pose.palm);
      const back = new THREE.Vector3(0, 1, 0).applyQuaternion(pose.palm);
      expect(fingers.dot(new THREE.Vector3(0, -1, 0).applyQuaternion(grip))).toBeCloseTo(1, 5);
      expect(back.dot(new THREE.Vector3(i === 1 ? 1 : -1, 0, 0).applyQuaternion(grip))).toBeCloseTo(1, 5);
    });
  });
});

/**
 * A bare hand as the Quest Browser and IWER report it: an input source *with* a `hand` and a
 * one-button gamepad (the pinch, on the trigger's index). three.js poses its joints and leaves the
 * grip space alone, so the grip group is left at the rig's origin here, as it is in a session.
 */
function bareHands() {
  const set = headset(['hand', 'hand']);
  const pinchPads = [0, 1].map(() => ({ buttons: [{ value: 0, pressed: false }], axes: [] as number[] }));
  (['left', 'right'] as const).forEach((handedness, i) => {
    set.hands[i]!.parent?.remove(set.hands[i]!);
    set.body.add(set.hands[i]!);
    (set.input as unknown as { hands: { source: unknown }[] }).hands[i]!.source = { handedness, gamepad: pinchPads[i], hand: new Map() };
  });
  return { set, pinchPads };
}

/** Lay a bare hand's joints out around a rig-relative palm point, open or in a fist. */
function poseHand(set: Headset, i: number, palm: THREE.Vector3, fist: boolean): void {
  const joint = (x: number, y: number, z: number) => {
    const o = new THREE.Object3D();
    o.position.set(palm.x + x, palm.y + y, palm.z + z);
    set.hands[i]!.add(o);
    return o;
  };
  const reach = fist ? 0.07 : 0.17;
  set.hands[i]!.clear();
  Object.assign(set.hands[i]!, {
    joints: {
      wrist: joint(0, -0.05, 0),
      'middle-finger-metacarpal': joint(0, -0.01, 0),
      'middle-finger-phalanx-proximal': joint(0, 0.01, 0),
      'thumb-tip': joint(0.06, 0, 0),
      'index-finger-tip': joint(-0.01, reach - 0.05, 0),
      'middle-finger-tip': joint(0, reach - 0.05, 0),
      'ring-finger-tip': joint(0.01, reach - 0.05, 0),
      'pinky-finger-tip': joint(0.02, reach - 0.05, 0),
    },
  });
}

describe('bare hands', () => {
  it('are where their palms are, not where the grip space was left', () => {
    const { set } = bareHands();
    const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
    // Facing +z: body-local [right, up, forward] (0.3, 1.2, 0.4) is rig-relative (-0.3, 1.2, 0.4).
    poseHand(set, 1, new THREE.Vector3(-0.3, 1.2, 0.4), false);
    poseHand(set, 0, new THREE.Vector3(0.3, 1.2, 0.4), false);
    const intent = frame(set, player, 0, [[0, 0, 0], [0, 0, 0]], DEFAULT_SETTINGS);
    const right = intent.hands![1]!;
    expect(right.tracked).toBe(true);
    expect(right.pos.x).toBeCloseTo(0.3, 2);
    expect(right.pos.y).toBeCloseTo(1.2 - DROP, 2);
    expect(right.pos.z).toBeCloseTo(0.4, 2);
  });

  it('are left and right by what they are, not by which connected first', () => {
    const { set } = bareHands();
    const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
    // The right hand was seen first, so three.js made it number 0.
    const trackers = (set.input as unknown as { hands: { source: { handedness: string } }[] }).hands;
    trackers[0]!.source.handedness = 'right';
    trackers[1]!.source.handedness = 'left';
    poseHand(set, 0, new THREE.Vector3(-0.3, 1.2, 0.4), true);
    poseHand(set, 1, new THREE.Vector3(0.3, 1.2, 0.4), false);
    const intent = frame(set, player, 0, [[0, 0, 0], [0, 0, 0]], DEFAULT_SETTINGS);
    // Body-local x is positive to the player's right, whose fist is the closed one.
    expect(intent.hands![1]!.pos.x).toBeCloseTo(0.3, 2);
    expect(intent.hands![0]!.pos.x).toBeCloseTo(-0.3, 2);
    expect(intent.hands![1]!.grip).toBeGreaterThan(intent.hands![0]!.grip);
    // One hand alone is still the hand it is.
    Object.assign(trackers[1]!, { source: null, tracked: false });
    expect(set.input.handPose(1)).not.toBeNull();
    expect(set.input.handPose(0)).toBeNull();
  });

  it('close on a fist as well as on a pinch', () => {
    const { set } = bareHands();
    const ctx = rig();
    const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
    poseHand(set, 1, new THREE.Vector3(-0.25, 1.2, 0.3), true);
    poseHand(set, 0, new THREE.Vector3(0.25, 1.2, 0.3), false);
    const intent = frame(set, player, 0, [[0, 0, 0], [0, 0, 0]], DEFAULT_SETTINGS);
    stepPlayer(player, intent, ctx, DT);
    expect(player.hands[1].gripHeld).toBe(true);
    expect(player.hands[0].gripHeld).toBe(false);
  });

  it('are not drawn when the runtime loses them, and are held where they were (VRC.Quest.Input.6)', () => {
    const { set } = bareHands();
    const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
    poseHand(set, 1, new THREE.Vector3(-0.3, 1.2, 0.4), false);
    poseHand(set, 0, new THREE.Vector3(0.3, 1.2, 0.4), false);
    frame(set, player, 0, [[0, 0, 0], [0, 0, 0]], DEFAULT_SETTINGS);
    expect(set.input.handVisible(1)).toBe(true);
    // Out of the cameras' view: three.js keeps the joints' last pose and marks them invisible.
    // Moved too, to prove the stale pose is not read.
    poseHand(set, 1, new THREE.Vector3(-0.9, 0.2, 0.9), false);
    for (const joint of Object.values((set.hands[1] as unknown as { joints: Record<string, THREE.Object3D> }).joints)) joint.visible = false;
    const intent = frame(set, player, 0, [[0, 0, 0], [0, 0, 0]], DEFAULT_SETTINGS);
    expect(set.input.handVisible(1)).toBe(false);
    expect(set.input.handVisible(0)).toBe(true);
    expect(intent.hands![1]!.tracked).toBe(true);
    expect(intent.hands![1]!.pos.x).toBeCloseTo(0.3, 2);
    expect(intent.hands![1]!.pos.y).toBeCloseTo(1.2 - DROP, 2);
  });

  it('do not fire the gadget with the pinch their gamepad reports as a trigger', () => {
    const { set, pinchPads } = bareHands();
    const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
    for (const pad of pinchPads) pad.buttons[0] = { value: 1, pressed: true };
    poseHand(set, 1, new THREE.Vector3(-0.25, 1.2, 0.3), true);
    poseHand(set, 0, new THREE.Vector3(0.25, 1.2, 0.3), true);
    const intent = frame(set, player, 0, [[0, 0, 0], [0, 0, 0]], DEFAULT_SETTINGS);
    expect(intent.buttons & (Buttons.UseGadget | Buttons.CycleGadget)).toBe(0);
  });
});

describe('the assisted-mode stick', () => {
  const assisted = settingsWith({ vrLocomotion: 'assisted' });
  const pushed = (x: number, y: number, settings: Settings) => {
    const set = headset();
    const axes = set.pads[0]!.axes;
    axes[2] = x;
    axes[3] = y;
    return frame(set, createPlayerState({ id: 'vr', position: vec3(0, 0, 0) }), 0, FISTS, settings);
  };

  it('moves at the heading the stick is pushed', () => {
    const angle = (5 * Math.PI) / 180;
    const intent = pushed(Math.sin(angle), -Math.cos(angle), assisted);
    expect(Math.atan2(intent.moveX, intent.moveZ)).toBeCloseTo(angle, 6);
  });

  it('starts from standing at the edge of the dead zone', () => {
    const intent = pushed(0, -0.13, assisted);
    expect(intent.moveZ).toBeGreaterThan(0);
    expect(intent.moveZ).toBeLessThan(0.01);
  });

  it('is off entirely in arms-first', () => {
    const intent = pushed(0, -1, DEFAULT_SETTINGS);
    expect(intent.moveX).toBe(0);
    expect(intent.moveZ).toBe(0);
  });
});

/**
 * Head height is the head above the floor the player stands on, wherever that floor is.
 *
 * It was the XR camera's pose less the rig's height, and the pose is already relative to the rig
 * (three.js poses the XR camera in the reference space and keeps it out of the scene graph), so it
 * measured the head against the world's y = 0. Found by the desktop simulator: standing in the
 * jungle cave, 4 m down, a standing player's head read 5.6 m and a ducked one 5.0 — crouch, which
 * in VR is ducking, could not happen there, and on a ledge it could not stop.
 */
describe('the head height', () => {
  const heightOn = (floor: number, eye: number) => {
    const set = headset();
    const player = createPlayerState({ id: 'vr', position: vec3(3, floor, -2) });
    const intent = createIntent();
    set.body.position.set(3, floor, -2);
    set.camera.position.set(0, eye, 0);
    set.input.updateTracking(DT, DEFAULT_SETTINGS);
    set.input.sample(intent, DT, DEFAULT_SETTINGS);
    expect(player.position.y).toBe(floor);
    return intent.headHeight;
  };

  it('is the same standing in a pit, on the ground and on a ledge', () => {
    for (const floor of [-4, 0, 1.5, 3]) expect(heightOn(floor, 1.6), `on a floor at ${floor} m`).toBeCloseTo(stanceEyeHeight(1.6), 6);
  });

  it('is down by as much as the player ducks, and that is a crouch', () => {
    const set = headset();
    const intent = createIntent();
    for (const [eye, crouched] of [[1.6, false], [1.35, false], [1.0, true]] as const) {
      set.camera.position.set(0, eye, 0);
      set.input.updateTracking(DT, DEFAULT_SETTINGS);
      set.input.sample(intent, DT, DEFAULT_SETTINGS);
      expect(intent.headHeight).toBeCloseTo(stanceEyeHeight(1.6) - (1.6 - eye), 6);
      expect((intent.buttons & Buttons.Crouch) !== 0, `eyes at ${eye} m`).toBe(crouched);
    }
  });
});

/**
 * The body faces where the head looks.
 *
 * A WebXR viewer looks down -z and the game's yaw faces +z, and the body yaw was the head's yaw
 * unchanged — so the body faced the player's back. Measured with the desktop simulator: the stick
 * pushed forward walked -1.00 along the view. The harness above had assumed the same, which is why
 * every other test here passed.
 */
describe('the body yaw', () => {
  const lookingAlong = (dx: number, dz: number) => {
    const set = headset();
    set.camera.position.set(0, 1.6, 0);
    // A camera turned so its -z points along (dx, dz).
    set.camera.quaternion.setFromEuler(new THREE.Euler(0, Math.atan2(-dx, -dz), 0, 'YXZ'));
    // Both hands 0.4 m in front of the face, the way the head is looking.
    for (const grip of set.grips) grip.position.set(dx * 0.4, 1.3, dz * 0.4);
    set.input.updateTracking(DT, DEFAULT_SETTINGS);
    const intent = createIntent();
    set.input.sample(intent, DT, DEFAULT_SETTINGS);
    return intent;
  };

  it('faces the way the head looks', () => {
    for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-0.6, 0.8]] as const) {
      const intent = lookingAlong(dx, dz);
      expect(Math.sin(intent.lookYaw), `looking along (${dx}, ${dz})`).toBeCloseTo(dx, 6);
      expect(Math.cos(intent.lookYaw), `looking along (${dx}, ${dz})`).toBeCloseTo(dz, 6);
    }
  });

  it('puts the hands held in front of the face in front of the body', () => {
    const intent = lookingAlong(0, -1);
    for (const hand of intent.hands ?? []) expect(hand.pos.z).toBeCloseTo(0.4, 6);
  });

  it('walks the way the head looks with the stick pushed forward', () => {
    const set = headset();
    set.camera.position.set(0, 1.6, 0);
    set.camera.quaternion.setFromEuler(new THREE.Euler(0, 0, 0, 'YXZ')); // looking down -z
    set.pads[0]!.axes[3] = -1; // the left stick, pushed forward
    const player = createPlayerState({ id: 'vr', position: vec3(0, 0, 0) });
    const ctx = rig();
    const settings = settingsWith({ vrLocomotion: 'assisted' });
    for (const grip of set.grips) grip.position.set(0, 1.3, -0.3);
    for (let i = 0; i < 30; i++) {
      set.input.updateTracking(DT, settings);
      const intent = createIntent();
      set.input.sample(intent, DT, settings);
      ctx.tick++;
      stepPlayer(player, intent, ctx, DT);
    }
    expect(player.position.z).toBeLessThan(-0.3);
  });
});

/**
 * VRC.Quest.Input.4: without input focus (the Universal Menu open, the headset off) all input is
 * ignored. WebXR says so with `session.visibilityState`; nothing read it.
 */
describe('input focus', () => {
  it('ignores every input while the session is blurred, and keeps the last pose', () => {
    const set = headset();
    const settings = settingsWith({ vrLocomotion: 'assisted' });
    const session = { visibilityState: 'visible' };
    Object.assign(set.input, { session });
    expect(set.input.focused).toBe(true);

    const intent = createIntent();
    set.input.updateTracking(DT, settings);
    set.input.sample(intent, DT, settings);
    const yaw = intent.lookYaw;

    session.visibilityState = 'visible-blurred';
    expect(set.input.focused).toBe(false);
    // The trigger fires the gadget and the stick walks — while focused.
    setButton(set.pads[1], TRIGGER, 1);
    set.pads[0]!.axes[3] = -1;
    set.camera.quaternion.setFromEuler(new THREE.Euler(0, 1.2, 0, 'YXZ'));
    // Several frames: the controller is read a frame ahead of the intent.
    for (let i = 0; i < 4; i++) {
      set.input.updateTracking(DT, settings);
      set.input.sample(intent, DT, settings);
      expect(intent.buttons).toBe(0);
      expect(intent.moveZ).toBe(0);
      expect(intent.lookYaw).toBe(yaw);
    }

    session.visibilityState = 'visible';
    for (let i = 0; i < 4; i++) {
      set.input.updateTracking(DT, settings);
      set.input.sample(intent, DT, settings);
    }
    expect(intent.buttons).not.toBe(0);
    expect(intent.lookYaw).not.toBe(yaw);
  });
});

describe('a cut to somewhere new', () => {
  it('faces the player the way asked, whichever way their head is turned, once and then lets go', () => {
    for (const head of [0, 1.1, -2.6]) {
      const set = headset();
      set.camera.position.set(0, 1.6, 0);
      set.camera.quaternion.setFromEuler(new THREE.Euler(0, head, 0, 'YXZ'));
      set.input.faceTo(0.7);
      const look = () => {
        set.input.updateTracking(DT, DEFAULT_SETTINGS);
        const intent = createIntent();
        set.input.sample(intent, DT, DEFAULT_SETTINGS);
        return intent.lookYaw;
      };
      expect(look()).toBeCloseTo(0.7, 5);
      expect(set.body.rotation.y).toBeCloseTo(set.input.turn, 6);
      // From here on the head is their own again.
      set.camera.quaternion.setFromEuler(new THREE.Euler(0, head + 0.5, 0, 'YXZ'));
      expect(look()).toBeCloseTo(1.2, 5);
    }
  });
});
