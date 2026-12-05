package com.quicknotes.app;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * The attach sheet: a bottom sheet with one row of round icons (Camera,
 * Gallery, and Files when the page also accepts non-images). Light or dark
 * like the page behind it, labels in the page's language. Exactly one of
 * onPick / onCancel is called, once.
 */
final class AttachSheet {
    enum Choice { CAMERA, GALLERY, FILES }

    interface Listener {
        void onPick(Choice choice);
        void onCancel();
    }

    private AttachSheet() {}

    /**
     * navBarHeight: the navigation bar's height as the activity sees it —
     * before Android 11 a dialog drawn under the bar isn't told its size.
     */
    static Dialog show(Activity a, List<Choice> choices, boolean dark, boolean bengali, int navBarHeight, Listener l) {
        final boolean[] answered = {false};
        Dialog d = new Dialog(a);
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);

        int bg = dark ? Color.rgb(0x1A, 0x1D, 0x24) : Color.WHITE;
        int ink = dark ? Color.rgb(0xE5, 0xE7, 0xEB) : Color.rgb(0x0F, 0x17, 0x2A);
        int muted = dark ? Color.rgb(0x9C, 0xA3, 0xAF) : Color.rgb(0x64, 0x74, 0x8B);

        LinearLayout sheet = new LinearLayout(a);
        sheet.setOrientation(LinearLayout.VERTICAL);
        sheet.setGravity(Gravity.CENTER_HORIZONTAL);
        final int padBottom = dp(a, 28);
        sheet.setPadding(dp(a, 20), dp(a, 10), dp(a, 20), padBottom);
        // The sheet reaches under the navigation bar (its colour fills the
        // bar); its content stays above it.
        sheet.setOnApplyWindowInsetsListener((v, insets) -> {
            int nav = android.os.Build.VERSION.SDK_INT >= 30
                    ? insets.getInsets(android.view.WindowInsets.Type.navigationBars()).bottom
                    : Math.max(insets.getSystemWindowInsetBottom(), navBarHeight);
            v.setPadding(v.getPaddingLeft(), v.getPaddingTop(), v.getPaddingRight(), padBottom + nav);
            return insets;
        });
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(bg);
        float r = dp(a, 22);
        shape.setCornerRadii(new float[] {r, r, r, r, 0, 0, 0, 0});
        sheet.setBackground(shape);

        View handle = new View(a);
        GradientDrawable hs = new GradientDrawable();
        hs.setColor(dark ? Color.argb(0x55, 0xFF, 0xFF, 0xFF) : Color.argb(0x33, 0x0F, 0x17, 0x2A));
        hs.setCornerRadius(dp(a, 3));
        handle.setBackground(hs);
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(dp(a, 36), dp(a, 4));
        hp.bottomMargin = dp(a, 14);
        sheet.addView(handle, hp);

        TextView title = new TextView(a);
        title.setText(bengali ? "সংযুক্ত করুন" : "Attach");
        title.setTextColor(ink);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.bottomMargin = dp(a, 18);
        sheet.addView(title, tp);

        LinearLayout row = new LinearLayout(a);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.START);
        for (Choice c : choices) {
            View item = item(a, c, bengali, muted, dark);
            item.setOnClickListener(v -> {
                if (answered[0]) return;
                answered[0] = true;
                d.dismiss();
                l.onPick(c);
            });
            row.addView(item, new LinearLayout.LayoutParams(dp(a, 84), ViewGroup.LayoutParams.WRAP_CONTENT));
        }
        sheet.addView(row, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // Full-screen window with our own scrim (no system dim: before
        // Android 11 a dimming dialog forces white navigation-bar icons).
        // The sheet sits at the bottom and reaches under the navigation bar.
        android.widget.FrameLayout scrim = new android.widget.FrameLayout(a);
        scrim.setBackgroundColor(dark ? 0x99000000 : 0x66000000);
        scrim.setOnClickListener(v -> d.cancel()); // tap outside the sheet
        sheet.setClickable(true); // taps on the sheet itself don't reach the scrim
        scrim.addView(sheet, new android.widget.FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        d.setContentView(scrim);
        d.setOnDismissListener(x -> {
            if (answered[0]) return;
            answered[0] = true;
            l.onCancel(); // Back, tap outside, or the activity going away
        });

        Window w = d.getWindow();
        if (w != null) {
            w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            w.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            w.setWindowAnimations(0); // animated below instead
            w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            w.setStatusBarColor(Color.TRANSPARENT);
            w.setNavigationBarColor(Color.TRANSPARENT);
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                w.setStatusBarContrastEnforced(false);
                w.setNavigationBarContrastEnforced(false);
            }
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                w.setDecorFitsSystemWindows(false);
                WindowManager.LayoutParams lp = w.getAttributes();
                lp.setFitInsetsTypes(0);
                w.setAttributes(lp);
                android.view.WindowInsetsController ic = w.getInsetsController();
                if (ic != null) ic.setSystemBarsAppearance(dark ? 0 : android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                        android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                                | android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS);
            } else {
                w.addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS);
                sheet.setPadding(sheet.getPaddingLeft(), sheet.getPaddingTop(), sheet.getPaddingRight(), padBottom + navBarHeight);
                w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | (dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR));
            }
        }
        d.show();
        // Scrim fades in, sheet slides up.
        scrim.setAlpha(0f);
        scrim.animate().alpha(1f).setDuration(150).start();
        sheet.setTranslationY(dp(a, 240));
        sheet.animate().translationY(0f).setDuration(220).setInterpolator(new android.view.animation.DecelerateInterpolator(2f)).start();
        return d;
    }

    private static View item(Activity a, Choice c, boolean bengali, int labelColor, boolean dark) {
        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(0, dp(a, 4), 0, dp(a, 4));
        GradientDrawable press = new GradientDrawable();
        press.setColor(Color.WHITE);
        press.setCornerRadius(dp(a, 14));
        box.setBackground(new RippleDrawable(ColorStateList.valueOf(dark ? 0x22FFFFFF : 0x1A0F172A), null, press));

        int icon;
        int[] grad;
        String label;
        switch (c) {
            case CAMERA:
                icon = R.drawable.ic_attach_camera;
                grad = new int[] {0xFF5B4BF5, 0xFF8B5CF6};
                label = bengali ? "ক্যামেরা" : "Camera";
                break;
            case GALLERY:
                icon = R.drawable.ic_attach_gallery;
                grad = new int[] {0xFF0EA5E9, 0xFF14B8A6};
                label = bengali ? "গ্যালারি" : "Gallery";
                break;
            default:
                icon = R.drawable.ic_attach_files;
                grad = new int[] {0xFFF59E0B, 0xFFF97316};
                label = bengali ? "ফাইল" : "Files";
                break;
        }

        ImageView iv = new ImageView(a);
        iv.setImageResource(icon);
        iv.setScaleType(ImageView.ScaleType.CENTER);
        GradientDrawable circle = new GradientDrawable(GradientDrawable.Orientation.TL_BR, grad);
        circle.setShape(GradientDrawable.OVAL);
        iv.setBackground(circle);
        iv.setContentDescription(label);
        box.addView(iv, new LinearLayout.LayoutParams(dp(a, 56), dp(a, 56)));

        TextView tv = new TextView(a);
        tv.setText(label);
        tv.setTextColor(labelColor);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        tv.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(a, 8);
        box.addView(tv, lp);
        return box;
    }

    static List<Choice> list(boolean camera, boolean gallery, boolean files) {
        List<Choice> l = new ArrayList<>();
        if (camera) l.add(Choice.CAMERA);
        if (gallery) l.add(Choice.GALLERY);
        if (files) l.add(Choice.FILES);
        return l;
    }

    private static int dp(Activity a, int v) {
        return Math.round(v * a.getResources().getDisplayMetrics().density);
    }
}
