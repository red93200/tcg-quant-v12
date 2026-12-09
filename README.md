# TCG Quant V12 — « Le Classeur d'Archiviste »

Application locale (`local-first`) de suivi de collection, valorisation multi-devises, analyse tendancielle explicable et inspection optique de cartes TCG (**Pokémon**, **Magic: The Gathering**, **Yu-Gi-Oh!**, **Disney Lorcana**, **One Piece**) + produits scellés.

## Lancement sous Windows

1. **Sauvegardez** vos bases existantes `%APPDATA%\TCGQuantOS\collection.sqlite3` et `%APPDATA%\TCGQuantOS\pokemon_market.sqlite3` (application fermée).
2. Depuis ce dossier (`TCG_Quant_V12`), lancez :
   ```powershell
   python -B verifier_et_lancer.py
   ```
   L'application s'ouvre dans `pywebview` si installé, ou démarre automatiquement un serveur HTTP local sécurisé (`127.0.0.1`, CSP stricte, jeton `X-TCG-Token`, anti-DoS) dans votre navigateur.

---

## Nouveautés majeures de la V12

### 1. Identité « Le Classeur d'Archiviste » & Architecture 5 onglets (`tcg_ui.html`)
- **Deux thèmes papier & vitrine** conformes WCAG AA : *Papier d'archive* (clair) et *Vitrine de nuit* (sombre), titres serif, chiffres tabulaires (`tabular-nums`), icônes SVG maison, pochettes à reflet subtil et tampons d'état à double bordure.
- **Navigation à 5 onglets** (`Vitrine | Classeur | Scanner (central) | Marché | Réglages`), courbe SVG coût → valeur estimée, encart *Prochaine complétion* (*effet Zeigarnik*) et cibles tactiles `>= 44 px`.
- **Classeur à 3 modes** (alignement Pokéitem) : `Pochettes`, `Par extension` (avec silhouettes des emplacements manquants) et `Vitrine`.
- **Workflows complets de collectionneur** : filtres `Doublons`, `Vendues` (`mark_sold` / `unmark_sold` + P&L réalisé), `Wishlist`, et sélecteur **multi-devises** (`EUR`, `USD`, `GBP`, `CHF` via `get_fx`).

### 2. Scanner Pokédex, Note Théorique & Rapport PDF Autonome (`tcg_scan.js`, `tcg_grading.js`, `tcg_pdf.js`)
- **Scanner plein écran style « Pokédex de Terrain / Lentille d'Archiviste »** (`TCGScan`) : réticule `63×88`, jauge de stabilité à capture automatique, permission gyroscopique iOS et fiche de résultat adaptée au profil actif (`normal` vs `kid`).
- **Labo Optique & Note théorique non certifiante** (`TCGGrading`, `geometry-2.0`) : downscale mémoire `<= 1600×2200 px`, loupe tactile 4 coins avec annulation, 4 sous-notes (`centering`, `corners`, `edges`, `surface`), plafonnement par le maillon faible (`min_subgrade + 1.0`), élargissement de fourchette à `2,5 pts` en cas de reflet (aucune pénalité factice) et zéro mention de marque commerciale (`PSA`, `BGS`, `CGC`, `PCA` absents).
- **Export PDF 1.4 100 % côté client** (`TCGPdf.buildAnalysisPdfBytes`) : table `xref` exacte, encodage WinAnsi, photos Recto/Verso JPEG embarquées (`DCTDecode`), jauges de centrage, fourchette théorique et avertissement légal.

### 3. Mode Enfant « Mon Album » (`tcg_kid.js`, `tcg_store.py`, `tcg_bridge.py`)
- Profil dédié créé avec **code parent `PIN` obligatoire** (`scrypt$`), sortie verrouillée côté serveur (`PARENT_PIN_REQUIRED`).
- Overlay plein écran `#kidApp` avec arrière-plan `inert`, strictement **3 onglets** (`Album`, `Scanner`, `Chercher`), gros boutons (`>= 56 px`), badges de paliers sobres (`10 / 25 / 50 / 100 / 250`).
- **Isolation financière absolue** : zéro devise, zéro prix (`price` et `unit_cost` purgés dans `snapshot`), zéro lien marchand/export, endpoints financiers bloqués côté serveur.

### 4. Visuels des Produits Scellés & Fiches d'Archive Cartes (`tcg_sealed.js`, `tcg_ui.html`, `tcg_directory.py`)
- Détection FR/EN des types scellés (`etb`, `display`, `booster`, `tin`, `deck`, `box`, `other`) + candidats images multi-sources (`sealed_image`) + illustrations SVG isométriques par univers sur papier crème sans actif sous droit d'auteur.
- Fiches d'archive personnalisées `buildCardSilhouetteSvg` (titre, série, numéro, couleur d'univers, clair/sombre) et préchargement hors écran dans `resolveImgNow` pour les cartes sans visuel distant.

### 5. Potentiel Explicable & Fiabilité Observée (`tcg_quant.py`, `tcg_store.py`)
- **`explain_potential`** : décomposition transparente en **4 facteurs** dont la somme reproduit le potentiel affiché (`<= 0,1 pt`), badge de confiance (`solide`, `correct`, `fragile`) et fiche « Pourquoi cette tendance ? » dans le tiroir détail.
- **Journal immuable (`forecast_journal`) & `get_reliability`** : mesure empirique des prévisions échues (`hit_rate`, `median_error`) avec refus honnête sous `n < 30` (`enough: false`).

---

## Documentation & Rapports V12
- `HANDOFF.md` — spécifications complètes V12.
- `docs/COMPARATIF_POKEITEM.md` — comparatif détaillé avec Pokéitem.
- `docs/ROADMAP_PRODUIT.md` — roadmap, modèle économique sans abonnement et évolutions potentiel.
- `docs/RAPPORT_ETONNEMENT.md` — recette 6 personas (5 univers TCG + Mode Enfant).
- `docs/AUDIT_UIUX_V12.md` — audit UI/UX desktop/mobile & scellés, mesures avant/après correctifs.
- `RAPPORT_DE_VALIDATION.md` — synthèse des suites de tests exécutées après la dernière édition.

## Suite de tests reproductibles

```powershell
python -B test_regression.py
python -B test_quant_corrections.py
python -B test_v12_backend.py
python -B tests/test_scan_pdf.py
python -B tests/test_kid_sealed.py
python -B tests/test_v12_e2e_recette.py
python -B tests/test_collector_personas.py
```

> **Avertissement pré-publication Stores mobile** : Avant soumission App Store / Play Store, migrer les connecteurs tiers marqués `# TODO(legal-store)` dans `tcg_directory.py` vers un pipeline serveur / snapshots CDN (ex. Cloudflare R2) et finaliser l'encapsulation mobile (Capacitor / React Native, SQLCipher, StoreKit 2 / Play Billing, OCR natif).
