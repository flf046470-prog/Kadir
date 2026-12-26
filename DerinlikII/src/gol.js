/* ================================================================ CHAPTER 4 — GÖL: the lake under the ice and the fifth structure */
Object.assign(EVIDENCE, {
  shorePhoto: { cat: 'Belgeler', title: 'Kıyıdaki fotoğraf', text: '1977. Yedi kişi gölün kıyısında kameraya bakıyor. Arkasında: “Sekizinci çekti. Kamerasının yanında küçük bir ekran var. Ekranda hepimiz buzun içindeyiz.”' },
  lakeFolk: { cat: 'Kayıtlar', title: 'Gölün üstündekiler', text: 'Suyun üstünde duruyorlar ve hepsi yola dönük. Gözle bakınca göl boş. Hiçbirinin yüzü yok, çünkü hiçbirinin yüzü olmadı.' },
  fifthPlan: { cat: 'Belgeler', title: 'Beşinci yapının planı', text: 'Batı duvarı Kapadokya tüfü. Doğu duvarı Kola betonu. Kuzeyi Paris kireç taşı, güneyi Sakarya tuğlası. Dört mührün taşı buradan götürülmedi; dört mühür buraya bakılarak yapıldı. Göl dört sesi bir sırayla söyler. Kapı aynı sırayı bekler.' },
});
CHOICES.companion = ['sent', 'kept'];
CHOICE_TEXT.companion = { sent: 'Göl: onu yukarı gönderdin. Aşağıda yalnızsın.', kept: 'Göl: onu yanında tuttun.' };
const PILLARS = {   // the four seals' stones, their glyphs, tones and lights
  nevsehir: { name: 'Tüf sütun', at: [-4.2, 30.4], hz: 264, color: 0xffb060, glyph: 1, mat: () => M.tuff },
  kola: { name: 'Beton sütun', at: [4.2, 30.4], hz: 417, color: 0x7dffc0, glyph: 2, mat: () => M.concrete },
  paris: { name: 'Kireç taşı sütun', at: [4.2, 38.2], hz: 528, color: 0xffe9b0, glyph: 3, mat: () => M.lime },
  sakarya: { name: 'Tuğla sütun', at: [-4.2, 38.2], hz: 208, color: 0xff6a4a, glyph: 0, mat: () => M.old },
};
const LAKE_SONG = ['kola', 'sakarya', 'paris', 'nevsehir'];   // the order the chief's tape gives away

function buildGol() {
  // 01 the shore: x -9..9, z 0..12, under a vault of ice; black water beyond it on every side
  box([-9.4, -.4, -.4], [9.4, 0, 12], snowMat()).userData.surface = 'floor';
  box([-9.4, 0, -.4], [9.4, 8, 0], M.ice); box([-9.6, 0, 0], [-9, 8, 12], M.ice); box([9, 0, 0], [9.6, 8, 12], M.ice);
  box([-30, 8, -.4], [30, 8.4, 60], M.ice, { cast: false }).userData.surface = 'ceiling';
  const waterMat = plainMat('d2-water', { color: 0x03080b, roughness: .06, metalness: .1 }); waterMat.userData.fxReflective = true;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), waterMat); water.rotation.x = -Math.PI / 2; water.position.set(0, -.22, 40); water.receiveShadow = true; W.group.add(water); ripples(waterMat);
  W.colliders.push({ min: [-9, 0, 12], max: [-1.15, 3, 12.3] }, { min: [1.15, 0, 12], max: [9, 3, 12.3] });
  for (const [x, z, s] of [[-6.4, 10.6, 1.1], [6.8, 9.8, 1.5], [-7.8, 5, 1.7], [7.6, 3.4, 1.2]]) box([x - s / 2, 0, z - s / 2], [x + s / 2, s * .9, z + s / 2], M.ice);
  // the crew's last camp
  heater(-3.2, 7.6, { rot: Math.PI / 2 }); prop('crate', [-4.2, 0, 8.8], .4, { collide: true }); prop('chair', [-3.9, 0, 6.5], 2.1, { collide: true });
  bulb([-3.6, 1.5, 9.2], 0xffc890, 1.1, 8, { shade: false });
  box([-4.6, .7, 7.2], [-3.9, .74, 8.1], M.wood, { collide: false }); for (const z of [7.24, 8.02]) box([-4.55, 0, z], [-4.5, .7, z + .05], M.metal, { tile: .4 });
  note(paper([-4.2, .745, 7.6], .3), 'fifthPlan', () => objective('Yol gölün üstünden yapıya gidiyor. Dört sütun, dört ses, tek sıra.'));

  box([5.6, 0, 6.4], [6.4, .55, 7.2], M.wood); note(paper([6, .555, 6.8], -.4), 'shorePhoto', () => save());

  // 02 the causeway: z 12..26.2
  box([-1.15, -.4, 12], [1.15, 0, 26.4], M.slab).userData.surface = 'floor';
  W.colliders.push({ min: [-1.5, 0, 12.3], max: [-1.12, 3, 26.2] }, { min: [1.12, 0, 12.3], max: [1.5, 3, 26.2] });
  for (let z = 13.5; z < 26; z += 3) for (const s of [-1, 1]) box([s * 1.05 - .06, 0, z - .06], [s * 1.05 + .06, .5, z + .06], M.slab, { collide: false, tile: .5 });
  // on the water, through the camcorder only: those who never were, all facing the road
  for (const [x, z] of [[-4, 15], [-6.5, 17.5], [-3.2, 19], [-7.5, 21.5], [4.4, 14.6], [6.2, 18], [3.4, 20.5], [7.8, 22]]) {
    const f = onlyThroughCamera(lookFigure('unborn')); f.position.set(x, -.2, z); f.rotation.y = x < 0 ? -Math.PI / 2 : Math.PI / 2; W.group.add(f);
  }
  for (const s of [-1, 1]) camTarget(hitPlane(9, 2.4, [s * 3.1, 1, 18], -s * Math.PI / 2), 1.2, () => { if (state.evidence.has('lakeFolk')) return; addEvidence('lakeFolk'); raiseEcho(); say([['İkinci Ses', 'Biz hiç doğmadık, Ekin. Ama hep buradaydık.', 3200]]); });
  zone([-1.2, 0, 13], [1.2, 3, 16], () => { sfx.whisper({ x: -5, y: 1, z: 18 }, 2.6, .25); objective('Yapıya yürü. Suya bakma ya da kameradan bak.'); });

  // 03 the fifth structure: x -8..8, z 26.4..42; each wall is the stone of one seal
  room(-8, 8, 26.4, 42, 5, M.slab, { n: false, s: false, e: false, w: false });
  wall('x', -8.2, 8.2, 26.2, 5, M.old, [{ c: 0, w: 1.8, h: 2.6 }]); wall('x', -8.2, 8.2, 42, 5, M.lime, [{ c: 0, w: 1.6, h: 2.5 }]);
  wall('z', 26.4, 42, 8, 5, M.concrete); wall('z', 26.4, 42, -8.2, 5, M.tuff);
  // seen from the shore: the sigil over the entrance, and its light on the water
  decal(sigilTexture(), 2, 2, [0, 3.85, 26.17], Math.PI, { color: 0x6fc4ff, additive: true, opacity: .55 });
  const beacon = new THREE.PointLight(0x6fc4ff, 2.4 * LUX, 14, 2); beacon.position.set(0, 3.6, 24.6); W.group.add(beacon);
  // two recesses to hide in, each with a heater, and a screen across the middle
  for (const s of [-1, 1]) {
    const [a, b] = s < 0 ? [-8, -6.4] : [6.4, 8];
    box([a, 0, 32.4], [b, 3, 32.7], M.slab); box([a, 0, 35.6], [b, 3, 35.9], M.slab); W.hides.push({ min: [a, 32.7], max: [b, 35.6] });
    heater(s * 7.6, 34.2, { rot: -s * Math.PI / 2 });
  }
  box([-1.9, 0, 33.9], [1.9, 2.6, 34.3], M.slab);
  // the lake's ear: play the song (also in light, so it can be read without sound)
  const ear = new THREE.Mesh(new THREE.TorusGeometry(.42, .07, 12, 40), M.rust); ear.position.set(0, 1.35, 33.84); W.group.add(ear);
  decal(sigilTexture(), .7, .7, [0, 1.35, 33.87], Math.PI, { color: 0x6fc4ff, additive: true, opacity: .5 });
  const lamps = {}; let step = 0, playing = false, solved = state.seals.has('besinci');
  for (const [id, p] of Object.entries(PILLARS)) {
    const [x, z] = p.at, m = box([x - .55, 0, z - .55], [x + .55, 5, z + .55], p.mat());
    const g = decal(glyphTexture(p.glyph, '#ffffff'), .5, .5, [x, 1.75, z - .56], Math.PI, { color: p.color, additive: true, opacity: .35 });
    const l = new THREE.PointLight(p.color, 0, 8, 2); l.position.set(x, 2.1, z - .95); W.group.add(l); lamps[id] = { l, g, k: 0 };
    addInteract(m, { prompt: tf('{0} · vur', t(p.name)), enabled: () => !solved && !playing, interact() { strike(id); } });
  }
  W.updaters.push((dt) => { for (const v of Object.values(lamps)) { v.k = solved ? .5 : Math.max(0, v.k - dt * 1.5); v.l.intensity = v.k * 1.6 * LUX; v.g.material.opacity = .35 + v.k * .65; } });
  const ring = (id) => { const p = PILLARS[id]; lamps[id].k = 1; sfx.tone(p.hz, 1.1, .1, { x: p.at[0], y: 2, z: p.at[1] }); };
  addInteract(hitPlane(1.1, 1.1, [0, 1.35, 33.8], Math.PI), { prompt: 'Gölü dinle', enabled: () => !solved && !playing, interact() {
    playing = true; step = 0; LAKE_SONG.forEach((id, i) => later(400 + i * 1100, () => ring(id))); later(400 + 4 * 1100, () => { playing = false; });
    objective('Sütunlara gölün söylediği sırayla vur.');
  } });
  function strike(id) {
    ring(id); const [x, z] = PILLARS[id].at;
    if (id === LAKE_SONG[step]) { if (++step === LAKE_SONG.length) finish(false); return; }
    step = 0; sfx.slam({ x, y: 1, z }); toast('Yanlış sıra. Göl sustu, ama bir şey duydu.'); enemy.lure(x * .7, z - 1.4, 5);
  }
  const door = box([-.95, 0, 41.86], [.95, 2.55, 41.98], M.slab), doorMove = mover(door, [-1.95, 0, 0], 3);
  function finish(instant) {
    solved = true; doorMove.go(); objective('Kuzey kapısı açıldı. İçeride biri var.');
    if (!instant) { addSeal('besinci'); raiseEcho(); save(); state.checkpoint = [0, 40.2, Math.PI]; say([['İkinci Ses', 'Beşinci kapı. Onu biz yapmadık. Siz yaptınız.', 3400]]); }
  }
  // the hunter wears a face from the first game; the thawed chief walks with it
  const RING = [[5.8, 40], [5.8, 28.2], [-5.8, 28.2], [-5.8, 40]];
  enemy = new Hunter(RING, world().hunter);
  if (state.choices.chief === 'thaw') { const two = new Hunter([[-2.6, 36.4], [-2.6, 31.6], [2.6, 31.6], [2.6, 36.4]], 'chief'), r = enemy.reset; enemy.second = two; enemy.reset = function () { r.call(this); two.reset(); }; }
  zone([-3, 0, 26.6], [3, 4, 28.6], () => {
    state.checkpoint = [0, 26.9, Math.PI]; if (!solved) objective(state.choices.chief === 'tape' ? 'Şefin sırası: beton, tuğla, kireç taşı, tüf.' : 'Ortadaki halkadan gölü dinle, sonra sütunlara aynı sırayla vur.');
    const h = world().hunter; say(h === 'elise' ? [['Élise', 'Anne? Sen misin?', 2200], ['Ekin', 'Ses onun. Kendisi değil.', 2400]] : h === 'ekin' ? [['Ekin', 'O yürüyen… benim.', 2400]] : [['Ekin', 'Onu daha önce gördüm. O aşağıda kalmıştı.', 2800]]);
  });

  // 04 the inner chamber: the person the network kept
  room(-3, 3, 42.4, 50, 3.4, M.lime, { floor: M.slab, s: [{ c: 0, w: 1.6, h: 2.5 }] });
  bulb([1.6, 2.9, 45.4], 0xffd8a8, 1.3, 7, { shade: false }); heater(2.6, 44, { rot: -Math.PI / 2 });
  const who = world().friend, friend = person(who, 1.5, 47, 0), nm = friendName();
  // the crew's hoist line in the west corner
  const line = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, 3.4, 6), M.dark); line.position.set(-2, 1.7, 46.6); W.group.add(line);
  const harness = new THREE.Mesh(new THREE.TorusGeometry(.24, .03, 8, 24), M.rust); harness.rotation.x = Math.PI / 2; harness.position.set(-2, 1.05, 46.6); W.group.add(harness);
  const gate = echoGate(0, 1.3, 49.2, 0, () => goChapter(4));
  let met = !!state.choices.companion;
  zone([-3, 0, 42.6], [3, 4, 45], () => {
    if (met) return;
    const p = past(), L = who === 'deniz'
      ? (p === 'unutulan' ? [['Deniz', 'Kimsin sen? Seni tanımıyorum.', 2600], ['Ekin', 'Tanıyordun.', 1800]] : [['Deniz', 'Ekin. Yine geç kaldın.', 2400], ['Ekin', 'Sen… buraya nasıl geldin?', 2400]])
      : (p === 'eve' ? [['Camille', 'Élise nasıl? Büyüdü mü?', 2800], ['Ekin', 'Seni soruyor.', 2000]] : [['Camille', 'Kapıdan geçtim ve buraya çıktım. Bütün kapılar buraya çıkıyor.', 3600]]);
    say([...L, [nm, 'Vinç tek kişilik. Ya beni yukarı gönder ya da birlikte bitirelim.', 3600]]).then(() => { met = true; objective(tf('Karar ver: {0} yukarı çıksın ya da seninle gelsin.', nm)); });
  });
  addInteract(hitPlane(.9, 1.6, [-2, 1.1, 46.3], Math.PI), confirmChoice('companion', 'Onu vinçle yukarı gönder', () => { if (choose('companion', 'sent')) applyFriend('sent', false); }, { tag: 'comp:s', enabled: () => met }));
  addInteract(hitPlane(.8, 1.7, [1.5, .95, 46.7], Math.PI), confirmChoice('companion', 'Elini tut · seninle gelsin', () => { if (choose('companion', 'kept')) applyFriend('kept', false); }, { tag: 'comp:k', enabled: () => met }));
  function applyFriend(v, instant) {
    const go = () => { gate.activate(); objective('Geçit uyandı. Kaynağa gir.'); };
    if (v === 'sent') {
      if (instant) { friend.visible = false; return go(); }
      say([[nm, 'Yukarıda seni bekleyeceğim.', 2400]]);
      walkTo(friend, [[-2, 46.6]], 1.3, () => { let y = 0; W.updaters.push((dt) => { if (y > 4) return; y += dt * .8; friend.position.y = harness.position.y = y; harness.position.y += 1.05; if (y > 4) { friend.visible = false; go(); } }); sfx.rumble({ x: -2, y: 3, z: 46.6 }, 4); });
    } else {
      if (instant) { friend.position.set(1.7, 0, 48.2); friend.rotation.y = Math.PI; return go(); }
      say([[nm, 'O hâlde kamerayı bana çevirme. Aşağıda kaydettiğin şey silinir.', 3800]]); walkTo(friend, [[1.7, 48.2]], 1.2, go);
    }
  }
  if (solved) finish(true);
  if (state.choices.companion) applyFriend(state.choices.companion, true);

  leaks([[7.2, 2, -Math.PI / 4], [-6.6, 30, -Math.PI / 2], [6.6, 39.6, Math.PI / 2], [-2.4, 49.2, 0]]);
  mist([[-5, .15, 15], [5, .1, 17], [-6, .2, 21], [6, .12, 23], [-3.5, .1, 25], [3.6, .15, 13.6], [0, .2, 21]], 2.4, 0x8fb0c0, .13);
  iceQuakes(7.8);
  climate(150, 'Soğuktan bayıldın. Su seni kıyıya bıraktı.');
  if (ac) { ambienceHum({ x: 0, y: 0, z: 20 }, [41, 61.7, 82.4], .03); ambienceWind(110, .04); every(5, () => sfx.drip({ x: Math.random() * 16 - 8, y: 0, z: 4 + Math.random() * 20 })); }
  return { spawn: solved ? [0, 40.2, Math.PI] : [0, 1.6, Math.PI], fog: [0x050c10, .048], ambient: [0x86aabd, .05], objective: 'Buzun altında bir göl. Ortasında bir yapı var.' };
}
