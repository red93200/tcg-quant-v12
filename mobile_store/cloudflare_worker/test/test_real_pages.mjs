/**
 * Tests sur VRAIES pages capturées (décembre 2025) — test/test_real_pages.mjs
 *
 * Ces fixtures figent les comportements validés sur le terrain :
 *  - philibert réécrit les fiches délistées en page catégorie (HTTP 200 !) —
 *    sans la détection canonical, les boutons de la catégorie = faux restocks
 *  - play-in place le JSON-LD Product à ~500k (au-delà de l'ancienne troncature)
 *  - philibert n'a PAS de champ availability dans son JSON-LD — le stock vient
 *    du texte, y compris au-delà de 420k de méga-menu
 *  - parkage n'a aucune donnée structurée — tout vient du texte visible
 *
 * Les captures sont volontairement INCOMPLÈTES en fraîcheur : on ne teste pas
 * le prix ni le stock du moment, mais la STRUCTURE de la détection.
 *   node test/test_real_pages.mjs
 */
import { readFileSync } from 'fs';
import { gunzipSync } from 'zlib';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { parseShopPage } from '../src/shop_parsers.js';

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const load = (n) => gunzipSync(readFileSync(join(dir, n + '.html.gz'))).toString('utf8');

// ─── philibert fiche vivante : display EV08 ───
{
  const html = load('philibert_ev08');
  const r = parseShopPage(html, 'https://www.philibertnet.com/fr/pokemon/146287-pokemon-ev08-ecarlate-et-violet-etincelles-deferlantes-boite-de-36-boosters-820650569159.html', {
    msrpEur: 215.64, shopId: 'philibertnet'
  });
  check('philibert ev08 : pas protection (g-recaptcha du formulaire contact ≠ blocage)', r.status !== 'protection_detectee', r.status);
  check('philibert ev08 : prix jsonld 219.95 extrait', r.price_eur === 219.95, String(r.price_eur));
  check('philibert ev08 : stock détecté malgré absence availability jsonld', r.in_stock === true, r.status);
  check('philibert ev08 : +2% vs PPC -> alerte valide', r.status === 'stock_ok_prix_valide' && r.should_alert === true, r.status);
}

// ─── philibert fiche vivante : ETB ME02 au-dessus du plafond ───
{
  const html = load('philibert_me02');
  const r = parseShopPage(html, 'https://www.philibertnet.com/fr/pokemon/165818-pokemon-coffret-dresseur-delite-mega-evolution-flammes-fantasmagoriques-boite-descellee-2100001255800.html', {
    msrpEur: 54.99, shopId: 'philibertnet'
  });
  check('philibert me02 : prix 74.95 extrait', r.price_eur === 74.95, String(r.price_eur));
  check('philibert me02 : +36% -> hors_plafond, pas d alerte', r.status === 'hors_plafond_20pct' && r.should_alert === false, r.status);
}

// ─── philibert fiches délistées -> morphing catégorie détecté ───
for (const [n, url] of [
  ['philibert_bdl', 'https://www.philibertnet.com/fr/pokemon/153282-pokemon-ecarlate-et-violet-evolutions-prismatiques-bundle-6-boosters-196214106154.html'],
  ['philibert_trove', 'https://www.philibertnet.com/fr/la-mer-azurite/143952-lorcana-le-tresor-des-illumineurs-la-mer-azurite-4050368984340.html']
]) {
  const html = load(n);
  const r = parseShopPage(html, url, { msrpEur: 50, shopId: 'philibertnet' });
  check(n + ' : morphing catégorie détecté -> en_attente', r.status === 'en_attente', r.status);
  check(n + ' : JAMAIS de faux stock depuis catégorie', r.in_stock === false && r.should_alert === false);
}

// ─── play-in : rupture via jsonld au-delà de 420k ───
{
  const html = load('playin_etb');
  const r = parseShopPage(html, 'https://www.play-in.com/fr/produit/567915/coffret-dresseur-d-elite-etb-pokemon-evolutions-prismatiques-ev8-5-fr', {
    msrpEur: 59.99, shopId: 'playin'
  });
  check('playin etb : rupture détectée (jsonld Product a 496k)', r.status === 'rupture', r.status);
  check('playin etb : prix 149.9 extrait malgré la profondeur', r.price_eur === 149.9, String(r.price_eur));
}

// ─── parkage : rupture par le texte seul (aucune donnée structurée) ───
{
  const html = load('parkage_ra03');
  const r = parseShopPage(html, 'https://www.parkage.com/fr/1055881-display-of-24-boosters-quarter-century-bonanza', {
    msrpEur: 109.99, shopId: 'parkage'
  });
  check('parkage ra03 : rupture via « non disponible » texte', r.status === 'rupture', r.status);
  check('parkage ra03 : pas de prix fantaisie inventé', r.price_eur == null, String(r.price_eur));
}

// ─── budget CPU : le parse doit rester compatible 10 ms/tick ───
{
  const html = load('playin_etb');
  for (let i = 0; i < 3; i++) parseShopPage(html, 'https://x.test/', { msrpEur: 50 });
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 20; i++) parseShopPage(html, 'https://x.test/', { msrpEur: 50 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 20;
  check('parse page decisive < 2.5 ms (budget CPU plan gratuit)', ms < 2.5, ms.toFixed(2) + ' ms');
}

console.log(`\n${passed} réussis, ${failed} échoués`);
process.exit(failed ? 1 : 0);
