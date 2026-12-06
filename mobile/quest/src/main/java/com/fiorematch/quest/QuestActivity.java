package com.fiorematch.quest;

import android.app.Activity;
import android.content.Intent;
import android.os.*;
import android.webkit.*;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.util.*;
import java.util.concurrent.*;

public final class QuestActivity extends Activity {
    private static final String PANEL = "https://panel.fiorematch.invalid/";
    private final HorizonStore store = new HorizonStore();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Map<String, HorizonStore.Offer> offers = Collections.emptyMap();
    private JSONObject account = new JSONObject();
    private String mode = "loading", notice = "", section = "home";
    static boolean sitePermitted;
    private WebView panel;
    private boolean busy, loaded, accountChecked;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) section = state.getString("section", "home");
        panel = new WebView(this);
        panel.setBackgroundColor(0xfffcf8f5);
        setContentView(panel);
        WebSettings settings = panel.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        panel.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith(PANEL)) {
                    String name = url.substring(PANEL.length());
                    String mime;
                    switch (name) {
                        case "index.html": mime = "text/html"; break;
                        case "panel.js": mime = "application/javascript"; break;
                        case "style.css": mime = "text/css"; break;
                        case "mark.svg": mime = "image/svg+xml"; break;
                        case "display.woff2": case "sans.woff2": mime = "font/woff2"; break;
                        default: return denied();
                    }
                    try { return new WebResourceResponse(mime, null, getAssets().open("panel/" + name)); }
                    catch (java.io.IOException ex) { return denied(); }
                }
                return denied();
            }
            @Override public void onPageFinished(WebView view, String url) { loaded = true; render(); }
        });
        panel.addJavascriptInterface(new PanelActions(), "FiorePanel");
        panel.loadUrl(PANEL + "index.html");
        startStore();
    }
    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }
    private boolean alive() { return !isFinishing() && !isDestroyed(); }
    private void startStore() {
        sitePermitted = false;
        if (BuildConfig.DEBUG && BuildConfig.META_APP_ID.isEmpty()) {
            mode = "preview"; notice = ""; render(); return;
        }
        mode = "loading"; notice = "Meta hesabın kontrol ediliyor."; render();
        CompletableFuture<String> appId = BuildConfig.META_APP_ID.isEmpty()
            ? CompletableFuture.supplyAsync(MembershipServer::publicAppId, worker)
            : CompletableFuture.completedFuture(BuildConfig.META_APP_ID);
        appId.thenComposeAsync(id -> store.open(this, id), this::runOnUiThread).whenCompleteAsync((nothing, ex) -> {
            if (!alive()) return;
            if (ex != null) {
                mode = "blocked"; notice = reason(ex).equals("adult_required")
                    ? "FioreMatch için Meta hesabının 18 yaş veya üzeri olarak doğrulanması gerekiyor."
                    : reason(ex).equals("server_config") ? "FioreMatch mağaza ayarlarına ulaşılamadı. Bağlantını kontrol edip yeniden dene."
                    : "Meta mağaza erişimi doğrulanamadı. Bu uygulamaya erişimi olan hesapla tekrar dene.";
                render(); return;
            }
            sitePermitted = true; mode = "ready"; notice = ""; loadCatalog();
        }, this::runOnUiThread);
    }
    private void loadCatalog() {
        busy = true; render();
        store.catalog().whenCompleteAsync((found, ex) -> {
            if (!alive()) return;
            offers = found == null ? Collections.emptyMap() : found;
            busy = false;
            notice = offers.isEmpty() ? "Aylık ürünler mağazadan alınamadı. Mağazayı yenileyebilirsin." : "";
            render(); checkAccount();
        }, this::runOnUiThread);
    }
    private String cookie() {
        String c = CookieManager.getInstance().getCookie(BuildConfig.SITE_ORIGIN + "/api/billing/meta");
        if (c != null) for (String part : c.split(";")) if (part.trim().startsWith("fm_session=")) return part.trim();
        return "";
    }
    private CompletableFuture<JSONObject> sync(String action) {
        String session = cookie();
        if (session.isEmpty()) {
            CompletableFuture<JSONObject> denied = new CompletableFuture<>();
            denied.completeExceptionally(new IllegalStateException("sign_in"));
            return denied;
        }
        return store.proof().thenCompose(proof ->
            CompletableFuture.supplyAsync(() -> MembershipServer.sync(proof, action, session), worker)
        ).thenApplyAsync(reply -> {
            if (!session.equals(cookie())) throw new IllegalStateException("sign_in");
            account = reply; accountChecked = true; return reply;
        }, this::runOnUiThread);
    }
    private void checkAccount() {
        if (!mode.equals("ready") || busy) return;
        account = new JSONObject(); accountChecked = false;
        if (cookie().isEmpty()) { render(); return; }
        busy = true; render();
        sync("check").whenCompleteAsync((reply, ex) -> {
            if (!alive()) return;
            busy = false;
            if (ex != null) showFailure(ex);
            render();
        }, this::runOnUiThread);
    }
    private static String reason(Throwable ex) {
        while (ex instanceof CompletionException && ex.getCause() != null) ex = ex.getCause();
        return String.valueOf(ex.getMessage());
    }
    private void showFailure(Throwable ex) {
        switch (reason(ex)) {
            case "canceled": notice = "Satın alma iptal edildi."; break;
            case "account_conflict": notice = "Bu Meta veya FioreMatch hesabı başka bir üyeliğe bağlı. Satın alma yaptığın hesapla giriş yap."; break;
            case "sign_in": account = new JSONObject(); accountChecked = false; notice = "Üyeliğine erişmek için FioreMatch hesabına giriş yap."; break;
            default: notice = "Mağaza doğrulaması tamamlanamadı. Bağlantını kontrol edip üyeliğini geri yükleyebilirsin.";
        }
    }
    private void restore() {
        busy = true; notice = "Meta aboneliklerin kontrol ediliyor."; render();
        sync("restore").whenCompleteAsync((reply, ex) -> {
            if (!alive()) return;
            busy = false;
            if (ex != null) showFailure(ex);
            else notice = "free".equals(reply.optString("tier")) ? "Bu hesapta etkin Meta aboneliği bulunamadı." : "Üyeliğin doğrulandı.";
            render();
        }, this::runOnUiThread);
    }
    private void buy(String base) {
        HorizonStore.Offer offer = offers.get(base);
        if (offer == null) return;
        String wanted = base.equals(HorizonStore.VIP) ? "vip" : "plus";
        busy = true; notice = "Hesabın ve mevcut üyeliğin kontrol ediliyor."; render();
        sync("buy").whenCompleteAsync((current, ex) -> {
            if (!alive()) return;
            if (ex != null) { busy = false; showFailure(ex); render(); return; }
            String existing = current.optString("memberTier");
            if (!existing.equals("free") || !"free".equals(current.optString("tier"))) {
                busy = false; notice = "Etkin üyeliğini satın aldığın mağazadan yönetebilirsin."; render(); return;
            }
            notice = "Meta ödeme penceresi açık."; render();
            store.buy(offer).whenCompleteAsync((receipt, paymentError) -> {
                if (!alive()) return;
                if (paymentError != null) { busy = false; showFailure(paymentError); render(); return; }
                notice = "Ödeme tamamlandı. Üyeliğin Meta üzerinden doğrulanıyor."; render();
                verifyAfterPayment(wanted, 0);
            }, this::runOnUiThread);
        }, this::runOnUiThread);
    }
    private void verifyAfterPayment(String wanted, int attempt) {
        if (!alive()) return;
        sync("restore").whenCompleteAsync((reply, ex) -> {
            if (!alive()) return;
            if (ex == null && (wanted.equals(reply.optString("tier")) || "vip".equals(reply.optString("tier")))) {
                notice = "Aylık " + reply.optString("tier").toUpperCase(Locale.ROOT) + " üyeliğin etkin.";
            } else if (attempt < 2 && (ex == null || !reason(ex).equals("account_conflict"))) {
                handler.postDelayed(() -> verifyAfterPayment(wanted, attempt + 1), 3000L * (attempt + 1)); return;
            } else {
                notice = "Ödeme Meta’ya iletildi. Doğrulama bekleniyor. Yeniden ödeme yapmadan “Geri yükle”yi kullan.";
            }
            busy = false; render();
        }, this::runOnUiThread);
    }
    private void render() {
        if (!loaded || !alive()) return;
        try {
            JSONObject prices = new JSONObject();
            for (Map.Entry<String, HorizonStore.Offer> e : offers.entrySet()) prices.put(e.getKey(), e.getValue().price);
            JSONObject data = new JSONObject().put("mode", mode).put("section", section).put("busy", busy)
                .put("signedIn", mode.equals("ready") && !cookie().isEmpty()).put("notice", notice).put("prices", prices).put("account", account).put("accountChecked", accountChecked);
            panel.evaluateJavascript("window.renderPanel(" + data.toString() + ")", null);
        } catch (org.json.JSONException ex) { throw new IllegalStateException(ex); }
    }
    private void openVr() {
        final String session = cookie();
        if (session.isEmpty()) {
            startActivityForResult(new Intent(this, SiteActivity.class).putExtra("page", "/tr/login"), 1);
            return;
        }
        busy = true;
        render();
        store.proof().thenCompose(proof -> CompletableFuture.supplyAsync(
            () -> MembershipServer.sync(proof, "vr", session), worker
        )).whenCompleteAsync((reply, ex) -> {
            if (!alive()) return;
            busy = false;
            if (ex != null || !session.equals(cookie())) {
                notice = "VR erişimi doğrulanamadı. FioreMatch hesabını ve bağlantını kontrol et.";
            } else {
                try { startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(BuildConfig.SITE_ORIGIN + "/vr/index.html"))); }
                catch (android.content.ActivityNotFoundException unavailable) { notice = "Quest Browser açılamadı."; }
            }
            render();
        }, this::runOnUiThread);
    }
    final class PanelActions {
        @JavascriptInterface public void action(String cmd, String value) {
            runOnUiThread(() -> {
                if (!alive()) return;
                if ("section".equals(cmd) && Arrays.asList("home", "plans", "sample").contains(value)) {
                    section = value; render(); return;
                }
                if ("exit".equals(cmd)) { finish(); return; }
                if ("retry".equals(cmd) && mode.equals("blocked")) { startStore(); return; }
                if (!mode.equals("ready") || busy) return;
                switch (cmd) {
                    case "site":
                        startActivityForResult(new Intent(QuestActivity.this, SiteActivity.class).putExtra("page", value), 1); break;
                    case "vr":
                        openVr(); 
                        break;
                    case "catalog": loadCatalog(); break;
                    case "restore": restore(); break;
                    case "buy": buy(value); break;
                }
            });
        }
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 1) {
            if (result == SiteActivity.SHOW_PLANS) section = "plans";
            notice = ""; checkAccount();
        }
    }
    @Override protected void onRestart() { super.onRestart(); if (!busy && mode.equals("ready")) checkAccount(); }
    @Override public void onBackPressed() {
        if (!section.equals("home")) { section = "home"; render(); }
        else super.onBackPressed();
    }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); out.putString("section", section); }
    @Override protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        worker.shutdown();
        panel.removeJavascriptInterface("FiorePanel"); panel.destroy(); super.onDestroy();
    }
}
