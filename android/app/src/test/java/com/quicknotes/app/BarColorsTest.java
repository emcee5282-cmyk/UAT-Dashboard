package com.quicknotes.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Bar colours from the page's computed CSS colours (BarColors.java). */
public class BarColorsTest {
    @Test public void parsesRgbAndRgba() {
        assertEquals(Integer.valueOf(0xFFFFFFFF), BarColors.parse("rgb(255, 255, 255)"));
        assertEquals(Integer.valueOf(0xFF0E1015), BarColors.parse("rgb(14, 16, 21)"));
        assertEquals(Integer.valueOf(0xFF0E1015), BarColors.parse("rgba(14, 16, 21, 0.95)"));
        assertEquals(Integer.valueOf(0xFF0E1015), BarColors.parse("rgb(14 16 21 / 1)"));
        assertEquals(Integer.valueOf(0xFF0E1015), BarColors.parse("RGB(14,16,21)"));
    }

    @Test public void transparentOrUnknownIsNull() {
        assertNull(BarColors.parse("rgba(0, 0, 0, 0)"));
        assertNull(BarColors.parse("rgba(255, 255, 255, 0.3)"));
        assertNull(BarColors.parse("rgb(14 16 21 / 20%)"));
        assertNull(BarColors.parse("transparent"));
        assertNull(BarColors.parse("oklch(0.2 0.01 260)"));
        assertNull(BarColors.parse(""));
        assertNull(BarColors.parse(null));
        assertNull(BarColors.parse("rgb(300, 0, 0)"));
    }

    @Test public void lightColoursGetDarkIcons() {
        assertTrue(BarColors.isLight(0xFFFFFFFF));
        assertTrue(BarColors.isLight(0xFFF5F5F7));
        assertFalse(BarColors.isLight(0xFF0E1015));
        assertFalse(BarColors.isLight(0xFF000000));
        assertFalse(BarColors.isLight(0xFF5B4BF5)); // brand purple: white icons
    }

    @Test public void backgroundLimitIsFiveMinutes() {
        assertEquals(5 * 60 * 1000L, AppSession.BACKGROUND_LIMIT_MS);
        long t = 1_000_000L;
        assertFalse(AppSession.tooLong(-1, t));                         // never stopped
        assertFalse(AppSession.tooLong(t, t + 4 * 60 * 1000L + 30_000)); // 4.5 min
        assertFalse(AppSession.tooLong(t, t + 5 * 60 * 1000L));          // exactly 5 min
        assertTrue(AppSession.tooLong(t, t + 5 * 60 * 1000L + 1));
        assertTrue(AppSession.tooLong(t, t + 6 * 60 * 1000L));           // 6 min
        assertTrue(AppSession.tooLong(t, t - 1));                        // clock reset (reboot)
    }
}
