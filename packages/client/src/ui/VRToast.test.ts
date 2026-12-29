import { describe, expect, it } from 'vitest';
import { toastLook, toastYaw } from './VRToast.js';

const DT = 1 / 72;

describe('the sign a headset is told things on', () => {
  it('stays where it hangs through a glance, and comes round after a turn', () => {
    const hang = { yaw: 0, following: false };
    for (let i = 0; i < 72; i++) toastYaw(hang, 0.4, DT);
    expect(hang.yaw).toBe(0);
    for (let i = 0; i < 72; i++) toastYaw(hang, 2, DT);
    expect(Math.abs(hang.yaw - 2)).toBeLessThan(0.07);
  });

  it('goes the short way round, and never in a jump', () => {
    const hang = { yaw: 3, following: false };
    let most = 0;
    for (let i = 0; i < 72; i++) {
      const before = hang.yaw;
      most = Math.max(most, Math.abs(toastYaw(hang, -2.6, DT) - before));
    }
    expect(hang.yaw).toBeGreaterThan(3);
    expect(most).toBeLessThan(0.08);
  });

  it('is up at once, full size soon after, and faded out by its end', () => {
    expect(toastLook(0.05, 2).opacity).toBeGreaterThan(0.6);
    expect(toastLook(0.2, 2)).toEqual({ scale: 1, opacity: 1 });
    expect(toastLook(1.99, 2).opacity).toBeLessThan(0.1);
    for (let t = 0; t < 2; t += 0.01) expect(toastLook(t, 2).scale).toBeLessThan(1.15);
  });
});
