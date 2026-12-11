package app.tcgquant.classeur;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Paint;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.ConsumeParams;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.BridgeActivity;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Activité principale Android de TCG Quant.
 * Applique le durcissement WebView Release, les marges sûres edge-to-edge,
 * le pont d'intégrité APK et Google Play Billing Library 7.1.1 (Pass Pro + Dons).
 */
public class MainActivity extends BridgeActivity {
    private PlayBillingBridge playBillingBridge;
    private ActivityResultLauncher<Intent> nativeScannerLauncher;
    private volatile String pendingNativeScanCallbackId = "";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        nativeScannerLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                final String cbId = pendingNativeScanCallbackId;
                pendingNativeScanCallbackId = "";
                if (cbId == null || cbId.isEmpty()) return;
                String jsonPayload = "{\"ok\":false,\"cancelled\":true}";
                if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                    String path = result.getData().getStringExtra("result_file");
                    if (path != null && !path.isEmpty()) {
                        File f = new File(path);
                        try (FileInputStream fis = new FileInputStream(f);
                             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                            byte[] buf = new byte[16384];
                            int r;
                            while ((r = fis.read(buf)) != -1) baos.write(buf, 0, r);
                            jsonPayload = new String(baos.toByteArray(), StandardCharsets.UTF_8);
                        } catch (Exception e) {
                            jsonPayload = "{\"ok\":false,\"error\":\"read_failed\"}";
                        } finally {
                            try { if (f.exists()) f.delete(); } catch (Exception ignored) {}
                        }
                    }
                }
                final String finalJson = jsonPayload;
                runOnUiThread(() -> {
                    WebView wv = (getBridge() != null) ? getBridge().getWebView() : null;
                    if (wv != null) {
                        wv.evaluateJavascript(
                            "if(window.__tcgNativeScanResolve){window.__tcgNativeScanResolve('" + cbId + "'," + finalJson + ");}",
                            null
                        );
                    }
                });
            }
        );
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        View decor = getWindow().getDecorView();
        decor.setBackgroundColor(Color.parseColor("#0D1526"));
        WindowInsetsControllerCompat ic = new WindowInsetsControllerCompat(getWindow(), decor);
        ic.setAppearanceLightStatusBars(false);
        ic.setAppearanceLightNavigationBars(false);
        View content = findViewById(android.R.id.content);
        if (content != null) {
            content.setBackgroundColor(Color.parseColor("#0D1526"));
            ViewCompat.setOnApplyWindowInsetsListener(content, (v, insets) -> {
                Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        if (this.getBridge() != null && this.getBridge().getWebView() != null) {
            WebView wv = this.getBridge().getWebView();
            WebSettings ws = wv.getSettings();
            ws.setAllowFileAccess(false);
            ws.setAllowContentAccess(true);
            wv.addJavascriptInterface(new TCGAndroidBridge(), "TCGAndroidBridge");
            playBillingBridge = new PlayBillingBridge(this, wv);
            wv.addJavascriptInterface(playBillingBridge, "TCGPlayBilling");
        }
    }

    @Override
    public void onDestroy() {
        if (playBillingBridge != null) {
            playBillingBridge.destroy();
        }
        super.onDestroy();
    }

    public final class TCGAndroidBridge {
        @JavascriptInterface
        public String getIntegrityInfo() {
            JSONObject obj = new JSONObject();
            try {
                PackageManager pm = getPackageManager();
                String pkg = getPackageName();
                obj.put("package", pkg);
                obj.put("debug", BuildConfig.DEBUG);
                boolean flagDebuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
                obj.put("flag_debuggable", flagDebuggable);
                obj.put("copyright", "Copyright (c) 2026 TCG Quant");
                PackageInfo pi;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    pi = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                    if (pi.signingInfo != null && pi.signingInfo.getApkContentsSigners().length > 0) {
                        obj.put("cert_sha256", sha256(pi.signingInfo.getApkContentsSigners()[0].toByteArray()));
                    }
                } else {
                    @SuppressWarnings("deprecation")
                    PackageInfo legacy = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
                    pi = legacy;
                    if (pi.signatures != null && pi.signatures.length > 0) {
                        obj.put("cert_sha256", sha256(pi.signatures[0].toByteArray()));
                    }
                }
            } catch (Exception e) {
                try { obj.put("error", e.getClass().getSimpleName()); } catch (Exception ignored) {}
            }
            return obj.toString();
        }

        @JavascriptInterface
        public boolean openExternalUrl(String rawUrl) {
            if (rawUrl == null) return false;
            final String clean = rawUrl.trim();
            if (!clean.startsWith("https://")) return false;
            try {
                runOnUiThread(() -> {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(clean));
                        intent.addCategory(Intent.CATEGORY_BROWSABLE);
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                    } catch (Exception ignored) {}
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        private Bitmap buildContrastRoi(Bitmap src, int left, int top, int width, int height, float scaleFactor, float contrast, boolean grayscale) {
            int cl = Math.max(0, Math.min(src.getWidth() - 1, left));
            int ct = Math.max(0, Math.min(src.getHeight() - 1, top));
            int cw = Math.max(1, Math.min(src.getWidth() - cl, width));
            int ch = Math.max(1, Math.min(src.getHeight() - ct, height));
            int dstW = Math.max(1, Math.round(cw * scaleFactor));
            int dstH = Math.max(1, Math.round(ch * scaleFactor));
            Bitmap outBmp = Bitmap.createBitmap(dstW, dstH, Bitmap.Config.ARGB_8888);
            Canvas cv = new Canvas(outBmp);
            Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
            ColorMatrix cm = new ColorMatrix();
            if (grayscale) {
                cm.setSaturation(0f);
            }
            float translate = (-0.5f * contrast + 0.5f) * 255f;
            ColorMatrix cMat = new ColorMatrix(new float[]{
                contrast, 0, 0, 0, translate,
                0, contrast, 0, 0, translate,
                0, 0, contrast, 0, translate,
                0, 0, 0, 1, 0
            });
            cm.postConcat(cMat);
            paint.setColorFilter(new ColorMatrixColorFilter(cm));
            cv.drawBitmap(src, new Rect(cl, ct, cl + cw, ct + ch), new Rect(0, 0, dstW, dstH), paint);
            return outBmp;
        }

        private String classifyLineZone(double yRel) {
            if (yRel <= 0.24) return "top";
            if (yRel >= 0.75) return "bottom";
            if (yRel >= 0.46 && yRel <= 0.68) return "mid_banner";
            return "body";
        }

        @JavascriptInterface
        public String recognizeTextBase64(String dataUrl) {
            return runOcrPipeline(dataUrl);
        }

        private final ExecutorService ocrExecutor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "tcg-ocr");
            t.setDaemon(true);
            return t;
        });

        @JavascriptInterface
        public void recognizeTextBase64Async(String dataUrl, String callbackId) {
            recognizeTextRoiAsync(dataUrl, callbackId, "full");
        }

        @JavascriptInterface
        public boolean hasNativeScanner() {
            try {
                Class<?> cls = Class.forName("app.tcgquant.classeur.NativeCardScannerActivity");
                Intent probe = new Intent(MainActivity.this, cls);
                return getPackageManager().resolveActivity(probe, PackageManager.MATCH_DEFAULT_ONLY) != null;
            } catch (Throwable t) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean launchNativeScanner(String optionsJson, String callbackId) {
            final String safeId = (callbackId == null) ? "" : callbackId.replaceAll("[^A-Za-z0-9_]", "");
            try {
                Class<?> cls = Class.forName("app.tcgquant.classeur.NativeCardScannerActivity");
                Intent intent = new Intent(MainActivity.this, cls);
                if (optionsJson != null && !optionsJson.isEmpty()) {
                    try {
                        JSONObject opts = new JSONObject(optionsJson);
                        if (opts.has("universe") && !opts.isNull("universe")) {
                            intent.putExtra("universe", opts.optString("universe", ""));
                        }
                        if (opts.has("scanMode") && !opts.isNull("scanMode")) {
                            intent.putExtra("scan_mode", opts.optString("scanMode", "solo"));
                        }
                    } catch (Exception ignored) {}
                }
                if (getPackageManager().resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY) == null) {
                    return false;
                }
                pendingNativeScanCallbackId = safeId;
                runOnUiThread(() -> {
                    try {
                        nativeScannerLauncher.launch(intent);
                    } catch (Exception e) {
                        pendingNativeScanCallbackId = "";
                    }
                });
                return true;
            } catch (Throwable t) {
                return false;
            }
        }

        @JavascriptInterface
        public void recognizeTextRoiAsync(String dataUrl, String callbackId, String mode) {
            final String safeId = (callbackId == null) ? "" : callbackId.replaceAll("[^A-Za-z0-9_]", "");
            final String safeMode = (mode == null || mode.isEmpty()) ? "full" : mode;
            ocrExecutor.execute(() -> {
                final String result;
                if ("full".equals(safeMode)) {
                    result = runOcrPipeline(dataUrl);
                } else {
                    result = runSmartRoiOcr(dataUrl, safeMode);
                }
                runOnUiThread(() -> {
                    WebView wv = (getBridge() != null) ? getBridge().getWebView() : null;
                    if (wv != null) {
                        wv.evaluateJavascript("if(window.__tcgOcrResolve){window.__tcgOcrResolve('" + safeId + "'," + result + ");}", null);
                    }
                });
            });
        }

        private float computeMeanLuma(Bitmap src) {
            int w = src.getWidth(), h = src.getHeight();
            int stepX = Math.max(1, w / 48);
            int stepY = Math.max(1, h / 24);
            long sum = 0;
            int cnt = 0;
            for (int y = 0; y < h; y += stepY) {
                for (int x = 0; x < w; x += stepX) {
                    int px = src.getPixel(x, y);
                    int r = (px >> 16) & 0xFF, g = (px >> 8) & 0xFF, b = px & 0xFF;
                    sum += (r * 77 + g * 150 + b * 29) >> 8;
                    cnt++;
                }
            }
            return cnt > 0 ? (float) sum / cnt : 128f;
        }

        /**
         * Prétraitement adaptatif par étirement d'histogramme (percentiles 4% - 96%) + Unsharp Mask léger.
         * Évite de brûler les cartes claires/glacées (ex: Promo Givrali) tout en faisant ressortir
         * les polices métalliques, foil ou grises fines.
         */
        private Bitmap enhanceAdaptiveBitmap(Bitmap src, boolean invertPolarity) {
            int w = src.getWidth(), h = src.getHeight();
            int total = w * h;
            int[] pixels = new int[total];
            src.getPixels(pixels, 0, w, 0, 0, w, h);

            int[] luma = new int[total];
            int[] hist = new int[256];
            for (int i = 0; i < total; i++) {
                int p = pixels[i];
                int r = (p >> 16) & 0xFF, g = (p >> 8) & 0xFF, b = p & 0xFF;
                int y = (r * 77 + g * 150 + b * 29) >> 8;
                luma[i] = y;
                hist[y]++;
            }

            // Bornes asymétriques selon la polarité :
            // - Texte clair sur fond sombre (invertPolarity = true, ex: footer noir Magic M 0246) :
            //   le texte blanc ne couvre que 2-5 % des pixels -> pHigh = 99.6 % pour ne JAMAIS saturer
            //   le halo d'antialiasing ni fusionner les lettres fines ('M 0246' -> 'MO246').
            // - Texte sombre sur fond clair (invertPolarity = false) : pLow = 0.4 %, pHigh = 96 %.
            double lowFrac = invertPolarity ? 0.05 : 0.004;
            double highFrac = invertPolarity ? 0.996 : 0.96;
            int lowTarget = Math.max(1, (int) (total * lowFrac));
            int highTarget = Math.max(lowTarget + 1, Math.min(total, (int) (total * highFrac)));
            int acc = 0, pLow = 0, pHigh = 255;
            for (int v = 0; v < 256; v++) {
                acc += hist[v];
                if (acc >= lowTarget) { pLow = v; break; }
            }
            acc = 0;
            for (int v = 0; v < 256; v++) {
                acc += hist[v];
                if (acc >= highTarget) { pHigh = v; break; }
            }
            int span = Math.max(32, pHigh - pLow);

            int[] stretched = new int[total];
            for (int i = 0; i < total; i++) {
                int s = ((luma[i] - pLow) * 255) / span;
                if (s < 0) s = 0; else if (s > 255) s = 255;
                if (invertPolarity) s = 255 - s;
                stretched[i] = s;
            }

            // Unsharp Mask 3x3 mesuré : gain doux (25 %) sur texte inversé fin pour préserver les espaces, 40 % sinon
            int sharpGain = invertPolarity ? 25 : 40;
            int[] outPx = new int[total];
            for (int y = 0; y < h; y++) {
                int row = y * w;
                int yUp = (y > 0) ? (y - 1) * w : row;
                int yDn = (y < h - 1) ? (y + 1) * w : row;
                for (int x = 0; x < w; x++) {
                    int xL = (x > 0) ? x - 1 : x;
                    int xR = (x < w - 1) ? x + 1 : x;
                    int c = stretched[row + x];
                    int blur = (stretched[yUp + x] + stretched[yDn + x] + stretched[row + xL] + stretched[row + xR] + (c << 2)) >> 3;
                    int sharp = c + (((c - blur) * sharpGain) / 100);
                    if (sharp < 0) sharp = 0; else if (sharp > 255) sharp = 255;
                    outPx[row + x] = 0xFF000000 | (sharp << 16) | (sharp << 8) | sharp;
                }
            }

            Bitmap outBmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            outBmp.setPixels(outPx, 0, w, 0, 0, w, h);
            return outBmp;
        }

        private void appendTextBlocks(Text txtRes, int imgW, int imgH, List<String> linesList, JSONArray blocksArr, Set<String> seen) throws Exception {
            List<Text.TextBlock> sortedBlocks = new ArrayList<>(txtRes.getTextBlocks());
            Collections.sort(sortedBlocks, (a, b) -> {
                int ay = (a.getBoundingBox() != null) ? a.getBoundingBox().top : 0;
                int by = (b.getBoundingBox() != null) ? b.getBoundingBox().top : 0;
                return Integer.compare(ay, by);
            });
            for (Text.TextBlock blk : sortedBlocks) {
                for (Text.Line ln : blk.getLines()) {
                    String txt = ln.getText() != null ? ln.getText().trim() : "";
                    if (txt.isEmpty()) continue;
                    if (!seen.add(txt.toLowerCase())) continue;
                    linesList.add(txt);
                    Rect bb = ln.getBoundingBox() != null ? ln.getBoundingBox() : blk.getBoundingBox();
                    double yRel = (bb != null) ? Math.max(0.0, Math.min(1.0, ((bb.top + bb.bottom) * 0.5) / imgH)) : 0.5;
                    double xRel = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) bb.left / imgW)) : 0.0;
                    double hRel = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) (bb.bottom - bb.top) / imgH)) : 0.2;
                    double wRel = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) (bb.right - bb.left) / imgW)) : 0.0;
                    JSONObject item = new JSONObject();
                    item.put("text", txt);
                    item.put("yRel", Math.round(yRel * 1000.0) / 1000.0);
                    item.put("xRel", Math.round(xRel * 1000.0) / 1000.0);
                    item.put("hRel", Math.round(hRel * 1000.0) / 1000.0);
                    item.put("wRel", Math.round(wRel * 1000.0) / 1000.0);
                    blocksArr.put(item);
                }
            }
        }

        private String runSmartRoiOcr(String dataUrl, String mode) {
            JSONObject out = new JSONObject();
            Bitmap raw = null;
            Bitmap proc1 = null;
            Bitmap proc2 = null;
            try {
                if (dataUrl == null || dataUrl.isEmpty()) {
                    out.put("ok", false);
                    out.put("text", "");
                    out.put("lines", new JSONArray());
                    out.put("blocks", new JSONArray());
                    return out.toString();
                }
                int comma = dataUrl.indexOf(',');
                String b64 = (comma >= 0) ? dataUrl.substring(comma + 1) : dataUrl;
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (raw == null) {
                    out.put("ok", false);
                    out.put("text", "");
                    out.put("lines", new JSONArray());
                    out.put("blocks", new JSONArray());
                    return out.toString();
                }

                final int imgW = Math.max(1, raw.getWidth());
                final int imgH = Math.max(1, raw.getHeight());
                boolean useJp = "roi_jp".equals(mode);
                TextRecognizer rec = useJp
                    ? TextRecognition.getClient(new JapaneseTextRecognizerOptions.Builder().build())
                    : TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);

                List<String> linesList = new ArrayList<>();
                JSONArray blocksArr = new JSONArray();
                Set<String> seen = new HashSet<>();

                if ("roi_invert".equals(mode)) {
                    proc1 = enhanceAdaptiveBitmap(raw, true);
                    Text t1 = Tasks.await(rec.process(InputImage.fromBitmap(proc1, 0)), 2500, TimeUnit.MILLISECONDS);
                    appendTextBlocks(t1, imgW, imgH, linesList, blocksArr, seen);
                } else if ("roi_adaptive".equals(mode)) {
                    proc1 = enhanceAdaptiveBitmap(raw, false);
                    Text t1 = Tasks.await(rec.process(InputImage.fromBitmap(proc1, 0)), 2500, TimeUnit.MILLISECONDS);
                    appendTextBlocks(t1, imgW, imgH, linesList, blocksArr, seen);
                } else if ("roi_auto_footer".equals(mode)) {
                    // Détecte automatiquement si le pied de carte est sombre (< 102) :
                    // - passe inversée propre (p99.6 + gain doux 25 %) pour texte blanc sur bordure noire
                    // - passe sur bitmap brut non étiré pour préserver les espaces inter-caractères natifs
                    float meanY = computeMeanLuma(raw);
                    boolean isDark = meanY < 102f;
                    proc1 = enhanceAdaptiveBitmap(raw, isDark);
                    Text t1 = Tasks.await(rec.process(InputImage.fromBitmap(proc1, 0)), 2400, TimeUnit.MILLISECONDS);
                    appendTextBlocks(t1, imgW, imgH, linesList, blocksArr, seen);
                    if (isDark || meanY < 125f || linesList.isEmpty()) {
                        Text t2 = Tasks.await(rec.process(InputImage.fromBitmap(raw, 0)), 2000, TimeUnit.MILLISECONDS);
                        appendTextBlocks(t2, imgW, imgH, linesList, blocksArr, seen);
                    }
                } else {
                    Text t1 = Tasks.await(rec.process(InputImage.fromBitmap(raw, 0)), 2500, TimeUnit.MILLISECONDS);
                    appendTextBlocks(t1, imgW, imgH, linesList, blocksArr, seen);
                }

                JSONArray linesArr = new JSONArray();
                StringBuilder sb = new StringBuilder();
                for (String s : linesList) {
                    linesArr.put(s);
                    if (sb.length() > 0) sb.append('\n');
                    sb.append(s);
                }
                out.put("ok", true);
                out.put("text", sb.toString());
                out.put("lines", linesArr);
                out.put("blocks", blocksArr);
            } catch (Exception e) {
                try {
                    out.put("ok", false);
                    out.put("text", "");
                    out.put("lines", new JSONArray());
                    out.put("blocks", new JSONArray());
                } catch (Exception ignored) {}
            } finally {
                if (proc1 != null && proc1 != raw && !proc1.isRecycled()) proc1.recycle();
                if (proc2 != null && proc2 != raw && !proc2.isRecycled()) proc2.recycle();
                if (raw != null && !raw.isRecycled()) raw.recycle();
            }
            return out.toString();
        }

        private String runOcrPipeline(String dataUrl) {
            JSONObject out = new JSONObject();
            try {
                if (dataUrl == null || dataUrl.isEmpty()) {
                    out.put("ok", false);
                    out.put("text", "");
                    out.put("lines", new JSONArray());
                    out.put("blocks", new JSONArray());
                    return out.toString();
                }
                int comma = dataUrl.indexOf(',');
                String b64 = (comma >= 0) ? dataUrl.substring(comma + 1) : dataUrl;
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                Bitmap raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (raw == null) {
                    out.put("ok", false);
                    out.put("text", "");
                    out.put("lines", new JSONArray());
                    out.put("blocks", new JSONArray());
                    return out.toString();
                }
                Bitmap bmp = raw;
                int maxDim = Math.max(raw.getWidth(), raw.getHeight());
                if (maxDim > 1800) {
                    float scale = 1800f / maxDim;
                    bmp = Bitmap.createScaledBitmap(raw, Math.max(1, Math.round(raw.getWidth() * scale)), Math.max(1, Math.round(raw.getHeight() * scale)), true);
                    if (bmp != raw) raw.recycle();
                }
                final int imgW = Math.max(1, bmp.getWidth());
                final int imgH = Math.max(1, bmp.getHeight());

                InputImage image = InputImage.fromBitmap(bmp, 0);
                TextRecognizer latinRec = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                Text latinText = Tasks.await(latinRec.process(image), 4, TimeUnit.SECONDS);

                List<String> collectedLines = new ArrayList<>();
                JSONArray blocksArr = new JSONArray();
                Set<String> seenLines = new HashSet<>();
                int latinWordCount = 0;
                int topTitleWords = 0;

                List<Text.TextBlock> latinBlocks = new ArrayList<>(latinText.getTextBlocks());
                Collections.sort(latinBlocks, (a, b) -> {
                    int ay = (a.getBoundingBox() != null) ? a.getBoundingBox().top : 0;
                    int by = (b.getBoundingBox() != null) ? b.getBoundingBox().top : 0;
                    return Integer.compare(ay, by);
                });
                for (Text.TextBlock blk : latinBlocks) {
                    for (Text.Line ln : blk.getLines()) {
                        String txt = ln.getText() != null ? ln.getText().trim() : "";
                        if (txt.isEmpty()) continue;
                        Rect bb = ln.getBoundingBox() != null ? ln.getBoundingBox() : blk.getBoundingBox();
                        double yRel = (bb != null) ? Math.max(0.0, Math.min(1.0, ((bb.top + bb.bottom) * 0.5) / imgH)) : 0.5;
                        double xRel = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) bb.left / imgW)) : 0.0;
                        double hRel = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) (bb.bottom - bb.top) / imgH)) : 0.03;
                        String zone = classifyLineZone(yRel);
                        String normKey = zone + "|" + txt.toLowerCase();
                        if (seenLines.add(normKey)) {
                            collectedLines.add(txt);
                            JSONObject item = new JSONObject();
                            item.put("text", txt);
                            item.put("zone", zone);
                            item.put("yRel", Math.round(yRel * 1000.0) / 1000.0);
                            item.put("xRel", Math.round(xRel * 1000.0) / 1000.0);
                            item.put("hRel", Math.round(hRel * 1000.0) / 1000.0);
                            double wRel = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) (bb.right - bb.left) / imgW)) : 0.0;
                            item.put("wRel", Math.round(wRel * 1000.0) / 1000.0);
                            blocksArr.put(item);
                        }
                        for (String tok : txt.split("\\s+")) {
                            if (tok.replaceAll("[^A-Za-zÀ-ÿ]", "").length() >= 3) {
                                latinWordCount++;
                                if ("top".equals(zone)) topTitleWords++;
                            }
                        }
                    }
                }

                // Passe 2 : Zoom ×2 contrasté sur le pied de carte (codes collector 028/131, OP05-119, XY124, SVP 085, copyrights éditeur)
                if (imgW >= 180 && imgH >= 240) {
                    Bitmap botRoi = null;
                    try {
                        int topY = Math.round(imgH * 0.74f);
                        float botScale = (imgW < 900) ? 2.2f : 1.7f;
                        Bitmap rawBot = buildContrastRoi(bmp, 0, topY, imgW, imgH - topY, botScale, 1.0f, false);
                        botRoi = enhanceAdaptiveBitmap(rawBot, computeMeanLuma(rawBot) < 95f);
                        if (rawBot != botRoi && !rawBot.isRecycled()) rawBot.recycle();
                        Text botText = Tasks.await(latinRec.process(InputImage.fromBitmap(botRoi, 0)), 2500, TimeUnit.MILLISECONDS);
                        for (Text.TextBlock blk : botText.getTextBlocks()) {
                            for (Text.Line ln : blk.getLines()) {
                                String txt = ln.getText() != null ? ln.getText().trim() : "";
                                if (txt.isEmpty()) continue;
                                String normKey = "bottom|" + txt.toLowerCase();
                                if (seenLines.add(normKey)) {
                                    collectedLines.add(txt);
                                    JSONObject item = new JSONObject();
                                    item.put("text", txt);
                                    item.put("zone", "bottom");
                                    item.put("yRel", 0.88);
                                    item.put("xRel", 0.1);
                                    item.put("hRel", 0.025);
                                    blocksArr.put(item);
                                }
                            }
                        }
                    } catch (Exception ignored) {
                    } finally {
                        if (botRoi != null && !botRoi.isRecycled()) botRoi.recycle();
                    }
                }

                // Passe 3 : Bandeau titre haut contrasté (cartes Holo / Full-Art / Gold / Promo 30 ans à reflets métalliques)
                if (imgW >= 180 && imgH >= 240 && topTitleWords < 2) {
                    Bitmap topRoi = null;
                    try {
                        int hTop = Math.round(imgH * 0.24f);
                        float topScale = (imgW < 900) ? 1.8f : 1.35f;
                        Bitmap rawTop = buildContrastRoi(bmp, 0, 0, imgW, hTop, topScale, 1.0f, false);
                        topRoi = enhanceAdaptiveBitmap(rawTop, computeMeanLuma(rawTop) < 80f);
                        if (rawTop != topRoi && !rawTop.isRecycled()) rawTop.recycle();
                        Text topText = Tasks.await(latinRec.process(InputImage.fromBitmap(topRoi, 0)), 2200, TimeUnit.MILLISECONDS);
                        for (Text.TextBlock blk : topText.getTextBlocks()) {
                            for (Text.Line ln : blk.getLines()) {
                                String txt = ln.getText() != null ? ln.getText().trim() : "";
                                if (txt.isEmpty()) continue;
                                String normKey = "top|" + txt.toLowerCase();
                                if (seenLines.add(normKey)) {
                                    collectedLines.add(0, txt);
                                    JSONObject item = new JSONObject();
                                    item.put("text", txt);
                                    item.put("zone", "top");
                                    item.put("yRel", 0.10);
                                    item.put("xRel", 0.08);
                                    item.put("hRel", 0.055);
                                    blocksArr.put(item);
                                    for (String tok : txt.split("\\s+")) {
                                        if (tok.replaceAll("[^A-Za-zÀ-ÿ]", "").length() >= 3) latinWordCount++;
                                    }
                                }
                            }
                        }
                    } catch (Exception ignored) {
                    } finally {
                        if (topRoi != null && !topRoi.isRecycled()) topRoi.recycle();
                    }
                }

                // Passe 4 : Fallback Japonais (cartes JP / KR / Kanji / Kana)
                if (latinWordCount < 2) {
                    try {
                        TextRecognizer jpRec = TextRecognition.getClient(new JapaneseTextRecognizerOptions.Builder().build());
                        Text jpText = Tasks.await(jpRec.process(image), 3500, TimeUnit.MILLISECONDS);
                        List<Text.TextBlock> jpBlocks = new ArrayList<>(jpText.getTextBlocks());
                        Collections.sort(jpBlocks, (a, b) -> {
                            int ay = (a.getBoundingBox() != null) ? a.getBoundingBox().top : 0;
                            int by = (b.getBoundingBox() != null) ? b.getBoundingBox().top : 0;
                            return Integer.compare(ay, by);
                        });
                        for (Text.TextBlock blk : jpBlocks) {
                            for (Text.Line ln : blk.getLines()) {
                                String txt = ln.getText() != null ? ln.getText().trim() : "";
                                if (txt.isEmpty()) continue;
                                Rect bb = ln.getBoundingBox() != null ? ln.getBoundingBox() : blk.getBoundingBox();
                                double yRel = (bb != null) ? Math.max(0.0, Math.min(1.0, ((bb.top + bb.bottom) * 0.5) / imgH)) : 0.5;
                                double hRel = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) (bb.bottom - bb.top) / imgH)) : 0.04;
                                String zone = classifyLineZone(yRel);
                                String normKey = zone + "|" + txt;
                                if (seenLines.add(normKey)) {
                                    collectedLines.add(txt);
                                    JSONObject item = new JSONObject();
                                    item.put("text", txt);
                                    item.put("zone", zone);
                                    item.put("yRel", Math.round(yRel * 1000.0) / 1000.0);
                                    item.put("xRel", 0.1);
                                    item.put("hRel", Math.round(hRel * 1000.0) / 1000.0);
                                    blocksArr.put(item);
                                }
                            }
                        }
                    } catch (Exception ignored) {}
                }
                if (!bmp.isRecycled()) bmp.recycle();
                JSONArray arr = new JSONArray();
                StringBuilder sb = new StringBuilder();
                for (String txt : collectedLines) {
                    arr.put(txt);
                    if (sb.length() > 0) sb.append('\n');
                    sb.append(txt);
                }
                out.put("ok", true);
                out.put("text", sb.toString());
                out.put("lines", arr);
                out.put("blocks", blocksArr);
            } catch (Exception e) {
                try {
                    out.put("ok", false);
                    out.put("text", "");
                    out.put("lines", new JSONArray());
                    out.put("blocks", new JSONArray());
                } catch (Exception ignored) {}
            }
            return out.toString();
        }

        private String sha256(byte[] bytes) throws Exception {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(bytes);
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        }
    }

    public static final class PlayBillingBridge implements PurchasesUpdatedListener {
        private static final String SKU_PRO_SUB = "tcg_forfait_1eur_mois";
        private static final Set<String> PRO_SKUS = new HashSet<>(Arrays.asList(
            SKU_PRO_SUB, "tcg_pro_1eur", "tcg_pro_lifetime_390"
        ));
        private static final Set<String> DONATION_SKUS = new HashSet<>(Arrays.asList(
            "tcg_support_1eur_unit", "tcg_support_2eur", "tcg_support_5eur",
            "tcg_support_10eur", "tcg_support_15eur", "tcg_support_20eur",
            "tcg_support_25eur", "tcg_support_30eur", "tcg_support_50eur", "tcg_support_100eur"
        ));
        private static final List<String> ALL_INAPP_SKUS = Arrays.asList(
            "tcg_pro_1eur", "tcg_pro_lifetime_390",
            "tcg_support_1eur_unit", "tcg_support_2eur", "tcg_support_5eur",
            "tcg_support_10eur", "tcg_support_15eur", "tcg_support_20eur",
            "tcg_support_25eur", "tcg_support_30eur", "tcg_support_50eur", "tcg_support_100eur"
        );

        private final Activity activity;
        private final WebView webView;
        private final BillingClient billingClient;
        private final Map<String, ProductDetails> productCatalog = Collections.synchronizedMap(new HashMap<>());
        private volatile boolean billingReady = false;
        private volatile boolean proOwned = false;
        private volatile String lastStatusMessage = "Initialisation Google Play Billing…";

        public PlayBillingBridge(Activity activity, WebView webView) {
            this.activity = activity;
            this.webView = webView;
            PendingPurchasesParams pendingParams = PendingPurchasesParams.newBuilder()
                .enableOneTimeProducts()
                .build();
            this.billingClient = BillingClient.newBuilder(activity)
                .setListener(this)
                .enablePendingPurchases(pendingParams)
                .build();
            connectAndQuery(null);
        }

        private void connectAndQuery(final Runnable onReadyAction) {
            if (billingClient.isReady()) {
                billingReady = true;
                if (onReadyAction != null) onReadyAction.run();
                return;
            }
            billingClient.startConnection(new BillingClientStateListener() {
                @Override
                public void onBillingSetupFinished(@NonNull BillingResult result) {
                    if (result.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                        billingReady = true;
                        lastStatusMessage = "Google Play Billing connecté.";
                        queryCatalogAsync(null);
                        queryOwnedAsync(false);
                        if (onReadyAction != null) onReadyAction.run();
                    } else {
                        billingReady = false;
                        lastStatusMessage = "Google Play non disponible sur cet appareil (" + result.getResponseCode() + ").";
                        emitSync();
                    }
                }

                @Override
                public void onBillingServiceDisconnected() {
                    billingReady = false;
                    lastStatusMessage = "Service Google Play déconnecté.";
                }
            });
        }

        private boolean isSupportedSkuSpec(final String skuSpec) {
            if (skuSpec == null || skuSpec.isEmpty()) return false;
            if (ALL_INAPP_SKUS.contains(skuSpec)) return true;
            return skuSpec.equals(SKU_PRO_SUB) || skuSpec.startsWith(SKU_PRO_SUB + ":");
        }

        private String extractProductId(final String skuSpec) {
            if (skuSpec == null) return "";
            int idx = skuSpec.indexOf(':');
            return idx > 0 ? skuSpec.substring(0, idx) : skuSpec;
        }

        private String extractBasePlanId(final String skuSpec) {
            if (skuSpec == null) return "";
            int idx = skuSpec.indexOf(':');
            return idx > 0 ? skuSpec.substring(idx + 1) : "";
        }

        private void queryCatalogAsync(final String pendingSkuSpec) {
            List<QueryProductDetailsParams.Product> inappList = new ArrayList<>();
            for (String sku : ALL_INAPP_SKUS) {
                inappList.add(QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(sku)
                    .setProductType(BillingClient.ProductType.INAPP)
                    .build());
            }
            QueryProductDetailsParams inappParams = QueryProductDetailsParams.newBuilder()
                .setProductList(inappList)
                .build();
            billingClient.queryProductDetailsAsync(inappParams, (billingResult, detailsList) -> {
                if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK && detailsList != null) {
                    for (ProductDetails pd : detailsList) {
                        productCatalog.put(pd.getProductId(), pd);
                    }
                }
                List<QueryProductDetailsParams.Product> subsList = Collections.singletonList(
                    QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(SKU_PRO_SUB)
                        .setProductType(BillingClient.ProductType.SUBS)
                        .build()
                );
                QueryProductDetailsParams subsParams = QueryProductDetailsParams.newBuilder()
                    .setProductList(subsList)
                    .build();
                billingClient.queryProductDetailsAsync(subsParams, (subRes, subDetails) -> {
                    if (subRes.getResponseCode() == BillingClient.BillingResponseCode.OK && subDetails != null) {
                        for (ProductDetails spd : subDetails) {
                            productCatalog.put(spd.getProductId(), spd);
                        }
                    }
                    if (pendingSkuSpec != null) {
                        launchFlowIfAvailable(pendingSkuSpec);
                    }
                });
            });
        }

        private void queryOwnedAsync(final boolean userRequested) {
            if (!billingReady) return;
            QueryPurchasesParams subsParams = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.SUBS)
                .build();
            billingClient.queryPurchasesAsync(subsParams, (subRes, subPurchases) -> {
                final boolean[] foundPro = new boolean[]{false};
                if (subRes.getResponseCode() == BillingClient.BillingResponseCode.OK && subPurchases != null) {
                    for (Purchase sp : subPurchases) {
                        handleSinglePurchase(sp, false);
                        if (sp.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                            for (String prodId : sp.getProducts()) {
                                if (PRO_SKUS.contains(prodId)) foundPro[0] = true;
                            }
                        }
                    }
                }
                QueryPurchasesParams inappParams = QueryPurchasesParams.newBuilder()
                    .setProductType(BillingClient.ProductType.INAPP)
                    .build();
                billingClient.queryPurchasesAsync(inappParams, (billingResult, purchases) -> {
                    if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK && purchases != null) {
                        for (Purchase p : purchases) {
                            handleSinglePurchase(p, false);
                            if (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                                for (String prodId : p.getProducts()) {
                                    if (PRO_SKUS.contains(prodId)) foundPro[0] = true;
                                }
                            }
                        }
                    }
                    proOwned = foundPro[0];
                    if (userRequested) {
                        lastStatusMessage = proOwned
                            ? "Forfait 1,00 €/mois restauré via Google Play ✓"
                            : "Aucun abonnement actif trouvé sur ce compte Google Play.";
                    }
                    emitSync();
                });
            });
        }

        private void launchFlowIfAvailable(final String skuSpec) {
            final String prodId = extractProductId(skuSpec);
            final String wantedPlan = extractBasePlanId(skuSpec);
            final ProductDetails pd = productCatalog.get(prodId);
            if (pd == null) {
                emitPurchaseEvent(skuSpec, false,
                    "Produit « " + skuSpec + " » non encore publié sur Google Play Console (activez vos produits / abonnements en test interne).");
                return;
            }
            activity.runOnUiThread(() -> {
                BillingFlowParams.ProductDetailsParams.Builder itemBuilder =
                    BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(pd);
                if (BillingClient.ProductType.SUBS.equals(pd.getProductType())) {
                    List<ProductDetails.SubscriptionOfferDetails> offers = pd.getSubscriptionOfferDetails();
                    String chosenToken = null;
                    if (offers != null && !offers.isEmpty()) {
                        for (ProductDetails.SubscriptionOfferDetails off : offers) {
                            if (wantedPlan.isEmpty() || wantedPlan.equals(off.getBasePlanId())) {
                                chosenToken = off.getOfferToken();
                                break;
                            }
                        }
                        if (chosenToken == null) {
                            chosenToken = offers.get(0).getOfferToken();
                        }
                    }
                    if (chosenToken == null) {
                        emitPurchaseEvent(skuSpec, false, "Aucun forfait mensuel actif trouvé pour " + skuSpec + ".");
                        return;
                    }
                    itemBuilder.setOfferToken(chosenToken);
                }
                List<BillingFlowParams.ProductDetailsParams> paramsList = Collections.singletonList(itemBuilder.build());
                BillingFlowParams flowParams = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(paramsList)
                    .build();
                BillingResult br = billingClient.launchBillingFlow(activity, flowParams);
                if (br.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                    emitPurchaseEvent(skuSpec, false, "Impossible d’ouvrir Google Play : " + br.getDebugMessage());
                }
            });
        }

        @Override
        public void onPurchasesUpdated(@NonNull BillingResult billingResult, List<Purchase> purchases) {
            int code = billingResult.getResponseCode();
            if (code == BillingClient.BillingResponseCode.OK && purchases != null) {
                for (Purchase p : purchases) {
                    handleSinglePurchase(p, true);
                }
            } else if (code == BillingClient.BillingResponseCode.USER_CANCELED) {
                emitPurchaseEvent("", false, "Achat annulé par l’utilisateur.");
            } else {
                emitPurchaseEvent("", false, "Google Play Billing (" + code + ") : " + billingResult.getDebugMessage());
            }
        }

        private void handleSinglePurchase(Purchase purchase, boolean notifyPurchase) {
            int state = purchase.getPurchaseState();
            List<String> products = purchase.getProducts();
            String primarySku = products.isEmpty() ? "" : products.get(0);
            if (state == Purchase.PurchaseState.PENDING) {
                if (notifyPurchase) {
                    emitPurchaseEvent(primarySku, false, "Paiement en attente de confirmation par Google Play.");
                }
                return;
            }
            if (state != Purchase.PurchaseState.PURCHASED) return;

            String token = purchase.getPurchaseToken();
            String tokenHint = token.length() > 10 ? token.substring(0, 10) : token;
            if (DONATION_SKUS.contains(primarySku)) {
                ConsumeParams consumeParams = ConsumeParams.newBuilder()
                    .setPurchaseToken(token)
                    .build();
                billingClient.consumeAsync(consumeParams, (res, outToken) -> {
                    if (res.getResponseCode() == BillingClient.BillingResponseCode.OK && notifyPurchase) {
                        emitPurchaseEvent(primarySku, true, "Soutien Play Billing confirmé (" + primarySku + ").", tokenHint);
                    }
                });
                return;
            }
            boolean isProPurchase = false;
            for (String prodId : products) {
                if (PRO_SKUS.contains(prodId)) { isProPurchase = true; break; }
            }
            if (isProPurchase) {
                proOwned = true;
                if (!purchase.isAcknowledged()) {
                    AcknowledgePurchaseParams ackParams = AcknowledgePurchaseParams.newBuilder()
                        .setPurchaseToken(token)
                        .build();
                    billingClient.acknowledgePurchase(ackParams, res -> {
                        emitSync();
                        if (notifyPurchase) {
                            emitPurchaseEvent(primarySku, res.getResponseCode() == BillingClient.BillingResponseCode.OK,
                                "Forfait Archiviste Pro débloqué ✓", tokenHint);
                        }
                    });
                } else {
                    emitSync();
                    if (notifyPurchase) {
                        emitPurchaseEvent(primarySku, true, "Forfait Archiviste Pro actif ✓", tokenHint);
                    }
                }
            }
        }

        @JavascriptInterface
        public String getStatus() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("billing_ready", billingReady);
                obj.put("pro_owned", proOwned);
                obj.put("message", lastStatusMessage);
                obj.put("skus", new JSONArray(productCatalog.keySet()));
            } catch (Exception ignored) {}
            return obj.toString();
        }

        @JavascriptInterface
        public String purchase(String sku) {
            JSONObject res = new JSONObject();
            try {
                if (!isSupportedSkuSpec(sku)) {
                    res.put("ok", false);
                    res.put("message", "Produit Play Store inconnu (" + sku + ").");
                    return res.toString();
                }
                if (!billingReady) {
                    connectAndQuery(() -> queryCatalogAsync(sku));
                    res.put("ok", false);
                    res.put("message", "Google Play Billing indisponible hors Play Store sur cet appareil (build locale/émulateur). En production, la fenêtre officielle Google Play s’ouvrira ici.");
                    return res.toString();
                }
                String prodId = extractProductId(sku);
                if (productCatalog.containsKey(prodId)) {
                    launchFlowIfAvailable(sku);
                } else {
                    queryCatalogAsync(sku);
                }
                res.put("ok", true);
                res.put("message", "Initialisation du paiement Google Play pour " + sku + "…");
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("message", e.getMessage());
                } catch (Exception ignored) {}
            }
            return res.toString();
        }

        @JavascriptInterface
        public String restorePurchases() {
            JSONObject res = new JSONObject();
            try {
                if (!billingReady) {
                    connectAndQuery(() -> queryOwnedAsync(true));
                    res.put("ok", false);
                    res.put("pro_owned", proOwned);
                    res.put("message", "Connexion au service Google Play Store requise pour restaurer un achat.");
                    return res.toString();
                }
                queryOwnedAsync(true);
                res.put("ok", true);
                res.put("pro_owned", proOwned);
                res.put("message", proOwned ? "Pass Archiviste Pro restauré ✓" : "Vérification de vos achats Google Play en cours…");
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("pro_owned", proOwned);
                    res.put("message", e.getMessage());
                } catch (Exception ignored) {}
            }
            return res.toString();
        }

        private void emitSync() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("billing_ready", billingReady);
                obj.put("pro_owned", proOwned);
                obj.put("message", lastStatusMessage);
            } catch (Exception ignored) {}
            emitJs("__onPlayBillingSync", obj);
        }

        private void emitPurchaseEvent(String sku, boolean ok, String msg) {
            emitPurchaseEvent(sku, ok, msg, "");
        }

        private void emitPurchaseEvent(String sku, boolean ok, String msg, String tokenHint) {
            JSONObject obj = new JSONObject();
            try {
                obj.put("sku", sku);
                obj.put("ok", ok);
                obj.put("message", msg);
                if (tokenHint != null && !tokenHint.isEmpty()) obj.put("token_hint", tokenHint);
            } catch (Exception ignored) {}
            emitJs("__onPlayBillingPurchase", obj);
        }

        private void emitJs(final String fn, final JSONObject obj) {
            activity.runOnUiThread(() -> {
                if (webView != null) {
                    webView.evaluateJavascript("window." + fn + " && window." + fn + "(" + JSONObject.quote(obj.toString()) + ");", null);
                }
            });
        }

        public void destroy() {
            try {
                if (billingClient != null) billingClient.endConnection();
            } catch (Exception ignored) {}
        }
    }
}
