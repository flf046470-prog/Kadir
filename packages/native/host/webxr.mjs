/** `navigator.xr` on OpenXR: the part of WebXR three.js and the game use, from one block of numbers a frame (`addon/xr.cc`). */
import { WebGLFramebuffer } from './gl.mjs';

const EYES = 5, EYE = 11, HANDS = 27, HAND = 24, JOINTS = 75, BLOCK = 75 + 2 * 26 * 8;
const STATE_VISIBLE = 4, STATE_FOCUSED = 5;
/** WebXR's joints, in OpenXR's order, which has a palm before them. */
const JOINT_NAMES = ['wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  ...['index', 'middle', 'ring', 'pinky'].flatMap((f) => ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'].map((j) => `${f}-finger-${j}`))];

export class XRRigidTransform {
  constructor(position = {}, orientation = {}) {
    const { x = 0, y = 0, z = 0 } = position, q = { x: 0, y: 0, z: 0, w: 1, ...plain(orientation) };
    this.position = { x, y, z, w: 1 }; this.orientation = q; this.matrix = compose(new Float32Array(16), x, y, z, q.x, q.y, q.z, q.w);
  }
  get inverse() {
    const { x, y, z, w } = this.orientation, p = turn(-x, -y, -z, w, -this.position.x, -this.position.y, -this.position.z);
    return new XRRigidTransform(p, { x: -x, y: -y, z: -z, w });
  }
}
const plain = (q) => ({ x: q.x ?? 0, y: q.y ?? 0, z: q.z ?? 0, w: q.w ?? 1 });
function compose(m, px, py, pz, x, y, z, w) {
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w); m[3] = 0;
  m[4] = 2 * (x * y - z * w); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z + x * w); m[7] = 0;
  m[8] = 2 * (x * z + y * w); m[9] = 2 * (y * z - x * w); m[10] = 1 - 2 * (x * x + y * y); m[11] = 0;
  m[12] = px; m[13] = py; m[14] = pz; m[15] = 1;
  return m;
}
function turn(x, y, z, w, vx, vy, vz) {
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return { x: vx + w * tx + y * tz - z * ty, y: vy + w * ty + z * tx - x * tz, z: vz + w * tz + x * ty - y * tx };
}
function mul(a, b) { return { x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z }; }

class XRSpace extends EventTarget {
  /** Where the pose is in the block, or -1 for the room itself. */
  constructor(at = -1, known = null) { super(); this.at = at; this.known = known; this.offset = null; }
}
class XRReferenceSpace extends XRSpace {
  getOffsetReferenceSpace(offset) {
    const space = new XRReferenceSpace(this.at, this.known), was = this.offset;
    if (!was) space.offset = offset;
    else { const p = turn(was.orientation.x, was.orientation.y, was.orientation.z, was.orientation.w, offset.position.x, offset.position.y, offset.position.z); space.offset = new XRRigidTransform({ x: p.x + was.position.x, y: p.y + was.position.y, z: p.z + was.position.z }, mul(was.orientation, offset.orientation)); }
    return space;
  }
  boundsGeometry = [];
}
class XRWebGLLayer {
  constructor(session, gl, init = {}) {
    const made = session.native.layer(init.framebufferScaleFactor ?? 1, init.antialias === false ? 1 : 4);
    if (made.error) throw new Error(made.error);
    this.framebuffer = new WebGLFramebuffer(0); this.framebuffer.headset = true;
    this.framebufferWidth = made.width; this.framebufferHeight = made.height; this.antialias = made.samples > 1; this.ignoreDepthValues = true;
    this.session = session; this.fovea = 0; session.gl = gl;
  }
  get fixedFoveation() { return this.fovea; }
  set fixedFoveation(level) { this.fovea = Math.min(1, Math.max(0, level)); this.session.native.setFoveation(Math.round(this.fovea * 3)); }
  getViewport(view) { const w = this.framebufferWidth / 2; return { x: view.eye === 'right' ? w : 0, y: 0, width: w, height: this.framebufferHeight }; }
}

class XRFrame {
  constructor(session) { this.session = session; this.predictedDisplayTime = 0; }
  getViewerPose(space) {
    const { block, renderState } = this.session;
    if (!block[4]) return null;
    const views = ['left', 'right'].map((eye, i) => {
      const at = EYES + i * EYE, transform = read(block, at, space);
      return { eye, transform, projectionMatrix: lens(block, at + 7, renderState.depthNear, renderState.depthFar), recommendedViewportScale: null, requestViewportScale() {} };
    });
    const [l, r] = views.map((v) => v.transform.position);
    return { views, transform: new XRRigidTransform({ x: (l.x + r.x) / 2, y: (l.y + r.y) / 2, z: (l.z + r.z) / 2 }, views[0].transform.orientation), emulatedPosition: false };
  }
  getPose(space, base) {
    const { block } = this.session;
    if (space.at < 0) return { transform: new XRRigidTransform(), emulatedPosition: false };
    if (space.known !== null && !block[space.known]) return null;
    return { transform: read(block, space.at, base), emulatedPosition: false };
  }
  getJointPose(joint, base) {
    const { block } = this.session, radius = block[joint.at + 7];
    return block[joint.known] && radius >= 0 ? { transform: read(block, joint.at, base), radius, emulatedPosition: false } : null;
  }
  fillPoses() { return false; }
}
function read(b, at, base) {
  const pose = new XRRigidTransform({ x: b[at], y: b[at + 1], z: b[at + 2] }, { x: b[at + 3], y: b[at + 4], z: b[at + 5], w: b[at + 6] });
  if (!base?.offset) return pose;
  const o = base.offset.inverse, p = turn(o.orientation.x, o.orientation.y, o.orientation.z, o.orientation.w, pose.position.x, pose.position.y, pose.position.z);
  return new XRRigidTransform({ x: p.x + o.position.x, y: p.y + o.position.y, z: p.z + o.position.z }, mul(o.orientation, pose.orientation));
}
function lens(b, at, near, far) {
  const l = Math.tan(b[at]), r = Math.tan(b[at + 1]), u = Math.tan(b[at + 2]), d = Math.tan(b[at + 3]), m = new Float32Array(16);
  m[0] = 2 / (r - l); m[5] = 2 / (u - d); m[8] = (r + l) / (r - l); m[9] = (u + d) / (u - d); m[11] = -1;
  if (far === Infinity) { m[10] = -1; m[14] = -2 * near; } else { m[10] = -(far + near) / (far - near); m[14] = (-2 * far * near) / (far - near); }
  return m;
}

/** One of the two things a player holds: a controller, or the bare hand itself. */
function source(session, side, bare) {
  const at = HANDS + side * HAND, known = at + 23;
  const base = { handedness: side ? 'right' : 'left', targetRayMode: 'tracked-pointer', at, skipRendering: false };
  if (bare) {
    const hand = new Map(JOINT_NAMES.map((name, i) => { const s = new XRSpace(JOINTS + side * 208 + (i + 1) * 8, known); s.jointName = name; return [name, s]; }));
    const grip = JOINTS + side * 208;  // the palm
    return { ...base, bare, profiles: ['generic-hand-select', 'generic-hand'], hand, gripSpace: new XRSpace(grip, known), targetRaySpace: new XRSpace(at + 10, at + 9), gamepad: null, down: [false, false] };
  }
  const buttons = Array.from({ length: 6 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pulse = (strength, ms) => { session.native.pulse(side, Math.min(1, Math.max(0, strength)), ms); return Promise.resolve(true); };
  return {
    ...base, bare, profiles: ['meta-quest-touch-plus', 'oculus-touch-v3', 'oculus-touch-v2', 'oculus-touch', 'generic-trigger-squeeze-thumbstick'], hand: undefined,
    gripSpace: new XRSpace(at + 2, at + 1), targetRaySpace: new XRSpace(at + 10, at + 9), down: [false, false],
    gamepad: { id: '', index: -1, connected: true, mapping: 'xr-standard', timestamp: 0, axes: [0, 0, 0, 0], buttons, hapticActuators: [{ type: 'vibration', pulse, playEffect: (_kind, o = {}) => pulse(o.strongMagnitude ?? o.weakMagnitude ?? 0.5, o.duration ?? 50) }] },
  };
}

class XRSession extends EventTarget {
  renderState = { depthNear: 0.1, depthFar: 1000, baseLayer: null, layers: [] };
  inputSources = []; environmentBlendMode = 'opaque'; interactionMode = 'world-space'; enabledFeatures = ['viewer', 'local', 'local-floor', 'hand-tracking'];
  visibilityState = 'visible-blurred'; block = new Float64Array(BLOCK); callbacks = new Map(); next = 1; gl = null; over = false;
  constructor(native, clock) { super(); this.native = native; this.clock = clock; this.frame = new XRFrame(this); this.held = [null, null]; }
  updateRenderState(state) { for (const [k, v] of Object.entries(state)) if (v !== undefined) this.renderState[k] = v; }
  requestAnimationFrame(callback) { this.callbacks.set(this.next, callback); return this.next++; }
  cancelAnimationFrame(id) { this.callbacks.delete(id); }
  requestReferenceSpace(kind) { return Promise.resolve(kind === 'viewer' ? new XRReferenceSpace(EYES, 4) : new XRReferenceSpace()); }
  get frameRate() { return this.block[3] || undefined; }
  get supportedFrameRates() { const r = this.native.rates(); return r.length ? Float32Array.from(r) : undefined; }
  updateTargetFrameRate(rate) { this.native.setRate(rate); return Promise.resolve(); }
  end() { this.native.quit(); return new Promise((ok) => { this.addEventListener('end', () => ok(), { once: true }); }); }
  tell(type, extra) { this.dispatchEvent(Object.assign(new Event(type), { session: this }, extra)); }

  /** One turn: false when the headset wants no more of it. */
  step() {
    const wants = this.native.poll();
    if (wants === 2) { this.finish(); return false; }
    if (wants === 0) { this.show('hidden'); return true; }
    const layer = this.renderState.baseLayer, drawn = this.native.begin(this.block);
    this.show(this.block[2] === STATE_FOCUSED ? 'visible' : this.block[2] === STATE_VISIBLE ? 'visible-blurred' : 'hidden');
    if (drawn && layer) { layer.framebuffer._ = this.block[0]; this.gl.rebind(layer.framebuffer); }
    try {
      this.input();
      if (drawn) {
        const due = [...this.callbacks.values()]; this.callbacks.clear();
        this.frame.predictedDisplayTime = this.block[1];
        for (const callback of due) { try { callback(this.clock(), this.frame); } catch (error) { report(error); } }
      }
    } finally { this.native.end(drawn); }
    return true;
  }
  show(state) { if (state !== this.visibilityState) { this.visibilityState = state; this.tell('visibilitychange'); } }
  finish() { if (this.over) return; this.over = true; this.visibilityState = 'hidden'; this.tell('end'); }

  input() {
    const b = this.block, added = [], removed = [];
    for (let side = 0; side < 2; side++) {
      const at = HANDS + side * HAND, kind = b[at] ? 'held' : b[at + 23] ? 'bare' : null, was = this.held[side];
      if ((was ? (was.bare ? 'bare' : 'held') : null) !== kind) {
        if (was) removed.push(was);
        this.held[side] = kind ? source(this, side, kind === 'bare') : null;
        if (kind) added.push(this.held[side]);
      }
    }
    if (added.length || removed.length) { this.inputSources = this.held.filter(Boolean); this.tell('inputsourceschange', { added, removed }); }
    for (const s of this.inputSources) {
      let trigger, squeeze = false;
      if (s.bare) { this.point(s); trigger = this.pinch(s); }
      else {
        const { buttons, axes } = s.gamepad, pressed = b[s.at + 21], touched = b[s.at + 22];
        for (let i = 0; i < 6; i++) { const v = i === 0 ? b[s.at + 17] : i === 1 ? b[s.at + 18] : (pressed >> i) & 1; buttons[i].value = v; buttons[i].pressed = i < 2 ? v > 0.5 : v === 1; buttons[i].touched = v > 0 || ((touched >> i) & 1) === 1; }
        axes[2] = b[s.at + 19]; axes[3] = b[s.at + 20];
        trigger = buttons[0].pressed; squeeze = buttons[1].pressed;
      }
      this.edge(s, 0, trigger, 'select'); this.edge(s, 1, squeeze, 'squeeze');
    }
  }
  edge(s, i, now, name) {
    if (s.down[i] === now) return;
    s.down[i] = now; const extra = { inputSource: s, frame: this.frame };
    if (now) this.tell(`${name}start`, extra); else { this.tell(name, extra); this.tell(`${name}end`, extra); }
  }
  /** Thumb and forefinger together, and let go of a little wider apart, so it does not chatter. */
  pinch(s) {
    const b = this.block, j = JOINTS + (s.handedness === 'right' ? 208 : 0), a = j + 5 * 8, c = j + 10 * 8;
    if (b[a + 7] < 0 || b[c + 7] < 0) return false;
    return Math.hypot(b[a] - b[c], b[a + 1] - b[c + 1], b[a + 2] - b[c + 2]) < (s.down[0] ? 0.03 : 0.018);
  }
  /** A bare hand points from the shoulder through the knuckle: steadier than the finger, which moves to pinch. */
  point(s) {
    const b = this.block, right = s.handedness === 'right', k = JOINTS + (right ? 208 : 0) + 7 * 8;
    b[s.at + 9] = b[k + 7] >= 0 ? 1 : 0;
    if (!b[s.at + 9]) return;
    const h = turn(0, Math.sin(yaw(b) / 2), 0, Math.cos(yaw(b) / 2), right ? 0.17 : -0.17, -0.2, 0.02);
    const x = b[k] - (b[EYES] + h.x), y = b[k + 1] - (b[EYES + 1] + h.y), z = b[k + 2] - (b[EYES + 2] + h.z);
    const pan = Math.atan2(-x, -z), tilt = Math.atan2(y, Math.hypot(x, z));
    const q = mul({ x: 0, y: Math.sin(pan / 2), z: 0, w: Math.cos(pan / 2) }, { x: Math.sin(tilt / 2), y: 0, z: 0, w: Math.cos(tilt / 2) });
    b[s.at + 10] = b[k]; b[s.at + 11] = b[k + 1]; b[s.at + 12] = b[k + 2]; b[s.at + 13] = q.x; b[s.at + 14] = q.y; b[s.at + 15] = q.z; b[s.at + 16] = q.w;
  }
}
function yaw(b) { const f = turn(b[EYES + 3], b[EYES + 4], b[EYES + 5], b[EYES + 6], 0, 0, -1); return Math.atan2(-f.x, -f.z); }
function report(error) { console.error('[frame]', error?.stack ?? error); }

export function createXr(native, clock) {
  const xr = Object.assign(new EventTarget(), {
    session: null,
    isSessionSupported: (mode) => Promise.resolve(mode === 'immersive-vr' && native.xr.supported()),
    async requestSession(mode) {
      if (mode !== 'immersive-vr') throw new Error(`no ${mode} here`);
      if (xr.session && !xr.session.over) throw new Error('already in VR');
      const wrong = native.xr.start(0);
      if (wrong) throw new Error(wrong);
      xr.session = new XRSession(native.xr, clock);
      return xr.session;
    },
  });
  Object.assign(globalThis, { XRRigidTransform, XRWebGLLayer, XRSession, XRFrame, XRSpace, XRReferenceSpace });
  return xr;
}
