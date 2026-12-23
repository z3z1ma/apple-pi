package com.applepi.mobile;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.os.Bundle;
import android.util.Size;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

import java.nio.ByteBuffer;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Only reads a candidate link. Pairing, validation and confirmation belong to the caller. */
public final class ScanActivity extends ComponentActivity {
    private static final int MINT = 0xff86efc4;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ActivityResultLauncher<String> permission = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(), granted -> {
                if (granted) startCamera();
                else unavailable("Camera access is off. Allow it in Settings to scan, or go back and tap “Enter pairing link”.");
            });
    private FrameLayout finder;
    private PreviewView preview;
    private TextView message;
    private ImageAnalysis analysis;
    private boolean failed;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xff0b0b0b);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            var safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return insets;
        });
        TextView title = new TextView(this);
        title.setText("Scan pairing code");
        title.setGravity(Gravity.CENTER);
        title.setTextSize(21);
        title.setTypeface(null, Typeface.BOLD);
        title.setTextColor(0xffededed);
        title.setPadding(0, dp(16), 0, dp(16));
        root.addView(title);

        finder = new FrameLayout(this);
        preview = new PreviewView(this);
        preview.setScaleType(PreviewView.ScaleType.FIT_CENTER);
        finder.addView(preview);
        finder.addView(new View(this) {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override protected void onDraw(Canvas canvas) {
                float half = Math.min(getWidth(), getHeight()) * .34f;
                paint.setColor(MINT);
                paint.setStrokeWidth(dp(3));
                paint.setStrokeCap(Paint.Cap.ROUND);
                canvas.translate(getWidth() / 2f, getHeight() / 2f);
                for (int i = 0; i < 4; i++) {
                    canvas.drawLine(-half, -half, -half * .79f, -half, paint);
                    canvas.drawLine(-half, -half, -half, -half * .79f, paint);
                    canvas.rotate(90);
                }
            }
        });
        root.addView(finder, new LinearLayout.LayoutParams(-1, 0, 1));
        message = new TextView(this);
        message.setGravity(Gravity.CENTER);
        message.setTextSize(16);
        message.setTextColor(0xffc0c0c0);
        message.setPadding(dp(24), dp(12), dp(24), 0);
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        message.setText("Center the QR code from Apple Pi in the frame.");
        root.addView(message);
        Button back = new Button(this, null, android.R.attr.borderlessButtonStyle);
        back.setAllCaps(false);
        back.setTextColor(MINT);
        back.setText("Back to pairing");
        back.setOnClickListener(v -> finish());
        root.addView(back, new LinearLayout.LayoutParams(-1, dp(56)));
        setContentView(root);

        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera();
        else if (state == null) permission.launch(Manifest.permission.CAMERA);
        else message.setText("Scanning needs camera access. You can also go back and tap “Enter pairing link”.");
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void startCamera() {
        if (isFinishing() || isDestroyed() || analysis != null) return;
        var provider = ProcessCameraProvider.getInstance(this);
        provider.addListener(() -> {
            if (isFinishing() || isDestroyed() || analysis != null) return;
            try {
                Preview feed = new Preview.Builder().build();
                feed.setSurfaceProvider(preview.getSurfaceProvider());
                var resolution = new ResolutionStrategy(new Size(1280, 960),
                        ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER);
                analysis = new ImageAnalysis.Builder()
                        .setResolutionSelector(new ResolutionSelector.Builder().setResolutionStrategy(resolution).build())
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build();
                ProcessCameraProvider cameras = provider.get();
                Camera camera = cameras.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, feed, analysis);
                analysis.setAnalyzer(worker, new Decoder());
                camera.getCameraInfo().getCameraState().observe(this, state -> {
                    if (!failed && state.getError() != null) {
                        cameraUnavailable();
                        cameras.unbind(feed, analysis);
                    }
                });
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                cameraUnavailable();
            } catch (ExecutionException | RuntimeException e) {
                cameraUnavailable();
            }
        }, getMainExecutor());
    }

    private void cameraUnavailable() {
        unavailable("The rear camera isn’t available. Go back and tap “Enter pairing link”.");
    }

    private void unavailable(String text) {
        failed = true;
        if (analysis != null) analysis.clearAnalyzer();
        finder.setVisibility(View.INVISIBLE);
        message.setText(text);
    }

    private final class Decoder implements ImageAnalysis.Analyzer {
        private final QRCodeReader reader = new QRCodeReader();
        private byte[] pixels = new byte[0];

        @Override public void analyze(ImageProxy image) {
            try {
                // CameraX's default YUV_420_888 has one luminance byte per pixel, with optional row padding.
                ImageProxy.PlaneProxy y = image.getPlanes()[0];
                int width = image.getWidth(), height = image.getHeight(), stride = y.getRowStride();
                ByteBuffer buffer = y.getBuffer();
                int size = (height - 1) * stride + width;
                if (buffer.remaining() < size) return;
                if (pixels.length < size) pixels = new byte[size];
                buffer.get(pixels, 0, size);
                var source = new PlanarYUVLuminanceSource(pixels, stride, height, 0, 0, width, height, false);
                String raw = reader.decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
                if (raw.startsWith("applepi://pair?")) runOnUiThread(() -> {
                    if (failed || isFinishing() || isDestroyed()) return;
                    setResult(RESULT_OK, new Intent().putExtra("uri", raw));
                    finish();
                });
            } catch (ReaderException ignored) {
                // Not a complete QR code yet. Never log camera data or decoded links.
            } finally {
                image.close();
            }
        }
    }

    @Override protected void onDestroy() {
        if (analysis != null) analysis.clearAnalyzer();
        super.onDestroy();
        worker.shutdown();
    }
}
