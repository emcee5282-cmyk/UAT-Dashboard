package com.quicknotes.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.net.http.SslError;
import android.widget.Toast;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * "Notes": a full-screen WebView on the leader agent app (BuildConfig.APP_URL,
 * /tickets). The site owns login and sessions (1h hard / 10 min idle for
 * this app, enforced server-side); the app only keeps its cookie jar.
 */
public class MainActivity extends Activity {
    private static final int REQ_FILE = 41;

    private WebView web;
    private View offline;
    private boolean loadFailed;
    private String failedUrl;

    private Downloads downloads;
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraUri;
    private File cameraFile;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        web = findViewById(R.id.web);
        offline = findViewById(R.id.offline);
        findViewById(R.id.retry).setOnClickListener(v -> retry());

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
            if (scheme.equals("https") && isOwnHost(u)) {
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

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        if (web.getUrl() == null) web.loadUrl(BuildConfig.APP_URL);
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
                if (scheme.equals("https")) return false; // stay in the app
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
            if (!loadFailed) showWeb();
            CookieManager.getInstance().flush(); // keep the login across app restarts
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
                if (u == null || !"https".equalsIgnoreCase(u.getScheme()) || !isOwnHost(u)) return;
                downloads.saveBase64(base64, fileName, mimeType);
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
    }

    private void showWeb() {
        offline.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
    }

    private void retry() {
        loadFailed = false;
        String url = failedUrl != null ? failedUrl : BuildConfig.APP_URL;
        if (!url.startsWith("https://")) url = BuildConfig.APP_URL;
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

    // ---------- file upload (gallery or camera) ----------

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null); // never leave an old chooser hanging
            fileCallback = callback;
            boolean multiple = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;

            String[] accept = params.getAcceptTypes();
            List<String> mimes = new ArrayList<>();
            boolean images = false;
            if (accept != null) {
                for (String a : accept) {
                    if (a == null) continue;
                    for (String part : a.split(",")) {
                        String t = part.trim();
                        if (t.isEmpty()) continue;
                        if (t.startsWith("image/")) images = true;
                        if (t.contains("/")) mimes.add(t);
                    }
                }
            }
            if (mimes.isEmpty()) images = true; // unspecified: allow photos too

            Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            if (mimes.size() == 1) {
                pick.setType(mimes.get(0));
            } else {
                pick.setType("*/*");
                if (!mimes.isEmpty()) pick.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
            }
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);

            Intent chooser = Intent.createChooser(pick, getString(R.string.choose_image));
            Intent camera = images ? cameraIntent() : null;
            if (camera != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] {camera});

            try {
                startActivityForResult(chooser, REQ_FILE);
                return true;
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                return false;
            }
        }
    }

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
        if (requestCode != REQ_FILE) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        Uri[] result = null;
        if (resultCode == RESULT_OK) {
            if (data != null && data.getClipData() != null && data.getClipData().getItemCount() > 0
                    && !(cameraUri != null && cameraUri.equals(data.getClipData().getItemAt(0).getUri()))) {
                ClipData clip = data.getClipData();
                result = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) result[i] = clip.getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) {
                result = new Uri[] {data.getData()};
            } else if (cameraFile != null && cameraFile.length() > 0) {
                result = new Uri[] {cameraUri};
            }
        }
        if (fileCallback != null) fileCallback.onReceiveValue(result); // null = cancelled
        fileCallback = null;
    }

    // ---------- lifecycle ----------

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        web.destroy();
        super.onDestroy();
    }
}
