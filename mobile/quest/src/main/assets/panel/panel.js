"use strict";

const $ = id => document.getElementById(id);
const bridge = window.FiorePanel;
let model = {mode: bridge ? "loading" : "preview", section: "home", account: {}, prices: {}, busy: false, notice: ""};
const examples = [
  {name: "Lena", place: "Berlin · Almanca", bio: "Hafta sonu bisikletle şehir dışına çıkarım. Eve döndüğümde yeni bir tarif denerim.", interests: "Müzik · Bisiklet · Yemek"},
  {name: "Mateo", place: "Valencia · İspanyolca", bio: "Bir şehri fotoğraf çekerek keşfetmeyi seviyorum.", interests: "Fotoğraf · Seyahat"},
  {name: "Yuki", place: "Osaka · Japonca", bio: "Birlikte yemek yapabileceğim, müziği seven birini tanımak isterim.", interests: "Yemek · Müzik"}
];
let candidate = 0;
const liked = new Set();
function sample() {
  const person = examples[candidate];
  $("name").textContent = person.name;
  $("initial").textContent = person.name.charAt(0);
  $("place").textContent = person.place;
  $("bio").textContent = person.bio;
  $("interests").textContent = person.interests;
  $("like").textContent = liked.has(candidate) ? "Beğeniyi kaldır" : "Beğen ♡";
  $("like").setAttribute("aria-pressed", String(liked.has(candidate)));
  $("sampleStatus").textContent = liked.has(candidate)
    ? person.name + " için örnek beğeni kaydedildi. Yalnızca bu önizlemede görünür."
    : "Bunlar örnek profiller. Buradaki beğeniler gerçek üyelere gönderilmez.";
}
function action(cmd, value = "") {
  if (bridge) bridge.action(cmd, value);
  else if (cmd === "section") window.renderPanel({...model, section: value});
}
function openDiscover() {
  if (model.mode === "preview") action("section", "sample");
  else action("site", "/tr/app/discover");
}
function formatDate(iso) {
  const date = new Date(iso);
  return Number.isFinite(+date) ? date.toLocaleDateString("tr-TR", {year:"numeric", month:"long", day:"numeric"}) : "";
}
window.renderPanel = function renderPanel(state) {
  const previous = model.section;
  model = state;
  const preview = state.mode === "preview", ready = state.mode === "ready";
  const gated = !ready && !preview;
  document.querySelector("nav").hidden = gated;
  $("gate").hidden = !gated;
  $("gateTitle").textContent = state.mode === "blocked" ? "Erişim doğrulanamadı" : "Hesabın kontrol ediliyor";
  $("gateText").textContent = state.notice || "";
  $("gateActions").hidden = state.mode !== "blocked";
  for (const key of ["home","plans","sample"]) $(key).hidden = gated || state.section !== key;
  document.querySelectorAll("nav button").forEach(btn => {
    if (btn.dataset.section === state.section) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  $("notice").hidden = gated || !state.notice;
  $("notice").textContent = state.notice || "";
  $("explore").textContent = preview ? "Örnek keşfi aç ↗" : "Keşfet’i aç ↗";
  $("homeMode").textContent = preview ? "Cihaz önizlemesi · Örnek profillerle deneyebilirsin." : "FioreMatch · 18 yaş ve üzeri";
  $("vrLounge").hidden = !ready;
  $("homeLogin").hidden = !ready || Boolean(state.signedIn);
  const acct = state.account || {};
  let label = preview ? "ABD için örnek aylık fiyatlar. Bu önizlemede ödeme alınmaz." : "Satın alma ve geri yükleme için FioreMatch hesabına giriş yap.";
  if (ready && state.signedIn && !state.accountChecked) label = "Üyelik doğrulanıyor. Gerekirse mağazayı yenileyebilirsin.";
  if (ready && state.accountChecked) {
    label = (acct.account || "FioreMatch") + " · Mevcut plan: " + (acct.memberTier === "free" ? "Ücretsiz" : String(acct.memberTier).toUpperCase());
    if (acct.periodEnd) label += " · " + (acct.status === "canceled" ? "Erişim sonu: " : "Dönem sonu: ") + formatDate(acct.periodEnd);
    label += ". Satın alma bu FioreMatch hesabına bağlanır.";
  }
  $("accountLine").textContent = label;
  for (const tier of ["plus", "vip"]) {
    const sku = $(tier).dataset.product, price = state.prices?.[sku];
    $(tier+"Price").textContent = preview ? "1,00 $" : (price || "—");
    $(tier+"Period").textContent = preview ? "USD / ay" : (price ? "Aylık toplam" : "Mağaza fiyatı bekleniyor");
    const current = state.accountChecked && (acct.memberTier === "plus" || acct.memberTier === "vip");
    $(tier).textContent = preview ? "Önizleme" : current ? (acct.memberTier === tier ? "Mevcut plan" : "Etkin üyeliğin var") :
      !state.signedIn ? "Giriş yap" : (tier === "vip" ? "VIP’ye abone ol" : "PLUS’a abone ol");
    $(tier).disabled = preview || state.busy || current || (state.signedIn && (!state.accountChecked || !price));
  }
  $("restore").disabled = preview || state.busy;
  $("restore").textContent = ready && !state.signedIn ? "Giriş yap ve geri yükle" : "Satın alımları geri yükle";
  $("refresh").hidden = !ready;
  $("refresh").disabled = state.busy;
  document.querySelectorAll(".legal").forEach(el => { el.hidden = !ready; });
  $("free").textContent = preview ? "Örnek keşfi aç" : "Keşfet’e geç";
  if (state.section === "sample") sample();
  if (previous !== state.section) {
    window.scrollTo(0,0);
    const title = $(state.section)?.querySelector("h1");
    if (title) { title.tabIndex = -1; title.focus({preventScroll:true}); }
  }
};
document.addEventListener("click", event => {
  const b = event.target.closest("button");
  if (!b || b.disabled) return;
  if (b.dataset.section) action("section", b.dataset.section);
  else if (b.dataset.site) action("site", b.dataset.site);
  else if (b.dataset.product) model.signedIn ? action("buy", b.dataset.product) : action("site", "/tr/login");
  else if (b.dataset.action === "restore" && !model.signedIn) action("site", "/tr/login");
  else if (b.dataset.action) action(b.dataset.action);
});
$("explore").onclick = $("free").onclick = openDiscover;
$("showOriginal").onclick = () => {
  const show = $("original").hidden;
  $("original").hidden = !show;
  $("showOriginal").setAttribute("aria-expanded", String(show));
  $("showOriginal").textContent = show ? "Almanca aslını gizle" : "Almanca aslını göster";
};
$("pass").onclick = () => { candidate = (candidate+1) % examples.length; sample(); };
$("like").onclick = () => { if (liked.has(candidate)) liked.delete(candidate); else liked.add(candidate); sample(); };
window.renderPanel(model);
