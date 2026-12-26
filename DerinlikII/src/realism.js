/* ================================================================ DERİNLİK II — the cold made physical: footprints, crunching snow, gusts, ice quakes, ripples */
const PRINT_GEO = () => { const s = new THREE.Shape(); s.absellipse(0, .075, .046, .068, 0, Math.PI * 2); const heel = new THREE.Shape(); heel.absellipse(0, -.075, .036, .05, 0, Math.PI * 2); return new THREE.ShapeGeometry([s, heel], 10); };
const _pm = new THREE.Matrix4(), _pq = new THREE.Quaternion(), _pe = new THREE.Euler(-Math.PI / 2, 0, 0, 'YXZ'), _ps = new THREE.Vector3(1, 1, 1), _pp = new THREE.Vector3();
/** A run of prints pressed into the snow; the oldest are the first to be filled again. */
class Prints {
  constructor(n) {
    this.mesh = new THREE.InstancedMesh(PRINT_GEO(), new THREE.MeshStandardMaterial({ color: 0x3a4450, roughness: 1, transparent: true, opacity: .5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), n);
    Object.assign(this.mesh, { count: 0, frustumCulled: false, receiveShadow: true }); this.n = n; this.i = 0; this.side = 1; W.group.add(this.mesh);
  }
  add(x, z, yaw) {
    this.side = -this.side; _pe.y = yaw + this.side * -.12; _pq.setFromEuler(_pe); _pp.set(x + Math.cos(yaw) * .1 * this.side, .012, z - Math.sin(yaw) * .1 * this.side);
    this.mesh.setMatrixAt(this.i % this.n, _pm.compose(_pp, _pq, _ps)); this.i++; this.mesh.count = Math.min(this.i, this.n); this.mesh.instanceMatrix.needsUpdate = true;
  }
}
/** Is there snow underfoot here? (DERİNLİK III sets its own.) By chapter: outside at the station, all of the borehole, the lake's shore. */
let onSnow = (x, z) => state.chapter === 0 ? x < 20 ? z > 7.3 && z < 21.9 : true : state.chapter === 2 || (state.chapter === 3 && z < 12);
let prints = null;
FX.on('chapter', () => { prints = new Prints(90); });
function crunch(soft) {   // packed snow: a few short, bright grains under the thud of the step
  if (!ac) return; const t0 = ac.currentTime;
  for (let i = 0; i < 4; i++) {
    const at = t0 + i * .028 + Math.random() * .012, n = ac.createBufferSource(), f = ac.createBiquadFilter(), e = ac.createGain(); n.buffer = noiseBuffer(.2); f.type = 'bandpass'; f.frequency.value = 1700 + Math.random() * 1900; f.Q.value = .8;
    e.gain.setValueAtTime(0, at); e.gain.linearRampToValueAtTime((soft ? .16 : .34) * (1 - i * .18), at + .006); e.gain.exponentialRampToValueAtTime(.0008, at + .07); n.connect(f).connect(e).connect(out(null, 1, false)); n.start(at, Math.random() * .08); n.stop(at + .09);
  }
}
FX.on('step', (soft) => {
  if (onSnow(player.x, player.z)) { prints?.add(player.x, player.z, player.yaw); crunch(soft); }
  else if (state.chapter === 1 && ac && Math.random() < .16) thump(ac.currentTime + .03, 190, .22, .05, { x: player.x, y: 0, z: player.z }, .2);   // an old floorboard
});
/** 0..1: how hard the wind blows now. The storm at the station breathes with it. */
const gust = () => { const a = .5 + .5 * Math.sin(simTime * .47) * Math.sin(simTime * .19 + 1.3); return a * a; };
function whoosh() {
  if (!ac) return; const t0 = ac.currentTime, n = ac.createBufferSource(), f = ac.createBiquadFilter(), e = ac.createGain(); n.buffer = noiseBuffer(4); f.type = 'bandpass'; f.Q.value = 1.6;
  f.frequency.setValueAtTime(240, t0); f.frequency.linearRampToValueAtTime(620, t0 + 1.5); f.frequency.linearRampToValueAtTime(210, t0 + 3.6);
  e.gain.setValueAtTime(0, t0); e.gain.linearRampToValueAtTime(.5, t0 + 1.4); e.gain.linearRampToValueAtTime(0, t0 + 3.7); n.connect(f).connect(e).connect(out({ x: player.x - 5, y: 2, z: player.z + 3 })); n.start(t0); n.stop(t0 + 3.8);
}
/** The ice settles: a far crack, a tremor in the hands and rime shaken off the ceiling. */
let tremor = 0;
function iceQuakes(height) {
  const N = 70, pos = new Float32Array(N * 3), vel = new Float32Array(N), geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xcfe2ee, size: .022, transparent: true, opacity: .8, depthWrite: false })); pts.visible = false; pts.frustumCulled = false; W.group.add(pts);
  let next = 22 + Math.random() * 20;
  W.updaters.push((dt) => {
    if (pts.visible) { let up = 0; for (let i = 0; i < N; i++) { vel[i] += 5 * dt; pos[i * 3 + 1] = Math.max(.01, pos[i * 3 + 1] - Math.min(vel[i], 2.4) * dt); if (pos[i * 3 + 1] > .02) up++; } geo.attributes.position.needsUpdate = true; if (!up) pts.visible = false; }
    if ((next -= dt) > 0 || !player.enabled || state.reading) return;
    next = 45 + Math.random() * 45; tremor = 1;
    for (let i = 0; i < N; i++) { const a = Math.random() * Math.PI * 2, r = .3 + Math.random() * 2.2; pos[i * 3] = player.x + Math.cos(a) * r; pos[i * 3 + 1] = height - Math.random() * .1; pos[i * 3 + 2] = player.z + Math.sin(a) * r; vel[i] = -Math.random() * 1.2; }
    pts.visible = true; if (ac) { thump(ac.currentTime, 44, 1.6, .22, { x: player.x + 6, y: 3, z: player.z + 5 }, .9); sfx.creak({ x: player.x - 4, y: 2.5, z: player.z + 4 }); }
  });
}
FX.on('frame', (dt) => { if (tremor <= 0) return; tremor -= dt * .9; if (settings.bob && !(FX.xr && FX.xr.on)) { const k = Math.max(0, tremor) * .004; camera.rotation.z += Math.sin(simTime * 47) * k; camera.rotation.x += Math.sin(simTime * 39 + 2) * k; } });
/** Slow black water: a tiling normal map that drifts. */
function ripples(mat) {
  const n = 128, h = (x, y) => { const u = x / n * Math.PI * 2, v = y / n * Math.PI * 2; return Math.sin(3 * u + 2 * v) + .6 * Math.sin(-5 * u + 4 * v + 1) + .4 * Math.sin(9 * u + 7 * v + 2) + .25 * Math.sin(-13 * u + 11 * v); }, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = (y * n + x) * 4, a = (h(x - 1, y) - h(x + 1, y)) * .9, b = (h(x, y - 1) - h(x, y + 1)) * .9, l = Math.hypot(a, b, 1); d[i] = (a / l * .5 + .5) * 255; d[i + 1] = (b / l * .5 + .5) * 255; d[i + 2] = (1 / l * .5 + .5) * 255; d[i + 3] = 255; }
  const tex = new THREE.DataTexture(d, n, n); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(26, 26); tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.needsUpdate = true;
  mat.normalMap = tex; mat.normalScale.set(.16, .16); mat.needsUpdate = true; W.updaters.push((dt) => { tex.offset.x += dt * .012; tex.offset.y += dt * .007; });
}

/* ---------------------------------------------------------------- snow without anyone's boots in it: wind-packed ridges and grain, 6 m to the tile */
function snowMat() {
  if (matCache['d2-snow']) return matCache['d2-snow'];
  const n = 512, hgt = new Float32Array(n * n), alb = new Uint8Array(n * n * 4), nor = new Uint8Array(n * n * 4), TAU = Math.PI * 2;
  let s = 97; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  const waves = Array.from({ length: 26 }, (_, i) => { const f = 2 + (i * 1.7 | 0), a = .5 + rnd() * .5; return [Math.round(f * a), Math.round(f * (rnd() - .5) * 1.4), rnd() * TAU, 1 / (1 + f * .55)]; });   // whole periods: it tiles
  const grain = Float32Array.from({ length: n * n }, () => rnd());
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let h = 0; for (const [fx, fy, p, a] of waves) { const w = Math.sin((x * fx + y * fy) / n * TAU + p); h += a * (w > 0 ? w * w : w * .4); } hgt[y * n + x] = h * 1.5 + (grain[y * n + x] - .5) * .34; }
  const at = (x, y) => hgt[((y + n) % n) * n + (x + n) % n];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4, a = (at(x - 1, y) - at(x + 1, y)) * .85, b = (at(x, y - 1) - at(x, y + 1)) * .85, l = Math.hypot(a, b, 1), g = grain[y * n + x], v = 206 + Math.max(-1.5, Math.min(1.5, at(x, y))) * 11 + (g > .985 ? 34 : (g - .5) * 12);
    alb[i] = Math.min(255, v * .965); alb[i + 1] = Math.min(255, v * .985); alb[i + 2] = Math.min(255, v * 1.02); alb[i + 3] = 255; nor[i] = (a / l * .5 + .5) * 255; nor[i + 1] = (b / l * .5 + .5) * 255; nor[i + 2] = (1 / l * .5 + .5) * 255; nor[i + 3] = 255;
  }
  const tex = (d, srgb) => { const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(.27, .27); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
  const m = plainMat('d2-snow', { roughness: .92, metalness: 0 }); m.map = tex(alb, true); m.normalMap = tex(nor); m.normalScale.set(.7, .7); m.needsUpdate = true; return m;
}

/* ---------------------------------------------------------------- weather you can see */
const softDot = (() => { let tex; return () => tex ??= (() => { const cv = document.createElement('canvas'); cv.width = cv.height = 32; const g = cv.getContext('2d'), r = g.createRadialGradient(16, 16, 0, 16, 16, 16); r.addColorStop(0, '#fff'); r.addColorStop(.4, 'rgba(255,255,255,.7)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(cv); })(); })();
/** Driven snow round the player inside [min, max]; it bends with the gusts and never falls where someone in `dry` stands. */
function blizzard(min, max, dry) {
  const N = FX.quality === 'low' ? 350 : 1100, pos = new Float32Array(N * 3), v = new Float32Array(N), geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ map: softDot(), color: 0xb9c6d4, size: .05, transparent: true, opacity: .75, depthWrite: false }), pts = new THREE.Points(geo, m); pts.frustumCulled = false; W.group.add(pts);
  const R = 6, own = new Float32Array(N * 3); for (let i = 0; i < N; i++) { own[i * 3] = Math.random() * R * 2; own[i * 3 + 1] = Math.random() * 3.4; own[i * 3 + 2] = Math.random() * R * 2; v[i] = .7 + Math.random() * .7; }
  const wrap = (a, c) => ((a - c + R) % (2 * R) + 2 * R) % (2 * R) - R + c;
  W.updaters.push((dt) => {
    pts.visible = player.z > min[1] - 5 && player.z < max[1] + 5 && player.x < 20; if (!pts.visible) return;
    const g = gust(), wx = -(2.2 + 5 * g), wz = .8 + Math.sin(simTime * .6) * .8;
    for (let i = 0; i < N; i++) {
      const k = i * 3; own[k] += wx * v[i] * dt; own[k + 2] += (wz + Math.sin(simTime * 3 + i) * .5) * dt; own[k + 1] -= (.7 + .5 * v[i]) * dt; if (own[k + 1] < 0) own[k + 1] += 3.4;
      const x = wrap(own[k], player.x), z = wrap(own[k + 2], player.z), inside = Math.hypot(x - player.x, z - player.z) > .7 && x > min[0] && x < max[0] && z > min[1] && z < max[1] && !dry.some((d) => Math.hypot(x - d[0], z - d[1]) < .65);
      pos[k] = x; pos[k + 1] = inside ? own[k + 1] : -9; pos[k + 2] = z;
    }
    geo.attributes.position.needsUpdate = true;
  });
}
/** Low mist drifting over water. */
function mist(points, size, color, opacity) {
  if (FX.quality === 'low') return;
  points.forEach(([x, y, z], i) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDot(), color, transparent: true, opacity: 0, depthWrite: false })); s.scale.set(size * 2.6, size * .5, 1); s.position.set(x, y, z); W.group.add(s);
    W.updaters.push(() => { s.position.x = x + Math.sin(simTime * .05 + i * 1.7) * 1.8; s.position.z = z + Math.cos(simTime * .04 + i) * 1.2; s.material.opacity = opacity * (.6 + .4 * Math.sin(simTime * .13 + i * 2.1)) * Math.min(1, Math.max(0, Math.hypot(s.position.x - player.x, s.position.z - player.z) - 1.5) / 3); }); });
}
// frost that grows like frost: branching needles from the edge of the view
{
  const cv = document.createElement('canvas'); cv.width = 960; cv.height = 540; const g = cv.getContext('2d'); let s = 4211; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  const needle = (x, y, a, len, w, depth) => {
    const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len; g.strokeStyle = `rgba(226,240,250,${.16 + depth * .1})`; g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke(); if (!depth) return;
    const n = 3 + (len / 16 | 0); for (let i = 1; i <= n; i++) { const k = i / (n + 1); for (const side of [-1, 1]) needle(x + (ex - x) * k, y + (ey - y) * k, a + side * (1.02 + rnd() * .1), len * (1 - k) * (.42 + rnd() * .2), w * .6, depth - 1); }
  };
  for (let i = 0; i < 74; i++) { const u = rnd() * 3000, [x, y, a] = u < 960 ? [u, 0, Math.PI / 2] : u < 1920 ? [u - 960, 540, -Math.PI / 2] : u < 2460 ? [0, u - 1920, 0] : [960, u - 2460, Math.PI]; needle(x, y, a + (rnd() - .5) * .9, 45 + rnd() * 105, 1.7, 2); }
  frostEl.style.background = `url(${cv.toDataURL('image/png')}) center/100% 100%, radial-gradient(ellipse at center,transparent 45%,rgba(196,220,236,.2) 74%,rgba(226,240,250,.72) 100%)`;
}

/* ---------------------------------------------------------------- light: a tired battery, a voltage that sags, eyes that adapt, a hand that lags */
const WARM = new THREE.Color(0xff9a4e), eye = { k: 1, yaw: 0, lx: 0, ly: 0, pitch: 0, t: -1, sag: 0 };
let COOL = null, EXPOSURE = 1;   // read at the first frame: the torch and the exposure are set after this part of the page runs
FX.on('chapter', () => { eye.sag = 0; });
FX.on('draw', (dt) => {
  if (!state.started || eye.t === simTime) return; eye.t = simTime;   // paused: leave everything as it was
  if (!COOL) { COOL = torch.color.clone(); EXPOSURE = renderer.toneMappingExposure; }
  const low = clamp((28 - body.battery) / 28, 0, 1); torch.color.copy(COOL).lerp(WARM, low * .65);
  torch.intensity *= 1 - low * .55; if (body.battery < 9 && Math.sin(simTime * 13) * Math.sin(simTime * 7.3) > .55) torch.intensity *= .25;
  const xr = FX.xr && FX.xr.on;
  if (!xr) {   // the torch follows the eyes a moment late, and breathes with the hand
    const turn = (player.yaw - eye.yaw) / Math.max(dt, .008), nod = (player.pitch - eye.pitch) / Math.max(dt, .008), k = Math.min(1, dt * 9); eye.yaw = player.yaw; eye.pitch = player.pitch;
    eye.lx += (clamp(turn * .055, -.22, .22) - eye.lx) * k; eye.ly += (clamp(nod * -.05, -.16, .16) - eye.ly) * k;
    torch.target.position.set(eye.lx + Math.sin(simTime * 1.1) * .006 + Math.sin(player.bob) * .008, -.05 + eye.ly + Math.sin(simTime * 1.7) * .005, -1);
  }
  // the ice moves, the wires with it
  if (tremor > 0 || eye.sag > 0) { eye.sag = tremor > 0 ? 1 : eye.sag - dt * 2; for (const b of W.lights) if (b.on && b.kind !== 'flame') b.light.intensity = b.base * (tremor > 0 ? .35 + .65 * Math.abs(Math.sin(simTime * 31 + b.base) * Math.sin(simTime * 17)) : 1); }
  let seen = torch.visible ? .35 : 0; for (const b of W.lights) if (b.on) { const p = b.group.position, d2 = (p.x - player.x) ** 2 + (p.z - player.z) ** 2; if (d2 < 100) seen += b.base / LUX / (1.5 + d2 * .5); }
  eye.k += ((1.28 - .42 * Math.min(1, seen)) - eye.k) * Math.min(1, dt * (seen > .6 ? 1.6 : .5)); renderer.toneMappingExposure = xr ? EXPOSURE : EXPOSURE * eye.k;   // bright is quick, dark is slow
});

/* ---------------------------------------------------------------- sound: the size of the room, walls in the way, a heart */
const SPACES = { open: [.35, .1, 900], hut: [.5, .3, 3200], camp: [.45, .26, 2200], tunnel: [1.5, .42, 5200], hall: [2.4, .45, 4200], cavern: [6.5, .5, 2600], stone: [3.4, .5, 3000] };   // seconds, wet, brightness
let spaceNow = () => { const { x, z } = player; switch (state.chapter) {
  case 0: return x > 20 ? 'tunnel' : z > 7.3 && z < 21.9 ? 'open' : z < 7.3 ? 'hut' : 'hall';
  case 1: return z < 5.2 || z > 26.2 ? 'tunnel' : 'camp'; case 2: return z > 26.3 && z < 38.2 ? 'hall' : 'tunnel'; case 3: return z > 42.2 ? 'stone' : 'cavern'; default: return z > 32.3 ? 'cavern' : 'stone'; } };
const rooms = {};
function roomVerb(name) {
  if (rooms[name]) return rooms[name];
  const [sec, wet, bright] = SPACES[name], len = Math.ceil(ac.sampleRate * sec), ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch); let lp = 0;
    for (let i = 0; i < len; i++) { const k = i / len, a = Math.min(1, Math.exp(-2 * Math.PI * bright * (1 - k * .8) / ac.sampleRate)); lp = lp * a + (Math.random() * 2 - 1) * (1 - a); d[i] = lp * Math.pow(1 - k, 3) * 2.6; }   // the highs die first
    for (let e = 0; e < 7; e++) { const at = Math.floor(ac.sampleRate * (.004 + sec * .012 * (e + 1) * (1 + ch * .13))); if (at < len) d[at] += (e % 2 ? -1 : 1) * .5 * Math.pow(.72, e); }   // first walls
  }
  const c = ac.createConvolver(); c.buffer = ir; const w = ac.createGain(); w.gain.value = wet; c.connect(w).connect(master); return (rooms[name] = c);
}
// a wall between you and a sound takes its edges off
const _of = new THREE.Vector3(), _od = new THREE.Vector3(), _or = new THREE.Raycaster(), openOut = out;
out = function (pos, gain = 1, wetSend = true) {
  const g = openOut(pos, gain, wetSend); if (!pos || !W.occluders.length) return g;
  _of.set(player.x, player.eye, player.z); _od.set(pos.x, pos.y ?? 1, pos.z).sub(_of); const d = _od.length(); if (d < 1.2) return g;
  _or.set(_of, _od.divideScalar(d)); _or.far = d - .4; if (!_or.intersectObjects(W.occluders, false).length) return g;
  const f = ac.createBiquadFilter(), into = ac.createGain(); f.type = 'lowpass'; f.frequency.value = 620; f.Q.value = .4; into.gain.value = gain; g.gain.value = .8;
  into.connect(f).connect(g); return into;   // a gain node like before: callers may ramp it
};
let ears = null, beat = 0, lub = 0;
FX.on('frame', (dt) => {
  if (!ac || !state.started) return;
  if (!ears) { ears = ac.createBiquadFilter(); ears.type = 'lowpass'; ears.frequency.value = 20000; ears.Q.value = .3; master.disconnect(); master.connect(ears).connect(comp); }
  ears.frequency.setTargetAtTime(20000 * Math.pow(.09, body.cold * body.cold), ac.currentTime, .3);   // numb ears
  verb = roomVerb(spaceNow());
  if (state.ended || !player.enabled) return;
  const near = enemy && !enemy.frozen ? clamp(1 - (Math.hypot(enemy.x - player.x, enemy.z - player.z) - 2) / 7, 0, 1) : 0, fear = Math.max(near, enemy && enemy.mode === 'chase' ? 1 : 0, (body.cold - .55) * 1.6);
  if (fear <= 0) return; beat -= dt; if (beat > 0) return; beat = lub ? .62 - fear * .3 : .17; thump(ac.currentTime, lub ? 46 : 54, .16, (.05 + fear * .13) * (lub ? .8 : 1), null, .12); lub = 1 - lub;
});
/** A breath let out into the cold: shaky when the cold has you, quick when something is near. */
sfx.breath = (cold) => {
  if (!ac) return; const at = ac.currentTime, dur = .55 + cold * .5, n = ac.createBufferSource(), f = ac.createBiquadFilter(), e = ac.createGain(); n.buffer = noiseBuffer(1.4); f.type = 'bandpass'; f.Q.value = .9; f.frequency.setValueAtTime(1500, at); f.frequency.linearRampToValueAtTime(700, at + dur);
  e.gain.setValueAtTime(0, at); const peak = .1 + cold * .16; if (cold > .5) for (let i = 1; i < 6; i++) e.gain.linearRampToValueAtTime(peak * (i % 2 ? 1 : .35), at + dur * i / 6); else e.gain.linearRampToValueAtTime(peak, at + dur * .3); e.gain.linearRampToValueAtTime(0, at + dur);
  n.connect(f).connect(e).connect(out(null, 1, false)); n.start(at); n.stop(at + dur + .05);
};
