package com.quicknotes.app;

import android.app.Application;

/**
 * Process-wide state. A new process means the app was swiped from recents
 * (or killed by the system): MainActivity then wipes cookies and WebView
 * storage before loading anything, so the next open always lands on login.
 */
public class NotesApp extends Application {
    /** True until MainActivity has handled this process's first start. */
    static volatile boolean freshProcess = true;

    /** The WebView's User-Agent ("… NotesApp/<version>"), for native requests. */
    static volatile String userAgent;
}
