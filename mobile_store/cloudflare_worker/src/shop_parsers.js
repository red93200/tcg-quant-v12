/**
 * TCG Quant — Parseurs boutiques durcis (Worker / Node-testable)
 *
 * Reprend exactement les règles du Lot W1 (tcg_watch.py / shim mobile) :
 *  - JSON-LD structuré prioritaire (AggregateOffer traité avec prudence)
 *  - rupture explicite de la fiche PRIORITAIRE sur les boutons « Ajouter au panier »
 *    des carrousels « Produits similaires »
 *  - fallback prix regex borné dans [0.45×, 3×] du PPC (seuils de livraison offerte)
 *  - vendeur marketplace détecté et signalé
 *  - HTML tronqué proprement pour rester sous le plafond CPU 10 ms du plan gratuit
 *
 * Aucune dépendance — regex + chaînes uniquement (pas de DOM parser : trop coûteux
 * en CPU Worker, et indisponible dans l'isolat).
 */

export const PARSE_MAX_BYTES = 420_000; // zone utile analysée (head + début body + footer produit)

const MAX_MSRP_MARKUP_PCT = 20.0;

const ANTI_BOT_MARKERS = [
  'cf-challenge', 'cf-browser-verification', 'g-recaptcha', 'datadome',
  'x-shield', 'queue-it', 'akamai', 'incapsula', 'captcha-delivery',
  'px-captcha', 'perimeterx', 'are you a robot', 'verify you are human',
  'vérification anti-robot', 'gestiondesrobotspourlecatalogue'
];
// 14 includes() successifs sur ~800k coûtaient ~4 ms par page (profilé) :
// une seule regex alternation ne scanne le document qu'une fois.
const ANTI_BOT_RE = new RegExp(
  ANTI_BOT_MARKERS.map(m => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
  'i'
);

const NEGATIVE_STOCK_PHRASES = [
  'rupture de stock', 'en rupture', 'actuellement indisponible', 'épuisé',
  'epuise', 'produit épuisé', 'out of stock', 'sold out', 'indisponible',
  'n\'est plus disponible', 'plus disponible', 'stock épuisé',
  'temporairement indisponible', 'article indisponible', 'victime de son succès',
  'non disponible actuellement', 'agotado', 'ausverkauft', 'exclu web épuisée',
  'non disponible', 'rupture temporaire', 'ce produit n\'est plus en stock'
];

const POSITIVE_STOCK_PHRASES = [
  'ajouter au panier', 'ajout au panier', 'ajouter au caddie', 'add to cart',
  'add to basket', 'in den warenkorb', 'acheter maintenant', 'commander maintenant',
  'disponible en ligne', 'en stock', 'produit en stock', 'expédié sous 24h',
  'expédition immédiate', 'disponible immédiatement'
];

const COMING_SOON_PHRASES = [
  'bientôt disponible', 'prochainement', 'coming soon', 'disponible prochainement',
  'en précommande prochainement', 'pas encore disponible', 'bientôt en stock',
  'arrive bientôt', 'date de sortie prévue'
];

const PREORDER_OPEN_PHRASES = [
  'précommander', 'pré-commander', 'précommande ouverte', 'précommandes ouvertes',
  'précommandez', 'preorder now', 'pre-order now', 'réservez maintenant',
  'réserver maintenant', 'précommande disponible'
];

const EMPTY_SEARCH_PHRASES = [
  'aucun produit ne correspond', 'aucun résultat', 'no results', 'aucune offre disponible',
  'pas de résultat', '0 résultat', 'aucun article trouvé'
];

const CURRENCY_SAFE_EUR = { EUR: 1.0, USD: 0.92, GBP: 1.17, CHF: 1.05, CAD: 0.68 };

// Adaptateurs par enseigne : phrases complémentaires observées sur le terrain.
const SHOP_ADAPTERS = {
  philibertnet: {
    extra_positive: ['ajouter à ma liste', 'disponibilité : en stock'],
    extra_negative: ['disponibilité : épuisé', 'disponibilité : en rupture'],
    extra_preorder: ['disponibilité : précommande']
  },
  playin: {
    extra_positive: ['dispo web', 'en stock à l\'entrepôt'],
    extra_negative: ['non disponible pour le moment']
  },
  parkage: {
    extra_positive: ['disponible - expédié sous 24/48h'],
    extra_negative: ['produit indisponible']
  },
  smyths: {
    extra_positive: ['ajouter au panier', 'disponible en magasin'],
    extra_negative: ['article épuisé', 'actuellement indisponible en ligne']
  },
  micromania: {
    extra_positive: ['en stock en ligne', 'ajouter au panier'],
    extra_negative: ['non disponible en ligne', 'produit plus commercialisé'],
    marketplace_hint: 'micromania marketplace'
  },
  espritjeu: {
    extra_positive: ['ajouter au panier', 'en stock'],
    extra_negative: ['produit épuisé', 'épuisé']
  },
  fnac: {
    marketplace_warning: true,
    extra_negative: ['produit indisponible', 'temporairement en rupture de stock']
  },
  cultura: {
    extra_positive: ['ajouter au panier', 'disponible en ligne'],
    extra_negative: ['indisponible en ligne', 'produit non disponible']
  }
};

function toFloatPrice(raw) {
  if (raw == null) return null;
  let s = String(raw).trim().replace(/[€$£\s ]/g, '');
  // format fr : 1 234,56 -> 1234.56 ; format us : 1,234.56 -> 1234.56
  if (/^\d{1,3}(\.\d{3})*(,\d{1,2})$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})*(\.\d{1,2})$/.test(s)) {
    s = s.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(s)) {
    s = s.replace(',', '.');
  }
  const v = parseFloat(s);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * Texte visible — stripping LINÉAIRE manuel (indexOf), zéro regex sur le brut.
 * Les regex lazy à backtracking coûtaient 3-6 ms/page, incompatible avec le
 * budget CPU 10 ms du plan gratuit. Ici : une passe native indexOf, le texte
 * visible réel ne fait que 5-30k une fois scripts/méga-menus éliminés.
 */
function visibleProductText(html) {
  const s = String(html || '');
  const parts = [];
  let pos = 0;
  const low = s.toLowerCase();
  while (pos < s.length) {
    const lt = low.indexOf('<', pos);
    if (lt < 0) { parts.push(s.slice(pos)); break; }
    if (lt > pos) parts.push(s.slice(pos, lt));
    // balise ouvrante de bloc a sauter ?
    let skipEnd = null;
    for (const [tag, closer] of [['<script', '</script>'], ['<style', '</style>'], ['<noscript', '</noscript>'], ['<!--', '-->']]) {
      if (low.startsWith(tag, lt)) { skipEnd = closer; break; }
    }
    if (skipEnd) {
      const close = low.indexOf(skipEnd, lt + 4);
      pos = close < 0 ? s.length : close + skipEnd.length;
    } else {
      const gt = low.indexOf('>', lt);
      pos = gt < 0 ? s.length : gt + 1;
    }
    parts.push(' ');
  }
  return parts.join('').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ').toLowerCase();
}

/** Troncature propre : head complet + corps tronqué à la limite CPU. */
export function truncateHtml(html) {
  const s = String(html || '');
  if (s.length <= PARSE_MAX_BYTES) return s;
  return s.slice(0, PARSE_MAX_BYTES);
}

/** Extraction des offres JSON-LD Product/Offer — scan linéaire indexOf (CPU). */
export function extractJsonLdOffers(html) {
  const offers = [];
  const s = String(html || '');
  // scan en casse directe : l'attribut type="application/ld+json" est en
  // minuscules chez toutes les boutiques observées — évite de re-copier 800k.
  const blocks = [];
  let scan = 0;
  while (scan < s.length) {
    const hit = s.indexOf('ld+json', scan);
    if (hit < 0) break;
    const gt = s.indexOf('>', hit);
    if (gt < 0) break;
    const close = s.indexOf('</script>', gt);
    if (close < 0) break;
    blocks.push(s.slice(gt + 1, close));
    scan = close + 9;
  }
  for (const raw of blocks) {
    // JSON.parse est le poste de coût suivant : sauter les blocs manifestement
    // non-produit (BreadcrumbList, Review…) — test chaîne ~100× moins cher.
    if (!raw.includes('Offer') && !raw.includes('Product') && !raw.includes('price')) continue;
    let doc;
    try { doc = JSON.parse(raw.trim()); } catch (e) { continue; }
    const nodes = [];
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      nodes.push(n);
      if (n['@graph']) walk(n['@graph']);
      if (n.mainEntity) walk(n.mainEntity);
    };
    walk(doc);
    for (const node of nodes) {
      const types = []
        .concat(node['@type'] || [])
        .map(x => String(x).toLowerCase());
      const isProduct = types.includes('product');
      const rawOffers = isProduct ? node.offers : (types.includes('offer') ? node : null);
      if (!rawOffers) continue;
      const list = Array.isArray(rawOffers) ? rawOffers : [rawOffers];
      let agg = null;
      if (!Array.isArray(rawOffers) && rawOffers && String(rawOffers['@type'] || '').toLowerCase() === 'aggregateoffer') {
        agg = rawOffers;
      }
      for (const off of list) {
        if (!off || typeof off !== 'object') continue;
        const priceRaw = off.price != null ? off.price
          : (off.priceSpecification && off.priceSpecification.price != null ? off.priceSpecification.price
          : (agg && agg.lowPrice != null ? agg.lowPrice : null));
        const price = toFloatPrice(priceRaw);
        const cur = String(off.priceCurrency || (off.priceSpecification && off.priceSpecification.priceCurrency) || (agg && agg.priceCurrency) || 'EUR').trim().toUpperCase();
        let seller = '';
        if (off.seller && typeof off.seller === 'object') seller = String(off.seller.name || '');
        else if (off.seller) seller = String(off.seller);
        const avail = String(off.availability || '').replace(/^https?:\/\/schema\.org\//i, '');
        if (avail || price != null) {
          offers.push({
            price,
            availability: avail,
            currency: cur,
            seller,
            aggregate: Boolean(agg),
            itemCondition: String(off.itemCondition || '')
          });
        }
      }
    }
  }
  return offers;
}

function hostKey(url) {
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    for (const key of Object.keys(SHOP_ADAPTERS)) {
      if (h.includes(key)) return key;
    }
    return '';
  } catch (e) { return ''; }
}

function isSearchUrl(url) {
  try {
    const u = new URL(url);
    const target = (u.pathname + '?' + u.search).toLowerCase();
    return ['/recherche', '/search', 'catalogsearch', 'searchresult', 'search-show', 'resultat_recherche', '/s?k=', 'search_query=']
      .some(tok => target.includes(tok));
  } catch (e) { return false; }
}

/**
 * Analyse une page produit. Signature alignée sur le Lot W1.
 * @returns statut parmi stock_ok_prix_valide / precommande_ok_prix_valide /
 *   hors_plafond_20pct / precommande_hors_plafond / rupture / bientot_disponible /
 *   indetermine / protection_detectee / en_attente
 */
export function parseShopPage(htmlText, url, opts = {}) {
  const msrp = Number(opts.msrpEur || 0);
  const maxPrice = Number(opts.maxPriceEur || 0) > 0 ? Number(opts.maxPriceEur) : null;
  const strict20 = opts.strict20 !== false;
  const httpStatus = Number(opts.httpStatus || 200);
  const shopId = opts.shopId || hostKey(url);
  const adapter = SHOP_ADAPTERS[shopId] || {};

  const cap20 = msrp > 0 ? Math.round(msrp * (1 + MAX_MSRP_MARKUP_PCT / 100) * 100) / 100 : null;
  const effectiveCap = strict20 && cap20 != null
    ? (maxPrice != null ? Math.min(cap20, maxPrice) : cap20)
    : (maxPrice != null ? maxPrice : cap20);

  const fail = (status, msg, extra) => Object.assign({
    status, should_alert: false, needs_backoff: false, in_stock: false,
    is_preorder: false, price_eur: null, currency: 'EUR', markup_pct: null,
    effective_cap_eur: effectiveCap, seller: '', message: msg
  }, extra || {});

  const bodyFull = String(htmlText || '');
  const low = bodyFull.toLowerCase();

  // Anti-bot : les marqueurs ne sont probants que sur une INTERSTITIELLE (page
  // petite sans contenu produit). g-recaptcha & co figurent en légitime sur les
  // vraies fiches grandes (formulaire contact philibert, smyths…) — un marqueur
  // dans une page riche n'est PAS une preuve de blocage.
  const small = bodyFull.length < 100_000;
  const antiBotHit = small && ANTI_BOT_RE.test(bodyFull);
  if ([403, 429, 503].includes(httpStatus) || antiBotHit) {
    return fail('protection_detectee', `Protection anti-bot détectée (HTTP ${httpStatus}) — offre marquée manuelle.`, { needs_backoff: true });
  }

  // Fiche délistée/morphée : certaines boutiques (philibert) réécrivent l'URL
  // d'un produit retiré en page CATÉGORIE avec HTTP 200 — canonical ≠ fiche.
  // Sans ce garde-fou, les boutons « ajouter au panier » de la catégorie
  // déclencheraient de faux restocks.
  const mCanon = /<link[^>]+rel=["']canonical["'][^>]*>/i.exec(bodyFull.slice(0, 60000));
  if (mCanon) {
    const mHref = /href=["']([^"']+)["']/i.exec(mCanon[0]);
    if (mHref) {
      const reqIds = (url.match(/\d{5,}/g) || []);
      const canonPath = mHref[1].toLowerCase();
      const idMissing = reqIds.some(id => !canonPath.includes(id));
      if (reqIds.length && idMissing) {
        return fail('en_attente', 'Fiche retirée par la boutique (redirection catégorie) — en attente de référencement.');
      }
    }
  }

  // JSON-LD + texte visible : extraction sur le HTML COMPLET — des boutiques
  // (play-in) placent le bloc Product au-delà de 420k, et philibert noie le bloc
  // produit sous 400k+ de méga-menu. Le texte visible décodé ne fait que 5-30k :
  // c'est lui la vraie zone utile, pas le HTML brut tronqué.
  const offers = extractJsonLdOffers(bodyFull);
  const body = bodyFull;
  // visibilité calculée à la demande uniquement (parsing adaptatif) :
  // si le JSON-LD tranche, le scan texte — poste de coût principal — est omis.
  let visibleTxtCache = null;
  const visibleTxt = () => {
    if (visibleTxtCache == null) visibleTxtCache = visibleProductText(bodyFull);
    return visibleTxtCache;
  };
  let best = null;
  for (const off of offers) {
    const av = String(off.availability || '').toLowerCase();
    const isPre = ['preorder', 'presale', 'backorder'].some(t => av.includes(t));
    const inSt = isPre || ['instock', 'limitedavailability', 'onlineonly'].some(t => av.includes(t));
    const outSt = ['outofstock', 'soldout', 'discontinued'].some(t => av.includes(t));
    if (inSt && !outSt) {
      if (!best || (off.price != null && (best.price == null || off.price < best.price))) {
        best = Object.assign({}, off, { _in: true, _out: false, _pre: isPre });
      }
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
      if (m) { rawPrice = toFloatPrice(m[1]); if (rawPrice != null) break; }
    }
    const mCur = /priceCurrency["']?\s*[:=]\s*["']([A-Z]{3})["']/.exec(body);
    if (mCur) currency = mCur[1].toUpperCase();
    if (rawPrice == null) {
      const txt = visibleTxt().slice(0, 30000);
      const tp = /(?:prix|price|tarif)\D{0,25}(\d{1,4}(?:[.,]\d{1,2})?)\s*(€|eur|usd|\$|£)?/i.exec(txt)
        || /(\d{1,4}[.,]\d{2})\s*€/.exec(txt);
      if (tp) {
        rawPrice = toFloatPrice(tp[1]);
        const curMap = { '€': 'EUR', 'eur': 'EUR', 'usd': 'USD', '$': 'USD', '£': 'GBP' };
        if (tp[2] && curMap[String(tp[2]).toLowerCase()]) currency = curMap[String(tp[2]).toLowerCase()];
      }
    }
  }

  // Borne anti-bruit du Lot W1 : un prix regex hors [45 %, 300 %] du PPC est presque
  // toujours un seuil de livraison offerte ou une mention marketing — on l'ignore.
  // Le JSON-LD structuré reste exempté : une vraie promo agressive doit pouvoir alerter.
  if (rawPrice != null && msrp > 0 && !best) {
    if (rawPrice < msrp * 0.45 || rawPrice > msrp * 3.0) rawPrice = null;
  }

  let priceEur = null;
  if (rawPrice != null) priceEur = Math.round(rawPrice * (CURRENCY_SAFE_EUR[currency] || 1.0) * 100) / 100;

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

  // Parsing adaptatif : quand le JSON-LD tranche (in/out), l'analyse texte —
  // poste de coût CPU principal — est purement sautée (budget 10 ms plan gratuit).
  const jsonldDecisive = !!(best && best._in !== null);
  let hasNegative = false, hasComing = false, hasPreOpen = false, hasPositive = false;

  if (!jsonldDecisive) {
    let cleaned = visibleTxt();
    if (isSearchUrl(url)) {
      if (EMPTY_SEARCH_PHRASES.some(p => cleaned.includes(p))) {
        return fail('bientot_disponible', 'Pas encore référencé sur cette boutique — surveillance active avant mise en ligne.');
      }
      if (!best && priceEur == null) {
        return fail('en_attente', 'Page de recherche multi-résultats sans tarif produit isolé.');
      }
    }

    const negPhrases = NEGATIVE_STOCK_PHRASES.concat(adapter.extra_negative || []);
    const posPhrases = POSITIVE_STOCK_PHRASES.concat(adapter.extra_positive || []);
    const prePhrases = PREORDER_OPEN_PHRASES.concat(adapter.extra_preorder || []);

    hasNegative = negPhrases.some(p => cleaned.includes(p));
    negPhrases.forEach(p => { cleaned = cleaned.split(p).join(' '); });
    hasComing = COMING_SOON_PHRASES.some(p => cleaned.includes(p));
    hasPreOpen = prePhrases.some(p => cleaned.includes(p));
    hasPositive = posPhrases.some(p => cleaned.includes(p));
    if (hasPreOpen && !hasNegative) isPreorder = true;

    if (inStock == null) {
      // Priorité à la rupture explicite de la fiche : les blocs « Produits similaires »
      // contiennent souvent des boutons « Ajouter au panier » sans rapport (Lot W1).
      if (hasNegative) { inStock = false; outStock = true; }
      else if (hasPreOpen || hasPositive) inStock = true;
      else if (hasComing) inStock = false;
    }
  }

  const markupPct = (priceEur != null && msrp > 0) ? Math.round(((priceEur / msrp) - 1) * 1000) / 10 : null;
  let sellerWarn = '';
  if (adapter.marketplace_warning && seller) {
    const brand = shopId.split('(')[0].split(/\s+/)[0].toLowerCase();
    if (brand && !seller.toLowerCase().includes(brand)) {
      sellerWarn = ` (Vendeur tiers détecté : ${seller} — vérifiez avant de payer)`;
    }
  }
  const base = {
    needs_backoff: false, in_stock: !!inStock, is_preorder: isPreorder,
    price_eur: priceEur, currency, markup_pct: markupPct,
    effective_cap_eur: effectiveCap, seller
  };

  if (inStock && isSearchUrl(url)) {
    // Une page recherche peut embarquer le JSON-LD de produits tiers (listes) —
    // jamais d'alerte stock ferme depuis une recherche : signal faible honnête.
    return Object.assign({
      status: 'en_attente', should_alert: false,
      message: 'Produit apparemment référencé sur cette boutique — à confirmer sur la fiche.'
    }, base, { in_stock: false });
  }
  if (inStock) {
    if (priceEur != null && effectiveCap != null && priceEur > effectiveCap) {
      const overStatus = isPreorder ? 'precommande_hors_plafond' : 'hors_plafond_20pct';
      const kindLbl = isPreorder ? 'Précommande détectée' : 'En stock';
      return Object.assign({
        status: overStatus, should_alert: false,
        message: `${kindLbl} à ${priceEur.toFixed(2)} € (${markupPct != null ? (markupPct >= 0 ? '+' : '') + markupPct.toFixed(1) : '?'} % vs PPC) : au-dessus du plafond (${effectiveCap.toFixed(2)} €).${sellerWarn}`
      }, base);
    }
    const priceTxt = priceEur != null ? `${priceEur.toFixed(2).replace('.', ',')} €` : 'prix à confirmer';
    const pctTxt = markupPct != null ? ` (${(markupPct >= 0 ? '+' : '') + markupPct.toFixed(1)} % vs PPC)` : '';
    if (isPreorder) {
      return Object.assign({
        status: 'precommande_ok_prix_valide', should_alert: true,
        message: `Précommande ouverte à ${priceTxt}${pctTxt}.${sellerWarn}`
      }, base);
    }
    return Object.assign({
      status: 'stock_ok_prix_valide', should_alert: true,
      message: `Disponible à ${priceTxt}${pctTxt}.${sellerWarn}`
    }, base);
  }
  if (hasComing && !outStock) {
    return Object.assign({ status: 'bientot_disponible', should_alert: false, message: 'Fiche « Bientôt disponible » en veille.' }, base, { in_stock: false });
  }
  if (outStock || inStock === false) {
    return Object.assign({ status: 'rupture', should_alert: false, message: 'Actuellement en rupture / précommandes épuisées.' }, base, { in_stock: false });
  }
  return Object.assign({ status: 'indetermine', should_alert: false, message: 'Disponibilité non structurée sur cette page.' }, base, { in_stock: false });
}
