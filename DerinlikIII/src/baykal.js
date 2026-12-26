/* ================================================================ DERİNLİK III, CHAPTER 2 — BAYKAL: an acoustic station (fictional) on the winter ice of the deepest lake.
   What hunts here swims under the ice and is blind: it goes to noise. Running calls it, walking may, standing still never. */
Object.assign(EVIDENCE, {
  lakeLog: { cat: 'Belgeler', title: 'Dinleme defteri', text: 'Baykal-9 dinleme istasyonu, son sayfa. “Kapsülü dokuz bayraktan birinin altına indirdik, hangisi olduğunu bilen gitti. Çınlat, üç mikrofonun kaç saniye sonra yandığını say, dairenin yarıçapını o sayıya getir. Üç daire tek bir bayrakta buluşur. Buzun üstünde koşma. Aşağıdaki görmez, duyar.”' },
  capsule: { cat: 'Kayıtlar', title: 'Buzun altındaki kapsül', text: 'Pirinç bir kapsül, içinde bir anahtar ve boş bir makara. Makaranın etiketinde yarının tarihi var ve şu yazıyor: “Ekin için. On iki saniye sus.”' },
  crewLast: { cat: 'Belgeler', title: 'Vardiya notu', text: '“Altı kişiydik. Her gece birimiz sesini kaybetti; ağzını açıyor, ses gölden geliyordu. Sonuncusu benim. Bunu yazıyorum çünkü artık söyleyemem. Kayıt odasında ses çıkarma: göl duyduğunu geri verir, ama önce kendine alır.”' },
  word1: { cat: 'Kayıtlar', title: 'Baykal kelimesi: “Bizi”', text: 'On iki saniye sessizliğin altında tek bir kelime var: “Bizi”. Altı ses aynı anda söylüyor. Yedincisi seninki ve ötekilerden yarım saniye önce başlıyor.' },
});
/** The lake's own voice: a crack running through kilometres of ice reaches the ear highs first, a falling chirp. */
function icePing(pos, gain = .16, len = .5) {
  if (!ac) return; const t0 = ac.currentTime;
  for (const [d, g] of [[0, 1], [.09, .5], [.2, .25]]) { const o = ac.createOscillator(), e = ac.createGain(); o.frequency.setValueAtTime(5200, t0 + d); o.frequency.exponentialRampToValueAtTime(190, t0 + d + len); e.gain.setValueAtTime(0, t0 + d); e.gain.linearRampToValueAtTime(gain * g, t0 + d + .008); e.gain.exponentialRampToValueAtTime(.0006, t0 + d + len * 1.5); o.connect(e).connect(out(pos)); o.start(t0 + d); o.stop(t0 + d + len * 1.6); }
}
/** Clear lake ice: cracks as white sheets in a dark glass. depth: how far down this layer lies (fainter, wider). */
function crackTexture(seed, n, white) {
  return picture(1024, 1024, (g) => {
    let s = seed; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647; g.clearRect(0, 0, 1024, 1024); g.lineJoin = 'round';
    const wrapped = (f) => { for (const ox of [-1024, 0, 1024]) for (const oy of [-1024, 0, 1024]) { g.save(); g.translate(ox, oy); f(); g.restore(); } };
    const line = (x, y, a, len, w, depth) => {
      const p = [[x, y]]; for (let i = 0; i < len; i++) { a += (rnd() - .5) * .34; x += Math.cos(a) * 15; y += Math.sin(a) * 15; p.push([x, y]); if (depth && rnd() < .055) line(x, y, a + (rnd() < .5 ? -1 : 1) * (.5 + rnd() * .9), len * .45 | 0, w * .55, depth - 1); }
      wrapped(() => { for (const [lw, al] of [[w * 9, .05 * white], [w * 3.4, .13 * white], [w, .8 * white]]) { g.strokeStyle = `rgba(214,240,246,${al})`; g.lineWidth = lw; g.beginPath(); p.forEach(([a1, b1], i) => (i ? g.lineTo(a1, b1) : g.moveTo(a1, b1))); g.stroke(); } });
    };
    for (let i = 0; i < n; i++) line(rnd() * 1024, rnd() * 1024, rnd() * 6.3, 26 + rnd() * 40, 1.1 + rnd() * 1.5, 2);
    for (let i = 0; i < 26; i++) { const x = rnd() * 1024, y = rnd() * 1024, r = 10 + rnd() * 42; wrapped(() => { const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, `rgba(226,244,250,${.2 * white})`); q.addColorStop(1, 'rgba(226,244,250,0)'); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); }); }
  });
}
function lakeIce(x0, x1, z0, z1) {
  const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const layer = (y, tex, rep, o) => { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(w / rep, d / rep); tex.anisotropy = 8; const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, ...o })); m.rotation.x = -Math.PI / 2; m.position.set(cx, y, cz); m.receiveShadow = true; m.userData.dynamic = true; W.group.add(m); return m; };
  const deep = new THREE.Mesh(new THREE.PlaneGeometry(w + 8, d + 8), new THREE.MeshStandardMaterial({ color: 0x0b3a44, emissive: 0x03161c, roughness: 1 })); deep.rotation.x = -Math.PI / 2; deep.position.set(cx, -2.6, cz); W.group.add(deep);
  layer(-.62, crackTexture(77, 9, .55), 9, { roughness: .6, opacity: .8 }).renderOrder = 1;
  // methane frozen on its way up: stacks of white discs, each a little higher than the last
  const N = FX.quality === 'low' ? 260 : 900, disc = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 18), new THREE.MeshStandardMaterial({ color: 0xd9eef2, roughness: .5, transparent: true, opacity: .5, depthWrite: false }), N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)); let i = 0;
  while (i < N) { const x = x0 + Math.random() * w, z = z0 + Math.random() * d, r = .05 + Math.random() ** 2 * .34, n = 3 + Math.random() * 6 | 0; for (let k = 0; k < n && i < N; k++, i++) { const s = r * (.55 + Math.random() * .6); disc.setMatrixAt(i, m4.compose(new THREE.Vector3(x + Math.random() * .06, -.1 - k * (.1 + r * .22), z + Math.random() * .06), q, new THREE.Vector3(s, s, s))); } }
  disc.renderOrder = 2; disc.frustumCulled = false; W.group.add(disc);
  const top = layer(0, crackTexture(1311, 8, 1), 9, { roughness: .16, metalness: 0, opacity: 1 }); top.renderOrder = 4;
  const sheen = new THREE.Mesh(new THREE.PlaneGeometry(w, d), plainMat('d3-sheen', { color: 0x0a2a30, roughness: .07, metalness: 0, transparent: true, opacity: .34, depthWrite: false })); sheen.material.userData.fxReflective = true; sheen.rotation.x = -Math.PI / 2; sheen.position.set(cx, -.004, cz); sheen.renderOrder = 3; sheen.receiveShadow = true; W.group.add(sheen);
}
/** Slabs the pressure pushed up: glassy turquoise blocks. */
function hummock(x, z, s, rnd) {
  const m = plainMat('d3-toros', { color: 0x74b8c0, roughness: .2, emissive: 0x04191d }); m.userData.fxReflective = true;
  for (let i = 0; i < 5; i++) { const g = new THREE.BoxGeometry(s * (.5 + rnd() * .8), s * (.12 + rnd() * .16), s * (.5 + rnd() * .7)), b = new THREE.Mesh(g, m); b.position.set(x + (rnd() - .5) * s, s * (.1 + rnd() * .42), z + (rnd() - .5) * s); b.rotation.set((rnd() - .5) * 1.7, rnd() * 6, (rnd() - .5) * 1.7); b.castShadow = b.receiveShadow = true; W.group.add(b); }
}
function nightSky(cx, cz) {
  const tex = picture(2048, 1024, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 1024); sky.addColorStop(0, '#01030a'); sky.addColorStop(.36, '#040c1c'); sky.addColorStop(.5, '#0d2036'); sky.addColorStop(.52, '#050a12'); sky.addColorStop(1, '#03060b'); g.fillStyle = sky; g.fillRect(0, 0, 2048, 1024);
    for (let i = 0; i < 2600; i++) { const band = Math.random() < .5, x = Math.random() * 2048, y = band ? 250 + Math.sin(x / 2048 * 6.28) * 150 + (Math.random() + Math.random() - 1) * 90 : Math.random() * 500, r = Math.random() ** 5 * 1.7 + .35; g.fillStyle = `rgba(${200 + Math.random() * 55 | 0},${215 + Math.random() * 40 | 0},255,${.25 + Math.random() * .75})`; g.fillRect(x, Math.max(0, y), r, r); }
    for (let i = 0; i < 90; i++) { const x = Math.random() * 2048, y = 250 + Math.sin(x / 2048 * 6.28) * 150, r = 50 + Math.random() * 80, q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, 'rgba(120,150,200,.05)'); q.addColorStop(1, 'rgba(120,150,200,0)'); g.fillStyle = q; g.fillRect(x - r, y - r, 2 * r, 2 * r); }
    const mq = g.createRadialGradient(620, 300, 0, 620, 300, 130); mq.addColorStop(0, 'rgba(225,235,255,.55)'); mq.addColorStop(.13, 'rgba(180,205,240,.22)'); mq.addColorStop(1, 'rgba(120,150,200,0)'); g.fillStyle = mq; g.fillRect(480, 160, 280, 280); g.fillStyle = '#f2f4ee'; g.beginPath(); g.arc(620, 300, 13, 0, 7); g.fill();
    for (const [base, amp, col, sd] of [[505, 46, '#16273a', 3], [514, 26, '#0a131e', 8]]) { g.fillStyle = col; g.beginPath(); g.moveTo(0, 530); for (let x = 0; x <= 2048; x += 8) { const a = x / 2048 * Math.PI * 2; g.lineTo(x, base - amp * (.5 + .28 * Math.sin(a * 5 + sd) + .2 * Math.sin(a * 13 + sd * 2) + .1 * Math.sin(a * 37 + sd) + .05 * Math.sin(a * 83))); } g.lineTo(2048, 530); g.fill(); }
  });
  const d = new THREE.Mesh(new THREE.SphereGeometry(95, 40, 24), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false })); d.position.set(cx, 0, cz); d.renderOrder = -5; d.rotation.y = 1.9; W.group.add(d);
}

/* ---------------------------------------------------------------- the one below */
class Listener {
  constructor(lake) {
    this.lake = lake; this.name = 'Dinleyen'; this.frozen = false; this.home = [0, 33]; this.fig = makeFigure({ coat: new THREE.MeshBasicMaterial({ color: 0x010304 }), hair: new THREE.MeshBasicMaterial({ color: 0x010203 }), skin: new THREE.MeshBasicMaterial({ color: 0x6f8a8c }), legs: new THREE.MeshBasicMaterial({ color: 0x010304 }), h: 2.5, eyes: false });
    this.tilt = new THREE.Group(); this.fig.rotation.x = -Math.PI / 2; this.fig.position.z = 1.2; this.tilt.add(this.fig); W.group.add(this.tilt); this.reset();
    const crack = this.crack = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, map: picture(256, 256, (g) => { g.strokeStyle = '#eafaff'; for (let i = 0; i < 15; i++) { let a = i / 15 * 6.28, x = 128, y = 128; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 9; k++) { a += (Math.random() - .5) * .7; x += Math.cos(a) * 13; y += Math.sin(a) * 13; g.lineTo(x, y); } g.stroke(); } }) })); crack.rotation.x = -Math.PI / 2; crack.position.y = .008; crack.renderOrder = 6; W.group.add(crack);
    W.updaters.push((dt) => this.update(dt)); heard.push(() => (player.x < 20 && !this.frozen ? { x: this.x, z: this.z, kind: 'threat' } : null));
  }
  reset() { [this.x, this.z] = this.home; this.mode = 'patrol'; this.goal = null; this.t = 0; this.press = 0; this.heading = 0; }
  /** A noise at (x, z) heard within r metres: it comes to look for `secs`. */
  hear(x, z, r, secs = 5) { if (this.frozen || Math.hypot(x - this.x, z - this.z) > r) return; const l = this.lake; this.goal = [clamp(x, l[0] + .8, l[1] - .8), clamp(z, l[2] + .8, l[3] - .8)]; this.t = secs; if (this.mode !== 'hunt') { this.mode = 'hunt'; icePing({ x: this.x, y: -1, z: this.z }, .2, .8); } }
  update(dt) {
    const l = this.lake, onLake = player.x > l[0] && player.x < l[1] && player.z > l[2] && player.z < l[3];
    this.tilt.visible = player.x < 20; this.crack.material.opacity = Math.min(1, this.press * 1.2);
    if (DEBUG.enemyOff || this.frozen || !player.enabled || state.transit) { this.draw(dt); return; }
    if (onLake && player.noise > 0) this.hear(player.x, player.z, player.sprinting ? 30 : player.crouched ? 1.2 : 6);
    if (!this.goal) this.goal = [l[0] + 2 + Math.random() * (l[1] - l[0] - 4), l[2] + 4 + Math.random() * (l[3] - l[2] - 6)];
    const dx = this.goal[0] - this.x, dz = this.goal[1] - this.z, d = Math.hypot(dx, dz), v = this.mode === 'hunt' ? 3.1 : 1.1;
    if (d > .12) { const st = Math.min(d, v * dt); this.x += dx / d * st; this.z += dz / d * st; const h = Math.atan2(-dx, -dz); this.heading += Math.atan2(Math.sin(h - this.heading), Math.cos(h - this.heading)) * Math.min(1, dt * 4); }
    else if (this.mode === 'hunt') { if ((this.t -= dt) <= 0) { this.mode = 'patrol'; this.goal = null; } } else this.goal = null;
    const near = Math.hypot(player.x - this.x, player.z - this.z);
    // it strikes at what it can still hear: stand still and it only waits below you
    if (onLake && near < 1.15 && player.noise > 1.5) { if (!this.press) { sfx.slam({ x: player.x, y: 0, z: player.z }); icePing({ x: player.x, y: 0, z: player.z }, .25, .3); tremor = 1; this.crack.position.x = player.x; this.crack.position.z = player.z; } this.press += dt * 1.5; if (this.press >= 1) { this.press = 0; FX.emit('catch', this); respawn('Buz altında açıldı. Kıyıda uyandın; ıslaksın, ama kimse seni çıkarmadı.'); } }
    else this.press = Math.max(0, this.press - dt * .5);
    this.draw(dt);
  }
  draw(dt) { this.tilt.position.set(this.x, -1.15 + Math.sin(simTime * .9) * .12 + this.press * .8, this.z); this.tilt.rotation.y = this.heading; this.fig.rotation.z = Math.sin(simTime * (this.mode === 'hunt' ? 5 : 1.8)) * .13; if ((this.kn = (this.kn ?? 0) - dt) < 0) { this.kn = this.mode === 'hunt' ? .7 : 2.6 + Math.random() * 2; if (ac && player.x < 20) thump(ac.currentTime, 58, .35, .3, { x: this.x, y: -1, z: this.z }, .35); } }
}

const LAKE = [-9.2, 9.2, 8.2, 38.4], MICS = [{ x: -9, z: 21, s: 5 }, { x: 9, z: 9.38, s: 4 }, { x: -4, z: 35.97, s: 6 }], FLAGS = Array.from({ length: 9 }, (_, i) => [(i % 3 - 1) * 6, 14 + (i / 3 | 0) * 7]), RIGHT = 5;   // the three rings of 3 m a second meet at flag 6, (6, 21)
function buildBaykal() {
  const has = (k) => state.evidence.has(k), wood = plainMat('d3-larch', { color: 0x5a4632, roughness: .85 });
  nightSky(0, 23);
  const moon = new THREE.DirectionalLight(0x9fc4f0, 1.15); moon.position.set(-26, 24, 8); moon.target.position.set(0, 0, 23); if (FX.quality !== 'low') { moon.castShadow = true; moon.shadow.mapSize.set(2048, 2048); Object.assign(moon.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 80 }); moon.shadow.bias = -.0012; moon.shadow.normalBias = .04; } W.group.add(moon, moon.target);
  // 01 the listening house on the shore; x -3..3, z 0..7
  room(-3, 3, 0, 7, 2.5, M.wood, { ceil: wood, n: [{ c: 1.6, w: 1, h: 2.1 }] }); new Door(1.1, 7.1, 1, 2.1, { mat: M.wood, name: 'Kapı' });
  const stove = bulb([0, 2.25, 3.2], 0xffb060, 1.1, 7); heater(-2.5, 5.6, { rot: Math.PI / 2 }); prop('chair', [-2.4, 0, 3.6], 1.7, { collide: true }); box([-1.9, .74, .1], [1.9, .8, .85], wood); for (const x of [-1.85, 1.79]) box([x, 0, .12], [x + .06, .74, .8], wood, { tile: .5 });
  note(paper([-1.4, .805, .5], .2), 'lakeLog', () => objective('Çınlat, saniyeleri say, haritadaki üç daireyi ayarla.')); prop('recorder', [-.75, .8, .45], .1);
  decal(textTexture(['БАЙКАЛ-9', 'SESSİZ OL'], { font: '64px VT323, "Noto Sans CJK SC", monospace', fg: '#d6c08a' }), 1.1, .36, [1.6, 2.32, 6.97], Math.PI);
  // the chart: nine flags, three microphones, and a ring round each that its wheel widens
  const rings = [1, 1, 1], chart = document.createElement('canvas'); chart.width = chart.height = 512; const ctex = new THREE.CanvasTexture(chart); ctex.colorSpace = THREE.SRGBColorSpace;
  const px = (x) => 256 - x * 13, pz = (z) => 470 - (z - 6) * 13;   // north up; east (−x on screen right) as the player sees it from the south
  const draw = () => {
    const g = chart.getContext('2d'); g.fillStyle = '#c9bd97'; g.fillRect(0, 0, 512, 512); g.strokeStyle = '#8b7d58'; g.lineWidth = 1; for (let i = 0; i <= 512; i += 39) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.moveTo(0, i); g.lineTo(512, i); g.stroke(); }
    g.strokeStyle = '#3b3524'; g.lineWidth = 4; g.strokeRect(px(LAKE[1]), pz(LAKE[3]), (LAKE[1] - LAKE[0]) * 13, (LAKE[3] - LAKE[2]) * 13); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 26px sans-serif';
    MICS.forEach((m, i) => { g.strokeStyle = ['#a3281c', '#1c5a7a', '#3d6a24'][i]; g.lineWidth = 5; g.beginPath(); g.arc(px(m.x), pz(m.z), rings[i] * 39, 0, 7); g.stroke(); g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(px(m.x), pz(m.z), 15, 0, 7); g.fill(); g.fillStyle = '#f4ecd2'; g.fillText('ABC'[i], px(m.x), pz(m.z) + 1); });
    g.fillStyle = '#1b170e'; FLAGS.forEach(([x, z], i) => { g.fillText(i + 1, px(x), pz(z)); }); g.fillStyle = '#3b3524'; g.fillText('⌂', 256, 496); ctex.needsUpdate = true;
  }; draw(); decal(ctex, 1.35, 1.35, [0, 1.62, .02], 0);
  MICS.forEach((m, i) => { const w = wheel([-1.62 + i * .32, 1.42, .03], 0, (v) => { rings[i] = v; draw(); }); w.value = 1; w.mesh.material.map = w.mesh.material.map; decal(textTexture('ABC'[i], { w: 64, h: 64, fg: ['#e0604a', '#5ab0dc', '#8cc85a'][i], font: '56px VT323, monospace' }), .2, .2, [-1.62 + i * .32, 1.68, .03], 0); });
  const lampM = MICS.map((m, i) => { const mat = new THREE.MeshStandardMaterial({ color: 0x1a0d06, emissive: [0xff4a30, 0x40a8ff, 0x80ff50][i], emissiveIntensity: 0 }), l = new THREE.Mesh(new THREE.SphereGeometry(.035, 14, 10), mat); l.position.set(1.0 + i * .32, 1.72, .06); W.group.add(l); decal(textTexture('ABC'[i], { w: 64, h: 64, fg: '#d6c08a', font: '56px VT323, monospace' }), .16, .16, [1.0 + i * .32, 1.56, .03], 0); return mat; });
  const count = decal(textTexture('0', { w: 128, h: 128, fg: '#ffcf80', font: '110px VT323, monospace' }), .3, .3, [1.32, 1.98, .03], 0), digits = Array.from({ length: 10 }, (_, i) => textTexture(String(i), { w: 128, h: 128, fg: '#ffcf80', font: '110px VT323, monospace' })); let ringing = false;
  box([1.12, .8, .3], [1.52, .94, .62], M.metal, { tile: .3, collide: false }); decal(textTexture('ÇINLAT', { w: 256, h: 64, fg: '#201a10', bg: '#c8a040', font: '52px VT323, monospace' }), .34, .085, [1.32, .87, .632], 0);
  addInteract(hitPlane(.5, .3, [1.32, .9, .66], 0), { prompt: 'Çınlat', enabled: () => !ringing, interact() {
    ringing = true; icePing({ x: 3, y: 0, z: 16 }, .3, .9); for (const m of lampM) m.emissiveIntensity = 0; count.material.map = digits[0]; lake.hear(FLAGS[RIGHT][0], FLAGS[RIGHT][1], 60, 2);
    for (let s = 1; s <= 7; s++) later(s * 1000, () => { count.material.map = digits[s]; sfx.click(); MICS.forEach((m, i) => { if (m.s === s) { lampM[i].emissiveIntensity = 3; sfx.tone(520 + i * 130, .3, .07); } }); if (s === 7) ringing = false; });
  } });
  // 02 the lake
  lakeIce(LAKE[0], LAKE[1], 7.2, 40); let sd = 4711; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647;
  for (const s of [-1, 1]) { box([s < 0 ? -13 : 9.2, -.3, 7.2], [s < 0 ? -9.2 : 13, .02, 40], snowMat(), { collide: false, occlude: false }); box([s < 0 ? -13 : 10.4, 0, 7.2], [s < 0 ? -10.4 : 13, 1.1, 40], snowMat(), { occlude: false }).visible = false; for (let z = 8; z < 40; z += 1.7) hummock(s * (10.9 + rnd() * .8), z, 1 + rnd() * 1.3, rnd); }
  box([-13, 0, 6.6], [-3.2, 1.3, 7.3], snowMat()); box([3.2, 0, 6.6], [13, 1.3, 7.3], snowMat()); for (let x = -12; x < 12; x += 2.1) if (Math.abs(x) > 3.4) { hummock(x, 7, 1.1, rnd); hummock(x, 40.4, 1.5 + rnd(), rnd); }
  box([-13, 0, 40], [-1.7, 1.6, 40.6], snowMat()); box([1.7, 0, 40], [13, 1.6, 40.6], snowMat());
  for (let i = 0; i < 6; i++) hummock((rnd() - .5) * 15, 10.5 + i * 4.6 + rnd(), .45, rnd);
  const lake = enemy = new Listener(LAKE);
  MICS.forEach((m, i) => { const x = clamp(m.x, -9, 9), g = box([x - .04, 0, m.z - .04], [x + .04, 1.7, m.z + .04], M.rust, { tile: .4 }); g.castShadow = true; decal(textTexture('ABC'[i], { w: 64, h: 64, fg: '#f0e4c0', bg: '#3a1712', font: '56px VT323, monospace' }), .3, .3, [x, 1.72, m.z - .05], Math.PI); box([x - .12, 0, m.z - .12], [x + .12, .03, m.z + .12], M.dark, { collide: false }); });
  // two bells, to send it elsewhere
  for (const [x, z] of [[-8.6, 29.5], [8.6, 32.6]]) { for (const k of [-.35, .35]) box([x + k - .03, 0, z - .03], [x + k + .03, 1.6, z + .03], wood, { tile: .4 }); box([x - .4, 1.6, z - .04], [x + .4, 1.67, z + .04], wood, { tile: .4 }); const b = new THREE.Mesh(new THREE.CylinderGeometry(.06, .16, .26, 20), plainMat('d3-brass', { color: 0x9a7a3a, roughness: .3, metalness: .8 })); b.position.set(x, 1.42, z); b.castShadow = true; b.userData.dynamic = true; W.group.add(b); let sw = 0; W.updaters.push((dt) => { sw = Math.max(0, sw - dt * .3); b.rotation.x = Math.sin(simTime * 7) * sw * .5; });
    addInteract(hitPlane(.8, .7, [x, 1.4, z - .06], Math.PI), { prompt: 'Çanı çal', enabled: () => sw < .2, interact() { sw = 1; for (const [f, g] of [[410, .1], [986, .05], [1640, .03]]) sfx.tone(f, 2.6, g, { x, y: 1.4, z }); lake.hear(x, z, 80, 12); } }); }
  { const x = -7.8, z = 12; torchLight([x, .85, z], 0xff8a3a, 2.2, 9); const drum = new THREE.Mesh(new THREE.CylinderGeometry(.29, .29, .8, 20, 1, true), M.rust); drum.position.set(x, .4, z); drum.castShadow = true; W.group.add(drum); W.colliders.push({ min: [x - .3, 0, z - .3], max: [x + .3, .8, z + .3] }); body.heaters.push({ x, z, r: 2, on: true }); }
  // nine flags over nine holes, each with a winch; one rope is heavy
  const red = plainMat('d3-flag', { color: 0x9a1f18, roughness: .9, side: THREE.DoubleSide }); let turns = 0, empty = new Set(), got = has('capsule');
  FLAGS.forEach(([x, z], i) => {
    box([x - .02, 0, z - .02], [x + .02, 2.1, z + .02], M.metal, { tile: .3 }); const cloth = new THREE.Mesh(new THREE.PlaneGeometry(.62, .36, 8, 1), red); cloth.position.set(x - .33, 1.88, z); cloth.userData.dynamic = true; cloth.castShadow = true; W.group.add(cloth); const base = cloth.geometry.attributes.position.array.slice(), ph = i * 1.3; W.updaters.push(() => { const p = cloth.geometry.attributes.position; for (let k = 0; k < p.count; k++) p.array[k * 3 + 2] = Math.sin(simTime * 6 + base[k * 3] * 9 + ph) * .05 * (.31 - base[k * 3]); p.needsUpdate = true; });
    decal(textTexture(String(i + 1), { w: 64, h: 64, fg: '#efe6cc', bg: '#17120c', font: '58px VT323, monospace' }), .24, .24, [x, 1.45, z - .03], Math.PI);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(.3, 26), new THREE.MeshStandardMaterial({ color: 0x010507, roughness: .05 })); hole.rotation.x = -Math.PI / 2; hole.position.set(x, .006, z - .55); hole.renderOrder = 5; W.group.add(hole); box([x + .28, 0, z - .7], [x + .38, .55, z - .4], M.rust, { tile: .3 }); box([x - .38, 0, z - .7], [x - .28, .55, z - .4], M.rust, { tile: .3 }); const drum = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, .58, 14), wood); drum.rotation.z = Math.PI / 2; drum.position.set(x, .5, z - .55); drum.userData.dynamic = true; W.group.add(drum);
    let spin = 0; W.updaters.push((dt) => { if (spin > 0) { spin -= dt; drum.rotation.x += dt * 5; } });
    addInteract(hitPlane(.7, .5, [x, .55, z - .72], Math.PI), { get prompt() { return i === RIGHT && turns ? `${t('Halatı çek')} · ${turns}/5` : t('Halatı çek'); }, enabled: () => !got && spin <= 0 && !empty.has(i), interact() {
      spin = 1.3; sfx.rattle({ x, y: .5, z }); sfx.creak({ x, y: .5, z }); lake.hear(x, z, 26, 6);
      if (i !== RIGHT) { empty.add(i); toast('Halat boş geldi. Ses buzun altına yayıldı.'); return; }
      if (++turns === 1) say([['Ekin', 'Bu ağır. Her çevirişte ses çıkarıyor.', 2600]]);
      if (turns === 5) { got = true; addEvidence('capsule'); sfx.capture(); save(); hatch.unlock(); state.checkpoint = [0, 9, Math.PI]; objective('Kapsülde bir anahtar var. Gölün kuzeyindeki istasyona git.'); }
    } });
  });
  heard.push(() => (!got && player.x < 20 && has('lakeLog') ? { x: FLAGS[RIGHT][0], z: FLAGS[RIGHT][1], kind: 'clue' } : null));
  // 03 the hoist house on the north shore; x -1.6..1.6, z 40.6..45
  hiddenTape('tape1', [-1.57, 1.3, 42.6], Math.PI / 2);
  room(-1.6, 1.6, 40.6, 45, 2.5, M.soviet, { floor: M.metal, s: [{ c: 0, w: 1, h: 2.1 }] }); const lock = new Door(-.5, 40.5, 1, 2.1, { mat: M.metal, name: 'İstasyon' }); let open = got; const hatch = { unlock() { open = true; lock.locked = false; } }; lock.locked = !open; lock.lockMsg = 'Kilitli. Anahtar gölün altında.';
  bulb([0, 2.25, 42.6], 0xbfe0ff, .9, 6); box([-.9, 0, 43], [.9, .07, 44.8], M.metal, { collide: false }); box([.7, 1.1, 43.6], [.78, 1.4, 44], M.rust, { collide: false, tile: .3 });
  const X = 40, under = (down) => { state.transit = true; player.enabled = false; $('fade').style.opacity = '1'; sfx.rumble(null, 3); later(2600, () => { [player.x, player.z, player.yaw] = down ? [X, 1.2, Math.PI] : [0, 42, 0]; player.pitch = 0; state.checkpoint = [player.x, player.z, player.yaw]; $('fade').style.opacity = '0'; player.enabled = true; state.transit = false; objective(down ? 'Suyun kırk metre altındasın. Kayıt odası kuzeyde.' : 'Trene dön.'); }); };
  addInteract(hitPlane(.45, .4, [.69, 1.25, 43.8], -Math.PI / 2), { prompt: 'Aşağı in', enabled: () => !state.transit && player.z > 42.6 && !has('word1'), interact() { under(true); } });

  // 04 the station under the lake; x 38.5..41.5, z 0..34
  const steel = plainMat('d3-hull', { color: 0x2c4a4a, roughness: .55, metalness: .5 }), hull = (z0, z1, wins) => { box([X - 1.7, -.1, z0], [X + 1.7, 0, z1], M.metal); box([X - 1.7, 2.4, z0], [X + 1.7, 2.5, z1], steel); windowWall(X + 1.5, z0, z1, 2.4, steel, wins.map((c) => ({ c, w: 1.3, y0: .8, y1: 1.9 }))); windowWall(X - 1.58, z0, z1, 2.4, steel, wins.map((c) => ({ c: c + 1.6, w: 1.3, y0: .8, y1: 1.9 }))); };
  box([X - 1.7, 0, -.1], [X + 1.7, 2.4, 0], steel); hull(0, 26, [3, 8, 13, 18, 22.5]); wall('x', X - 1.7, X + 1.7, 26, 2.4, steel, [{ c: X, w: 1, h: 2.05 }]);
  for (let z = 2; z < 26; z += 4) { for (const s of [-1, 1]) box([X + s * 1.46 - .06, 0, z - .06], [X + s * 1.46 + .06, 2.4, z + .06], M.rust, { tile: .4 }); box([X - 1.5, 2.28, z - .06], [X + 1.5, 2.4, z + .06], M.rust, { tile: .4, collide: false }); }
  for (const [z, k] of [[1.6, .8], [9.8, .35], [17, .5], [24.6, .5]]) bulb([X, 2.2, z], 0x9fe0dc, k, 6, { shade: false }); prop('valve', [X + 1.4, 1.2, 5.4], -Math.PI / 2); note(paper([X - 1.05, .025, 11.3], .7), 'crewLast');
  const deepTex = picture(512, 256, (g) => { const q = g.createLinearGradient(0, 0, 0, 256); q.addColorStop(0, '#1b5a60'); q.addColorStop(.45, '#0a3036'); q.addColorStop(1, '#010708'); g.fillStyle = q; g.fillRect(0, 0, 512, 256); for (let i = 0; i < 26; i++) { const x = Math.random() * 512, w = 6 + Math.random() * 26; g.fillStyle = `rgba(120,215,205,${.02 + Math.random() * .05})`; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + w, 0); g.lineTo(x + w * 2.4 + 30, 256); g.lineTo(x + 20, 256); g.fill(); } g.fillStyle = 'rgba(200,240,236,.35)'; for (let i = 0; i < 170; i++) g.fillRect(Math.random() * 512, Math.random() * 256, 1.2, 1.2); });
  const water = (s) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(44, 14), new THREE.MeshBasicMaterial({ fog: false, map: deepTex })); m.position.set(X + s * 9, 1, 14); m.rotation.y = -s * Math.PI / 2; W.group.add(m); }; water(1); water(-1);
  const pane = plainMat('d3-pane', { color: 0x6fb8bc, roughness: .08, transparent: true, opacity: .16, depthWrite: false }); for (const [s, off] of [[1, 0], [-1, 1.6]]) for (const c of [3, 8, 13, 18, 22.5]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.1), pane); p.position.set(X + s * 1.52, 1.35, c + off); p.rotation.y = -s * Math.PI / 2; W.group.add(p); }
  const glow = new THREE.PointLight(0x2fa7a0, 5, 9, 2); glow.position.set(X + 4, 1.4, 14); W.group.add(glow);
  // it passes the windows beside you, always a little behind; at the third it stops and lays its hands on the glass
  const swim = makeFigure({ coat: plainMat('d3-drown', { color: 0x0a1414, roughness: .6 }), skin: plainMat('d3-pale', { color: 0x8fb0ac, roughness: .5 }), hair: plainMat('d3-drown', {}), legs: plainMat('d3-drown', {}), h: 1.9 }); swim.visible = false; W.group.add(swim); let sz = 0, met = false;
  W.updaters.push((dt) => { const on = player.x > 30 && player.z > 4 && player.z < 26 && !has('word1'); swim.visible = on; if (!on) return; const stop = player.z > 11 && player.z < 16, target = stop ? 13 : player.z - 2.2; sz += clamp(target - sz, -2.4 * dt, 2.4 * dt); const d = stop && Math.abs(sz - 13) < .2; swim.position.set(X + (d ? 2.02 : 3), -.18 + Math.sin(simTime) * .07, sz); swim.rotation.set(0, d ? Math.PI / 2 : Math.PI, 0); if (d && !met) { met = true; thump(ac ? ac.currentTime : 0, 60, .5, .5, { x: X + 1.6, y: 1.4, z: 13 }, .4); tremor = .6; raiseEcho(); say([['Ekin', 'Camın öbür yanında. Beni görmüyor, nefesimi dinliyor.', 3200]]); } });
  for (const [x, z, r] of [[-.6, 6.6, .7], [.4, 15.4, 1], [-.3, 20.6, .6]]) { const p = new THREE.Mesh(new THREE.CircleGeometry(r, 26), plainMat('d3-puddle', { color: 0x07181a, roughness: .04, transparent: true, opacity: .8 })); p.material.userData.fxReflective = true; p.rotation.x = -Math.PI / 2; p.position.set(X + x, .006, z); W.group.add(p); }

  // 05 the recording room: twelve seconds without a sound
  room(X - 3.4, X + 3.4, 26.2, 34, 3, steel, { floor: M.wood, ceil: M.metal, s: [{ c: X, w: 1, h: 2.05 }] }); bulb([X, 2.7, 31], 0xffc070, .9, 8); box([X - 1.1, .74, 31.6], [X + 1.1, .8, 32.5], wood); for (const x of [-1.05, 1]) box([X + x, 0, 31.65], [X + x + .05, .74, 32.45], wood, { tile: .5 }); prop('recorder', [X, .8, 32.05], Math.PI);
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { const g = lookFigure('crew'); g.position.set(X + s * 2.7, 0, 28 + i * 1.7); g.rotation.y = s * Math.PI / 2; W.group.add(g); W.colliders.push({ min: [X + s * 2.7 - .25, 0, 27.75 + i * 1.7], max: [X + s * 2.7 + .25, 1.8, 28.25 + i * 1.7] }); }
  const dial = document.createElement('canvas'); dial.width = 256; dial.height = 128; const dtex = new THREE.CanvasTexture(dial); dtex.colorSpace = THREE.SRGBColorSpace; decal(dtex, .8, .4, [X, 1.5, 33.97], Math.PI); let rec = -1, vu = 0, looked = [0, 0];
  const meter = () => { const g = dial.getContext('2d'); g.fillStyle = rec >= 0 ? '#f0dba0' : '#6a5f42'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#a01c12'; g.lineWidth = 9; g.beginPath(); g.arc(128, 140, 104, -.95, -.35); g.stroke(); g.strokeStyle = '#1a140a'; g.lineWidth = 5; g.beginPath(); g.moveTo(128, 134); const a = -2.6 + vu * 2.1; g.lineTo(128 + Math.cos(a) * 104, 134 + Math.sin(a) * 104); g.stroke(); g.fillStyle = '#1a140a'; g.font = '40px VT323, monospace'; g.textAlign = 'center'; g.fillText(rec >= 0 ? String(Math.ceil(12 - rec)) : 'REC', 128, 116); dtex.needsUpdate = true; }; meter();
  const ruin = () => { rec = -1; vu = 1; meter(); sfx.slam({ x: X, y: 1, z: 27 }); sfx.static(.8, .12); raiseEcho(); toast('Göl sesini duydu. Kayıt bozuldu; baştan al.'); };
  addInteract(hitPlane(1, .6, [X, 1, 31.55], Math.PI), { prompt: 'Kaydı başlat ve sus', enabled: () => rec < 0 && !has('word1'), interact() { rec = 0; sfx.click(); looked = [player.yaw, player.pitch]; toast('On iki saniye: kıpırdama, bakışını çevirme.');
    later(3000, () => { if (rec >= 0) sfx.steps({ x: X, y: 0, z: 22 }, 4); }); later(6200, () => { if (rec >= 0) { say([['İkinci Ses', 'Ekin. Arkanda duruyorum.', 2400]]); sfx.whisper({ x: X, y: 1.6, z: player.z - .5 }, 2, .35); } }); later(9600, () => { if (rec >= 0) { stove2.set(false); sfx.slam({ x: X, y: 1, z: 26.5 }); } }); } });
  const stove2 = W.lights[W.lights.length - 1];
  W.updaters.push((dt) => { if (rec < 0) { if (vu > 0 && !has('word1')) { vu = Math.max(0, vu - dt); meter(); } return; } const turn = Math.abs(player.yaw - looked[0]) + Math.abs(player.pitch - looked[1]); looked = [player.yaw, player.pitch]; vu = clamp(vu + (player.noise > 0 ? 3 : 0) * dt + turn * .9 - dt * .5, 0, 1); rec += dt; meter(); if (vu > .8) { ruin(); stove2.set(true); return; } if (rec >= 12) { rec = -1; vu = 0; meter(); stove2.set(true); for (const f of W.lights) f.set(true); addEvidence('word1'); sfx.capture(); save(); say([['İkinci Ses', 'Bizi…', 2200], ['Ekin', 'Altı kişi. Ağızları hiç açılmadı.', 2600]]).then(() => objective('Kabloyu kes ya da mikrofonu açık bırak. Sonra asansöre dön.')); } });
  // the decision: whether the lake goes on listening
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(.035, .035, 2.95, 10), M.dark); cable.position.set(X - 2.4, 1.5, 33.8); W.group.add(cable); box([X + 2.2, 1.1, 33.86], [X + 2.6, 1.5, 33.98], M.rust, { tile: .3, collide: false }); decal(textTexture('KABLO', { w: 256, h: 64, fg: '#e8dcc0', bg: '#2a0f0a', font: '50px VT323, monospace' }), .44, .11, [X - 2.4, 1.95, 33.97], Math.PI); decal(textTexture('MİKROFON', { w: 256, h: 64, fg: '#e8dcc0', bg: '#0f2a22', font: '50px VT323, monospace' }), .44, .11, [X + 2.4, 1.7, 33.97], Math.PI);
  const after = () => { objective('Asansöre dön.'); }; addInteract(hitPlane(.5, 1.2, [X - 2.4, 1.3, 33.7], Math.PI), confirmChoice('baykal', 'Kabloyu kes', () => { if (choose('baykal', 'cut')) { cable.visible = false; lake.frozen = true; sfx.slam({ x: X - 2.4, y: 1, z: 33 }); after(); } }, { enabled: () => has('word1'), tag: 'cut' })); addInteract(hitPlane(.6, .8, [X + 2.4, 1.35, 33.7], Math.PI), confirmChoice('baykal', 'Mikrofonu açık bırak', () => { if (choose('baykal', 'open')) { sfx.tone(417, 2, .06); after(); } }, { enabled: () => has('word1'), tag: 'open' }));
  box([X + .9, 1.1, .02], [X + 1.2, 1.4, .1], M.rust, { collide: false, tile: .3 }); addInteract(hitPlane(.6, .6, [X + 1.05, 1.25, .13], 0), { prompt: 'Trene dön', enabled: () => !!state.choices.baykal && !state.transit, interact() { goChapter(0); } });

  climate(170, 'Rüzgâr seni yere yatırdı. Dinleme evinde uyandın.'); W.updaters.push(() => { body.rate = player.x > 20 ? 1 / 600 : 1 / 170; }); every(19, () => { if (player.x < 20) icePing({ x: (Math.random() - .5) * 40, y: 0, z: 20 + Math.random() * 40 }, .13, .4 + Math.random() * .6); else sfx.creak({ x: X, y: 2.4, z: Math.random() * 26 }); }); every(7, () => { if (player.x > 20) sfx.drip({ x: X + Math.random() - .5, y: .2, z: player.z + 3 }); });
  zone([-8, 0, 9.5], [8, 3, 12], () => say([['Ekin', 'Buz o kadar temiz ki altımdaki karanlığı görüyorum. Biri orada yüzüyor.', 3800]]));
  if (ac) { ambienceWind(190, .04); ambienceHum({ x: X, y: 1, z: 31 }, [48, 96], .03); }
  return { spawn: got ? [0, 9, Math.PI] : [1, 4.6, 0], fog: [0x0a1626, .016], ambient: [0x7ea6d0, .05], objective: got ? 'Kapsülde bir anahtar var. Gölün kuzeyindeki istasyona git.' : 'Baykal-9 dinleme evi. Masadaki deftere bak.' };
}
