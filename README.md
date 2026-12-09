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
- Recently Deleted is not Android's trash and has no automatic expiry. "Delete permanently" removes the file.
- **Private vault** is real encryption. Each file gets its own AES-256 key, sealed in 64 KB AES-GCM chunks (tampering and truncation are detected), and that key is wrapped by an AES key held in Android Keystore (StrongBox where available). Encrypted files, thumbnails and details live in the app's private storage, are excluded from backups, and are never in MediaStore, so gallery apps can't see them. Moving a file in encrypts and verifies the copy, then asks Android to delete the original (you confirm). The only plaintext is a private temp folder, emptied when the viewer closes, when the app leaves the screen, and at launch. Opening a vault video decrypts it to that temp file first. The vault is opened with your PIN or biometrics, but the key itself is not tied to them: it is the Keystore, plus the app sandbox, that protects the files. Clearing app data or uninstalling erases the vault permanently, and there is no recovery.
- **Hidden** is only a lock inside MOMENTO. Files are not encrypted and other apps can see them. Use "Encrypt all" inside Hidden to move them to the vault.
- Set as wallpaper hands the photo to Android's chooser.
- The debug APK is for testing. A Play Store release needs your own signing key.

## Not yet verified on a device
The APK has not been built or run. The vault's encryption core has JVM unit tests (`VaultCryptoTest`); the Keystore wiring has not run on a device. Check on a phone (including Vivo OriginOS): vault add, open, video playback, restore and temp-file wiping, permissions and selected-photo access,
thumbnails and orientation, video playback and seeking, deletion, biometrics, share, wallpaper, back button,
safe areas, glass performance while scrolling.
