"""Assemble le bundle web mobile Store-safe (`mobile_store/www/`) pour Capacitor 6 (iOS & Android).

Exécution : python -B mobile_store/build_mobile_www.py
- Assemble `tcg_ui.html` avec les modules JS V12.5 (`tcg_pdf.js`, `tcg_sealed.js`, `tcg_scan.js`,
  `tcg_grading.js`, `tcg_seller_card.js`, `tcg_watch.js`, `tcg_trade.js`, `tcg_design_system.js`) et un adaptateur autonome `CapacitorStorage` hors-ligne.
- Exporte le snapshot statique Store-safe `catalog_snapshot_store.json`.
- Vérifie l'absence totale de marques tierces de certification.
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tcg_bridge import ApiBridge  # noqa: E402
from tcg_directory import Directory  # noqa: E402
from tcg_server import V11_UI_PATCH  # noqa: E402
from tcg_watch import (  # noqa: E402
    AUTO_SEARCH_STORE_TEMPLATES, CURATED_MSRP_SITES, DROP_TACTICS_GUIDE,
    MSRP_BENCHMARKS, RADAR_VERIFIED_ON, RELEASE_RADAR_PUBLIC, WATCH_SITE_RULES,
)

MOBILE_BRIDGE_SHIM = """<script>
(function(){
  window.__TCG_STORE_ZERO_HOTLINK__ = false;
  if (window.__TCG_MOBILE_SHIM__) return;
  window.__TCG_MOBILE_SHIM__ = true;

  // Optionnel : synchronisation silencieuse d'un snapshot quotidien statique hébergé sur Cloudflare R2 (0 € d'egress)
  if (typeof window.__TCG_R2_SNAPSHOT_URL__ === 'string' && window.__TCG_R2_SNAPSHOT_URL__.startsWith('https://')) {
    setTimeout(() => {
      fetch(window.__TCG_R2_SNAPSHOT_URL__, { cache: 'no-cache' })
        .then(r => r.ok ? r.json() : null)
        .then(snap => {
          if (snap && Array.isArray(snap.items) && snap.items.length) {
            try { localStorage.setItem('tcg_r2_latest_snapshot_v1', JSON.stringify({ at: snap.generated_at_utc, items: snap.items })); } catch (e) {}
          }
        })
        .catch(() => {});
    }, 1800);
  }

  // Prix MESURÉS (snapshot quotidien multi-sources) fusionnés dans le catalogue local
  const __measuredIndex = () => {
    try {
      const raw = localStorage.getItem('tcg_r2_latest_snapshot_v1');
      if (!raw) return null;
      const snap = JSON.parse(raw);
      if (!snap || !Array.isArray(snap.items) || !snap.items.length) return null;
      const mp = new Map();
      snap.items.forEach(it => {
        if (!it) return;
        const k = [it.tcg, String(it.full_name || '').toLowerCase(), String(it.card_num || '').toLowerCase()].join('|');
        mp.set(k, it);
      });
      return { map: mp, at: snap.at || '' };
    } catch (e) { return null; }
  };
  window.__tcgMeasuredCount = 0;
  const __mergeMeasuredInto = (snapJson) => {
    const mm = __measuredIndex();
    if (!mm || !snapJson || !Array.isArray(snapJson.cards)) return;
    let n = 0;
    snapJson.cards.forEach(c => {
      if (!c || c.measured) return;
      const k = [c.tcg, String(c.full_name || '').toLowerCase(), String(c.card_num || '').toLowerCase()].join('|');
      const it = mm.map.get(k);
      if (it && Number(it.price_eur) > 0) {
        c.price = Number(it.price_eur);
        c.measured = true;
        c.measured_at = it.measured_at || mm.at;
        c.price_source = it.source || '';
        if (Number(it.avg30) > 0) c.ch30_measured = ((c.price - Number(it.avg30)) / Number(it.avg30)) * 100;
        if (Number(it.avg7) > 0) c.avg7 = Number(it.avg7);
        if (Number(it.avg30) > 0) c.avg30 = Number(it.avg30);
        n++;
      }
    });
    window.__tcgMeasuredCount = n;
  };
  const CAP_STORE_KEY = 'tcg_quant_mobile_v12_state';
  const THEO_DISCLAIMER = 'Aide théorique à la décision fondée sur l’observation statistique des dernières années — ce résultat est indicatif et ne garantit aucune valeur ou performance future.';
  const stripImages = (val) => {
    if (typeof val === 'string') return val.trim().toLowerCase().startsWith('data:image/') ? null : val;
    if (Array.isArray(val)) return val.map(stripImages).filter(v => v !== null);
    if (val && typeof val === 'object') {
      const out = {};
      Object.keys(val).forEach(k => {
        if (k === '_capturedDataUrl') return;
        const cv = stripImages(val[k]);
        if (cv !== null) out[k] = cv;
      });
      return out;
    }
    return val;
  };
  const deriveMobileMultiYearRule = (item) => {
    const c = item || {};
    const p = c.potential_index || {};
    if (p.multi_year_rule && typeof p.multi_year_rule === 'object') return p.multi_year_rule;
    const days = Number(p.history_days || 0);
    const ann = p.long_trend_annual != null ? Number(p.long_trend_annual) : 0;
    const years = Math.round((days / 365.25) * 100) / 100;
    const regime = days >= 365 ? 'Maturation pluriannuelle observée' : 'Observation initiale (mode hors-ligne)';
    return {
      is_theoretical: true,
      guaranteed: false,
      nature: THEO_DISCLAIMER,
      years_observed: years,
      windows_count: days >= 180 ? Math.max(1, Math.floor(days / 365)) : 0,
      median_annual_pct: Math.round(ann * 10) / 10,
      consistency_pct: days >= 180 ? 50.0 : 0.0,
      regime_label: regime,
      rule_statement: days >= 90
        ? `Règle empirique multi-années (${years.toFixed(2)} an(s)) : tendance annuelle observée ${ann >= 0 ? '+' : ''}${ann.toFixed(1)} %/an (${regime}). Simple aide théorique à la décision, sans garantie.`
        : 'Aucune série pluriannuelle locale suffisante (< 90 jours) : aucune projection émise (aide théorique sans garantie).'
    };
  };
  // --- Persistance : SQLite natif (write-behind) + localStorage en repli web ---
  const CAP_SQLITE_KEY = 'main_state_v1';
  const CAP_SQLITE_DB = 'tcg_quant_v12.db';
  const __defaultMobileState = () => ({
    active_profile_id: 'default',
    display_currency: 'EUR',
    profiles: [{profile_id:'default', name:'Collection Principale', avatar:'🃏', kind:'personal', has_pin:false, auth_provider:'local', auth_hint:'', rgpd_consent_at:'', quantity:0, total_eur:0, active:true}],
    items: [],
    next_id: 1,
    feedback_email: 'contact@tcg-quant.app'
  });
  const __normalizeState = (st) => {
    if (st && Array.isArray(st.profiles)) {
      st.profiles.forEach(p => { if (p && p.kind === 'kid') p.kind = 'personal'; });
    }
    return st;
  };
  const __readLegacyLocal = () => {
    try {
      const raw = localStorage.getItem(CAP_STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.profiles)) return __normalizeState(parsed);
      }
    } catch(e){}
    return null;
  };
  let __memState = null;
  let __storeBackend = 'local';
  let __storeSq = null;
  let __storeWriteTimer = null;
  let __storeWriteChain = Promise.resolve();
  const __persistNow = () => {
    if (__storeBackend !== 'sqlite' || !__storeSq) return Promise.resolve(false);
    const snapshot = JSON.stringify(__memState || loadState());
    __storeWriteChain = __storeWriteChain.then(() => __storeSq.executeSet({
      database: CAP_SQLITE_DB,
      set: [{ statement: 'INSERT OR REPLACE INTO kv_store (k, v) VALUES (?, ?);', values: [CAP_SQLITE_KEY, snapshot] }],
      transaction: true,
      readonly: false
    })).then(() => true).catch(() => { __storeBackend = 'local'; __storeSq = null; return false; });
    return __storeWriteChain;
  };
  const __storeReady = (async () => {
    const sq = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorSQLite;
    if (!sq || typeof sq.createConnection !== 'function') return;
    try {
      try {
        const hasSecret = (typeof sq.isSecretStored === 'function') ? await sq.isSecretStored() : null;
        if (!hasSecret || !hasSecret.result) {
          const rnd = new Uint8Array(24);
          if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(rnd);
          else for (let i = 0; i < rnd.length; i++) rnd[i] = Math.floor(Math.random() * 256);
          const pass = Array.from(rnd).map(b => b.toString(16).padStart(2, '0')).join('');
          await sq.setEncryptionSecret({ passphrase: pass });
        }
      } catch (e) {}
      for (const mode of ['secret', 'encryption', 'no-encryption']) {
        try {
          await sq.createConnection({ database: CAP_SQLITE_DB, version: 1, encrypted: mode !== 'no-encryption', mode: mode, readonly: false });
          await sq.open({ database: CAP_SQLITE_DB, readonly: false });
          await sq.execute({ database: CAP_SQLITE_DB, statements: 'CREATE TABLE IF NOT EXISTS kv_store (k TEXT PRIMARY KEY, v TEXT NOT NULL);', transaction: false, readonly: false });
          __storeSq = sq;
          break;
        } catch (e) {
          try { if (typeof sq.closeConnection === 'function') await sq.closeConnection({ database: CAP_SQLITE_DB, readonly: false }); } catch (e2) {}
        }
      }
      if (!__storeSq) { __storeBackend = 'local'; return; }
      const probe = await sq.query({ database: CAP_SQLITE_DB, statement: 'SELECT v FROM kv_store WHERE k = ?', values: [CAP_SQLITE_KEY], readonly: false });
      const rows = (probe && (probe.values || probe.rows)) || [];
      const row = rows[0];
      if (row && row.v) {
        try { __memState = __normalizeState(JSON.parse(row.v)); } catch(e) {}
        __storeBackend = 'sqlite';
        return;
      }
      const legacy = __readLegacyLocal();
      if (legacy) {
        __memState = legacy;
        __storeBackend = 'sqlite';
        await __persistNow();
        try { localStorage.removeItem(CAP_STORE_KEY); } catch(e) {}
        return;
      }
      __storeBackend = 'sqlite';
    } catch(e) { __storeBackend = 'local'; __storeSq = null; }
  })();
  try {
    window.addEventListener('pagehide', () => {
      if (__storeWriteTimer) { clearTimeout(__storeWriteTimer); __storeWriteTimer = null; }
      if (__storeBackend === 'sqlite') __persistNow();
    });
  } catch(e) {}
  window.__TCG_STORE = { backend: () => __storeBackend, ready: __storeReady };
  const loadState = () => {
    if (__memState) return __memState;
    const legacy = __readLegacyLocal();
    __memState = legacy || __defaultMobileState();
    return __memState;
  };
  const saveState = (st) => {
    __memState = st;
    if (__storeBackend === 'sqlite') {
      if (__storeWriteTimer) clearTimeout(__storeWriteTimer);
      __storeWriteTimer = setTimeout(() => { __storeWriteTimer = null; __persistNow(); }, 400);
    } else {
      try { localStorage.setItem(CAP_STORE_KEY, JSON.stringify(st)); } catch(e){}
    }
    return st;
  };
  const maskId = (s) => {
    const t = String(s || '').trim();
    if (!t) return '';
    if (t.includes('@')) {
      const [loc, dom] = t.split('@');
      return (loc.length > 2 ? loc[0] + '***' + loc.slice(-1) : loc[0] + '***') + '@' + dom.toLowerCase();
    }
    return t.length > 2 ? t[0] + '***' + t.slice(-1) : t[0] + '***';
  };
  const shaHex = async (txt) => {
    try {
      if (window.crypto && window.crypto.subtle) {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
        return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,'0')).join('');
      }
    } catch(e) {}
    let h1 = 2166136261 >>> 0, h2 = 3735928559 >>> 0;
    const s = String(txt || '');
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (c + i), 2246822519) >>> 0;
    }
    return (h1.toString(16).padStart(8,'0') + h2.toString(16).padStart(8,'0')).repeat(4);
  };
  const makeSaltHex = () => {
    const arr = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
    else for (let i = 0; i < 16; i++) arr[i] = Math.floor(Math.random() * 256);
    return Array.from(arr).map(b => b.toString(16).padStart(2,'0')).join('');
  };
  const pbkdf2Hex = async (secret, saltHex) => {
    const raw = String(secret || '');
    try {
      if (window.crypto && window.crypto.subtle) {
        const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(raw), 'PBKDF2', false, ['deriveBits']);
        const saltBytes = new Uint8Array((String(saltHex).match(/.{1,2}/g) || []).map(x => parseInt(x, 16)));
        const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: saltBytes, iterations: 120000, hash: 'SHA-256' }, km, 256);
        return 'pbkdf2_120k_' + Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2,'0')).join('');
      }
    } catch(e) {}
    let acc = saltHex + ':' + raw;
    for (let i = 0; i < 12; i++) acc = await shaHex(acc + ':' + i);
    return 'sha256_iter_' + acc;
  };
  const constEq = (a, b) => {
    const sa = String(a || ''), sb = String(b || '');
    if (sa.length !== sb.length || !sa.length) return false;
    let diff = 0;
    for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
    return diff === 0;
  };
  const checkLockout = (p) => {
    const until = Number(p?._locked_until || 0);
    if (until > Date.now()) {
      const rem = Math.max(1, Math.ceil((until - Date.now()) / 1000));
      throw new Error(`Trop de tentatives. Réessayez dans ${rem} s.`);
    }
  };
  const recordFail = (st, p, msg) => {
    p._fail_count = Number(p._fail_count || 0) + 1;
    if (p._fail_count >= 5) {
      p._locked_until = Date.now() + 60000;
      p._fail_count = 0;
    }
    saveState(st);
    throw new Error(msg || 'Identifiant ou code secret incorrect.');
  };
  const clearFail = (p) => {
    p._fail_count = 0;
    p._locked_until = 0;
  };
  const parseGoogleTokenOrEmail = (raw) => {
    const t = String(raw || '').trim();
    if (!t) throw new Error('E-mail ou jeton Google requis.');
    const parts = t.split('.');
    if (parts.length === 3 && t.length > 40) {
      try {
        const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((parts[1].length + 3) % 4);
        const payload = JSON.parse(decodeURIComponent(escape(atob(b64))));
        const iss = String(payload.iss || '');
        if (iss && !['https://accounts.google.com', 'accounts.google.com'].includes(iss)) {
          throw new Error('Jeton Google non reconnu.');
        }
        if (payload.exp && Number(payload.exp) * 1000 < Date.now() - 60000) {
          throw new Error('Jeton Google expiré.');
        }
        const sub = String(payload.sub || payload.email || '').trim().toLowerCase();
        if (!sub) throw new Error('Jeton Google incomplet.');
        return { ident: sub, email: String(payload.email || '').trim().toLowerCase(), name: String(payload.name || '').trim() };
      } catch(e) {
        if (e && e.message && e.message.includes('Google')) throw e;
        throw new Error('Jeton Google OIDC invalide.');
      }
    }
    if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(t)) throw new Error('Saisissez une adresse e-mail Google valide ou un jeton OIDC.');
    return { ident: t.toLowerCase(), email: t.toLowerCase(), name: '' };
  };
  const sanitizeProfile = (p, activeId, allItems) => {
    const out = {};
    Object.keys(p || {}).forEach(k => { if (!k.startsWith('_')) out[k] = p[k]; });
    const profItems = (allItems || []).filter(c => (c.profile_id || 'default') === out.profile_id);
    out.kind = out.kind === 'kid' ? 'personal' : (out.kind || 'personal');
    out.active = out.profile_id === activeId;
    out.quantity = profItems.reduce((s, c) => s + Math.max(1, Number(c.quantity || 1)), 0);
    out.total_eur = Math.round(profItems.reduce((s, c) => s + Number(c.manual_price ?? c.price ?? 0) * Math.max(1, Number(c.quantity || 1)), 0) * 100) / 100;
    return out;
  };
  const normBinder = (v) => String(v || '').replace(/\\s+/g, ' ').trim().slice(0, 36) || 'Principal';
  const isMobileVaultTag = (b) => /^coffre[\\s_-]*(fort|scell[ée])?$/i.test(String(b || '').trim());
  const isMobileItemSealed = (c) => {
    if (!c || typeof c !== 'object') return false;
    if (c.product_kind === 'sealed' || isMobileVaultTag(c.binder_tag)) return true;
    const raw = `${c.full_name || ''} ${c.name || ''} ${c.card_num || ''} ${c.condition || ''} ${c.rarity || ''}`;
    const low = raw.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();
    if (/scelle/.test(low)) return true;
    if (c.product_kind === 'card' && c.provider && c.provider !== 'manual' && /^\\d{1,4}(\\s*\\/\\s*\\d{1,4})?$/.test(String(c.card_num || '').trim()) && !/^(displa|etb|coffret|boite|booster|blister|tripack|duopack|upc|bundle|poke\\s*box|mini\\s*tin|mega\\s*tin|starter|deck)/i.test(String(c.full_name || '').trim())) return false;
    return /(?<![a-z0-9])(?:displa(?:ys?|yu|yi)|demi[\\s-]*displa(?:ys?|yu|yi)|half[\\s-]*displa(?:ys?|yu|yi)|booster\\s*box(?:es)?|collector\\s*box(?:es)?|etbs?|elite trainer|coffrets?|upcs?|ultra\\s*premium|bundles?|troves?|tripacks?|duopacks?|blisters?|mini\\s*tins?|mega\\s*tins?|poke\\s*box(?:es)?|starter\\s*decks?|battle\\s*decks?)(?![a-z0-9])/.test(low);
  };
  const enforceMobileItemZone = (c, rkHint) => {
    const out = Object.assign({}, c || {});
    const isWatch = rkHint === 'watch' || out.record_kind === 'watch' || out.status === 'watch';
    const isSold = out.status === 'sold' || out.record_kind === 'sold';
    const sealed = isMobileItemSealed(out);
    if (sealed) {
      out.product_kind = 'sealed';
      if (!isWatch && !isSold) out.binder_tag = 'Coffre-Fort';
    } else {
      if (out.product_kind === 'sealed') out.product_kind = 'card';
      out.binder_tag = normBinder(out.binder_tag);
      if (isMobileVaultTag(out.binder_tag)) out.binder_tag = 'Principal';
    }
    return out;
  };
  const buildSnap = (st) => {
    const curRaw = st.profiles.find(p => p.profile_id === st.active_profile_id) || st.profiles[0];
    let healed = false;
    st.items = st.items.map(rawC => {
      if ((rawC.profile_id || 'default') !== curRaw.profile_id) return rawC;
      const fixed = enforceMobileItemZone(rawC);
      if (fixed.binder_tag !== rawC.binder_tag || fixed.product_kind !== rawC.product_kind) healed = true;
      return fixed;
    });
    if (healed) saveState(st);
    const items = st.items
      .filter(c => (c.profile_id || 'default') === curRaw.profile_id)
      .map(c => ({...c, binder_tag: normBinder(c.binder_tag)}));
    const total = items.reduce((s, c) => s + Number(c.manual_price ?? c.price ?? 0) * Math.max(1, Number(c.quantity || 1)), 0);
    const customB = (st.custom_binders && Array.isArray(st.custom_binders[curRaw.profile_id])) ? st.custom_binders[curRaw.profile_id].map(normBinder) : [];
    const cardOnlyBinders = items.filter(c => c.product_kind !== 'sealed').map(c => c.binder_tag);
    const binders = Array.from(new Set(['Principal', ...customB, ...cardOnlyBinders])).filter(b => b && !isMobileVaultTag(b)).sort();
    const cleanProfiles = st.profiles.map(p => sanitizeProfile(p, curRaw.profile_id, st.items));
    const curProf = cleanProfiles.find(p => p.profile_id === curRaw.profile_id) || cleanProfiles[0];
    return {
      active_profile_id: curProf.profile_id,
      active_profile: curProf,
      profiles: cleanProfiles,
      items,
      binders,
      total: Math.round(total * 100) / 100,
      quantity: items.reduce((s, c) => s + Math.max(1, Number(c.quantity || 1)), 0),
      coverage: items.length ? 100 : 0,
      display_currency: st.display_currency || 'EUR',
      kid_mode: false,
      path: 'Capacitor SQLite Local'
    };
  };
  let __snapCache = null;
  // =========================================================================
  // VEILLE PRODUIT MOBILE — fetch HTTPS natif + parseur de page
  // (port JS de tcg_watch.py::parse_product_page pour check_watch_target_now)
  // =========================================================================
  // UA mobile Chrome réaliste : les anti-bot bloquent les UA custom de bots.
  const WATCH_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const WATCH_HEADERS = {
    'User-Agent': WATCH_UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
    'sec-ch-ua-mobile': '?1',
    'sec-ch-ua-platform': '"Android"'
  };
  const WATCH_MAX_MARKUP = 20.0;
  const WATCH_CURR_EUR = { EUR: 1.0, USD: 0.94, GBP: 1.19, CHF: 1.07 };
  const WATCH_ANTI_BOT = [
    'cf-turnstile', 'challenge-platform', '/cdn-cgi/challenge-platform',
    'datadome', 'captcha-delivery.com', 'perimeterx', '_pxhd',
    'g-recaptcha', 'h-captcha', 'verify you are human',
    'attention required! | cloudflare', 'enable javascript and cookies to continue',
    'queue-it.net', 'you are now in line'
  ];
  const WATCH_NEG_STOCK = [
    'rupture de stock', 'en rupture', 'actuellement indisponible',
    'temporairement indisponible', 'produit indisponible', 'stock épuisé',
    'épuisé', 'out of stock', 'currently unavailable', 'sold out',
    'sold-out', 'temporarily out of stock', 'no longer available',
    'pas en stock', 'plus en stock', 'complet', 'guichet fermé',
    'aucun billet disponible', 'billets épuisés', 'précommandes épuisées',
    'précommande épuisée', 'précommande fermée', 'précommandes complètes',
    'stock de précommande épuisé', 'stock précommande épuisé'
  ];
  const WATCH_COMING_SOON = [
    'bientôt disponible', 'prochainement disponible', 'sortie prochaine',
    'bientôt en précommande', 'ouverture prochaine', 'coming soon',
    'available soon', 'notify me when available', 'm’avertir quand disponible',
    'être averti de la disponibilité', 'prévenir lorsque disponible'
  ];
  const WATCH_PREORDER_OPEN = [
    'précommander maintenant', 'précommander dès maintenant', 'pré-commander',
    'précommander', 'en précommande', 'disponible en précommande',
    'précommande ouverte', 'précommandes ouvertes', 'ouverture des précommandes',
    'prévente ouverte', 'prévente en cours', 'ajouter en précommande',
    'réserver en précommande', 'pré-réserver', 'pre-order now',
    'preorder now', 'pre-order', 'preorder'
  ];
  const WATCH_POSITIVE = [
    'ajouter au panier', 'ajouter à mon panier', 'en stock',
    'disponible en ligne', 'réserver vos places', 'acheter des billets',
    'billets disponibles', 'add to cart', 'add to basket',
    'in stock', 'available to order'
  ];
  const WATCH_EMPTY_SEARCH = [
    'aucun résultat', 'aucun produit ne correspond', 'aucun article trouvé',
    'aucun article ne correspond', '0 résultat', 'no results found',
    'nothing found', 'pas de résultat', 'sorry, no products matched',
    'aucune offre disponible'
  ];
  const WATCH_GENERIC_TOKENS = new Set(('pokemon pokémon magic gathering yugioh lorcana disney piece digimon altered riftbound dragon flesh blood coffret display booster boosters dresseur elite bundle collection edition extension starter deck decks pack tournoi premium special spécial speciale spéciale carte cartes').split(' '));

  const wToFloat = (val) => {
    if (val == null || typeof val === 'boolean') return null;
    if (typeof val === 'number') { const f = val; return (f > 0 && f < 100000) ? Math.round(f * 100) / 100 : null; }
    let s = String(val).trim().replace(/[^0-9.,]/g, '');
    if (!s) return null;
    if (s.includes(',') && s.includes('.')) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/[.]/g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (s.includes(',')) s = s.replace(',', '.');
    const f = parseFloat(s);
    return (isFinite(f) && f > 0 && f < 100000) ? Math.round(f * 100) / 100 : null;
  };
  const wCleanSearchQuery = (raw) => {
    let t = String(raw || '');
    t = t.replace(/[(][^)]*[)]/g, ' ').split('—')[0].split('|')[0];
    t = t.replace(/[–—:]/g, ' ');
    return t.replace(/[ \\t\\r\\n]+/g, ' ').trim().slice(0, 96);
  };
  const wIsSearchUrl = (url) => {
    try {
      const u = new URL(String(url || ''));
      const target = (u.pathname + u.search).toLowerCase();
      return ['/recherche', '/search', 'catalogsearch', 'searchresult', 'search-show', 'resultat_recherche', '/s?k=', 'search_query='].some(tok => target.includes(tok));
    } catch (e) { return false; }
  };
  const wDistinctiveTokens = (name) => {
    const cleaned = wCleanSearchQuery(name).toLowerCase();
    return (cleaned.match(/[a-z0-9à-ÿ]{4,}/g) || []).filter(tok => !WATCH_GENERIC_TOKENS.has(tok));
  };
  const wDecodeEntities = (s) => String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ');
  const wVisibleText = (html) => {
    let t = String(html || '');
    t = t.replace(/<(script|style|noscript|header|nav|footer)\\b[^>]*>[\\s\\S]*?<\\/\\1>/gi, ' ');
    t = t.replace(/<[^>]+>/g, ' ');
    t = wDecodeEntities(t);
    return t.replace(/\\s+/g, ' ').trim().toLowerCase();
  };
  const wExtractJsonLdOffers = (html) => {
    const offers = [];
    const re = /<script[^>]+type=["']application\\/ld\\+json["'][^>]*>([\\s\\S]*?)<\\/script>/gi;
    let m;
    const walk = (node) => {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (!node || typeof node !== 'object') return;
      const tp = node['@type'];
      const tpStr = Array.isArray(tp) ? tp.join(' ') : String(tp || '');
      if (tpStr.includes('Offer')) {
        const price = wToFloat(node.price != null ? node.price : node.lowPrice);
        const avail = String(node.availability || '').trim();
        const cur = String(node.priceCurrency || 'EUR').trim().toUpperCase();
        const sellerObj = node.seller || node.offeredBy || {};
        const seller = (sellerObj && typeof sellerObj === 'object') ? (sellerObj.name || '') : String(sellerObj || '');
        if (avail || price != null) offers.push({ price, availability: avail, currency: cur, seller: String(seller).trim() });
      }
      ['offers', 'mainEntity', '@graph', 'itemOffered', 'subEvent'].forEach(k => { if (node[k] != null) walk(node[k]); });
    };
    while ((m = re.exec(html)) !== null) {
      try { walk(JSON.parse(m[1].trim())); } catch (e) {}
    }
    return offers;
  };
  const wMatchCuratedSite = (url) => {
    let host = '';
    try { host = (new URL(String(url || '')).hostname || '').toLowerCase().replace(/\\.$/, ''); } catch (e) { return null; }
    if (!host) return null;
    const clean = h => h.replace(/^www\\./, '');
    const sites = (window.__WATCH_STATIC_META__ && window.__WATCH_STATIC_META__.curated_sites) || [];
    for (const site of sites) {
      const cands = [site.domain].concat(site.extra_domains || []);
      for (const cand of cands) {
        const cRaw = String(cand || '').toLowerCase();
        if (host === cRaw || clean(host) === clean(cRaw) || host.endsWith('.' + clean(cRaw))) return site;
      }
    }
    return null;
  };

  const wParseProductPage = (htmlText, url, msrpEur, maxPriceEur, strict20, httpStatus, expectedName) => {
    const body = String(htmlText || '');
    const low = body.toLowerCase();
    const msrp = Number(msrpEur || 0);
    const cap20 = msrp > 0 ? Math.round(msrp * (1 + WATCH_MAX_MARKUP / 100) * 100) / 100 : null;
    const customMax = (maxPriceEur != null && Number(maxPriceEur) > 0) ? Number(maxPriceEur) : null;
    const effectiveCap = (strict20 && cap20 != null)
      ? (customMax != null ? Math.min(cap20, customMax) : cap20)
      : (customMax != null ? customMax : cap20);
    const fail = (status, msg, extra) => Object.assign({
      status, should_alert: false, needs_backoff: false, in_stock: false,
      is_preorder: false, price_eur: null, currency: 'EUR', markup_pct: null,
      effective_cap_eur: effectiveCap, seller: '', message: msg
    }, extra || {});

    if ([403, 429, 503].includes(Number(httpStatus || 200)) || WATCH_ANTI_BOT.some(mk => low.includes(mk))) {
      return fail('protection_detectee', `Protection anti-bot ou file virtuelle détectée (HTTP ${httpStatus}) — pause automatique et ouverture manuelle recommandée.`, { needs_backoff: true });
    }

    const offers = wExtractJsonLdOffers(body);
    let best = null;
    for (const off of offers) {
      const av = String(off.availability || '').toLowerCase();
      const isPre = ['preorder', 'presale'].some(t => av.includes(t));
      const inSt = isPre || ['instock', 'limitedavailability', 'onlineonly'].some(t => av.includes(t));
      const outSt = ['outofstock', 'soldout', 'discontinued'].some(t => av.includes(t));
      if (inSt && !outSt) {
        if (!best || (off.price != null && (best.price == null || off.price < best.price))) best = Object.assign({}, off, { _in: true, _out: false, _pre: isPre });
      } else if (outSt && !best) {
        best = Object.assign({}, off, { _in: false, _out: true, _pre: false });
      } else if (!best) {
        best = Object.assign({}, off, { _in: null, _out: null, _pre: isPre });
      }
    }

    let rawPrice = best ? best.price : null;
    let currency = best ? best.currency : 'EUR';
    const seller = best ? best.seller : '';

    if (rawPrice == null) {
      const pats = [
        /<meta[^>]+property=["'](?:product|og):price:amount["'][^>]+content=["']([^"']+)["']/i,
        /<meta[^>]+itemprop=["']price["'][^>]+content=["']([^"']+)["']/i,
        /itemprop=["']price["'][^>]*content=["']([^"']+)["']/i,
        /data-(?:price-amount|product-price)=["']([^"']+)["']/i
      ];
      for (const pat of pats) {
        const m = pat.exec(body);
        if (m) { rawPrice = wToFloat(m[1]); if (rawPrice != null) break; }
      }
      const mCur = /priceCurrency["']?\\s*[:=]\\s*["']([A-Z]{3})["']/.exec(body);
      if (mCur) currency = mCur[1].toUpperCase();
      // Fallback texte (pages proxifiées/markdown sans JSON-LD ni meta) :
      // « Prix : 42,50 € », « Price: 42.50 USD », ou premier « 42,50 € » visible.
      if (rawPrice == null) {
        const txt = wVisibleText(body).slice(0, 30000);
        const tp = /(?:prix|price|tarif)\\D{0,25}(\\d{1,4}(?:[.,]\\d{1,2})?)\\s*(€|eur|usd|\\$|£)?/i.exec(txt)
          || /(\\d{1,4}[.,]\\d{2})\\s*€/.exec(txt);
        if (tp) {
          rawPrice = wToFloat(tp[1]);
          const curMap = { '€': 'EUR', 'eur': 'EUR', 'usd': 'USD', '$': 'USD', '£': 'GBP' };
          if (tp[2] && curMap[String(tp[2]).toLowerCase()]) currency = curMap[String(tp[2]).toLowerCase()];
        }
      }
    }

    // Borne anti-bruit : un prix regex hors [45 %, 300 %] du PPC est presque toujours
    // un seuil de livraison offerte (« dès 29,99 € ») ou une mention marketing — on l'ignore.
    if (rawPrice != null && msrp > 0 && !best) {
      if (rawPrice < msrp * 0.45 || rawPrice > msrp * 3.0) rawPrice = null;
    }

    let priceEur = null;
    if (rawPrice != null) priceEur = Math.round(rawPrice * (WATCH_CURR_EUR[currency] || 1.0) * 100) / 100;

    let inStock = best ? best._in : null;
    let outStock = best ? !!best._out : false;
    let isPreorder = !!(best && best._pre);

    if (inStock == null || !isPreorder) {
      const mAvail = /itemprop=["']availability["'][^>]+(?:href|content)=["']([^"']+)["']/i.exec(body);
      if (mAvail) {
        const av = mAvail[1].toLowerCase();
        if (['preorder', 'presale'].some(t => av.includes(t))) isPreorder = true;
        if (inStock == null) {
          if (['preorder', 'presale', 'instock', 'limitedavailability'].some(t => av.includes(t))) inStock = true;
          else if (['outofstock', 'soldout', 'discontinued'].some(t => av.includes(t))) { inStock = false; outStock = true; }
        }
      }
    }

    let cleaned = wVisibleText(body);
    if (wIsSearchUrl(url)) {
      if (WATCH_EMPTY_SEARCH.some(p => cleaned.includes(p))) {
        return fail('bientot_disponible', 'Pas encore référencé sur cette boutique — surveillance active avant mise en ligne.');
      }
      const distToks = wDistinctiveTokens(expectedName);
      if (distToks.length && !distToks.some(tok => cleaned.includes(tok))) {
        return fail('bientot_disponible', 'Article pas encore listé sur cette boutique — veille avant ouverture.');
      }
      if (!best && priceEur == null) {
        return fail('en_attente', 'Page de recherche multi-résultats sans tarif produit isolé — vérifiez directement ou renseignez l’URL produit exacte.');
      }
    }

    const hasNegative = WATCH_NEG_STOCK.some(p => cleaned.includes(p));
    WATCH_NEG_STOCK.forEach(p => { cleaned = cleaned.split(p).join(' '); });
    const hasComing = WATCH_COMING_SOON.some(p => cleaned.includes(p));
    const hasPreOpen = WATCH_PREORDER_OPEN.some(p => cleaned.includes(p));
    const hasPositive = WATCH_POSITIVE.some(p => cleaned.includes(p));
    if (hasPreOpen && !hasNegative) isPreorder = true;
    if (inStock == null) {
      // Priorité à la rupture explicite de la fiche : les blocs « Produits similaires »
      // contiennent souvent des boutons « Ajouter au panier » sans rapport.
      if (hasNegative) { inStock = false; outStock = true; }
      else if (hasPreOpen || hasPositive) inStock = true;
      else if (hasComing) inStock = false;
    }

    const markupPct = (priceEur != null && msrp > 0) ? Math.round(((priceEur / msrp) - 1) * 1000) / 10 : null;
    const siteMeta = wMatchCuratedSite(url);
    let sellerWarn = '';
    if (siteMeta && siteMeta.marketplace_warning && seller) {
      const brand = String(siteMeta.name || '').split('(')[0].split(/\\s+/)[0].toLowerCase();
      if (brand && !seller.toLowerCase().includes(brand)) sellerWarn = ` (Vendeur tiers détecté : ${seller} — vérifiez avant de payer)`;
    }
    const base = { needs_backoff: false, in_stock: !!inStock, is_preorder: isPreorder, price_eur: priceEur, currency, markup_pct: markupPct, effective_cap_eur: effectiveCap, seller };

    if (inStock) {
      if (priceEur != null && effectiveCap != null && priceEur > effectiveCap) {
        const overStatus = isPreorder ? 'precommande_hors_plafond' : 'hors_plafond_20pct';
        const kindLbl = isPreorder ? 'Précommande détectée' : 'En stock';
        return Object.assign({ status: overStatus, should_alert: false, message: `${kindLbl} à ${priceEur.toFixed(2)} € (${markupPct != null ? (markupPct >= 0 ? '+' : '') + markupPct.toFixed(1) : '?'} % vs PPC ${msrp.toFixed(2)} €) : alerte filtrée car au-dessus du plafond acceptable (${effectiveCap.toFixed(2)} €).${sellerWarn}` }, base);
      }
      const priceTxt = priceEur != null ? `${priceEur.toFixed(2).replace('.', ',')} €` : 'prix à confirmer sur la page';
      const pctTxt = markupPct != null ? ` (${(markupPct >= 0 ? '+' : '') + markupPct.toFixed(1)} % vs PPC)` : '';
      const capTxt = effectiveCap != null ? `${effectiveCap.toFixed(2).replace('.', ',')} €` : '+20 % PPC';
      if (isPreorder) {
        return Object.assign({ status: 'precommande_ok_prix_valide', should_alert: true, message: `Précommande ouverte à ${priceTxt}${pctTxt} — tarif acceptable (≤ ${capTxt}).${sellerWarn}` }, base);
      }
      return Object.assign({ status: 'stock_ok_prix_valide', should_alert: true, message: `Disponible à ${priceTxt}${pctTxt} — dans votre plafond ≤ +20 % PPC.${sellerWarn}` }, base);
    }
    if (hasComing && !outStock) {
      return Object.assign({ status: 'bientot_disponible', should_alert: false, message: 'Fiche « Bientôt disponible » en veille avant ouverture des précommandes.' }, base, { in_stock: false });
    }
    if (outStock || inStock === false) {
      return Object.assign({ status: 'rupture', should_alert: false, message: 'Actuellement en rupture / précommandes épuisées.' }, base, { in_stock: false });
    }
    return Object.assign({ status: 'indetermine', should_alert: false, message: 'Page consultée : disponibilité ou précommande non structurée (vérifiez manuellement si besoin).' }, base, { in_stock: false });
  };

  // Règle par boutique (WATCH_SITE_RULES) : ordre des canaux + niveau de fiabilité.
  const wSiteRule = (url) => {
    const rules = (window.__WATCH_STATIC_META__ && window.__WATCH_STATIC_META__.watch_rules) || {};
    let host = '';
    try { host = String(new URL(url).hostname || '').toLowerCase(); } catch (e) { return null; }
    for (const d of Object.keys(rules)) {
      if (host === d || host.endsWith('.' + d)) return rules[d];
    }
    return null;
  };

  // Stratégies de récupération par ordre de discrétion :
  //  direct   = requête native/appareil (idéal, passe la plupart des sites)
  //  reader   = r.jina.ai : rend la page côté serveur avec un vrai navigateur
  //             puis renvoie le texte (CORS ouvert, contourne anti-bot IP)
  //  proxy    = allorigins : proxy CORS brut de dernier recours
  // L'ordre peut être sur mesure par boutique (ex. Cultura = SPA → reader d'abord).
  // Proxy Cloudflare Worker dédié (optionnel) — déployé via mobile_store/cloudflare_worker.
  // Surcharge possible sans rebuild : localStorage.tcg_watch_worker_url = 'https://…workers.dev'
  let WATCH_WORKER_BASE = 'https://tcg-quant-watch.red93200.workers.dev';
  try {
    const __ww = String(localStorage.getItem('tcg_watch_worker_url') || '').trim();
    if (__ww === 'off') WATCH_WORKER_BASE = '';
    else if (__ww) WATCH_WORKER_BASE = __ww.replace(/[/]+$/, '');
  } catch (e) {}
  const wFetchStrategies = (url) => {
    const base = {
      direct: { via: 'direct', url: url },
      worker: WATCH_WORKER_BASE ? { via: 'worker', url: WATCH_WORKER_BASE + '/fetch?url=' + encodeURIComponent(url) } : null,
      reader: { via: 'reader', url: 'https://r.jina.ai/' + url },
      proxy: { via: 'proxy', url: 'https://api.allorigins.win/raw?url=' + encodeURIComponent(url) }
    };
    const rule = wSiteRule(url);
    let order = (rule && Array.isArray(rule.order) && rule.order.length) ? rule.order.slice() : (WATCH_WORKER_BASE ? ['direct', 'worker', 'reader', 'proxy'] : ['direct', 'reader', 'proxy']);
    if (WATCH_WORKER_BASE && !order.includes('worker')) {
      const di = order.indexOf('direct');
      order.splice(di >= 0 ? di + 1 : 1, 0, 'worker');
    }
    return order.map(v => base[v]).filter(Boolean);
  };

  const wFetchPage = async (url, etag, lastModified, via) => {
    const headers = Object.assign({}, WATCH_HEADERS);
    if (via === 'worker') {
      try {
        const wk = String(localStorage.getItem('tcg_watch_worker_key') || '').trim();
        if (wk) headers['X-TCG-Watch-Key'] = wk;
      } catch (_e) {}
    }
    if (etag) headers['If-None-Match'] = etag;
    if (lastModified) headers['If-Modified-Since'] = lastModified;
    const ch = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
    if (ch && typeof ch.request === 'function') {
      const res = await ch.request({
        url, method: 'GET', headers, responseType: 'text',
        connectTimeout: 12000, readTimeout: 15000, shouldEncodeUrlParams: false
      });
      return {
        status: Number(res && res.status) || 0,
        html: String((res && res.data) || '').slice(0, 1600000),
        url: String((res && res.url) || url),
        etag: String((res && res.headers && (res.headers.ETag || res.headers.etag)) || ''),
        last_modified: String((res && res.headers && (res.headers['Last-Modified'] || res.headers['last-modified'])) || '')
      };
    }
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 15000);
    try {
      const resp = await fetch(url, { method: 'GET', headers, signal: ctrl.signal, redirect: 'follow' });
      const html = await resp.text();
      return {
        status: resp.status,
        html: html.slice(0, 1600000),
        url: resp.url || url,
        etag: resp.headers.get('ETag') || '',
        last_modified: resp.headers.get('Last-Modified') || ''
      };
    } finally { clearTimeout(to); }
  };

  window.__mobileWatch = { parsePage: wParseProductPage, fetchPage: wFetchPage, strategies: wFetchStrategies, siteRule: wSiteRule };

  // --- Ouverture externe : Pont Android natif (Intent.ACTION_VIEW) puis @capacitor/browser ---
  // Sans ça, window.open / target=_blank / open_shop ne faisaient RIEN dans le WebView.
  const wOpenExternal = async (rawUrl) => {
    const u = String(rawUrl || '').trim();
    const isHttps = u.slice(0, 8).toLowerCase() === 'https://';
    if (!isHttps) throw new Error('Lien HTTPS uniquement.');
    if (window.TCGAndroidBridge && typeof window.TCGAndroidBridge.openExternalUrl === 'function') {
      try {
        if (window.TCGAndroidBridge.openExternalUrl(u)) return { ok: true, opened: true, url: u };
      } catch (e) {}
    }
    const br = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Browser;
    if (br && typeof br.open === 'function') {
      try { await br.open({ url: u }); return { ok: true, opened: true, url: u }; } catch (e) {}
    }
    try { window.__origOpen ? window.__origOpen(u, '_blank', 'noopener,noreferrer') : window.open(u, '_blank', 'noopener,noreferrer'); } catch (e) {}
    return { ok: true, open_in_browser: true, url: u };
  };
  try {
    window.__origOpen = window.open.bind(window);
    window.open = (u, ...rest) => {
      const us = String(u || '');
      if (us.slice(0, 7).toLowerCase() === 'http://' || us.slice(0, 8).toLowerCase() === 'https://') { wOpenExternal(us).catch(() => {}); return null; }
      return window.__origOpen(u, ...rest);
    };
    document.addEventListener('click', (ev) => {
      const a = ev.target && ev.target.closest ? ev.target.closest('a[target="_blank"]') : null;
      if (!a) return;
      const href = String(a.getAttribute('href') || '');
      if (href.slice(0, 8).toLowerCase() !== 'https://') return;
      if (a.dataset && (a.dataset.shoplink || a.dataset.buyExt)) return; // handler métier dédié
      ev.preventDefault();
      ev.stopPropagation();
      wOpenExternal(href).catch(() => {});
    }, true);
  } catch (e) {}
  window.__mobileOpenExternal = wOpenExternal;

  // Miniatures de scan sur IndexedDB — le quota localStorage (~5-10 Mo) saturait apres quelques dizaines de cartes
  const __thumbDbState = { dbp: null, migrating: null };
  function __thumbOpenDb() {
    if (!__thumbDbState.dbp) {
      __thumbDbState.dbp = new Promise(resolve => {
        try {
          if (!window.indexedDB) { resolve(null); return; }
          const req = window.indexedDB.open('tcg_quant_thumbs_v1', 1);
          req.onupgradeneeded = () => { try { if (!req.result.objectStoreNames.contains('thumbs')) req.result.createObjectStore('thumbs'); } catch (e) {} };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      });
    }
    return __thumbDbState.dbp;
  }
  function __thumbGet(db, key) {
    return new Promise(resolve => {
      try {
        const rq = db.transaction('thumbs', 'readonly').objectStore('thumbs').get(key);
        rq.onsuccess = () => resolve(rq.result && typeof rq.result.b64 === 'string' ? rq.result.b64 : null);
        rq.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }
  function __thumbPut(db, key, b64) {
    return new Promise(resolve => {
      try {
        const tx = db.transaction('thumbs', 'readwrite');
        tx.objectStore('thumbs').put({ at: Date.now(), b64 }, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }
  async function __thumbPrune(db, maxItems) {
    try {
      const keys = await new Promise(resolve => {
        const out = [];
        const rq = db.transaction('thumbs', 'readonly').objectStore('thumbs').openCursor();
        rq.onsuccess = () => {
          const cur = rq.result;
          if (cur) { out.push({ k: cur.key, at: (cur.value && cur.value.at) || 0 }); cur.continue(); }
          else resolve(out);
        };
        rq.onerror = () => resolve(out);
      });
      if (keys.length <= maxItems) return;
      keys.sort((a, b) => a.at - b.at);
      const excess = keys.length - maxItems;
      const tx = db.transaction('thumbs', 'readwrite');
      for (let i = 0; i < excess; i++) tx.objectStore('thumbs').delete(keys[i].k);
    } catch (e) {}
  }
  function __thumbMigrateLegacy(db, legacyKey) {
    if (!__thumbDbState.migrating) {
      __thumbDbState.migrating = (async () => {
        try {
          const raw = localStorage.getItem(legacyKey);
          if (!raw) return;
          const obj = JSON.parse(raw) || {};
          for (const [k, v] of Object.entries(obj)) {
            if (k && typeof v === 'string' && v.length) await __thumbPut(db, k, v);
          }
          localStorage.removeItem(legacyKey);
        } catch (e) {}
      })();
    }
    return __thumbDbState.migrating;
  }

  window.pywebview = {
    api: new Proxy({}, {
      get: (_, m) => async (...args) => {
        await __storeReady;
        const st = loadState();
        if (m === 'open_shop' || m === 'open_watch_url') return await wOpenExternal(args[0]);
        if (m === 'get_collection' || m === 'ensure_collection_analysis') return buildSnap(st);
        if (m === 'create_binder') {
          const clean = normBinder(args[0]);
          const pid = st.active_profile_id || 'default';
          if (!st.custom_binders) st.custom_binders = {};
          if (!Array.isArray(st.custom_binders[pid])) st.custom_binders[pid] = [];
          if (clean !== 'Principal' && !st.custom_binders[pid].includes(clean)) st.custom_binders[pid].push(clean);
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'rename_binder') {
          const oldB = normBinder(args[0]), newB = normBinder(args[1]);
          if (oldB === 'Principal') throw new Error('Le classeur Principal ne peut pas être renommé.');
          const pid = st.active_profile_id || 'default';
          if (!st.custom_binders) st.custom_binders = {};
          const arr = Array.isArray(st.custom_binders[pid]) ? st.custom_binders[pid] : [];
          st.custom_binders[pid] = Array.from(new Set(arr.map(x => x === oldB ? newB : x).concat(newB !== 'Principal' ? [newB] : [])));
          st.items.forEach(c => { if ((c.profile_id || 'default') === pid && normBinder(c.binder_tag) === oldB) c.binder_tag = newB; });
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'delete_binder') {
          const oldB = normBinder(args[0]);
          const purgeCards = String(args[1] || '').trim() === '__DELETE_CARDS__';
          const destB = purgeCards ? 'Principal' : normBinder(args[1] || 'Principal');
          if (oldB === 'Principal') throw new Error('Le classeur Principal ne peut pas être supprimé.');
          const pid = st.active_profile_id || 'default';
          if (st.custom_binders && Array.isArray(st.custom_binders[pid])) {
            st.custom_binders[pid] = st.custom_binders[pid].filter(x => x !== oldB);
          }
          if (purgeCards) {
            st.items = st.items.filter(c => !((c.profile_id || 'default') === pid && normBinder(c.binder_tag) === oldB));
          } else {
            st.items.forEach(c => { if ((c.profile_id || 'default') === pid && normBinder(c.binder_tag) === oldB) c.binder_tag = destB; });
          }
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'get_state_version') return st.items.length + st.profiles.length;
        if (m === 'get_profiles') return buildSnap(st).profiles;
        if (m === 'display_currency') { if (args[0]) { st.display_currency = String(args[0]); saveState(st); } return st.display_currency; }
        if (m === 'get_fx') return { rates: { EUR: 1.0, USD: 1.08, GBP: 0.85, CHF: 0.94 }, date: 'local', is_fallback: true };
        if (m === 'get_reliability') return { total_evaluated: 0, tiers: {}, is_theoretical: true, guaranteed: false };
        if (m === 'get_feedback_config') return { recipient: st.feedback_email || 'contact@tcg-quant.app', app_version: 'V12.5' };
        if (m === 'open_feedback_mailto') {
          const [cat, subj, msg, rec] = args;
          const email = rec || st.feedback_email || 'contact@tcg-quant.app';
          const s = `[TCG Quant Mobile - ${cat || 'Retour'}] ${subj || 'Retour'}`;
          const b = String(msg || '');
          const mailto = `mailto:${email}?subject=${encodeURIComponent(s)}&body=${encodeURIComponent(b)}`;
          window.location.href = mailto;
          return { ok: true, recipient: email, subject: s, body: b, mailto };
        }
        if (m === 'start_google_oauth_pkce') {
          const [clientId, consent] = args;
          if (!consent) throw new Error('Consentement RGPD requis avant connexion Google.');
          const cid = String(clientId || '').trim();
          if (!cid) throw new Error('ID Client Google OAuth non configuré sur cette build locale.');
          const verifier = makeSaltHex() + makeSaltHex();
          const challengeBytes = await shaHex(verifier);
          const state = makeSaltHex().slice(0, 16);
          const redir = 'app.tcgquant.classeur://oauth2redirect';
          const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(cid)}&redirect_uri=${encodeURIComponent(redir)}&response_type=code&scope=${encodeURIComponent('openid email profile')}&state=${encodeURIComponent(state)}&code_challenge=${encodeURIComponent(challengeBytes)}&code_challenge_method=S256`;
          return { ok: true, auth_url: authUrl, state, redirect_uri: redir };
        }
        if (m === 'connect_profile_google') {
          const [rawIdent, dispName, consent, pinRaw, linkCurrent] = args;
          if (!consent) throw new Error('Consentement RGPD requis.');
          const parsed = parseGoogleTokenOrEmail(rawIdent);
          const identDigest = await shaHex('google:' + parsed.ident);
          const hint = maskId(parsed.email || parsed.ident);
          const cleanName = String(dispName || parsed.name || '').trim().slice(0, 40) || `Google (${hint})`;
          let pinHash = '', pinSalt = '';
          const cleanPin = String(pinRaw || '').trim();
          if (cleanPin) {
            if (cleanPin.length < 4) throw new Error('Le code PIN optionnel doit contenir au moins 4 caractères.');
            pinSalt = makeSaltHex();
            pinHash = await pbkdf2Hex(cleanPin, pinSalt);
          }
          let target = st.profiles.find(p => p._ident_hash === identDigest && p.auth_provider === 'google');
          if (!target && linkCurrent !== false) {
            const active = st.profiles.find(p => p.profile_id === st.active_profile_id);
            if (active && (active.auth_provider || 'local') === 'local') target = active;
          }
          if (target) {
            target.auth_provider = 'google';
            target.auth_hint = hint;
            target._ident_hash = identDigest;
            target.rgpd_consent_at = new Date().toISOString();
            if (dispName) target.name = cleanName;
            if (pinHash) { target._pin_hash = pinHash; target._pin_salt = pinSalt; target.has_pin = true; }
          } else {
            const pid = 'prof_' + identDigest.slice(0, 10);
            st.profiles.push({
              profile_id: pid, name: cleanName, avatar: 'G', kind: 'personal',
              has_pin: Boolean(pinHash), _pin_hash: pinHash, _pin_salt: pinSalt,
              auth_provider: 'google', auth_hint: hint, _ident_hash: identDigest,
              rgpd_consent_at: new Date().toISOString(), _fail_count: 0, _locked_until: 0
            });
            target = st.profiles[st.profiles.length - 1];
          }
          clearFail(target);
          st.active_profile_id = target.profile_id;
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'connect_profile_direct') {
          const [rawIdent, rawSecret, dispName, avatar, consent, createIfMissing, linkCurrent, intentArg] = args;
          if (!consent) throw new Error('Consentement RGPD requis.');
          const ident = String(rawIdent || '').trim().toLowerCase();
          const secret = String(rawSecret || '').trim();
          const intent = String(intentArg || 'auto').toLowerCase();
          if (ident.length < 2) throw new Error('Identifiant trop court (2 caractères minimum).');
          if (secret.length < 4) throw new Error('Le mot de passe doit contenir au moins 4 caractères.');
          const identDigest = await shaHex('direct:' + ident);
          const hint = maskId(ident);
          const existing = st.profiles.find(p => p._ident_hash === identDigest && p.auth_provider === 'direct');
          if (intent === 'register' && existing) {
            throw new Error('Un compte personnel existe déjà pour cet identifiant. Choisissez « Me connecter ».');
          }
          if (existing) {
            checkLockout(existing);
            const cand = await pbkdf2Hex(secret, existing._sec_salt || '');
            if (!existing._sec_hash || !constEq(cand, existing._sec_hash)) {
              recordFail(st, existing, 'Identifiant ou mot de passe incorrect.');
            }
            clearFail(existing);
            existing.rgpd_consent_at = new Date().toISOString();
            st.active_profile_id = existing.profile_id;
            saveState(st);
            return buildSnap(st);
          }
          if (intent === 'login' || createIfMissing === false) {
            throw new Error('Aucun compte personnel trouvé pour cet identifiant. Créez d’abord votre compte.');
          }
          const secSalt = makeSaltHex();
          const secHash = await pbkdf2Hex(secret, secSalt);
          const cleanName = String(dispName || '').trim().slice(0, 40) || `Compte (${hint})`;
          let target = null;
          if (linkCurrent !== false) {
            const active = st.profiles.find(p => p.profile_id === st.active_profile_id);
            if (active && (active.auth_provider || 'local') === 'local') target = active;
          }
          if (target) {
            target.auth_provider = 'direct';
            target.auth_hint = hint;
            target._ident_hash = identDigest;
            target._sec_salt = secSalt;
            target._sec_hash = secHash;
            target._pin_salt = secSalt;
            target._pin_hash = secHash;
            target.has_pin = true;
            target.rgpd_consent_at = new Date().toISOString();
            if (dispName) target.name = cleanName;
          } else {
            const pid = 'prof_' + identDigest.slice(0, 10);
            st.profiles.push({
              profile_id: pid, name: cleanName, avatar: String(avatar || '◆').slice(0, 4) || '◆',
              kind: 'personal', has_pin: true, _pin_salt: secSalt, _pin_hash: secHash,
              _sec_salt: secSalt, _sec_hash: secHash, auth_provider: 'direct', auth_hint: hint,
              _ident_hash: identDigest, rgpd_consent_at: new Date().toISOString(), _fail_count: 0, _locked_until: 0
            });
            target = st.profiles[st.profiles.length - 1];
          }
          st.active_profile_id = target.profile_id;
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'connect_profile_social') {
          const [provRaw, rawIdent, dispName, consent, pinRaw, linkCurrent] = args;
          const prov = String(provRaw || 'google').trim().toLowerCase();
          if (prov === 'google') {
            return await window.pywebview.api.connect_profile_google(rawIdent, dispName, consent, pinRaw, linkCurrent);
          }
          if (!consent) throw new Error('Consentement RGPD requis.');
          const ident = String(rawIdent || '').trim().toLowerCase();
          if (ident.length < 2) throw new Error('Identifiant ou pseudo trop court.');
          const metaMap = {
            facebook: ['Facebook', 'f'],
            apple: ['Apple', ''],
            discord: ['Discord', '◈'],
            passkey: ['Passkey', '🔐'],
            collector_pass: ['Pass Collector', '⚡']
          };
          const [provLabel, provAvatar] = metaMap[prov] || ['Social', '◆'];
          const identDigest = await shaHex(prov + ':' + ident);
          const hint = maskId(ident);
          const cleanName = String(dispName || '').trim().slice(0, 40) || `${provLabel} (${hint})`;
          let pinHash = '', pinSalt = '';
          const cleanPin = String(pinRaw || '').trim();
          if (cleanPin) {
            if (cleanPin.length < 4) throw new Error('Le code PIN optionnel doit contenir au moins 4 caractères.');
            pinSalt = makeSaltHex();
            pinHash = await pbkdf2Hex(cleanPin, pinSalt);
          }
          let target = st.profiles.find(p => p._ident_hash === identDigest && p.auth_provider === prov);
          if (!target && linkCurrent !== false) {
            const active = st.profiles.find(p => p.profile_id === st.active_profile_id);
            if (active && (active.auth_provider || 'local') === 'local') target = active;
          }
          if (target) {
            target.auth_provider = prov;
            target.avatar = provAvatar;
            target.auth_hint = hint;
            target._ident_hash = identDigest;
            target.rgpd_consent_at = new Date().toISOString();
            if (dispName) target.name = cleanName;
            if (pinHash) { target._pin_hash = pinHash; target._pin_salt = pinSalt; target.has_pin = true; }
          } else {
            const pid = 'prof_' + identDigest.slice(0, 10);
            st.profiles.push({
              profile_id: pid, name: cleanName, avatar: provAvatar, kind: 'personal',
              has_pin: Boolean(pinHash), _pin_hash: pinHash, _pin_salt: pinSalt,
              auth_provider: prov, auth_hint: hint, _ident_hash: identDigest,
              rgpd_consent_at: new Date().toISOString(), _fail_count: 0, _locked_until: 0
            });
            target = st.profiles[st.profiles.length - 1];
          }
          clearFail(target);
          st.active_profile_id = target.profile_id;
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'export_collector_pass') {
          const snap = buildSnap(st);
          const activeProf = snap.active_profile || {};
          const compactItems = (snap.items || []).slice(0, 120).map(it => ({
            t: it.tcg || 'Pokemon', n: it.full_name || '', s: it.set_name || '', c: it.card_num || '',
            q: it.quantity || 1, p: it.effective_price || it.price || 0, b: it.binder_tag || 'Principal',
            r: it.record_kind || 'collection', k: it.product_kind || 'card', l: it.language || 'fr'
          }));
          const payload = {
            v: 12, m: 1, ts: new Date().toISOString().slice(0, 19),
            prof: activeProf.name || 'Mon Classeur', uid: activeProf.profile_id || 'default',
            binders: snap.binders || ['Principal'], items: compactItems
          };
          const jsonStr = JSON.stringify(payload);
          const b64 = btoa(unescape(encodeURIComponent(jsonStr))).replace(/[+]/g, '-').replace(/[/]/g, '_').replace(/=+$/, '');
          const fpHex = (await shaHex(jsonStr)).slice(0, 12).toUpperCase();
          return {
            ok: true,
            pass_code: 'TCGQ1M-' + b64,
            fingerprint: `TCGQ-${fpHex.slice(0, 4)}-${fpHex.slice(4, 8)}-${fpHex.slice(8, 12)}`,
            profile_name: payload.prof,
            items_count: compactItems.length,
            binders_count: payload.binders.length
          };
        }
        if (m === 'import_collector_pass') {
          const [rawCode, consent, linkCurrent] = args;
          const str = String(rawCode || '').trim();
          if (!str.startsWith('TCGQ1M-') && !str.startsWith('TCGQ1-')) {
            throw new Error('Clé Pass Collector invalide.');
          }
          let payload = null;
          if (str.startsWith('TCGQ1M-')) {
            let b64 = str.slice(7).replace(/-/g, '+').replace(/_/g, '/');
            while (b64.length % 4) b64 += '=';
            payload = JSON.parse(decodeURIComponent(escape(atob(b64))));
          } else {
            throw new Error('Sur mobile hors-ligne, utilisez une clé mobile TCGQ1M- ou l’import JSON complet.');
          }
          const profName = String(payload.prof || 'Collector Sync').slice(0, 40);
          await window.pywebview.api.connect_profile_social('collector_pass', 'pass:' + (payload.uid || profName), profName, consent !== false, '', linkCurrent !== false);
          const stAfter = loadState();
          const pid = stAfter.active_profile_id || 'default';
          if (!stAfter.custom_binders) stAfter.custom_binders = {};
          if (!Array.isArray(stAfter.custom_binders[pid])) stAfter.custom_binders[pid] = [];
          (payload.binders || []).forEach(bn => {
            if (bn && bn !== 'Principal' && !stAfter.custom_binders[pid].includes(bn)) stAfter.custom_binders[pid].push(bn);
          });
          (payload.items || []).forEach(r => {
            if (!r || !r.n) return;
            stAfter.items.push({
              entry_id: stAfter.next_id++, profile_id: pid, tcg: r.t || 'Pokemon',
              full_name: r.n, set_name: r.s || '', card_num: r.c || '',
              quantity: Math.max(1, Number(r.q) || 1), price: Number(r.p) || 0,
              effective_price: Number(r.p) || 0, binder_tag: r.b || 'Principal',
              record_kind: r.r === 'watch' ? 'watch' : 'collection',
              product_kind: r.k === 'sealed' ? 'sealed' : 'card', language: r.l || 'fr',
              condition: r.k === 'sealed' ? 'Scellé' : 'Near Mint'
            });
          });
          saveState(stAfter);
          return buildSnap(stAfter);
        }
        if (m === 'unlink_profile_account') {
          const pid = args[0] || st.active_profile_id;
          const p = st.profiles.find(x => x.profile_id === pid);
          if (p) {
            p.auth_provider = 'local'; p.auth_hint = ''; p.rgpd_consent_at = '';
            delete p._ident_hash; delete p._sec_hash; delete p._sec_salt;
            saveState(st);
          }
          return buildSnap(st);
        }
        if (m === 'delete_account_and_data') {
          const [pidArg, pinArg] = args;
          const pid = pidArg || st.active_profile_id;
          const p = st.profiles.find(x => x.profile_id === pid);
          if (!p || (p.auth_provider || 'local') === 'local') {
            throw new Error('Aucun compte lié à supprimer sur ce profil.');
          }
          if (p._pin_hash) {
            checkLockout(p);
            const entered = String(pinArg || '').trim();
            const cand = await pbkdf2Hex(entered, p._pin_salt || '');
            if (!entered || !constEq(cand, p._pin_hash)) {
              recordFail(st, p, 'Code PIN requis ou incorrect pour supprimer le compte.');
            }
          }
          if (pid === 'default') {
            p.name = 'Collection Principale';
            p.auth_provider = 'local'; p.auth_hint = ''; p.rgpd_consent_at = '';
            p.has_pin = false;
            delete p._ident_hash; delete p._sec_hash; delete p._sec_salt;
            delete p._pin_hash; delete p._pin_salt;
            clearFail(p);
          } else {
            st.profiles = st.profiles.filter(x => x.profile_id !== pid);
            st.items = st.items.filter(c => (c.profile_id || 'default') !== pid);
            if (st.watch) delete st.watch[pid];
            if (st.active_profile_id === pid) st.active_profile_id = 'default';
          }
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'verify_profile_pin') {
          const [pidArg, pinArg] = args;
          const p = st.profiles.find(x => x.profile_id === (pidArg || st.active_profile_id));
          if (!p) return { ok: false, error: 'Profil introuvable.' };
          if (!p._pin_hash) return { ok: true };
          checkLockout(p);
          const cand = await pbkdf2Hex(String(pinArg || '').trim(), p._pin_salt || '');
          if (!constEq(cand, p._pin_hash)) {
            recordFail(st, p, 'Code PIN incorrect.');
          }
          clearFail(p); saveState(st);
          return { ok: true };
        }
        if (m === 'export_rgpd_data') {
          const snap = buildSnap(st);
          return JSON.stringify({ exported_at: new Date().toISOString(), profile: snap.active_profile, items: snap.items }, null, 2);
        }
        if (m === 'reset_all_local_data') {
          if (String(args[0] || '').toUpperCase() !== 'EFFACER') throw new Error('Saisissez EFFACER');
          localStorage.removeItem(CAP_STORE_KEY);
          return buildSnap(loadState());
        }
        if (m === 'create_profile') {
          const [name, av, kind, pin] = args;
          const pid = 'prof_' + Date.now().toString(36);
          const cleanPin = String(pin || '').trim();
          let pinSalt = '', pinHash = '';
          if (cleanPin) {
            if (cleanPin.length < 4) throw new Error('Code PIN trop court (4 car. min).');
            pinSalt = makeSaltHex(); pinHash = await pbkdf2Hex(cleanPin, pinSalt);
          }
          st.profiles.push({ profile_id: pid, name: name || 'Profil', avatar: av || '◆', kind: kind || 'personal', has_pin: Boolean(pinHash), _pin_salt: pinSalt, _pin_hash: pinHash, auth_provider:'local', auth_hint:'', rgpd_consent_at:'', _fail_count: 0, _locked_until: 0 });
          st.active_profile_id = pid;
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'switch_profile') {
          const [pid, pinArg] = args;
          const p = st.profiles.find(x => x.profile_id === (pid || 'default'));
          if (!p) throw new Error('Profil introuvable.');
          if (p._pin_hash) {
            checkLockout(p);
            const entered = String(pinArg || '').trim();
            const cand = await pbkdf2Hex(entered, p._pin_salt || '');
            if (!entered || !constEq(cand, p._pin_hash)) recordFail(st, p, 'Code PIN incorrect.');
            clearFail(p);
          }
          st.active_profile_id = p.profile_id;
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'delete_profile') {
          const [pid, pinArg] = args;
          const p = st.profiles.find(x => x.profile_id === pid);
          if (p && pid !== 'default') {
            if (p._pin_hash) {
              checkLockout(p);
              const entered = String(pinArg || '').trim();
              const cand = await pbkdf2Hex(entered, p._pin_salt || '');
              if (!entered || !constEq(cand, p._pin_hash)) recordFail(st, p, 'Code PIN incorrect.');
            }
            st.profiles = st.profiles.filter(x => x.profile_id !== pid);
            st.items = st.items.filter(c => c.profile_id !== pid);
            if (st.watch) delete st.watch[pid];
            if (st.active_profile_id === pid) st.active_profile_id = 'default';
            saveState(st);
          }
          return buildSnap(st);
        }
        if (m === 'update_profile') {
          const [pid, name, av, pin, currentPin] = args;
          const p = st.profiles.find(x => x.profile_id === (pid || st.active_profile_id));
          if (p) {
            if (p._pin_hash && pin !== null && pin !== undefined && currentPin !== undefined) {
              checkLockout(p);
              const cand = await pbkdf2Hex(String(currentPin || '').trim(), p._pin_salt || '');
              if (!constEq(cand, p._pin_hash)) recordFail(st, p, 'Code PIN actuel incorrect.');
              clearFail(p);
            }
            if (name) p.name = String(name).trim().slice(0, 40);
            if (av) p.avatar = String(av).trim().slice(0, 4);
            if (pin !== null && pin !== undefined) {
              const np = String(pin).trim();
              if (np) {
                if (np.length < 4) throw new Error('Nouveau PIN trop court (4 car. min).');
                p._pin_salt = makeSaltHex(); p._pin_hash = await pbkdf2Hex(np, p._pin_salt); p.has_pin = true;
              } else {
                delete p._pin_salt; delete p._pin_hash; p.has_pin = false;
              }
            }
            saveState(st);
          }
          return buildSnap(st);
        }
        if (m === 'move_card_profile') {
          const [eid, targetPid] = args;
          const c = st.items.find(x => x.entry_id === Number(eid));
          if (c && st.profiles.some(p => p.profile_id === targetPid)) { c.profile_id = targetPid; saveState(st); }
          return buildSnap(st);
        }
        if (m === 'mark_sold' || m === 'unmark_sold') {
          const c = st.items.find(x => x.entry_id === Number(args[0]));
          if (c) {
            if (m === 'mark_sold') {
              c.status = 'sold'; c.record_kind = 'sold'; c.sold_price = Number(args[1] || 0);
              c.sold_at = args[2] || new Date().toISOString().slice(0, 10);
            } else {
              c.status = 'owned'; c.record_kind = 'collection'; delete c.sold_price; delete c.sold_at;
            }
            saveState(st);
          }
          return buildSnap(st);
        }
        if (m === 'save_collection_card' || m === 'quick_action_card') {
          let c = stripImages(Object.assign({}, args[0] || {}));
          if (args[1] === 'watch') { c.record_kind = 'watch'; c.status = 'watch'; }
          else if (args[1] === 'collection') { c.record_kind = 'collection'; c.status = 'owned'; }
          c = enforceMobileItemZone(c, args[1]);
          c.profile_id = c.profile_id || st.active_profile_id || 'default';
          if (!c.entry_id) { c.entry_id = st.next_id++; st.items.unshift(c); }
          else {
            const idx = st.items.findIndex(x => x.entry_id === c.entry_id);
            if (idx >= 0) st.items[idx] = c; else st.items.unshift(c);
          }
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'batch_add_cards') {
          const list = Array.isArray(args[0]) ? args[0] : [];
          const rawTag = normBinder(args[1]);
          const tag = isMobileVaultTag(rawTag) ? 'Principal' : rawTag;
          const rk = args[2] === 'watch' ? 'watch' : 'collection';
          list.slice(0, 100).forEach(rawC => {
            let c = stripImages(Object.assign({}, rawC || {}));
            delete c.entry_id;
            c.binder_tag = normBinder(c.binder_tag || tag);
            c.record_kind = rk;
            c.status = rk === 'watch' ? 'watch' : 'owned';
            c = enforceMobileItemZone(c, rk);
            c.quantity = Math.max(1, Number(c.quantity || 1));
            c.profile_id = st.active_profile_id || 'default';
            c.entry_id = st.next_id++;
            st.items.unshift(c);
          });
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'delete_collection_card') {
          st.items = st.items.filter(c => c.entry_id !== args[0]);
          saveState(st);
          return buildSnap(st);
        }
        if (m === 'get_item') return st.items.find(c => c.entry_id === Number(args[0])) || null;
        if (m === 'get_history' || m === 'list_duplicates' || m === 'resolve_images') return [];
        if (m === 'save_scan_thumb' || m === 'get_scan_thumb') {
          const THUMB_KEY = 'tcg_quant_scan_thumbs_v1';
          const THUMB_MAX = 120;
          const eidN = Number(args[0]);
          const idb = await __thumbOpenDb();
          if (idb) {
            await __thumbMigrateLegacy(idb, THUMB_KEY);
            if (m === 'save_scan_thumb') {
              let b64 = String(args[1] || '');
              const comma = b64.indexOf(',');
              if (comma >= 0) b64 = b64.slice(comma + 1);
              b64 = b64.replace(/[^A-Za-z0-9+/=]/g, '');
              if (eidN && b64 && b64.length <= 120000) {
                await __thumbPut(idb, String(eidN), b64);
                __thumbPrune(idb, THUMB_MAX).catch(() => {});
              }
              return true;
            }
            const rec = await __thumbGet(idb, String(eidN));
            if (rec) return rec;
            try {
              const leg = JSON.parse(localStorage.getItem(THUMB_KEY) || '{}') || {};
              return leg[String(eidN)] || null;
            } catch (e) { return null; }
          }
          // Repli complet : IndexedDB indisponible -> ancien comportement localStorage
          let thumbs = {};
          try { thumbs = JSON.parse(localStorage.getItem(THUMB_KEY) || '{}') || {}; } catch (e) { thumbs = {}; }
          if (m === 'save_scan_thumb') {
            let b64 = String(args[1] || '');
            const comma = b64.indexOf(',');
            if (comma >= 0) b64 = b64.slice(comma + 1);
            b64 = b64.replace(/[^A-Za-z0-9+/=]/g, '');
            if (eidN && b64 && b64.length <= 120000) {
              delete thumbs[String(eidN)];
              thumbs[String(eidN)] = b64;
              const keys = Object.keys(thumbs);
              while (keys.length > THUMB_MAX) { delete thumbs[keys.shift()]; }
              try { localStorage.setItem(THUMB_KEY, JSON.stringify(thumbs)); } catch (e3) {}
            }
            return true;
          }
          return thumbs[String(eidN)] || null;
        }
        if (m === 'export_json_payload') {
          return JSON.stringify({version: 12, exported_at: new Date().toISOString(), items: st.items});
        }
        if (m === 'import_json_payload') {
          try {
            const payload = JSON.parse(String(args[0] || '{}'));
            const list = Array.isArray(payload.items) ? payload.items : [];
            const clean = list.slice(0, 5000).map(raw => {
              const c = stripImages(Object.assign({}, raw || {}));
              c.profile_id = c.profile_id || st.active_profile_id || 'default';
              c.record_kind = c.record_kind || (c.status === 'watch' ? 'watch' : 'collection');
              c.status = c.status || (c.record_kind === 'watch' ? 'watch' : 'owned');
              return c;
            });
            st.items = clean;
            st.next_id = clean.reduce((mx, c) => Math.max(mx, Number(c.entry_id || 0)), 0) + 1;
            saveState(st);
          } catch (e) {}
          return buildSnap(st);
        }
        if (m === 'auto_identify_card') {
          const tMob0 = performance.now();
          const hint = String(args[1] || '').trim();
          const eid = args[2];
          const ocrMeta = (args[3] && typeof args[3] === 'object') ? args[3] : {};
          const isManualQuery = Boolean(ocrMeta.manualQuery);
          const expectedCard = (eid != null && eid !== '') ? (st.items.find(x => x.entry_id === Number(eid)) || null) : null;
          if (!__snapCache) {
            try { const r = await fetch('./catalog_snapshot_store.json'); __snapCache = await r.json(); __mergeMeasuredInto(__snapCache); } catch(e) { __snapCache = { cards: [] }; }
          }
          const normMob = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
          const cleanStem = hint.replace(/\\.[a-z0-9]{2,5}$/i, '').replace(/[_\\-.]+/g, ' ').trim();
          const qNorm = normMob(cleanStem);

          // Mots génériques / mécaniques / stop-words qui ne doivent JAMAIS suffire comme nom de personnage
          const STOP_WORDS = new Set([
            'img', 'dsc', 'pxl', 'photo', 'image', 'screenshot', 'capture', 'scan', 'recto', 'verso', 'front', 'back',
            'card', 'carte', 'tcg', 'ccg', 'edition', 'ans', 'year', 'years', 'anniversary', 'promo', 'promos',
            'rare', 'ultra', 'secret', 'speciale', 'special', 'illustration', 'full', 'art', 'alt', 'alternate',
            'holo', 'foil', 'reverse', 'standard', 'borderless', 'extended', 'etched', 'gold', 'rainbow', 'manga',
            'sir', 'sar', 'chr', 'csr', 'ar', 'ir', 'ur', 'sr', 'ssr', 'qcr', 'lckc',
            'pv', 'ps', 'kp', 'hp', 'atk', 'def', 'faiblesse', 'retraite', 'dresseur', 'talent', 'objet', 'supporter', 'stade',
            'weakness', 'retreat', 'trainer', 'ability', 'item', 'stadium', 'basic', 'base', 'basico', 'basis', 'stage', 'niveau',
            'debilidad', 'retirada', 'entrenador', 'habilidad', 'evoluciona', 'schwache', 'schwaeche', 'ruckzug', 'rueckzug', 'fahigkeit', 'entwickelt',
            'de', 'du', 'des', 'la', 'le', 'les', 'un', 'une', 'et', 'ou', 'en', 'au', 'aux', 'sur', 'par', 'pour', 'avec', 'dans', 'son', 'sa', 'ses',
            'the', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'with', 'from', 'by', 'at', 'is',
            'pokemon', 'magic', 'one', 'piece', 'lorcana', 'digimon', 'altered', 'riftbound', 'nintendo', 'konami', 'bandai', 'wizards', 'disney'
          ]);
          const MECH_MODS = new Set(['ex', 'gx', 'v', 'vmax', 'vstar', 'lv', 'mega', 'tag', 'tera']);

          // Distance d'édition bornée (tolère 1 faute OCR uniquement sur les mots longs >= 5 lettres, ex: pikachv -> pikachu)
          const editDistLe1 = (a, b) => {
            if (a === b) return true;
            if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
            let i = 0, j = 0, diffs = 0;
            while (i < a.length && j < b.length) {
              if (a[i] === b[j]) { i++; j++; continue; }
              if (++diffs > 1) return false;
              if (a.length > b.length) i++;
              else if (b.length > a.length) j++;
              else { i++; j++; }
            }
            if (i < a.length || j < b.length) diffs++;
            return diffs <= 1;
          };

          // Extrait les mots identitaires (hors parenthèses descriptives et hors numéro final) + modificateurs mécaniques (ex/vmax/gx)
          const parseNameSpec = (rawName) => {
            const stripped = String(rawName || '')
              .replace(/\\([^)]*\\)/g, ' ')
              .replace(/\\s+[-–—]\\s*(?:[A-Za-z]{0,4}\\d{1,4}(?:\\/\\d{1,4})?).*$/, ' ')
              .trim();
            const n = normMob(stripped);
            const cjk = (String(rawName || '').match(/[\\u3040-\\u30ff\\u4e00-\\u9fff\\uac00-\\ud7af]{2,}/g) || []);
            const rawToks = n.split(/[^a-z0-9]+/).filter(Boolean);
            const idWords = [];
            const mods = [];
            for (const t of rawToks) {
              if (MECH_MODS.has(t)) { if (!mods.includes(t)) mods.push(t); continue; }
              if (/^\\d+$/.test(t)) continue;
              if (t.length < 3 || STOP_WORDS.has(t)) continue;
              if (!idWords.includes(t)) idWords.push(t);
            }
            cjk.forEach(k => { if (!idWords.includes(k)) idWords.push(k); });
            return { cleanBase: n, idWords, mods };
          };

          // Extraction des codes & numéros collector (depuis ocrMeta structuré + texte brut)
          const rawForCodes = [
            hint,
            ...(Array.isArray(ocrMeta.codes) ? ocrMeta.codes : []),
            ...(Array.isArray(ocrMeta.fractions) ? ocrMeta.fractions : []),
            ocrMeta.primaryNumber || ''
          ].join(' ');
          const fracMatches = [...rawForCodes.matchAll(/\\b((?:TG|GG|SV|RC|SH)?\\d{1,3})\\s*\\/\\s*((?:TG|GG|SV|RC)?\\d{1,3}[A-Za-z]?)\\b/gi)];
          const fracList = [];
          fracMatches.forEach(m => {
            const f = `${m[1].toUpperCase()}/${m[2].toUpperCase()}`;
            if (!fracList.includes(f)) fracList.push(f);
          });
          const explicitCodes = [];
          const pushCode = v => { const u = String(v || '').toUpperCase().replace(/\\s+/g, '').replace('–', '-'); if (u && !explicitCodes.includes(u)) explicitCodes.push(u); };
          (Array.isArray(ocrMeta.codes) ? ocrMeta.codes : []).forEach(pushCode);
          for (const m of rawForCodes.matchAll(/\\b((?:OP|EB|ST|PRB)\\d{2}[-– ]?\\d{3}|[A-Z0-9]{3,5}[-–][A-Z]{0,2}\\d{3}|(?:BT|EX)\\d{1,2}[-–]\\d{2,3}|(?:FB|FS|SD)\\d{2}[-–]\\d{3}|(?:SOR|SHD|TWI|JTL|LOF)[-· ]?\\d{3}|(?:WTR|ARC|CRU|MON|ELE|EVR|UPR|DYN|OUT|DTD|EVO|HVY|MST|ROS|HNT)\\d{3}|(?:SVP|SWSH|SM|XY|BW|HGSS|DP|MEP)\\s*(?:EN|FR|DE|ES|IT)?\\s*\\d{1,3}|\\d{1,3}\\/(?:SV|S|SM|XY|BW|DP)-P)\\b/gi)) {
            pushCode(m[1]);
          }
          const ygoPasscodes = Array.isArray(ocrMeta.ygoPasscodes)
            ? ocrMeta.ygoPasscodes.map(x => String(x || '').replace(/[^0-9]/g, '')).filter(x => x.length === 8)
            : [];
          // En saisie manuelle type "Pikachu 028" ou "Pikachu XY124", accepte aussi un numéro isolé
          let standaloneNum = '';
          if (!fracList.length && !explicitCodes.length) {
            const mSoloNum = cleanStem.match(/\\b(\\d{1,3})\\b/);
            if (mSoloNum && !/^(19|20)\\d{2}$/.test(mSoloNum[1]) && !/^\\d+\\s*(ans|th|pv|hp|kp|ps)$/i.test(cleanStem)) {
              standaloneNum = String(parseInt(mSoloNum[1], 10));
            }
          }

          // Détection d'univers sur les 12 TCG (priorité au verrou utilisateur s'il est actif)
          let detectedUniverse = ocrMeta.lockedUniverse || ocrMeta.detectedUniverse || null;
          if (!detectedUniverse) {
            if (explicitCodes.some(c => /^(OP|EB|ST|PRB)\\d{2}-?\\d{3}$/.test(c))) detectedUniverse = 'One Piece';
            else if (explicitCodes.some(c => /^(FB|FS|SD)\\d{2}-\\d{3}$/.test(c))) detectedUniverse = 'Dragon Ball';
            else if (explicitCodes.some(c => /^(BT|EX)\\d{1,2}-\\d{2,3}$/.test(c))) detectedUniverse = 'Digimon';
            else if (explicitCodes.some(c => /^(SOR|SHD|TWI|JTL|LOF)-?\\d{3}$/.test(c))) detectedUniverse = 'Star Wars';
            else if (explicitCodes.some(c => /^(WTR|ARC|CRU|MON|ELE|EVR|UPR|DYN|OUT|DTD|EVO|HVY|MST|ROS|HNT)\\d{3}$/.test(c))) detectedUniverse = 'Flesh and Blood';
            else if (explicitCodes.some(c => /^(SVP|SWSH|SM|XY|BW|HGSS|DP|MEP)/.test(c) || /\/(SV|S|SM|XY|BW|DP)-P$/i.test(c))) detectedUniverse = 'Pokemon';
            else if (ygoPasscodes.length || explicitCodes.some(c => /^[A-Z0-9]{3,5}-[A-Z]{2}\\d{3}$/.test(c))) detectedUniverse = 'Yu-Gi-Oh!';
            else if (/\\b(lorcana|illumineer|ravensburger)\\b/i.test(qNorm)) detectedUniverse = 'Lorcana';
            else if (/\\b(scryfall|planeswalker|wizards)\\b/i.test(qNorm)) detectedUniverse = 'MTG';
            else if (/\\b(riftbound)\\b/i.test(qNorm)) detectedUniverse = 'Riftbound';
            else if (/\\b(altered)\\b/i.test(qNorm)) detectedUniverse = 'Altered';
            else if (/\\b(mlp|kayou|pony)\\b/i.test(qNorm)) detectedUniverse = 'MLP';
          }

          let detLang = null;
          if (/[\\u3040-\\u30ff\\u4e00-\\u9fff]/.test(hint)) detLang = 'jp';
          else if (/[\\uac00-\\ud7af]/.test(hint)) detLang = 'kr';
          else if (/\\b(pv|faiblesse|retraite|dresseur|talent|ecarlate|etincelles)\\b/i.test(qNorm)) detLang = 'fr';
          else if (/\\b(ps|debilidad|retirada|entrenador|habilidad|evoluciona)\\b/i.test(qNorm)) detLang = 'es';
          else if (/\\b(kp|schwache|schwaeche|ruckzug|rueckzug|fahigkeit|entwickelt)\\b/i.test(qNorm)) detLang = 'de';
          else if (/\\b(hp|weakness|retreat|trainer|ability)\\b/i.test(qNorm)) detLang = 'en';
          const detFinish = /\\b(sir|sar|alt|full\\s*art|ar)\\b/i.test(qNorm) ? 'full_art' : (/\\breverse\\b/i.test(qNorm) ? 'reverse' : (/\\b(holo|vmax|ex)\\b/i.test(qNorm) ? 'holo' : 'standard'));

          // Construction de la spécification du titre recherché (priorité absolue aux lignes de titre isolées par parseStructuredCardOcr)
          const titleSourceList = (Array.isArray(ocrMeta.titleCandidates) && ocrMeta.titleCandidates.length && !isManualQuery)
            ? ocrMeta.titleCandidates
            : (cleanStem ? [cleanStem] : []);
          const primaryTitleStr = titleSourceList[0] || cleanStem || '';
          const querySpec = parseNameSpec(primaryTitleStr);
          // Ajoute éventuellement les mots identitaires d'une 2e ligne de titre si la 1re était courte (ex: surtitre + nom)
          if (!querySpec.idWords.length && titleSourceList[1]) {
            const altSpec = parseNameSpec(titleSourceList[1]);
            altSpec.idWords.forEach(w => { if (!querySpec.idWords.includes(w)) querySpec.idWords.push(w); });
            altSpec.mods.forEach(m2 => { if (!querySpec.mods.includes(m2)) querySpec.mods.push(m2); });
          }

          // Table d'alias Pokémon FR <-> EN pour éviter tout rejet silencieux lors des fallbacks TCGdex EN (ex: Givrali <-> Glaceon)
          const PK_FR_EN = Object.assign({
            givrali: 'glaceon', noctali: 'umbreon', mentali: 'espeon', nymphali: 'sylveon',
            phyllali: 'leafeon', aquali: 'vaporeon', voltali: 'jolteon', pyroli: 'flareon', evoli: 'eevee',
            dracaufeu: 'charizard', tortank: 'blastoise', florizarre: 'venusaur',
            salameche: 'charmander', reptincel: 'charmeleon', carapuce: 'squirtle', carabaffe: 'wartortle',
            bulbizarre: 'bulbasaur', herbizarre: 'ivysaur', ectoplasma: 'gengar', fantominus: 'gastly', spectrum: 'haunter',
            dracolosse: 'dragonite', draco: 'dragonair', minidraco: 'dratini', leviator: 'gyarados', magicarpe: 'magikarp', ronflex: 'snorlax',
            amphinobi: 'greninja', lokhlass: 'lapras', carchacrok: 'garchomp', mimiqui: 'mimikyu',
            sulfura: 'moltres', electhor: 'zapdos', artikodin: 'articuno', feunard: 'ninetales', goupix: 'vulpix', arcanin: 'arcanine', caninos: 'growlithe',
            mackogneur: 'machamp', tyranocif: 'tyranitar', metalosse: 'metagross', drattak: 'salamence',
            bruyverne: 'noivern', poussacha: 'sprigatito', chochodile: 'fuecoco', coiffeton: 'quaxly',
            miaouss: 'meowth', rondoudou: 'jigglypuff', psykokwak: 'psyduck', ramoloss: 'slowpoke', flagadoss: 'slowbro',
            roigada: 'slowking', cizayox: 'scizor', insecateur: 'scyther', scarhino: 'heracross',
            demolosse: 'houndoom', corboss: 'honchkrow', dimoret: 'weavile', farfuret: 'sneasel',
            gallame: 'gallade', pyrax: 'volcarona', tranchodon: 'haxorus', trioxhydre: 'hydreigon',
            lugulabre: 'chandelure', exagide: 'aegislash', lanssorien: 'dragapult',
            corvaillus: 'corviknight', flambusard: 'talonflame', miascarade: 'meowscarada', flamigator: 'skeledirge',
            palmaval: 'quaquaval', malvalame: 'ceruledge', carmadura: 'armarouge', gromago: 'gholdengo',
            dresseur: 'trainer', mewtwo: 'mewtwo', mew: 'mew', rayquaza: 'rayquaza', lugia: 'lugia',
            giratina: 'giratina', dialga: 'dialga', palkia: 'palkia', arceus: 'arceus',
            hooh: 'ho-oh', celebi: 'celebi', suicune: 'suicune', entei: 'entei', raikou: 'raikou',
            latias: 'latias', latios: 'latios', kyogre: 'kyogre', groudon: 'groudon', jirachi: 'jirachi', deoxys: 'deoxys',
            darkrai: 'darkrai', shaymin: 'shaymin', victini: 'victini', reshiram: 'reshiram', zekrom: 'zekrom', kyurem: 'kyurem',
            xerneas: 'xerneas', yveltal: 'yveltal', zygarde: 'zygarde', solgaleo: 'solgaleo', lunala: 'lunala', necrozma: 'necrozma',
            zacian: 'zacian', zamazenta: 'zamazenta', ethernatos: 'eternatus', sylveroy: 'calyrex', koraidon: 'koraidon', miraidon: 'miraidon',
            terapagos: 'terapagos', ogerpon: 'ogerpon', pêchaminus: 'pecharunt', pechaminus: 'pecharunt',
            lucario: 'lucario', riolu: 'riolu', absol: 'absol', milobellus: 'milotic', altaria: 'altaria',
            libegon: 'flygon', braségali: 'blaziken', brasegali: 'blaziken', jungko: 'sceptile', laggron: 'swampert',
            simiabraz: 'infernape', pingoleon: 'empoleon', torterra: 'torterra', etouraptor: 'staraptor', luxray: 'luxray',
            musteflott: 'floatzel', togekiss: 'togekiss', mammochon: 'mamoswine', elekable: 'electivire', maganon: 'magmortar',
            clamiral: 'samurott', majaspic: 'serperior', roitiflam: 'emboar', minotaupe: 'excadrill', crocorible: 'krookodile',
            goupelin: 'delphox', blindepique: 'chesnaught', florges: 'florges', muplodocus: 'goodra',
            archéduc: 'decidueye', archeduc: 'decidueye', felinferno: 'incineroar', oratoria: 'primarina', lougaroc: 'lycanroc',
            pyrobut: 'cinderace', gorythmic: 'rillaboom', lezargus: 'inteleon', salarsen: 'toxtricity', angoliath: 'grimmsnarl',
            forgella: 'tinkatuff', forgalina: 'tinkaton', superdofin: 'palafin', courrousinge: 'annihilape', scalproie: 'kingambit',
            glaivodo: 'baxcalibur', rugitlune: 'roaring moon', gardedefer: 'iron valiant', serpenplume: 'slither wing',
            irefoudre: 'raging bolt', feupeutre: 'gouging fire', serpenteau: 'walking wake'
          }, (window.__TCG_PK_ALIASES__ && typeof window.__TCG_PK_ALIASES__ === 'object') ? window.__TCG_PK_ALIASES__ : {});
          const PK_EN_FR = {};
          Object.keys(PK_FR_EN).forEach(k => { PK_EN_FR[PK_FR_EN[k]] = k; });
          const wordMatchesWithAlias = (a, b) => {
            if (editDistLe1(a, b)) return true;
            if (PK_FR_EN[a] && editDistLe1(PK_FR_EN[a], b)) return true;
            if (PK_FR_EN[b] && editDistLe1(a, PK_FR_EN[b])) return true;
            if (PK_EN_FR[a] && editDistLe1(PK_EN_FR[a], b)) return true;
            if (PK_EN_FR[b] && editDistLe1(a, PK_EN_FR[b])) return true;
            return false;
          };
          const toEnPokemonQuery = (words) => words.map(w => PK_FR_EN[w] || w).join(' ');

          const rawHints = Array.isArray(ocrMeta.editionHints) ? ocrMeta.editionHints : [];
          // Retire 'promo' d'editionHints : une carte promo dont le nom de série ne contient pas littéralement 'promo' ne doit pas être pénalisée !
          const editionHints = rawHints.filter(h => String(h || '').toLowerCase().trim() !== 'promo');
          for (const mEd of qNorm.matchAll(/\\b(30\\s*ans|30th|25\\s*ans|25th|20\\s*ans|20th|celebrations|generations|1st\\s*edition)\\b/gi)) {
            const eh = mEd[1].toLowerCase().replace(/\\s+/g, ' ');
            if (!editionHints.includes(eh)) editionHints.push(eh);
          }
          const isPromoHint = Boolean(ocrMeta.isPromoHint)
            || /\\bpromo\\b/i.test(qNorm)
            || explicitCodes.some(c => /^(SVP|SWSH|SM|XY|BW|HGSS|DP|MEP)/.test(c) || /\/(SV|S|SM|XY|BW|DP)-P$/i.test(c));

          // Évaluateur strict d'un candidat (nom de base + alias FR/EN + modificateur ex/vmax + numéro collector + univers)
          const normNumPart = s => String(s || '').trim().toUpperCase().replace(/^0+(\\d)/, '$1');
          const evaluateCandidate = (c) => {
            if (!c || !c.full_name) return null;
            if (detectedUniverse && c.tcg && c.tcg !== detectedUniverse) return null;
            const cSpec = parseNameSpec(c.full_name);
            const cNumRaw = String(c.card_num || '').trim().toUpperCase();
            const cRemote = String(c.remote_id || '').trim().toUpperCase();
            const cSetNorm = normMob(`${c.set_name || ''} ${c.full_name || ''}`);

            // 1) Vérification du code / numéro collector
            let exactCodeMatch = false;
            let exactFracMatch = false;
            let exactHeadMatch = false;
            let numberConflict = false;

            if (explicitCodes.length) {
              const cCompact = (cNumRaw + ' ' + cRemote).replace(/[^A-Z0-9]/g, '');
              for (const ec of explicitCodes) {
                const ecCompact = ec.replace(/[^A-Z0-9]/g, '');
                if (ecCompact.length >= 4 && cCompact.includes(ecCompact)) {
                  exactCodeMatch = true;
                  break;
                }
              }
              if (!exactCodeMatch && cNumRaw && /[A-Z]/.test(cNumRaw)) numberConflict = true;
            }
            if (fracList.length) {
              const [cHeadRaw, cDenRaw] = cNumRaw.split('/').map(s => normNumPart(s));
              for (const fr of fracList) {
                const [qHead, qDen] = fr.split('/').map(s => normNumPart(s));
                if (cHeadRaw && qHead && cHeadRaw === qHead) {
                  if (!cDenRaw || !qDen || cDenRaw === qDen) exactFracMatch = true;
                  else numberConflict = true;
                } else if (cHeadRaw && qHead && cHeadRaw !== qHead) {
                  numberConflict = true;
                }
              }
            } else if (standaloneNum && cNumRaw) {
              const cHeadOnly = normNumPart(cNumRaw.split('/')[0]);
              if (cHeadOnly === normNumPart(standaloneNum)) exactHeadMatch = true;
            }

            // 2) Vérification stricte du VRAI nom de la carte (hors parenthèses !)
            let matchedQueryWords = 0;
            let matchedCandWords = 0;
            if (querySpec.idWords.length && cSpec.idWords.length) {
              for (const qw of querySpec.idWords) {
                if (cSpec.idWords.some(cw => wordMatchesWithAlias(cw, qw))) matchedQueryWords++;
              }
              for (const cw of cSpec.idWords) {
                if (querySpec.idWords.some(qw => wordMatchesWithAlias(cw, qw))) matchedCandWords++;
              }
            }

            // Règle cardinale anti-Gardevoir :
            // Si l'OCR ou l'utilisateur fournit des mots identitaires (ex: ["pikachu"]),
            // le candidat DOIT matcher ces mots identitaires dans son vrai nom (sauf si un code collector alphanumérique complet type OP05-119 matche exactement).
            const minRequiredQueryWords = querySpec.idWords.length <= 2
              ? querySpec.idWords.length
              : Math.ceil(querySpec.idWords.length * 0.6);
            const nameValid = querySpec.idWords.length > 0
              ? (matchedQueryWords >= minRequiredQueryWords && matchedCandWords >= 1)
              : false;

            if (!nameValid && !exactCodeMatch) return null;

            let score = 0;
            score += matchedQueryWords * 25;
            if (cSpec.idWords.length > 0 && matchedCandWords === cSpec.idWords.length) score += 18;
            else if (cSpec.idWords.length > matchedCandWords) score -= (cSpec.idWords.length - matchedCandWords) * 6;

            // Cohérence des modificateurs mécaniques (EX, GX, V, VMAX, VSTAR)
            let mechConflict = false;
            if (querySpec.mods.length || cSpec.mods.length) {
              const sameMods = querySpec.mods.every(m2 => cSpec.mods.includes(m2)) && cSpec.mods.every(m2 => querySpec.mods.includes(m2));
              if (sameMods && querySpec.mods.length > 0) score += 16;
              else if (querySpec.mods.length > 0 && !querySpec.mods.some(m2 => cSpec.mods.includes(m2))) {
                score -= 18;
                mechConflict = true;
              } else if (!querySpec.mods.length && cSpec.mods.length > 0 && !isManualQuery) {
                score -= 10;
                mechConflict = true;
              }
            }

            if (exactCodeMatch) score += 65;
            if (exactFracMatch) score += 55;
            else if (exactHeadMatch) score += 28;
            if (numberConflict && !exactCodeMatch && !exactFracMatch) score -= 35;

            // Vérification des indices d'édition / anniversaire (ex: "30 ans", "25th", "celebrations")
            let editionHintMatched = false;
            let editionHintMissing = false;
            if (editionHints.length) {
              const numDigits = editionHints.map(h => (h.match(/\\d+/) || [''])[0]).filter(Boolean);
              if (editionHints.some(eh => cSetNorm.includes(eh)) || numDigits.some(dg => new RegExp(`\\\\b${dg}\\\\b`).test(cSetNorm))) {
                editionHintMatched = true;
                score += 24;
              } else {
                editionHintMissing = true;
                score -= 20;
              }
            }

            const hasStrongNumberProof = exactCodeMatch || exactFracMatch || (isManualQuery && exactHeadMatch);
            return {
              score,
              nameValid,
              exactCodeMatch,
              exactFracMatch,
              exactHeadMatch,
              hasStrongNumberProof,
              numberConflict: numberConflict && !exactCodeMatch && !exactFracMatch,
              mechConflict: mechConflict && !exactFracMatch && !exactCodeMatch,
              editionHintMatched,
              editionHintMissing,
              card: c
            };
          };

          // 1. Recherche dans le pool local (collection + snapshot 12 univers)
          // Catalogue hors-ligne (IndexedDB, index inverse O(1)) : pre-filtre rapide qui rejoint
              // le pool local — les candidats passent par la meme evaluateCandidate et la meme doctrine.
          const offlineHits = (window.TCGPerf && typeof window.TCGPerf.lookupOfflineFast === 'function')
            ? window.TCGPerf.lookupOfflineFast({
                universe: detectedUniverse || '',
                codes: explicitCodes,
                numHead: (fracList[0] ? normNumPart(fracList[0].split('/')[0]) : (standaloneNum || '')),
                query: querySpec.idWords.slice(0, 3).join(' '),
                limit: 14
              })
            : [];
          const localPool = [...(st.items || []), ...(__snapCache.cards || []), ...offlineHits];
          const seenMob = new Set();
          const localEvaluated = [];
          if (querySpec.idWords.length || explicitCodes.length) {
            for (const rawC of localPool) {
              const ev = evaluateCandidate(rawC);
              if (!ev || ev.score <= 0) continue;
              const key = `${rawC.tcg || 'Pokemon'}|${normMob(rawC.full_name)}|${normMob(rawC.card_num)}`;
              if (seenMob.has(key)) continue;
              seenMob.add(key);
              const clone = Object.assign({}, rawC);
              if (detLang && !clone.language) clone.language = detLang;
              if (detFinish !== 'standard' && !clone.finish) clone.finish = detFinish;
              ev.card = clone;
              localEvaluated.push(ev);
            }
          }
          localEvaluated.sort((a, b) => b.score - a.score);

          // Cas particulier : vérification d'une carte attendue du classeur (entry_id fourni)
          const mobSameCard = (a, b) => {
            if (!a || !b) return false;
            const sA = parseNameSpec(a.full_name);
            const sB = parseNameSpec(b.full_name);
            const numA = normNumPart(String(a.card_num || '').split('/')[0]);
            const numB = normNumPart(String(b.card_num || '').split('/')[0]);
            if (numA && numB && numA !== numB) return false;
            if (!sA.idWords.length || !sB.idWords.length) return sA.cleanBase === sB.cleanBase;
            return sA.idWords.every(w => sB.idWords.some(w2 => editDistLe1(w, w2)));
          };
          if (expectedCard) {
            const expEv = evaluateCandidate(expectedCard);
            if (expEv && expEv.nameValid && !expEv.numberConflict) {
              return {
                best: expectedCard,
                expected_card: expectedCard,
                detected_card: expectedCard,
                card_mismatch: false,
                mismatch_reason: '',
                candidates: [expectedCard, ...localEvaluated.map(x => x.card).filter(x => !mobSameCard(expectedCard, x))].slice(0, 8),
                queries: [primaryTitleStr || expectedCard.full_name],
                method: 'Identité confirmée (Mobile)',
                scan_details: { identification_mode: 'collection_verified', method: 'Identité confirmée (Mobile)', ocr_avg_confidence: 100, ocr_lines: titleSourceList.slice(0, 3), detected_numbers: fracList, detected_codes: explicitCodes, detected_universe: detectedUniverse || expectedCard.tcg, detected_language: expectedCard.language || detLang || 'fr', detected_finish: expectedCard.finish || 'standard', card_mismatch: false, matched_query: primaryTitleStr || expectedCard.full_name, elapsed_ms: Math.max(12, Math.round(performance.now() - tMob0)) }
              };
            }
            if (localEvaluated.length && localEvaluated[0].hasStrongNumberProof) {
              const detClean = Object.assign({}, localEvaluated[0].card);
              delete detClean.entry_id;
              const detLbl = `${detClean.full_name || '?'} #${detClean.card_num || ''}`.trim();
              const expLbl = `${expectedCard.full_name || '?'} #${expectedCard.card_num || ''}`.trim();
              return {
                best: detClean,
                expected_card: expectedCard,
                detected_card: detClean,
                card_mismatch: true,
                mismatch_reason: `Carte scannée (« ${detLbl} ») différente de celle du classeur (« ${expLbl} »).`,
                candidates: localEvaluated.slice(0, 8).map(x => x.card),
                queries: primaryTitleStr ? [primaryTitleStr] : [],
                method: '⚠️ Carte photographiée différente de celle du classeur',
                scan_details: { identification_mode: 'mismatch', method: '⚠️ Carte photographiée différente', ocr_ran: true, ocr_lines: titleSourceList.slice(0, 3), detected_codes: explicitCodes, detected_numbers: fracList, detected_universe: detectedUniverse, detected_language: detLang, detected_finish: detFinish, card_mismatch: true, expected_card_label: expLbl, detected_card_label: detLbl, matched_query: primaryTitleStr, candidate_count: localEvaluated.length, elapsed_ms: Math.max(12, Math.round(performance.now() - tMob0)) }
              };
            }
            return {
              best: expectedCard,
              expected_card: expectedCard,
              detected_card: expectedCard,
              card_mismatch: false,
              mismatch_reason: '',
              candidates: [expectedCard],
              queries: [expectedCard.full_name],
              method: 'Fiche sélectionnée dans le classeur (vérifiez le visuel)',
              scan_details: { identification_mode: 'collection', method: 'Fiche sélectionnée dans le classeur', ocr_avg_confidence: 100, detected_numbers: expectedCard.card_num ? [expectedCard.card_num] : [], ocr_lines: [], detected_codes: [], detected_universe: expectedCard.tcg, detected_language: expectedCard.language || 'fr', detected_finish: expectedCard.finish || 'standard', card_mismatch: false, matched_query: expectedCard.full_name, elapsed_ms: 8 }
            };
          }

          // 2. Recherche en ligne multi-univers (12 TCG) dès que le local n'a pas une preuve exacte (nom + numéro)
          const hasExactLocal = localEvaluated.length > 0 && localEvaluated[0].hasStrongNumberProof && !localEvaluated[0].mechConflict && !localEvaluated[0].editionHintMissing;
          const onlineEvaluated = [];

          if (!hasExactLocal && (querySpec.idWords.length > 0 || explicitCodes.length > 0)) {
            try {
              const searchName = querySpec.idWords.slice(0, 3).join(' ');
              const searchWithMod = [...querySpec.idWords.slice(0, 2), ...querySpec.mods.slice(0, 1)].join(' ').trim() || searchName;
              const searchNumHead = fracList[0] ? normNumPart(fracList[0].split('/')[0]) : (standaloneNum || '');
              const tcgLang = detLang === 'jp' ? 'ja' : (['fr', 'es', 'de'].includes(detLang) ? detLang : 'fr');
              const enc = encodeURIComponent;
              const sig = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(4800) : undefined;
              const getJsonNet = async url => {
                try {
                  const resp = await fetch(url, { headers: { 'Accept': 'application/json' }, signal: sig });
                  return resp.ok ? await resp.json() : null;
                } catch (e) { return null; }
              };
              // Cache API write-through (TTL 10 min) : le reseau garde le budget de scan d origine,
              // seuls les hits court-circuitent — comportement hors hit strictement identique.
              const getJson = (window.TCGPerf && typeof window.TCGPerf.cacheGetJson === 'function')
                ? async url => {
                    try {
                      const hit = await window.TCGPerf.cacheGetJson(url, 600000);
                      if (hit != null) return hit;
                      const d = await getJsonNet(url);
                      if (d != null) window.TCGPerf.cachePutJson(url, d);
                      return d;
                    } catch (e) { return getJsonNet(url); }
                  }
                : getJsonNet;
              const rateP = (async () => {
                const FX_KEY = 'tcg_fx_usd_eur_v1';
                try {
                  const rawFx = (typeof localStorage !== 'undefined') ? localStorage.getItem(FX_KEY) : null;
                  if (rawFx) {
                    const pFx = JSON.parse(rawFx);
                    if (pFx && Number(pFx.rate) > 0.5 && Number(pFx.rate) < 1.5 && (Date.now() - Number(pFx.at || 0)) < 86400000) {
                      return { rates: { EUR: Number(pFx.rate) } };
                    }
                  }
                } catch (e) {}
                const dFx = await getJson('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR');
                try {
                  const rFx = dFx && dFx.rates ? Number(dFx.rates.EUR) : 0;
                  if (rFx > 0.5 && rFx < 1.5 && typeof localStorage !== 'undefined') {
                    localStorage.setItem(FX_KEY, JSON.stringify({ rate: rFx, at: Date.now() }));
                  }
                } catch (e) {}
                return dFx;
              })();
              const rawOnline = [];
              let unifiedServed = false;
              const allowU = u => !unifiedServed && (!detectedUniverse || detectedUniverse === u);
              const jobs = [];

              // Optionnel (Palier 4) : Résolveur Unifié Cloudflare Worker (1 seul aller-retour HTTPS mis en cache au lieu de 6-8 API)
              if (typeof window.__TCG_UNIFIED_RESOLVER_URL__ === 'string' && window.__TCG_UNIFIED_RESOLVER_URL__.startsWith('https://')) {
                try {
                  const uQs = new URLSearchParams();
                  if (searchName) uQs.set('q', searchName);
                  if (detectedUniverse) uQs.set('universe', detectedUniverse);
                  const uniNum = searchNumHead || (Array.isArray(ocrMeta.mtgCollectorNums) && ocrMeta.mtgCollectorNums[0]) || (ygoPasscodes[0] || '') || (explicitCodes[0] || ''); if (uniNum) uQs.set('num', String(uniNum));
                  if (Array.isArray(ocrMeta.mtgSetCodes) && ocrMeta.mtgSetCodes[0]) uQs.set('set', ocrMeta.mtgSetCodes[0]);
                  uQs.set('lang', tcgLang);
                  const uRes = await getJson(`${window.__TCG_UNIFIED_RESOLVER_URL__}?${uQs.toString()}`);
                  if (uRes && uRes.ok && Array.isArray(uRes.cards) && uRes.cards.length) {
                    uRes.cards.forEach(c => rawOnline.push(Object.assign({ _priceEur: Number(c.price || 0), _priceUsd: 0, _priceSrc: c.source || 'Worker Unifié' }, c)));
                    unifiedServed = true;
                  }
                } catch (e) {}
              }

              // Connecteur 1 : Pokémon (TCGdex FR + EN avec alias FR<->EN + Promos + vraies cotes Cardmarket EUR !)
              if (allowU('Pokemon') && (searchName || explicitCodes.some(c => /^(SVP|SWSH|SM|XY|BW|HGSS|DP|MEP)/.test(c)))) {
                jobs.push((async () => {
                  const tryLangs = tcgLang === 'ja' ? ['ja', 'en'] : (tcgLang !== 'en' ? [tcgLang, 'en'] : ['en', 'fr']);
                  const enSearchName = toEnPokemonQuery(querySpec.idWords.slice(0, 3));
                  const enSearchWithMod = [enSearchName, ...querySpec.mods.slice(0, 1)].filter(Boolean).join(' ').trim();
                  for (const lgTry of tryLangs) {
                    const qBase = (lgTry === 'en' && enSearchName) ? enSearchName : searchName;
                    const qMod = (lgTry === 'en' && enSearchWithMod) ? enSearchWithMod : searchWithMod;
                    const urls = [];
                    if (qBase && searchNumHead) {
                      urls.push(`https://api.tcgdex.net/v2/${lgTry}/cards?pagination:itemsPerPage=10&name=${enc('like:' + qBase)}&localId=${enc('like:' + searchNumHead)}`);
                    }
                    if (qMod) {
                      urls.push(`https://api.tcgdex.net/v2/${lgTry}/cards?pagination:itemsPerPage=14&name=${enc('like:' + qMod)}`);
                    }
                    if (qBase && qBase !== qMod) {
                      urls.push(`https://api.tcgdex.net/v2/${lgTry}/cards?pagination:itemsPerPage=12&name=${enc('like:' + qBase)}`);
                    }
                    const stubLists = await Promise.all(urls.map(u => getJson(u)));
                    const stubs = [];
                    const seenStub = new Set();
                    stubLists.forEach(arr => {
                      if (Array.isArray(arr)) {
                        arr.forEach(s => { if (s && s.id && !seenStub.has(s.id)) { seenStub.add(s.id); stubs.push(s); } });
                      }
                    });
                    if (!stubs.length) continue;
                    const detailList = await Promise.all(stubs.slice(0, 8).map(s => getJson(`https://api.tcgdex.net/v2/${lgTry}/cards/${enc(s.id)}`)));
                    const enFallList = await Promise.all(detailList.map(dd => {
                      const cm0 = dd && dd.pricing ? dd.pricing.cardmarket : null;
                      return (dd && lgTry !== 'en' && (!cm0 || (!cm0.trend && !cm0.avg7 && !cm0['trend-holo'])))
                        ? getJson(`https://api.tcgdex.net/v2/en/cards/${enc(dd.id)}`) : Promise.resolve(null);
                    }));
                    for (let idx = 0; idx < detailList.length; idx++) {
                      const d = detailList[idx];
                      const c = stubs[idx];
                      if (!d) continue;
                      let cm = (d.pricing && d.pricing.cardmarket) || null;
                      let tcgp = (d.pricing && d.pricing.tcgplayer) || null;
                      if ((!cm || (!cm.trend && !cm.avg7 && !cm['trend-holo'])) && lgTry !== 'en') {
                        const dEn = enFallList[idx];
                        if (dEn && dEn.pricing) {
                          cm = cm || dEn.pricing.cardmarket;
                          tcgp = tcgp || dEn.pricing.tcgplayer;
                        }
                      }
                      let eurPrice = 0;
                      let usdPrice = 0;
                      let priceSrc = '';
                      if (cm) {
                        const candEur = detFinish === 'reverse'
                          ? (cm['reverse-holo'] || cm['avg7-reverse-holo'] || cm.trend)
                          : (cm.trend || cm.avg7 || cm['trend-holo'] || cm['avg7-holo'] || cm.avg30);
                        if (Number(candEur) > 0) { eurPrice = Math.round(Number(candEur) * 100) / 100; priceSrc = 'Cardmarket (EUR)'; }
                      }
                      if (!eurPrice && tcgp) {
                        const sub = tcgp.holofoil || tcgp.normal || tcgp['reverse-holofoil'] || Object.values(tcgp).find(v => v && typeof v === 'object' && v.marketPrice);
                        if (sub && Number(sub.marketPrice) > 0) { usdPrice = Number(sub.marketPrice); priceSrc = 'TCGplayer (converti EUR)'; }
                      }
                      const totalOfficial = d.set && d.set.cardCount ? (d.set.cardCount.official || d.set.cardCount.total || '') : '';
                      const locId = String(d.localId || c.localId || '');
                      const fullNum = (locId && totalOfficial && /^\\d+$/.test(locId)) ? `${locId}/${totalOfficial}` : locId;
                      const imgBase = d.image || c.image || '';
                      rawOnline.push({
                        id: 'dex:' + lgTry + ':' + d.id,
                        tcg: 'Pokemon',
                        full_name: d.name || c.name || d.id,
                        set_name: (d.set && d.set.name) || String(d.id || '').split('-')[0] || '',
                        card_num: fullNum,
                        rarity: d.rarity || 'Standard',
                        language: lgTry === 'ja' ? 'jp' : lgTry,
                        finish: detFinish,
                        product_kind: 'card',
                        img: imgBase ? imgBase + '/high.webp' : '',
                        image_url: imgBase ? imgBase + '/high.webp' : '',
                        remote_id: d.id,
                        provider: 'tcgdex',
                        _priceEur: eurPrice,
                        _priceUsd: usdPrice,
                        _priceSrc: priceSrc
                      });
                    }
                    if (rawOnline.some(x => x.tcg === 'Pokemon')) break;
                  }
                })());
              }

              // Connecteur 2 : Magic: The Gathering (Scryfall multilingue + set + collector_number + prix Cardmarket EUR)
              if (allowU('MTG') && (searchName || (Array.isArray(ocrMeta.mtgSetCodes) && ocrMeta.mtgSetCodes.length))) {
                jobs.push((async () => {
                  const mtgSet0 = Array.isArray(ocrMeta.mtgSetCodes) && ocrMeta.mtgSetCodes[0] ? String(ocrMeta.mtgSetCodes[0]).toLowerCase() : '';
                  const mtgCn0 = Array.isArray(ocrMeta.mtgCollectorNums) && ocrMeta.mtgCollectorNums[0] ? String(ocrMeta.mtgCollectorNums[0]) : searchNumHead;
                  const sfParts = [];
                  if (searchName) sfParts.push(searchName);
                  if (mtgSet0) sfParts.push(`e:${mtgSet0}`);
                  if (mtgCn0) sfParts.push(`cn:${mtgCn0}`);
                  let d = sfParts.length ? await getJson(`https://api.scryfall.com/cards/search?q=${enc(sfParts.join(' '))}&include_multilingual=true&unique=prints`) : null;
                  if ((!d || !Array.isArray(d.data) || !d.data.length) && searchName && (mtgSet0 || mtgCn0)) {
                    d = await getJson(`https://api.scryfall.com/cards/search?q=${enc(searchName)}&include_multilingual=true&unique=prints`);
                  }
                  ((d && d.data) || []).slice(0, 6).forEach(c => {
                    const faces = c.card_faces || [{}];
                    const im = c.image_uris || faces[0].image_uris || {};
                    const pr = c.prices || {};
                    const eur = parseFloat(pr.eur) || parseFloat(pr.eur_foil) || 0;
                    const usd = eur > 0 ? 0 : (parseFloat(pr.usd) || parseFloat(pr.usd_foil) || 0);
                    rawOnline.push({
                      id: 'sf:' + c.id,
                      tcg: 'MTG',
                      full_name: c.printed_name || c.name || '',
                      set_name: c.set_name || '',
                      card_num: c.collector_number || '',
                      rarity: c.rarity || '',
                      language: c.lang || 'en',
                      finish: pr.eur_foil && !pr.eur ? 'foil' : 'standard',
                      product_kind: 'card',
                      img: im.normal || im.large || '',
                      image_url: im.normal || im.large || '',
                      remote_id: c.id || '',
                      provider: 'scryfall',
                      _priceEur: eur > 0 ? eur : 0,
                      _priceUsd: usd > 0 ? usd : 0,
                      _priceSrc: eur > 0 ? 'Scryfall / Cardmarket (EUR)' : 'Scryfall (converti EUR)'
                    });
                  });
                })());
              }

              // Connecteur 3 : Yu-Gi-Oh! (Passcode 8 chiffres prioritaire + FR/EN + code set exact + Cardmarket EUR)
              if (allowU('Yu-Gi-Oh!') && (ygoPasscodes.length || searchName || explicitCodes.length)) {
                jobs.push((async () => {
                  const ygoTries = [];
                  if (ygoPasscodes.length) {
                    const pc = ygoPasscodes[0];
                    if (detLang === 'fr') ygoTries.push(`https://db.ygoprodeck.com/api/v7/cardinfo.php?id=${enc(pc)}&language=fr`);
                    ygoTries.push(`https://db.ygoprodeck.com/api/v7/cardinfo.php?id=${enc(pc)}`);
                  }
                  if (searchName && detLang === 'fr') ygoTries.push(`https://db.ygoprodeck.com/api/v7/cardinfo.php?fname=${enc(searchName)}&language=fr`);
                  if (searchName) ygoTries.push(`https://db.ygoprodeck.com/api/v7/cardinfo.php?fname=${enc(searchName)}`);
                  for (const u of ygoTries) {
                    const d = await getJson(u);
                    const rows = (d && d.data) || [];
                    if (!rows.length) continue;
                    rows.slice(0, 6).forEach(c => {
                      const sets = c.card_sets || [{}];
                      const matchedSet = explicitCodes.length
                        ? (sets.find(s => s.set_code && explicitCodes.includes(String(s.set_code).toUpperCase())) || {})
                        : {};
                      const img = ((c.card_images || [])[0] || {}).image_url || '';
                      const cp = (c.card_prices || [])[0] || {};
                      const cpEur = parseFloat(cp.cardmarket_price) || 0;
                      const cpUsd = cpEur > 0 ? 0 : (parseFloat(cp.tcgplayer_price) || 0);
                      rawOnline.push({
                        id: 'ygo:' + c.id + ':' + (matchedSet.set_code || ''),
                        tcg: 'Yu-Gi-Oh!',
                        full_name: c.name || '',
                        set_name: matchedSet.set_name || 'Yu-Gi-Oh! TCG',
                        card_num: matchedSet.set_code || '',
                        rarity: matchedSet.set_rarity || '',
                        language: u.includes('language=fr') ? 'fr' : 'en',
                        finish: 'foil',
                        product_kind: 'card',
                        img, image_url: img,
                        remote_id: String(c.id || ''),
                        provider: 'ygoprodeck',
                        _priceEur: cpEur,
                        _priceUsd: cpUsd,
                        _priceSrc: cpEur > 0 ? 'Cardmarket (EUR)' : 'TCGplayer (converti EUR)'
                      });
                    });
                    break;
                  }
                })());
              }

              // Connecteur 4 : One Piece (OPTCG par code exact OP05-119 ou par nom)
              if (allowU('One Piece')) {
                jobs.push((async () => {
                  const opExact = explicitCodes.find(c => /^(OP|EB|ST|PRB)\\d{2}-\\d{3}$/.test(c));
                  let rows = [];
                  if (opExact) {
                    const byCode = await getJson(`https://optcgapi.com/api/sets/card/${enc(opExact)}/`);
                    if (Array.isArray(byCode)) rows = byCode;
                  }
                  if (!rows.length && searchName) {
                    const byName = await getJson(`https://optcgapi.com/api/sets/filtered/?card_name=${enc(searchName)}`);
                    if (Array.isArray(byName)) rows = byName;
                  }
                  rows.slice(0, 6).forEach(c => {
                    const nm = String(c.card_name || '').replace(/\\s*\\([^)]*\\)\\s*$/, '').trim();
                    const cid = String(c.card_set_id || '').toUpperCase();
                    const img = c.card_image || '';
                    rawOnline.push({
                      id: 'op:' + (cid || nm),
                      tcg: 'One Piece',
                      full_name: nm || cid,
                      set_name: c.set_name || '',
                      card_num: cid,
                      rarity: c.rarity || '',
                      language: detLang || 'en',
                      finish: 'standard',
                      product_kind: 'card',
                      img, image_url: img,
                      remote_id: cid,
                      provider: 'optcgapi',
                      _priceEur: 0,
                      _priceUsd: Number(c.market_price) || Number(c.inventory_price) || 0,
                      _priceSrc: 'OPTCG (converti EUR)'
                    });
                  });
                })());
              }

              // Connecteur 5 : Disney Lorcana (Lorcast API)
              if (allowU('Lorcana') && searchName) {
                jobs.push((async () => {
                  const d = await getJson(`https://api.lorcast.com/v0/cards/search?q=${enc(searchName)}`);
                  ((d && d.results) || []).slice(0, 6).forEach(c => {
                    const fullNm = c.version ? `${c.name} — ${c.version}` : (c.name || '');
                    const im = (c.image_uris && c.image_uris.digital) || {};
                    const pr = c.prices || {};
                    const usd = parseFloat(pr.usd) || parseFloat(pr.usd_foil) || 0;
                    rawOnline.push({
                      id: 'lc:' + c.id,
                      tcg: 'Lorcana',
                      full_name: fullNm,
                      set_name: (c.set && c.set.name) || '',
                      card_num: c.collector_number ? String(c.collector_number) : '',
                      rarity: c.rarity || '',
                      language: detLang || 'fr',
                      finish: 'standard',
                      product_kind: 'card',
                      img: im.normal || im.large || '',
                      image_url: im.normal || im.large || '',
                      remote_id: c.id || '',
                      provider: 'lorcast',
                      _priceEur: 0,
                      _priceUsd: usd > 0 ? usd : 0,
                      _priceSrc: 'Lorcast (converti EUR)'
                    });
                  });
                })());
              }

              // Connecteur 6 : Star Wars: Unlimited (SWU-DB API)
              if (allowU('Star Wars') && (searchName || explicitCodes.some(c => /^(SOR|SHD|TWI|JTL|LOF)/.test(c)))) {
                jobs.push((async () => {
                  const qSw = searchName || explicitCodes[0];
                  const d = await getJson(`https://api.swu-db.com/cards/search?q=${enc(qSw)}`);
                  ((d && d.data) || []).slice(0, 6).forEach(c => {
                    const code = (c.Set && c.Number) ? `${c.Set}-${String(c.Number).padStart(3, '0')}` : (c.Number || '');
                    const usd = parseFloat(c.MarketPrice) || 0;
                    rawOnline.push({
                      id: 'swu:' + code,
                      tcg: 'Star Wars',
                      full_name: c.Subtitle ? `${c.Name} — ${c.Subtitle}` : (c.Name || ''),
                      set_name: c.Set || 'Star Wars: Unlimited',
                      card_num: code,
                      rarity: c.Rarity || '',
                      language: detLang || 'fr',
                      finish: 'standard',
                      product_kind: 'card',
                      img: c.FrontArt || '',
                      image_url: c.FrontArt || '',
                      remote_id: code,
                      provider: 'swudb',
                      _priceEur: 0,
                      _priceUsd: usd > 0 ? usd : 0,
                      _priceSrc: 'SWU-DB (converti EUR)'
                    });
                  });
                })());
              }

              // Connecteur 7 : Digimon (DigimonCard.io API)
              if (allowU('Digimon') && (searchName || explicitCodes.some(c => /^(BT|EX)\\d/.test(c)))) {
                jobs.push((async () => {
                  const dgExact = explicitCodes.find(c => /^(BT|EX)\\d{1,2}-\\d{2,3}$/.test(c));
                  const uDg = dgExact
                    ? `https://digimoncard.io/api-public/search.php?card=${enc(dgExact)}`
                    : `https://digimoncard.io/api-public/search.php?n=${enc(searchName)}`;
                  const arr = await getJson(uDg);
                  (Array.isArray(arr) ? arr : []).slice(0, 6).forEach(c => {
                    const dc = c.cardnumber || '';
                    const img = dc ? `https://world.digimoncard.com/images/cardlist/card/${dc}.png` : '';
                    rawOnline.push({
                      id: 'dg:' + dc,
                      tcg: 'Digimon',
                      full_name: c.name || '',
                      set_name: c.series || 'Digimon Card Game',
                      card_num: dc,
                      rarity: c.cardrarity || '',
                      language: 'en',
                      finish: 'standard',
                      product_kind: 'card',
                      img, image_url: img,
                      remote_id: dc,
                      provider: 'digimoncard',
                      _priceEur: 0,
                      _priceUsd: 0,
                      _priceSrc: ''
                    });
                  });
                })());
              }

              // Connecteur 8 : Riftbound (RiftScribe API)
              if (allowU('Riftbound') && searchName) {
                jobs.push((async () => {
                  const arr = await getJson(`https://riftscribe.gg/api/cards?q=${enc(searchName)}&limit=6`);
                  (Array.isArray(arr) ? arr : []).slice(0, 5).forEach(c => {
                    rawOnline.push({
                      id: 'rb:' + (c.id || c.public_code),
                      tcg: 'Riftbound',
                      full_name: c.name || '',
                      set_name: c.set_id || 'Riftbound',
                      card_num: c.collector_number != null ? String(c.collector_number) : '',
                      rarity: c.rarity || '',
                      language: 'en',
                      finish: 'standard',
                      product_kind: 'card',
                      img: c.image || '',
                      image_url: c.image || '',
                      remote_id: c.id || c.public_code || '',
                      provider: 'riftscribe',
                      _priceEur: 0,
                      _priceUsd: 0,
                      _priceSrc: ''
                    });
                  });
                })());
              }

              await Promise.allSettled(jobs);
              const rateD = await rateP;
              const usdEur = (rateD && rateD.rates && Number(rateD.rates.EUR) > 0) ? Number(rateD.rates.EUR) : 0.92;

              for (const cd of rawOnline) {
                let eur = Number(cd._priceEur) || 0;
                if (!eur && Number(cd._priceUsd) > 0) {
                  eur = Math.round(Number(cd._priceUsd) * usdEur * 100) / 100;
                }
                if (eur > 0) {
                  cd.price = eur;
                  cd.effective_price = eur;
                  cd.source = cd._priceSrc || 'Marché vérifié (EUR)';
                } else {
                  cd.price = null;
                  cd.effective_price = null;
                }
                delete cd._priceEur; delete cd._priceUsd; delete cd._priceSrc;

                // Passe CHAQUE résultat en ligne au même crible strict d'identité !
                const ev = evaluateCandidate(cd);
                if (!ev || ev.score <= 0) continue;
                const key = `${cd.tcg}|${normMob(cd.full_name)}|${normMob(cd.card_num)}`;
                if (seenMob.has(key)) continue;
                seenMob.add(key);
                onlineEvaluated.push(ev);
              }
            } catch (e) {}
          }

          const nfNormFrac = v => {
            const pp = String(v || '').split('/');
            if (pp.length !== 2) return '';
            const a = parseInt(String(pp[0]).replace(/[^0-9]/g, ''), 10), b = parseInt(String(pp[1]).replace(/[^0-9]/g, ''), 10);
            return (a > 0 && b > 0) ? `${a}/${b}` : '';
          };
          const nfLev1 = (a, b) => {
            if (a === b) return true;
            if (Math.abs(a.length - b.length) > 1) return false;
            let i = 0, j = 0, df = 0;
            while (i < a.length && j < b.length) {
              if (a[i] === b[j]) { i++; j++; continue; }
              if (++df > 1) return false;
              if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
            }
            return df + (a.length - i) + (b.length - j) <= 1;
          };
          const nfReadings = [...new Set([...(Array.isArray(ocrMeta.fractionReadings) ? ocrMeta.fractionReadings : []), ...fracList].map(nfNormFrac).filter(x => x.length >= 4))];
          // 2bis. Identification « numéro d'abord » : le numéro imprimé (199/165), le total de l'extension et son
          // abréviation (MEW, PAF…) désignent UNE carte précise ; le nom lu par l'OCR ne sert plus qu'à vérifier.
          // Robuste aux titres mal lus (« PikachueK », « Pvl50 ») et aux suffixes graphiques EX/VMAX non lus.
          if (!hasExactLocal && !isManualQuery && !expectedCard) {
            try {
              const nfSig = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(6500) : undefined;
              const nfGetNet = async url => {
                try { const r = await fetch(url, { headers: { 'Accept': 'application/json' }, signal: nfSig }); return r.ok ? await r.json() : null; } catch (e) { return null; }
              };
              const nfGet = (window.TCGPerf && typeof window.TCGPerf.cacheGetJson === 'function')
                ? async url => {
                    try {
                      const hit = await window.TCGPerf.cacheGetJson(url, 600000);
                      if (hit != null) return hit;
                      const d = await nfGetNet(url);
                      if (d != null) window.TCGPerf.cachePutJson(url, d);
                      return d;
                    } catch (e) { return nfGetNet(url); }
                  }
                : nfGetNet;
              const nfCompact = v => normMob(v).replace(/[^a-z0-9]/g, '');
              const NF_MECH = new Set(['ex', 'gx', 'v', 'vmax', 'vstar', 'break', 'lv', 'niv', 'x', 'union', 'star', 'delta', 'prime', 'legend']);
              const nfKey = nm => {
                const toks = normMob(nm).split(/[^a-z0-9]+/).filter(Boolean);
                while (toks.length > 1 && NF_MECH.has(toks[toks.length - 1])) toks.pop();
                return toks.join('');
              };
              const nfHay = [
                ...(Array.isArray(ocrMeta.nameLines) ? ocrMeta.nameLines : []),
                ...(Array.isArray(ocrMeta.titleCandidates) ? ocrMeta.titleCandidates : [])
              ].map(nfCompact).filter(x => x.length >= 3);
              const nfFuzzyHas = (hay, key) => {
                if (!key || key.length < 3) return false;
                if (hay.includes(key)) return true;
                const k = key.length > 12 ? key.slice(0, 12) : key;
                if (k !== key && hay.includes(k)) return true;
                if (k.length < 5) return false;
                for (let L = k.length - 1; L <= k.length + 1; L++) {
                  for (let i = 0; i + L <= hay.length; i++) {
                    if (editDistLe1(hay.slice(i, i + L), k)) return true;
                  }
                }
                return false;
              };
              const nfNameOk = nm => {
                const k = nfKey(nm);
                if (!k) return false;
                if (nfHay.some(h => nfFuzzyHas(h, k))) return true;
                // Vérifie les alias FR <-> EN (ex: Givrali lu en FR vs Glaceon renvoyé par TCGdex EN)
                for (const [frKey, enKey] of Object.entries(PK_FR_EN)) {
                  if (k.includes(enKey) && nfHay.some(h => nfFuzzyHas(h, frKey))) return true;
                  if (k.includes(frKey) && nfHay.some(h => nfFuzzyHas(h, enKey))) return true;
                }
                return false;
              };
              // Descripteur visuel hybride (Luminance 55 % + Chrominance bornée RG/YB 30 % + Gradients 15 %)
              // avec recalage automatique via cardBox, anti-reflet (> 246), 5 micro-décalages et passe Full-Art SÉPARÉE
              // (ne mélange jamais le score plein-cadre avec la fenêtre artwork pour préserver la marge sur cartes standard).
              const runVisualArtMatch = async (photoDataUrl, candidatesWithImg, cropBox, minScore, minMargin, altFullBox) => {
                if (!photoDataUrl || !String(photoDataUrl).startsWith('data:image/') || !Array.isArray(candidatesWithImg) || !candidatesWithImg.length) return null;
                const boxPrimary = cropBox || { x: 0.08, y: 0.10, w: 0.84, h: 0.42 };
                const loadIm = srcU => new Promise((res, rej) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = rej; im.src = srcU; });
                const buildDesc = (im, zx, zy, zw, zh) => {
                  const S = 32, N = S * S;
                  const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
                  const c2 = cv.getContext('2d', { willReadFrequently: true });
                  c2.drawImage(im, Math.max(0, Math.round(zx)), Math.max(0, Math.round(zy)), Math.max(4, Math.round(zw)), Math.max(4, Math.round(zh)), 0, 0, S, S);
                  const px = c2.getImageData(0, 0, S, S).data;
                  cv.width = 0; cv.height = 0;
                  const lum = new Float32Array(N), rg = new Float32Array(N), yb = new Float32Array(N), valid = new Uint8Array(N);
                  let mL = 0, mRG = 0, mYB = 0, vCnt = 0;
                  for (let i = 0; i < N; i++) {
                    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
                    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                    lum[i] = l; rg[i] = r - g; yb[i] = 0.5 * (r + g) - b;
                    // Masque les reflets spéculaires saturés (> 246) qui fausseraient la corrélation sur les cartes Holo/Promo
                    if (l < 246) { valid[i] = 1; mL += l; mRG += rg[i]; mYB += yb[i]; vCnt++; }
                  }
                  if (vCnt < 120) return null;
                  mL /= vCnt; mRG /= vCnt; mYB /= vCnt;
                  const normArr = (arr, mean, minStd) => {
                    let sd = 0;
                    for (let i = 0; i < N; i++) if (valid[i]) { const dv = arr[i] - mean; arr[i] = dv; sd += dv * dv; } else arr[i] = 0;
                    sd = Math.max(minStd || 1, Math.sqrt(sd / vCnt) || 1);
                    for (let i = 0; i < N; i++) if (valid[i]) arr[i] /= sd;
                  };
                  // Plancher minStd=14 sur RG/YB pour ne pas amplifier le bruit capteur sur les cartes pâles/argentées/sombres
                  normArr(lum, mL, 1); normArr(rg, mRG, 14); normArr(yb, mYB, 14);
                  // Gradient de structure (contours indépendants de la balance des blancs)
                  const grad = new Float32Array(N);
                  let gSum2 = 0;
                  for (let y = 1; y < S - 1; y++) {
                    const row = y * S;
                    for (let x = 1; x < S - 1; x++) {
                      const k = row + x;
                      if (!valid[k]) continue;
                      const gx = lum[k + 1] - lum[k - 1];
                      const gy = lum[k + S] - lum[k - S];
                      const mag = Math.hypot(gx, gy);
                      grad[k] = mag; gSum2 += mag * mag;
                    }
                  }
                  const gNorm = Math.sqrt(gSum2 / Math.max(1, vCnt)) || 1;
                  for (let i = 0; i < N; i++) grad[i] /= gNorm;
                  return { lum, rg, yb, grad, valid };
                };
                const simDesc = (a, b) => {
                  if (!a || !b) return -1;
                  let sL = 0, sRG = 0, sYB = 0, sG = 0, cnt = 0;
                  for (let i = 0; i < 1024; i++) {
                    if (!a.valid[i] || !b.valid[i]) continue;
                    sL += a.lum[i] * b.lum[i];
                    sRG += a.rg[i] * b.rg[i];
                    sYB += a.yb[i] * b.yb[i];
                    sG += a.grad[i] * b.grad[i];
                    cnt++;
                  }
                  if (cnt < 100) return -1;
                  return (0.55 * sL + 0.16 * sRG + 0.14 * sYB + 0.15 * sG) / cnt;
                };
                const photo = await loadIm(photoDataUrl);
                const pw = photo.naturalWidth || photo.width, ph = photo.naturalHeight || photo.height;
                // Si la photo contient de la table autour de la carte et que cardBox a été localisé par l'OCR, projeter le crop dedans
                const cb = (ocrMeta && ocrMeta.cardBox && typeof ocrMeta.cardBox === 'object') ? ocrMeta.cardBox : null;
                const cbW = cb ? (Number(cb.x1) - Number(cb.x0)) : 1;
                const cbH = cb ? (Number(cb.y1) - Number(cb.y0)) : 1;
                const useCardBox = Boolean(cb && cbW >= 0.35 && cbH >= 0.35 && (cbW * cbH) < 0.88);
                const mapToPhoto = (bx) => useCardBox
                  ? { x: Number(cb.x0) + bx.x * cbW, y: Number(cb.y0) + bx.y * cbH, w: bx.w * cbW, h: bx.h * cbH }
                  : bx;
                const loadedCands = (await Promise.all(candidatesWithImg.slice(0, 72).map(async cand => {
                  try {
                    const im = await loadIm(cand.imgUrl);
                    return { cand, im, rw: im.naturalWidth || im.width, rh: im.naturalHeight || im.height };
                  } catch (e) { return null; }
                }))).filter(Boolean);
                if (!loadedCands.length) return null;

                const shifts = [[0, 0], [-0.03, 0], [0.03, 0], [0, -0.03], [0, 0.03]];
                const evalSingleWindow = (bx, allowCandRefBox, thrScore, thrMargin) => {
                  const pBox = mapToPhoto(bx);
                  const pDescs = shifts.map(([dx, dy]) =>
                    buildDesc(photo, (pBox.x + dx * pBox.w) * pw, (pBox.y + dy * pBox.h) * ph, pBox.w * pw, pBox.h * ph)
                  ).filter(Boolean);
                  if (!pDescs.length) return null;
                  const scored = [];
                  for (const item of loadedCands) {
                    const refB = (allowCandRefBox && item.cand.refBox) ? item.cand.refBox : bx;
                    const refD = buildDesc(item.im, refB.x * item.rw, refB.y * item.rh, refB.w * item.rw, refB.h * item.rh);
                    if (!refD) continue;
                    let bestC = -1;
                    for (const pD of pDescs) {
                      const c = simDesc(pD, refD);
                      if (c > bestC) bestC = c;
                    }
                    if (bestC > -0.5) scored.push({ cand: item.cand, c: bestC });
                  }
                  scored.sort((a, b) => b.c - a.c);
                  window.__visDbg = Object.assign(window.__visDbg || {}, { step: 'scored_color', top: scored.slice(0, 3).map(x => ({ id: x.cand.id || '', c: Math.round(x.c * 1000) / 1000 })) });
                  if (!scored.length) return null;
                  if (scored.length === 1 && scored[0].c >= thrScore) return scored[0];
                  if (scored.length >= 2 && scored[0].c >= thrScore && (scored[0].c - scored[1].c) >= thrMargin) return scored[0];
                  return null;
                };

                // Passe 1 : fenêtre artwork dédiée (discriminante sur toutes les cartes à cadre)
                const hitArt = evalSingleWindow(boxPrimary, true, minScore || 0.48, minMargin || 0.08);
                if (hitArt) return hitArt;
                // Passe 2 (uniquement si échec passe 1) : fenêtre plein cadre pour Full-Art / SIR / Alt-Art
                if (altFullBox) {
                  return evalSingleWindow(altFullBox, false, Math.max(0.54, (minScore || 0.48) + 0.04), Math.max(0.09, (minMargin || 0.08) + 0.01));
                }
                return null;
              };
              const nfLang = detLang === 'jp' ? 'ja' : (['fr', 'en', 'es', 'de', 'it', 'pt'].includes(detLang) ? detLang : 'fr');
              let nfFound = false;
              const nfPush = (card, proof) => {
                nfFound = true;
                const key = `${card.tcg}|${normMob(card.full_name)}|${normMob(card.card_num)}`;
                seenMob.add(key);
                // Doctrine zéro faux positif : un match purement visuel ne reçoit JAMAIS les drapeaux
                // de preuve numérique — il garde son score mais est marqué visualOnly et ne peut
                // ni coiffer une preuve numérique ni prétendre au label « confirmé ».
                const nfIsVisual = !!card.visual_match;
                onlineEvaluated.push({
                  score: 400 + proof, nameValid: true, exactCodeMatch: false, exactFracMatch: !nfIsVisual, exactHeadMatch: !nfIsVisual,
                  hasStrongNumberProof: !nfIsVisual, numberConflict: false, mechConflict: false,
                  editionHintMatched: false, editionHintMissing: false, numberFirst: true,
                  visualOnly: nfIsVisual, card
                });
              };
              const nfDexCard = async (d, lg) => {
                let cm = (d.pricing && d.pricing.cardmarket) || null;
                if ((!cm || (!cm.trend && !cm.avg7 && !cm['trend-holo'])) && lg !== 'en') {
                  const dEn = await nfGet(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(d.id)}`);
                  if (dEn && dEn.pricing && dEn.pricing.cardmarket) cm = dEn.pricing.cardmarket;
                }
                let eur = 0;
                if (cm) {
                  const cand = detFinish === 'reverse'
                    ? (cm['reverse-holo'] || cm['avg7-reverse-holo'] || cm.trend)
                    : (cm.trend || cm.avg7 || cm['trend-holo'] || cm['avg7-holo'] || cm.avg30);
                  if (Number(cand) > 0) eur = Math.round(Number(cand) * 100) / 100;
                }
                const tot = d.set && d.set.cardCount ? (d.set.cardCount.official || d.set.cardCount.total || '') : '';
                const loc = String(d.localId || '');
                return {
                  id: 'dex:' + lg + ':' + d.id, tcg: 'Pokemon', full_name: d.name || d.id,
                  set_name: (d.set && d.set.name) || '', card_num: (loc && tot && /^[0-9]+$/.test(loc)) ? `${loc}/${tot}` : loc,
                  rarity: d.rarity || 'Standard', language: lg === 'ja' ? 'jp' : lg, finish: detFinish, product_kind: 'card',
                  img: d.image ? d.image + '/high.webp' : '', image_url: d.image ? d.image + '/high.webp' : '',
                  remote_id: d.id, provider: 'tcgdex',
                  price: eur > 0 ? eur : null, effective_price: eur > 0 ? eur : null, source: eur > 0 ? 'Cardmarket (EUR)' : ''
                };
              };
              const PK = Array.isArray(window.__TCG_PK_SETS__) ? window.__TCG_PK_SETS__ : [];

              // --- Pokémon : fraction imprimée + total officiel / abréviation d'extension ---
              if (PK.length && (!detectedUniverse || detectedUniverse === 'Pokemon')) {
                const readings = [...(Array.isArray(ocrMeta.fractionReadings) ? ocrMeta.fractionReadings : []), ...fracList];
                const fLines = (Array.isArray(ocrMeta.fractionLines) ? ocrMeta.fractionLines : []).map(x => String(x).toUpperCase().replace(/[^A-Z0-9]/g, ''));
                const abbrSets = PK.filter(st0 => st0.a && st0.a.length >= 3 && fLines.some(l => l.includes(st0.a)));
                const pairs = new Map();
                const addPair = (st0, head, pts, flag) => {
                  if (!st0 || !head || head === 'NaN') return;
                  if (st0.t && Number(head) > st0.t + 60) return;
                  const k = st0.id + '|' + head;
                  const cur = pairs.get(k) || { set: st0, head, pts: 0, abbr: false, den: false };
                  cur.pts += pts;
                  if (flag === 'abbr') cur.abbr = true;
                  if (flag === 'den') cur.den = true;
                  pairs.set(k, cur);
                };
                const headsSeen = [];
                for (const rd of readings) {
                  const parts = String(rd).split('/');
                  const head = String(parseInt(String(parts[0]).replace(/[^0-9]/g, ''), 10));
                  const denStr = String(parts[1] || '').replace(/[^0-9]/g, '');
                  const den = parseInt(denStr, 10);
                  if (!headsSeen.includes(head)) headsSeen.push(head);
                  const exactSets = PK.filter(st0 => st0.o === den);
                  exactSets.forEach(st0 => addPair(st0, head, 3, 'den'));
                  if (!exactSets.length && denStr.length >= 3) {
                    // Chiffre parasite inséré par l'OCR (« 215/2083 » pour 215/203) : essai en retirant un chiffre
                    const tried = new Set();
                    for (let i = 0; i < denStr.length; i++) {
                      const dv = parseInt(denStr.slice(0, i) + denStr.slice(i + 1), 10);
                      if (!dv || tried.has(dv)) continue;
                      tried.add(dv);
                      PK.filter(st0 => st0.o === dv).forEach(st0 => addPair(st0, head, 1, ''));
                    }
                  }
                }
                abbrSets.forEach(st0 => headsSeen.forEach(hd => addPair(st0, hd, 4, 'abbr')));
                const ranked = [...pairs.values()].sort((a, b) => b.pts - a.pts).slice(0, 8);
                const tryLangs = nfLang === 'en' ? ['en'] : [nfLang, 'en'];
                const hits = [];
                for (const lg of tryLangs) {
                  const fetched = await Promise.all(ranked.map(async pr => {
                    if (lg !== 'en' && pr.set.fr === 0) return null;
                    const pad = pr.head.padStart(3, '0');
                    const ids = pad === pr.head ? [pr.head] : [pad, pr.head];
                    for (const lid of ids) {
                      const d = await nfGet(`https://api.tcgdex.net/v2/${lg}/cards/${encodeURIComponent(pr.set.id + '-' + lid)}`);
                      if (d && d.name) return { d, pr, lg };
                    }
                    return null;
                  }));
                  fetched.filter(Boolean).forEach(h => {
                    const named = nfNameOk(h.d.name);
                    if (named || (!nfHay.length && h.pr.abbr && h.pr.den)) hits.push(Object.assign(h, { named }));
                  });
                  if (hits.length) break;
                }
                hits.sort((a, b) => b.pr.pts - a.pr.pts);
                if (hits.length && (hits.length === 1 || hits[0].pr.pts > hits[1].pr.pts || hits[0].d.id === hits[1].d.id)) {
                  nfPush(await nfDexCard(hits[0].d, hits[0].lg), hits[0].pr.pts);
                } else {
                  for (const h of hits.slice(0, 4)) {
                    const cd = await nfDexCard(h.d, h.lg);
                    const ev = evaluateCandidate(cd);
                    if (ev && ev.score > 0) onlineEvaluated.push(ev);
                  }
                }

                // 2e tour : dénominateur mal lu (« 199/163 » pour 199/165) ou titre collé (« DracaufeuX ») —
                // requête ciblée « début du nom + numéro », puis validation nom + fraction à une erreur près.
                if (!nfFound && headsSeen.length && nfHay.length && nfReadings.length) {
                  const prefixes = [];
                  const srcNames = [...(Array.isArray(ocrMeta.titleCandidates) ? ocrMeta.titleCandidates : []), ...(Array.isArray(ocrMeta.nameLines) ? ocrMeta.nameLines : [])];
                  for (const nm of srcNames) {
                    const w0 = String(nm).split(/[^A-Za-zÀ-ÿ]+/).filter(x => x.length >= 4 && !STOP_WORDS.has(normMob(x)) && !/^(evolu|irolu|pokemon)/.test(normMob(x)))[0];
                    if (!w0) continue;
                    const pf = w0.slice(0, Math.min(6, w0.length));
                    if (!prefixes.some(x => x.toLowerCase() === pf.toLowerCase())) prefixes.push(pf);
                    if (prefixes.length >= 3) break;
                  }
                  const heads2 = headsSeen.slice(0, 3);
                  for (const lg of tryLangs) {
                    const lists = await Promise.all(prefixes.flatMap(pf => heads2.map(hd =>
                      nfGet(`https://api.tcgdex.net/v2/${lg}/cards?pagination:itemsPerPage=12&name=${encodeURIComponent('like:' + pf)}&localId=${encodeURIComponent('like:' + hd)}`))));
                    const stubs = [];
                    lists.forEach(arr => (Array.isArray(arr) ? arr : []).forEach(sb => {
                      if (sb && sb.id && heads2.includes(String(parseInt(String(sb.localId || '').replace(/[^0-9]/g, ''), 10))) && !stubs.some(x => x.id === sb.id)) stubs.push(sb);
                    }));
                    if (!stubs.length) continue;
                    const details = await Promise.all(stubs.slice(0, 6).map(sb => nfGet(`https://api.tcgdex.net/v2/${lg}/cards/${encodeURIComponent(sb.id)}`)));
                    const ok2 = [];
                    for (const d of details) {
                      if (!d || !d.name || !nfNameOk(d.name)) continue;
                      const tot = d.set && d.set.cardCount ? (d.set.cardCount.official || d.set.cardCount.total || 0) : 0;
                      const cn = nfNormFrac(`${d.localId}/${tot}`);
                      if (cn && nfReadings.some(r => nfLev1(r, cn))) ok2.push(d);
                    }
                    if (ok2.length === 1) nfPush(await nfDexCard(ok2[0], lg), 2);
                    if (ok2.length) break;
                  }
                }

                // 1) Promos Black Star PRIORITAIRES : le code imprimé (SVP 149, SWSH192, SM238, XY124, MEP 012) EST l'identifiant
                const PROMO_SETS = { SVP: 'svp', SWSH: 'swshp', SM: 'smp', XY: 'xyp', BW: 'bwp', HGSS: 'hgssp', DP: 'dpp', MEP: 'mep' };
                for (const ec of explicitCodes) {
                  const mP = String(ec).toUpperCase().replace(/[^A-Z0-9]/g, '').match(/^(SVP|SWSH|SM|XY|BW|HGSS|DP|MEP)(?:EN|FR|DE|ES|IT)?([0-9]{1,3})$/);
                  if (!mP) continue;
                  const sid = PROMO_SETS[mP[1]];
                  const nRaw = String(parseInt(mP[2], 10));
                  const nPad3 = nRaw.padStart(3, '0');
                  const nPad2 = nRaw.padStart(2, '0');
                  const lids = [...new Set([mP[1] + nPad3, mP[1] + mP[2], mP[1] + nRaw, nPad3, nPad2, nRaw])];
                  let found = null;
                  for (const lg of tryLangs) {
                    for (const lid of lids) {
                      const d = await nfGet(`https://api.tcgdex.net/v2/${lg}/cards/${sid}-${encodeURIComponent(lid)}`);
                      if (d && d.name) { found = { d, lg }; break; }
                    }
                    if (found) break;
                  }
                  if (found && (nfNameOk(found.d.name) || !nfHay.length)) {
                    const cd = await nfDexCard(found.d, found.lg);
                    if (!cd.card_num || !/[A-Z]/i.test(cd.card_num)) cd.card_num = mP[1] + mP[2];
                    nfPush(cd, 8);
                    break;
                  }
                }

                // 2) Fallback Promo ciblé (ex: carte Promo Givrali dont le petit code en bas est illisible/holo) :
                // filtre les stubs sur les sets promos uniquement et lance la comparaison visuelle d'artwork !
                if (!nfFound && isPromoHint && args[0] && String(args[0]).startsWith('data:image/') && querySpec.idWords.length) {
                  try {
                    const vSearchFr = querySpec.idWords.slice(0, 2).join(' ');
                    const vSearchEn = toEnPokemonQuery(querySpec.idWords.slice(0, 2));
                    let promoStubs = [];
                    let promoLg = tryLangs[0];
                    for (const lgTry of tryLangs) {
                      const qP = (lgTry === 'en' && vSearchEn) ? vSearchEn : vSearchFr;
                      if (!qP || qP.length < 3) continue;
                      const arrP = await nfGet(`https://api.tcgdex.net/v2/${lgTry}/cards?pagination:itemsPerPage=60&name=${encodeURIComponent('like:' + qP)}`);
                      const filtered = (Array.isArray(arrP) ? arrP : []).filter(sv => {
                        if (!sv || !sv.id || !sv.image) return false;
                        const setPart = String(sv.id).split('-')[0].toLowerCase();
                        return /^(svp|swshp|smp|xyp|bwp|hgssp|dpp|mep|cel25|mcd|fut20|wp)/.test(setPart) || /promo/i.test(sv.id);
                      });
                      if (filtered.length) { promoStubs = filtered; promoLg = lgTry; break; }
                    }
                    if (promoStubs.length === 1) {
                      const d = await nfGet(`https://api.tcgdex.net/v2/${promoLg}/cards/${encodeURIComponent(promoStubs[0].id)}`);
                      if (d && d.name && nfNameOk(d.name)) {
                        const cd = await nfDexCard(d, promoLg);
                        cd.visual_match = true;
                        nfPush(cd, 6);
                      }
                    } else if (promoStubs.length >= 2) {
                      const visPromo = await runVisualArtMatch(
                        args[0],
                        promoStubs.map(sb => ({ id: sb.id, sb, imgUrl: sb.image + '/low.webp' })),
                        { x: 0.08, y: 0.10, w: 0.84, h: 0.42 },
                        0.46,
                        0.07,
                        { x: 0.06, y: 0.08, w: 0.88, h: 0.72 }
                      );
                      if (visPromo) {
                        const d = await nfGet(`https://api.tcgdex.net/v2/${promoLg}/cards/${encodeURIComponent(visPromo.cand.sb.id)}`);
                        if (d && d.name && nfNameOk(d.name)) {
                          const cd = await nfDexCard(d, promoLg);
                          cd.visual_match = true;
                          cd.visual_score = Math.round(visPromo.c * 100) / 100;
                          nfPush(cd, 6);
                        }
                      }
                    }
                  } catch (e) {}
                }

                // 3) Reconnaissance visuelle générale Pokémon (si numéro illisible, avec fallback EN alias)
                if (!nfFound && args[0] && String(args[0]).startsWith('data:image/') && querySpec.idWords.length) {
                  try {
                    const vSearchFr = querySpec.idWords.slice(0, 2).join(' ');
                    const vSearchEn = toEnPokemonQuery(querySpec.idWords.slice(0, 2));
                    const vModSuffix = (querySpec.mods && querySpec.mods.length) ? ' ' + querySpec.mods.slice(0, 1).join(' ') : '';
                    let stubsV = [];
                    let lgV = tryLangs[0];
                    for (const lgTry of tryLangs) {
                      const qBaseV = (lgTry === 'en' && vSearchEn) ? vSearchEn : vSearchFr;
                      if (!qBaseV || qBaseV.length < 3) continue;
                      // D abord la requete affinee par le mod (dracaufeu ex, noctali vmax...) qui cible
                      // directement les cartes modernes, puis repli sur la requete large.
                      for (const qV of (vModSuffix ? [qBaseV + vModSuffix, qBaseV] : [qBaseV])) {
                        if (!qV || qV.trim().length < 3) continue;
                        const stubArr = await nfGet(`https://api.tcgdex.net/v2/${lgTry}/cards?pagination:itemsPerPage=120&name=${encodeURIComponent('like:' + qV)}`);
                        const validV = (Array.isArray(stubArr) ? stubArr : []).filter(sv => sv && sv.id && sv.image);
                        if (validV.length >= 2) { stubsV = validV; lgV = lgTry; break; }
                      }
                      if (stubsV.length >= 2) break;
                    }
                    window.__visDbg = { step: 'stubs', n: stubsV.length, lgV };
                    if (stubsV.length >= 2) {
                      const visHit = await runVisualArtMatch(
                        args[0],
                        stubsV.map(sb => ({ id: sb.id, sb, imgUrl: sb.image + '/low.webp' })),
                        { x: 0.08, y: 0.10, w: 0.84, h: 0.42 },
                        0.52,
                        0.09,
                        { x: 0.06, y: 0.08, w: 0.88, h: 0.72 }
                      );
                      if (visHit) {
                        const d = await nfGet(`https://api.tcgdex.net/v2/${lgV}/cards/${encodeURIComponent(visHit.cand.sb.id)}`);
                        if (d && d.name && nfNameOk(d.name)) {
                          const cd = await nfDexCard(d, lgV);
                          cd.visual_match = true;
                          cd.visual_score = Math.round(visHit.c * 100) / 100;
                          window.__visDbg = Object.assign(window.__visDbg || {}, { step: 'pushed', id: visHit.cand.sb.id });
                          nfPush(cd, 5);
                        }
                      }
                    }
                  } catch (e) { window.__visDbg = Object.assign(window.__visDbg || {}, { step: 'error', err: String(e).slice(0, 120) }); }
                }
              }

              // --- Magic (MTG) : code d'extension + numéro collector (footer blanc-sur-noir inversé) + secours visuel Scryfall ---
              if (!nfFound && (!detectedUniverse || detectedUniverse === 'MTG')) {
                const sfLang = ['fr', 'es', 'de', 'it', 'pt', 'ja'].includes(nfLang) ? nfLang : '';
                let sfHit = null;
                if (Array.isArray(ocrMeta.mtgSetCodes) && ocrMeta.mtgSetCodes.length && Array.isArray(ocrMeta.mtgCollectorNums) && ocrMeta.mtgCollectorNums.length) {
                  for (const sc of ocrMeta.mtgSetCodes.slice(0, 2)) {
                    for (const cn of ocrMeta.mtgCollectorNums.slice(0, 3)) {
                      const base = `https://api.scryfall.com/cards/${encodeURIComponent(String(sc).toLowerCase())}/${encodeURIComponent(cn)}`;
                      const cDef = await nfGet(base);
                      const cLoc = (sfLang && !(cDef && cDef.name && nfHay.some(hh => hh.includes(nfCompact(String(cDef.name).split(' // ')[0]))))) ? await nfGet(base + '/' + sfLang) : null;
                      let c = (cLoc && cLoc.object !== 'error' && cLoc.printed_name && nfNameOk(cLoc.printed_name)) ? cLoc : cDef;
                      if (!c || c.object === 'error') c = cLoc;
                      if (c && c.object !== 'error' && c.name && (nfNameOk(c.printed_name || '') || nfNameOk(c.name) || nfNameOk(String(c.name).split(' // ')[0]))) { sfHit = c; break; }
                    }
                    if (sfHit) break;
                  }
                }
                // Secours Magic 1 : si le numéro collector est lu (ex: MO246 -> 246) mais sans code set, croiser nom + cn:{num}
                if (!sfHit && Array.isArray(ocrMeta.mtgCollectorNums) && ocrMeta.mtgCollectorNums.length && querySpec.idWords.length) {
                  // Doctrine : un cn qui contredit une fraction X/YYY lue directement est du bruit OCR
                  // (force/endurance '2/1') — ne jamais l'interroger, Scryfall répondrait correctement
                  // à une mauvaise question.
                  const mtgFracHeads = fracList.map(fx => normNumPart(String(fx).split('/')[0])).filter(Boolean);
                  for (const cnTry of ocrMeta.mtgCollectorNums.slice(0, 3)) {
                    if (sfHit) break;
                    if (mtgFracHeads.length && !mtgFracHeads.includes(normNumPart(cnTry))) continue;
                    const qMtgCn = `${querySpec.idWords.slice(0, 3).join(' ')} cn:${cnTry}`;
                    const sfCn = await nfGet(`https://api.scryfall.com/cards/search?q=${encodeURIComponent(qMtgCn)}&include_multilingual=true&unique=prints`);
                    const cnRows = ((sfCn && sfCn.data) || []).filter(c => c && (nfNameOk(c.printed_name || '') || nfNameOk(c.name) || nfNameOk(String(c.name || '').split(' // ')[0])));
                    if (cnRows.length === 1) {
                      sfHit = cnRows[0];
                    } else if (cnRows.length >= 2 && sfLang) {
                      const sameLang = cnRows.filter(c => c.lang === sfLang);
                      if (sameLang.length === 1) sfHit = sameLang[0];
                    }
                  }
                }
                // Secours Magic 2 : si le footer noir est illisible mais le nom est lu, arbitrer les éditions via l'artwork Scryfall
                if (!sfHit && (detectedUniverse === 'MTG' || onlineEvaluated.some(x => x.card && x.card.tcg === 'MTG')) && args[0] && String(args[0]).startsWith('data:image/') && querySpec.idWords.length) {
                  const qMtg = querySpec.idWords.slice(0, 3).join(' ');
                  const sfList = await nfGet(`https://api.scryfall.com/cards/search?q=${encodeURIComponent(qMtg)}&include_multilingual=true&unique=prints`);
                  const printsRaw = ((sfList && sfList.data) || []).filter(c => c && (c.image_uris || (c.card_faces && c.card_faces[0] && c.card_faces[0].image_uris)));
                  // Dedupe multilingue : 8 traductions du meme artwork s annulent mutuellement sur la marge
                  // visuelle — une carte par illustration, priorite a la langue detectee puis a l anglais.
                  const illSeen = new Map();
                  for (const c of printsRaw) {
                    const kIll = c.illustration_id || ((c.set || '') + '|' + (c.collector_number || ''));
                    const curIll = illSeen.get(kIll);
                    if (!curIll) { illSeen.set(kIll, c); continue; }
                    const lScore = x => (sfLang && x.lang === sfLang) ? 2 : (x.lang === 'en' ? 1 : 0);
                    if (lScore(c) > lScore(curIll)) illSeen.set(kIll, c);
                  }
                  const prints = Array.from(illSeen.values());
                  if (prints.length === 1) {
                    sfHit = prints[0];
                  } else if (prints.length >= 2) {
                    const visMtg = await runVisualArtMatch(
                      args[0],
                      prints.slice(0, 24).map(c => {
                        const im = c.image_uris || (c.card_faces && c.card_faces[0] && c.card_faces[0].image_uris) || {};
                        return { id: c.id, cardObj: c, imgUrl: im.small || im.normal || '' };
                      }).filter(x => x.imgUrl),
                      { x: 0.08, y: 0.12, w: 0.84, h: 0.41 },
                      0.50,
                      0.08,
                      { x: 0.06, y: 0.08, w: 0.88, h: 0.72 }
                    );
                    if (visMtg) { sfHit = visMtg.cand.cardObj; sfHit.__viaVisual = true; }
                  }
                }
                if (sfHit) {
                  const faces = sfHit.card_faces || [{}];
                  const im = sfHit.image_uris || faces[0].image_uris || {};
                  const pr = sfHit.prices || {};
                  const eur = parseFloat(pr.eur) || parseFloat(pr.eur_foil) || 0;
                  nfPush({
                    id: 'sf:' + sfHit.id, tcg: 'MTG', full_name: sfHit.printed_name || sfHit.name || '', set_name: sfHit.set_name || '',
                    visual_match: !!sfHit.__viaVisual,
                    card_num: sfHit.collector_number || '', rarity: sfHit.rarity || '', language: sfHit.lang || 'en',
                    finish: pr.eur_foil && !pr.eur ? 'foil' : 'standard', product_kind: 'card',
                    img: im.normal || im.large || '', image_url: im.normal || im.large || '', remote_id: sfHit.id || '', provider: 'scryfall',
                    price: eur > 0 ? eur : null, effective_price: eur > 0 ? eur : null, source: eur > 0 ? 'Scryfall / Cardmarket (EUR)' : ''
                  }, 7);
                }
              }

              // --- Yu-Gi-Oh! : résolution déterministe par Passcode 8 chiffres (bas gauche) + code set sous-artwork ---
              if (!nfFound && (!detectedUniverse || detectedUniverse === 'Yu-Gi-Oh!') && ygoPasscodes.length) {
                const pc = ygoPasscodes[0];
                const dYgo = (nfLang === 'fr' ? await nfGet(`https://db.ygoprodeck.com/api/v7/cardinfo.php?id=${encodeURIComponent(pc)}&language=fr`) : null)
                  || await nfGet(`https://db.ygoprodeck.com/api/v7/cardinfo.php?id=${encodeURIComponent(pc)}`);
                const yCard = dYgo && Array.isArray(dYgo.data) && dYgo.data[0] ? dYgo.data[0] : null;
                if (yCard) {
                  const sets = Array.isArray(yCard.card_sets) ? yCard.card_sets : [];
                  const matchedSet = explicitCodes.length
                    ? (sets.find(s => s.set_code && explicitCodes.includes(String(s.set_code).toUpperCase())) || sets[0] || {})
                    : (sets[0] || {});
                  const cp = (yCard.card_prices && yCard.card_prices[0]) || {};
                  const eur = parseFloat(cp.cardmarket_price) || 0;
                  const img = ((yCard.card_images && yCard.card_images[0]) || {}).image_url || '';
                  nfPush({
                    id: 'ygo:' + yCard.id + ':' + (matchedSet.set_code || ''),
                    tcg: 'Yu-Gi-Oh!', full_name: yCard.name || '',
                    set_name: matchedSet.set_name || 'Yu-Gi-Oh! TCG',
                    card_num: matchedSet.set_code || pc,
                    rarity: matchedSet.set_rarity || '',
                    language: nfLang === 'fr' ? 'fr' : 'en',
                    finish: 'foil', product_kind: 'card',
                    img, image_url: img, remote_id: String(yCard.id || pc), provider: 'ygoprodeck',
                    price: eur > 0 ? eur : null, effective_price: eur > 0 ? eur : null,
                    source: eur > 0 ? 'YGOPRODeck / Cardmarket (EUR)' : ''
                  }, 8);
                }
              }

              // --- One Piece : code exclusif OPxx-xxx + départage visuel Standard vs Parallel / Alt Art / Manga ---
              if (!nfFound && (!detectedUniverse || detectedUniverse === 'One Piece')) {
                const opExact = explicitCodes.find(c => /^(OP|EB|ST|PRB)\\d{2}-\\d{3}$/.test(c));
                if (opExact) {
                  const opRows = await nfGet(`https://optcgapi.com/api/sets/card/${encodeURIComponent(opExact)}/`);
                  const validOp = Array.isArray(opRows) ? opRows.filter(Boolean) : [];
                  let chosenOp = validOp.length === 1 ? validOp[0] : null;
                  if (!chosenOp && validOp.length >= 2 && args[0] && String(args[0]).startsWith('data:image/')) {
                    const visOp = await runVisualArtMatch(
                      args[0],
                      validOp.map((r, i) => ({ id: `${r.card_set_id || opExact}_${i}`, row: r, imgUrl: r.card_image || '' })).filter(x => x.imgUrl),
                      { x: 0.08, y: 0.08, w: 0.84, h: 0.62 },
                      0.46,
                      0.07
                    );
                    if (visOp) chosenOp = visOp.cand.row;
                  }
                  if (chosenOp) {
                    const nm = String(chosenOp.card_name || '').replace(/\\s*\\([^)]*\\)\\s*$/, '').trim();
                    const usdP = Number(chosenOp.market_price) || Number(chosenOp.inventory_price) || 0;
                    const eurP = usdP > 0 ? Math.round(usdP * 0.92 * 100) / 100 : null;
                    nfPush({
                      id: 'op:' + (chosenOp.card_set_id || opExact),
                      tcg: 'One Piece', full_name: nm || opExact,
                      set_name: chosenOp.set_name || '',
                      card_num: String(chosenOp.card_set_id || opExact).toUpperCase(),
                      rarity: chosenOp.rarity || '',
                      language: detLang || 'en', finish: 'standard', product_kind: 'card',
                      img: chosenOp.card_image || '', image_url: chosenOp.card_image || '',
                      remote_id: String(chosenOp.card_set_id || opExact).toUpperCase(), provider: 'optcgapi',
                      price: eurP, effective_price: eurP, source: eurP ? 'OPTCG (converti EUR)' : ''
                    }, 8);
                  }
                }
              }

              // --- Disney Lorcana : numéro collector (ex: 42/204) + nom + arbitrage visuel Lorcast ---
              if (!nfFound && (!detectedUniverse || detectedUniverse === 'Lorcana') && (querySpec.idWords.length || fracList.length)) {
                const qLc = querySpec.idWords.slice(0, 3).join(' ');
                const numLc = fracList[0] ? normNumPart(fracList[0].split('/')[0]) : '';
                if (qLc) {
                  const dLc = await nfGet(`https://api.lorcast.com/v0/cards/search?q=${encodeURIComponent(qLc)}`);
                  let rowsLc = ((dLc && dLc.results) || []).filter(Boolean);
                  if (numLc) {
                    const exactN = rowsLc.filter(c => normNumPart(c.collector_number) === numLc);
                    if (exactN.length) rowsLc = exactN;
                  }
                  let chosenLc = rowsLc.length === 1 ? rowsLc[0] : null;
                  if (!chosenLc && rowsLc.length >= 2 && args[0] && String(args[0]).startsWith('data:image/')) {
                    const visLc = await runVisualArtMatch(
                      args[0],
                      rowsLc.slice(0, 20).map(c => ({ id: c.id, cObj: c, imgUrl: (c.image_uris && c.image_uris.digital && (c.image_uris.digital.small || c.image_uris.digital.normal)) || '' })).filter(x => x.imgUrl),
                      { x: 0.08, y: 0.08, w: 0.84, h: 0.44 },
                      0.48,
                      0.08,
                      { x: 0.06, y: 0.06, w: 0.88, h: 0.84 }
                    );
                    if (visLc) chosenLc = visLc.cand.cObj;
                  }
                  if (chosenLc) {
                    const im = (chosenLc.image_uris && chosenLc.image_uris.digital) || {};
                    const pr = chosenLc.prices || {};
                    const usdP = parseFloat(pr.usd) || parseFloat(pr.usd_foil) || 0;
                    const eurP = usdP > 0 ? Math.round(usdP * 0.92 * 100) / 100 : null;
                    nfPush({
                      id: 'lc:' + chosenLc.id, tcg: 'Lorcana',
                      full_name: chosenLc.version ? `${chosenLc.name} — ${chosenLc.version}` : (chosenLc.name || ''),
                      set_name: (chosenLc.set && chosenLc.set.name) || 'Disney Lorcana',
                      card_num: chosenLc.collector_number ? String(chosenLc.collector_number) : '',
                      rarity: chosenLc.rarity || '', language: detLang || 'fr', finish: 'standard', product_kind: 'card',
                      img: im.normal || im.large || '', image_url: im.normal || im.large || '',
                      remote_id: chosenLc.id || '', provider: 'lorcast',
                      price: eurP, effective_price: eurP, source: eurP ? 'Lorcast (converti EUR)' : ''
                    }, 7);
                  }
                }
              }

              // --- Digimon : code exact BTxx-xxx / EXxx-xxx + départage visuel Parallel ---
              if (!nfFound && (!detectedUniverse || detectedUniverse === 'Digimon')) {
                const dgExact = explicitCodes.find(c => /^(BT|EX)\d{1,2}-\d{2,3}$/.test(c));
                if (dgExact) {
                  const arrDg = await nfGet(`https://digimoncard.io/api-public/search.php?card=${encodeURIComponent(dgExact)}`);
                  const rowsDg = Array.isArray(arrDg) ? arrDg.filter(Boolean) : [];
                  if (rowsDg.length) {
                    const cDg = rowsDg[0];
                    const imgDg = `https://world.digimoncard.com/images/cardlist/card/${dgExact}.png`;
                    nfPush({
                      id: 'dg:' + dgExact, tcg: 'Digimon', full_name: cDg.name || dgExact,
                      set_name: cDg.series || 'Digimon Card Game', card_num: dgExact,
                      rarity: cDg.cardrarity || '', language: 'en', finish: 'standard', product_kind: 'card',
                      img: imgDg, image_url: imgDg, remote_id: dgExact, provider: 'digimoncard',
                      price: null, effective_price: null, source: ''
                    }, 8);
                  }
                }
              }

              // --- Star Wars: Unlimited : code exact SOR/SHD/TWI/JTL/LOF-xxx ---
              if (!nfFound && (!detectedUniverse || detectedUniverse === 'Star Wars')) {
                const swExact = explicitCodes.find(c => /^(SOR|SHD|TWI|JTL|LOF)-?\d{3}$/.test(c));
                if (swExact) {
                  const cleanSw = swExact.replace('-', '');
                  const setSw = cleanSw.slice(0, 3), numSw = String(parseInt(cleanSw.slice(3), 10));
                  const dSw = await nfGet(`https://api.swu-db.com/cards/${encodeURIComponent(setSw.toLowerCase())}/${encodeURIComponent(numSw)}`);
                  if (dSw && dSw.Name) {
                    const usdSw = parseFloat(dSw.MarketPrice) || 0;
                    const eurSw = usdSw > 0 ? Math.round(usdSw * 0.92 * 100) / 100 : null;
                    nfPush({
                      id: 'swu:' + setSw + '-' + cleanSw.slice(3), tcg: 'Star Wars',
                      full_name: dSw.Subtitle ? `${dSw.Name} — ${dSw.Subtitle}` : dSw.Name,
                      set_name: dSw.Set || setSw, card_num: `${setSw}-${cleanSw.slice(3)}`,
                      rarity: dSw.Rarity || '', language: detLang || 'fr', finish: 'standard', product_kind: 'card',
                      img: dSw.FrontArt || '', image_url: dSw.FrontArt || '', remote_id: `${setSw}-${cleanSw.slice(3)}`, provider: 'swudb',
                      price: eurSw, effective_price: eurSw, source: eurSw ? 'SWU-DB (converti EUR)' : ''
                    }, 8);
                  }
                }
              }

              // --- Hook Palier C (optionnel) : Index visuel 128-dim (Cloudflare Worker + R2/Vectorize) ---
              // Calcule exactement le même vecteur 128-dim L2 que `build_visual_index.py` (~500 octets envoyés au lieu d'un JPEG 300 Ko !)
              if (!nfFound && typeof window.__TCG_VISUAL_INDEX_URL__ === 'string' && window.__TCG_VISUAL_INDEX_URL__.startsWith('https://') && args[0] && String(args[0]).startsWith('data:image/')) {
                try {
                  const computeClientVisualVector128 = async (photoUrl, uName, cbBox) => {
                    const im = await new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = photoUrl; });
                    const pw = im.naturalWidth || im.width, ph = im.naturalHeight || im.height;
                    const baseBox = (uName === 'MTG') ? { x: 0.08, y: 0.11, w: 0.84, h: 0.43 } : (uName === 'One Piece' ? { x: 0.07, y: 0.07, w: 0.86, h: 0.62 } : (uName === 'Lorcana' ? { x: 0.07, y: 0.08, w: 0.86, h: 0.46 } : { x: 0.07, y: 0.08, w: 0.86, h: 0.52 }));
                    const cbW = cbBox ? (Number(cbBox.x1) - Number(cbBox.x0)) : 1;
                    const cbH = cbBox ? (Number(cbBox.y1) - Number(cbBox.y0)) : 1;
                    const useCb = Boolean(cbBox && cbW >= 0.35 && cbH >= 0.35 && (cbW * cbH) < 0.88);
                    const bx = useCb
                      ? { x: Number(cbBox.x0) + baseBox.x * cbW, y: Number(cbBox.y0) + baseBox.y * cbH, w: baseBox.w * cbW, h: baseBox.h * cbH }
                      : baseBox;
                    const sx = Math.max(0, Math.round(bx.x * pw)), sy = Math.max(0, Math.round(bx.y * ph));
                    const sw = Math.max(8, Math.min(pw - sx, Math.round(bx.w * pw))), sh = Math.max(8, Math.min(ph - sy, Math.round(bx.h * ph)));
                    const sampleGrid = (sz) => {
                      const cv = document.createElement('canvas'); cv.width = sz; cv.height = sz;
                      const c2 = cv.getContext('2d', { willReadFrequently: true });
                      c2.drawImage(im, sx, sy, sw, sh, 0, 0, sz, sz);
                      const d = c2.getImageData(0, 0, sz, sz).data;
                      cv.width = 0; cv.height = 0;
                      return d;
                    };
                    const zNorm = (arr, valid, minStd) => {
                      let sum = 0, cnt = 0;
                      for (let i = 0; i < arr.length; i++) if (valid[i]) { sum += arr[i]; cnt++; }
                      if (!cnt) return new Float32Array(arr.length);
                      const mean = sum / cnt;
                      let v2 = 0;
                      const out = new Float32Array(arr.length);
                      for (let i = 0; i < arr.length; i++) if (valid[i]) { const dv = arr[i] - mean; out[i] = dv; v2 += dv * dv; }
                      const sd = Math.max(minStd || 1, Math.sqrt(v2 / cnt) || 1);
                      let l2 = 0;
                      for (let i = 0; i < arr.length; i++) if (valid[i]) { out[i] /= sd; l2 += out[i] * out[i]; }
                      const invL2 = 1 / (Math.sqrt(l2) || 1);
                      for (let i = 0; i < arr.length; i++) out[i] *= invL2;
                      return out;
                    };
                    // 1) HOG-lite 2x2x8 sur 32x32
                    const d32 = sampleGrid(32);
                    const lum32 = new Float32Array(1024);
                    for (let i = 0; i < 1024; i++) lum32[i] = 0.2126 * d32[i * 4] + 0.7152 * d32[i * 4 + 1] + 0.0722 * d32[i * 4 + 2];
                    const hog = new Float32Array(32);
                    for (let y = 1; y < 31; y++) {
                      const qy = y < 16 ? 0 : 1, row = y * 32;
                      for (let x = 1; x < 31; x++) {
                        const k = row + x;
                        if (lum32[k] >= 246) continue;
                        const gx = lum32[k + 1] - lum32[k - 1], gy = lum32[k + 32] - lum32[k - 32];
                        const mag = Math.hypot(gx, gy);
                        if (mag < 1e-3) continue;
                        let ang = Math.atan2(gy, gx);
                        if (ang < 0) ang += Math.PI;
                        const bin = Math.min(7, Math.floor((ang / Math.PI) * 8));
                        const qx = x < 16 ? 0 : 1;
                        hog[(qy * 2 + qx) * 8 + bin] += mag;
                      }
                    }
                    let hL2 = 0; for (let i = 0; i < 32; i++) hL2 += hog[i] * hog[i];
                    const invH = 1 / (Math.sqrt(hL2) || 1);
                    for (let i = 0; i < 32; i++) hog[i] *= invH;
                    // 2) Luminance 8x8
                    const d8 = sampleGrid(8);
                    const lum8 = new Float32Array(64), val8 = new Uint8Array(64);
                    for (let i = 0; i < 64; i++) {
                      const l = 0.2126 * d8[i * 4] + 0.7152 * d8[i * 4 + 1] + 0.0722 * d8[i * 4 + 2];
                      lum8[i] = l; val8[i] = l < 246 ? 1 : 0;
                    }
                    const zL8 = zNorm(lum8, val8, 1);
                    // 3) Chrominance RG & YB 4x4
                    const d4 = sampleGrid(4);
                    const rg4 = new Float32Array(16), yb4 = new Float32Array(16), val4 = new Uint8Array(16);
                    for (let i = 0; i < 16; i++) {
                      const r = d4[i * 4], g = d4[i * 4 + 1], b = d4[i * 4 + 2];
                      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                      rg4[i] = r - g; yb4[i] = 0.5 * (r + g) - b; val4[i] = l < 246 ? 1 : 0;
                    }
                    const zRG4 = zNorm(rg4, val4, 14), zYB4 = zNorm(yb4, val4, 14);
                    const wL = Math.sqrt(0.55), wRG = Math.sqrt(0.16), wYB = Math.sqrt(0.14), wH = Math.sqrt(0.15);
                    const vec = new Array(128);
                    let tot2 = 0;
                    for (let i = 0; i < 64; i++) { const v = zL8[i] * wL; vec[i] = v; tot2 += v * v; }
                    for (let i = 0; i < 16; i++) { const v = zRG4[i] * wRG; vec[64 + i] = v; tot2 += v * v; }
                    for (let i = 0; i < 16; i++) { const v = zYB4[i] * wYB; vec[80 + i] = v; tot2 += v * v; }
                    for (let i = 0; i < 32; i++) { const v = hog[i] * wH; vec[96 + i] = v; tot2 += v * v; }
                    const invTot = 1 / (Math.sqrt(tot2) || 1);
                    for (let i = 0; i < 128; i++) vec[i] = Math.round(vec[i] * invTot * 10000) / 10000;
                    return vec;
                  };
                  const vec128 = await computeClientVisualVector128(args[0], detectedUniverse || 'Pokemon', ocrMeta && ocrMeta.cardBox ? ocrMeta.cardBox : null);
                  const vResp = await fetch(window.__TCG_VISUAL_INDEX_URL__, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                    body: JSON.stringify({ vec128, universe: detectedUniverse || 'Pokemon', ocr_title: primaryTitleStr || '', codes: explicitCodes }),
                    signal: nfSig
                  });
                  if (vResp && vResp.ok) {
                    const vData = await vResp.json();
                    if (vData && vData.best && Number(vData.confidence || 0) >= 0.74) {
                      nfPush(Object.assign({ visual_match: true, visual_score: Number(vData.confidence) }, vData.best), 9);
                    }
                  }
                } catch (e) {}
              }
            } catch (e) {}
          }

          // 3. Fusion & décision finale ultra-honnête (Zéro faux personnage, Zéro faux prix d'une autre édition)
          const allEvaluated = [...onlineEvaluated, ...localEvaluated].sort((a, b) => b.score - a.score);

          // Départage par numéro approché : l'OCR perd ou ajoute souvent UN chiffre (« 9/11 » pour 9/111, « 99/165 » pour 199/165).
          // Si un seul candidat au nom validé a un numéro à une erreur près d'une lecture, c'est lui.
          if (!isManualQuery && allEvaluated.length && !(allEvaluated[0].hasStrongNumberProof && !allEvaluated[0].mechConflict)) {
            const normFrac = nfNormFrac, lev1 = nfLev1, rdNorm = nfReadings;
            if (rdNorm.length) {
              const near = allEvaluated.filter(ev => {
                const cn = normFrac(ev.card && ev.card.card_num);
                return cn && ev.nameValid && rdNorm.some(r => lev1(r, cn));
              });
              const nearKeys = new Set(near.map(ev => `${normMob(ev.card.set_name)}|${normMob(ev.card.card_num)}`));
              if (near.length && nearKeys.size === 1) {
                near[0].hasStrongNumberProof = true;
                near[0].mechConflict = false;
                near[0].numberConflict = false;
                near[0].editionHintMissing = false;
                near[0].score += 120;
                allEvaluated.sort((a, b) => b.score - a.score);
              }
            }
          }
          const elapsedMob = Math.max(12, Math.round(performance.now() - tMob0));

          if (!allEvaluated.length) {
            return {
              best: null,
              expected_card: null,
              detected_card: null,
              card_mismatch: false,
              mismatch_reason: '',
              candidates: [],
              queries: primaryTitleStr ? [primaryTitleStr] : [],
              method: 'Aucune correspondance fiable — saisie manuelle proposée',
              scan_details: {
                identification_mode: 'unidentified',
                method: 'Aucune correspondance fiable',
                ocr_ran: Boolean(titleSourceList.length || explicitCodes.length || fracList.length),
                ocr_lines: (ocrMeta.rawPreviewLines || titleSourceList).slice(0, 4),
                detected_codes: explicitCodes,
                detected_numbers: fracList,
                detected_universe: detectedUniverse,
                detected_language: detLang,
                detected_finish: detFinish,
                detected_variant: detFinish === 'full_art' ? 'Full-Art / SIR' : 'Standard',
                card_mismatch: false,
                matched_query: primaryTitleStr,
                candidate_count: 0,
                elapsed_ms: elapsedMob
              }
            };
          }

          // Doctrine zéro faux positif : un match purement visuel ne coiffe jamais une preuve numérique exacte.
          const idxStrongProof = allEvaluated.findIndex(x => x.hasStrongNumberProof && !x.visualOnly);
          if (idxStrongProof > 0 && allEvaluated.slice(0, idxStrongProof).some(x => x.visualOnly)) {
            const strongEv = allEvaluated.splice(idxStrongProof, 1)[0];
            allEvaluated.unshift(strongEv);
          }
          const topEv = allEvaluated[0];
          // Plusieurs éditions distinctes existent-elles dans les candidats validés ?
          const distinctEditions = new Set(allEvaluated.slice(0, 6).map(x => `${x.card.tcg}|${normMob(x.card.set_name)}|${normMob(x.card.card_num)}`));
          const multipleUniverses = new Set(allEvaluated.slice(0, 5).map(x => x.card.tcg).filter(Boolean));

          // Couverture réciproque du nom : une confirmation sans preuve numérique exige que la
          // majorité des mots identitaires du candidat soit couverte par la requête — sinon un
          // homophone partiel ('gamin' ~ 'gaming') confirmerait une carte étrangère.
          const topSpecCov = parseNameSpec(topEv.card.full_name);
          let candCoverRatio = 1;
          if (topSpecCov.idWords.length && querySpec.idWords.length) {
            let mcCov = 0;
            for (const cwCov of topSpecCov.idWords) {
              if (querySpec.idWords.some(qwCov => wordMatchesWithAlias(cwCov, qwCov))) mcCov++;
            }
            candCoverRatio = mcCov / topSpecCov.idWords.length;
          }
          // L'édition exacte est-elle prouvée sans ambiguïté ?
          const isExactEditionConfirmed = Boolean(
            isManualQuery ||
            (topEv.hasStrongNumberProof && !topEv.mechConflict && !topEv.editionHintMissing) ||
            (distinctEditions.size === 1 && multipleUniverses.size === 1 && allEvaluated.length >= 2 && !topEv.numberConflict && !topEv.mechConflict && !topEv.editionHintMissing && candCoverRatio >= 0.6)
          );

          // Preuve visuelle décisive : le visuel ne peut confirmer que s'il n'existe AUCUNE lecture
          // numérique (rien à contredire) et si sa marge sur la meilleure édition rivale est large.
          const numEvidence = fracList.length > 0 || explicitCodes.length > 0 || Boolean(standaloneNum);
          const topKey = `${normMob(topEv.card.set_name)}|${normMob(topEv.card.card_num)}`;
          const bestRival = allEvaluated.slice(1).find(x => `${normMob(x.card.set_name)}|${normMob(x.card.card_num)}` !== topKey);
          const visualDecisive = Boolean(
            topEv.visualOnly && !numEvidence && bestRival &&
            topEv.score >= 100 && (topEv.score - bestRival.score) >= 40 && topEv.score >= bestRival.score * 1.6
          );

          if (!isExactEditionConfirmed && !visualDecisive) {
            // Le nom est reconnu (ex: "Pikachu EX"), MAIS l'édition exacte (ex: "30 ans" ou sans numéro lisible parmi 10 Pikachu ex)
            // n'est PAS prouvée -> INTERDICTION d'afficher le prix d'une autre édition !
            const safeCandidates = allEvaluated.slice(0, 7).map(ev => {
              const cCopy = Object.assign({}, ev.card);
              const realP = cCopy.effective_price ?? cCopy.price ?? null;
              if (realP != null) cCopy._confirmedPrice = realP;
              return cCopy;
            });
            const displayTitle = (ocrMeta.primaryTitle && ocrMeta.primaryTitle.length >= 2) ? ocrMeta.primaryTitle : topEv.card.full_name;
            const edLabel = editionHints.length
              ? `Édition ${editionHints[0]} (à confirmer)`
              : `Plusieurs éditions trouvées (${safeCandidates.length}) — choisissez la vôtre`;
            const partialCard = {
              tcg: detectedUniverse || topEv.card.tcg || 'Pokemon',
              full_name: displayTitle,
              set_name: edLabel,
              card_num: explicitCodes[0] || fracList[0] || '',
              rarity: detFinish === 'full_art' ? 'Full-Art / SIR' : 'À confirmer',
              language: detLang || topEv.card.language || 'fr',
              finish: detFinish,
              product_kind: 'card',
              img: '',
              price: null,
              effective_price: null,
              price_unverified: true
            };
            return {
              best: partialCard,
              expected_card: null,
              detected_card: partialCard,
              card_mismatch: false,
              mismatch_reason: '',
              candidates: [partialCard, ...safeCandidates].slice(0, 8),
              queries: primaryTitleStr ? [primaryTitleStr] : [],
              method: `Nom reconnu (« ${displayTitle} ») — sélectionnez l’édition exacte pour afficher sa cote`,
              scan_details: {
                identification_mode: 'partial_edition',
                method: 'Nom reconnu · Édition à confirmer',
                ocr_ran: true,
                ocr_lines: (ocrMeta.rawPreviewLines || titleSourceList).slice(0, 4),
                detected_codes: explicitCodes,
                detected_numbers: fracList,
                detected_universe: partialCard.tcg,
                detected_language: partialCard.language,
                detected_finish: detFinish,
                detected_variant: partialCard.rarity,
                card_mismatch: false,
                matched_query: primaryTitleStr,
                candidate_count: safeCandidates.length,
                elapsed_ms: elapsedMob
              }
            };
          }

          // Un match purement visuel est affiché honnêtement : identification par l'illustration, à vérifier — jamais « confirmée ».
          if (topEv.visualOnly) {
            const visCard = Object.assign({}, topEv.card, { identification_failed: false, price_unverified: false });
            const visCands = [visCard, ...allEvaluated.slice(1, 8).map(x => x.card)];
            return {
              best: visCard,
              expected_card: null,
              detected_card: visCard,
              card_mismatch: false,
              mismatch_reason: '',
              candidates: visCands,
              queries: primaryTitleStr ? [primaryTitleStr] : [],
              method: 'Identifiée par l’illustration — vérifiez le numéro',
              scan_details: {
                identification_mode: 'visual_verified',
                method: 'Identifiée par l’illustration — vérifiez le numéro',
                ocr_ran: true,
                ocr_lines: (ocrMeta.rawPreviewLines || titleSourceList).slice(0, 4),
                detected_codes: explicitCodes,
                detected_numbers: fracList,
                detected_universe: detectedUniverse || visCard.tcg,
                detected_language: detLang,
                detected_finish: detFinish,
                card_mismatch: false,
                matched_query: primaryTitleStr,
                candidate_count: visCands.length,
                elapsed_ms: elapsedMob
              }
            };
          }
          const provNames = { tcgdex: 'TCGdex + Cardmarket', scryfall: 'Scryfall / Cardmarket', ygoprodeck: 'YGOPRODeck / Cardmarket', optcgapi: 'OPTCG', lorcast: 'Lorcast', swudb: 'SWU-DB', digimoncard: 'DigimonCard', riftscribe: 'RiftScribe' };
          const bestCard = Object.assign({}, topEv.card, { identification_failed: false, price_unverified: false });
          const candsFinal = [bestCard, ...allEvaluated.slice(1, 8).map(x => x.card)];
          const fromOnline = onlineEvaluated.includes(topEv);
          const provLbl = fromOnline && provNames[bestCard.provider] ? provNames[bestCard.provider] : 'Index embarqué 12 univers';
          return {
            best: bestCard,
            expected_card: null,
            detected_card: bestCard,
            card_mismatch: false,
            mismatch_reason: '',
            candidates: candsFinal,
            queries: primaryTitleStr ? [primaryTitleStr] : [],
            method: `Identité exacte confirmée (${provLbl})`,
            scan_details: {
              identification_mode: fromOnline ? 'online_verified' : 'mobile_verified',
              method: `Identité confirmée · ${provLbl}`,
              ocr_ran: true,
              ocr_lines: (ocrMeta.rawPreviewLines || titleSourceList).slice(0, 4),
              detected_codes: explicitCodes,
              detected_numbers: fracList,
              detected_universe: bestCard.tcg || detectedUniverse,
              detected_language: bestCard.language || detLang,
              detected_finish: bestCard.finish || detFinish,
              detected_variant: bestCard.rarity || 'Standard',
              card_mismatch: false,
              matched_query: primaryTitleStr,
              candidate_count: candsFinal.length,
              elapsed_ms: elapsedMob
            }
          };
        }
        if (m === 'shopping_links') {
          return { links: (typeof window.buildVerifiedShopLinks === 'function') ? window.buildVerifiedShopLinks(args[0]) : [] };
        }
        if (m === 'get_potential_explain') {
          const item = (typeof args[0] === 'object' && args[0]) ? args[0] : (st.items.find(c => c.entry_id === Number(args[0])) || {});
          const p = item.potential_index || {};
          const rule = deriveMobileMultiYearRule(item);
          const rawPot = p.potential ?? p.potential_1y;
          const hasPot = rawPot != null && Number.isFinite(Number(rawPot));
          const potNum = hasPot ? Number(rawPot) : 0;
          const tPts = hasPot ? Math.round(potNum * 0.45 * 10) / 10 : 0;
          const mPts = hasPot ? Math.round(potNum * 0.25 * 10) / 10 : 0;
          const vPts = hasPot ? Math.round(potNum * 0.15 * 10) / 10 : 0;
          const rPts = hasPot ? Math.round((potNum - tPts - mPts - vPts) * 10) / 10 : 0;
          const conv = Number(p.conviction || 0);
          const confLvl = conv >= 75 ? 'solide' : (conv >= 55 ? 'correct' : 'fragile');
          const curPx = Number(item.effective_price ?? item.price ?? 0);
          const tgtPx = Number(p.target_eur ?? p.target ?? 0);
          return {
            horizon: args[1] || '1y',
            potential: p.potential ?? null,
            net_potential: p.net_potential ?? null,
            tier: p.tier || 'Signal exploratoire',
            confidence: confLvl,
            factors: hasPot ? [
              { key: 'tendance_historique', label: 'Tendance historique des prix', points: tPts, detail: p.asset_lifecycle_label || rule.regime_label || 'Tendance observée par cohorte d’âge.' },
              { key: 'equilibre_rappel', label: 'Rappel vers le prix médian', points: mPts, detail: (curPx > 0 && tgtPx > 0) ? `Cote ${curPx.toFixed(2).replace('.', ',')} € vs repère tendanciel ${tgtPx.toFixed(2).replace('.', ',')} €.` : 'Écart observé par rapport à la médiane multi-sources.' },
              { key: 'regime_volatilite_amortissement', label: 'Régime de volatilité & amortissement', points: vPts, detail: conv > 0 ? `Densité ${conv}/100 · amortissement prudent appliqué.` : 'Amortissement statistique selon la volatilité récente.' },
              { key: 'accord_sources_ou_scelle', label: 'Accord des sources & profil de rareté', points: rPts, detail: item.product_kind === 'sealed' ? 'Produit scellé · décote de réimpression intégrée.' : 'Convergence des cotes et profil de rareté.' }
            ] : [
              { key: 'tendance_historique', label: 'Tendance historique des prix', points: 0, detail: rule.rule_statement },
              { key: 'equilibre_rappel', label: 'Rappel vers le prix médian', points: 0, detail: 'Calcul local hors-ligne sans série serveur.' },
              { key: 'regime_volatilite_amortissement', label: 'Régime de volatilité & amortissement', points: 0, detail: 'Aucune extrapolation sans ≥ 20 relevés sur 90 jours.' },
              { key: 'accord_sources_ou_scelle', label: 'Accord des sources & profil de rareté', points: 0, detail: 'Simple observation descriptive.' }
            ],
            reliability: { n: conv > 0 ? conv : 0, total_evaluated: conv > 0 ? 100 : 0, message: conv > 0 ? `Indice observé sur référentiel mobile (densité ${conv}/100)` : 'Hors-ligne : aide théorique sans garantie' },
            multi_year_rule: rule,
            is_theoretical: true,
            guaranteed: false,
            disclaimer: THEO_DISCLAIMER
          };
        }
        if (m === 'start_market') {
          const universe = args[0] || 'Global';
          const scope = args[1] || 'market';
          const kind = args[2] || 'card';
          const minP = args[8] != null && args[8] !== '' ? Number(args[8]) : null;
          const maxP = args[9] != null && args[9] !== '' ? Number(args[9]) : null;
          const horizon = args[10] || '1y';
          let candidates = [];
          if (scope === 'collection' && typeof window.buildCollectionMarketRows === 'function') {
            candidates = window.buildCollectionMarketRows(st.items || [], universe, kind, minP, maxP, horizon);
          } else if (typeof window.buildCuratedMarketRows === 'function') {
            candidates = window.buildCuratedMarketRows(universe, kind, minP, maxP, horizon);
          }
          window.__mobJobRes = {
            done: true,
            result: {
              examined: candidates.length,
              deep_total: candidates.length,
              verified: candidates.length,
              candidates,
              is_theoretical: true,
              guaranteed: false,
              theoretical_disclaimer: THEO_DISCLAIMER,
              history_notice: scope === 'collection'
                ? 'Analyse instantanée de votre classeur mobile (séries suivies & indicateurs exploratoires).'
                : 'Séries vérifiées disponibles hors-ligne sur mobile (12 univers TCG).'
            }
          };
          return 'mob_market_1';
        }
        if (m === 'start_editions') {
          window.__mobJobRes = { done: true, result: { editions: [] } };
          return 'mob_editions_1';
        }
        if (m === 'start_edition') {
          const [edTcgRaw, edGidRaw, edKindRaw, edNameArg, edCodeArg] = args;
          const edTcg = String(edTcgRaw || 'Pokemon');
          const edGid = String(edGidRaw || '').trim();
          const edKind = String(edKindRaw || 'card');
          const normEd = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
          const byGame = Array.isArray(window.COMPLETE_EDITIONS_BY_GAME) ? window.COMPLETE_EDITIONS_BY_GAME : [];
          const edMeta = byGame.find(e => e && e.game === edTcg && (
            (edGid && String(e.group_id || '') === edGid) ||
            (edNameArg && normEd(e.name) === normEd(edNameArg))
          )) || null;
          const edName = String(edNameArg || edMeta?.name || edGid || '').trim();
          const edCode = String(edCodeArg || edMeta?.code || '').trim();
          let edPath = String(edMeta?.tcgdex_path || '').trim();
          if (!edPath && edTcg === 'Pokemon' && typeof window.inferTcgdexPathForEdition === 'function') {
            edPath = window.inferTcgdexPathForEdition(edTcg, edName, edCode, '');
          }
          let edCards = [];
          if (edTcg === 'Pokemon') {
            let setId = edGid.startsWith('TCGDEX-') ? edGid.slice(7) : (edPath ? edPath.split('/').pop() : '');
            if (!setId) {
              try {
                if (!window.__tcgdexSetsIdx) {
                  const rSets = await fetch('https://api.tcgdex.net/v2/fr/sets');
                  window.__tcgdexSetsIdx = rSets.ok ? await rSets.json() : [];
                  if (!Array.isArray(window.__tcgdexSetsIdx) || !window.__tcgdexSetsIdx.length) {
                    const rEn = await fetch('https://api.tcgdex.net/v2/en/sets');
                    window.__tcgdexSetsIdx = rEn.ok ? await rEn.json() : [];
                  }
                }
                const codeLow = edCode.toLowerCase().replace(/[^a-z0-9.]/g, '');
                const nameN = normEd(edName);
                const hit = (window.__tcgdexSetsIdx || []).find(s =>
                  (codeLow && String(s.id || '').toLowerCase() === codeLow) ||
                  (nameN && (normEd(s.name) === nameN || (nameN.length >= 4 && normEd(s.name).includes(nameN))))
                );
                if (hit && hit.id) setId = String(hit.id);
              } catch (e) {}
            }
            if (setId) {
              for (const lg of ['fr', 'en']) {
                try {
                  const resp = await fetch(`https://api.tcgdex.net/v2/${lg}/sets/${encodeURIComponent(setId)}`);
                  if (resp.ok) {
                    const j = await resp.json();
                    const totalN = Number(j?.cardCount?.official || j?.cardCount?.total || (j?.cards || []).length || 0);
                    if (Array.isArray(j?.cards) && j.cards.length) {
                      edCards = j.cards.map(c => {
                        const rawBase = String(c.image || '').trim();
                        const imgUrl = rawBase ? `${rawBase}/high.webp` : '';
                        const lid = String(c.localId || '');
                        return {
                          tcg: 'Pokemon',
                          full_name: c.name || `Carte #${lid}`,
                          set_name: j.name || edName || setId,
                          card_num: totalN > 0 && /^\\d+$/.test(lid) ? `${lid}/${totalN}` : lid,
                          rarity: 'Archive',
                          language: lg,
                          finish: 'standard',
                          product_kind: 'card',
                          img: imgUrl,
                          image_url: imgUrl,
                          remote_id: c.id || '',
                          provider: 'tcgdex'
                        };
                      });
                      break;
                    }
                  }
                } catch (e) {}
              }
            }
          } else if (edTcg === 'One Piece') {
            const mOp = `${edCode} ${edName}`.toUpperCase().match(/(OP|EB|PRB|ST)-?(\\d{2})/);
            if (mOp) {
              const opCompact = `${mOp[1]}${mOp[2]}`;
              const opDash = `${mOp[1]}-${mOp[2]}`;
              try {
                const resp = await fetch(`https://optcgapi.com/api/sets/card/${encodeURIComponent(opDash)}/`);
                if (resp.ok) {
                  const rows = await resp.json();
                  if (Array.isArray(rows) && rows.length) {
                    const seenOp = new Set();
                    edCards = rows.filter(r => {
                      const cid = String(r?.card_set_id || r?.card_id || '').trim();
                      if (!cid || seenOp.has(cid)) return false;
                      seenOp.add(cid);
                      return true;
                    }).map(r => {
                      const cid = String(r.card_set_id || r.card_id || '').trim();
                      const px = Number(r.market_price || r.inventory_price || 0) || null;
                      const cdnImg = `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/one-piece/${opCompact}/${cid}_EN.webp`;
                      return {
                        tcg: 'One Piece',
                        full_name: r.card_name || cid,
                        set_name: edName || opDash,
                        card_num: cid,
                        rarity: r.rarity || 'Card',
                        language: 'en',
                        finish: 'standard',
                        product_kind: 'card',
                        price: px,
                        effective_price: px,
                        img: cdnImg,
                        image_url: cdnImg,
                        provider: 'optcgapi'
                      };
                    });
                  }
                }
              } catch (e) {}
            }
          } else if (edTcg === 'Yu-Gi-Oh!') {
            const cleanYgoSet = edName.replace(/\\s*\\([^)]+\\)\\s*$/, '').trim();
            if (cleanYgoSet) {
              try {
                const resp = await fetch(`https://db.ygoprodeck.com/api/v7/cardinfo.php?cardset=${encodeURIComponent(cleanYgoSet)}`);
                if (resp.ok) {
                  const j = await resp.json();
                  if (Array.isArray(j?.data) && j.data.length) {
                    edCards = j.data.slice(0, 260).map((c, idx) => {
                      const imgUrl = c?.card_images?.[0]?.image_url_small || c?.card_images?.[0]?.image_url || '';
                      const setObj = (c.card_sets || []).find(cs => normEd(cs.set_name).includes(normEd(cleanYgoSet))) || (c.card_sets || [])[0] || {};
                      const px = Number(c?.card_prices?.[0]?.cardmarket_price || setObj.set_price || 0) || null;
                      return {
                        tcg: 'Yu-Gi-Oh!',
                        full_name: c.name || `Carte #${idx + 1}`,
                        set_name: edName,
                        card_num: setObj.set_code || String(c.id || idx + 1),
                        rarity: setObj.set_rarity || c.type || 'Card',
                        language: 'en',
                        finish: 'standard',
                        product_kind: 'card',
                        price: px,
                        effective_price: px,
                        img: imgUrl,
                        image_url: imgUrl,
                        provider: 'ygoprodeck'
                      };
                    });
                  }
                }
              } catch (e) {}
            }
          } else if (edTcg === 'MTG' && edCode) {
            try {
              const resp = await fetch(`https://api.scryfall.com/cards/search?order=set&q=e%3A${encodeURIComponent(edCode.toLowerCase())}`);
              if (resp.ok) {
                const j = await resp.json();
                if (Array.isArray(j?.data) && j.data.length) {
                  edCards = j.data.slice(0, 320).map(c => {
                    const imgUrl = c?.image_uris?.normal || c?.card_faces?.[0]?.image_uris?.normal || '';
                    const px = Number(c?.prices?.eur || c?.prices?.usd || 0) || null;
                    return {
                      tcg: 'MTG',
                      full_name: c.name || '',
                      set_name: c.set_name || edName,
                      card_num: c.collector_number || '',
                      rarity: c.rarity || 'Card',
                      language: 'en',
                      finish: 'standard',
                      product_kind: 'card',
                      price: px,
                      effective_price: px,
                      img: imgUrl,
                      image_url: imgUrl,
                      provider: 'scryfall'
                    };
                  });
                }
              }
            } catch (e) {}
          }
          if (!edCards.length) {
            if (!__snapCache) {
              try { const r = await fetch('./catalog_snapshot_store.json'); __snapCache = await r.json(); __mergeMeasuredInto(__snapCache); } catch(e) { __snapCache = { cards: [] }; }
            }
            const nameNorm = normEd(edName);
            const gidNorm = normEd(edGid);
            const curatedPool = (typeof window.buildCuratedMarketRows === 'function')
              ? window.buildCuratedMarketRows(edTcg || 'Global', edKind === 'all' ? 'all' : edKind, null, null, '1y').map(r => r.card)
              : [];
            const snapPool = (__snapCache && Array.isArray(__snapCache.cards)) ? __snapCache.cards : [];
            const mergedFb = [...curatedPool, ...snapPool];
            const seenFb = new Set();
            edCards = mergedFb.filter(c => {
              if (!c || (edTcg && c.tcg && c.tcg !== edTcg)) return false;
              const sn = normEd(c.set_name || '');
              const ok = (nameNorm && sn && (sn === nameNorm || (nameNorm.length >= 4 && (sn.includes(nameNorm) || nameNorm.includes(sn)))))
                || (gidNorm && (sn.includes(gidNorm) || normEd(c.tcgdex_path || '').includes(gidNorm)));
              if (!ok) return false;
              const dk = `${normEd(c.full_name)}|${String(c.card_num || '').toLowerCase()}`;
              if (seenFb.has(dk)) return false;
              seenFb.add(dk);
              return true;
            });
          }
          window.__mobJobRes = { done: true, result: { cards: edCards, examined: edCards.length, total: edCards.length } };
          return 'mob_edition_1';
        }
        if (m === 'poll_job') {
          return window.__mobJobRes || { done: true, result: { collection: buildSnap(st) }, states: { mobile: 'Prêt' } };
        }
        if (m === 'autocomplete_search' || m === 'fast_card_lookup' || m === 'start_search' || m === 'search_cards' || m === 'catalogue_cards') {
          if (!__snapCache) {
            try { const r = await fetch('./catalog_snapshot_store.json'); __snapCache = await r.json(); __mergeMeasuredInto(__snapCache); } catch(e) { __snapCache = { cards: [] }; }
          }
          const scoreFn = typeof window.smartMatchScore === 'function'
            ? window.smartMatchScore
            : ((h, q) => String(h || '').toLowerCase().includes(String(q || '').toLowerCase()) ? 50 : 0);
          const curatedRows = typeof window.buildCuratedMarketRows === 'function'
            ? window.buildCuratedMarketRows('Global', 'all', null, null, '1y').map(r => Object.assign({}, r.card, { effective_price: r.current_eur, potential_index: r }))
            : [];
          const fullPool = [...(st.items || []), ...curatedRows, ...(__snapCache.cards || [])];
          const dedup = new Map();
          fullPool.forEach(c => {
            if (!c) return;
            const k = `${c.tcg || 'Pokemon'}|${String(c.full_name || '').toLowerCase()}|${String(c.card_num || '').toLowerCase()}|${c.product_kind || 'card'}`;
            if (!dedup.has(k)) dedup.set(k, Object.assign({}, c));
          });
          const allCards = Array.from(dedup.values());
          if (m === 'fast_card_lookup') {
            const q = String(args[0] || '').trim();
            if (q.length < 2) return [];
            return allCards
              .map(c => ({ sc: scoreFn(`${c.tcg || ''} ${c.full_name || ''} ${c.set_name || ''} ${c.card_num || ''} ${c.rarity || ''}`, q), c }))
              .filter(x => x.sc > 0)
              .sort((a, b) => b.sc - a.sc)
              .slice(0, 12)
              .map(x => x.c);
          }
          if (m === 'autocomplete_search') {
            const [univ, qRaw, kind] = args;
            const q = String(qRaw || '').trim();
            if (q.length < 2) return [];
            return allCards
              .filter(c => (!univ || univ === 'Global' || c.tcg === univ) && (!kind || kind === 'all' || (c.product_kind || 'card') === kind))
              .map(c => ({ sc: scoreFn(`${c.tcg || ''} ${c.full_name || ''} ${c.set_name || ''} ${c.card_num || ''} ${c.rarity || ''}`, q), c }))
              .filter(x => x.sc > 0)
              .sort((a, b) => b.sc - a.sc)
              .slice(0, 8)
              .map(({ c }) => ({
                full_name: c.full_name || '', set_name: c.set_name || '', card_num: c.card_num || '',
                tcg: c.tcg || 'Pokemon', product_kind: c.product_kind || 'card', query: c.full_name || ''
              }));
          }
          if (m === 'start_search') {
            const [univ, qRaw, _pg, ed, kind] = args;
            const q = String(qRaw || '').trim();
            const matched = allCards
              .filter(c => (!univ || univ === 'Global' || c.tcg === univ) && (!kind || kind === 'all' || (c.product_kind || 'card') === kind) && (!ed || scoreFn(c.set_name || '', ed) > 0))
              .map(c => ({ sc: q ? scoreFn(`${c.tcg || ''} ${c.full_name || ''} ${c.set_name || ''} ${c.card_num || ''} ${c.rarity || ''}`, q) : 10, c }))
              .filter(x => x.sc > 0)
              .sort((a, b) => b.sc - a.sc)
              .slice(0, 40)
              .map(x => x.c);
            window.__mobJobRes = {
              done: true,
              cards: matched,
              states: { 'Index Embarqué 12 Univers': `${matched.length} résultat(s)` }
            };
            return 'mob_search_1';
          }
          const cards = allCards.slice(0, 60);
          return m === 'catalogue_cards' ? { cards, total: cards.length, has_more: false } : cards;
        }
        // Clé de regroupement produit (miroir de groupWatchTargets côté UI) :
        // le quota gratuit compte des produits surveillés, pas des URLs individuelles.
        const wGroupKey = (t) => t.release_key
          ? 'rel:' + t.release_key + '|' + String(t.name || '').trim().toLowerCase()
          : 'free:' + String(t.tcg || '') + '|' + String(t.name || '').trim().toLowerCase();

        if (m === 'get_watch_overview' || m.endsWith('_watch_config') || m.endsWith('_watch_target') || m === 'watch_release_bundle' || m === 'toggle_watch_target' || m === 'check_watch_target_now' || m.endsWith('_watch_event') || m === 'export_watch_ics' || m === 'mark_watch_alerts_read' || m === 'test_watch_push' || m === 'sync_price_target_alerts' || m === 'open_watch_url') {
          const curProf = st.profiles.find(p => p.profile_id === st.active_profile_id) || st.profiles[0];
          const pid = curProf.profile_id || 'default';
          const meta = window.__WATCH_STATIC_META__ || { curated_sites: [], msrp_benchmarks: [], tactics_guide: { checklist: [], tips: [] }, release_radar: [], release_radar_verified_on: '' };
          if (!st.watch) st.watch = {};
          if (!st.watch[pid]) {
            st.watch[pid] = {
              config: { profile_id: pid, enabled: true, default_interval_sec: 300, strict_20pct_only: true, strict_curated_sites: false, push_provider: 'local', ntfy_topic: '', ntfy_server: 'https://ntfy.sh', webhook_url: '', pushover_user: '', has_pushover_token: false, browser_notify: true, sound_alert: true },
              targets: [], events: [], alerts: [], next_w_id: 1
            };
          }
          const w = st.watch[pid];
          const buildWatchOv = () => ({
            config: w.config,
            targets: w.targets,
            events: w.events,
            alerts: w.alerts.slice(0, 50),
            unread_count: w.alerts.filter(a => !a.read).length,
            curated_sites: meta.curated_sites || [],
            watch_rules: meta.watch_rules || {},
            msrp_benchmarks: meta.msrp_benchmarks || [],
            tactics_guide: meta.tactics_guide || { checklist: [], tips: [] },
            release_radar: meta.release_radar || [],
            release_radar_verified_on: meta.release_radar_verified_on || ''
          });
          if (m === 'get_watch_overview') return buildWatchOv();
          if (m === 'save_watch_config') {
            const c = Object.assign({}, w.config, args[0] || {});
            c.default_interval_sec = Math.max(120, Math.min(86400, Number(c.default_interval_sec || 300)));
            if (c.pushover_token) { c.has_pushover_token = true; }
            w.config = c; saveState(st); return w.config;
          }
          if (m === 'watch_release_bundle') {
            const b = Object.assign({}, args[0] || {});
            const tpls = meta.auto_search_templates || {};
            const siteById = Object.fromEntries((meta.curated_sites || []).map(s => [s.id, s]));
            const cleanQ = String(b.search_query || b.name || 'TCG').replace(/\\([^)]*\\)/g, ' ').split('—')[0].replace(/[–—:]/g, ' ').replace(/\\s+/g, ' ').trim();
            const qEnc = encodeURIComponent(cleanQ || 'TCG');
            const qPath = encodeURIComponent((cleanQ || 'tcg').toLowerCase().replace(/\\s+/g, '-'));
            const tcgName = b.tcg || 'Pokemon';
            let sids = Array.isArray(b.site_ids) ? b.site_ids.filter(id => tpls[id]) : [];
            if (!sids.length) {
              sids = Object.keys(tpls).filter(id => tpls[id].tcgs.includes('all') || tpls[id].tcgs.includes(tcgName)).slice(0, 6);
            }
            const msrp = Number(b.msrp_eur || 0);
            if (!(msrp > 0)) throw new Error('Prix Public Conseillé (PPC) invalide.');
            const cap = Math.round(msrp * 120) / 100;
            const maxP = w.config.strict_20pct_only ? Math.min(cap, Number(b.max_price_eur || cap)) : Number(b.max_price_eur || cap);
            const relKey = String(b.release_key || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80);
            const kindVal = (b.kind === 'preorder' || b.kind === 'ticket') ? b.kind : 'preorder';
            const intervalSec = Math.max(120, Number(b.interval_sec || 300));
            // Quota gratuit par produit regroupé : tout le bundle multi-boutiques compte pour 1.
            const proOkB = !!(window.TCGPro && typeof window.TCGPro.hasPro === 'function' && window.TCGPro.hasPro());
            if (!proOkB) {
              const maxFreeB = (window.TCGPro && window.TCGPro.FREE_ALERT_LIMIT) || 2;
              const gKeys = new Set(w.targets.filter(x => x.active).map(wGroupKey));
              const bKey = 'rel:' + relKey + '|' + String(b.name || cleanQ).trim().toLowerCase();
              if (!gKeys.has(bKey) && gKeys.size >= maxFreeB) {
                throw new Error('Version gratuite : ' + maxFreeB + ' produits surveillés maximum. Passez au Forfait « Archiviste Pro » (1,00 €/mois) pour des alertes illimitées.');
              }
            }
            sids.forEach(sid => {
              const u = String(tpls[sid].tpl || '').replace('{q}', qEnc).replace('{q_path}', qPath);
              if (!u.startsWith('https://')) return;
              const sObj = siteById[sid];
              const idx = w.targets.findIndex(x => (relKey && x.release_key === relKey && x.site_id === sid) || x.url === u);
              const entry = {
                id: idx >= 0 ? w.targets[idx].id : w.next_w_id++,
                name: b.name || cleanQ, tcg: tcgName, kind: kindVal,
                url: u, site_id: sid, site_name: sObj ? sObj.name : sid,
                msrp_eur: msrp, cap_20_eur: cap, max_price_eur: maxP,
                interval_sec: intervalSec, active: true, status: 'en_attente',
                release_key: relKey,
                site_limited: !!(wSiteRule(u) && wSiteRule(u).expect === 'low'),
                last_price_eur: null, last_message: 'Prêt · 1er contrôle automatique à venir.',
                last_checked_at: '', created_at: new Date().toISOString()
              };
              if (idx >= 0) w.targets[idx] = Object.assign({}, w.targets[idx], entry);
              else w.targets.unshift(entry);
            });
            saveState(st); return buildWatchOv();
          }
          if (m === 'save_watch_target') {
            const t = Object.assign({}, args[0] || {});
            const u = String(t.url || '').trim();
            if (!u.startsWith('https://')) throw new Error('Seules les URLs HTTPS sécurisées sont autorisées.');
            const msrp = Number(t.msrp_eur || 0);
            if (!(msrp > 0)) throw new Error('Prix Public Conseillé (PPC) invalide.');
            const cap = Math.round(msrp * 120) / 100;
            const maxP = w.config.strict_20pct_only ? Math.min(cap, Number(t.max_price_eur || cap)) : Number(t.max_price_eur || cap);
            const relKey = String(t.release_key || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80);
            const kindVal = (t.kind === 'preorder' || t.kind === 'ticket') ? t.kind : 'product';
            const sRule = wSiteRule(u);
            const sLimited = !!(sRule && sRule.expect === 'low');
            const proOk = !!(window.TCGPro && typeof window.TCGPro.hasPro === 'function' && window.TCGPro.hasPro());
            if (!proOk) {
              const maxFree = (window.TCGPro && window.TCGPro.FREE_ALERT_LIMIT) || 2;
              const groupKeys = new Set(w.targets.filter(x => x.active).map(wGroupKey));
              const newKey = relKey
                ? 'rel:' + relKey + '|' + String(t.name || 'Article').trim().toLowerCase()
                : 'free:' + String(t.tcg || 'Pokemon') + '|' + String(t.name || 'Article').trim().toLowerCase();
              if (!groupKeys.has(newKey) && groupKeys.size >= maxFree) throw new Error('Version gratuite : ' + maxFree + ' produits surveillés maximum. Passez au Forfait « Archiviste Pro » (1,00 €/mois) pour des alertes illimitées.');
            }
            w.targets.unshift({
              id: w.next_w_id++, name: t.name || 'Article', tcg: t.tcg || 'Pokemon', kind: kindVal,
              url: u, site_name: (new URL(u)).hostname, msrp_eur: msrp, cap_20_eur: cap, max_price_eur: maxP,
              interval_sec: Math.max(120, Number(t.interval_sec || 300)), active: true, status: 'en_attente',
              release_key: relKey, site_limited: sLimited,
              last_price_eur: null,
              last_message: sLimited
                ? String(sRule.note || 'Protection forte — surveillance automatique incertaine.')
                : 'Prêt — appuyez sur « Ouvrir pour payer » ou configurez ntfy pour les alertes mobile.',
              last_checked_at: '', created_at: new Date().toISOString()
            });
            saveState(st); return buildWatchOv();
          }
          if (m === 'delete_watch_target') { w.targets = w.targets.filter(x => x.id !== Number(args[0])); saveState(st); return buildWatchOv(); }
          if (m === 'toggle_watch_target') { const tgt = w.targets.find(x => x.id === Number(args[0])); if (tgt) tgt.active = Boolean(args[1]); saveState(st); return buildWatchOv(); }
          if (m === 'check_watch_target_now') {
            const tgt = w.targets.find(x => x.id === Number(args[0]));
            if (!tgt) throw new Error('Surveillance introuvable.');
            const url = String(tgt.url || '');
            if (!url.startsWith('https://')) throw new Error('Seules les URL HTTPS publiques sont surveillées.');
            const nowMs = Date.now();
            const nowSec = nowMs / 1000;
            if (Number(tgt.backoff_until || 0) > nowSec) {
              return { outcome: tgt.status || 'en_attente', alerted: false, skipped: 'backoff', parsed: { message: tgt.last_message || '' }, overview: buildWatchOv() };
            }
            // Cooldown 45 s par domaine pour ne pas marteler un même site
            let dom = '';
            try { dom = new URL(url).hostname; } catch (e) { dom = url; }
            w._poll = w._poll || {};
            const lastDom = Number((w._poll.domains || {})[dom] || 0);
            if (nowSec - lastDom < 45) {
              return { outcome: tgt.status || 'en_attente', alerted: false, skipped: 'domain_cooldown', parsed: { message: tgt.last_message || '' }, overview: buildWatchOv() };
            }
            (w._poll.domains = w._poll.domains || {})[dom] = nowSec;
            try {
              // Escalade : direct → reader (r.jina.ai) → proxy (allorigins).
              // On change de stratégie si la page est protégée ou illisible
              // (JS-shell SPA, challenge anti-bot). La dernière pageée fait foi.
              const strategies = wFetchStrategies(url);
              let page = null, parsed = null, viaUsed = 'direct', lastNetErr = null;
              for (let si = 0; si < strategies.length; si++) {
                const strat = strategies[si];
                const etagCapable = strat.via === 'direct' || strat.via === 'worker';
                try {
                  const p = await wFetchPage(strat.url, etagCapable ? (tgt.etag || '') : '', etagCapable ? (tgt.last_modified || '') : '', strat.via);
                  if (etagCapable && p.status === 304) {
                    tgt.last_checked_at = new Date().toISOString();
                    tgt.error_count = 0; tgt.backoff_until = 0;
                    saveState(st);
                    return { outcome: tgt.status || 'inchangé', alerted: false, parsed: { message: 'Page inchangée (304).' }, overview: buildWatchOv() };
                  }
                  if (p.status !== 200 || !p.html || String(p.html).length < 50) continue;
                  const parseUrl = strat.via === 'worker' ? url : (etagCapable ? (p.url || url) : url);
                  const cand = wParseProductPage(p.html, parseUrl, tgt.msrp_eur, tgt.max_price_eur, (w.config || {}).strict_20pct_only !== false, p.status, tgt.name || '');
                  page = p; parsed = cand; viaUsed = strat.via;
                  // Statuts « concluants » : on s'arrête. Sinon on tente la stratégie suivante.
                  const inconclusive = (cand.status === 'protection_detectee' || cand.status === 'indetermine');
                  if (!inconclusive || si === strategies.length - 1) break;
                } catch (e2) { lastNetErr = e2; }
              }
              if (!parsed) throw lastNetErr || new Error("Aucune stratégie de récupération n'a abouti.");
              tgt.last_via = viaUsed;
              const sRule = wSiteRule(url);
              tgt.site_limited = !!(sRule && sRule.expect === 'low');
              const prevStatus = tgt.status || 'en_attente';
              const prevPriceEur = Number(tgt.last_price_eur || 0);
              const nowStr = new Date().toISOString();
              tgt.status = parsed.status;
              tgt.last_price_eur = parsed.price_eur;
              tgt.last_seller = parsed.seller || '';
              tgt.last_message = parsed.message;
              tgt.last_checked_at = nowStr;
              const etagCapableStored = viaUsed === 'direct' || viaUsed === 'worker';
              tgt.etag = etagCapableStored ? (page.etag || '') : '';
              tgt.last_modified = etagCapableStored ? (page.last_modified || '') : '';
              tgt.error_count = parsed.needs_backoff ? (Number(tgt.error_count || 0) + 1) : 0;
              tgt.backoff_until = parsed.needs_backoff
                ? nowSec + Math.min(1800, 600 * Math.pow(2, Math.min(2, Math.max(0, tgt.error_count - 1))))
                : 0;
              let alerted = false;
              const isPre = parsed.status === 'precommande_ok_prix_valide';
              if (parsed.should_alert) {
                const lastAlert = tgt.last_alert_at ? Date.parse(tgt.last_alert_at) : 0;
                // Baisse de prix réelle : déroge à l'anti-rebond pour prévenir vite.
                const newPriceNum = Number(parsed.price_eur || 0);
                const priceDrop = newPriceNum > 0 && prevPriceEur > 0 && newPriceNum < prevPriceEur - 0.009;
                // Anti-rebond 20 min : un statut qui clignote ne re-notifie pas.
                const withinRebound = lastAlert && (nowMs - lastAlert) < 1200000;
                if ((prevStatus !== parsed.status || !lastAlert || priceDrop) && (!withinRebound || priceDrop)) {
                  alerted = true;
                  tgt.last_alert_at = nowStr;
                  const prefix = isPre ? 'PRÉCOMMANDE ≤ +20%' : 'STOCK ≤ +20%';
                  w.alerts.unshift({
                    id: w.next_w_id++, kind: isPre ? 'preorder' : 'stock',
                    title: `${prefix} : ${tgt.name || 'Article'}`,
                    message: String(parsed.message || ''),
                    url: tgt.url || '', price_eur: parsed.price_eur, msrp_eur: tgt.msrp_eur,
                    read: false, created_at: nowStr
                  });
                }
              }
              saveState(st);
              return { outcome: parsed.status, alerted, parsed, overview: buildWatchOv() };
            } catch (e) {
              const errs = Number(tgt.error_count || 0) + 1;
              tgt.status = 'erreur_reseau';
              tgt.last_message = 'Erreur réseau : ' + String((e && e.message) || e).slice(0, 180);
              tgt.last_checked_at = new Date().toISOString();
              tgt.error_count = errs;
              tgt.backoff_until = nowSec + Math.min(1800, 300 * Math.pow(2, Math.min(3, errs - 1)));
              saveState(st);
              return { outcome: 'erreur_reseau', alerted: false, parsed: { message: tgt.last_message }, overview: buildWatchOv() };
            }
          }
          if (m === 'save_watch_event') {
            const ev = Object.assign({}, args[0] || {});
            if (!ev.title || !ev.event_at) throw new Error('Titre et date requis.');
            if (ev.url && !String(ev.url).startsWith('https://')) throw new Error('URL HTTPS uniquement.');
            const relKey = String(ev.release_key || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80);
            const existingIdx = relKey ? w.events.findIndex(x => x.release_key === relKey) : -1;
            const payload = {
              title: ev.title, event_type: ev.event_type || 'release', tcg: ev.tcg || 'Pokemon',
              site_name: ev.site_name || '', url: ev.url || '', event_at: ev.event_at,
              remind_offsets: ev.remind_offsets || '1440,60,15,5', notes: ev.notes || '',
              release_key: relKey, active: true
            };
            if (existingIdx >= 0) {
              w.events[existingIdx] = Object.assign({}, w.events[existingIdx], payload);
            } else {
              w.events.push(Object.assign({ id: w.next_w_id++ }, payload));
            }
            saveState(st); return buildWatchOv();
          }
          if (m === 'delete_watch_event') { w.events = w.events.filter(x => x.id !== Number(args[0])); saveState(st); return buildWatchOv(); }
          if (m === 'export_watch_ics') {
            const list = args[0] != null ? w.events.filter(x => x.id === Number(args[0])) : w.events;
            const fmtD = d => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
            const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TCG Quant//Surveillance Drops//FR'];
            list.forEach(ev => {
              const dt = new Date(ev.event_at); if (isNaN(dt.getTime())) return;
              const dtEnd = new Date(dt.getTime() + 1800000);
              out.push('BEGIN:VEVENT', `UID:tcgmob-${ev.id}@tcg-quant.app`, `DTSTAMP:${fmtD(new Date())}`, `DTSTART:${fmtD(dt)}`, `DTEND:${fmtD(dtEnd)}`, `SUMMARY:[TCG] ${ev.title}`);
              if (ev.url) out.push(`URL:${ev.url}`);
              out.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${ev.title}`, 'TRIGGER:-PT15M', 'END:VALARM', 'END:VEVENT');
            });
            out.push('END:VCALENDAR');
            return out.join('\\r\\n') + '\\r\\n';
          }
          if (m === 'mark_watch_alerts_read') { w.alerts.forEach(a => { a.read = true; }); saveState(st); return buildWatchOv(); }
          if (m === 'sync_price_target_alerts') {
            let created = 0, dirty = false;
            const createdAlerts = [];
            (st.items || []).forEach(c => {
              if (!c || (c.record_kind !== 'watch' && c.status !== 'watch')) return;
              const tp = Number(c.target_price || 0);
              if (!(tp > 0)) { if (c.target_alerted) { c.target_alerted = false; dirty = true; } return; }
              const cur = Number(c.effective_price ?? c.price ?? 0) || 0;
              if (!(cur > 0)) return;
              if (cur <= tp) {
                if (!c.target_alerted) {
                  c.target_alerted = true;
                  c.target_alert_price = cur;
                  dirty = true;
                  const createdAlert = {
                    id: w.next_w_id++, kind: 'price_target',
                    title: `Objectif prix atteint — ${c.full_name || 'Carte'}`,
                    message: `La cote de « ${c.full_name || 'cette carte'} » est passée à ${cur.toFixed(2).replace('.', ',')} € (cible ${tp.toFixed(2).replace('.', ',')} €).`,
                    url: '', read: false,
                    card_entry_id: c.entry_id || null,
                    created_at: new Date().toISOString()
                  };
                  w.alerts.unshift(createdAlert);
                  createdAlerts.push(createdAlert);
                  created++;
                }
              } else if (cur > tp * 1.08) {
                if (c.target_alerted) { c.target_alerted = false; c.target_alert_price = null; dirty = true; }
              }
            });
            if (dirty) saveState(st);
            return { created, alerts: createdAlerts, overview: buildWatchOv() };
          }
          if (m === 'test_watch_push') {
            const a = { id: w.next_w_id++, kind: 'test', title: 'Test Alerte TCG Quant (<= +20% PPC)', message: 'Notification mobile opérationnelle.', url: 'https://www.smythstoys.com/fr/fr-fr', read: false, created_at: new Date().toISOString() };
            w.alerts.unshift(a); saveState(st);
            return { ok: true, provider: w.config.push_provider || 'local', detail: a.message, overview: buildWatchOv() };
          }
          if (m === 'open_watch_url') {
            const u = String(args[0] || '').trim();
            if (!u.startsWith('https://')) throw new Error('Lien HTTPS uniquement.');
            await wOpenExternal(u);
            return { open_in_browser: true, url: u };
          }
        }
        if (m === 'open_shop' || m === 'open_external') {
          return wOpenExternal(args[0]);
        }
        return {};
      }
    })
  };
})();
</script>
"""


_COPYRIGHT_BANNER_HTML = (
    '<!-- Copyright (c) 2026 TCG Quant. Code propriétaire protégé — reproduction, décompilation ou redistribution interdite. -->\n'
)
_HARDEN_META_AND_CSS = (
    '<meta name="copyright" content="Copyright (c) 2026 TCG Quant. Tous droits réservés.">\n'
    '<meta name="robots" content="noindex,nofollow">\n'
    '<meta name="referrer" content="no-referrer">\n'
    '<meta http-equiv="Content-Security-Policy" content="default-src \'self\' https://localhost capacitor://localhost data: blob:; img-src \'self\' https: data: blob: https://localhost capacitor://localhost; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; connect-src \'self\' https: https://localhost https://accounts.google.com https://api.frankfurter.dev https://api.tcgdex.net https://assets.tcgdex.net https://api.magicthegathering.io https://db.ygoprodeck.com https://optcgapi.com https://api.scryfall.com https://api.lorcast.com https://api.swu-db.com https://digimoncard.io https://riftscribe.gg;">\n'
    '<style id="tcg-mobile-hardening">'
    'body{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}'
    'input,textarea,select,[contenteditable="true"]{-webkit-user-select:text;user-select:text;-webkit-touch-callout:default}'
    '#topLegalColophon .flex{display:none}'
    '.cercle-preset-chip{min-height:38px !important}'
    '</style>\n'
)


_EXTERNAL_IMG_CDN_RE = re.compile(
    r"""(['"`])https?://(?:tcgplayer-cdn\.tcgplayer\.com|product-images\.tcgplayer\.com|images\.ygoprodeck\.com|images\.pokemontcg\.io|assets\.tcgdex\.net|cards\.scryfall\.io|api\.scryfall\.com/cards|cdn\.swu-db\.com|api\.swu-db\.com/cards|www\.altered\.gg/cards|world\.digimoncard\.com/images|en\.onepiece-cardgame\.com/images|limitlesstcg\.nyc3\.cdn\.digitaloceanspaces\.com|cards\.lorcast\.io|img\.altered-db\.com)[^'"`]*\1""",
    re.I,
)


def harden_mobile_bundle(html: str) -> str:
    """Compacte et protège le bundle WebView mobile sans altérer les visuels HTTPS des cartes."""
    # Conserve les URLs HTTPS officielles de cartes (_MKT_ROWS / TCGdex / TCGplayer / etc.) pour l'affichage Android/iOS.
    # Supprime les commentaires HTML statiques hors <script>/<style> uniquement.
    parts = re.split(r'(<script\b[^>]*>.*?</script>|<style\b[^>]*>.*?</style>)', html, flags=re.S | re.I)
    cleaned = []
    for idx, chunk in enumerate(parts):
        if idx % 2 == 0:
            chunk = re.sub(r'<!--(?!\s*\[).*?-->', '', chunk, flags=re.S)
            chunk = re.sub(r'[ \t]+\n', '\n', chunk)
            chunk = re.sub(r'\n{2,}', '\n', chunk)
        else:
            if chunk.lower().startswith('<script'):
                lines_out = []
                for ln in chunk.splitlines():
                    st_ln = ln.lstrip(' \t')
                    if st_ln.startswith('//'):
                        continue
                    lines_out.append(st_ln if st_ln else '')
                chunk = '\n'.join(ln for ln in lines_out if ln != '')
            chunk = re.sub(r'\n{2,}', '\n', chunk)
        cleaned.append(chunk)
    out = ''.join(cleaned)
    if '</head>' in out:
        out = out.replace('</head>', _HARDEN_META_AND_CSS + '</head>', 1)
    return _COPYRIGHT_BANNER_HTML + out


def build():
    www_dir = ROOT / 'mobile_store' / 'www'
    www_dir.mkdir(parents=True, exist_ok=True)

    html = (ROOT / 'tcg_ui.html').read_text(encoding='utf-8')
    watch_meta_json = json.dumps({
        'curated_sites': CURATED_MSRP_SITES,
        'watch_rules': WATCH_SITE_RULES,
        'auto_search_templates': AUTO_SEARCH_STORE_TEMPLATES,
        'msrp_benchmarks': MSRP_BENCHMARKS,
        'tactics_guide': DROP_TACTICS_GUIDE,
        'release_radar': RELEASE_RADAR_PUBLIC,
        'release_radar_verified_on': RADAR_VERIFIED_ON,
    }, ensure_ascii=False).replace('</', '<\\/')
    watch_meta_script = f'<script>window.__WATCH_STATIC_META__ = {watch_meta_json};</script>\n'
    # URL du snapshot de prix mesurés quotidien (GitHub Pages / R2) — mobile_store/measured_snapshot_url.txt
    snap_url = ''
    url_file = ROOT / 'mobile_store' / 'measured_snapshot_url.txt'
    if url_file.is_file():
        snap_url = url_file.read_text(encoding='utf-8').strip()
    if snap_url.startswith('https://'):
        watch_meta_script += f'<script>window.__TCG_R2_SNAPSHOT_URL__ = {json.dumps(snap_url)};</script>\n'
    # Index des extensions Pokémon (total officiel + abréviation imprimée) pour l'identification « numéro d'abord » du scanner
    set_index_file = ROOT / 'mobile_store' / 'pokemon_set_index.json'
    if set_index_file.is_file():
        set_index_json = json.dumps(json.loads(set_index_file.read_text(encoding='utf-8')), ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
        watch_meta_script += f'<script>window.__TCG_PK_SETS__ = {set_index_json};</script>\n'
    # Dictionnaire complet optionnel des 1 025 Pokémon FR<->EN (généré via build_pokemon_aliases.py)
    pk_alias_file = ROOT / 'mobile_store' / 'pokemon_fr_en_full.json'
    if pk_alias_file.is_file():
        pk_alias_json = json.dumps(json.loads(pk_alias_file.read_text(encoding='utf-8')), ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
        watch_meta_script += f'<script>window.__TCG_PK_ALIASES__ = {pk_alias_json};</script>\n'
    # Endpoint optionnel d'index visuel Palier C (Cloudflare Worker / Vectorize)
    vis_url_file = ROOT / 'mobile_store' / 'visual_index_url.txt'
    if vis_url_file.is_file():
        vis_url = vis_url_file.read_text(encoding='utf-8').strip()
        if vis_url.startswith('https://'):
            watch_meta_script += f'<script>window.__TCG_VISUAL_INDEX_URL__ = {json.dumps(vis_url)};</script>\n'
    # Endpoint optionnel de résolveur unifié multi-univers Palier 4 (Cloudflare Worker /resolve)
    uni_url_file = ROOT / 'mobile_store' / 'unified_resolver_url.txt'
    if uni_url_file.is_file():
        uni_url = uni_url_file.read_text(encoding='utf-8').strip()
        if uni_url.startswith('https://'):
            watch_meta_script += f'<script>window.__TCG_UNIFIED_RESOLVER_URL__ = {json.dumps(uni_url)};</script>\n'
    # URL du catalogue hors-ligne IndexedDB (R2 / GitHub Pages) — mobile_store/offline_catalog_url.txt
    cat_url = ''
    cat_file = ROOT / 'mobile_store' / 'offline_catalog_url.txt'
    if cat_file.is_file():
        cat_url = cat_file.read_text(encoding='utf-8').strip()
    if cat_url.startswith('https://'):
        watch_meta_script += f'<script>window.__TCG_OFFLINE_CATALOG_URL__ = {json.dumps(cat_url)};</script>\n'
    # Injecte le shim mobile AVANT le script principal de tcg_ui.html pour éviter tout fetch('/api/...') sur Capacitor.
    if '</head>' in html:
        html = html.replace('</head>', watch_meta_script + MOBILE_BRIDGE_SHIM + '\n</head>', 1)
    scripts = []
    # Modules JS externalises dans www/ : le WebView met en cache le bytecode V8 compile des scripts
    # externes (les scripts inline sont reparses a chaque demarrage a froid). Meme ordre exact,
    # synchrones (ni defer ni async) donc semantique d execution identique a l inline, avant V11_UI_PATCH.
    # Fichier manquant ou contenu binaire = echec du build (un bundle incomplet ne doit pas exister).
    for js_name in ('tcg_perf_cache.js', 'tcg_design_system.js', 'tcg_pdf.js', 'tcg_sealed.js', 'tcg_scan.js', 'tcg_grading.js', 'tcg_grading_bench.js', 'tcg_seller_card.js', 'tcg_watch.js', 'tcg_trade.js', 'tcg_collection.js'):
        p = ROOT / js_name
        if not p.is_file():
            raise FileNotFoundError(f'module JS requis absent : {js_name}')
        content = p.read_text(encoding='utf-8')
        if '\x00' in content or len(content) < 1000:
            raise ValueError(f'{js_name} : contenu inattendu (tronque ou binaire)')
        (www_dir / js_name).write_text(content, encoding='utf-8')
        scripts.append(f'<script src="./{js_name}"></script>')
    scripts.append(V11_UI_PATCH)

    if '</body>' in html:
        if '</head>' not in html:
            scripts.insert(0, watch_meta_script + MOBILE_BRIDGE_SHIM)
        html = html.replace('</body>', '\n'.join(scripts) + '\n</body>', 1)

    html = harden_mobile_bundle(html)

    forbidden = re.compile(r'\b(' + 'P' + 'SA|B' + 'GS|C' + 'GC|P' + 'CA' + r')\b', re.I)
    if forbidden.search(html):
        raise RuntimeError('Marque tierce détectée dans le bundle mobile.')

    (www_dir / 'index.html').write_text(html, encoding='utf-8')

    directory = Directory(ROOT / 'mobile_store', store_safe_mode=True)
    snap_path = www_dir / 'catalog_snapshot_store.json'
    snap_info = directory.export_store_snapshot(snap_path, include_external_images=False)
    # Enrichit le snapshot mobile Store-safe avec les 160+ références curées multi-univers (sans aucun hotlink d'image)
    snap_data = json.loads(snap_path.read_text(encoding='utf-8'))
    existing_keys = {
        f"{c.get('tcg')}|{str(c.get('full_name','')).lower()}|{str(c.get('card_num','')).lower()}"
        for c in snap_data.get('cards', [])
    }
    for idx, raw in enumerate(ApiBridge._CURATED_MARKET_SERIES):
        key = f"{raw['tcg']}|{raw['full_name'].lower()}|{raw['card_num'].lower()}"
        if key in existing_keys:
            continue
        existing_keys.add(key)
        snap_data['cards'].append({
            'snapshot_id': f'curated_{idx}',
            'tcg': raw['tcg'],
            'full_name': raw['full_name'],
            'set_name': raw['set_name'],
            'card_num': raw['card_num'],
            'rarity': raw['rarity'],
            'language': raw['language'],
            'finish': raw['finish'],
            'product_kind': raw['product_kind'],
            'price': raw['cur_eur'],
            'img': '',
            'image_url': '',
            'image_urls': [],
            'image_mode': 'local_svg_and_user_scans',
        })
    snap_data['cards_count'] = len(snap_data['cards'])
    snap_path.write_text(json.dumps(snap_data, ensure_ascii=False, indent=2), encoding='utf-8')
    return {
        'index_bytes': (www_dir / 'index.html').stat().st_size,
        'snapshot_cards': snap_data['cards_count'],
        'www_dir': str(www_dir),
    }


if __name__ == '__main__':
    print(json.dumps(build(), ensure_ascii=False))
