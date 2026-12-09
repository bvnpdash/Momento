package com.zlitch.momento;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.junit.Test;

public class VaultCryptoTest {
    private static final byte[] MASTER = new byte[32];

    static {
        new SecureRandom().nextBytes(MASTER);
    }

    /** Stands in for Android Keystore, which a JVM test cannot use. */
    private final VaultCrypto crypto = new VaultCrypto(new VaultCrypto.KeyWrapper() {
        @Override
        public byte[] wrap(byte[] key) throws GeneralSecurityException {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(MASTER, "AES"));
            byte[] ct = c.doFinal(key);
            byte[] out = new byte[12 + ct.length];
            System.arraycopy(c.getIV(), 0, out, 0, 12);
            System.arraycopy(ct, 0, out, 12, ct.length);
            return out;
        }

        @Override
        public byte[] unwrap(byte[] wrapped) throws GeneralSecurityException {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(MASTER, "AES"), new GCMParameterSpec(128, wrapped, 0, 12));
            return c.doFinal(wrapped, 12, wrapped.length - 12);
        }
    });

    private static byte[] random(int n) {
        byte[] b = new byte[n];
        new SecureRandom().nextBytes(b);
        return b;
    }

    @Test
    public void roundTripsAtChunkBoundaries() throws Exception {
        for (int n : new int[]{0, 1, 100, VaultCrypto.CHUNK - 1, VaultCrypto.CHUNK, VaultCrypto.CHUNK + 1, VaultCrypto.CHUNK * 3, VaultCrypto.CHUNK * 3 + 17}) {
            byte[] plain = random(n);
            byte[] sealed = crypto.encryptBytes(plain);
            assertArrayEquals("size " + n, plain, crypto.decryptBytes(sealed));
        }
    }

    @Test
    public void ciphertextHidesThePlaintext() throws Exception {
        byte[] plain = new byte[4096];
        Arrays.fill(plain, (byte) 'A');
        byte[] sealed = crypto.encryptBytes(plain);
        assertFalse(new String(sealed, "ISO-8859-1").contains("AAAAAAAAAAAAAAAA"));
    }

    @Test
    public void sameInputGivesDifferentCiphertext() throws Exception {
        byte[] plain = random(1000);
        assertFalse(Arrays.equals(crypto.encryptBytes(plain), crypto.encryptBytes(plain)));
    }

    @Test
    public void detectsTampering() throws Exception {
        byte[] sealed = crypto.encryptBytes(random(VaultCrypto.CHUNK * 2 + 5));
        sealed[sealed.length / 2] ^= 1;
        mustFail(sealed);
    }

    @Test
    public void detectsTruncationAtAChunkBoundary() throws Exception {
        byte[] sealed = crypto.encryptBytes(random(VaultCrypto.CHUNK * 3));
        int header = 4 + 2 + 60 + 8;
        mustFail(Arrays.copyOf(sealed, header + (VaultCrypto.CHUNK + 16) * 2));
    }

    @Test
    public void detectsReorderedChunks() throws Exception {
        byte[] sealed = crypto.encryptBytes(random(VaultCrypto.CHUNK * 3));
        int header = 4 + 2 + 60 + 8, size = VaultCrypto.CHUNK + 16;
        byte[] swapped = sealed.clone();
        System.arraycopy(sealed, header, swapped, header + size, size);
        System.arraycopy(sealed, header + size, swapped, header, size);
        mustFail(swapped);
    }

    @Test
    public void rejectsAFileThatIsNotAVaultFile() {
        mustFail("not a vault file at all".getBytes());
    }

    private void mustFail(byte[] data) {
        try {
            crypto.decrypt(new ByteArrayInputStream(data), new ByteArrayOutputStream());
            fail("Expected decryption to fail");
        } catch (Exception expected) {
            assertEquals(false, expected.getMessage() == null && expected instanceof NullPointerException);
        }
    }
}
