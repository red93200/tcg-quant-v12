/**
 * TCG Quant — Watch Proxy (Cloudflare Worker)
 *
 * Rôle : fetcher les pages produits des boutiques curées depuis les IP
 * Cloudflare (souvent mieux acceptées que les IP mobiles/particuliers),
 * contourner le CORS, et mettre en cache agressivement pour respecter
 * les quotas du plan gratuit (100 000 req/jour).
 *
 * Sécurité : allowlist stricte des domaines TCG — ce n'est PAS un proxy
 * ouvert. Toute autre URL est rejetée (403).
 *
 * Endpoints :
 *   GET /health                 -> {"ok":true}
 *   GET /fetch?url=<https://…>  -> HTML brut + headers ETag/Last-Modified
 *   GET /sites                  -> liste des domaines autorisés (debug)
 */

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
    const cache = caches.default;
    const cacheKey = new Request(url.toString(), { method: 'GET' });
    const hit = await cache.match(cacheKey);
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
    if (cacheable(resp.status, contentType, cc)) {
      ctx.waitUntil(cache.put(cacheKey, out.clone()));
    }
    return out;
  }
};
