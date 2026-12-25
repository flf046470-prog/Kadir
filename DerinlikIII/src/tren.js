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
  { id: 'baykal', name: 'BAYKAL', native: 'БАЙКАЛ', at: '53° K', built: true, chapter: 1 }, { id: 'taklamakan', name: 'TAKLAMAKAN', native: '塔克拉玛干', at: '39° K' },
  { id: 'jirisan', name: 'JIRISAN', native: '지리산', at: '35° K' }, { id: 'kii', name: 'KII', native: '紀伊', at: '34° K' }, { id: 'ladakh', name: 'LADAKH', native: 'लद्दाख़', at: '34° K' },
];
const visited = (id) => !!state.choices[id];
Object.assign(CHOICES, { baykal: ['cut', 'open'] });
Object.assign(CHOICE_TEXT, { baykal: { cut: 'Baykal: kabloyu kestin. Göl artık kimseyi duymuyor.', open: 'Baykal: mikrofonu açık bıraktın. Göl dinlemeyi sürdürüyor.' } });
Object.assign(EVIDENCE, {
  ticket: { cat: 'Belgeler', title: 'Zımbalanmamış bilet', get text() { const l = legacy2(); return t('Beş durak, dönüş yok. Arkasında kendi el yazın: “Aynı gece, 03.17\'de, beş yer aynı soruyu sordu: Bizi kim uyandırdı? Biletini zımbalatmadan inemezsin. Biletçi gözle görünmez.”') + (l ? ` ${t(AFTER2[l.ending])}` : ''); } },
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

/* ---------------------------------------------------------------- CHAPTER 1 — AKTARMA: one sleeping car, x -2..1.4, z 0..20.4 */
function buildTren() {
  const back = visited('baykal'), H = 2.35, panel = plainMat('d3-panel', { color: 0x4a2c1a, roughness: .42 }), cream = plainMat('d3-cream', { color: 0x8f8468, roughness: .7 }), carpet = plainMat('d3-carpet', { color: 0x3a1014, roughness: 1 }), seat = plainMat('d3-seat', { color: 0x23382f, roughness: .95 }), brass = plainMat('d3-brass', { color: 0x9a7a3a, roughness: .3, metalness: .8 });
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
  // the compartments, x -2..0.12; one door each
  wall('z', 0, 2.4, .1, H, panel); wall('z', cab(0), cab(5), .1, H, panel, [0, 1, 2, 3, 4].map((i) => ({ c: cab(i) + 1.2, w: .86, h: 2.02 })));
  for (let i = 0; i < 5; i++) {
    const z = cab(i), s = STOPS[i], open = i === 2 || i === 0;
    if (i) box([-2, 0, z - .05], [.1, H, z + .05], panel); else box([-2, 0, z - .05], [.1, H, z + .05], panel);
    for (const [a, b] of [[z + .05, z + .62], [z + 1.78, z + 2.35]]) { box([-1.95, .3, a], [-.15, .46, b], seat, { tile: .6 }); box([-1.95, 0, a], [-.15, .3, b], panel, { tile: .8 }); box([-1.95, .46, a === z + .05 ? a : b - .1], [-.15, 1.1, a === z + .05 ? a + .1 : b], seat, { tile: .6 }); box([-1.95, 1.62, a], [-.15, 1.66, b], brass, { collide: false, tile: .4 }); }
    box([-1.98, .7, z + .85], [-1.35, .74, z + 1.55], panel); prop('radio', [-1.72, .74, z + 1.2], Math.PI / 2);
    decal(textTexture([s.native, s.name], { w: 384, h: 128, fg: '#d9c48c', bg: '#1a120b', font: '50px VT323, "Noto Sans CJK SC", "Noto Sans Devanagari", sans-serif' }), .54, .18, [.315, 2.16, z + 1.2], Math.PI / 2);
    if (!open) { const d = box([.13, 0, z + .77], [.2, 2.02, z + 1.63], panel); d.userData.dynamic = true; box([.2, .98, z + 1.52], [.24, 1.06, z + 1.58], brass, { collide: false }); }
    if (i < 3) bulb([-.95, 2.2, z + 1.2], i === 0 && back ? 0x9ad4ff : 0xffb467, i === 1 ? .25 : .55, 3.6, { shade: false });
  }
  box([-2, 0, cab(5) - .05], [.1, H, cab(5) + .05], panel);
  for (const z of [1.2, 6, 11.4, 16, 19]) bulb([.82, 2.24, z], 0xffb467, z > 15 ? .8 : .5, 5, { shade: false });

  // the place you wake in (compartment 3), the ticket, and the other passenger's ice when you come back
  note(paper([-1.62, .745, cab(2) + 1.42], .4), 'ticket', () => { if (!state.evidence.has('punched')) objective('Biletin zımbalanmamış. Biletçi gözle görünmez.'); });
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
  const spots = [[.82, 18.2, 0], [.82, 13.2, 0], [.82, 10.3, 0]], man = makeFigure({ coat: plainMat('d3-uniform', { color: 0x141a2c, roughness: .8 }), h: 1.86 }), cap = new THREE.Mesh(new THREE.CylinderGeometry(.115, .1, .08, 20), plainMat('d3-uniform', {})); cap.position.set(0, 1.74 / (man.scale.y || 1), -.01); man.add(cap);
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
      if (back) { finishSlice(); return; }
      if (!s.built) { sfx.static(.4, .06); toast('Bu durağın sinyali henüz zayıf. Şimdilik yalnızca Baykal duyuluyor.'); return; }
      chosen = s; m.emissiveIntensity = 3; sfx.click(); brakes(); objective('Tren yavaşlıyor. Güneydeki kapıdan in.');
    } });
    return m;
  }); let chosen = null; if (!back) rows[0].emissiveIntensity = .5;
  W.updaters.push((dt) => { if (!back && !chosen) rows[0].emissiveIntensity = .5 + .5 * Math.max(0, Math.sin(simTime * 4)); if (chosen && run.v > 0) { run.v = Math.max(0, run.v - dt / 6); if (run.v === 0) { exit.go(); sfx.slam({ x: .8, y: 1, z: .4 }); } } });
  bulb([-.4, 2.2, 19], 0xffe0a8, .5, 3, { shade: false });
  // the vestibule: the way out, at the south end
  box([-2, 0, 2.3], [.1, H, 2.36], panel); const doorOut = box([.35, 0, .02], [1.3, 2.05, .08], M.metal), exit = mover(doorOut, [-.98, 0, 0], 1.6); const cold = new THREE.Mesh(new THREE.PlaneGeometry(.95, 2.05), new THREE.MeshBasicMaterial({ map: picture(128, 256, (g) => { const q = g.createLinearGradient(0, 0, 0, 256); q.addColorStop(0, '#050a14'); q.addColorStop(.55, '#17304a'); q.addColorStop(.6, '#6f93ad'); q.addColorStop(1, '#b9cfdd'); g.fillStyle = q; g.fillRect(0, 0, 128, 256); g.fillStyle = '#e8f2f8'; for (let i = 0; i < 90; i++) g.fillRect(Math.random() * 128, Math.random() * 256, 1.4, 1.4); }) })); cold.position.set(.825, 1.02, .012); cold.visible = false; W.group.add(cold);
  W.updaters.push(() => { cold.visible = exit.done || run.v === 0; }); zone([.2, 0, 0], [1.4, 3, 1], () => { if (chosen && run.v === 0) goChapter(chosen.chapter); }, { once: false });

  climate(0); if (ac) { ambienceWind(140, .05); ambienceHum({ x: 0, y: -.5, z: 10 }, [41, 62], .03); }
  if (back) later(5200, () => say([['Ekin', 'Beş kelimeden biri bende. Üçüncü kompartıman ıslak. Oraya oturmadım.', 4200]]));
  else later(5600, () => say([['Ekin', 'Bu trene bindiğimi hatırlamıyorum.', 2600]]));
  return { spawn: back ? [.82, 3.4, Math.PI] : [-.6, cab(2) + 1.2, -Math.PI / 2], fog: [0x07090d, .02], ambient: [0xb08a60, .03], objective: back ? 'Panodan sıradaki durağı seç.' : 'Bir trendesin. Masada bir bilet var.' };
}
/** This version ends on the board: what the player carries on, and what comes next. */
function finishSlice() {
  if (state.ended) return; state.ended = true; player.enabled = false; if (state.camRaised) toggleCam(); sfx.whisper(null, 3, .3); $('fade').style.opacity = '1'; try { document.exitPointerLock(); } catch (_) { /* not locked */ }
  later(2200, () => { $('hud').hidden = true; $('touch').hidden = true; $('endEyebrow').textContent = t('Devam edecek'); $('endTitle').textContent = t('BİR KELİME'); $('endText').textContent = t(state.choices.baykal === 'cut' ? 'Göl sustu. Kasette tek bir kelime var: “Bizi”. Tren hızlanıyor ve panoda dört lamba yanmaya başlıyor.' : 'Göl dinlemeyi sürdürüyor. Kasette tek bir kelime var: “Bizi”. Tren hızlanıyor. Rayların altından biri aynı ritimle vuruyor.'); $('endStats').textContent = t('Bu ilk sürüm burada bitiyor: Taklamakan, Jirisan, Kii ve Ladakh yapım aşamasında.'); showTape(); $('end').hidden = false; });
}
