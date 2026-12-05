# Notes (Android)

A full-screen WebView on the leader agent app (`https://mcwpay062026.com/tickets`).
Plain Java, no libraries. AGP 8.5 / Gradle 8.7, compileSdk/targetSdk 34, minSdk 26.
Package `com.quicknotes.app`.

## Build

Needs JDK 17 and the Android SDK (platform 34). Point the build at the SDK with
`ANDROID_HOME` or `local.properties` (`sdk.dir=...`).

1. Copy `keystore.properties.example` to `keystore.properties` and fill in the
   **existing** release keystore. Don't generate a new one: an update only installs
   over the old app when both are signed with the same key. `keystore.properties`
   and keystore files are git-ignored. Environment variables also work:
   `NOTES_KEYSTORE_FILE`, `NOTES_KEYSTORE_PASSWORD`, `NOTES_KEY_ALIAS`, `NOTES_KEY_PASSWORD`.
2. `./gradlew assembleRelease` (on Windows: `gradlew.bat assembleRelease`)
3. Output: `app/build/outputs/apk/release/Notes-v<appVersion>.apk`

A release build without signing stops with an error and doesn't produce an unsigned APK.

## New version

Bump `appVersion` in `gradle.properties` (for example `1.0.1`). `versionCode` comes from it
(1.2.3 → 10203), so the new APK installs over the old one.

## What the site relies on

- User-Agent ends with `NotesApp/<version>`. The site uses it to show the Notes login
  page and to give app logins their limits (1h hard, 10 min idle, enforced on the
  server). See CLAUDE.md, "Notes Android app".
- Back button: an open overlay in the agent app (`history.state.ag`) closes first. The
  app exits only from `/tickets` or `/login`; on other pages it goes back.
