/*
 TCG Quant V5 — tcg_perf_cache.js : Couche Performance, Cache & Fiabilité « App Payante » (Option A).
 Module 100 % autonome (zéro dépendance externe, zéro modification intrusive du résolveur) :
 1) Cache FX USD->EUR (24 h RAM + localStorage) : supprime 1 appel HTTPS inutile à chaque scan.
 2) Cache API LRU+TTL (RAM L1 + IndexedDB L2) : accélère les re-scans et protège contre les rate-limits des API publiques.
 3) Stockage Miniatures sur IndexedDB (+ migration douce depuis localStorage) : évite le crash QuotaExceededError après ~50 cartes.
 4) Index Inversé Hors-Ligne O(1) (Local-First) : recherche sub-5 ms sur 10 000+ cartes en mode avion (brocante/salon).
 5) Télémétrie locale privée p50/p95 (`window.TCGPerf`) : mesure la latence réelle par étape sur appareil.
*/
(function (root) {
  'use strict';

  const DB_NAME = 'tcg_quant_perf_v1';
  const DB_VER = 1;
  const STORES = {
    API: 'api_cache',
    THUMBS: 'scan_thumbs',
    CATALOG: 'offline_catalog'
  };
  const LEGACY_THUMB_KEY = 'tcg_quant_scan_thumbs_v1';
  const FX_STORAGE_KEY = 'tcg_fx_usd_eur_v1';
  const FX_TTL_MS = 24 * 60 * 60 * 1000;
  const MAX_RAM_API_ENTRIES = 250;
  const MAX_IDB_THUMBS = 2000;

  let dbPromise = null;
  const ramApiCache = new Map();
  let fxMem = null;

  function openPerfDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(resolve => {
      try {
        if (!root.indexedDB) { resolve(null); return; }
        const req = root.indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORES.API)) db.createObjectStore(STORES.API);
          if (!db.objectStoreNames.contains(STORES.THUMBS)) db.createObjectStore(STORES.THUMBS);
          if (!db.objectStoreNames.contains(STORES.CATALOG)) db.createObjectStore(STORES.CATALOG);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function idbGet(storeName, key) {
    const db = await openPerfDb();
    if (!db) return null;
    return await new Promise(resolve => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const rq = tx.objectStore(storeName).get(key);
        rq.onsuccess = () => resolve(rq.result !== undefined ? rq.result : null);
        rq.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }

  async function idbPut(storeName, key, val) {
    const db = await openPerfDb();
    if (!db) return false;
    return await new Promise(resolve => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(val, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }

  async function idbCountAndPrune(storeName, maxItems) {
    const db = await openPerfDb();
    if (!db) return;
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = Number(countReq.result || 0) - maxItems;
        if (excess <= 0) return;
        let removed = 0;
        const curReq = store.openCursor();
        curReq.onsuccess = () => {
          const cur = curReq.result;
          if (cur && removed < excess) {
            cur.delete();
            removed++;
            cur.continue();
          }
        };
      };
    } catch (e) {}
  }

  // ───────────────────────── 1. CACHE FX USD -> EUR (24 h) ─────────────────────────
  async function getUsdToEurRate(fallbackRate) {
    const fb = Number(fallbackRate) > 0 ? Number(fallbackRate) : 0.92;
    const now = Date.now();
    if (fxMem && (now - fxMem.at) < FX_TTL_MS && fxMem.rate > 0) {
      return fxMem.rate;
    }
    try {
      const raw = root.localStorage ? root.localStorage.getItem(FX_STORAGE_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.rate > 0.5 && parsed.rate < 1.5 && (now - Number(parsed.at || 0)) < FX_TTL_MS) {
          fxMem = { rate: Number(parsed.rate), at: Number(parsed.at) };
          return fxMem.rate;
        }
      }
    } catch (e) {}

    try {
      const sig = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(2500) : undefined;
      const resp = await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR', {
        headers: { Accept: 'application/json' },
        signal: sig
      });
      if (resp && resp.ok) {
        const d = await resp.json();
        const r = Number(d && d.rates && d.rates.EUR);
        if (r > 0.5 && r < 1.5) {
          fxMem = { rate: r, at: now };
          try { if (root.localStorage) root.localStorage.setItem(FX_STORAGE_KEY, JSON.stringify(fxMem)); } catch (e) {}
          return r;
        }
      }
    } catch (e) {}
    return fxMem ? fxMem.rate : fb;
  }

  // ───────────────────────── 2. CACHE API LRU + TTL (L1 RAM + L2 IDB) ─────────────────────────
  function putRamLru(key, entry) {
    if (ramApiCache.has(key)) ramApiCache.delete(key);
    ramApiCache.set(key, entry);
    if (ramApiCache.size > MAX_RAM_API_ENTRIES) {
      const oldest = ramApiCache.keys().next().value;
      if (oldest !== undefined) ramApiCache.delete(oldest);
    }
  }

  async function fetchJsonCached(url, opts) {
    const o = opts || {};
    const ttlMs = Math.max(10000, Number(o.ttlMs || 30 * 60 * 1000));
    const timeoutMs = Math.max(1200, Number(o.timeoutMs || 4200));
    const now = Date.now();
    const key = String(url || '');
    if (!key) return null;

    // L1 RAM
    const mem = ramApiCache.get(key);
    if (mem && (now - mem.at) < ttlMs) {
      return mem.data;
    }

    // L2 IndexedDB
    const disk = await idbGet(STORES.API, key);
    if (disk && (now - Number(disk.at || 0)) < ttlMs && disk.data != null) {
      putRamLru(key, { at: disk.at, data: disk.data });
      return disk.data;
    }

    // Réseau (avec repli sur valeur périmée en cas de panne 4G / salon)
    try {
      const sig = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(timeoutMs) : undefined;
      const resp = await fetch(key, { headers: { Accept: 'application/json' }, signal: sig });
      if (!resp.ok) return (disk && disk.data) ? disk.data : null;
      const data = await resp.json();
      const entry = { at: now, data };
      putRamLru(key, entry);
      idbPut(STORES.API, key, entry).catch(() => {});
      return data;
    } catch (e) {
      return (disk && disk.data) ? disk.data : null;
    }
  }

  // ───────────────────────── 3. MINIATURES SCAN SUR INDEXEDDB (ZÉRO SATURATION LOCALSTORAGE) ─────────────────────────
  let thumbMigrationDone = false;

  async function migrateLegacyThumbsOnce() {
    if (thumbMigrationDone) return;
    thumbMigrationDone = true;
    try {
      if (!root.localStorage) return;
      const raw = root.localStorage.getItem(LEGACY_THUMB_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return;
      const db = await openPerfDb();
      if (!db) return;
      const entries = Object.entries(obj);
      for (const [eid, b64] of entries) {
        if (eid && typeof b64 === 'string' && b64.length > 0) {
          await idbPut(STORES.THUMBS, String(eid), { at: Date.now(), b64 });
        }
      }
      // Libère immédiatement le quota localStorage critique pour la base utilisateur
      root.localStorage.removeItem(LEGACY_THUMB_KEY);
    } catch (e) {}
  }

  async function saveScanThumbIdb(entryId, b64Raw) {
    const eid = String(Number(entryId) || '');
    if (!eid) return false;
    let b64 = String(b64Raw || '');
    const comma = b64.indexOf(',');
    if (comma >= 0) b64 = b64.slice(comma + 1);
    b64 = b64.replace(/[^A-Za-z0-9+/=]/g, '');
    if (!b64 || b64.length > 160000) return false;
    await migrateLegacyThumbsOnce();
    const ok = await idbPut(STORES.THUMBS, eid, { at: Date.now(), b64 });
    if (ok) {
      idbCountAndPrune(STORES.THUMBS, MAX_IDB_THUMBS);
      return true;
    }
    return false;
  }

  async function getScanThumbIdb(entryId) {
    const eid = String(Number(entryId) || '');
    if (!eid) return null;
    await migrateLegacyThumbsOnce();
    const rec = await idbGet(STORES.THUMBS, eid);
    if (rec && typeof rec.b64 === 'string') return rec.b64;
    // Filet de sécurité si IndexedDB indisponible
    try {
      const raw = root.localStorage ? root.localStorage.getItem(LEGACY_THUMB_KEY) : null;
      if (raw) {
        const map = JSON.parse(raw);
        if (map && map[eid]) return map[eid];
      }
    } catch (e) {}
    return null;
  }

  // ───────────────────────── 4. INDEX INVERSÉ HORS-LIGNE O(1) (LOCAL-FIRST) ─────────────────────────
  const offlineIdx = {
    version: '',
    cards: [],
    byCode: new Map(),     // ex: "OP05-119", "199/165", "LTR-246" -> Card[]
    byNumHead: new Map(),  // ex: "199", "246", "138" -> Card[]
    byWord: new Map()      // ex: "dracaufeu", "ragavan" -> Card[]
  };

  function normKey(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  }

  function pushIdx(map, key, card) {
    if (!key) return;
    let arr = map.get(key);
    if (!arr) {
      arr = [];
      map.set(key, arr);
    }
    if (arr.length < 120) arr.push(card);
  }

  function buildOfflineInvertedIndex(cards, version) {
    offlineIdx.version = String(version || '');
    offlineIdx.cards = Array.isArray(cards) ? cards : [];
    offlineIdx.byCode.clear();
    offlineIdx.byNumHead.clear();
    offlineIdx.byWord.clear();

    for (let i = 0; i < offlineIdx.cards.length; i++) {
      const c = offlineIdx.cards[i];
      if (!c || !c.full_name) continue;
      const numRaw = String(c.card_num || '').trim().toUpperCase();
      if (numRaw) {
        pushIdx(offlineIdx.byCode, numRaw.replace(/\s+/g, ''), c);
        const head = numRaw.split('/')[0].replace(/^0+(\d)/, '$1');
        if (head) pushIdx(offlineIdx.byNumHead, head, c);
      }
      if (c.remote_id) {
        pushIdx(offlineIdx.byCode, String(c.remote_id).trim().toUpperCase().replace(/\s+/g, ''), c);
      }
      const words = normKey(c.full_name).split(/[^a-z0-9]+/).filter(w => w.length >= 3);
      for (let j = 0; j < words.length; j++) {
        pushIdx(offlineIdx.byWord, words[j], c);
      }
    }
    return offlineIdx.cards.length;
  }

  async function initOfflineCatalog(remoteUrl) {
    const cached = await idbGet(STORES.CATALOG, 'main_v1');
    if (cached && Array.isArray(cached.cards) && cached.cards.length) {
      buildOfflineInvertedIndex(cached.cards, cached.version);
    }
    if (typeof remoteUrl === 'string' && remoteUrl.startsWith('https://')) {
      setTimeout(async () => {
        try {
          const resp = await fetch(remoteUrl, { cache: 'no-cache' });
          if (!resp.ok) return;
          const payload = await resp.json();
          if (payload && Array.isArray(payload.cards) && payload.cards.length) {
            const ver = String(payload.version || new Date().toISOString().slice(0, 10));
            if (ver !== offlineIdx.version || !offlineIdx.cards.length) {
              buildOfflineInvertedIndex(payload.cards, ver);
              await idbPut(STORES.CATALOG, 'main_v1', { version: ver, at: Date.now(), cards: payload.cards });
            }
          }
        } catch (e) {}
      }, 2200);
    }
    return offlineIdx.cards.length;
  }

  function lookupOfflineFast(opts) {
    if (!offlineIdx.cards.length) return [];
    const o = opts || {};
    const universe = o.universe ? String(o.universe) : '';
    const codes = Array.isArray(o.codes) ? o.codes : [];
    const numHead = o.numHead ? String(o.numHead).toUpperCase().replace(/^0+(\d)/, '$1') : '';
    const words = normKey(o.query || '').split(/[^a-z0-9]+/).filter(w => w.length >= 3);

    const hits = new Map();
    const addScore = (c, pts) => {
      if (!c) return;
      if (universe && c.tcg && c.tcg !== universe) return;
      hits.set(c, (hits.get(c) || 0) + pts);
    };

    for (const cd of codes) {
      const clean = String(cd || '').toUpperCase().replace(/\s+/g, '');
      const list = offlineIdx.byCode.get(clean);
      if (list) list.forEach(c => addScore(c, 100));
    }
    if (numHead) {
      const list = offlineIdx.byNumHead.get(numHead);
      if (list) list.forEach(c => addScore(c, 45));
    }
    for (const w of words.slice(0, 4)) {
      const list = offlineIdx.byWord.get(w);
      if (list) list.forEach(c => addScore(c, 30));
    }

    return Array.from(hits.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, Number(o.limit || 12))
      .map(([c]) => c);
  }

  // ───────────────────────── 5. TÉLÉMÉTRIE LOCALE P50 / P95 (100 % PRIVÉE) ─────────────────────────
  const PERF_RING_MAX = 50;
  const perfRing = [];

  function startScanTrace(meta) {
    const t0 = performance.now();
    const marks = {};
    return {
      mark(stage) {
        marks[stage] = Math.round(performance.now() - t0);
      },
      finish(outcome, extra) {
        const rec = Object.assign({
          at: new Date().toISOString(),
          total_ms: Math.round(performance.now() - t0),
          outcome: String(outcome || 'unknown'),
          marks
        }, meta || {}, extra || {});
        perfRing.push(rec);
        if (perfRing.length > PERF_RING_MAX) perfRing.shift();
        return rec;
      }
    };
  }

  function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
    return sorted[idx];
  }

  function getPerfStats() {
    if (!perfRing.length) return { count: 0, p50_ms: 0, p95_ms: 0, verified_rate_pct: 0, recent: [] };
    const times = perfRing.map(x => Number(x.total_ms || 0)).sort((a, b) => a - b);
    const okCnt = perfRing.filter(x => x.outcome === 'verified' || x.outcome === 'online_verified' || x.outcome === 'visual_verified').length;
    return {
      count: perfRing.length,
      p50_ms: percentile(times, 0.50),
      p95_ms: percentile(times, 0.95),
      verified_rate_pct: Math.round((okCnt * 1000) / perfRing.length) / 10,
      offline_cards: offlineIdx.cards.length,
      ram_cache_entries: ramApiCache.size,
      recent: perfRing.slice(-10)
    };
  }

  // Préchauffage silencieux au démarrage
  setTimeout(() => {
    migrateLegacyThumbsOnce().catch(() => {});
    if (typeof root.__TCG_OFFLINE_CATALOG_URL__ === 'string' && root.__TCG_OFFLINE_CATALOG_URL__.startsWith('https://')) {
      initOfflineCatalog(root.__TCG_OFFLINE_CATALOG_URL__).catch(() => {});
    } else {
      initOfflineCatalog('').catch(() => {});
    }
  }, 1200);

  // Acces granulaire write-through : l appelant garde sa propre logique reseau/timeout,
  // le cache ne fait que court-circuiter les hits. Clone systematique anti-mutation croisee.
  const cloneJson = v => {
    if (v == null) return v;
    try { return (typeof structuredClone === 'function') ? structuredClone(v) : JSON.parse(JSON.stringify(v)); }
    catch (e) { try { return JSON.parse(JSON.stringify(v)); } catch (e2) { return v; } }
  };

  async function cacheGetJson(url, ttlMs) {
    const key = String(url || '');
    if (!key) return null;
    const now = Date.now();
    const ttl = Math.max(10000, Number(ttlMs || 30 * 60 * 1000));
    const mem = ramApiCache.get(key);
    if (mem && (now - mem.at) < ttl) return cloneJson(mem.data);
    const disk = await idbGet(STORES.API, key);
    if (disk && (now - Number(disk.at || 0)) < ttl && disk.data != null) {
      putRamLru(key, { at: disk.at, data: disk.data });
      return cloneJson(disk.data);
    }
    return null;
  }

  function cachePutJson(url, data) {
    const key = String(url || '');
    if (!key || data == null) return;
    try {
      const entry = { at: Date.now(), data: cloneJson(data) };
      putRamLru(key, entry);
      idbPut(STORES.API, key, entry).catch(() => {});
    } catch (e) {}
  }

  // ───────────────────────── 6. BOÎTE NOIRE TERRAIN (100 % LOCALE) ─────────────────────────
  // Anneau des 30 dernières erreurs JS — aucune donnée ne quitte l'appareil, export manuel
  // uniquement via le bouton « Copier diagnostic terrain » des réglages.
  const ERROR_RING_MAX = 30;
  const errorRing = [];
  try {
    const stored = root.localStorage && root.localStorage.getItem('tcg_js_errors_v1');
    if (stored) {
      const arr = JSON.parse(stored);
      if (Array.isArray(arr)) arr.slice(-10).forEach(e => errorRing.push(e));
    }
  } catch (e) {}

  function pushJsError(entry) {
    try {
      errorRing.push(entry);
      if (errorRing.length > ERROR_RING_MAX) errorRing.shift();
      if (root.localStorage) root.localStorage.setItem('tcg_js_errors_v1', JSON.stringify(errorRing.slice(-10)));
    } catch (e) {}
  }

  if (typeof root.addEventListener === 'function') {
    root.addEventListener('error', ev => {
      pushJsError({
        at: new Date().toISOString(),
        kind: 'error',
        message: String((ev && ev.message) || '').slice(0, 300),
        file: String((ev && ev.filename) || '').split('/').pop().slice(0, 120),
        line: Number((ev && ev.lineno) || 0)
      });
    });
    root.addEventListener('unhandledrejection', ev => {
      pushJsError({
        at: new Date().toISOString(),
        kind: 'unhandledrejection',
        message: String((ev && ev.reason && (ev.reason.message || ev.reason)) || '').slice(0, 300),
        file: '',
        line: 0
      });
    });
  }

  function exportDiagnosticReport() {
    let backend = '';
    try { backend = (root.__TCG_STORE && typeof root.__TCG_STORE.backend === 'function') ? String(root.__TCG_STORE.backend()) : ''; } catch (e) {}
    let calib = null;
    try { calib = (root.TCGGrading && typeof root.TCGGrading.exportCalibrationMetrics === 'function') ? root.TCGGrading.exportCalibrationMetrics() : null; } catch (e) {}
    let stats = null;
    try { stats = getPerfStats(); } catch (e) {}
    return {
      version: 'diag-1.0',
      generated_at: new Date().toISOString(),
      store_backend: backend,
      stats,
      errors: errorRing.slice(),
      grading_calibration: calib
    };
  }

  root.TCGPerf = {
    version: 'perf-5.0-option-a',
    getUsdToEurRate,
    fetchJsonCached,
    cacheGetJson,
    cachePutJson,
    saveScanThumbIdb,
    getScanThumbIdb,
    initOfflineCatalog,
    lookupOfflineFast,
    getOfflineCardsCount: () => offlineIdx.cards.length,
    startScanTrace,
    getStats: getPerfStats,
    exportDiagnosticReport
  };
})(typeof window !== 'undefined' ? window : globalThis);
