/* ANTARKTIKA // WHITEOUT — Meta Horizon Store in-app purchase (one durable add-on).
 * The prologue and missions 01-02 are free. Missions 03-06 and the ending need the
 * "antarktika_full_game" add-on. Only the installed Meta Quest app has the Digital Goods
 * API, so every other build (desktop, Microsoft Store, localhost) stays fully unlocked.
 */
(() => {
  'use strict';
  const SKU = 'antarktika_full_game';
  const BILLING = 'https://quest.meta.com/billing';
  const FREE_MISSIONS = 2;          // mission indices 0 and 1 are free
  const CACHE = 'aw_full_game';
  const store = 'getDigitalGoodsService' in window;
  let cached = false;
  try { cached = localStorage.getItem(CACHE) === '1'; } catch (_) { /* storage blocked */ }

  const I = (window.ANTARKTIKA_IAP = {
    sku: SKU,
    store,
    owned: !store || cached,        // other platforms: always unlocked
    checked: !store,
    pending: null,                  // callback to run once the purchase goes through
    busy: false,
    price: '$4.99',
    allows(missionIndex) { return this.owned || missionIndex < FREE_MISSIONS; },
  });

  function remember() { I.owned = true; try { localStorage.setItem(CACHE, '1'); } catch (_) { /* ignore */ } }

  let service = null;
  async function svc() {
    if (!service) service = await window.getDigitalGoodsService(BILLING);
    return service;
  }

  // Restore an earlier purchase (new headset, reinstall, cleared storage).
  I.refresh = async () => {
    if (!store) return true;
    try {
      const s = await svc();
      const list = await s.listPurchases();
      if (list.some((p) => p.itemId === SKU)) remember();
      try {
        const d = await s.getDetails([SKU]);
        if (d && d[0] && d[0].price) I.price = new Intl.NumberFormat(undefined, { style: 'currency', currency: d[0].price.currency }).format(+d[0].price.value);
      } catch (_) { /* keep the default label */ }
    } catch (e) { console.warn('IAP refresh', e); }
    I.checked = true;
    return I.owned;
  };

  function notice(text) {
    const n = document.getElementById('notice');
    if (!n) return;
    n.textContent = text;
    n.classList.add('show');
    clearTimeout(notice.t);
    notice.t = setTimeout(() => n.classList.remove('show'), 5200);
  }
  const ASK = () => 'TAM SÜRÜM · Görev 03-06 ve final ' + I.price + ' · Satın almak için TETİK / tıkla';

  // Called by the game instead of advancing past the free missions.
  I.gate = (then) => {
    I.pending = then;
    notice(ASK());
    showButton();
    clearInterval(I.nag);
    I.nag = setInterval(() => { if (!I.pending) { clearInterval(I.nag); return; } if (!I.busy) notice(ASK()); }, 9000);
  };

  // Must run inside a user gesture: a click, or an XR controller 'select'.
  I.buy = async () => {
    if (!I.pending || I.busy) return false;
    if (I.owned) { finish(); return true; }
    I.busy = true;
    try {
      const req = new PaymentRequest([{ supportedMethods: BILLING, data: { sku: SKU } }],
        { total: { label: 'Total', amount: { currency: 'USD', value: '0' } } });
      const res = await req.show();
      await res.complete('success');
      remember();
      notice('TAM SÜRÜM AÇILDI · İyi keşifler!');
      finish();
      return true;
    } catch (e) {
      console.warn('IAP purchase', e);
      // The purchase may have succeeded even if the sheet reported an error: check again.
      await I.refresh();
      if (I.owned) { finish(); return true; }
      notice('Satın alma tamamlanmadı. Tekrar denemek için TETİK / tıkla.');
      return false;
    } finally { I.busy = false; }
  };

  function finish() {
    const then = I.pending;
    I.pending = null;
    clearInterval(I.nag);
    hideButton();
    if (then) setTimeout(then, 0);
  }

  // 2D button for the flat window (the immersive app uses the controller trigger instead).
  let btn = null;
  function showButton() {
    if (btn || !document.body) return;
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'iapBtn';
    btn.textContent = 'TAM SÜRÜMÜ AÇ · ' + I.price;
    btn.style.cssText = 'position:fixed;left:50%;bottom:12%;transform:translateX(-50%);z-index:9999;padding:16px 26px;border:1px solid #b6f4ffaa;background:#0b3446f0;color:#dffaff;font:800 14px system-ui;letter-spacing:2px;cursor:pointer';
    btn.addEventListener('click', () => { I.buy(); });
    document.body.appendChild(btn);
  }
  function hideButton() { if (btn) { btn.remove(); btn = null; } }

  if (store) I.refresh();
})();
