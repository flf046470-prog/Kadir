import { Buttons, THIRD_PERSON_CAMERA_DISTANCE } from '@kc/core';
import type { InputIntent, RaycastResult, Vec3 } from '@kc/core';

import { CAMERA_CLEARANCE, thirdPersonCameraTarget, type CameraWorld } from './thirdPersonCamera.js';

/**
 * Photo mode: the camera goes round the player instead of the player going round the map.
 *
 * It is not a free camera, on purpose. The server only withholds an opponent the third-person
 * camera could not show (`sim/concealment.ts`), and in every other mode everybody is sent, so a
 * camera that could leave the player's side would be a way to look over a wall mid-round. It stands
 * on the third-person camera's own line from the head, at that distance or nearer, and is kept out
 * of walls by the same code. What it adds is direction, distance, lens and framing.
 *
 * The player stands still while it is open: a solo round is frozen, an online one goes on.
 */

/** The nearest the camera comes, as a share of the way out to the third-person camera. */
export const PHOTO_NEAREST = 0.28;
export const PHOTO_FOV = { min: 22, start: 50, max: 85 } as const;
/** How far the view may be turned off the player, so they need not stand in the middle, in radians. */
export const PHOTO_SHIFT = 0.55;
/** Aimed below the head: a kangaroo's chest is the middle of it. */
const AIM_DROP = 0.35;

const TAKE = Buttons.Jump | Buttons.PunchRight | Buttons.PunchLeft;
const LONGER = Buttons.Guard | Buttons.GrabRight;
const WIDER = Buttons.CycleGadget | Buttons.GrabLeft;

/** What the player asked for this frame. */
export type PhotoAction = 'take' | 'leave' | null;

export class PhotoCamera {
  yaw = 0;
  pitch = 0;
  near = 1;
  fov: number = PHOTO_FOV.start;
  shift = 0;
  private held = 0;

  /** Open on `held`, the buttons already down: the press that opened photo mode must not take a photo. */
  open(held: number): void {
    this.near = 1;
    this.fov = PHOTO_FOV.start;
    this.shift = 0;
    this.held = held;
  }

  /** The same sticks, keys and buttons as play, meaning something else while this is open. */
  control(input: Pick<InputIntent, 'moveX' | 'moveZ' | 'lookYaw' | 'lookPitch' | 'buttons'>, dt: number): PhotoAction {
    this.yaw = input.lookYaw;
    this.pitch = input.lookPitch;
    this.near = clamp(this.near - input.moveZ * dt * 0.6, PHOTO_NEAREST, 1);
    this.shift = clamp(this.shift - input.moveX * dt * 0.6, -PHOTO_SHIFT, PHOTO_SHIFT);
    const lens = Number((input.buttons & WIDER) !== 0) - Number((input.buttons & LONGER) !== 0);
    this.fov = clamp(this.fov + lens * dt * 30, PHOTO_FOV.min, PHOTO_FOV.max);
    const pressed = input.buttons & ~this.held;
    this.held = input.buttons;
    if (pressed & Buttons.Crouch) return 'leave';
    return pressed & TAKE ? 'take' : null;
  }

  /** Where it stands, into `out`: never further from the head than the third-person camera would be. */
  place(out: Vec3, world: CameraWorld, ray: RaycastResult, head: Vec3): void {
    thirdPersonCameraTarget(out, world, ray, head, this.yaw, this.pitch);
    const x = out.x - head.x;
    const y = out.y - head.y;
    const z = out.z - head.z;
    const reach = Math.hypot(x, y, z);
    // A share of the full distance, not of what a wall left of it: pulling in close to a wall
    // should not pull twice.
    let f = Math.min(1, (this.near * THIRD_PERSON_CAMERA_DISTANCE) / Math.max(reach, 1e-6));
    const at = (share: number): Vec3 => ({ x: head.x + x * share, y: head.y + y * share, z: head.z + z * share });
    // The far end is clear of walls; the way in may pass closer to one, so look for room outwards.
    while (f < 1 && world.solidClearance(at(f), CAMERA_CLEARANCE * 1.5) < CAMERA_CLEARANCE) f = Math.min(1, f + 0.05);
    Object.assign(out, at(f));
  }

  /** What it looks at before `shift` turns it off the player. */
  aim(out: Vec3, head: Vec3): void {
    out.x = head.x;
    out.y = head.y - AIM_DROP;
    out.z = head.z;
  }
}

/** `kangaroo-chase-jungle-world-20261222-101502.png`: sorts by time, and says nothing about the player. */
export function photoFileName(levelId: string, when: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  const day = `${when.getFullYear()}${two(when.getMonth() + 1)}${two(when.getDate())}`;
  const time = `${two(when.getHours())}${two(when.getMinutes())}${two(when.getSeconds())}`;
  return `kangaroo-chase-${levelId}-${day}-${time}.png`;
}

/** The long side of a saved photo, whatever scale the game is being drawn at. */
export const PHOTO_LONG_SIDE = 2560;

/** The pixel ratio a photo of a `width` × `height` page is drawn at: never less than the game's own. */
export function photoPixelRatio(width: number, height: number, current: number, maxSide: number): number {
  const long = Math.max(width, height, 1);
  return Math.min(Math.max(current, PHOTO_LONG_SIDE / long), maxSide / long);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
