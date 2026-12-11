package app.tcgquant.classeur;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Size;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraControl;
import androidx.camera.core.CameraInfo;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.FocusMeteringAction;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageCapture;
import androidx.camera.core.ImageCaptureException;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.MeteringPoint;
import androidx.camera.core.MeteringPointFactory;
import androidx.camera.core.Preview;
import androidx.camera.core.ZoomState;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * Scanner natif Android CameraX (Palier B) pour TCG Quant.
 * Avantages par rapport à getUserMedia WebView :
 * - Verrouillage autofocus matériel (FocusMeteringAction) sur le centre du réticule avant prise de vue.
 * - Mesure temps réel de la stabilité ET de la netteté optique (variance du Laplacien sur le plan Y YUV).
 * - Zoom optique/hybride automatique (~1.65x) pour rester à ~22 cm dans la plage de mise au point optimale.
 * - Capture pleine résolution JPEG (ImageCapture CAPTURE_MODE_MAXIMIZE_QUALITY), recadrée sur le réticule 63x88 mm.
 * - Transfert par fichier cache local pour éviter toute TransactionTooLargeException Binder (> 1 Mo).
 */
public class NativeCardScannerActivity extends AppCompatActivity {
    public static final String EXTRA_UNIVERSE = "universe";
    public static final String EXTRA_SCAN_MODE = "scan_mode";
    public static final String EXTRA_RESULT_FILE = "result_file";

    private static final int REQ_CAMERA_PERM = 9411;
    private static final double MIN_LIVE_SHARP = 52.0;
    private static final double MAX_LIVE_MOTION = 7.5;
    private static final int STABLE_TICKS_NEEDED = 4;

    private PreviewView previewView;
    private ReticleOverlayView reticleOverlay;
    private TextView statusText;
    private TextView metricsText;
    private Button captureBtn;
    private Button torchBtn;
    private Button universeBtn;
    private Button autoBtn;

    private ProcessCameraProvider cameraProvider;
    private Camera camera;
    private ImageCapture imageCapture;
    private ExecutorService cameraExecutor;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private volatile boolean capturing = false;
    private volatile boolean torchOn = false;
    private volatile boolean autoCapture = false;
    private volatile int stableTicks = 0;
    private volatile double lastSharpness = 0.0;
    private volatile double lastMotion = 99.0;
    private byte[] prevLumaSample = null;

    private final String[] universeCycle = new String[]{
        "", "Pokemon", "MTG", "One Piece", "Yu-Gi-Oh!", "Lorcana",
        "Digimon", "Star Wars", "Dragon Ball", "Flesh and Blood", "Altered", "MLP", "Riftbound"
    };
    private int universeIdx = 0;
    private String scanMode = "solo";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String initUniv = getIntent().getStringExtra(EXTRA_UNIVERSE);
        if (initUniv != null && !initUniv.isEmpty()) {
            for (int i = 0; i < universeCycle.length; i++) {
                if (universeCycle[i].equalsIgnoreCase(initUniv)) {
                    universeIdx = i;
                    break;
                }
            }
        }
        String sm = getIntent().getStringExtra(EXTRA_SCAN_MODE);
        if (sm != null && !sm.isEmpty()) scanMode = sm;

        cameraExecutor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "tcg-camerax");
            t.setDaemon(true);
            return t;
        });

        buildUi();

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera();
        } else {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERM);
        }
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#15171F"));

        previewView = new PreviewView(this);
        previewView.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
        previewView.setScaleType(PreviewView.ScaleType.FILL_CENTER);
        root.addView(previewView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        reticleOverlay = new ReticleOverlayView(this);
        reticleOverlay.setCardAspect(getCurrentAspectRatio());
        root.addView(reticleOverlay, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Tap-to-Focus matériel au toucher sur la preview
        previewView.setOnTouchListener((v, event) -> {
            if (event.getAction() == MotionEvent.ACTION_UP && camera != null) {
                triggerMeteringFocus(event.getX(), event.getY());
                statusText.setText("Mise au point verrouillée…");
            }
            return true;
        });

        // Barre supérieure (Fermer, Univers, Auto, Torche)
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        int pad = dp(12);
        topBar.setPadding(pad, dp(42), pad, dp(10));
        topBar.setBackgroundColor(Color.parseColor("#CC1E212C"));

        Button closeBtn = makePillButton("✕ Fermer", "#15171F", "#EDE6D6", "#D9CFBA");
        closeBtn.setOnClickListener(v -> {
            setResult(Activity.RESULT_CANCELED);
            finish();
        });
        topBar.addView(closeBtn);

        universeBtn = makePillButton(formatUniverseLabel(), "#1E212C", "#EDE6D6", "#D8A24A");
        LinearLayout.LayoutParams uLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        uLp.leftMargin = dp(8);
        universeBtn.setLayoutParams(uLp);
        universeBtn.setOnClickListener(v -> {
            universeIdx = (universeIdx + 1) % universeCycle.length;
            universeBtn.setText(formatUniverseLabel());
            reticleOverlay.setCardAspect(getCurrentAspectRatio());
        });
        topBar.addView(universeBtn);

        autoBtn = makePillButton("Auto: OFF", "#1E212C", "#D8A24A", "#D8A24A");
        LinearLayout.LayoutParams aLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        aLp.leftMargin = dp(8);
        autoBtn.setLayoutParams(aLp);
        autoBtn.setOnClickListener(v -> {
            autoCapture = !autoCapture;
            stableTicks = 0;
            autoBtn.setText(autoCapture ? "✨ Auto: ON" : "Auto: OFF");
            autoBtn.setTextColor(Color.parseColor(autoCapture ? "#6FA58C" : "#D8A24A"));
        });
        topBar.addView(autoBtn);

        torchBtn = makePillButton("🔦", "#1E212C", "#EDE6D6", "#D9CFBA");
        LinearLayout.LayoutParams tLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        tLp.leftMargin = dp(8);
        torchBtn.setLayoutParams(tLp);
        torchBtn.setOnClickListener(v -> toggleTorch());
        topBar.addView(torchBtn);

        FrameLayout.LayoutParams topLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP
        );
        root.addView(topBar, topLp);

        // Barre inférieure (Statut netteté + Bouton Capture Pro)
        LinearLayout bottomBar = new LinearLayout(this);
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        bottomBar.setGravity(Gravity.CENTER_HORIZONTAL);
        bottomBar.setPadding(dp(16), dp(12), dp(16), dp(28));
        bottomBar.setBackgroundColor(Color.parseColor("#E61E212C"));

        statusText = new TextView(this);
        statusText.setText("Caméra Pro active — cadrez la carte (~22 cm)");
        statusText.setTextColor(Color.parseColor("#EDE6D6"));
        statusText.setTextSize(13f);
        statusText.setGravity(Gravity.CENTER);
        bottomBar.addView(statusText);

        metricsText = new TextView(this);
        metricsText.setText("Netteté : — · Stabilité : 0 %");
        metricsText.setTextColor(Color.parseColor("#D8A24A"));
        metricsText.setTextSize(11.5f);
        metricsText.setGravity(Gravity.CENTER);
        metricsText.setPadding(0, dp(3), 0, dp(10));
        bottomBar.addView(metricsText);

        captureBtn = makePillButton("📷 Capturer & Identifier (Pro)", "#F06E1C", "#FFFFFF", "#FBF7EE");
        captureBtn.setTextSize(15f);
        LinearLayout.LayoutParams capLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(52)
        );
        captureBtn.setLayoutParams(capLp);
        captureBtn.setOnClickListener(v -> triggerLockedSharpCapture());
        bottomBar.addView(captureBtn);

        FrameLayout.LayoutParams botLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM
        );
        root.addView(bottomBar, botLp);

        setContentView(root);
    }

    private String formatUniverseLabel() {
        String u = universeCycle[universeIdx];
        return u.isEmpty() ? "🌐 Auto" : ("🎯 " + u);
    }

    private float getCurrentAspectRatio() {
        String u = universeCycle[universeIdx];
        if ("Yu-Gi-Oh!".equalsIgnoreCase(u)) return 59f / 86f;
        return 63f / 88f;
    }

    private Button makePillButton(String text, String bgHex, String fgHex, String strokeHex) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(Color.parseColor(fgHex));
        b.setTextSize(12f);
        b.setPadding(dp(12), dp(6), dp(12), dp(6));
        b.setMinHeight(dp(40));
        b.setMinimumHeight(dp(40));
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(Color.parseColor(bgHex));
        gd.setCornerRadius(dp(14));
        gd.setStroke(dp(1), Color.parseColor(strokeHex));
        b.setBackground(gd);
        return b;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA_PERM) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                startCamera();
            } else {
                setResult(Activity.RESULT_CANCELED);
                finish();
            }
        }
    }

    private void startCamera() {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                cameraProvider = future.get();
                bindCameraUseCases();
            } catch (Exception e) {
                mainHandler.post(() -> statusText.setText("Erreur caméra : " + e.getMessage()));
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void bindCameraUseCases() {
        if (cameraProvider == null) return;
        cameraProvider.unbindAll();

        CameraSelector selector = CameraSelector.DEFAULT_BACK_CAMERA;
        Preview preview = new Preview.Builder().build();
        preview.setSurfaceProvider(previewView.getSurfaceProvider());

        imageCapture = new ImageCapture.Builder()
            .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
            .build();

        ImageAnalysis analysis = new ImageAnalysis.Builder()
            .setTargetResolution(new Size(640, 480))
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build();
        analysis.setAnalyzer(cameraExecutor, this::analyzeLiveFrame);

        camera = cameraProvider.bindToLifecycle(this, selector, preview, imageCapture, analysis);

        // Applique un zoom doux 1.65x pour rester à ~22 cm (plage de mise au point optimale du capteur principal)
        CameraInfo info = camera.getCameraInfo();
        CameraControl ctrl = camera.getCameraControl();
        ZoomState zs = info.getZoomState().getValue();
        if (zs != null && !"multi".equals(scanMode)) {
            float targetZoom = Math.min(zs.getMaxZoomRatio(), Math.max(zs.getMinZoomRatio(), 1.65f));
            ctrl.setZoomRatio(targetZoom);
        }
        if (!info.hasFlashUnit() && torchBtn != null) {
            torchBtn.setVisibility(View.GONE);
        }
        // Verrouillage AF continu initial sur le centre du réticule
        previewView.post(() -> triggerMeteringFocus(previewView.getWidth() * 0.5f, previewView.getHeight() * 0.5f));
    }

    private void triggerMeteringFocus(float x, float y) {
        if (camera == null || previewView == null) return;
        try {
            MeteringPointFactory factory = previewView.getMeteringPointFactory();
            MeteringPoint pt = factory.createPoint(x, y);
            FocusMeteringAction action = new FocusMeteringAction.Builder(pt, FocusMeteringAction.FLAG_AF | FocusMeteringAction.FLAG_AE)
                .setAutoCancelDuration(3, TimeUnit.SECONDS)
                .build();
            camera.getCameraControl().startFocusAndMetering(action);
        } catch (Exception ignored) {}
    }

    private void toggleTorch() {
        if (camera == null || !camera.getCameraInfo().hasFlashUnit()) return;
        torchOn = !torchOn;
        camera.getCameraControl().enableTorch(torchOn);
        if (torchBtn != null) torchBtn.setText(torchOn ? "🔦 ON" : "🔦");
    }

    /**
     * Analyse YUV temps réel (plan Y uniquement) : calcule simultanément la netteté (variance du Laplacien
     * en excluant les reflets holo > 246) et le mouvement inter-frames.
     */
    private void analyzeLiveFrame(@NonNull ImageProxy image) {
        try {
            if (capturing) return;
            ImageProxy.PlaneProxy yPlane = image.getPlanes()[0];
            ByteBuffer buf = yPlane.getBuffer();
            int rowStride = yPlane.getRowStride();
            int w = image.getWidth();
            int h = image.getHeight();
            if (w < 64 || h < 64) return;

            int x0 = (int) (w * 0.25);
            int x1 = (int) (w * 0.75);
            int y0 = (int) (h * 0.20);
            int y1 = (int) (h * 0.80);

            int step = 3;
            int gridW = Math.max(1, (x1 - x0) / step);
            int gridH = Math.max(1, (y1 - y0) / step);
            byte[] curSample = new byte[gridW * gridH];

            double lapSum = 0.0, lapSum2 = 0.0;
            int lapCnt = 0;
            double diffSum = 0.0;
            int diffCnt = 0;
            int idx = 0;

            for (int y = y0; y < y1 - step; y += step) {
                int rowOff = y * rowStride;
                int rowUp = (y - 1) * rowStride;
                int rowDn = (y + 1) * rowStride;
                for (int x = x0; x < x1 - step; x += step) {
                    int c = buf.get(rowOff + x) & 0xFF;
                    if (idx < curSample.length) {
                        curSample[idx] = (byte) c;
                        if (prevLumaSample != null && prevLumaSample.length == curSample.length) {
                            diffSum += Math.abs(c - (prevLumaSample[idx] & 0xFF));
                            diffCnt++;
                        }
                        idx++;
                    }
                    // Ignore les pixels brûlés par reflet holo (> 246)
                    if (c > 246) continue;
                    int l = buf.get(rowOff + x - 1) & 0xFF;
                    int r = buf.get(rowOff + x + 1) & 0xFF;
                    int u = buf.get(rowUp + x) & 0xFF;
                    int d = buf.get(rowDn + x) & 0xFF;
                    double lap = 4.0 * c - l - r - u - d;
                    lapSum += lap;
                    lapSum2 += lap * lap;
                    lapCnt++;
                }
            }
            prevLumaSample = curSample;

            double sharp = 0.0;
            if (lapCnt > 40) {
                double m = lapSum / lapCnt;
                sharp = Math.max(0.0, (lapSum2 / lapCnt) - (m * m));
            }
            double motion = diffCnt > 0 ? (diffSum / diffCnt) : 99.0;
            lastSharpness = sharp;
            lastMotion = motion;

            boolean isCalm = motion < MAX_LIVE_MOTION;
            boolean isSharp = sharp >= MIN_LIVE_SHARP;
            if (isCalm && isSharp) {
                stableTicks = Math.min(STABLE_TICKS_NEEDED, stableTicks + 1);
            } else if (isCalm) {
                stableTicks = Math.min(stableTicks, 1);
            } else {
                stableTicks = Math.max(0, stableTicks - 1);
            }
            final int pct = Math.round((stableTicks * 100f) / STABLE_TICKS_NEEDED);
            final boolean ready = stableTicks >= STABLE_TICKS_NEEDED;

            final double sharpF = sharp;
            mainHandler.post(() -> {
                if (capturing) return;
                reticleOverlay.setStable(ready);
                metricsText.setText(String.format("Netteté: %.0f · Stabilité: %d %%", sharpF, pct));
                if (ready) {
                    statusText.setText("✓ Net & stable — prêt à capturer");
                } else if (isCalm && !isSharp) {
                    statusText.setText("Flou — reculez (~22 cm) ou touchez la carte");
                } else {
                    statusText.setText("Maintenez la carte immobile dans le cadre");
                }
                if (autoCapture && ready && !capturing) {
                    stableTicks = 0;
                    triggerLockedSharpCapture();
                }
            });
        } catch (Exception ignored) {
        } finally {
            image.close();
        }
    }

    /**
     * Verrouille matériellement l'autofocus au centre du réticule, attend la convergence (max 650 ms),
     * puis capture en qualité maximale et recadre sur la zone du réticule.
     */
    private void triggerLockedSharpCapture() {
        if (capturing || imageCapture == null || camera == null) return;
        capturing = true;
        captureBtn.setEnabled(false);
        statusText.setText("Verrouillage autofocus matériel…");

        MeteringPointFactory factory = previewView.getMeteringPointFactory();
        MeteringPoint center = factory.createPoint(previewView.getWidth() * 0.5f, previewView.getHeight() * 0.5f);
        FocusMeteringAction afAction = new FocusMeteringAction.Builder(center, FocusMeteringAction.FLAG_AF | FocusMeteringAction.FLAG_AE)
            .disableAutoCancel()
            .build();

        final boolean[] shotFired = new boolean[]{false};
        Runnable fireShot = () -> {
            if (shotFired[0]) return;
            shotFired[0] = true;
            takeHighResCroppedPicture();
        };

        // Timeout de sécurité 650 ms pour ne jamais bloquer la prise de vue
        mainHandler.postDelayed(fireShot, 650);
        try {
            ListenableFuture<?> afFuture = camera.getCameraControl().startFocusAndMetering(afAction);
            afFuture.addListener(() -> mainHandler.postDelayed(fireShot, 80), ContextCompat.getMainExecutor(this));
        } catch (Exception e) {
            fireShot.run();
        }
    }

    private void takeHighResCroppedPicture() {
        if (imageCapture == null) {
            capturing = false;
            captureBtn.setEnabled(true);
            return;
        }
        statusText.setText("Capture haute résolution…");
        imageCapture.takePicture(cameraExecutor, new ImageCapture.OnImageCapturedCallback() {
            @Override
            public void onCaptureSuccess(@NonNull ImageProxy image) {
                try {
                    Bitmap rawBmp = imageProxyToRotatedBitmap(image);
                    if (rawBmp == null) throw new IllegalStateException("Décodage capture impossible");
                    Bitmap cropped = cropBitmapToReticle(rawBmp);
                    if (cropped != rawBmp && !rawBmp.isRecycled()) rawBmp.recycle();

                    // Limite mémoire propre (max 2200 px grand côté)
                    Bitmap boundedBmp = cropped;
                    int maxDim = Math.max(cropped.getWidth(), cropped.getHeight());
                    if (maxDim > 2200) {
                        float sc = 2200f / maxDim;
                        boundedBmp = Bitmap.createScaledBitmap(
                            cropped,
                            Math.max(1, Math.round(cropped.getWidth() * sc)),
                            Math.max(1, Math.round(cropped.getHeight() * sc)),
                            true
                        );
                        if (boundedBmp != cropped && !cropped.isRecycled()) cropped.recycle();
                    }

                    // 1) Redressement homographique 4 coins natif (Skia Matrix.setPolyToPoly) directement en RAM
                    boolean dewarped = false;
                    float quadConf = 0f;
                    Bitmap finalBmp = boundedBmp;
                    if (!"multi".equals(scanMode)) {
                        CardOcrEngine.DewarpResult dw = CardOcrEngine.detectAndWarpIfNeeded(boundedBmp, getCurrentAspectRatio(), 1260);
                        if (dw != null && dw.dewarped && dw.bitmap != null) {
                            finalBmp = dw.bitmap;
                            dewarped = true;
                            quadConf = dw.confidence;
                            if (finalBmp != boundedBmp && !boundedBmp.isRecycled()) boundedBmp.recycle();
                        }
                    }

                    // 2) Pipeline OCR multi-passes ML Kit DIRECTEMENT sur le Bitmap brut en RAM (zéro compression JPEG / zéro Base64)
                    mainHandler.post(() -> statusText.setText("OCR natif direct en RAM…"));
                    JSONObject nativeOcr = null;
                    if (!"multi".equals(scanMode)) {
                        nativeOcr = CardOcrEngine.runDirectMultiPassOcr(finalBmp, universeCycle[universeIdx]);
                    }

                    // 3) Encodage JPEG unique pour affichage UI / gradation côté WebView
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    finalBmp.compress(Bitmap.CompressFormat.JPEG, 92, baos);
                    String dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                    int outW = finalBmp.getWidth();
                    int outH = finalBmp.getHeight();
                    if (!finalBmp.isRecycled()) finalBmp.recycle();

                    JSONObject payload = new JSONObject();
                    payload.put("ok", true);
                    payload.put("dataUrl", dataUrl);
                    payload.put("width", outW);
                    payload.put("height", outH);
                    payload.put("sharpness", Math.round(lastSharpness));
                    payload.put("autoFocusLocked", true);
                    payload.put("dewarped", dewarped);
                    payload.put("quadConfidence", Math.round(quadConf * 100f) / 100f);
                    payload.put("universe", universeCycle[universeIdx]);
                    payload.put("source", "camerax_native");
                    if (nativeOcr != null && nativeOcr.optBoolean("ok", false)) {
                        payload.put("nativeOcr", nativeOcr);
                    }

                    File outFile = new File(getCacheDir(), "tcg_native_scan_" + System.currentTimeMillis() + ".json");
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(payload.toString().getBytes(StandardCharsets.UTF_8));
                    }

                    Intent resultIntent = new Intent();
                    resultIntent.putExtra(EXTRA_RESULT_FILE, outFile.getAbsolutePath());
                    setResult(Activity.RESULT_OK, resultIntent);
                    finish();
                } catch (Exception e) {
                    mainHandler.post(() -> {
                        capturing = false;
                        captureBtn.setEnabled(true);
                        statusText.setText("Erreur capture : " + e.getMessage());
                    });
                } finally {
                    image.close();
                }
            }

            @Override
            public void onError(@NonNull ImageCaptureException exception) {
                mainHandler.post(() -> {
                    capturing = false;
                    captureBtn.setEnabled(true);
                    statusText.setText("Échec prise de vue — réessayez");
                });
            }
        });
    }

    private Bitmap imageProxyToRotatedBitmap(ImageProxy image) {
        ByteBuffer buf = image.getPlanes()[0].getBuffer();
        byte[] bytes = new byte[buf.remaining()];
        buf.get(bytes);
        Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        if (bmp == null) return null;
        int rot = image.getImageInfo().getRotationDegrees();
        if (rot == 0) return bmp;
        Matrix m = new Matrix();
        m.postRotate(rot);
        Bitmap rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
        if (rotated != bmp) bmp.recycle();
        return rotated;
    }

    private Bitmap cropBitmapToReticle(Bitmap src) {
        if ("multi".equals(scanMode)) return src;
        int sw = src.getWidth();
        int sh = src.getHeight();
        RectF normR = reticleOverlay.getNormalizedReticleRect();
        if (normR == null) return src;
        int vw = reticleOverlay.getWidth();
        int vh = reticleOverlay.getHeight();
        if (vw <= 0 || vh <= 0) return src;
        // Correction FILL_CENTER : l'aperçu PreviewView est mis à l'échelle pour COUVRIR l'écran
        // (center-crop). La fraction écran ne se multiplie donc PAS directement par la taille
        // capteur : il faut retrancher la partie capteur rognée hors-champ, centrée des deux côtés.
        float coverScale = Math.max(vw / (float) sw, vh / (float) sh);
        float visW = vw / coverScale;
        float visH = vh / coverScale;
        float offX = (sw - visW) * 0.5f;
        float offY = (sh - visH) * 0.5f;
        // Ajoute +12 % de marge de sécurité autour du réticule pour ne jamais couper une bordure ni le numéro
        float padW = normR.width() * 0.12f;
        float padH = normR.height() * 0.12f;
        int x = Math.max(0, Math.round((normR.left - padW) * visW + offX));
        int y = Math.max(0, Math.round((normR.top - padH) * visH + offY));
        int cw = Math.min(sw - x, Math.round((normR.width() + padW * 2f) * visW));
        int ch = Math.min(sh - y, Math.round((normR.height() + padH * 2f) * visH));
        if (cw < 240 || ch < 320) return src;
        return Bitmap.createBitmap(src, x, y, cw, ch);
    }

    @Override
    protected void onDestroy() {
        if (cameraProvider != null) {
            try { cameraProvider.unbindAll(); } catch (Exception ignored) {}
        }
        if (cameraExecutor != null) {
            cameraExecutor.shutdownNow();
        }
        super.onDestroy();
    }

    /**
     * Vue overlay du réticule 63x88 mm (ou 59x86 mm) avec coins verts quand la netteté et la stabilité sont atteintes.
     */
    private static final class ReticleOverlayView extends View {
        private final Paint scrimPaint = new Paint();
        private final Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint cornerPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF reticleRect = new RectF();
        private float cardAspect = 63f / 88f;
        private boolean stable = false;

        ReticleOverlayView(android.content.Context ctx) {
            super(ctx);
            scrimPaint.setColor(Color.parseColor("#990F1118"));
            borderPaint.setStyle(Paint.Style.STROKE);
            borderPaint.setStrokeWidth(3f);
            borderPaint.setColor(Color.parseColor("#88D8A24A"));
            cornerPaint.setStyle(Paint.Style.STROKE);
            cornerPaint.setStrokeWidth(9f);
            cornerPaint.setStrokeCap(Paint.Cap.ROUND);
            cornerPaint.setColor(Color.parseColor("#D8A24A"));
        }

        void setCardAspect(float ar) {
            this.cardAspect = ar;
            invalidate();
        }

        void setStable(boolean isStable) {
            if (this.stable != isStable) {
                this.stable = isStable;
                cornerPaint.setColor(Color.parseColor(isStable ? "#6FA58C" : "#D8A24A"));
                invalidate();
            }
        }

        RectF getNormalizedReticleRect() {
            if (getWidth() <= 0 || getHeight() <= 0) return null;
            return new RectF(
                reticleRect.left / getWidth(),
                reticleRect.top / getHeight(),
                reticleRect.right / getWidth(),
                reticleRect.bottom / getHeight()
            );
        }

        @Override
        protected void onDraw(@NonNull Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth();
            float h = getHeight();
            float rectH = Math.min(h * 0.56f, w * 0.78f / cardAspect);
            float rectW = rectH * cardAspect;
            float left = (w - rectW) * 0.5f;
            float top = (h - rectH) * 0.46f;
            reticleRect.set(left, top, left + rectW, top + rectH);

            // Voile sombre autour du réticule
            canvas.drawRect(0, 0, w, top, scrimPaint);
            canvas.drawRect(0, top + rectH, w, h, scrimPaint);
            canvas.drawRect(0, top, left, top + rectH, scrimPaint);
            canvas.drawRect(left + rectW, top, w, top + rectH, scrimPaint);

            canvas.drawRoundRect(reticleRect, 24f, 24f, borderPaint);

            float len = 46f;
            float r = left + rectW;
            float b = top + rectH;
            // Coins renforcés
            canvas.drawLine(left, top, left + len, top, cornerPaint);
            canvas.drawLine(left, top, left, top + len, cornerPaint);
            canvas.drawLine(r, top, r - len, top, cornerPaint);
            canvas.drawLine(r, top, r, top + len, cornerPaint);
            canvas.drawLine(left, b, left + len, b, cornerPaint);
            canvas.drawLine(left, b, left, b - len, cornerPaint);
            canvas.drawLine(r, b, r - len, b, cornerPaint);
            canvas.drawLine(r, b, r, b - len, cornerPaint);
        }
    }
}
