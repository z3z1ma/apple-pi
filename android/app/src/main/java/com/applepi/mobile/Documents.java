package com.applepi.mobile;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Android's document picker grants access only to the user's selection. */
final class Documents {
  private static final ExecutorService WRITER = Executors.newSingleThreadExecutor();
  private final MainActivity activity;
  private final ActivityResultLauncher<Intent> picker;
  private final ActivityResultLauncher<String> destination;
  private ValueCallback<Uri[]> upload;
  private Download download;

  Documents(MainActivity activity) {
    this.activity = activity;
    picker =
        activity.registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
              if (upload == null) return;
              var callback = upload;
              upload = null;
              Intent data = result.getData();
              var files = new ArrayList<Uri>();
              if (result.getResultCode() == Activity.RESULT_OK && data != null) {
                var items = data.getClipData();
                if (items == null) files.add(data.getData());
                else
                  for (int i = 0; i < items.getItemCount(); i++)
                    files.add(items.getItemAt(i).getUri());
              }
              boolean valid = !files.isEmpty() && files.stream().allMatch(Documents::document);
              callback.onReceiveValue(valid ? files.toArray(new Uri[0]) : null);
            });
    destination =
        activity.registerForActivityResult(
            new ActivityResultContracts.CreateDocument("application/octet-stream"),
            uri -> {
              Download file = download;
              download = null;
              if (uri == null) return;
              if (!document(uri) || file == null) {
                activity.note("Couldn’t save attachment. Try downloading again.");
                return;
              }
              WRITER.execute(
                  () -> {
                    try (OutputStream output =
                        activity.getContentResolver().openOutputStream(uri, "w")) {
                      if (output == null) throw new IOException();
                      output.write(file.data, file.offset, file.data.length - file.offset);
                    } catch (Exception error) {
                      activity.runOnUiThread(() -> activity.note("Couldn’t write attachment"));
                      return;
                    }
                    activity.runOnUiThread(() -> activity.note("Attachment saved"));
                  });
            });
  }

  private static boolean document(Uri uri) {
    return uri != null && "content".equals(uri.getScheme()) && uri.getAuthority() != null;
  }

  void pick(ValueCallback<Uri[]> callback, FileChooserParams params) {
    if (upload != null || download != null) {
      callback.onReceiveValue(null);
      return;
    }
    Intent open =
        new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(
                Intent.EXTRA_ALLOW_MULTIPLE,
                params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
    upload = callback;
    try {
      picker.launch(open);
    } catch (ActivityNotFoundException error) {
      cancel();
      activity.note("No file picker available");
    }
  }

  static final class Download {
    final String name;
    final byte[] data;
    final int offset;

    Download(byte[] frame) {
      int length = 0;
      while (length < frame.length && length <= 1024 && frame[length] != 0) length++;
      offset = length + 1;
      if (length == 0
          || length > 1024
          || offset > frame.length
          || frame.length - offset > 10 * 1024 * 1024) throw new IllegalArgumentException();
      name =
          new String(frame, 0, length, StandardCharsets.UTF_8)
              .replaceAll("[\\\\/\\p{Cc}\\p{Cf}]", "_")
              .trim();
      if (name.isEmpty() || name.equals(".") || name.equals(".."))
        throw new IllegalArgumentException();
      data = frame;
    }
  }

  void save(byte[] frame) {
    if (download != null || upload != null) {
      activity.note("Finish choosing a document first");
      return;
    }
    try {
      download = new Download(frame);
      destination.launch(download.name);
    } catch (ActivityNotFoundException | IllegalArgumentException error) {
      download = null;
      activity.note("Couldn’t save attachment");
    }
  }

  void cancel() {
    if (upload != null) upload.onReceiveValue(null);
    upload = null;
    download = null;
  }
}
