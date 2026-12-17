package com.quicknotes.app;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;

import android.webkit.URLUtil;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Everything that lands a file in Downloads.
 *
 * 1. Real https downloads → Android's DownloadManager, with the WebView's
 *    session cookie, the app User-Agent and x-background-poll: 1 (a download
 *    never counts as activity for the server's idle timer). DownloadManager
 *    shows the system "download complete" notification itself.
 * 2. Files the site builds in the browser (Balance Export, the 6+ shops
 *    template, a saved chat photo — all blob: URLs DownloadManager can't
 *    fetch) → bytes arrive through the JavaScript bridge and are written here,
 *    followed by a "download complete" notification.
 *
 * Android 8–9 need the storage permission for Downloads (asked on first
 * download); Android 10+ needs none. Android 13+ asks once for notifications.
 */
final class Downloads {
    static final int REQ_STORAGE = 51;
    static final int REQ_NOTIFY = 52;
    private static final String CHANNEL = "downloads";
    static final int MAX_BYTES = 25 * 1024 * 1024;

    private final Activity activity;
    private Runnable pendingStorage; // download waiting for the storage grant (Android 8–9)
    private Runnable pendingNotify; // notification waiting for the notification grant (13+)

    Downloads(Activity activity) {
        this.activity = activity;
    }

    // ---------- 1. server downloads ----------

    void enqueue(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
        final String name = typedName(URLUtil.guessFileName(url, contentDisposition, mimeType), mimeType);
        if (name == null) {
            toast("This file type can't be saved");
            return;
        }
        if (contentLength > MAX_BYTES) {
            toast("File is too large (max 25 MB)");
            return;
        }
        withStorage(() -> {
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) r.addRequestHeader("Cookie", cookie);
            r.addRequestHeader("User-Agent", userAgent);
            r.addRequestHeader("x-background-poll", "1");
            r.setMimeType(ALLOWED.get(extOf(name)));
            r.setTitle(name);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            DownloadManager dm = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
            dm.enqueue(r);
            toast("Downloading " + name);
        });
    }

    // ---------- 2. files built in the page ----------

    void saveBase64(String base64, String fileName, String mimeType) {
        // Type first (cheap): only .xlsx, .csv and images are ever saved.
        final String name = typedName(fileName, mimeType);
        if (name == null) {
            toast("This file type can't be saved");
            return;
        }
        final String mime = ALLOWED.get(extOf(name)); // from our list, never the page's claim
        final byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            toast("Download failed");
            return;
        }
        String problem = validate(name, bytes);
        if (problem != null) {
            toast(problem.equals(TOO_LARGE) ? "File is too large (max 25 MB)"
                    : problem.equals(BAD_TYPE) ? "This file type can't be saved" : "Download failed");
            return;
        }
        withStorage(() -> {
            try {
                Uri saved = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? saveMediaStore(name, mime, bytes) : saveLegacy(name, mime, bytes);
                toast("Saved to Downloads: " + name);
                if (saved != null) notifyDone(name, mime, saved);
            } catch (Exception e) {
                toast("Download failed");
            }
        });
    }

    private Uri saveMediaStore(String name, String mime, byte[] bytes) throws Exception {
        ContentResolver cr = activity.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.Downloads.DISPLAY_NAME, name);
        v.put(MediaStore.Downloads.MIME_TYPE, mime);
        v.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (uri == null) throw new IllegalStateException("insert");
        try (OutputStream out = cr.openOutputStream(uri)) {
            if (out == null) throw new IllegalStateException("open");
            out.write(bytes);
        } catch (Exception e) {
            cr.delete(uri, null, null);
            throw e;
        }
        v.clear();
        v.put(MediaStore.Downloads.IS_PENDING, 0);
        cr.update(uri, v, null, null);
        return uri;
    }

    @SuppressWarnings("deprecation")
    private Uri saveLegacy(String name, String mime, byte[] bytes) throws Exception {
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        File f = unique(dir, name);
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(bytes);
        }
        // Android 8–9: the system's own "download complete" notification.
        DownloadManager dm = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        dm.addCompletedDownload(f.getName(), f.getName(), true, mime, f.getAbsolutePath(), f.length(), true);
        return null; // notification already shown by DownloadManager
    }

    private static File unique(File dir, String name) {
        File f = new File(dir, name);
        if (!f.exists()) return f;
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; ; i++) {
            f = new File(dir, base + " (" + i + ")" + ext);
            if (!f.exists()) return f;
        }
    }

    // ---------- notification (Android 10+) ----------

    private void notifyDone(String name, String mime, Uri uri) {
        Runnable post = () -> {
            NotificationManager nm = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_DEFAULT));
            Intent open = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            PendingIntent pi = PendingIntent.getActivity(activity, (int) System.currentTimeMillis(), open,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification n = new Notification.Builder(activity, CHANNEL)
                    .setSmallIcon(android.R.drawable.stat_sys_download_done)
                    .setContentTitle(name)
                    .setContentText("Download complete")
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .build();
            nm.notify((int) (System.currentTimeMillis() & 0x7fffffff), n);
        };
        if (Build.VERSION.SDK_INT >= 33
                && activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            pendingNotify = post;
            activity.requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
        } else {
            post.run();
        }
    }

    // ---------- permissions ----------

    private void withStorage(Runnable r) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                || activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) {
            r.run();
            return;
        }
        pendingStorage = r;
        activity.requestPermissions(new String[] {Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE);
    }

    /** Returns true when the request code was ours. */
    boolean onPermissionResult(int requestCode, int[] results) {
        boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (requestCode == REQ_STORAGE) {
            Runnable r = pendingStorage;
            pendingStorage = null;
            if (granted && r != null) r.run();
            else if (!granted) toast("Storage permission is needed to save downloads");
            return true;
        }
        if (requestCode == REQ_NOTIFY) {
            Runnable r = pendingNotify;
            pendingNotify = null;
            if (granted && r != null) r.run();
            return true;
        }
        return false;
    }

    // ---------- names ----------

    // ---------- checks (pure Java, unit-tested in DownloadsRulesTest) ----------

    static final String EMPTY = "empty";
    static final String TOO_LARGE = "too_large";
    static final String BAD_TYPE = "bad_type";

    /** Base64 text the bridge accepts at all: no more than MAX_BYTES once decoded. */
    static boolean base64WithinLimit(String base64) {
        return base64 != null && base64.length() <= MAX_BYTES / 3 * 4 + 8;
    }

    /**
     * Why a decoded file can't be saved (EMPTY / TOO_LARGE / BAD_TYPE), or
     * null when it can. typedName is typedName()'s result (null = bad type).
     */
    static String validate(String typedName, byte[] bytes) {
        if (typedName == null) return BAD_TYPE;
        if (bytes == null || bytes.length == 0) return EMPTY;
        if (bytes.length > MAX_BYTES) return TOO_LARGE;
        if (!contentMatches(extOf(typedName), bytes)) return BAD_TYPE;
        return null;
    }

    // ---------- names and types ----------

    /** The only files the app saves: extension → the MIME type it's saved as. */
    static final Map<String, String> ALLOWED = new HashMap<>();
    static {
        ALLOWED.put("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        ALLOWED.put("csv", "text/csv");
        ALLOWED.put("jpg", "image/jpeg");
        ALLOWED.put("jpeg", "image/jpeg");
        ALLOWED.put("png", "image/png");
        ALLOWED.put("webp", "image/webp");
        ALLOWED.put("gif", "image/gif");
    }
    private static final Map<String, String> EXT_FOR_MIME = new HashMap<>();
    static {
        EXT_FOR_MIME.put("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx");
        EXT_FOR_MIME.put("text/csv", "csv");
        EXT_FOR_MIME.put("image/jpeg", "jpg");
        EXT_FOR_MIME.put("image/png", "png");
        EXT_FOR_MIME.put("image/webp", "webp");
        EXT_FOR_MIME.put("image/gif", "gif");
    }

    /**
     * Makes a file name safe: no folders ('/', '\'), no "..", no control
     * characters or characters Android/Windows reject, no leading dots or
     * spaces, at most 120 characters — and the extension always survives
     * (only the part before it is shortened).
     */
    static String cleanName(String name) {
        String n = name == null ? "" : name;
        n = n.replaceAll("[\\p{Cntrl}\\u2028\\u2029\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]", ""); // incl. bidi tricks
        n = n.replaceAll("[\\\\/:*?\"<>|]", "_");
        n = n.replaceAll("\\.{2,}", ".");
        n = n.trim().replaceAll("^[.\\s]+", "").replaceAll("[.\\s]+$", "");
        if (n.isEmpty()) n = "download";
        int dot = n.lastIndexOf('.');
        String base = dot > 0 ? n.substring(0, dot) : n;
        String ext = dot > 0 ? n.substring(dot) : "";
        if (ext.length() > 10) { // not a real extension
            base = n;
            ext = "";
        }
        int room = 120 - ext.length();
        if (base.length() > room) base = base.substring(0, room).trim();
        if (base.isEmpty()) base = "download";
        return base + ext;
    }

    static String extOf(String name) {
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
    }

    /**
     * Cleaned name with an allowed extension, or null when the file isn't one
     * of the allowed types. A name without an extension gets one from an
     * allowed MIME type; any other extension is refused.
     */
    static String typedName(String rawName, String mimeType) {
        String n = cleanName(rawName);
        String ext = extOf(n);
        if (ext.isEmpty() || !ALLOWED.containsKey(ext)) {
            String mime = mimeType == null ? "" : mimeType.split(";")[0].trim().toLowerCase(Locale.ROOT);
            String fromMime = EXT_FOR_MIME.get(mime);
            if (fromMime == null || !ext.isEmpty()) return null; // unknown type, or a disallowed extension
            n = cleanName(n + "." + fromMime);
        }
        return n;
    }

    /** The bytes must really be what the extension says (file signatures). */
    static boolean contentMatches(String ext, byte[] b) {
        switch (ext) {
            case "xlsx": // zip container
                return starts(b, 0x50, 0x4B, 0x03, 0x04);
            case "png":
                return starts(b, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A);
            case "jpg":
            case "jpeg":
                return starts(b, 0xFF, 0xD8, 0xFF);
            case "gif":
                return starts(b, 'G', 'I', 'F', '8');
            case "webp":
                return b.length >= 12 && starts(b, 'R', 'I', 'F', 'F') && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P';
            case "csv": // plain text: no NUL bytes
                for (int i = 0, end = Math.min(b.length, 64 * 1024); i < end; i++) if (b[i] == 0) return false;
                return true;
            default:
                return false;
        }
    }

    private static boolean starts(byte[] b, int... sig) {
        if (b.length < sig.length) return false;
        for (int i = 0; i < sig.length; i++) if ((b[i] & 0xFF) != sig[i]) return false;
        return true;
    }

    private void toast(String msg) {
        activity.runOnUiThread(() -> Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show());
    }
}
