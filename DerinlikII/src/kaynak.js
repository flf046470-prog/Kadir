/* ================================================================ CHAPTER 5 — KAYNAK, and the six endings
   Down here the camcorder works the other way: whatever it films is erased. */
Object.assign(EVIDENCE, {
  unborn: { cat: 'Kayıtlar', title: 'Hiç doğmamış olanlar', text: 'Her biri olabilecek bir hayattı. İkinci Ses onların sesi. Kaydettikçe siliniyorlar; bu yüzden kaydedilmek istemiyorlar, anlatılmak istiyorlar.' },
});
CHOICES.eighth = ['ekin', 'hartmann', 'unborn'];
CHOICE_TEXT.eighth = { ekin: 'Cevabın: sekizinci kişi sendin.', hartmann: 'Cevabın: sekizinci kişi Hartmann\'dı.', unborn: 'Cevabın: sekizinci kişi hiç doğmadı.' };
CHOICES.film = ['erased']; CHOICES.source = ['seal', 'carry', 'enter'];
CHOICE_TEXT.film = { erased: 'Kaynak: yanındakini filme aldın. Artık yok.' };
CHOICE_TEXT.source = { seal: 'Son karar: ağ yeniden mühürlendi.', carry: 'Son karar: kaynağın sesi yüzeye çıktı.', enter: 'Son karar: kaynağa girdin.' };
const ENDINGS2 = {
  nobetci: ['SON', 'NÖBETÇİ', 'Beş mührü yeniden kapattın. Ağın bir bekçiye ihtiyacı vardı ve {0} halkanın içinde kaldı; elini bırakan sen değildin. Yukarı çıktığında fırtına durmuştu. Her gece 03.17\'de telsizin bir kez cızırdıyor. Cevap vermiyorsun, ama kapatmıyorsun da.'],
  muhur: ['SON', 'BEŞİNCİ MÜHÜR', 'Ağı yeniden kapattın ve bekçi olarak içeride kaldın. Buz kuyuyu bir haftada doldurdu. Kerguelen-78 haritalardan silindi. Beş kapı da artık yerinde duruyor ve arkasında adını bilen biri var.'],
  kayit01: ['SON', 'KAYIT 01', 'Kaynağın sesini banda aldın ve şefin kaydıyla birlikte yukarı taşıdın. Bu kez kimse montaj demedi: aynı ses, elli iki yıl arayla iki kasetteydi. Dört merkezin altı kazıldı ve kaybolanların adları tek tek okundu. İkinci Ses okunan her adla biraz daha sustu.'],
  cozulme: ['SON', 'ÇÖZÜLME', 'Kaynağın sesini banda aldın ve yukarı taşıdın. Asansör kafesi iki kişilik ağırlıkla çıktı. Şef yüzeyde seni bekliyordu; nefesi hâlâ buhar yapmıyordu. İlkbaharda buz bütün kıtada aynı gece çatladı.'],
  adsiz: ['SON', 'ADSIZ', 'Kaynağın içine girdin. Adını hiç söylememiştin; seni çağıracakları bir isim yoktu, o yüzden aralarına almaktan başka çareleri kalmadı. Milyonlarca hayatın hepsini bir kez gördün. Sonra ses ilk kez kendi kendine sustu, çünkü artık onu dinleyen biri vardı.'],
  dogum: ['SON', 'DOĞUM', 'Kaynağın içine girdin. Adını zaten biliyorlardı. Kerguelen-78\'in kapısından Ekin Yalın çıktı; gülümsedi, kameraya el salladı ve eve döndü. Annesi bir şey fark etmedi. Yalnızca aynalarda bir saniye geç kalıyor.'],
};
// the one ending the first game's ending rewrites
const MUHUR_BEKCI = 'Ağı yeniden kapattın ve bekçi olarak içeride kaldın. İlk değildin: halkanın öbür yanında, Paris\'ten beri aynı kapıyı tutan öteki Ekin vardı. Başını salladı. Beş kapıyı iki kişi tutuyorsunuz ve ikiniz de adınızı unutmuyorsunuz.';
// the mystery of the eighth, told after the ending when an answer was given at the source
const EIGHTH_TRUE = 'Sekizinci kişi sendin. Kaynak bir sesi zamanın iki yönüne birden verir: KAYIT 00\'ı 1977\'ye sen bıraktın, yıllar sonra seni buraya çağırsın diye.';
const EIGHTH_FALSE = 'Sekizinci kişinin adını yanlış söyledin. KAYIT 00\'ı kimin bıraktığını bir daha kimse sormadı.';
// after every ending: where the story goes on (DerinlikIII/DESIGN.md)
const NEXT_TAPE = 'KAYIT 02 · 03.17. Aynı gece beş yerden yeni bir sinyal geldi: Baykal, Taklamakan, Jirisan, Kii, Ladakh. Beşinde de aynı soru var: “Bizi kim uyandırdı?”';
const friendWithYou = (c) => c.companion === 'kept' && c.film !== 'erased';
/** Which ending the decisions lead to: the last one, and one decision made far earlier. */
function endingFor2(c) {
  switch (c.source) {
    case 'seal': return friendWithYou(c) ? 'nobetci' : 'muhur';
    case 'carry': return c.chief === 'tape' ? 'kayit01' : 'cozulme';
    case 'enter': return c.name === 'silent' ? 'adsiz' : 'dogum';
  }
  console.error('endingFor2: no final decision', c); return 'muhur';
}
const ENDING_CARDS = {
  nobetci: ['Halka döndü.', 'Beş ışık birden söndü.'], muhur: ['Halka döndü.', 'Kapı bu kez içeriden kapandı.'],
  kayit01: ['Bant dönüyor.', 'Yüzeye 3.712 metre.'], cozulme: ['Bant dönüyor.', 'Kafeste iki nefes. Biri buharsız.'],
  adsiz: ['Işık yoktu.', 'Ses de.'], dogum: ['“Ekin Yalın.”', '“Sıra bizde.”'],
};
function ending2(kind) {
  if (state.ended) return;
  state.ended = true; player.enabled = false; if (state.camRaised) toggleCam();
  try { localStorage.removeItem(SAVE_KEY); } catch (_) {}
  FX.emit('ending', kind); sfx.rumble(null, 3); sfx.whisper(null, 3, .3);
  $('fade').style.opacity = '1'; $('hud').hidden = true; $('touch').hidden = true; try { document.exitPointerLock(); } catch (_) {}
  ENDING_CARDS[kind].forEach((line, i) => later(2600 + i * 3400, () => card(`<span class="t">${line}</span>`, 2600)));
  later(2600 + 2 * 3400 + 800, () => {
    const [eyebrow, title, text] = ENDINGS2[kind], c = state.choices, p = past();
    $('endEyebrow').textContent = t(eyebrow); $('endTitle').textContent = t(title);
    $('endText').textContent = kind === 'muhur' && p === 'bekci' ? t(MUHUR_BEKCI) : tf(text, friendName());
    if (c.eighth) $('endText').textContent += ` ${t(c.eighth === 'ekin' ? EIGHTH_TRUE : EIGHTH_FALSE)}`;
    $('endStats').textContent = [tf('Süre {0} dk', Math.floor(state.time / 60)), `${friendName()}: ${t(c.companion === 'sent' ? 'yukarıda' : friendWithYou(c) ? 'yanında' : 'silindi')}`,
      `${t('Şef')}: ${t(c.chief === 'tape' ? 'kayıtta' : 'çözüldü')}`, `${t('Adın')}: ${t(c.name === 'silent' ? 'söylenmedi' : 'biliniyor')}`, ...(p ? [`${t('Önceki son')}: ${t(ENDINGS[p][1])}`] : [])].join(' · ');
    try { localStorage.setItem('derinlik2.legacy.v1', JSON.stringify({ ending: kind, past: past(), choices: { ...state.choices }, time: Math.round(state.time) })); } catch (_) { /* no storage: the third game asks */ }
    $('endNext').textContent = t(NEXT_TAPE);
    showTape(); $('end').hidden = false;
  });
}

function buildKaynak() {
  const ERASABLE_AWAY = (o) => { o.visible = false; const c = o.userData.collider; if (c) { c.min = [99, 0, 99]; c.max = [99, 0, 99]; } const i = W.occluders.indexOf(o); if (i >= 0) W.occluders.splice(i, 1); };
  /** Film `target` for secs and `victim` is gone, together with the oldest piece of evidence you brought down here. */
  function erasable(target, victim, secs, after) {
    victim.userData.dynamic = true;
    return camTarget(target, secs, () => {
      ERASABLE_AWAY(victim); if (target !== victim) ERASABLE_AWAY(target); sfx.static(.9, .14); sfx.whisper(null, 1.2, .2);
      const old = [...state.evidence].find((k) => k !== 'unborn' && !CLUES.includes(k));
      if (old) { state.evidence.delete(old); toast(`<b>Kanıt silindi</b>${EVIDENCE[old].title}`); }
      after && after();
    });
  }
  // 01 Sakarya's basement, remembered wrongly: the way on is bricked up
  room(-1.8, 1.8, 0, 9, 2.6, M.old, { floor: M.concrete, n: [{ c: 0, w: 1.6, h: 2.3 }] });
  bulb([0, 2.35, 3], 0xffd2a0, 1.2, 7); prop('chair', [-1.2, 0, 5.4], .8, { collide: true }); prop('crate', [1.25, 0, 2.2], .2, { collide: true });
  const brick = box([-.8, 0, 8.98], [.8, 2.3, 9.14], M.old);
  const word = decal(textTexture(t('KAYDETME'), { w: 512, h: 128, fg: '#c8bda4', font: '86px "IBM Plex Sans Condensed", sans-serif' }), 1.2, .3, [0, 1.5, 8.965], Math.PI);
  erasable(brick, brick, 1.5, () => { word.visible = false; state.checkpoint = [0, 7.6, Math.PI]; objective('Kamera burada kaydetmiyor, siliyor. Yola devam et.'); say([['Ekin', 'Kamera onu… sildi.', 2200]]); });
  zone([-1.8, 0, 3.4], [1.8, 3, 9], () => { objective('Yol örülmüş. Duvara kameradan bak.'); say([['İkinci Ses', 'Yukarıda gösterdiğin şey var olur. Burada gösterdiğin şey yok olur.', 3800]]); });

  // 02 Nevşehir's gallery: three who never were stand shoulder to shoulder in the way
  room(-1.8, 1.8, 9.4, 18, 2.6, M.tuff, { s: [{ c: 0, w: 1.6, h: 2.3 }], n: [{ c: 0, w: 1.8, h: 2.3 }] });
  torchLight([-1.55, 1.7, 12.5], 0xff9a4a, 1.6, 6); prop('sconce', [-1.62, 1.58, 12.5], Math.PI / 2);
  const LINES = ['Adı Defne olacaktı. Denizi sevecekti.', 'Adı Mert olacaktı. Sana hiç rastlamayacaktı.', 'Onun adı da Ekin olacaktı.'];
  let gone = 0;
  [-.62, 0, .62].forEach((x) => {
    const f = person('unborn', x, 17.6, 0); f.userData.collider = { min: [x - .3, 0, 17.4], max: [x + .3, 2, 17.8] }; W.colliders.push(f.userData.collider);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(.56, 1.8, .4), new THREE.MeshBasicMaterial({ visible: false })); plate.position.set(x, .9, 17.55); W.group.add(plate);
    erasable(plate, f, 1.2, () => { say([['İkinci Ses', LINES[gone++], 2800]]); if (gone === 3) { addEvidence('unborn'); state.checkpoint = [0, 16, Math.PI]; objective('Yol açık.'); } });
  });
  zone([-1.8, 0, 12], [1.8, 3, 17], () => objective('Yolu kesiyorlar. Onları filme almadan geçemezsin.'));

  // 03 SIFIR-17's hall: they come while the camcorder is down, and stop while it is raised
  room(-6, 6, 18.4, 32, 3, M.soviet, { floor: M.tile, s: [{ c: 0, w: 1.8, h: 2.3 }], n: [{ c: 0, w: 1.6, h: 2.3 }] });
  bulb([0, 2.7, 21], 0xd8f0e0, .9, 8); bulb([-3.4, 2.7, 28], 0xd8f0e0, .8, 7); heater(5.5, 25.4, { rot: -Math.PI / 2 });
  for (const [x, z] of [[-2.6, 23.4], [2.6, 26.6], [-2.2, 29.4]]) box([x - .8, 0, z - .2], [x + .8, 1.9, z + .2], M.metal);
  const comers = [[-4.8, 24.8], [4.6, 29.4], [0, 27.6]].map(([x, z]) => {
    const f = person('unborn', x, z, 0), plate = new THREE.Mesh(new THREE.BoxGeometry(.7, 1.8, .7), new THREE.MeshBasicMaterial({ visible: false })); plate.position.y = .9; f.add(plate);
    const c = { f, x, z, x0: x, z0: z, dead: false }; erasable(plate, f, 1.3, () => { c.dead = true; }); return c;
  });
  onRespawn(() => { for (const c of comers) if (!c.dead) { c.x = c.x0; c.z = c.z0; c.f.position.set(c.x, 0, c.z); } });
  W.updaters.push((dt) => {
    if (DEBUG.enemyOff || state.camRaised || state.transit || !player.enabled || player.z < 18.6 || player.z > 31.8) return;
    for (const c of comers) {
      if (c.dead) continue;
      const dx = player.x - c.x, dz = player.z - c.z, d = Math.hypot(dx, dz) || 1;
      [c.x, c.z] = resolve(c.x + dx / d * .95 * dt, c.z + dz / d * .95 * dt, 1.8, .26); c.f.position.set(c.x, 0, c.z); c.f.rotation.y = Math.atan2(-dx, -dz);
      if (d < .72) { FX.emit('catch', c); respawn('Sana dokundu. Bir an için hiç var olmadın.'); return; }
    }
  });
  zone([-2, 0, 18.6], [2, 3, 20.4], () => { state.checkpoint = [0, 18.9, Math.PI]; objective('Kamera kalkıkken duruyorlar. Sil ya da aralarından geç. Pil sınırlı.'); say([['İkinci Ses', 'Bizi silme. Bizi anlat.', 2600]]); });

  // 04 the source: x -8..8, z 32.4..48
  room(-8, 8, 32.4, 48, 7, M.ossuary, { floor: M.slab, ceil: M.lime, s: [{ c: 0, w: 1.6, h: 2.3 }] });
  const core = new THREE.Group(); core.position.set(0, 3, 43.4); W.group.add(core);
  // black at its middle, veined, burning only at its edge
  const heartMat = new THREE.ShaderMaterial({ uniforms: { uT: { value: 0 }, uBeat: { value: 0 } },
    vertexShader: 'varying vec3 vP, vV, vN; void main() { vP = position; vN = normalMatrix * normalize(position); vec4 m = modelViewMatrix * vec4(position, 1.); vV = -m.xyz; gl_Position = projectionMatrix * m; }',
    fragmentShader: `uniform float uT, uBeat; varying vec3 vP, vV, vN;
      float w(vec3 p) { return sin(p.x * 2.3 + sin(p.y * 3.1 + uT * .4) * 1.4) * sin(p.y * 2.9 - uT * .3 + sin(p.z * 2.7) * 1.3) * sin(p.z * 3.3 + sin(p.x * 2.1 - uT * .2)); }
      void main() {
        float rim = pow(1. - abs(dot(normalize(vN), normalize(vV))), 3.), n = w(vP * 1.4) + .5 * w(vP * 3.7 + 4.), vein = pow(1. - min(1., abs(n) * 5.), 4.);
        vec3 c = vec3(.004, .006, .009) + vec3(.16, .5, .85) * rim * (.7 + uBeat) + vec3(.35, .75, 1.) * vein * (.12 + .7 * uBeat) * (1. - rim);
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  const heart = new THREE.Mesh(new THREE.IcosahedronGeometry(1.5, 5), heartMat); core.add(heart);
  const base = heart.geometry.attributes.position.array.slice();
  const halos = [2.1, 2.55, 3.0].map((r, i) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, .035, 8, 96), new THREE.MeshStandardMaterial({ color: 0x2c2b28, roughness: .6, emissive: 0x6fc4ff, emissiveIntensity: .5 })); m.rotation.set(i * .7, i * 1.1, 0); core.add(m); return m; });
  const glow = new THREE.PointLight(0x6fc4ff, 2.2 * LUX, 15, 2); core.add(glow);
  W.updaters.push((dt) => {
    const beat = Math.pow(Math.max(0, Math.sin(simTime * 1.7)), 6); glow.intensity = (1.8 + beat * 1.6) * LUX; heartMat.uniforms.uT.value = simTime; heartMat.uniforms.uBeat.value = beat;
    halos.forEach((h, i) => { h.rotation.x += dt * (.12 + i * .05); h.rotation.y += dt * (.09 - i * .04); });
    if (Math.abs(player.z - 43) > 14) return;   // the surface breathes only while it can be seen
    const a = heart.geometry.attributes.position.array;
    for (let i = 0; i < a.length; i += 3) { const x = base[i], y = base[i + 1], z = base[i + 2], k = 1 + .05 * Math.sin(x * 3.1 + simTime * 1.3) * Math.sin(y * 2.7 - simTime) + .03 * Math.sin(z * 5 + simTime * 2.1) + beat * .03; a[i] = x * k; a[i + 1] = y * k; a[i + 2] = z * k; }
    heart.geometry.attributes.position.needsUpdate = true;
  });
  W.colliders.push({ min: [-1.3, 0, 42.1], max: [1.3, 6, 44.7] });
  for (let i = 0; i < 14; i++) { const a = Math.PI * (.08 + i / 13 * .84), f = onlyThroughCamera(lookFigure('unborn')); f.position.set(Math.cos(a) * 6.6, 0, 40.2 + Math.sin(a) * 6.4); f.rotation.y = Math.atan2(f.position.x, f.position.z - 43.4); W.group.add(f); }
  const table = (x, label, mats) => {
    mats.forEach((m, i) => box([x - .5, i * .25, 38.2], [x + .5, (i + 1) * .25, 38.9], m, { tile: .8 }));
    decal(textTexture(t(label), { w: 512, h: 128, fg: '#e8e2d4', bg: '#12100e', font: '64px VT323, monospace' }), .8, .2, [x, .82, 38.19], Math.PI);
  };
  table(-4, 'MÜHÜRLE', [M.old, M.tuff, M.concrete, M.lime]); table(4, 'BANDA AL', [M.metal, M.metal, M.metal, M.metal]); prop('recorder', [4, 1, 38.55], 0);
  let told = false;
  // who was the eighth? three names in stone: film the two that are wrong, and the one left standing is the answer
  if (CLUES.filter((k) => state.evidence.has(k)).length >= 2 && !state.choices.eighth) {
    const left = new Set(CHOICES.eighth);
    [['hartmann', 'HARTMANN', 34], ['ekin', 'E. YALIN', 35.2], ['unborn', 'DOĞMAMIŞ BİRİ', 36.4]].forEach(([id, name, z]) => {
      const stone = box([-7.95, 0, z - .42], [-7.65, 1.9, z + .42], M.slab); stone.userData.dynamic = true;
      const label = decal(textTexture(name, { w: 512, h: 128, fg: '#0c0a08', bg: '#8d8371', font: '72px VT323, monospace' }), .76, .19, [-7.64, 1.45, z], Math.PI / 2);
      camTarget(hitPlane(.8, 1.8, [-7.55, .95, z], Math.PI / 2), 1.3, () => {
        ERASABLE_AWAY(stone); label.visible = false; sfx.static(.8, .12); left.delete(id); if (left.size > 1) return;
        const [answer] = left; choose('eighth', answer); raiseEcho(); if (told) objective('Üç yol var: ağı mühürle, sesi yukarı taşı ya da kaynağa gir.');
      }, { when: () => left.size > 1 });
    });
    zone([-8, 0, 33], [-3.8, 4, 37.6], () => say([['İkinci Ses', 'Sekizinci kimdi? Burada adlar da silinir.', 3200]]).then(() => { if (left.size > 1) objective('Üç ad var. Yanlış iki adı filme al; kalan ad cevabın olur.'); }));
  }
  bulb([-4, 3.4, 37.4], 0xffd8a8, 1, 6, { shade: false }); bulb([4, 3.4, 37.4], 0xffd8a8, 1, 6, { shade: false });
  const finish = (v) => { if (choose('source', v)) ending2(endingFor2(state.choices)); };
  addInteract(hitPlane(1.2, 1.2, [-4, .7, 38.12], Math.PI), confirmChoice('source', 'Ağı yeniden mühürle · biri içeride kalacak', () => finish('seal'), { tag: 'src:seal', enabled: () => told }));
  addInteract(hitPlane(1.2, 1.2, [4, .7, 38.12], Math.PI), confirmChoice('source', 'Kaynağın sesini banda al ve yukarı taşı', () => finish('carry'), { tag: 'src:carry', enabled: () => told }));
  addInteract(hitPlane(2.6, 3.4, [0, 1.7, 42.0], Math.PI), confirmChoice('source', 'Kaynağın içine gir', () => finish('enter'), { tag: 'src:enter', enabled: () => told }));
  // the companion, if you kept them: do not film them
  if (friendWithYou(state.choices)) {
    const f = person(world().friend, 1.8, 35.4, Math.PI * .9), plate = new THREE.Mesh(new THREE.BoxGeometry(.6, 1.75, .5), new THREE.MeshBasicMaterial({ visible: false })); plate.position.y = .88; f.add(plate);
    let near = false;
    erasable(plate, f, 2.4, () => { choose('film', 'erased'); say([['Ekin', 'Hayır. Hayır, hayır…', 2600]]); });
    W.updaters.push(() => { if (near || state.dwell < .8 || state.dwellTarget?.mesh !== plate) return; near = true; say([[friendName(), 'Ekin, kamerayı indir!', 1600]]); });
  }
  camTarget((() => { const m = new THREE.Mesh(new THREE.SphereGeometry(1.7, 12, 8), new THREE.MeshBasicMaterial({ visible: false })); m.position.copy(core.position); W.group.add(m); return m; })(), 4, () => {
    raiseEcho(); if (state.camRaised) toggleCam(); body.battery = Math.min(body.battery, 12); say([['İkinci Ses', 'Beni silemezsin. Ben zaten hiç olmadım.', 3200]]);
  });
  zone([-8, 0, 33.4], [8, 7, 37], () => {
    state.checkpoint = [0, 33.6, Math.PI];
    say([['İkinci Ses', 'Kaynak bu. Doğmamış her hayatın sesi.', 3000], ['İkinci Ses', 'Atalarınız bizi buraya hapsetti, çünkü bizi duyan kendi hayatından vazgeçiyordu.', 4400],
      ...(friendWithYou(state.choices) ? [[friendName(), 'Hangisini seçersen seç, yanındayım.', 2600]] : [['Ekin', 'Üç yol var. Hiçbirinden aynı insan çıkmaz.', 3000]])])
      .then(() => { told = true; objective('Üç yol var: ağı mühürle, sesi yukarı taşı ya da kaynağa gir.'); });
  });
  if (ac) { ambienceHum({ x: 0, y: 3, z: 43 }, [33, 49.5, 66.2], .05); every(3.7, () => sfx.steps({ x: 0, y: 3, z: 43.4 }, 2, .28)); }
  return { spawn: [0, 1.4, Math.PI], fog: [0x0c0b0b, .05], ambient: [0xb8b0a8, .05], objective: 'Burası Sakarya. Ama Sakarya burada değil.' };
}
