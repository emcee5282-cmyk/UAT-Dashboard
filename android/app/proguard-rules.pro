# R8 for release builds (app/build.gradle). The app has no libraries, so
# shrinking only touches our own code. The defaults
# (proguard-android-optimize.txt) already keep @JavascriptInterface
# methods; spelled out here so the page's window.NotesAppBridge
# (saveFile etc., see app/lib/saveBlob.ts) can never be renamed away.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
# Readable crash traces.
-keepattributes SourceFile,LineNumberTable
