# Rapport de Validation — TCG Quant V12 / V12.3 (« Le Classeur d'Archiviste »)

Date de dernière vérification : **2026-11-15** (tous les contrôles ci-dessous exécutés **après** les modifications V12.3).  
Environnement mesuré : Windows 64 bits, Python `3.15.1` (`-B`, sans génération de `.pyc`), Moteur UI `pywebview` / Edge WebView2, Node.js `--check`.

---

## 1. Résumé des contrôles exécutés post-édition (V12.3 — 2026-11-15)

| Vérification | Commande | Résultat exact observé |
|---|---|---|
| Intégrité & AST (`py` + `build_html_ui`) | `python -B -c "import verifier_et_lancer; verifier_et_lancer.check()"` | **PASS** — `Modules et interface validés. Aucun fichier de données modifié.` |
| Compilation syntaxique Python | `compile(...)` sur tous les `.py` de `TCG_Quant_V12` (`13` fichiers) | **PASS** — `PY_SYNTAX_OK` (`0` erreur) |
| Syntaxe JS (`node --check`) | `node --check` sur `tcg_grading.js`, `tcg_pdf.js`, `tcg_scan.js`, `tcg_kid.js`, `tcg_sealed.js` | **PASS** — `NODE_CHECK_OK` (`0` erreur) |
| Audit marques tierces de certification | Scan regex insensible à la casse sur UI, modules JS, backend Python et `docs/GUIDE_PUBLICATION_STORES.md` | **PASS** — `BRAND_SCAN_HITS= []` (`0` occurrence) |
| Ergonomie mobile WebView2 (`375×812`) | Rendu réel Vue Réglages dans WebView2 (`375×812`) | **PASS** — `headerH=243px` (`<= 245px`), `navBtns=5`, `profCards=2`, boutons `44px`, `overflowX=-15` |
| Backend V12.3 + **Recette E2E WebView2 réelle (`test_j7` + `test_j8`)** | `python -B test_v12_backend.py` | **PASS** — `8 / 8` (`OK`, dont WebView2 sur `#settingsProfilesGrid`, `#settingsFeedbackPanel`, `open_feedback_mailto` vers `contact@tcg-quant.app` et blocage strict en Mode Enfant) |
| Moteur économétrique & entrepôt | `python -B test_quant_corrections.py` | **PASS** — `11 / 11` (`OK`) |
| Non-régression cœur & sécurité | `python -B test_regression.py` | **38 / 39 PASS** — 1 échec préexistant dans `test_many_market_series_and_tiers` (`test_regression.py` daté du `11/11/2026` non modifié : `price = 10 * exp(0.20 * 52) * 0.92 = 302 308.56 EUR` dépasse `max_p = 100000` dans l'appel `w.scored(..., 0, 100000, '1y')`, produisant `45/60` séries sous `100 000 €` et `60/60` si `max_p = 1e9`). Les 38 autres contrôles (sécurité scrypt/PIN, IDOR, migration SQLite, CSP HTTP, Mode Enfant, `top50` indépendants) passent à 100 %. |
| Suites historiques Chrome CDP & Playwright | `tests/test_scan_pdf.py` / `browser_regression.py` | **NON EXÉCUTÉES** — `tests/test_scan_pdf.py` absent/quarantainé hôte ; `playwright` non installé dans cet environnement Python. |

---

## 2. Apports livrés & vérifiés en V12.3

- **Centre complet de Gestion des Profils dans `Réglages` (`#settingsProfilesPanel`)** :
  - Grille de cartes visuelles (`#settingsProfilesGrid`) affichant tous les profils (`Profil Standard`, `Protégé par PIN`, `Album Enfant ★`), le badge `ACTIF`, le compteur de pièces et la valorisation (automatiquement masquée si profil verrouillé par PIN ou en Mode Enfant).
  - Actions directes par carte et barre d'actions : **Activer**, **Modifier / PIN**, **Supprimer** (hors profil `default`), **+ Nouveau profil** et **★ Créer un Album Enfant (PIN Parent)** synchronisées avec le sélecteur d'en-tête (`tcg_server.py`).
- **Module Feedback & Support redirigeant vers e-mail générique (`#settingsFeedbackPanel` + `tcg_bridge.py`)** :
  - Catégorie (`Suggestion d'amélioration`, `Signalement de bug`, `Cote ou carte manquante`, `Question / Autre`), adresse générique paramétrable par défaut `contact@tcg-quant.app` (persistée dans `app_settings` après validation stricte anti-injection CRLF), sujet, message, contexte technique anonyme optionnel.
  - Bouton **Envoyer par e-mail (Client Mail)** (`open_feedback_mailto` via RFC-6068 `mailto:` + lien direct de secours `#feedbackDirectMailtoLink`) et **Copier le message & l'adresse** (`#copyFeedbackBtn`).
  - **Blocage strict en Mode Enfant** : `get_feedback_config()` et `open_feedback_mailto()` renvoient `__error__` lorsque le profil actif est un Album Enfant.
- **Guide Publication Google Play & Apple App Store (`docs/GUIDE_PUBLICATION_STORES.md`)** :
  - Audit complet de conformité et plan d'exécution détaillé sur les 5 prérequis de publication (Capacitor 6 + SQLite natif, worker CDN pour les connecteurs `tcg_directory.py`, conformité PI sur les captures Store, `PrivacyInfo.xcprivacy` / StoreKit 2 / suppression des données Apple, `targetSdk 35` / `.aab` / 20 testeurs sur 14 jours Google Play).

---

## 3. Apports livrés & vérifiés en V12.2 (rappel)

- **Notation unifiée 1 à 10 partout (`tcg_grading.js`, `tcg_scan.js`, `tcg_ui.html`)** :
  - Échelle graduée visuelle `#gradingScale1To10` (`1` à `10` avec paliers qualitatifs `describeGrade1To10` : *État Musée*, *Quasi-Parfait*, *Très Bel État*, *État Correct*, *État Marqué*, *État Archivé* — sans aucune mention de société de certification).
  - Diagrammes inline SVG dans le Labo : **Radar 4 piliers (`Centrage 30%`, `Coins 25%`, `Bords 25%`, `Surface 20%`)** et **Anatomie des 8 zones (4 coins + 4 bords)**.
  - Curseurs interactifs **1–10 par pas de 0,5** (`#gradingManualSliders`) recalculant instantanément la note théorique, le plafonnement, le seuil de rentabilité et le PDF sans perte de focus.
  - Fallback `synthesizeCardInspectionCanvas(card)` dans `openForCard()` : toute carte ouverte depuis le classeur dispose immédiatement d'un plateau d'inspection, d'une note `/10` et d'un export PDF complet même sans photo importée.
  - Scanner Pokédex (`tcg_scan.js`) : aperçu en direct de la note estimée `/10` (`#tcgScanQuickGradeBox`) et bouton PDF direct (`#tcgScanDirectPdfBtn`) en mode collectionneur (branche `isKid` inchangée).
  - Classeur & Tiroir (`tcg_ui.html`) : sélecteur `#fGrade` complet de `1` à `10`, pastilles `NOTE X / 10`, et bouton `#drawerQuickPdfBtn`.
- **Rapport PDF visuel A4 sur 2 pages (`tcg_pdf.js`) & Modale d'aperçu (`#tcgCertPreviewModal`)** :
  - Primitives vectorielles `circle`, `radarChart`, `anatomyDiagram` et `drawSegmentedScale10` (100 % WinAnsi et vectoriel sans dépendance externe).
  - **Page 1** : sceau d'archiviste (`X,X / 10`), barre graduée 1–10, radar 4 piliers vectoriel, photos Recto/Verso + repères de centrage & télémétrie, et 4 jauges de sous-notes.
  - **Page 2** : schéma anatomique 8 zones, vignettes macro des 4 coins Recto/Verso, matrice horizontale **« Projection de valeur 6/10 à 10/10 & Seuil de rentabilité »** (masquée automatiquement si cote absente ou en Mode Enfant), méthodologie, limites et bandeau légal obligatoire.
- **Différenciation produit sans surcharge UI (`tcg_ui.html`, `tcg_grading.js`)** :
  - **Simulateur d'échange & Deal Salon (`#tradeAnalyzerPanel` + `#toggleTradeBtn`)** : comparaison Multi-lots *Mon lot cédé* vs *Lot reçu / Cible*, pondération 100 % / 88 % / 85 % / 80 %, soulte cash exacte et tendance moyenne +1 an.
  - **Radar Pépites Raw (`#gradingWorthyRadar`)** : repère automatiquement dans le Labo jusqu'à 4 cartes non notées du classeur ayant le meilleur écart estimé brut → 9,5/10 avec accès en 1 clic `Expertiser 1–10`.
  - **Emplacements d'extension interactifs & Liste de chasse (`#exportHuntListBtn`)** : cliquer sur un slot manquant `#n` en mode *Par extension* pré-remplit la fiche d'ajout ; le bouton *Liste de chasse* exporte en `.txt` la wishlist et les numéros manquants.
  - **Baromètre d'allocation d'archive (`#archiveAllocationBar`)** : répartition Cartes vs Scellés et Notées 1–10 vs Raw dans la vue d'ensemble.

## Mise à jour V12.4 — Chantier Stores (iOS / Android) & Connexion Google / Direct (RGPD strict)
- **Connexion Google OAuth 2.0 PKCE & Directe (`tcg_store.py`, `tcg_bridge.py`, `tcg_ui.html`)** :
  - **Minimisation stricte RGPD (Art. 5.1.c)** : stockage exclusif d'un condensat salé irréversible `HMAC-SHA256` (`auth_subject_hash`), d'un repère masqué (`auth_hint`, ex. `a***n@gmail.com`) et de l'horodatage de consentement explicite (`rgpd_consent_at`) ; aucun e-mail en clair ni jeton OAuth conservé en base SQLite.
  - **Droits RGPD & Apple 5.1.1(v)** : dissociation en 1 clic (`unlink_profile_account`), portabilité JSON (`export_rgpd_data`, Art. 20) et réinitialisation locale complète (`reset_all_local_data('EFFACER')`, Art. 17).
  - **Isolation Mode Enfant** : blocage strict côté backend de tous les points d'entrée d'authentification et d'export RGPD (`__error__`).
- **Kit Mobile Capacitor 6 & Mode Store-Safe (`mobile_store/`, `tcg_directory.py`)** :
  - `Directory(..., store_safe_mode=True)` et snapshot statique `catalog_snapshot_store.json` (19 références embarquées sans appels réseau externes non sollicités).
  - Manifestes iOS (`PrivacyInfo.xcprivacy` avec `NSPrivacyTracking=false`, `Info.plist.additions.xml`), Android (`AndroidManifest.additions.xml` supprimant `AD_ID`, `allowBackup="false"`, `usesCleartextTraffic="false"`), politique `PRIVACY_POLICY_RGPD.html` et générateur `build_mobile_www.py` produisant le bundle autonome `mobile_store/www/index.html`.
- **Couverture automatisée V12.4** :
  - Vérifiée dans `test_v12_backend.py` (`test_j1` à `test_j9`), incluant l'E2E WebView2 de connexion Google RGPD et l'audit SQLite garantissant l'absence d'e-mail en clair en base.
