# Rapport de Statut — Lot UI-B (Mode Enfant & Illustrations Scellés — V12)

Statut global : **✅ TERMINÉ (Jalons B1 à B5 livrés et validés par tests Chrome CDP)**

## Jalons livrés
- **B1 — `tcg_sealed.js`** (`window.TCGSealed`) :
  - `kindOf(cardOrName)` détecte FR/EN : `etb | display | booster | tin | deck | box | other`.
  - `isSealed(card)` identifie tout produit scellé même sans `product_kind='sealed'`.
  - `svg(card)` génère des illustrations vectorielles isométriques style « Le Classeur » (papier crème, filet doré, couleur par univers sans aucun logo ni personnage sous droit d'auteur, légende sur 2 lignes tronquée proprement).
  - `imageFor(card)` résout `img` / `image_urls` / `api('sealed_image', card)` / `api('resolve_images', card)` avec repli garanti sur `svg(card)`.
  - `installFallback(root)` surveille via `MutationObserver` + capture d'événements `error` toutes les balises `img[data-sealed="1"]` vides ou en erreur.
- **B2 — `tcg_kid.js`** (`window.TCGKid`, `window.applyProfileModeUI`) :
  - Overlay plein écran `#kidApp`, `body.kid-mode`, attribut `inert` + `aria-hidden` posés sur l'interface parente d'arrière-plan (sans bloquer `#tcgModalBackdrop` ni `#tcgScanOverlay`).
  - Strictement **3 onglets** (`Album`, `Scanner`, `Chercher`), gros boutons tactiles (`>= 56 px`), grandes pochettes 63:88, progression par série avec silhouettes pour les manquantes, paliers de félicitations sobres (10, 25, 50, 100, 250 cartes).
  - Zéro prix, zéro devise (`€`, `$`, `£`, `EUR`, `USD`, `GBP`, `CHF`), zéro lien externe, zéro export/réglage.
  - Bouton discret « Espace parent » appelant `window.requestExitKidMode()` (code parent scrypt obligatoire).
  - Nettoyage complet du DOM lors de la sortie du mode enfant et exposition de `TCGKid.onChange(cb)`.
- **B3 — `tcg_server.py`** :
  - Injection ordonnée dans `build_html_ui()` : `tcg_pdf.js`, `tcg_sealed.js`, `tcg_scan.js`, `tcg_grading.js`, `tcg_kid.js`, puis `V11_UI_PATCH`.
  - Remplacement des emojis d'interface dans `V11_UI_PATCH` par des libellés propres et un support multi-devises `window.fmtMoney`.
  - Gestion sécurisée des erreurs de fermeture de socket (`BrokenPipeError`/`ConnectionResetError`) dans `_send`.
- **B4 — `tests/test_kid_sealed.py`** :
  - `PASS B4.1` : `TCGSealed.kindOf` + génération SVG sur 12 produits FR/EN des 5 univers.
  - `PASS B4.2` : `TCGSealed.installFallback` + capture `docs/captures/sealed_grid_v12.png`.
  - `PASS B4.3` : Mode Enfant (3 onglets exacts, 0 devise/prix/lien, `inert`, mobile `390×844` sans débordement, captures `docs/captures/kid_album_light_390.png` et `kid_album_dark_390.png`).
  - `PASS B4.4` : Blocage sortie sans code parent (`PARENT_PIN_REQUIRED` / code erroné) et sortie propre avec code valide.
