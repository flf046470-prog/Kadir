/* ================================================================ DERİNLİK: Üçleme — the phone, the tablet and a game controller (DerinlikUcleme/make.py) */
{
const ICONS = {   // drawn, not written: the same in every language
  interact: 'M9 11V5.5a1.5 1.5 0 0 1 3 0V11m0-1V4.5a1.5 1.5 0 0 1 3 0V11m0-4.5a1.5 1.5 0 0 1 3 0V15c0 3.5-2.2 6-5.6 6-2.7 0-4-1-5.4-3.3L4.6 14c-.8-1.4.9-2.6 2-1.4L9 15V8a1.5 1.5 0 0 1 3 0',
  cam: 'M3 8h11a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 14 18H3a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Zm12.500 3.500L22 8v10l-6.500-3.500M5 5.500h6',
  torch: 'M3 10h8l4-2.500v9L11 14H3Zm15-3.500 2.500-1.500M18.500 12H22M18 17.500l2.500 1.500',
  crouch: 'M14.500 5.500a1.700 1.700 0 1 0 .01 0M13 9.500 8 11l1 4 4 .5-1 5M8 11l-2.500 4M9 15l-3.500 5.500',
  sprint: 'M14.500 3.500a1.700 1.700 0 1 0 .01 0M13.500 8 9 9l-2 3.500M13.500 8l-2 5.500 4 2.500-.5 5M13.500 8l2.500 3h3M11.500 13.500 9.500 17l-5 .5',
  pause: 'M8 5v14M16 5v14', ear: 'M7 10a5 5 0 0 1 10 0c0 3-2.500 3.800-2.500 6.500A2.700 2.700 0 0 1 10 18.500M9.800 10.200a2.300 2.300 0 0 1 4.500 0c0 1.500-1.600 1.700-1.600 3.300M20 5.500c1.300 2.500 1.300 6 0 8.500',
};
const haptic = (kind) => window.dlApp?.haptic?.(kind);
if (isTouch) {
  document.body.classList.add('app-touch');
  for (const b of $('tbtns').querySelectorAll('button')) {
    const k = b.id === 'earBtn' ? 'ear' : b.dataset.act; if (!ICONS[k]) continue; b.setAttribute('aria-label', b.textContent); b.dataset.k = k;
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[k]}"/></svg>`;
    // a click is not delivered while another finger holds the stick, so the buttons answer the touch itself
    if (k !== 'ear') b.addEventListener('touchstart', (e) => { e.preventDefault(); b.classList.add('hit'); haptic('light'); b.click(); }, { passive: false });
    for (const n of ['touchend', 'touchcancel']) b.addEventListener(n, () => b.classList.remove('hit'));
  }
  const order = ['pause', 'ear', 'crouch', 'sprint', 'torch', 'cam', 'interact']; for (const k of order) { const b = $('tbtns').querySelector(`[data-k=${k}]`); if (b) $('tbtns').append(b); }
  FX.on('draw', () => { const set = (k, on) => $('tbtns').querySelector(`[data-k=${k}]`)?.classList.toggle('on', on); set('torch', torch.visible); set('cam', state.camRaised); set('crouch', player.crouched); set('sprint', touch.sprint); $('tbtns').querySelector('[data-k=interact]').classList.toggle('ready', !!state.focus && !state.reading); });
  // the stick comes to the thumb: anywhere on the left of the screen; pushed well past its rim it runs
  const stick = $('stick'), knob = stick.querySelector('b'), home = () => { stick.style.left = stick.style.top = stick.style.bottom = ''; stick.classList.remove('held'); knob.style.transform = ''; };
  let id = null, ox = 0, oy = 0, r = 1, ran = false, tap = null;
  canvas.addEventListener('touchstart', (e) => {
    for (const f of e.changedTouches) {
      if (f.clientX <= innerWidth * .4 && id === null) {
        const b = stick.getBoundingClientRect(); r = b.width / 2; id = f.identifier; ox = Math.max(r * .8, f.clientX); oy = Math.min(innerHeight - r * .8, f.clientY);
        stick.style.left = `${ox - r}px`; stick.style.top = `${oy - r}px`; stick.style.bottom = 'auto'; stick.classList.add('held');
      } else if (f.clientX > innerWidth * .4) tap = { id: f.identifier, x: f.clientX, y: f.clientY, at: performance.now() };
    }
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    for (const f of e.changedTouches) {
      if (tap && f.identifier === tap.id && Math.hypot(f.clientX - tap.x, f.clientY - tap.y) > 9) tap = null;
      if (f.identifier !== id) continue;
      let dx = (f.clientX - ox) / r, dy = (f.clientY - oy) / r; const l = Math.hypot(dx, dy), k = l > 1 ? 1 / l : 1; dx *= k; dy *= k;
      const dead = .12, m = Math.min(1, l), g = m < dead ? 0 : (m - dead) / (1 - dead) / (m || 1);   // a resting thumb does not creep
      touch.mx = dx * g; touch.mz = -dy * g; knob.style.transform = `translate(${dx * 2.6}rem, ${dy * 2.6}rem)`;
      const run = l > 1.7 && -dy > .6; if (run && !touch.sprint) { touch.sprint = ran = true; haptic('light'); } else if (ran && !run) { touch.sprint = ran = false; }
    }
  }, { passive: true });
  const up = (e) => { for (const f of e.changedTouches) { if (f.identifier === id) { id = null; touch.mx = touch.mz = 0; if (ran) touch.sprint = ran = false; home(); } if (tap && f.identifier === tap.id) { if (performance.now() - tap.at < 260 && player.enabled && !paused && state.focus) { haptic('light'); doInteract(); } tap = null; } } };
  addEventListener('touchend', up); addEventListener('touchcancel', up);
  const sens = document.querySelector('label[for=sens]'); if (sens) { const n = sens.firstChild; n.textContent = t('Bakış hassasiyeti') + ' '; FX.on('lang', () => { n.textContent = t('Bakış hassasiyeti') + ' '; }); }
}
FX.on('catch', () => haptic('heavy')); FX.on('capture', () => haptic('success')); FX.on('gate', () => haptic('medium'));

/* leaving the app: the game waits where it was; its sound stops and comes back */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (state.started && !state.ended && !paused && !(FX.xr && FX.xr.on)) setPaused(true); if (ac && ac.state === 'running') ac.suspend(); } else if (ac && ac.state !== 'running') ac.resume().catch(() => {});
});
addEventListener('touchend', () => { if (ac && ac.state !== 'running' && !document.hidden) ac.resume().catch(() => {}); });   // after a call iOS leaves the sound interrupted until a touch
let lost = false; canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; }); canvas.addEventListener('webglcontextrestored', () => { if (lost) location.reload(); });   // the save has the chapter; textures drawn at run time would be gone

/* keeps the pace: when frames come late the picture gets a little coarser, and finer again when there is room */
if (isTouch) {
  let acc = 0, n = 0, calm = 0, last = performance.now(), full = renderer.getPixelRatio(), now = full; const set = (v) => { now = v; renderer.setPixelRatio(v); resize(); };
  FX.on('quality', () => { full = Math.min(devicePixelRatio, 2); set(Math.min(full, now)); });
  FX.on('draw', () => {
    const t2 = performance.now(), d = t2 - last; last = t2; if (DEBUG.manual || paused || !player.enabled || document.hidden || d > 250) { acc = n = 0; return; }
    acc += d; if (++n < 90) return; const ms = acc / n; acc = n = 0;
    if (ms > 21 && now > .7) { set(Math.max(.7, now * .86)); calm = 0; } else if (ms < 17.4 && now < full && ++calm >= 6) { set(Math.min(full, now * 1.08)); calm = 0; }
  });
}

/* a game controller: left stick walk (click: run), right stick look, A interact, B crouch, X torch, Y camcorder, R1 listen, Menu pause */
{
  const was = {}; let mine = false; const edge = (i, on) => { const w = was[i]; was[i] = on; return on && !w; }, key = (type) => dispatchEvent(new KeyboardEvent(type, { code: 'KeyR', key: 'r', bubbles: true }));
  FX.on('draw', (dt) => {
    if ((FX.xr && FX.xr.on) || !navigator.getGamepads) return; const p = [...navigator.getGamepads()].find((g) => g && g.connected && g.axes.length >= 4); if (!p) { if (mine) { mine = false; touch.mx = touch.mz = 0; document.body.classList.remove('pad'); } return; }
    const [lx, ly, rx, ry] = p.axes.map((v) => (Math.abs(v) < .14 ? 0 : v)), b = (i) => !!p.buttons[i]?.pressed, B = [0, 1, 2, 3, 5, 9, 10].map((i) => [i, edge(i, b(i))]), hit = (i) => B.find((x) => x[0] === i)[1];
    if (lx || ly || rx || ry || B.some((x) => x[1])) { if (!mine) document.body.classList.add('pad'); mine = true; } if (!mine) return;
    if (!state.started) { if (hit(0)) ($('continueBtn').hidden ? $('startBtn') : $('continueBtn')).click(); return; }
    if (hit(9) && !state.ended) { setPaused(!paused); return; } if (paused) { if (hit(1)) setPaused(false); return; }
    touch.mx = lx; touch.mz = -ly; if (hit(10)) touch.sprint = !touch.sprint; if (!lx && !ly) touch.sprint = false;
    if (state.reading) { if (hit(0) || hit(1)) closeReader(); return; } if (!player.enabled) return;
    look(rx * Math.abs(rx) * dt * 60, ry * Math.abs(ry) * dt * 60, .045);
    if (hit(0)) doInteract(); if (hit(1)) toggleCrouch(); if (hit(2)) toggleTorch(); if (hit(3)) toggleCam(); if (hit(5)) key('keydown'); else if (was.ear && !b(5)) key('keyup'); was.ear = b(5);
  });
}
}
