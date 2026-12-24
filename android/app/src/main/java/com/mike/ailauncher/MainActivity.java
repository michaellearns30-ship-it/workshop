package com.mike.ailauncher;

import android.annotation.SuppressLint;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

public class MainActivity extends ComponentActivity {
    private static final int BG = Color.parseColor("#000000");
    private static final String START_URL = "file:///android_asset/index.html";

    private static final int PANE_MS = 250;
    private static final int STRIP_DP = 84;

    private FrameLayout root;
    private WebView webView;
    private View stripCatcher;
    private int stripPx = 0;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean keyboardOpen = false;
    private boolean siteLeaving = false;
    private volatile boolean sheetOpen = false;

    /* One WebView for each open web app. Hidden ones keep running in the background. */
    private static class SiteEntry {
        final WebView view;
        boolean loadedOnce = false;
        SiteEntry(WebView view) { this.view = view; }
    }
    private final Map<String, SiteEntry> siteViews = new LinkedHashMap<>();
    private String currentSiteId = null;
    private int paneAnimSeq = 0;

    private final ActivityResultLauncher<Intent> filePicker =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                ValueCallback<Uri[]> callback = filePathCallback;
                filePathCallback = null;
                if (callback == null) return;
                Uri[] uris = null;
                Intent data = result.getData();
                if (result.getResultCode() == RESULT_OK && data != null) {
                    if (data.getClipData() != null) {
                        ClipData clip = data.getClipData();
                        int count = Math.min(clip.getItemCount(), 8);
                        uris = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            uris[i] = clip.getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        uris = new Uri[]{data.getData()};
                    }
                }
                callback.onReceiveValue(uris);
            });

    /* Calls from the page: show links in launcher WebViews, launch phone apps, list phone apps. */
    private class LauncherBridge {
        @JavascriptInterface
        public String openUrl(String raw, String token) {
            if (raw == null || raw.trim().isEmpty()) return "That link is empty.";
            Uri uri;
            try {
                uri = Uri.parse(raw.trim());
            } catch (Exception e) {
                return "That link does not look right.";
            }
            String scheme = uri.getScheme();
            if (scheme == null || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) {
                return "That link is not a web address.";
            }
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            launchIntent(intent, token, "No browser is available.");
            return "";
        }

        @JavascriptInterface
        public String launchApp(String pkg, String token) {
            if (pkg == null || pkg.trim().isEmpty()) return "No phone app was picked.";
            Intent intent = null;
            try {
                intent = getPackageManager().getLaunchIntentForPackage(pkg.trim());
            } catch (Exception e) {
                intent = null;
            }
            if (intent == null) return "That app is not found on this phone.";
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            launchIntent(intent, token, "That app could not be opened.");
            return "";
        }

        /* Show the app in a launcher WebView. A second call shows the same WebView again. */
        @JavascriptInterface
        public String openSite(String appId, String raw, String token) {
            final String id = appId == null ? "" : appId.trim();
            if (id.isEmpty()) return "No app was picked.";
            if (raw == null || raw.trim().isEmpty()) return "That link is empty.";
            Uri uri;
            try {
                uri = Uri.parse(raw.trim());
            } catch (Exception e) {
                return "That link does not look right.";
            }
            String scheme = uri.getScheme();
            if (scheme == null || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) {
                return "That link is not a web address.";
            }
            final String url = uri.toString();
            runOnUiThread(() -> showSite(id, url, token));
            return "";
        }

        /* Close one launcher WebView and free it. */
        @JavascriptInterface
        public void closeSite(String appId) {
            final String id = appId == null ? "" : appId.trim();
            runOnUiThread(() -> destroySite(id));
        }

        /* Close every launcher WebView. */
        @JavascriptInterface
        public void closeAllSites() {
            runOnUiThread(() -> {
                for (String id : new ArrayList<>(siteViews.keySet())) destroySite(id);
            });
        }

        @JavascriptInterface
        public String listApps() {
            JSONArray arr = new JSONArray();
            try {
                Intent intent = new Intent(Intent.ACTION_MAIN);
                intent.addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> ris = getPackageManager().queryIntentActivities(intent, 0);
                List<String[]> rows = new ArrayList<>();
                Set<String> seenPkg = new HashSet<>();
                for (ResolveInfo ri : ris) {
                    if (ri == null || ri.activityInfo == null) continue;
                    String pkg = ri.activityInfo.packageName;
                    if (pkg == null || pkg.isEmpty() || pkg.equals(getPackageName())) continue;
                    if (!seenPkg.add(pkg)) continue;
                    CharSequence cs = null;
                    try {
                        cs = ri.loadLabel(getPackageManager());
                    } catch (Exception e) {
                        cs = null;
                    }
                    String label = cs == null ? pkg : cs.toString().trim();
                    if (label.isEmpty()) label = pkg;
                    rows.add(new String[]{label, pkg});
                }
                Collections.sort(rows, (x, y) -> x[0].compareToIgnoreCase(y[0]));
                for (String[] r : rows) {
                    try {
                        JSONObject o = new JSONObject();
                        o.put("label", r[0]);
                        o.put("pkg", r[1]);
                        arr.put(o);
                    } catch (Exception e) {
                        /* skip this app */
                    }
                }
            } catch (Exception e) {
                return "[]";
            }
            return arr.toString();
        }

        @JavascriptInterface
        public void setSheetOpen(boolean open) {
            sheetOpen = open;
        }
    }

    private void launchIntent(final Intent intent, final String token, final String error) {
        runOnUiThread(() -> {
            try {
                startActivity(intent);
            } catch (Exception e) {
                notifyFail(token, error);
            }
        });
    }

    private void notifyFail(final String token, final String message) {
        if (token == null || token.isEmpty()) return;
        runOnUiThread(() -> {
            if (webView == null) return;
            try {
                webView.evaluateJavascript("window.__launcherFail && window.__launcherFail("
                        + JSONObject.quote(token) + "," + JSONObject.quote(message) + ");", null);
            } catch (Exception e) {
                /* ignore */
            }
        });
    }

    private void showSite(final String id, final String url, final String token) {
        if (root == null) return;
        SiteEntry entry = siteViews.get(id);
        if (entry == null) {
            WebView view;
            try {
                view = createSiteWebView(id);
            } catch (Exception e) {
                notifyFail(token, "The launcher could not open that page.");
                return;
            }
            entry = new SiteEntry(view);
            siteViews.put(id, entry);
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            lp.leftMargin = stripPx;
            lp.gravity = Gravity.START | Gravity.TOP;
            root.addView(view, lp);
            try {
                view.loadUrl(url);
            } catch (Exception e) {
                destroySite(id);
                notifyFail(token, "That link could not be opened.");
                return;
            }
        }
        currentSiteId = id;
        siteLeaving = false;
        paneAnimSeq++;
        for (Map.Entry<String, SiteEntry> e : siteViews.entrySet()) {
            View v = e.getValue().view;
            v.animate().cancel();
            if (e.getKey().equals(id)) {
                v.setVisibility(View.VISIBLE);
            } else {
                v.setVisibility(View.GONE);
                v.setTranslationX(0f);
            }
        }
        final WebView pane = entry.view;
        /* Start off the right edge, then slide in to cover all but the strip on the left. */
        pane.setTranslationX(Math.max(0, root.getWidth() - stripPx));
        pane.bringToFront();
        if (stripCatcher != null) stripCatcher.setVisibility(View.VISIBLE);
        pane.animate().translationX(0f)
                .setDuration(PANE_MS)
                .setInterpolator(new DecelerateInterpolator(2f))
                .start();
        keyboardOpen = false;
        closeKeyboard();
        pane.requestFocus();
    }

    private void hideSite(final String id) {
        if (id == null || id.isEmpty()) return;
        final SiteEntry entry = siteViews.get(id);
        if (id.equals(currentSiteId)) currentSiteId = null;
        if (keyboardOpen) closeKeyboard();
        if (entry == null) {
            if (stripCatcher != null) stripCatcher.setVisibility(View.GONE);
            notifyPaneClosed(id);
            return;
        }
        final int seq = ++paneAnimSeq;
        siteLeaving = true;
        final WebView pane = entry.view;
        pane.animate().cancel();
        pane.animate().translationX(Math.max(0, root.getWidth() - stripPx))
                .setDuration(PANE_MS)
                .setInterpolator(new DecelerateInterpolator(2f))
                .withEndAction(() -> {
                    if (seq != paneAnimSeq) return;
                    siteLeaving = false;
                    pane.setVisibility(View.GONE);
                    pane.setTranslationX(0f);
                    if (stripCatcher != null) stripCatcher.setVisibility(View.GONE);
                    if (webView != null) webView.requestFocus();
                    notifyPaneClosed(id);
                })
                .start();
    }

    private void notifyPaneClosed(final String id) {
        if (webView == null) return;
        try {
            webView.evaluateJavascript("window.__launcherPaneClosed && window.__launcherPaneClosed("
                    + JSONObject.quote(id) + ");", null);
        } catch (Exception e) {
            /* ignore */
        }
    }

    private void destroySite(String id) {
        if (id == null || id.isEmpty()) return;
        SiteEntry entry = siteViews.remove(id);
        if (entry != null) {
            paneAnimSeq++;
            try {
                entry.view.animate().cancel();
                root.removeView(entry.view);
                entry.view.stopLoading();
                entry.view.destroy();
            } catch (Exception e) {
                /* ignore */
            }
        }
        if (id.equals(currentSiteId)) {
            currentSiteId = null;
            siteLeaving = false;
            if (stripCatcher != null) stripCatcher.setVisibility(View.GONE);
            if (keyboardOpen) closeKeyboard();
            if (webView != null) webView.requestFocus();
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView createSiteWebView(final String id) {
        final WebView view = new WebView(this);
        view.setBackgroundColor(BG);
        view.setVisibility(View.GONE);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        /* Hide the WebView marks in the user agent so sign-in pages accept the window. */
        try {
            String ua = s.getUserAgentString();
            if (ua != null) {
                ua = ua.replace("; wv", "").replace(" Version/4.0", "");
                s.setUserAgentString(ua);
            }
        } catch (Exception e) {
            /* keep the default user agent */
        }
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(view, true);
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.setVerticalScrollBarEnabled(false);
        view.setHorizontalScrollBarEnabled(false);
        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme();
                if (scheme == null) return false;
                if (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https")) return false;
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    intent.addCategory(Intent.CATEGORY_BROWSABLE);
                    startActivity(intent);
                } catch (Exception e) {
                    /* ignore */
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                SiteEntry entry = siteViews.get(id);
                if (entry != null && entry.view == v) entry.loadedOnce = true;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (request == null || !request.isForMainFrame()) return;
                SiteEntry entry = siteViews.get(id);
                if (entry == null || entry.view != v || entry.loadedOnce) return;
                final String msg = "The page did not open. Check the link and the internet connection.";
                destroySite(id);
                if (webView != null) {
                    try {
                        webView.evaluateJavascript("window.__launcherSiteFail && window.__launcherSiteFail("
                                + JSONObject.quote(id) + "," + JSONObject.quote(msg) + ");", null);
                    } catch (Exception e) {
                        /* ignore */
                    }
                }
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
                return pickFile(callback, params);
            }
        });
        return view;
    }

    private boolean pickFile(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
        }
        filePathCallback = callback;

        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        String type = "*/*";
        try {
            String[] accept = params == null ? null : params.getAcceptTypes();
            if (accept != null && accept.length > 0 && accept[0] != null && !accept[0].trim().isEmpty()) {
                String first = accept[0].split(",")[0].trim();
                if (!first.startsWith(".")) {
                    type = first;
                }
            }
            if (params != null) {
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                        params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
            }
        } catch (Exception e) {
            /* keep the defaults */
        }
        intent.setType(type);

        try {
            filePicker.launch(Intent.createChooser(intent, "Pick a file"));
            return true;
        } catch (Exception e) {
            filePathCallback = null;
            callback.onReceiveValue(null);
            return false;
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(BG);
        window.setNavigationBarColor(BG);
        WindowInsetsControllerCompat bars = new WindowInsetsControllerCompat(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        stripPx = Math.round(STRIP_DP * getResources().getDisplayMetrics().density);

        webView = new WebView(this);
        webView.setBackgroundColor(BG);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(webView);

        /* The strip of launcher that stays visible on the left while an app pane is open. */
        stripCatcher = new View(this);
        stripCatcher.setBackgroundColor(Color.TRANSPARENT);
        stripCatcher.setClickable(true);
        stripCatcher.setVisibility(View.GONE);
        FrameLayout.LayoutParams stripLp = new FrameLayout.LayoutParams(
                stripPx, ViewGroup.LayoutParams.MATCH_PARENT);
        stripLp.gravity = Gravity.START | Gravity.TOP;
        root.addView(stripCatcher, stripLp);
        stripCatcher.setOnClickListener(v -> {
            if (currentSiteId != null) hideSite(currentSiteId);
        });

        setContentView(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        webView.addJavascriptInterface(new LauncherBridge(), "AndroidLauncher");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme();
                if (scheme == null) return false;
                if (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https")) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                        intent.addCategory(Intent.CATEGORY_BROWSABLE);
                        startActivity(intent);
                    } catch (Exception e) {
                        /* ignore */
                    }
                    return true;
                }
                return !scheme.equalsIgnoreCase("file");
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                return pickFile(callback, params);
            }
        });

        final View decor = window.getDecorView();
        decor.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            Rect visible = new Rect();
            decor.getWindowVisibleDisplayFrame(visible);
            int rootHeight = decor.getRootView().getHeight();
            if (rootHeight <= 0) return;
            int hidden = rootHeight - visible.bottom;
            keyboardOpen = hidden > rootHeight * 0.15;
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (sheetOpen) {
                    closeKeyboard();
                    webView.evaluateJavascript("window.__launcherCloseSheet && window.__launcherCloseSheet();", null);
                    return;
                }
                if (siteLeaving) return;
                if (currentSiteId != null) {
                    hideSite(currentSiteId);
                    return;
                }
                if (webView.canGoBack()) {
                    webView.goBack();
                    return;
                }
                if (keyboardOpen) {
                    closeKeyboard();
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
            }
        });

        webView.loadUrl(START_URL);
    }

    private void closeKeyboard() {
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) {
            imm.hideSoftInputFromWindow(getWindow().getDecorView().getWindowToken(), 0);
        }
        try {
            if (currentSiteId != null) {
                SiteEntry entry = siteViews.get(currentSiteId);
                if (entry != null) entry.view.clearFocus();
            }
        } catch (Exception e) {
            /* ignore */
        }
        webView.clearFocus();
    }

    @Override
    protected void onDestroy() {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        for (String id : new ArrayList<>(siteViews.keySet())) destroySite(id);
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidLauncher");
            webView.destroy();
        }
        super.onDestroy();
    }
}
