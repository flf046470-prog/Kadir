/* ================================================================ CHAPTER 2 — ESKİ KAMP: the 1977 camp, forty metres down in the ice.
   Seven people, eight of everything. Three rooms each hold one figure of the door's code; the fourth holds a coat. */
Object.assign(EVIDENCE, {
  soFar: { cat: 'Belgeler', title: 'Şimdiye kadar', get text() { const p = past(); return t('Geçen yıl imzasız bir e-posta seni dört yere çağırdı: Sakarya, Nevşehir, SIFIR-17 ve Paris. Dört mühür, duyulmaması gereken bir sesi tutuyordu: İkinci Ses. Kaseti gönderen beşinci yer hiçbir listede yoktu.') + (p ? ` ${t(ENDINGS[p][2])}` : ''); } },
  campRules: { cat: 'Belgeler', title: 'Sekiz tabak', text: 'Nöbet listesinde yedi ad var, masada sekiz tabak. Listenin altına kurşun kalemle yazılmış: “Kapının üç sayısı üç odada. Saate gözünle bakma. Telsizde kendi sesinden başkasına inanma. Fotoğrafları mumun boyuna göre diz.”' },
  campClock: { cat: 'Kayıtlar', title: 'Duran saat', text: 'Gözle bakınca 03.17\'de durmuş. Vizörde çalışıyor ve yediyi gösteriyor. Kapının ilk sayısı 7.' },
  lateVoice: { cat: 'Kayıtlar', title: 'Dünkü sesin', text: 'Telsizde kendi sesin konuştu. Sen daha ağzını açmamıştın. Kapının ikinci sayısı 2.' },
  candles: { cat: 'Kayıtlar', title: 'Eriyen mum', text: 'Beş karede eriyen bir mum. Son karede duvarda bir 4 var, köşedeki aynada da fotoğrafı çeken kişi. Yüzü seçilmiyor ama elindeki kamera seninki.' },
  eighthCoat: { cat: 'Kayıtlar', title: 'Sekizinci mont', text: 'Etiketinde E. YALIN yazıyor. Mont 1977\'den kalma, bedeni senin bedenin. Cebindeki eldivenleri giydin; soğuk artık seni daha yavaş yoruyor.' },
});
const CLUES = ['eighthCoat', 'hollow', 'shorePhoto'];   // who was the eighth? asked at the source when two of them are known
const DOOR_CODE = [7, 2, 4];
/** A canvas picture: draw(g, w, h) paints it. */
function picture(w, h, draw) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d'), w, h); const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; return tex; }
/** A number wheel facing rotY: E turns it one step; fn(value) after each. */
function wheel(pos, rotY, fn, { prompt = 'Çevir', enabled = () => true, size = .24 } = {}) {
  const face = Array.from({ length: 10 }, (_, d) => picture(96, 96, (g) => { g.fillStyle = '#16130f'; g.fillRect(0, 0, 96, 96); g.strokeStyle = '#6f6453'; g.lineWidth = 5; g.strokeRect(3, 3, 90, 90); g.fillStyle = '#e8dcc0'; g.font = '76px VT323, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(d, 48, 50); }));
  const m = decal(face[0], size, size, pos, rotY), o = { value: 0, mesh: m }, n = [Math.sin(rotY) * .015, Math.cos(rotY) * .015];
  o.hit = addInteract(hitPlane(size + .03, size + .03, [pos[0] + n[0], pos[1], pos[2] + n[1]], rotY), { prompt, enabled, interact() { o.value = (o.value + 1) % 10; m.material.map = face[o.value]; sfx.click(); fn(o.value); } });
  return o;
}
function clockFace(hour, minute, live) {
  return picture(256, 256, (g) => {
    g.fillStyle = live ? '#dfe8df' : '#b9ad94'; g.beginPath(); g.arc(128, 128, 122, 0, 7); g.fill(); g.lineWidth = 9; g.strokeStyle = '#1c1916'; g.stroke(); g.fillStyle = '#1c1916'; g.font = 'bold 34px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 1; i <= 12; i++) { const a = i / 6 * Math.PI; g.fillText(i, 128 + Math.sin(a) * 96, 128 - Math.cos(a) * 96); }
    const hand = (a, l, w) => { g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + Math.sin(a) * l, 128 - Math.cos(a) * l); g.stroke(); }; hand((hour + minute / 60) / 6 * Math.PI, 54, 13); hand(minute / 30 * Math.PI, 82, 7);
  });
}
/** One frame of the roll: the candle burns down from frame 1 to 5, and the people at the table leave one by one. */
function framePicture(step) {
  return picture(192, 256, (g) => {
    g.fillStyle = '#d9d2c2'; g.fillRect(0, 0, 192, 256); const bg = g.createRadialGradient(96, 150, 10, 96, 130, 130); bg.addColorStop(0, '#6d665b'); bg.addColorStop(1, '#0f0e0d'); g.fillStyle = bg; g.fillRect(12, 12, 168, 212);
    g.fillStyle = '#050505'; for (let i = 0; i < 6 - step; i++) { const x = 34 + i * 31; g.beginPath(); g.arc(x, 98, 11, 0, 7); g.fill(); g.beginPath(); g.ellipse(x, 142, 17, 36, 0, 0, 7); g.fill(); }
    g.fillStyle = '#2b2722'; g.fillRect(12, 184, 168, 40); const h = 78 - step * 14; g.fillStyle = '#efe6cd'; g.fillRect(86, 186 - h, 20, h); const fl = g.createRadialGradient(96, 178 - h, 1, 96, 178 - h, 22); fl.addColorStop(0, '#ffffff'); fl.addColorStop(.35, 'rgba(255,240,190,.9)'); fl.addColorStop(1, 'rgba(255,230,160,0)'); g.fillStyle = fl; g.fillRect(70, 150 - h, 52, 52);
  });
}

function buildKamp() {
  const wood = { floor: M.wood, ceil: M.ice }, has = (k) => state.evidence.has(k);
  // 01 where the cage stops; x -2..2, z 0..5
  room(-2, 2, 0, 5, 2.6, M.ice, { floor: M.wood, n: [{ c: 0, w: 1.4, h: 2.2 }] });
  for (const [x, z] of [[-1, .3], [1, .3], [-1, 2.4], [1, 2.4]]) box([x - .04, 0, z - .04], [x + .04, 2.6, z + .04], M.rust, { tile: .4 });
  heater(-1.6, 4.2, { rot: Math.PI / 2 }); bulb([0, 2.35, 3.4], 0xffc27a, 1.1, 7);
  decal(textTexture(['KERGUELEN-78', '1977'], { font: '64px VT323, monospace', fg: '#cbbf9f' }), 1.1, .34, [0, 2.4, 4.97], Math.PI);
  // 02 the corridor; x -1.2..1.2, z 5.2..26, two rooms on each side
  const doors = [{ c: 10, w: 1.2, h: 2.1 }, { c: 19, w: 1.2, h: 2.1 }];
  room(-1.2, 1.2, 5.2, 26, 2.4, M.soviet, { ...wood, n: false, s: false, e: doors, w: doors });
  for (const z of [7.4, 14.5, 22.6]) bulb([0, 2.15, z], 0xffb066, .7, 6);
  for (const s of [-1, 1]) for (const z of [10, 19]) {   // the rooms, and in each a dark corner behind a screen
    const a = z === 10 ? 7 : 16, x0 = s < 0 ? -6.4 : 1.4, x1 = s < 0 ? -1.4 : 6.4; room(x0, x1, a, a + 6, 2.4, z === 10 ? M.soviet : M.wood, { ...wood, [s < 0 ? 'e' : 'w']: false });
    box([s * 5.3 - .05, 0, a], [s * 5.3 + .05, 2, a + 1], M.metal); W.hides.push(s < 0 ? { min: [-6.4, a], max: [-5.35, a + 1.4] } : { min: [5.35, a], max: [6.4, a + 1.4] });
  }
  // 03 the mess (east, z 7..13): eight plates, and a clock that only runs in the viewfinder
  bulb([3.9, 2.1, 10], 0xffcf90, 1.3, 7); box([2.7, .72, 9.5], [5.1, .77, 10.6], M.wood); for (const x of [2.8, 4.95]) for (const z of [9.6, 10.45]) box([x, 0, z], [x + .06, .72, z + .06], M.wood, { tile: .5 });
  const china = plainMat('d2-china', { color: 0xb8b4a8, roughness: .35 });
  for (let i = 0; i < 8; i++) { const x = 3.05 + (i % 4) * .56, z = i < 4 ? 9.7 : 10.4, p = new THREE.Mesh(new THREE.CylinderGeometry(.1, .07, .018, 20), china); p.position.set(x, .78, z); W.group.add(p); const c = new THREE.Mesh(new THREE.CylinderGeometry(.034, .028, .075, 14), china); c.position.set(x + .16, .81, z); W.group.add(c); }
  for (const [x, z, r] of [[3.2, 9, 0], [4.4, 9, .2], [3.4, 11.1, 3.1], [4.8, 11.3, 2.5]]) prop('chair', [x, 0, z], r, { collide: true });
  heater(6.05, 11.4, { rot: -Math.PI / 2 });
  note(paper([2.9, .775, 10.05], .3), 'campRules', () => objective('Üç sayılı bir kapı var. Cevapları odalarda olmalı.'));
  const still = decal(clockFace(3, 17, false), .9, .9, [3.9, 1.65, 12.96], Math.PI); onlyThroughCamera(decal(clockFace(7, 0, true), .9, .9, [3.9, 1.65, 12.95], Math.PI));
  W.updaters.push(Object.assign(() => {}, { onCam: (on) => { still.visible = !on; } }));
  if (!has('campClock')) camTarget(hitPlane(.95, .95, [3.9, 1.65, 12.9], Math.PI), 1.1, () => found('campClock'));
  // 04 the bunks (west, z 7..13): seven names and a blank plate
  bulb([-3.9, 2.1, 10], 0xffcf90, .9, 7);
  const bunk = (x0, x1, z0, z1) => { for (const y of [.35, 1.2]) { box([x0, y, z0], [x1, y + .1, z1], M.metal, { tile: .6 }); box([x0 + .04, y + .1, z0 + .04], [x1 - .04, y + .2, z1 - .04], plainMat('d2-blanket', { color: 0x3d3a2c, roughness: 1 }), { collide: false, tile: .7 }); } for (const x of [x0, x1 - .06]) for (const z of [z0, z1 - .06]) box([x, 0, z], [x + .06, 1.75, z + .06], M.metal, { tile: .5 }); W.colliders.push({ min: [x0, 0, z0], max: [x1, 1.7, z1] }); };
  bunk(-6.3, -4.35, 12.1, 13); bunk(-4.1, -2.15, 12.1, 13); bunk(-4.7, -2.75, 7, 7.9); bunk(-6.4, -5.5, 9, 11);
  const plateTex = (s) => textTexture(s, { w: 256, h: 64, fg: '#2a241c', bg: '#b7a67e', font: '44px VT323, monospace' });
  const plate = (s, x, y, z, r) => decal(plateTex(s), .34, .085, [x, y, z], r);
  plate('HARTMANN', -5.3, 1.25, 12.08, Math.PI); plate('WEBER', -5.3, .4, 12.08, Math.PI); plate('MOREL', -3.1, 1.25, 12.08, Math.PI); plate('SOKOLOV', -3.1, .4, 12.08, Math.PI); plate('ARNESEN', -3.7, 1.25, 7.92, 0); plate('TANAKA', -3.7, .4, 7.92, 0); plate('LINDQVIST', -5.48, .4, 10, Math.PI / 2); plate(' ', -5.48, 1.25, 10, Math.PI / 2);
  onlyThroughCamera(plate('E. YALIN', -5.47, 1.25, 10, Math.PI / 2));
  for (const [a, b] of [[[-6.4, 0, 11.24], [-5.7, 1.95, 11.28]], [[-6.4, 0, 11.96], [-5.7, 1.95, 12]], [[-6.4, 0, 11.28], [-6.35, 1.95, 11.96]], [[-6.4, 1.95, 11.24], [-5.7, 1.99, 12]]]) box(a, b, M.metal, { tile: .7 });
  const lockerDoor = box([-5.72, 0, 11.28], [-5.68, 1.95, 11.96], M.rust, { tile: .7 }), openLocker = mover(lockerDoor, [0, -1.93, 0], 1.6); let opened = has('eighthCoat');
  const coat = lookFigure('ekin'); if (coat.children.some((c) => c.name === 'coat')) for (const c of coat.children) c.visible = c.name === 'coat'; coat.position.set(-6.05, .1, 11.62); coat.rotation.y = -Math.PI / 2; W.group.add(coat);
  if (opened) { openLocker.go(); coat.visible = false; }
  else camTarget(hitPlane(.5, .3, [-5.44, 1.25, 10], Math.PI / 2), .9, () => { opened = true; openLocker.go(); raiseEcho(); });
  addInteract(hitPlane(.6, 1.7, [-5.62, 1, 11.62], Math.PI / 2), { prompt: 'Dolaba bak', enabled: () => opened && !has('eighthCoat'), interact() { addEvidence('eighthCoat'); save(); coat.visible = false; say([['Ekin', 'Bu mont benim. Ama buraya ilk kez geliyorum.', 3000]]); } });
  // 05 the radio room (east, z 16..22): one voice lies, the other is your own, a day early
  bulb([3.9, 2.1, 19], 0xffcf90, .8, 7); box([5.6, .72, 17.7], [6.4, .77, 20.3], M.wood); for (const z of [17.75, 20.2]) box([5.65, 0, z], [6.35, .72, z + .05], M.wood, { tile: .5 }); prop('radio', [6, .77, 19.4], -Math.PI / 2); prop('chair', [4.9, 0, 19.7], 1.2, { collide: true });
  box([5.7, .77, 18.1], [6.2, 1.25, 18.8], M.metal, { tile: .5 }); heater(6.05, 21.4, { rot: -Math.PI / 2 });
  const lampM = new THREE.MeshStandardMaterial({ color: 0x1a0d06, emissive: 0xffa040, emissiveIntensity: 0 }), lamp = new THREE.Mesh(new THREE.SphereGeometry(.028, 14, 10), lampM); lamp.position.set(5.69, 1.17, 18.66); W.group.add(lamp);
  let talking = false;
  const tune = wheel([5.69, 1.0, 18.38], -Math.PI / 2, (v) => {
    lampM.emissiveIntensity = Math.max(0, 1 - Math.min(Math.abs(v - 3), Math.abs(v - 8)) / 2) * 3; sfx.static(.35, .1); if (v !== 3 && v !== 8) return;
    later(700, () => { if (tune.value !== v || talking) return; talking = true; sfx.static(.5, .06);
      say(v === 3 ? [['İkinci Ses', 'Kapının ikinci sayısı dokuz.', 2600]] : [['Ekin', 'Kapının ikinci sayısı iki. Bunu sana dün söyledim.', 3200]]).then(() => { talking = false; if (v === 8) found('lateVoice'); }); });
  }, { prompt: 'Frekansı çevir' });
  // 06 the darkroom (west, z 16..22): five prints in the wrong order
  bulb([-3.6, 2.1, 19], 0xff2a18, 1.5, 7, { shade: false }); box([-4.4, .8, 21.2], [-2, .85, 22], M.wood); for (const x of [-4.35, -2.1]) box([x, 0, 21.25], [x + .05, .8, 21.95], M.wood, { tile: .5 });
  for (const x of [-3.9, -3.2, -2.5]) box([x - .25, .85, 21.35], [x + .25, .9, 21.85], M.metal, { tile: .4, collide: false });
  const ORDER = [3, 1, 5, 2, 4], frames = []; let next = 1, sorted = has('candles');
  box([-6.39, 1.83, 17.5], [-6.36, 1.84, 21.6], M.rust, { collide: false, cast: false });
  ORDER.forEach((step, i) => {
    const z = 17.9 + i * .8, m = decal(framePicture(step), .42, .56, [-6.36, 1.52, z], Math.PI / 2, { color: 0xb8b8b8 }); frames.push(m);
    addInteract(hitPlane(.5, .62, [-6.33, 1.52, z], Math.PI / 2), { prompt: 'Fotoğrafı seç', enabled: () => !sorted && !m.userData.on, interact() {
      if (step !== next) { next = 1; for (const f of frames) { f.userData.on = false; f.material.color.set(0xb8b8b8); } sfx.rattle({ x: -6, y: 1.5, z }); toast('Sıra bozuldu. Baştan.'); return; }
      next++; m.userData.on = true; m.material.color.set(0xffffff).multiplyScalar(1.9); sfx.click(); if (next > 5) { sorted = true; last.visible = true; found('candles'); }
    } });
  });
  const last = decal(picture(192, 256, (g) => { g.drawImage(framePicture(5).image, 0, 0); g.strokeStyle = '#d8cdb4'; g.lineWidth = 9; g.lineCap = 'round'; g.beginPath(); g.moveTo(60, 42); g.lineTo(42, 92); g.lineTo(88, 92); g.moveTo(74, 62); g.lineTo(74, 122); g.stroke(); }), .62, .82, [-5.6, 1.5, 21.96], Math.PI, { color: 0xffffff }); last.visible = sorted;
  // 07 the door with three wheels, and the second lift behind it
  room(-2, 2, 26.2, 33, 3, M.ice, { floor: M.metal, s: [{ c: 0, w: 1.2, h: 2.1 }] });
  const door = box([-.6, 0, 26.02], [.6, 2.1, 26.12], M.rust), doorMove = mover(door, [1.25, 0, 0], 2.6), wheels = [], values = [0, 0, 0]; let done = false;
  [.32, 0, -.32].forEach((x, i) => wheels.push(wheel([x, 1.3, 25.99], Math.PI, (v) => { values[i] = v; if (values.join() === DOOR_CODE.join()) unlock(); }, { enabled: () => !done })));
  function unlock() { done = true; for (const w of wheels) w.mesh.visible = false; doorMove.go(); sfx.slam({ x: 0, y: 1, z: 26 }); objective('Kapı açıldı. Asansör arkasında.'); state.checkpoint = [0, 25, Math.PI]; }
  for (const [x, z] of [[-1.1, 29.4], [1.1, 29.4], [-1.1, 31.6], [1.1, 31.6]]) box([x - .04, 0, z - .04], [x + .04, 3, z + .04], M.rust, { tile: .4 });
  box([-1.1, 0, 29.4], [1.1, .08, 31.6], M.metal, { collide: false }); box([-1.12, 1.15, 30.3], [-1.02, 1.45, 30.7], M.metal, { collide: false, tile: .3 }); bulb([1.6, 2.6, 28], 0xcfe4ff, .9, 7, { shade: false });
  addInteract(hitPlane(.4, .3, [-1.01, 1.3, 30.5], Math.PI / 2), { prompt: 'İnişi başlat', enabled: () => !state.transit && !state.ended && Math.abs(player.x) < 1.1 && player.z > 29.4 && player.z < 31.6, interact() { sfx.rattle({ x: 0, y: 1, z: 30.5 }); FX.emit('slam', new THREE.Vector3(0, 1, 30.5)); later(1400, () => goChapter(2)); } });
  // two figures of the code known: someone starts to walk the corridor
  enemy = new Hunter([[0, 24.6], [0, 6.4], [0, 15], [0, 24.6]], 'hartmann'); enemy.frozen = true; enemy.mode = 'frozen'; enemy.fig.visible = false;
  const digits = () => ['campClock', 'lateVoice', 'candles'].filter(has).length;
  function wake(quiet) { if (!enemy.frozen) return; enemy.frozen = false; enemy.reset(); enemy.fig.visible = true; state.checkpoint = [0, 3.4, Math.PI]; if (quiet) return; sfx.steps({ x: 0, y: 0, z: 22 }, 5); raiseEcho(); later(1800, () => say([['Ekin', 'Hartmann yukarıda donmuştu. O hâlde koridordaki kim?', 3200]])); }
  function found(id) { if (has(id)) return; addEvidence(id); sfx.capture(); save(); if (digits() >= 2) wake(false); if (digits() === 3) objective('Üç sayı da sende. Kapı koridorun kuzeyinde.'); }
  if (digits() >= 2) wake(true);
  zone([-1.2, 0, 5.6], [1.2, 3, 8], () => sfx.creak({ x: 0, y: 2, z: 16 }));
  climate(170, 'Soğuktan bayıldın. Bir şey seni geri sürükledi.'); iceQuakes(2.35);
  if (ac) { ambienceWind(110, .03); ambienceHum({ x: 6, y: 1, z: 19 }, [50, 100], .015); every(13, () => sfx.creak({ x: Math.random() * 10 - 5, y: 2.3, z: 6 + Math.random() * 18 })); }
  return { spawn: [0, 3.4, Math.PI], fog: [0x15110d, .05], ambient: [0xb09a7c, .035], objective: 'Asansör kırk metrede durdu. Burası 1977\'nin kampı.' };
}
