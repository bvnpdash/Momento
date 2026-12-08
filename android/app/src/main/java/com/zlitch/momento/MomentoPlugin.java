package com.zlitch.momento;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Size;
import android.view.WindowManager;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Device media through MediaStore, plus sharing, deletion and the Hidden lock. */
@CapacitorPlugin(name = "Momento", permissions = {
        @Permission(alias = "legacy", strings = {Manifest.permission.READ_EXTERNAL_STORAGE}),
        @Permission(alias = "write", strings = {Manifest.permission.WRITE_EXTERNAL_STORAGE}),
        @Permission(alias = "media", strings = {"android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VIDEO"}),
        @Permission(alias = "visual", strings = {"android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VIDEO", "android.permission.READ_MEDIA_VISUAL_USER_SELECTED"})
})
public class MomentoPlugin extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    // Low-memory devices get fewer decoders.
    private final ExecutorService decoders = Executors.newFixedThreadPool(Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() / 2)));
    private final Map<String, CancellationSignal> pending = new ConcurrentHashMap<>();
    private ContentObserver observer;
    private PinStore pins;
    private Vault vault;
    private final ExecutorService vaultIo = Executors.newSingleThreadExecutor();
    /** Set only after a correct PIN or biometric check, and cleared when the app leaves the screen. */
    private volatile boolean unlocked = false;
    private ActivityResultLauncher<IntentSenderRequest> deleteLauncher;
    private PluginCall deleteCall;
    private List<Uri> deleteQueue = new ArrayList<>();

    @Override
    public void load() {
        pins = new PinStore(getContext());
        vault = new Vault(getContext());
        io.execute(vault::wipeTmp);
        observer = new ContentObserver(new Handler(Looper.getMainLooper())) {
            @Override
            public void onChange(boolean selfChange) {
                notifyListeners("mediaChanged", new JSObject());
            }
        };
        ContentResolver resolver = getContext().getContentResolver();
        resolver.registerContentObserver(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, observer);
        resolver.registerContentObserver(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true, observer);
        deleteLauncher = getActivity().registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), this::onDeleteResult);
        io.execute(this::trimCache);
    }

    @Override
    protected void handleOnStop() {
        lockNow();
    }

    @Override
    protected void handleOnDestroy() {
        lockNow();
        getContext().getContentResolver().unregisterContentObserver(observer);
        io.shutdown();
        vaultIo.shutdown();
        decoders.shutdown();
    }

    private void lockNow() {
        unlocked = false;
        if (vault != null) {
            vault.lock();
            vaultIo.execute(vault::wipeTmp);
        }
    }

    // ---- Permissions ----

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    private String accessState() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (granted("android.permission.READ_MEDIA_IMAGES") && granted("android.permission.READ_MEDIA_VIDEO")) return "full";
            if (Build.VERSION.SDK_INT >= 34 && granted("android.permission.READ_MEDIA_VISUAL_USER_SELECTED")) return "partial";
            if (granted("android.permission.READ_MEDIA_IMAGES") || granted("android.permission.READ_MEDIA_VIDEO")) return "partial";
        } else if (granted(Manifest.permission.READ_EXTERNAL_STORAGE)) {
            return "full";
        }
        return getContext().getSharedPreferences("momento", Context.MODE_PRIVATE).getBoolean("asked", false) ? "denied" : "prompt";
    }

    private void resolveAccess(PluginCall call) {
        JSObject result = new JSObject();
        result.put("access", accessState());
        call.resolve(result);
    }

    @PluginMethod
    public void access(PluginCall call) {
        resolveAccess(call);
    }

    @PluginMethod
    public void requestAccess(PluginCall call) {
        getContext().getSharedPreferences("momento", Context.MODE_PRIVATE).edit().putBoolean("asked", true).apply();
        String alias = Build.VERSION.SDK_INT >= 34 ? "visual" : Build.VERSION.SDK_INT >= 33 ? "media" : "legacy";
        requestPermissionForAlias(alias, call, "onAccess");
    }

    @PermissionCallback
    private void onAccess(PluginCall call) {
        resolveAccess(call);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null)));
        call.resolve();
    }

    // ---- Library ----

    @PluginMethod
    public void list(PluginCall call) {
        final int offset = call.getInt("offset", 0);
        final int limit = call.getInt("limit", 500);
        io.execute(() -> {
            try {
                JSObject result = new JSObject();
                result.put("items", query(offset, limit));
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Could not read the media library.", e);
            }
        });
    }

    private static String text(Cursor c, String column) {
        int i = c.getColumnIndex(column);
        String value = i < 0 ? null : c.getString(i);
        return value == null ? "" : value;
    }

    private static long number(Cursor c, String column) {
        int i = c.getColumnIndex(column);
        return i < 0 ? 0 : c.getLong(i);
    }

    private JSArray query(int offset, int limit) {
        Uri files = MediaStore.Files.getContentUri("external");
        List<String> columns = new ArrayList<>();
        for (String column : new String[]{"_id", "media_type", "_display_name", "mime_type", "date_added", "datetaken", "width", "height", "_size", "bucket_display_name"}) columns.add(column);
        if (Build.VERSION.SDK_INT >= 29) {
            columns.add("relative_path");
            columns.add("duration");
            columns.add("orientation");
        } else {
            columns.add("_data");
        }
        String where = "media_type IN (1,3) AND _size > 0";
        String[] projection = columns.toArray(new String[0]);
        ContentResolver resolver = getContext().getContentResolver();
        Cursor cursor;
        // A stable order by id, so pages never overlap. The app sorts by date itself.
        if (Build.VERSION.SDK_INT >= 26) {
            Bundle args = new Bundle();
            args.putString(ContentResolver.QUERY_ARG_SQL_SELECTION, where);
            args.putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, "_id DESC");
            args.putInt(ContentResolver.QUERY_ARG_LIMIT, limit);
            args.putInt(ContentResolver.QUERY_ARG_OFFSET, offset);
            cursor = resolver.query(files, projection, args, null);
        } else {
            cursor = resolver.query(files, projection, where, null, "_id DESC LIMIT " + limit + " OFFSET " + offset);
        }
        JSArray items = new JSArray();
        if (cursor == null) return items;
        try (Cursor c = cursor) {
            while (c.moveToNext()) {
                long id = number(c, "_id");
                boolean video = number(c, "media_type") == 3;
                Uri uri = android.content.ContentUris.withAppendedId(video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id);
                long taken = number(c, "datetaken");
                long width = number(c, "width"), height = number(c, "height");
                long rotation = number(c, "orientation");
                if (rotation == 90 || rotation == 270) {
                    long swap = width;
                    width = height;
                    height = swap;
                }
                String path = text(c, "relative_path");
                if (Build.VERSION.SDK_INT < 29) {
                    File parent = new File(text(c, "_data")).getParentFile();
                    if (parent != null) path = parent.getAbsolutePath().replaceFirst("^/storage/[^/]+(/0)?/", "") + "/";
                }
                JSObject item = new JSObject();
                item.put("id", String.valueOf(id));
                item.put("uri", uri.toString());
                item.put("kind", video ? "video" : "image");
                item.put("name", text(c, "_display_name"));
                item.put("mime", text(c, "mime_type"));
                item.put("date", taken > 0 ? taken : number(c, "date_added") * 1000);
                item.put("added", number(c, "date_added") * 1000);
                item.put("width", width);
                item.put("height", height);
                item.put("size", number(c, "_size"));
                item.put("duration", video ? (Build.VERSION.SDK_INT >= 29 ? number(c, "duration") : durationOf(uri)) : 0);
                item.put("bucket", text(c, "bucket_display_name"));
                item.put("path", path);
                items.put(item);
            }
        }
        return items;
    }

    private long durationOf(Uri uri) {
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(getContext(), uri);
            return Long.parseLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
        } catch (Exception e) {
            return 0;
        } finally {
            try {
                retriever.release();
            } catch (Exception ignored) {
            }
        }
    }

    // ---- Images ----

    private File cacheFile(String name) {
        File dir = new File(getContext().getCacheDir(), "images");
        dir.mkdirs();
        return new File(dir, name);
    }

    /** Keeps the cache under 300 MB, dropping the oldest files first. */
    private void trimCache() {
        File[] files = new File(getContext().getCacheDir(), "images").listFiles();
        if (files == null) return;
        java.util.Arrays.sort(files, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        long total = 0;
        for (File file : files) {
            total += file.length();
            if (total > 300L * 1024 * 1024) file.delete();
        }
    }

    private void resolveFile(PluginCall call, File file) {
        JSObject result = new JSObject();
        result.put("path", Uri.fromFile(file).toString());
        call.resolve(result);
    }

    private void save(Bitmap bitmap, File file, int quality) throws Exception {
        File partial = new File(file.getPath() + "." + Thread.currentThread().getId() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(partial)) {
            bitmap.compress(bitmap.hasAlpha() ? Bitmap.CompressFormat.PNG : Bitmap.CompressFormat.JPEG, quality, out);
        }
        if (!partial.renameTo(file)) throw new java.io.IOException("Could not cache the image");
    }

    @PluginMethod
    public void thumbnail(PluginCall call) {
        final String requestId = call.getString("requestId", "");
        final Uri uri = Uri.parse(call.getString("uri", ""));
        final String id = call.getString("id", "");
        final boolean video = "video".equals(call.getString("kind"));
        final int size = call.getInt("size", 384);
        final CancellationSignal signal = new CancellationSignal();
        pending.put(requestId, signal);
        decoders.execute(() -> {
            try {
                signal.throwIfCanceled();
                // The modification time keeps edited files from showing an old thumbnail.
                File file = cacheFile("t" + id + "_" + modified(uri) + "_" + size);
                if (!file.exists()) {
                    Bitmap bitmap;
                    if (Build.VERSION.SDK_INT >= 29) {
                        bitmap = getContext().getContentResolver().loadThumbnail(uri, new Size(size, size), signal);
                    } else if (video) {
                        bitmap = MediaStore.Video.Thumbnails.getThumbnail(getContext().getContentResolver(), Long.parseLong(id), MediaStore.Video.Thumbnails.MINI_KIND, null);
                    } else {
                        bitmap = decodeLegacy(uri, size);
                    }
                    if (bitmap == null) throw new java.io.IOException("No thumbnail");
                    save(bitmap, file, 82);
                    bitmap.recycle();
                }
                resolveFile(call, file);
            } catch (Exception | OutOfMemoryError e) {
                call.reject("Thumbnail unavailable");
            } finally {
                pending.remove(requestId);
            }
        });
    }

    private long modified(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[]{"date_modified"}, null, null, null)) {
            return c != null && c.moveToFirst() ? c.getLong(0) : 0;
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        CancellationSignal signal = pending.get(call.getString("requestId", ""));
        if (signal != null) signal.cancel();
        call.resolve();
    }

    /** A copy no larger than `size`, upright, in a format every WebView can draw (HEIC included). */
    @PluginMethod
    public void preview(PluginCall call) {
        final Uri uri = Uri.parse(call.getString("uri", ""));
        final int size = call.getInt("size", 2048);
        decoders.execute(() -> {
            try {
                File file = cacheFile("p" + uri.getLastPathSegment() + "_" + modified(uri) + "_" + size);
                if (!file.exists()) {
                    Bitmap bitmap;
                    if (Build.VERSION.SDK_INT >= 28) {
                        bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContext().getContentResolver(), uri), (decoder, info, source) -> {
                            Size s = info.getSize();
                            float scale = Math.min(1f, (float) size / Math.max(s.getWidth(), s.getHeight()));
                            decoder.setTargetSize(Math.max(1, Math.round(s.getWidth() * scale)), Math.max(1, Math.round(s.getHeight() * scale)));
                            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                        });
                    } else {
                        bitmap = decodeLegacy(uri, size);
                    }
                    if (bitmap == null) throw new java.io.IOException("Unreadable");
                    save(bitmap, file, 92);
                    bitmap.recycle();
                }
                resolveFile(call, file);
            } catch (Exception | OutOfMemoryError e) {
                call.reject("Image unavailable");
            }
        });
    }

    private Bitmap decodeLegacy(Uri uri, int size) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (InputStream in = resolver.openInputStream(uri)) {
            BitmapFactory.decodeStream(in, null, options);
        }
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / (options.inSampleSize * 2) >= size) options.inSampleSize *= 2;
        options.inJustDecodeBounds = false;
        Bitmap bitmap;
        try (InputStream in = resolver.openInputStream(uri)) {
            bitmap = BitmapFactory.decodeStream(in, null, options);
        }
        int degrees = 0;
        try (InputStream in = resolver.openInputStream(uri)) {
            int o = new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1);
            degrees = o == ExifInterface.ORIENTATION_ROTATE_90 ? 90 : o == ExifInterface.ORIENTATION_ROTATE_180 ? 180 : o == ExifInterface.ORIENTATION_ROTATE_270 ? 270 : 0;
        } catch (java.io.IOException ignored) {
        }
        if (bitmap == null || degrees == 0) return bitmap;
        Matrix matrix = new Matrix();
        matrix.postRotate(degrees);
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), matrix, true);
    }

    // ---- Share and open ----

    private void start(PluginCall call, Intent intent, String title) {
        try {
            getActivity().startActivity(Intent.createChooser(intent, title));
            call.resolve();
        } catch (Exception e) {
            call.reject("No app can handle this", e);
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        try {
            ArrayList<Uri> uris = new ArrayList<>();
            for (Object value : call.getArray("uris").toList()) uris.add(Uri.parse((String) value));
            Intent intent = new Intent(uris.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE);
            intent.setType(call.getString("mime", "*/*"));
            if (uris.size() == 1) intent.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            else intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            ClipData clip = ClipData.newRawUri("", uris.get(0));
            for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
            intent.setClipData(clip);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            start(call, intent, "Share");
        } catch (Exception e) {
            call.reject("Could not share", e);
        }
    }

    @PluginMethod
    public void openWith(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(call.getString("uri", "")), call.getString("mime", "*/*"));
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        start(call, intent, "Open with");
    }

    @PluginMethod
    public void setWallpaper(PluginCall call) {
        Uri uri = Uri.parse(call.getString("uri", ""));
        String mime = call.getString("mime", "image/*");
        Intent attach = new Intent(Intent.ACTION_ATTACH_DATA).addCategory(Intent.CATEGORY_DEFAULT).setDataAndType(uri, mime);
        attach.putExtra("mimeType", mime);
        attach.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            getActivity().startActivity(Intent.createChooser(attach, "Set as"));
            call.resolve();
            return;
        } catch (Exception first) {
            // Some manufacturer builds (including some OriginOS versions) have no handler for ATTACH_DATA.
        }
        try {
            Intent crop = android.app.WallpaperManager.getInstance(getContext()).getCropAndSetWallpaperIntent(uri);
            crop.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(crop);
            call.resolve();
        } catch (Exception second) {
            call.reject("No app can set this as wallpaper", second);
        }
    }

    // ---- Permanent deletion ----

    @PluginMethod
    public void remove(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29 && !granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
            requestPermissionForAlias("write", call, "onWrite");
            return;
        }
        if (deleteCall != null) {
            call.reject("A deletion is already waiting");
            return;
        }
        try {
            deleteQueue = new ArrayList<>();
            for (Object value : call.getArray("uris").toList()) deleteQueue.add(Uri.parse((String) value));
            deleteCall = call;
            if (Build.VERSION.SDK_INT >= 30) {
                // Android shows its own confirmation and deletes on approval.
                PendingIntent request = MediaStore.createDeleteRequest(getContext().getContentResolver(), deleteQueue);
                deleteLauncher.launch(new IntentSenderRequest.Builder(request.getIntentSender()).build());
            } else {
                deleteNext();
            }
        } catch (Exception e) {
            deleteCall = null;
            call.reject("Could not delete", e);
        }
    }

    @PermissionCallback
    private void onWrite(PluginCall call) {
        if (granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) remove(call);
        else finish(call, false);
    }

    /** Android 10 and older: one file at a time, asking where the system requires it. */
    private void deleteNext() {
        try {
            while (!deleteQueue.isEmpty()) {
                getContext().getContentResolver().delete(deleteQueue.get(0), null, null);
                deleteQueue.remove(0);
            }
            done(true);
        } catch (SecurityException e) {
            if (Build.VERSION.SDK_INT >= 29 && e instanceof RecoverableSecurityException) {
                PendingIntent action = ((RecoverableSecurityException) e).getUserAction().getActionIntent();
                deleteLauncher.launch(new IntentSenderRequest.Builder(action.getIntentSender()).build());
            } else {
                done(false);
            }
        }
    }

    private void onDeleteResult(ActivityResult result) {
        if (deleteCall == null) return;
        if (result.getResultCode() != Activity.RESULT_OK) done(false);
        else if (Build.VERSION.SDK_INT >= 30) done(true);
        else deleteNext();
    }

    private void finish(PluginCall call, boolean deleted) {
        JSObject result = new JSObject();
        result.put("deleted", deleted);
        call.resolve(result);
    }

    private void done(boolean deleted) {
        PluginCall call = deleteCall;
        deleteCall = null;
        if (call != null) finish(call, deleted);
    }

    // ---- Hidden lock ----

    private boolean biometricAvailable() {
        return BiometricManager.from(getContext()).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    @PluginMethod
    public void pinStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("hasPin", pins.hasPin());
        result.put("biometric", biometricAvailable());
        call.resolve(result);
    }

    @PluginMethod
    public void setPin(PluginCall call) {
        String pin = call.getString("pin", "");
        if (!pin.matches("\\d{4,12}")) {
            call.reject("PIN must be 4 to 12 digits");
            return;
        }
        io.execute(() -> {
            try {
                pins.set(pin);
                unlocked = true;
                call.resolve();
            } catch (Exception e) {
                call.reject("Could not save the PIN", e);
            }
        });
    }

    @PluginMethod
    public void checkPin(PluginCall call) {
        io.execute(() -> {
            try {
                JSObject result = new JSObject();
                boolean ok = pins.check(call.getString("pin", ""));
                if (ok) unlocked = true;
                result.put("ok", ok);
                result.put("waitSeconds", pins.waitSeconds());
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Could not check the PIN", e);
            }
        });
    }

    @PluginMethod
    public void biometricAuth(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            BiometricPrompt prompt = new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()), new BiometricPrompt.AuthenticationCallback() {
                private void answer(boolean ok) {
                    JSObject result = new JSObject();
                    result.put("ok", ok);
                    call.resolve(result);
                }

                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    unlocked = true;
                    answer(true);
                }

                @Override
                public void onAuthenticationError(int code, CharSequence message) {
                    answer(false);
                }
            });
            prompt.authenticate(new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Unlock Private")
                    .setNegativeButtonText("Use PIN")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                    .build());
        });
    }

    @PluginMethod
    public void setSecure(PluginCall call) {
        boolean secure = call.getBoolean("secure", false);
        getActivity().runOnUiThread(() -> {
            if (secure) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            call.resolve();
        });
    }

    // ---- Encrypted private vault ----

    private boolean locked(PluginCall call) {
        if (unlocked) return false;
        call.reject("Locked");
        return true;
    }

    private JSObject describe(Uri uri) {
        JSObject meta = new JSObject();
        String[] columns = Build.VERSION.SDK_INT >= 29
                ? new String[]{"_display_name", "mime_type", "date_added", "datetaken", "width", "height", "_size", "duration", "orientation"}
                : new String[]{"_display_name", "mime_type", "date_added", "datetaken", "width", "height", "_size"};
        String name = "item", mime = "application/octet-stream";
        long date = System.currentTimeMillis(), width = 0, height = 0, size = 0, duration = 0, rotation = 0;
        try (Cursor c = getContext().getContentResolver().query(uri, columns, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                if (!text(c, "_display_name").isEmpty()) name = text(c, "_display_name");
                if (!text(c, "mime_type").isEmpty()) mime = text(c, "mime_type");
                long taken = number(c, "datetaken");
                date = taken > 0 ? taken : number(c, "date_added") * 1000;
                width = number(c, "width");
                height = number(c, "height");
                size = number(c, "_size");
                duration = number(c, "duration");
                rotation = number(c, "orientation");
            }
        } catch (Exception ignored) {
        }
        if (rotation == 90 || rotation == 270) {
            long swap = width;
            width = height;
            height = swap;
        }
        boolean video = mime.startsWith("video/");
        if (video && duration == 0) duration = durationOf(uri);
        meta.put("name", name);
        meta.put("mime", mime);
        meta.put("kind", video ? "video" : "image");
        meta.put("date", date);
        meta.put("width", width);
        meta.put("height", height);
        meta.put("size", size);
        meta.put("duration", duration);
        return meta;
    }

    private Bitmap thumbOf(Uri uri, boolean video, int size) throws Exception {
        Bitmap bitmap;
        if (Build.VERSION.SDK_INT >= 29) {
            bitmap = getContext().getContentResolver().loadThumbnail(uri, new Size(size, size), null);
        } else if (video) {
            bitmap = MediaStore.Video.Thumbnails.getThumbnail(getContext().getContentResolver(), Long.parseLong(uri.getLastPathSegment()), MediaStore.Video.Thumbnails.MINI_KIND, null);
        } else {
            bitmap = decodeLegacy(uri, size);
        }
        return bitmap;
    }

    private static byte[] jpeg(Bitmap bitmap, int quality) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        Bitmap.CompressFormat format = bitmap.hasAlpha() ? Bitmap.CompressFormat.PNG : Bitmap.CompressFormat.JPEG;
        bitmap.compress(format, quality, bytes);
        return bytes.toByteArray();
    }

    private static String dataUri(byte[] bytes, String mime) {
        return "data:" + mime + ";base64," + android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP);
    }

    /** Copies items into encrypted storage. The originals are not touched: the app asks Android to delete them next. */
    @PluginMethod
    public void vaultAdd(PluginCall call) {
        if (locked(call)) return;
        final List<Object> uris = call.getArray("uris").toList();
        vaultIo.execute(() -> {
            JSArray added = new JSArray();
            try {
                for (Object value : uris) {
                    Uri uri = Uri.parse((String) value);
                    JSObject meta = describe(uri);
                    String id = vault.newId();
                    try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                        if (in == null) throw new java.io.IOException("Unreadable");
                        long bytes = vault.encrypt(in, vault.fileFor(id));
                        meta.put("size", bytes);
                    }
                    try {
                        Bitmap thumb = thumbOf(uri, "video".equals(meta.getString("kind")), 384);
                        if (thumb != null) {
                            vault.writeBlob(vault.thumbFor(id, 384), jpeg(thumb, 82));
                            thumb.recycle();
                        }
                    } catch (Exception | OutOfMemoryError ignored) {
                        // The item is still stored; its tile shows a placeholder.
                    }
                    vault.writeBlob(vault.metaFor(id), meta.toString().getBytes("UTF-8"));
                    JSObject entry = new JSObject();
                    entry.put("uri", (String) value);
                    entry.put("id", id);
                    added.put(entry);
                }
                JSObject result = new JSObject();
                result.put("added", added);
                call.resolve(result);
            } catch (Exception e) {
                // Roll back what was written for the failed batch so nothing half-encrypted is left behind.
                try {
                    for (int i = 0; i < added.length(); i++) vault.remove(added.getJSONObject(i).getString("id"));
                } catch (Exception ignored) {
                }
                call.reject("Could not encrypt these items", e);
            }
        });
    }

    @PluginMethod
    public void vaultList(PluginCall call) {
        if (locked(call)) return;
        vaultIo.execute(() -> {
            try {
                JSArray items = new JSArray();
                File[] metas = vault.dir().listFiles((d, name) -> name.endsWith(".m"));
                if (metas != null) {
                    for (File file : metas) {
                        String id = file.getName().substring(0, file.getName().length() - 2);
                        if (!Vault.validId(id) || !vault.fileFor(id).exists()) continue;
                        try {
                            JSObject item = new JSObject(new String(vault.readBlob(file), "UTF-8"));
                            item.put("id", id);
                            item.put("uri", "vault:" + id);
                            item.put("bucket", "Private");
                            item.put("path", "");
                            items.put(item);
                        } catch (Exception ignored) {
                            // A damaged record is skipped rather than blocking the whole list.
                        }
                    }
                }
                JSObject result = new JSObject();
                result.put("items", items);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Could not read the private library", e);
            }
        });
    }

    /** Encrypted at rest. Returned as a data URI, so no plain thumbnail ever touches the disk. */
    @PluginMethod
    public void vaultThumbnail(PluginCall call) {
        if (locked(call)) return;
        final String id = call.getString("id", "");
        if (!Vault.validId(id)) {
            call.reject("Unknown item");
            return;
        }
        decoders.execute(() -> {
            try {
                File file = vault.thumbFor(id, 384);
                if (!file.exists()) throw new java.io.IOException("No thumbnail");
                JSObject result = new JSObject();
                result.put("path", dataUri(vault.readBlob(file), "image/jpeg"));
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Thumbnail unavailable");
            }
        });
    }

    private File openToTmp(String id, String suffix) throws Exception {
        File out = new File(vault.tmp(), id + "_" + System.nanoTime() + suffix);
        try (OutputStream stream = new FileOutputStream(out)) {
            vault.decrypt(vault.fileFor(id), stream);
        } catch (Exception e) {
            Vault.overwriteAndDelete(out);
            throw e;
        }
        return out;
    }

    /** A screen-sized plain copy for viewing. The decrypted original is wiped as soon as it is decoded. */
    @PluginMethod
    public void vaultPreview(PluginCall call) {
        if (locked(call)) return;
        final String id = call.getString("id", "");
        final int size = call.getInt("size", 2048);
        if (!Vault.validId(id)) {
            call.reject("Unknown item");
            return;
        }
        decoders.execute(() -> {
            File plain = null;
            try {
                File preview = new File(vault.tmp(), "pv_" + id + "_" + size + ".jpg");
                if (!preview.exists()) {
                    plain = openToTmp(id, ".src");
                    final File source = plain;
                    Bitmap bitmap;
                    if (Build.VERSION.SDK_INT >= 28) {
                        bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(source), (decoder, info, src) -> {
                            Size s = info.getSize();
                            float scale = Math.min(1f, (float) size / Math.max(s.getWidth(), s.getHeight()));
                            decoder.setTargetSize(Math.max(1, Math.round(s.getWidth() * scale)), Math.max(1, Math.round(s.getHeight() * scale)));
                            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                        });
                    } else {
                        bitmap = decodeLegacy(Uri.fromFile(source), size);
                    }
                    if (bitmap == null) throw new java.io.IOException("Unreadable");
                    try (FileOutputStream out = new FileOutputStream(preview)) {
                        bitmap.compress(bitmap.hasAlpha() ? Bitmap.CompressFormat.PNG : Bitmap.CompressFormat.JPEG, 92, out);
                    }
                    bitmap.recycle();
                }
                resolveFile(call, preview);
            } catch (Exception | OutOfMemoryError e) {
                call.reject("Image unavailable");
            } finally {
                if (plain != null) Vault.overwriteAndDelete(plain);
            }
        });
    }

    /** Decrypts a video for playback. The copy is wiped when the vault locks. */
    @PluginMethod
    public void vaultOpen(PluginCall call) {
        if (locked(call)) return;
        final String id = call.getString("id", "");
        if (!Vault.validId(id)) {
            call.reject("Unknown item");
            return;
        }
        vaultIo.execute(() -> {
            try {
                File existing = new File(vault.tmp(), "play_" + id + ".mp4");
                if (!existing.exists()) {
                    File plain = openToTmp(id, ".part");
                    if (!plain.renameTo(existing)) throw new java.io.IOException("Could not prepare the video");
                }
                resolveFile(call, existing);
            } catch (Exception e) {
                call.reject("Video unavailable", e);
            }
        });
    }

    private Uri newMedia(String name, String mime, boolean video, long taken) {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        if (taken > 0) values.put("datetaken", taken);
        if (Build.VERSION.SDK_INT >= 29) {
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, (video ? "Movies/" : "Pictures/") + "MOMENTO");
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        }
        Uri collection = Build.VERSION.SDK_INT >= 29
                ? (video ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY))
                : (video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
        return resolver.insert(collection, values);
    }

    private void publish(Uri uri) {
        if (Build.VERSION.SDK_INT < 29) return;
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
        getContext().getContentResolver().update(uri, values, null, null);
    }

    /** Android 9 and older cannot insert into MediaStore without the legacy write permission. */
    private boolean cannotWrite() {
        return Build.VERSION.SDK_INT < 29 && !granted(Manifest.permission.WRITE_EXTERNAL_STORAGE);
    }

    @PluginMethod
    public void vaultRestore(PluginCall call) {
        if (locked(call)) return;
        if (cannotWrite()) {
            requestPermissionForAlias("write", call, "onRestoreWrite");
            return;
        }
        final List<Object> ids = call.getArray("ids").toList();
        vaultIo.execute(() -> {
            JSArray restored = new JSArray();
            try {
                for (Object value : ids) {
                    String id = (String) value;
                    if (!Vault.validId(id)) continue;
                    JSObject meta = new JSObject(new String(vault.readBlob(vault.metaFor(id)), "UTF-8"));
                    boolean video = "video".equals(meta.getString("kind"));
                    Uri uri = newMedia(meta.getString("name"), meta.getString("mime"), video, meta.optLong("date", 0));
                    if (uri == null) throw new java.io.IOException("Android refused the new file");
                    try (OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
                        vault.decrypt(vault.fileFor(id), out);
                    } catch (Exception e) {
                        getContext().getContentResolver().delete(uri, null, null);
                        throw e;
                    }
                    publish(uri);
                    vault.remove(id);
                    File play = new File(vault.tmp(), "play_" + id + ".mp4");
                    if (play.exists()) Vault.overwriteAndDelete(play);
                    restored.put(id);
                }
                JSObject result = new JSObject();
                result.put("restored", restored);
                call.resolve(result);
            } catch (Exception e) {
                // Items restored before the failure are already gone from the vault; report which, so the app can update.
                JSObject partial = new JSObject();
                partial.put("restored", restored);
                call.reject("Could not restore every item", "PARTIAL", e, partial);
            }
        });
    }

    @PermissionCallback
    private void onRestoreWrite(PluginCall call) {
        if (granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) vaultRestore(call);
        else call.reject("Storage permission is needed to restore files on this Android version");
    }

    @PluginMethod
    public void vaultDelete(PluginCall call) {
        if (locked(call)) return;
        final List<Object> ids = call.getArray("ids").toList();
        vaultIo.execute(() -> {
            for (Object value : ids) {
                String id = (String) value;
                if (!Vault.validId(id)) continue;
                vault.remove(id);
                File play = new File(vault.tmp(), "play_" + id + ".mp4");
                if (play.exists()) Vault.overwriteAndDelete(play);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void lock(PluginCall call) {
        lockNow();
        call.resolve();
    }

    // ---- Editor export and metadata ----

    /** Saves an edited picture as a new file, so the original is never changed. */
    @PluginMethod
    public void saveImage(PluginCall call) {
        if (cannotWrite()) {
            requestPermissionForAlias("write", call, "onSaveWrite");
            return;
        }
        final String data = call.getString("base64", "");
        final String mime = "image/png".equals(call.getString("mime")) ? "image/png" : "image/jpeg";
        final String name = call.getString("name", "MOMENTO_edit");
        final long taken = call.getLong("date", System.currentTimeMillis());
        vaultIo.execute(() -> {
            Uri uri = null;
            try {
                byte[] bytes = android.util.Base64.decode(data, android.util.Base64.DEFAULT);
                String file = name.replaceAll("[^A-Za-z0-9._-]", "_") + ("image/png".equals(mime) ? ".png" : ".jpg");
                uri = newMedia(file, mime, false, taken);
                if (uri == null) throw new java.io.IOException("Android refused the new file");
                try (OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
                    out.write(bytes);
                }
                publish(uri);
                JSObject result = new JSObject();
                result.put("uri", uri.toString());
                call.resolve(result);
            } catch (Exception | OutOfMemoryError e) {
                if (uri != null) getContext().getContentResolver().delete(uri, null, null);
                call.reject("Could not save the edited picture");
            }
        });
    }

    @PermissionCallback
    private void onSaveWrite(PluginCall call) {
        if (granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) saveImage(call);
        else call.reject("Storage permission is needed to save on this Android version");
    }

    private static String field(ExifInterface exif, String tag) {
        String value = exif.getAttribute(tag);
        return value == null ? "" : value.trim();
    }

    /** Camera details from the file's EXIF block. Location is deliberately not read. */
    @PluginMethod
    public void metadata(PluginCall call) {
        final Uri uri = Uri.parse(call.getString("uri", ""));
        decoders.execute(() -> {
            JSObject result = new JSObject();
            try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                if (in != null) {
                    ExifInterface exif = new ExifInterface(in);
                    String make = field(exif, ExifInterface.TAG_MAKE), model = field(exif, ExifInterface.TAG_MODEL);
                    result.put("camera", (model.startsWith(make) ? model : (make + " " + model)).trim());
                    String f = field(exif, ExifInterface.TAG_F_NUMBER);
                    result.put("aperture", f.isEmpty() ? "" : "ƒ/" + f);
                    double exposure = exif.getAttributeDouble(ExifInterface.TAG_EXPOSURE_TIME, 0);
                    result.put("shutter", exposure <= 0 ? "" : exposure >= 1 ? String.format(java.util.Locale.US, "%.1f s", exposure) : "1/" + Math.round(1 / exposure) + " s");
                    result.put("iso", field(exif, "ISOSpeedRatings"));
                    double focal = exif.getAttributeDouble(ExifInterface.TAG_FOCAL_LENGTH, 0);
                    result.put("focal", focal <= 0 ? "" : Math.round(focal) + " mm");
                }
            } catch (Exception ignored) {
            }
            call.resolve(result);
        });
    }
}
