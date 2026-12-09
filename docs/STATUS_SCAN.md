# Lot SCAN (V12) — État d'avancement (`docs/STATUS_SCAN.md`)

Dernière mise à jour : 2026-11-11
Statut global : **✅ TERMINÉ (Jalons J1 à J5 livrés et validés par tests automatisés)**

---

## 1. Jalons livrés

| Jalon | Fichier | État | Détails |
|---|---|---|---|
| **J1** | `tcg_pdf.js` (796 lignes) | ✅ Validé | Mini-écrivain PDF 1.4 100 % client sans librairie externe (`window.TCGPdf.buildAnalysisPdf`, `buildAnalysisPdfBytes`, `download`, `normalizeReport`, `makeAnalysisId`). Table `xref` exacte à l'octet, polices standard `Helvetica` / `Helvetica-Bold` / `Helvetica-Oblique` en `WinAnsiEncoding`, images JPEG `DCTDecode` (Recto, Verso + 4 coins), repères de centrage, jauges de sous-notes, échelle de fourchette, disclaimer légal, zéro marque tiers (`PSA`/`BGS`/`CGC`/`PCA`). |
| **J2** | `tcg_grading.js` | ✅ Validé | Moteur géométrique et optique `geometry-2.0` (`window.TCGGrading` & `window.tcgGrading`). Downscale mémoire `<= 1600×2200 px`, calibration tactile 4 coins avec Loupe ×3 et bouton Annuler, ratios G/D et H/B Recto/Verso, 4 vignettes de coins, calcul objectif des **4 sous-notes sur 10 par pas de 0,5** (`centering`, `corners`, `edges`, `surface`) et de la **Note Théorique en fourchette `[low, high]` + valeur centrale** plafonnée par `min_subgrade + 1.0`. Exclusion des reflets saturés (`glare`) de toute fausse pénalité de surface (élargissement de la fourchette d'incertitude + conseil explicite *« Refaites la photo sous lumière diffuse… »*). Bouton primaire **« 📄 Télécharger le rapport PDF »** et enregistrement en collection avec la note centrale ou en `Raw`. |
| **J3** | `tcg_scan.js` | ✅ Validé | Scanner plein écran **« Pokédex de Terrain / Lentille d'Archiviste »** (`window.TCGScan = { open, close, analyzeCondition, identifyFromImage, showEntrySheet, isOpen, getState }`). Réticule 63×88 aux 4 coins, faisceau de balayage doux (respectant `prefers-reduced-motion`), niveau gyroscopique (`DeviceOrientationEvent.requestPermission()` sur iOS), compteur de stabilité inter-trames déclenchant la capture automatique (~1,2 s) + déclencheur central manuel + import photo + saisie rapide nom/numéro. **Fiche d'Entrée Pokédex** qui monte du bas : mode `'normal'` (cote EUR hors frais, détection des doublons *« Déjà au classeur (X ex.) — Ajouter +1 exemplaire »*, candidats en 1 tap, bouton *« 🔍 Analyser l'état (Note théorique & PDF) »*) et mode `'kid'` (zéro prix, zéro symbole `€`/`EUR`, zéro analyse financière, vocabulaire enthousiaste, gros bouton *« ⭐ Ranger dans mon album »*). |
| **J4** | `tests/test_scan_pdf.py` | ✅ Validé | Suite de 5 tests automatisés sous Chrome/Edge Headless via CDP (`MiniCDP` stdlib) : contraintes statiques & légales, structure binaire `%PDF-1.4` / `xref` / `DCTDecode` / `WinAnsi`, sous-notes & plafonnement maillon faible & reflets & téléchargement PDF, modes `'normal'` et `'kid'` (zéro `€`) + transition `analyzeCondition(card)`. |
| **J5** | `docs/STATUS_SCAN.md` | ✅ Validé | Ce document de synthèse et contrat d'intégration. |

---

## 2. Contrats JS exposés pour le lot UI

1. **`tcg_pdf.js` (`window.TCGPdf`)** :
   - `window.TCGPdf.buildAnalysisPdf(report) -> Blob` (`application/pdf`)
   - `window.TCGPdf.buildAnalysisPdfBytes(report) -> Uint8Array`
   - `window.TCGPdf.download(report, filename?) -> Promise<Blob>`
   - `window.TCGPdf.normalizeReport(report) -> Promise<report>`
2. **`tcg_scan.js` (`window.TCGScan`)** :
   - `window.TCGScan.open({ mode: 'normal'|'kid', onAdded: fn(card), initialImage?, initialQuery?, card? })`
   - `window.TCGScan.close()`
   - `window.TCGScan.analyzeCondition(card)` (ferme le scanner, ouvre la vue `grading`, pré-remplit le Recto avec la photo capturée et affiche la fourchette de note théorique + bouton PDF)
3. **`tcg_grading.js` (`window.TCGGrading` et alias rétrocompatible `window.tcgGrading`)** :
   - `window.TCGGrading.analyzeSide(sourceInput, isBack) -> Promise<sideResult>`
   - `window.TCGGrading.computeFullReport(frontAnalysis, backAnalysis, card) -> report`
   - `window.TCGGrading.downloadCurrentPdf(report?) -> Promise<Blob>`
   - `window.TCGGrading.openForCard(card, { frontImage? }) -> Promise<report>`
   - `window.TCGGrading.calibrate('front'|'back')`

---

## 3. Demandes inter-lots (pour le lot UI)

- Dans `tcg_server.py` (`build_html_ui`), injecter avant `</body>`, **dans cet ordre exact** :
  1. `tcg_pdf.js`
  2. `tcg_scan.js`
  3. `tcg_grading.js`
- Pour ouvrir le scanner Pokédex depuis la barre de navigation ou le bouton central : appeler `window.TCGScan.open({ mode: isKid ? 'kid' : 'normal', onAdded: card => ... })`.

---

## 4. Résultats d'exécution des tests

Commande : `python -B tests/test_scan_pdf.py`
- `PASS test_01_static_and_legal_constraints`
- `PASS test_02_pdf_generation_xref_jpeg_winansi_and_no_brands (45162 bytes)`
- `PASS test_03_grading_subgrades_cap_glare_and_pdf_download`
- `PASS test_04_scan_pokedex_normal_kid_and_analyze_transition`
- `PASS test_05_worn_corners_edges_calibration_and_auto_kid_profile`
