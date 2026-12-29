import * as THREE from 'three';

import { vignetteIntensity } from '../platform/vr/comfort.js';
import type { VignetteInput } from '../platform/vr/comfort.js';

/**
 * Comfort vignette: narrows peripheral vision while the player is moving fast or turning.
 *
 * Restricting the periphery during motion is the intervention with the most consistent evidence
 * behind it for reducing simulator sickness — the discomfort comes from peripheral optic flow
 * the inner ear cannot corroborate, so hiding that flow removes the conflict.
 *
 * It is a mesh parented to the camera rather than a DOM overlay or a post-process pass: in an
 * immersive session there is no DOM in front of the player, and a post-process pass would cost
 * a full-screen resolve per eye on a Quest that needs to hold 72 fps.
 *
 * Written so that a player who set the strength to 0 sees nothing at all — the mesh is hidden
 * outright rather than drawn fully transparent, because "invisible" and "not drawn" differ by a
 * per-eye blend the headset cannot spare.
 */
/**
 * How fast the edges close and open, per second. Both start and end gently (a critically damped spring), and
 * opening is slower: it is the light coming back that is noticed.
 */
const CLOSING = 9;
const OPENING = 4.5;
/** How long a teleport blink takes to fade back in. */
const BLINK_FADE_SECONDS = 0.25;
/** How long the eye cover takes to clear once the head is out of the wall. */
const EYE_RELEASE_SECONDS = 0.15;
/** How far in front of the eyes the pane hangs, and its side. */
export const PANE_DISTANCE = 0.6;
export const PANE_SIZE = 4;
/** The side the rings of the vignette were drawn for: they stay where they were as the pane grows round them. */
const RING_SIZE = 1.488;

export class Vignette {
  private readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private amount = 0;
  private rate = 0;
  /** Blink cover, 1 = fully black, fading back to 0. */
  private blinkAmount = 0;
  /** Eye-in-wall cover, 0..1: applied at once, released over `EYE_RELEASE_SECONDS`. */
  private eyeAmount = 0;

  constructor(camera: THREE.Camera) {
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      // Drawn from inside, so it must not be culled by facing.
      side: THREE.DoubleSide,
      uniforms: {
        uAmount: { value: 0 },
        uBlink: { value: 0 },
        uColor: { value: new THREE.Color(0x000000) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      // Radial falloff from the centre. As uAmount rises the clear inner circle shrinks, so
      // the effect reads as the world narrowing rather than as the screen dimming.
      fragmentShader: /* glsl */ `
        uniform float uAmount;
        uniform float uBlink;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          float d = distance(vUv, vec2(0.5)) * ${((2 * PANE_SIZE) / RING_SIZE).toFixed(4)};
          float inner = mix(1.35, 0.28, clamp(uAmount, 0.0, 1.0));
          float outer = inner + 0.45;
          float a = max(smoothstep(inner, outer, d), uBlink);
          if (a <= 0.001) discard;
          gl_FragColor = vec4(uColor, a);
        }
      `,
    });

    // Past the edge of any headset's view, from either eye. At 1.49 m across it reached 50 degrees
    // out, and a Quest 3 sees to about 55: a blink, a wall leaned into and the vignette itself all
    // left a strip of bright world down each side, which is the part of the eye they are there for.
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(PANE_SIZE, PANE_SIZE), this.material);
    this.mesh.position.set(0, 0, -PANE_DISTANCE);
    this.mesh.renderOrder = 10_000;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    camera.add(this.mesh);
  }

  /** Call once per frame with the player's current motion. */
  update(dt: number, input: VignetteInput): void {
    // A leap closes nothing, and opens nothing either while the speed is still there: this game is run in
    // leaps, and edges that let go at each of them pulsed twice a second.
    const moving = vignetteIntensity({ ...input, airborne: false });
    this.ease(input.airborne ? Math.min(this.amount, moving) : moving, dt);
    this.blinkAmount = Math.max(0, this.blinkAmount - dt / BLINK_FADE_SECONDS);

    this.apply();
  }

  private ease(target: number, dt: number): void {
    if (dt <= 0) return;
    const speed = target > this.amount ? CLOSING : OPENING;
    const off = this.amount - target;
    const push = this.rate + speed * off;
    const left = Math.exp(-speed * dt);
    this.amount = Math.min(1, Math.max(0, target + (off + push * dt) * left));
    this.rate = (this.rate - speed * push * dt) * left;
  }

  /**
   * Darken for an eye this close to a wall (`eyeCoverFor`). Rising is immediate — one frame of
   * the far side of a wall is the frame a peeker wanted — and falling is a short fade.
   */
  setEyeCover(target: number, dt: number): void {
    const t = Math.max(0, Math.min(1, target));
    this.eyeAmount = t >= this.eyeAmount ? t : Math.max(t, this.eyeAmount - dt / EYE_RELEASE_SECONDS);
    this.apply();
  }

  /** Current eye cover, 0..1. */
  get eyeCover(): number {
    return this.eyeAmount;
  }

  private apply(): void {
    const cover = Math.max(this.blinkAmount, this.eyeAmount);
    const visible = this.amount > 0.01 || cover > 0.01;
    this.mesh.visible = visible;
    if (visible) {
      this.material.uniforms.uAmount!.value = this.amount;
      this.material.uniforms.uBlink!.value = cover;
    }
  }

  /**
   * Cover the whole view and fade back in: the standard way to show a teleport in a headset.
   *
   * A respawn or a kickoff moved the world around a stationary head in one frame, with nothing in
   * between. Cutting to black and fading in over a quarter of a second reads as a cut, the way a
   * film edit does, instead of as the world lurching. Applied whatever the vignette setting — a
   * player who turned the vignette off still gets no benefit from seeing the jump.
   */
  blink(): void {
    this.blinkAmount = 1;
    this.mesh.visible = true;
    this.material.uniforms.uBlink!.value = 1;
  }

  /** Current blink cover, 0..1. */
  get blinkCover(): number {
    return this.blinkAmount;
  }

  /** Current strength, 0..1. Exposed for tests and the settings preview. */
  get intensity(): number {
    return this.amount;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
