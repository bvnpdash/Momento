package com.zlitch.momento;

import android.content.Context;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.util.UUID;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The encrypted vault. Files, thumbnails and their metadata live in the app's private storage, encrypted
 * with per-file keys that are wrapped by an AES key held in Android Keystore (hardware-backed where the
 * device offers it, StrongBox when available). Nothing here is visible to other apps or to MediaStore.
 *
 * The only plaintext that ever exists is in `tmp`, a private cache folder that is emptied when the vault
 * closes, when the app leaves the screen, and at launch.
 */
final class Vault {
    private static final String ALIAS = "momento_vault_v1";
    private static final Pattern ID = Pattern.compile("[0-9a-f]{32}");

    private final File dir;
    private final File tmp;
    private final VaultCrypto crypto = new VaultCrypto(new KeystoreWrapper());

    Vault(Context context) {
        dir = new File(context.getFilesDir(), "vault");
        tmp = new File(context.getCacheDir(), "vault_tmp");
        dir.mkdirs();
        wipeTemp();
    }

    // ---- Keystore ----

    private static synchronized SecretKey master() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        Key existing = store.getKey(ALIAS, null);
        if (existing != null) return (SecretKey) existing;
        if (Build.VERSION.SDK_INT >= 28) {
            try {
                return generate(true);
            } catch (Exception strongBoxUnavailable) {
                // Most devices have no StrongBox; the regular Keystore is still hardware-backed on nearly all.
            }
        }
        return generate(false);
    }

    private static SecretKey generate(boolean strongBox) throws Exception {
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256);
        if (strongBox && Build.VERSION.SDK_INT >= 28) spec.setIsStrongBoxBacked(true);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(spec.build());
        return generator.generateKey();
    }

    private static final class KeystoreWrapper implements VaultCrypto.KeyWrapper {
        @Override
        public byte[] wrap(byte[] key) throws GeneralSecurityException {
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, master());
                byte[] sealed = cipher.doFinal(key);
                byte[] iv = cipher.getIV();
                byte[] out = new byte[iv.length + sealed.length];
                System.arraycopy(iv, 0, out, 0, iv.length);
                System.arraycopy(sealed, 0, out, iv.length, sealed.length);
                return out;
            } catch (GeneralSecurityException e) {
                throw e;
            } catch (Exception e) {
                throw new GeneralSecurityException(e);
            }
        }

        @Override
        public byte[] unwrap(byte[] wrapped) throws GeneralSecurityException {
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, master(), new GCMParameterSpec(128, wrapped, 0, 12));
                return cipher.doFinal(wrapped, 12, wrapped.length - 12);
            } catch (GeneralSecurityException e) {
                throw e;
            } catch (Exception e) {
                throw new GeneralSecurityException(e);
            }
        }
    }

    // ---- Files ----

    private File file(String id, String extension) throws IOException {
        if (!ID.matcher(id).matches()) throw new IOException("Bad vault id");
        return new File(dir, id + extension);
    }

    File tempDir() {
        tmp.mkdirs();
        return tmp;
    }

    private void write(File target, byte[] plain) throws Exception {
        crypto.encryptToFile(new ByteArrayInputStream(plain), target);
    }

    private byte[] read(File source) throws Exception {
        try (BufferedInputStream in = new BufferedInputStream(new FileInputStream(source))) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            crypto.decrypt(in, out);
            return out.toByteArray();
        }
    }

    /** Encrypts a file, checks that it decrypts back to the same length, then writes its thumbnail and details. */
    String add(java.io.InputStream source, byte[] thumbnail, JSObject meta) throws Exception {
        String id = UUID.randomUUID().toString().replace("-", "");
        File data = file(id, ".mv"), thumb = file(id, ".th"), info = file(id, ".meta");
        try {
            long size = crypto.encryptToFile(source, data);
            try (BufferedInputStream in = new BufferedInputStream(new FileInputStream(data))) {
                long check = crypto.decrypt(in, new OutputStream() {
                    @Override
                    public void write(int b) {
                    }

                    @Override
                    public void write(byte[] b, int off, int len) {
                    }
                });
                if (check != size) throw new IOException("The encrypted copy did not verify");
            }
            if (thumbnail != null) write(thumb, thumbnail);
            meta.put("size", size);
            write(info, meta.toString().getBytes(StandardCharsets.UTF_8));
            return id;
        } catch (Exception e) {
            delete(id);
            throw e;
        }
    }

    JSObject meta(String id) throws Exception {
        JSObject meta = new JSObject(new String(read(file(id, ".meta")), StandardCharsets.UTF_8));
        meta.put("id", id);
        return meta;
    }

    JSArray list() {
        JSArray items = new JSArray();
        File[] files = dir.listFiles((d, name) -> name.endsWith(".meta"));
        if (files == null) return items;
        for (File f : files) {
            try {
                items.put(meta(f.getName().substring(0, f.getName().length() - 5)));
            } catch (Exception unreadable) {
                // A damaged entry must not hide the rest of the vault.
            }
        }
        return items;
    }

    byte[] thumbnail(String id) throws Exception {
        return read(file(id, ".th"));
    }

    /** Decrypts the original into the private temp folder, once per session, and returns it. */
    synchronized File open(String id) throws Exception {
        String extension = extensionOf(meta(id));
        File target = new File(tempDir(), id + extension);
        if (target.exists() && target.length() > 0) return target;
        File partial = new File(target.getPath() + ".part");
        crypto.decryptToFile(file(id, ".mv"), partial);
        if (!partial.renameTo(target)) {
            partial.delete();
            throw new IOException("Could not prepare the file");
        }
        return target;
    }

    void decryptTo(String id, OutputStream out) throws Exception {
        try (BufferedInputStream in = new BufferedInputStream(new FileInputStream(file(id, ".mv")), 1 << 16)) {
            crypto.decrypt(in, out);
        }
    }

    void delete(String id) {
        try {
            for (String extension : new String[]{".mv", ".th", ".meta", ".mv.part", ".th.part", ".meta.part"}) file(id, extension).delete();
        } catch (IOException ignored) {
        }
        File[] leftovers = tmp.listFiles((d, name) -> name.contains(id));
        if (leftovers != null) for (File f : leftovers) f.delete();
    }

    void wipeTemp() {
        File[] files = tmp.listFiles();
        if (files == null) return;
        for (File f : files) f.delete();
    }

    private static String extensionOf(JSObject meta) {
        String name = meta.optString("name", "");
        int dot = name.lastIndexOf('.');
        if (dot >= 0 && name.length() - dot <= 6 && name.substring(dot).matches("\\.[A-Za-z0-9]+")) return name.substring(dot).toLowerCase();
        String mime = meta.optString("mime", "");
        if (mime.equals("video/mp4")) return ".mp4";
        if (mime.startsWith("video/")) return ".mp4";
        if (mime.equals("image/png")) return ".png";
        return ".jpg";
    }
}
