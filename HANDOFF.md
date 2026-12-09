# TCG Quant V12 — HANDOFF (document de reprise pour tout agent/modèle)

> Dossier de travail : `TCG_Quant_V12/` (copie validée de V11.5 : 39+11 tests verts).
> NE JAMAIS modifier `TCG_Quant_OS_V11_4_Statistiques`, `TCG_Quant_OS_V11_5_Corrections`, `Sauvegarde_sources_avant_correctifs`.
> Python hôte 3.15, `pytest` absent → `python -B test_regression.py`, `python -B test_quant_corrections.py` (runners intégrés). Tests UI : Chrome/Edge headless via CDP (voir `scratch/validate_ui_mobile_v11_5.py` dans le dossier artefacts de la conversation 295bffec…, à copier dans `tools/` si utile).
> Règle d'or : **un lot terminé = code + tests verts + fichier `docs/STATUS_<lot>.md` à jour**. Ne jamais laisser un lot à moitié. Préserver les commentaires existants non concernés.

## 1. Objectif produit
App de collection TCG (Pokémon, Magic, Yu-Gi-Oh!, Lorcana, One Piece) **utile, différenciante, lucrative** (Stores iOS/Android ; modèle cible : gratuit + achat unique « Pro à vie » ; voir `docs/ROADMAP_PRODUIT.md`).
Différenciateurs à défendre : sans abonnement, local-first, prix FR/EUR rigoureux (jamais d'historique US/USD pour une carte FR), analyse statistique honnête et **mesurée** (journal des prévisions), scan avec **note théorique + PDF**, **mode enfant**.

## 2. Ligne éditoriale & légale (contraintes non négociables)
- Aucune promesse de gain. Vocabulaire descriptif : « tendance », « projection tendancielle », « densité des données ». Disclaimer persistant déjà présent : « Outil statistique… pas un conseil en investissement ».
- **Note théorique** (scan) : échelle générique 1–10 par 0,5, **toujours** affichée comme *fourchette* (ex. 8–9) + valeur centrale, libellé « Note théorique indicative — non certifiante, ne remplace pas une expertise physique ». Aucune marque de société de gradation (PSA/BGS/CGC/PCA) dans l'UI ni le PDF.
- Aucune image officielle de carte/logo embarquée dans le binaire. Visuels scellés de secours = **illustrations SVG maison génériques**.
- Mode enfant : aucun prix, aucun lien d'achat/boutique, aucune projection, pas de sauvegarde/export/réglages, sortie protégée par code parent.

## 3. Direction artistique « Le Classeur » (remplace le look « IA générique »)
Ne PAS utiliser : dégradés violets/bleus, glassmorphism, Inter/Roboto « par défaut », emojis comme icônes, cartes arrondies gris-sombre uniformes, vocabulaire marketing creux.
- **Univers** : bureau d'archiviste / classeur de collectionneur. Matières : papier crème, encre, tampons, étiquettes de prix cartonnées, pochettes transparentes (sleeves) avec léger reflet.
- **Palette clair** (« papier ») : fond `#F3ECDD`, surface `#FBF7EE`, encre `#1E2238`, accent foil (cuivre/or) `#B9791E`, cachet `#B23A2B`, vert patine `#3E6B57`, ligne `#D9CFBA`. **Palette sombre** (« vitrine de nuit ») : fond `#15171F`, surface `#1E212C`, texte `#EDE6D6`, or `#D8A24A`, cachet `#E0705F`, patine `#6FA58C`. Contrastes WCAG AA vérifiés.
- **Typo (sans fichier externe)** : titres/chiffres clés en serif système `'Iowan Old Style','Palatino Linotype','Book Antiqua',Georgia,serif` ; texte en `system-ui` ; prix en chiffres tabulaires (`font-variant-numeric: tabular-nums`).
- **Signatures visuelles** : paliers de tendance = *tampons* (cadre double, légère rotation −2°, encre) ; prix = *étiquette* (coin cranté) ; carte = *pochette* (bord fin + reflet diagonal discret, tilt léger au toucher si `prefers-reduced-motion` non actif) ; icônes = SVG inline trait 1.75px, coins arrondis légers ; micro-textes à voix humaine, en français (« Votre classeur », « Rien ici pour l'instant — ouvrez une pochette »).
- **Biais cognitifs utilisés (avec garde-fous éthiques : pas de fausse urgence, pas de dark pattern, pas de pression sociale)** :
  | Biais / loi | Application |
  |---|---|
  | Effet de dotation | « Ma vitrine » : valeur et fierté de ce qu'on possède d'abord |
  | Goal-gradient + Zeigarnik | Barres de complétion d'extension ; mise en avant des « 3 dernières cartes manquantes » |
  | Peak-end | Moment de célébration au résultat de scan ; fin de session avec récap (« +3 cartes, +12 € ») |
  | Loi de Hick / Miller | 5 onglets max ; divulgation progressive ; listes groupées par 5–7 |
  | Von Restorff | UNE action primaire accentuée (or) par écran |
  | Ancrage | Toujours montrer coût d'achat ↔ valeur ↔ plage de stress côte à côte |
  | Loi de Fitts / zone du pouce | Actions principales en bas ; bouton Scan central surélevé |
  | Effet de position (serial position) | Collection en 1er, Scan au centre, Réglages en dernier |
  | Loi de Jakob | Barre d'onglets basse, feuille modale qui monte du bas, geste retour familiers |
  | Effet d'esthétique-utilité, effet de défaut | Défauts FR / EUR / Near Mint ; thème clair par défaut selon l'OS |
  | Effet IKEA | Personnalisation des classeurs (nom, couleur de tranche) |
- Respecter `prefers-reduced-motion`, cibles ≥ 44 px, safe-areas, 16 px sur champs (acquis V11.5 à conserver).

## 4. Scan « façon Pokédex » (spécification IHM)
Plein écran caméra arrière. Réticule aux 4 coins (ratio carte 63×88) ; niveau gyroscopique discret ; ligne de balayage animée ; **capture automatique** quand l'image est stable (+ bouton manuel) ; vibration/son optionnels.
Résultat = **fiche d'entrée** qui monte du bas : visuel de la carte (ou silhouette si inconnu), nom, extension/numéro, rareté, langue, finition, cote Cardmarket FR (masquée en mode enfant), bouton primaire « Ajouter au classeur » (doublon détecté → « +1 exemplaire »), secondaire « Analyser l'état ». Moment de célébration court (sans bloquer).
**Analyse de l'état** : 2 photos (recto/verso) → centrage G/D H/B mesuré (acquis V11.5) + sous-notes **coins, bords, surface** + **note théorique en fourchette** → écran de synthèse → **bouton « Télécharger le PDF »**.
**PDF** (généré 100 % côté client, sans librairie externe : mini-écrivain PDF en JS, JPEG embarqués, police standard Helvetica/WinAnsi) : identité carte, date, photos recto/verso avec repères de centrage, ratios, sous-notes, note théorique (fourchette + valeur centrale), contexte de cote (EUR + date + source), méthodologie, limites et disclaimer, numéro d'analyse. Doit s'ouvrir dans Acrobat/Chrome/mobile.
Contrat JS (fichiers `tcg_pdf.js`, `tcg_scan.js`, `tcg_grading.js`) :
```
window.TCGScan.open({ mode: 'normal'|'kid', onAdded: fn(card) })   // ouvre le scan plein écran
window.TCGScan.analyzeCondition(card)                              // lance l'analyse état + PDF
window.TCGPdf.buildAnalysisPdf(report) -> Blob                      // report = objet documenté dans tcg_pdf.js
```

## 5. Mode enfant
Profil `kind='kid'` (créé avec **code parent** obligatoire). Accueil = « Mon album » (classeur façon Pokédex : cartes en pochettes, silhouettes pour les manquantes d'une extension, progression, félicitations). Onglets : **Album, Scanner, Recherche (par nom/extension, résultats sans prix)**. Gros boutons, vocabulaire simple, aucun chiffre financier, aucune analyse/projection, aucun lien externe, pas de réglages/export. Sortie du mode : question parent (code parent). Côté serveur : `switch_profile` hors profil `kid` exige `parent_pin` ; endpoints d'analyse/export/shop refusent quand le profil actif est `kid` (défense en profondeur, pas seulement UI).

## 6. Parité fonctionnelle vs Pokéitem (voir `docs/COMPARATIF_POKEITEM.md`)
À livrer en V12 : classeurs à 3 modes (**Pokédex / Extension complète / Vitrine**) ; statut **vendu** + plus-value réalisée ; **doublons** (liste dédiée) ; wishlist (= « à surveiller » existant, à mieux exposer) ; **affichage multi-devises** (EUR, USD, GBP, CHF — conversion via taux BCE déjà présents) ; visuels scellés fiables ; plus-value (acquise V11.5). Hors périmètre volontaire : réseau social, marketplace, annuaire de boutiques, XP/saisons (charge de modération/juridique, hors cœur ; remplacé par badges de complétion sobres). À planifier : scan de slabs (étiquette), scan de page de classeur, widgets (Phase mobile).

## 7. Potentiel d'une carte — exigence « vraiment bon »
1. **Décomposer** le potentiel en facteurs lisibles (tendance de prix, régime de volatilité, rappel vers moyenne, accord inter-sources Cardmarket/TCGplayer, ancienneté de l'extension pour les scellés, rareté déclarée) avec leur contribution en points de % ; chaque facteur a une icône/phrase humaine (« Pourquoi cette tendance ? »).
2. **Fiabilité observée** : exploiter `forecast_journal` (journal immuable) → pour chaque prévision arrivée à échéance (6 mois / 1 an), comparer prix réalisé vs projeté ; publier par palier et horizon : taux de bonne direction, erreur médiane, Brier si probabilité, **avec n** et un message « pas assez de recul » si n < 30. Écran « Notre fiabilité » honnête.
3. **Badge de confiance** (densité des données + accord des sources + fiabilité observée du palier) : `Solide / Correct / Fragile`.
4. Toujours afficher **net de frais** (acquis) et **plage de stress**.
Propositions volontairement légères (ne pas surcharger) : (a) fiabilité observée visible ; (b) « Faut-il grader ? » = comparateur simple (frais saisis par l'utilisateur × fourchette de note) — à planifier ; (c) alertes locales sur favoris (opt-in) — Phase mobile.

## 8. Scellés sans visuel (bug signalé par l'utilisateur)
Investiguer la cause (URL manquante pour les produits TCGCSV/TickerMint ? `UNIVERSE_CATALOG` sans `img` ? résolveur d'image côté UI ignorant `product_kind='sealed'` ?). Corriger côté données si une source licite fournit l'image ; sinon fallback **SVG générique par type** (booster, étui/ETB, display, coffret, tin, deck) avec nom + extension en légende. Jamais de case vide.

## 9. Répartition des fichiers par lot (une seule main par fichier)
| Lot | Propriétaire exclusif de |
|---|---|
| **BACKEND** | `tcg_store.py`, `tcg_bridge.py`, `tcg_quant.py`, `tcg_warehouse.py`, `tcg_directory.py`, `tcg_validation.py`, `auditer_statistiques.py`, `test_quant_corrections.py`, nouveau `test_v12_backend.py` |
| **SCAN** | `tcg_grading.js`, nouveaux `tcg_scan.js`, `tcg_pdf.js`, `tests/test_scan_pdf.py` (ou `.js`) |
| **UI** | `tcg_ui.html`, `tcg_server.py` (dont `V11_UI_PATCH` et `build_html_ui` qui doit injecter, **dans cet ordre et s'ils existent** : `tcg_pdf.js`, `tcg_scan.js`, `tcg_grading.js`), `browser_regression.py`, `test_regression.py` |
Les demandes inter-lots se font par message au parent ou par entrée dans `docs/STATUS_<lot>.md` section « Demandes ».

## 10. Contrat backend ↔ UI (à respecter exactement)
- `profiles[].kind ∈ {'personal','investment','kid'}` ; `create_profile(name, avatar, kind, pin)` : `kind='kid'` exige un `pin` (code parent).
- `switch_profile(pid, pin='', parent_pin='')` : quitter un profil `kid` exige `parent_pin` valide.
- `snapshot()` : chaque item expose `status ∈ {'owned','sold','watch'}` (ou `record_kind` existant + `sold_at`, `sold_price`), `realized_pnl` pour les vendus, `duplicates` (liste d'`identity` avec quantité > 1) ; agrégats `realized_total`.
- `mark_sold(entry_id, price, date=None)` ; `list_duplicates()`.
- `api('display_currency', 'EUR'|'USD'|'GBP'|'CHF')` → persisté ; les montants restent stockés en EUR ; l'UI convertit via `fx` fourni par `get_fx()` → `{base:'EUR', rates:{USD,GBP,CHF}, date, is_fallback}`.
- `get_potential_explain(identity_or_card, horizon)` → `{factors:[{key,label,points,detail}], confidence:'solide'|'correct'|'fragile', reliability:{n,hit_rate,median_error,enough:bool}}`.
- `get_reliability()` → tableau par palier/horizon (voir §7).
- `sealed_image(card)` → `{url|None, kind:'booster'|'etb'|'display'|'box'|'tin'|'deck'|'other'}`.
- En profil `kid` : `start_market`, `export_json_payload`, `import_json_payload`, `open_shop`, `shopping_links`, `get_history` → erreur `{__error__:'Indisponible en mode enfant'}`.

## 11. Protocole de recette (après les 3 lots)
1. Tests Python verts (`test_regression`, `test_quant_corrections`, `test_v12_backend`, tests scan/PDF).
2. Validation navigateur headless desktop 1440×900 + mobile 390×844 et 375×812 : zéro erreur JS, zéro débordement horizontal, cibles ≥ 44 px.
3. **Tests « collectionneur »** par univers (Pokémon, Magic, Yu-Gi-Oh!, Lorcana, One Piece) + enfant → `docs/RAPPORT_ETONNEMENT.md`.
4. **Audit UI/UX final** (dont scellés avec visuels) → `docs/AUDIT_UIUX_V12.md`.
5. Corrections prioritaires des constats critiques, puis `README.md` + `RAPPORT_DE_VALIDATION.md` mis à jour.

## 12. Reste à faire après V12 (hors périmètre de cette session)
Pipeline ETL + CDN (snapshots), client mobile (Capacitor/React Native), SQLCipher/Keychain, IAP, scan slab & page de classeur, widgets, alertes locales, comptes Stores. Voir `TCG_Quant_OS_V11_5_Corrections` bilan et `synthese_audit_et_plan_directeur.md` (artefacts conversation 295bffec…).
