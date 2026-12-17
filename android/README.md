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

## Signing key

- Keystore: `android/notes.jks`, alias `notes`, RSA 2048, valid until 2054 (created 2026-12-05).
  The password is only in `android/keystore.properties`. Both files are git-ignored.
- Certificate SHA-256: `7e:c5:12:94:b2:f5:d9:94:18:e8:15:0d:d0:70:f6:80:26:0f:7f:05:9d:8e:d2:96:e1:75:0b:1c:6d:a1:6e:2e`
  (check a build with `apksigner verify --print-certs`).
- **Back up `notes.jks` and `keystore.properties` somewhere safe outside this PC.** If they're lost,
  no update can ever install over the existing app. Every leader would have to uninstall and reinstall.

## New version

Release builds are shrunk with R8 since 1.0.3 (`minifyEnabled` + `shrinkResources`, keep rules in `app/proguard-rules.pro` — the JS bridge `NotesAppBridge` must keep its names). 43 KB → 35 KB.

Bump `appVersion` in `gradle.properties` (for example `1.0.1`). `versionCode` comes from it
(1.2.3 → 10203), so the new APK installs over the old one.

## What the site relies on

- User-Agent ends with `NotesApp/<version>`. The site uses it to show the Notes login
  page and to give app logins their limits (1h hard, 5 min idle, enforced on the
  server). See CLAUDE.md, "Notes Android app".
- Back button: an open overlay in the agent app (`history.state.ag`) closes first. The
  app exits only from `/tickets` or `/login`; on other pages it goes back.

## Session rules in the app

- In the background no JavaScript runs (`onPause`: `webView.onPause()` + `pauseTimers()`),
  so no polls or pings keep the session alive.
- Away for more than 5 minutes (time saved in `onStop`) → on return the app calls
  `/api/auth/logout`, clears cookies and shows `/login?expired=away` ("Logged out: app left over 5 min."; before 1.0.3 `?expired=1`); the old page is never shown.
- Swiped from recents → the next start is a new process, which wipes cookies and WebView
  storage before loading anything (`NotesApp.freshProcess`). `LogoutOnRemoveService` also ends
  the server session at the moment of the swipe (best effort).
- The fresh-start wipe keeps two things: the agent app's theme and language (localStorage `theme`, `lang`),
  stored in the app's own prefs (`PagePrefs`) and written back before the first page loads.
- A Back-button exit keeps the process, so the 5-minute rule covers it.
- Status and navigation bars take the page's own colour (light icons on dark bars).
- No service workers: their requests lose the `NotesApp/` User-Agent in a WebView, so the app
  unregisters the site's `/sw.js` (it only provides an offline page; the app has its own).

## Attaching images

- An image file input opens the app's attach sheet: Camera and Gallery (plus Files when the
  input also takes other types). It's light or dark like the page, in the page's language.
- Gallery: the system Photo Picker (Android 13+, and 11-12 with the updated picker), else
  Google Play services' Photo Picker, else the system documents picker.
- Camera: the phone's camera app writes into `CaptureProvider` (a minimal FileProvider; no
  CAMERA permission needed).
- Other inputs (the 6+ shops .xlsx/.csv template) open the files picker directly.
- The page always gets an answer (the file, or "cancelled"), so its button keeps working.

## Testing on an emulator against a local site

Debug builds only: `./gradlew assembleDebug -PnotesTestUrl=http://localhost:3001`, then
`adb reverse tcp:3001 tcp:3001`. Plain http is allowed for localhost only (`src/debug`).
Release builds always use the https site.
