/* Mock immersive-vr WebXR session injected into headless Chromium (used by xr_test.cjs, xr_ui_test.cjs, xr_bench.cjs).
 * window.__xrMock: left/right input sources, head matrix, frames counter, setVisibility(state), manual frame stepping. */
const MOCK = () => {
  const persp = (fovy, asp, n, f) => { const q = 1 / Math.tan(fovy / 2), o = new Float32Array(16); o[0] = q / asp; o[5] = q; o[10] = -(f + n) / (f - n); o[11] = -1; o[14] = -2 * f * n / (f - n); return o; };
  const T = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
  const pad = (axes, buttons) => ({ axes, buttons: buttons.map((p) => ({ pressed: p, value: p ? 1 : 0 })) });
  const left = { handedness: 'left', gripSpace: { id: 'L' }, targetRaySpace: { id: 'L' }, gamepad: pad([0, 0, 0, -1], [false, false, false, false, false, false]) };
  const right = { handedness: 'right', gripSpace: { id: 'R' }, targetRaySpace: { id: 'R' }, gamepad: pad([0, 0, 0, 0], [false, false, false, false, false, false]) };
  window.__xrMock = { left, right, frames: 0, head: T(0, 1.65, 0), manual: false, pending: null, T, sessions: 0 };
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const inv = (m) => { const o = new Float32Array(16); for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) o[j * 4 + i] = m[i * 4 + j]; o[12 + i] = -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]); } o[15] = 1; return o; };
  window.XRRigidTransform = class { constructor(p, q) { const s = 2 * q.y * q.w, c = 1 - 2 * q.y * q.y; this.matrix = new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, p.x, p.y, p.z, 1]); } };
  const space = (off) => ({ off, getOffsetReferenceSpace: (t) => space(mul(off, t.matrix)) });   // off: this space's origin in the floor space
  class Layer { constructor(s, gl, o = {}) { this.scale = o.framebufferScaleFactor; this.fixedFoveation = 0; window.__xrMock.layers = (window.__xrMock.layers || 0) + 1; this.framebuffer = null; this.w = gl.drawingBufferWidth; this.h = gl.drawingBufferHeight; } getViewport(v) { const w = this.w / 2; return { x: v.eye === 'left' ? 0 : w, y: 0, width: w, height: this.h }; } }
  window.XRWebGLLayer = Layer;
  const session = {
    inputSources: [left, right], renderState: {}, listeners: {}, visibilityState: 'visible',
    updateRenderState(s) { Object.assign(this.renderState, s); },
    async requestReferenceSpace() { return space(T(0, 0, 0)); },
    requestAnimationFrame(cb) { const M = window.__xrMock; if (M.manual) { M.pending = cb; return 0; } return requestAnimationFrame((t) => { M.frames++; cb(t, frame); }); },
    addEventListener(n, f) { this.listeners[n] = f; },
    end() { this.listeners.end && this.listeners.end(); },
  };
  const frame = {
    session,
    getViewerPose(sp) {
      const asp = (session.renderState.baseLayer.w / 2) / session.renderState.baseLayer.h;
      const h = mul(inv(sp.off), window.__xrMock.head), off = (d) => { const o = new Float32Array(h); o[12] += h[0] * d; o[13] += h[1] * d; o[14] += h[2] * d; return o; };
      return { transform: { matrix: h }, views: ['left', 'right'].map((eye, i) => ({ eye, transform: { matrix: off(i ? 0.032 : -0.032) }, projectionMatrix: persp(1.6, asp, 0.05, 900) })) };
    },
    getPose(space) { if (space.matrix) return { transform: { matrix: space.matrix } }; return { transform: { matrix: space.id === 'R' ? T(0.22, 1.25, -0.38) : T(-0.22, 1.25, -0.38) } }; },
  };
  window.__xrMock.step = (t) => { const M = window.__xrMock, cb = M.pending; M.pending = null; M.frames++; cb(t, frame); };
  window.__xrMock.setVisibility = (v) => { session.visibilityState = v; session.listeners.visibilitychange && session.listeners.visibilitychange({ session }); };
  Object.defineProperty(navigator, 'xr', { value: { isSessionSupported: async () => true, requestSession: async () => { window.__xrMock.sessions++; return session; } } });
  const proto = WebGLRenderingContext.prototype;
  proto.makeXRCompatible = function () { return Promise.resolve(); };
};

module.exports = MOCK;
