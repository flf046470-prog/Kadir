/* ================================================================ DERİNLİK III — what the second game left, and the night train between the five places */
const LEGACY2 = 'derinlik2.legacy.v1';   // written by DERİNLİK II at its ending: { ending, past, choices: { eighth, companion, … } }
function legacy2() { try { const l = JSON.parse(localStorage.getItem(LEGACY2) || 'null'); return l && AFTER2[l.ending] ? l : null; } catch (_) { return null; } }
const AFTER2 = {
  nobetci: 'Kaynağı mühürledin ve başına bir nöbetçi bıraktın. Mühür tuttu. Ama kapanırken çıkardığı sesi beş yer birden duydu.',
  muhur: 'Beşinci mührü içeriden kapattın. Seni buzdan kimin çıkardığını hatırlamıyorsun. Cebinde bu bilet vardı.',
  kayit01: 'Kaynağın sesini bir kasetle yukarı taşıdın. Kaseti kimseye dinletmedin. Yine de beş yer aynı gece ona cevap verdi.',
  cozulme: 'Kaynağın sesini yukarı taşıdın, yanında çözülen şefle birlikte. O bahar buz çatladı ve beş yer uyandı.',
  adsiz: 'Kaynağa girdin ve adını söylemedin. Sen çıktın; adın içeride kaldı. Bilette yolcu adı boş.',
  dogum: 'Kaynağa girdin. Oradan biri çıktı, evine gitti, kameraya el salladı. Bu trene binenin hangisi olduğunu bilmiyorsun.',
};
const STOPS = [   // the five signals, in the order of the board; built: is the place playable in this version
  { id: 'baykal', name: 'BAYKAL', native: 'БАЙКАЛ', at: '53° K', built: true, chapter: 1 }, { id: 'taklamakan', name: 'TAKLAMAKAN', native: '塔克拉玛干', at: '39° K', built: true, chapter: 2 },
  { id: 'jirisan', name: 'JIRISAN', native: '지리산', at: '35° K', built: true, chapter: 3 }, { id: 'kii', name: 'KII', native: '紀伊', at: '34° K', built: true, chapter: 4 }, { id: 'ladakh', name: 'LADAKH', native: 'लद्दाख़', at: '34° K', built: true, chapter: 5 },
];
const visited = (id) => !!state.choices[id];
Object.assign(CHOICES, { baykal: ['cut', 'open'] });
Object.assign(CHOICE_TEXT, { baykal: { cut: 'Baykal: kabloyu kestin. Göl artık kimseyi duymuyor.', open: 'Baykal: mikrofonu açık bıraktın. Göl dinlemeyi sürdürüyor.' } });
Object.assign(EVIDENCE, {
  ticket: { cat: 'Belgeler', title: 'Zımbalanmamış bilet', get text() { const l = legacy2(); return t('Beş durak, dönüş yok. Arkasında kendi el yazın: “Aynı gece, 03.17\'de, beş yer aynı soruyu sordu: Bizi kim uyandırdı? Biletini zımbalatmadan inemezsin. Biletçi gözle görünmez.”') + (l ? ` ${t(AFTER2[l.ending])}` : ''); } },
  seat_baykal: { cat: 'Belgeler', title: 'Birinci kompartımanın notu', text: '“Göl, kumdan sonra konuştu; sanatoryumdan önce. Bunu bana yaşlı bir yolcu söyledi. Biletinde benim adım vardı.”' },
  seat_taklamakan: { cat: 'Belgeler', title: 'İkinci kompartımanın notu', text: '“Dağ sustuktan bir nefes sonra çanak döndü. Demek ki kum ikinci sıradaydı. Ben bu trene ikinci kez biniyorum.”' },
  seat_jirisan: { cat: 'Belgeler', title: 'Üçüncü kompartımanın notu', text: '“Sanatoryum konuştuğunda telefonlar daha çalmamıştı, göl çoktan susmuştu. Uyuyanlardan birinin yüzü bendim.”' },
  seat_kii: { cat: 'Belgeler', title: 'Dördüncü kompartımanın notu', text: '“Telefonlar en son çaldı. Öteki dördü bitirmişti; biz yalnızca adı söyledik. Biletçi yanımdan geçti ve bana bakmadı. Utanıyordu.”' },
  seat_ladakh: { cat: 'Belgeler', title: 'Beşinci kompartımanın notu', text: '“Saat 03.17 oldu ve ilk dağ konuştu. Bizden önce ses yoktu. Bu notu bulan ben değilsem, lütfen in.”' },
  punched: { cat: 'Belgeler', title: 'Zımbalı bilet', text: 'Zımbanın deliği yuvarlak değil. İçinde halka olan bir halka: beşinci mührün işareti.' },
});

/** A wall along z with window openings: [{ c, w, y0, y1 }]; glass is up to the caller. */
function windowWall(x, z0, z1, h, mat, windows) {
  let cur = z0; const seg = (a, b, y0, y1) => { if (b - a > .001 && y1 - y0 > .001) box([x, y0, a], [x + .08, y1, b], mat, { tile: 1.2 }); };
  for (const w of windows) { const a = w.c - w.w / 2, b = w.c + w.w / 2; seg(cur, a, 0, h); seg(a, b, 0, w.y0); seg(a, b, w.y1, h); cur = b; }
  seg(cur, z1, 0, h);
}
/** The clack of a rail joint: two bogies, two axles each. */
function railJoint(speed) { if (!ac) return; for (const d of [0, .13, .52, .65]) thump(ac.currentTime + d / speed, 95, .09, .085, { x: 0, y: -.6, z: player.z + (d < .4 ? -5 : 5) }, .7); }
function brakes() {
  if (!ac) return; const t0 = ac.currentTime, o = ac.createOscillator(), f = ac.createBiquadFilter(), e = ac.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(2300, t0); o.frequency.exponentialRampToValueAtTime(680, t0 + 5.5); f.type = 'bandpass'; f.Q.value = 9; f.frequency.setValueAtTime(2300, t0); f.frequency.exponentialRampToValueAtTime(700, t0 + 5.5);
  e.gain.setValueAtTime(0, t0); e.gain.linearRampToValueAtTime(.1, t0 + 1.2); e.gain.linearRampToValueAtTime(0, t0 + 5.8); o.connect(f).connect(e).connect(out({ x: 0, y: -.8, z: player.z - 4 })); o.start(t0); o.stop(t0 + 6); sfx.rumble(null, 5);
}

/** What the car is made of, drawn once: walnut veneer with a grain, worn linoleum-cream paint, a woven runner, bottle-green cloth. */
function carTexture(kind) {
  const R = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5; return x - Math.floor(x); };
  const tex = picture(512, 512, (g) => {
    if (kind === 'veneer') {
      g.fillStyle = '#6b3d22'; g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 260; i++) { const x = R(i) * 512, w = 1 + R(i + 400) * 5, a = .05 + R(i + 800) * .16, sway = 6 + R(i + 90) * 16; g.strokeStyle = R(i + 33) > .45 ? `rgba(28,10,3,${a})` : `rgba(196,120,66,${a * .8})`; g.lineWidth = w; for (const o of [-512, 0, 512]) { g.beginPath(); g.moveTo(x + o, 0); g.bezierCurveTo(x + o + sway, 150, x + o - sway, 360, x + o, 512); g.stroke(); } }
      for (let i = 0; i < 5; i++) { const x = 60 + R(i + 7) * 390, y = 60 + R(i + 17) * 390; for (let k = 6; k > 0; k--) { g.strokeStyle = `rgba(30,11,4,${.05 + .03 * (6 - k)})`; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y, k * 3, k * 9, 0, 0, 7); g.stroke(); } }
    } else if (kind === 'cream') {
      g.fillStyle = '#a3977a'; g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 420; i++) { g.fillStyle = R(i) > .5 ? `rgba(70,52,30,${R(i + 9) * .07})` : `rgba(214,204,176,${R(i + 9) * .08})`; g.beginPath(); g.ellipse(R(i + 2) * 512, R(i + 3) * 512, 4 + R(i + 4) * 42, 3 + R(i + 5) * 20, R(i) * 3, 0, 7); g.fill(); }
    } else if (kind === 'runner') {
      g.fillStyle = '#4e141b'; g.fillRect(0, 0, 512, 512); g.fillStyle = '#1d0a0d'; g.fillRect(0, 0, 46, 512); g.fillRect(466, 0, 46, 512); g.fillStyle = '#a5813f'; for (const x of [50, 66, 440, 456]) g.fillRect(x, 0, 5, 512);
      g.strokeStyle = 'rgba(176,132,66,.55)'; g.lineWidth = 5; for (const y of [0, 256, 512]) for (const [r, w] of [[92, 5], [62, 3], [22, 6]]) { g.lineWidth = w; g.beginPath(); g.moveTo(256, y - r); g.lineTo(256 + r * 1.2, y); g.lineTo(256, y + r); g.lineTo(256 - r * 1.2, y); g.closePath(); g.stroke(); }
      for (let i = 0; i < 512; i += 3) { g.fillStyle = `rgba(0,0,0,${.1 + R(i) * .14})`; g.fillRect(0, i, 512, 1); } g.fillStyle = 'rgba(10,6,5,.28)'; for (let i = 0; i < 60; i++) { g.beginPath(); g.ellipse(180 + R(i) * 150, R(i + 5) * 512, 8 + R(i + 6) * 34, 12 + R(i + 8) * 40, 0, 0, 7); g.fill(); }
    } else {
      g.fillStyle = '#24453a'; g.fillRect(0, 0, 512, 512); for (let i = 0; i < 512; i += 4) { g.fillStyle = `rgba(0,0,0,${.06 + R(i) * .1})`; g.fillRect(0, i, 512, 2); g.fillStyle = `rgba(150,190,160,${R(i + 3) * .06})`; g.fillRect(i, 0, 2, 512); }
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = 8; return tex;
}

/* ---------------------------------------------------------------- CHAPTER 1 — AKTARMA: one sleeping car, x -2..1.4, z 0..20.4 */
function buildTren() {
  const been = STOPS.filter((s) => visited(s.id)).length, back = been > 0, all = been === STOPS.length, H = 2.35, panel = plainMat('d3-panel', { map: carTexture('veneer'), color: 0xc8b09a, roughness: .38 }), cream = plainMat('d3-cream', { map: carTexture('cream'), roughness: .62 }), carpet = plainMat('d3-carpet', { color: 0x241210, roughness: .9 }), seat = plainMat('d3-seat', { map: carTexture('cloth'), roughness: .95 }), brass = plainMat('d3-brass', { color: 0x9a7a3a, roughness: .3, metalness: .8 });
  const cab = (i) => 2.4 + i * 2.4;   // where compartment i begins
  // the shell
  box([-2.1, -.1, -.1], [1.5, 0, 20.5], carpet).userData.surface = 'floor'; box([-2.1, H, -.1], [1.5, H + .1, 20.5], cream).userData.surface = 'ceiling';
  box([-2.1, 0, -.1], [1.5, H, 0], panel); box([-2.1, 0, 20.4], [1.5, H, 20.5], panel);
  windowWall(1.4, 0, 20.4, H, panel, [3.6, 6, 8.4, 10.8, 13.2, 16, 18.4].map((c) => ({ c, w: 1.1, y0: .95, y1: 1.85 })));
  windowWall(-2.08, 0, 20.4, H, panel, [0, 1, 2, 3, 4].map((i) => ({ c: cab(i) + 1.2, w: 1.1, y0: .95, y1: 1.85 })).concat([{ c: 17.4, w: 1.8, y0: .95, y1: 1.85 }]));
  const glass = plainMat('d3-glass', { color: 0x1a2630, roughness: .06, metalness: 0, transparent: true, opacity: .22, depthWrite: false }); glass.userData.fxReflective = true;
  for (const x of [1.44, -2.04]) { const g = new THREE.Mesh(new THREE.PlaneGeometry(20.4, .9), glass); g.position.set(x, 1.4, 10.2); g.rotation.y = x > 0 ? -Math.PI / 2 : Math.PI / 2; W.group.add(g); }
  box([1.34, 1.0, .3], [1.38, 1.03, 20.2], brass, { collide: false, tile: .5 });   // the handrail under the windows
  for (const x of [.24, 1.32]) box([x, 0, 0], [x + .05, .09, 20.4], M.dark, { collide: false });
  // the corridor's dress: a woven runner, cream above a brass-edged rail, mouldings, curtains tied at every window, glass shades on brass
  { const m = plainMat('d3-runner', { map: carTexture('runner'), roughness: 1 }), r = new THREE.Mesh(new THREE.PlaneGeometry(.86, 20.3), m); m.map.repeat.set(1, 20.3 / .86); r.rotation.x = -Math.PI / 2; r.position.set(.83, .006, 10.2); r.receiveShadow = true; W.group.add(r); }
  const wins = [3.6, 6, 8.4, 10.8, 13.2, 16, 18.4], doors = [0, 1, 2, 3, 4].map((i) => cab(i) + 1.2), strip = (x0, x1, y0, y1, z0, z1, mat) => box([x0, y0, z0], [x1, y1, z1], mat, { collide: false, cast: false, tile: 1.1 });
  let from = .02; for (const c of [...wins, 21]) { const to = Math.min(20.38, c - .6); if (to - from > .1) { strip(1.375, 1.4, .92, 2.1, from, to, cream); for (const y of [.9, 2.1]) strip(1.36, 1.4, y, y + .022, from, to, brass); } from = c + .6; }   // between the windows
  strip(1.38, 1.4, 1.9, 2.1, .02, 20.38, cream); for (let z = .5; z < 20; z += 1.2) { for (const x of [[1.372, 1.4]]) { strip(...x, .2, .23, z, z + .94, brass); strip(...x, .76, .79, z, z + .94, brass); strip(...x, .2, .79, z, z + .025, brass); strip(...x, .2, .79, z + .915, z + .94, brass); } }
  let at = 2.42; for (const c of [...doors, 15.1]) { const to = Math.min(14.38, c - .47); if (to - at > .1) { strip(.2, .222, 1.0, 2.0, at, to, cream); for (const y of [.98, 2.0]) strip(.2, .234, y, y + .022, at, to, brass); } at = c + .47; }
  for (const c of doors) for (const z of [c - .47, c + .43]) strip(.18, .235, 0, 2.06, z, z + .04, panel); for (const c of doors) strip(.18, .235, 2.02, 2.06, c - .47, c + .47, panel);
  const drape = new THREE.PlaneGeometry(.24, 1.02, 14, 6), dp = drape.attributes.position; for (let i = 0; i < dp.count; i++) { const u = dp.getX(i), v = dp.getY(i); dp.setZ(i, Math.sin(u * 88) * .018); if (v < .1) dp.setX(i, u * (1 - .3 * Math.exp(-((v + .22) ** 2) / .02))); } drape.computeVertexNormals();
  const cloth = plainMat('d3-drape', { map: carTexture('cloth'), color: 0xb8c8b8, roughness: .95, side: THREE.DoubleSide }), drapes = new THREE.InstancedMesh(drape, cloth, wins.length * 2), dm = new THREE.Matrix4(), turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -Math.PI / 2, 0)); wins.forEach((c, i) => [-1, 1].forEach((k, j) => drapes.setMatrixAt(i * 2 + j, dm.compose(new THREE.Vector3(1.345, 1.42, c + k * .47), turn, new THREE.Vector3(1, 1, 1))))); W.group.add(drapes);
  for (const c of wins) strip(1.33, 1.35, 1.93, 1.95, c - .64, c + .64, brass);
  const shade = new THREE.InstancedMesh(new THREE.SphereGeometry(.095, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3a2410, emissive: 0xffa850, emissiveIntensity: .75, roughness: .3, transparent: true, opacity: .85, side: THREE.DoubleSide }), 5), rose = new THREE.InstancedMesh(new THREE.CylinderGeometry(.11, .11, .03, 20), brass, 5); [1.2, 6, 11.4, 16, 19].forEach((z, i) => { shade.setMatrixAt(i, dm.makeTranslation(.82, 2.3, z)); rose.setMatrixAt(i, dm.makeTranslation(.82, 2.33, z)); }); W.group.add(shade, rose);
  // the compartments, x -2..0.12; one door each
  wall('z', 0, 2.4, .1, H, panel); wall('z', cab(0), cab(5), .1, H, panel, [0, 1, 2, 3, 4].map((i) => ({ c: cab(i) + 1.2, w: .86, h: 2.02 })));
  for (let i = 0; i < 5; i++) {
    const z = cab(i), s = STOPS[i], open = i === 2 || i === 0 || visited(s.id);
    if (i) box([-2, 0, z - .05], [.1, H, z + .05], panel); else box([-2, 0, z - .05], [.1, H, z + .05], panel);
    for (const [a, b] of [[z + .05, z + .62], [z + 1.78, z + 2.35]]) { box([-1.95, .3, a], [-.15, .46, b], seat, { tile: .6 }); box([-1.95, 0, a], [-.15, .3, b], panel, { tile: .8 }); box([-1.95, .46, a === z + .05 ? a : b - .1], [-.15, 1.1, a === z + .05 ? a + .1 : b], seat, { tile: .6 }); box([-1.95, 1.62, a], [-.15, 1.66, b], brass, { collide: false, tile: .4 }); }
    box([-1.98, .7, z + .85], [-1.35, .74, z + 1.55], panel); prop('radio', [-1.72, .74, z + 1.2], Math.PI / 2);
    decal(textTexture([s.native, s.name], { w: 384, h: 128, fg: '#d9c48c', bg: '#1a120b', font: '50px VT323, "Noto Sans CJK SC", "Noto Sans Devanagari", sans-serif' }), .54, .18, [.315, 2.16, z + 1.2], Math.PI / 2);
    if (!open) { const d = box([.13, 0, z + .77], [.2, 2.02, z + 1.63], panel); d.userData.dynamic = true; box([.2, .98, z + 1.52], [.24, 1.06, z + 1.58], brass, { collide: false }); }
    if (i < 3) bulb([-.95, 2.2, z + 1.2], i === 0 && back ? 0x9ad4ff : 0xffb467, i === 1 ? .25 : .55, 3.6, { shade: false });
  }
  box([-2, 0, cab(5) - .05], [.1, H, cab(5) + .05], panel);
  for (const z of [1.2, 6, 11.4, 16, 19]) bulb([.82, 2.24, z], 0xffb467, z > 15 ? .95 : .75, 5.6, { shade: false });

  // the place you wake in (compartment 3), the ticket, and the other passenger's ice when you come back
  // whoever sat there before you: a compartment opens for every place you have been to
  STOPS.forEach((s, i) => { if (!visited(s.id)) return; note(paper([-1.62, .745, cab(i) + 1.42], .4), `seat_${s.id}`, () => {}); const coat = lookFigure(['crew', 'hartmann', 'unborn', 'deniz', 'camille'][i]); if (been % 2 === i % 2) { coat.position.set(-1.5, 0, cab(i) + 1.95); coat.rotation.y = -Math.PI / 2; onlyThroughCamera(coat); W.group.add(coat); } });
  if (!back) note(paper([-1.62, .745, cab(2) + 1.42], .4), 'ticket', () => { if (!state.evidence.has('punched')) objective('Biletin zımbalanmamış. Biletçi gözle görünmez.'); });
  if (back) { const drip = snowMat(); for (const [x, z, s] of [[-1, 3.2, .5], [-.4, 3.9, .3], [.5, 3.6, .22], [.7, 4.6, .16]]) { const m = new THREE.Mesh(new THREE.CircleGeometry(s, 18), drip); m.rotation.x = -Math.PI / 2; m.position.set(x, .006, z); W.group.add(m); } }

  // the outside: a dark plain that runs past, and the lamps of a line that never seems to end
  const run = { v: 1, far: [] }, N = 46, tree = new THREE.InstancedMesh(new THREE.ConeGeometry(.9, 5.5, 6), new THREE.MeshBasicMaterial({ color: 0x04070b }), N), tm = new THREE.Matrix4(), tp = Array.from({ length: N }, (_, i) => [(i % 2 ? 1 : -1) * (6 + Math.random() * 9), Math.random() * 60 - 20, .6 + Math.random() * .8]); tree.frustumCulled = false; W.group.add(tree);
  const plain = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.MeshBasicMaterial({ color: 0x0d141c })); plain.rotation.x = -Math.PI / 2; plain.position.set(0, -1.5, 10); W.group.add(plain);
  const post = new THREE.Group(), head = new THREE.Mesh(new THREE.SphereGeometry(.12, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffd9a0 })), pole = new THREE.Mesh(new THREE.CylinderGeometry(.04, .05, 5, 6), M.dark), beam = new THREE.SpotLight(0xffc98a, 26, 14, 1.1, .5, 1.4); pole.position.y = -2; post.add(head, pole, beam, beam.target); beam.target.position.set(-3.5, -1.6, 0); if (FX.quality !== 'low') { beam.castShadow = true; beam.shadow.mapSize.set(512, 512); beam.shadow.bias = -.002; } post.position.set(4.2, 2.9, 0); W.group.add(post);
  let lampZ = -14, joint = 0, sway = 0;
  W.updaters.push((dt) => {
    const v = 15 * run.v; for (let i = 0; i < N; i++) { tp[i][1] -= v * dt; if (tp[i][1] < -22) tp[i][1] += 60; tree.setMatrixAt(i, tm.makeScale(tp[i][2], tp[i][2], tp[i][2]).setPosition(tp[i][0], 1.2 * tp[i][2] - .6, tp[i][1])); } tree.instanceMatrix.needsUpdate = true;
    lampZ -= v * dt; if (lampZ < -14) lampZ += 52; post.position.z = lampZ; beam.intensity = Math.abs(lampZ - player.z) < 13 ? 26 : 0;
    if (run.v > .1 && (joint -= dt * run.v) <= 0) { joint = 1.55; railJoint(Math.max(.5, run.v)); tremor = Math.max(tremor, .16 * run.v); }
    sway += dt; run.roll = run.v;
  });
  const gen = worldGen; FX.on('frame', () => { if (gen !== worldGen || !settings.bob || (FX.xr && FX.xr.on)) return; camera.rotation.z += (Math.sin(sway * 1.9) * .0045 + Math.sin(sway * 3.3 + 1) * .002) * run.v; camera.position.y += Math.sin(sway * 7.1) * .0025 * run.v; });

  // the conductor: only the camcorder sees him, and each time it is lowered he has come nearer
  const spots = [[.82, 18.2, 0], [.82, 13.2, 0], [.82, 10.3, 0]], man = makeFigure({ coat: plainMat('d3-uniform', { color: 0x2b3a63, roughness: .75 }), h: 1.86 }), cap = new THREE.Mesh(new THREE.CylinderGeometry(.115, .1, .08, 20), plainMat('d3-uniform', {})); cap.position.set(0, 1.74 / (man.scale.y || 1), -.01); man.add(cap);
  { // his signal lamp: the one thing about him that is lit
    const k = man.scale.y || 1, glow = picture(64, 64, (g) => { const q = g.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, 'rgba(255,120,70,.95)'); q.addColorStop(.25, 'rgba(255,50,25,.5)'); q.addColorStop(1, 'rgba(255,20,10,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); });
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(.05, .06, .13, 12), new THREE.MeshBasicMaterial({ color: 0xff5a38, fog: false })), halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    lamp.position.set(-.3 / k, .74 / k, -.12); halo.position.copy(lamp.position); halo.position.z -= .1; halo.scale.setScalar(.5); man.add(lamp, halo);
  }
  let stage = state.evidence.has('punched') ? 3 : 0; onlyThroughCamera(man); W.group.add(man); const stand = () => { if (stage > 2) { man.userData.camOnly = false; man.visible = false; W.hiddenOnly.splice(W.hiddenOnly.indexOf(man), 1); return; } man.position.set(spots[stage][0], 0, spots[stage][1]); }; stand();
  spots.forEach(([x, z], i) => camTarget(hitPlane(.7, 1.8, [x, .95, z], 0), i === 2 ? 1.2 : .9, () => {
    raiseEcho(); if (i < 2) { sfx.steps({ x, y: 0, z }, 3); say([['Ekin', i ? 'Yaklaşıyor. Kamerayı indirince yürüyor.' : 'Koridorun sonunda biri var. Gözümle görmüyorum.', 2800]]); } else { sfx.slam({ x, y: 1.2, z }); sfx.click(); addEvidence('punched'); save(); objective('Biletin zımbalandı. Koridorun kuzeyindeki panodan bir durak seç.'); }
    next = i + 1;
  }, { when: () => stage === i && state.evidence.has('ticket') })); let next = stage;
  W.updaters.push(Object.assign(() => {}, { onCam: (on) => { if (!on && next !== stage) { stage = next; stand(); } } }));

  // the board: five lamps, five places
  const rows = STOPS.map((s, i) => {
    const y = 1.86 - i * .24, done = visited(s.id);
    decal(textTexture(`${s.name}  ${s.at}`, { w: 640, h: 96, fg: done ? '#6f6a5c' : '#f0dfb0', bg: '#0e0b08', font: '64px VT323, monospace', align: 'left' }), 1.5, .2, [-.34, y, 20.36], Math.PI);
    const m = new THREE.MeshStandardMaterial({ color: 0x120806, emissive: done ? 0x3a7a5a : 0xffa030, emissiveIntensity: done ? 1.2 : 0 }), l = new THREE.Mesh(new THREE.SphereGeometry(.035, 14, 10), m); l.position.set(-1.24, y, 20.36); W.group.add(l);
    addInteract(hitPlane(1.8, .22, [-.4, y, 20.33], Math.PI), { get prompt() { return `${t('Durak seç')} · ${t(s.name)}`; }, enabled: () => !done && !state.transit && !chosen, interact() {
      if (!state.evidence.has('punched')) { sfx.rattle({ x: -.4, y, z: 20.3 }); toast('Zımbasız biletle durak seçilmez.'); return; }
      chosen = s; m.emissiveIntensity = 3; sfx.click(); brakes(); objective('Tren yavaşlıyor. Güneydeki kapıdan in.');
    } });
    return m;
  }); let chosen = null; if (!back) rows[0].emissiveIntensity = .5;
  if (all) {   // every place has spoken: a sixth line on the board
    decal(textTexture('SON VAGON  03.17', { w: 640, h: 96, fg: '#ff6a48', bg: '#0e0b08', font: '64px VT323, monospace', align: 'left' }), 1.5, .2, [-.34, .62, 20.36], Math.PI); const m = new THREE.MeshStandardMaterial({ color: 0x120806, emissive: 0xff4020, emissiveIntensity: 1 }), l = new THREE.Mesh(new THREE.SphereGeometry(.035, 14, 10), m); l.position.set(-1.24, .62, 20.36); W.group.add(l); W.updaters.push(() => { m.emissiveIntensity = 1.2 + Math.sin(simTime * 5); });
    addInteract(hitPlane(1.8, .3, [-.4, .62, 20.33], Math.PI), { prompt: 'Son vagona geç', enabled: () => !state.transit, interact() { sfx.slam({ x: 0, y: 1, z: 20 }); goChapter(6); } });
  }
  W.updaters.push((dt) => { if (!back && !chosen) rows[0].emissiveIntensity = .5 + .5 * Math.max(0, Math.sin(simTime * 4)); if (chosen && run.v > 0) { run.v = Math.max(0, run.v - dt / 6); if (run.v === 0) { exit.go(); sfx.slam({ x: .8, y: 1, z: .4 }); } } });
  bulb([-.4, 2.2, 19], 0xffe0a8, .5, 3, { shade: false });
  // the vestibule: the way out, at the south end
  box([-2, 0, 2.3], [.1, H, 2.36], panel); const doorOut = box([.35, 0, .02], [1.3, 2.05, .08], M.metal), exit = mover(doorOut, [-.98, 0, 0], 1.6); const cold = new THREE.Mesh(new THREE.PlaneGeometry(.95, 2.05), new THREE.MeshBasicMaterial({ map: picture(128, 256, (g) => { const q = g.createLinearGradient(0, 0, 0, 256); q.addColorStop(0, '#050a14'); q.addColorStop(.55, '#17304a'); q.addColorStop(.6, '#6f93ad'); q.addColorStop(1, '#b9cfdd'); g.fillStyle = q; g.fillRect(0, 0, 128, 256); g.fillStyle = '#e8f2f8'; for (let i = 0; i < 90; i++) g.fillRect(Math.random() * 128, Math.random() * 256, 1.4, 1.4); }) })); cold.position.set(.825, 1.02, .012); cold.visible = false; W.group.add(cold);
  W.updaters.push(() => { cold.visible = exit.done || run.v === 0; }); zone([.2, 0, 0], [1.4, 3, 1], () => { if (chosen && run.v === 0) goChapter(chosen.chapter); }, { once: false });

  climate(0); if (ac) { ambienceWind(140, .05); ambienceHum({ x: 0, y: -.5, z: 10 }, [41, 62], .03); }
  if (back) later(5200, () => say([['Ekin', ['Beş kelimeden biri bende. Üçüncü kompartıman ıslak. Oraya oturmadım.', 'İki kelime. Açık kompartımanlardaki notların hepsi aynı elle yazılmış.', 'Üç kelime. El yazısını tanıyorum. Tanımak istemiyorum.', 'Dört kelime. Notları yazan bendim. Hangi yolculukta, bilmiyorum.', 'Beş kelime de bende. Panoda altıncı bir satır yanıyor.'][been - 1], 4400]]));
  else later(5600, () => say([['Ekin', 'Bu trene bindiğimi hatırlamıyorum.', 2600]]));
  return { spawn: back ? [.82, 3.4, Math.PI] : [-.6, cab(2) + 1.2, -Math.PI / 2], fog: [0x07090d, .02], ambient: [0xb08a60, .03], objective: all ? 'Panodaki altıncı satır: son vagon.' : back ? 'Açılan kompartımanlara bak ya da panodan sıradaki durağı seç.' : 'Bir trendesin. Masada bir bilet var.' };
}
