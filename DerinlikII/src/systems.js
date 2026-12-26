/* ================================================================ DERİNLİK II — systems shared by the four chapters
   Everything here is the sequel's own: the cold, the shared battery, breath, the world the first game left, figures. */
FX.frost = true;   // fx-materials: rime frost on painted walls, tiles and metal in every chapter
// procedural fallbacks for the new surfaces (the baked PBR sets 'snow' and 'ice' replace them through fx-materials)
Object.assign(SURF, { snow: [[.86, .89, .93], 4, .12, 181], ice: [[.55, .68, .78], 3, .18, 193] });
SEAL_NAMES.besinci = 'Beşinci mühür';

/* ---------------------------------------------------------------- the world the first game left behind */
const PAST_KEY = 'derinlik2.past.v1';
// The first game writes derinlik.legacy.v1 at its ending; without it, the three questions of askPast() answer instead.
// Read when a chapter is built (ENDINGS is declared further down the core, so not at load time).
function legacy() {
  for (const key of ['derinlik.legacy.v1', PAST_KEY]) {
    try { const l = JSON.parse(localStorage.getItem(key) || 'null'); if (l && ENDINGS[l.ending]) return l; } catch (_) {}
  }
  return null;
}
const past = () => { const l = legacy(); return l ? l.ending : null; };
// by the first game's ending: who answers the radio, who waits at the lake, whose shape hunts you there
const WORLD = {
  eve:      { radio: 'Camille', friend: 'camille', hunter: 'volkova' },
  geri:     { radio: 'Élise', friend: 'camille', hunter: 'elise' },
  tanik:    { radio: 'Deniz', friend: 'deniz', hunter: 'camille' },
  unutulan: { radio: 'Operatör', friend: 'deniz', hunter: 'ekin' },
  yeni:     { radio: 'Hükümet kanalı', friend: 'camille', hunter: 'volkova' },
  kanit:    { radio: 'Hükümet kanalı', friend: 'camille', hunter: 'hartmann' },
  bekci:    { radio: '???', friend: 'deniz', hunter: 'ekin' },
};
const world = () => WORLD[past()] || { radio: 'İkinci Ses', friend: 'deniz', hunter: 'ekin' };
const NAMES = { deniz: 'Deniz', camille: 'Camille', elise: 'Élise', volkova: 'Volkova', hartmann: 'Hartmann', ekin: 'Öteki Ekin', chief: 'Şef' };
const friendName = () => t(NAMES[world().friend]);
/** No save of the first game on this device: three questions choose the backstory, or it is skipped (the quiet default). */
function askPast(go) {
  if (legacy()) return go();
  const Q = [
    ['Paris\'in altındaki kapıda ne yaptın?', 'final', [['Kayıtları sildim', 'erase'], ['Kayıtları yayınladım', 'broadcast'], ['Kapıyı açtırdım', 'open'], ['İçeride kaldım', 'stay']]],
    ['Deniz Arat\'a ne oldu?', 'deniz', [['Birlikte çıktık', 'together'], ['Aşağıda kaldı', 'bait']]],
    ['Yanında ne taşıdın?', 'elise', [['Élise\'in adını', 'carried'], ['Élise\'in kaydını', 'recorded']]],
  ];
  const c = { power: 'pump', freq: '417' }; let i = 0;
  const s = document.createElement('section'); s.className = 'screen'; s.id = 'past'; document.body.append(s);
  const end = (ending) => { try { if (ending) localStorage.setItem(PAST_KEY, JSON.stringify({ ending })); else localStorage.removeItem(PAST_KEY); } catch (_) {} s.remove(); go(); };
  const show = () => {
    // 'broadcast' ends in two ways, by what happened to Volkova: that question takes the third place
    const q = i === 2 && c.final === 'broadcast' ? ['SIFIR-17\'de Volkova\'ya ne oldu?', 'freq', [['Onu dondurdum', '528'], ['Serbest kaldı', '417']]] : Q[i];
    s.innerHTML = `<div class="screen-inner"><div class="eyebrow">${tf('Önceki kayıt · {0}/3', i + 1)}</div><h2></h2><div class="row"></div></div>`;
    s.querySelector('h2').textContent = t(q[0]); const row = s.querySelector('.row');
    for (const [label, v] of q[2]) { const b = document.createElement('button'); b.type = 'button'; b.className = 'go ghost'; b.dataset.v = v; b.textContent = t(label); b.addEventListener('click', () => { c[q[1]] = v; if (++i < 3) show(); else end(endingFor(c)); }); row.append(b); }
    if (!i) { const b = document.createElement('button'); b.type = 'button'; b.className = 'go'; b.dataset.v = 'skip'; b.textContent = t('İlk oyunu oynamadım'); b.addEventListener('click', () => end(null)); row.append(b); }
    row.querySelector('button').focus();
  };
  $('start').hidden = true; show();
}

/* ---------------------------------------------------------------- the cold and the battery: no gauges for the cold, one for the battery
   cold 0..1: the edges of sight freeze over, the hands shake, the battery drains faster; at 1 Ekin faints (respawn).
   The torch and the camcorder share one battery; a heater warms you and charges it. */
const body = { cold: 0, battery: 100, rate: 0, faint: '', heaters: [], warned: 0, breathT: 1 };
/** seconds: how long the open air of this chapter can be borne; 0 = the chapter drives body.cold itself. */
function climate(seconds, faint) { body.rate = seconds ? 1 / seconds : 0; body.faint = faint || ''; }
/** A heater: warm and charging within r metres while it is on. */
function heater(x, z, { on = true, r = 1.7, rot = 0 } = {}) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot; W.group.add(g);
  const shell = new THREE.Mesh(new THREE.BoxGeometry(.5, .5, .2), M.metal); shell.position.y = .3; shell.castShadow = true; g.add(shell);
  const grille = new THREE.MeshStandardMaterial({ color: 0x140a06, emissive: 0xff5a1c, emissiveIntensity: 0 });
  for (let i = 0; i < 4; i++) { const bar = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .42, 8), grille); bar.rotation.z = Math.PI / 2; bar.position.set(0, .16 + i * .09, .105); g.add(bar); }
  W.colliders.push({ min: [x - .27, 0, z - .2], max: [x + .27, .6, z + .2] });
  const light = new THREE.PointLight(0xff7a3a, 0, 4.5, 2); light.position.set(0, .5, .5); g.add(light);
  const h = { x, z, r, on: false, set(v) { h.on = v; grille.emissiveIntensity = v ? 2.2 : 0; light.intensity = v ? 1.1 * LUX : 0; } };
  h.set(on); body.heaters.push(h); return h;
}
const nearHeat = () => body.heaters.some((h) => h.on && Math.hypot(player.x - h.x, player.z - h.z) < h.r);
const frostEl = document.createElement('div'); frostEl.id = 'frostEdge'; frostEl.setAttribute('aria-hidden', 'true');
const batEl = document.createElement('div'); batEl.id = 'battery'; batEl.innerHTML = '<i><b></b></i>';
const camCells = [...document.querySelectorAll('#cam .batt i')];
{
  const css = document.createElement('style');
  css.textContent = `#frostEdge{position:fixed;inset:0;pointer-events:none;z-index:2;opacity:0;background:radial-gradient(ellipse at center,transparent 38%,rgba(196,220,236,.28) 68%,rgba(226,240,250,.86) 100%)}
#battery{position:fixed;left:50%;margin-left:-19px;top:calc(16px + env(safe-area-inset-top,0px));opacity:0;transition:opacity .6s}
#battery.on{opacity:.85}#battery i{display:block;width:38px;height:16px;padding:2px;border:1.5px solid var(--ash);border-radius:3px}
#battery b{display:block;height:100%;background:var(--bone)}#battery.low b{background:var(--rec)}.cam-on #battery{display:none}`;
  document.head.append(css); document.body.append(frostEl); $('hud').append(batEl);
}
// breath: a few soft puffs in the light of the torch
const breath = [];
FX.on('init', () => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const map = new THREE.CanvasTexture(cv);
  for (let i = 0; i < 6; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: 0xb8c4cc, transparent: true, opacity: 0, depthWrite: false })); s.visible = false; s.userData.t = 9; scene.add(s); breath.push(s); }
});
function exhale() {
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  let n = 0;
  for (const s of breath) { if (s.userData.t < 1.6 || n >= 2) continue; n++; s.userData.t = -n * .12; s.position.set(player.x, player.eye - .16, player.z).addScaledVector(f, .42 + n * .08); s.userData.v = f.clone().multiplyScalar(.22); }
}
FX.on('reset', () => { Object.assign(body, { cold: 0, battery: 100, rate: 0, faint: '', heaters: [], warned: 0 }); for (const s of breath) { s.visible = false; s.userData.t = 9; } });
FX.on('respawn', () => { body.cold = 0; body.warned = 0; body.battery = Math.max(body.battery, 60); });
FX.on('frame', (dt) => {
  if (!state.started || state.ended) { frostEl.style.opacity = '0'; return; }
  const live = player.enabled && !state.transit && !state.reading && !state.archive, warm = nearHeat(), xr = FX.xr && FX.xr.on;
  if (live) {
    if (body.rate) body.cold = clamp(body.cold + (warm ? -.22 : body.rate * (state.evidence.has('eighthCoat') ? .6 : 1)) * dt, 0, 1);
    const use = (torch.visible ? .26 : 0) + (state.camRaised ? .7 : 0);
    if (warm) body.battery = Math.min(100, body.battery + 9 * dt);
    else if (use) body.battery -= use * (1 + body.cold * .8) * dt;
    else if (body.battery < 15) body.battery = Math.min(15, body.battery + .8 * dt);   // a rested battery gives a little back: the dark never locks you in
    if (body.battery <= 0) { body.battery = 0; if (state.camRaised) toggleCam(); if (torch.visible) toggleTorch(); toast('Pil bitti. Isıtıcının yanında dolar; dinlenince biraz toparlar.'); }
    if (body.rate) {
      if (body.cold > .55 && body.warned < 1) { body.warned = 1; toast('Parmakların hissizleşiyor. Bir ısıtıcı bul.'); }
      if (body.cold > .8 && body.warned < 2) { body.warned = 2; say([['Ekin', 'Nefes… alamıyorum…', 2000]]); }
      if (body.cold < .3) body.warned = 0;
      if (body.cold >= 1) { body.cold = 0; respawn(body.faint); }
    }
  }
  frostEl.style.opacity = String(Math.min(1, body.cold * body.cold * 1.15));
  batEl.firstChild.firstChild.style.width = `${body.battery}%`; batEl.classList.toggle('on', torch.visible || state.camRaised || body.battery < 30); batEl.classList.toggle('low', body.battery < 20);
  camCells.forEach((c, i) => c.classList.toggle('on', body.battery > i * 25));   // the camcorder's own battery sign
  if (!xr && body.cold > .4 && settings.bob) { const k = (body.cold - .4) * .012; camera.rotation.z += Math.sin(simTime * 31) * k; camera.rotation.x += Math.sin(simTime * 37 + 1) * k * .7; }
  body.breathT -= dt; if (body.breathT <= 0 && !warm && live) { body.breathT = body.cold > .5 ? 2.1 : 3.6; exhale(); sfx.breath(body.cold); }
  for (const s of breath) {
    const u = s.userData; if (u.t > 1.6) { s.visible = false; continue; }
    u.t += dt; s.visible = u.t > 0; if (!s.visible) continue;
    const k = u.t / 1.6; s.position.addScaledVector(u.v, dt * (1 - k)); s.position.y += dt * .06; s.scale.setScalar(.06 + k * .3); s.material.opacity = (torch.visible ? .1 : .025) * Math.sin(Math.PI * Math.min(1, k));
  }
});

/* ---------------------------------------------------------------- figures */
function lookFigure(look) {
  const mat = (id, color) => plainMat(`d2-${id}`, { color, roughness: .88 });
  switch (look) {
    case 'deniz': return makeFigure({ coat: mat('deniz', 0x2a2f38), hair: mat('deniz-hair', 0x17110d), h: 1.72 });
    case 'camille': return makeFigure({ coat: mat('camille', 0x4a2a30), hair: mat('camille-hair', 0x5a4a3a), h: 1.67, longHair: true });
    case 'elise': return makeFigure({ coat: mat('elise', 0x3b4450), hair: mat('elise-hair', 0x4a3322), h: 1.25, longHair: true });
    case 'ekin': return makeFigure({ coat: mat('ekin', 0x27382f), hair: mat('ekin-hair', 0x120d0a), h: 1.7 });
    case 'hartmann': return makeFigure({ h: 1.82 });
    case 'chief': return makeFigure({ coat: mat('chief', 0x6a4a1e), skin: mat('frozen', 0x8d98a0), h: 1.8 });
    case 'crew': return makeFigure({ coat: mat('crew', 0x6e3318), skin: mat('frozen', 0x8d98a0), h: 1.76 });
    case 'unborn': return makeFigure({ coat: mat('unborn', 0xb9b6ae), skin: mat('unborn-skin', 0xc4c0b8), hair: mat('unborn-skin', 0xc4c0b8), legs: mat('unborn', 0xb9b6ae), h: 1.7, eyes: false });
    default: return makeFigure();
  }
}
function person(look, x, z, rotY = 0) { const g = lookFigure(look); g.position.set(x, 0, z); g.rotation.y = rotY; W.group.add(g); W.figures.push({ group: g, role: 'person' }); return g; }
/** Walks a figure through points [[x, z], …] and calls done. */
function walkTo(fig, points, speed, done) {
  let i = 0;
  W.updaters.push((dt) => {
    if (i >= points.length) return;
    const [x, z] = points[i], dx = x - fig.position.x, dz = z - fig.position.z, d = Math.hypot(dx, dz), st = Math.min(d, speed * dt);
    if (d > .001) { fig.rotation.y = Math.atan2(-dx, -dz); fig.position.x += dx / d * st; fig.position.z += dz / d * st; }
    if (d - st < .03 && ++i >= points.length && done) done();
  });
}
/** A stalker that a chase left behind a wall gives up on where it was going after 1.5 s without progress and takes the next point. */
function unstick(copy) {
  let x = copy.x, z = copy.z, t = 0;
  W.updaters.push((dt) => {
    if (copy.frozen || copy.wait > 0 || (copy.mode !== 'patrol' && copy.mode !== 'investigate') || !player.enabled || Math.hypot(copy.x - x, copy.z - z) > .25) { x = copy.x; z = copy.z; t = 0; return; }
    if ((t += dt) > 1.5) { t = 0; copy.wait = 0; if (copy.mode === 'investigate') copy.mode = 'patrol'; else copy.i = (copy.i + 1) % copy.path.length; }
  });
}
/** The first game's stalker in another person's shape. */
class Hunter extends Copy {
  constructor(path, look) {
    super(path, { name: NAMES[look] });
    const src = lookFigure(look);
    for (const c of [...this.fig.children]) if (c !== this.true) this.fig.remove(c);
    for (const c of [...src.children]) this.fig.add(c);
    this.fig.scale.copy(src.scale); unstick(this);
  }
}
// clear ice you can see through: dark behind it, so whatever is drawn there reads as a reflection
const glassIce = () => { const m = plainMat('d2-glass', { color: 0x9cc4dc, roughness: .1, metalness: 0, transparent: true, opacity: .26, depthWrite: false }); m.userData.fxReflective = true; return m; };
const voidMat = () => plainMat('d2-void', { color: 0x05080b, roughness: .95 });

/* ---------------------------------------------------------------- the first game's per-chapter looks, replaced for these four places */
FX.floorRules = [];
FX.grades = [
  { lift: [.004, .008, .014], gain: [.94, .99, 1.06], sat: .78 },   // station: polar night
  { lift: [.008, .006, .004], gain: [1.04, .99, .92], sat: .74 },   // the old camp: lamp light on wood
  { lift: [.0, .01, .018], gain: [.9, 1.0, 1.08], sat: .9 },        // borehole: blue ice
  { lift: [.0, .007, .01], gain: [.96, 1.01, 1.02], sat: .76 },     // lake: black water
  { lift: [.01, .008, .008], gain: [1.03, .99, .96], sat: .62 },    // source: drained
];
FX.dress = [
  ({ icicles }) => icicles([[-.5, 7.16, .5, 7.16, 2.1], [-.6, 21.95, .6, 21.95, 2.2]], 7811),
  ({ icicles }) => icicles([[-.9, 5.3, .9, 5.3, 2.38], [-1.1, 14, 1.1, 14, 2.38], [-1.8, 28.4, 1.8, 28.4, 2.95]], 7810),
  ({ icicles, flat, assets }) => {
    icicles([[-.8, 6.1, .8, 6.1, 2.3], [-.7, 26.2, .7, 26.2, 2.2], [1.6, 10.2, 1.6, 11.8, 2.2], [1.6, 18.2, 1.6, 19.8, 2.2], [2.8, 38.2, 4, 38.2, 2.2]], 7812);
    flat(assets.ice, .3, 9, 1.2, .8, .4); flat(assets.ice, -.3, 16, 1.3, .9, 1.7); flat(assets.ice, .2, 22.5, 1, .8, 2.4); flat(assets.ice, -1.5, 34, 2, 1.4, .9);
  },
  ({ icicles }) => icicles([[-.9, 26.3, .9, 26.3, 2.6]], 7813),
  () => {},
];
/** Yeni Dünya left the fourth seal broken on every screen: with that ending, the never-born leak into the viewfinder long
    before the lake. Each [x, z, rotY, dark] is one of them (dark: against the snow), seen by the raised camcorder only; the first time one is filmed, Ekin says so. */
function leaks(list) {
  if (past() !== 'yeni') return;
  for (const [x, z, r, dark] of list) {
    const f = onlyThroughCamera(dark ? makeFigure({ coat: M.dark, h: 1.75, eyes: false }) : lookFigure('unborn')); f.position.set(x, 0, z); f.rotation.y = r; f.userData.leak = true; W.group.add(f);
    camTarget(hitPlane(.7, 1.8, [x, .9, z], r + Math.PI), .8, () => { sfx.static(.7, .14); sfx.whisper({ x, y: 1.5, z }, 1.8, .2); if (state.flags.leak) return; state.flags.leak = true; raiseEcho(); say([['Ekin', 'Hepsi bana bakıyor.', 2200]]); });
  }
}
/** Runs fn on every respawn in the current chapter only. */
function onRespawn(fn) { const gen = worldGen; FX.on('respawn', () => { if (gen === worldGen) fn(); }); }
// for the automated play-through (test_play.mjs)
window.__derinlik2 = { sound: { get ac() { return ac; }, get master() { return master; }, get verb() { return verb; }, out: (...a) => out(...a), sfx, space: () => spaceNow() }, body, legacy, world, tr: t, get PILLARS() { return PILLARS; }, get endingFor2() { return endingFor2; }, get ENDINGS2() { return ENDINGS2; } };
