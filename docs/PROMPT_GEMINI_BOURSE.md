# Kit de contexte Gemini — Bourse d'échange TCG Quant V12

> **Mode d'emploi** : copie l'intégralité de ce document dans Gemini, puis ajoute
> à la fin, dans la section « ÉVOLUTION DEMANDÉE », la description de ce que tu veux.
> Tout le reste est le contexte technique dont Gemini a besoin pour ne pas casser le projet.

---

## CONTEXTE PROJET

Tu interviens sur **TCG Quant V12**, une application de collection TCG (Pokémon, One Piece,
Lorcana, Magic, Yu-Gi-Oh!) — version PC servie par `tcg_server.py` et application mobile
Capacitor 6 (Android/iOS) dont le bundle est assemblé par `mobile_store/build_mobile_www.py`.

Racine du repo : `C:\Users\Parents Serri\Desktop\TCG_Analyzer\nouvelle version\TCG_Quant_V12`

### Architecture de chargement JS — critique à comprendre

- `tcg_ui.html` (~1,68 Mo) contient tout le markup HTML/CSS + le script inline principal
  (état global `data`, helpers `$`, `esc`, `fmtMoney`, `normalize`, `smartMatchScore`,
  `toast`, `navigate`, `api`, `renderAll`, `renderUnifiedThreeCardPreview`…).
- Les modules métier sont des fichiers JS **externes chargés APRÈS le script inline**,
  dans cet ordre strict : `tcg_pdf.js`, `tcg_sealed.js`, `tcg_scan.js`, `tcg_grading.js`,
  `tcg_watch.js`, **`tcg_trade.js`**, puis un patch UI final.
  - Version PC : `tcg_server.py` inline leur contenu dans des balises `<script>` à la volée.
  - Version mobile : `build_mobile_www.py` copie les fichiers dans `mobile_store/www/` et
    injecte `<script src="./tcg_*.js">` avant `</body>`.
- Conséquence : tout symbole top-level du script inline est accessible dans `tcg_trade.js`
  (portée lexicale globale partagée). **L'inverse est vrai aussi mais seulement à runtime** :
  le code inline ne doit jamais référencer un symbole du module au moment du parsing initial
  sans garde `typeof x === 'function'`.

## LE MODULE : `tcg_trade.js` (~22 Ko, 800 lignes)

Toute la logique de la Bourse d'échange vit dans ce fichier. **Le markup HTML de la vue
reste dans `tcg_ui.html`** (section `<section data-view="trade">` + la picker sheet
`#tcgTradePickerSheet`) — une évolution UI peut donc nécessiter d'éditer les deux fichiers.

### État et formats de données

```js
const tradeState = { giveIds: [], getIds: [], customPool: {} };
```

- `giveIds` / `getIds` : tableaux d'identifiants de cartes, dans 3 formats :
  - `entry_id` d'une carte de la collection (`data.items`)
  - `mkt_<n>` : référence du catalogue marché (`CURATED_MARKET_FALLBACK_SERIES`, global inline)
  - `custom:<prix>:<nomEncodéURIComponent>` : saisie libre montant+nom
  - `tcat_*` : carte ad hoc ajoutée via `addCardToTrade` (stockée dans `tradeState.customPool`)
- `let _tradePickSide = 'get'|'give'` et `let _tradePickTab = 'all'|'owned'|'market'|'custom'`
  pilotent la picker sheet.

### Verdict tricolore (cœur métier, `renderTradeVerdict`)

- `tradeModeSelect` applique une décote au lot cédé : 100 % (collectionneurs), 88 % (salon),
  85 % (reprise boutique), 80 % (rachat cash).
- `giveNet = (Σ prix cartes cédées + saisie libre) × modePct/100` ; `getTotal = Σ reçu`.
- `diffPct = (getTotal − giveNet) / giveNet × 100` :
  - **VERT** `diffPct > +3 %` — bon deal
  - **JAUNE** `−8 % ≤ diffPct ≤ +3 %` — équilibré/perte légère
  - **ROUGE** `diffPct < −8 %` — mauvais deal
- Les prix viennent de `itemPriceEur(c)` et les tendances de `itemTrendPct(c)` —
  **helpers partagés restés dans `tcg_ui.html`**, ne pas les redéfinir.
- Le ratio affiché est « honnête » : prix de cote référence, pas de promesse de revente.

### Exports globaux du module (contrat à préserver)

- `window.addCardToTrade(card, side, shouldNavigate)` — appelé depuis le scanner, la
  wishlist, le catalogue rapide et le marché (inline, hors module).
- `window.refreshTradeSelectors` / `window.renderTradeVerdict` — appelés par `renderAll()`
  et `navigate()` avec gardes `typeof`. **Toute évolution doit conserver ces noms.**

### Gating Pro

Le multi-lots (>1 carte par côté) est une feature Pro : pattern existant —
`if (arr.length >= 1 && window.TCGPro && !window.TCGPro.requireFeature('multi_lot_trade')) return;`
à respecter dans toute nouvelle voie d'ajout.

### Ids DOM manipulés (37)

`tradeAnalyzerPanel, tradeVerdictBox, tradeGiveList, tradeGetList, tradeGiveTotal,
tradeGetTotal, tradeModeSelect, tradeGiveSelect, tradeGetSelect, tradeGiveAddBtn,
tradeGetAddBtn, tradeGiveCustomAddBtn, tradeGetCustomAddBtn, tradeGiveCustomName/Eur,
tradeGetCustomName/Eur, tradeQuickSearch, tradeQuickGame, tradeQuickSideSelect,
tradeCatalogQuickPanel, tradePresetDemoBtn, tradeClearLotsBtn, tradeCloseBtn,
toggleTradeBtn, tradeMobileDemoBtn, tradeMobileClearBtn, tcgTradePickerSheet,
tcgTradePickerCloseBtn, tcgTradePickerSearchInput, tcgTradePickerScanBtn,
tcgTradePickerCustomAddBtn, tcgTradePickerCustomBox, tcgTradePickerCustomName/Eur,
tcgTradePickerTitle` + attributs `[data-trade-pick]`, `[data-tp-tab]`, `[data-tmode]`,
`[data-rm-give]`, `[data-rm-get]`.

### Hors scope du module (ne pas y toucher sans nécessité)

- **Affiche/QR match salon** : vit dans une closure imbriquée du script inline de
  `tcg_ui.html` (encode/décode les listes wish/trade en QR pour matcher en salon).
  Elle lit `tradeState` via garde `typeof` — fonctionne sans modification.
- **Wishlist** (`renderWishlistSection`, inline) — propose juste un bouton « ⇄ Échange ».

## RÈGLES STRICTES DU REPO

1. Fichiers sources en **CRLF** — ne jamais réécrire un fichier entier en LF.
2. `python`/`py`/`rg` ne marchent pas sur ce poste. Python :
   `C:\Users\Parents Serri\AppData\Local\Python\pythoncore-3.15-64\python.exe` (avec `-B`).
3. `npx.cmd`, jamais `npx`. Gradle exige `JAVA_HOME=C:\Users\Parents Serri\.jdks\temurin-17`.
4. Chaîne de rebuild mobile : `python -B mobile_store/build_mobile_www.py` puis
   `cd mobile_store && npx.cmd cap sync android` puis
   `powershell -ExecutionPolicy Bypass -File tools\scan_bench\rebuild_install.ps1`
   (compile l'APK, installe et relance sur emulator-5554).
5. **Aucune marque tierce de certification** (les 4 sigles P/B/C/P) dans le bundle mobile —
   le build échoue sinon. Parler de « gradation », jamais de marques.
6. Pas de secrets dans le repo, pas de push GitHub sans demande explicite.
7. Le JavaScript du shim mobile vit dans une chaîne Python non brute de
   `build_mobile_www.py` : doubler chaque antislash si tu y touches (évite d'y toucher).
8. Textes utilisateur en français, ton « cote de référence » honnête (pas de promesse
   financière).

## VALIDATION OBLIGATOIRE AVANT COMMIT

```powershell
node --check tcg_trade.js                    # syntaxe
python -B tools\scan_bench\check_js.py       # attendu : bad: 0
python -B test_regression.py                 # attendu : 39 réussis
python -B tools\scan_bench\bench_scan.py     # attendu : SCORE >= 15/16
python -B tools\scan_bench\probe_trade.py    # sonde émulateur : verdict, picker, zéro erreur JS
```

`probe_trade.py` pilote l'app réelle dans l'émulateur (playwright/CDP) : navigation vers la
vue, preset démo → verdict tricolore rendu, clear, ouverture picker. Si ton évolution ajoute
une feature visible, étends cette sonde plutôt que de la contourner.

## PIÈGES CONNUS

- Ne jamais déplacer `itemPriceEur`/`itemTrendPct` hors de l'inline (utilisés au premier
  rendu parse-time : risque TDZ).
- Les bindings du module s'exécutent au chargement du script (DOM déjà présent) — un nouvel
  élément de markup ajouté dans `tcg_ui.html` est bindable directement dans `tcg_trade.js`.
- `data` est réassigné globalement (`data = await api(...)`) : toujours lire la valeur
  courante, jamais la capturer.
- Le commit doit exclure : `tools/scan_bench/nn_v2.txt`,
  `mobile_store/www/catalog_snapshot_store.json` (bruit d'horodatage), `.wrangler/`.

---

## ÉVOLUTION DEMANDÉE

[ DÉCRIRE ICI L'ÉVOLUTION SOUHAITÉE — ex. : historique des échanges simulés,
comparaison multi-offres, export PDF du deal, mode négociation avec marge,
suggestion d'équilibrage automatique des lots… ]
