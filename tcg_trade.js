// ═══════════════════════════════════════════════════════════════════════════
// TCG QUANT V12.5 — Bourse d'Échange V5 (Multi-Lots 1⇄N / N⇄1 · Signature Océan & Holo)
// Direction artistique alignée sur l'écran Connexion TCG Quant :
//   - Hero Océan → Cobalt avec éventail de cartes holographiques + étoile ✦
//   - Feuille claire arrondie (24px) qui remonte sur le Hero
//   - Contrôle segmenté pur (#EEF2F7 + pilule blanche élevée) — totaux affichés 1 fois
//   - Zéro emoji dans l'UI : 100 % icônes vectorielles SVG trait fin (1.85px)
//   - CTA azur signature unique (bascule émeraude pour conclure) + boutons secondaires encadrés
// Module autonome remplaçant tcg_trade.js sans aucune retouche inline requise.
// Contrats préservés :
//   - tradeState.giveIds / getIds / customPool (lu par QR Match Salon inline)
//   - window.addCardToTrade / window.refreshTradeSelectors / window.renderTradeVerdict
//   - 37 IDs DOM + gating Pro multi_lot_trade + seuils tricolores (+3 % / -8 %)
//   - Rétro-compatible avec probe_trade.py, probe_trade_v2.py et probe_ux_v3.py
// ═══════════════════════════════════════════════════════════════════════════
let tradeCatalogDismissedSig = '';

const TRADE_DRAFT_KEY = 'tcg_trade_draft_v1';
const TRADE_HISTORY_KEY = 'tcg_trade_history_v1';

const TRADE_CONDITIONS = [
  { code: 'NM', label: 'Near Mint', mult: 1.00, cls: 'cond-nm' },
  { code: 'EX', label: 'Excellent', mult: 0.85, cls: 'cond-ex' },
  { code: 'GD', label: 'Good',      mult: 0.70, cls: 'cond-gd' },
  { code: 'PL', label: 'Played',    mult: 0.50, cls: 'cond-pl' }
];
const TRADE_COND_BY_CODE = Object.fromEntries(TRADE_CONDITIONS.map(c => [c.code, c]));
const TRADE_LANG_CYCLE = ['FR', 'EN', 'JP', 'DE', 'ES', 'IT'];

const CARDMARKET_GAME_SLUGS = {
  'Pokemon': 'Pokemon',
  'MTG': 'Magic',
  'Magic: The Gathering': 'Magic',
  'Yu-Gi-Oh!': 'YuGiOh',
  'One Piece': 'OnePiece',
  'Lorcana': 'Lorcana',
  'Digimon': 'Digimon',
  'Star Wars': 'StarWarsUnlimited',
  'Dragon Ball': 'DragonBallSuper',
  'Flesh and Blood': 'FleshAndBlood',
  'Altered': 'Altered'
};

// Icônes vectorielles SVG trait fin (zéro emoji dans l'interface)
const TRADE_ICONS = {
  more: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/></svg>',
  plus: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4.5 4.5L19 7.5"/></svg>',
  scan: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/></svg>',
  table: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="6" width="9" height="12" rx="2"/><rect x="11.5" y="6" width="9" height="12" rx="2"/></svg>',
  swap: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h12l-3-3M17 17H5l3 3"/></svg>',
  scale: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M7 20h10M5 8h14"/><path d="M5 8l-2 5h4l-2-5zM19 8l-2 5h4l-2-5z"/></svg>',
  cash: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9.5h.01M17.5 14.5h.01"/></svg>',
  percent: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 5L5 19"/><circle cx="7.5" cy="7.5" r="2"/><circle cx="16.5" cy="16.5" r="2"/></svg>',
  qr: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2v2h-2zM18 14h2v2h-2z"/></svg>',
  history: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>',
  sparkle: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 6.2L20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8L12 3z"/></svg>',
  heart: '<svg class="tq-tr-ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.5-9-9a5.2 5.2 0 0 1 9-3.3A5.2 5.2 0 0 1 21 11c-2 4.5-9 9-9 9z"/></svg>',
  trash: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
  copy: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  image: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-6 6-2.5-2.5L3 19"/></svg>',
  flip: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15.4-6.3L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.4 6.3L3 16"/><path d="M3 21v-5h5"/></svg>',
  lock: '<svg class="tq-tr-ic sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  external: '<svg class="tq-tr-ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5M19 5l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>',
  chevron: '<svg class="tq-tr-ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  close: '<svg class="tq-tr-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};

// Illustration signature TCG Quant (3 cartes en éventail + dégradé holo pastel + étoile ✦)
function tradeHoloFanSvg(sizeCls) {
  const uid = 'tqHolo_' + Math.random().toString(36).slice(2, 7);
  return `
    <svg class="${sizeCls || 'tq-tr-hero-fan'}" viewBox="0 0 132 108" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="${uid}" x1="20%" y1="6%" x2="82%" y2="96%">
          <stop offset="0%" stop-color="#FDE68A"/>
          <stop offset="48%" stop-color="#F9A8D4"/>
          <stop offset="100%" stop-color="#7DD3FC"/>
        </linearGradient>
      </defs>
      <g transform="rotate(-17 44 62)">
        <rect x="18" y="16" width="52" height="72" rx="9" fill="rgba(255,255,255,0.14)" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
      </g>
      <g transform="rotate(-5 62 56)">
        <rect x="38" y="13" width="52" height="72" rx="9" fill="rgba(255,255,255,0.22)" stroke="rgba(255,255,255,0.58)" stroke-width="1.5"/>
      </g>
      <g transform="rotate(10 82 54)">
        <rect x="57" y="14" width="54" height="74" rx="10" fill="url(#${uid})" stroke="rgba(255,255,255,0.92)" stroke-width="2"/>
        <path d="M84 41 L86.5 48.5 L94 51 L86.5 53.5 L84 61 L81.5 53.5 L74 51 L81.5 48.5 Z" fill="#FFFFFF"/>
      </g>
    </svg>`;
}

// Contrat préservé pour QR Match Salon & code inline : giveIds, getIds, customPool
const tradeState = {
  giveIds: [],
  getIds: [],
  customPool: {},
  giveMeta: [],
  getMeta: [],
  cashGiveEur: 0,
  cashGetEur: 0,
  ratePct: 100,
  rateSide: 'give',
  mobileSide: 'give',
  partnerName: ''
};

let _tradePickSide = 'get';
let _tradePickTab = 'all';
let _tradePickerDebounce = null;
let _tradeAsyncCache = { q: '', rows: [] };
let _tradeAsyncLoading = false;
let _tradeEditingLine = null;
let _tradePendingScanSide = null;
let _tradeFaceFlipped = false;
let _tradeChromeMounted = false;
let _tradeRateDrawerOpen = false;
let _tradeCashOpen = { give: false, get: false };
let _tradeLastSummary = null;
let _tradeLastRemovedSnapshot = null;

// ───────────────────────── Helpers & Données sûres ─────────────────────────

function tradeHaptic(kind) {
  if (window.TCGUi && typeof window.TCGUi.haptic === 'function') {
    window.TCGUi.haptic(kind || 'light');
    return;
  }
  try {
    if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate(14);
  } catch (e) {}
}

function tradeSafeFallbackImg(c) {
  if (!window.__TCG_STORE_ZERO_HOTLINK__ && c && c.img && String(c.img).startsWith('https://')) {
    return c.img;
  }
  if (typeof getFallbackSvgForItem === 'function') {
    try { return getFallbackSvgForItem(c); } catch (e) {}
  }
  const title = String((c && c.full_name) || 'Carte').slice(0, 18).replace(/[<>&"]/g, '');
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 126"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#034B72"/><stop offset="100%" stop-color="#1E40AF"/></linearGradient></defs><rect x="2" y="2" width="86" height="122" rx="9" fill="url(#g)" stroke="#7DD3FC" stroke-width="1.5"/><text x="45" y="66" text-anchor="middle" fill="#F8FAFC" font-size="9" font-family="sans-serif">${title}</text></svg>`
  );
}

function tradeFallbackSvgDataUri(c) {
  if (typeof getFallbackSvgForItem === 'function') {
    try {
      const s = getFallbackSvgForItem(c);
      if (s && String(s).startsWith('data:image/')) return s;
    } catch (e) {}
  }
  const title = String((c && c.full_name) || 'Carte').slice(0, 18).replace(/[<>&"]/g, '');
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 126"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#034B72"/><stop offset="100%" stop-color="#1E40AF"/></linearGradient></defs><rect x="2" y="2" width="86" height="122" rx="9" fill="url(#g)" stroke="#7DD3FC" stroke-width="1.5"/><text x="45" y="66" text-anchor="middle" fill="#F8FAFC" font-size="9" font-family="sans-serif">${title}</text></svg>`
  );
}

function tradeFindWishlistMatch(card) {
  if (!card) return null;
  const items = (typeof data !== 'undefined' && data && Array.isArray(data.items)) ? data.items : [];
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const cTcg = norm(card.tcg || 'Pokemon');
  const cName = norm(card.full_name || card.name || '');
  const cNum = norm(String(card.card_num || '').split('/')[0]);
  if (!cName && !cNum) return null;
  return items.find(it => {
    if (!it || (it.record_kind !== 'watch' && it.status !== 'watch')) return false;
    if (card.entry_id && String(it.entry_id) === String(card.entry_id)) return true;
    const iTcg = norm(it.tcg || 'Pokemon');
    if (cTcg && iTcg && cTcg !== iTcg) return false;
    const iName = norm(it.full_name || '');
    const iNum = norm(String(it.card_num || '').split('/')[0]);
    if (cNum && iNum && cNum === iNum && (!cName || !iName || iName.includes(cName.slice(0, 6)) || cName.includes(iName.slice(0, 6)))) return true;
    return Boolean(cName && iName && cName === iName);
  }) || null;
}

function tradeBuildCardmarketUrl(card) {
  const c = card || {};
  const slug = CARDMARKET_GAME_SLUGS[c.tcg] || 'Pokemon';
  const name = String(c.full_name || '').trim();
  const numHead = String(c.card_num || '').split('/')[0].replace(/[^a-z0-9-]/gi, '').trim();
  const q = [name, (numHead && numHead !== '—') ? numHead : ''].filter(Boolean).join(' ').trim();
  return `https://www.cardmarket.com/fr/${slug}/Products/Search?searchString=${encodeURIComponent(q || 'TCG')}`;
}

function tradeOpenExternalUrl(url) {
  if (!url || !String(url).startsWith('https://')) return;
  if (typeof api === 'function') {
    api('open_shop', url).catch(() => {
      try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (e) {}
    });
    return;
  }
  try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (e) {}
}

function tradeCanAddToSide(side) {
  const arr = side === 'give' ? tradeState.giveIds : tradeState.getIds;
  if (arr.length >= 1 && window.TCGPro && typeof window.TCGPro.requireFeature === 'function' && !window.TCGPro.requireFeature('multi_lot_trade')) {
    return false;
  }
  return true;
}

function tradeNormLang(val, cardFallback) {
  const raw = String(val || (cardFallback && cardFallback.language) || 'FR').trim().toUpperCase().slice(0, 2);
  return TRADE_LANG_CYCLE.includes(raw) ? raw : 'FR';
}

function tradeNextLang(code) {
  const cur = tradeNormLang(code);
  const idx = TRADE_LANG_CYCLE.indexOf(cur);
  return TRADE_LANG_CYCLE[(idx + 1) % TRADE_LANG_CYCLE.length];
}

function syncTradeMetaArrays() {
  if (!Array.isArray(tradeState.giveIds)) tradeState.giveIds = [];
  if (!Array.isArray(tradeState.getIds)) tradeState.getIds = [];
  if (!Array.isArray(tradeState.giveMeta)) tradeState.giveMeta = [];
  if (!Array.isArray(tradeState.getMeta)) tradeState.getMeta = [];
  while (tradeState.giveMeta.length < tradeState.giveIds.length) {
    tradeState.giveMeta.push({ cond: 'NM', agreedEur: null, lang: null });
  }
  if (tradeState.giveMeta.length > tradeState.giveIds.length) {
    tradeState.giveMeta.length = tradeState.giveIds.length;
  }
  while (tradeState.getMeta.length < tradeState.getIds.length) {
    tradeState.getMeta.push({ cond: 'NM', agreedEur: null, lang: null });
  }
  if (tradeState.getMeta.length > tradeState.getIds.length) {
    tradeState.getMeta.length = tradeState.getIds.length;
  }
}

function tradeCondInfo(code) {
  return TRADE_COND_BY_CODE[String(code || 'NM').toUpperCase()] || TRADE_CONDITIONS[0];
}

function tradeNextCondCode(code) {
  const cur = String(code || 'NM').toUpperCase();
  const idx = TRADE_CONDITIONS.findIndex(x => x.code === cur);
  return TRADE_CONDITIONS[(idx + 1) % TRADE_CONDITIONS.length].code;
}

function tradeLineBasePrice(card) {
  if (!card) return 0;
  try {
    const v = Number(itemPriceEur(card));
    return Number.isFinite(v) && v >= 0 ? v : 0;
  } catch (e) {
    const raw = Number(card.effective_price ?? card.price ?? card.cur_eur ?? 0);
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
}

function tradeLineEffectivePrice(card, meta) {
  const m = meta || { cond: 'NM', agreedEur: null };
  if (m.agreedEur != null && Number.isFinite(Number(m.agreedEur)) && Number(m.agreedEur) >= 0) {
    return Math.round(Number(m.agreedEur) * 100) / 100;
  }
  const base = tradeLineBasePrice(card);
  const mult = tradeCondInfo(m.cond).mult;
  return Math.round(base * mult * 100) / 100;
}

function tradeOwnedStockForId(id) {
  const s = String(id || '');
  if (!s || s.startsWith('mkt_') || s.startsWith('custom:') || s.startsWith('tcat_')) return null;
  const items = (typeof data !== 'undefined' && data && Array.isArray(data.items)) ? data.items : [];
  const found = items.find(x => x && x.record_kind !== 'watch' && x.status !== 'sold' && String(x.entry_id) === s);
  if (!found) return null;
  return Math.max(1, Number(found.quantity || 1));
}

function tradeCountIdInSide(side, id) {
  const s = String(id || '');
  const arr = side === 'give' ? tradeState.giveIds : tradeState.getIds;
  let n = 0;
  for (let i = 0; i < arr.length; i++) {
    if (String(arr[i]) === s) n++;
  }
  return n;
}

function tradeStripPrivateFields(card) {
  if (!card || typeof card !== 'object') return {};
  return {
    entry_id: card.entry_id,
    full_name: card.full_name || card.name || 'Carte',
    set_name: card.set_name || '',
    card_num: card.card_num || '',
    tcg: card.tcg || 'Pokemon',
    rarity: card.rarity || '',
    language: card.language || 'fr',
    finish: card.finish || 'standard',
    product_kind: card.product_kind || 'card',
    img: (card.img && String(card.img).startsWith('https://')) ? card.img : '',
    image_url: (card.image_url && String(card.image_url).startsWith('https://')) ? card.image_url : '',
    price: tradeLineBasePrice(card),
    effective_price: tradeLineBasePrice(card),
    potential_index: card.potential_index || null,
    remote_id: card.remote_id || '',
    provider: card.provider || ''
  };
}

function setTradeRate(pct, side) {
  const cleanPct = Math.max(10, Math.min(100, Math.round(Number(pct || 100))));
  tradeState.ratePct = cleanPct;
  if (side === 'give' || side === 'get') tradeState.rateSide = side;
  const sel = $('tradeModeSelect');
  if (sel) {
    const hasOpt = Array.from(sel.options).some(o => Number(o.value) === cleanPct);
    if (hasOpt) sel.value = String(cleanPct);
  }
}

function saveTradeDraft() {
  try {
    syncTradeMetaArrays();
    const usedIds = new Set([...tradeState.giveIds.map(String), ...tradeState.getIds.map(String)]);
    const cleanPool = {};
    Object.keys(tradeState.customPool || {}).forEach(k => {
      if (usedIds.has(k) && tradeState.customPool[k]) {
        cleanPool[k] = tradeStripPrivateFields(tradeState.customPool[k]);
      }
    });
    tradeState.customPool = cleanPool;
    const payload = {
      v: 45,
      at: Date.now(),
      giveIds: tradeState.giveIds.slice(0, 60),
      getIds: tradeState.getIds.slice(0, 60),
      giveMeta: tradeState.giveMeta.slice(0, 60),
      getMeta: tradeState.getMeta.slice(0, 60),
      customPool: cleanPool,
      cashGiveEur: Number(tradeState.cashGiveEur || 0),
      cashGetEur: Number(tradeState.cashGetEur || 0),
      ratePct: Number(tradeState.ratePct || 100),
      rateSide: tradeState.rateSide === 'get' ? 'get' : 'give',
      mobileSide: tradeState.mobileSide || 'give'
    };
    localStorage.setItem(TRADE_DRAFT_KEY, JSON.stringify(payload));
  } catch (e) {}
}

function restoreTradeDraft() {
  try {
    const raw = localStorage.getItem(TRADE_DRAFT_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return;
    if (saved.customPool && typeof saved.customPool === 'object') {
      tradeState.customPool = Object.assign({}, saved.customPool);
    }
    if (Array.isArray(saved.giveIds)) tradeState.giveIds = saved.giveIds.map(String).filter(Boolean);
    if (Array.isArray(saved.getIds)) tradeState.getIds = saved.getIds.map(String).filter(Boolean);
    if (Array.isArray(saved.giveMeta)) {
      tradeState.giveMeta = saved.giveMeta.map(m => ({
        cond: tradeCondInfo(m && m.cond).code,
        agreedEur: (m && m.agreedEur != null && Number.isFinite(Number(m.agreedEur))) ? Number(m.agreedEur) : null,
        lang: (m && m.lang) ? tradeNormLang(m.lang) : null
      }));
    }
    if (Array.isArray(saved.getMeta)) {
      tradeState.getMeta = saved.getMeta.map(m => ({
        cond: tradeCondInfo(m && m.cond).code,
        agreedEur: (m && m.agreedEur != null && Number.isFinite(Number(m.agreedEur))) ? Number(m.agreedEur) : null,
        lang: (m && m.lang) ? tradeNormLang(m.lang) : null
      }));
    }
    tradeState.cashGiveEur = Math.max(0, Number(saved.cashGiveEur || 0) || 0);
    tradeState.cashGetEur = Math.max(0, Number(saved.cashGetEur || 0) || 0);
    if (tradeState.cashGiveEur > 0) _tradeCashOpen.give = true;
    if (tradeState.cashGetEur > 0) _tradeCashOpen.get = true;
    if (saved.mobileSide === 'give' || saved.mobileSide === 'get') {
      tradeState.mobileSide = saved.mobileSide;
    }
    const rPct = saved.ratePct ?? saved.modePct ?? 100;
    setTradeRate(rPct, saved.rateSide === 'get' ? 'get' : 'give');
    syncTradeMetaArrays();
  } catch (e) {}
}

function loadTradeHistory() {
  try {
    const raw = localStorage.getItem(TRADE_HISTORY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function saveTradeHistory(list) {
  try {
    localStorage.setItem(TRADE_HISTORY_KEY, JSON.stringify((Array.isArray(list) ? list : []).slice(0, 40)));
  } catch (e) {}
}

function captureUndoSnapshot(label) {
  syncTradeMetaArrays();
  _tradeLastRemovedSnapshot = {
    label: label || 'Carte retirée',
    giveIds: tradeState.giveIds.slice(),
    getIds: tradeState.getIds.slice(),
    giveMeta: tradeState.giveMeta.map(m => ({ ...m })),
    getMeta: tradeState.getMeta.map(m => ({ ...m })),
    customPool: Object.assign({}, tradeState.customPool)
  };
}

function undoLastRemove() {
  if (!_tradeLastRemovedSnapshot) return false;
  const snap = _tradeLastRemovedSnapshot;
  _tradeLastRemovedSnapshot = null;
  tradeState.giveIds = snap.giveIds;
  tradeState.getIds = snap.getIds;
  tradeState.giveMeta = snap.giveMeta;
  tradeState.getMeta = snap.getMeta;
  tradeState.customPool = snap.customPool;
  saveTradeDraft();
  renderTradeVerdict();
  tradeHaptic('light');
  return true;
}

function showUndoForRemoved(cardName) {
  const msg = `« ${cardName || 'Carte'} » retirée du lot`;
  if (window.TCGUi && typeof window.TCGUi.toastUndo === 'function') {
    window.TCGUi.toastUndo(msg, undoLastRemove, 4500);
  } else {
    toast(msg);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// API PUBLIQUE GLOBALE (CONTRAT PRÉSERVÉ)
// ═══════════════════════════════════════════════════════════════════════════
window.addCardToTrade = function addCardToTrade(card, side = 'get', shouldNavigate = false) {
  if (!card) return;
  let cleanSide = side === 'give' ? 'give' : 'get';
  if (_tradePendingScanSide && (Date.now() - _tradePendingScanSide.at) < 180000) {
    cleanSide = _tradePendingScanSide.side;
    _tradePendingScanSide = null;
  }
  if (!tradeCanAddToSide(cleanSide)) return;

  let tid = card.entry_id ? String(card.entry_id) : '';
  if (!tid) {
    tid = 'tcat_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const px = Number(card.effective_price ?? card.cur_eur ?? card.price ?? 0) || 0;
    tradeState.customPool[tid] = Object.assign(tradeStripPrivateFields(card), {
      entry_id: tid,
      price: px,
      effective_price: px
    });
  } else if (cleanSide === 'give') {
    const maxStock = tradeOwnedStockForId(tid);
    const already = tradeCountIdInSide('give', tid);
    if (maxStock != null && already >= maxStock) {
      toast(`Stock maximum atteint (${maxStock} ex. en classeur) pour « ${card.full_name || 'Carte'} ».`);
      return;
    }
  }

  const arr = cleanSide === 'give' ? tradeState.giveIds : tradeState.getIds;
  const metaArr = cleanSide === 'give' ? tradeState.giveMeta : tradeState.getMeta;
  syncTradeMetaArrays();
  arr.push(tid);
  metaArr.push({ cond: 'NM', agreedEur: null, lang: tradeNormLang(card.language) });
  tradeState.mobileSide = cleanSide;
  saveTradeDraft();
  tradeHaptic('medium');

  if (shouldNavigate) navigate('trade');
  refreshTradeSelectors();
  renderTradeVerdict();
  toast(`« ${card.full_name || 'Carte'} » ajoutée dans ${cleanSide === 'give' ? 'Je donne' : 'Je reçois'}.`);
};

function getTradeCatalogPool() {
  const items = (typeof data !== 'undefined' && data && Array.isArray(data.items))
    ? data.items.filter(c => c && c.status !== 'sold')
    : [];
  const marketRefs = (typeof CURATED_MARKET_FALLBACK_SERIES !== 'undefined' && Array.isArray(CURATED_MARKET_FALLBACK_SERIES) ? CURATED_MARKET_FALLBACK_SERIES : []).map((it, idx) => ({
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
    potential_index: {
      potential: it.p1y,
      tier: it.p1y > 60 ? 'Exceptionnel' : (it.p1y >= 40 ? 'Fort' : (it.p1y >= 20 ? 'Moyen' : 'Faible'))
    },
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
    const nm = decodeURIComponent(parts.slice(2).join(':') || 'Article libre');
    return {
      entry_id: s,
      full_name: nm,
      set_name: 'Saisie libre',
      card_num: '—',
      tcg: 'Pokemon',
      language: 'fr',
      price: px,
      effective_price: px,
      _isCustom: true
    };
  }
  const { items, marketRefs } = getTradeCatalogPool();
  return items.find(x => String(x.entry_id) === s) || marketRefs.find(x => String(x.entry_id) === s) || null;
}

function syncTradeCatalogQuickPanel() {
  if (typeof renderUnifiedThreeCardPreview !== 'function') return;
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
  mountTradeStudioChrome();
  const giveSel = $('tradeGiveSelect'), getSel = $('tradeGetSelect');
  if (!giveSel || !getSel) {
    renderTradeVerdict();
    return;
  }
  const { items, marketRefs } = getTradeCatalogPool();
  const ownedList = items.filter(c => c.record_kind !== 'watch' && c.status !== 'sold');
  const wishList = items.filter(c => c.record_kind === 'watch' || c.status === 'watch');
  const prevGive = giveSel.value, prevGet = getSel.value;

  const ownedOpts = ownedList.map(c => `<option value="${c.entry_id}">[Mon classeur] ${esc(c.full_name || 'Carte')} (${fmtMoney(tradeLineBasePrice(c))})</option>`).join('');
  const wishOpts = wishList.map(c => `<option value="${c.entry_id}">[Wishlist] ${esc(c.full_name || 'Carte')} (${fmtMoney(tradeLineBasePrice(c))})</option>`).join('');
  const mktOpts = marketRefs.map(c => `<option value="${c.entry_id}">[Marché] ${esc(c.full_name)} · #${esc(c.card_num)} (${fmtMoney(tradeLineBasePrice(c))})</option>`).join('');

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

// ═══════════════════════════════════════════════════════════════════════════
// STYLES V4.5 : ADN CONNEXION CARBON (OCÉAN → COBALT + HOLO FAN + FEUILLE CLAIRE)
// ═══════════════════════════════════════════════════════════════════════════
function injectTradeStudioStyles() {
  if ($('tcgTradeStyles')) return;
  const st = document.createElement('style');
  st.id = 'tcgTradeStyles';
  st.textContent = `
    .tq-tr-ic {
      width: 19px;
      height: 19px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.9;
      stroke-linecap: round;
      stroke-linejoin: round;
      flex-shrink: 0;
    }
    .tq-tr-ic.sm {
      width: 15px;
      height: 15px;
      stroke-width: 1.85;
    }

    /* ══ 1. HERO SIGNATURE OCÉAN → COBALT + ÉVENTAIL HOLO (ADN CARBON) ══ */
    .tcg-trade-sticky-hud {
      position: sticky;
      top: 0;
      z-index: 26;
      overflow: hidden;
      border-radius: 22px;
      padding: 15px 16px 26px;
      color: #FFFFFF;
      background:
        radial-gradient(circle at 86% 24%, rgba(125, 211, 252, 0.24) 0%, transparent 52%),
        linear-gradient(132deg, #034B72 0%, #055F94 50%, #1D4ED8 100%);
      box-shadow: 0 12px 28px rgba(3, 75, 114, 0.22);
      display: flex;
      flex-direction: column;
      gap: 9px;
      transition: background 0.28s ease, box-shadow 0.28s ease;
    }
    .tcg-trade-sticky-hud.tone-win {
      background:
        radial-gradient(circle at 86% 24%, rgba(110, 231, 183, 0.28) 0%, transparent 52%),
        linear-gradient(132deg, #044E4B 0%, #047857 56%, #0D9488 100%);
      box-shadow: 0 12px 28px rgba(4, 120, 87, 0.24);
    }
    .tcg-trade-sticky-hud.tone-fair {
      background:
        radial-gradient(circle at 86% 24%, rgba(253, 230, 138, 0.24) 0%, transparent 52%),
        linear-gradient(132deg, #034B72 0%, #075985 52%, #1E40AF 100%);
    }
    .tcg-trade-sticky-hud.tone-loss {
      background:
        radial-gradient(circle at 86% 24%, rgba(253, 164, 175, 0.24) 0%, transparent 52%),
        linear-gradient(132deg, #3B1228 0%, #881337 56%, #BE123C 100%);
      box-shadow: 0 12px 28px rgba(159, 18, 57, 0.24);
    }

    .tq-tr-hero-fan {
      position: absolute;
      right: 10px;
      top: 10px;
      width: 108px;
      height: 88px;
      pointer-events: none;
      opacity: 0.94;
      filter: drop-shadow(0 8px 16px rgba(3, 18, 42, 0.32));
    }

    .tcg-m3-hud-top {
      position: relative;
      z-index: 2;
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }
    .tcg-m3-hud-copy {
      min-width: 0;
      flex: 1;
      padding-right: 76px;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .tcg-m3-hero-eyebrow {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 10.5px;
      font-weight: 800;
      letter-spacing: 1.15px;
      text-transform: uppercase;
      color: rgba(224, 242, 254, 0.86);
    }
    .tcg-trade-delta-pill {
      display: inline-block;
      font-size: 20px;
      font-weight: 900;
      line-height: 1.18;
      letter-spacing: -0.3px;
      color: #FFFFFF;
      font-variant-numeric: tabular-nums;
      background: transparent;
      border: 0;
      padding: 0;
    }
    .tcg-m3-hero-sub {
      font-size: 12.5px;
      font-weight: 500;
      color: rgba(224, 242, 254, 0.88);
      line-height: 1.3;
    }

    .tcg-trade-rate-pill {
      min-height: 22px;
      padding: 1px 8px;
      border-radius: 999px;
      border: 1px solid rgba(253, 230, 138, 0.65);
      background: rgba(253, 230, 138, 0.18);
      color: #FEF3C7;
      font-size: 10px;
      font-weight: 850;
      letter-spacing: 0.3px;
      cursor: pointer;
    }
    .tcg-trade-rate-pill[hidden] { display: none !important; }

    .tcg-m3-overflow-btn {
      position: relative;
      z-index: 3;
      min-width: 38px;
      min-height: 38px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.28);
      background: rgba(15, 23, 42, 0.24);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      color: #FFFFFF;
      display: grid;
      place-items: center;
      cursor: pointer;
      flex-shrink: 0;
    }

    /* Bandeau Duel Multi-Lots (1⇄N / N⇄1) dans le Hero */
    .tcg-duel-strip {
      position: relative;
      z-index: 2;
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 8px;
      padding: 6px 8px;
      border-radius: 13px;
      background: rgba(15, 23, 42, 0.26);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      border: 1px solid rgba(255, 255, 255, 0.16);
    }
    .tcg-duel-strip[hidden] { display: none !important; }
    .tcg-duel-side {
      display: flex;
      align-items: center;
      gap: 6px;
      background: transparent;
      border: 0;
      padding: 2px;
      color: #FFFFFF;
      cursor: pointer;
      min-width: 0;
    }
    .tcg-duel-side.is-right { justify-content: flex-end; }
    .tcg-duel-stack {
      display: inline-flex;
      align-items: center;
      padding-left: 6px;
    }
    .tcg-duel-mini {
      width: 22px;
      height: 30px;
      object-fit: cover;
      border-radius: 4px;
      border: 1.5px solid rgba(255, 255, 255, 0.85);
      background: #0F172A;
      margin-left: -8px;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
    }
    .tcg-duel-mini:first-child { margin-left: 0; }
    .tcg-duel-more {
      margin-left: -6px;
      min-width: 22px;
      height: 22px;
      padding: 0 4px;
      border-radius: 999px;
      background: #0284C7;
      color: #FFFFFF;
      font-size: 10px;
      font-weight: 900;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1.5px solid #FFFFFF;
    }
    .tcg-duel-ratio {
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.18);
      color: #FFFFFF;
      font-size: 11px;
      font-weight: 900;
      letter-spacing: 0.4px;
      white-space: nowrap;
      border: 1px solid rgba(255, 255, 255, 0.25);
    }
    .tcg-duel-amt {
      font-size: 12.5px;
      font-weight: 850;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    /* Barre d'ajout en rafale + jauge d'écart dans #tcgTradePickerSheet */
    .tcg-pick-gap-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      border-radius: 12px;
      background: color-mix(in srgb, #0284C7 10%, var(--panel2));
      border: 1px solid color-mix(in srgb, #0284C7 30%, var(--line));
      font-size: 12px;
      font-weight: 750;
    }
    .tcg-pick-gap-bar.is-ok {
      background: color-mix(in srgb, #10B981 12%, var(--panel2));
      border-color: color-mix(in srgb, #10B981 40%, var(--line));
    }
    .tcg-pick-row-wrap {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .tcg-pick-row-wrap .binder-pick-row {
      flex: 1;
      min-width: 0;
    }
    .tcg-pick-burst-btn {
      min-width: 44px;
      min-height: 48px;
      border-radius: 12px;
      border: 1.5px solid color-mix(in srgb, #0284C7 45%, var(--line));
      background: color-mix(in srgb, #0284C7 10%, var(--panel));
      color: #0284C7;
      font-size: 18px;
      font-weight: 900;
      display: grid;
      place-items: center;
      cursor: pointer;
      flex-shrink: 0;
    }
    .tcg-pick-burst-btn.has-qty {
      background: #0284C7;
      color: #FFFFFF;
      border-color: #0284C7;
      font-size: 12.5px;
    }

    /* Jauge lumineuse fine dans le Hero */
    .tcg-trade-meter-track {
      position: relative;
      z-index: 2;
      width: 100%;
      height: 5px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.22);
      overflow: hidden;
    }
    .tcg-trade-meter-fill {
      position: absolute;
      top: 0;
      bottom: 0;
      border-radius: 999px;
      background: #FFFFFF;
      transition: left 0.28s cubic-bezier(0.22, 1, 0.36, 1), width 0.28s cubic-bezier(0.22, 1, 0.36, 1), background 0.22s ease;
    }
    .tcg-trade-meter-mid {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 50%;
      width: 2px;
      background: rgba(255, 255, 255, 0.72);
      transform: translateX(-1px);
      z-index: 2;
    }

    /* ══ 2. FEUILLE ARRONDIE CARBON + SEGMENTED CONTROL PUR (#EEF2F7 / #FFF) ══ */
    .tcg-m3-sheet-cap {
      position: relative;
      z-index: 27;
      margin-top: -18px;
      padding: 14px 12px 6px;
      border-radius: 24px 24px 0 0;
      background: var(--bg, var(--panel, #F7F9FC));
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .tcg-trade-mobile-tabs {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px;
      padding: 4px;
      border-radius: 14px;
      background: color-mix(in srgb, var(--panel2, #EEF2F7) 92%, var(--line, #E2E8F0));
    }
    .tcg-trade-mob-tab {
      min-height: 50px;
      padding: 6px 10px;
      border-radius: 11px;
      border: 0;
      background: transparent;
      color: var(--muted, #64748B);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 1px;
      cursor: pointer;
      transition: background 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
    }
    .tcg-trade-mob-tab .tab-top {
      font-size: 12.5px;
      font-weight: 750;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .tcg-trade-mob-tab .tab-cnt {
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 850;
      background: color-mix(in srgb, var(--text) 8%, transparent);
    }
    .tcg-trade-mob-tab .tab-eur {
      font-size: 15px;
      font-weight: 850;
      font-variant-numeric: tabular-nums;
      color: var(--text);
    }
    .tcg-trade-mob-tab.active {
      background: var(--panel, #FFFFFF);
      color: var(--text, #0F172A);
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.08);
    }
    .tcg-trade-mob-tab.active .tab-top { font-weight: 850; }
    .tcg-trade-mob-tab.active .tab-cnt {
      background: #0284C7;
      color: #FFFFFF;
    }

    /* Tiroir taux de reprise (dans la feuille, replié par défaut) */
    .tcg-trade-rate-drawer {
      padding: 12px;
      border-radius: 14px;
      background: var(--panel);
      border: 1px solid var(--line);
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .tcg-trade-rate-drawer[hidden] { display: none !important; }
    .tcg-trade-rate-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .tcg-trade-rate-chip {
      min-height: 36px;
      padding: 4px 11px;
      border-radius: 10px;
      border: 1px solid var(--line);
      background: var(--panel2);
      color: var(--text);
      font-size: 12.5px;
      font-weight: 750;
      cursor: pointer;
    }
    .tcg-trade-rate-chip.active {
      background: #0284C7;
      color: #FFFFFF;
      border-color: #0284C7;
    }
    .tcg-trade-rate-input {
      width: 64px;
      min-height: 36px;
      padding: 2px 6px;
      border-radius: 10px;
      border: 1px solid var(--line);
      background: var(--panel);
      color: var(--text);
      font-weight: 800;
      font-size: 14px;
      text-align: right;
    }

    /* ══ 3. CARTES OBJETS COLLECTOR (PLEINE LARGEUR · ÉLÉVATION DOUCE) ══ */
    .tcg-trade-swipe-wrap {
      position: relative;
      overflow: hidden;
      border-radius: 16px;
    }
    .tcg-trade-swipe-bg {
      position: absolute;
      inset: 0;
      background: #DC2626;
      color: #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 6px;
      padding-right: 18px;
      font-size: 13px;
      font-weight: 800;
      border-radius: 16px;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.12s ease;
    }
    .tcg-trade-card-row {
      position: relative;
      z-index: 2;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 11px 12px;
      border-radius: 16px;
      background: var(--panel, #FFFFFF);
      border: 1px solid color-mix(in srgb, var(--line) 85%, transparent);
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
      touch-action: pan-y;
      transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s ease;
    }
    .tcg-trade-card-row.swiping { transition: none; }
    .tcg-trade-card-thumb {
      width: 48px;
      height: 66px;
      object-fit: contain;
      border-radius: 8px;
      background: var(--panel2);
      box-shadow: 0 4px 10px rgba(15, 23, 42, 0.13);
      flex-shrink: 0;
      cursor: zoom-in;
    }
    .tcg-trade-card-meta {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .tcg-trade-card-title {
      font-weight: 800;
      font-size: 14.5px;
      line-height: 1.24;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tcg-trade-card-sub {
      font-size: 12px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tcg-trade-card-chips {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      margin-top: 3px;
    }
    .tcg-trade-cond-btn,
    .tcg-trade-lang-btn {
      min-height: 28px;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 800;
      border: 0;
      background: var(--panel2, #EEF2F7);
      color: var(--text);
      cursor: pointer;
    }
    .tcg-trade-cond-btn.cond-nm { background: color-mix(in srgb, #10B981 16%, var(--panel)); color: #047857; }
    .tcg-trade-cond-btn.cond-ex { background: color-mix(in srgb, #0284C7 15%, var(--panel)); color: #0369A1; }
    .tcg-trade-cond-btn.cond-gd { background: color-mix(in srgb, #F59E0B 18%, var(--panel)); color: #B45309; }
    .tcg-trade-cond-btn.cond-pl { background: color-mix(in srgb, #EF4444 16%, var(--panel)); color: #B91C1C; }

    .tcg-trade-wish-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 800;
      background: color-mix(in srgb, #10B981 16%, var(--panel));
      color: #047857;
    }

    .tcg-trade-stepper {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px;
      border-radius: 999px;
      background: var(--panel2, #EEF2F7);
    }
    .tcg-trade-stepper button {
      min-width: 30px;
      min-height: 30px;
      border: 0;
      border-radius: 999px;
      background: transparent;
      color: var(--text);
      font-weight: 850;
      font-size: 15px;
      cursor: pointer;
      display: grid;
      place-items: center;
    }
    .tcg-trade-stepper button:disabled { opacity: 0.35; cursor: not-allowed; }
    .tcg-trade-stepper span {
      min-width: 20px;
      text-align: center;
      font-size: 13px;
      font-weight: 850;
    }

    .tcg-trade-price-btn {
      min-height: 44px;
      padding: 4px 10px;
      border-radius: 12px;
      background: var(--panel2, #F1F5F9);
      border: 0;
      color: var(--text);
      font-weight: 850;
      font-size: 14.5px;
      display: inline-flex;
      flex-direction: column;
      align-items: flex-end;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
    }
    .tcg-trade-price-btn .ref-strike {
      font-size: 10.5px;
      text-decoration: line-through;
      color: var(--muted);
      font-weight: 600;
    }
    .tcg-trade-price-edit-group {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
    }
    .tcg-trade-price-inline {
      width: 78px;
      min-height: 44px;
      padding: 4px 8px;
      border-radius: 12px;
      border: 1.5px solid #0284C7;
      background: var(--panel);
      color: var(--text);
      font-weight: 800;
      font-size: 15px;
      text-align: right;
    }
    .tcg-trade-price-ok-btn {
      min-width: 42px;
      min-height: 44px;
      border-radius: 12px;
      border: 0;
      background: linear-gradient(180deg, #1DA1E2 0%, #0284C7 100%);
      color: #FFFFFF;
      display: grid;
      place-items: center;
      cursor: pointer;
    }

    /* ══ 4. ÉTAT VIDE ILLUSTRÉ (SILHOUETTE HOLO CARBON · RESPIRATION) ══ */
    .tcg-m3-empty {
      padding: 28px 20px 24px;
      border-radius: 18px;
      background: var(--panel, #FFFFFF);
      border: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
      box-shadow: 0 2px 12px rgba(15, 23, 42, 0.04);
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 8px;
    }
    .tcg-m3-empty-art {
      width: 112px;
      height: 88px;
      padding: 6px;
      border-radius: 22px;
      background: radial-gradient(circle at 50% 50%, rgba(14, 165, 233, 0.14) 0%, rgba(29, 78, 216, 0.04) 68%, transparent 100%);
      display: grid;
      place-items: center;
      margin-bottom: 2px;
    }
    .tcg-m3-empty-fan {
      width: 96px;
      height: 78px;
      filter: drop-shadow(0 8px 14px rgba(3, 75, 114, 0.18));
    }
    .tcg-m3-empty-title {
      font-size: 16px;
      font-weight: 850;
      color: var(--text);
      letter-spacing: -0.2px;
    }
    .tcg-m3-empty-sub {
      font-size: 13px;
      line-height: 1.42;
      color: var(--muted);
      max-width: 270px;
    }

    /* Bannière guidée Étape 2 */
    .tcg-m3-next-step {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 13px 15px;
      border-radius: 14px;
      border: 1px solid color-mix(in srgb, #0284C7 35%, var(--line));
      background: color-mix(in srgb, #0284C7 8%, var(--panel));
      color: var(--text);
      font-size: 13.5px;
      font-weight: 800;
      cursor: pointer;
      width: 100%;
      min-height: 48px;
      margin-top: 4px;
    }

    /* Cash discret (lien pill propre + panneau sur demande) */
    .tcg-trade-lot-dock {
      margin-top: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .tcg-trade-cash-toggle {
      align-self: flex-start;
      min-height: 38px;
      padding: 5px 12px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--panel);
      color: var(--muted);
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .tcg-trade-cash-toggle[hidden] { display: none !important; }
    .tcg-trade-cash-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      padding: 10px 12px;
      border-radius: 14px;
      background: var(--panel);
      border: 1px solid var(--line);
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04);
    }
    .tcg-trade-cash-row[hidden] { display: none !important; }
    .tcg-trade-cash-row input {
      width: 84px;
      min-height: 42px;
      padding: 4px 8px;
      border-radius: 10px;
      border: 1px solid var(--line);
      background: var(--panel2);
      color: var(--text);
      font-weight: 800;
      font-size: 15px;
      text-align: right;
    }
    .tcg-trade-cash-chip {
      min-height: 36px;
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--panel2);
      color: var(--text);
      font-size: 12px;
      font-weight: 750;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    /* ══ 5. CTA SIGNATURE AZUR CARBON + BOUTONS SECONDAIRES ENCADRÉS ══ */
    .tcg-trade-bottom-dock {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px 0 4px;
    }
    .tcg-m3-dock-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .tcg-m3-primary-cta {
      flex: 1;
      min-height: 52px;
      padding: 10px 18px;
      border-radius: 14px;
      border: 0;
      background: linear-gradient(180deg, #1DA1E2 0%, #0284C7 58%, #0369A1 100%);
      color: #FFFFFF;
      font-size: 15px;
      font-weight: 800;
      letter-spacing: -0.1px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      box-shadow: 0 8px 20px rgba(2, 132, 199, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.34);
      cursor: pointer;
    }
    .tcg-m3-primary-cta.is-confirm {
      background: linear-gradient(180deg, #10B981 0%, #059669 60%, #047857 100%);
      color: #FFFFFF;
      box-shadow: 0 8px 20px rgba(5, 150, 105, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.32);
    }
    .tcg-m3-tonal-btn {
      min-width: 52px;
      min-height: 52px;
      padding: 0 14px;
      border-radius: 14px;
      border: 1px solid color-mix(in srgb, var(--line) 95%, #CBD5E1);
      background: var(--panel, #FFFFFF);
      color: var(--text, #0F172A);
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
    }
    .tcg-m3-tonal-btn[hidden],
    .tcg-m3-primary-cta[hidden] { display: none !important; }

    .tcg-m3-privacy-note {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      font-size: 11.5px;
      color: var(--muted);
      padding: 2px 4px 0;
    }

    /* ══ 6. VERDICT COMPACT (MASQUÉ QUAND VIDE) ══ */
    section[data-view="trade"] #tradeVerdictBox.ts-v4-empty {
      display: none !important;
      padding: 0 !important;
      margin: 0 !important;
      border: 0 !important;
    }
    section[data-view="trade"] #tradeVerdictBox:not(.ts-v4-empty) {
      padding: 0 !important;
      background: transparent !important;
      border: 0 !important;
      box-shadow: none !important;
    }
    .tcg-trade-verdict-card {
      border-radius: 14px;
      border: 1px solid var(--line);
      padding: 11px 13px;
      background: var(--panel);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .tcg-trade-verdict-card.win { border-color: color-mix(in srgb, #10B981 55%, var(--line)); background: color-mix(in srgb, #10B981 8%, var(--panel)); }
    .tcg-trade-verdict-card.fair { border-color: color-mix(in srgb, #F59E0B 55%, var(--line)); background: color-mix(in srgb, #F59E0B 8%, var(--panel)); }
    .tcg-trade-verdict-card.loss { border-color: color-mix(in srgb, #EF4444 55%, var(--line)); background: color-mix(in srgb, #EF4444 8%, var(--panel)); }

    .tcg-trade-suggest-chips {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }
    .tcg-trade-suggest-chip {
      min-height: 36px;
      padding: 4px 11px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--panel);
      color: var(--text);
      font-size: 12px;
      font-weight: 750;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .tcg-trade-suggest-chip strong { color: #0284C7; }

    /* ══ 7. BOTTOM SHEETS (OPTIONS, FACE-À-FACE, CLÔTURE, HISTORIQUE) ══ */
    .tcg-m3-sheet-row {
      width: 100%;
      min-height: 52px;
      padding: 10px 14px;
      border-radius: 14px;
      border: 1px solid var(--line);
      background: var(--panel);
      color: var(--text);
      font-size: 14px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      text-align: left;
      cursor: pointer;
    }
    .tcg-m3-sheet-row-l {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .tcg-m3-sheet-row.danger {
      color: #DC2626;
      border-color: color-mix(in srgb, #DC2626 32%, var(--line));
    }

    .tcg-trade-modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 10075;
      background: rgba(8, 12, 22, 0.78);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: calc(12px + env(safe-area-inset-top, 0px)) 12px calc(12px + env(safe-area-inset-bottom, 0px));
      overflow-y: auto;
    }
    .tcg-trade-modal-card {
      width: min(720px, 100%);
      max-height: 92vh;
      overflow-y: auto;
      background: var(--panel);
      color: var(--text);
      border: 1px solid var(--line);
      border-radius: 24px;
      padding: 18px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.48);
      display: flex;
      flex-direction: column;
      gap: 12px;
      transition: transform 0.3s ease;
    }
    .tcg-trade-modal-card.flipped { transform: rotate(180deg); }
    .tcg-trade-sheet-handle {
      display: none;
      width: 40px;
      height: 4px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--muted) 42%, transparent);
      margin: -4px auto 2px;
    }
    .tcg-trade-face-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 10px;
    }
    .tcg-trade-face-pile {
      background: var(--panel2);
      border: 1px solid var(--line);
      border-radius: 16px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .tcg-trade-history-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      padding: 10px 12px;
      border-radius: 14px;
      background: var(--panel2);
      border: 1px solid var(--line);
    }

    /* ══ 8. SURCHARGES CRITIQUES MOBILE (<= 760px) — 1 COLONNE PLEINE LARGEUR ══ */
    @media (max-width: 760px) {
      section[data-view="trade"] #tradeAnalyzerPanel .trade-arena-grid {
        display: block !important;
        grid-template-columns: minmax(0, 1fr) !important;
        width: 100% !important;
        gap: 0 !important;
      }
      section[data-view="trade"] #tradeAnalyzerPanel .trade-side-col {
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        padding: 0 !important;
        margin: 0 !important;
        background: transparent !important;
        border: 0 !important;
        border-top: 0 !important;
        box-shadow: none !important;
        gap: 8px !important;
      }
      section[data-view="trade"] #tradeAnalyzerPanel .trade-side-col > .spread,
      section[data-view="trade"] #tradeAnalyzerPanel .trade-side-add-btn,
      section[data-view="trade"] #tradeAnalyzerPanel #tradeMobileTopStrip,
      section[data-view="trade"] .trade-legacy-search-card,
      section[data-view="trade"] .tcg-trade-legacy-mobile-hide {
        display: none !important;
      }
      section[data-view="trade"] #tradeAnalyzerPanel .trade-side-col.tcg-trade-lot-hidden {
        display: none !important;
      }
      section[data-view="trade"] #tradeAnalyzerPanel {
        gap: 10px !important;
        padding-bottom: 18px !important;
      }
      .tcg-trade-sticky-hud {
        border-radius: 20px;
        padding: 14px 14px 24px;
      }
      .tcg-m3-sheet-cap {
        margin-top: -18px;
        padding: 12px 2px 4px;
      }
      .tcg-trade-modal-backdrop { align-items: flex-end; padding: 0; }
      .tcg-trade-modal-card {
        width: 100%;
        border-radius: 26px 26px 0 0;
        border-left: 0;
        border-right: 0;
        border-bottom: 0;
        padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px));
      }
      .tcg-trade-sheet-handle { display: block; }
    }

    @media (min-width: 761px) {
      .tcg-m3-sheet-cap {
        margin-top: 0;
        padding: 0;
        background: transparent;
      }
      .tcg-trade-mobile-tabs { display: none; }
    }
  `;
  document.head.appendChild(st);
}

// ───────────────────────── Montage Chrome Signature Carbon ─────────────────────────

function findTradeLotColumn(listId) {
  const listEl = $(listId);
  if (!listEl) return null;
  const directCol = listEl.closest('.trade-side-col');
  if (directCol) return directCol;
  let cur = listEl.parentElement;
  while (cur && cur.parentElement && cur.parentElement !== $('tradeAnalyzerPanel')) {
    if (cur.classList && (cur.classList.contains('sub-card') || cur.classList.contains('panel') || cur.classList.contains('stack'))) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return listEl.parentElement;
}

function syncTradeMobileTabsUi() {
  const giveCol = findTradeLotColumn('tradeGiveList');
  const getCol = findTradeLotColumn('tradeGetList');
  if (giveCol && getCol && giveCol !== getCol) {
    giveCol.classList.toggle('tcg-trade-lot-hidden', tradeState.mobileSide !== 'give');
    getCol.classList.toggle('tcg-trade-lot-hidden', tradeState.mobileSide !== 'get');
  }
  document.querySelectorAll('#tcgTradeMobileTabs [data-trade-mside]').forEach(btn => {
    const active = btn.dataset.tradeMside === tradeState.mobileSide;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  syncBottomDockActions();
}

function syncCashRowVisibility(side) {
  const row = $(side === 'give' ? 'tcgCashRowGive' : 'tcgCashRowGet');
  const tog = $(side === 'give' ? 'tcgCashToggleGive' : 'tcgCashToggleGet');
  const val = side === 'give' ? tradeState.cashGiveEur : tradeState.cashGetEur;
  const show = Boolean(_tradeCashOpen[side] || val > 0);
  if (row) row.hidden = !show;
  if (tog) tog.hidden = show;
}

function mountLotDock(side) {
  const listId = side === 'give' ? 'tradeGiveList' : 'tradeGetList';
  const dockId = side === 'give' ? 'tcgTradeGiveDock' : 'tcgTradeGetDock';
  const listEl = $(listId);
  if (!listEl || !listEl.parentElement || $(dockId)) return;

  const dock = document.createElement('div');
  dock.id = dockId;
  dock.className = 'tcg-trade-lot-dock';
  const cashInputId = side === 'give' ? 'tradeCashGiveEur' : 'tradeCashGetEur';
  const rowId = side === 'give' ? 'tcgCashRowGive' : 'tcgCashRowGet';
  const togId = side === 'give' ? 'tcgCashToggleGive' : 'tcgCashToggleGet';
  const sideLabel = side === 'give' ? 'donné' : 'reçu';
  const initVal = side === 'give' ? tradeState.cashGiveEur : tradeState.cashGetEur;

  dock.innerHTML = `
    <button type="button" id="${togId}" class="tcg-trade-cash-toggle">${TRADE_ICONS.cash}<span>Ajouter du cash (${sideLabel})</span></button>
    <div id="${rowId}" class="tcg-trade-cash-row" hidden>
      <span class="small" style="font-weight:800;display:inline-flex;align-items:center;gap:5px">${TRADE_ICONS.cash} Cash (${sideLabel})</span>
      <input id="${cashInputId}" type="number" inputmode="decimal" step="1" min="0" placeholder="0 €" value="${initVal || ''}" aria-label="Cash ${sideLabel} en euros">
      <button type="button" class="tcg-trade-cash-chip" data-cash-add="${side}:5">+5 €</button>
      <button type="button" class="tcg-trade-cash-chip" data-cash-add="${side}:10">+10 €</button>
      <button type="button" class="tcg-trade-cash-chip" data-cash-add="${side}:20">+20 €</button>
      <button type="button" class="tcg-trade-cash-chip" data-cash-clear="${side}" aria-label="Retirer le cash">${TRADE_ICONS.close}</button>
    </div>
  `;
  listEl.insertAdjacentElement('afterend', dock);

  $(togId).onclick = () => {
    _tradeCashOpen[side] = true;
    syncCashRowVisibility(side);
    const inp = $(cashInputId);
    if (inp) inp.focus();
  };

  const cashInp = $(cashInputId);
  if (cashInp) {
    cashInp.oninput = () => {
      const val = Math.max(0, Number(String(cashInp.value || '0').replace(',', '.')) || 0);
      if (side === 'give') tradeState.cashGiveEur = val;
      else tradeState.cashGetEur = val;
      if (val > 0) _tradeCashOpen[side] = true;
      syncCashRowVisibility(side);
      saveTradeDraft();
      updateTradeMetricsAndVerdictOnly();
    };
  }
  dock.querySelectorAll('[data-cash-add]').forEach(btn => {
    btn.onclick = () => {
      const [s, amtStr] = btn.dataset.cashAdd.split(':');
      const addVal = Number(amtStr || 0);
      if (s === 'give') tradeState.cashGiveEur = Math.round((Number(tradeState.cashGiveEur || 0) + addVal) * 100) / 100;
      else tradeState.cashGetEur = Math.round((Number(tradeState.cashGetEur || 0) + addVal) * 100) / 100;
      _tradeCashOpen[s] = true;
      syncCashInputsUi();
      saveTradeDraft();
      tradeHaptic('light');
      updateTradeMetricsAndVerdictOnly();
    };
  });
  dock.querySelector(`[data-cash-clear="${side}"]`).onclick = () => {
    if (side === 'give') tradeState.cashGiveEur = 0;
    else tradeState.cashGetEur = 0;
    _tradeCashOpen[side] = false;
    syncCashInputsUi();
    saveTradeDraft();
    updateTradeMetricsAndVerdictOnly();
  };
  syncCashRowVisibility(side);
}

function syncCashInputsUi() {
  if ($('tradeCashGiveEur') && document.activeElement !== $('tradeCashGiveEur')) {
    $('tradeCashGiveEur').value = tradeState.cashGiveEur > 0 ? String(tradeState.cashGiveEur) : '';
  }
  if ($('tradeCashGetEur') && document.activeElement !== $('tradeCashGetEur')) {
    $('tradeCashGetEur').value = tradeState.cashGetEur > 0 ? String(tradeState.cashGetEur) : '';
  }
  if (tradeState.cashGiveEur > 0) _tradeCashOpen.give = true;
  if (tradeState.cashGetEur > 0) _tradeCashOpen.get = true;
  syncCashRowVisibility('give');
  syncCashRowVisibility('get');
}

function ensurePickerExtraTabs() {
  const tabsHost = document.getElementById('tcgTradePickerTabs');
  if (!tabsHost) return;
  if (!tabsHost.querySelector('[data-tp-tab="dupes"]')) {
    const dupBtn = document.createElement('button');
    dupBtn.type = 'button';
    dupBtn.dataset.tpTab = 'dupes';
    dupBtn.textContent = 'Doublons';
    dupBtn.onclick = () => selectPickerTab('dupes');
    tabsHost.insertBefore(dupBtn, tabsHost.firstChild);
  }
  if (!tabsHost.querySelector('[data-tp-tab="wish"]')) {
    const wishBtn = document.createElement('button');
    wishBtn.type = 'button';
    wishBtn.dataset.tpTab = 'wish';
    wishBtn.textContent = 'Wishlist';
    wishBtn.onclick = () => selectPickerTab('wish');
    tabsHost.appendChild(wishBtn);
  }
}

function syncRateDrawerUi() {
  const pill = $('tcgTradeRatePill');
  const drawer = $('tcgTradeRateDrawer');
  const inp = $('tcgTradeRateInput');
  const pct = Number(tradeState.ratePct || 100);
  const side = tradeState.rateSide === 'get' ? 'get' : 'give';

  if (pill) {
    const discounted = pct < 100;
    pill.hidden = !discounted;
    pill.textContent = side === 'give' ? `Reprise ${pct} %` : `Rachat ${pct} %`;
  }
  if (drawer) drawer.hidden = !_tradeRateDrawerOpen;
  if (inp && document.activeElement !== inp) inp.value = String(pct);
  document.querySelectorAll('#tcgTradeRateDrawer [data-rate-pct]').forEach(b => {
    b.classList.toggle('active', Number(b.dataset.ratePct) === pct);
  });
  document.querySelectorAll('#tcgTradeRateDrawer [data-rate-side]').forEach(b => {
    b.classList.toggle('active', b.dataset.rateSide === side);
  });
}

function syncBottomDockActions() {
  const s = _tradeLastSummary;
  const hasAny = Boolean(s && s.hasContent);
  const readyToConclude = Boolean(s && (s.giveEntries.length > 0 && s.getEntries.length > 0));
  const addPrimary = $('tcgDockAddBtn');
  const scanBtn = $('tcgDockScanBtn');
  const faceBtn = $('tcgTradeFaceBtn');
  const valBtn = $('tcgTradeValidateBtn');
  if (!addPrimary || !scanBtn || !faceBtn || !valBtn) return;

  const sideLbl = tradeState.mobileSide === 'give' ? 'à donner' : 'à recevoir';

  if (readyToConclude) {
    addPrimary.className = 'tcg-m3-tonal-btn';
    addPrimary.innerHTML = TRADE_ICONS.plus;
    addPrimary.setAttribute('aria-label', `Ajouter une carte ${sideLbl}`);
    addPrimary.title = `Ajouter une carte ${sideLbl}`;

    scanBtn.hidden = false;
    scanBtn.innerHTML = TRADE_ICONS.scan;
    scanBtn.title = `Scanner une carte ${sideLbl}`;

    faceBtn.hidden = false;
    faceBtn.innerHTML = TRADE_ICONS.table;
    faceBtn.title = 'Vue Face-à-Face';
    faceBtn.disabled = false;

    valBtn.hidden = false;
    valBtn.disabled = false;
    valBtn.className = 'tcg-m3-primary-cta is-confirm';
    valBtn.innerHTML = `${TRADE_ICONS.check}<span>Conclure l’échange</span>`;
  } else {
    addPrimary.className = 'tcg-m3-primary-cta';
    addPrimary.innerHTML = `${TRADE_ICONS.plus}<span>Ajouter une carte ${sideLbl}</span>`;
    addPrimary.removeAttribute('aria-label');

    scanBtn.hidden = false;
    scanBtn.innerHTML = TRADE_ICONS.scan;
    scanBtn.title = `Scanner une carte ${sideLbl}`;

    faceBtn.hidden = !hasAny;
    faceBtn.disabled = !hasAny;
    faceBtn.innerHTML = TRADE_ICONS.table;
    faceBtn.title = 'Vue Face-à-Face';

    valBtn.hidden = true;
    valBtn.disabled = !hasAny;
  }
}

function openTradeOptionsSheet() {
  const s = _tradeLastSummary || computeTradeSummarySnapshot();
  const hist = loadTradeHistory();
  const hasGap = Boolean(s && s.hasContent && Math.abs(s.diff) >= 1.0);
  const hasQrBtn = Boolean($('tradeMobileMatchBtn'));

  const bodyHtml = `
    <div style="display:flex;flex-direction:column;gap:8px">
      ${hasGap ? `<button type="button" class="tcg-m3-sheet-row" id="tcgOptEqBtn"><span class="tcg-m3-sheet-row-l">${TRADE_ICONS.scale}<span>Équilibrer avec du cash (${fmtMoney(Math.abs(s.diff))})</span></span>${TRADE_ICONS.chevron}</button>` : ''}
      ${s.hasContent ? `<button type="button" class="tcg-m3-sheet-row" id="tcgOptFaceBtn"><span class="tcg-m3-sheet-row-l">${TRADE_ICONS.table}<span>Vue Face-à-Face (à montrer)</span></span>${TRADE_ICONS.chevron}</button>` : ''}
      ${s.hasContent ? `<button type="button" class="tcg-m3-sheet-row" id="tcgOptSwapBtn"><span class="tcg-m3-sheet-row-l">${TRADE_ICONS.swap}<span>Inverser « Je donne » et « Je reçois »</span></span>${TRADE_ICONS.chevron}</button>` : ''}
      <button type="button" class="tcg-m3-sheet-row" id="tcgOptRateBtn">
        <span class="tcg-m3-sheet-row-l">${TRADE_ICONS.percent}<span>Décote de reprise pro</span></span>
        <span class="small muted mono">${s.ratePct < 100 ? `${s.ratePct} %` : '100 %'}</span>
      </button>
      ${hasQrBtn ? `<button type="button" class="tcg-m3-sheet-row" id="tcgOptQrBtn"><span class="tcg-m3-sheet-row-l">${TRADE_ICONS.qr}<span>Match QR entre deux téléphones</span></span>${TRADE_ICONS.chevron}</button>` : ''}
      <button type="button" class="tcg-m3-sheet-row" id="tcgOptHistBtn">
        <span class="tcg-m3-sheet-row-l">${TRADE_ICONS.history}<span>Historique des échanges</span></span>
        <span class="small muted mono">${hist.length}</span>
      </button>
      <button type="button" class="tcg-m3-sheet-row" id="tcgOptDemoBtn"><span class="tcg-m3-sheet-row-l">${TRADE_ICONS.sparkle}<span>Charger un exemple d’échange</span></span>${TRADE_ICONS.chevron}</button>
      ${s.hasContent ? `<button type="button" class="tcg-m3-sheet-row danger" id="tcgOptClearBtn"><span class="tcg-m3-sheet-row-l">${TRADE_ICONS.trash}<span>Vider l’échange en cours</span></span><span></span></button>` : ''}
    </div>
  `;

  if (window.TCGUi && typeof window.TCGUi.openBottomSheet === 'function') {
    const sheet = window.TCGUi.openBottomSheet({
      id: 'tcgTradeOptionsSheet',
      eyebrow: 'BOURSE D’ÉCHANGE',
      title: 'Options & outils',
      bodyHtml,
      maxWidth: '460px'
    });
    const bind = (id, fn) => {
      const b = $(id);
      if (b) b.onclick = () => { sheet.close(); fn(); };
    };
    bind('tcgOptEqBtn', equilibrateTradeWithCash);
    bind('tcgOptFaceBtn', openFaceToFaceModal);
    bind('tcgOptSwapBtn', swapTradeSides);
    bind('tcgOptRateBtn', () => { _tradeRateDrawerOpen = true; syncRateDrawerUi(); });
    bind('tcgOptQrBtn', () => $('tradeMobileMatchBtn')?.click());
    bind('tcgOptHistBtn', openTradeHistorySheet);
    bind('tcgOptDemoBtn', () => $('tradePresetDemoBtn')?.click());
    bind('tcgOptClearBtn', () => { clearTradeDraftState(); renderTradeVerdict(); toast('Échange vidé.'); });
    return;
  }
  _tradeRateDrawerOpen = !_tradeRateDrawerOpen;
  syncRateDrawerUi();
}

function openTradeHistorySheet() {
  const hist = loadTradeHistory();
  const netCumul = Math.round(hist.reduce((acc, h) => acc + Number(h.diff || 0), 0) * 100) / 100;
  const rowsHtml = hist.length
    ? hist.map((h, idx) => {
        const dt = h.at ? new Date(h.at).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
        const giveStr = (h.giveNames || []).slice(0, 2).join(', ') + ((h.giveNames || []).length > 2 ? ` +${h.giveNames.length - 2}` : '');
        const getStr = (h.getNames || []).slice(0, 2).join(', ') + ((h.getNames || []).length > 2 ? ` +${h.getNames.length - 2}` : '');
        const toneColor = h.tier === 'win' ? '#047857' : (h.tier === 'loss' ? '#DC2626' : 'var(--text)');
        return `
          <div class="tcg-trade-history-row">
            <div style="min-width:0;flex:1">
              <div style="font-weight:800;font-size:13px">${esc(dt)}${h.partner ? ` · ${esc(h.partner)}` : ''}</div>
              <div class="small muted">Donné : ${esc(giveStr || '—')}${h.cashGive > 0 ? ` (+${fmtMoney(h.cashGive)})` : ''}</div>
              <div class="small muted">Reçu : ${esc(getStr || '—')}${h.cashGet > 0 ? ` (+${fmtMoney(h.cashGet)})` : ''}</div>
            </div>
            <div class="flex" style="gap:6px;align-items:center">
              <strong class="mono" style="font-size:13px;color:${toneColor}">${h.diff >= 0 ? '+' : ''}${fmtMoney(h.diff)}</strong>
              <button type="button" class="ghost small" data-hsheet-copy="${idx}" style="min-height:38px;min-width:38px;display:grid;place-items:center" title="Copier">${TRADE_ICONS.copy}</button>
              <button type="button" class="ghost danger small" data-hsheet-del="${idx}" style="min-height:38px;min-width:38px;display:grid;place-items:center" aria-label="Supprimer">${TRADE_ICONS.close}</button>
            </div>
          </div>`;
      }).join('')
    : '<p class="small muted" style="text-align:center;padding:18px 8px">Aucun échange validé pour le moment. Concluez un échange pour archiver son reçu ici.</p>';

  if (window.TCGUi && typeof window.TCGUi.openBottomSheet === 'function') {
    const sheet = window.TCGUi.openBottomSheet({
      id: 'tcgTradeHistorySheet',
      eyebrow: hist.length ? `BILAN CUMULÉ : ${netCumul >= 0 ? '+' : ''}${fmtMoney(netCumul)}` : 'ARCHIVES LOCALES',
      title: `Historique des échanges (${hist.length})`,
      bodyHtml: `<div style="display:flex;flex-direction:column;gap:8px">${rowsHtml}</div>`,
      maxWidth: '520px'
    });
    sheet.body.querySelectorAll('[data-hsheet-copy]').forEach(btn => {
      btn.onclick = async () => {
        const h = hist[Number(btn.dataset.hsheetCopy)];
        if (!h || !h.receipt) return;
        try { await navigator.clipboard.writeText(h.receipt); tradeHaptic('light'); toast('Récapitulatif copié !'); } catch (e) {}
      };
    });
    sheet.body.querySelectorAll('[data-hsheet-del]').forEach(btn => {
      btn.onclick = () => {
        const next = loadTradeHistory();
        next.splice(Number(btn.dataset.hsheetDel), 1);
        saveTradeHistory(next);
        sheet.close();
        openTradeHistorySheet();
      };
    });
  }
}

function mountTradeStudioChrome() {
  injectTradeStudioStyles();
  ensurePickerExtraTabs();
  const panel = $('tradeAnalyzerPanel');
  if (!panel) return;

  if (!$('tcgTradeStickyHud')) {
    const hud = document.createElement('div');
    hud.id = 'tcgTradeStickyHud';
    hud.className = 'tcg-trade-sticky-hud';
    hud.innerHTML = `
      ${tradeHoloFanSvg('tq-tr-hero-fan')}
      <div class="tcg-m3-hud-top">
        <div class="tcg-m3-hud-copy">
          <div class="tcg-m3-hero-eyebrow">
            <span>ÉCHANGE PAIR-À-PAIR</span>
            <button type="button" id="tcgTradeRatePill" class="tcg-trade-rate-pill" hidden title="Modifier la décote de reprise">Reprise 100 %</button>
          </div>
          <div class="tcg-trade-delta-pill idle mono" id="tcgHudDeltaPill">Échange à la cote.</div>
          <div class="tcg-m3-hero-sub" id="tcgHudSubCopy">Comparez vos cartes en toute clarté.</div>
        </div>
        <button type="button" id="tcgTradeMoreBtn" class="tcg-m3-overflow-btn" title="Options de l’échange" aria-label="Options de l’échange">${TRADE_ICONS.more}</button>
      </div>
      <div id="tcgTradeDuelStrip" class="tcg-duel-strip" hidden>
        <button type="button" class="tcg-duel-side" id="tcgDuelGiveBtn" aria-label="Voir les cartes données">
          <span class="tcg-duel-stack" id="tcgDuelGiveStack"></span>
          <span class="tcg-duel-amt mono" id="tcgDuelGiveAmt">0 €</span>
        </button>
        <span class="tcg-duel-ratio mono" id="tcgDuelRatio">0 ⇄ 0</span>
        <button type="button" class="tcg-duel-side is-right" id="tcgDuelGetBtn" aria-label="Voir les cartes reçues">
          <span class="tcg-duel-amt mono" id="tcgDuelGetAmt">0 €</span>
          <span class="tcg-duel-stack" id="tcgDuelGetStack"></span>
        </button>
      </div>
      <div class="tcg-trade-meter-track" aria-hidden="true">
        <div class="tcg-trade-meter-fill" id="tcgHudMeterFill" style="left:50%;width:0%"></div>
        <div class="tcg-trade-meter-mid"></div>
      </div>
    `;
    panel.insertBefore(hud, panel.firstChild);

    $('tcgTradeMoreBtn').onclick = openTradeOptionsSheet;
    if ($('tcgDuelGiveBtn')) $('tcgDuelGiveBtn').onclick = () => { tradeState.mobileSide = 'give'; saveTradeDraft(); tradeHaptic('light'); syncTradeMobileTabsUi(); };
    if ($('tcgDuelGetBtn')) $('tcgDuelGetBtn').onclick = () => { tradeState.mobileSide = 'get'; saveTradeDraft(); tradeHaptic('light'); syncTradeMobileTabsUi(); };
    $('tcgTradeRatePill').onclick = () => {
      _tradeRateDrawerOpen = !_tradeRateDrawerOpen;
      syncRateDrawerUi();
    };
  }

  if (!$('tcgTradeSheetCap')) {
    const cap = document.createElement('div');
    cap.id = 'tcgTradeSheetCap';
    cap.className = 'tcg-m3-sheet-cap';
    cap.innerHTML = `
      <div id="tcgTradeMobileTabs" class="tcg-trade-mobile-tabs" role="tablist" aria-label="Choisir le lot">
        <button type="button" role="tab" class="tcg-trade-mob-tab active" data-trade-mside="give" aria-selected="true">
          <span class="tab-top">Je donne <span class="tab-cnt" id="tcgMobTabGiveCnt">0</span></span>
          <span class="tab-eur mono" id="tcgMobTabGiveEur">0,00 €</span>
        </button>
        <button type="button" role="tab" class="tcg-trade-mob-tab" data-trade-mside="get" aria-selected="false">
          <span class="tab-top">Je reçois <span class="tab-cnt" id="tcgMobTabGetCnt">0</span></span>
          <span class="tab-eur mono" id="tcgMobTabGetEur">0,00 €</span>
        </button>
      </div>
      <div id="tcgTradeRateDrawer" class="tcg-trade-rate-drawer" hidden>
        <div class="spread wrap" style="gap:6px">
          <span class="small" style="font-weight:800">Décote de reprise pro / rachat</span>
          <div class="flex" style="gap:4px">
            <button type="button" class="tcg-trade-rate-chip active" data-rate-side="give">Sur mon lot</button>
            <button type="button" class="tcg-trade-rate-chip" data-rate-side="get">Sur son lot</button>
          </div>
        </div>
        <div class="tcg-trade-rate-row">
          ${[100, 80, 75, 70, 60].map(p => `<button type="button" class="tcg-trade-rate-chip" data-rate-pct="${p}">${p} %</button>`).join('')}
          <span class="small muted" style="margin-left:auto">Libre :</span>
          <input id="tcgTradeRateInput" type="number" inputmode="numeric" min="10" max="100" step="1" class="tcg-trade-rate-input mono" value="100" aria-label="Pourcentage libre">
          <span class="small muted">%</span>
          <button type="button" id="tcgTradeRateDoneBtn" class="tcg-trade-rate-chip active">OK</button>
        </div>
      </div>
    `;
    const hud = $('tcgTradeStickyHud');
    if (hud) hud.insertAdjacentElement('afterend', cap);

    cap.querySelectorAll('#tcgTradeMobileTabs [data-trade-mside]').forEach(btn => {
      btn.onclick = () => {
        tradeState.mobileSide = btn.dataset.tradeMside === 'get' ? 'get' : 'give';
        saveTradeDraft();
        tradeHaptic('light');
        syncTradeMobileTabsUi();
      };
    });
    if ($('tcgTradeRateDoneBtn')) {
      $('tcgTradeRateDoneBtn').onclick = () => {
        _tradeRateDrawerOpen = false;
        syncRateDrawerUi();
      };
    }
    cap.querySelectorAll('[data-rate-pct]').forEach(btn => {
      btn.onclick = () => {
        setTradeRate(Number(btn.dataset.ratePct), tradeState.rateSide);
        if (Number(btn.dataset.ratePct) === 100) _tradeRateDrawerOpen = false;
        saveTradeDraft();
        tradeHaptic('light');
        updateTradeMetricsAndVerdictOnly();
      };
    });
    cap.querySelectorAll('[data-rate-side]').forEach(btn => {
      btn.onclick = () => {
        setTradeRate(tradeState.ratePct, btn.dataset.rateSide);
        saveTradeDraft();
        tradeHaptic('light');
        updateTradeMetricsAndVerdictOnly();
      };
    });
    const rInp = $('tcgTradeRateInput');
    if (rInp) {
      rInp.oninput = () => {
        const v = Number(rInp.value);
        if (Number.isFinite(v) && v >= 10 && v <= 100) {
          setTradeRate(v, tradeState.rateSide);
          saveTradeDraft();
          updateTradeMetricsAndVerdictOnly();
        }
      };
    }
  }

  mountLotDock('give');
  mountLotDock('get');

  if (!$('tcgTradeBottomDock')) {
    const bDock = document.createElement('div');
    bDock.id = 'tcgTradeBottomDock';
    bDock.className = 'tcg-trade-bottom-dock';
    bDock.innerHTML = `
      <div class="tcg-m3-dock-row">
        <button type="button" id="tcgDockAddBtn" class="tcg-m3-primary-cta">${TRADE_ICONS.plus}<span>Ajouter une carte à donner</span></button>
        <button type="button" id="tcgDockScanBtn" class="tcg-m3-tonal-btn" aria-label="Scanner une carte">${TRADE_ICONS.scan}</button>
        <button type="button" id="tcgTradeFaceBtn" class="tcg-m3-tonal-btn" hidden aria-label="Vue Face-à-Face">${TRADE_ICONS.table}</button>
        <button type="button" id="tcgTradeValidateBtn" class="tcg-m3-primary-cta is-confirm" hidden>${TRADE_ICONS.check}<span>Conclure l’échange</span></button>
      </div>
      <div class="tcg-m3-privacy-note">${TRADE_ICONS.lock}<span>Cotes de référence indicatives · Vos coûts d’achat restent privés.</span></div>
    `;
    panel.appendChild(bDock);
    $('tcgDockAddBtn').onclick = () => openTradePickerSheet(tradeState.mobileSide || 'give');
    $('tcgDockScanBtn').onclick = () => launchScannerForTradeSide(tradeState.mobileSide || 'get');
    $('tcgTradeFaceBtn').onclick = openFaceToFaceModal;
    $('tcgTradeValidateBtn').onclick = openConfirmTradeModal;
  }

  _tradeChromeMounted = true;
  syncTradeMobileTabsUi();
  syncRateDrawerUi();
}

function launchScannerForTradeSide(side) {
  const cleanSide = side === 'give' ? 'give' : 'get';
  _tradePendingScanSide = { side: cleanSide, at: Date.now() };
  if (window.TCGScan && typeof window.TCGScan.open === 'function') {
    window.TCGScan.open({
      scanMode: 'solo',
      onSelectQuery: q => {
        openTradePickerSheet(cleanSide);
        if ($('tcgTradePickerSearchInput')) {
          $('tcgTradePickerSearchInput').value = q || '';
          triggerTradePickerSearch();
        }
      }
    });
    toast(`Scannez puis appuyez sur « Bourse d'échange » (${cleanSide === 'give' ? 'Je donne' : 'Je reçois'}).`);
    return;
  }
  if (typeof openScannerForSearchOrAdd === 'function') {
    openScannerForSearchOrAdd($('tradeQuickSearch'), () => syncTradeCatalogQuickPanel());
  }
}

function swapTradeSides() {
  syncTradeMetaArrays();
  const tmpIds = tradeState.giveIds;
  tradeState.giveIds = tradeState.getIds;
  tradeState.getIds = tmpIds;
  const tmpMeta = tradeState.giveMeta;
  tradeState.giveMeta = tradeState.getMeta;
  tradeState.getMeta = tmpMeta;
  const tmpCash = tradeState.cashGiveEur;
  tradeState.cashGiveEur = tradeState.cashGetEur;
  tradeState.cashGetEur = tmpCash;
  syncCashInputsUi();
  saveTradeDraft();
  tradeHaptic('medium');
  renderTradeVerdict();
  toast('Lots « Je donne » et « Je reçois » inversés.');
}

function equilibrateTradeWithCash() {
  if (!_tradeLastSummary) return;
  const { diff } = _tradeLastSummary;
  if (Math.abs(diff) < 0.5) {
    toast('L’échange est déjà équilibré.');
    return;
  }
  if (diff < 0) {
    tradeState.cashGetEur = Math.round((Number(tradeState.cashGetEur || 0) + Math.abs(diff)) * 100) / 100;
    toast(`+${fmtMoney(Math.abs(diff))} ajoutés en cash reçu pour équilibrer.`);
  } else {
    const addGive = Math.round(diff * 100) / 100;
    tradeState.cashGiveEur = Math.round((Number(tradeState.cashGiveEur || 0) + addGive) * 100) / 100;
    toast(`+${fmtMoney(addGive)} ajoutés en cash donné pour équilibrer.`);
  }
  syncCashInputsUi();
  saveTradeDraft();
  tradeHaptic('success');
  updateTradeMetricsAndVerdictOnly();
}

// ═══════════════════════════════════════════════════════════════════════════
// ZOOM CARTE + VÉRIFICATION DIRECTE CARDMARKET (BOTTOM SHEET)
// ═══════════════════════════════════════════════════════════════════════════
function openTradeCardZoomSheet(card, meta, side, idx) {
  const pub = tradeStripPrivateFields(card);
  const cond = tradeCondInfo(meta && meta.cond);
  const lang = tradeNormLang(meta && meta.lang, pub);
  const px = tradeLineEffectivePrice(card, meta);
  const cmUrl = tradeBuildCardmarketUrl(pub);

  const bodyHtml = `
    <div style="display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center">
      <img src="${esc(tradeSafeFallbackImg(pub))}" alt="${esc(pub.full_name)}" style="width:205px;max-width:68vw;aspect-ratio:63/88;object-fit:contain;border-radius:12px;background:var(--panel2);box-shadow:0 10px 26px rgba(15,23,42,0.16)">
      <div>
        <strong style="font-size:17px;display:block">${esc(pub.full_name)}</strong>
        <div class="small muted">${esc(pub.set_name || pub.tcg)}${pub.card_num && pub.card_num !== '—' ? ' · #' + esc(pub.card_num) : ''} · ${esc(lang)} · ${esc(cond.label)}</div>
        <div class="mono" style="font-size:21px;font-weight:900;color:#0284C7;margin-top:4px">${fmtMoney(px)}</div>
      </div>
    </div>
  `;
  const footerHtml = `
    <button type="button" id="tcgZoomCmBtn" class="tcg-m3-tonal-btn" style="flex:1;min-height:48px;gap:6px;font-size:13.5px;font-weight:800">${TRADE_ICONS.external}<span>Cardmarket</span></button>
    <button type="button" id="tcgZoomEditPxBtn" class="tcg-m3-primary-cta" style="flex:1;min-height:48px;font-size:13.5px">Ajuster le prix</button>
  `;

  if (window.TCGUi && typeof window.TCGUi.openBottomSheet === 'function') {
    const sheet = window.TCGUi.openBottomSheet({
      id: 'tcgTradeZoomModal',
      eyebrow: esc(pub.tcg || 'CARTE'),
      title: pub.full_name || 'Aperçu carte',
      bodyHtml,
      footerHtml,
      maxWidth: '420px'
    });
    const cmBtn = $('tcgZoomCmBtn');
    if (cmBtn) cmBtn.onclick = () => tradeOpenExternalUrl(cmUrl);
    const edBtn = $('tcgZoomEditPxBtn');
    if (edBtn) {
      edBtn.onclick = () => {
        sheet.close();
        _tradeEditingLine = { side, idx };
        renderTradeVerdict();
        const inp = document.querySelector(`[data-price-input="${side}:${idx}"]`);
        if (inp) { inp.focus(); inp.select(); }
      };
    }
    return;
  }

  const old = $('tcgTradeZoomModal');
  if (old) old.remove();
  const bd = document.createElement('div');
  bd.id = 'tcgTradeZoomModal';
  bd.className = 'tcg-trade-modal-backdrop';
  bd.innerHTML = `<div class="tcg-trade-modal-card" style="max-width:400px">${bodyHtml}<div class="flex" style="gap:8px">${footerHtml}</div></div>`;
  document.body.appendChild(bd);
  bd.onclick = e => { if (e.target === bd) bd.remove(); };
  if ($('tcgZoomCmBtn')) $('tcgZoomCmBtn').onclick = () => tradeOpenExternalUrl(cmUrl);
  if ($('tcgZoomEditPxBtn')) {
    $('tcgZoomEditPxBtn').onclick = () => {
      bd.remove();
      _tradeEditingLine = { side, idx };
      renderTradeVerdict();
    };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// REGROUPEMENT VISUEL DES DOUBLONS + SWIPE-TO-REMOVE + STEPPER − N +
// ═══════════════════════════════════════════════════════════════════════════
function groupVisualLotEntries(entries) {
  const groups = [];
  const map = new Map();
  entries.forEach(e => {
    const cond = tradeCondInfo(e.meta && e.meta.cond).code;
    const lang = tradeNormLang(e.meta && e.meta.lang, e.card);
    const ag = (e.meta && e.meta.agreedEur != null) ? Number(e.meta.agreedEur).toFixed(2) : 'auto';
    const key = `${e.id}|${cond}|${lang}|${ag}`;
    if (!map.has(key)) {
      const grp = { key, card: e.card, meta: e.meta, id: e.id, lang, indices: [e.idx], firstIdx: e.idx };
      map.set(key, grp);
      groups.push(grp);
    } else {
      map.get(key).indices.push(e.idx);
    }
  });
  return groups;
}

function renderTradeLotGroupHtml(grp, side) {
  const c = grp.card;
  const idx = grp.firstIdx;
  const qty = grp.indices.length;
  const meta = grp.meta || { cond: 'NM', agreedEur: null, lang: grp.lang };
  const cond = tradeCondInfo(meta.cond);
  const lang = grp.lang || tradeNormLang(meta.lang, c);
  const basePx = tradeLineBasePrice(c);
  const unitPx = tradeLineEffectivePrice(c, meta);
  const linePx = Math.round(unitPx * qty * 100) / 100;
  const isOverridden = meta.agreedEur != null && Math.abs(unitPx - basePx) >= 0.01;
  const isEditing = Boolean(_tradeEditingLine && _tradeEditingLine.side === side && grp.indices.includes(_tradeEditingLine.idx));
  const imgSrc = tradeSafeFallbackImg(c);
  const maxStock = side === 'give' ? tradeOwnedStockForId(c.entry_id) : null;
  const usedCnt = side === 'give' ? tradeCountIdInSide('give', c.entry_id) : 0;
  const canInc = maxStock == null || usedCnt < maxStock;
  const stockChip = maxStock != null
    ? `<span class="small muted" style="font-size:11px;font-weight:700">Stock ${usedCnt}/${maxStock}</span>`
    : '';
  const idxCsv = grp.indices.join(',');
  const wishPill = (side === 'get' && tradeFindWishlistMatch(c))
    ? `<span class="tcg-trade-wish-pill">${TRADE_ICONS.heart}<span>Wishlist</span></span>`
    : '';

  const priceBlock = isEditing
    ? `<div class="tcg-trade-price-edit-group">
         <input type="number" inputmode="decimal" step="0.5" min="0" class="tcg-trade-price-inline mono" data-price-input="${side}:${idx}" data-grp-idxs="${idxCsv}" value="${unitPx.toFixed(2)}" aria-label="Prix unitaire d'accord">
         <button type="button" class="tcg-trade-price-ok-btn" data-price-confirm="${side}:${idx}" aria-label="Valider le prix">${TRADE_ICONS.check}</button>
       </div>`
    : `<button type="button" class="tcg-trade-price-btn mono" data-edit-price="${side}:${idx}" data-grp-idxs="${idxCsv}" title="Toucher pour ajuster le prix">
         <span>${fmtMoney(linePx)}</span>
         ${qty > 1 ? `<span class="small muted" style="font-size:10.5px;font-weight:700">${qty} × ${fmtMoney(unitPx)}</span>` : ((isOverridden || cond.mult < 1) && basePx > 0 ? `<span class="ref-strike">${fmtMoney(basePx)}</span>` : '')}
       </button>`;

  return `
    <div class="tcg-trade-swipe-wrap" data-swipe-wrap="${side}:${idxCsv}">
      <div class="tcg-trade-swipe-bg">${TRADE_ICONS.trash}<span>Retirer</span></div>
      <div class="tcg-trade-card-row" data-swipe-row="${side}:${idxCsv}" data-card-name="${esc(c.full_name || 'Carte')}">
        <img class="tcg-trade-card-thumb" src="${esc(imgSrc)}" alt="${esc(c.full_name || 'Carte')}" data-zoom-card="${side}:${idx}" title="Agrandir & vérifier sur Cardmarket">
        <div class="tcg-trade-card-meta">
          <div class="tcg-trade-card-title">${esc(c.full_name || 'Carte')}</div>
          <div class="tcg-trade-card-sub">${esc(c.set_name || '')} · #${esc(c.card_num || '—')}</div>
          <div class="tcg-trade-card-chips">
            <button type="button" class="tcg-trade-cond-btn ${cond.cls}" data-cond-cycle="${side}:${idx}" data-grp-idxs="${idxCsv}" title="Changer l'état (${cond.label})">${cond.code}${cond.mult < 1 ? ' · ' + Math.round(cond.mult * 100) + '%' : ''}</button>
            <button type="button" class="tcg-trade-lang-btn" data-lang-cycle="${side}:${idx}" data-grp-idxs="${idxCsv}" title="Changer la langue">${esc(lang)}</button>
            <div class="tcg-trade-stepper" aria-label="Quantité">
              <button type="button" data-rm-${side}="${grp.indices[grp.indices.length - 1]}" title="Retirer 1 exemplaire" aria-label="Retirer">−</button>
              <span class="mono">${qty}</span>
              <button type="button" data-dup-line="${side}:${idx}" ${canInc ? '' : 'disabled'} title="Ajouter 1 exemplaire" aria-label="Ajouter">+</button>
            </div>
            ${stockChip}
            ${wishPill}
          </div>
        </div>
        ${priceBlock}
      </div>
    </div>`;
}

function removeIndicesFromSide(side, indices, cardName) {
  const uniqSortedDesc = Array.from(new Set(indices.map(Number).filter(n => Number.isInteger(n) && n >= 0))).sort((a, b) => b - a);
  if (!uniqSortedDesc.length) return;
  captureUndoSnapshot(cardName);
  syncTradeMetaArrays();
  uniqSortedDesc.forEach(idx => {
    if (side === 'give') {
      tradeState.giveIds.splice(idx, 1);
      tradeState.giveMeta.splice(idx, 1);
    } else {
      tradeState.getIds.splice(idx, 1);
      tradeState.getMeta.splice(idx, 1);
    }
  });
  _tradeEditingLine = null;
  saveTradeDraft();
  tradeHaptic('warning');
  renderTradeVerdict();
  showUndoForRemoved(cardName);
}

function bindLotRowEvents(container, side) {
  if (!container) return;
  const rmAttr = side === 'give' ? 'rmGive' : 'rmGet';

  container.querySelectorAll('[data-zoom-card]').forEach(img => {
    img.onclick = () => {
      const [sd, idxStr] = img.dataset.zoomCard.split(':');
      const idx = Number(idxStr);
      const ids = sd === 'give' ? tradeState.giveIds : tradeState.getIds;
      const metas = sd === 'give' ? tradeState.giveMeta : tradeState.getMeta;
      const card = findTradeCardById(ids[idx]);
      if (card) openTradeCardZoomSheet(card, metas[idx], sd, idx);
    };
  });

  container.querySelectorAll(`[data-rm-${side}]`).forEach(b => {
    b.onclick = () => {
      const idx = Number(b.dataset[rmAttr]);
      const row = b.closest('[data-card-name]');
      const nm = row ? row.dataset.cardName : 'Carte';
      removeIndicesFromSide(side, [idx], nm);
    };
  });

  container.querySelectorAll('[data-swipe-row]').forEach(row => {
    let startX = 0, startY = 0, dx = 0, tracking = false;
    const bg = row.parentElement ? row.parentElement.querySelector('.tcg-trade-swipe-bg') : null;
    row.addEventListener('touchstart', ev => {
      if (!ev.touches || ev.touches.length !== 1) return;
      if (ev.target && ev.target.closest && ev.target.closest('input, button')) return;
      startX = ev.touches[0].clientX;
      startY = ev.touches[0].clientY;
      dx = 0;
      tracking = true;
      row.classList.add('swiping');
    }, { passive: true });
    row.addEventListener('touchmove', ev => {
      if (!tracking || !ev.touches || !ev.touches[0]) return;
      const mx = ev.touches[0].clientX - startX;
      const my = ev.touches[0].clientY - startY;
      if (Math.abs(my) > Math.abs(mx) && Math.abs(dx) < 10) {
        tracking = false;
        row.classList.remove('swiping');
        row.style.transform = '';
        if (bg) bg.style.opacity = '0';
        return;
      }
      if (mx < 0) {
        dx = Math.max(-130, mx);
        row.style.transform = `translateX(${dx}px)`;
        if (bg) bg.style.opacity = String(Math.min(1, Math.abs(dx) / 72));
      }
    }, { passive: true });
    const endSwipe = () => {
      if (!tracking) return;
      tracking = false;
      row.classList.remove('swiping');
      if (dx <= -84) {
        const spec = String(row.dataset.swipeRow || '');
        const [sd, csv] = spec.split(':');
        const idxs = String(csv || '').split(',').map(Number);
        removeIndicesFromSide(sd, idxs, row.dataset.cardName || 'Carte');
      } else {
        row.style.transform = '';
        if (bg) bg.style.opacity = '0';
      }
    };
    row.addEventListener('touchend', endSwipe, { passive: true });
    row.addEventListener('touchcancel', endSwipe, { passive: true });
  });

  container.querySelectorAll('[data-cond-cycle]').forEach(b => {
    b.onclick = () => {
      const [s, idxStr] = b.dataset.condCycle.split(':');
      const idxs = b.dataset.grpIdxs ? b.dataset.grpIdxs.split(',').map(Number) : [Number(idxStr)];
      syncTradeMetaArrays();
      const metaArr = s === 'give' ? tradeState.giveMeta : tradeState.getMeta;
      const firstM = metaArr[idxs[0]];
      if (!firstM) return;
      const nextCode = tradeNextCondCode(firstM.cond);
      idxs.forEach(i => {
        if (metaArr[i]) {
          metaArr[i].cond = nextCode;
          metaArr[i].agreedEur = null;
        }
      });
      saveTradeDraft();
      tradeHaptic('light');
      renderTradeVerdict();
    };
  });

  container.querySelectorAll('[data-lang-cycle]').forEach(b => {
    b.onclick = () => {
      const [s, idxStr] = b.dataset.langCycle.split(':');
      const idxs = b.dataset.grpIdxs ? b.dataset.grpIdxs.split(',').map(Number) : [Number(idxStr)];
      syncTradeMetaArrays();
      const ids = s === 'give' ? tradeState.giveIds : tradeState.getIds;
      const metaArr = s === 'give' ? tradeState.giveMeta : tradeState.getMeta;
      const firstCard = findTradeCardById(ids[idxs[0]]);
      const curLang = tradeNormLang(metaArr[idxs[0]] && metaArr[idxs[0]].lang, firstCard);
      const nextL = tradeNextLang(curLang);
      idxs.forEach(i => {
        if (metaArr[i]) metaArr[i].lang = nextL;
      });
      saveTradeDraft();
      tradeHaptic('light');
      renderTradeVerdict();
    };
  });

  container.querySelectorAll('[data-dup-line]').forEach(b => {
    b.onclick = () => {
      const [s, idxStr] = b.dataset.dupLine.split(':');
      const idx = Number(idxStr);
      if (!tradeCanAddToSide(s)) return;
      syncTradeMetaArrays();
      const ids = s === 'give' ? tradeState.giveIds : tradeState.getIds;
      const metas = s === 'give' ? tradeState.giveMeta : tradeState.getMeta;
      const tid = ids[idx];
      if (!tid) return;
      if (s === 'give') {
        const maxStock = tradeOwnedStockForId(tid);
        if (maxStock != null && tradeCountIdInSide('give', tid) >= maxStock) {
          toast(`Stock maximum atteint (${maxStock} ex.).`);
          return;
        }
      }
      ids.push(tid);
      metas.push(Object.assign({}, metas[idx] || { cond: 'NM', agreedEur: null, lang: null }));
      saveTradeDraft();
      tradeHaptic('light');
      renderTradeVerdict();
    };
  });

  container.querySelectorAll('[data-edit-price]').forEach(b => {
    b.onclick = () => {
      const [s, idxStr] = b.dataset.editPrice.split(':');
      _tradeEditingLine = { side: s, idx: Number(idxStr) };
      renderTradeVerdict();
      const inp = container.querySelector(`[data-price-input="${s}:${idxStr}"]`);
      if (inp) {
        inp.focus();
        inp.select();
      }
    };
  });

  container.querySelectorAll('[data-price-input]').forEach(inp => {
    let committed = false;
    const commit = () => {
      if (committed) return;
      committed = true;
      const [s, idxStr] = inp.dataset.priceInput.split(':');
      const idxs = inp.dataset.grpIdxs ? inp.dataset.grpIdxs.split(',').map(Number) : [Number(idxStr)];
      syncTradeMetaArrays();
      const metaArr = s === 'give' ? tradeState.giveMeta : tradeState.getMeta;
      const raw = String(inp.value || '').trim().replace(',', '.');
      idxs.forEach(i => {
        if (!metaArr[i]) return;
        if (raw === '') {
          metaArr[i].agreedEur = null;
        } else {
          const v = Number(raw);
          if (Number.isFinite(v) && v >= 0) metaArr[i].agreedEur = Math.round(v * 100) / 100;
        }
      });
      _tradeEditingLine = null;
      saveTradeDraft();
      tradeHaptic('light');
      renderTradeVerdict();
    };
    const okBtn = container.querySelector(`[data-price-confirm="${inp.dataset.priceInput}"]`);
    if (okBtn) {
      okBtn.onmousedown = ev => { ev.preventDefault(); };
      okBtn.onclick = commit;
    }
    inp.onblur = commit;
    inp.onkeydown = ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
      else if (ev.key === 'Escape') { committed = true; _tradeEditingLine = null; renderTradeVerdict(); }
    };
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// SUGGESTIONS D'ÉQUILIBRAGE INTELLIGENTES
// ═══════════════════════════════════════════════════════════════════════════
function buildGapCloserSuggestions(diff, ratePct, rateSide) {
  const absDiff = Math.abs(diff);
  if (absDiff < 2.0) return { targetSide: null, items: [] };
  const { items, marketRefs } = getTradeCatalogPool();
  const giveMult = rateSide === 'give' ? Math.max(0.1, ratePct / 100) : 1.0;
  const getMult = rateSide === 'get' ? Math.max(0.1, ratePct / 100) : 1.0;

  if (diff > 0) {
    const needed = absDiff / giveMult;
    const owned = items.filter(c => c.record_kind !== 'watch' && c.status !== 'sold');
    const dupes = owned.filter(c => Number(c.quantity || 1) >= 2 || /echang/i.test(String(c.binder_tag || '')));
    const srcPool = dupes.length ? dupes : owned;
    const picked = srcPool
      .filter(c => {
        const px = tradeLineBasePrice(c);
        const maxS = Math.max(1, Number(c.quantity || 1));
        return px >= Math.max(1, needed * 0.45) && px <= needed * 1.45 && tradeCountIdInSide('give', c.entry_id) < maxS;
      })
      .sort((a, b) => Math.abs(tradeLineBasePrice(a) - needed) - Math.abs(tradeLineBasePrice(b) - needed))
      .slice(0, 2);
    return { targetSide: 'give', needed, items: picked };
  }

  const needed = absDiff / getMult;
  const wish = items.filter(c => c.record_kind === 'watch' || c.status === 'watch');
  const pool = [...wish, ...marketRefs];
  const seen = new Set();
  const picked = pool
    .filter(c => {
      const k = `${c.full_name}|${c.card_num}`;
      if (seen.has(k)) return false;
      seen.add(k);
      const px = tradeLineBasePrice(c);
      return px >= Math.max(1, needed * 0.45) && px <= needed * 1.45 && tradeCountIdInSide('get', c.entry_id) === 0;
    })
    .sort((a, b) => Math.abs(tradeLineBasePrice(a) - needed) - Math.abs(tradeLineBasePrice(b) - needed))
    .slice(0, 2);
  return { targetSide: 'get', needed, items: picked };
}

// ═══════════════════════════════════════════════════════════════════════════
// CALCUL + MISE À JOUR CHIRURGICALE DU HERO, SEGMENTED CONTROL & VERDICT
// ═══════════════════════════════════════════════════════════════════════════
function computeTradeSummarySnapshot() {
  syncTradeMetaArrays();
  const giveEntries = tradeState.giveIds.map((id, idx) => ({ id, idx, card: findTradeCardById(id), meta: tradeState.giveMeta[idx] })).filter(x => x.card);
  const getEntries = tradeState.getIds.map((id, idx) => ({ id, idx, card: findTradeCardById(id), meta: tradeState.getMeta[idx] })).filter(x => x.card);

  const customGive = Math.max(0, Number(String($('tradeGiveCustomEur')?.value || '0').replace(',', '.')) || 0);
  const customGet = Math.max(0, Number(String($('tradeGetCustomEur')?.value || '0').replace(',', '.')) || 0);
  const cashGive = Math.max(0, Number(tradeState.cashGiveEur || 0) || 0);
  const cashGet = Math.max(0, Number(tradeState.cashGetEur || 0) || 0);

  const ratePct = Math.max(10, Math.min(100, Number(tradeState.ratePct || 100)));
  const rateSide = tradeState.rateSide === 'get' ? 'get' : 'give';

  const giveCardsSum = giveEntries.reduce((s, e) => s + tradeLineEffectivePrice(e.card, e.meta), 0);
  const getCardsSum = getEntries.reduce((s, e) => s + tradeLineEffectivePrice(e.card, e.meta), 0);

  const giveRaw = giveCardsSum + customGive + cashGive;
  const getRaw = getCardsSum + customGet + cashGet;
  const giveNet = (rateSide === 'give' ? (giveCardsSum + customGive) * (ratePct / 100) : (giveCardsSum + customGive)) + cashGive;
  const getTotal = (rateSide === 'get' ? (getCardsSum + customGet) * (ratePct / 100) : (getCardsSum + customGet)) + cashGet;

  const diff = getTotal - giveNet;
  const baseRef = Math.max(0.01, giveNet || getTotal || 1);
  const diffPct = (diff / baseRef) * 100;
  const avgTrend = arr => arr.length ? arr.reduce((s, e) => s + (typeof itemTrendPct === 'function' ? itemTrendPct(e.card) : 0), 0) / arr.length : 0;
  const tGive = avgTrend(giveEntries), tGet = avgTrend(getEntries);

  const hasContent = Boolean(giveEntries.length || getEntries.length || customGive || customGet || cashGive || cashGet);
  let tier = 'idle';
  if (hasContent) {
    if (diffPct > 3.0) tier = 'win';
    else if (diffPct >= -8.0) tier = 'fair';
    else tier = 'loss';
  }

  _tradeLastSummary = {
    giveEntries, getEntries, giveCardsSum, getCardsSum,
    cashGive, cashGet, customGive, customGet,
    giveRaw, getRaw, giveNet, getTotal, diff, diffPct,
    modePct: ratePct, ratePct, rateSide, tier, tGive, tGet, hasContent
  };
  return _tradeLastSummary;
}

function updateTradeMetricsAndVerdictOnly() {
  mountTradeStudioChrome();
  const s = computeTradeSummarySnapshot();
  const { giveEntries, getEntries, cashGive, cashGet, giveRaw, giveNet, getTotal, diff, diffPct, ratePct, rateSide, tier, hasContent } = s;

  if ($('tradeGiveTotal')) $('tradeGiveTotal').textContent = fmtMoney(giveRaw) + (ratePct < 100 && rateSide === 'give' ? ` → ${fmtMoney(giveNet)} (${ratePct}%)` : '');
  if ($('tradeGetTotal')) $('tradeGetTotal').textContent = fmtMoney(getTotal);

  const hud = $('tcgTradeStickyHud');
  if (hud) {
    hud.classList.remove('tone-win', 'tone-fair', 'tone-loss');
    if (tier !== 'idle') hud.classList.add('tone-' + tier);
  }

  syncRateDrawerUi();

  const deltaPill = $('tcgHudDeltaPill');
  const subCopy = $('tcgHudSubCopy');
  const meterFill = $('tcgHudMeterFill');
  if (deltaPill) {
    deltaPill.className = `tcg-trade-delta-pill ${tier} mono`;
    if (!hasContent) {
      deltaPill.textContent = 'Échange à la cote.';
    } else if (tier === 'win') {
      deltaPill.textContent = `Bon deal · +${fmtMoney(diff)}`;
    } else if (tier === 'fair') {
      deltaPill.textContent = Math.abs(diff) < 1 ? 'Échange équilibré.' : `Équilibré · ${diff >= 0 ? '+' : ''}${fmtMoney(diff)}`;
    } else {
      deltaPill.textContent = `Écart · ${fmtMoney(diff)}`;
    }
  }
  if (subCopy) {
    if (!hasContent) {
      subCopy.textContent = 'Comparez vos cartes en toute clarté.';
    } else {
      const pctTxt = `${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1).replace('.', ',')} %`;
      subCopy.textContent = `${giveEntries.length} donnée${giveEntries.length > 1 ? 's' : ''} · ${getEntries.length} reçue${getEntries.length > 1 ? 's' : ''} (${pctTxt})`;
    }
  }
  const duelStrip = $('tcgTradeDuelStrip');
  if (duelStrip) {
    duelStrip.hidden = !hasContent;
    if (hasContent) {
      const renderMiniStack = (entries) => {
        if (!entries.length) return '<span class="small" style="opacity:.7">—</span>';
        const show = entries.slice(0, 3);
        const extra = entries.length - show.length;
        return show.map(e => `<img class="tcg-duel-mini" src="${esc(tradeSafeFallbackImg(e.card))}" alt="">`).join('')
          + (extra > 0 ? `<span class="tcg-duel-more">+${extra}</span>` : '');
      };
      if ($('tcgDuelGiveStack')) $('tcgDuelGiveStack').innerHTML = renderMiniStack(giveEntries);
      if ($('tcgDuelGetStack')) $('tcgDuelGetStack').innerHTML = renderMiniStack(getEntries);
      if ($('tcgDuelGiveAmt')) $('tcgDuelGiveAmt').textContent = fmtMoney(giveNet);
      if ($('tcgDuelGetAmt')) $('tcgDuelGetAmt').textContent = fmtMoney(getTotal);
      if ($('tcgDuelRatio')) $('tcgDuelRatio').textContent = `${giveEntries.length} ⇄ ${getEntries.length}`;
    }
  }
  if (meterFill) {
    if (!hasContent) {
      meterFill.style.left = '50%';
      meterFill.style.width = '0%';
      meterFill.style.background = 'rgba(255,255,255,0.6)';
    } else {
      const clamped = Math.max(-50, Math.min(50, diffPct * 1.15));
      const color = tier === 'win' ? '#6EE7B7' : (tier === 'fair' ? '#FDE68A' : '#FDA4AF');
      meterFill.style.background = color;
      if (clamped >= 0) {
        meterFill.style.left = '50%';
        meterFill.style.width = `${Math.max(4, clamped)}%`;
      } else {
        const w = Math.max(4, Math.abs(clamped));
        meterFill.style.left = `${50 - w}%`;
        meterFill.style.width = `${w}%`;
      }
    }
  }

  // Onglets segmentés Carbon (totaux affichés UNE SEULE FOIS)
  if ($('tcgMobTabGiveCnt')) $('tcgMobTabGiveCnt').textContent = String(giveEntries.length);
  if ($('tcgMobTabGiveEur')) $('tcgMobTabGiveEur').textContent = fmtMoney(giveNet) + (cashGive > 0 ? ' + cash' : '');
  if ($('tcgMobTabGetCnt')) $('tcgMobTabGetCnt').textContent = String(getEntries.length);
  if ($('tcgMobTabGetEur')) $('tcgMobTabGetEur').textContent = fmtMoney(getTotal) + (cashGet > 0 ? ' + cash' : '');
  syncTradeMobileTabsUi();

  const vBox = $('tradeVerdictBox');
  if (!vBox) return s;

  if (!hasContent) {
    vBox.classList.add('ts-v4-empty');
    vBox.innerHTML = '';
    return s;
  }

  vBox.classList.remove('ts-v4-empty');

  let statusTheme;
  if (tier === 'win') {
    statusTheme = {
      cls: 'win',
      badgeBg: '#059669',
      badge: 'BON DEAL · VERT',
      headline: `+${fmtMoney(diff)} (+${diffPct.toFixed(1).replace('.', ',')} %) en votre faveur`
    };
  } else if (tier === 'fair') {
    statusTheme = {
      cls: 'fair',
      badgeBg: '#D97706',
      badge: 'ÉQUILIBRÉ · JAUNE',
      headline: Math.abs(diff) < 1
        ? 'Échange équilibré à la cote'
        : `Écart modéré de ${diff >= 0 ? '+' : ''}${fmtMoney(diff)} (${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1).replace('.', ',')} %)`
    };
  } else {
    statusTheme = {
      cls: 'loss',
      badgeBg: '#DC2626',
      badge: 'DÉFAVORABLE · ROUGE',
      headline: `Écart de ${fmtMoney(Math.abs(diff))} (${diffPct.toFixed(1).replace('.', ',')} %) — demandez un complément`
    };
  }

  const gapSug = buildGapCloserSuggestions(diff, ratePct, rateSide);
  const showGapBar = Math.abs(diff) >= 2.0;
  const gapHtml = showGapBar ? `
    <div class="tcg-trade-suggest-chips">
      <button type="button" class="tcg-trade-suggest-chip" id="tcgVerdictEqBtn">${TRADE_ICONS.scale}<span>Équilibrer (+${fmtMoney(Math.abs(diff))} cash)</span></button>
      ${gapSug.items.map(sc => `
        <button type="button" class="tcg-trade-suggest-chip" data-gap-add="${gapSug.targetSide}:${esc(String(sc.entry_id))}">
          <span>+ ${esc(sc.full_name || 'Carte')}</span>
          <strong class="mono">${fmtMoney(tradeLineBasePrice(sc))}</strong>
        </button>`).join('')}
    </div>` : '';

  vBox.innerHTML = `
    <div class="tcg-trade-verdict-card ${statusTheme.cls}">
      <div class="flex wrap" style="gap:8px;align-items:center">
        <span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${statusTheme.badgeBg};color:#fff;font-size:10.5px;font-weight:850;letter-spacing:0.4px">${esc(statusTheme.badge)}</span>
        <strong style="font-size:13.5px;color:var(--text)">${esc(statusTheme.headline)}</strong>
      </div>
      ${gapHtml}
    </div>
  `;

  if ($('tcgVerdictEqBtn')) $('tcgVerdictEqBtn').onclick = equilibrateTradeWithCash;
  vBox.querySelectorAll('[data-gap-add]').forEach(btn => {
    btn.onclick = () => {
      const [sd, eid] = btn.dataset.gapAdd.split(':');
      const card = findTradeCardById(eid);
      if (card) window.addCardToTrade(card, sd, false);
    };
  });

  return s;
}

function renderTradeVerdict() {
  mountTradeStudioChrome();
  const panel = $('tradeAnalyzerPanel');
  if (!panel) return;
  const s = updateTradeMetricsAndVerdictOnly();

  if ($('tradeGiveList')) {
    const groupsGive = groupVisualLotEntries(s.giveEntries);
    const nextHint = (groupsGive.length > 0 && s.getEntries.length === 0)
      ? `<button type="button" class="tcg-m3-next-step" data-go-side="get"><span>Étape 2 · Choisir ce que je reçois</span>${TRADE_ICONS.chevron}</button>`
      : '';
    $('tradeGiveList').innerHTML = groupsGive.length
      ? groupsGive.map(g => renderTradeLotGroupHtml(g, 'give')).join('') + nextHint
      : `<div class="tcg-m3-empty">
           <div class="tcg-m3-empty-art">${tradeHoloFanSvg('tcg-m3-empty-fan')}</div>
           <div class="tcg-m3-empty-title">Sélectionnez vos cartes à donner</div>
           <div class="tcg-m3-empty-sub">Piochez dans vos doublons, votre classeur ou scannez directement.</div>
         </div>`;
    bindLotRowEvents($('tradeGiveList'), 'give');
    $('tradeGiveList').querySelectorAll('[data-go-side]').forEach(b => {
      b.onclick = () => {
        tradeState.mobileSide = b.dataset.goSide;
        saveTradeDraft();
        tradeHaptic('light');
        syncTradeMobileTabsUi();
      };
    });
  }

  if ($('tradeGetList')) {
    const groupsGet = groupVisualLotEntries(s.getEntries);
    const nextHint = (groupsGet.length > 0 && s.giveEntries.length === 0)
      ? `<button type="button" class="tcg-m3-next-step" data-go-side="give"><span>Étape suivante · Choisir ce que je donne</span>${TRADE_ICONS.chevron}</button>`
      : '';
    $('tradeGetList').innerHTML = groupsGet.length
      ? groupsGet.map(g => renderTradeLotGroupHtml(g, 'get')).join('') + nextHint
      : `<div class="tcg-m3-empty">
           <div class="tcg-m3-empty-art">${tradeHoloFanSvg('tcg-m3-empty-fan')}</div>
           <div class="tcg-m3-empty-title">Ajoutez les cartes à recevoir</div>
           <div class="tcg-m3-empty-sub">Scannez la carte de votre partenaire ou recherchez-la au catalogue.</div>
         </div>`;
    bindLotRowEvents($('tradeGetList'), 'get');
    $('tradeGetList').querySelectorAll('[data-go-side]').forEach(b => {
      b.onclick = () => {
        tradeState.mobileSide = b.dataset.goSide;
        saveTradeDraft();
        tradeHaptic('light');
        syncTradeMobileTabsUi();
      };
    });
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// EXPORT VISUEL PNG FACE-À-FACE (1080×1350 · REPLI SVG GARANTI · ZÉRO PRIVÉ)
// ═══════════════════════════════════════════════════════════════════════════
function _loadImgForCanvas(src) {
  return new Promise(resolve => {
    if (!src) { resolve(null); return; }
    const im = new Image();
    if (/^https?:/i.test(src)) im.crossOrigin = 'anonymous';
    const to = setTimeout(() => resolve(null), 2600);
    im.onload = () => { clearTimeout(to); resolve(im); };
    im.onerror = () => { clearTimeout(to); resolve(null); };
    im.src = src;
  });
}

async function _loadCardThumbForCanvas(pub) {
  const primary = tradeSafeFallbackImg(pub);
  const im = await _loadImgForCanvas(primary);
  if (im) return im;
  const svgFb = tradeFallbackSvgDataUri(pub);
  if (svgFb && svgFb !== primary) return await _loadImgForCanvas(svgFb);
  return null;
}

function _canvasRoundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

async function buildFacePngDataUrl() {
  const s = _tradeLastSummary || computeTradeSummarySnapshot();
  if (!s || !s.hasContent) return null;

  const W = 1080, H = 1350;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');

  // Fond Océan → Cobalt signature TCG Quant
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#033A5A');
  bgGrad.addColorStop(0.45, '#074F82');
  bgGrad.addColorStop(1, '#172554');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
  ctx.lineWidth = 3;
  _canvasRoundRect(ctx, 28, 28, W - 56, H - 56, 28);
  ctx.stroke();

  ctx.fillStyle = '#BAE6FD';
  ctx.font = '800 22px system-ui, sans-serif';
  ctx.fillText('TCG QUANT · ACCORD D’ÉCHANGE FACE-À-FACE', 64, 92);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 40px system-ui, sans-serif';
  const rateTitle = s.ratePct < 100
    ? `Échange (${s.rateSide === 'give' ? 'reprise' : 'rachat'} à ${s.ratePct} %)`
    : 'Accord entre collectionneurs';
  ctx.fillText(rateTitle, 64, 144);
  ctx.fillStyle = '#BAE6FD';
  ctx.font = '600 22px system-ui, sans-serif';
  ctx.fillText(new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }), W - 320, 92);

  const toneColor = s.tier === 'win' ? '#10B981' : (s.tier === 'fair' ? '#F59E0B' : '#F43F5E');
  ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
  _canvasRoundRect(ctx, 64, 180, W - 128, 170, 22);
  ctx.fill();
  ctx.strokeStyle = toneColor;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#BAE6FD';
  ctx.font = '700 20px system-ui, sans-serif';
  ctx.fillText('LOT DONNÉ', 100, 226);
  ctx.textAlign = 'right';
  ctx.fillText('LOT REÇU', W - 100, 226);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(fmtMoney(s.giveNet), 100, 282);
  ctx.textAlign = 'right';
  ctx.fillText(fmtMoney(s.getTotal), W - 100, 282);

  ctx.textAlign = 'center';
  const deltaTxt = `${s.diff >= 0 ? '+' : ''}${fmtMoney(s.diff)} (${s.diffPct >= 0 ? '+' : ''}${s.diffPct.toFixed(1).replace('.', ',')} %)`;
  ctx.fillStyle = toneColor;
  _canvasRoundRect(ctx, W / 2 - 175, 226, 350, 56, 28);
  ctx.fill();
  ctx.fillStyle = s.tier === 'loss' ? '#FFFFFF' : '#0B1220';
  ctx.font = '900 26px system-ui, sans-serif';
  ctx.fillText(deltaTxt, W / 2, 263);

  const gX = 110, gY = 314, gW = W - 220, gH = 12;
  ctx.fillStyle = 'rgba(255,255,255,0.20)';
  _canvasRoundRect(ctx, gX, gY, gW, gH, 6);
  ctx.fill();
  const clamped = Math.max(-50, Math.min(50, s.diffPct * 1.15));
  const half = gW / 2;
  ctx.fillStyle = toneColor;
  if (clamped >= 0) {
    _canvasRoundRect(ctx, gX + half, gY, Math.max(12, (clamped / 50) * half), gH, 6);
  } else {
    const fw = Math.max(12, (Math.abs(clamped) / 50) * half);
    _canvasRoundRect(ctx, gX + half - fw, gY, fw, gH, 6);
  }
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(gX + half - 2, gY - 4, 4, gH + 8);

  const drawColumn = async (title, entries, cashEur, colX, colW) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    _canvasRoundRect(ctx, colX, 384, colW, 820, 22);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#BAE6FD';
    ctx.font = '800 24px system-ui, sans-serif';
    ctx.fillText(`${title} (${entries.length})`, colX + 24, 430);

    const grouped = groupVisualLotEntries(entries).slice(0, 6);
    let y = 456;
    for (const grp of grouped) {
      const pub = tradeStripPrivateFields(grp.card);
      const qty = grp.indices.length;
      const unitPx = tradeLineEffectivePrice(grp.card, grp.meta);
      const cond = tradeCondInfo(grp.meta && grp.meta.cond).code;
      const lang = grp.lang || tradeNormLang(grp.meta && grp.meta.lang, pub);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      _canvasRoundRect(ctx, colX + 18, y, colW - 36, 102, 14);
      ctx.fill();

      const im = await _loadCardThumbForCanvas(pub);
      if (im) {
        try { ctx.drawImage(im, colX + 30, y + 11, 58, 80); } catch (e) {}
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 22px system-ui, sans-serif';
      const label = (qty > 1 ? `${qty}× ` : '') + String(pub.full_name || 'Carte');
      ctx.fillText(label.slice(0, 22), colX + 102, y + 44);
      ctx.fillStyle = '#CBD5E1';
      ctx.font = '600 18px system-ui, sans-serif';
      const sub = `${pub.card_num && pub.card_num !== '—' ? '#' + pub.card_num + ' · ' : ''}${lang} · ${cond}`;
      ctx.fillText(sub.slice(0, 26), colX + 102, y + 76);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#7DD3FC';
      ctx.font = '900 24px system-ui, sans-serif';
      ctx.fillText(fmtMoney(unitPx * qty), colX + colW - 32, y + 60);
      ctx.textAlign = 'left';
      y += 114;
    }
    if (entries.length > 6) {
      ctx.fillStyle = '#CBD5E1';
      ctx.font = '700 19px system-ui, sans-serif';
      ctx.fillText(`+ ${entries.length - 6} autre(s) carte(s)…`, colX + 26, y + 20);
      y += 34;
    }
    if (cashEur > 0) {
      ctx.fillStyle = 'rgba(253, 230, 138, 0.16)';
      _canvasRoundRect(ctx, colX + 18, Math.min(y, 1126), colW - 36, 58, 12);
      ctx.fill();
      ctx.fillStyle = '#FEF3C7';
      ctx.font = '800 22px system-ui, sans-serif';
      ctx.fillText('Complément cash', colX + 32, Math.min(y, 1126) + 37);
      ctx.textAlign = 'right';
      ctx.fillText(`+ ${fmtMoney(cashEur)}`, colX + colW - 32, Math.min(y, 1126) + 37);
      ctx.textAlign = 'left';
    }
  };

  await drawColumn('LOT DONNÉ', s.giveEntries, s.cashGive, 64, 464);
  await drawColumn('LOT REÇU', s.getEntries, s.cashGet, 552, 464);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#BAE6FD';
  ctx.font = '600 20px system-ui, sans-serif';
  ctx.fillText('Cotes de référence indicatives · Accord libre entre collectionneurs · TCG Quant', W / 2, H - 62);

  let outUrl = '';
  try {
    outUrl = cv.toDataURL('image/png');
  } catch (e) {
    ctx.fillStyle = '#033A5A';
    ctx.fillRect(0, 0, W, H);
    outUrl = cv.toDataURL('image/png');
  }
  cv.width = 0; cv.height = 0;
  return outUrl;
}

async function exportFacePng() {
  try {
    toast('Génération de la carte d’échange PNG…');
    const url = await buildFacePngDataUrl();
    if (!url) { toast('Ajoutez des cartes avant d’exporter.'); return null; }
    const fname = `TCGQuant_Echange_${new Date().toISOString().slice(0, 10)}.png`;
    if (window.TCGUi && typeof window.TCGUi.shareOrDownloadPng === 'function') {
      await window.TCGUi.shareOrDownloadPng(url, fname, 'Accord d’échange TCG Quant', 'Synthèse d’échange générée par TCG Quant');
    } else {
      const a = document.createElement('a');
      a.href = url; a.download = fname; a.click();
    }
    toast('Image PNG d’échange prête !');
    return url;
  } catch (e) {
    toast('Erreur export PNG : ' + ((e && e.message) || e));
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// MODE FACE-À-FACE (BOTTOM SHEET MOBILE · ZÉRO FUITE PRIVÉE)
// ═══════════════════════════════════════════════════════════════════════════
function buildTradeReceiptText(sum, partner) {
  if (!sum) return '';
  const fmtLines = (arr) => arr.map(e => {
    const cond = tradeCondInfo(e.meta && e.meta.cond).code;
    const lang = tradeNormLang(e.meta && e.meta.lang, e.card);
    const px = tradeLineEffectivePrice(e.card, e.meta);
    return `  - ${e.card.full_name || 'Carte'}${e.card.card_num && e.card.card_num !== '—' ? ' #' + e.card.card_num : ''} [${lang} · ${cond}] : ${fmtMoney(px)}`;
  }).join('\n');
  const rateLine = sum.ratePct < 100
    ? `Décote appliquée : ${sum.ratePct} % (${sum.rateSide === 'give' ? 'lot donné' : 'lot reçu'})`
    : 'Échange 100 % cote à cote';
  const lines = [
    `Échange TCG Quant${partner ? ' — ' + partner : ''} (${new Date().toLocaleDateString('fr-FR')})`,
    rateLine,
    '',
    `Je donne (${fmtMoney(sum.giveNet)}) :`,
    fmtLines(sum.giveEntries) || '  (aucune carte)',
    ...(sum.cashGive > 0 ? [`  + Cash : ${fmtMoney(sum.cashGive)}`] : []),
    '',
    `Je reçois (${fmtMoney(sum.getTotal)}) :`,
    fmtLines(sum.getEntries) || '  (aucune carte)',
    ...(sum.cashGet > 0 ? [`  + Cash : ${fmtMoney(sum.cashGet)}`] : []),
    '',
    `Écart : ${sum.diff >= 0 ? '+' : ''}${fmtMoney(sum.diff)} (${sum.diffPct >= 0 ? '+' : ''}${sum.diffPct.toFixed(1).replace('.', ',')} %)`,
    'Cotes de référence indicatives.'
  ];
  return lines.join('\n');
}

function openFaceToFaceModal() {
  if (!_tradeLastSummary || !_tradeLastSummary.hasContent) {
    toast('Ajoutez au moins une carte avant d’ouvrir le mode Face-à-Face.');
    return;
  }
  const existing = $('tcgTradeFaceModal');
  if (existing) existing.remove();
  _tradeFaceFlipped = false;

  const s = _tradeLastSummary;
  const renderPile = (entries, cashEur, title, totalEur) => {
    const grouped = groupVisualLotEntries(entries);
    return `
      <div class="tcg-trade-face-pile">
        <div class="spread" style="gap:6px">
          <strong style="font-size:13.5px">${title}</strong>
          <strong class="mono" style="font-size:15.5px;color:#0284C7">${fmtMoney(totalEur)}</strong>
        </div>
        ${grouped.length ? grouped.map(grp => {
          const pub = tradeStripPrivateFields(grp.card);
          const qty = grp.indices.length;
          const cond = tradeCondInfo(grp.meta && grp.meta.cond);
          const lang = grp.lang || tradeNormLang(grp.meta && grp.meta.lang, pub);
          const px = tradeLineEffectivePrice(grp.card, grp.meta) * qty;
          const img = tradeSafeFallbackImg(pub);
          return `
            <div style="display:flex;align-items:center;gap:9px;padding:7px 9px;border-radius:12px;background:var(--panel);border:1px solid var(--line)">
              <img src="${esc(img)}" alt="" style="width:36px;height:50px;object-fit:contain;border-radius:6px;flex-shrink:0">
              <div style="min-width:0;flex:1">
                <div style="font-weight:800;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${qty > 1 ? `${qty}× ` : ''}${esc(pub.full_name || 'Carte')}</div>
                <div class="small muted">${esc(pub.set_name || '')} · #${esc(pub.card_num || '—')} · ${esc(lang)} · ${cond.code}</div>
              </div>
              <strong class="mono" style="font-size:13.5px">${fmtMoney(px)}</strong>
            </div>`;
        }).join('') : '<div class="small muted">Aucune carte</div>'}
        ${cashEur > 0 ? `<div class="spread" style="padding:8px 10px;border-radius:10px;background:color-mix(in srgb,#F59E0B 14%,var(--panel));font-weight:800;font-size:13px"><span style="display:inline-flex;align-items:center;gap:6px">${TRADE_ICONS.cash} Cash</span><span class="mono">+ ${fmtMoney(cashEur)}</span></div>` : ''}
      </div>`;
  };

  const verdictLabel = s.tier === 'win'
    ? `Écart +${fmtMoney(s.diff)} (+${s.diffPct.toFixed(1).replace('.', ',')} %)`
    : (s.tier === 'fair'
      ? `Échange équilibré (${s.diff >= 0 ? '+' : ''}${fmtMoney(s.diff)})`
      : `Écart ${fmtMoney(s.diff)} (${s.diffPct.toFixed(1).replace('.', ',')} %)`);
  const headSubtitle = s.ratePct < 100
    ? `Accord d’échange (${s.rateSide === 'give' ? 'reprise' : 'rachat'} à ${s.ratePct} %)`
    : 'Accord d’échange';
  const pillBg = s.tier === 'win' ? '#059669' : (s.tier === 'fair' ? '#0284C7' : '#DC2626');

  const backdrop = document.createElement('div');
  backdrop.id = 'tcgTradeFaceModal';
  backdrop.className = 'tcg-trade-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.innerHTML = `
    <div class="tcg-trade-modal-card" id="tcgTradeFaceCard">
      <div class="tcg-trade-sheet-handle" aria-hidden="true"></div>
      <div class="spread wrap" style="gap:8px">
        <div>
          <span class="eyebrow">FACE-À-FACE</span>
          <h2 style="margin:2px 0;font-size:18px">${esc(headSubtitle)}</h2>
        </div>
        <div class="flex" style="gap:6px">
          <button type="button" id="tcgFaceFlipBtn" class="tcg-m3-tonal-btn" style="min-height:42px;min-width:42px;padding:0 12px;gap:5px;font-size:12.5px" title="Retourner à 180°">${TRADE_ICONS.flip}<span>180°</span></button>
          <button type="button" id="tcgFaceCloseBtn" class="tcg-m3-tonal-btn" style="min-height:42px;min-width:42px;padding:0" aria-label="Fermer">${TRADE_ICONS.close}</button>
        </div>
      </div>

      <div style="text-align:center">
        <span class="mono" style="display:inline-block;padding:6px 14px;border-radius:999px;background:${pillBg};color:#fff;font-size:13.5px;font-weight:850">${esc(verdictLabel)}</span>
      </div>

      <div class="tcg-trade-face-grid">
        ${renderPile(s.giveEntries, s.cashGive, 'Lot donné', s.giveNet)}
        ${renderPile(s.getEntries, s.cashGet, 'Lot reçu', s.getTotal)}
      </div>

      <div class="tcg-m3-privacy-note">${TRADE_ICONS.lock}<span>Cotes de référence indicatives · Accord libre entre collectionneurs.</span></div>

      <div class="flex wrap" style="gap:8px;justify-content:center">
        <button type="button" id="tcgFacePngBtn" class="tcg-m3-tonal-btn" style="min-height:48px;flex:1;gap:6px;font-size:13px">${TRADE_ICONS.image}<span>Image</span></button>
        <button type="button" id="tcgFaceCopyBtn" class="tcg-m3-tonal-btn" style="min-height:48px;flex:1;gap:6px;font-size:13px">${TRADE_ICONS.copy}<span>Texte</span></button>
        <button type="button" id="tcgFaceValidateBtn" class="tcg-m3-primary-cta is-confirm" style="min-height:48px;flex:1.3;font-size:14px">${TRADE_ICONS.check}<span>Conclure</span></button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  backdrop.onclick = e => { if (e.target === backdrop) backdrop.remove(); };
  $('tcgFaceCloseBtn').onclick = () => backdrop.remove();
  $('tcgFaceFlipBtn').onclick = () => {
    _tradeFaceFlipped = !_tradeFaceFlipped;
    $('tcgTradeFaceCard')?.classList.toggle('flipped', _tradeFaceFlipped);
    tradeHaptic('light');
  };
  $('tcgFacePngBtn').onclick = () => exportFacePng();
  $('tcgFaceCopyBtn').onclick = async () => {
    const txt = buildTradeReceiptText(s, tradeState.partnerName);
    try {
      await navigator.clipboard.writeText(txt);
      tradeHaptic('success');
      toast('Récapitulatif d’échange copié !');
    } catch (e) {
      toast('Récapitulatif prêt (presse-papiers non disponible).');
    }
  };
  $('tcgFaceValidateBtn').onclick = () => {
    backdrop.remove();
    openConfirmTradeModal();
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// VALIDATION ATOMIQUE CLASSEUR + WISHLIST + HISTORIQUE LOCAL
// ═══════════════════════════════════════════════════════════════════════════
function openConfirmTradeModal() {
  if (!_tradeLastSummary || (!_tradeLastSummary.giveEntries.length && !_tradeLastSummary.getEntries.length)) {
    toast('Ajoutez des cartes avant de conclure un échange.');
    return;
  }
  const existing = $('tcgTradeConfirmModal');
  if (existing) existing.remove();

  const s = _tradeLastSummary;
  const ownedGiveCount = s.giveEntries.filter(e => tradeOwnedStockForId(e.id) != null).length;
  const wishMatches = s.getEntries.map(e => ({ e, w: tradeFindWishlistMatch(e.card) })).filter(x => x.w);
  const binders = Array.from(new Set(['Principal', 'À échanger', 'Deck / Jeu', ...((typeof data !== 'undefined' && data && Array.isArray(data.binders)) ? data.binders : [])])).filter(Boolean);

  const backdrop = document.createElement('div');
  backdrop.id = 'tcgTradeConfirmModal';
  backdrop.className = 'tcg-trade-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.innerHTML = `
    <div class="tcg-trade-modal-card" style="max-width:520px">
      <div class="tcg-trade-sheet-handle" aria-hidden="true"></div>
      <div class="spread">
        <div>
          <span class="eyebrow">CLÔTURE D’ÉCHANGE</span>
          <h2 style="margin:2px 0;font-size:18px">Mettre à jour votre classeur</h2>
        </div>
        <button type="button" id="tcgConfirmCloseBtn" class="tcg-m3-tonal-btn" style="min-height:42px;min-width:42px;padding:0" aria-label="Fermer">${TRADE_ICONS.close}</button>
      </div>

      <div style="padding:12px 14px;border-radius:14px;background:var(--panel2);border:1px solid var(--line);font-size:13.5px">
        <div><strong>Donné :</strong> ${s.giveEntries.length} carte(s)${s.cashGive > 0 ? ` + ${fmtMoney(s.cashGive)} cash` : ''} (${fmtMoney(s.giveNet)})</div>
        <div style="margin-top:4px"><strong>Reçu :</strong> ${s.getEntries.length} carte(s)${s.cashGet > 0 ? ` + ${fmtMoney(s.cashGet)} cash` : ''} (${fmtMoney(s.getTotal)})</div>
        <div style="margin-top:4px"><strong>Écart :</strong> <span class="mono">${s.diff >= 0 ? '+' : ''}${fmtMoney(s.diff)} (${s.diffPct >= 0 ? '+' : ''}${s.diffPct.toFixed(1).replace('.', ',')} %)</span></div>
      </div>

      <label style="display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:750">
        <span>Partenaire ou lieu (optionnel)</span>
        <input id="tcgConfirmPartnerInput" type="text" maxlength="80" placeholder="Ex : Isaac" value="${esc(tradeState.partnerName || '')}" style="min-height:48px;font-size:16px;border-radius:12px">
      </label>

      <label style="display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:750">
        <span>Ranger les cartes reçues dans :</span>
        <select id="tcgConfirmBinderSel" style="min-height:48px;font-size:16px;border-radius:12px">
          ${binders.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}
        </select>
      </label>

      <div style="display:flex;flex-direction:column;gap:8px;font-size:13.5px">
        <label style="display:flex;align-items:center;gap:10px;min-height:42px;cursor:pointer">
          <input type="checkbox" id="tcgConfirmSyncGive" ${ownedGiveCount > 0 ? 'checked' : 'disabled'} style="width:20px;height:20px">
          <span>Sortir mes ${ownedGiveCount} carte(s) donnée(s) du classeur</span>
        </label>
        <label style="display:flex;align-items:center;gap:10px;min-height:42px;cursor:pointer">
          <input type="checkbox" id="tcgConfirmSyncGet" ${s.getEntries.length > 0 ? 'checked' : 'disabled'} style="width:20px;height:20px">
          <span>Ajouter les ${s.getEntries.length} carte(s) reçue(s) au classeur</span>
        </label>
        ${wishMatches.length ? `<label style="display:flex;align-items:center;gap:10px;min-height:42px;cursor:pointer">
          <input type="checkbox" id="tcgConfirmSyncWish" checked style="width:20px;height:20px">
          <span>Retirer les ${wishMatches.length} carte(s) acquise(s) de ma Wishlist</span>
        </label>` : ''}
      </div>

      <div class="flex wrap" style="gap:8px">
        <button type="button" id="tcgConfirmCancelBtn" class="tcg-m3-tonal-btn" style="min-height:50px;flex:1;font-size:14px;font-weight:750">Annuler</button>
        <button type="button" id="tcgConfirmExecuteBtn" class="tcg-m3-primary-cta is-confirm" style="min-height:50px;flex:1.4;font-size:14.5px">${TRADE_ICONS.check}<span>Confirmer</span></button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  backdrop.onclick = e => { if (e.target === backdrop) backdrop.remove(); };
  $('tcgConfirmCloseBtn').onclick = () => backdrop.remove();
  $('tcgConfirmCancelBtn').onclick = () => backdrop.remove();
  $('tcgConfirmExecuteBtn').onclick = async () => {
    const execBtn = $('tcgConfirmExecuteBtn');
    if (execBtn) { execBtn.disabled = true; execBtn.textContent = 'Mise à jour…'; }
    const partner = String($('tcgConfirmPartnerInput')?.value || '').trim();
    const targetBinder = String($('tcgConfirmBinderSel')?.value || 'Principal').trim() || 'Principal';
    const doGive = Boolean($('tcgConfirmSyncGive')?.checked);
    const doGet = Boolean($('tcgConfirmSyncGet')?.checked);
    const doWish = Boolean($('tcgConfirmSyncWish') && $('tcgConfirmSyncWish').checked);
    tradeState.partnerName = partner;

    try {
      let latestSnap = null;
      if (doGive && typeof api === 'function') {
        const decrementById = {};
        s.giveEntries.forEach(e => {
          if (tradeOwnedStockForId(e.id) != null) {
            decrementById[e.id] = (decrementById[e.id] || 0) + 1;
          }
        });
        const curItems = (typeof data !== 'undefined' && data && Array.isArray(data.items)) ? data.items : [];
        for (const [eidStr, countOut] of Object.entries(decrementById)) {
          const item = curItems.find(x => String(x.entry_id) === eidStr);
          if (!item) continue;
          const remain = Math.max(0, Number(item.quantity || 1) - countOut);
          if (remain > 0) {
            latestSnap = await api('save_collection_card', Object.assign({}, item, { quantity: remain }));
          } else {
            latestSnap = await api('delete_collection_card', Number(item.entry_id));
          }
        }
      }

      if (doGet && typeof api === 'function') {
        for (const e of s.getEntries) {
          const cond = tradeCondInfo(e.meta && e.meta.cond);
          const lang = tradeNormLang(e.meta && e.meta.lang, e.card);
          const effPx = tradeLineEffectivePrice(e.card, e.meta);
          const payload = tradeStripPrivateFields(e.card);
          delete payload.entry_id;
          payload.quantity = 1;
          payload.condition = cond.label;
          payload.language = lang.toLowerCase();
          payload.binder_tag = targetBinder;
          payload.price = effPx;
          payload.effective_price = effPx;
          payload.record_kind = 'collection';
          payload.status = 'owned';
          latestSnap = await api('quick_action_card', payload, 'collection');
        }
      }

      if (doWish && typeof api === 'function') {
        for (const x of wishMatches) {
          try { latestSnap = await api('delete_collection_card', Number(x.w.entry_id)); } catch (e) {}
        }
      }

      if (latestSnap && typeof latestSnap === 'object') {
        if (typeof data !== 'undefined') data = latestSnap;
        window.data = latestSnap;
      }

      const hist = loadTradeHistory();
      hist.unshift({
        id: 'tr_' + Date.now().toString(36),
        at: new Date().toISOString(),
        partner,
        modePct: s.ratePct,
        rateSide: s.rateSide,
        tier: s.tier,
        giveNet: Math.round(s.giveNet * 100) / 100,
        getTotal: Math.round(s.getTotal * 100) / 100,
        cashGive: s.cashGive,
        cashGet: s.cashGet,
        diff: Math.round(s.diff * 100) / 100,
        diffPct: Math.round(s.diffPct * 10) / 10,
        giveNames: s.giveEntries.map(e => e.card.full_name || 'Carte'),
        getNames: s.getEntries.map(e => e.card.full_name || 'Carte'),
        receipt: buildTradeReceiptText(s, partner)
      });
      saveTradeHistory(hist);

      clearTradeDraftState();
      backdrop.remove();
      if (typeof renderAll === 'function') renderAll();
      refreshTradeSelectors();
      tradeHaptic('success');
      toast('Échange conclu, classeur mis à jour et archivé.');
    } catch (err) {
      if (execBtn) { execBtn.disabled = false; execBtn.innerHTML = `${TRADE_ICONS.check}<span>Confirmer</span>`; }
      toast('Erreur validation échange : ' + ((err && err.message) || err));
    }
  };
}

function clearTradeDraftState() {
  tradeState.giveIds = [];
  tradeState.getIds = [];
  tradeState.giveMeta = [];
  tradeState.getMeta = [];
  tradeState.cashGiveEur = 0;
  tradeState.cashGetEur = 0;
  _tradeCashOpen.give = false;
  _tradeCashOpen.get = false;
  setTradeRate(100, 'give');
  _tradeRateDrawerOpen = false;
  _tradeEditingLine = null;
  if ($('tradeGiveCustomEur')) $('tradeGiveCustomEur').value = '';
  if ($('tradeGetCustomEur')) $('tradeGetCustomEur').value = '';
  syncCashInputsUi();
  saveTradeDraft();
}

// ═══════════════════════════════════════════════════════════════════════════
// PICKER TERRAIN (#tcgTradePickerSheet : DOUBLONS + WISHLIST + CATALOGUE)
// ═══════════════════════════════════════════════════════════════════════════
function syncTradeMobileModePills() {
  const cur = String(tradeState.ratePct || 100);
  document.querySelectorAll('#tradeMobileTopStrip [data-tmode]').forEach(b => b.classList.toggle('active', b.dataset.tmode === cur));
  syncRateDrawerUi();
}

function selectPickerTab(tab) {
  _tradePickTab = tab;
  document.querySelectorAll('#tcgTradePickerTabs [data-tp-tab]').forEach(x => x.classList.toggle('active', x.dataset.tpTab === tab));
  renderTradePickerSheetList();
}

function triggerTradePickerSearch() {
  renderTradePickerSheetList();
  const q = ($('tcgTradePickerSearchInput')?.value || '').trim();
  if (_tradePickerDebounce) clearTimeout(_tradePickerDebounce);
  if (q.length < 2 || _tradePickTab === 'custom' || _tradePickTab === 'owned' || _tradePickTab === 'dupes' || _tradePickTab === 'wish') return;
  _tradePickerDebounce = setTimeout(async () => {
    _tradeAsyncLoading = true;
    try {
      const extra = [];
      if (window.TCGPerf && typeof window.TCGPerf.lookupOfflineFast === 'function') {
        const off = window.TCGPerf.lookupOfflineFast({ query: q, limit: 16 }) || [];
        off.forEach(c => extra.push(c));
      }
      if (typeof api === 'function') {
        const fast = await api('fast_card_lookup', q);
        if (Array.isArray(fast)) fast.forEach(c => extra.push(c));
      }
      _tradeAsyncCache = { q, rows: extra };
    } catch (e) {
    } finally {
      _tradeAsyncLoading = false;
      if (($('tcgTradePickerSearchInput')?.value || '').trim() === q && !$('tcgTradePickerSheet')?.hidden) {
        renderTradePickerSheetList();
      }
    }
  }, 190);
}

function syncTradePickerGapBar() {
  const listEl = $('tcgTradePickerList');
  if (!listEl || !listEl.parentElement) return;
  let bar = $('tcgTradePickerGapBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'tcgTradePickerGapBar';
    bar.className = 'tcg-pick-gap-bar';
    listEl.insertAdjacentElement('beforebegin', bar);
  }
  const s = computeTradeSummarySnapshot();
  const sideCnt = _tradePickSide === 'give' ? s.giveEntries.length : s.getEntries.length;
  const oppCnt = _tradePickSide === 'give' ? s.getEntries.length : s.giveEntries.length;
  const oppTotal = _tradePickSide === 'give' ? s.getTotal : s.giveNet;
  const myTotal = _tradePickSide === 'give' ? s.giveNet : s.getTotal;
  const gap = Math.round((oppTotal - myTotal) * 100) / 100;

  let msg = sideCnt > 0
    ? `${sideCnt} carte${sideCnt > 1 ? 's' : ''} dans ce lot (${fmtMoney(myTotal)})`
    : 'Touchez + pour empiler plusieurs cartes sans fermer';
  let isOk = false;
  if (oppCnt > 0) {
    if (Math.abs(gap) <= Math.max(2, oppTotal * 0.05)) {
      msg = `Équilibré face aux ${oppCnt} carte${oppCnt > 1 ? 's' : ''} (${fmtMoney(myTotal)})`;
      isOk = true;
    } else if (gap > 0) {
      msg = `Reste ${fmtMoney(gap)} à combler (${sideCnt} ⇄ ${oppCnt})`;
    } else {
      msg = `Avance de +${fmtMoney(Math.abs(gap))} (${sideCnt} ⇄ ${oppCnt})`;
      isOk = true;
    }
  }
  bar.classList.toggle('is-ok', isOk);
  bar.innerHTML = `
    <span style="min-width:0;flex:1">${esc(msg)}</span>
    <button type="button" id="tcgPickerDoneBtn" class="primary small" style="min-height:32px;padding:3px 12px;border-radius:999px;font-size:11.5px">Terminer</button>
  `;
  if ($('tcgPickerDoneBtn')) {
    $('tcgPickerDoneBtn').onclick = () => {
      if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true;
    };
  }
}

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
  const dupesList = ownedList.filter(c => Number(c.quantity || 1) >= 2 || /echang/i.test(String(c.binder_tag || '')));
  const wishList = items.filter(c => c.record_kind === 'watch' || c.status === 'watch');
  const q = ($('tcgTradePickerSearchInput')?.value || '').trim();

  let pool = [];
  if (_tradePickTab === 'dupes') pool = dupesList;
  else if (_tradePickTab === 'owned') pool = ownedList;
  else if (_tradePickTab === 'wish') pool = wishList;
  else if (_tradePickTab === 'market') pool = marketRefs;
  else pool = [...ownedList, ...wishList, ...marketRefs];

  if (q && _tradeAsyncCache.q === q && (_tradePickTab === 'all' || _tradePickTab === 'market')) {
    const seenKeys = new Set(pool.map(c => `${c.tcg || ''}|${String(c.full_name || '').toLowerCase()}|${String(c.card_num || '').toLowerCase()}`));
    _tradeAsyncCache.rows.forEach((rc, i) => {
      if (!rc || !rc.full_name) return;
      const k = `${rc.tcg || ''}|${String(rc.full_name).toLowerCase()}|${String(rc.card_num || '').toLowerCase()}`;
      if (seenKeys.has(k)) return;
      seenKeys.add(k);
      const tid = rc.entry_id ? String(rc.entry_id) : `tcat_lk_${i}_${String(rc.card_num || '').replace(/[^a-z0-9]/gi, '')}`;
      const normalized = Object.assign(tradeStripPrivateFields(rc), { entry_id: tid });
      tradeState.customPool[tid] = normalized;
      pool.push(normalized);
    });
  }

  if (q) {
    const scoreFn = typeof smartMatchScore === 'function'
      ? smartMatchScore
      : ((h, s) => String(h || '').toLowerCase().includes(String(s || '').toLowerCase()) ? 50 : 0);
    pool = pool
      .map(c => ({ c, sc: scoreFn(`${c.tcg || ''} ${c.full_name || ''} ${c.set_name || ''} ${c.card_num || ''}`, q) }))
      .filter(x => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .map(x => x.c);
  }

  const top = pool.slice(0, 30);
  if (!top.length) {
    if (_tradeAsyncLoading && window.TCGUi && typeof window.TCGUi.skeletonHtml === 'function') {
      listEl.innerHTML = window.TCGUi.skeletonHtml('row', 3);
      return;
    }
    const hint = _tradePickTab === 'dupes'
      ? 'Aucun doublon détecté (quantité ≥ 2 ou classeur « À échanger »).'
      : 'Aucune carte trouvée. Essayez le scanner ou « + Montant € ».';
    listEl.innerHTML = `<p class="small muted" style="text-align:center;padding:14px">${hint}</p>`;
    return;
  }

  listEl.innerHTML = top.map(c => {
    const px = tradeLineBasePrice(c);
    const imgSrc = tradeSafeFallbackImg(c);
    const stockN = tradeOwnedStockForId(c.entry_id);
    const usedN = _tradePickSide === 'give' ? tradeCountIdInSide('give', c.entry_id) : 0;
    const stockBadge = stockN != null
      ? `<span class="small muted" style="font-size:11px"> · Stock ${Math.max(0, stockN - usedN)}/${stockN}</span>`
      : '';
    const wishPickBadge = (_tradePickSide === 'get' && tradeFindWishlistMatch(c))
      ? ` <span class="tcg-trade-wish-pill">${TRADE_ICONS.heart}<span>Wishlist</span></span>`
      : '';
    const inLotCnt = tradeCountIdInSide(_tradePickSide, c.entry_id);
    return `
      <div class="tcg-pick-row-wrap">
        <button type="button" class="binder-pick-row" data-tp-id="${esc(String(c.entry_id))}" style="min-height:56px;padding:8px 10px">
          <div class="flex" style="gap:10px;min-width:0;flex:1">
            <img src="${esc(imgSrc)}" alt="" style="width:36px;height:48px;object-fit:contain;border-radius:6px;background:var(--panel);flex-shrink:0">
            <div style="min-width:0;text-align:left">
              <div style="font-weight:800;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.full_name || 'Carte')}</div>
              <div class="small muted">${esc(c.set_name || '')} · #${esc(c.card_num || '—')}${stockBadge}${wishPickBadge}</div>
            </div>
          </div>
          <strong class="mono" style="font-size:13.5px;color:#0284C7">${fmtMoney(px)}</strong>
        </button>
        <button type="button" class="tcg-pick-burst-btn${inLotCnt > 0 ? ' has-qty' : ''}" data-tp-burst="${esc(String(c.entry_id))}" title="Ajouter sans fermer (multi-cartes)" aria-label="Ajouter au lot">${inLotCnt > 0 ? '+' + inLotCnt : '+'}</button>
      </div>`;
  }).join('');

  syncTradePickerGapBar();
  const addPickedId = (id, keepOpen) => {
    if (!tradeCanAddToSide(_tradePickSide)) return;
    if (_tradePickSide === 'give') {
      const maxS = tradeOwnedStockForId(id);
      if (maxS != null && tradeCountIdInSide('give', id) >= maxS) {
        toast(`Stock maximum atteint (${maxS} ex. en classeur).`);
        return;
      }
    }
    const pickedCard = findTradeCardById(id);
    syncTradeMetaArrays();
    if (_tradePickSide === 'give') {
      tradeState.giveIds.push(id);
      tradeState.giveMeta.push({ cond: 'NM', agreedEur: null, lang: tradeNormLang(pickedCard && pickedCard.language) });
    } else {
      tradeState.getIds.push(id);
      tradeState.getMeta.push({ cond: 'NM', agreedEur: null, lang: tradeNormLang(pickedCard && pickedCard.language) });
    }
    tradeState.mobileSide = _tradePickSide;
    if (!keepOpen && $('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true;
    saveTradeDraft();
    tradeHaptic('light');
    renderTradeVerdict();
    if (keepOpen) {
      renderTradePickerSheetList();
    } else {
      toast(`${_tradePickSide === 'give' ? 'Ajoutée dans Je donne' : 'Ajoutée dans Je reçois'}.`);
    }
  };
  listEl.querySelectorAll('[data-tp-burst]').forEach(b => {
    b.onclick = ev => {
      ev.stopPropagation();
      addPickedId(b.dataset.tpBurst, true);
    };
  });
    listEl.querySelectorAll('[data-tp-id]').forEach(b => {
    b.onclick = () => {
      const id = b.dataset.tpId;
      if (!tradeCanAddToSide(_tradePickSide)) return;
      if (_tradePickSide === 'give') {
        const maxS = tradeOwnedStockForId(id);
        if (maxS != null && tradeCountIdInSide('give', id) >= maxS) {
          toast(`Stock maximum atteint (${maxS} ex. en classeur).`);
          return;
        }
      }
      const pickedCard = findTradeCardById(id);
      syncTradeMetaArrays();
      if (_tradePickSide === 'give') {
        tradeState.giveIds.push(id);
        tradeState.giveMeta.push({ cond: 'NM', agreedEur: null, lang: tradeNormLang(pickedCard && pickedCard.language) });
      } else {
        tradeState.getIds.push(id);
        tradeState.getMeta.push({ cond: 'NM', agreedEur: null, lang: tradeNormLang(pickedCard && pickedCard.language) });
      }
      tradeState.mobileSide = _tradePickSide;
      if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true;
      saveTradeDraft();
      tradeHaptic('light');
      renderTradeVerdict();
      toast(`${_tradePickSide === 'give' ? 'Ajoutée dans Je donne' : 'Ajoutée dans Je reçois'}.`);
    };
  });
}

function openTradePickerSheet(side, preferredTab) {
  mountTradeStudioChrome();
  _tradePickSide = side === 'give' ? 'give' : 'get';
  if (preferredTab) {
    _tradePickTab = preferredTab;
  } else {
    const { items } = getTradeCatalogPool();
    const hasDupes = items.some(c => c.record_kind !== 'watch' && c.status !== 'sold' && (Number(c.quantity || 1) >= 2 || /echang/i.test(String(c.binder_tag || ''))));
    _tradePickTab = _tradePickSide === 'give' ? (hasDupes ? 'dupes' : 'owned') : 'all';
  }
  if ($('tcgTradePickerTitle')) {
    $('tcgTradePickerTitle').textContent = _tradePickSide === 'give' ? 'Ajouter à « Je donne »' : 'Ajouter à « Je reçois »';
  }
  if ($('tcgTradePickerSearchInput')) $('tcgTradePickerSearchInput').value = '';
  selectPickerTab(_tradePickTab);
  if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = false;
}

// ═══════════════════════════════════════════════════════════════════════════
// BINDINGS SUR LES 37 IDS DOM EXISTANTS (RÉTRO-COMPATIBILITÉ TOTALE)
// ═══════════════════════════════════════════════════════════════════════════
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
    clearTradeDraftState();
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
    tradeState.giveMeta = tradeState.giveIds.map(() => ({ cond: 'NM', agreedEur: null, lang: 'FR' }));
    tradeState.getMeta = tradeState.getIds.map(() => ({ cond: 'NM', agreedEur: null, lang: 'FR' }));
    tradeState.cashGiveEur = 0;
    tradeState.cashGetEur = 0;
    setTradeRate(100, 'give');
    syncCashInputsUi();
    saveTradeDraft();
    renderTradeVerdict();
    const snap = computeTradeSummarySnapshot();
    const nGive = snap.giveEntries.length, nGet = snap.getEntries.length;
    const verdictTxt = snap.tier === 'win' ? 'Bon deal'
      : snap.tier === 'fair' ? 'Deal correct'
      : snap.tier === 'loss' ? 'Défavorable' : '';
    const pctTxt = snap.hasContent ? ` (${snap.diffPct >= 0 ? '+' : ''}${snap.diffPct.toFixed(1).replace('.', ',')} %)` : '';
    toast(`Exemple chargé : ${nGive} carte(s) donnée(s) (${fmtMoney(snap.giveNet)}) contre ${nGet} reçue(s) (${fmtMoney(snap.getTotal)})${verdictTxt ? ' — ' + verdictTxt : ''}${pctTxt}.`);
  };
}
if ($('tradeGiveAddBtn')) {
  $('tradeGiveAddBtn').onclick = () => {
    if (!tradeCanAddToSide('give')) return;
    const v = $('tradeGiveSelect')?.value;
    if (v) {
      syncTradeMetaArrays();
      tradeState.giveIds.push(v);
      tradeState.giveMeta.push({ cond: 'NM', agreedEur: null, lang: null });
      saveTradeDraft();
      renderTradeVerdict();
    }
  };
}
if ($('tradeGetAddBtn')) {
  $('tradeGetAddBtn').onclick = () => {
    if (!tradeCanAddToSide('get')) return;
    const v = $('tradeGetSelect')?.value;
    if (v) {
      syncTradeMetaArrays();
      tradeState.getIds.push(v);
      tradeState.getMeta.push({ cond: 'NM', agreedEur: null, lang: null });
      saveTradeDraft();
      renderTradeVerdict();
    }
  };
}
if ($('tradeGiveCustomAddBtn')) {
  $('tradeGiveCustomAddBtn').onclick = () => {
    if (!tradeCanAddToSide('give')) return;
    const nm = ($('tradeGiveCustomName')?.value || '').trim() || 'Article donné';
    const px = Number($('tradeGiveCustomEur')?.value || 0);
    if (px > 0) {
      syncTradeMetaArrays();
      tradeState.giveIds.push(`custom:${px}:${encodeURIComponent(nm)}`);
      tradeState.giveMeta.push({ cond: 'NM', agreedEur: null, lang: 'FR' });
      if ($('tradeGiveCustomName')) $('tradeGiveCustomName').value = '';
      if ($('tradeGiveCustomEur')) $('tradeGiveCustomEur').value = '';
      saveTradeDraft();
      renderTradeVerdict();
    }
  };
}
if ($('tradeGetCustomAddBtn')) {
  $('tradeGetCustomAddBtn').onclick = () => {
    if (!tradeCanAddToSide('get')) return;
    const nm = ($('tradeGetCustomName')?.value || '').trim() || 'Article reçu';
    const px = Number($('tradeGetCustomEur')?.value || 0);
    if (px > 0) {
      syncTradeMetaArrays();
      tradeState.getIds.push(`custom:${px}:${encodeURIComponent(nm)}`);
      tradeState.getMeta.push({ cond: 'NM', agreedEur: null, lang: 'FR' });
      if ($('tradeGetCustomName')) $('tradeGetCustomName').value = '';
      if ($('tradeGetCustomEur')) $('tradeGetCustomEur').value = '';
      saveTradeDraft();
      renderTradeVerdict();
    }
  };
}

document.querySelectorAll('[data-trade-pick]').forEach(b => {
  b.onclick = () => openTradePickerSheet(b.dataset.tradePick);
});
document.querySelectorAll('#tradeMobileTopStrip [data-tmode]').forEach(b => {
  b.onclick = () => {
    setTradeRate(Number(b.dataset.tmode), 'give');
    syncTradeMobileModePills();
    saveTradeDraft();
    updateTradeMetricsAndVerdictOnly();
  };
});
if ($('tradeMobileDemoBtn')) $('tradeMobileDemoBtn').onclick = () => $('tradePresetDemoBtn')?.click();
if ($('tradeMobileClearBtn')) $('tradeMobileClearBtn').onclick = () => $('tradeClearLotsBtn')?.click();
if ($('tcgTradePickerCloseBtn')) $('tcgTradePickerCloseBtn').onclick = () => { if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true; };
if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').onclick = e => { if (e.target === $('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true; };
if ($('tcgTradePickerSearchInput')) $('tcgTradePickerSearchInput').oninput = triggerTradePickerSearch;
document.querySelectorAll('#tcgTradePickerTabs [data-tp-tab]').forEach(t => {
  t.onclick = () => selectPickerTab(t.dataset.tpTab);
});
if ($('tcgTradePickerScanBtn')) {
  $('tcgTradePickerScanBtn').onclick = () => {
    if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true;
    launchScannerForTradeSide(_tradePickSide);
  };
}
if ($('tcgTradePickerCustomAddBtn')) {
  $('tcgTradePickerCustomAddBtn').onclick = () => {
    if (!tradeCanAddToSide(_tradePickSide)) return;
    const nm = ($('tcgTradePickerCustomName')?.value || '').trim() || (_tradePickSide === 'give' ? 'Article donné' : 'Article reçu');
    const px = Number($('tcgTradePickerCustomEur')?.value || 0);
    if (px > 0) {
      syncTradeMetaArrays();
      if (_tradePickSide === 'give') {
        tradeState.giveIds.push(`custom:${px}:${encodeURIComponent(nm)}`);
        tradeState.giveMeta.push({ cond: 'NM', agreedEur: null, lang: 'FR' });
      } else {
        tradeState.getIds.push(`custom:${px}:${encodeURIComponent(nm)}`);
        tradeState.getMeta.push({ cond: 'NM', agreedEur: null, lang: 'FR' });
      }
      if ($('tcgTradePickerCustomName')) $('tcgTradePickerCustomName').value = '';
      if ($('tcgTradePickerCustomEur')) $('tcgTradePickerCustomEur').value = '';
      if ($('tcgTradePickerSheet')) $('tcgTradePickerSheet').hidden = true;
      saveTradeDraft();
      renderTradeVerdict();
    }
  };
}

if ($('tradeQuickSearch')) $('tradeQuickSearch').oninput = () => { tradeCatalogDismissedSig = ''; syncTradeCatalogQuickPanel(); };
if ($('tradeQuickGame')) $('tradeQuickGame').onchange = syncTradeCatalogQuickPanel;
if ($('tradeQuickSideSelect')) $('tradeQuickSideSelect').onchange = syncTradeCatalogQuickPanel;

if ($('tradeModeSelect')) {
  const onModeChange = () => {
    setTradeRate(Number($('tradeModeSelect').value || 100), 'give');
    syncTradeMobileModePills();
    saveTradeDraft();
    updateTradeMetricsAndVerdictOnly();
  };
  $('tradeModeSelect').onchange = onModeChange;
  $('tradeModeSelect').oninput = onModeChange;
}

['tradeGiveSelect', 'tradeGetSelect', 'tradeGiveCustomEur', 'tradeGetCustomEur'].forEach(id => {
  const el = $(id);
  if (el) {
    el.onchange = () => { saveTradeDraft(); updateTradeMetricsAndVerdictOnly(); };
    el.oninput = () => { saveTradeDraft(); updateTradeMetricsAndVerdictOnly(); };
  }
});

// Restauration silencieuse du brouillon + montage au chargement
restoreTradeDraft();
mountTradeStudioChrome();

// Exports globaux (contrat inline + API Bourse d'Échange V4.5)
window.refreshTradeSelectors = refreshTradeSelectors;
window.renderTradeVerdict = renderTradeVerdict;
window.TCGTrade = {
  version: 'trade-studio-5.0',
  findWishlistMatch: tradeFindWishlistMatch,
  openPicker: openTradePickerSheet,
  openOptions: openTradeOptionsSheet,
  openHistory: openTradeHistorySheet,
  openFaceToFace: openFaceToFaceModal,
  openConfirm: openConfirmTradeModal,
  swapSides: swapTradeSides,
  equilibrateCash: equilibrateTradeWithCash,
  setRate: (pct, side) => { setTradeRate(pct, side); saveTradeDraft(); updateTradeMetricsAndVerdictOnly(); },
  exportFacePng,
  buildFacePngDataUrl,
  buildCardmarketUrl: tradeBuildCardmarketUrl,
  undoLastRemove,
  clearDraft: () => { clearTradeDraftState(); renderTradeVerdict(); },
  getHistory: loadTradeHistory,
  getState: () => ({
    giveIds: tradeState.giveIds.slice(),
    getIds: tradeState.getIds.slice(),
    giveMeta: tradeState.giveMeta.slice(),
    getMeta: tradeState.getMeta.slice(),
    cashGiveEur: tradeState.cashGiveEur,
    cashGetEur: tradeState.cashGetEur,
    ratePct: tradeState.ratePct,
    rateSide: tradeState.rateSide,
    mobileSide: tradeState.mobileSide,
    summary: _tradeLastSummary
  })
};
