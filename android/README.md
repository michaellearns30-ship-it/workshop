# AI Launcher for Android

This is a small WebView wrapper for the launcher simulator page, so it can be installed on a phone as an app.

- App name: AI Launcher
- Package: `com.mike.ailauncher`
- Version: 1.0 (debug build)
- Page inside the app: `app/src/main/assets/index.html`, copied from `public/launcher/index.html`
- Page sha256: `d109b48c676d6aea76b3a385cfd9aac44abc472fddbfb1d016b71c330e0c7d25`

The app is a wrapper around the simulator. The AI replies are fake and the SIMULATOR tag stays.

## What the app does

- Opens the page full screen in a WebView. No browser bars, no zoom controls, black background.
- Bundles the page in the APK so it opens offline. Saved-site panes still need the internet.
- Uses only the INTERNET permission.
- Adds a file chooser so the Change image picker works inside the APK.
- Back button: goes back in the page if it can, else closes the keyboard if it is open, else leaves the app.
- Keeps the status bar dark with light icons. The status bar is not hidden.

## Build steps

Needs JDK 17 and the Android SDK (platform 35, build-tools 35).

1. Copy the page into assets. It must be the exact file with the hash above.

   ```
   cp public/launcher/index.html android/app/src/main/assets/index.html
   sha256sum android/app/src/main/assets/index.html
   ```

2. Build the debug APK.

   ```
   cd android
   ./gradlew assembleDebug
   ```

3. The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.

`gradlew`, `gradlew.bat` and `gradle/wrapper/gradle-wrapper.jar` are created by the build workflow if they are missing. Run `gradle wrapper --gradle-version 8.9` once in `android/` to add them by hand.

## GitHub Actions workflow

`.github/workflows/build-apk.yml` runs on `ubuntu-latest` when `android/`, the launcher page, or the workflow changes, and on manual dispatch.

It copies the page into assets and checks its sha256, makes sure the Gradle wrapper files are in the repo, runs `./gradlew assembleDebug`, checks the page hash inside the APK, uploads the artifact `ai-launcher-v1.0-apk`, and publishes the release asset `ai-launcher-v1.0.apk` on tag `ai-launcher-v1.0`.

Download link for the phone:

https://github.com/michaellearns30-ship-it/workshop/releases/download/ai-launcher-v1.0/ai-launcher-v1.0.apk
