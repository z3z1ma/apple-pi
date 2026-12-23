package com.applepi.mobile;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;

/** Access only from the serial storage executor. Never fall back to plaintext. */
final class Vault {
  private static final String ALIAS = "apple-pi-hosts-v1";
  private final AtomicFile file;

  Vault(Context context) {
    file = new AtomicFile(new File(context.getNoBackupFilesDir(), ALIAS));
  }

  private KeyStore store() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    return store;
  }

  private SecretKey key(boolean create) throws Exception {
    SecretKey key = (SecretKey) store().getKey(ALIAS, null);
    if (key != null || !create) return key;
    KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    gen.init(
        new KeyGenParameterSpec.Builder(
                ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
    return gen.generateKey();
  }

  List<Host> read() throws Exception {
    List<Host> hosts = new ArrayList<>();
    if (!file.getBaseFile().exists()) return hosts;
    byte[] data = file.readFully();
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, data, 0, 12));
    JSONArray items =
        new JSONArray(
            new String(cipher.doFinal(data, 12, data.length - 12), StandardCharsets.UTF_8));
    for (int i = 0; i < items.length(); ++i) hosts.add(Host.decode(items.getJSONObject(i)));
    return hosts;
  }

  void write(List<Host> hosts) throws Exception {
    JSONArray items = new JSONArray();
    for (Host host : hosts) items.put(host.encode());
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, key(true));
    byte[] iv = cipher.getIV();
    if (iv.length != 12) throw new IllegalStateException();
    byte[] data = cipher.doFinal(items.toString().getBytes(StandardCharsets.UTF_8));
    FileOutputStream out = file.startWrite();
    try {
      out.write(iv);
      out.write(data);
      file.finishWrite(out);
    } catch (Exception error) {
      file.failWrite(out);
      throw error;
    }
  }

  void reset() throws Exception {
    store().deleteEntry(ALIAS);
    file.delete();
  }
}
