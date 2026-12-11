package app.tcgquant.classeur;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Moteur natif Android haute performance pour TCG Quant :
 * 1) Détection de vrai quadrilatère 4 coins (ajustement de 4 droites par moindres carrés
 *    tronqués sur le contour de la carte, puis intersection des 4 côtés — gère rotation et trapèze).
 * 2) Redressement homographique matériel via Skia (`Matrix.setPolyToPoly`) directement en RAM.
 * 3) Prétraitement adaptatif asymétrique (p99.6 + Unsharp doux 25 % sur footers noirs Magic/Lorcana,
 *    p0.4-p96 + Unsharp 40 % sur cartes claires/glacées comme Givrali).
 * 4) Pipeline OCR multi-passes ML Kit directement sur Bitmap natif non compressé (zéro aller-retour Base64).
 */
public final class CardOcrEngine {

    public static final class QuadResult {
        public final float[] quadPx; // 8 floats: tlX, tlY, trX, trY, brX, brY, blX, blY
        public final float confidence;
        public final boolean isTrueQuad;

        public QuadResult(float[] quadPx, float confidence, boolean isTrueQuad) {
            this.quadPx = quadPx;
            this.confidence = confidence;
            this.isTrueQuad = isTrueQuad;
        }
    }

    public static final class DewarpResult {
        public final Bitmap bitmap;
        public final boolean dewarped;
        public final float confidence;

        public DewarpResult(Bitmap bitmap, boolean dewarped, float confidence) {
            this.bitmap = bitmap;
            this.dewarped = dewarped;
            this.confidence = confidence;
        }
    }

    private static volatile TextRecognizer cachedLatinRec = null;
    private static volatile TextRecognizer cachedJpRec = null;

    private CardOcrEngine() {}

    public static TextRecognizer getLatinRecognizer() {
        TextRecognizer rec = cachedLatinRec;
        if (rec == null) {
            synchronized (CardOcrEngine.class) {
                rec = cachedLatinRec;
                if (rec == null) {
                    rec = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                    cachedLatinRec = rec;
                }
            }
        }
        return rec;
    }

    public static TextRecognizer getJapaneseRecognizer() {
        TextRecognizer rec = cachedJpRec;
        if (rec == null) {
            synchronized (CardOcrEngine.class) {
                rec = cachedJpRec;
                if (rec == null) {
                    rec = TextRecognition.getClient(new JapaneseTextRecognizerOptions.Builder().build());
                    cachedJpRec = rec;
                }
            }
        }
        return rec;
    }

    public static float computeMeanLuma(Bitmap src) {
        if (src == null) return 128f;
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
     * Prétraitement adaptatif par percentiles asymétriques + Unsharp Mask 3x3 calibré.
     * - Texte clair sur fond sombre (invertPolarity = true, ex: footer noir Magic M 0246) :
     *   pLow=5%, pHigh=99.6%, gain Unsharp=25% -> préserve les espaces fins sans fusionner les lettres.
     * - Texte sombre sur fond clair (invertPolarity = false) :
     *   pLow=0.4%, pHigh=96%, gain Unsharp=40% -> fait ressortir les polices métalliques/foil sans brûler.
     */
    public static Bitmap enhanceAdaptiveBitmap(Bitmap src, boolean invertPolarity) {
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

    /**
     * Détecte le vrai quadrilatère 4 coins d'une carte (inclinée ou en perspective trapézoïdale).
     * Exécution typique : ~12-20 ms sur un smartphone Android.
     */
    public static QuadResult detectCardQuad(Bitmap src, float targetRatio) {
        if (src == null || src.getWidth() < 120 || src.getHeight() < 160) return null;
        int sw = src.getWidth(), sh = src.getHeight();
        float scale = Math.min(1f, Math.min(240f / sw, 320f / sh));
        int w = Math.max(64, Math.round(sw * scale));
        int h = Math.max(88, Math.round(sh * scale));

        Bitmap small = Bitmap.createScaledBitmap(src, w, h, true);
        int[] px = new int[w * h];
        small.getPixels(px, 0, w, 0, 0, w, h);
        if (small != src && !small.isRecycled()) small.recycle();

        // Estimation robuste de la couleur de fond aux 4 coins externes
        int[] bgR = new int[16], bgG = new int[16], bgB = new int[16];
        int bgN = 0;
        int[][] corners = {{2, 2}, {w - 3, 2}, {2, h - 3}, {w - 3, h - 3},
                           {6, 2}, {w - 7, 2}, {6, h - 3}, {w - 7, h - 3},
                           {2, 6}, {w - 3, 6}, {2, h - 7}, {w - 3, h - 7}};
        for (int[] pt : corners) {
            int p = px[pt[1] * w + pt[0]];
            bgR[bgN] = (p >> 16) & 0xFF;
            bgG[bgN] = (p >> 8) & 0xFF;
            bgB[bgN] = p & 0xFF;
            bgN++;
        }
        Arrays.sort(bgR, 0, bgN);
        Arrays.sort(bgG, 0, bgN);
        Arrays.sort(bgB, 0, bgN);
        int medR = bgR[bgN / 2], medG = bgG[bgN / 2], medB = bgB[bgN / 2];

        byte[] mask = new byte[w * h];
        for (int i = 0; i < px.length; i++) {
            int p = px[i];
            int r = (p >> 16) & 0xFF, g = (p >> 8) & 0xFF, b = p & 0xFF;
            int delta = Math.max(Math.abs(r - medR), Math.max(Math.abs(g - medG), Math.abs(b - medB)));
            if (delta > 38) mask[i] = 1;
        }

        // Recherche de la composante connexe centrée la plus plausible
        byte[] seen = new byte[w * h];
        int[] queue = new int[w * h];
        int bestCompId = -1;
        int bestScore = -1;
        int[] compIds = new int[w * h];
        int bestMinX = 0, bestMaxX = 0, bestMinY = 0, bestMaxY = 0, bestArea = 0;
        int compId = 0;

        for (int i = 0; i < mask.length; i++) {
            if (mask[i] == 0 || seen[i] != 0) continue;
            compId++;
            int head = 0, tail = 0;
            queue[tail++] = i;
            seen[i] = 1;
            compIds[i] = compId;
            int minX = w, maxX = 0, minY = h, maxY = 0;

            while (head < tail) {
                int pos = queue[head++];
                int x = pos % w, y = pos / w;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;

                if (x > 0 && mask[pos - 1] != 0 && seen[pos - 1] == 0) {
                    seen[pos - 1] = 1; compIds[pos - 1] = compId; queue[tail++] = pos - 1;
                }
                if (x < w - 1 && mask[pos + 1] != 0 && seen[pos + 1] == 0) {
                    seen[pos + 1] = 1; compIds[pos + 1] = compId; queue[tail++] = pos + 1;
                }
                if (y > 0 && mask[pos - w] != 0 && seen[pos - w] == 0) {
                    seen[pos - w] = 1; compIds[pos - w] = compId; queue[tail++] = pos - w;
                }
                if (y < h - 1 && mask[pos + w] != 0 && seen[pos + w] == 0) {
                    seen[pos + w] = 1; compIds[pos + w] = compId; queue[tail++] = pos + w;
                }
            }

            int bw = maxX - minX + 1, bh = maxY - minY + 1;
            float ar = (float) bw / Math.max(1, bh);
            boolean centered = (minX < w * 0.52f && maxX > w * 0.48f && minY < h * 0.52f && maxY > h * 0.48f);
            boolean plausible = centered && bw > w * 0.30f && bh > h * 0.32f && ar > 0.45f && ar < 0.96f;
            if (plausible && tail > bestScore) {
                bestScore = tail;
                bestCompId = compId;
                bestMinX = minX; bestMaxX = maxX; bestMinY = minY; bestMaxY = maxY;
                bestArea = tail;
            }
        }

        if (bestCompId <= 0) return detectGradientQuadFallback(px, w, h, sw, sh, scale, targetRatio);

        float bboxW = bestMaxX - bestMinX + 1;
        float bboxH = bestMaxY - bestMinY + 1;
        float fillRatio = bestArea / Math.max(1f, bboxW * bboxH);
        if (fillRatio < 0.55f) return detectGradientQuadFallback(px, w, h, sw, sh, scale, targetRatio);

        // Collecte des pixels de frontière de la composante gagnante + 4 coins extrêmes par projections diagonales
        List<int[]> borderPts = new ArrayList<>(512);
        int tlX = bestMinX, tlY = bestMinY, minSum = Integer.MAX_VALUE;
        int brX = bestMaxX, brY = bestMaxY, maxSum = Integer.MIN_VALUE;
        int trX = bestMaxX, trY = bestMinY, maxDiff = Integer.MIN_VALUE;
        int blX = bestMinX, blY = bestMaxY, minDiff = Integer.MAX_VALUE;

        for (int y = bestMinY; y <= bestMaxY; y++) {
            int row = y * w;
            for (int x = bestMinX; x <= bestMaxX; x++) {
                int pos = row + x;
                if (compIds[pos] != bestCompId) continue;
                boolean isBorder = (x == 0 || y == 0 || x == w - 1 || y == h - 1
                    || compIds[pos - 1] != bestCompId || compIds[pos + 1] != bestCompId
                    || compIds[pos - w] != bestCompId || compIds[pos + w] != bestCompId);
                if (!isBorder) continue;
                borderPts.add(new int[]{x, y});
                int s = x + y;
                int d = x - y;
                if (s < minSum) { minSum = s; tlX = x; tlY = y; }
                if (s > maxSum) { maxSum = s; brX = x; brY = y; }
                if (d > maxDiff) { maxDiff = d; trX = x; trY = y; }
                if (d < minDiff) { minDiff = d; blX = x; blY = y; }
            }
        }

        // Ajustement des 4 droites de bordure (excluant les 14% aux arrondis de coins) + intersections
        float[] topPts = new float[]{tlX, tlY, trX, trY};
        float[] rightPts = new float[]{trX, trY, brX, brY};
        float[] botPts = new float[]{brX, brY, blX, blY};
        float[] leftPts = new float[]{blX, blY, tlX, tlY};

        double[] lTop = fitEdgeLine(borderPts, topPts[0], topPts[1], topPts[2], topPts[3], Math.max(4.0, bboxH * 0.06));
        double[] lRight = fitEdgeLine(borderPts, rightPts[0], rightPts[1], rightPts[2], rightPts[3], Math.max(4.0, bboxW * 0.06));
        double[] lBot = fitEdgeLine(borderPts, botPts[0], botPts[1], botPts[2], botPts[3], Math.max(4.0, bboxH * 0.06));
        double[] lLeft = fitEdgeLine(borderPts, leftPts[0], leftPts[1], leftPts[2], leftPts[3], Math.max(4.0, bboxW * 0.06));

        float[] qSmall = null;
        boolean trueQuad = false;
        if (lTop != null && lRight != null && lBot != null && lLeft != null) {
            double[] pTL = intersectLines(lTop, lLeft);
            double[] pTR = intersectLines(lTop, lRight);
            double[] pBR = intersectLines(lBot, lRight);
            double[] pBL = intersectLines(lBot, lLeft);
            if (pTL != null && pTR != null && pBR != null && pBL != null) {
                float[] cand = new float[]{
                    (float) pTL[0], (float) pTL[1],
                    (float) pTR[0], (float) pTR[1],
                    (float) pBR[0], (float) pBR[1],
                    (float) pBL[0], (float) pBL[1]
                };
                if (isValidConvexQuad(cand, w, h, targetRatio)) {
                    qSmall = cand;
                    trueQuad = true;
                }
            }
        }

        if (qSmall == null) {
            qSmall = new float[]{
                bestMinX, bestMinY,
                bestMaxX, bestMinY,
                bestMaxX, bestMaxY,
                bestMinX, bestMaxY
            };
        }

        // Remise à l'échelle source
        float[] qFull = new float[8];
        for (int i = 0; i < 8; i += 2) {
            qFull[i] = Math.max(0f, Math.min(sw - 1f, qSmall[i] / scale));
            qFull[i + 1] = Math.max(0f, Math.min(sh - 1f, qSmall[i + 1] / scale));
        }

        float topLen = (float) Math.hypot(qFull[2] - qFull[0], qFull[3] - qFull[1]);
        float sideLen = (float) Math.hypot(qFull[6] - qFull[0], qFull[7] - qFull[1]);
        float measuredAr = topLen / Math.max(1f, sideLen);
        float arDiff = Math.abs(measuredAr - targetRatio);
        float relArea = (float) bestArea / (w * h);
        float conf = Math.max(0f, Math.min(0.98f, 0.78f - arDiff * 0.9f + relArea * 0.22f + (trueQuad ? 0.06f : 0f)));
        return new QuadResult(qFull, conf, trueQuad);
    }

    /**
     * Ajuste une droite ax + by + c = 0 (a^2 + b^2 = 1) sur les points de bordure proches du segment (x1,y1)-(x2,y2),
     * en excluant les 14 % proches des extrémités (coins arrondis) et les points aberrants (trimmed least squares).
     */

    /**
     * Repli par énergie de gradient (bords horizontaux/verticaux) pour les cartes à bordure noire
     * (Magic, Lorcana, One Piece) posées sur un tapis de jeu sombre ou une table texturée.
     */
    private static QuadResult detectGradientQuadFallback(int[] px, int w, int h, int sw, int sh, float scale, float targetRatio) {
        if (w < 48 || h < 64) return null;
        float[] colE = new float[w];
        float[] rowE = new float[h];
        int yStart = Math.round(h * 0.14f), yEnd = Math.round(h * 0.86f);
        int xStart = Math.round(w * 0.14f), xEnd = Math.round(w * 0.86f);

        for (int y = yStart; y < yEnd; y++) {
            int row = y * w;
            for (int x = 2; x < w - 2; x++) {
                int pL = px[row + x - 1], pR = px[row + x + 1];
                int yL = (((pL >> 16) & 0xFF) * 77 + ((pL >> 8) & 0xFF) * 150 + (pL & 0xFF) * 29) >> 8;
                int yR = (((pR >> 16) & 0xFF) * 77 + ((pR >> 8) & 0xFF) * 150 + (pR & 0xFF) * 29) >> 8;
                colE[x] += Math.abs(yR - yL);
            }
        }
        for (int x = xStart; x < xEnd; x++) {
            for (int y = 2; y < h - 2; y++) {
                int pU = px[(y - 1) * w + x], pD = px[(y + 1) * w + x];
                int yU = (((pU >> 16) & 0xFF) * 77 + ((pU >> 8) & 0xFF) * 150 + (pU & 0xFF) * 29) >> 8;
                int yD = (((pD >> 16) & 0xFF) * 77 + ((pD >> 8) & 0xFF) * 150 + (pD & 0xFF) * 29) >> 8;
                rowE[y] += Math.abs(yD - yU);
            }
        }

        int lx = pickOuterPeak(colE, 2, Math.round(w * 0.36f), false);
        int rx = pickOuterPeak(colE, Math.round(w * 0.64f), w - 3, true);
        int ty = pickOuterPeak(rowE, 2, Math.round(h * 0.34f), false);
        int by = pickOuterPeak(rowE, Math.round(h * 0.66f), h - 3, true);
        if (lx < 0 || rx < 0 || ty < 0 || by < 0) return null;

        float bw = rx - lx, bh = by - ty;
        float ar = bw / Math.max(1f, bh);
        if (bw < w * 0.36f || bh < h * 0.40f || ar < targetRatio * 0.72f || ar > targetRatio * 1.28f) return null;

        float x0 = Math.max(0f, Math.min(sw - 1f, lx / scale));
        float x1 = Math.max(0f, Math.min(sw - 1f, rx / scale));
        float y0 = Math.max(0f, Math.min(sh - 1f, ty / scale));
        float y1 = Math.max(0f, Math.min(sh - 1f, by / scale));
        float[] qFull = new float[]{x0, y0, x1, y0, x1, y1, x0, y1};
        float conf = Math.max(0.65f, Math.min(0.86f, 0.84f - Math.abs(ar - targetRatio) * 0.8f));
        return new QuadResult(qFull, conf, false);
    }

    private static int pickOuterPeak(float[] arr, int start, int end, boolean fromEnd) {
        if (start >= end) return -1;
        float maxV = 0f;
        for (int i = start; i <= end; i++) if (arr[i] > maxV) maxV = arr[i];
        if (maxV < 180f) return -1;
        float thr = maxV * 0.45f;
        if (!fromEnd) {
            for (int i = start; i <= end; i++) if (arr[i] >= thr) return i;
        } else {
            for (int i = end; i >= start; i--) if (arr[i] >= thr) return i;
        }
        return -1;
    }

    private static double[] fitEdgeLine(List<int[]> pts, double x1, double y1, double x2, double y2, double maxDist) {
        double dx = x2 - x1, dy = y2 - y1;
        double len = Math.hypot(dx, dy);
        if (len < 16.0) return null;
        double ux = dx / len, uy = dy / len;
        double nx = -uy, ny = ux;

        List<double[]> inliers = new ArrayList<>();
        for (int[] p : pts) {
            double rx = p[0] - x1, ry = p[1] - y1;
            double t = (rx * ux + ry * uy) / len;
            if (t < 0.14 || t > 0.86) continue;
            double perp = Math.abs(rx * nx + ry * ny);
            if (perp <= maxDist) {
                inliers.add(new double[]{p[0], p[1], perp});
            }
        }
        if (inliers.size() < 8) return null;

        // Garde les 75 % meilleurs inliers (rejette les doigts ou reflets débordant du bord)
        Collections.sort(inliers, (a, b) -> Double.compare(a[2], b[2]));
        int keep = Math.max(6, (int) (inliers.size() * 0.75));
        double mx = 0, my = 0;
        for (int i = 0; i < keep; i++) {
            mx += inliers.get(i)[0];
            my += inliers.get(i)[1];
        }
        mx /= keep;
        my /= keep;

        double sxx = 0, syy = 0, sxy = 0;
        for (int i = 0; i < keep; i++) {
            double vx = inliers.get(i)[0] - mx;
            double vy = inliers.get(i)[1] - my;
            sxx += vx * vx;
            syy += vy * vy;
            sxy += vx * vy;
        }
        // Vecteur propre principal (direction de la droite) par angle 2*theta
        double theta = 0.5 * Math.atan2(2.0 * sxy, sxx - syy);
        double dirX = Math.cos(theta), dirY = Math.sin(theta);
        double a = -dirY, b = dirX;
        double c = -(a * mx + b * my);
        return new double[]{a, b, c};
    }

    private static double[] intersectLines(double[] l1, double[] l2) {
        double det = l1[0] * l2[1] - l2[0] * l1[1];
        if (Math.abs(det) < 1e-6) return null;
        double x = (l1[1] * l2[2] - l2[1] * l1[2]) / det;
        double y = (l2[0] * l1[2] - l1[0] * l2[2]) / det;
        return new double[]{x, y};
    }

    private static boolean isValidConvexQuad(float[] q, int w, int h, float targetRatio) {
        float marginX = w * 0.12f, marginY = h * 0.12f;
        for (int i = 0; i < 8; i += 2) {
            if (!Float.isFinite(q[i]) || !Float.isFinite(q[i + 1])) return false;
            if (q[i] < -marginX || q[i] > w + marginX || q[i + 1] < -marginY || q[i + 1] > h + marginY) return false;
        }
        // Vérification convexité (produits vectoriels tous de même signe)
        double sign = 0;
        for (int i = 0; i < 4; i++) {
            int i1 = (i + 1) % 4, i2 = (i + 2) % 4;
            double vx1 = q[i1 * 2] - q[i * 2], vy1 = q[i1 * 2 + 1] - q[i * 2 + 1];
            double vx2 = q[i2 * 2] - q[i1 * 2], vy2 = q[i2 * 2 + 1] - q[i1 * 2 + 1];
            double cross = vx1 * vy2 - vy1 * vx2;
            if (Math.abs(cross) < 1e-2) return false;
            if (sign == 0) sign = cross;
            else if (sign * cross < 0) return false;
        }
        double top = Math.hypot(q[2] - q[0], q[3] - q[1]);
        double bot = Math.hypot(q[4] - q[6], q[5] - q[7]);
        double left = Math.hypot(q[6] - q[0], q[7] - q[1]);
        double right = Math.hypot(q[4] - q[2], q[5] - q[3]);
        if (top < w * 0.25 || bot < w * 0.25 || left < h * 0.28 || right < h * 0.28) return false;
        if (Math.max(top, bot) / Math.max(1.0, Math.min(top, bot)) > 1.38) return false;
        if (Math.max(left, right) / Math.max(1.0, Math.min(left, right)) > 1.38) return false;
        double ar = ((top + bot) * 0.5) / Math.max(1.0, (left + right) * 0.5);
        return ar > targetRatio * 0.68 && ar < targetRatio * 1.35;
    }

    /**
     * Redressement homographique matériel natif (Skia Matrix.setPolyToPoly) directement en RAM.
     */
    public static Bitmap warpQuadBitmap(Bitmap src, float[] quadPx, int dstW, int dstH) {
        Bitmap out = Bitmap.createBitmap(dstW, dstH, Bitmap.Config.ARGB_8888);
        Matrix m = new Matrix();
        float[] dstPts = new float[]{
            0f, 0f,
            dstW, 0f,
            dstW, dstH,
            0f, dstH
        };
        if (!m.setPolyToPoly(quadPx, 0, dstPts, 0, 4)) {
            out.recycle();
            return null;
        }
        Canvas cv = new Canvas(out);
        Paint p = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
        cv.drawBitmap(src, m, p);
        return out;
    }

    /**
     * Détecte le quadrilatère et redresse la carte en RAM si un contour fiable est trouvé
     * avec de la table autour (couverture < 89 %). Ajoute 2.5 % de marge pour protéger les footers OCR.
     */
    public static DewarpResult detectAndWarpIfNeeded(Bitmap src, float targetRatio, int targetW) {
        QuadResult qr = detectCardQuad(src, targetRatio);
        if (qr == null || qr.confidence < 0.74f) {
            return new DewarpResult(src, false, qr != null ? qr.confidence : 0f);
        }
        float minX = Math.min(Math.min(qr.quadPx[0], qr.quadPx[2]), Math.min(qr.quadPx[4], qr.quadPx[6]));
        float maxX = Math.max(Math.max(qr.quadPx[0], qr.quadPx[2]), Math.max(qr.quadPx[4], qr.quadPx[6]));
        float minY = Math.min(Math.min(qr.quadPx[1], qr.quadPx[3]), Math.min(qr.quadPx[5], qr.quadPx[7]));
        float maxY = Math.max(Math.max(qr.quadPx[1], qr.quadPx[3]), Math.max(qr.quadPx[5], qr.quadPx[7]));
        float areaFrac = ((maxX - minX) * (maxY - minY)) / Math.max(1f, (float) src.getWidth() * src.getHeight());

        // Si la carte est déjà plein cadre et droite, pas besoin de re-interpoler
        double topAngle = Math.abs(Math.toDegrees(Math.atan2(qr.quadPx[3] - qr.quadPx[1], qr.quadPx[2] - qr.quadPx[0])));
        if (areaFrac >= 0.89f && topAngle < 3.0) {
            return new DewarpResult(src, false, qr.confidence);
        }

        // Ajoute 2.5 % de marge autour du centre pour ne jamais rogner le numéro collector en bas
        float cx = (qr.quadPx[0] + qr.quadPx[2] + qr.quadPx[4] + qr.quadPx[6]) * 0.25f;
        float cy = (qr.quadPx[1] + qr.quadPx[3] + qr.quadPx[5] + qr.quadPx[7]) * 0.25f;
        float[] padded = new float[8];
        for (int i = 0; i < 8; i += 2) {
            padded[i] = Math.max(0f, Math.min(src.getWidth() - 1f, cx + (qr.quadPx[i] - cx) * 1.025f));
            padded[i + 1] = Math.max(0f, Math.min(src.getHeight() - 1f, cy + (qr.quadPx[i + 1] - cy) * 1.025f));
        }

        int dstW = Math.max(720, Math.min(1400, targetW));
        int dstH = Math.round(dstW / targetRatio);
        Bitmap warped = warpQuadBitmap(src, padded, dstW, dstH);
        if (warped == null) {
            return new DewarpResult(src, false, qr.confidence);
        }
        return new DewarpResult(warped, true, qr.confidence);
    }

    private static String classifyZone(double yRel) {
        if (yRel <= 0.24) return "top";
        if (yRel >= 0.75) return "bottom";
        if (yRel >= 0.46 && yRel <= 0.68) return "mid_banner";
        return "body";
    }

    private static void collectLines(Text txtRes, String forcedZone, double yOff, double ySpan, double xOff, double xSpan,
                                     int cropW, int cropH, List<String> linesOut, JSONArray blocksOut, Set<String> seen) throws Exception {
        List<Text.TextBlock> blocks = new ArrayList<>(txtRes.getTextBlocks());
        Collections.sort(blocks, (a, b) -> {
            int ay = (a.getBoundingBox() != null) ? a.getBoundingBox().top : 0;
            int by = (b.getBoundingBox() != null) ? b.getBoundingBox().top : 0;
            return Integer.compare(ay, by);
        });
        for (Text.TextBlock blk : blocks) {
            for (Text.Line ln : blk.getLines()) {
                String txt = ln.getText() != null ? ln.getText().trim() : "";
                if (txt.isEmpty()) continue;
                Rect bb = ln.getBoundingBox() != null ? ln.getBoundingBox() : blk.getBoundingBox();
                double localY = (bb != null) ? Math.max(0.0, Math.min(1.0, ((bb.top + bb.bottom) * 0.5) / cropH)) : 0.5;
                double localX = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) bb.left / cropW)) : 0.0;
                double localH = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) (bb.bottom - bb.top) / cropH)) : 0.04;
                double localW = (bb != null) ? Math.max(0.0, Math.min(1.0, (double) (bb.right - bb.left) / cropW)) : 0.0;
                double yRel = yOff + localY * ySpan;
                double xRel = xOff + localX * xSpan;
                double hRel = localH * ySpan;
                double wRel = localW * xSpan;
                String zone = (forcedZone != null && !forcedZone.isEmpty()) ? forcedZone : classifyZone(yRel);
                String key = zone + "|" + txt.toLowerCase(Locale.ROOT);
                if (!seen.add(key)) continue;
                linesOut.add(txt);
                JSONObject item = new JSONObject();
                item.put("text", txt);
                item.put("zone", zone);
                item.put("yRel", Math.round(yRel * 1000.0) / 1000.0);
                item.put("xRel", Math.round(xRel * 1000.0) / 1000.0);
                item.put("hRel", Math.round(hRel * 1000.0) / 1000.0);
                item.put("wRel", Math.round(wRel * 1000.0) / 1000.0);
                blocksOut.put(item);
            }
        }
    }

    private static Bitmap cropScaledRoi(Bitmap src, float rx0, float ry0, float rx1, float ry1, float mult) {
        int sw = src.getWidth(), sh = src.getHeight();
        int x0 = Math.max(0, Math.round(rx0 * sw));
        int y0 = Math.max(0, Math.round(ry0 * sh));
        int cw = Math.max(16, Math.min(sw - x0, Math.round((rx1 - rx0) * sw)));
        int ch = Math.max(16, Math.min(sh - y0, Math.round((ry1 - ry0) * sh)));
        float sc = Math.max(0.6f, Math.min(2.8f, 1500f / Math.max(cw, 120))) * mult;
        int dw = Math.max(32, Math.min(2400, Math.round(cw * sc)));
        int dh = Math.max(24, Math.min(1600, Math.round(ch * sc)));
        Bitmap dst = Bitmap.createBitmap(dw, dh, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(dst);
        Paint p = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG);
        cv.drawBitmap(src, new Rect(x0, y0, x0 + cw, y0 + ch), new Rect(0, 0, dw, dh), p);
        return dst;
    }

    private static void runRoiPass(TextRecognizer rec, Bitmap cardBmp, String zone, float x0, float y0, float x1, float y1,
                                   float mult, String mode, List<String> linesOut, JSONArray blocksOut, Set<String> seen) {
        Bitmap crop = null, proc = null;
        try {
            crop = cropScaledRoi(cardBmp, x0, y0, x1, y1, mult);
            int cw = crop.getWidth(), ch = crop.getHeight();
            if ("auto_footer".equals(mode)) {
                float meanY = computeMeanLuma(crop);
                boolean isDark = meanY < 102f;
                proc = enhanceAdaptiveBitmap(crop, isDark);
                Text t1 = Tasks.await(rec.process(InputImage.fromBitmap(proc, 0)), 2200, TimeUnit.MILLISECONDS);
                collectLines(t1, zone, y0, y1 - y0, x0, x1 - x0, cw, ch, linesOut, blocksOut, seen);
                if (isDark || meanY < 125f) {
                    Text t2 = Tasks.await(rec.process(InputImage.fromBitmap(crop, 0)), 1800, TimeUnit.MILLISECONDS);
                    collectLines(t2, zone, y0, y1 - y0, x0, x1 - x0, cw, ch, linesOut, blocksOut, seen);
                }
            } else if ("adaptive".equals(mode)) {
                proc = enhanceAdaptiveBitmap(crop, false);
                Text t1 = Tasks.await(rec.process(InputImage.fromBitmap(proc, 0)), 2200, TimeUnit.MILLISECONDS);
                collectLines(t1, zone, y0, y1 - y0, x0, x1 - x0, cw, ch, linesOut, blocksOut, seen);
            } else {
                Text t1 = Tasks.await(rec.process(InputImage.fromBitmap(crop, 0)), 2000, TimeUnit.MILLISECONDS);
                collectLines(t1, zone, y0, y1 - y0, x0, x1 - x0, cw, ch, linesOut, blocksOut, seen);
            }
        } catch (Exception ignored) {
        } finally {
            if (proc != null && proc != crop && !proc.isRecycled()) proc.recycle();
            if (crop != null && !crop.isRecycled()) crop.recycle();
        }
    }

    private static String inferUniverseFast(String fullText, String locked) {
        if (locked != null && !locked.isEmpty()) return locked;
        String low = fullText.toLowerCase(Locale.ROOT);
        if (low.contains("wizards of the coast") || low.contains("wizards") || low.contains("planeswalker")
            || low.contains("creature —") || low.contains("créature") || low.contains("creature -")
            || low.contains("artefact") || low.contains("artifact")
            || low.contains("enchantement") || low.contains("enchantment")
            || low.contains("éphémère") || low.contains("ephemere")
            || low.contains("instant") || low.contains("sorcery") || low.contains("rituel")) return "MTG";
        if (low.contains("konami") || low.contains("studio dice") || low.contains("kazuki")
            || low.contains("shueisha") || low.contains("atk/") || low.contains("def/")) return "Yu-Gi-Oh!";
        if (low.contains("don!!") || low.contains("eiichiro oda") || low.contains("counter +")
            || low.contains("contre +") || low.matches("(?s).*\\b(op|eb|st|prb)\\d{2}-\\d{3}\\b.*")) return "One Piece";
        if (low.contains("ravensburger") || low.contains("lorcana") || low.contains("illumineer")
            || low.contains("dreamborn") || low.contains("storyborn") || low.contains("floodborn")) return "Lorcana";
        if (low.contains("pokemon") || low.contains("pokémon") || low.contains("nintendo")
            || low.contains("game freak") || low.contains("faiblesse") || low.contains("weakness")
            || low.contains("retraite") || low.contains("retreat") || low.contains("dresseur")
            || low.contains("trainer") || low.matches("(?s).*\\b(pv|hp|kp|ps)\\s*\\d{2,3}\\b.*")) return "Pokemon";
        if (low.contains("digimon") || low.contains("digivolve")) return "Digimon";
        if (low.contains("lucasfilm") || low.contains("star wars")) return "Star Wars";
        if (low.contains("bird studio") || low.contains("dragon ball")) return "Dragon Ball";
        if (low.contains("legend story") || low.contains("flesh and blood")) return "Flesh and Blood";
        return "";
    }

    /**
     * Pipeline OCR multi-passes directement sur le Bitmap natif non compressé en RAM (zéro Base64).
     */
    public static JSONObject runDirectMultiPassOcr(Bitmap cardBmp, String lockedUniverse) {
        long t0 = System.currentTimeMillis();
        JSONObject out = new JSONObject();
        try {
            if (cardBmp == null || cardBmp.isRecycled()) {
                out.put("ok", false);
                return out;
            }
            TextRecognizer latinRec = getLatinRecognizer();
            List<String> lines = new ArrayList<>();
            JSONArray blocks = new JSONArray();
            Set<String> seen = new HashSet<>();

            // Passe 1 : Carte entière (non compressée, directement depuis la RAM CameraX)
            Text fullTxt = Tasks.await(latinRec.process(InputImage.fromBitmap(cardBmp, 0)), 3200, TimeUnit.MILLISECONDS);
            collectLines(fullTxt, null, 0.0, 1.0, 0.0, 1.0, cardBmp.getWidth(), cardBmp.getHeight(), lines, blocks, seen);

            StringBuilder pass1Joined = new StringBuilder();
            int latinWords = 0;
            for (String s : lines) {
                pass1Joined.append(s).append('\n');
                for (String tok : s.split("\\s+")) {
                    if (tok.replaceAll("[^A-Za-zÀ-ÿ]", "").length() >= 3) latinWords++;
                }
            }
            String u = inferUniverseFast(pass1Joined.toString(), lockedUniverse);

            // Passe 2 : ROIs adaptatives ciblées par univers (sans aucune perte JPEG)
            if ("MTG".equalsIgnoreCase(u)) {
                runRoiPass(latinRec, cardBmp, "top", 0.03f, 0.02f, 0.85f, 0.14f, 1.1f, "adaptive", lines, blocks, seen);
                runRoiPass(latinRec, cardBmp, "bottom", 0.01f, 0.87f, 0.72f, 1.00f, 1.55f, "auto_footer", lines, blocks, seen);
            } else if ("One Piece".equalsIgnoreCase(u)) {
                runRoiPass(latinRec, cardBmp, "lower_title", 0.05f, 0.70f, 0.95f, 0.89f, 1.15f, "adaptive", lines, blocks, seen);
                runRoiPass(latinRec, cardBmp, "bottom", 0.52f, 0.87f, 1.00f, 1.00f, 1.50f, "auto_footer", lines, blocks, seen);
            } else if ("Yu-Gi-Oh!".equalsIgnoreCase(u)) {
                runRoiPass(latinRec, cardBmp, "top", 0.05f, 0.02f, 0.88f, 0.14f, 1.15f, "adaptive", lines, blocks, seen);
                runRoiPass(latinRec, cardBmp, "set_code", 0.50f, 0.67f, 0.98f, 0.80f, 1.50f, "adaptive", lines, blocks, seen);
                runRoiPass(latinRec, cardBmp, "passcode", 0.01f, 0.90f, 0.46f, 1.00f, 1.60f, "auto_footer", lines, blocks, seen);
            } else if ("Lorcana".equalsIgnoreCase(u)) {
                runRoiPass(latinRec, cardBmp, "mid_banner", 0.04f, 0.48f, 0.86f, 0.67f, 1.20f, "auto_footer", lines, blocks, seen);
                runRoiPass(latinRec, cardBmp, "bottom", 0.01f, 0.89f, 0.68f, 1.00f, 1.50f, "auto_footer", lines, blocks, seen);
            } else {
                // Pokémon + défaut universel : titre haut + bas gauche (promos/numéros/footers) + bas droit
                runRoiPass(latinRec, cardBmp, "top", 0.04f, 0.00f, 0.85f, 0.17f, 1.10f, "adaptive", lines, blocks, seen);
                runRoiPass(latinRec, cardBmp, "bottom", 0.00f, 0.84f, 0.68f, 1.00f, 1.35f, "auto_footer", lines, blocks, seen);
                runRoiPass(latinRec, cardBmp, "bottom", 0.34f, 0.84f, 1.00f, 1.00f, 1.15f, "adaptive", lines, blocks, seen);
            }

            // Passe 3 : Fallback Japonais (cartes JP / KR) si très peu de mots latins
            if (latinWords < 2) {
                try {
                    TextRecognizer jpRec = getJapaneseRecognizer();
                    Text jpTxt = Tasks.await(jpRec.process(InputImage.fromBitmap(cardBmp, 0)), 3000, TimeUnit.MILLISECONDS);
                    collectLines(jpTxt, null, 0.0, 1.0, 0.0, 1.0, cardBmp.getWidth(), cardBmp.getHeight(), lines, blocks, seen);
                } catch (Exception ignored) {}
            }

            JSONArray linesArr = new JSONArray();
            StringBuilder sb = new StringBuilder();
            for (String s : lines) {
                linesArr.put(s);
                if (sb.length() > 0) sb.append('\n');
                sb.append(s);
            }
            out.put("ok", true);
            out.put("native_direct", true);
            out.put("detected_universe", u);
            out.put("text", sb.toString());
            out.put("lines", linesArr);
            out.put("blocks", blocks);
            out.put("elapsed_ms", Math.max(1L, System.currentTimeMillis() - t0));
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("error", e.getClass().getSimpleName());
            } catch (Exception ignored) {}
        }
        return out;
    }
}
