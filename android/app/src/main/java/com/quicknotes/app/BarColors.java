package com.quicknotes.app;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Status / navigation bar colours from the page's computed CSS colours
 * ("rgb(14, 16, 21)", "rgba(255, 255, 255, 0.9)"). Pure Java so it's unit
 * tested (BarColorsTest).
 */
final class BarColors {
    private BarColors() {}

    private static final Pattern RGB = Pattern.compile(
            "^rgba?\\(\\s*(\\d{1,3}(?:\\.\\d+)?)[\\s,]+(\\d{1,3}(?:\\.\\d+)?)[\\s,]+(\\d{1,3}(?:\\.\\d+)?)"
                    + "(?:\\s*[,/]\\s*(\\d*\\.?\\d+)(%?))?\\s*\\)$");

    /**
     * Opaque ARGB colour, or null when the value is missing, unparsable or
     * mostly transparent (alpha below 0.5). Partly see-through colours count
     * as their solid colour.
     */
    static Integer parse(String css) {
        if (css == null) return null;
        Matcher m = RGB.matcher(css.trim().toLowerCase());
        if (!m.matches()) return null;
        int r = channel(m.group(1)), g = channel(m.group(2)), b = channel(m.group(3));
        if (r < 0 || g < 0 || b < 0) return null;
        if (m.group(4) != null) {
            double a = Double.parseDouble(m.group(4));
            if ("%".equals(m.group(5))) a /= 100.0;
            if (a < 0.5) return null;
        }
        return 0xFF000000 | (r << 16) | (g << 8) | b;
    }

    private static int channel(String s) {
        double v = Double.parseDouble(s);
        if (v > 255) return -1;
        return (int) Math.round(v);
    }

    /** True when dark icons read better on this colour (WCAG luminance). */
    static boolean isLight(int argb) {
        double l = 0.2126 * lin((argb >> 16) & 0xFF) + 0.7152 * lin((argb >> 8) & 0xFF) + 0.0722 * lin(argb & 0xFF);
        // Contrast with black (l+0.05)/0.05 vs with white 1.05/(l+0.05): equal at ~0.179.
        return l > 0.179;
    }

    private static double lin(int c) {
        double s = c / 255.0;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    }
}
