import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_SURFACE, PhysicsWorld, makeRaycastResult, vec3 } from '@kc/core';
import type { Collider } from '@kc/core';

import {
  CONTACT_SHADOW_FADE,
  CONTACT_SHADOW_REACH,
  CONTACT_SHADOW_STRENGTH,
  ContactShadows,
  FEET_FADE,
  createContactShadowMaterial,
  measureFootprint,
  placeContactShadow,
} from './ContactShadows.js';
import type { ShadowCaster } from './ContactShadows.js';

const footprint = { across: 0.3, along: 0.6, centre: -0.2 };

function caster(x: number, y: number, z: number, yaw = 0): ShadowCaster {
  return { x, y, z, yaw, footprint };
}

/** A hit on flat ground at `y`, or on a surface with the given normal. */
function hitAt(y: number, normal = { x: 0, y: 1, z: 0 }) {
  const hit = makeRaycastResult();
  hit.hit = true;
  hit.point = { x: 0, y, z: 0 };
  hit.normal = normal;
  return hit;
}

/** Where the patch's corners land in the world, as the drawn unit square (±1 in X and Z) maps them. */
function corners(matrix: THREE.Matrix4): THREE.Vector3[] {
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([x, z]) => new THREE.Vector3(x, 0, z).applyMatrix4(matrix));
}

function floor(top = 0): Collider {
  return { kind: 'box', id: 0, center: vec3(0, top - 0.5, 0), half: vec3(20, 0.5, 20), yaw: 0, surface: { ...DEFAULT_SURFACE } };
}

describe('a contact shadow', () => {
  it('lies on the ground under its caster, at full strength while it stands there', () => {
    const m = new THREE.Matrix4();
    const strength = placeContactShadow(caster(0, 0, 0), hitAt(0), m);
    expect(strength).toBeCloseTo(CONTACT_SHADOW_STRENGTH);
    const position = new THREE.Vector3().setFromMatrixPosition(m);
    expect(position.y).toBeGreaterThan(0);
    expect(position.y).toBeLessThan(0.05);
    // Faces up: the drawn square's normal is the ground's.
    const up = new THREE.Vector3(0, 1, 0).transformDirection(m);
    expect(up.y).toBeCloseTo(1);
    // And is not a mirror image: a negative determinant flips the winding, the square's face turns
    // to the ground, and a front-side material culls every patch in the game.
    for (const yaw of [0, 1, 2.5, -2]) {
      placeContactShadow(caster(0, 0, 0, yaw), hitAt(0), m);
      expect(m.determinant()).toBeGreaterThan(0);
    }
  });

  it('fades and spreads as the caster rises, and is gone past the fade height', () => {
    const m = new THREE.Matrix4();
    const low = placeContactShadow(caster(0, 0.5, 0), hitAt(0), m) as number;
    const lowWidth = corners(m)[0]!.distanceTo(corners(m)[1]!);
    const high = placeContactShadow(caster(0, 3, 0), hitAt(0), m) as number;
    const highWidth = corners(m)[0]!.distanceTo(corners(m)[1]!);
    expect(low).toBeLessThan(CONTACT_SHADOW_STRENGTH);
    expect(high).toBeLessThan(low);
    expect(highWidth).toBeGreaterThan(lowWidth);
    expect(placeContactShadow(caster(0, CONTACT_SHADOW_FADE + 0.1, 0), hitAt(0), m)).toBeNull();
  });

  it('draws nothing with no ground under it, or on a wall the ray only grazed', () => {
    const m = new THREE.Matrix4();
    expect(placeContactShadow(caster(0, 0, 0), makeRaycastResult(), m)).toBeNull();
    expect(placeContactShadow(caster(0, 0, 0), hitAt(0, { x: 1, y: 0, z: 0 }), m)).toBeNull();
  });

  it('runs its long axis the way the body faces, and sits behind it as a tail does', () => {
    const m = new THREE.Matrix4();
    // Facing +X: forward is (sin yaw, 0, cos yaw) = (1, 0, 0).
    placeContactShadow(caster(0, 0, 0, Math.PI / 2), hitAt(0), m);
    const along = new THREE.Vector3(0, 0, 1).transformDirection(m);
    expect(Math.abs(along.x)).toBeCloseTo(1);
    const [a, b, c] = corners(m);
    // The square's Z edge is the body's length, reaching past it: 2 × along × reach.
    expect(b!.distanceTo(c!)).toBeCloseTo(2 * footprint.along * CONTACT_SHADOW_REACH, 3);
    expect(a!.distanceTo(b!)).toBeCloseTo(2 * footprint.across * CONTACT_SHADOW_REACH, 3);
    // `centre` is −0.2: behind a body facing +X is −X.
    expect(new THREE.Vector3().setFromMatrixPosition(m).x).toBeCloseTo(footprint.centre, 3);
  });

  it('tilts with a slope rather than cutting into it', () => {
    const m = new THREE.Matrix4();
    const normal = new THREE.Vector3(0.5, 1, 0).normalize();
    placeContactShadow(caster(0, 0, 0), hitAt(0, { x: normal.x, y: normal.y, z: normal.z }), m);
    // Every corner lies in the slope's plane through the hit point (lifted a hair along the normal).
    for (const corner of corners(m)) expect(corner.dot(normal)).toBeCloseTo(0.02, 3);
  });

  it('is drawn only when the shadow map is off', () => {
    const world = new PhysicsWorld([floor(0)]);
    const shadows = new ContactShadows();
    const casters = [caster(1, 0, 1), caster(-2, 1, 3)];
    shadows.update(casters, world, true);
    expect(shadows.mesh.count).toBe(2);
    expect(shadows.mesh.visible).toBe(true);
    shadows.update(casters, world, false);
    expect(shadows.mesh.count).toBe(0);
    expect(shadows.mesh.visible).toBe(false);
    // Under somebody's feet it is dark either way, until they leave the ground.
    const stands = { ...caster(0, 0, 0), feet: true };
    shadows.update([stands], world, false);
    expect(shadows.mesh.count).toBe(1);
    shadows.update([stands], world, true);
    expect(shadows.mesh.count).toBe(2);
    shadows.update([{ ...stands, y: FEET_FADE + 0.05 }], world, false);
    expect(shadows.mesh.count).toBe(0);
    shadows.dispose();
  });

  it('finds the real ground under each caster through the physics world', () => {
    const world = new PhysicsWorld([floor(2)]);
    const shadows = new ContactShadows();
    shadows.update([caster(3, 2, -1)], world, true);
    const m = new THREE.Matrix4();
    shadows.mesh.getMatrixAt(0, m);
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    expect(p.y).toBeCloseTo(2.02, 2);
    expect(p.x).toBeCloseTo(3, 3);
    // Out over the edge of the floor there is nothing to lie on.
    shadows.update([caster(30, 2, 0)], world, true);
    expect(shadows.mesh.count).toBe(0);
    shadows.dispose();
  });
});

describe('a footprint', () => {
  it('is measured from the body, not tabled', () => {
    const body = new THREE.Group();
    // A long, narrow body with a tail lying out behind it, as a quadruped's model is.
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 1.2));
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.8));
    tail.position.z = -0.9;
    body.add(torso, tail);
    body.rotation.y = 1.1; // a turned body measures the same in its own frame
    const f = measureFootprint(body, body)!;
    // Torso z −0.6..0.6, tail −1.3..−0.5: the patch runs −1.3..0.6.
    expect(f.across).toBeCloseTo(0.2, 2);
    expect(f.along).toBeCloseTo(0.95, 2);
    expect(f.centre).toBeCloseTo(-0.35, 2);
  });

  it('has nothing to measure on an empty object', () => {
    const empty = new THREE.Group();
    expect(measureFootprint(empty, empty)).toBeNull();
  });
});

describe('the contact shadow material', () => {
  it('fades into fog, of either kind, rather than drawing a hole in a white-out', () => {
    const material = createContactShadowMaterial();
    expect(material.fog).toBe(true);
    expect(material.fragmentShader).toContain('a *= 1.0 - fogAmount');
    expect(material.fragmentShader).toContain('FOG_EXP2');
    expect(Object.keys(material.uniforms)).toEqual(expect.arrayContaining(['fogDensity', 'fogNear', 'fogFar']));
    expect(material.depthWrite).toBe(false);
    material.dispose();
  });
});
