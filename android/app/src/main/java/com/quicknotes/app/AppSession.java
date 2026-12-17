package com.quicknotes.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.webkit.CookieManager;

import java.net.HttpURLConnection;
import java.net.URL;

/**
 * App-side session rules (the server's 1h hard / 5 min idle limits stay the
 * final check):
 * - in the background for more than 5 minutes → logged out on return;
 * - swiped from recents → logged out (LogoutOnRemoveService + NotesApp).
 */
final class AppSession {
    static final long BACKGROUND_LIMIT_MS = 5 * 60 * 1000L;

    private static final String PREFS = "session";
    private static final String KEY_STOPPED_AT = "stoppedAt"; // SystemClock.elapsedRealtime()

    private AppSession() {}

    static String siteOrigin() {
        return BuildConfig.APP_ORIGIN;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** onStop: remember when the app left the screen. */
    static void markStopped(Context c) {
        prefs(c).edit().putLong(KEY_STOPPED_AT, SystemClock.elapsedRealtime()).commit();
    }

    /**
     * Whether the app was away longer than the limit. Reads and clears the
     * stored time, so each return is judged once.
     */
    static boolean consumeBackgroundTooLong(Context c) {
        SharedPreferences p = prefs(c);
        long stoppedAt = p.getLong(KEY_STOPPED_AT, -1);
        p.edit().remove(KEY_STOPPED_AT).commit();
        return tooLong(stoppedAt, SystemClock.elapsedRealtime());
    }

    static void clearStopped(Context c) {
        prefs(c).edit().remove(KEY_STOPPED_AT).commit();
    }

    /** No stored time → not away. A clock that went backwards (reboot) → too long. */
    static boolean tooLong(long stoppedAt, long now) {
        if (stoppedAt < 0) return false;
        return now < stoppedAt || now - stoppedAt > BACKGROUND_LIMIT_MS;
    }

    /** The session cookie(s) for our site, or null. */
    static String currentCookie() {
        try {
            String c = CookieManager.getInstance().getCookie(siteOrigin());
            return c == null || c.trim().isEmpty() ? null : c;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** POST /api/auth/logout with this cookie, off the UI thread. Best effort. */
    static void serverLogoutAsync(String cookie, Runnable done) {
        if (cookie == null) {
            if (done != null) done.run();
            return;
        }
        new Thread(() -> {
            serverLogout(cookie);
            if (done != null) done.run();
        }, "notes-logout").start();
    }

    static void serverLogout(String cookie) {
        HttpURLConnection con = null;
        try {
            con = (HttpURLConnection) new URL(siteOrigin() + "/api/auth/logout").openConnection();
            con.setRequestMethod("POST");
            con.setConnectTimeout(5000);
            con.setReadTimeout(5000);
            con.setInstanceFollowRedirects(false);
            con.setUseCaches(false);
            con.setRequestProperty("Cookie", cookie);
            if (NotesApp.userAgent != null) con.setRequestProperty("User-Agent", NotesApp.userAgent);
            con.setRequestProperty("x-background-poll", "1");
            con.setDoOutput(true);
            con.setFixedLengthStreamingMode(0);
            con.getOutputStream().close();
            con.getResponseCode();
        } catch (Exception ignored) {
            // Offline or the site is down: the server's own idle limit ends it.
        } finally {
            if (con != null) con.disconnect();
        }
    }
}
