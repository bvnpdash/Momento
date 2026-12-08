package com.zlitch.momento;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;

/** The PIN is kept only as a salted PBKDF2 hash, itself encrypted with a non-exportable Keystore key. */
final class PinStore {
    private static final String ALIAS = "momento_pin";
    private final SharedPreferences prefs;

    PinStore(Context context) {
        prefs = context.getSharedPreferences("momento_lock", Context.MODE_PRIVATE);
    }

    boolean hasPin() {
        return prefs.contains("blob");
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return generator.generateKey();
    }

    private static byte[] hash(String pin, byte[] salt) throws Exception {
        // SHA1 variant: the only PBKDF2 available on API 24 and 25.
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1")
                .generateSecret(new PBEKeySpec(pin.toCharArray(), salt, 120000, 256)).getEncoded();
    }

    void set(String pin) throws Exception {
        byte[] salt = new byte[16];
        new SecureRandom().nextBytes(salt);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] blob = cipher.doFinal(hash(pin, salt));
        prefs.edit()
                .putString("salt", Base64.encodeToString(salt, Base64.NO_WRAP))
                .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .putString("blob", Base64.encodeToString(blob, Base64.NO_WRAP))
                .remove("fails").remove("until").apply();
    }

    /** Seconds before another attempt is accepted. */
    long waitSeconds() {
        return Math.max(0, (prefs.getLong("until", 0) - System.currentTimeMillis() + 999) / 1000);
    }

    boolean check(String pin) throws Exception {
        if (!hasPin() || waitSeconds() > 0) return false;
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(prefs.getString("iv", ""), Base64.NO_WRAP)));
        byte[] expected = cipher.doFinal(Base64.decode(prefs.getString("blob", ""), Base64.NO_WRAP));
        boolean ok = MessageDigest.isEqual(expected, hash(pin, Base64.decode(prefs.getString("salt", ""), Base64.NO_WRAP)));
        if (ok) {
            prefs.edit().remove("fails").remove("until").apply();
        } else {
            int fails = prefs.getInt("fails", 0) + 1;
            long delay = fails < 5 ? 0 : Math.min(900_000L, 30_000L << Math.min(5, fails - 5));
            prefs.edit().putInt("fails", fails).putLong("until", System.currentTimeMillis() + delay).apply();
        }
        return ok;
    }
}
