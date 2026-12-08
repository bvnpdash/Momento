package com.zlitch.momento;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.security.KeyStore;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Encrypted storage for private photos and videos.
 *
 * Keys: a random 256-bit vault key encrypts every file. The vault key is itself encrypted (AES-GCM) by a
 * non-exportable key that lives in Android Keystore, so it never exists in plain form on disk.
 *
 * Files: everything lives in the app's private storage, which other apps and the gallery cannot read.
 * Data is split into 64 KB chunks, each sealed with AES-256-GCM using a counter nonce. The last chunk is
 * marked in its authenticated data, so truncating a file is detected. Metadata (name, date, size) and
 * thumbnails are encrypted too. Plain-text temporary files only exist while an item is open and are wiped.
 */
final class Vault {
    private static final String ALIAS = "momento_vault_master";
    private static final int CHUNK = 64 * 1024;
    private static final int TAG_BITS = 128;
    private static final byte[] MAGIC = {'M', 'V', '1'};

    private final Context context;
    private final SharedPreferences prefs;
    private final SecureRandom random = new SecureRandom();
    private SecretKey vaultKey;

    Vault(Context context) {
        this.context = context.getApplicationContext();
        this.prefs = this.context.getSharedPreferences("momento_vault", Context.MODE_PRIVATE);
    }

    File dir() {
        File dir = new File(context.getFilesDir(), "vault");
        dir.mkdirs();
        return dir;
    }

    /** Decrypted copies for playback and zooming. Not backed up, wiped on lock and at start. */
    File tmp() {
        File dir = new File(context.getNoBackupFilesDir(), "vault_tmp");
        dir.mkdirs();
        return dir;
    }

    void wipeTmp() {
        File[] files = tmp().listFiles();
        if (files == null) return;
        for (File file : files) overwriteAndDelete(file);
    }

    static void overwriteAndDelete(File file) {
        try {
            long length = file.length();
            if (length > 0 && length < 512L * 1024 * 1024) {
                try (FileOutputStream out = new FileOutputStream(file)) {
                    byte[] zeros = new byte[8192];
                    long left = length;
                    while (left > 0) {
                        int n = (int) Math.min(zeros.length, left);
                        out.write(zeros, 0, n);
                        left -= n;
                    }
                    out.getFD().sync();
                }
            }
        } catch (Exception ignored) {
        }
        file.delete();
    }

    // ---- Keys ----

    private SecretKey master() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }

    private synchronized SecretKey key() throws Exception {
        if (vaultKey != null) return vaultKey;
        String blob = prefs.getString("key", null);
        if (blob == null) {
            byte[] raw = new byte[32];
            random.nextBytes(raw);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, master());
            byte[] sealed = cipher.doFinal(raw);
            prefs.edit()
                    .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                    .putString("key", Base64.encodeToString(sealed, Base64.NO_WRAP))
                    .commit();
            vaultKey = new SecretKeySpec(raw, "AES");
            java.util.Arrays.fill(raw, (byte) 0);
            return vaultKey;
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, master(), new GCMParameterSpec(TAG_BITS, Base64.decode(prefs.getString("iv", ""), Base64.NO_WRAP)));
        byte[] raw = cipher.doFinal(Base64.decode(blob, Base64.NO_WRAP));
        vaultKey = new SecretKeySpec(raw, "AES");
        java.util.Arrays.fill(raw, (byte) 0);
        return vaultKey;
    }

    /** Forgets the in-memory key. Called when the vault locks. */
    synchronized void lock() {
        vaultKey = null;
    }

    // ---- Small blobs (metadata, thumbnails) ----

    byte[] seal(byte[] plain) throws Exception {
        byte[] iv = new byte[12];
        random.nextBytes(iv);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(), new GCMParameterSpec(TAG_BITS, iv));
        byte[] sealed = cipher.doFinal(plain);
        return ByteBuffer.allocate(12 + sealed.length).put(iv).put(sealed).array();
    }

    byte[] open(byte[] blob) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(TAG_BITS, java.util.Arrays.copyOfRange(blob, 0, 12)));
        return cipher.doFinal(blob, 12, blob.length - 12);
    }

    void writeBlob(File file, byte[] plain) throws Exception {
        File partial = new File(file.getPath() + ".part");
        try (FileOutputStream out = new FileOutputStream(partial)) {
            out.write(seal(plain));
            out.getFD().sync();
        }
        if (!partial.renameTo(file)) throw new IOException("Could not write " + file.getName());
    }

    byte[] readBlob(File file) throws Exception {
        try (FileInputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream((int) file.length());
            byte[] buffer = new byte[8192];
            int n;
            while ((n = in.read(buffer)) > 0) bytes.write(buffer, 0, n);
            return open(bytes.toByteArray());
        }
    }

    // ---- Large files, in chunks ----

    private static byte[] nonce(byte[] prefix, long counter) {
        return ByteBuffer.allocate(12).put(prefix).putLong(counter).array();
    }

    private Cipher chunkCipher(int mode, byte[] prefix, long counter) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, key(), new GCMParameterSpec(TAG_BITS, nonce(prefix, counter)));
        return cipher;
    }

    private static int readFully(InputStream in, byte[] buffer) throws IOException {
        int total = 0;
        while (total < buffer.length) {
            int n = in.read(buffer, total, buffer.length - total);
            if (n < 0) break;
            total += n;
        }
        return total;
    }

    /** Encrypts a stream into `target`. Returns the number of plain bytes written. */
    long encrypt(InputStream in, File target) throws Exception {
        byte[] prefix = new byte[4];
        random.nextBytes(prefix);
        File partial = new File(target.getPath() + ".part");
        long total = 0;
        try (OutputStream out = new FileOutputStream(partial)) {
            out.write(MAGIC);
            out.write(prefix);
            byte[] buffer = new byte[CHUNK];
            byte[] next = new byte[CHUNK];
            int have = readFully(in, buffer);
            long counter = 0;
            while (true) {
                int ahead = have == CHUNK ? readFully(in, next) : 0;
                boolean last = ahead == 0;
                Cipher cipher = chunkCipher(Cipher.ENCRYPT_MODE, prefix, counter++);
                cipher.updateAAD(new byte[]{(byte) (last ? 1 : 0)});
                byte[] sealed = cipher.doFinal(buffer, 0, have);
                out.write(ByteBuffer.allocate(4).putInt(sealed.length).array());
                out.write(sealed);
                total += have;
                if (last) break;
                byte[] swap = buffer;
                buffer = next;
                next = swap;
                have = ahead;
            }
            out.flush();
            ((FileOutputStream) out).getFD().sync();
        } catch (Exception e) {
            partial.delete();
            throw e;
        }
        if (!partial.renameTo(target)) throw new IOException("Could not store the file");
        return total;
    }

    /** Decrypts `source` into `out`. Throws if any chunk was altered or the file was cut short. */
    void decrypt(File source, OutputStream out) throws Exception {
        try (DataInputStream in = new DataInputStream(new java.io.BufferedInputStream(new FileInputStream(source)))) {
            byte[] magic = new byte[3];
            in.readFully(magic);
            if (!java.util.Arrays.equals(magic, MAGIC)) throw new IOException("Not a vault file");
            byte[] prefix = new byte[4];
            in.readFully(prefix);
            long counter = 0;
            while (true) {
                int length;
                try {
                    length = in.readInt();
                } catch (EOFException e) {
                    throw new IOException("Vault file is incomplete");
                }
                if (length < 16 || length > CHUNK + 64) throw new IOException("Vault file is damaged");
                byte[] sealed = new byte[length];
                in.readFully(sealed);
                boolean last = peekEnd(in);
                Cipher cipher = chunkCipher(Cipher.DECRYPT_MODE, prefix, counter++);
                cipher.updateAAD(new byte[]{(byte) (last ? 1 : 0)});
                out.write(cipher.doFinal(sealed));
                if (last) break;
            }
        }
    }

    private static boolean peekEnd(DataInputStream in) throws IOException {
        in.mark(1);
        int b = in.read();
        if (b < 0) return true;
        in.reset();
        return false;
    }

    File fileFor(String id) {
        return new File(dir(), id + ".d");
    }

    File metaFor(String id) {
        return new File(dir(), id + ".m");
    }

    File thumbFor(String id, int size) {
        return new File(dir(), id + ".t" + size);
    }

    String newId() {
        byte[] bytes = new byte[12];
        random.nextBytes(bytes);
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    /** True if the id is one this vault could have issued, so a caller can't point at other files. */
    static boolean validId(String id) {
        return id != null && id.matches("[A-Za-z0-9_-]{16}");
    }

    void remove(String id) {
        fileFor(id).delete();
        metaFor(id).delete();
        File[] thumbs = dir().listFiles((d, name) -> name.startsWith(id + ".t"));
        if (thumbs != null) for (File t : thumbs) t.delete();
    }
}
