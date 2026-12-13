package com.quicknotes.app;

import android.animation.ArgbEvaluator;
import android.animation.ValueAnimator;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.animation.PathInterpolator;
import android.provider.MediaStore;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.net.http.SslError;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONTokener;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * "Notes": a full-screen WebView on the leader agent app (BuildConfig.APP_URL,
 * /tickets). The site owns login and sessions (1h hard / 5 min idle for
 * this app, enforced server-side). The app adds: no JavaScript while in the
 * background, logout after 5 minutes away, a wiped cookie jar on every new
 * process (swiped from recents), and bars coloured like the page.
 */
public class MainActivity extends Activity {
    // "away" = the site shows "Logged out: app left over 5 min." (app/lib/auth/logoutReason.ts).
    private static final String LOGIN_EXPIRED_PATH = "/login?expired=away";

    private WebView web;
    private View root;
    private View offline;
    private boolean loadFailed;
    private String failedUrl;
    /** Keep the WebView hidden until a /login page has loaded (logout in progress). */
    private boolean holdForLogin;
    /** onResume right after onCreate: onCreate already judged the session. */
    private boolean justCreated;

    /** The page's colour at the bottom edge (from the bars sampling): the attach sheet matches it. */
    private int pageBottom = Color.WHITE;
    // Bars as last applied ([status, navigation, page background]) — the start
    // point of a theme fade (animateBars).
    private int[] shownBars = {Color.WHITE, Color.WHITE, Color.WHITE};
    private ValueAnimator barAnim;
    // While a theme fade runs, the page-sampling path stays out of its way.
    private long barsAnimUntil;

    private Downloads downloads;
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraUri;
    private File cameraFile;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        root = findViewById(R.id.root);
        web = findViewById(R.id.web);
        applyBars(lastBarColors()); // the page's colours from last time, until it reports again
        offline = findViewById(R.id.offline);
        findViewById(R.id.retry).setOnClickListener(v -> retry());
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true); // debug builds only (emulator tests)

        // No Android autofill / password saving anywhere in the app.
        getWindow().getDecorView().setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true); // the picked / captured image is a content:// URI
        s.setSupportMultipleWindows(false); // target=_blank opens in this same view
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSaveFormData(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        // How the site recognises the app (Notes login page, app session rules).
        s.setUserAgentString(s.getUserAgentString() + " NotesApp/" + BuildConfig.VERSION_NAME);
        NotesApp.userAgent = s.getUserAgentString();

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);

        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());

        // Downloads (see Downloads.java): https → DownloadManager with the
        // session cookie; files built in the page (blob:/data:) → the bridge.
        downloads = new Downloads(this);
        web.addJavascriptInterface(new Bridge(), "NotesAppBridge");
        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, length) -> {
            Uri u = Uri.parse(url);
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
            if (scheme.equals(BuildConfig.SITE_SCHEME) && isOwnHost(u)) {
                downloads.enqueue(url, s.getUserAgentString(), contentDisposition, mimeType, length);
            } else if (scheme.equals("blob") || scheme.equals("data")) {
                // A blob: URL carries no real name (guessFileName gives "….bin",
                // which the type allowlist refuses) — send a bare name and let
                // the blob's checked MIME type supply the extension.
                web.evaluateJavascript(blobToBridgeJs(url, "download"), null);
            } else {
                openExternally(u);
            }
        });

        justCreated = true;
        if (NotesApp.freshProcess) {
            // New process = swiped from recents (or killed): never reuse the
            // old login. Saved page state is dropped too.
            NotesApp.freshProcess = false;
            AppSession.clearStopped(this);
            wipeSessionThenLoad(BuildConfig.APP_URL, true);
        } else if (AppSession.consumeBackgroundTooLong(this)) {
            // Back-button exit (process kept) and away for more than 5 minutes.
            logoutToLogin();
        } else {
            if (savedInstanceState != null) web.restoreState(savedInstanceState);
            if (web.getUrl() == null) web.loadUrl(BuildConfig.APP_URL);
        }
    }

    // ---------- app session rules (see AppSession) ----------

    /** Away too long: end the session, show only the login page. */
    private void logoutToLogin() {
        wipeSessionThenLoad(AppSession.siteOrigin() + LOGIN_EXPIRED_PATH, false);
    }

    /**
     * Ends the server session (best effort, with the current cookie), clears
     * cookies — and with wipeStorage also localStorage / IndexedDB / cache,
     * except the kept theme + language (PagePrefs) — then loads url. The WebView stays hidden until a /login page is shown,
     * so the old page is never visible.
     */
    private void wipeSessionThenLoad(String url, boolean wipeStorage) {
        holdForLogin = true;
        web.stopLoading();
        web.setVisibility(View.INVISIBLE);
        AppSession.serverLogoutAsync(AppSession.currentCookie(), null);
        if (wipeStorage) {
            WebStorage.getInstance().deleteAllData();
            web.clearCache(true);
        }
        CookieManager cm = CookieManager.getInstance();
        cm.removeAllCookies(removed -> {
            cm.flush();
            web.clearHistory();
            loadWithoutServiceWorker(url);
        });
    }

    // ---------- no service workers in the app ----------
    // The site registers /sw.js (agent pages) for browsers' offline page. In
    // the WebView a service worker's own requests go out WITHOUT the app's
    // "NotesApp/<version>" User-Agent, so a page loaded through it is the
    // browser version (e.g. the standard login instead of the Notes one).
    // The app has its own offline screen, so it simply keeps them off: on
    // every page it unregisters them and makes register() a no-op, and a
    // load after a wipe first visits the static /offline.html to drop any
    // left from before, then navigates on.

    private static final String NO_SW_JS = "(function(){var s=navigator.serviceWorker;if(!s)return;"
            + "try{if(!s.__notesNoSw){s.__notesNoSw=1;s.register=function(){return Promise.reject(new Error('no service workers in the app'))};}}catch(e){}"
            + "s.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister()})}).catch(function(){});})()";

    /** Set while the /offline.html bootstrap is loading: where to go next. */
    private String afterSwCleanup;

    private void loadWithoutServiceWorker(String url) {
        afterSwCleanup = url;
        web.loadUrl(AppSession.siteOrigin() + "/offline.html");
    }

    // Also writes the kept theme + language back (PagePrefs) before the
    // real page loads, so its first paint already uses them.
    private String swCleanupThenGo(String next) {
        String n = org.json.JSONObject.quote(next);
        return "(function(){" + PagePrefs.restoreJs(this) + "var go=function(){location.replace(" + n + ")};var s=navigator.serviceWorker;"
                + "if(!s){go();return;}var done=false;var once=function(){if(!done){done=true;go();}};setTimeout(once,1500);"
                + "s.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister()}))})"
                + ".then(once,once);})()";
    }

    private void startLogoutService() {
        try {
            startService(new Intent(this, LogoutOnRemoveService.class));
        } catch (RuntimeException ignored) {
            // Background start refused: the fresh-process wipe still covers a swipe.
        }
    }

    // ---------- status / navigation bars follow the page ----------
    // The page's own colour at the top and bottom edge (first non-transparent
    // background walking up from the element there), body as the fallback.
    // Also installs a watcher once per page that reports theme changes
    // (data-theme / class / style on <html> or <body>, prefers-color-scheme).

    private static final String BARS_JS = "(function(){"
            + "function bg(e){while(e&&e.nodeType===1){var c=getComputedStyle(e).backgroundColor;"
            + "var m=/rgba?\\(([^)]*)\\)/.exec(c||'');if(m){var p=m[1].split(/[\\s,\\/]+/);"
            + "if(p.length<4||parseFloat(p[3])>=0.5)return c;}e=e.parentElement;}return '';}"
            + "var w=window.innerWidth,h=window.innerHeight,d=document;"
            + "var b=bg(d.body)||bg(d.documentElement);"
            + "var t=bg(d.elementFromPoint(w/2,1))||b;var n=bg(d.elementFromPoint(w/2,h-2))||b;"
            // Flags live on the watched elements: React can swap <html>/<body>
            // during a navigation, and the new ones need their own watcher.
            + "if(window.NotesAppBridge){var f=function(){try{window.NotesAppBridge.barsChanged()}catch(x){}};"
            + "var o={attributes:true,attributeFilter:['data-theme','class','style']};"
            + "[d.documentElement,d.body].forEach(function(el){if(el&&!el.__notesBars){el.__notesBars=1;new MutationObserver(f).observe(el,o);}});"
            + "if(!d.__notesBars){d.__notesBars=1;new MutationObserver(f).observe(d,{childList:true});}" // <html> swapped
            + "var de=d.documentElement;if(de&&!de.__notesBarsKids){de.__notesBarsKids=1;new MutationObserver(f).observe(de,{childList:true});}" // <body> swapped
            + "if(!window.__notesBarsMq){window.__notesBarsMq=1;"
            + "try{window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',f)}catch(x){}}}"
            + "return JSON.stringify([t,n,b]);})()";

    private final Runnable sampleBars = this::sampleBarsNow;
    // Again a little later: catches colour transitions and late theme scripts.
    private final Runnable sampleBarsLate = this::sampleBarsNow;

    private void sampleBarsSoon() {
        if (web == null) return;
        web.removeCallbacks(sampleBars);
        web.removeCallbacks(sampleBarsLate);
        web.postDelayed(sampleBars, 60);
        web.postDelayed(sampleBarsLate, 500);
    }

    private void sampleBarsNow() {
        if (web == null || holdForLogin || offline.getVisibility() == View.VISIBLE) return;
        if (SystemClock.uptimeMillis() < barsAnimUntil) return; // a theme fade owns the bars
        web.evaluateJavascript(BARS_JS, value -> {
            int[] c = parseBars(value);
            if (c == null) return;
            applyBars(c);
            rememberBarColors(c);
        });
    }

    /** evaluateJavascript result (a JSON string holding [top, bottom, body]) → colours. */
    private static int[] parseBars(String value) {
        try {
            Object o = new JSONTokener(value).nextValue();
            if (!(o instanceof String)) return null;
            JSONArray a = new JSONArray((String) o);
            Integer body = BarColors.parse(a.optString(2));
            Integer top = BarColors.parse(a.optString(0));
            Integer bottom = BarColors.parse(a.optString(1));
            if (body == null) body = top != null ? top : bottom;
            if (body == null) return null;
            return new int[] {top != null ? top : body, bottom != null ? bottom : body, body};
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Theme switch (1.0.4): the page hands over its new edge colours at the
     * moment it starts its own crossfade (app/components/agent/theme.ts), and
     * the bars fade over the same time with the same CSS "ease" curve, so the
     * whole screen changes together instead of the bars snapping in a beat
     * late. Light/dark bar icons flip half-way (applyBars per frame).
     */
    private void animateBars(int[] to, long ms) {
        if (barAnim != null) barAnim.cancel();
        if (web != null) {
            web.removeCallbacks(sampleBars);
            web.removeCallbacks(sampleBarsLate);
        }
        if (ms <= 0 || !ValueAnimator.areAnimatorsEnabled()) {
            barsAnimUntil = 0;
            applyBars(to);
            rememberBarColors(to);
            return;
        }
        final int[] from = shownBars.clone();
        final ArgbEvaluator ev = new ArgbEvaluator();
        barsAnimUntil = SystemClock.uptimeMillis() + ms + 50;
        ValueAnimator a = ValueAnimator.ofFloat(0f, 1f);
        a.setDuration(ms);
        a.setInterpolator(new PathInterpolator(0.25f, 0.1f, 0.25f, 1f)); // CSS "ease"
        a.addUpdateListener(v -> {
            float f = (float) v.getAnimatedValue();
            applyBars(new int[] {
                (int) ev.evaluate(f, from[0], to[0]),
                (int) ev.evaluate(f, from[1], to[1]),
                (int) ev.evaluate(f, from[2], to[2]),
            });
        });
        a.addListener(new android.animation.AnimatorListenerAdapter() {
            private boolean cancelled;
            @Override public void onAnimationCancel(android.animation.Animator x) { cancelled = true; }
            @Override public void onAnimationEnd(android.animation.Animator x) {
                if (cancelled) return;
                barsAnimUntil = 0;
                applyBars(to);
                rememberBarColors(to);
            }
        });
        barAnim = a;
        a.start();
    }

    /** [status bar, navigation bar, background behind the page]. */
    @SuppressWarnings("deprecation")
    private void applyBars(int[] c) {
        Window w = getWindow();
        w.setStatusBarColor(c[0]);
        w.setNavigationBarColor(c[1]);
        if (Build.VERSION.SDK_INT >= 29) {
            w.setStatusBarContrastEnforced(false);
            w.setNavigationBarContrastEnforced(false);
        }
        pageBottom = c[1];
        shownBars = new int[] {c[0], c[1], c[2]};
        root.setBackgroundColor(c[2]);
        web.setBackgroundColor(c[2]);
        boolean lightTop = BarColors.isLight(c[0]);
        boolean lightBottom = BarColors.isLight(c[1]);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController ic = w.getInsetsController();
            if (ic != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                int look = (lightTop ? WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS : 0)
                        | (lightBottom ? WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS : 0);
                ic.setSystemBarsAppearance(look, mask);
            }
        } else {
            View decor = w.getDecorView();
            int flags = decor.getSystemUiVisibility()
                    & ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            if (lightTop) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (lightBottom) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            decor.setSystemUiVisibility(flags);
        }
    }

    private SharedPreferences barPrefs() {
        return getSharedPreferences("bars", MODE_PRIVATE);
    }

    private int[] lastBarColors() {
        SharedPreferences p = barPrefs();
        if (!p.contains("body")) {
            // First run: follow the phone until the page reports its colours.
            boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
            int c = night ? Color.rgb(0x0E, 0x10, 0x15) : Color.WHITE;
            return new int[] {c, c, c};
        }
        return new int[] {p.getInt("top", Color.WHITE), p.getInt("bottom", Color.WHITE), p.getInt("body", Color.WHITE)};
    }

    private void rememberBarColors(int[] c) {
        barPrefs().edit().putInt("top", c[0]).putInt("bottom", c[1]).putInt("body", c[2]).apply();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        sampleBarsSoon(); // light/dark switched (uiMode is in configChanges), rotation, etc.
    }

    // ---------- links: our host stays in the app, the rest go to the browser ----------

    static boolean isOwnHost(Uri u) {
        String host = u.getHost();
        return host != null && (host.equalsIgnoreCase(BuildConfig.APP_HOST) || host.toLowerCase().endsWith("." + BuildConfig.APP_HOST));
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
            if (isOwnHost(u)) {
                if (scheme.equals(BuildConfig.SITE_SCHEME)) return false; // stay in the app
                if (scheme.equals("http")) { // HTTPS only: upgrade, never load plain http
                    view.loadUrl(u.buildUpon().scheme("https").build().toString());
                    return true;
                }
            }
            if (scheme.equals("blob") || scheme.equals("data") || scheme.equals("about")) return false;
            openExternally(u);
            return true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            CookieManager.getInstance().flush(); // keep the login across app restarts
            if (afterSwCleanup != null && isOwnHost(Uri.parse(url == null ? "" : url))) {
                // The bootstrap page: drop service workers, then go on (see loadWithoutServiceWorker).
                String next = afterSwCleanup;
                afterSwCleanup = null;
                view.evaluateJavascript(swCleanupThenGo(next), null);
                return;
            }
            view.evaluateJavascript(NO_SW_JS, null);
            view.evaluateJavascript(PagePrefs.WATCH_JS, null);
            if (holdForLogin) {
                // Logging out: only a login page may become visible.
                String path = url == null ? null : Uri.parse(url).getPath();
                if (path == null || !path.startsWith("/login")) return;
                holdForLogin = false;
                view.clearHistory(); // Back can't return to the old pages
            }
            if (!loadFailed) showWeb();
            sampleBarsSoon();
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            sampleBarsSoon(); // in-page navigation and overlays (pushState)
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showOffline(request.getUrl().toString());
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel(); // never proceed on a bad certificate
            showOffline(error.getUrl());
        }
    }

    private void openExternally(Uri u) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, u);
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_SHORT).show();
        }
    }

    // ---------- downloads: JavaScript bridge ----------
    // window.NotesAppBridge.saveFile(base64, fileName, mimeType) — called by
    // the site's saveBlob() (app/lib/saveBlob.ts) for files it builds in the
    // page. Honoured only while the WebView shows our own https site.

    private class Bridge {
        @JavascriptInterface
        public void saveFile(String base64, String fileName, String mimeType) {
            if (!Downloads.base64WithinLimit(base64)) {
                runOnUiThread(() -> android.widget.Toast.makeText(MainActivity.this, "File is too large (max 25 MB)", android.widget.Toast.LENGTH_SHORT).show());
                return;
            }
            runOnUiThread(() -> {
                String current = web.getUrl();
                Uri u = current == null ? null : Uri.parse(current);
                if (u == null || !BuildConfig.SITE_SCHEME.equalsIgnoreCase(u.getScheme()) || !isOwnHost(u)) return;
                downloads.saveBase64(base64, fileName, mimeType);
            });
        }

        // Called by PagePrefs.WATCH_JS: the page saved its theme or language.
        @JavascriptInterface
        public void pagePref(String key, String value) {
            if (!PagePrefs.valid(key, value)) return;
            runOnUiThread(() -> {
                String current = web.getUrl();
                Uri u = current == null ? null : Uri.parse(current);
                if (u == null || !BuildConfig.SITE_SCHEME.equalsIgnoreCase(u.getScheme()) || !isOwnHost(u)) return;
                PagePrefs.save(MainActivity.this, key, value);
            });
        }

        // Called by the watcher BARS_JS installs: the page's theme may have changed.
        @JavascriptInterface
        public void barsChanged() {
            runOnUiThread(MainActivity.this::sampleBarsSoon);
        }

        // 1.0.4: the page's theme switch — its new top / bottom / body colours
        // (CSS colour strings) and its crossfade length. The bars fade with it.
        @JavascriptInterface
        public void themeBars(String top, String bottom, String body, int durationMs) {
            Integer bg = BarColors.parse(body);
            Integer t = BarColors.parse(top);
            Integer b = BarColors.parse(bottom);
            if (bg == null) bg = t != null ? t : b;
            if (bg == null) return;
            final int[] to = {t != null ? t : bg, b != null ? b : bg, bg};
            final long ms = Math.max(0, Math.min(durationMs, 1000));
            runOnUiThread(() -> {
                String current = web.getUrl();
                Uri u = current == null ? null : Uri.parse(current);
                if (u == null || !BuildConfig.SITE_SCHEME.equalsIgnoreCase(u.getScheme()) || !isOwnHost(u)) return;
                animateBars(to, ms);
            });
        }
    }

    // Fallback for a blob:/data: link the site didn't route through saveBlob():
    // read it in the page and hand the bytes to the bridge.
    private static String blobToBridgeJs(String url, String name) {
        String u = org.json.JSONObject.quote(url);
        String n = org.json.JSONObject.quote(name);
        return "(function(){fetch(" + u + ").then(function(r){return r.blob();}).then(function(b){"
                + "var f=new FileReader();f.onload=function(){var s=String(f.result);"
                + "window.NotesAppBridge.saveFile(s.slice(s.indexOf(',')+1)," + n + ",b.type||'application/octet-stream');};"
                + "f.readAsDataURL(b);});})()";
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        if (!downloads.onPermissionResult(requestCode, results)) super.onRequestPermissionsResult(requestCode, permissions, results);
    }

    // ---------- offline screen ----------

    private void showOffline(String url) {
        loadFailed = true;
        failedUrl = url;
        web.setVisibility(View.INVISIBLE);
        offline.setVisibility(View.VISIBLE);
        applyBars(new int[] {Color.WHITE, Color.WHITE, Color.WHITE}); // the offline screen is white
    }

    private void showWeb() {
        offline.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
    }

    private void retry() {
        loadFailed = false;
        String url = failedUrl != null ? failedUrl : BuildConfig.APP_URL;
        if (!url.startsWith(BuildConfig.SITE_SCHEME + "://")) url = BuildConfig.APP_URL;
        web.loadUrl(url);
    }

    // ---------- back button ----------
    // The agent app opens overlays (ticket chat, New ticket, sheets) as
    // same-URL history entries tagged {ag: ...} (app/components/agent/
    // backStack.ts). So: an open overlay → go back (closes it); otherwise
    // exit only from Tickets or Login, and go back through pages elsewhere.

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (offline.getVisibility() == View.VISIBLE) {
            if (web.canGoBack()) {
                loadFailed = false;
                showWeb();
                web.goBack();
            } else {
                finish();
            }
            return;
        }
        web.evaluateJavascript("(function(){var s=history.state;return !!(s&&s.ag);})()", value -> {
            boolean overlayOpen = "true".equals(value);
            if (overlayOpen && web.canGoBack()) {
                web.goBack();
            } else if (isExitPage(web.getUrl()) || !web.canGoBack()) {
                finish();
            } else {
                web.goBack();
            }
        });
    }

    static boolean isExitPage(String url) {
        if (url == null) return true;
        String path = Uri.parse(url).getPath();
        if (path == null || path.isEmpty()) return true;
        if (path.length() > 1 && path.endsWith("/")) path = path.substring(0, path.length() - 1);
        return path.equals("/tickets") || path.equals("/login");
    }

    // ---------- file upload: attach sheet → camera / Photo Picker / files ----------
    // Every onShowFileChooser is answered exactly once (a file, or null =
    // cancelled): otherwise the page's <input type=file> never fires again.

    private static final int REQ_CAMERA = 42;
    private static final int REQ_GALLERY = 43;
    private static final int REQ_FILES = 44;
    /** Google Play services' Photo Picker for phones before Android 11-13. */
    private static final String GMS_PICK_IMAGES = "com.google.android.gms.provider.action.PICK_IMAGES";
    private static final int MAX_PICK = 10;

    private android.app.Dialog attachSheet;
    private boolean pickMultiple;
    private AttachRules.Accept pickAccept;

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (attachSheet != null) attachSheet.dismiss();
            answerFileChooser(null); // never leave an old chooser hanging
            fileCallback = callback;
            final ValueCallback<Uri[]> mine = callback;
            pickMultiple = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
            pickAccept = AttachRules.parse(params.getAcceptTypes());

            boolean camera = pickAccept.images && hasCamera();
            if (!pickAccept.images) {
                openPicker(AttachSheet.Choice.FILES); // e.g. the .xlsx template: no sheet
            } else if (params.isCaptureEnabled() && camera) {
                openPicker(AttachSheet.Choice.CAMERA); // <input capture>
            } else {
                List<AttachSheet.Choice> choices = AttachSheet.list(camera, true, pickAccept.others);
                // Read the page colour now (not the last sample), so the sheet matches it.
                web.evaluateJavascript(BARS_JS, value -> {
                    int[] c = parseBars(value);
                    if (c != null) pageBottom = c[1];
                    if (fileCallback == mine) showAttachSheet(choices, mine);
                });
            }
            return true;
        }
    }

    private void showAttachSheet(List<AttachSheet.Choice> choices, ValueCallback<Uri[]> mine) {
        if (isFinishing() || isDestroyed()) {
            answerFileChooser(null);
            return;
        }
        attachSheet = AttachSheet.show(this, choices, !BarColors.isLight(pageBottom), "bn".equals(PagePrefs.get(this, "lang")),
                navBarHeight(), new AttachSheet.Listener() {
                    @Override
                    public void onPick(AttachSheet.Choice c) {
                        if (fileCallback != mine) return; // a newer chooser took over
                        attachSheet = null;
                        openPicker(c);
                    }

                    @Override
                    public void onCancel() {
                        // Dismiss is reported later: answer only our own request.
                        if (fileCallback != mine) return;
                        attachSheet = null;
                        answerFileChooser(null);
                    }
                });
    }

    @SuppressWarnings("deprecation")
    private int navBarHeight() {
        android.view.WindowInsets wi = getWindow().getDecorView().getRootWindowInsets();
        return wi == null ? 0 : wi.getSystemWindowInsetBottom();
    }

    /** Hands the result (null = cancelled) to the page, once. */
    private void answerFileChooser(Uri[] result) {
        ValueCallback<Uri[]> cb = fileCallback;
        fileCallback = null;
        if (cb != null) {
            try {
                cb.onReceiveValue(result);
            } catch (RuntimeException ignored) {
                // The page is gone; nothing to answer.
            }
        }
    }

    private boolean hasCamera() {
        return new Intent(MediaStore.ACTION_IMAGE_CAPTURE).resolveActivity(getPackageManager()) != null;
    }

    private void openPicker(AttachSheet.Choice c) {
        Intent i;
        int req;
        switch (c) {
            case CAMERA:
                i = cameraIntent();
                req = REQ_CAMERA;
                break;
            case GALLERY:
                i = galleryIntent();
                req = REQ_GALLERY;
                break;
            default:
                i = filesIntent();
                req = REQ_FILES;
                break;
        }
        if (i == null) {
            answerFileChooser(null);
            return;
        }
        try {
            startActivityForResult(i, req);
        } catch (ActivityNotFoundException | SecurityException e) {
            if (req == REQ_GALLERY) { // the picker vanished: fall back to the documents picker
                try {
                    startActivityForResult(documentsImageIntent(), REQ_GALLERY);
                    return;
                } catch (ActivityNotFoundException | SecurityException ignored) {
                    // fall through
                }
            }
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_SHORT).show();
            answerFileChooser(null);
        }
    }

    private Intent galleryIntent() {
        int ext = 0;
        if (Build.VERSION.SDK_INT >= 30) ext = android.os.ext.SdkExtensions.getExtensionVersion(Build.VERSION_CODES.R);
        boolean gms = new Intent(GMS_PICK_IMAGES).resolveActivity(getPackageManager()) != null;
        AttachRules.Gallery kind = AttachRules.gallery(Build.VERSION.SDK_INT, ext, gms);
        if (kind == AttachRules.Gallery.DOCUMENTS) return documentsImageIntent();

        Intent i = new Intent(kind == AttachRules.Gallery.SYSTEM_PHOTO_PICKER ? MediaStore.ACTION_PICK_IMAGES : GMS_PICK_IMAGES);
        // One specific image type (e.g. image/png) narrows the picker; image/* = all photos.
        String type = "image/*";
        if (pickAccept != null && pickAccept.mimes.size() == 1 && pickAccept.mimes.get(0).startsWith("image/")
                && !pickAccept.mimes.get(0).equals("image/*")) {
            type = pickAccept.mimes.get(0);
        }
        i.setType(type);
        if (pickMultiple) {
            int max = MAX_PICK;
            if (kind == AttachRules.Gallery.SYSTEM_PHOTO_PICKER) max = Math.min(max, MediaStore.getPickImagesMaxLimit());
            i.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, max);
        }
        return i;
    }

    private Intent documentsImageIntent() {
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.setType("image/*");
        pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, pickMultiple);
        return pick;
    }

    private Intent filesIntent() {
        List<String> mimes = pickAccept == null ? new ArrayList<>() : pickAccept.mimes;
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        // Extensions (.xlsx) can't be passed as types: show everything then,
        // and the page checks the file it gets (it always does).
        boolean onlyMimes = pickAccept != null && !pickAccept.mimes.isEmpty();
        if (onlyMimes && mimes.size() == 1) {
            pick.setType(mimes.get(0));
        } else {
            pick.setType("*/*");
            if (onlyMimes) pick.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
        }
        pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, pickMultiple);
        return pick;
    }

    /** The system camera app, writing into our CaptureProvider file. No CAMERA permission needed. */
    private Intent cameraIntent() {
        Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        if (cam.resolveActivity(getPackageManager()) == null) return null;
        File dir = CaptureProvider.dir(this);
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
            f.delete();
        cameraFile = new File(dir, "photo_" + System.currentTimeMillis() + ".jpg");
        cameraUri = CaptureProvider.uriFor(cameraFile);
        cam.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
        cam.setClipData(ClipData.newRawUri("", cameraUri));
        cam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return cam;
    }

    @SuppressWarnings("deprecation")
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQ_CAMERA && requestCode != REQ_GALLERY && requestCode != REQ_FILES) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        Uri[] result = null;
        if (resultCode == RESULT_OK) {
            if (requestCode == REQ_CAMERA) {
                if (cameraFile != null && cameraFile.length() > 0) result = new Uri[] {cameraUri};
            } else if (data != null && data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                ClipData clip = data.getClipData();
                int n = pickMultiple ? clip.getItemCount() : 1;
                result = new Uri[n];
                for (int i = 0; i < n; i++) result[i] = clip.getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) {
                result = new Uri[] {data.getData()};
            }
        }
        answerFileChooser(result); // null = cancelled
    }

    // ---------- lifecycle ----------

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    // In the background no JavaScript runs at all (no polls, no presence
    // pings): onPause pauses this page and every WebView timer.

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
        web.onPause();
        web.pauseTimers();
    }

    @Override
    protected void onStop() {
        super.onStop();
        AppSession.markStopped(this);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (justCreated) {
            justCreated = false; // onCreate already judged this start
        } else if (AppSession.consumeBackgroundTooLong(this)) {
            logoutToLogin(); // hides the page before it's drawn again
        }
        web.resumeTimers();
        web.onResume();
        startLogoutService();
    }

    @Override
    protected void onDestroy() {
        if (attachSheet != null) attachSheet.dismiss(); // answers the page (cancelled)
        answerFileChooser(null);
        web.destroy();
        super.onDestroy();
    }
}
