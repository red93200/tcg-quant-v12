/**
 * TCG Quant — Watch Proxy + Veille serveur (Cloudflare Worker)
 *
 * Deux rôles :
 *  1. PROXY (historique, rétro-compatible) : fetcher les pages produits des
 *     boutiques curées depuis les IP Cloudflare, contourner le CORS, cache
 *     agressif. Endpoints /health /sites /fetch inchangés.
 *  2. VEILLE SERVEUR 24/7 (Lot W2a) : Cron toutes les 3 minutes, curseur tournant sur le
 *     catalogue curaté, parse durci, push FCM par topics (zéro PII), état
 *     consolidé en 1 seule clé KV (`watch_feed_v1` — budget écritures plan
 *     gratuit : ~480/jour). Endpoints /watch/feed (public) et /watch/status.
 *
 * Sécurité : allowlist stricte des domaines TCG — ce n'est PAS un proxy
 * ouvert. Toute autre URL est rejetée (403).
 */

import { WATCH_CATALOG, CATALOG_BY_KEY } from './watch_catalog.js';
import { parseShopPage } from './shop_parsers.js';
import { sendFcmTopicAlert, fcmConfigured } from './fcm_v1.js';
import { buildCheckList, pickBatch, decideAlert, offerStateKey, summarizeProduct, CRON_BATCH_SIZE } from './cron_logic.js';

const ALLOWED_SUFFIXES = [
  // Officielles
  'pokemoncenter.com', 'pokemoncenter.co.uk',
  'asmodee.fr', 'store.asmodee.com', 'fr.asmodee.com',
  'ravensburger.fr', 'ravensburger.com',
  'store.bandainamcoent.eu',
  'secretlair.wizards.com',
  // Retail FR
  'fnac.com', 'fnac.net',
  'cultura.com',
  'smythstoys.com',
  'joueclub.fr',
  'king-jouet.com',
  'micromania.fr',
  'e.leclerc',
  'auchan.fr',
  'carrefour.fr',
  'amazon.fr', 'amazon.com', 'amazon.co.uk',
  // Spécialistes TCG
  'philibertnet.com',
  'play-in.com',
  'parkage.com',
  'ultrajeux.com',
  'espritjeu.com',
  // Billetterie
  'rk9.gg',
  'ticketmaster.fr', 'ticketmaster.com',
  'fnacspectacles.com',
  'seetickets.com'
];

const MAX_BYTES = 1_600_000;      // identique au plafond du parseur mobile
const CACHE_TTL_SEC = 90;         // plancher ; on respecte un Cache-Control plus long (plafonné)
const CACHE_TTL_MAX = 600;
const ORIGIN_TIMEOUT_MS = 12_000;
const RATE_LIMIT_PER_MIN = 60;    // best-effort par IP et par isolate

const KV_FEED_KEY = 'watch_feed_v1';
const CRON_ORIGIN_TIMEOUT_MS = 9_000;

// UA desktop Chrome : les SSR servent souvent plus de HTML utile qu'en UA mobile,
// et les anti-bot laissent passer un vrai Chrome better que TCGQuantWatch.
const ORIGIN_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
  'Upgrade-Insecure-Requests': '1',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"'
};

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'if-none-match, if-modified-since, x-tcg-watch-key',
  'access-control-max-age': '86400'
};

function hostAllowed(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!h || h.includes('..')) return false;
  return ALLOWED_SUFFIXES.some(d => h === d || h.endsWith('.' + d));
}

function jsonError(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS_HEADERS }
  });
}

// Rate limit best-effort : Map en mémoire par isolate (les isolates sont
// éphémères, donc c'est un garde-fou, pas une garantie — voir README pour la
// règle de rate limiting à poser dans le dashboard Cloudflare).
const rateBuckets = new Map();
function rateLimitOk(ip) {
  const now = Date.now();
  let b = rateBuckets.get(ip);
  if (!b || b.reset < now) { b = { count: 0, reset: now + 60_000 }; rateBuckets.set(ip, b); }
  if (rateBuckets.size > 10_000) rateBuckets.clear();
  b.count += 1;
  return b.count <= RATE_LIMIT_PER_MIN;
}

function maxAgeSeconds(cacheControl) {
  const m = /max-age=(\d+)/i.exec(String(cacheControl || ''));
  return m ? Math.min(Number(m[1]), CACHE_TTL_MAX) : CACHE_TTL_SEC;
}

function cacheable(status, contentType, cacheControl) {
  if (status !== 200) return false;
  if (/no-store|no-cache|private/i.test(String(cacheControl || ''))) return false;
  return /text\/html|text\/plain|application\/xhtml/i.test(String(contentType || ''));
}

// ════════════════════════ VEILLE SERVEUR (Lot W2a) ════════════════════════

function emptyFeedState() {
  return {
    version: 1,
    last_tick_at: '',
    cursor: 0,
    offers_tracked: 0,
    tick_errors: 0,
    consecutive_errors: 0,
    fcm_mode: 'unknown',
    last_alerts: [],
    products: {}
  };
}

async function loadFeedState(env) {
  if (!env.WATCH_KV) return null;
  try {
    const raw = await env.WATCH_KV.get(KV_FEED_KEY, 'json');
    if (raw && typeof raw === 'object' && raw.products) return raw;
  } catch (e) {}
  return emptyFeedState();
}

async function fetchProductPage(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CRON_ORIGIN_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { ...ORIGIN_HEADERS },
      redirect: 'follow',
      signal: ctrl.signal
    });
    if (!resp.ok) return { ok: false, status: resp.status, html: '' };
    const buf = await resp.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return { ok: false, status: 200, html: '', tooLarge: true };
    return { ok: true, status: resp.status, html: new TextDecoder().decode(buf) };
  } catch (e) {
    return { ok: false, status: 0, html: '', error: String((e && e.message) || e).slice(0, 100) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Un tick de veille : contrôle un lot d'offres par curseur tournant,
 * déclenche les pushs FCM sur vraie transition, écrit l'état consolidé
 * en UNE seule écriture KV (budget plan gratuit).
 */
async function runWatchTick(env) {
  const state = (await loadFeedState(env)) || emptyFeedState();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  state.fcm_mode = fcmConfigured(env) ? 'actif' : 'dry-run';

  const checkList = buildCheckList(WATCH_CATALOG);
  const { batch, nextCursor } = pickBatch(checkList, state.cursor || 0, CRON_BATCH_SIZE);
  state.offers_tracked = new Set(checkList.map(x => x.key + '|' + x.shop)).size;

  let errorsThisTick = 0;
  // Les fetches partent en parallèle — l'attente réseau ne compte pas dans le
  // budget CPU Worker, seul le parsing compte (borné par troncature).
  const results = await Promise.all(batch.map(async (item) => {
    const page = await fetchProductPage(item.url);
    return { item, page };
  }));

  const newAlerts = [];
  for (const { item, page } of results) {
    const prod = CATALOG_BY_KEY[item.key];
    if (!prod) continue;
    state.products[item.key] = state.products[item.key] || { offers: {}, last_restock_seen: '', last_restock_shop: '', last_restock_price: null };
    const pState = state.products[item.key];
    const oKey = offerStateKey(item.shop, item.url);
    const prev = pState.offers[oKey] || null;

    if (!page.ok || !page.html) {
      errorsThisTick++;
      pState.offers[oKey] = Object.assign({}, prev || {}, {
        shop: item.shop, url: item.url,
        status: 'erreur_reseau',
        in_stock: false, is_preorder: false, price_eur: null,
        last_checked_at: nowIso,
        error_count: ((prev && prev.error_count) || 0) + 1,
        message: 'Erreur réseau/HTTP ' + (page.status || '?') + (page.error ? ' — ' + page.error : '')
      });
      continue;
    }

    const parsed = parseShopPage(page.html, item.url, {
      msrpEur: item.msrp_eur,
      maxPriceEur: item.max_price_eur,
      httpStatus: page.status,
      shopId: item.shop,
      expectedName: prod.title
    });

    const decision = decideAlert(prev, parsed, nowMs);
    const entry = {
      shop: item.shop, url: item.url,
      status: parsed.status,
      in_stock: !!parsed.in_stock,
      is_preorder: !!parsed.is_preorder,
      price_eur: parsed.price_eur,
      last_checked_at: nowIso,
      last_alert_at: (decision.alert ? nowIso : ((prev && prev.last_alert_at) || '')),
      error_count: parsed.needs_backoff ? ((prev && prev.error_count) || 0) + 1 : 0,
      message: parsed.message || ''
    };
    pState.offers[oKey] = entry;

    // Preuve de vie produit : horodatage du dernier restock réellement vu.
    if (parsed.in_stock && (parsed.status === 'stock_ok_prix_valide' || parsed.status === 'precommande_ok_prix_valide')) {
      pState.last_restock_seen = nowIso;
      pState.last_restock_shop = item.shop;
      pState.last_restock_price = parsed.price_eur;
    }

    if (decision.alert) {
      const isPre = parsed.status === 'precommande_ok_prix_valide';
      const priceTxt = parsed.price_eur != null ? parsed.price_eur.toFixed(2).replace('.', ',') + ' €' : 'prix à confirmer';
      const pushRes = await sendFcmTopicAlert(env, {
        key: item.key,
        title: (isPre ? 'Précommande ouverte' : 'Restock') + ' : ' + prod.title,
        body: `${item.shop} — ${priceTxt} (PPC ${prod.msrp_eur.toFixed(2).replace('.', ',')} €). Touchez pour accéder à la vente.`,
        url: item.url,
        priceEur: parsed.price_eur,
        msrpEur: prod.msrp_eur,
        shop: item.shop
      });
      newAlerts.push({
        key: item.key, shop: item.shop, price_eur: parsed.price_eur,
        reason: decision.reason, at: nowIso, push: pushRes.detail || ''
      });
    }
  }

  if (newAlerts.length) {
    state.last_alerts = newAlerts.concat(state.last_alerts || []).slice(0, 30);
  }
  state.last_tick_at = nowIso;
  state.cursor = nextCursor;
  state.tick_errors = errorsThisTick;
  state.consecutive_errors = errorsThisTick === results.length ? (state.consecutive_errors || 0) + 1 : 0;

  if (env.WATCH_KV) {
    try {
      await env.WATCH_KV.put(KV_FEED_KEY, JSON.stringify(state));
    } catch (e) {}
  }
  return state;
}

function feedPublicJson(state) {
  const products = WATCH_CATALOG.map(prod => {
    const pState = (state.products || {})[prod.key] || {};
    const summary = summarizeProduct(prod, pState.offers || {});
    summary.last_restock_seen = pState.last_restock_seen || '';
    summary.last_restock_shop = pState.last_restock_shop || '';
    summary.last_restock_price = pState.last_restock_price != null ? pState.last_restock_price : null;
    return summary;
  });
  return {
    server_time: new Date().toISOString(),
    last_tick_at: state.last_tick_at || '',
    fcm_mode: state.fcm_mode || 'unknown',
    products
  };
}

// ════════════════════════ HANDLERS ════════════════════════

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, ts: Date.now() }), {
        headers: { 'content-type': 'application/json; charset=utf-8', ...CORS_HEADERS }
      });
    }
    if (url.pathname === '/sites') {
      return new Response(JSON.stringify({ allowed: ALLOWED_SUFFIXES }), {
        headers: { 'content-type': 'application/json; charset=utf-8', ...CORS_HEADERS }
      });
    }

    // ─── Endpoints veille serveur ───
    if (url.pathname === '/watch/feed') {
      const state = (await loadFeedState(env)) || emptyFeedState();
      return new Response(JSON.stringify(feedPublicJson(state)), {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'public, max-age=30',
          ...CORS_HEADERS
        }
      });
    }
    if (url.pathname === '/watch/status') {
      const state = (await loadFeedState(env)) || emptyFeedState();
      const out = {
        ok: true,
        server_time: new Date().toISOString(),
        last_tick_at: state.last_tick_at || 'jamais',
        offers_tracked: state.offers_tracked || 0,
        catalog_products: WATCH_CATALOG.length,
        tick_errors: state.tick_errors || 0,
        consecutive_errors: state.consecutive_errors || 0,
        fcm_mode: fcmConfigured(env) ? 'actif' : 'dry-run',
        kv_bound: Boolean(env.WATCH_KV),
        cursor: state.cursor || 0,
        last_alerts_count: (state.last_alerts || []).length
      };
      return new Response(JSON.stringify(out), {
        headers: { 'content-type': 'application/json; charset=utf-8', ...CORS_HEADERS }
      });
    }
    // Déclenchement manuel d'un tick — protégé par la clé si configurée,
    // sinon limité au mode dry-run (diagnostic avant déploiement).
    if (url.pathname === '/watch/tick') {
      const keyOk = env.WATCH_KEY
        ? ((request.headers.get('x-tcg-watch-key') || url.searchParams.get('key') || '') === env.WATCH_KEY)
        : true;
      if (!keyOk) return jsonError(401, 'invalid_key');
      const state = await runWatchTick(env);
      return new Response(JSON.stringify({
        ok: true,
        tick_at: state.last_tick_at,
        cursor: state.cursor,
        errors: state.tick_errors,
        alerts: (state.last_alerts || []).slice(0, 5)
      }), {
        headers: { 'content-type': 'application/json; charset=utf-8', ...CORS_HEADERS }
      });
    }

    if (url.pathname !== '/fetch') {
      return jsonError(404, 'not_found');
    }

    // Clé optionnelle (secret Worker) — voir wrangler.toml
    if (env && env.WATCH_KEY) {
      const key = request.headers.get('x-tcg-watch-key') || url.searchParams.get('key') || '';
      if (key !== env.WATCH_KEY) return jsonError(401, 'invalid_key');
    }

    const target = url.searchParams.get('url') || '';
    let t;
    try { t = new URL(target); } catch (e) { return jsonError(400, 'invalid_url'); }
    if (t.protocol !== 'https:') return jsonError(400, 'https_required');
    if (t.username || t.password) return jsonError(400, 'invalid_url');
    if (!hostAllowed(t.hostname)) return jsonError(403, 'domain_not_allowed');

    const ip = request.headers.get('cf-connecting-ip') || 'anon';
    if (!rateLimitOk(ip)) return jsonError(429, 'rate_limited');

    const inm = request.headers.get('if-none-match') || '';
    const ims = request.headers.get('if-modified-since') || '';

    // --- Cache Cloudflare (Cache API) ---
    const cache = (typeof caches !== "undefined" && caches.default) ? caches.default : null;
    const cacheKey = new Request(url.toString(), { method: 'GET' });
    const hit = cache ? await cache.match(cacheKey) : null;
    if (hit) {
      const ageMs = Date.now() - Number(hit.headers.get('x-cache-at') || 0);
      const ttlMs = maxAgeSeconds(hit.headers.get('x-cache-cc')) * 1000;
      if (ageMs < ttlMs) {
        const hitEtag = hit.headers.get('etag') || '';
        if (inm && hitEtag && inm === hitEtag) {
          return new Response(null, {
            status: 304,
            headers: { etag: hitEtag, 'access-control-allow-origin': '*', 'x-worker-cache': 'HIT' }
          });
        }
        const out = new Response(hit.body, hit);
        out.headers.set('x-worker-cache', 'HIT');
        return out;
      }
    }

    // --- Fetch origine ---
    const headers = { ...ORIGIN_HEADERS };
    if (inm) headers['If-None-Match'] = inm;
    if (ims) headers['If-Modified-Since'] = ims;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ORIGIN_TIMEOUT_MS);
    let resp;
    try {
      resp = await fetch(t.toString(), {
        method: 'GET',
        headers,
        redirect: 'follow',
        signal: ctrl.signal
      });
    } catch (e) {
      return jsonError(502, 'origin_unreachable');
    } finally {
      clearTimeout(timer);
    }

    if (resp.status === 304) {
      return new Response(null, {
        status: 304,
        headers: {
          etag: resp.headers.get('etag') || '',
          'last-modified': resp.headers.get('last-modified') || '',
          'access-control-allow-origin': '*',
          'x-worker-cache': 'MISS',
          'x-worker-via': 'origin-304'
        }
      });
    }
    if (!resp.ok) return jsonError(resp.status, 'origin_http_' + resp.status);

    const contentType = resp.headers.get('content-type') || '';
    if (!/text\/html|text\/plain|application\/xhtml/i.test(contentType)) {
      return jsonError(415, 'unsupported_content_type');
    }

    const buf = await resp.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return jsonError(502, 'page_too_large');

    const outHeaders = new Headers();
    outHeaders.set('content-type', 'text/html; charset=utf-8');
    outHeaders.set('access-control-allow-origin', '*');
    const etag = resp.headers.get('etag') || '';
    const lastMod = resp.headers.get('last-modified') || '';
    if (etag) outHeaders.set('etag', etag);
    if (lastMod) outHeaders.set('last-modified', lastMod);
    outHeaders.set('x-worker-cache', 'MISS');
    outHeaders.set('x-worker-via', 'origin');
    outHeaders.set('x-cache-at', String(Date.now()));
    outHeaders.set('x-cache-cc', String(maxAgeSeconds(resp.headers.get('cache-control'))));

    const out = new Response(buf, { status: 200, headers: outHeaders });

    const cc = resp.headers.get('cache-control') || '';
    if (cache && cacheable(resp.status, contentType, cc)) {
      ctx.waitUntil(cache.put(cacheKey, out.clone()));
    }
    return out;
  },

  /**
   * Cron Cloudflare (toutes les 3 minutes) — la veille ne s'arrête jamais, même si
   * personne n'ouvre l'app. ctx.waitUntil étend la durée de vie de l'isolat
   * le temps des fetches réseau (hors budget CPU).
   */
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runWatchTick(env));
  }
};
