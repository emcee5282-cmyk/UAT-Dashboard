package com.quicknotes.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class AttachRulesTest {
    @Test
    public void imageInputGetsCameraAndGalleryOnly() {
        AttachRules.Accept a = AttachRules.parse(new String[] {"image/*"});
        assertTrue(a.imagesOnly());
        assertEquals(1, a.mimes.size());
        assertTrue(AttachRules.parse(new String[] {".jpg, .PNG", "image/webp"}).imagesOnly());
    }

    @Test
    public void spreadsheetInputGetsFilesOnly() {
        // The 6+ shops template input (NewTicket.tsx).
        AttachRules.Accept a = AttachRules.parse(new String[] {
                ".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"});
        assertFalse(a.images);
        assertTrue(a.others);
        assertEquals(2, a.mimes.size());
    }

    @Test
    public void noAcceptOrMixedAllowsEverything() {
        AttachRules.Accept none = AttachRules.parse(new String[] {""});
        assertTrue(none.images && none.others);
        assertTrue(AttachRules.parse(null).others);
        AttachRules.Accept mixed = AttachRules.parse(new String[] {"image/*,application/pdf"});
        assertTrue(mixed.images && mixed.others);
        assertTrue(AttachRules.parse(new String[] {"*/*"}).images);
    }

    @Test
    public void galleryPickerByAndroidVersion() {
        assertEquals(AttachRules.Gallery.SYSTEM_PHOTO_PICKER, AttachRules.gallery(34, 0, false));
        assertEquals(AttachRules.Gallery.SYSTEM_PHOTO_PICKER, AttachRules.gallery(30, 2, false));
        assertEquals(AttachRules.Gallery.PLAY_SERVICES_PHOTO_PICKER, AttachRules.gallery(30, 1, true));
        assertEquals(AttachRules.Gallery.PLAY_SERVICES_PHOTO_PICKER, AttachRules.gallery(29, 0, true));
        assertEquals(AttachRules.Gallery.DOCUMENTS, AttachRules.gallery(28, 0, false));
    }

    @Test
    public void onlyKnownThemeAndLanguageAreKept() {
        assertTrue(PagePrefs.valid("theme", "dark"));
        assertTrue(PagePrefs.valid("theme", "system"));
        assertTrue(PagePrefs.valid("lang", "bn"));
        assertFalse(PagePrefs.valid("theme", "dark');alert(1);//"));
        assertFalse(PagePrefs.valid("lang", "fr"));
        assertFalse(PagePrefs.valid("token", "x"));
        assertFalse(PagePrefs.valid("theme", null));
        assertNull(null);
    }
}
