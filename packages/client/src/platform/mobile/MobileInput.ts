import { Buttons } from '@kc/core';
import type { InputIntent, Settings } from '@kc/core';
import { HoldOrToggle } from '../latch.js';
import type { PlatformInput } from '../Platform.js';

interface TouchStick {
  pointerId: number;
  originX: number;
  originY: number;
  x: number;
  y: number;
}

export interface MobileButtonState {
  jump: boolean;
  grab: boolean;
  emote: boolean;
  punch: boolean;
  /** Fire / throw / place the selected gadget. */
  gadget: boolean;
  /** Cycle to the next gadget. Edge-detected server-side, so a held tap is one cycle. */
  cycle: boolean;
  shop: boolean;
  /** Push-to-talk. Held, not toggled — a toggle is how a phone ends up broadcasting a bus. */
  talk: boolean;
  /**
   * PC has a key and a gamepad button for this; VR gets it for free from ducking your head. Mobile
   * had neither — no button, no hint, no way to reach `Buttons.Crouch` at all — so stealth, the
   * crouch speed cap and the crouch jump boost (`locomotion.ts`) were PC/VR-only in a cross-play
   * game.
   */
  crouch: boolean;
  /** Hold the gloves up (`Buttons.Guard`): a phone has no hands to raise. Held, not toggled. */
  guard: boolean;
}

/**
 * Touch input.
 *
 * A floating joystick on the left half (it spawns wherever the thumb lands, which is far more
 * comfortable than a fixed pad), swipe-to-look on the right half, and a button cluster owned by
 * `MobileUI`. Hop charging works by holding the jump button, so the kangaroo's signature move is
 * available on a phone without any extra concept.
 */
export class MobileInput implements PlatformInput {
  readonly kind = 'mobile' as const;

  readonly controlHints = [
    { action: 'Move', hint: 'Left stick' },
    { action: 'Look', hint: 'Swipe right side' },
    { action: 'Hop (hold to charge)', hint: 'Jump button' },
    { action: 'Crouch / dive', hint: 'Crouch button' },
    { action: 'Grab / climb', hint: 'Grab button' },
    { action: 'Punch', hint: 'Punch button' },
    { action: 'Guard (hold)', hint: 'Guard button' },
    { action: 'Emote', hint: 'Emote button' },
    { action: 'Use gadget', hint: 'Gadget button' },
    // The button is labelled NEXT; it used to say "tap the gadget name", which nothing ever
    // wired up — a stale hint pointing at a gesture the game never read.
    { action: 'Next gadget', hint: 'Next button' },
    { action: 'Shop / board', hint: 'Shop button' },
    { action: 'Talk', hint: 'Hold the mic button' },
  ];

  readonly buttons: MobileButtonState = {
    jump: false,
    grab: false,
    emote: false,
    punch: false,
    gadget: false,
    cycle: false,
    shop: false,
    talk: false,
    crouch: false,
    guard: false,
  };

  /**
   * Buttons pressed *and released* since the last sample.
   *
   * A tap can start and finish between two simulation frames — a fast thumb manages it, and it is
   * the norm for anything driving the game programmatically. Reading only the live flag would drop
   * that press on the floor, which on an edge-detected button (shop, next gadget, punch, emote)
   * means the tap simply did nothing. So a press survives until the simulation has seen it once.
   */
  private latched = new Set<keyof MobileButtonState>();

  private grabLatch = new HoldOrToggle();
  private stick: TouchStick | null = null;
  private lookPointer: number | null = null;
  private lastLookX = 0;
  private lastLookY = 0;
  private yaw = 0;
  private pitch = 0;
  private surface: HTMLElement;
  private attached = false;
  private stickRadius = 55;
  /**
   * Cached from `sample()`'s `settings` each tick for `onPointerMove` to read, which only gets the
   * raw `PointerEvent` — the same reason `VRInput` caches `hapticScale`/`armsOnly` from its own
   * `sample()`. Without this, swipe-look hardcoded its own multiplier and ignored both settings
   * entirely: `Settings` menu sliders a mobile player could drag with zero effect on their camera.
   */
  private lookSensitivity = 1;
  private invertY = false;

  /** Notified when the joystick moves so the UI can draw it. */
  onStickChange: ((stick: { active: boolean; originX: number; originY: number; x: number; y: number }) => void) | null = null;

  constructor(surface: HTMLElement) {
    this.surface = surface;
  }

  start(): void {
    if (this.attached) return;
    this.attached = true;
    this.surface.addEventListener('pointerdown', this.onPointerDown);
    this.surface.addEventListener('pointermove', this.onPointerMove);
    this.surface.addEventListener('pointerup', this.onPointerUp);
    this.surface.addEventListener('pointercancel', this.onPointerUp);
  }

  stop(): void {
    if (!this.attached) return;
    this.attached = false;
    this.surface.removeEventListener('pointerdown', this.onPointerDown);
    this.surface.removeEventListener('pointermove', this.onPointerMove);
    this.surface.removeEventListener('pointerup', this.onPointerUp);
    this.surface.removeEventListener('pointercancel', this.onPointerUp);
    this.stick = null;
    this.lookPointer = null;
  }

  /**
   * Press or release a touch button. The HUD owns the buttons; this owns what the game reads.
   *
   * Routed through a method rather than written straight into `buttons` so the press can be
   * latched — see `latched`.
   */
  setButton(key: keyof MobileButtonState, pressed: boolean): void {
    if (pressed) this.latched.add(key);
    this.buttons[key] = pressed;
  }

  /** Held right now, or tapped since the last sample. */
  private held(key: keyof MobileButtonState): boolean {
    return this.buttons[key] || this.latched.has(key);
  }

  sample(out: InputIntent, _dt: number, settings: Settings): void {
    this.stickRadius = settings.controls.joystickSize * 0.5;
    this.lookSensitivity = settings.controls.lookSensitivity;
    this.invertY = settings.controls.invertY;

    out.moveX = this.stick ? clamp(this.stick.x / this.stickRadius, -1, 1) : 0;
    out.moveZ = this.stick ? clamp(-this.stick.y / this.stickRadius, -1, 1) : 0;
    out.lookYaw = this.yaw;
    out.lookPitch = this.pitch;
    out.headHeight = 1.6;
    out.hands = null;

    let buttons = 0;
    if (this.held('jump')) buttons |= Buttons.Jump;
    if (this.grabLatch.update(this.held('grab'), settings.controls.holdToGrab)) {
      buttons |= Buttons.GrabLeft | Buttons.GrabRight;
    }
    if (this.held('emote')) buttons |= Buttons.Emote;
    if (this.held('punch')) buttons |= Buttons.PunchRight;
    if (this.held('gadget')) buttons |= Buttons.UseGadget;
    if (this.held('cycle')) buttons |= Buttons.CycleGadget;
    if (this.held('shop')) buttons |= Buttons.Shop;
    if (this.held('talk')) buttons |= Buttons.Talk;
    if (this.held('crouch')) buttons |= Buttons.Crouch;
    if (this.held('guard')) buttons |= Buttons.Guard;
    // Sprint is automatic on touch: holding the stick at full deflection sprints, so the player
    // never has to find a second button while running for their life.
    if (Math.hypot(out.moveX, out.moveZ) > 0.92) buttons |= Buttons.Sprint;
    out.buttons = buttons;
    // Reported once; a button still physically down keeps reporting through `buttons`.
    this.latched.clear();
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (isUiTarget(event.target)) return;
    const half = globalThis.innerWidth * 0.5;
    if (event.clientX < half && !this.stick) {
      this.stick = { pointerId: event.pointerId, originX: event.clientX, originY: event.clientY, x: 0, y: 0 };
      this.emitStick();
    } else if (this.lookPointer === null) {
      this.lookPointer = event.pointerId;
      this.lastLookX = event.clientX;
      this.lastLookY = event.clientY;
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.stick && event.pointerId === this.stick.pointerId) {
      const dx = event.clientX - this.stick.originX;
      const dy = event.clientY - this.stick.originY;
      const length = Math.hypot(dx, dy);
      const scale = length > this.stickRadius ? this.stickRadius / length : 1;
      this.stick.x = dx * scale;
      this.stick.y = dy * scale;
      this.emitStick();
      return;
    }
    if (event.pointerId === this.lookPointer) {
      const sensitivity = 0.0055 * this.lookSensitivity;
      this.yaw -= (event.clientX - this.lastLookX) * sensitivity;
      const dy = (event.clientY - this.lastLookY) * sensitivity * (this.invertY ? -1 : 1);
      this.pitch = clamp(this.pitch - dy, -1.35, 1.35);
      this.lastLookX = event.clientX;
      this.lastLookY = event.clientY;
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.stick && event.pointerId === this.stick.pointerId) {
      this.stick = null;
      this.emitStick();
    }
    if (event.pointerId === this.lookPointer) this.lookPointer = null;
  };

  private emitStick(): void {
    if (!this.onStickChange) return;
    this.onStickChange(
      this.stick
        ? { active: true, originX: this.stick.originX, originY: this.stick.originY, x: this.stick.x, y: this.stick.y }
        : { active: false, originX: 0, originY: 0, x: 0, y: 0 },
    );
  }

  /** See `PlatformInput.setLook`. */
  setLook(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = pitch;
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Taps that land on a HUD control must not also steer the camera or the joystick. */
function isUiTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return Boolean(element?.closest?.('[data-ui]'));
}
