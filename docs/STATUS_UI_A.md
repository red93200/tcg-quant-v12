# Rapport de Statut — Lot UI-A (« Le Classeur d'Archiviste », 5 onglets, Devises & Potentiel — V12)

Statut : **✅ TERMINÉ (Jalons A1 → A5 + correctifs d'audit UI/UX livrés et revalidés)**

## Jalons livrés dans `tcg_ui.html`
- **A1 — Identité visuelle « Le Classeur d'Archiviste »** :
  - Thème clair *Papier d'archive* (`#F3ECDD` / `#FBF7EE` / `#1E2238` / `#945C0D` / `#2B5C47`) et thème sombre *Vitrine de nuit* (`#15171F` / `#1E212C` / `#EDE6D6` / `#D8A24A` / `#74AD92`).
  - Titres éditoriaux serif + chiffres tabulaires (`font-variant-numeric: tabular-nums`), pochettes à relief subtil (`tilt` / reflet), tampons d'état à double bordure et étiquettes crantées.
  - Sprite d'icônes SVG maison et suppression des emojis d'interface génériques.
- **A2 — Architecture 5 onglets & Mobile-First** :
  - Navigation à 5 onglets (`Vitrine`, `Classeur`, `Scanner` central surélevé, `Marché`, `Réglages`) avec barre tactile fixe en bas sur mobile et rail latéral sur desktop.
  - Accès conservé aux vues secondaires (`search`, `editions`, `grading`, dont `#headerSettingsBtn` requis par `browser_regression.py`).
- **A3 — Vitrine, Biais Cognitifs Éthiques & Classeur Pokéitem** :
  - Courbe SVG coût d'achat vs valeur estimée dans la Vitrine + encart *Prochaine complétion* (*Zeigarnik*).
  - Classeur à **3 modes** (`Pochettes`, `Par extension` avec silhouettes des cartes manquantes, `Vitrine`).
  - Filtres incluant `Doublons`, `Vendues` et `Wishlist`, action `mark_sold` / `unmark_sold` avec suivi du P&L réalisé.
- **A4 — Multi-devises & Potentiel explicable** :
  - Sélecteur `#currencySelect` (`EUR`, `USD`, `GBP`, `CHF`) connecté à `get_fx` / `set_display_currency` et formatage `fmtMoney`.
  - Intégration dans le tiroir de détail (`openEditor`) de la sparkline historique (`#drawerSparklineSlot`) et des 4 facteurs explicatifs (`#drawerExplainSlot` — `get_potential_explain`), ainsi que du panneau `Notre fiabilité observée` (`get_reliability`) dans Marché.
- **A5 — Illustrations Scellés, Fiches Cartes & Tests associés** :
  - Marquage `data-sealed="1"` et repli via `TCGSealed.svg` dans le Classeur et les résultats.
  - Fiche d'archive dynamique `buildCardSilhouetteSvg(c)` (palette par TCG, titre, extension, numéro, adaptée aux thèmes clair/sombre) et préchargement hors écran (`new Image()`, timeout 3 s) dans `resolveImgNow` pour éliminer tout écran blanc durant le chargement réseau.
  - Mise à jour de `test_regression.py` (`test_html_full_and_navigation_handlers`), `browser_regression.py` (desktop + mobile) et ajout de `tests/test_v12_e2e_recette.py` et `tests/test_collector_personas.py`.

## Correctifs validés après recette E2E & Audit UI/UX
1. Synchronisation `data.display_currency = cur` sur `#currencySelect.onchange` dans `tcg_ui.html`.
2. Cibles tactiles `.profile-bar button` portées à `min-height: 44px` (`tcg_ui.html`, `tcg_server.py`).
3. Ajout de `pointer-events: none` sur `.toast` dans `tcg_ui.html`.
4. Compactage de l'en-tête mobile `@media(max-width:760px)` (`272 px → 241 px`, `heroTop 375 px → 319 px`, `#currencySelect max-width: 104px`) et élargissement desktop de `.profile-bar select` (`220 px → 310 px`).
5. Remplacement du repli sombre générique par `buildCardSilhouetteSvg(c)` + préchargement hors écran dans `resolveImgNow`.
6. Rafraîchissement différé (+1 s) dans `tcg_server.py` si des analyses `_auto_pool` sont encore `pending` à l'ouverture.

## Dernière vérification post-modifications
- `python -B test_regression.py` : **39 / 39 réussis**.
- `python -B tests/test_v12_e2e_recette.py` : **PASS** (`js_errors: []`, 5/5 scellés `complete: true`).
- `python -B tests/test_collector_personas.py` : **PASS** (`toastPointerEvents: "none"`, `isDarkGeneric: false` 11/11).
