package com.tapecut.providerqa;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;
import android.util.Log;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;

public final class ShareReceipt extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        TextView receipt = new TextView(this);
        receipt.setTextSize(18);
        receipt.setPadding(32, 110, 32, 40);
        receipt.setText("Reading shared content…");
        ScrollView scroll = new ScrollView(this);
        scroll.addView(receipt);
        setContentView(scroll);
        new Thread(() -> readIntent(getIntent(), receipt), "TapeCut QA share receipt").start();
    }

    @SuppressWarnings("deprecation")
    private void readIntent(Intent intent, TextView view) {
        try {
            Uri uri = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (!Intent.ACTION_SEND.equals(intent.getAction()) || uri == null || !"content".equals(uri.getScheme())) {
                throw new IOException("Expected a shared Android content URI.");
            }
            boolean hasRead = granted(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            boolean hasWrite = granted(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long total = 0;
            byte[] header = new byte[4];
            int headerBytes = 0;
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IOException("Share returned no bytes.");
                byte[] buffer = new byte[128 * 1024];
                for (int got; (got = input.read(buffer)) >= 0;) {
                    int keep = Math.min(got, header.length - headerBytes);
                    System.arraycopy(buffer, 0, header, headerBytes, keep);
                    headerBytes += keep;
                    digest.update(buffer, 0, got);
                    total += got;
                }
            }
            JSONObject report = new JSONObject()
                .put("authority", uri.getAuthority()).put("mimeType", getContentResolver().getType(uri))
                .put("bytes", total).put("sha256", hex(digest.digest())).put("headerHex", hex(header))
                .put("readGrant", hasRead).put("writeGrant", hasWrite);
            Files.write(new java.io.File(getFilesDir(), "share-report.json").toPath(),
                report.toString().getBytes(StandardCharsets.UTF_8));
            Log.i("TapeCutProviderQA", "SHARE_RECEIPT " + report);
            runOnUiThread(() -> view.setText("TapeCut QA Share Receipt\n\n" + report));
        } catch (Exception failure) {
            Log.e("TapeCutProviderQA", "SHARE_FAILURE", failure);
            runOnUiThread(() -> view.setText("Could not read shared content.\n" + failure.getMessage()));
        }
    }

    private boolean granted(Uri uri, int mode) {
        return checkUriPermission(uri, Process.myPid(), Process.myUid(), mode) == PackageManager.PERMISSION_GRANTED;
    }

    private static String hex(byte[] bytes) {
        StringBuilder text = new StringBuilder();
        for (byte value : bytes) text.append(String.format(java.util.Locale.ROOT, "%02x", value));
        return text.toString();
    }
}
