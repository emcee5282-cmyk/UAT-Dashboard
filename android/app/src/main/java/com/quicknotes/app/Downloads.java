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
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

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

    void enqueue(String url, String userAgent, String contentDisposition, String mimeType) {
        withStorage(() -> {
            String name = cleanName(URLUtil.guessFileName(url, contentDisposition, mimeType));
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) r.addRequestHeader("Cookie", cookie);
            r.addRequestHeader("User-Agent", userAgent);
            r.addRequestHeader("x-background-poll", "1");
            if (mimeType != null && !mimeType.isEmpty()) r.setMimeType(mimeType);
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
        final byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            toast("Download failed");
            return;
        }
        if (bytes.length == 0 || bytes.length > MAX_BYTES) {
            toast("Download failed");
            return;
        }
        final String mime = mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType;
        final String name = withExtension(cleanName(fileName), mime);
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

    static String cleanName(String name) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        while (n.startsWith(".")) n = n.substring(1);
        if (n.isEmpty()) n = "download";
        return n.length() > 120 ? n.substring(n.length() - 120) : n;
    }

    private static String withExtension(String name, String mime) {
        if (name.lastIndexOf('.') > 0) return name;
        String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
        return ext == null ? name : name + "." + ext;
    }

    private void toast(String msg) {
        activity.runOnUiThread(() -> Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show());
    }
}
