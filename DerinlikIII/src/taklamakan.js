/* ================================================================ DERİNLİK III, CHAPTER 3 — TAKLAMAKAN: a radio dish (fictional) half under the sand.
   The storm keeps time: each one buries one door and digs out another. Outside while it blows, the sand has you in seconds. */
Object.assign(EVIDENCE, {
  sandLog: { cat: 'Belgeler', title: 'Çanak-7 günlüğü', text: '“Fırtına koptuğunda dışarıda kalma; altı saniye yeter. Kum her fırtınada bir kapıyı örter, ötekini açar. Çanağın şifresi üç hane: ikisi yön, biri yükseklik. Hangi işaretin bizim olduğu batı kulübesinin duvarında yazılı, ama gözle görünmez. İşaretlerin sayıları doğu kulübesindeki tabloda. Yanlış şifre girersen çanak boşluğu gösterir ve fırtına seni duyar.”' },
  sandLast: { cat: 'Belgeler', title: 'Mühendisin son notu', text: '“Fırtınada gelenleri saydım. Beş kişiler. Her seferinde bir adım daha yakındalar ve hepsinin yüzü rüzgâra değil, bana dönük. Beşincisinin elinde bir kamera var.”' },
  word2: { cat: 'Kayıtlar', title: 'Taklamakan kelimesi: “Duyunca”', text: 'Gökyüzünde kayan bir ışığın sesi: “Duyunca”. Kaydın kenarında bir saat var: dağdaki sinyalden bir nefes sonra.' },
});
Object.assign(CHOICES, { taklamakan: ['turn', 'bury'] });
Object.assign(CHOICE_TEXT, { taklamakan: { turn: 'Taklamakan: çanağı göğe çevirdin. Hâlâ dinliyor.', bury: 'Taklamakan: çanağı kuma bıraktın. Bir daha dönmeyecek.' } });
const DISH_CODE = '274', DISH_TABLE = ['518', DISH_CODE, '436', '721'], DISH_SIGN = 1;
function sandTexture() {
  return picture(1024, 1024, (g) => {
    g.fillStyle = '#a27a4c'; g.fillRect(0, 0, 1024, 1024); const R = Math.random;
    for (let y = -20; y < 1040; y += 13) { for (const [o, c, w] of [[0, 'rgba(66,40,20,.34)', 6], [6, 'rgba(226,184,124,.3)', 4]]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); for (let x = 0; x <= 1024; x += 16) { const a = x / 1024 * Math.PI * 2, v = y + o + Math.sin(a * 3 + y * .021) * 9 + Math.sin(a * 7 + y * .05) * 4; x ? g.lineTo(x, v) : g.moveTo(x, v); } g.stroke(); } }
    for (let i = 0; i < 15000; i++) { g.fillStyle = R() > .5 ? 'rgba(40,22,10,.22)' : 'rgba(250,214,160,.2)'; g.fillRect(R() * 1024, R() * 1024, 1.6, 1.6); }
  });
}
function sandMat() { if (matCache['d3-sand']) return matCache['d3-sand']; const tex = sandTexture(); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = 8; const b = tex.clone(); b.colorSpace = THREE.NoColorSpace; return plainMat('d3-sand', { map: tex, bumpMap: b, bumpScale: 3, roughness: .96 }); }
/** A drift: half an egg of sand. */
function drift(x, z, rx, h, rz) { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), sandMat()); m.scale.set(rx, h, rz); m.position.set(x, -.02, z); m.castShadow = m.receiveShadow = true; W.group.add(m); return m; }

function buildTaklamakan() {
  const has = (k) => state.evidence.has(k), adobe = plainMat('d3-adobe', { map: carTexture('cream'), color: 0xc9a070, roughness: .95 }), iron = plainMat('d3-dish', { color: 0x9a8f7c, roughness: .5, metalness: .45, side: THREE.DoubleSide }), dark = 0x140c08;
  skyDome(0, 22, { top: '#05060f', mid: '#1a1522', hor: '#6a3f28', land: '#1d120b', stars: .8, moon: [500, 260], ridge: 34, haze: 'rgba(150,86,44,.5)' }); const moon = moonlight(0xffc890, 1.25, [18, 20, 4], [0, 0, 20]);
  { const geo = new THREE.PlaneGeometry(70, 70, 70, 70), p = geo.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = 22 - p.getY(i), out = Math.max(Math.abs(x) - 11, 8 - z, z - 39, 0); p.setZ(i, z < 8.4 && Math.abs(x) < 6 ? -.06 : Math.min(3.4, out * .42) * (.7 + .3 * Math.sin(x * .4 + z * .23)) - .012); } geo.computeVertexNormals(); const m = new THREE.Mesh(geo, sandMat()); m.geometry.attributes.uv.array.forEach((v, i, a) => { a[i] = v * 16; }); m.rotation.x = -Math.PI / 2; m.position.set(0, 0, 22); m.receiveShadow = true; m.userData.surface = 'floor'; W.group.add(m); }
  for (const [a, b] of [[[-13, 0, 7.4], [-11, 3, 40]], [[11, 0, 7.4], [13, 3, 40]], [[-13, 0, 7.2], [-4.2, 3, 8]], [[4.2, 0, 7.2], [13, 3, 8]], [[-13, 0, 30], [-4.2, 3, 31]], [[4.2, 0, 30], [13, 3, 31]]]) box(a, b, adobe, { occlude: false, cast: false }).visible = false;
  for (const [x, z, a, h, b] of [[-9, 11, 2.4, .8, 1.6], [8.6, 12.6, 2, .7, 2.3], [9.4, 26.6, 2.2, 1.1, 1.8], [-8.6, 27, 2.8, 1, 1.7], [4.6, 13.4, 1.2, .35, .8], [-4.4, 25.4, 1.4, .4, 1]]) drift(x, z, a, h, b);

  // the control house; x -4..4, z 0..8
  room(-4, 4, 0, 8, 2.6, adobe, { floor: M.concrete, ceil: M.wood, n: [{ c: 0, w: 1.2, h: 2.1 }] }); const lamp = bulb([0, 2.3, 3.6], 0xffb86a, 1.2, 8); bulb([-3, 2.2, 6.6], 0xffb86a, .5, 4); prop('chair', [1.5, 0, 1.7], 2.6, { collide: true }); prop('crate', [3.3, 0, 6.9], .3, { collide: true }); prop('radio', [1.5, .82, .4], 0); prop('cabinet', [-3.6, 0, 2.4], Math.PI / 2, { collide: true }); drift(-.2, 8.3, 1.5, .16, .8);
  box([-2.1, .74, .1], [2.1, .82, .85], M.metal); for (const x of [-2, 1.9]) box([x, 0, .15], [x + .1, .74, .8], M.metal, { collide: false }); note(paper([-1.6, .825, .5], .25), 'sandLog', () => objective('Batı kulübesinde işareti, doğu kulübesinde sayılarını bul. Fırtınada dışarıda kalma.'));
  decalSign(['观测站 7', 'ÇANAK-7'], 1.3, .46, [0, 2.3, 7.98], Math.PI, { fg: '#d6b27a' }); decalSign('YÖN · YÜKSEKLİK', .96, .14, [-.9, 1.86, .02], 0, { fg: '#e4c890', bg: '#1a120a' });
  const wheels = [0, 1, 2].map((i) => wheel([-1.3 + i * .36 + (i === 2 ? .12 : 0), 1.58, .03], 0, () => {}, { enabled: () => !solved }));
  let solved = has('word2'), swing = solved ? 1 : 0, tried = 0;
  box([.55, .82, .3], [.85, 1.02, .6], M.rust, { collide: false }); decalSign('ÇEVİR', .4, .12, [.7, 1.14, .04], 0, { fg: '#201a10', bg: '#c8a040' });
  addInteract(hitPlane(.5, .5, [.7, 1, .62], 0), { prompt: 'Çanağı çevir', enabled: () => !solved && storm.phase !== 'storm', interact() {
    const v = wheels.map((w) => w.value).join(''); sfx.rumble({ x: 0, y: 3, z: 20 }, 3); if (v === DISH_CODE) { solved = true; lock.locked = false; objective('Çanak döndü. Kuzey binası açıldı.'); say([['Ekin', 'Dönüyor. Kırk yıllık kumu üzerinden atıyor.', 2800]]); return; }
    tried++; toast('Çanak boşluğu gösterdi. Fırtına bunu duydu.'); call(2.5);
  } });

  // the storm: calm, siren, storm; it owns two doors
  const storm = { phase: 'calm', t: 26, k: 0 }, call = (s = 4) => { if (storm.phase === 'calm') { storm.phase = 'warn'; storm.t = s; siren(); } };
  const siren = () => { if (!ac) return; const t0 = ac.currentTime, o = ac.createOscillator(), e = ac.createGain(); o.type = 'sawtooth'; for (let i = 0; i < 3; i++) { o.frequency.setValueAtTime(210, t0 + i * 1.5); o.frequency.linearRampToValueAtTime(420, t0 + i * 1.5 + .7); o.frequency.linearRampToValueAtTime(210, t0 + i * 1.5 + 1.45); } e.gain.setValueAtTime(0, t0); e.gain.linearRampToValueAtTime(.05, t0 + .3); e.gain.linearRampToValueAtTime(0, t0 + 4.6); o.connect(e).connect(out({ x: 0, y: 5, z: 21 })); o.start(t0); o.stop(t0 + 4.7); };
  const clock = document.createElement('canvas'); clock.width = 256; clock.height = 128; const ctex = new THREE.CanvasTexture(clock); ctex.colorSpace = THREE.SRGBColorSpace; let shown = '';
  const drawClock = () => { const s = `${storm.phase}${Math.ceil(storm.t)}`; if (s === shown) return; shown = s; const g = clock.getContext('2d'); g.fillStyle = '#0c0805'; g.fillRect(0, 0, 256, 128); g.fillStyle = storm.phase === 'calm' ? '#ffb64a' : '#ff4a28'; g.font = '118px VT323, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(storm.phase === 'storm' ? '▒▒' : String(Math.max(0, Math.ceil(storm.t))).padStart(2, '0'), 128, 70); ctex.needsUpdate = true; };
  for (const [p, r] of [[[1.9, 1.7, .03], 0], [[-9.96, 1.7, 19], Math.PI / 2], [[9.96, 1.95, 18], -Math.PI / 2], [[0, 1.75, 19.18], Math.PI], [[3, 1.8, 30.62], 0]]) decal(ctex, .56, .28, p, r);
  const pull = (x, z, rotY) => { const n = [Math.sin(rotY) * .1, Math.cos(rotY) * .1]; box([x - .08, 1.1, z - .08], [x + .08, 1.4, z + .08], M.rust, { collide: false }); addInteract(hitPlane(.5, .6, [x + n[0], 1.25, z + n[1]], rotY), { prompt: 'Sireni çal: fırtınayı çağır', enabled: () => storm.phase === 'calm' && storm.t > 4, interact() { sfx.rattle({ x, y: 1.2, z }); call(); } }); };
  pull(3.9, 4, -Math.PI / 2);

  // two huts on the yard; the sand lies at one door or the other
  room(-10, -6, 17, 21, 2.3, adobe, { floor: M.wood, ceil: M.wood, e: [{ c: 19, w: 1.1, h: 2 }] }); room(6, 10, 17, 21, 2.3, adobe, { floor: M.wood, ceil: M.wood, w: [{ c: 19, w: 1.1, h: 2 }] });
  bulb([-8, 2.05, 19], 0xff9a50, .55, 5); bulb([8, 2.05, 19], 0xffb86a, .8, 5); pull(-9.9, 20.3, Math.PI / 2); pull(9.9, 20.3, -Math.PI / 2); prop('crate', [-9.4, 0, 17.6], .4, { collide: true }); prop('crate', [9.4, 0, 17.6], 1, { collide: true }); prop('recorder', [-9.4, .58, 17.6], .7);
  const doors = [-1, 1].map((s) => { const m = drift(s * 5.5, 19, 1.5, 2.15, 1.5); m.userData.dynamic = true; const c = box([s * 5.5 - .9, 0, 18], [s * 5.5 + .9, 2.2, 20], adobe, { cast: false, occlude: false }); c.visible = false; c.userData.dynamic = true; return { m, c: c.userData.collider, k: s < 0 ? 1 : 0, s }; });
  const buried = (d) => d.k > .5; let side = -1; const place = () => { for (const d of doors) { d.m.position.y = -2.4 * (1 - d.k); d.c.min[1] = buried(d) ? 0 : -9; d.c.max[1] = buried(d) ? 2.2 : -8; } }; place();
  [0, 1, 2, 3].forEach((i) => { const y = 1.95 - i * .34, z = 19; decal(glyphTexture(i, '#e8cf9c'), .28, .28, [9.93, y, z + .62], -Math.PI / 2); decalSign(DISH_TABLE[i].split('').join(' '), .62, .24, [9.93, y, z - .1 + .1], -Math.PI / 2, { fg: '#e8cf9c', bg: '#20150c' }); });
  onlyThroughCamera(decal(glyphTexture(DISH_SIGN, '#bfe6ff'), .95, .95, [-9.93, 1.35, 18.4], Math.PI / 2, { color: 0xbfe6ff, additive: true })); note(paper([8, .02, 20.2], 1.1), 'sandLast'); hiddenTape('tape2', [8, 1.2, 21.32], 0);

  // the dish
  const dish = new THREE.Group(); dish.position.set(0, 4.2, 21); W.group.add(dish); const bowl = new THREE.Mesh(new THREE.SphereGeometry(5.2, 44, 14, 0, Math.PI * 2, 0, .72), iron); bowl.rotation.x = Math.PI; bowl.position.y = 5.2; bowl.castShadow = bowl.receiveShadow = true; const tilt = new THREE.Group(); tilt.add(bowl); dish.add(tilt);
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, r = new THREE.Mesh(new THREE.TorusGeometry(5.16, .035, 6, 16, .7), M.metal); r.rotation.set(0, a, -Math.PI / 2 - .0); r.position.y = 5.2; r.rotation.order = 'YXZ'; tilt.add(r); }
  for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2, l = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, 4.1, 8), M.metal); l.position.set(Math.cos(a) * 1.35, 2.35, Math.sin(a) * 1.35); l.rotation.set(-Math.sin(a) * .62, 0, Math.cos(a) * .62, 'XYZ'); l.castShadow = true; tilt.add(l); } const feed = new THREE.Mesh(new THREE.CylinderGeometry(.22, .3, .6, 18), M.rust); feed.position.y = 4.2; tilt.add(feed);
  box([-.8, 0, 19.2], [.8, 3.1, 22.8], M.rust, { tile: 1 }); box([-1.5, 0, 19.7], [1.5, .8, 22.3], M.concrete); { const neck = new THREE.Mesh(new THREE.CylinderGeometry(.7, .95, 1.4, 24), M.rust); neck.position.set(0, 3.7, 21); neck.castShadow = true; W.group.add(neck); }
  dish.traverse((o) => { o.userData.dynamic = true; }); W.updaters.push((dt) => { if (solved && swing < 1) swing = Math.min(1, swing + dt / 5); const k = smooth(swing); dish.rotation.y = -1.1 + k * 2.2; tilt.rotation.x = .95 - k * .45; });

  // who comes with the storm: five shapes, a step nearer every time, all facing you
  const five = Array.from({ length: 5 }, (_, i) => { const m = new THREE.MeshBasicMaterial({ color: dark }), f = makeFigure({ coat: m, hair: m, skin: m, legs: m, h: 1.75 + (i % 3) * .08, eyes: false }); f.visible = false; f.userData.dynamic = true; W.group.add(f); return f; }); let out6 = 0, came = 0;
  const outside = () => player.z > 8.15 && player.z < 29.9 && !(Math.abs(Math.abs(player.x) - 8) < 2.05 && player.z > 16.9 && player.z < 21.1);
  const base = .018; W.updaters.push((dt) => {
    if (!state.transit && player.enabled && !state.reading) {
      storm.t -= dt; if (storm.t <= 0) {
        if (storm.phase === 'calm') { storm.phase = 'warn'; storm.t = 5; siren(); if (outside()) toast('Siren. Bir kapı bul.'); } else if (storm.phase === 'warn') { storm.phase = 'storm'; storm.t = 11; came++; sfx.rumble(null, 9); } else { storm.phase = 'calm'; storm.t = 30; side = -side; }
      }
    }
    storm.k += ((storm.phase === 'storm' ? 1 : storm.phase === 'warn' ? .18 : 0) - storm.k) * Math.min(1, dt * 1.6); drawClock();
    const inside = !outside(); scene.fog.density = base + storm.k * (inside ? .02 : .2); moon.intensity = 1.25 * (1 - .75 * storm.k); if (storm.k > .5) tremor = Math.max(tremor, inside ? .12 : .4);
    // the doors change while nobody stands in them
    for (const d of doors) { const goal = d.s === side ? 1 : 0, clear = Math.hypot(player.x - d.s * 5.5, player.z - 19) > 1.9; if (d.k !== goal && clear) { d.k = clamp(d.k + Math.sign(goal - d.k) * dt * (storm.phase === 'storm' ? .5 : 1), 0, 1); place(); } }
    if (storm.phase === 'storm' && !inside && player.enabled && !DEBUG.enemyOff) { out6 += dt / 6; if (out6 >= 1) { out6 = 0; FX.emit('catch'); respawn('Kum seni örttü. Kontrol odasında uyandın; ağzında kum var.'); } } else out6 = Math.max(0, out6 - dt / 3);
    five.forEach((f, i) => { f.visible = storm.k > .45 && !inside; if (!f.visible) return; const a = i / 5 * Math.PI * 2 + came * .7, r = Math.max(1.6, 7.5 - came * .35 - out6 * 4.2); f.position.set(player.x + Math.sin(a) * r, 0, player.z + Math.cos(a) * r); f.rotation.y = Math.atan2(f.position.x - player.x, f.position.z - player.z); });
  });
  streaks({ n: 1100, color: 0xd8a468, vel: [15, -.6, 5], len: .5, opacity: .5, amount: () => (outside() ? storm.k + .05 : 0) });
  onRespawn(() => { storm.phase = 'calm'; storm.t = 26; out6 = 0; });

  // the north building: a dark dome with one light that wanders; keep it in the finder
  room(-4, 4, 31, 39, 3.4, adobe, { floor: M.concrete, ceil: M.dark, s: [{ c: 0, w: 1.2, h: 2.1 }] }); const lock = new Door(-.6, 30.9, 1.2, 2.1, { mat: M.metal, name: 'Kuzey binası' }); lock.locked = !solved; lock.lockMsg = 'Kilitli. Çanak doğru yere bakmadan açılmaz.'; box([-1.4, 0, 30], [-.62, 2.4, 31], adobe); box([.62, 0, 30], [1.4, 2.4, 31], adobe); box([-4.2, 0, 30], [-1.4, 2.4, 30.9], adobe); box([1.4, 0, 30], [4.2, 2.4, 30.9], adobe);
  decal(picture(1024, 420, (g) => { g.fillStyle = '#04060c'; g.fillRect(0, 0, 1024, 420); for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(220,230,255,${Math.random() * .8})`; const r = Math.random() ** 4 * 2 + .5; g.fillRect(Math.random() * 1024, Math.random() * 420, r, r); } g.strokeStyle = 'rgba(160,190,230,.18)'; for (let i = 1; i < 8; i++) { g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, 420); g.moveTo(0, i * 70); g.lineTo(1024, i * 70); g.stroke(); } }), 7.8, 3.2, [0, 1.7, 38.97], Math.PI);
  const spot = new THREE.Mesh(new THREE.SphereGeometry(.07, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe2a8, fog: false })), glow = new THREE.PointLight(0xffd090, 3, 6, 2), plate = hitPlane(1.15, 1.15, [0, 1.7, 38.7], Math.PI); spot.userData.dynamic = plate.userData.dynamic = true; W.group.add(spot, glow); bulb([-3.4, 2.4, 32], 0xff7a3a, .4, 4, { shade: false });
  let q = 0; W.updaters.push((dt) => { const on = solved && !has('word2'); spot.visible = glow.visible = on; if (!on) return; const mine = state.dwellTarget && state.dwellTarget.mesh === plate; q += dt * (mine ? .5 + state.dwell * .07 : .32); const x = Math.sin(q * 1.3) * 2.7 + Math.sin(q * 3.1) * .4, y = 1.75 + Math.sin(q * 2.1) * .75; spot.position.set(x, y, 38.8); glow.position.set(x, y, 38.3); plate.position.set(x, y, 38.7); });
  camTarget(plate, 7, () => wordFound('word2', [['İkinci Ses', 'Duyunca…', 2200], ['Ekin', 'Gökten gelmiyor. Çanak yere bakıyordu; ses hep buradan çıkmış.', 3600]], 'Çanağı göğe çevir ya da kuma bırak. Sonra trene dön.'), { when: () => solved && !has('word2') }); W.spot2 = plate;
  zone([-4, 0, 31.3], [4, 3, 33], () => { state.checkpoint = [0, 32, Math.PI]; if (!has('word2')) { objective('Duvarda gezen ışığı kamerada yedi saniye tut.'); say([['Ekin', 'Yıldızlardan biri yer değiştiriyor.', 2400]]); } });
  twoWays('taklamakan', 'word2', { value: 'turn', label: 'Çanağı göğe çevir', sign: 'GÖK', pos: [-3.8, 1.2, 35.4], rotY: Math.PI / 2, bg: '#10203a' }, { value: 'bury', label: 'Çanağı kuma bırak', sign: 'KUM', pos: [3.8, 1.2, 35.4], rotY: -Math.PI / 2, bg: '#3a2410' }); trainStop([3.2, 1.1, .02], 0, 'taklamakan');
  heard.push(() => (!solved && has('sandLog') ? { x: side > 0 ? -8 : 8, z: 19, kind: 'clue' } : null), () => (storm.phase !== 'calm' && outside() ? { x: Math.sign(player.x || 1) * 12, z: player.z, kind: 'threat' } : null)); if (ac) { ambienceWind(230, .06); ambienceHum({ x: 0, y: 4, z: 21 }, [58, 87], .03); }
  later(4200, () => say([['Ekin', 'Pencereden yalnızca kum görünüyor. Kum da bana bakıyor gibi.', 3200]]));
  W.taklamakan = { storm, doors, wheels, plate };
  return { spawn: [0, 5.4, 0], fog: [0x2a190e, base], ambient: [0xb08058, .05], objective: 'Çanak-7. Masadaki günlüğe bak.' };
}
