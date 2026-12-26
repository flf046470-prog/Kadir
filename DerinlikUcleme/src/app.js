/* The Quest site is only the installed app's content: opened as a web page it shows where to get the app and loads nothing else.
   DL_HOME is set by the Quest game pages, menu.html is the Quest menu; the iPhone and iPad pages have neither. */
(() => {
  if (!window.DL_HOME && !/\/menu(\.html)?$/.test(location.pathname)) return;
  if ('getDigitalGoodsService' in window && /OculusBrowser|Quest/i.test(navigator.userAgent)) return;   // Meta's store is there: the installed app
  window.stop();   // the rest of the page, the game included, is not read
  const tr = /^tr/i.test(navigator.language), root = document.documentElement; root.lang = tr ? 'tr' : 'en';
  root.innerHTML = `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DERİNLİK</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:1rem;padding:2rem;box-sizing:border-box;background:#050506;color:#e4ded2;font:18px/1.55 system-ui,sans-serif;text-align:center">
<h1 style="margin:0;font-weight:300;letter-spacing:.2em">DERİNLİK</h1>
<p style="margin:0;max-width:32rem">${tr ? "Bu oyun tarayıcıda oynanmaz. Meta Quest başlığında, Meta Horizon Store'dan kurulan uygulamayla oynanır." : 'This game is not played in a browser. Play it on a Meta Quest headset with the app from the Meta Horizon Store.'}</p>
<a style="color:#ffb03a" href="privacy.html">${tr ? 'Gizlilik' : 'Privacy'}</a></body>`;
})();
/* DERİNLİK: Üçleme — runs before everything else on every page of the app: the list of packs and, on an iPhone or iPad, the
   native side (ios/App/App/DerinlikPlugin.swift): StoreKit behind the same two browser APIs the Meta store uses, a copy of the
   saves outside the web view, and the share sheet for pictures. On a headset or in a browser it only holds the list. */
window.DL_FULL = 'derinlik_full';
window.DL_PACKS = {   // each one its own durable purchase; flat: needs a flat screen, not offered in a headset
  derinlik_gear: { name: 'Ekipman paketi', text: 'Yalnızca görünüm: beş fener ışığı, dört kamera gövdesi ve dört vizör rengi. Oyunu kolaylaştırmaz.' },
  derinlik_mood: { name: 'Atmosfer paketi', text: 'Aynı koridorlar, başka bir gece: kızıl, mavi, sisli ya da solgun.' },
  derinlik_nightmare: { name: 'Kâbus modu', text: 'Seni arayanlar daha hızlı ve daha uzağı görüyor. Yakalanırsan bölüm baştan başlar.' },
  derinlik_trial: { name: 'Zaman yarışı', text: 'Ekranda bir saat, her bölüm için kendi rekorun.' },
  derinlik_photo: { name: 'Fotoğraf modu', text: 'Oyunu dondur, kamerayı gezdir, altı filtreden birini seç ve kareyi kaydet.', flat: true },
};
(() => {
  const cap = window.Capacitor; if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;
  const call = (method, options = {}) => cap.nativePromise('Derinlik', method, options);
  document.documentElement.classList.add('ios-app');
  try { navigator.audioSession.type = 'playback'; } catch (_) { /* before iOS 16.4 */ }   // heard with the silent switch on, like a film

  /* the store: getDigitalGoodsService + PaymentRequest, answered by StoreKit */
  window.getDigitalGoodsService = async () => ({
    listPurchases: async () => (await call('owned')).ids.map((itemId) => ({ itemId })),
    getDetails: async (ids) => (await call('products', { ids })).items.map((p) => ({ itemId: p.id, title: p.title, price: { currency: p.currency, value: p.value } })),
  });
  Object.defineProperty(window, 'PaymentRequest', { configurable: true, value: class {
    constructor(methods) { this.sku = methods[0].data.sku; }
    async show() { const r = await call('buy', { id: this.sku }); if (r.state !== 'purchased') throw new DOMException(r.state, 'AbortError'); return { complete: async () => {} }; }
  } });
  cap.addListener?.('Derinlik', 'entitlements', () => dispatchEvent(new Event('dl-owned')));   // bought elsewhere, approved later, refunded

  /* the saves: iOS may clear a web view's storage, so a copy lives in the app's own (what is owned is asked from the store instead) */
  const OURS = /^derinlik/, NOT = /^derinlik\.(full|packs)\./, all = () => Object.fromEntries(Object.keys(localStorage).filter((k) => OURS.test(k) && !NOT.test(k)).map((k) => [k, localStorage.getItem(k)]));
  let timer = 0; const keep = () => { clearTimeout(timer); timer = 0; call('backup', { data: JSON.stringify(all()) }).catch(() => {}); };
  const set = Storage.prototype.setItem, del = Storage.prototype.removeItem, soon = () => { timer ||= setTimeout(keep, 800); };
  Storage.prototype.setItem = function (k, v) { set.call(this, k, v); if (OURS.test(k)) soon(); };
  Storage.prototype.removeItem = function (k) { del.call(this, k); if (OURS.test(k)) soon(); };
  addEventListener('pagehide', keep); document.addEventListener('visibilitychange', () => { if (document.hidden) keep(); });
  window.dlApp = {
    restoreSaves: async () => { if (Object.keys(all()).length) return false; const { data } = await call('restoreBackup'); if (!data) return false; for (const [k, v] of Object.entries(JSON.parse(data))) set.call(localStorage, k, v); return true; },
    restorePurchases: () => call('restore'),
    haptic: (kind) => { call('haptic', { kind }).catch(() => {}); },
    saveImage: (dataUrl, name) => call('share', { data: dataUrl.split(',')[1], name }).catch((e) => console.warn('share', e)),
  };
})();
