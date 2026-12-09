# Audit UI / UX — TCG Quant V12 (« Le Classeur d'Archiviste »)

Date : 2026-11-11  
Périmètre audité : Desktop `1440×900` (Papier d'archive clair & Vitrine de nuit sombre), Mobile `390×844` & `375×812`, Mode Enfant `#kidApp`, Scanner Pokédex & Labo Optique/PDF, Illustrations des produits scellés (5 univers).  
Preuves visuelles & mesures : `docs/captures/v12_desktop_light_overview.png`, `v12_desktop_light_classeur.png`, `v12_desktop_dark_marche.png`, `v12_mobile_390_light.png`, `v12_mobile_375_dark.png`, `sealed_grid_v12.png`, `kid_album_light_390.png`, `kid_album_dark_390.png`, complétés par `tests/test_v12_e2e_recette.py` et `tests/test_collector_personas.py`.

---

## 1. Identité artistique & Biais cognitifs éthiques

- **Parti pris esthétique** : rupture nette avec les grilles sombres génériques au profit d'un **Classeur d'Archiviste** :
  - *Papier d'archive* (clair) : papier vélin crème (`#F3ECDD` / `#FBF7EE`), encre bleu-nuit (`#1E2238`), filets laiton/or (`#945C0D`), patine verte (`#2B5C47`).
  - *Vitrine de nuit* (sombre) : fond ardoise profond (`#15171F`), cartes `#1E212C`, texte parchemin `#EDE6D6`, or `#D8A24A`, patine `#74AD92`.
  - Typographie éditoriale serif pour les titres, **chiffres tabulaires (`tabular-nums`)** pour aligner prix et pourcentages, pochettes à reflet oblique discret, tampons à double bordure et étiquettes crantées.
- **Biais cognitifs exploités sans manipulation** :
  - *Effet de dotation* : le Classeur met la propriété et l'histoire de chaque pièce au centre (pochettes, coût vs valeur, courbe patrimoniale).
  - *Effet Zeigarnik* : encart *Prochaine complétion* et silhouettes des emplacements manquants dans le mode `Par extension`.
  - *Aversion à la perte calibrée & honnêteté épistémique* : fourchette théorique `[low ; high]` au lieu d'un score absolu illusoire, distinction brut vs net après frais, refus de prédire quand `n < 20` points / `< 90 j` ou `n < 30` échéances dans `Notre fiabilité observée`.

---

## 2. Contrôles d'accessibilité, contraste & ergonomie mobile (mesurés)

### Contrastes WCAG 2.1 AA (mesurés par `tests/test_v12_e2e_recette.py`)
| Couple mesuré | Thème Clair (`Papier d'archive`) | Thème Sombre (`Vitrine de nuit`) | Seuil AA (`>= 4.5`) |
|---|---|---|---|
| Texte principal sur `.panel` | **14,65 : 1** | **12,90 : 1** | ✅ Conforme |
| Texte secondaire `.muted` sur `.panel` | **6,97 : 1** | **7,40 : 1** | ✅ Conforme |
| Bouton d'action `button.primary` | **5,17 : 1** | **7,82 : 1** | ✅ Conforme |

### Responsive, cibles tactiles & débordement (`390×844` et `375×812`)
- **0 débordement horizontal** mesuré sur l'ensemble des 7 vues (`overview`, `collection`, `analysis`, `settings`, `search`, `editions`, `grading`).
- **5 onglets exacts** dans la barre de navigation (`Vitrine`, `Classeur`, `Scanner` central surélevé, `Marché`, `Réglages`).
- **Hauteur minimale des boutons de navigation/en-tête** : **44 px** (conforme Apple HIG / WCAG 2.2) ; `>= 56 px` en Mode Enfant.
- **Taille minimale des champs `input` / `select`** : **16 px** (évite le zoom automatique iOS).
- **Zéro erreur JavaScript** ni rejet de promesse non géré relevés.

---

## 3. Audit spécifique : Visuels des produits scellés (5 univers)

- **Constat initial corrigé** : en V11, les produits scellés sans URL distante restaient vides ou cassés. En V12 (`tcg_sealed.js` + `Directory.image_candidates`), **100 % des scellés testés (5/5 univers : Pokémon ETB, Magic Bundle, Yu-Gi-Oh! Tin, Lorcana Display, One Piece Starter Deck + 12 variantes FR/EN dans `test_kid_sealed.py`) affichent un visuel net (`complete: true`, `naturalWidth > 0`)**.
- Aucun logo protégé ni illustration tierce embarquée dans le binaire : chaque boîte/coffret/display/tin/deck est dessiné en **SVG isométrique** typé par catégorie (`etb`, `display`, `booster`, `tin`, `deck`, `box`, `other`) avec palette dédiée par jeu et titre lisible sur 2 lignes.

---

## 4. Problèmes identifiés lors de l'audit visuel & mesures live (avant correctifs)

1. **[P1 — Mobile UX] En-tête parent trop haut sur petit mobile (`375×812`)** :
   - Mesure réelle (`v12_mobile_375_dark.png`, `test_collector_personas.py`) : **`headerHeight = 272 px`**, repoussant le début du Hero à **`y = 375 px`**. La barre de profil + sélecteurs langue/devise + boutons icônes + `+ Ajouter une fiche` empilent jusqu'à 4 rangées au-dessus de la ligne de flottaison.
2. **[P1 — Esthétique Classeur] Visuel de repli carte uniforme et sombre en thème clair** :
   - Sur `v12_desktop_light_classeur.png` et `test_collector_personas.py`, les cartes hors ligne sans photo (`Monkey.D.Luffy`, `Elsa`, `L'Anneau Unique`, `Pikachu Grey Felt Hat`, `Dracaufeu ex`) affichaient toutes un rectangle sombre générique `#1E212C — "POCHETTE D'ARCHIVE / Visuel indisponible"`, créant un contraste disharmonieux sur le fond crème clair et ne permettant pas d'identifier la carte visuellement au premier coup d'œil.
3. **[P1 — Lisibilité] Troncature du sélecteur de profil (`#profileSelect`)** :
   - Mesure réelle : `max-width: min(220px, 56vw)` coupait le libellé `"Collection Principale (14 · 1 615,26 €)"` au milieu du montant (`v12_mobile_390_light.png`).
4. **[P1 — Tactile mobile] `.toast` bloquant les clics en bas d'écran** :
   - Mesure réelle : `pointer-events: auto` sur `.toast`, susceptible d'intercepter un tap sur le contenu situé sous le bandeau de notification pendant son affichage.
5. **[P2 — Réactivité UI] Badge `ANALYSE EN COURS` sans rafraîchissement différé** :
   - Lorsqu'un utilisateur arrive sur la page, `_auto_pool` termine peu après le premier `renderAll()` ; sans léger rafraîchissement de suivi tant qu'une entrée est `pending`, la carte peut rester visuellement marquée `ANALYSE EN COURS`.
6. **[P3 — Cohérence mineure] Quelques emojis résiduels** :
   - Dans `tcg_scan.js` / `tcg_grading.js` (`📟`, `📄`, `🔄`) et `browser_regression.py` qui nécessite `playwright` (absent de cet environnement Python Windows où les tests E2E s'appuient sur Chrome/Edge via `MiniCDP`).

---

## 5. Plan d'action prioritaire appliqué immédiatement en V12

- **Fix P1-a (`tcg_ui.html`)** : ajout de `pointer-events: none` sur `.toast`.
- **Fix P1-b (`tcg_ui.html`)** : remplacement de `CARD_FALLBACK_SVG` fixe par `buildCardSilhouetteSvg(c)` générant une **fiche d'archive personnalisée** (palette univers discrète, filigrane carte, nom + série + numéro lisibles, adaptée automatiquement au thème clair ou sombre), + préchargement hors écran (`new Image()`, timeout 3 s) dans `resolveImgNow` pour éliminer tout visuel vide en transit réseau.
- **Fix P1-c (`tcg_ui.html` + `tcg_server.py`)** : compactage de l'en-tête sur `@media(max-width:760px)` (`max-width: 104px` sur `#currencySelect` pour afficher intégralement `EUR (€)` sans coupure, maintien de `min-height >= 44 px` et compatibilité `#headerSettingsBtn`), et élargissement desktop de `#profileSelect` (`max-width: min(340px, 44vw)`).
- **Fix P2 (`tcg_server.py`)** : rafraîchissement doux automatique à `+1 s` après `ensure_collection_analysis()` lorsqu'au moins une entrée est encore `pending` (`Analyse en cours`).

---

## 6. Vérification mesurée après application des correctifs

Re-contrôle exécuté après la dernière modification de code via `tests/test_v12_e2e_recette.py`, `tests/test_collector_personas.py` et inspection des captures `docs/captures/v12_desktop_light_classeur.png`, `v12_mobile_390_light.png` et `v12_mobile_375_dark.png` :
- **Visuels cartes & scellés** : `11 / 11` items sans repli sombre générique (`isDarkGeneric: false`, `ok: true`) sur le banc 6-personas ; `5 / 5` scellés valides (`naturalWidth: 240` pour SVG ou `200` pour l'ETB Pokémon 151 préchargée en HTTPS).
- **Toast mobile** : `pointer-events: "none"` vérifié sur style calculé.
- **Sélecteur de profil & devise** : largeur `#profileSelect` mesurée à `310 px` (`Collection Principale (14 · 1 615,26 €)`) sur desktop ; libellé `EUR (€)` complet sans troncature sur capture mobile `390×844`.
- **En-tête mobile (`375×812`)** : hauteur réduite de **`272 px` → `241 px`**, début du Hero remonté de **`375 px` → `319 px`** (`0` débordement sur les 7 vues, cibles `>= 44 px`, champs `>= 16 px`, `0` erreur JS).
