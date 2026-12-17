package com.quicknotes.app;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Pure rules for the file chooser (unit-tested): what a page's
 * &lt;input accept&gt; allows, and which gallery picker this phone gets.
 */
final class AttachRules {
    private AttachRules() {}

    static final class Accept {
        /** Photos are allowed (camera + gallery make sense). */
        final boolean images;
        /** Something other than photos is allowed (needs the Files picker). */
        final boolean others;
        /** MIME types named in accept (extensions mapped where known). */
        final List<String> mimes;

        Accept(boolean images, boolean others, List<String> mimes) {
            this.images = images;
            this.others = others;
            this.mimes = mimes;
        }

        /** Only photos: the sheet shows Camera + Gallery, no Files. */
        boolean imagesOnly() {
            return images && !others;
        }
    }

    private static final String[] IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".heif", ".bmp"};

    static Accept parse(String[] accept) {
        List<String> mimes = new ArrayList<>();
        boolean images = false;
        boolean others = false;
        boolean any = false;
        if (accept != null) {
            for (String a : accept) {
                if (a == null) continue;
                for (String part : a.split(",")) {
                    String t = part.trim().toLowerCase(Locale.ROOT);
                    if (t.isEmpty()) continue;
                    any = true;
                    if (t.startsWith(".")) {
                        boolean img = false;
                        for (String e : IMAGE_EXT) if (e.equals(t)) img = true;
                        if (img) images = true; else others = true;
                    } else if (t.equals("*/*") || t.equals("*")) {
                        images = true;
                        others = true;
                    } else if (t.startsWith("image/")) {
                        images = true;
                        mimes.add(t);
                    } else if (t.contains("/")) {
                        others = true;
                        mimes.add(t);
                    } else {
                        others = true;
                    }
                }
            }
        }
        if (!any) { // no accept attribute: anything goes
            images = true;
            others = true;
        }
        return new Accept(images, others, mimes);
    }

    enum Gallery { SYSTEM_PHOTO_PICKER, PLAY_SERVICES_PHOTO_PICKER, DOCUMENTS }

    /**
     * The modern Photo Picker is built in from Android 13, and on Android 11-12
     * once the system's SDK extension is 2+. Older phones get Google Play
     * services' copy of it when installed, else the system documents picker.
     */
    static Gallery gallery(int sdk, int extensionR, boolean playServicesPicker) {
        if (sdk >= 33 || (sdk >= 30 && extensionR >= 2)) return Gallery.SYSTEM_PHOTO_PICKER;
        if (playServicesPicker) return Gallery.PLAY_SERVICES_PHOTO_PICKER;
        return Gallery.DOCUMENTS;
    }
}
