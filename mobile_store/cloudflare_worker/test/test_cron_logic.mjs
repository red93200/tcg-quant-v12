/**
 * Tests unitaires src/cron_logic.js — Lot W2a
 *   node test/test_cron_logic.mjs
 */
import { buildCheckList, pickBatch, decideAlert, offerStateKey, summarizeProduct, REBOUND_MS } from '../src/cron_logic.js';

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

const catalog = [
  { key: 'p_hot', tcg: 'Pokemon', title: 'Produit chaud', msrp_eur: 54.99, priority: 'hot',
    offers: [
      { shop: 'philibert', url: 'https://www.philibertnet.com/fr/p1' },
      { shop: 'amazon', url: 'https://www.amazon.fr/dp/XXX', manual_only: true }
    ] },
  { key: 'p_norm', tcg: 'MTG', title: 'Produit normal', msrp_eur: 35.99, priority: 'normal',
    offers: [
      { shop: 'playin', url: 'https://www.play-in.com/fr/produit/1/x' },
      { shop: 'parkage', url: 'https://www.parkage.com/fr/p2' }
    ] }
];

// ─── 1. buildCheckList : hot en double, manual_only exclu ───
{
  const list = buildCheckList(catalog);
  check('manual_only exclu', !list.some(x => x.shop === 'amazon'));
  const hotCount = list.filter(x => x.key === 'p_hot').length;
  const normCount = list.filter(x => x.key === 'p_norm').length;
  check('hot pese 2x (1 offre x 2)', hotCount === 2, String(hotCount));
  check('normal pese 1x (2 offres)', normCount === 2, String(normCount));
}

// ─── 2. pickBatch : rotation complete sans repetition hors cycle ───
{
  const list = buildCheckList(catalog); // 4 entrees
  const seen = new Set();
  let cursor = 0;
  for (let t = 0; t < 4; t++) {
    const { batch, nextCursor } = pickBatch(list, cursor, 1);
    batch.forEach(b => seen.add(b.shop + '|' + b.key + '|' + batch.indexOf(b)));
    cursor = nextCursor;
  }
  const { batch: b1 } = pickBatch(list, 0, 4);
  check('batch borne a la taille de la liste', b1.length === 4);
  const { batch: b2, nextCursor: nc2 } = pickBatch(list, 3, 3);
  check('curseur circulaire wrap', b2.length === 3 && nc2 === 2, 'nc=' + nc2);
  check('wrap prend les premiers en fin de cycle', b2[1] === list[0] && b2[0] === list[3]);
}

// ─── 3. decideAlert : premiere detection alerte ───
{
  const now = Date.now();
  const parsed = { should_alert: true, status: 'stock_ok_prix_valide', price_eur: 54.9 };
  const d = decideAlert(null, parsed, now);
  check('premiere detection alerte', d.alert === true && d.reason === 'premiere_detection', d.reason);
}

// ─── 4. decideAlert : changement de statut alerte ───
{
  const now = Date.now();
  const prev = { status: 'rupture', last_alert_at: new Date(now - 3600_000).toISOString(), price_eur: null };
  const parsed = { should_alert: true, status: 'stock_ok_prix_valide', price_eur: 54.9 };
  const d = decideAlert(prev, parsed, now);
  check('rupture -> stock alerte', d.alert === true && d.reason === 'changement_statut', d.reason);
}

// ─── 5. decideAlert : anti-rebond 25 min bloque la re-alerte ───
{
  const now = Date.now();
  const prev = { status: 'rupture', last_alert_at: new Date(now - 10 * 60_000).toISOString(), price_eur: null };
  // statut avait deja alerte il y a 10 min (alerte precedente pour un autre passage stock)
  const parsed = { should_alert: true, status: 'stock_ok_prix_valide', price_eur: 54.9 };
  const d = decideAlert(prev, parsed, now);
  check('anti-rebond 10 min bloque', d.alert === false && d.reason === 'anti_rebond_25min', d.reason);
}

// ─── 6. decideAlert : baisse de prix deroge a l anti-rebond ───
{
  const now = Date.now();
  const prev = { status: 'stock_ok_prix_valide', last_alert_at: new Date(now - 5 * 60_000).toISOString(), price_eur: 59.99 };
  const parsed = { should_alert: true, status: 'stock_ok_prix_valide', price_eur: 49.99 };
  const d = decideAlert(prev, parsed, now);
  check('baisse prix alerte malgre rebond', d.alert === true && d.reason === 'baisse_de_prix', d.reason);
  check('price_drop detecte', d.price_drop === true);
}

// ─── 7. decideAlert : meme statut meme prix -> silence ───
{
  const now = Date.now();
  const prev = { status: 'stock_ok_prix_valide', last_alert_at: new Date(now - 3600_000).toISOString(), price_eur: 54.9 };
  const parsed = { should_alert: true, status: 'stock_ok_prix_valide', price_eur: 54.9 };
  const d = decideAlert(prev, parsed, now);
  check('aucun changement -> silence', d.alert === false && d.reason === 'pas_de_changement', d.reason);
}

// ─── 8. decideAlert : should_alert false -> silence ───
{
  const d = decideAlert(null, { should_alert: false, status: 'rupture' }, Date.now());
  check('rupture ne alerte jamais', d.alert === false);
}

// ─── 9. offerStateKey stable et distincte ───
{
  const k1 = offerStateKey('philibert', 'https://www.philibertnet.com/fr/p1');
  const k1b = offerStateKey('philibert', 'https://www.philibertnet.com/fr/p1');
  const k2 = offerStateKey('philibert', 'https://www.philibertnet.com/fr/p2');
  check('cle stable', k1 === k1b);
  check('cle distincte par url', k1 !== k2);
}

// ─── 10. summarizeProduct consolide ───
{
  const prod = catalog[1];
  const states = {};
  states[offerStateKey('playin', 'https://www.play-in.com/fr/produit/1/x')] = {
    status: 'stock_ok_prix_valide', price_eur: 35.99, in_stock: true, is_preorder: false,
    last_checked_at: new Date().toISOString(), message: 'Disponible'
  };
  const s = summarizeProduct(prod, states);
  check('resume 2 boutiques', s.shops.length === 2);
  check('playin en stock', s.shops[0].in_stock === true);
  check('parkage non controle', s.shops[1].status === 'non_controle');
  check('last_checked consolide', s.last_checked_at !== '');
}

console.log(`\n${passed} réussis, ${failed} échoués`);
process.exit(failed ? 1 : 0);
