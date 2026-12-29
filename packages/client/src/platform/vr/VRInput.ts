import * as THREE from 'three';
import { Buttons, createHandIntent } from '@kc/core';
import type { InputIntent, Settings } from '@kc/core';
import type { PlatformInput } from '../Platform.js';
import type { Renderer } from '../../render/Renderer.js';
import { HAND_JOINTS, type HandPose } from '../handPose.js';
import { fistStrength, grabThresholdFor, handScaleFrom, hapticFor, pinchStrength, shapeGrip } from './comfort.js';
import { FrameRateMeter, displayRateOf } from './displayRate.js';
import { shapeStick } from '../stick.js';
import { Stance } from './stance.js';
import { SNAP_SECONDS, SnapDetector, snapCurl } from './snap.js';
import type { StickValue } from '../stick.js';
import type { HapticEvent } from './comfort.js';

interface HandTracker {
  controller: THREE.Group;
  grip: THREE.Group;
  /** Populated by three.js when the runtime reports articulated hand joints. */
  hand: THREE.XRHandSpace;
  source: XRInputSource | null;
  lastWorld: THREE.Vector3;
  velocity: THREE.Vector3;
  tracked: boolean;
  /** How far the hand is closed, 0..1: a controller's grip (squeeze) axis, or a bare hand's pinch or fist. */
  gripValue: number;
  /** Where a bare, joint-tracked hand is, in the world: its palm. Null for a controller. */
  palm: THREE.Vector3 | null;
  /** The rest of a pulse still to come (`HapticPulse.after`). */
  pulses: ReturnType<typeof setTimeout>[];
  /** A bare hand the runtime has lost (its joints have no pose): held where it was, and not drawn. */
  lost: boolean;
  /** How the hand is held, for drawing it. */
  pose: HandPose;
  /** A bare hand's own snap, and how far a controller's drawn one has got (s; past the end when idle). */
  snap: SnapDetector;
  snapping: number;
}

const HAND_LOCAL = new THREE.Vector3();
const WORLD = new THREE.Vector3();
/** The assisted-mode move stick's dead zone; headset sticks drift less than a worn gamepad's. */
const MOVE_DEAD_ZONE = 0.12;
const MOVE_STICK: StickValue = { x: 0, y: 0 };

/**
 * WebXR input — the game's most expressive control scheme.
 *
 * WebXR sits on the platform's OpenXR runtime, so this one implementation covers Quest,
 * SteamVR and PICO with no per-headset SDK. Head, body and both hands are tracked separately
 * and handed to the simulation in body-local space; the hand-physics locomotion in
 * `@kc/core` does the rest.
 *
 * Turning is the one place where VR needs its own state: the body yaw is the headset yaw plus a
 * comfort turn offset (snap or smooth), and the render rig is rotated by that same offset so the
 * world turns around the player rather than the player sliding through it.
 */
/**
 * Controller buttons, and what the tutorial says about them — in one table.
 *
 * They were two lists. The mapping bound the right thumbstick click to Sprint and the hints never
 * mentioned it, so a VR player could not discover they were able to sprint at all; the same shape
 * as a control that does nothing, and just as invisible, because both halves look complete on
 * their own. Deriving the hints from the bindings means a button cannot be bound without saying so.
 *
 * Standard OpenXR mapping: 0 = trigger, 1 = grip, 3 = thumbstick click, 4 = A/X, 5 = B/Y.
 */
export interface VrBinding {
  button: number;
  hand: 'left' | 'right' | 'both';
  bit: number;
  action: string;
  hint: string;
}

export const VR_BINDINGS: readonly VrBinding[] = [
  { button: 4, hand: 'right', bit: Buttons.Jump, action: 'Hop', hint: 'A button (hold to charge)' },
  { button: 4, hand: 'left', bit: Buttons.Shop, action: 'Shop / board', hint: 'X button' },
  { button: 5, hand: 'right', bit: Buttons.Emote, action: 'Emote', hint: 'B button' },
  // Talk is on a stick rather than a face button because it is *held*, and a held face button is
  // the one your thumb needs for everything else.
  { button: 3, hand: 'right', bit: Buttons.Sprint, action: 'Sprint', hint: 'Press the right thumbstick in' },
  { button: 3, hand: 'left', bit: Buttons.Talk, action: 'Talk', hint: 'Hold the left thumbstick in' },
  // Triggers, not grips: grip is how you hold the world in arms-first mode, and taking it for the
  // gadget would make firing and climbing the same gesture.
  { button: 0, hand: 'right', bit: Buttons.UseGadget, action: 'Use gadget', hint: 'Right trigger' },
  { button: 0, hand: 'left', bit: Buttons.CycleGadget, action: 'Next gadget', hint: 'Left trigger' },
];

/** Y on the left controller snaps that hand's fingers. Not a game button: what it opens is this player's alone. */
const SNAP_BUTTON = 5;

export class VRInput implements PlatformInput {
  readonly kind = 'vr' as const;

  /**
   * The tutorial must not advertise controls the current mode has switched off — a player told
   * to press A for a hop that never comes concludes the game is broken, not that they are in
   * arms-first mode.
   */
  get controlHints(): { action: string; hint: string }[] {
    const shared = [
      { action: 'Move', hint: 'Put your open hands on the ground and push it behind you' },
      { action: 'Climb', hint: 'Press a palm to a wall or a tree and pull down, then the other: stop pressing and you fall' },
      { action: 'Pick up, swing', hint: 'Close a hand on a ball, a nugget or a rope; open it to let go' },
      { action: 'Push off', hint: 'Shove a wall with an open palm' },
      { action: 'Swim', hint: 'Open hands: push the water behind you, bring them back slowly' },
    ];
    const physical = [
      { action: 'Turn', hint: 'Right thumbstick' },
      { action: 'Punch', hint: 'Throw a real punch' },
      // A glove held in front of the face takes a punch arriving through it (`combat.ts`, `guarded`).
      { action: 'Guard', hint: 'Hold your gloves up in front of your face' },
      // You are as tall as your head is high. Worth saying out loud in a game about not being seen.
      { action: 'Crouch', hint: 'Duck your head — there is no crouch button' },
    ];
    // Every bound button, in table order, minus the hop when arms-first has switched it off.
    const bound = VR_BINDINGS.filter((b) => !(this.armsOnly && b.bit === Buttons.Jump)).map(
      ({ action, hint }) => ({ action, hint }),
    );
    const snap = [{ action: 'Choose a map and a game', hint: 'Snap your fingers — Y on the left controller, or your own fingers' }];
    const jump = this.armsOnly
      ? [{ action: 'Jump', hint: 'Push off the ground with a hand — there is no jump button' }]
      : [];
    return [...shared, ...jump, ...snap, ...physical, ...bound];
  }

  /** Mirrors settings.comfort.vrLocomotion, refreshed each sample so the hints stay honest.
   * Defaults to the setting's default so the tutorial is right before the first frame. */
  private armsOnly = true;
  /**
   * The player's haptic strength preference, refreshed every sample.
   *
   * `controls.hapticStrength` was declared, defaulted to 0.7, merged from storage and clamped, and
   * then read by nothing — so the one control a player reaches for when a headset's rumble is too
   * much did nothing at all. Kept here rather than threaded into `feedback` because that is called
   * from the game loop's event handler, which has no settings to hand.
   */
  private hapticScale = 1;
  private renderer: Renderer;
  private hands: [HandTracker, HandTracker];
  private turnOffset = 0;
  /** Where `faceTo` wants the player looking, until there is a head pose to turn from. */
  private facing: number | null = null;
  private snapArmed = true;
  /** Where the player's room is: how far under the ground, and what spot in it is under the body. */
  readonly stance = new Stance();
  private headHeight = 1.6;
  private headYaw = 0;
  private headPitch = 0;
  private session: XRSession | null = null;
  /** The headset's refresh rate as its frames show it, for when the session does not say. */
  private readonly frames = new FrameRateMeter();
  private buttons = 0;

  /**
   * Whether the session has input focus. Meta's Universal Menu, or taking the headset off, turns a
   * WebXR session's `visibilityState` to `visible-blurred` or `hidden`. Nothing listened for it, so
   * two certification checks failed by construction: VRC.Quest.Input.4 (stop drawing the hands and
   * ignore all input without focus) and VRC.Quest.Functional.2 (single player pauses).
   */
  get focused(): boolean {
    const state = this.session?.visibilityState;
    return state === undefined || state === 'visible';
  }

  /** Whether hand `i` should be drawn: false for a bare hand the runtime has lost (VRC.Quest.Input.6). */
  handVisible(i: number): boolean {
    return !this.handAt(i).lost;
  }

  /** Where hand `i` (0 left, 1 right) is, in the world. */
  handPosition(i: number, out: THREE.Vector3): THREE.Vector3 {
    return this.reach(this.handAt(i), out);
  }

  /** How hand `i` (0 left, 1 right) is held this frame, for drawing it. */
  handPose(i: number): HandPose | null {
    const hand = this.handAt(i);
    return hand.tracked ? hand.pose : null;
  }

  /**
   * The tracker holding the left (0) or the right (1) hand.
   *
   * three.js numbers controllers in the order they connect, and nothing in WebXR says the left one
   * connects first. The trackers' own order was read as left and right, so a headset whose right
   * controller woke first played with its hands swapped: the simulation's left hand was the right
   * one, and every buzz meant for a hand (chosen by handedness) went to the other.
   */
  private handAt(i: number): HandTracker {
    const side = i === 0 ? 'left' : 'right';
    const named = this.hands.find((hand) => hand.source?.handedness === side);
    if (named) return named;
    const own = this.hands[i] as HandTracker;
    const other = this.hands[1 - i] as HandTracker;
    return own.source?.handedness === (i === 0 ? 'right' : 'left') ? other : own;
  }

  /** A hand (0 left, 1 right) has snapped its fingers. */
  onSnap: ((hand: 0 | 1) => void) | null = null;
  /** Whether a hand is on a panel, whose trigger is then the panel's and not the gadget's. */
  pointing: (() => boolean) | null = null;
  private snapHeld = false;

  /** Fired when the XR session starts/ends so the app can switch UI hosts. */
  onSessionChange: ((active: boolean) => void) | null = null;

  constructor(renderer: Renderer) {
    this.renderer = renderer;
    this.hands = [this.makeHand(0), this.makeHand(1)];
  }

  private makeHand(index: number): HandTracker {
    const xr = this.renderer.renderer.xr;
    const controller = xr.getController(index);
    const grip = xr.getControllerGrip(index);
    const hand = xr.getHand(index);
    this.renderer.rig.add(controller);
    this.renderer.rig.add(grip);
    this.renderer.rig.add(hand);

    const tracker: HandTracker = {
      controller,
      grip,
      hand,
      source: null,
      lastWorld: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      tracked: false,
      gripValue: 0,
      palm: null,
      pulses: [],
      lost: false,
      snap: new SnapDetector(),
      snapping: Infinity,
      pose: {
        palm: new THREE.Quaternion(),
        joints: HAND_JOINTS.map(() => new THREE.Quaternion()),
        jointed: false,
        curl: [0, 0, 0, 0, 0],
      },
    };

    controller.addEventListener('connected', (event) => {
      tracker.source = (event as unknown as { data: XRInputSource }).data;
      tracker.tracked = true;
    });
    controller.addEventListener('disconnected', () => {
      tracker.source = null;
      tracker.tracked = false;
    });
    return tracker;
  }

  start(): void {
    const xr = this.renderer.renderer.xr;
    xr.addEventListener('sessionstart', this.onSessionStart);
    xr.addEventListener('sessionend', this.onSessionEnd);
  }

  stop(): void {
    const xr = this.renderer.renderer.xr;
    xr.removeEventListener('sessionstart', this.onSessionStart);
    xr.removeEventListener('sessionend', this.onSessionEnd);
  }

  get isPresenting(): boolean {
    return this.renderer.renderer.xr.isPresenting;
  }

  /** Why the last `enterVr` failed, in the browser's words, for the screen that says so. */
  lastError: string | null = null;

  /** Enter VR. Must be called from a user gesture (button press) per the WebXR spec. */
  async enterVr(): Promise<boolean> {
    const xr = navigator.xr;
    if (!xr) {
      this.lastError = 'This browser has no WebXR.';
      return false;
    }
    try {
      const session = await xr.requestSession('immersive-vr', {
        optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking', 'layers'],
      });
      await this.renderer.renderer.xr.setSession(session);
      this.session = session;
      this.lastError = null;
      return true;
    } catch (error) {
      this.lastError = (error as Error).message || String(error);
      console.warn('[vr] session request failed:', this.lastError);
      return false;
    }
  }

  async exitVr(): Promise<void> {
    await this.session?.end();
    this.session = null;
  }

  /** How far a stick is pushed away (+1) or pulled back, for a panel that is set by feel. */
  stickPush(): number {
    const [left, right] = (['left', 'right'] as const).map((side) => -(this.readStick(side)?.y ?? 0)) as [number, number];
    const most = Math.abs(left) > Math.abs(right) ? left : right;
    return Math.abs(most) < 0.25 ? 0 : most;
  }

  /** Where a hand is, in the world, on arms of the length the player has set: measured out from between the shoulders. */
  private reach(hand: HandTracker, out: THREE.Vector3): THREE.Vector3 {
    handWorld(hand, out);
    if (this.armLength === 1) return out;
    SHOULDERS.copy(this.renderer.renderer.xr.getCamera().position);
    SHOULDERS.y -= SHOULDER_DROP;
    this.renderer.rig.localToWorld(SHOULDERS);
    return out.sub(SHOULDERS).multiplyScalar(this.armLength).add(SHOULDERS);
  }
  private armLength = 1;

  /** Called every XR frame before `sample`, to differentiate hand positions over real time. */
  updateTracking(dt: number, settings: Settings): void {
    if (this.isPresenting) {
      this.frames.push(dt * 1000);
      this.renderer.setDisplayRate(displayRateOf(this.session?.frameRate, this.frames.rate()));
    }
    this.armLength = settings.comfort.armLength;
    const xrCamera = this.renderer.renderer.xr.getCamera();
    // The head's height above the play space's floor, which is the pose itself: three.js sets the
    // XR camera from the viewer pose in the reference space, and the camera is not in the scene
    // graph, so the rig that carries the play space with the body never applies to it. This used
    // to subtract the rig's height from that pose, which measured the head against the world's
    // y = 0 instead: 1.6 m on the jungle floor, 5.6 m standing in the cave 4 m below it (where
    // ducking could never crouch, and a punch aimed at the face found it 4 m up), and the 0.4 m
    // floor on any ledge over 1.2 m (crouched whatever the player did). Found by `check:xrsim`.
    // Less how far the floor of the room is under the ground (`Stance`).
    this.stance.track(xrCamera.position, dt, settings.comfort.seated, settings.comfort.heightCalibration);
    this.headHeight = xrCamera.position.y - this.stance.drop;
    this.renderer.groundInRoom = this.stance.drop;

    const orientation = new THREE.Euler().setFromQuaternion(xrCamera.quaternion, 'YXZ');
    this.headYaw = orientation.y;
    if (this.facing !== null) {
      this.turnOffset = wrapAngle(this.facing - Math.PI - this.headYaw);
      this.facing = null;
    }
    this.headPitch = THREE.MathUtils.clamp(orientation.x, -1.45, 1.45);

    for (const hand of this.hands) {
      if (!hand.tracked) continue;
      if (hand.source?.hand) {
        // A bare hand out of the cameras' view has no joint poses. Its last palm is kept (the
        // simulation sees a still hand, as for a controller out of view, so a climber does not
        // drop), and it is not drawn: VRC.Quest.Input.6.
        hand.lost = readPalm(hand.hand, PALM_OUT) === null;
        if (!hand.lost) hand.palm = (hand.palm ?? new THREE.Vector3()).copy(PALM_OUT);
      } else {
        hand.palm = null;
        hand.lost = false;
      }
      this.reach(hand, WORLD);
      if (dt > 0) {
        hand.velocity.subVectors(WORLD, hand.lastWorld).divideScalar(dt);
      }
      hand.lastWorld.copy(WORLD);

      const gamepad = hand.source?.gamepad;
      if (gamepad && !hand.source?.hand) {
        // The grip alone. The trigger is the gadget (`VR_BINDINGS`), and this used to be the
        // larger of the two: firing the freeze gun closed the right hand on whatever it was near,
        // measured as a hand anchored to a wall on 60 ticks of 60 while the trigger was held.
        hand.gripValue = gamepad.buttons[1]?.value ?? 0;
      } else {
        // Hand tracking. A bare hand is closed by its fingers, never by a button: the Quest's
        // hands (and IWER's, which model them) do carry a gamepad, with the pinch on button 0 and
        // nothing on the grip's button 1 — read as a controller, a bare hand could never grab. A
        // pinch is what the Quest trains players to use; a fist is what holding a branch is.
        hand.gripValue = Math.max(readPinch(hand.hand), readFist(hand.hand));
      }
      hand.snapping += dt;
      readPose(hand);
      if (hand.source?.hand && !hand.lost && this.focused) {
        const [middle, index] = readSnap(hand.hand);
        if (hand.snap.update(middle, index, dt)) this.onSnap?.(hand.source.handedness === 'left' ? 0 : 1);
      }
    }

    this.updateTurn(dt, settings);
    this.updateButtons();
  }

  /**
   * Comfort turning. Snap turn is the default because it is the least nauseating option for
   * most players; smooth turn is available for those who prefer it.
   */
  private updateTurn(dt: number, settings: Settings): void {
    const stick = this.readStick('right');
    const x = stick?.x ?? 0;

    if (settings.comfort.snapTurn) {
      if (Math.abs(x) > 0.7 && this.snapArmed) {
        this.turnOffset -= Math.sign(x) * THREE.MathUtils.degToRad(settings.comfort.snapAngleDegrees);
        this.snapArmed = false;
      } else if (Math.abs(x) < 0.35) {
        this.snapArmed = true;
      }
    } else if (Math.abs(x) > 0.15) {
      this.turnOffset -= x * THREE.MathUtils.degToRad(settings.comfort.smoothTurnSpeed) * dt;
    }

    this.renderer.rig.rotation.y = this.turnOffset;
  }

  private updateButtons(): void {
    let buttons = 0;
    for (const hand of this.hands) {
      const gamepad = hand.source?.gamepad;
      // A bare hand's gamepad has one button, the pinch, at the trigger's index: bound as the
      // trigger, every pinch to grab would also fire the gadget.
      if (!gamepad || hand.source?.hand) continue;
      const side = hand.source?.handedness === 'right' ? 'right' : 'left';
      for (const binding of VR_BINDINGS) {
        if (binding.hand !== 'both' && binding.hand !== side) continue;
        if (gamepad.buttons[binding.button]?.pressed) buttons |= binding.bit;
      }
      if (side === 'left') {
        const pressed = gamepad.buttons[SNAP_BUTTON]?.pressed === true;
        if (pressed && !this.snapHeld && this.focused) {
          hand.snapping = 0;
          this.onSnap?.(0);
        }
        this.snapHeld = pressed;
      }
    }
    if (this.pointing?.()) buttons &= ~(Buttons.UseGadget | Buttons.CycleGadget);
    // Crouching is physical: ducking your head is the crouch input, no button needed.
    this.buttons = buttons;
  }

  private readStick(handedness: XRHandedness): { x: number; y: number } | null {
    for (const hand of this.hands) {
      if (hand.source?.handedness !== handedness) continue;
      const axes = hand.source.gamepad?.axes;
      if (!axes) return null;
      // WebXR reports [touchpadX, touchpadY, stickX, stickY] on most controllers. Raw: the turn
      // reads its own thresholds off x, and the move stick is shaped where it is used.
      return { x: axes[2] ?? axes[0] ?? 0, y: axes[3] ?? axes[1] ?? 0 };
    }
    return null;
  }

  sample(out: InputIntent, _dt: number, settings: Settings): void {
    // Half a turn from the head's own yaw. A three.js camera (and a WebXR viewer) looks down its
    // local -z, so a head at yaw θ looks along (-sin θ, 0, -cos θ), while the game's yaw faces
    // (sin, 0, cos). Without it the body faced the way the player's back did: pushing the stick
    // forward walked backwards (measured: -1.00 along the view), everyone else saw the avatar
    // facing away from where its player looked, and the hands held up in front of the face were
    // behind the body. The test harness had made the same assumption, so nothing caught it until
    // a real WebXR runtime did (`check:xrsim`).
    // No input focus (the system menu, or the headset off): ignore all input, as VRC.Quest.Input.4
    // asks. The intent keeps its last pose, so a hand on a wall still holds it and nobody falls
    // because they opened a menu; nothing is pressed and nothing moves.
    if (!this.focused) {
      out.moveX = 0;
      out.moveZ = 0;
      out.buttons = 0;
      out.voice = 0;
      return;
    }
    const bodyYaw = wrapAngle(this.headYaw + this.turnOffset + Math.PI);
    out.lookYaw = bodyYaw;
    out.lookPitch = this.headPitch;
    out.headHeight = this.headHeight;

    // Arms-first is the default. The stick and the hop are not merely discouraged here, they
    // are absent: leaving a cheaper way to travel available means players use it, the hand
    // locomotion never gets practised, and the one interaction the game is built on stays
    // shallow. It is also the comfort story — every metre travelled is one the arms asked for,
    // so there is no vestibular mismatch to make anyone sick.
    const armsOnly = settings.comfort.vrLocomotion === 'arms';
    this.armsOnly = armsOnly;
    this.hapticScale = settings.controls.hapticStrength;

    if (armsOnly) {
      out.moveX = 0;
      out.moveZ = 0;
    } else {
      // Assisted mode: the stick is an accessibility fallback (seated play, limited reach) and
      // is deliberately slower than hands, so hands stay the fast option even here.
      const raw = this.readStick('left');
      const stick = shapeStick(raw?.x ?? 0, raw?.y ?? 0, MOVE_DEAD_ZONE, 1, MOVE_STICK);
      const assist = settings.comfort.seated ? 1 : 0.55;
      out.moveX = stick.x * assist;
      out.moveZ = stick.y ? -stick.y * assist : 0;
    }

    // Jump is a button-triggered launch: the view moves without the body having asked, which is
    // the classic nausea source. Arms-first drops it; pushing off the ground with a hand is the
    // way up. Emote and shop are unaffected; for grabbing, see below.
    let buttons = armsOnly ? this.buttons & ~Buttons.Jump : this.buttons;
    if (this.stance.crouched) buttons |= Buttons.Crouch;
    if (!out.hands) out.hands = [createHandIntent(), createHandIntent()];
    const threshold = grabThresholdFor(settings.comfort.grabSensitivity);

    for (let i = 0; i < 2; i++) {
      const hand = this.handAt(i);
      const intentHand = out.hands[i];
      if (!intentHand) continue;

      intentHand.tracked = hand.tracked;
      // The simulation closes the hand at its own threshold; the player's sensitivity decides
      // where along the squeeze that is.
      intentHand.grip = shapeGrip(hand.gripValue, threshold);
      if (!hand.tracked) continue;

      this.reach(hand, WORLD);
      toBodyLocal(HAND_LOCAL, WORLD, this.renderer.rig.position, bodyYaw);
      // Position only. Hand *velocity* is never sent: both the server and this client's own
      // prediction derive it from consecutive positions in `locomotion.ts`, which is exactly what
      // makes a punch unspoofable. Sending it too cost 46 % of each hand's wire payload for a
      // number nobody read — see `HandIntent`.
      intentHand.pos.x = HAND_LOCAL.x;
      // From the ground, which the floor of the room is under.
      intentHand.pos.y = HAND_LOCAL.y - this.stance.drop;
      intentHand.pos.z = HAND_LOCAL.z;

      // The Grab bits are the assisted climb's, the stick-driven climb PC and mobile have, and a
      // tracked hand does not read them. Arms-first sends none: there they held a player to any
      // wall within 1.35 m whose hand was touching nothing, measured as no fall at all in 2 s
      // where a closed fist in the air falls 6 m. Assisted mode keeps them — that climb is the
      // accessibility path the mode exists for — closing at the same squeeze as the hand.
      if (!armsOnly && hand.gripValue >= threshold) {
        buttons |= i === 0 ? Buttons.GrabLeft : Buttons.GrabRight;
      }
    }

    out.buttons = buttons;
  }

  /** Haptic pulse — grabs, landings and punches all feel better with a bump. */
  pulse(handIndex: number, intensity: number, durationMs: number): void {
    const hand = this.hands[handIndex];
    const actuator = hand?.source?.gamepad?.hapticActuators?.[0];
    actuator?.pulse?.(Math.min(1, Math.max(0, intensity)), durationMs);
  }

  /** The hand that pressed a sign on a panel, by the number three.js gives its controller. */
  pressed(controller: number): void {
    const { intensity, durationMs } = hapticFor('ui', this.hapticScale);
    this.pulse(controller, intensity, durationMs);
  }

  /**
   * Play the feedback for a game event.
   *
   * Strength per event lives in `comfort.ts` so it is tuned in one place and unit tested; a
   * pulse that is too long on a frequent event becomes a buzz players switch off entirely.
   * `hand` selects one controller, or both when the event is not hand-specific (being tagged).
   * Hand-tracked sources have no actuator, so this is silently a no-op for them.
   */
  feedback(event: HapticEvent, hand: 'left' | 'right' | 'both' = 'both', scale = 1): void {
    // The player's preference multiplies the event's own strength, so 0 is genuinely silent —
    // which is the setting's whole point for anyone the rumble bothers.
    const { intensity, durationMs, after = [] } = hapticFor(event, scale * this.hapticScale);
    for (let i = 0; i < this.hands.length; i += 1) {
      if (hand !== 'both') {
        const handedness = this.hands[i]?.source?.handedness;
        if (handedness !== hand) continue;
      }
      this.pulse(i, intensity, durationMs);
      // What comes after gives way to whatever that hand is told next.
      for (const timer of this.hands[i]!.pulses.splice(0)) clearTimeout(timer);
      for (const p of after) this.hands[i]!.pulses.push(setTimeout(() => this.pulse(i, p.intensity, p.durationMs), p.afterMs));
    }
  }

  get turn(): number {
    return this.turnOffset;
  }

  /**
   * Turn the room so that the player looks along `yaw`: for a cut, as into the first lesson, where there
   * is no view to turn away from. A respawn does not (`PlatformInput.setLook`).
   */
  faceTo(yaw: number): void {
    this.facing = yaw;
  }

  /** Face the way the head faces now, from where it is now, at the height it is now. */
  recenter(): void {
    this.stance.reset();
    this.facing = null;
    this.turnOffset = 0;
    this.renderer.rig.rotation.y = 0;
  }

  private onSessionStart = (): void => {
    // A session started by the page (`enterVr`) or by the browser (a PWA launched immersive).
    this.session ??= this.renderer.renderer.xr.getSession();
    this.stance.reset();
    this.onSessionChange?.(true);
  };

  private onSessionEnd = (): void => {
    this.session = null;
    this.frames.reset();
    this.renderer.setDisplayRate(0);
    this.onSessionChange?.(false);
  };
}

/**
 * Grip strength from articulated hand joints.
 *
 * three.js fills `XRHandSpace.joints` from the runtime's joint poses each frame. When the
 * runtime is not reporting hands — controllers in use, or tracking momentarily lost — the
 * joints are absent and this returns 0, which reads as an open hand and simply releases
 * whatever was held rather than freezing the player mid-climb.
 */
function readPinch(hand: THREE.XRHandSpace): number {
  const joints = hand.joints as Record<string, THREE.XRJointSpace | undefined>;
  const thumb = joints['thumb-tip'];
  const index = joints['index-finger-tip'];
  if (!thumb || !index) return 0;
  const wrist = joints['wrist'];
  const metacarpal = joints['middle-finger-metacarpal'];
  const scale = wrist && metacarpal ? handScaleFrom(wrist.position, metacarpal.position) : 1;
  return pinchStrength(thumb.position, index.position, scale);
}

/** From a bare hand's thumb tip to its middle and its index finger's, as an adult's hand would have them; null out of sight. */
function readSnap(hand: THREE.XRHandSpace): [number | null, number] {
  const joints = hand.joints as Record<string, THREE.XRJointSpace | undefined>;
  const [thumb, index, middle, wrist, metacarpal] = ['thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'wrist', 'middle-finger-metacarpal'].map((name) => joints[name]);
  if (!thumb?.visible || !index?.visible || !middle?.visible) return [null, 0];
  const scale = wrist && metacarpal ? handScaleFrom(wrist.position, metacarpal.position) : 1;
  return [thumb.position.distanceTo(middle.position) / scale, thumb.position.distanceTo(index.position) / scale];
}

/**
 * How closed a bare hand's fist is, from its finger tips' distance to the wrist (`fistStrength`).
 */
function readFist(hand: THREE.XRHandSpace): number {
  const joints = hand.joints as Record<string, THREE.XRJointSpace | undefined>;
  const wrist = joints['wrist'];
  const metacarpal = joints['middle-finger-metacarpal'];
  if (!wrist) return 0;
  const tips = FIST_TIPS.map((name) => joints[name]?.position).filter((p): p is THREE.Vector3 => Boolean(p));
  if (tips.length < FIST_TIPS.length) return 0;
  return fistStrength(wrist.position, tips, metacarpal ? handScaleFrom(wrist.position, metacarpal.position) : 1);
}
const FIST_TIPS = ['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'];

/**
 * The middle of a bare hand's palm, in the world: between the middle finger's metacarpal and its
 * first knuckle, about where a controller's grip space puts a held handle.
 *
 * three.js updates the grip space only for an input source without a hand: with a hand it poses
 * the joints and leaves the grip group where it was, at the rig's origin if it was never a
 * controller. So a hand-tracked hand read from the grip sat at the player's feet.
 */
function readPalm(hand: THREE.XRHandSpace, out: THREE.Vector3): THREE.Vector3 | null {
  const joints = hand.joints as Record<string, THREE.XRJointSpace | undefined>;
  const base = joints['middle-finger-metacarpal'];
  const knuckle = joints['middle-finger-phalanx-proximal'];
  // three.js keeps a joint's last pose and sets `visible` false when the runtime has none.
  if (!base || !knuckle || !base.visible || !knuckle.visible) return null;
  base.getWorldPosition(out);
  return out.add(knuckle.getWorldPosition(PALM_TMP)).multiplyScalar(0.5);
}

/**
 * How a hand is held, for `HandRig` to draw: the joints themselves for a bare hand, or a
 * controller's grip space and how far its buttons are pressed.
 */
function readPose(hand: HandTracker): void {
  const { pose } = hand;
  if (hand.source?.hand) {
    // A lost hand keeps its last pose, as it keeps its last palm; it is not drawn.
    if (hand.lost) return;
    const joints = hand.hand.joints as Record<string, THREE.XRJointSpace | undefined>;
    const wrist = joints['wrist'];
    pose.jointed = wrist !== undefined && HAND_JOINTS.every((name) => joints[name]);
    if (pose.jointed) {
      wrist!.getWorldQuaternion(pose.palm);
      HAND_JOINTS.forEach((name, i) => joints[name]!.getWorldQuaternion(pose.joints[i]!));
      return;
    }
  } else {
    pose.jointed = false;
  }
  const buttons = hand.source?.gamepad?.buttons;
  const grip = hand.gripValue;
  const trigger = hand.source?.hand ? grip : (buttons?.[0]?.value ?? 0);
  // A thumb resting on the stick or a face button is down; lifted off them, it is up.
  const thumb = buttons?.slice(3).some((b) => b.touched || b.pressed) ? 0.7 : 0.15;
  hand.grip.getWorldQuaternion(pose.palm).multiply(hand.source?.handedness === 'left' ? GRIP_TO_LEFT_PALM : GRIP_TO_RIGHT_PALM);
  // A hand holding a controller is never quite open.
  pose.curl[0] = Math.max(thumb, grip * 0.8);
  pose.curl[1] = 0.2 + 0.8 * trigger;
  pose.curl[2] = 0.25 + 0.75 * grip;
  pose.curl[3] = 0.3 + 0.7 * grip;
  pose.curl[4] = 0.35 + 0.65 * grip;
  if (hand.snapping < SNAP_SECONDS) {
    const { thumb, middle } = snapCurl(hand.snapping);
    pose.curl[0] = thumb;
    pose.curl[2] = Math.max(middle, pose.curl[2]);
  }
}

/**
 * A grip space's axes to a palm's, in WebXR's joint convention. The specification gives the grip:
 * -Z along a held rod towards the thumb, +X out of the back of the right hand (-X the left's), so
 * +Y runs back along the arm and the fingers point along -Y.
 */
const GRIP_TO_RIGHT_PALM = gripToPalm(1);
const GRIP_TO_LEFT_PALM = gripToPalm(-1);
function gripToPalm(side: 1 | -1): THREE.Quaternion {
  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, side),
    new THREE.Vector3(side, 0, 0),
    new THREE.Vector3(0, 1, 0),
  );
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

/** The shoulders' height under the eyes. */
const SHOULDER_DROP = 0.24;
const SHOULDERS = new THREE.Vector3();
const PALM_TMP = new THREE.Vector3();
const PALM_OUT = new THREE.Vector3();

/** Where a hand is in the world: a bare hand's palm, else its controller's grip space. */
function handWorld(hand: HandTracker, out: THREE.Vector3): THREE.Vector3 {
  return hand.palm ? out.copy(hand.palm) : hand.grip.getWorldPosition(out);
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * World -> body-local, the exact inverse of the mapping the simulation uses
 * (`world = position + right * local.x + forward * local.z`, with
 * `right = (-cos yaw, 0, sin yaw)` and `forward = (sin yaw, 0, cos yaw)`).
 * Getting this inverse wrong sends hands to mirrored positions, so it is unit tested — and a
 * mirrored mapping still round-trips, so `handedness.test.ts` also checks which side is which.
 */
export function toBodyLocal(out: THREE.Vector3, world: THREE.Vector3, origin: THREE.Vector3, yaw: number): void {
  const dx = world.x - origin.x;
  const dz = world.z - origin.z;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  out.set(dz * sin - dx * cos, world.y - origin.y, dx * sin + dz * cos);
}

