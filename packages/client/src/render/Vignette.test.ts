import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Vignette } from './Vignette.js';

const STILL = { speed: 0, turning: false, airborne: false, strength: 0 };

describe('teleport blink', () => {
  it('covers the view at once and fades back in within a third of a second', () => {
    const camera = new THREE.PerspectiveCamera();
    const vignette = new Vignette(camera);
    vignette.blink();
    expect(vignette.blinkCover).toBe(1);
    const mesh = camera.children[0] as THREE.Mesh;
    expect(mesh.visible).toBe(true);
    vignette.update(1 / 60, STILL);
    expect(vignette.blinkCover).toBeGreaterThan(0.9);
    for (let i = 0; i < 20; i++) vignette.update(1 / 60, STILL);
    expect(vignette.blinkCover).toBe(0);
    expect(mesh.visible).toBe(false);
  });

  it('blinks even for a player who switched the comfort vignette off', () => {
    const camera = new THREE.PerspectiveCamera();
    const vignette = new Vignette(camera);
    vignette.update(1 / 60, { ...STILL, speed: 20 });
    expect(vignette.intensity).toBe(0);
    vignette.blink();
    vignette.update(1 / 60, { ...STILL, speed: 20 });
    expect(vignette.blinkCover).toBeGreaterThan(0.9);
    expect((camera.children[0] as THREE.Mesh).visible).toBe(true);
  });
});

describe('eye cover', () => {
  it('goes black the frame the eye enters a wall, even with the vignette off, and clears quickly after', () => {
    const camera = new THREE.PerspectiveCamera();
    const vignette = new Vignette(camera);
    const mesh = camera.children[0] as THREE.Mesh;
    vignette.update(1 / 72, STILL);
    vignette.setEyeCover(1, 1 / 72);
    expect(vignette.eyeCover).toBe(1);
    expect(mesh.visible).toBe(true);
    expect((mesh.material as THREE.ShaderMaterial).uniforms.uBlink!.value).toBe(1);
    // The vignette's own per-frame update must not wipe it out.
    vignette.update(1 / 72, STILL);
    expect(mesh.visible).toBe(true);
    for (let i = 0; i < 12; i++) {
      vignette.update(1 / 72, STILL);
      vignette.setEyeCover(0, 1 / 72);
    }
    expect(vignette.eyeCover).toBe(0);
    expect(mesh.visible).toBe(false);
  });
});

const DEG = 180 / Math.PI;

describe('the pane that darkens a headset', () => {
  it('reaches past the edge of the view from either eye, on the widest headsets there are', () => {
    const camera = new THREE.PerspectiveCamera();
    const vignette = new Vignette(camera);
    const pane = camera.children[0] as THREE.Mesh;
    camera.updateMatrixWorld(true);
    pane.geometry.computeBoundingBox();
    const { min, max } = pane.geometry.boundingBox!.clone().applyMatrix4(pane.matrixWorld);
    // An eye stands up to 36 mm off the middle of the head. A Quest 3 sees about 55 degrees outwards
    // and 48 up; a Pimax past 60. The corners are where a flat pane runs out last, so the sides decide.
    for (const eye of [-0.036, 0.036]) {
      const out = Math.min(Math.atan((max.x - eye) / -max.z), Math.atan((eye - min.x) / -min.z)) * DEG;
      expect(out).toBeGreaterThan(65);
    }
    expect(Math.atan(max.y / -max.z) * DEG).toBeGreaterThan(65);
    vignette.dispose();
  });

  it('keeps its rings at the angle they were tuned at, whatever the size of the pane', () => {
    const camera = new THREE.PerspectiveCamera();
    const vignette = new Vignette(camera);
    const pane = camera.children[0] as THREE.Mesh;
    const shader = (pane.material as THREE.ShaderMaterial).fragmentShader;
    const perUv = Number(/distance\(vUv, vec2\(0\.5\)\) \* ([\d.]+)/.exec(shader)?.[1]);
    const side = (pane.geometry as THREE.PlaneGeometry).parameters.width;
    // d = 1 falls 0.744 m out at 0.6 m away, 51 degrees: where the edge of the old pane was.
    expect((1 / perUv) * side).toBeCloseTo(0.744, 3);
    vignette.dispose();
  });
});

describe('the edges of a run', () => {
  const RUN = { speed: 7, turning: false, airborne: false, strength: 0.5 };
  const DT = 1 / 72;
  /** Leaping along: a tenth of a second on the ground, a third in the air. */
  function leaping(vignette: Vignette, seconds: number): number[] {
    return Array.from({ length: Math.round(seconds / DT) }, (_, i) => {
      vignette.update(DT, { ...RUN, airborne: (i * DT) % 0.45 > 0.1 });
      return vignette.intensity;
    });
  }

  it('hold still through the leaps it is made of, where they opened and closed at each', () => {
    const seen = leaping(new Vignette(new THREE.PerspectiveCamera()), 4).slice(144);
    expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(0.02);
    expect(Math.min(...seen)).toBeGreaterThan(0.3);
  });

  it('start gently both ways, and open slower than they close', () => {
    const vignette = new Vignette(new THREE.PerspectiveCamera());
    const until = (input: typeof RUN, done: (x: number) => boolean) => {
      let t = 0;
      for (; !done(vignette.intensity) && t < 5; t += DT) vignette.update(DT, input);
      return t;
    };
    vignette.update(DT, RUN);
    expect(vignette.intensity).toBeLessThan(0.01);
    const closing = until(RUN, (x) => x > 0.3);
    for (let i = 0; i < 200; i++) vignette.update(DT, RUN);
    const opening = until({ ...RUN, speed: 0 }, (x) => x < 0.05);
    expect(closing).toBeLessThan(0.6);
    expect(opening).toBeGreaterThan(closing);
    expect(opening).toBeLessThan(1.2);
  });

  it('are not closed by a leap from standing', () => {
    const vignette = new Vignette(new THREE.PerspectiveCamera());
    for (let i = 0; i < 40; i++) vignette.update(DT, { ...RUN, airborne: true });
    expect(vignette.intensity).toBe(0);
  });
});
