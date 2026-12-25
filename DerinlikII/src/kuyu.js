/* ================================================================ CHAPTER 3 — KUYU: 3 712 m under the ice */
Object.assign(EVIDENCE, {
  hollow: { cat: 'Kayıtlar', title: 'Boş kalıp', text: 'Altı kişi buzda, Hartmann yukarıda: yedi. Sekizinci blok insan biçiminde boş. Vizörde içinde sen duruyorsun, gözlerin açık.' },
  wellLog: { cat: 'Belgeler', title: 'Kuyu defteri', text: '1977, ikinci ekip — Buz duvarlar ayna gibi. Kendimizi görüyoruz, ama bir kişi fazlayız. Şef saydı: altı kişi indik, buzda yedi yansıma var. Yedincisi bizden sonra kıpırdıyor. Isıtıcının aküsünü ikinci nişe sakladım.' },
  crew1977: { cat: 'Kayıtlar', title: 'Buzdaki ekip', text: 'Beş sondajcı buzun içinde ayakta. Gözle bakınca hepsi göle dönük. Vizörden bakınca hepsi sana dönük.' },
  yansima: { cat: 'Kayıtlar', title: 'Yansıma', text: 'Senin yüzün, senin montun. Yalnızca buzda ve vizörde görünüyor. Koridorda onun durduğu yerde kimse yok.' },
  chiefTape: { cat: 'Kayıtlar', title: 'Şefin kaydı', text: '“Dört sütun, dört ses. Önce beton, sonra tuğla, sonra kireç taşı, en son tüf. Kapağın kodu 03-17. Biz göle inmedik. Göl bize çıktı.”' },
  chiefThawed: { cat: 'Kayıtlar', title: 'Çözülen adam', text: 'Şef elli iki yıl sonra buzdan çıktı ve göle yürüdü. Nefesi buhar yapmıyordu.' },
  govNote: { cat: 'Belgeler', title: 'Görev emri', text: 'KANIT dosyası gereği dört kişilik ekip kuyuya indi. Emir: kaydet, dokunma, konuşma. Son satır elle yazılmış: “Konuştuk.”' },
});
CHOICES.name = ['given', 'silent']; CHOICES.chief = ['tape', 'thaw'];
CHOICE_TEXT.name = { given: 'Kuyu: adını söyledin. Artık seni tanıyor.', silent: 'Kuyu: sustun. Seni adınla çağıramaz.' };
CHOICE_TEXT.chief = { tape: 'Kuyu: şefin kaydını kurtardın.', thaw: 'Kuyu: şefi buzdan çözdün. Çıkan o değildi.' };

/** The reflection: nothing stands in the corridor to the naked eye. The ice panes show it (a mirrored figure in the dark
 *  behind them) and so does the raised camcorder. */
class Reflection extends Copy {
  constructor(path) {
    super(path, { name: 'Yansıma' });
    for (const c of this.fig.children) if (c !== this.true) c.visible = false;
    unstick(this);
  }
  /** Between the corridor and the hall there is only the doorway at x 0, z 26.2. */
  moveTo(tx, tz, speed, dt) {
    const door = 26.2, side = this.z < door ? -1 : 1;
    if ((tz < door ? -1 : 1) !== side && Math.abs(this.x) > .3 && Math.abs(this.z - door) < 9) { super.moveTo(0, door + side * .55, speed, dt); return false; }
    return super.moveTo(tx, tz, speed, dt);
  }
  onCam(on) { this.true.visible = on; for (const c of this.fig.children) if (c !== this.true) c.visible = false; }
}

function buildKuyu() {
  const heard = state.choices.fuel === 'generator';   // the radio upstairs still has power
  // 01 the borehole's foot: the lift cage, the drill string, a table with the field telephone; x -2.4..2.4, z 0..6
  room(-2.4, 2.4, 0, 6, 3, M.ice, { floor: snowMat(), n: [{ c: 0, w: 1.6, h: 2.3 }] });
  for (const [x, z] of [[-1.1, .5], [1.1, .5], [-1.1, 2.6], [1.1, 2.6]]) box([x - .04, 0, z - .04], [x + .04, 3, z + .04], M.rust, { tile: .4 });
  box([-1.1, 0, .5], [1.1, .06, 2.6], M.metal, { collide: false });
  const string = new THREE.Mesh(new THREE.CylinderGeometry(.11, .11, 3, 14), M.rust); string.position.set(-1.8, 1.5, 1.2); W.group.add(string); W.colliders.push({ min: [-1.93, 0, 1.07], max: [-1.67, 3, 1.33] });
  heater(-1.9, 4.9, { on: heard, rot: Math.PI / 2 });
  const lamp = bulb([0, 2.7, 4.2], 0xcfe4ff, heard ? 1.5 : .5, 8);
  if (!heard) every(2.2, () => { lamp.set(true); later(240, () => lamp.set(false)); });
  box([1.45, .74, 3.9], [2.3, .78, 5.3], M.wood); for (const z of [3.95, 5.2]) box([1.5, 0, z], [2.25, .74, z + .05], M.metal, { tile: .5 });
  prop('radio', [1.95, .78, 4.6], -Math.PI / 2);
  // the telephone rings and asks for a name: two answers, left and right of the set
  let asked = false;
  const name = (v) => { if (!choose('name', v)) return; sfx.static(.5, .1);
    if (v === 'given') { raiseEcho(); say([['Ekin', 'Ben Ekin. Ekin Yalın.', 2200], ['İkinci Ses', 'Ekin Yalın. Teşekkür ederim. Bizim adımız yoktu.', 3400]]); }
    else say([['İkinci Ses', 'Susuyorsun. Demek öğrendin.', 2800]]);
    objective('Buz tünelinden kuzeye. Isıtıcıları kaçırma; soğuk burada da öldürür.');
  };
  addInteract(hitPlane(.62, .62, [1.6, 1.0, 4.25], -Math.PI / 2), confirmChoice('name', 'Adını söyle', () => name('given'), { tag: 'name:g', enabled: () => asked }));
  addInteract(hitPlane(.62, .62, [1.6, 1.0, 4.95], -Math.PI / 2), confirmChoice('name', 'Sus', () => name('silent'), { tag: 'name:s', enabled: () => asked }));
  later(5200, () => {
    if (state.choices.name) return;
    sfx.rattle({ x: 1.9, y: .9, z: 4.6 }); const who = heard ? world().radio : 'İkinci Ses';
    say([[who, 'Kuyunun dibindeki, sesini duyuyorum.', 2800], [who, 'Kimsin? Adını söyle.', 2400]]).then(() => { asked = true; if (!state.choices.name) objective('Telefon adını soruyor. Söyle ya da sus.'); });
  });

  // 02 the ice corridor: z 6.2..26. Two long panes of clear ice in the west wall, two niches in the east wall
  room(-1.5, 1.5, 6.2, 26, 2.6, M.ice, { floor: snowMat(), s: false, e: false, w: false, n: [{ c: 0, w: 1.4, h: 2.2 }] });
  const PANES = [[8, 14], [17, 23]];
  for (const [a, b] of [[6.2, 8], [14, 17], [23, 26]]) box([-1.7, 0, a], [-1.5, 2.6, b], M.ice).userData.surface = 'wall';
  for (const [a, b] of PANES) {
    room(-5, -1.9, a, b, 2.6, voidMat(), { e: false });
    box([-1.6, 0, a], [-1.5, 2.6, b], glassIce(), { cast: false, occlude: false });
  }
  wall('z', 6.2, 26, 1.5, 2.6, M.ice, [{ c: 11, w: 1.6, h: 2.2 }, { c: 19, w: 1.6, h: 2.2 }]);
  for (const c of [11, 19]) { room(1.9, 3.4, c - 1, c + 1, 2.3, M.ice, { floor: snowMat(), w: false }); W.hides.push({ min: [1.7, c - 1], max: [3.4, c + 1] }); }
  heater(3.05, 19.6, { rot: -Math.PI / 2 });
  prop('crate', [2.95, 0, 10.6], .3, { collide: true });
  note(paper([2.25, .012, 11.5], .5), 'wellLog', () => objective('Isıtıcı aküsü ikinci nişte. Buzdaki fazladan yansımaya dikkat et.'));
  leaks([[-.9, 5.5, 0], [1.15, 15.4, 0], [2.6, 10.2, Math.PI / 2], [-3.2, 27.6, -Math.PI / 2]]);
  const PATH = [[0, 24], [.2, 12.5], [0, 24], [0, 27.8], [-2.6, 30], [0, 27.8]];
  enemy = new Reflection(PATH);
  enemy.frozen = true; enemy.mode = 'frozen';   // it stirs when you enter its corridor; after the silent lift, only when the battery is taken
  const wake = () => { if (!enemy.frozen) return false; enemy.frozen = false; enemy.reset(); return true; };
  // what the panes show: Ekin a second too late, and the other one. Both stand mirrored in the dark behind the ice.
  // a reflection in dark ice is lit from the ice: pale, a little luminous, so it reads through the pane
  const lit = (g, glow) => { g.traverse((o) => { if (!o.isMesh) return; const m = o.material.clone(); m.color.lerp(new THREE.Color(0xa9c6d8), .45); m.emissive = new THREE.Color(0x5f8ba6); m.emissiveIntensity = glow; m.fog = true; o.material = m; o.castShadow = false; }); return g; };
  const mirror = (look, glow) => { const g = lit(lookFigure(look), glow); W.group.add(g); return g; };
  const own = mirror('ekin', .05), other = mirror('ekin', .16), trail = []; const PLANE = -1.5, LAG = 1.8;
  let hint = 0;
  W.updaters.push((dt) => {
    trail.push([simTime, player.x, player.z, player.yaw]); while (trail.length > 2 && simTime - trail[1][0] > LAG) trail.shift();
    const [, x, z, yaw] = trail[0];
    own.position.set(2 * PLANE - x, 0, z); own.rotation.y = -yaw; own.visible = Math.abs(x) < 1.5 && z > 6 && z < 26;
    other.position.set(2 * PLANE - enemy.x, 0, enemy.z); other.rotation.y = -enemy.heading; other.visible = Math.abs(enemy.x) < 1.5 && enemy.z < 26 ;
    hint -= dt;
    if (heard && hint <= 0 && player.z > 6.4 && player.z < 26 && enemy.mode === 'patrol' && Math.hypot(player.x - enemy.x, player.z - enemy.z) < 6) { hint = 16; say([[world().radio, 'Camda. Sana yakın. Nişe gir ve feneri söndür.', 2800]]); }
  });
  camTarget((() => { const m = new THREE.Mesh(new THREE.BoxGeometry(.8, 1.9, .8), new THREE.MeshBasicMaterial({ visible: false })); m.position.y = .95; enemy.fig.add(m); return m; })(), 1, () => { addEvidence('yansima'); sfx.static(.5, .1); }, { when: () => state.camRaised });
  zone([-1.5, 0, 7], [1.5, 3, 8.4], () => { if (heard) wake(); sfx.whisper({ x: -3, y: 1.6, z: 10 }, 2, .2); say([['Ekin', 'Buzda iki kişiyiz.', 2000], ['Ekin', 'Biri benden sonra kıpırdıyor.', 2400]]); });
  // the battery for the big heater, in a cage with two spring plates: one here, one behind the ice where only your late reflection can stand
  let carrying = false, freed = false; const used = () => !!state.choices.chief;
  const PLATE = [-.8, 20.9], ICE_PLATE = [2 * PLANE + .8, 18.1];
  const springs = [PLATE, ICE_PLATE].map(([x, z]) => {
    const m = new THREE.MeshStandardMaterial({ color: 0x3b2a1c, roughness: .6, emissive: 0xff8a3a, emissiveIntensity: .25 }), d = new THREE.Mesh(new THREE.CylinderGeometry(.34, .36, .04, 28), m), r = new THREE.Mesh(new THREE.TorusGeometry(.4, .025, 8, 36), M.rust);
    d.position.set(x, .03, z); r.rotation.x = Math.PI / 2; r.position.set(x, .03, z); W.group.add(d, r); return { x, z, m, d };
  });
  const cage = new THREE.Group(); cage.position.set(2.5, 0, 18.375); W.group.add(cage);
  for (const [x, z] of [[-.22, -.25], [-.22, -.08], [-.22, .08], [-.22, .25], [.22, -.25], [.22, .25], [0, -.25], [0, .25]]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(.011, .011, .4, 8), M.metal); b.position.set(x, .2, z); cage.add(b); }
  const lid = new THREE.Mesh(new THREE.BoxGeometry(.5, .02, .56), M.metal); lid.position.y = .4; cage.add(lid);
  W.updaters.push((dt) => {
    if (freed) { if (cage.visible) { cage.position.y -= dt * .5; if (cage.position.y < -.45) cage.visible = false; } return; }
    const on = [Math.hypot(player.x - springs[0].x, player.z - springs[0].z) < .5, own.visible && Math.hypot(own.position.x - springs[1].x, own.position.z - springs[1].z) < .5];
    springs.forEach((s, i) => { s.m.emissiveIntensity = on[i] ? 2.4 : .25; s.d.position.y = on[i] ? .012 : .03; if (on[i] && !s.was) sfx.click(); s.was = on[i]; });
    if (on[0] && on[1]) { freed = true; springs.forEach((s) => { s.m.emissiveIntensity = 1.2; }); sfx.slam({ x: 2.5, y: .2, z: 18.4 }); say([['Ekin', 'Kafesi ikimiz açtık.', 2200]]); objective('Kafes açıldı. Aküyü al.'); }
  });
  if (used()) { freed = true; cage.visible = false; }
  const cell = box([2.35, 0, 18.2], [2.65, .26, 18.55], M.rust, { tile: .3, collide: false }); cell.userData.dynamic = true;
  addInteract(cell, { get prompt() { return freed ? 'Isıtıcının aküsünü al' : 'Kafes kilitli'; }, enabled: () => !carrying && !used(), interact() {
    if (!freed) { sfx.rattle({ x: 2.5, y: .2, z: 18.4 }); objective('Kafesin iki yayı var: biri tünelde, biri buzun içinde. Yansıman geç kalıyor; önce onun basacağı yerde dur, sonra öbürüne yürü.'); return; }
    carrying = true; cell.visible = false; sfx.rattle({ x: 2.5, y: .2, z: 18.4 }); objective('Aküyü kuzeydeki salona, büyük ısıtıcıya götür.');
    if (wake()) { sfx.creak({ x: -3, y: 1.5, z: 22 }); say([['Ekin', 'Buz çatladı. Bir şey uyandı.', 2200]]); }
  } });

  // 03 the hall of the drilling crew: x -5..5, z 26.4..38
  room(-5, 5, 26.4, 38, 4, M.ice, { floor: snowMat(), s: [{ c: 0, w: 1.4, h: 2.2 }], n: [{ c: 3.4, w: 1.2, h: 2.2 }] });
  const crew = [];
  const block = (x, z, look, s = .62) => { const f = lit(person(look, x, z, Math.PI), .03); const b = box([x - s, 0, z - s], [x + s, 2.35, z + s], glassIce(), { cast: false, occlude: false }); b.userData.dynamic = true; crew.push(f); return b; };
  for (const [x, z] of [[-4.2, 28.6], [-4.2, 31.4], [-4.2, 34.2], [4.2, 29.4], [4.2, 32.6]]) block(x, z, 'crew');
  // the eighth block is empty to the eye
  box([3.65, 0, 33.95], [4.75, 2.35, 35.05], glassIce(), { cast: false, occlude: false }).userData.dynamic = true;
  const inside = onlyThroughCamera(mirror('ekin', .24)); inside.position.set(4.2, 0, 34.5); inside.rotation.y = Math.PI / 2;
  if (!state.evidence.has('hollow')) camTarget(hitPlane(1, 2.1, [3.55, 1.1, 34.5], -Math.PI / 2), 1.1, () => { addEvidence('hollow'); save(); raiseEcho(); sfx.static(.6, .12); say([['Ekin', 'Buzun içindeki benim.', 2400]]); });
  const chiefIce = block(-1.7, 36.2, 'chief', .7), chief = crew[5];
  // through the camcorder all of them have turned to you
  const turn = Object.assign(() => { if (state.camRaised) for (const f of crew) if (f !== chief || !used()) f.rotation.y = Math.atan2(-(player.x - f.position.x), -(player.z - f.position.z)); },
    { onCam: (on) => { if (!on) for (const f of crew) if (f !== chief || !used()) f.rotation.y = Math.PI; } });
  W.updaters.push(turn);
  for (const [x, z, r] of [[-3.5, 31.4, Math.PI / 2], [3.5, 29.4, -Math.PI / 2]]) camTarget(hitPlane(1.6, 2.2, [x, 1.1, z], r), 1.1, () => { if (state.evidence.has('crew1977')) return; addEvidence('crew1977'); raiseEcho(); say([['Ekin', 'Hepsi bana bakıyor.', 2000]]); });
  bulb([-3.2, 3.5, 30], 0x9fd0ff, .9, 8, { shade: false }); const hallLamp = bulb([.6, 3.6, 35], 0xffb070, .1, 8); hallLamp.set(false);
  // the big heater, one charge: the chief, or his recorder in the wall of ice
  const big = box([-.35, 0, 34.2], [.35, .95, 34.8], M.rust); box([-.28, .95, 34.28], [.28, 1.0, 34.72], M.metal, { collide: false });
  const hallHeat = heater(-.2, 33.4, { on: false, rot: Math.PI });
  const recIce = box([1.25, .5, 37.2], [2.05, 1.25, 37.99], glassIce(), { cast: false, occlude: false }); recIce.userData.dynamic = true;
  box([1.2, 0, 37.15], [2.1, .5, 38], M.ice); const rec = prop('recorder', [1.65, .52, 37.6], Math.PI);
  let plugged = used();
  addInteract(big, { prompt: 'Aküyü ısıtıcıya bağla', enabled: () => carrying && !plugged, interact() {
    plugged = true; hallHeat.set(true); hallLamp.set(true); sfx.rumble({ x: 0, y: .6, z: 34.5 }, 2); state.checkpoint = [0, 32.4, Math.PI];
    say([['Ekin', 'Tek dolumluk ısı. Ya adam ya da kaydı.', 2800]]); objective('Isıtıcıyı donmuş şefe ya da buza gömülü kaydediciye çevir.');
  } });
  addInteract(hitPlane(1.4, 2, [-1.7, 1.1, 35.45], Math.PI), confirmChoice('chief', 'Isıtıcıyı şefe çevir · onu çöz', () => { if (choose('chief', 'thaw')) applyChief('thaw', false); }, { tag: 'chief:thaw', enabled: () => plugged }));
  addInteract(hitPlane(.9, .9, [1.65, .9, 37.15], Math.PI), confirmChoice('chief', 'Isıtıcıyı kaydediciye çevir · sesini kurtar', () => { if (choose('chief', 'tape')) applyChief('tape', false); }, { tag: 'chief:tape', enabled: () => plugged }));
  const hatch = box([2.75, 0, 38.03], [4.05, 2.25, 38.15], M.rust); const hatchMove = mover(hatch, [1.35, 0, 0], 2.4);
  const melt = (ice, instant) => { ice.userData.collider.min = [99, 0, 99]; ice.userData.collider.max = [99, 0, 99]; if (instant) { ice.visible = false; return; } let k = 1; W.updaters.push((dt) => { if (k <= 0) return; k = Math.max(0, k - dt / 2.5); ice.scale.y = Math.max(.01, k); ice.position.y = 1.17 * k; if (!k) ice.visible = false; }); };
  function applyChief(v, instant) {
    hallLamp.set(true); hallHeat.set(true); cell.visible = false;
    const open = () => { hatchMove.go(); objective('Kapak açıldı. Tünel göle iniyor.'); };
    if (v === 'tape') {
      melt(recIce, instant); addEvidence('chiefTape');
      if (instant) return open();
      later(2800, () => { sfx.static(.6, .12); say([['Şef (kayıt)', 'Dört sütun, dört ses. Önce beton, sonra tuğla…', 3400], ['Şef (kayıt)', '…sonra kireç taşı, en son tüf. Kapağın kodu 03-17.', 3600], ['Şef (kayıt)', 'Biz göle inmedik. Göl bize çıktı.', 3000]]).then(open); });
    } else {
      melt(chiefIce, instant); addEvidence('chiefThawed');
      if (instant) { chief.visible = false; return open(); }
      raiseEcho();
      later(3000, () => { sfx.creak({ x: -1.7, y: 1.5, z: 36.2 }); say([['Şef', 'Elli iki yıl. Çok üşüdük.', 2600], ['Ekin', 'Nefesi… buhar yapmıyor.', 2400], ['Şef', 'Göl uyanık. Beni bekliyorlar.', 2600]]).then(() => { open(); walkTo(chief, [[-1.2, 35.2], [2.4, 35.6], [3.4, 37.2], [3.4, 45.5]], 1.25, () => { chief.visible = false; }); }); });
    }
  }
  if (used()) applyChief(state.choices.chief, true);
  if (past() === 'kanit') {   // the government went in first
    const dead = person('hartmann', 3.4, 27.6, .6); dead.rotation.set(-Math.PI / 2, 0, .8); dead.position.y = .14;
    note(paper([2.4, .012, 27.5], .4), 'govNote');
  }
  zone([-5, 0, 26.8], [5, 4, 29], () => { if (!plugged) { state.checkpoint = [0, 27.4, Math.PI]; objective(carrying ? 'Aküyü salonun kuzeyindeki büyük ısıtıcıya bağla.' : 'Büyük ısıtıcı ölü. Aküsü tüneldeki ikinci nişte olmalı.'); } });

  // 04 the hatch tunnel, down to the lake
  room(2.5, 4.3, 38.4, 48, 2.4, M.ice, { floor: snowMat(), s: [{ c: 3.4, w: 1.2, h: 2.2 }] });
  bulb([3.4, 2.1, 46.8], 0x3a6a8a, .8, 7, { shade: false });
  zone([2.5, 0, 45.6], [4.3, 3, 48], () => goChapter(3));

  iceQuakes(2.55);
  climate(110, 'Soğuktan bayıldın. Bir şey seni geri sürükledi.');
  if (ac) { ambienceWind(140, .05); ambienceHum({ x: 0, y: 2, z: 30 }, [36, 54.3], .03); every(9, () => sfx.creak({ x: -4, y: 2, z: 8 + Math.random() * 26 })); }
  return { spawn: [0, 3.2, Math.PI], fog: [0x0a1822, .075], ambient: [0x7fb4dc, .035], objective: 'Kuyunun dibi, 3.712 metre. Asansörün telefonu hâlâ bağlı.' };
}
