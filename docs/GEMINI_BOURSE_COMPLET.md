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

---

## ANNEXE A — `tcg_trade.js` COMPLET (code actuel)

```javascript
// ═══════════════════════════════════════════════════════════════════════════
// TCG QUANT V12.5 — Bourse d'Échange Tricolore (Vert / Jaune / Rouge)
// Extrait de tcg_ui.html pour maintenance/evolution isolee.
// Charge apres tcg_watch.js (meme ordre strict dans tcg_server.py et build_mobile_www.py).
// Dependances partagees lues dans la portee globale du script inline :
//   $, data, esc, fmtMoney, normalize, smartMatchScore, toast, navigate, api,
//   renderUnifiedThreeCardPreview, openScannerForSearchOrAdd, CURATED_MARKET_FALLBACK_SERIES,
//   itemPriceEur, itemTrendPct (helpers partages restes dans tcg_ui.html)
// ═══════════════════════════════════════════════════════════════════════════
let tradeCatalogDismissedSig = '';

const tradeState = { giveIds: [], getIds: [], customPool: {} };

window.addCardToTrade = function addCardToTrade(card, side = 'get', shouldNavigate = false) {
  if (!card) return;
  const cleanSide = side === 'give' ? 'give' : 'get';
  const arr = cleanSide === 'give' ? tradeState.giveIds : tradeState.getIds;
  if (arr.length >= 1 && window.TCGPro && !window.TCGPro.requireFeature('multi_lot_trade')) return;
  let tid = card.entry_id ? String(card.entry_id) : '';
  if (!tid) {
    tid = 'tcat_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const px = Number(card.effective_price ?? card.cur_eur ?? card.price ?? 0) || 0;
    tradeState.customPool[tid] = {
      ...card,
      entry_id: tid,
      price: px,
      effective_price: px
    };
  }
  arr.push(tid);
  if (shouldNavigate) navigate('trade');
  refreshTradeSelectors();
  renderTradeVerdict();
  toast(`« ${card.full_name || 'Carte'} » ajoutée dans ${cleanSide === 'give' ? 'Ce que je cède' : 'Ce que je reçois'} !`);
};

function getTradeCatalogPool() {
  const items = (data && Array.isArray(data.items)) ? data.items.filter(c => c.status !== 'sold') : [];
  const marketRefs = (typeof CURATED_MARKET_FALLBACK_SERIES !== 'undefined' ? CURATED_MARKET_FALLBACK_SERIES : []).map((it, idx) => ({
    entry_id: `mkt_${idx}`,
    full_name: it.full_name,
    set_name: it.set_name,
    card_num: it.card_num,
    tcg: it.tcg,
    rarity: it.rarity,
    language: it.language,
    finish: it.finish,
    product_kind: it.product_kind,
    img: it.img,
    price: it.cur_eur,
    effective_price: it.cur_eur,
    potential_index: { potential: it.p1y, tier: it.p1y > 60 ? 'Exceptionnel' : (it.p1y >= 40 ? 'Fort' : (it.p1y >= 20 ? 'Moyen' : 'Faible')) },
    _isMarketRef: true
  }));
  return { items, marketRefs };
}

function findTradeCardById(id) {
  if (!id) return null;
  const s = String(id);
  if (tradeState.customPool && tradeState.customPool[s]) return tradeState.customPool[s];
  if (s.startsWith('custom:')) {
    const parts = s.split(':');
    const px = Number(parts[1] || 0);
    const nm = decodeURIComponent(parts.slice(2).join(':') || 'Carte libre');
    return { entry_id: s, full_name: nm, set_name: 'Saisie libre', card_num: '—', tcg: 'Pokemon', price: px, effective_price: px };
  }
  const { items, marketRefs } = getTradeCatalogPool();
  return items.find(x => String(x.entry_id) === s) || marketRefs.find(x => String(x.entry_id) === s) || null;
}

function syncTradeCatalogQuickPanel() {
  renderUnifiedThreeCardPreview({
    box: $('tradeCatalogQuickPanel'),
    qRaw: String($('tradeQuickSearch')?.value || '').trim(),
    gameFilter: $('tradeQuickGame')?.value || '',
    contextMode: 'trade',
    pinnedOpen: false,
    dismissedSig: tradeCatalogDismissedSig,
    onDismiss: sig => { tradeCatalogDismissedSig = sig; },
    tradeSide: $('tradeQuickSideSelect')?.value || 'get'
  });
}

function refreshTradeSelectors() {
  const giveSel = $('tradeGiveSelect'), getSel = $('tradeGetSelect');
  if (!giveSel || !getSel) return;
  const { items, marketRefs } = getTradeCatalogPool();
  const ownedList = items.filter(c => c.record_kind !== 'watch' && c.status !== 'sold');
  const wishList = items.filter(c => c.record_kind === 'watch' || c.status === 'watch');
  const prevGive = giveSel.value, prevGet = getSel.value;

  const ownedOpts = ownedList.map(c => `<option value="${c.entry_id}">[Mon classeur] ${esc(c.full_name || 'Carte')} (${fmtMoney(itemPriceEur(c))})</option>`).join('');
  const wishOpts = wishList.map(c => `<option value="${c.entry_id}">[Wishlist] ${esc(c.full_name || 'Carte')} (${fmtMoney(itemPriceEur(c))})</option>`).join('');
  const mktOpts = marketRefs.map(c => `<option value="${c.entry_id}">[Marché] ${esc(c.full_name)} · #${esc(c.card_num)} (${fmtMoney(itemPriceEur(c))})</option>`).join('');

  giveSel.innerHTML = (ownedOpts ? `<optgroup label="Mon Classeur">${ownedOpts}</optgroup>` : '') +
    `<optgroup label="Références du Marché">${mktOpts}</optgroup>`;
  getSel.innerHTML = (wishOpts ? `<optgroup label="Ma Wishlist">${wishOpts}</optgroup>` : '') +
    `<optgroup label="Références du Marché (Cibles d'échange)">${mktOpts}</optgroup>` +
    (ownedOpts ? `<optgroup label="Mon Classeur">${ownedOpts}</optgroup>` : '');

  const allValidIds = new Set([...items.map(c => String(c.entry_id)), ...marketRefs.map(c => String(c.entry_id))]);
  if (prevGive && allValidIds.has(prevGive)) giveSel.value = prevGive;
  if (prevGet && allValidIds.has(prevGet)) getSel.value = prevGet;
  else if (marketRefs.length > 0 && giveSel.value === getSel.value) {
    getSel.value = String(marketRefs[0].entry_id);
  }
  renderTradeVerdict();
}

function renderTradeLotCardHtml(c, side, idx) {
  const px = itemPriceEur(c);
  const tr = itemTrendPct(c);
  const imgSrc = (!window.__TCG_STORE_ZERO_HOTLINK__ && c.img && String(c.img).startsWith('https://')) ? c.img : getFallbackSvgForItem(c);
  return `
    <div class="list-row" style="padding:8px 10px;border-radius:10px;background:var(--panel2);border:1px solid var(--line);gap:10px;align-items:center">
      <img src="${esc(imgSrc)}" alt="" style="width:38px;height:52px;object-fit:contain;border-radius:5px;background:var(--panel);flex-shrink:0">
      <div style="min-width:0;flex:1">
        <div style="font-weight:800;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.full_name || 'Carte')}</div>
        <div class="small muted">${esc(c.set_name || '')} · #${esc(c.card_num || '—')}${tr ? ` · Scénario +${tr.toFixed(0)}%` : ''}</div>
      </div>
      <strong class="mono" style="font-size:13.5px">${fmtMoney(px)}</strong>
      <button type="button" data-rm-${side}="${idx}" class="ghost danger small" style="min-height:34px;min-width:34px;padding:4px 8px" aria-label="Retirer">✕</button>
    </div>`;
}

function renderTradeVerdict() {
  const panel = $('tradeAnalyzerPanel');
  if (!panel) return;
  const giveLot = tradeState.giveIds.map(findTradeCardById).filter(Boolean);
  const getLot = tradeState.getIds.map(findTradeCardById).filter(Boolean);
  const customGive = Math.max(0, Number(String($('tradeGiveCustomEur')?.value || '0').replace(',', '.')) || 0);
  const customGet = Math.max(0, Number(String($('tradeGetCustomEur')?.value || '0').replace(',', '.')) || 0);
  const modePct = Math.max(10, Math.min(100, Number($('tradeModeSelect')?.value || 100)));

  if ($('tradeGiveList')) {
    $('tradeGiveList').innerHTML = giveLot.length
      ? giveLot.map((c, idx) => renderTradeLotCardHtml(c, 'give', idx)).join('')
      : '<div class="small muted">Aucune carte dans le lot cédé.</div>';
    $('tradeGiveList').querySelectorAll('[data-rm-give]').forEach(b => b.onclick = () => {
      tradeState.giveIds.splice(Number(b.dataset.rmGive), 1);
      renderTradeVerdict();
    });
  }
  if ($('tradeGetList')) {
    $('tradeGetList').innerHTML = getLot.length
      ? getLot.map((c, idx) => renderTradeLotCardHtml(c, 'get', idx)).join('')
      : '<div class="small muted">Aucune carte dans le lot reçu.</div>';
    $('tradeGetList').querySelectorAll('[data-rm-get]').forEach(b => b.onclick = () => {
      tradeState.getIds.splice(Number(b.dataset.rmGet), 1);
      renderTradeVerdict();
    });
  }

  const giveRaw = giveLot.reduce((s, c) => s + itemPriceEur(c), 0) + customGive;
  const giveNet = giveRaw * (modePct / 100);
  const getLotVal = (tradeState.getIds.length || !customGet) ? getLot.reduce((s, c) => s + itemPriceEur(c), 0) : 0;
  const getTotal = getLotVal + customGet;
  const diff = getTotal - giveNet;
  const baseRef = Math.max(0.01, giveNet || getTotal || 1);
  const diffPct = (diff / baseRef) * 100;
  const avgTrend = arr => arr.length ? arr.reduce((s, c) => s + itemTrendPct(c), 0) / arr.length : 0;
  const tGive = avgTrend(giveLot), tGet = avgTrend(getLot);

  if ($('tradeGiveTotal')) $('tradeGiveTotal').textContent = fmtMoney(giveRaw) + (modePct < 100 ? ` → ${fmtMoney(giveNet)} (${modePct}%)` : '');
  if ($('tradeGetTotal')) $('tradeGetTotal').textContent = fmtMoney(getTotal);
  const vBox = $('tradeVerdictBox');
  if (!vBox) return;

  if (!giveLot.length && !getLot.length && !customGive && !customGet) {
    vBox.style.background = 'var(--panel2)';
    vBox.style.borderColor = 'var(--line)';
    vBox.style.color = 'var(--text)';
    vBox.innerHTML = '<p class="small muted" style="margin:0">Ajoutez des cartes aux lots « Je cède » et « Je reçois » pour obtenir le verdict d’équilibre.</p>';
    return;
  }

  // Feu tricolore : VERT (Gagnant > +3%), JAUNE (Équilibré ou perte légère entre -8% et +3%), ROUGE (Perdant < -8%)
  let statusTheme = null;
  if (diffPct > 3.0) {
    statusTheme = {
      bg: '#ecfdf5', border: '#10b981', text: '#065f46', badgeBg: '#059669',
      badge: 'BON DEAL · ÉCHANGE GAGNANT (VERT)',
      headline: `Vous gagnez +${fmtMoney(diff)} (+${diffPct.toFixed(1).replace('.', ',')} %) en valeur de réception`,
      advice: `La valeur des cartes reçues (${fmtMoney(getTotal)}) dépasse ce que vous cédez (${fmtMoney(giveNet)}).`
    };
  } else if (diffPct >= -8.0) {
    statusTheme = {
      bg: '#fffbeb', border: '#f59e0b', text: '#92400e', badgeBg: '#d97706',
      badge: 'DEAL ÉQUILIBRÉ · NEUTRE OU PERTE LÉGÈRE (JAUNE)',
      headline: Math.abs(diff) < 1 ? 'Échange parfaitement équilibré à la cote' : `Écart modéré de ${diff >= 0 ? '+' : ''}${fmtMoney(diff)} (${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1).replace('.', ',')} %)`,
      advice: diff < 0
        ? `Légère perte acceptable (${fmtMoney(Math.abs(diff))}) si vous consolidez plusieurs petites cartes vers une carte plus rare.`
        : 'Échange équitable entre collectionneurs.'
    };
  } else {
    statusTheme = {
      bg: '#fef2f2', border: '#ef4444', text: '#991b1b', badgeBg: '#dc2626',
      badge: 'MAUVAIS DEAL · ÉCHANGE PERDANT (ROUGE)',
      headline: `Attention : perte sèche de ${fmtMoney(Math.abs(diff))} (${diffPct.toFixed(1).replace('.', ',')} %)`,
      advice: `Demandez un complément (carte ou soulte de ${fmtMoney(Math.abs(diff))}) pour rééquilibrer l’échange.`
    };
  }

  vBox.style.background = statusTheme.bg;
  vBox.style.borderColor = statusTheme.border;
  vBox.style.color = statusTheme.text;
  vBox.innerHTML = `
    <div class="spread wrap" style="gap:10px;align-items:center">
      <div>
        <span style="display:inline-block;padding:4px 11px;border-radius:999px;background:${statusTheme.badgeBg};color:#fff;font-size:11.5px;font-weight:900;letter-spacing:0.6px">${esc(statusTheme.badge)}</span>
        <h3 style="margin:6px 0 2px;font-size:18px;color:${statusTheme.text}">${esc(statusTheme.headline)}</h3>
        <p class="small" style="margin:0;opacity:0.92">${esc(statusTheme.advice)}</p>
      </div>
      <div style="text-align:right" class="mono">
        <div class="small" style="font-weight:700">Scénario +1 an moyen</div>
        <div style="font-size:13px;font-weight:800">Cédé ${tGive >= 0 ? '+' : ''}${tGive.toFixed(1).replace('.', ',')}% vs Reçu ${tGet >= 0 ? '+' : ''}${tGet.toFixed(1).replace('.', ',')}%</div>
      </div>
    </div>
  `;
}

if ($('toggleTradeBtn')) {
  $('toggleTradeBtn').onclick = () => {
    const p = $('tradeAnalyzerPanel');
    if (p) p.hidden = false;
    navigate('trade');
    refreshTradeSelectors();
  };
}
if ($('tradeCloseBtn')) $('tradeCloseBtn').onclick = () => { if ($('tradeAnalyzerPanel')) $('tradeAnalyzerPanel').hidden = true; };
if ($('tradeClearLotsBtn')) {
  $('tradeClearLotsBtn').onclick = () => {
    tradeState.giveIds = []; tradeState.getIds = [];
    if ($('tradeGiveCustomEur')) $('tradeGiveCustomEur').value = '';
    if ($('tradeGetCustomEur')) $('tradeGetCustomEur').value = '';
    renderTradeVerdict();
  };
}
if ($('tradePresetDemoBtn')) {
  $('tradePresetDemoBtn').onclick = () => {
    const { marketRefs } = getTradeCatalogPool();
    const pick = (num, fbIdx) => (marketRefs.find(r => r.card_num === num) || marketRefs[fbIdx])?.entry_id;
    const g1 = pick('199/165', 8), g2 = pick('173/165', 16), t1 = pick('214/167', 9);
    tradeState.giveIds = [g1, g2].filter(Boolean);
    tradeState.getIds = [t1].filter(Boolean);
    renderTradeVerdict();
    toast('Exemple chargé : 2 cartes cédées (234 €) contre 1 carte reçue (265 €) → Deal Gagnant (Vert).');
  };
}
if ($('tradeGiveAddBtn')) {
  $('tradeGiveAddBtn').onclick = () => {
    if (tradeState.giveIds.length >= 1 && window.TCGPro && !window.TCGPro.requireFeature('multi_lot_trade')) return;
    const v = $('tradeGiveSelect')?.value;
    if (v) {
      if (!tradeState.giveIds.length) tradeState.giveIds = [v];
      else tradeState.giveIds.push(v);
      renderTradeVerdict();
    }
  };
}
if ($('tradeGetAddBtn')) {
  $('tradeGetAddBtn').onclick = () => {
    if (tradeState.getIds.length >= 1 && window.TCGPro && !window.TCGPro.requireFeature('multi_lot_trade')) return;
    const v = $('tradeGetSelect')?.value;
    if (v) {
      if (!tradeState.getIds.length) tradeState.getIds = [v];
      else tradeState.getIds.push(v);
      renderTradeVerdict();
    }
  };
}
if ($('tradeGiveCustomAddBtn')) {
  $('tradeGiveCustomAddBtn').onclick = () => {
    if (tradeState.giveIds.length >= 1 && window.TCGPro && !window.TCGPro.requireFeature('multi_lot_trade')) return;
    const nm = ($('tradeGiveCustomName')?.value || '').trim() || 'Carte cédée';
    const px = Number($('tradeGiveCustomEur')?.value || 0);
    if (px > 0) {
      tradeState.giveIds.push(`custom:${px}:${encodeURIComponent(nm)}`);
      if ($('tradeGiveCustomName')) $('tradeGiveCustomName').value = '';
      if ($('tradeGiveCustomEur')) $('tradeGiveCustomEur').value = '';
      renderTradeVerdict();
    }
  };
}
function syncTradeMobileModePills() {
  const cur = String($('tradeModeSelect')?.value || '100');
  document.querySelectorAll('#tradeMobileTopStrip [data-tmode]').forEach(b => b.classList.toggle('active', b.dataset.tmode === cur));
}
let _tradePickSide = 'get';
let _tradePickTab = 'all';
function renderTradePickerSheetList() {
  const listEl = $('tcgTradePickerList');
  const customBox = $('tcgTradePickerCustomBox');
  if (!listEl) return;
  const isCustom = (_tradePickTab === 'custom');
  if (customBox) customBox.hidden = !isCustom;
  listEl.hidden = isCustom;
  if (isCustom) return;

  const { items, marketRefs } = getTradeCatalogPool();
  const ownedList = items.filter(c => c.record_kind !== 'watch' && c.status !== 'sold');
  let pool = _tradePickTab === 'owned' ? ownedList : (_tradePickTab === 'market' ? marketRefs : [...ownedList, ...marketRefs]);
  const q = ($('tcgTradePickerSearchInput')?.value || '').trim();
  if (q) {
    pool = pool
      .map(c => ({ c, sc: smartMatchScore(`${c.tcg || ''} ${c.full_name || ''} ${c.set_name || ''} ${c.card_num || ''}`, q) }))
      .filter(x => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .map(x => x.c);
  }
  const top = pool.slice(0, 24);
  if (!top.length) {
    listEl.innerHTML = '<p class="small muted" style="text-align:center;padding:12px">Aucune carte trouvée. Essayez le scanner ou un montant libre €.</p>';
    return;
  }
  listEl.innerHTML = top.map(c => {
    const px = itemPriceEur(c);
    const imgSrc = (!window.__TCG_STORE_ZERO_HOTLINK__ && c.img && String(c.img).startsWith('https://')) ? c.img : getFallbackSvgForItem(c);
    return `
      <button type="button" class="binder-pick-row" data-tp-id="${esc(String(c.entry_id))}" style="min-height:52px;padding:8px 10px">
        <div class="flex" style="gap:9px;min-width:0;flex:1">
          <img src="${esc(imgSrc)}" alt="" style="width:32px;height:44px;object-fit:contain;border-radius:4px;background:var(--panel);flex-shrink:0">
          <div style="min-width:0;text-align:left">
            <div style="font-weight:800;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.full_name || 'Carte')}</div>
            <div class="small muted">${esc(c.set_name || '')} · #${esc(c.card_num || '—')}</div>
          </div>
        </div>
        <strong class="mono" style="font-size:13px;color:var(--accent)">${fmtMoney(px)}</strong>
      </button>`;
  }).join('');
  listEl.querySelectorAll('[data-tp-id]').forEach(b => b.onclick = () => {
    const id = b.dataset.tpId;
    const targetArr = _tradePickSide === 'give' ? tradeState.giveIds : tradeState.getIds;
    if (targetArr.length >= 1 && window.TCGPro && !window.TCGPro.requireFeature('multi_lot_trade')) return;
    targetArr.push(id);
    if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true;
    renderTradeVerdict();
    toast(`${_tradePickSide === 'give' ? 'Ajoutée à Je cède' : 'Ajoutée à Je reçois'}.`);
  });
}
function openTradePickerSheet(side) {
  _tradePickSide = side === 'give' ? 'give' : 'get';
  _tradePickTab = side === 'give' ? 'owned' : 'all';
  if ($('tcgTradePickerTitle')) $('tcgTradePickerTitle').textContent = side === 'give' ? 'Ajouter : Ce que je cède' : 'Ajouter : Ce que je reçois';
  if ($('tcgTradePickerSearchInput')) $('tcgTradePickerSearchInput').value = '';
  document.querySelectorAll('#tcgTradePickerTabs [data-tp-tab]').forEach(t => t.classList.toggle('active', t.dataset.tpTab === _tradePickTab));
  renderTradePickerSheetList();
  if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = false;
}
document.querySelectorAll('[data-trade-pick]').forEach(b => b.onclick = () => openTradePickerSheet(b.dataset.tradePick));
document.querySelectorAll('#tradeMobileTopStrip [data-tmode]').forEach(b => {
  b.onclick = () => {
    if ($('tradeModeSelect')) $('tradeModeSelect').value = b.dataset.tmode;
    syncTradeMobileModePills();
    renderTradeVerdict();
  };
});
if ($('tradeMobileDemoBtn')) $('tradeMobileDemoBtn').onclick = () => $('tradePresetDemoBtn')?.click();
if ($('tradeMobileClearBtn')) $('tradeMobileClearBtn').onclick = () => $('tradeClearLotsBtn')?.click();
if ($('tcgTradePickerCloseBtn')) $('tcgTradePickerCloseBtn').onclick = () => { if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true; };
if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').onclick = e => { if (e.target === $('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true; };
if ($('tcgTradePickerSearchInput')) $('tcgTradePickerSearchInput').oninput = renderTradePickerSheetList;
document.querySelectorAll('#tcgTradePickerTabs [data-tp-tab]').forEach(t => {
  t.onclick = () => {
    _tradePickTab = t.dataset.tpTab;
    document.querySelectorAll('#tcgTradePickerTabs [data-tp-tab]').forEach(x => x.classList.toggle('active', x === t));
    renderTradePickerSheetList();
  };
});
if ($('tcgTradePickerScanBtn')) {
  $('tcgTradePickerScanBtn').onclick = () => {
    if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true;
    openScannerForSearchOrAdd($('tradeQuickSearch'), () => syncTradeCatalogQuickPanel());
  };
}
if ($('tcgTradePickerCustomAddBtn')) {
  $('tcgTradePickerCustomAddBtn').onclick = () => {
    const targetArr = _tradePickSide === 'give' ? tradeState.giveIds : tradeState.getIds;
    if (targetArr.length >= 1 && window.TCGPro && !window.TCGPro.requireFeature('multi_lot_trade')) return;
    const nm = ($('tcgTradePickerCustomName')?.value || '').trim() || (_tradePickSide === 'give' ? 'Carte cédée' : 'Carte reçue');
    const px = Number($('tcgTradePickerCustomEur')?.value || 0);
    if (px > 0) {
      targetArr.push(`custom:${px}:${encodeURIComponent(nm)}`);
      if ($('tcgTradePickerCustomName')) $('tcgTradePickerCustomName').value = '';
      if ($('tcgTradePickerCustomEur')) $('tcgTradePickerCustomEur').value = '';
      if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true;
      renderTradeVerdict();
    }
  };
}
if ($('tradeGetCustomAddBtn')) {
  $('tradeGetCustomAddBtn').onclick = () => {
    if (tradeState.getIds.length >= 1 && window.TCGPro && !window.TCGPro.requireFeature('multi_lot_trade')) return;
    const nm = ($('tradeGetCustomName')?.value || '').trim() || 'Carte reçue';
    const px = Number($('tradeGetCustomEur')?.value || 0);
    if (px > 0) {
      tradeState.getIds.push(`custom:${px}:${encodeURIComponent(nm)}`);
      if ($('tradeGetCustomName')) $('tradeGetCustomName').value = '';
      if ($('tradeGetCustomEur')) $('tradeGetCustomEur').value = '';
      renderTradeVerdict();
    }
  };
}

if ($('tradeQuickSearch')) $('tradeQuickSearch').oninput = () => { tradeCatalogDismissedSig = ''; syncTradeCatalogQuickPanel(); };
if ($('tradeQuickGame')) $('tradeQuickGame').onchange = syncTradeCatalogQuickPanel;
if ($('tradeQuickSideSelect')) $('tradeQuickSideSelect').onchange = syncTradeCatalogQuickPanel;

['tradeModeSelect', 'tradeGiveSelect', 'tradeGetSelect', 'tradeGiveCustomEur', 'tradeGetCustomEur'].forEach(id => {
  const el = $(id);
  if (el) {
    el.onchange = renderTradeVerdict;
    el.oninput = renderTradeVerdict;
  }
});

// Exports globaux (utilises par renderAll / navigate avec gardes typeof)
window.refreshTradeSelectors = refreshTradeSelectors;
window.renderTradeVerdict = renderTradeVerdict;
```

---

## ANNEXE B — Markup de la vue `<section data-view="trade">` (extrait de tcg_ui.html)

```html
<section data-view="trade" hidden>
    <div class="spread wrap" style="margin-bottom:14px">
      <div>
        <p class="eyebrow">COMPARATEUR D’ÉCHANGE PAIR-À-PAIR &amp; SALONS TCG</p>
        <h1>Bourse d’échange</h1>
        <p class="small muted">Comparez la valeur d’une ou plusieurs cartes cédées face à une ou plusieurs cartes reçues : verdict instantané en <strong>Vert (Gagnant)</strong>, <strong>Jaune (Équilibré)</strong> ou <strong>Rouge (Perdant)</strong>.</p>
      </div>
      <div class="flex wrap" style="gap:8px;align-items:center">
        <select id="tradeModeSelect" style="font-size:15px;min-height:44px;font-weight:750">
          <option value="100" selected>Échange entre collectionneurs (100% cote)</option>
          <option value="88">Lot Salon / Tournoi (88%)</option>
          <option value="85">Reprise boutique (85%)</option>
          <option value="80">Rachat cash rapide (80%)</option>
        </select>
        <button type="button" id="tradePresetDemoBtn" class="ghost small" style="min-height:44px">Exemple de deal</button>
        <button type="button" id="tradeClearLotsBtn" style="min-height:44px">Vider l’échange</button>
        <button type="button" id="tradeCloseBtn" hidden>✕</button>
      </div>
    </div>

    <div class="panel stack trade-legacy-search-card" style="margin-bottom:14px;padding:12px 14px;border-color:color-mix(in srgb,var(--accent) 45%,var(--line))">
      <div class="toolbar" style="margin:0">
        <input id="tradeQuickSearch" class="search" enterkeyhint="search" placeholder="Rechercher une carte pour l’échange (pré-résultat 3 max, sinon Catalogue complet)…">
        <select id="tradeQuickGame" style="min-height:42px">
          <option value="">Tous univers (12)</option>
          <option value="Pokemon">Pokémon</option>
          <option value="One Piece">One Piece</option>
          <option value="Yu-Gi-Oh!">Yu-Gi-Oh!</option>
          <option value="MTG">Magic: The Gathering</option>
          <option value="Lorcana">Disney Lorcana</option>
          <option value="Star Wars">Star Wars: Unlimited</option>
          <option value="Altered">Altered</option>
          <option value="Dragon Ball">Dragon Ball Fusion World</option>
          <option value="Flesh and Blood">Flesh &amp; Blood</option>
          <option value="Digimon">Digimon Card Game</option>
          <option value="MLP">My Little Pony (Kayou)</option>
          <option value="Riftbound">Riftbound (League of Legends)</option>
        </select>
        <select id="tradeQuickSideSelect" style="min-height:42px;font-weight:750" title="Lot cible pour l'ajout rapide">
          <option value="get" selected>Ajouter dans : Ce que je reçois</option>
          <option value="give">Ajouter dans : Ce que je cède</option>
        </select>
        <button type="button" class="primary small" id="tradeScanSearchBtn" style="min-height:42px" title="Scanner une carte pour l'ajouter à l'échange">
          <svg class="svg-ic sm"><use href="#i-scan"/></svg> Scanner
        </button>
      </div>
      <div id="tradeCatalogQuickPanel" class="classeur-catalog-box" style="margin:8px 0 0;border-radius:10px" hidden></div>
    </div>

    <div id="tradeAnalyzerPanel" class="stack" style="gap:14px">
      <div id="tradeMobileTopStrip" class="omni-chip-strip mobile-app-only" style="padding:0 0 2px" role="group" aria-label="Mode et actions d'échange">
        <button type="button" data-tmode="100" class="active">100% Cote</button>
        <button type="button" data-tmode="88">88% Salon</button>
        <button type="button" data-tmode="85">85% Boutique</button>
        <button type="button" data-tmode="80">80% Cash</button>
        <button type="button" id="tradeMobileMatchBtn" style="background:linear-gradient(180deg,#A78BFA,#7C3AED);color:#FFF;border-color:#7C3AED;font-weight:800">🤝 Match QR</button>
        <button type="button" id="tradeMobileDemoBtn">⚡ Démo</button>
        <button type="button" id="tradeMobileClearBtn">Vider</button>
      </div>
      <!-- BANDEAU VERDICT FEU TRICOLORE (VERT / JAUNE / ROUGE) -->
      <div id="tradeVerdictBox" class="panel" style="padding:16px 18px;border-width:2px;transition:all .2s ease"></div>

      <div class="trade-arena-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:16px">
        <!-- CÔTÉ GAUCHE : CE QUE JE CÈDE -->
        <div class="panel stack trade-side-col" style="padding:16px;border-top:4px solid var(--brass)">
          <div class="spread">
            <div>
              <span class="eyebrow">LOT 1 · SORTANT</span>
              <h2 style="margin:2px 0">Ce que je cède</h2>
            </div>
            <strong id="tradeGiveTotal" class="mono" style="font-size:20px">0,00 €</strong>
          </div>
          <button type="button" class="primary mobile-app-only trade-side-add-btn" data-trade-pick="give">+ Ajouter</button>
          <div class="flex wrap trade-legacy-picker" style="gap:6px">
            <select id="tradeGiveSelect" style="flex:1;min-width:180px;font-size:14.5px;min-height:44px"></select>
            <button type="button" id="tradeGiveAddBtn" class="primary" style="min-height:44px">+ Ajouter au lot</button>
          </div>
          <div class="flex wrap trade-legacy-picker" style="gap:6px;align-items:center">
            <input id="tradeGiveCustomName" type="text" placeholder="Ou nom de carte libre…" style="flex:1;min-width:130px;min-height:38px;padding:6px 10px">
            <input id="tradeGiveCustomEur" type="number" inputmode="decimal" step="0.5" min="0" placeholder="Prix €" style="width:95px;min-height:38px;padding:6px 10px">
            <button type="button" id="tradeGiveCustomAddBtn" class="small" style="min-height:38px">+ Libre</button>
          </div>
          <div id="tradeGiveList" class="stack" style="gap:8px;min-height:80px"></div>
        </div>

        <!-- CÔTÉ DROIT : CE QUE JE REÇOIS -->
        <div class="panel stack trade-side-col" style="padding:16px;border-top:4px solid var(--accent)">
          <div class="spread">
            <div>
              <span class="eyebrow">LOT 2 · ENTRANT</span>
              <h2 style="margin:2px 0">Ce que je reçois</h2>
            </div>
            <strong id="tradeGetTotal" class="mono" style="font-size:20px">0,00 €</strong>
          </div>
          <button type="button" class="primary mobile-app-only trade-side-add-btn" data-trade-pick="get">+ Ajouter</button>
          <div class="flex wrap trade-legacy-picker" style="gap:6px">
            <select id="tradeGetSelect" style="flex:1;min-width:180px;font-size:14.5px;min-height:44px"></select>
            <button type="button" id="tradeGetAddBtn" class="primary" style="min-height:44px">+ Ajouter au lot</button>
          </div>
          <div class="flex wrap trade-legacy-picker" style="gap:6px;align-items:center">
            <input id="tradeGetCustomName" type="text" placeholder="Ou carte proposée / soulte…" style="flex:1;min-width:130px;min-height:38px;padding:6px 10px">
            <input id="tradeGetCustomEur" type="number" inputmode="decimal" step="0.5" min="0" placeholder="Prix €" style="width:95px;min-height:38px;padding:6px 10px">
            <button type="button" id="tradeGetCustomAddBtn" class="small" style="min-height:38px">+ Libre</button>
          </div>
          <div id="tradeGetList" class="stack" style="gap:8px;min-height:80px"></div>
        </div>
      </div>
    </div>
  </section>
```

---

## ANNEXE C — Markup de la picker sheet `#tcgTradePickerSheet` (extrait de tcg_ui.html)

```html
<div id="tcgTradePickerSheet" class="confirm-modal" hidden role="dialog" aria-modal="true" aria-labelledby="tcgTradePickerTitle">
  <div class="confirm-box binder-sheet-box stack" style="text-align:left;width:min(480px,100%);gap:10px">
    <div class="binder-sheet-handle" aria-hidden="true"></div>
    <div class="spread">
      <div>
        <p class="eyebrow" style="color:var(--accent)" id="tcgTradePickerEyebrow">ARENA ÉCHANGE</p>
        <h3 id="tcgTradePickerTitle" style="margin:2px 0">Ajouter une carte</h3>
      </div>
      <button type="button" id="tcgTradePickerCloseBtn" class="ghost small" style="min-height:38px;min-width:38px;border-radius:10px" aria-label="Fermer">✕</button>
    </div>
    <div class="flex" style="gap:6px;flex-wrap:nowrap">
      <input id="tcgTradePickerSearchInput" class="search" enterkeyhint="search" placeholder="Nom, #numéro ou set…" style="flex:1;min-width:0;height:40px!important;min-height:40px!important;border-radius:12px!important">
      <button type="button" id="tcgTradePickerScanBtn" class="primary small" style="height:40px!important;min-height:40px!important;border-radius:12px!important;padding:0 12px;flex-shrink:0"><svg class="svg-ic sm"><use href="#i-scan"/></svg></button>
    </div>
    <div id="tcgTradePickerTabs" class="omni-chip-strip" style="padding:2px 0">
      <button type="button" data-tp-tab="all" class="active">Tout</button>
      <button type="button" data-tp-tab="owned">Mon Classeur</button>
      <button type="button" data-tp-tab="market">Catalogue</button>
      <button type="button" data-tp-tab="custom">+ Montant €</button>
    </div>
    <div id="tcgTradePickerCustomBox" class="stack" style="gap:8px" hidden>
      <input id="tcgTradePickerCustomName" placeholder="Nom de carte ou soulte (ex : Cash)" style="min-height:42px;border-radius:11px">
      <input id="tcgTradePickerCustomEur" type="number" inputmode="decimal" step="0.5" min="0" placeholder="Valeur en EUR" style="min-height:42px;border-radius:11px">
      <button type="button" id="tcgTradePickerCustomAddBtn" class="primary" style="min-height:44px;border-radius:12px;font-weight:800">Ajouter au lot</button>
    </div>
    <div id="tcgTradePickerList" class="stack" style="gap:6px;max-height:46vh;overflow-y:auto"></div>
  </div>
</div>
```

---

_Rappel : si ton evolution modifie le markup, precise bien que les changements HTML vont dans `tcg_ui.html` et les changements de logique dans `tcg_trade.js`. Les fichiers sont en CRLF._
