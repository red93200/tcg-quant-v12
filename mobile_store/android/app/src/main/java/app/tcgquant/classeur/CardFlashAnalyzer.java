package app.tcgquant.classeur;

import android.graphics.Bitmap;
import java.util.Arrays;
import org.json.JSONObject;

/**
 * Module autonome V5 (Option A) pour TCG Quant :
 * 1) Suivi rapide de quadrilatère 4 coins sur plan Y YUV (ImageAnalysis temps réel ~3-5 ms)
 *    avec conversion de rotation capteur (0/90/180/270°).
 * 2) Analyse physique différentielle Flash / Sans-Flash sur deux Bitmaps cadrés :
 *    - produit un albédo sans reflets spéculaires (`glareFreeBitmap`) ;
 *    - classe la finition réelle (standard / holo / reverse / full_art) ;
 *    - mesure l'anisotropie de micro-texture et les discontinuités linéaires (plis/rayures).
 *
 * Aucune lambda capturant une variable mutable : 100 % compatible javac / Java 11-17.
 */
public final class CardFlashAnalyzer {

    public static final class FlashAnalysisResult {
        public final Bitmap glareFreeBitmap;
        public final String detectedFinish;
        public final float artworkSpecular;
        public final float bodySpecular;
        public final float textureAnisotropy;
        public final float creaseAnomalyPct;
        public final float glareReducedPct;

        public FlashAnalysisResult(Bitmap glareFreeBitmap, String detectedFinish,
                                   float artworkSpecular, float bodySpecular,
                                   float textureAnisotropy, float creaseAnomalyPct, float glareReducedPct) {
            this.glareFreeBitmap = glareFreeBitmap;
            this.detectedFinish = detectedFinish;
            this.artworkSpecular = artworkSpecular;
            this.bodySpecular = bodySpecular;
            this.textureAnisotropy = textureAnisotropy;
            this.creaseAnomalyPct = creaseAnomalyPct;
            this.glareReducedPct = glareReducedPct;
        }

        public JSONObject toJson() {
            final JSONObject o = new JSONObject();
            try {
                o.put("detectedFinish", detectedFinish);
                o.put("artworkSpecular", Math.round(artworkSpecular * 10f) / 10f);
                o.put("bodySpecular", Math.round(bodySpecular * 10f) / 10f);
                o.put("textureAnisotropy", Math.round(textureAnisotropy * 100f) / 100f);
                o.put("creaseAnomalyPct", Math.round(creaseAnomalyPct * 10f) / 10f);
                o.put("glareReducedPct", Math.round(glareReducedPct * 10f) / 10f);
            } catch (Exception ignored) {}
            return o;
        }
    }

    private CardFlashAnalyzer() {}

    /**
     * Détecte un quadrilatère normalisé [0..1] (8 floats : tlX,tlY, trX,trY, brX,brY, blX,blY)
     * sur une grille luminance échantillonnée YUV (temps réel ImageAnalysis).
     */
    public static float[] detectLiveQuadNormalized(byte[] lumaGrid, int gw, int gh, float targetRatio) {
        if (lumaGrid == null || gw < 28 || gh < 32 || lumaGrid.length < gw * gh) return null;

        final int[] border = new int[12];
        final int[][] pts = {
            {1, 1}, {gw - 2, 1}, {1, gh - 2}, {gw - 2, gh - 2},
            {gw / 2, 1}, {gw / 2, gh - 2}, {1, gh / 2}, {gw - 2, gh / 2},
            {3, 1}, {gw - 4, 1}, {3, gh - 2}, {gw - 4, gh - 2}
        };
        for (int i = 0; i < pts.length; i++) {
            border[i] = lumaGrid[pts[i][1] * gw + pts[i][0]] & 0xFF;
        }
        Arrays.sort(border);
        final int bgL = border[border.length / 2];

        final int n = gw * gh;
        final byte[] mask = new byte[n];
        for (int i = 0; i < n; i++) {
            if (Math.abs((lumaGrid[i] & 0xFF) - bgL) > 30) mask[i] = 1;
        }

        final byte[] seen = new byte[n];
        final int[] q = new int[n];
        final int[] compIds = new int[n];
        int bestComp = -1, bestArea = 0, comp = 0;
        int bMinX = 0, bMaxX = 0, bMinY = 0, bMaxY = 0;

        for (int i = 0; i < n; i++) {
            if (mask[i] == 0 || seen[i] != 0) continue;
            comp++;
            int head = 0, tail = 0;
            q[tail++] = i;
            seen[i] = 1;
            compIds[i] = comp;
            int minX = gw, maxX = 0, minY = gh, maxY = 0;

            while (head < tail) {
                final int pos = q[head++];
                final int x = pos % gw;
                final int y = pos / gw;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;

                if (x > 0 && mask[pos - 1] != 0 && seen[pos - 1] == 0) {
                    seen[pos - 1] = 1; compIds[pos - 1] = comp; q[tail++] = pos - 1;
                }
                if (x < gw - 1 && mask[pos + 1] != 0 && seen[pos + 1] == 0) {
                    seen[pos + 1] = 1; compIds[pos + 1] = comp; q[tail++] = pos + 1;
                }
                if (y > 0 && mask[pos - gw] != 0 && seen[pos - gw] == 0) {
                    seen[pos - gw] = 1; compIds[pos - gw] = comp; q[tail++] = pos - gw;
                }
                if (y < gh - 1 && mask[pos + gw] != 0 && seen[pos + gw] == 0) {
                    seen[pos + gw] = 1; compIds[pos + gw] = comp; q[tail++] = pos + gw;
                }
            }

            final int bw = maxX - minX + 1;
            final int bh = maxY - minY + 1;
            final float ar = (float) bw / Math.max(1, bh);
            final boolean centered = minX < gw * 0.55f && maxX > gw * 0.45f
                && minY < gh * 0.55f && maxY > gh * 0.45f;
            if (centered && bw >= gw * 0.34f && bh >= gh * 0.36f
                && ar > targetRatio * 0.65f && ar < targetRatio * 1.45f && tail > bestArea) {
                bestArea = tail;
                bestComp = comp;
                bMinX = minX; bMaxX = maxX; bMinY = minY; bMaxY = maxY;
            }
        }
        if (bestComp <= 0) return null;

        final float fill = bestArea / Math.max(1f, (float) (bMaxX - bMinX + 1) * (bMaxY - bMinY + 1));
        if (fill < 0.52f) return null;

        int tlX = bMinX, tlY = bMinY, minS = Integer.MAX_VALUE;
        int brX = bMaxX, brY = bMaxY, maxS = Integer.MIN_VALUE;
        int trX = bMaxX, trY = bMinY, maxD = Integer.MIN_VALUE;
        int blX = bMinX, blY = bMaxY, minD = Integer.MAX_VALUE;
        for (int y = bMinY; y <= bMaxY; y++) {
            final int row = y * gw;
            for (int x = bMinX; x <= bMaxX; x++) {
                if (compIds[row + x] != bestComp) continue;
                final int s = x + y;
                final int d = x - y;
                if (s < minS) { minS = s; tlX = x; tlY = y; }
                if (s > maxS) { maxS = s; brX = x; brY = y; }
                if (d > maxD) { maxD = d; trX = x; trY = y; }
                if (d < minD) { minD = d; blX = x; blY = y; }
            }
        }

        final float invW = 1f / Math.max(1, gw - 1);
        final float invH = 1f / Math.max(1, gh - 1);
        return new float[]{
            tlX * invW, tlY * invH,
            trX * invW, trY * invH,
            brX * invW, brY * invH,
            blX * invW, blY * invH
        };
    }

    /**
     * Convertit un quadrilatère normalisé depuis le repère capteur YUV vers le repère écran portrait.
     */
    public static float[] rotateQuadNormalized(float[] rawQ, int rotationDegrees) {
        if (rawQ == null || rawQ.length != 8) return null;
        final int rot = ((rotationDegrees % 360) + 360) % 360;
        final float[] out = new float[8];
        for (int i = 0; i < 4; i++) {
            final float ux = rawQ[i * 2];
            final float uy = rawQ[i * 2 + 1];
            final float rx;
            final float ry;
            if (rot == 90) {
                rx = 1f - uy;
                ry = ux;
            } else if (rot == 180) {
                rx = 1f - ux;
                ry = 1f - uy;
            } else if (rot == 270) {
                rx = uy;
                ry = 1f - ux;
            } else {
                rx = ux;
                ry = uy;
            }
            out[i * 2] = rx;
            out[i * 2 + 1] = ry;
        }
        return out;
    }

    /**
     * Analyse différentielle Flash / Sans-Flash sur deux Bitmaps redressés de même géométrie.
     */
    public static FlashAnalysisResult analyzeFlashPair(Bitmap ambientBmp, Bitmap flashBmp) {
        if (ambientBmp == null || flashBmp == null || ambientBmp.isRecycled() || flashBmp.isRecycled()) return null;
        final int w = ambientBmp.getWidth();
        final int h = ambientBmp.getHeight();
        if (w < 64 || h < 64) return null;

        final Bitmap flashAligned = (flashBmp.getWidth() == w && flashBmp.getHeight() == h)
            ? flashBmp
            : Bitmap.createScaledBitmap(flashBmp, w, h, true);

        final int total = w * h;
        final int[] ambPx = new int[total];
        final int[] flPx = new int[total];
        ambientBmp.getPixels(ambPx, 0, w, 0, 0, w, h);
        flashAligned.getPixels(flPx, 0, w, 0, 0, w, h);
        if (flashAligned != flashBmp && !flashAligned.isRecycled()) flashAligned.recycle();

        final int[] diffLuma = new int[total];
        final int[] outPx = new int[total];

        long artSpecSum = 0, artCnt = 0;
        long bodySpecSum = 0, bodyCnt = 0;
        int rawGlareCnt = 0, fusedGlareCnt = 0;

        final int artY0 = Math.round(h * 0.12f), artY1 = Math.round(h * 0.52f);
        final int bodyY0 = Math.round(h * 0.56f), bodyY1 = Math.round(h * 0.90f);
        final int x0 = Math.round(w * 0.08f), x1 = Math.round(w * 0.92f);

        for (int y = 0; y < h; y++) {
            final int row = y * w;
            final boolean inArtY = (y >= artY0 && y <= artY1);
            final boolean inBodyY = (y >= bodyY0 && y <= bodyY1);
            for (int x = 0; x < w; x++) {
                final int k = row + x;
                final int pA = ambPx[k], pF = flPx[k];
                final int rA = (pA >> 16) & 0xFF, gA = (pA >> 8) & 0xFF, bA = pA & 0xFF;
                final int rF = (pF >> 16) & 0xFF, gF = (pF >> 8) & 0xFF, bF = pF & 0xFF;
                final int lA = (rA * 77 + gA * 150 + bA * 29) >> 8;
                final int lF = (rF * 77 + gF * 150 + bF * 29) >> 8;

                final int satA = Math.max(rA, Math.max(gA, bA)) - Math.min(rA, Math.min(gA, bA));
                final int satF = Math.max(rF, Math.max(gF, bF)) - Math.min(rF, Math.min(gF, bF));
                final boolean glareA = (lA > 236 && satA < 34);
                final boolean glareF = (lF > 236 && satF < 34);
                if (glareA || glareF) rawGlareCnt++;

                final int diff = Math.max(0, lF - lA);
                diffLuma[k] = diff;

                if (x >= x0 && x <= x1) {
                    if (inArtY) { artSpecSum += diff; artCnt++; }
                    else if (inBodyY) { bodySpecSum += diff; bodyCnt++; }
                }

                final int chosen;
                if (glareA && !glareF) {
                    chosen = pF;
                } else if (glareF && !glareA) {
                    chosen = pA;
                } else if (lA <= lF) {
                    chosen = pA;
                } else {
                    final int rM = (rA * 3 + rF) >> 2;
                    final int gM = (gA * 3 + gF) >> 2;
                    final int bM = (bA * 3 + bF) >> 2;
                    chosen = 0xFF000000 | (rM << 16) | (gM << 8) | bM;
                }

                final int rC = (chosen >> 16) & 0xFF, gC = (chosen >> 8) & 0xFF, bC = chosen & 0xFF;
                final int lC = (rC * 77 + gC * 150 + bC * 29) >> 8;
                final int satC = Math.max(rC, Math.max(gC, bC)) - Math.min(rC, Math.min(gC, bC));
                if (lC > 236 && satC < 34) fusedGlareCnt++;
                outPx[k] = chosen;
            }
        }

        long gxSum = 0, gySum = 0, spikeCnt = 0, sampleCnt = 0;
        final int step = Math.max(1, w / 260);
        for (int y = artY0; y < bodyY1 - step; y += step) {
            final int row = y * w;
            for (int x = x0; x < x1 - step; x += step) {
                final int k = row + x;
                final int c = diffLuma[k];
                final int dx = Math.abs(diffLuma[k + step] - c);
                final int dy = Math.abs(diffLuma[k + step * w] - c);
                gxSum += dx;
                gySum += dy;
                if (dx > 34 || dy > 34) spikeCnt++;
                sampleCnt++;
            }
        }

        final float artSpec = artCnt > 0 ? (float) artSpecSum / artCnt : 0f;
        final float bodySpec = bodyCnt > 0 ? (float) bodySpecSum / bodyCnt : 0f;
        final float hfMean = sampleCnt > 0 ? (float) (gxSum + gySum) / (2f * sampleCnt) : 0f;
        final float aniso = (gxSum + gySum) > 50
            ? (float) Math.max(gxSum, gySum) / Math.max(1f, (float) Math.min(gxSum, gySum))
            : 1.0f;
        final float creasePct = sampleCnt > 0 ? (spikeCnt * 100f) / sampleCnt : 0f;
        final float rawGlarePct = (rawGlareCnt * 100f) / Math.max(1, total);
        final float fusedGlarePct = (fusedGlareCnt * 100f) / Math.max(1, total);

        final String finish;
        if (artSpec >= 20f && bodySpec >= 18f && (hfMean >= 7.5f || aniso >= 1.18f)) {
            finish = "full_art";
        } else if (bodySpec >= 16f && bodySpec > artSpec * 1.22f) {
            finish = "reverse";
        } else if (artSpec >= 16f && artSpec > bodySpec * 1.28f) {
            finish = "holo";
        } else if (artSpec >= 24f && bodySpec >= 22f) {
            finish = "full_art";
        } else {
            finish = "standard";
        }

        final Bitmap glareFreeBmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        glareFreeBmp.setPixels(outPx, 0, w, 0, 0, w, h);
        return new FlashAnalysisResult(
            glareFreeBmp,
            finish,
            artSpec,
            bodySpec,
            aniso,
            creasePct,
            Math.max(0f, rawGlarePct - fusedGlarePct)
        );
    }
}
