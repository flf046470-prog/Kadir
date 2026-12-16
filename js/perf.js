/* ANTARKTIKA // WHITEOUT — performance overlay for device testing.
 * Enable with ?perf=1 (or localStorage antarktikaPerf=1, or a triple tap on the
 * compass). Shows FPS, frame-time p95, WebGL draw calls and triangles per frame,
 * the A3D layer's own draws/lights/culling, quality level and texture memory.
 * Metrics are only collected when enabled. Rolling numbers are mirrored to window.ANTARKTIKA_PERF for automated tests. */
(() => {
  'use strict';
  let enabled = /[?&]perf=1/.test(location.search);
  try { enabled = enabled || localStorage.getItem('antarktikaPerf') === '1'; } catch (_) { /* ignore */ }
  const canvas = document.getElementById('world');
  const gl = canvas && canvas.getContext('webgl');
  const P = (window.ANTARKTIKA_PERF = { fps: 0, ms: 0, p95: 0, draws: 0, tris: 0, samples: [] });
  const box = document.createElement('pre');
  box.id = 'perfOverlay';
  box.style.cssText = 'position:fixed;left:max(8px,env(safe-area-inset-left));bottom:8px;z-index:30000;margin:0;padding:8px 10px;background:#02121bd9;color:#aef4ff;font:11px/1.45 ui-monospace,Menlo,monospace;pointer-events:none;white-space:pre;border:1px solid #4fc3d655;display:none';
  document.body.appendChild(box);

  // Don't wrap every draw call or run a second RAF loop during normal play.
  let draws = 0, tris = 0, last = null, acc = 0, n = 0;
  let mode = '', raf = null, restore = null;
  const win = [];
  function reset(nextMode) {
    mode = nextMode;
    last = null;
    acc = n = draws = tris = win.length = 0;
    P.fps = P.ms = P.p95 = P.draws = P.tris = 0;
    box.textContent = '';
  }
  function trackDraws() {
    if (!gl || restore) return;
    const da = gl.drawArrays, de = gl.drawElements;
    const arrays = function (mode, first, count) {
      draws++;
      if (mode === gl.TRIANGLES) tris += count / 3;
      return da.call(gl, mode, first, count);
    };
    const elements = function (mode, count, type, off) {
      draws++;
      if (mode === gl.TRIANGLES) tris += count / 3;
      return de.call(gl, mode, count, type, off);
    };
    gl.drawArrays = arrays;
    gl.drawElements = elements;
    restore = () => {
      if (gl.drawArrays === arrays) gl.drawArrays = da;
      if (gl.drawElements === elements) gl.drawElements = de;
      restore = null;
    };
  }
  function sample(now, source) {
    if (!enabled) return;
    if (source !== mode) reset(source);
    const dt = last === null ? 0 : now - last;
    last = now;
    P.draws = draws; P.tris = Math.round(tris); draws = tris = 0;
    if (dt <= 0) return;
    win.push(dt); if (win.length > 120) win.shift();
    acc += dt; n++;
    if (acc < 500) return;
    P.fps = Math.round(n * 1000 / acc);
    P.ms = +(acc / n).toFixed(1);
    const sorted = [...win].sort((a, b) => a - b);
    P.p95 = +sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(1);
    const xr = window.ANTARKTIKA_XR;
    const scale = source === 'xr' ? xr?.stats.scale : undefined;
    P.samples.push({ t: Math.round(now), source, fps: P.fps, ms: P.ms, p95: P.p95, draws: P.draws, tris: P.tris, scale });
    if (P.samples.length > 600) P.samples.shift();
    acc = n = 0;
    // A DOM overlay isn't visible in immersive VR. The wrist panel reads P.
    if (source === 'xr') return;
    if(!gl || !window.ICEWALK_ENGINE) {
      box.textContent = '2D yedek görünüm · VR ölçümü yok';
      return;
    }
    const A = window.ANTARKTIKA3D, d = window.ICEWALK_DIAGNOSTICS?.();
    box.textContent = `FPS ${P.fps}  ${P.ms} ms  p95 ${P.p95} ms\nWebGL draw ${P.draws}  üçgen ${P.tris.toLocaleString('tr-TR')}\n` +
      (A ? `A3D ${A.status}  draw ${A.stats.draws}  ışık ${A.stats.lights}  ayıklanan ${A.stats.culled}\nbölge ${A.zone || '-'}  doku ${(A.texBytes / 1048576 || 0).toFixed(1)} MB  yükleme ${A.loadMs} ms\n` : '') +
      `kalite ${window.ICEWALK_VISUALS?.quality}  çözünürlük ${canvas.width}x${canvas.height}  dpr ${devicePixelRatio}\n` +
      (d ? `konum ${d.position.join(', ')}  görev ${d.mission}` : '');
  }
  function frame(now) {
    if (!enabled) return;
    if (!window.ANTARKTIKA_XR?.active) sample(now, 'window');
    raf = requestAnimationFrame(frame);
  }
  function show(on) {
    enabled = on;
    box.style.display = on ? 'block' : 'none';
    reset('');
    if (on) {
      trackDraws();
      P.xrFrame = now => sample(now, 'xr');
      P.resetXR = () => reset('xr');
      if (raf === null) raf = requestAnimationFrame(frame);
    } else {
      restore?.();
      if (raf !== null) cancelAnimationFrame(raf);
      raf = P.xrFrame = P.resetXR = null;
    }
    try { localStorage.setItem('antarktikaPerf', on ? '1' : '0'); } catch (_) { /* optional */ }
  }
  show(enabled);
  let taps = [];
  document.getElementById('compass')?.addEventListener('pointerdown', () => {
    const t = performance.now();
    taps = taps.filter(x => t - x < 700);
    taps.push(t);
    if (taps.length >= 3) { taps = []; show(!enabled); }
  });
})();
