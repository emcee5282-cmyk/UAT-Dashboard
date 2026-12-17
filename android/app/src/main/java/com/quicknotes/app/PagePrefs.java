package com.quicknotes.app;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * The agent app's theme and language (localStorage "theme" / "lang") kept in
 * the app's own storage, so they survive the wipe on every fresh start. Only
 * these two keys, only known values; everything else is still cleared.
 */
final class PagePrefs {
    static final String[] KEYS = {"theme", "lang"};
    private static final String PREFS = "page";

    private PagePrefs() {}

    /** theme: light | dark | system (app/components/agent/theme.ts); lang: en | bn (i18n.ts). */
    static boolean valid(String key, String value) {
        if (key == null || value == null) return false;
        switch (key) {
            case "theme":
                return value.equals("light") || value.equals("dark") || value.equals("system");
            case "lang":
                return value.equals("en") || value.equals("bn");
            default:
                return false;
        }
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void save(Context c, String key, String value) {
        if (!valid(key, value)) return;
        SharedPreferences p = prefs(c);
        if (value.equals(p.getString(key, null))) return;
        p.edit().putString(key, value).apply();
    }

    static String get(Context c, String key) {
        String v = prefs(c).getString(key, null);
        return valid(key, v) ? v : null;
    }

    /** JavaScript that writes the kept values back into localStorage (run before the real page loads). */
    static String restoreJs(Context c) {
        StringBuilder b = new StringBuilder();
        for (String k : KEYS) {
            String v = get(c, k);
            if (v == null) continue;
            b.append("try{localStorage.setItem(").append(org.json.JSONObject.quote(k)).append(',')
                    .append(org.json.JSONObject.quote(v)).append(")}catch(e){}");
        }
        return b.toString();
    }

    /**
     * Injected on every page of our site: reports the two values now and
     * whenever the page saves them (localStorage.setItem is wrapped once).
     */
    static final String WATCH_JS = "(function(){var B=window.NotesAppBridge;if(!B)return;var K={theme:1,lang:1};"
            + "try{var S=Storage.prototype;if(!S.__notesKeep){S.__notesKeep=1;var o=S.setItem;"
            + "S.setItem=function(k,v){o.apply(this,arguments);try{if(this===window.localStorage&&K[k])B.pagePref(String(k),String(v))}catch(e){}};}}catch(e){}"
            + "for(var k in K){try{var v=localStorage.getItem(k);if(v!=null)B.pagePref(k,v)}catch(e){}}})()";
}
