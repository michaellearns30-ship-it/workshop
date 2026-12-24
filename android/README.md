# AI Launcher for Android

This is the Android app for the AI Launcher page. The page runs full screen in a WebView. A small bridge lets the page list and open phone apps, open web links inside the launcher, and close sheets with the back button.

- App name: AI Launcher
- Package: `com.mike.ailauncher`
- Version: 1.2 (versionCode 3, debug build)
- Page inside the app: `app/src/main/assets/index.html`, copied from `public/launcher/index.html`
- Page sha256: `3389315032779845605d44b21d7b8b38858ec3ff7c6105c3040e40c4d801067c`

Version 1.2 keeps web apps and AI chats inside the launcher. Version 1.1 sent every link to the phone browser, so nothing opened inside the launcher. Version 1.0 data on the phone is ignored; the app starts with five default AI chat links that can be deleted.

## What the app does

- Opens the page full screen in a WebView. No browser bars, no zoom controls, black background.
- Bundles the page in the APK so it opens offline. Links still need the internet.
- Tap a row to open the app inside the launcher. A web app or AI chat opens in its own launcher WebView with `AndroidLauncher.openSite(appId, url, token)`. A phone app opens with `AndroidLauncher.launchApp(pkg, token)`.
- Each open web app has its own WebView. When you press Back, the WebView hides and the launcher list shows again. The app keeps running, so its page and login stay loaded. Tap the row again to show the same WebView without a reload.
- Running apps keep a green dot and the text "In background". The row X button calls `AndroidLauncher.closeSite(appId)` for a web app and clears the dot. "Close all" calls `AndroidLauncher.closeAllSites()` and clears every dot. Android decides the real lifetime of another app; the close button clears it in the launcher.
- The launcher WebViews have JavaScript, DOM storage, cookies (also third party) and a file picker for uploads. They do not get the bridge. Some sign-in pages refuse to work inside any WebView; if that happens, open the site in the phone browser.
- "My Apps" lists every app with Edit and Delete. Delete removes any app, including the default ones. The edit sheet changes the image, name, tab colour, link, MCP address and webhook, and has a Delete button.
- "Add app" adds a web app or AI chat by link (with preset buttons for Claude, ChatGPT, Gemini, Grok and DeepSeek), or a phone app picked from the apps installed on the phone. It can also take an emoji, a colour, a picture from the phone, an MCP address and a webhook.
- `AndroidLauncher.listApps()` returns the phone apps that have a launcher icon as JSON, sorted by name.
- `AndroidLauncher.setSheetOpen(open)` lets the back button close an open sheet first.
- `AndroidLauncher.openUrl(url, token)` opens a link in the phone browser. The page uses it only when `openSite` is not there.
- Adds a file chooser so the picture picker works inside the APK.
- Back button: closes an open sheet if there is one, else hides the open launcher WebView and returns to the launcher list (the app stays loaded), else goes back in the page if it can, else closes the keyboard if it is open, else leaves the app.
- Keeps the status bar dark with light icons. The status bar is not hidden.
- Uses only the INTERNET permission. The `<queries>` block in the manifest lets the launcher see apps that have a launcher icon (needed on Android 11 and later).

## What the web page does without the app

- On the website there is no bridge, so rows open links in panes inside the page. Sites that allow framing load in the pane; the big AI chat sites show an "Open in browser" card instead. Split view, floating panes and the pane close button work there.
- The "Phone app" type is hidden on the web page.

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

It copies the page into assets and checks its sha256, makes sure the Gradle wrapper files are in the repo, runs `./gradlew assembleDebug`, checks the page hash inside the APK, uploads the artifact `ai-launcher-v1.2-apk`, sets the release title and notes to 1.2, and overwrites the release asset `ai-launcher-v1.0.apk` on tag `ai-launcher-v1.0` (same link as 1.0 and 1.1). The debug build uses the same signing key on every run, so it installs as an update over 1.0 and 1.1.

Download link for the phone:

https://github.com/michaellearns30-ship-it/workshop/releases/download/ai-launcher-v1.0/ai-launcher-v1.0.apk
