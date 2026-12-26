/* ================================================================ DERİNLİK: Üçleme — packs, modes and records (DerinlikUcleme/make.py puts this into each of the three games)
   Every pack is one durable purchase of its own (PACKS below), bought through the same store as the full game: Meta's Digital
   Goods API on a headset, StoreKit on an iPhone (app.js stands in for the same API there). Prices come from the store and are
   never written here. No pack makes the game easier or holds a piece of the story. */
{
const PACKS = window.DL_PACKS;   // src/app.js: the main menu sells the same list
for (const [l, d] of Object.entries(I18N_MORE)) I18N_DATA[l] = { ...d, ...I18N_DATA[l] };
for (const l of Object.keys(I18N_DATA)) if (l !== 'en') I18N_DATA[l] = { ...I18N_DATA.en, ...I18N_DATA[l] };   // a line a language lacks is shown in English, not in Turkish
const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* no storage: this run only */ } };
const packs = { owned: new Set(readJSON('derinlik.packs.v1', [])), price: {}, set: { light: 0, body: 0, view: 0, mood: 0, nightmare: false, trial: false, explore: false, ...readJSON('derinlik.look.v1', {}) } };
const owns = (sku) => packs.owned.has(sku), usable = (sku) => owns(sku) && !(PACKS[sku].flat && FX.xr && FX.xr.on);
async function packsCheck() {
  const s = await shopService(); if (!s) return;
  try {
    const mine = (await s.listPurchases()).map((p) => p.itemId); shopOwned(mine.includes(FULL_SKU));
    packs.owned = new Set(mine.filter((k) => PACKS[k])); writeJSON('derinlik.packs.v1', [...packs.owned]); applyLook(); paintMenu();
    for (const d of await s.getDetails([FULL_SKU, ...Object.keys(PACKS)])) if (d.price) packs.price[d.itemId] = new Intl.NumberFormat(lang, { style: 'currency', currency: d.price.currency }).format(Number(d.price.value));
    paintMenu();
  } catch (e) { console.warn('store', e); }
}
let buying = false;
async function packBuy(sku) {
  if (buying || owns(sku)) return; buying = true;
  try {
    const req = new PaymentRequest([{ supportedMethods: BILLING, data: { sku } }], { total: { label: 'Total', amount: { currency: 'USD', value: '0' } } });
    const res = await req.show(); await res.complete('success');
    if (sku === FULL_SKU) shopOwned(true); else { packs.owned.add(sku); writeJSON('derinlik.packs.v1', [...packs.owned]); }
    toast(t('Satın alındı'));
  } catch (e) { console.warn('store', e); toast(t('Satın alma tamamlanmadı.')); }
  buying = false; applyLook(); paintMenu();
}

/* ---------------------------------------------------------------- looks: the torch, the camcorder, the viewfinder, the night */
const LIGHTS = [0xfff1dc, 0xffb45a, 0xa9d4ff, 0xff5a48, 0xb48cff, 0x9dffb0], BODIES = [null, 0xd9ceb4, 0x8a4326, 0x5d6b3c, 0xc9a13b], VIEWS = ['#f3f1ea', '#ffb84d', '#8dff9a', '#ff6a5c', '#8fd0ff'];
const MOODS = [null, { fog: 0x2a0606, amb: 0xff6a55, k: 1.1, d: 1 }, { fog: 0x050d22, amb: 0x6f9dff, k: 1.25, d: 1 }, { fog: 0x4a4c4e, amb: 0xc8d0d4, k: 1.1, d: 2.1 }, { fog: 0x14120e, amb: 0xe8dcc0, k: 1.7, d: .8 }];
const bodyBase = new Map(); let nightBase = null, exploring = false;
function applyLook() {
  const s = packs.set, gear = usable('derinlik_gear');
  const c = LIGHTS[gear ? s.light : 0] ?? LIGHTS[0]; torch.color.setHex(c); if (typeof COOL !== 'undefined' && COOL) COOL.setHex(c);   // COOL: the sequels' own torch colour
  if (handCam.obj) handCam.obj.traverse((m) => {
    if (!m.isMesh || !m.material.color || (m.material.emissive && m.material.emissive.getHex())) return;
    if (!bodyBase.has(m.material)) bodyBase.set(m.material, m.material.color.clone());
    const base = bodyBase.get(m.material), paint = BODIES[gear ? s.body : 0]; m.material.color.copy(base);
    if (paint != null) { const l = Math.max(base.r, base.g, base.b); if (l < .5) m.material.color.setHex(paint).multiplyScalar(.28 + l); }
  });
  const v = VIEWS[gear ? s.view : 0] ?? VIEWS[0]; $('cam').style.color = v; if (FX.xr) FX.xr.parts.camFrame.material.color.set(gear && s.view ? v : '#ffffff');
  if (nightBase) {
    const m = usable('derinlik_mood') ? MOODS[s.mood] : null;
    scene.fog.color.copy(nightBase.fog); scene.background.copy(nightBase.bg); scene.fog.density = nightBase.d; ambient.color.copy(nightBase.amb); ambient.intensity = nightBase.ai;
    if (m) { scene.fog.color.lerp(new THREE.Color(m.fog), .8); scene.background.lerp(new THREE.Color(m.fog), .8).multiplyScalar(.6); scene.fog.density *= m.d; ambient.color.lerp(new THREE.Color(m.amb), .75); ambient.intensity *= m.k; }
  }
  if (s.explore !== exploring) { exploring = s.explore; DEBUG.enemyOff = exploring; }
}
FX.on('init', () => applyLook());
FX.on('chapter', () => { nightBase = { fog: scene.fog.color.clone(), bg: scene.background.clone(), d: scene.fog.density, amb: ambient.color.clone(), ai: ambient.intensity }; applyLook(); });
FX.on('draw', () => { if (FX.xr && FX.xr.on && torch.visible) FX.xr.parts.torchBody.getObjectByName('lens').material.color.copy(torch.color); });
function setLook(k, v) { packs.set[k] = v; writeJSON('derinlik.look.v1', packs.set); applyLook(); paintMenu(); }

/* ---------------------------------------------------------------- modes: nightmare, time trial; the run's own facts (caught, torch) */
const GAME_KEY = SAVE_KEY.split('.')[0], run = { t: 0, caught: 0, torch: false, start: null };   // derinlik, derinlik2, derinlik3
const nightmare = () => usable('derinlik_nightmare') && packs.set.nightmare && !packs.set.explore, trial = () => usable('derinlik_trial') && packs.set.trial;
const runState = () => ({ v: 2, chapter: state.chapter, evidence: [...state.evidence], seals: [...state.seals], echo: state.echo, time: Math.round(state.time), choices: { ...state.choices } });
FX.on('chapter', (i) => {
  Object.assign(run, { t: 0, caught: 0, torch: torch.visible, start: runState() });
  if (state.started) { const all = readJSON(`${GAME_KEY}.chapters.v1`, {}); all[i] = run.start; writeJSON(`${GAME_KEY}.chapters.v1`, all); }
});
FX.on('torch', (on) => { if (on) run.torch = true; });
FX.on('catch', () => { run.caught++; });
FX.on('respawn', () => {   // every way of falling ends here, being caught or not; in nightmare mode the chapter starts again as it was entered
  if (!nightmare() || !run.start) return;
  const s = run.start; state.evidence = new Set(s.evidence); state.seals = new Set(s.seals); state.choices = { ...s.choices }; state.echo = s.echo; raiseEcho(0);
  buildChapter(s.chapter); state.transit = true;
});
FX.on('frame', (dt) => {
  if (!player.enabled || state.ended) return; run.t += dt;
  if (enemy && !enemy.wild && nightmare()) {
    const e = enemy, up = e.update, see = e.canSee; e.wild = true;
    e.update = function (d) { up.call(e, nightmare() ? d * 1.35 : d); };
    if (see) e.canSee = function () { if (!nightmare()) return see.call(e); const k = state.echo; state.echo = k + 9; const r = see.call(e); state.echo = k; return r; };
  }
});
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor(s * 10 % 10)}`;
const clockEl = document.createElement('div'); clockEl.id = 'trial'; clockEl.hidden = true; $('hud').append(clockEl);
FX.on('draw', () => { const on = trial(); if (clockEl.hidden === on) clockEl.hidden = !on; if (on) { const b = readJSON(`${GAME_KEY}.best.v1`, {})[state.chapter]; clockEl.textContent = clock(run.t) + (b ? ` / ${clock(b)}` : ''); } });
/* a finished chapter: the record and the badges */
const BADGES = { door: 'İlk kapıdan geç.', end1: 'Birinci oyunda bir sona ulaş.', end2: 'İkinci oyunda bir sona ulaş.', end3: 'Üçüncü oyunda bir sona ulaş.', tapes: 'Beş gizli kaseti bul.', ticket: 'Trende biletini zımbalat.', unseen: 'Bir bölümü hiç yakalanmadan bitir.', dark: 'Bir bölümü feneri hiç açmadan bitir.', evidence: 'Otuz kanıt topla.', nightmare: 'Bir bölümü kâbus modunda bitir.' };
function badge(k) { const b = readJSON('derinlik.badges.v1', {}); if (b[k]) return; b[k] = Date.now(); writeJSON('derinlik.badges.v1', b); setTimeout(() => toast(`<b>${t('Başarımlar')}</b>${t(BADGES[k])}`), 7000); }   // wall-clock: the next chapter clears the game's own timers
function finished() {
  badge('door'); if (!run.caught && !packs.set.explore) badge('unseen'); if (!run.torch) badge('dark'); if (nightmare()) badge('nightmare');
  if (trial() && !packs.set.explore) { const all = readJSON(`${GAME_KEY}.best.v1`, {}), i = state.chapter; if (!all[i] || run.t < all[i]) { all[i] = +run.t.toFixed(1); writeJSON(`${GAME_KEY}.best.v1`, all); toast(`<b>${t('Yeni rekor')}</b>${clock(run.t)}`); } }
}
FX.on('transit', finished);
FX.on('ending', () => { finished(); badge({ derinlik: 'end1', derinlik2: 'end2', derinlik3: 'end3' }[GAME_KEY]); });
let seen = 0;
FX.on('frame', () => {
  if (state.evidence.size === seen) return;
  if (state.evidence.size > seen) { const all = new Set(readJSON('derinlik.found.v1', [])); for (const k of state.evidence) all.add(`${GAME_KEY}:${k}`); writeJSON('derinlik.found.v1', [...all]); if (all.size >= 30) badge('evidence'); if (state.evidence.has('punched')) badge('ticket'); if ([1, 2, 3, 4, 5].every((n) => state.evidence.has(`tape${n}`))) badge('tapes'); }
  seen = state.evidence.size;
});

/* ---------------------------------------------------------------- photo mode (flat screens): the game stands still, the lens is free */
const GREY = [.2126, .7152, .0722], mix3 = (a, r, g, b) => [r, g, b].map((k, i) => [0, 1, 2].map((j) => (i === j ? 1 - a : 0) * k + a * GREY[j] * k));
const FILTERS = [mix3(0, 1, 1, 1), mix3(1, 1.1, 1.1, 1.1), mix3(.85, 1.25, 1.02, .74), mix3(.8, .72, 1.3, .8), mix3(.9, 1.5, .55, .5), mix3(.5, .8, 1, 1.35)];
const photo = { on: false, f: 0, drag: null, keep: null };
const photoBar = document.createElement('div'); photoBar.id = 'photo'; photoBar.hidden = true; document.body.append(photoBar);
photoBar.innerHTML = `<svg width="0" height="0" aria-hidden="true">${FILTERS.map((m, i) => `<filter id="pf${i}" color-interpolation-filters="sRGB"><feColorMatrix values="${m.map((r) => `${r.map((v) => v.toFixed(3)).join(' ')} 0 0`).join(' ')} 0 0 0 1 0"/></filter>`).join('')}</svg><div class="fs"></div><button type="button" class="go" data-p="save"></button><button type="button" class="go ghost" data-p="out"></button>`;
function photoMode(on) {
  if (on === photo.on || (on && (!usable('derinlik_photo') || !state.started || state.ended))) return; photo.on = on;
  document.body.classList.toggle('photo', on); photoBar.hidden = !on; DEBUG.noViewModel = on;
  if (on) {
    if (state.camRaised) toggleCam(); paused = true; $('paused').hidden = true; photo.f = 0;
    photo.keep = { p: camera.position.clone(), r: camera.rotation.clone(), x: player.x, z: player.z }; photo.yaw = player.yaw; photo.pitch = player.pitch; photo.at = camera.position.clone();
    photoBar.querySelector('[data-p=save]').textContent = t('Kaydet'); photoBar.querySelector('[data-p=out]').textContent = t('Geri');
    photoBar.querySelector('.fs').innerHTML = FILTERS.map((_, i) => `<button type="button" data-f="${i}" aria-label="${i + 1}">${i + 1}</button>`).join('');
  } else { camera.position.copy(photo.keep.p); camera.rotation.copy(photo.keep.r); setPaused(true); }
  photoFilter(0);
}
function photoFilter(i) { photo.f = i; canvas.style.filter = photo.on && i ? `url(#pf${i})` : ''; for (const b of photoBar.querySelectorAll('[data-f]')) b.classList.toggle('on', +b.dataset.f === i); }
FX.on('draw', (dt) => {
  if (!photo.on) return;
  const k = (a, b) => (keys.has(a) || keys.has(b) ? 1 : 0), mx = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + touch.mx, mz = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') + touch.mz, s = Math.sin(photo.yaw), c = Math.cos(photo.yaw), v = 1.6 * Math.min(dt, .05);
  let [x, z] = resolve(photo.at.x + (-s * mz + c * mx) * v, photo.at.z + (-c * mz - s * mx) * v, 1.7, .22);
  const dx = x - photo.keep.x, dz = z - photo.keep.z, d = Math.hypot(dx, dz); if (d > 4) { x = photo.keep.x + dx / d * 4; z = photo.keep.z + dz / d * 4; }
  photo.at.set(x, clamp(photo.at.y + (k('KeyE', 'PageUp') - k('KeyQ', 'PageDown')) * v, .35, 2.1), z);
  camera.position.copy(photo.at); camera.rotation.set(photo.pitch, photo.yaw, 0);
});
canvas.addEventListener('pointerdown', (e) => { if (photo.on && !(isTouch && e.clientX < innerWidth * .3)) photo.drag = [e.pointerId, e.clientX, e.clientY]; });
addEventListener('pointermove', (e) => { const g = photo.drag; if (!photo.on || !g || g[0] !== e.pointerId) return; photo.yaw -= (e.clientX - g[1]) * .004; photo.pitch = clamp(photo.pitch - (e.clientY - g[2]) * .004, -1.4, 1.4); g[1] = e.clientX; g[2] = e.clientY; });
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { photo.drag = null; });
function photoShot() {
  draw(0); const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(canvas, 0, 0);
  if (photo.f) { const m = FILTERS[photo.f], im = g.getImageData(0, 0, c.width, c.height), a = im.data; for (let i = 0; i < a.length; i += 4) { const r = a[i], q = a[i + 1], b = a[i + 2]; for (let j = 0; j < 3; j++) a[i + j] = m[j][0] * r + m[j][1] * q + m[j][2] * b; } g.putImageData(im, 0, 0); }
  return c;
}
const giveImage = (c, name) => { if (window.dlApp?.saveImage) return window.dlApp.saveImage(c.toDataURL('image/jpeg', .92), name); const a = document.createElement('a'); a.href = c.toDataURL('image/jpeg', .92); a.download = name; document.body.append(a); a.click(); a.remove(); };
photoBar.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.f) photoFilter(+b.dataset.f); else if (b.dataset.p === 'save') { sfx.click(); giveImage(photoShot(), 'derinlik.jpg'); } else photoMode(false); });
addEventListener('keydown', (e) => { if (photo.on && e.code === 'Escape') { e.stopImmediatePropagation(); photoMode(false); } }, true);
$('tapeSave').addEventListener('click', (e) => { if (window.dlApp?.saveImage) { e.stopImmediatePropagation(); giveImage(tapeSheet(), 'derinlik-tape.jpg'); } }, true);   // a WKWebView has no downloads

/* ---------------------------------------------------------------- the pause menu's part: what you own, what you can buy */
const hex = (n) => (typeof n === 'string' ? n : `#${n.toString(16).padStart(6, '0')}`);
const packBox = document.createElement('div'); packBox.id = 'packs'; $('paused').querySelector('.settings').after(packBox);
const swatches = (key, list) => `<span class="sw">${list.map((c, i) => `<button type="button" data-set="${key}" data-v="${i}" class="${packs.set[key] === i ? 'on' : ''}" aria-label="${i + 1}" style="--c:${c == null ? '#26272a' : hex(c)}"></button>`).join('')}</span>`;
const check = (key, label) => `<label><input type="checkbox" data-mode="${key}" ${packs.set[key] ? 'checked' : ''}> ${t(label)}</label>`;
function paintMenu() {
  const store = 'getDigitalGoodsService' in window, rows = [`<div class="pk"><div><b>${check('explore', 'Keşif modu')}</b><small>${t('Seni kimse kovalamaz. Hikâye ve bulmacalar aynı kalır.')}</small></div></div>`];
  for (const [sku, p] of Object.entries(PACKS)) {
    const own = owns(sku);
    const use = !own ? '' : sku === 'derinlik_gear' ? `<div class="opt">${t('Fener ışığı')} ${swatches('light', LIGHTS)}</div><div class="opt">${t('Kamera gövdesi')} ${swatches('body', BODIES)}</div><div class="opt">${t('Vizör rengi')} ${swatches('view', VIEWS)}</div>`
      : sku === 'derinlik_mood' ? `<div class="opt">${swatches('mood', MOODS.map((m) => (m ? m.amb : null)))}</div>` : sku === 'derinlik_photo' ? `<button type="button" class="buy" data-photo>${t('Fotoğraf modu')}</button>`
        : check(sku === 'derinlik_trial' ? 'trial' : 'nightmare', p.name);
    rows.push(`<div class="pk${own ? ' own' : ''}"><div><b>${t(p.name)}</b><small>${t(p.text)}</small>${use}</div>${own ? '' : store ? `<button type="button" class="buy" data-buy="${sku}">${packs.price[sku] || t('Satın al')}</button>` : ''}</div>`);
  }
  packBox.innerHTML = rows.join('');
}
packBox.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.buy) packBuy(b.dataset.buy); else if (b.dataset.set) setLook(b.dataset.set, +b.dataset.v); else if ('photo' in b.dataset) photoMode(true); });
packBox.addEventListener('change', (e) => { const k = e.target.dataset.mode; if (k) setLook(k, e.target.checked); });

/* ---------------------------------------------------------------- the way between the games */
const PAGES = { derinlik: 'g1.html', derinlik2: 'g2.html', derinlik3: 'g3.html' }, NEXT = { derinlik: 'g2.html', derinlik2: 'g3.html' }, HOME = window.DL_HOME || 'index.html';
const navButton = (row, label, fn, ghost = true) => { const b = document.createElement('button'); b.type = 'button'; b.className = `go${ghost ? ' ghost' : ''}`; b.dataset.label = label; b.textContent = t(label); b.addEventListener('click', fn); row.append(b); return b; };
for (const id of ['start', 'paused', 'end']) navButton($(id).querySelector(':scope > .screen-inner > .row:last-of-type') || $(id).querySelector('.row'), 'Ana menü', () => { location.href = HOME; });
const nextBtn = NEXT[GAME_KEY] ? navButton($('end').querySelector(':scope > .screen-inner > .row:last-of-type'), 'Sonraki oyun', () => { location.href = NEXT[GAME_KEY]; }, false) : null; if (nextBtn) nextBtn.hidden = true;
FX.on('ending', () => { if (nextBtn) nextBtn.hidden = LOCK && !shop.owned; });
const rtl = () => { const r = /^(ar|he|fa|ur)$/.test(lang); for (const id of ['start', 'paused', 'end', 'reader', 'archive', 'subs', 'toast', 'card', 'objective', 'prompt']) $(id).dir = r ? 'rtl' : 'ltr'; };
FX.on('lang', () => { rtl(); paintMenu(); for (const b of document.querySelectorAll('button[data-label]')) b.textContent = t(b.dataset.label); }); rtl(); paintMenu(); packsCheck();
addEventListener('dl-owned', packsCheck);   // a purchase that arrived later (approved by a parent, made on another device)
try { localStorage.setItem('derinlik.last.v1', PAGES[GAME_KEY]); } catch (_) { /* no storage */ }
if (GAME_KEY !== 'derinlik' && LOCK && !shop.owned) shopService().then(async (s) => { if (s) await shopCheck(); if (!shop.owned) location.replace(HOME); });   // the second and third game belong to the full version
{ // index.html?chapter: a chapter picked on the menu starts as it was first entered
  const m = /[?&]chapter=(\d+)/.exec(location.search), s = m && readJSON(`${GAME_KEY}.chapters.v1`, {})[m[1]];
  if (s && CHAPTERS[s.chapter] && !(LOCK && s.chapter >= 1 && !shop.owned)) { $('continueBtn').hidden = false; writeJSON(SAVE_KEY, s); $('continueBtn').textContent = tf('Devam et · Bölüm {0}', s.chapter + 1); }
}

/* ---------------------------------------------------------------- the same menu in a headset: X (left hand) opens it, the right stick moves, the right trigger picks */
if (FX.xr) {
  const vr = { on: false, i: 0, armed: true, x: false, items: [] }, X = FX.xr;
  const cycle = (key, n) => () => setLook(key, (packs.set[key] + 1) % n);
  const build = () => {
    const it = [[t('Devam et'), () => open(false)]], flag = (k) => t(packs.set[k] ? 'Açık' : 'Kapalı');
    it.push([`${t('Keşif modu')}: ${flag('explore')}`, () => setLook('explore', !packs.set.explore)]);
    if (LOCK && !shop.owned) it.push([`${t('Tam sürüm')} · ${packs.price[FULL_SKU] || t('Satın al')}`, () => packBuy(FULL_SKU)]);
    for (const [sku, p] of Object.entries(PACKS)) {
      if (p.flat) continue; if (!owns(sku)) { it.push([`${t(p.name)} · ${packs.price[sku] || t('Satın al')}`, () => packBuy(sku)]); continue; }
      if (sku === 'derinlik_gear') it.push([`${t('Fener ışığı')}: ${packs.set.light + 1}/${LIGHTS.length}`, cycle('light', LIGHTS.length)], [`${t('Kamera gövdesi')}: ${packs.set.body + 1}/${BODIES.length}`, cycle('body', BODIES.length)], [`${t('Vizör rengi')}: ${packs.set.view + 1}/${VIEWS.length}`, cycle('view', VIEWS.length)]);
      else if (sku === 'derinlik_mood') it.push([`${t('Atmosfer')}: ${packs.set.mood + 1}/${MOODS.length}`, cycle('mood', MOODS.length)]);
      else { const k = sku === 'derinlik_trial' ? 'trial' : 'nightmare'; it.push([`${t(p.name)}: ${flag(k)}`, () => setLook(k, !packs.set[k])]); }
    }
    if (shop.owned || !LOCK) for (const [g, page] of Object.entries(PAGES)) if (g !== GAME_KEY) it.push([{ derinlik: 'DERİNLİK', derinlik2: 'DERİNLİK II', derinlik3: 'DERİNLİK III' }[g], () => { location.href = page === 'g1.html' && window.DL_HOME ? 'index.html' : page; }]);
    return it;
  };
  const el = $('toast');
  function show() { vr.items = build(); vr.i = Math.min(vr.i, vr.items.length - 1); const from = clamp(vr.i - 4, 0, Math.max(0, vr.items.length - 9)); clearTimeout(toastTimer); el.innerHTML = vr.items.slice(from, from + 9).map(([l], k) => `<div>${from + k === vr.i ? '▶ ' : '   '}${l}</div>`).join(''); el.classList.add('show'); }
  function open(on) { if (on && (!X.on || !state.started || state.ended || state.transit || shop.offer || state.reading)) return; vr.on = on; vr.i = 0; paused = on; if (on) { sfx.click(); show(); } else el.classList.remove('show'); }
  X.menu = { vr, open, show };
  FX.on('draw', () => {
    if (!X.on) { if (vr.on) open(false); return; }
    const L = X.parts.hand('left'), R = X.parts.hand('right'), x = !!L?.gamepad?.buttons[4]?.pressed; if (x && !vr.x) open(!vr.on); vr.x = x;
    if (!vr.on) return;
    const a = R?.gamepad?.axes, y = a ? a[3] ?? a[1] ?? 0 : 0; if (Math.abs(y) < .3) vr.armed = true; else if (vr.armed && Math.abs(y) > .7) { vr.armed = false; vr.i = (vr.i + Math.sign(y) + vr.items.length) % vr.items.length; }
    if (!buying) show();
  });
  for (const i of [0, 1]) renderer.xr.getController(i).addEventListener('select', () => { if (vr.on && X.parts.hand('right')?.i === i) { sfx.click(); vr.items[vr.i][1](); if (vr.on) show(); } });   // 'select' is a user activation: the store may open its dialog
  FX.on('build', () => { if (X.on && !vr.told) { vr.told = true; later(9000, () => toast(t('Menü: sol eldeki X düğmesi'), 6000)); } });
}
window.__passes = { packs, PACKS, run, photo, photoMode, photoFilter, photoShot, packBuy, setLook, nightmare, trial, paintMenu, applyLook };
}
