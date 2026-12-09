package com.zlitch.momento;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Streaming file encryption. Each file gets its own random AES-256 key, which is wrapped by a
 * master key that never leaves Android Keystore. Data is sealed in 64 KB AES-GCM chunks; the last
 * chunk is flagged in the authenticated data, so truncation, reordering and tampering are all detected.
 *
 * File layout: "MV1\0" | wrapped key length (2 bytes) | wrapped key | 8-byte nonce prefix | chunks.
 * Pure Java so it can be unit-tested without a device.
 */
final class VaultCrypto {
    /** Wraps and unwraps the per-file key. On a device this is backed by Android Keystore. */
    interface KeyWrapper {
        byte[] wrap(byte[] key) throws GeneralSecurityException;

        byte[] unwrap(byte[] wrapped) throws GeneralSecurityException;
    }

    static final int CHUNK = 64 * 1024;
    private static final int TAG = 16;
    private static final byte[] MAGIC = {'M', 'V', '1', 0};
    private static final SecureRandom RANDOM = new SecureRandom();

    private final KeyWrapper wrapper;

    VaultCrypto(KeyWrapper wrapper) {
        this.wrapper = wrapper;
    }

    /** Encrypts `in` to `out`. Returns the number of plaintext bytes read. */
    long encrypt(InputStream in, OutputStream out) throws IOException, GeneralSecurityException {
        byte[] key = new byte[32];
        RANDOM.nextBytes(key);
        byte[] prefix = new byte[8];
        RANDOM.nextBytes(prefix);
        byte[] wrapped = wrapper.wrap(key);
        DataOutputStream header = new DataOutputStream(out);
        header.write(MAGIC);
        header.writeShort(wrapped.length);
        header.write(wrapped);
        header.write(prefix);
        SecretKeySpec spec = new SecretKeySpec(key, "AES");
        byte[] current = new byte[CHUNK];
        byte[] next = new byte[CHUNK];
        int have = readFully(in, current);
        long total = have;
        for (int counter = 0; ; counter++) {
            int ahead = readFully(in, next);
            total += ahead;
            boolean last = ahead == 0;
            out.write(seal(spec, prefix, counter, last, current, have));
            if (last) break;
            byte[] swap = current;
            current = next;
            next = swap;
            have = ahead;
        }
        out.flush();
        java.util.Arrays.fill(key, (byte) 0);
        return total;
    }

    /** Decrypts `in` to `out`. Throws if anything was altered or cut short. Returns plaintext bytes written. */
    long decrypt(InputStream in, OutputStream out) throws IOException, GeneralSecurityException {
        DataInputStream header = new DataInputStream(in);
        byte[] magic = new byte[MAGIC.length];
        header.readFully(magic);
        if (!java.util.Arrays.equals(magic, MAGIC)) throw new IOException("Not a MOMENTO vault file");
        int wrappedLength = header.readUnsignedShort();
        if (wrappedLength <= 0 || wrappedLength > 512) throw new IOException("Corrupt vault header");
        byte[] wrapped = new byte[wrappedLength];
        header.readFully(wrapped);
        byte[] prefix = new byte[8];
        header.readFully(prefix);
        byte[] key = wrapper.unwrap(wrapped);
        SecretKeySpec spec = new SecretKeySpec(key, "AES");
        byte[] current = new byte[CHUNK + TAG];
        byte[] next = new byte[CHUNK + TAG];
        int have = readFully(in, current);
        long total = 0;
        for (int counter = 0; ; counter++) {
            if (have < TAG) throw new IOException("Vault file is truncated");
            int ahead = readFully(in, next);
            boolean last = ahead == 0;
            byte[] plain = open(spec, prefix, counter, last, current, have);
            out.write(plain);
            total += plain.length;
            if (last) break;
            byte[] swap = current;
            current = next;
            next = swap;
            have = ahead;
        }
        out.flush();
        java.util.Arrays.fill(key, (byte) 0);
        return total;
    }

    byte[] encryptBytes(byte[] data) throws IOException, GeneralSecurityException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(data.length + 128);
        encrypt(new ByteArrayInputStream(data), out);
        return out.toByteArray();
    }

    byte[] decryptBytes(byte[] data) throws IOException, GeneralSecurityException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(data.length);
        decrypt(new ByteArrayInputStream(data), out);
        return out.toByteArray();
    }

    /** Writes through a temporary file and renames it, so a crash never leaves a half-written vault file. */
    long encryptToFile(InputStream in, File target) throws IOException, GeneralSecurityException {
        File partial = new File(target.getPath() + ".part");
        try {
            long size;
            try (FileOutputStream out = new FileOutputStream(partial)) {
                size = encrypt(in, out);
                out.getFD().sync();
            }
            if (!partial.renameTo(target)) throw new IOException("Could not save the encrypted file");
            return size;
        } finally {
            if (partial.exists()) partial.delete();
        }
    }

    long decryptToFile(File source, File target) throws IOException, GeneralSecurityException {
        boolean ok = false;
        try (InputStream in = new java.io.BufferedInputStream(new FileInputStream(source), 1 << 16);
             FileOutputStream out = new FileOutputStream(target)) {
            long size = decrypt(in, out);
            ok = true;
            return size;
        } finally {
            if (!ok) target.delete();
        }
    }

    private static byte[] nonce(byte[] prefix, int counter) {
        byte[] nonce = new byte[12];
        System.arraycopy(prefix, 0, nonce, 0, 8);
        nonce[8] = (byte) (counter >>> 24);
        nonce[9] = (byte) (counter >>> 16);
        nonce[10] = (byte) (counter >>> 8);
        nonce[11] = (byte) counter;
        return nonce;
    }

    private static byte[] seal(SecretKeySpec key, byte[] prefix, int counter, boolean last, byte[] data, int length) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG * 8, nonce(prefix, counter)));
        cipher.updateAAD(new byte[]{(byte) (last ? 1 : 0)});
        return cipher.doFinal(data, 0, length);
    }

    private static byte[] open(SecretKeySpec key, byte[] prefix, int counter, boolean last, byte[] data, int length) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG * 8, nonce(prefix, counter)));
        cipher.updateAAD(new byte[]{(byte) (last ? 1 : 0)});
        return cipher.doFinal(data, 0, length);
    }

    private static int readFully(InputStream in, byte[] buffer) throws IOException {
        int read = 0;
        while (read < buffer.length) {
            int n = in.read(buffer, read, buffer.length - read);
            if (n < 0) break;
            read += n;
        }
        return read;
    }
}
