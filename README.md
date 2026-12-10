# MOMENTO — by ZLITCH
Every moment, beautifully kept.

## Get the APK (no Android Studio needed)
1. Create an empty GitHub repository.
2. In this folder: `git remote add origin <your repo URL>` then `git push -u origin main`.
3. Open the repository's **Actions** tab, wait for "Build Android APK", and download `momento-apk`.
4. Unzip it, copy `momento.apk` to the phone and install it. (Or download `momento.apk` from the `apk-latest` release.)

## Keep updates installable (do once)
Without a fixed signing key every CI build is signed differently, so Android makes you uninstall first and you lose albums and Hidden.
1. `keytool -genkeypair -v -keystore momento.jks -alias momento -keyalg RSA -keysize 2048 -validity 10000` (use the same password for store and key).
2. In the repository's Settings > Secrets and variables > Actions add `KEYSTORE_BASE64` (output of `base64 -w0 momento.jks`) and `KEYSTORE_PASSWORD`.
3. Keep `momento.jks` safe and out of git. Losing it means a new install again.
The first APK signed this way still needs one uninstall; later ones update in place. Only pushes to `main` publish the `apk-latest` release.

## Updating from inside the app
Every push to `main` builds a signed release APK and publishes `momento.apk` plus `update.json` (build number, SHA-256, notes) to the `apk-latest` release. In the app, **Settings > Updates > Check for updates** compares that build number with the installed one, downloads the APK, checks its SHA-256 and opens Android's installer. The first time, Android asks you to allow MOMENTO to install apps. Updates only install over the app if signed with the same key, so keep `momento.jks`. Build number = 100 + the CI run number.

## Build locally
Node 22+, JDK 21, Android SDK 36: `npm ci && npm run android && cd android && ./gradlew assembleRelease` (set `KEYSTORE_FILE` and `KEYSTORE_PASSWORD` to sign with your key)

## Layout
- `src/` React app. `src/components/liquid-glass/` is copied unmodified from github.com/bilalgursen/liquid-glass (MIT).
- `src/glass/` MOMENTO's own material system: six materials (`glass.css`), live refraction (`optics.ts`), spring motion (`motion.ts`), floating navigation, menus and sheets. Phones with little memory, and **Reduce glass effects**, drop the refraction.
- `android/app/src/main/java/com/zlitch/momento/` MediaStore plugin and PIN store.
- Tests: `npm test`. Browser tests: `npx vite build --mode e2e --outDir /tmp/e2e && npx vite preview --outDir /tmp/e2e`, then `python3 tests/e2e.py`.

## How things behave
- Albums, favourites, Recently Deleted and Hidden are MOMENTO's own records. Files are not moved.
- Recently Deleted uses Android's own trash on Android 11+ (30 days, then Android removes the files). On older Android it is MOMENTO's own list with no expiry. "Delete permanently" removes the file.
- Edit saves a copy in Pictures/Momento; the original is never changed. Details can rename a file.
- Settings > Backup exports and imports albums, favourites and Hidden. MOMENTO also re-matches files by name and size if Android gives them new ids.
- Hidden is a lock inside MOMENTO. Files are not encrypted and other apps can see them.
- Set as wallpaper hands the photo to Android's chooser.
- The release APK is signed with your own key. For the Play Store you would build an app bundle with an upload key.

## 2.0 changes in this branch
- New Privacy Policy and About screens (Settings); Settings now lives in the bottom bar. The policy was written from an audit of the source and must be updated if the code changes. Contact details are placeholders for the developer to fill in.
- The in-app acknowledgements screen was removed. Third-party licence texts must still ship with the app and live in `public/THIRD_PARTY_NOTICES.txt` and `public/liquid-glass-LICENSE.txt`. Keep them with the app.
- AMOLED pure-black surfaces option; storage summary in Settings.
- Not done yet: encrypted Vault, new Moments tab and four-tab navigation, editor tools, viewer rework. Hidden is still not encryption.

## Not yet verified on a device
The APK has not been built or run. Check on a phone (including Vivo OriginOS): permissions and selected-photo access,
thumbnails and orientation, video playback and seeking, deletion, biometrics, share, wallpaper, back button,
safe areas, glass performance while scrolling.
