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
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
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
import java.util.List;
import java.util.Set;

public class MainActivity extends ComponentActivity {
    private static final int BG = Color.parseColor("#000000");
    private static final String START_URL = "file:///android_asset/index.html";

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean keyboardOpen = false;
    private volatile boolean sheetOpen = false;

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

    /* Calls from the page: open links in the browser, launch phone apps, list phone apps. */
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

        webView = new WebView(this);
        webView.setBackgroundColor(BG);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(webView);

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
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                String type = "image/*";
                String[] accept = params.getAcceptTypes();
                if (accept != null && accept.length > 0 && accept[0] != null && !accept[0].trim().isEmpty()) {
                    String first = accept[0].split(",")[0].trim();
                    if (!first.startsWith(".")) {
                        type = first;
                    }
                }
                intent.setType(type);
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);

                try {
                    filePicker.launch(Intent.createChooser(intent, "Pick a picture"));
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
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
            imm.hideSoftInputFromWindow(webView.getWindowToken(), 0);
        }
        webView.clearFocus();
    }

    @Override
    protected void onDestroy() {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidLauncher");
            webView.destroy();
        }
        super.onDestroy();
    }
}
