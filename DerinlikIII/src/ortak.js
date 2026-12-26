/* ================================================================ DERİNLİK III — what the four further stops and the last one share */
const HERO_TAPES = ['tape1', 'tape2', 'tape3', 'tape4', 'tape5'];
Object.assign(EVIDENCE, {
  tape1: { cat: 'Kayıtlar', title: 'Gizli kaset 1/5', text: 'Kendi sesin, ama daha yaşlı: “Biletçiye bakma dedim, baktın. Yüzünü görebildin mi? Ben de ilk turda görmemiştim.”' },
  tape2: { cat: 'Kayıtlar', title: 'Gizli kaset 2/5', text: 'Kendi sesin: “Beş yer seni çağırmadı. Sen onları aradın, bu trenin son gecesinden. Telefon yalnızca geriye çalıyor.”' },
  tape3: { cat: 'Kayıtlar', title: 'Gizli kaset 3/5', text: 'Kendi sesin: “Sakarya\'daki ilk ses bendim. Arkanda durduğumu söyledim, çünkü duruyordum. Seni uyarmak istemiştim. Uyarı, davet oldu.”' },
  tape4: { cat: 'Kayıtlar', title: 'Gizli kaset 4/5', text: 'Kendi sesin: “Hangi cevabı verirsen ver, mikrofon onu geçmişe taşır ve kapı yeniden açılır. Dört cevabı da denedim. Dördü de aynı trene bindi.”' },
  tape5: { cat: 'Kayıtlar', title: 'Gizli kaset 5/5', text: 'Kendi sesin, fısıltıyla: “Beşinci yol bir cevap değil. Göl sana nasıl yapıldığını öğretti: on iki saniye sus. Mikrofonun hiçbir şey duymadığı bir gece, hiçbir telefon çalmaz.”' },
});
/** A cassette only the camcorder shows; hold it in frame and it is yours. One in every place, all five open the last answer. */
function hiddenTape(id, pos, rotY) {
  if (state.evidence.has(id)) return; const n = [Math.sin(rotY) * .03, Math.cos(rotY) * .03];
  onlyThroughCamera(decal(picture(256, 160, (g) => { g.fillStyle = '#17120e'; g.fillRect(6, 6, 244, 148); g.fillStyle = '#d8c9a0'; g.fillRect(22, 18, 212, 62); g.fillStyle = '#17120e'; g.font = '40px VT323, monospace'; g.textAlign = 'center'; g.fillText('E. YALIN', 128, 60); for (const x of [82, 174]) { g.strokeStyle = '#e8dcc0'; g.lineWidth = 9; g.beginPath(); g.arc(x, 112, 18, 0, 7); g.stroke(); } }), .42, .26, pos, rotY));
  camTarget(hitPlane(.62, .46, [pos[0] + n[0], pos[1], pos[2] + n[1]], rotY), 1.5, () => { addEvidence(id); save(); const k = HERO_TAPES.filter((x) => state.evidence.has(x)).length; toast(tf('Gizli kaset {0}/5. Arşivden oku (Tab).', k)); sfx.whisper(null, 2, .3); });
}
/** The word of a place: kept as evidence, said by the place, then the decision opens. */
function wordFound(id, lines, next) { if (state.evidence.has(id)) return; addEvidence(id); sfx.capture(); save(); raiseEcho(); say(lines).then(() => objective(next)); }
/** The way back: a brass lamp and a plate beside it. */
function trainStop(pos, rotY, key) {
  const n = [Math.sin(rotY), Math.cos(rotY)], lampMat = new THREE.MeshStandardMaterial({ color: 0x1a0d06, emissive: 0xffa030, emissiveIntensity: .2 }), l = new THREE.Mesh(new THREE.SphereGeometry(.06, 16, 12), lampMat); l.position.set(pos[0] + n[0] * .05, pos[1] + .42, pos[2] + n[1] * .05); l.userData.dynamic = true; W.group.add(l);
  decal(textTexture('TREN', { w: 256, h: 96, fg: '#f0dfb0', bg: '#0e0b08', font: '70px VT323, monospace' }), .5, .19, [pos[0] + n[0] * .012, pos[1] + .2, pos[2] + n[1] * .012], rotY);
  W.updaters.push(() => { lampMat.emissiveIntensity = state.choices[key] ? 1.6 + Math.sin(simTime * 4) : .15; });
  addInteract(hitPlane(.7, .8, [pos[0] + n[0] * .06, pos[1] + .15, pos[2] + n[1] * .06], rotY), { prompt: 'Trene dön', enabled: () => !!state.choices[key] && !state.transit, interact() { goChapter(0); } });
}
/** Two switches, one decision; both are open once the word is found. */
function twoWays(key, word, a, b, done) {
  for (const o of [a, b]) {
    const n = [Math.sin(o.rotY) * .02, Math.cos(o.rotY) * .02]; box([o.pos[0] - .16, o.pos[1] - .16, o.pos[2] - .16], [o.pos[0] + .16, o.pos[1] + .16, o.pos[2] + .16], M.rust, { tile: .3, collide: false });
    decal(textTexture(o.sign, { w: 384, h: 96, fg: '#e8dcc0', bg: o.bg || '#1b120c', font: '54px VT323, monospace' }), .8, .2, [o.pos[0] + n[0] * 9, o.pos[1] + .32, o.pos[2] + n[1] * 9], o.rotY);
    addInteract(hitPlane(.8, .9, [o.pos[0] + n[0] * 10, o.pos[1], o.pos[2] + n[1] * 10], o.rotY), confirmChoice(key, o.label, () => { if (choose(key, o.value)) { sfx.slam({ x: o.pos[0], y: 1, z: o.pos[2] }); objective('Trene dön.'); if (done) done(o.value); } }, { enabled: () => state.evidence.has(word), tag: `${key}:${o.value}` }));
  }
}
/** A dome of sky with its own colours: top, middle, horizon, land; stars 0..1; moon [x, y] in the picture or null. */
function skyDome(cx, cz, { top, mid, hor, land, stars = .6, moon = null, ridge = 30, haze = null }) {
  const tex = picture(2048, 1024, (g) => {
    const q = g.createLinearGradient(0, 0, 0, 1024); q.addColorStop(0, top); q.addColorStop(.34, mid); q.addColorStop(.505, hor); q.addColorStop(.52, land); q.addColorStop(1, land); g.fillStyle = q; g.fillRect(0, 0, 2048, 1024);
    for (let i = 0; i < 2200 * stars; i++) { const y = Math.random() ** 1.4 * 470, r = Math.random() ** 5 * 1.7 + .35; g.fillStyle = `rgba(${215 + Math.random() * 40 | 0},${215 + Math.random() * 40 | 0},255,${(.2 + Math.random() * .8) * (1 - y / 520)})`; g.fillRect(Math.random() * 2048, y, r, r); }
    if (moon) { const [x, y] = moon, m = g.createRadialGradient(x, y, 0, x, y, 170); m.addColorStop(0, 'rgba(255,240,214,.5)'); m.addColorStop(.12, 'rgba(240,215,180,.2)'); m.addColorStop(1, 'rgba(200,170,140,0)'); g.fillStyle = m; g.fillRect(x - 170, y - 170, 340, 340); g.fillStyle = '#f6eedc'; g.beginPath(); g.arc(x, y, 14, 0, 7); g.fill(); }
    if (haze) { const h = g.createLinearGradient(0, 400, 0, 540); h.addColorStop(0, 'rgba(0,0,0,0)'); h.addColorStop(1, haze); g.fillStyle = h; g.fillRect(0, 400, 2048, 140); }
    g.fillStyle = land; g.beginPath(); g.moveTo(0, 540); for (let x = 0; x <= 2048; x += 8) { const a = x / 2048 * Math.PI * 2; g.lineTo(x, 516 - ridge * (.5 + .3 * Math.sin(a * 4 + 1) + .22 * Math.sin(a * 11 + 2) + .06 * Math.sin(a * 41))); } g.lineTo(2048, 540); g.fill();
  });
  const d = new THREE.Mesh(new THREE.SphereGeometry(92, 40, 24), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false })); d.position.set(cx, 0, cz); d.renderOrder = -5; W.group.add(d); return d;
}
function moonlight(color, power, from, at, half = 24) {
  const m = new THREE.DirectionalLight(color, power); m.position.set(...from); m.target.position.set(...at); if (FX.quality !== 'low') { m.castShadow = true; m.shadow.mapSize.set(2048, 2048); Object.assign(m.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 90 }); m.shadow.bias = -.0012; m.shadow.normalBias = .04; } W.group.add(m, m.target); return m;
}
/** Streaks in the air round the player: rain falls, sand flies. vel in m/s; amount() 0..1 */
function streaks({ n = 700, color, vel, len, opacity, amount = () => 1, half = 9, top = 5 }) {
  if (FX.quality === 'low') n = n / 3 | 0; const p = new Float32Array(n * 6), s = Array.from({ length: n }, () => [(Math.random() - .5) * 2 * half, Math.random() * top, (Math.random() - .5) * 2 * half, .7 + Math.random() * .6]), geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const m = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false })); m.frustumCulled = false; m.userData.dynamic = true; W.group.add(m); const wrap = (v, h) => ((v + h) % (2 * h) + 2 * h) % (2 * h) - h, L = Math.hypot(...vel) || 1; let px = player.x, pz = player.z;
  W.updaters.push((dt) => {
    const k = amount(); m.visible = k > .01; m.material.opacity = opacity * k; if (!m.visible) { px = player.x; pz = player.z; return; } const dx = player.x - px, dz = player.z - pz; px = player.x; pz = player.z; m.position.set(px, 0, pz);
    s.forEach((q, i) => { q[0] = wrap(q[0] + vel[0] * q[3] * dt - dx, half); q[1] = ((q[1] + vel[1] * q[3] * dt) % top + top) % top; q[2] = wrap(q[2] + vel[2] * q[3] * dt - dz, half); p.set([q[0], q[1], q[2], q[0] + vel[0] / L * len, q[1] + vel[1] / L * len, q[2] + vel[2] / L * len], i * 6); }); geo.attributes.position.needsUpdate = true;
  });
  return m;
}
/** Breath left, 1..0: a ring that closes round the view. A place sets rate (per second) and what happens at none. */
const air = { v: 1, rate: 0, msg: '', el: null };
{ const e = document.createElement('div'); e.setAttribute('aria-hidden', 'true'); e.style.cssText = 'position:fixed;inset:0;pointer-events:none;opacity:0;background:radial-gradient(ellipse at 50% 50%,rgba(0,0,0,0) 22%,rgba(4,8,16,.94) 74%)'; $('hud').prepend(e); air.el = e; }
FX.on('reset', () => { air.v = 1; air.rate = 0; air.el.style.opacity = '0'; }); FX.on('respawn', () => { air.v = 1; });
FX.on('frame', (dt) => {
  if (!air.rate || !player.enabled || state.transit || state.ended) return; const was = air.v;
  air.v = clamp(air.v - (air.rate > 0 ? air.rate * (player.sprinting ? 2.4 : player.noise ? 1 : .55) : air.rate) * dt, 0, 1); air.el.style.opacity = String(clamp((1 - air.v) * 1.15, 0, 1) ** 1.6);
  if (was > .35 && air.v <= .35) { sfx.breath?.(1); toast('Havan azalıyor. Koşma; tüpe dön.'); } if (air.v <= 0) { air.v = 1; respawn(air.msg); }
});
function decalSign(text, w, h, pos, rotY, o = {}) { return decal(textTexture(text, { w: Math.round(w * 640), h: Math.round(h * 640), font: `${Math.round(h * 430)}px VT323, "Noto Sans CJK SC", "Noto Sans CJK KR", "Noto Sans CJK JP", "Noto Sans Devanagari", monospace`, ...o }), w, h, pos, rotY); }
