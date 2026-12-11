/**
 * TCG Quant — Cloudflare Worker : Index Visuel Palier C + Résolveur Unifié 12 Univers.
 *
 * Endpoints :
 *   POST /visual-match
 *     Body JSON : { vec128: number[128], universe?: string, ocr_title?: string, codes?: string[] }
 *     -> Si Cloudflare Vectorize (`env.TCG_VECTORIZE`) est lié, recherche ANN sub-50ms.
 *     -> Sinon, charge le shard binaire int8 depuis R2 (`env.TCG_R2`) en cache mémoire Worker
 *        et exécute un produit scalaire ultra-rapide (50 000 cartes en ~15-25 ms).
 *     Retourne : { ok: true, best, confidence, margin, top5, elapsed_ms }
 *
 *   GET /resolve?q=...&universe=...&num=...&set=...&lang=fr
 *     -> Point d'entrée unique mis en cache (Cloudflare Cache API, TTL 30 min) qui agrège
 *        TCGdex, Scryfall, YGOPRODeck, OPTCG, Lorcast, SWU-DB et DigimonCard en 1 seul appel HTTP.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-TCG-Api-Key',
  'Content-Type': 'application/json; charset=utf-8'
};

// Cache mémoire chaud par isolat Worker pour les shards R2 int8
const SHARD_CACHE = new Map();

function jsonResp(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({}, CORS_HEADERS, extraHeaders)
  });
}

async function loadR2Shard(env, slug) {
  const cached = SHARD_CACHE.get(slug);
  if (cached && (Date.now() - cached.at) < 30 * 60 * 1000) return cached;
  if (!env.TCG_R2) return null;
  const [binObj, metaObj] = await Promise.all([
    env.TCG_R2.get(`visual/visual_shard_${slug}.bin`),
    env.TCG_R2.get(`visual/visual_meta_${slug}.json`)
  ]);
  if (!binObj || !metaObj) return null;
  const [ab, meta] = await Promise.all([binObj.arrayBuffer(), metaObj.json()]);
  const entry = {
    at: Date.now(),
    dim: Number(meta.dim || 128),
    vecs: new Int8Array(ab),
    items: Array.isArray(meta.items) ? meta.items : []
  };
  SHARD_CACHE.set(slug, entry);
  return entry;
}

function searchInt8Shard(shard, queryVec128, topK = 5) {
  const dim = shard.dim || 128;
  const n = Math.min(shard.items.length, Math.floor(shard.vecs.length / dim));
  const q = new Float32Array(dim);
  let qNorm2 = 0;
  for (let i = 0; i < dim; i++) {
    const v = Number(queryVec128[i] || 0);
    q[i] = v;
    qNorm2 += v * v;
  }
  const invNorm = qNorm2 > 1e-8 ? (1 / (Math.sqrt(qNorm2) * 127.0)) : 0;
  if (!invNorm) return [];

  const best = [];
  const vecs = shard.vecs;
  for (let idx = 0; idx < n; idx++) {
    const base = idx * dim;
    let dot = 0;
    for (let j = 0; j < dim; j++) {
      dot += vecs[base + j] * q[j];
    }
    const sim = dot * invNorm;
    if (best.length < topK || sim > best[best.length - 1].score) {
      best.push({ idx, score: sim });
      best.sort((a, b) => b.score - a.score);
      if (best.length > topK) best.pop();
    }
  }
  return best.map(b => ({
    score: Math.round(b.score * 10000) / 10000,
    card: shard.items[b.idx]
  }));
}

async function handleVisualMatch(request, env) {
  const t0 = Date.now();
  let body;
  try { body = await request.json(); } catch (e) { return jsonResp({ ok: false, error: 'invalid_json' }, 400); }
  const vec = Array.isArray(body && body.vec128) ? body.vec128 : null;
  if (!vec || vec.length !== 128) {
    return jsonResp({ ok: false, error: 'vec128_required' }, 400);
  }
  const universe = String(body.universe || 'Pokemon').trim();
  const SLUG_MAP = { pokemon: 'pokemon', mtg: 'mtg', onepiece: 'one_piece', one_piece: 'one_piece', lorcana: 'lorcana' };
  const rawSlug = universe.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const slug = SLUG_MAP[rawSlug] || rawSlug;

  // 1) Cloudflare Vectorize prioritaire (ANN natif sur millions de vecteurs)
  if (env.TCG_VECTORIZE && typeof env.TCG_VECTORIZE.query === 'function') {
    const qOpts = { topK: 5, returnMetadata: 'all' };
    if (universe) qOpts.filter = { tcg: universe };
    const res = await env.TCG_VECTORIZE.query(vec, qOpts);
    const matches = (res && Array.isArray(res.matches)) ? res.matches : [];
    const top5 = matches.map(m => ({
      score: Math.round(Number(m.score || 0) * 10000) / 10000,
      card: Object.assign({ id: m.id }, m.metadata || {})
    }));
    const conf = top5[0] ? top5[0].score : 0;
    const margin = top5.length >= 2 ? (top5[0].score - top5[1].score) : conf;
    const accepted = top5[0] && conf >= 0.76 && (top5.length === 1 || margin >= 0.055);
    return jsonResp({
      ok: true,
      backend: 'vectorize',
      best: accepted ? top5[0].card : null,
      confidence: conf,
      margin: Math.round(margin * 10000) / 10000,
      top5,
      elapsed_ms: Date.now() - t0
    });
  }

  // 2) Fallback R2 binaire int8 en RAM Worker
  const shard = await loadR2Shard(env, slug);
  if (!shard) {
    return jsonResp({ ok: false, error: 'shard_not_found', slug }, 404);
  }
  const top5 = searchInt8Shard(shard, vec, 5);
  const conf = top5[0] ? top5[0].score : 0;
  const margin = top5.length >= 2 ? (top5[0].score - top5[1].score) : conf;
  const accepted = top5[0] && conf >= 0.74 && (top5.length === 1 || margin >= 0.055);
  return jsonResp({
    ok: true,
    backend: 'r2_int8',
    best: accepted ? top5[0].card : null,
    confidence: conf,
    margin: Math.round(margin * 10000) / 10000,
    top5,
    elapsed_ms: Date.now() - t0
  });
}

async function fetchJsonSafe(url, ms = 3800) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TCGQuant-Worker/2.0' }, signal: ctrl.signal });
    return r.ok ? await r.json() : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(to);
  }
}

async function handleUnifiedResolve(request, env, ctx) {
  const url = new URL(request.url);
  const cache = caches.default;
  const cached = await cache.match(request);
  if (cached) return cached;

  const t0 = Date.now();
  const q = (url.searchParams.get('q') || '').trim();
  const universe = (url.searchParams.get('universe') || '').trim();
  const num = (url.searchParams.get('num') || '').trim();
  const setCode = (url.searchParams.get('set') || '').trim();
  const lang = (url.searchParams.get('lang') || 'fr').trim().toLowerCase();
  const enc = encodeURIComponent;
  const out = [];
  const jobs = [];

  if ((!universe || universe === 'Pokemon') && (q || num)) {
    jobs.push((async () => {
      const lg = ['fr', 'en', 'de', 'es', 'ja'].includes(lang) ? lang : 'fr';
      const u = (q && num)
        ? `https://api.tcgdex.net/v2/${lg}/cards?pagination:itemsPerPage=8&name=${enc('like:' + q)}&localId=${enc('like:' + num)}`
        : `https://api.tcgdex.net/v2/${lg}/cards?pagination:itemsPerPage=10&name=${enc('like:' + q)}`;
      const arr = await fetchJsonSafe(u);
      const stubs = (Array.isArray(arr) ? arr : []).filter(s => s && s.id).slice(0, 6);
      const details = await Promise.all(stubs.map(s => fetchJsonSafe(`https://api.tcgdex.net/v2/${lg}/cards/${enc(s.id)}`, 2800)));
      for (let i = 0; i < stubs.length; i++) {
        const s = stubs[i], d = details[i];
        let cm = d && d.pricing && d.pricing.cardmarket ? d.pricing.cardmarket : null;
        if ((!cm || (!cm.trend && !cm.avg7 && !cm['trend-holo'])) && d && lg !== 'en') {
          const dEn = await fetchJsonSafe(`https://api.tcgdex.net/v2/en/cards/${enc(d.id)}`, 2200);
          if (dEn && dEn.pricing && dEn.pricing.cardmarket) cm = dEn.pricing.cardmarket;
        }
        const candEur = cm ? (cm.trend || cm.avg7 || cm['trend-holo'] || cm['avg7-holo'] || cm.avg30 || 0) : 0;
        const eur = Number(candEur) > 0 ? Math.round(Number(candEur) * 100) / 100 : null;
        const tot = d && d.set && d.set.cardCount ? (d.set.cardCount.official || d.set.cardCount.total || '') : '';
        const loc = String((d && d.localId) || s.localId || '');
        const imgBase = (d && d.image) || s.image || '';
        out.push({
          id: `dex:${lg}:${s.id}`, tcg: 'Pokemon', full_name: (d && d.name) || s.name || s.id,
          set_name: (d && d.set && d.set.name) || String(s.id).split('-')[0],
          card_num: (loc && tot && /^\d+$/.test(loc)) ? `${loc}/${tot}` : loc,
          rarity: (d && d.rarity) || 'Standard',
          language: lg === 'ja' ? 'jp' : lg, img: imgBase ? `${imgBase}/high.webp` : '',
          remote_id: s.id, price: eur, effective_price: eur,
          source: eur ? 'Cardmarket (EUR)' : '', provider: 'tcgdex'
        });
      }
    })());
  }

  if ((!universe || universe === 'MTG') && (q || (setCode && num))) {
    jobs.push((async () => {
      const sfUrl = (setCode && num)
        ? `https://api.scryfall.com/cards/${enc(setCode.toLowerCase())}/${enc(num)}`
        : `https://api.scryfall.com/cards/search?q=${enc(q + (setCode ? ' e:' + setCode : '') + (num ? ' cn:' + num : ''))}&include_multilingual=true&unique=prints`;
      const d = await fetchJsonSafe(sfUrl);
      const rows = d ? (Array.isArray(d.data) ? d.data.slice(0, 8) : (d.object === 'card' ? [d] : [])) : [];
      for (const c of rows) {
        const faces = c.card_faces || [{}];
        const im = c.image_uris || faces[0].image_uris || {};
        const pr = c.prices || {};
        const eur = parseFloat(pr.eur) || parseFloat(pr.eur_foil) || (parseFloat(pr.usd) ? Math.round(parseFloat(pr.usd) * 0.92 * 100) / 100 : null);
        out.push({
          id: `sf:${c.id}`, tcg: 'MTG', full_name: c.printed_name || c.name || '',
          set_name: c.set_name || '', card_num: c.collector_number || '',
          rarity: c.rarity || '', language: c.lang || 'en',
          img: im.normal || im.large || '', price: eur, effective_price: eur,
          source: eur ? 'Scryfall / Cardmarket (EUR)' : '', provider: 'scryfall'
        });
      }
    })());
  }

  if ((!universe || universe === 'Yu-Gi-Oh!') && (q || num)) {
    jobs.push((async () => {
      const isPasscode = /^\d{8}$/.test(num);
      const u = isPasscode
        ? `https://db.ygoprodeck.com/api/v7/cardinfo.php?id=${enc(num)}${lang === 'fr' ? '&language=fr' : ''}`
        : `https://db.ygoprodeck.com/api/v7/cardinfo.php?fname=${enc(q)}${lang === 'fr' ? '&language=fr' : ''}`;
      const d = await fetchJsonSafe(u);
      for (const c of ((d && d.data) || []).slice(0, 6)) {
        const s0 = (c.card_sets && c.card_sets[0]) || {};
        const cp = (c.card_prices && c.card_prices[0]) || {};
        const eur = parseFloat(cp.cardmarket_price) || null;
        out.push({
          id: `ygo:${c.id}`, tcg: 'Yu-Gi-Oh!', full_name: c.name || '',
          set_name: s0.set_name || 'Yu-Gi-Oh! TCG', card_num: s0.set_code || String(c.id),
          rarity: s0.set_rarity || '', language: lang === 'fr' ? 'fr' : 'en',
          img: ((c.card_images && c.card_images[0]) || {}).image_url || '',
          price: eur, effective_price: eur, source: eur ? 'YGOPRODeck / Cardmarket (EUR)' : '', provider: 'ygoprodeck'
        });
      }
    })());
  }

  if ((!universe || universe === 'One Piece') && (q || num)) {
    jobs.push((async () => {
      const u = /^(OP|EB|ST|PRB)\d{2}-\d{3}$/i.test(num)
        ? `https://optcgapi.com/api/sets/card/${enc(num.toUpperCase())}/`
        : `https://optcgapi.com/api/sets/filtered/?card_name=${enc(q)}`;
      const rows = await fetchJsonSafe(u);
      for (const c of (Array.isArray(rows) ? rows.slice(0, 6) : [])) {
        const usd = Number(c.market_price || c.inventory_price || 0);
        const eur = usd > 0 ? Math.round(usd * 0.92 * 100) / 100 : null;
        out.push({
          id: `op:${c.card_set_id}`, tcg: 'One Piece', full_name: String(c.card_name || '').replace(/\s*\([^)]*\)\s*$/, '').trim(),
          set_name: c.set_name || '', card_num: String(c.card_set_id || '').toUpperCase(),
          rarity: c.rarity || '', language: 'en', img: c.card_image || '',
          price: eur, effective_price: eur, source: eur ? 'OPTCG (EUR)' : '', provider: 'optcgapi'
        });
      }
    })());
  }

  if ((!universe || universe === 'Lorcana') && q) {
    jobs.push((async () => {
      const d = await fetchJsonSafe(`https://api.lorcast.com/v0/cards/search?q=${enc(q)}`);
      for (const c of ((d && d.results) || []).slice(0, 6)) {
        const im = (c.image_uris && c.image_uris.digital) || {};
        const pr = c.prices || {};
        const usd = parseFloat(pr.usd) || parseFloat(pr.usd_foil) || 0;
        const eur = usd > 0 ? Math.round(usd * 0.92 * 100) / 100 : null;
        out.push({
          id: `lc:${c.id}`, tcg: 'Lorcana', full_name: c.version ? `${c.name} — ${c.version}` : (c.name || ''),
          set_name: (c.set && c.set.name) || 'Disney Lorcana', card_num: c.collector_number ? String(c.collector_number) : '',
          rarity: c.rarity || '', language: lang || 'fr', img: im.normal || im.large || '',
          price: eur, effective_price: eur, source: eur ? 'Lorcast (EUR)' : '', provider: 'lorcast'
        });
      }
    })());
  }

  if ((!universe || universe === 'Star Wars') && (q || num)) {
    jobs.push((async () => {
      const d = await fetchJsonSafe(`https://api.swu-db.com/cards/search?q=${enc(q || num)}`);
      for (const c of ((d && d.data) || []).slice(0, 6)) {
        const code = (c.Set && c.Number) ? `${c.Set}-${String(c.Number).padStart(3, '0')}` : (c.Number || '');
        const usd = parseFloat(c.MarketPrice) || 0;
        const eur = usd > 0 ? Math.round(usd * 0.92 * 100) / 100 : null;
        out.push({
          id: `swu:${code}`, tcg: 'Star Wars', full_name: c.Subtitle ? `${c.Name} — ${c.Subtitle}` : (c.Name || ''),
          set_name: c.Set || 'Star Wars: Unlimited', card_num: code, rarity: c.Rarity || '',
          language: lang || 'fr', img: c.FrontArt || '', price: eur, effective_price: eur,
          source: eur ? 'SWU-DB (EUR)' : '', provider: 'swudb'
        });
      }
    })());
  }

  if ((!universe || universe === 'Digimon') && (q || num)) {
    jobs.push((async () => {
      const isCode = /^(BT|EX)\d{1,2}-\d{2,3}$/i.test(num);
      const u = isCode
        ? `https://digimoncard.io/api-public/search.php?card=${enc(num.toUpperCase())}`
        : `https://digimoncard.io/api-public/search.php?n=${enc(q)}`;
      const arr = await fetchJsonSafe(u);
      for (const c of (Array.isArray(arr) ? arr.slice(0, 6) : [])) {
        const dc = c.cardnumber || '';
        out.push({
          id: `dg:${dc}`, tcg: 'Digimon', full_name: c.name || '', set_name: c.series || 'Digimon Card Game',
          card_num: dc, rarity: c.cardrarity || '', language: 'en',
          img: dc ? `https://world.digimoncard.com/images/cardlist/card/${dc}.png` : '',
          price: null, effective_price: null, source: '', provider: 'digimoncard'
        });
      }
    })());
  }

  if ((!universe || universe === 'Riftbound') && q) {
    jobs.push((async () => {
      const arr = await fetchJsonSafe(`https://riftscribe.gg/api/cards?q=${enc(q)}&limit=6`);
      for (const c of (Array.isArray(arr) ? arr.slice(0, 5) : [])) {
        out.push({
          id: `rb:${c.id || c.public_code}`, tcg: 'Riftbound', full_name: c.name || '',
          set_name: c.set_id || 'Riftbound', card_num: c.collector_number != null ? String(c.collector_number) : '',
          rarity: c.rarity || '', language: 'en', img: c.image || '',
          price: null, effective_price: null, source: '', provider: 'riftscribe'
        });
      }
    })());
  }

  await Promise.allSettled(jobs);
  const resp = jsonResp({ ok: true, count: out.length, cards: out, elapsed_ms: Date.now() - t0 }, 200, {
    'Cache-Control': 'public, max-age=1800'
  });
  ctx.waitUntil(cache.put(request, resp.clone()));
  return resp;
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    if (url.pathname === '/visual-match' && request.method === 'POST') {
      return handleVisualMatch(request, env);
    }
    if (url.pathname === '/resolve' && request.method === 'GET') {
      return handleUnifiedResolve(request, env, ctx);
    }
    if (url.pathname === '/health') {
      return jsonResp({ ok: true, service: 'tcg-quant-visual-resolver', vectorize: Boolean(env.TCG_VECTORIZE), r2: Boolean(env.TCG_R2) });
    }
    return jsonResp({ ok: false, error: 'not_found' }, 404);
  }
};
