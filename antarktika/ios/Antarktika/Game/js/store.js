/* ANTARKTIKA // WHITEOUT — one-time "full game" purchase (Meta Horizon Store, immersive PWA).
 *
 * Chapters 1-2 are free, the door to chapter 3 asks for the durable add-on. Active only where
 * tools/build_web.py sets window.ANTARKTIKA_IAP = { sku }: the iOS, Steam and Microsoft builds are not affected.
 * APIs: Digital Goods + Payment Request, developers.meta.com/vr/documentation/web/ps-iap */
(() => {
  'use strict';
  const cfg = window.ANTARKTIKA_IAP, METHOD = 'https://quest.meta.com/billing', KEY = 'antarktika.full.v1';
  const S = (window.ANTARKTIKA_STORE = { enabled: !!cfg, owned: false, price: '', state: 'idle', locked: () => S.enabled && !S.owned && S.state !== 'unlisted', refresh, buy });
  if (!cfg) return;
  try { S.owned = localStorage.getItem(KEY) === '1'; } catch (_) { /* private mode */ }   // owners can play offline
  const remember = (on) => { S.owned = on; try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch (_) { /* ignore */ } };
  /** Asks the store for the price and for what this account owns. Offline or sideloaded: keeps the last known answer. */
  async function refresh() {
    if (!('getDigitalGoodsService' in window)) { S.state = 'unavailable'; return S.owned; }
    try {
      const service = await window.getDigitalGoodsService(METHOD);
      remember((await service.listPurchases()).some((p) => p.itemId === cfg.sku));   // also withdraws a refunded purchase
      const item = (await service.getDetails([cfg.sku])).find((d) => d.itemId === cfg.sku);
      if (item) S.price = new Intl.NumberFormat(navigator.language, { style: 'currency', currency: item.price.currency }).format(item.price.value);
      S.state = item ? 'ready' : 'unlisted';   // add-on not created in the dashboard yet: nothing to sell, so nothing is locked
    } catch (e) { S.state = 'unavailable'; console.warn('[store]', e); }
    return S.owned;
  }
  async function buy() {
    try {
      const request = new PaymentRequest([{ supportedMethods: METHOD, data: { sku: cfg.sku } }], { total: { label: 'Total', amount: { currency: 'USD', value: '0' } } });
      const response = await request.show();
      const ok = !!(response.details && response.details.purchaseToken);
      if (ok) remember(true);
      await response.complete(ok ? 'success' : 'fail');
      return S.owned;
    } catch (e) { console.warn('[store] buy', e); return refresh(); }   // cancelled, or already owned
  }
  refresh();
})();
