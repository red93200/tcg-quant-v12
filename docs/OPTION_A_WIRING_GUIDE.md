# Guide de câblage Option A — Modules autonomes V5 (zéro divergence Git)

> **Règle d'or :** Ne remplacer aucun fichier existant par une copie externe.
> Ces 4 modules sont des **fichiers neufs indépendants** à déposer dans le dépôt, puis à brancher chirurgicalement sur votre `HEAD` actuel (en préservant intégralement la doctrine du commit `a7fb5ef` : branche `visual_verified`, veto fraction Magic, couverture réciproque du nom, pas de `hasStrongNumberProof: true` forgé sur un match visuel).

---

## Emplacement des 4 fichiers neufs

1. `android/app/src/main/java/app/tcgquant/classeur/CardFlashAnalyzer.java`
2. `tcg_perf_cache.js` (à la racine, aux côtés de `tcg_scan.js` et `tcg_grading.js`)
3. `tcg_grading_ev.js` (à la racine, aux côtés de `tcg_grading.js`)
4. `mobile_store/offline_catalog/build_offline_catalog.py`

---

## 1. Câblage `mobile_store/build_mobile_www.py` (~15 lignes)

1. **Externaliser les scripts JS au lieu de les inliner dans `index.html`** : copier `tcg_perf_cache.js`, `tcg_grading_ev.js`, `tcg_pdf.js`, `tcg_sealed.js`, `tcg_scan.js`, `tcg_grading.js`, `tcg_watch.js` dans `mobile_store/www/` et les référencer via `<script src="./tcg_perf_cache.js" defer></script>` (etc.). Cela active le cache bytecode V8 du WebView et allège le démarrage froid.
2. Remplacer l'appel `frankfurter.dev` à chaque scan dans `auto_identify_card` par :
   ```js
   const usdEur = (window.TCGPerf && typeof window.TCGPerf.getUsdToEurRate === 'function')
     ? await window.TCGPerf.getUsdToEurRate(0.92)
     : 0.92;
   ```
3. Remplacer `getJson` dans `auto_identify_card` par `window.TCGPerf.fetchJsonCached(url, { ttlMs: 30 * 60 * 1000, timeoutMs: 4500 })` (avec fallback `fetch`).
4. **Paralléliser le fallback EN Pokémon** dans le connecteur 1 : au lieu d'un `await getJson(v2/en/cards/...)` séquentiel dans la boucle `for` (qui peut coûter plusieurs secondes en 4G), lancer un seul `Promise.all(...)` pour les cartes sans prix EUR.
5. Migrer `save_scan_thumb` / `get_scan_thumb` hors de `localStorage` (évite la saturation 5–10 Mo après ~50 cartes) :
   ```js
   if (m === 'save_scan_thumb' && window.TCGPerf) return await window.TCGPerf.saveScanThumbIdb(args[0], args[1]);
   if (m === 'get_scan_thumb' && window.TCGPerf) return await window.TCGPerf.getScanThumbIdb(args[0]);
   ```
6. Enrichir `localPool` avec `window.TCGPerf.lookupOfflineFast({ universe: detectedUniverse, codes: explicitCodes, numHead: searchNumHead, query: searchName })` en amont de `evaluateCandidate`, **sans toucher** aux invariants `a7fb5ef` (`nfPush`, `visual_verified`, veto fraction).

---

## 2. Câblage `tcg_grading.js` (~12 lignes)

1. Dans `analyze(sourceInput, isBack, game)`, juste **avant** `releaseCanvas(warped.canvas)` :
   ```js
   const backColorimetry = (isBack && window.TCGGradingPro)
     ? window.TCGGradingPro.analyzeBackColorimetryLab(warped, resolvedGame)
     : null;
   ```
   et exposer `back_colorimetry: backColorimetry` sur `sideResult` et `report.sides.back`.
2. Dans `computeFullReport()`, calculer l'EV probabiliste :
   ```js
   const probEv = window.TCGGradingPro
     ? window.TCGGradingPro.computeProbabilisticGradingEV({ low, central, high, cap_reason: capReason }, subgrades, priceEur, feeEur, saleFeePct, game)
     : null;
   ```
   et le stocker sur `valuation.probabilistic_ev`.
3. Dans l'onglet Synthèse, injecter `${window.TCGGradingPro ? window.TCGGradingPro.renderPhysicalAndLabCardHtml(report) : ''}`, et dans `updateBreakEven()`, ajouter `${liveEv && window.TCGGradingPro ? window.TCGGradingPro.renderProbabilisticEvHtml(liveEv) : ''}`.

---

## 3. Câblage `NativeCardScannerActivity.java` (~15 lignes)

> **Rappel Java obligatoire :** toute variable locale capturée dans `mainHandler.post(() -> ...)` doit être `final` (ex. `final double sharpFinal = sharp;`, `final float[] liveQuadOut = ...;`).

1. Dans `analyzeLiveFrame`, toutes les 3 frames (hors mode `multi`), appeler :
   ```java
   final float sensorRatio = (rot == 90 || rot == 270) ? (1f / getCurrentAspectRatio()) : getCurrentAspectRatio();
   final float[] rawQ = CardFlashAnalyzer.detectLiveQuadNormalized(curSample, gridW, gridH, sensorRatio);
   final float[] liveQuadOut = CardFlashAnalyzer.rotateQuadNormalized(rawQ, rot);
   ```
   et transmettre `liveQuadOut` à `reticleOverlay.setLiveQuad(liveQuadOut)`.
2. En mode `grading_rv` (ou bouton optionnel `✨ Relief`, **OFF par défaut en mode scan rapide** pour préserver la vitesse), après capture ambiante + impulsion torche LED (`enableTorch(false)` garanti dans `finally`), appeler :
   ```java
   final CardFlashAnalyzer.FlashAnalysisResult flashRes = CardFlashAnalyzer.analyzeFlashPair(ambWarped, flWarped);
   ```
   et exposer `flashRes.detectedFinish` + `flashRes.toJson()` dans le JSON de retour.

---

## 4. Vérifications avant commit

1. `python -B mobile_store/offline_catalog/build_offline_catalog.py --dry-run-local`
2. `python -B mobile_store/build_mobile_www.py && npx cap sync android && cd android && ./gradlew assembleDebug`
3. Banc complet : zéro régression sur `a7fb5ef` (Ragavan MH2 `138/303`, Gamin, L'Anneau Unique FR, 0 faux positif).
