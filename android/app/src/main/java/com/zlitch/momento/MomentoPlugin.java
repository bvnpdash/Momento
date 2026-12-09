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
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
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
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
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
    private ActivityResultLauncher<IntentSenderRequest> deleteLauncher;
    private PluginCall deleteCall;
    private List<Uri> deleteQueue = new ArrayList<>();

    @Override
    public void load() {
        pins = new PinStore(getContext());
        vault = new Vault(getContext());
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

    /** Decrypted copies never outlive the app being on screen. */
    @Override
    protected void handleOnStop() {
        io.execute(vault::wipeTemp);
    }

    @Override
    protected void handleOnDestroy() {
        getContext().getContentResolver().unregisterContentObserver(observer);
        io.shutdown();
        decoders.shutdown();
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
        Intent intent = new Intent(Intent.ACTION_ATTACH_DATA).addCategory(Intent.CATEGORY_DEFAULT)
                .setDataAndType(Uri.parse(call.getString("uri", "")), call.getString("mime", "image/*"));
        intent.putExtra("mimeType", call.getString("mime", "image/*"));
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        start(call, intent, "Set as");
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

    // ---- Private items: PIN, biometrics and the encrypted vault ----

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
                result.put("ok", pins.check(call.getString("pin", "")));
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
                    answer(true);
                }

                @Override
                public void onAuthenticationError(int code, CharSequence message) {
                    answer(false);
                }
            });
            prompt.authenticate(new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Unlock private items")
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

    // ---- Encrypted vault ----

    private Bitmap thumbBitmap(Uri uri, String id, boolean video, int size) throws Exception {
        if (Build.VERSION.SDK_INT >= 29) return getContext().getContentResolver().loadThumbnail(uri, new Size(size, size), new CancellationSignal());
        if (video) return MediaStore.Video.Thumbnails.getThumbnail(getContext().getContentResolver(), Long.parseLong(id), MediaStore.Video.Thumbnails.MINI_KIND, null);
        return decodeLegacy(uri, size);
    }

    private Bitmap decodePreview(File file, int size) throws Exception {
        if (Build.VERSION.SDK_INT >= 28) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(file), (decoder, info, source) -> {
                Size s = info.getSize();
                float scale = Math.min(1f, (float) size / Math.max(s.getWidth(), s.getHeight()));
                decoder.setTargetSize(Math.max(1, Math.round(s.getWidth() * scale)), Math.max(1, Math.round(s.getHeight() * scale)));
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });
        }
        return decodeLegacy(Uri.fromFile(file), size);
    }

    /** Encrypts each file into the vault. The originals are untouched here; the app deletes them afterwards, with Android's confirmation. */
    @PluginMethod
    public void vaultAdd(PluginCall call) {
        io.execute(() -> {
            try {
                JSArray items = call.getArray("items");
                JSArray added = new JSArray();
                int failed = 0;
                for (int i = 0; i < items.length(); i++) {
                    try {
                        JSObject item = JSObject.fromJSONObject(items.getJSONObject(i));
                        Uri uri = Uri.parse(item.getString("uri"));
                        boolean video = "video".equals(item.getString("kind"));
                        byte[] thumb = null;
                        try {
                            Bitmap bitmap = thumbBitmap(uri, item.getString("id"), video, 384);
                            if (bitmap != null) {
                                ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
                                bitmap.compress(Bitmap.CompressFormat.JPEG, 82, jpeg);
                                bitmap.recycle();
                                thumb = jpeg.toByteArray();
                            }
                        } catch (Exception | OutOfMemoryError noThumbnail) {
                            // The file is still kept; its tile shows a placeholder.
                        }
                        JSObject meta = new JSObject();
                        for (String key : new String[]{"name", "mime", "kind", "date", "width", "height", "duration"}) meta.put(key, item.opt(key));
                        meta.put("added", System.currentTimeMillis());
                        String id;
                        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                            if (in == null) throw new IOException("Unreadable");
                            id = vault.add(in, thumb, meta);
                        }
                        JSObject done = new JSObject();
                        done.put("vaultId", id);
                        done.put("uri", uri.toString());
                        added.put(done);
                    } catch (Exception | OutOfMemoryError e) {
                        failed++;
                    }
                }
                JSObject result = new JSObject();
                result.put("added", added);
                result.put("failed", failed);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Could not encrypt these files", e);
            }
        });
    }

    @PluginMethod
    public void vaultList(PluginCall call) {
        io.execute(() -> {
            JSObject result = new JSObject();
            result.put("items", vault.list());
            call.resolve(result);
        });
    }

    @PluginMethod
    public void vaultThumb(PluginCall call) {
        decoders.execute(() -> {
            try {
                JSObject result = new JSObject();
                result.put("data", "data:image/jpeg;base64," + Base64.encodeToString(vault.thumbnail(call.getString("id", "")), Base64.NO_WRAP));
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Thumbnail unavailable");
            }
        });
    }

    @PluginMethod
    public void vaultOpen(PluginCall call) {
        io.execute(() -> {
            try {
                resolveFile(call, vault.open(call.getString("id", "")));
            } catch (Exception e) {
                call.reject("Could not open this file", e);
            }
        });
    }

    @PluginMethod
    public void vaultPreview(PluginCall call) {
        final int size = call.getInt("size", 2048);
        decoders.execute(() -> {
            try {
                String id = call.getString("id", "");
                File out = new File(vault.tempDir(), "p" + id + "_" + size + ".jpg");
                if (!out.exists()) {
                    Bitmap bitmap = decodePreview(vault.open(id), size);
                    if (bitmap == null) throw new IOException("Unreadable");
                    save(bitmap, out, 92);
                    bitmap.recycle();
                }
                resolveFile(call, out);
            } catch (Exception | OutOfMemoryError e) {
                call.reject("Image unavailable");
            }
        });
    }

    /** Decrypts files back into the gallery (Pictures/MOMENTO or Movies/MOMENTO) and removes them from the vault. */
    @PluginMethod
    public void vaultRestore(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29 && !granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
            call.reject("Allow storage access for MOMENTO in Android settings to restore files on this Android version");
            return;
        }
        io.execute(() -> {
            try {
                JSArray ids = call.getArray("ids");
                JSArray restored = new JSArray();
                int failed = 0;
                for (int i = 0; i < ids.length(); i++) {
                    String id = ids.getString(i);
                    try {
                        restoreOne(id);
                        restored.put(id);
                    } catch (Exception e) {
                        failed++;
                    }
                }
                JSObject result = new JSObject();
                result.put("restored", restored);
                result.put("failed", failed);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Could not restore", e);
            }
        });
    }

    private void restoreOne(String id) throws Exception {
        JSObject meta = vault.meta(id);
        String name = meta.getString("name");
        boolean video = "video".equals(meta.optString("kind"));
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, meta.optString("mime", video ? "video/mp4" : "image/jpeg"));
        Uri collection = video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        if (Build.VERSION.SDK_INT >= 29) {
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, (video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES) + "/MOMENTO");
            values.put(MediaStore.MediaColumns.DATE_TAKEN, meta.optLong("date"));
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = resolver.insert(collection, values);
            if (uri == null) throw new IOException("Android refused the new file");
            try {
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new IOException("Could not write");
                    vault.decryptTo(id, out);
                }
                ContentValues finished = new ContentValues();
                finished.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, finished, null, null);
            } catch (Exception e) {
                resolver.delete(uri, null, null);
                throw e;
            }
        } else {
            File folder = new File(Environment.getExternalStoragePublicDirectory(video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES), "MOMENTO");
            folder.mkdirs();
            File target = new File(folder, name);
            for (int n = 1; target.exists(); n++) target = new File(folder, n + "_" + name);
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(target)) {
                vault.decryptTo(id, out);
            } catch (Exception e) {
                target.delete();
                throw e;
            }
            values.put("_data", target.getPath());
            values.put("datetaken", meta.optLong("date"));
            resolver.insert(collection, values);
        }
        vault.delete(id);
    }

    @PluginMethod
    public void vaultDelete(PluginCall call) {
        io.execute(() -> {
            try {
                JSArray ids = call.getArray("ids");
                for (int i = 0; i < ids.length(); i++) vault.delete(ids.getString(i));
                call.resolve();
            } catch (Exception e) {
                call.reject("Could not delete", e);
            }
        });
    }

    @PluginMethod
    public void vaultWipe(PluginCall call) {
        io.execute(() -> {
            vault.wipeTemp();
            call.resolve();
        });
    }
}
