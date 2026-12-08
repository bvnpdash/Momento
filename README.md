# MOMENTO — by ZLITCH
Every moment, beautifully kept.

## Get the APK (no Android Studio needed)
1. Create an empty GitHub repository.
2. In this folder: `git remote add origin <your repo URL>` then `git push -u origin main`.
3. Open the repository's **Actions** tab, wait for "Build Android APK", and download `momento-debug-apk`.
4. Unzip it, copy `app-debug.apk` to the phone and install it.

## Build locally
Node 22+, JDK 21, Android SDK 36: `npm ci && npm run android && cd android && ./gradlew assembleDebug`

## Layout
- `src/` React app. `src/components/liquid-glass/` is copied unmodified from github.com/bilalgursen/liquid-glass (MIT).
- `android/app/src/main/java/com/zlitch/momento/` MediaStore plugin and PIN store.
- Tests: `npm test`. Browser tests: `npx vite build --mode e2e --outDir /tmp/e2e && npx vite preview --outDir /tmp/e2e`, then `python3 tests/e2e.py`.

## How things behave
- Albums, favourites, Recently Deleted and Hidden are MOMENTO's own records. Files are not moved.
- Recently Deleted is MOMENTO's own list, not Android's trash. Items are kept 30 days, after which MOMENTO offers to delete them permanently; nothing is removed automatically. "Delete permanently" removes the file.
- Hidden is a lock inside MOMENTO. Files are not encrypted and other apps can see them.
- Edit opens MOMENTO's editor (rotate, flip, straighten, crop, brightness, contrast, saturation, warmth, filters). Save copy writes a new JPEG to Pictures/MOMENTO and never changes the original. It needs Android 10 or newer, and is not offered for GIFs, videos, Hidden or Recently Deleted photos. "Edit in another app" in the More menu uses Android's own editor instead.
- Set as wallpaper hands the photo to Android's chooser.
- The debug APK is for testing. A Play Store release needs your own signing key.

## Not yet verified on a device
The APK has not been built or run. Check on a phone (including Vivo OriginOS): permissions and selected-photo access,
thumbnails and orientation, video playback and seeking, deletion, biometrics, share, wallpaper, back button,
safe areas, glass performance while scrolling, and the editor: preview sharpness on large photos, saving, and that the saved copy appears in the library.
