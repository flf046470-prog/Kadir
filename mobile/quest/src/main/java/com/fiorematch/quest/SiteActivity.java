package com.fiorematch.quest;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.graphics.Color;
import android.view.View;
import android.webkit.*;
import android.widget.*;
import java.util.Arrays;
import java.util.List;

/** The online product runs in its own WebView. It has no native JavaScript interface. */
public final class SiteActivity extends Activity {
    static final int SHOW_PLANS = RESULT_FIRST_USER;
    private static final List<String> PAGES = Arrays.asList("/tr/login", "/tr/register", "/tr/app/discover",
        "/tr/app/matches", "/tr/legal/terms", "/tr/legal/privacy");
    private WebView site;
    private LinearLayout error;
    private ValueCallback<Uri[]> picker;
    private String retryUrl;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (!QuestActivity.sitePermitted) {
            startActivity(new Intent(this, QuestActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP));
            finish(); return;
        }
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        LinearLayout bar = new LinearLayout(this);
        bar.setPadding(dp(12), dp(4), dp(12), dp(4));
        bar.setGravity(android.view.Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(0xfffff9f6);
        Button home = button("‹   Ana sayfa", v -> finish());
        Button plans = button("Üyelikler", v -> showPlans());
        bar.addView(home);
        bar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        bar.addView(plans);
        root.addView(bar);
        error = new LinearLayout(this);
        error.setGravity(android.view.Gravity.CENTER);
        error.setOrientation(LinearLayout.VERTICAL);
        error.setPadding(dp(24), dp(20), dp(24), dp(20));
        TextView text = new TextView(this);
        text.setText("FioreMatch’e bağlanılamadı. Bağlantını kontrol edip tekrar deneyebilirsin.");
        text.setTextColor(0xff32263a);
        text.setTextSize(18);
        error.addView(text);
        error.addView(button("Tekrar dene", v -> { showError(false); site.loadUrl(retryUrl); }));
        root.addView(error);
        site = new WebView(this);
        root.addView(site, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        WebSettings s = site.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " FioreMatchQuest/1");
        CookieManager.getInstance().setAcceptThirdPartyCookies(site, false);
        site.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (!req.isForMainFrame()) return !trusted(uri);
                if ("fiorematch-quest://memberships".equals(uri.toString()) && view.getUrl() != null && trusted(Uri.parse(view.getUrl()))) {
                    showPlans(); return true;
                }
                if (trusted(uri)) return false;
                if (Arrays.asList("https", "mailto").contains(String.valueOf(uri.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (ActivityNotFoundException ignored) {}
                }
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError e) {
                if (req.isForMainFrame() && trusted(req.getUrl())) { retryUrl = req.getUrl().toString(); showError(true); }
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest req, WebResourceResponse response) {
                if (req.isForMainFrame() && response.getStatusCode() >= 500 && trusted(req.getUrl())) {
                    retryUrl = req.getUrl().toString(); showError(true);
                }
            }
            @Override public void onPageFinished(WebView v, String url) {
                CookieManager.getInstance().flush();
            }
        });
        site.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (view.getUrl() == null || !trusted(Uri.parse(view.getUrl()))) return false;
                if (picker != null) picker.onReceiveValue(null);
                picker = callback;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"), 2);
                } catch (ActivityNotFoundException e) { picker.onReceiveValue(null); picker = null; }
                return true;
            }
        });
        String destination = getIntent().getStringExtra("page");
        retryUrl = BuildConfig.SITE_ORIGIN + (destination != null && PAGES.contains(destination) ? destination : "/tr/app/discover");
        showError(false);
        if (saved == null || site.restoreState(saved) == null) site.loadUrl(retryUrl);
    }
    private boolean trusted(Uri uri) {
        // The site answers on both the bare domain and www (one redirects to the other).
        String host = Uri.parse(BuildConfig.SITE_ORIGIN).getHost(), other = uri.getHost();
        if (!"https".equals(uri.getScheme()) || host == null || other == null || uri.getPort() != -1) return false;
        String bare = host.startsWith("www.") ? host.substring(4) : host;
        return other.equals(bare) || other.equals("www." + bare);
    }
    private void showPlans() { setResult(SHOW_PLANS); finish(); }
    private void showError(boolean show) { error.setVisibility(show ? View.VISIBLE : View.GONE); site.setVisibility(show ? View.GONE : View.VISIBLE); }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private Button button(String text, View.OnClickListener action) {
        Button b = new Button(this); b.setAllCaps(false); b.setText(text); b.setTextColor(0xff58334e);
        b.setBackgroundColor(Color.TRANSPARENT); b.setOnClickListener(action); return b;
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 2 && picker != null) {
            Uri uri = data == null ? null : data.getData();
            picker.onReceiveValue(result == RESULT_OK && uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
            picker = null;
        }
    }
    @Override public void onBackPressed() { if (site != null && site.canGoBack()) { showError(false); site.goBack(); } else super.onBackPressed(); }
    @Override protected void onSaveInstanceState(Bundle bundle) { super.onSaveInstanceState(bundle); site.saveState(bundle); }
    @Override protected void onDestroy() { if (picker != null) picker.onReceiveValue(null); if (site != null) site.destroy(); super.onDestroy(); }
}
