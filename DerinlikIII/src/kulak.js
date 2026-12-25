/* ================================================================ DERİNLİK III — "Kulak ver": stand still, hold R, and see where sounds come from; and the looks of each place */
/** Sound sources worth hearing: { x, z, kind: 'threat' | 'clue' }; a chapter adds functions that return one or null. */
const heard = []; FX.on('reset', () => { heard.length = 0; });
const ear = { on: false, k: 0, hold: false };
const earEl = document.createElement('canvas'); earEl.id = 'ear'; earEl.width = earEl.height = 420; earEl.setAttribute('aria-hidden', 'true');
{
  const css = document.createElement('style');
  css.textContent = `#ear{position:fixed;left:50%;top:50%;width:min(74vh,74vw);height:min(74vh,74vw);transform:translate(-50%,-50%);opacity:0;pointer-events:none}
#earBtn.on{background:rgba(228,222,210,.35)}`;
  document.head.append(css); $('hud').append(earEl);
  const b = document.createElement('button'); b.type = 'button'; b.id = 'earBtn'; b.textContent = t('DİNLE'); $('tbtns').prepend(b);
  const set = (v) => { ear.hold = v; b.classList.toggle('on', v); };
  b.addEventListener('touchstart', (e) => { e.preventDefault(); set(true); }, { passive: false }); for (const n of ['touchend', 'touchcancel']) b.addEventListener(n, () => set(false));
  addEventListener('keydown', (e) => { if (e.code === 'KeyR' && state.started) ear.hold = true; }); addEventListener('keyup', (e) => { if (e.code === 'KeyR') ear.hold = false; }); addEventListener('blur', () => set(false));
}
FX.on('frame', (dt) => {
  ear.on = ear.hold && player.enabled && !state.reading && !state.ended && player.noise === 0;
  ear.k = clamp(ear.k + (ear.on ? 1.4 : -3) * dt, 0, 1); earEl.style.opacity = String(ear.k * .9); if (ear.k <= 0) return;
  const g = earEl.getContext('2d'); g.clearRect(0, 0, 420, 420); g.lineCap = 'round';
  g.strokeStyle = 'rgba(228,222,210,.16)'; g.lineWidth = 1.5; g.beginPath(); g.arc(210, 210, 188, 0, 7); g.stroke();
  for (const f of heard) {
    const s = f(); if (!s) continue; const dx = s.x - player.x, dz = s.z - player.z, d = Math.hypot(dx, dz), a = Math.atan2(-dx, -dz) - player.yaw, near = clamp(1 - d / 40, .12, 1), pulse = .55 + .45 * Math.sin(simTime * (3 + near * 9));
    g.strokeStyle = s.kind === 'threat' ? `rgba(214,60,44,${ear.k * (.35 + .65 * near) * pulse})` : `rgba(240,214,150,${ear.k * (.4 + .5 * near)})`;
    for (let i = 0; i < 3; i++) { g.lineWidth = 7 - i * 2; g.beginPath(); g.arc(210, 210, 188 - i * 13, -Math.PI / 2 - a - (.1 + near * .2) + i * .03, -Math.PI / 2 - a + (.1 + near * .2) - i * .03); g.stroke(); }
  }
});
FX.grades = [
  { lift: [.012, .006, .002], gain: [1.08, .98, .86], sat: .95 },   // the train: lamp gold, oxblood, bottle green
  { lift: [.0, .008, .016], gain: [.9, 1.0, 1.1], sat: 1.12 },      // Baikal: moon on black turquoise ice
  { lift: [.014, .006, .0], gain: [1.05, .99, .88], sat: .84 },       // Taklamakan: ochre under a copper sky
  { lift: [.004, .012, .011], gain: [.94, 1.04, 1.0], sat: .72 },   // Jirisan: washed mint, almost no blood in it
  { lift: [.0, .008, .006], gain: [.94, 1.02, .98], sat: .95 },     // Kii: wet moss, small amber lamps
  { lift: [.002, .005, .016], gain: [.93, 1.0, 1.16], sat: 1.05 },  // Ladakh: high blue, starlight
  { lift: [.012, .004, .002], gain: [1.08, .96, .86], sat: 1.0 },   // the last carriage
];
FX.dress = Array(7).fill(() => {});
onSnow = (x, z) => state.chapter === 1 && x < 20 && z > 7.2 && z < 40 && Math.abs(x) > 9.2;
spaceNow = () => [() => 'hut', () => (player.x > 20 ? (player.z > 27.6 ? 'hall' : 'tunnel') : player.z < 7.2 || player.z > 40 ? 'hut' : 'open'), () => (player.z > 8.1 && player.z < 30 && !(Math.abs(Math.abs(player.x) - 8) < 2 && Math.abs(player.z - 19) < 2) ? 'open' : player.z > 30 ? 'hall' : 'hut'), () => (player.x > 30 ? 'hall' : 'tunnel'), () => (player.z > 9.2 ? 'open' : 'hut'), () => (player.z > 6.4 ? 'hall' : 'hut'), () => 'tunnel'][state.chapter]?.() ?? 'hut';
