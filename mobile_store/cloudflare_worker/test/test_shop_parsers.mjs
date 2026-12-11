/**
 * Tests unitaires src/shop_parsers.js — Lot W2a
 *   node test/test_shop_parsers.mjs
 */
import { parseShopPage, extractJsonLdOffers, truncateHtml, PARSE_MAX_BYTES } from '../src/shop_parsers.js';

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

const MSRP = 54.99;

// ─── 1. JSON-LD en stock, prix sous le plafond ───
{
  const html = `<html><head><script type="application/ld+json">
    {"@context":"https://schema.org","@type":"Product","name":"ETB Pokemon",
     "offers":{"@type":"Offer","price":"54.90","priceCurrency":"EUR","availability":"https://schema.org/InStock"}}
    </script></head><body>fiche</body></html>`;
  const r = parseShopPage(html, 'https://www.philibertnet.com/fr/pokemon/123-etb', { msrpEur: MSRP, shopId: 'philibertnet' });
  check('jsonld stock -> stock_ok_prix_valide', r.status === 'stock_ok_prix_valide', r.status);
  check('jsonld prix conserve', r.price_eur === 54.9, String(r.price_eur));
  check('jsonld alerte active', r.should_alert === true);
}

// ─── 2. Rupture explicite + carrousel « Ajouter au panier » similaire ───
{
  const html = `<html><body>
    <h1>ETB Pokemon Écarlate</h1>
    <p class="stock">Actuellement en rupture de stock</p>
    <div class="similar-products">Produits similaires
      <div>Booster X <button>Ajouter au panier</button></div>
      <div>Coffret Y <button>Ajouter au panier</button></div>
    </div></body></html>`;
  const r = parseShopPage(html, 'https://www.play-in.com/fr/pokemon/999-etb', { msrpEur: MSRP, shopId: 'playin' });
  check('rupture prioritaire sur carrousel', r.status === 'rupture', r.status);
  check('pas de fausse alerte', r.should_alert === false);
}

// ─── 3. Hors plafond +20 % ───
{
  const html = `<html><head><script type="application/ld+json">
    {"@type":"Product","offers":{"@type":"Offer","price":"89.00","priceCurrency":"EUR","availability":"https://schema.org/InStock"}}
    </script></head><body></body></html>`;
  const r = parseShopPage(html, 'https://www.parkage.com/fr/p55', { msrpEur: MSRP, shopId: 'parkage' });
  check('89 € vs PPC 54.99 -> hors_plafond_20pct', r.status === 'hors_plafond_20pct', r.status);
  check('hors plafond sans alerte', r.should_alert === false);
}

// ─── 4. Vendeur tiers marketplace (fnac adapter) ───
{
  const html = `<html><head><script type="application/ld+json">
    {"@type":"Product","offers":{"@type":"Offer","price":"54.90","priceCurrency":"EUR",
     "availability":"https://schema.org/InStock","seller":{"@type":"Organization","name":"JapaShop25"}}}
    </script></head><body></body></html>`;
  const r = parseShopPage(html, 'https://www.fnac.com/p123', { msrpEur: MSRP, shopId: 'fnac' });
  check('vendeur tiers signale dans le message', /Vendeur tiers/i.test(r.message), r.message);
}

// ─── 5. Fallback regex borne : seuil livraison offerte ignore ───
{
  const html = `<html><body><h1>ETB Pokemon</h1>
    <p>Livraison offerte dès 19,99 € d'achat</p>
    <button>Ajouter au panier</button></body></html>`;
  const r = parseShopPage(html, 'https://www.cultura.com/p7', { msrpEur: MSRP, shopId: 'cultura' });
  check('seuil port non interprete comme prix', r.price_eur === null, String(r.price_eur));
}

// ─── 6. Fallback regex dans la bande conserve ───
{
  const html = `<html><body><h1>ETB Pokemon</h1>
    <p>Prix : 54,90 €</p>
    <button>Ajouter au panier</button></body></html>`;
  const r = parseShopPage(html, 'https://www.cultura.com/p8', { msrpEur: MSRP, shopId: 'cultura' });
  check('prix texte plausible conserve', r.price_eur === 54.9, String(r.price_eur));
}

// ─── 7. Prix JSON-LD promo aggressive NON borne (vraie alerte) ───
{
  const html = `<html><head><script type="application/ld+json">
    {"@type":"Product","offers":{"@type":"Offer","price":"29.99","priceCurrency":"EUR","availability":"https://schema.org/InStock"}}
    </script></head><body></body></html>`;
  const r = parseShopPage(html, 'https://www.parkage.com/fr/p9', { msrpEur: MSRP, shopId: 'parkage' });
  check('promo jsonld 29.99 conservee (exempte de borne)', r.price_eur === 29.99, String(r.price_eur));
  check('promo jsonld alerte', r.should_alert === true && r.status === 'stock_ok_prix_valide', r.status);
}

// ─── 8. Precommande ouverte ───
{
  const html = `<html><head><script type="application/ld+json">
    {"@type":"Product","offers":{"@type":"Offer","price":"54.99","priceCurrency":"EUR","availability":"https://schema.org/PreOrder"}}
    </script></head><body></body></html>`;
  const r = parseShopPage(html, 'https://www.philibertnet.com/fr/p10', { msrpEur: MSRP, shopId: 'philibertnet' });
  check('preorder jsonld -> precommande_ok_prix_valide', r.status === 'precommande_ok_prix_valide', r.status);
}

// ─── 9. Anti-bot detecte ───
{
  const html = `<html><body><div class="cf-challenge">Verify you are human</div></body></html>`;
  const r = parseShopPage(html, 'https://www.smythstoys.com/fr/p11', { msrpEur: MSRP, shopId: 'smyths' });
  check('anti-bot -> protection_detectee', r.status === 'protection_detectee', r.status);
  check('anti-bot backoff', r.needs_backoff === true);
}

// ─── 10. AggregateOffer : extraction lowPrice + flag aggregate ───
{
  const html = `<script type="application/ld+json">
    {"@type":"Product","offers":{"@type":"AggregateOffer","lowPrice":"49.99","priceCurrency":"EUR","availability":"https://schema.org/InStock"}}
    </script>`;
  const offers = extractJsonLdOffers(html);
  check('aggregate lowPrice extrait', offers.length === 1 && offers[0].price === 49.99, JSON.stringify(offers));
  check('aggregate flag pose', offers.length === 1 && offers[0].aggregate === true);
}

// ─── 11. @graph multi-blocs ───
{
  const html = `<script type="application/ld+json">
    {"@context":"https://schema.org","@graph":[
      {"@type":"WebPage"},
      {"@type":"Product","offers":{"@type":"Offer","price":"54.90","priceCurrency":"EUR","availability":"https://schema.org/OutOfStock"}}
    ]}</script>`;
  const r = parseShopPage('<html><head>' + html + '</head><body></body></html>', 'https://www.micromania.fr/p12', { msrpEur: MSRP, shopId: 'micromania' });
  check('@graph outofstock -> rupture', r.status === 'rupture', r.status);
}

// ─── 12. Troncature propre ───
{
  const big = 'x'.repeat(PARSE_MAX_BYTES + 50_000);
  const t = truncateHtml(big);
  check('troncature a PARSE_MAX_BYTES', t.length === PARSE_MAX_BYTES, String(t.length));
}

// ─── 13. Page recherche vide -> bientot_disponible ───
{
  const html = `<html><body><p>Aucun produit ne correspond à votre recherche</p></body></html>`;
  const r = parseShopPage(html, 'https://www.philibertnet.com/fr/recherche?s=etb+151', { msrpEur: MSRP, shopId: 'philibertnet' });
  check('recherche vide -> bientot_disponible', r.status === 'bientot_disponible', r.status);
}

// ─── 14. Conversion de prix formats fr/us ───
{
  const htmlFr = `<html><head><meta property="product:price:amount" content="54,90"></head><body><button>Ajouter au panier</button></body></html>`;
  const r = parseShopPage(htmlFr, 'https://www.espritjeu.com/p13', { msrpEur: MSRP, shopId: 'espritjeu' });
  check('meta prix format fr parse', r.price_eur === 54.9, String(r.price_eur));
}

console.log(`\n${passed} réussis, ${failed} échoués`);
process.exit(failed ? 1 : 0);
