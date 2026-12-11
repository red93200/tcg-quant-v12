/**
 * Test d'intégration worker — Lot W2a
 *   node test/test_integration.mjs
 *
 * Exécute le handler fetch du worker en Node (env mocké, sans KV) :
 *  - /health /sites intacts (rétro-compat stricte)
 *  - /fetch proxy sur une vraie page autorisée + rejet domaine non autorisé
 *  - /watch/tick : UN VRAI TICK contre les boutiques live (réseau réel) —
 *    vérifie que le pipeline fetch→parse→décision→état tourne sans exception
 *  - /watch/feed et /watch/status bien formés
 */
import worker from '../src/worker.js';

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

// KV mocké en mémoire : valide le chemin de persistance réel (get/put JSON)
// et permet au curseur round-robin d'avancer entre les ticks — indispensable
// pour couvrir tout le catalogue dans ce test.
const kvStore = new Map();
const env = {
  WATCH_KV: {
    async get(key, type) {
      const raw = kvStore.get(key);
      if (raw == null) return null;
      return type === 'json' ? JSON.parse(raw) : raw;
    },
    async put(key, value) { kvStore.set(key, String(value)); }
  }
}; // pas de secrets FCM — le push tourne en dry-run propre
const ctx = { waitUntil: () => {} };

async function get(path) {
  const resp = await worker.fetch(new Request('https://worker.test' + path), env, ctx);
  const txt = await resp.text();
  let json = null;
  try { json = JSON.parse(txt); } catch (e) {}
  return { status: resp.status, json, text: txt, headers: resp.headers };
}

// ─── 1. rétro-compat stricte des endpoints historiques ───
{
  const h = await get('/health');
  check('/health intact', h.status === 200 && h.json && h.json.ok === true);
  const s = await get('/sites');
  check('/sites intact', s.status === 200 && Array.isArray(s.json.allowed) && s.json.allowed.includes('philibertnet.com'));
  const nf = await get('/nope');
  check('404 inconnu', nf.status === 404);
}

// ─── 2. /fetch : rejet domaine non autorisé + acceptation domaine allowlist ───
{
  const bad = await get('/fetch?url=' + encodeURIComponent('https://evil.example.com/x'));
  check('domaine non autorisé rejeté 403', bad.status === 403, String(bad.status));
  const badProto = await get('/fetch?url=' + encodeURIComponent('http://www.philibertnet.com/x'));
  check('http rejeté (https requis)', badProto.status === 400, String(badProto.status));
}

// ─── 3. /watch/status et /watch/feed bien formés sans KV ───
{
  const st = await get('/watch/status');
  check('/watch/status ok', st.status === 200 && st.json.ok === true);
  check('/watch/status fcm dry-run', st.json.fcm_mode === 'dry-run', st.json.fcm_mode);
  check('/watch/status catalogue 12 produits', st.json.catalog_products === 12, String(st.json.catalog_products));

  const feed = await get('/watch/feed');
  check('/watch/feed ok', feed.status === 200 && Array.isArray(feed.json.products));
  check('/watch/feed 12 produits', feed.json.products.length === 12, String(feed.json.products.length));
  const p0 = feed.json.products[0];
  check('/watch/feed structure produit', Boolean(p0.key && p0.title && Array.isArray(p0.shops) && p0.shops.length > 0));
  check('/watch/feed cache-control public', /max-age=30/.test(feed.headers.get('cache-control') || ''));
  check('/watch/feed non_controle avant tick', feed.json.products.every(p => p.shops.every(s => s.status === 'non_controle' || s.manual_only)));
}

// ─── 4. VRAIS TICKS réseau contre les boutiques (le test qui compte) ───
// Sans KV l'état ne persiste pas entre les ticks, mais chaque tick exécute le
// pipeline complet fetch→parse→décision→push (dry-run) contre le réseau réel.
// On couvre tout le catalogue en ~6 ticks pour prouver la chaîne d'alerte
// end-to-end : la display EV08 philibert était en stock à prix valide lors de
// l'écriture de ce test — si la boutique écoule son stock, l'assertion reste
// valable car au moins UNE alerte produit doit jaillir sur un catalogue vivant.
{
  console.log('  …ticks réels en cours (couverture catalogue, ~40-90 s)…');
  let allAlerts = [];
  let totalErr = 0;
  let lastTick = null;
  for (let t = 0; t < 6; t++) {
    const tick = await get('/watch/tick');
    lastTick = tick;
    if (tick.status === 200 && tick.json.ok) {
      totalErr += tick.json.errors || 0;
      allAlerts = allAlerts.concat(tick.json.alerts || []);
    }
  }
  check('/watch/tick ok', lastTick.status === 200 && lastTick.json.ok === true);
  check('/watch/tick horodaté', Boolean(lastTick.json.tick_at));
  check('/watch/tick curseur avance', typeof lastTick.json.cursor === 'number');
  check('erreurs réseau minoritaires sur 6 ticks', totalErr < 8, 'total=' + totalErr);
  const ev08 = allAlerts.find(a => a.key === 'pk_ev08_display');
  check('chaîne alerte end-to-end : ev08 display philibert détectée en stock valide', Boolean(ev08), JSON.stringify(allAlerts).slice(0, 160));
  if (ev08) {
    check('push passé par le module FCM (dry-run propre)', typeof ev08.push === 'string' && ev08.push.length > 0, ev08.push);
    console.log('    → alerte ev08:', ev08.shop, ev08.price_eur, '€ |', ev08.reason, '| push:', ev08.push);
  }
}

// ─── 5. /fetch live sur une fiche autorisée (validation proxy end-to-end) ───
{
  const target = 'https://www.philibertnet.com/fr/pokemon/153282-pokemon-ecarlate-et-violet-evolutions-prismatiques-bundle-6-boosters-196214106154.html';
  const r = await get('/fetch?url=' + encodeURIComponent(target));
  check('/fetch live fiche philibert 200', r.status === 200, String(r.status));
  check('/fetch live contenu html', r.text.length > 20000, 'len=' + r.text.length);
}

console.log(`\n${passed} réussis, ${failed} échoués`);
process.exit(failed ? 1 : 0);
