package com.quicknotes.app;

import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import android.webkit.CookieManager;

/**
 * Best effort: when the app is swiped from recents, end the server session
 * right away (POST /api/auth/logout with the session cookie). Started by
 * MainActivity on every resume; stopWithTask="false" in the manifest so
 * onTaskRemoved is called. Android stops idle background services after a
 * while, so this can miss — the guaranteed part is NotesApp.freshProcess
 * (cookies wiped on the next start) plus the server's 5-minute idle limit.
 */
public class LogoutOnRemoveService extends Service {
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        String cookie = AppSession.currentCookie();
        // If the process survives the swipe, the next open must still wipe.
        NotesApp.freshProcess = true;
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.removeAllCookies(null);
            cm.flush();
        } catch (RuntimeException ignored) {
        }
        AppSession.serverLogoutAsync(cookie, this::stopSelf);
    }
}
