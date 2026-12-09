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
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import org.json.JSONObject;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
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
    private ActivityResultLauncher<IntentSenderRequest> deleteLauncher;
    private PluginCall deleteCall;
    private List<Uri> deleteQueue = new ArrayList<>();
    private ActivityResultLauncher<IntentSenderRequest> renameLauncher;
    private PluginCall renameCall;

    @Override
    public void load() {
        pins = new PinStore(getContext());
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
        renameLauncher = getActivity().registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), this::onRenameResult);
        io.execute(this::trimCache);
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
        if (Build.VERSION.SDK_INT >= 30) {
            columns.add("is_trashed");
            columns.add("date_expires");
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
            if (Build.VERSION.SDK_INT >= 30) args.putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_INCLUDE);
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
                if (number(c, "is_trashed") == 1) {
                    item.put("trashed", true);
                    item.put("expires", number(c, "date_expires") * 1000);
                }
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
        result.put("done", deleted);
        result.put("supported", true);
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
                    .setTitle("Unlock Hidden")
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

    // ---- Android trash ----

    @PluginMethod
    public void trash(PluginCall call) {
        if (Build.VERSION.SDK_INT < 30) {
            JSObject result = new JSObject();
            result.put("supported", false);
            result.put("done", false);
            call.resolve(result);
            return;
        }
        if (deleteCall != null) {
            call.reject("A deletion is already waiting");
            return;
        }
        try {
            List<Uri> uris = new ArrayList<>();
            for (Object value : call.getArray("uris").toList()) uris.add(Uri.parse((String) value));
            deleteCall = call;
            PendingIntent request = MediaStore.createTrashRequest(getContext().getContentResolver(), uris, call.getBoolean("on", true));
            deleteLauncher.launch(new IntentSenderRequest.Builder(request.getIntentSender()).build());
        } catch (Exception e) {
            deleteCall = null;
            call.reject("Could not move to trash", e);
        }
    }

    // ---- In-app updates ----

    /** Fixed on purpose: JavaScript cannot point the updater anywhere else. */
    private static final String UPDATE_BASE = "https://github.com/bvnpdash/Momento/releases/download/apk-latest/";

    private HttpURLConnection open(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "Momento-Updater");
        return connection;
    }

    @PluginMethod
    public void appVersion(PluginCall call) {
        try {
            android.content.pm.PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("versionName", info.versionName);
            result.put("versionCode", Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not read the app version", e);
        }
    }

    /** Reads update.json from the latest release and returns it unchanged. */
    @PluginMethod
    public void checkUpdate(PluginCall call) {
        io.execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = open(UPDATE_BASE + "update.json");
                if (connection.getResponseCode() != 200) throw new java.io.IOException("HTTP " + connection.getResponseCode());
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                try (InputStream in = connection.getInputStream()) {
                    byte[] buffer = new byte[4096];
                    int n;
                    while ((n = in.read(buffer)) > 0) {
                        bytes.write(buffer, 0, n);
                        if (bytes.size() > 100_000) throw new java.io.IOException("Unexpected response");
                    }
                }
                JSONObject json = new JSONObject(bytes.toString("UTF-8"));
                JSObject result = new JSObject();
                result.put("versionCode", json.getLong("versionCode"));
                result.put("versionName", json.optString("versionName", ""));
                result.put("notes", json.optString("notes", ""));
                result.put("sha256", json.optString("sha256", ""));
                result.put("size", json.optLong("size", 0));
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Could not check for updates", e);
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    /** Downloads the release APK, checks its SHA-256 and hands it to Android's installer. Android also refuses it unless it is signed with the installed app's key. */
    @PluginMethod
    public void installUpdate(PluginCall call) {
        String expected = call.getString("sha256", "").toLowerCase();
        if (expected.length() != 64) {
            call.reject("Missing checksum");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(settings);
            JSObject result = new JSObject();
            result.put("started", false);
            result.put("needsPermission", true);
            call.resolve(result);
            return;
        }
        io.execute(() -> {
            HttpURLConnection connection = null;
            File dir = new File(getContext().getCacheDir(), "updates");
            File apk = new File(dir, "momento-update.apk");
            File partial = new File(dir, "momento-update.apk.part");
            try {
                dir.mkdirs();
                connection = open(UPDATE_BASE + "momento.apk");
                if (connection.getResponseCode() != 200) throw new java.io.IOException("HTTP " + connection.getResponseCode());
                long total = connection.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long done = 0;
                int lastPercent = -1;
                try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(partial)) {
                    byte[] buffer = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buffer)) > 0) {
                        out.write(buffer, 0, n);
                        digest.update(buffer, 0, n);
                        done += n;
                        int percent = total > 0 ? (int) (done * 100 / total) : -1;
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            JSObject progress = new JSObject();
                            progress.put("percent", percent);
                            notifyListeners("updateProgress", progress);
                        }
                    }
                }
                StringBuilder hex = new StringBuilder();
                for (byte b : digest.digest()) hex.append(String.format("%02x", b));
                if (!hex.toString().equals(expected)) throw new java.io.IOException("Checksum mismatch");
                if (apk.exists()) apk.delete();
                if (!partial.renameTo(apk)) throw new java.io.IOException("Could not save the update");
                Uri uri = androidx.core.content.FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(uri, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(install);
                JSObject result = new JSObject();
                result.put("started", true);
                result.put("needsPermission", false);
                call.resolve(result);
            } catch (Exception e) {
                partial.delete();
                call.reject("Could not download the update", e);
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    /** Changes whenever the media library does. Empty where Android cannot say. */
    @PluginMethod
    public void version(PluginCall call) {
        JSObject result = new JSObject();
        String version = "";
        if (Build.VERSION.SDK_INT >= 30) {
            version = MediaStore.getVersion(getContext()) + ":" + MediaStore.getGeneration(getContext(), MediaStore.VOLUME_EXTERNAL);
        }
        result.put("version", version);
        call.resolve(result);
    }

    // ---- Edited copies, rename, camera details ----

    @PluginMethod
    public void saveImage(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29 && !granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
            requestPermissionForAlias("write", call, "onWriteImage");
            return;
        }
        io.execute(() -> {
            Uri created = null;
            ContentResolver resolver = getContext().getContentResolver();
            try {
                byte[] bytes = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
                String name = new File(call.getString("name", "edit.jpg")).getName();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                values.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
                if (Build.VERSION.SDK_INT >= 29) {
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, "Pictures/Momento");
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Momento");
                    dir.mkdirs();
                    values.put("_data", new File(dir, System.currentTimeMillis() + "_" + name).getAbsolutePath());
                }
                created = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (created == null) throw new java.io.IOException("No destination");
                try (OutputStream out = resolver.openOutputStream(created)) {
                    out.write(bytes);
                }
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues published = new ContentValues();
                    published.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(created, published, null, null);
                }
                call.resolve();
            } catch (Exception | OutOfMemoryError e) {
                if (created != null) resolver.delete(created, null, null);
                call.reject("Could not save the copy");
            }
        });
    }

    @PermissionCallback
    private void onWriteImage(PluginCall call) {
        if (granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) saveImage(call);
        else call.reject("Storage permission is needed to save");
    }

    @PluginMethod
    public void rename(PluginCall call) {
        if (renameCall != null) {
            call.reject("A rename is already waiting");
            return;
        }
        renameCall = call;
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                List<Uri> uris = new ArrayList<>();
                uris.add(Uri.parse(call.getString("uri", "")));
                PendingIntent request = MediaStore.createWriteRequest(getContext().getContentResolver(), uris);
                renameLauncher.launch(new IntentSenderRequest.Builder(request.getIntentSender()).build());
            } catch (Exception e) {
                renamed(false);
            }
        } else {
            applyRename(true);
        }
    }

    private void applyRename(boolean mayAsk) {
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, new File(renameCall.getString("name", "")).getName());
            renamed(getContext().getContentResolver().update(Uri.parse(renameCall.getString("uri", "")), values, null, null) > 0);
        } catch (SecurityException e) {
            if (mayAsk && Build.VERSION.SDK_INT == 29 && e instanceof RecoverableSecurityException) {
                PendingIntent action = ((RecoverableSecurityException) e).getUserAction().getActionIntent();
                renameLauncher.launch(new IntentSenderRequest.Builder(action.getIntentSender()).build());
            } else {
                renamed(false);
            }
        } catch (Exception e) {
            renamed(false);
        }
    }

    private void onRenameResult(ActivityResult result) {
        if (renameCall == null) return;
        if (result.getResultCode() == Activity.RESULT_OK) applyRename(false);
        else renamed(false);
    }

    private void renamed(boolean ok) {
        PluginCall call = renameCall;
        renameCall = null;
        if (call == null) return;
        JSObject result = new JSObject();
        result.put("done", ok);
        call.resolve(result);
    }

    @PluginMethod
    public void details(PluginCall call) {
        io.execute(() -> {
            JSObject result = new JSObject();
            try (InputStream in = getContext().getContentResolver().openInputStream(Uri.parse(call.getString("uri", "")))) {
                ExifInterface exif = new ExifInterface(in);
                String make = exif.getAttribute(ExifInterface.TAG_MAKE), model = exif.getAttribute(ExifInterface.TAG_MODEL);
                if (model != null) result.put("camera", make == null || model.startsWith(make) ? model : make + " " + model);
                result.put("lens", exif.getAttribute("LensModel"));
                String aperture = exif.getAttribute(ExifInterface.TAG_F_NUMBER);
                if (aperture != null) result.put("aperture", "f/" + aperture);
                double seconds = exif.getAttributeDouble(ExifInterface.TAG_EXPOSURE_TIME, 0);
                if (seconds > 0) result.put("exposure", seconds < 1 ? "1/" + Math.round(1 / seconds) + " s" : seconds + " s");
                result.put("iso", exif.getAttribute(ExifInterface.TAG_ISO_SPEED_RATINGS));
                double focal = exif.getAttributeDouble(ExifInterface.TAG_FOCAL_LENGTH, 0);
                if (focal > 0) result.put("focal", focal + " mm");
            } catch (Exception ignored) {
                // Videos and files without camera data simply have none to show.
            }
            call.resolve(result);
        });
    }

    // ---- Backup of albums, favourites and Hidden ----

    @PluginMethod
    public void exportBackup(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/json").putExtra(Intent.EXTRA_TITLE, call.getString("name", "momento-backup.json"));
        startActivityForResult(call, intent, "onExport");
    }

    @ActivityCallback
    private void onExport(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject answer = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            answer.put("done", false);
            call.resolve(answer);
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(data.getData(), "wt")) {
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            answer.put("done", true);
            call.resolve(answer);
        } catch (Exception e) {
            call.reject("Could not write the backup", e);
        }
    }

    @PluginMethod
    public void importBackup(PluginCall call) {
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), "onImport");
    }

    @ActivityCallback
    private void onImport(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject answer = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            answer.put("text", "");
            call.resolve(answer);
            return;
        }
        try (InputStream in = getContext().getContentResolver().openInputStream(data.getData())) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int n; (n = in.read(buffer)) > 0; ) {
                bytes.write(buffer, 0, n);
                if (bytes.size() > 10_000_000) throw new java.io.IOException("File too large");
            }
            answer.put("text", new String(bytes.toByteArray(), StandardCharsets.UTF_8));
            call.resolve(answer);
        } catch (Exception e) {
            call.reject("Could not read the backup", e);
        }
    }
}
