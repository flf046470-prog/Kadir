import type * as THREE from 'three';

/**
 * How a tracked hand is held, for drawing it: its orientation, and either the runtime's own finger
 * joints (a bare hand) or how far each finger is curled (a controller).
 *
 * Presentation only. What the hand *does* is its position and grip, which travel in the intent and
 * are judged by the server; nothing here is sent anywhere.
 *
 * Orientations are in the world and in WebXR's joint convention: -Z runs along the bone towards the
 * fingertip and +Y points out of the back of the hand.
 */
export interface HandPose {
  /** The palm, about the wrist joint. */
  readonly palm: THREE.Quaternion;
  /** Fifteen joints, `HAND_JOINTS` order, when the runtime tracks the fingers themselves. */
  readonly joints: readonly THREE.Quaternion[];
  jointed: boolean;
  /** Thumb, index, middle, ring, little: 0 straight, 1 closed. Used when `jointed` is false. */
  readonly curl: [number, number, number, number, number];
}

/** WebXR's names for the bones a hand is drawn with, three per finger, thumb first. */
export const HAND_JOINTS = [
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  ...(['index', 'middle', 'ring', 'pinky'] as const).flatMap((finger) => [
    `${finger}-finger-phalanx-proximal`,
    `${finger}-finger-phalanx-intermediate`,
    `${finger}-finger-phalanx-distal`,
  ]),
] as const;
