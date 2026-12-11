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
