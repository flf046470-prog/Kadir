import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cardPosition } from './LoadingCard.js';

describe('the words a headset is shown between two worlds', () => {
  const eye = new THREE.Vector3(12, 1.6, -4);

  it('hang level in front of the player, at arm’s length and a bit, whatever they are looking at', () => {
    for (const looking of [new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 1), new THREE.Vector3(0.6, -0.7, 0.2), new THREE.Vector3(-0.3, 0.9, 0.1)]) {
      const at = cardPosition(eye, looking);
      expect(at.y).toBe(eye.y);
      expect(at.distanceTo(eye)).toBeCloseTo(1.7, 5);
      const flat = new THREE.Vector3(looking.x, 0, looking.z).normalize();
      expect(at.clone().sub(eye).normalize().dot(flat)).toBeCloseTo(1, 5);
    }
  });

  it('are somewhere sensible for a head looking straight down', () => {
    const at = cardPosition(eye, new THREE.Vector3(0, -1, 0));
    expect(Number.isFinite(at.x + at.y + at.z)).toBe(true);
    expect(at.distanceTo(eye)).toBeCloseTo(1.7, 5);
  });
});
