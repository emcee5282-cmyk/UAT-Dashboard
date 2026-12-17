package com.quicknotes.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;

/**
 * File name, size and type rules for files the app saves to Downloads
 * (Downloads.java). Same cases as the earlier JavaScript check.
 */
public class DownloadsRulesTest {
    private static final String XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    private static byte[] bytes(int... b) {
        byte[] out = new byte[b.length];
        for (int i = 0; i < b.length; i++) out[i] = (byte) b[i];
        return out;
    }

    private static final byte[] XLSX = bytes(0x50, 0x4B, 0x03, 0x04, 0x14, 0x00);
    private static final byte[] PNG = bytes(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00);
    private static final byte[] JPG = bytes(0xFF, 0xD8, 0xFF, 0xE0);
    private static final byte[] GIF = bytes('G', 'I', 'F', '8', '9', 'a');
    private static final byte[] WEBP = bytes('R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'E', 'B', 'P');
    private static final byte[] EXE = bytes(0x4D, 0x5A, 0x90, 0x00);
    private static final byte[] CSV = "shop,amount\nA1,100\n".getBytes();

    // ---------- file names ----------

    @Test public void pathTraversalWithSlashesIsFlattened() {
        assertEquals("_._etc_passwd.xlsx", Downloads.typedName("../../etc/passwd.xlsx", null));
    }

    @Test public void backslashesAreReplaced() {
        assertEquals("_._x.csv", Downloads.typedName("..\\..\\x.csv", null));
    }

    @Test public void controlCharactersAreRemoved() {
        assertEquals("abc.png", Downloads.typedName("a\0b\nc.png", null));
    }

    @Test public void bidiOverrideTrickIsRefused() {
        // "report<RLO>gpj.exe" displays as "reportexe.jpg" but is an .exe
        assertNull(Downloads.typedName("report‮gpj.exe", null));
    }

    @Test public void longNamesAreCappedAndKeepTheExtension() {
        char[] x = new char[300];
        Arrays.fill(x, 'x');
        String n = Downloads.typedName(new String(x) + ".xlsx", null);
        assertEquals(120, n.length());
        assertTrue(n.endsWith(".xlsx"));
    }

    @Test public void normalNamesAreUnchanged() {
        assertEquals("Balance_2026-12-05_1416.xlsx", Downloads.typedName("Balance_2026-12-05_1416.xlsx", XLSX_MIME));
        assertEquals("ticket-0045-photo-9.webp", Downloads.typedName("ticket-0045-photo-9.webp", "image/webp"));
        assertEquals("photo.JPG", Downloads.typedName("photo.JPG", null));
    }

    @Test public void leadingDotsAndDoubleDotsAreRemoved() {
        assertEquals("hidden.csv", Downloads.typedName("...hidden.csv", null));
        assertEquals("a.b.xlsx", Downloads.typedName("a..b.xlsx", null));
    }

    // ---------- types ----------

    @Test public void disallowedExtensionsAreRefused() {
        assertNull(Downloads.typedName("evil.exe", null));
        assertNull(Downloads.typedName("page.html", "text/html"));
        assertNull(Downloads.typedName("shell.sh", "image/png")); // MIME can't rescue a bad extension
        assertNull(Downloads.typedName("x.bin", "image/png"));
    }

    @Test public void missingExtensionComesFromAnAllowedMimeOnly() {
        assertEquals("download.png", Downloads.typedName("download", "image/png"));
        assertEquals("download.jpg", Downloads.typedName("download", "image/jpeg; charset=x"));
        assertNull(Downloads.typedName("download", "application/pdf"));
        assertNull(Downloads.typedName("download", null));
    }

    @Test public void savedMimeComesFromTheAllowlist() {
        assertEquals(XLSX_MIME, Downloads.ALLOWED.get(Downloads.extOf("a.XLSX")));
        assertEquals("image/jpeg", Downloads.ALLOWED.get(Downloads.extOf("photo.JPG")));
        assertEquals("text/csv", Downloads.ALLOWED.get("csv"));
    }

    @Test public void contentMustMatchTheExtension() {
        assertTrue(Downloads.contentMatches("xlsx", XLSX));
        assertTrue(Downloads.contentMatches("png", PNG));
        assertTrue(Downloads.contentMatches("jpg", JPG));
        assertTrue(Downloads.contentMatches("jpeg", JPG));
        assertTrue(Downloads.contentMatches("gif", GIF));
        assertTrue(Downloads.contentMatches("webp", WEBP));
        assertTrue(Downloads.contentMatches("csv", CSV));
        assertFalse(Downloads.contentMatches("xlsx", EXE));
        assertFalse(Downloads.contentMatches("jpg", PNG));
        assertFalse(Downloads.contentMatches("csv", bytes('A', 0, 'B')));
        assertFalse(Downloads.contentMatches("exe", EXE));
    }

    // ---------- size + full check ----------

    @Test public void validateAcceptsGoodFiles() {
        assertNull(Downloads.validate("Balance.xlsx", XLSX));
        assertNull(Downloads.validate("photo.png", PNG));
        assertNull(Downloads.validate("list.csv", CSV));
    }

    @Test public void validateRefusesBadTypeEmptyAndOversize() {
        assertEquals(Downloads.BAD_TYPE, Downloads.validate(null, XLSX));
        assertEquals(Downloads.BAD_TYPE, Downloads.validate("fake.xlsx", EXE));
        assertEquals(Downloads.EMPTY, Downloads.validate("a.xlsx", new byte[0]));
        byte[] big = new byte[Downloads.MAX_BYTES + 1];
        System.arraycopy(XLSX, 0, big, 0, XLSX.length);
        assertEquals(Downloads.TOO_LARGE, Downloads.validate("big.xlsx", big));
        byte[] atLimit = new byte[Downloads.MAX_BYTES];
        System.arraycopy(XLSX, 0, atLimit, 0, XLSX.length);
        assertNull(Downloads.validate("limit.xlsx", atLimit));
    }

    @Test public void maxSizeIs25MB() {
        assertEquals(25 * 1024 * 1024, Downloads.MAX_BYTES);
    }

    @Test public void base64LimitMatchesTheDecodedLimit() {
        int maxB64 = Downloads.MAX_BYTES / 3 * 4 + 8;
        assertTrue(Downloads.base64WithinLimit(repeat('A', maxB64)));
        assertFalse(Downloads.base64WithinLimit(repeat('A', maxB64 + 1)));
        assertFalse(Downloads.base64WithinLimit(null));
    }

    private static String repeat(char c, int n) {
        char[] a = new char[n];
        Arrays.fill(a, c);
        return new String(a);
    }
}
