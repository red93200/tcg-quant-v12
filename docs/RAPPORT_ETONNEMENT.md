# Rapport d'Étonnement — Recette « Collectionneurs 5 Univers + Mode Enfant » (V12)

Date : 2026-11-11  
Protocole exécuté : tests automatisés Chrome CDP (`tests/test_collector_personas.py` & `tests/test_v12_e2e_recette.py`) sur base SQLite isolée, complétés par l'inspection des captures écran (`docs/captures/*.png`) et du code `tcg_bridge.py` / `tcg_ui.html` / `tcg_scan.js` / `tcg_grading.js` / `tcg_kid.js` / `tcg_sealed.js`.

---

## 1. Parcours simulés par profil collectionneur

### Persona 1 — Collectionneur Pokémon (FR/EN, ETB scellée, double, carte promo manuelle)
- **Actions testées** : ajout de `Dracaufeu ex` (`199/165` EV151, FR, coût 95 €, 30 relevés sur 203 jours), `Coffret Dresseur d'Élite (ETB) Pokémon 151` (scellé), `Pikachu Grey Felt Hat` (`SVP 085` EN manuelle), ouverture de la fiche, consultation de `Pourquoi cette tendance ?` (`get_potential_explain`) et du panneau `Notre fiabilité observée` (`get_reliability`).
- **Ce qui fonctionne bien (surprises positives)** :
  - L'ETB Pokémon scellée affiche immédiatement une illustration vectorielle isométrique dédiée avec le libellé du coffret sans dépendance réseau.
  - La courbe d'historique SVG dans le tiroir latéral s'affiche dès qu'au moins 2 relevés existent.
  - La séparation stricte entre `manual_price` (valorisation personnelle) et le modèle économétrique protège contre les fausses prévisions ; `get_reliability` refuse d'afficher un taux de réussite fictif tant que `n < 30` (`enough: false`, message explicite).
- **Frictions / écarts constatés** :
  - Une carte saisie manuellement sans photo distante (`Pikachu Grey Felt Hat`) affiche la pochette générique sombre `"POCHETTE D'ARCHIVE — Visuel indisponible"` (`#1E212C`) y compris en thème clair *Papier d'archive*, au lieu d'une fiche personnalisée au nom/numéro de la carte.
  - Un badge **`ANALYSE EN COURS`** reste affiché dans la galerie (`pendingBadges: 1` observé après 1,2 s) car `init()` lance `ensure_collection_analysis()` puis rend une seule fois sans rafraîchissement automatique lorsque les threads d'arrière-plan (`_auto_pool`) terminent quelques centaines de millisecondes plus tard. De plus, `ensure_collection_analysis()` refile en tâche de fond toute carte dont `potential` vaut `None` (y compris les cartes déjà tranchées en `Signal exploratoire`).

### Persona 2 — Collectionneur Magic: The Gathering (Multilingue + USD/CHF + Bundle scellé)
- **Actions testées** : suivi de `L'Anneau Unique` (`246/281`) et `Bundle Collector Horizons du Modern 3`, bascule du sélecteur de devise `EUR → USD → EUR`.
- **Ce qui fonctionne bien** :
  - `Bundle Collector` reçoit un visuel vectoriel de coffret/bundle assorti à l'univers Magic.
  - Le basculement en USD convertit instantanément les métriques du tableau de bord (`879,06 € → $978.13`) sans rechargement et conserve la devise après `renderAll()`.
- **Frictions constatées** :
  - Sur carte Magic ajoutée hors ligne sans image Scryfall en cache, même reproche que Pokémon : visuel de repli générique sombre peu informatif dans le Classeur clair.
  - Dans un contexte purement hors ligne sans taux BCE mis en cache, les taux de change reposent sur la table de repli documentée ; le collectionneur doit pouvoir vérifier d'un coup d'œil la source/date du taux (affichée dans les infos de cote).

### Persona 3 — Joueur / Collectionneur Yu-Gi-Oh! (Doublons, Tin scellée, revente réelle)
- **Actions testées** : `Magicien Sombre` (quantité `3`), `25th Anniversary Tin Dueling Mirrors` (scellée), filtrage par `Doublons`, déclaration de vente `mark_sold` sur un objet haute valeur (P&L réalisé), passage dans l'onglet `Vendues`.
- **Ce qui fonctionne bien** :
  - `Magicien Sombre` a résolu son visuel via YGOProDeck lorsqu'un accès catalogue existe (`isDarkGeneric: false`).
  - La `25th Anniversary Tin` est bien reconnue comme boîte métallique (`tin`) par `TCGSealed.kindOf`.
  - Le filtre `Doublons` isole exactement les 2 entrées à quantité `>= 2` (`Dracaufeu ex` + `Magicien Sombre`), et `mark_sold` bascule la pièce dans `Vendues` en incrémentant `realized_total` (`+310 €` observé sur le test).
- **Frictions constatées** :
  - `mark_sold` bascule l'entrée complète dans `Vendues` (adapté pour liquider un lot ou une pièce unique), mais pour un joueur qui a `3` exemplaires de *Magicien Sombre* et n'en revend qu'un seul, il doit réduire manuellement la quantité ou éditer l'entrée ; une option future « Vendre 1 exemplaire » enrichirait le flux.

### Persona 4 — Collectionneur Disney Lorcana (Pièces enchantées & Complétion d'extension)
- **Actions testées** : `Elsa - Esprit de l'Hiver` (`207/204`), `Display 24 Boosters Premier Chapitre`, bascule du Classeur vers le mode **`Par extension (silhouettes)`** (`data-colmode="sets"`).
- **Ce qui fonctionne bien** :
  - La Display 24 Boosters dispose d'une illustration isométrique boîte/display reconnaissable.
  - Le mode `Par extension` regroupe immédiatement les séries et génère les silhouettes des emplacements manquants (`>= 159` emplacements manquants matérialisés visuellement — biais de Zeigarnik sans culpabilisation).
- **Frictions constatées** :
  - Sur une carte haute valeur hors ligne sans image locale (`Elsa`), la vignette sombre générique jure particulièrement à côté d'une carte à 620 € estimés ; afficher son titre, son numéro `207/204` et l'univers sur une pochette d'archive harmonisée au thème résoudrait ce déficit de valeur perçue.

### Persona 5 — Collectionneur One Piece (Scan Pokédex -> Labo Optique -> Note théorique & PDF)
- **Actions testées** : `Monkey.D.Luffy` (`OP05-119`), `Starter Deck One Piece ST-10`, ouverture du scanner `TCGScan.open({mode:'normal'})`, simulation Recto + Verso `630×880`, inspection de la fourchette théorique et génération d'octets PDF `TCGPdf.buildAnalysisPdfBytes`.
- **Ce qui fonctionne bien** :
  - Le `Starter Deck ST-10` obtient son illustration vectorielle dédiée.
  - Le scanner s'ouvre avec le réticule `63×88` (`Lentille d'Archiviste · Scanner`), la jauge de stabilité et l'alerte gyro/reflets.
  - La note théorique est strictement bornée en **fourchette `[3.5 ; 6.0]`** (centrale `5.0` sur le gabarit synthétique testé), sans aucune mention de marque commerciale (`PSA`, `BGS`, `CGC`, `PCA` absents du JSON et du PDF).
  - Le PDF 1.4 généré côté client démarre bien par `%PDF-1.4`, se termine par `%%EOF`, pèse **65 036 octets** avec photos/repères embarqués sans aucun envoi serveur.
- **Frictions / limites identifiées** :
  - Sur navigateur desktop sans caméra USB active, `getUserMedia` bascule sur import de fichier (attendu sur PC), mais l'identification automatique par OCR natif dépend du moteur environnement/catalogue local : si la carte n'est pas reconnue automatiquement hors ligne, l'utilisateur doit la rattacher dans le sélecteur manuel.
  - Plusieurs chaînes secondaires de `tcg_scan.js` / `tcg_grading.js` (`📟 Ouvrir le Scanner Pokédex`, `📄 Télécharger le rapport PDF`, `🔄 Analyse géométrique…`) conservent encore des emojis système à harmoniser ou tolérer sobrement.

### Persona 6 — Jeune Collectionneur « Mode Enfant / Mon Album » (Léo, 8 ans)
- **Actions testées** : création du profil `Léo (8 ans)` (`kind='kid'`, PIN parent `2580`), navigation complète (`Album`, `Scanner`, `Chercher`), ajout de `Bulbizarre` (`001/165`), contrôle zéro devise / zéro lien / `inert` en arrière-plan, test de blocage sortie par mauvais PIN (`0000`) et déverrouillage avec PIN `2580`.
- **Ce qui fonctionne bien** :
  - Environnement immersif `#kidApp` avec **strictement 3 onglets** (`["Album", "Scanner", "Chercher"]`), cibles tactiles généreuses (`>= 56 px`).
  - **Zéro fuite financière** mesurée : aucun symbole `€`, `$`, `£`, `EUR`, `USD`, `GBP`, `CHF` visible ; côté serveur `save_collection_card` + `snapshot` purgent `price` et `unit_cost` (`price === undefined && unit_cost === undefined` vérifié après ajout).
  - Le fond parent (`main`) est rendu `inert` et la sortie sans le code parent échoue systématiquement (`wrongPinBlocked: true`).
- **Frictions mineures** :
  - Lorsque l'enfant revient sur le profil parent dans le test ou via l'en-tête desktop après sortie, le toast de confirmation restait cliquable (`pointer-events: auto`) ; et sur téléphone `375 px`, le passage en profil parent révélait un en-tête parent trop haut (`272 px`).

---

## 2. Synthèse transversale des constats & priorisation

| Constat mesuré | Nature | Gravité | Décision V12 |
|---|---|---|---|
| En-tête mobile de `272 px` repoussant le Hero à `y = 375 px` sur écran `375×812` | UX Mobile | **P1** | Compacter l'en-tête mobile `@media(max-width:760px)` |
| Cartes sans image distante affichant un SVG sombre générique `#1E212C` en mode clair | UI / Perception | **P1** | Remplacer par une pochette d'archive dynamique (titre, série, n°, palette univers, clair/sombre) |
| `#profileSelect` tronqué à `220 px` (`scrollW == clientW == 220`) coupant la valeur affichée | UI / Lisibilité | **P1** | Assouplir `max-width` sur desktop et espacement dans `.profile-bar` |
| `.toast` avec `pointer-events: auto` bloquant les clics en bas d'écran mobile | UX Mobile | **P1** | Passer `.toast` en `pointer-events: none` |
| Badge `ANALYSE EN COURS` persistant après chargement initial quand `_auto_pool` finit ~1 s plus tard | UX Réactivité | **P2** | Planifier un rafraîchissement doux différé tant qu'au moins une entrée est `pending` |
| Revente partielle d'un exemplaire sur un doublon (`qty >= 2`) | Fonctionnel | **P3 (Phase 2)** | À noter en backlog V12.1 (`sell_one` décrémentant la quantité) |
