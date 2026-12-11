/**
 * TCG Quant — Logique cron pure (round-robin + anti-rebond) — Node-testable.
 * Aucune entrée/sortie réseau ici : fonctions déterministes injectées dans le worker.
 */

export const CRON_BATCH_SIZE = 5;        // 4 à 6 offres par tick — budget CPU plan gratuit
export const REBOUND_MS = 25 * 60 * 1000; // anti-rebond 25 min par (produit, boutique)

/**
 * Liste plate des offres à contrôler. Les produits `hot` apparaissent en double
 * → contrôlés ~2× plus souvent par le curseur tournant. Les offres `manual_only`
 * (anti-bot fort : Amazon, Pokémon Center, RK9) sont exclues — inutile de gaspiller
 * des ticks sur des pages qui renverront protection_detectee.
 */
export function buildCheckList(catalog) {
  // Entrelacement : 1re passe = toutes les offres, 2e passe = les hot uniquement.
  // Les doublons hot consécutifs feraient fetcher la même offre 2 fois dans le
  // même lot de 5 — duplication pure de CPU et de requêtes boutiques.
  const passes = [[], []];
  for (const prod of catalog) {
    const hot = prod.priority === 'hot';
    for (const offer of prod.offers || []) {
      if (offer.manual_only) continue;
      const entry = {
        key: prod.key,
        shop: offer.shop,
        url: offer.url,
        msrp_eur: prod.msrp_eur,
        max_price_eur: prod.max_price_eur || null,
        hot
      };
      passes[0].push(entry);
      if (hot) passes[1].push(entry);
    }
  }
  return passes[0].concat(passes[1]);
}

/**
 * Sélectionne le lot du tick par curseur tournant — avance circulairement,
 * sans jamais sauter ni répéter hors cycle complet.
 */
export function pickBatch(list, cursor, size = CRON_BATCH_SIZE) {
  if (!list.length) return { batch: [], nextCursor: 0 };
  const n = list.length;
  const start = ((cursor % n) + n) % n;
  const batch = [];
  for (let i = 0; i < Math.min(size, n); i++) {
    batch.push(list[(start + i) % n]);
  }
  return { batch, nextCursor: (start + batch.length) % n };
}

/** Clé d'état stable par offre — boutique + empreinte courte de l'URL. */
export function offerStateKey(shop, url) {
  let h = 0;
  const s = String(url || '');
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return String(shop || 'shop') + '|' + (h >>> 0).toString(36);
}

/**
 * Décision d'alerte — miroir de la règle Lot W1 :
 *  - alerte uniquement au passage réel en disponibilité / précommande valide
 *    (changement de statut OU première détection)
 *  - anti-rebond : pas de ré-alerte sous 25 min…
 *  - …SAUF baisse de prix réelle (l'utilisateur veut le savoir vite)
 */
export function decideAlert(prevOfferState, parsed, nowMs, reboundMs = REBOUND_MS) {
  const out = { alert: false, price_drop: false, reason: '' };
  if (!parsed || !parsed.should_alert) return out;

  const prevStatus = prevOfferState && prevOfferState.status ? prevOfferState.status : '';
  const lastAlertAt = prevOfferState && prevOfferState.last_alert_at ? Date.parse(prevOfferState.last_alert_at) : 0;
  const prevPrice = prevOfferState && prevOfferState.price_eur != null ? Number(prevOfferState.price_eur) : 0;
  const newPrice = parsed.price_eur != null ? Number(parsed.price_eur) : 0;

  const priceDrop = newPrice > 0 && prevPrice > 0 && newPrice < prevPrice - 0.009
    && prevStatus === parsed.status;
  out.price_drop = priceDrop;

  const firstEver = !lastAlertAt;
  const statusChanged = prevStatus !== parsed.status;
  if (!(firstEver || statusChanged || priceDrop)) {
    out.reason = 'pas_de_changement';
    return out;
  }
  const withinRebound = lastAlertAt && (nowMs - lastAlertAt) < reboundMs;
  if (withinRebound && !priceDrop) {
    out.reason = 'anti_rebond_25min';
    return out;
  }
  out.alert = true;
  out.reason = priceDrop ? 'baisse_de_prix' : (firstEver ? 'premiere_detection' : 'changement_statut');
  return out;
}

/** Résumé consolidé par produit pour /watch/feed — pastilles boutiques en un coup d'œil. */
export function summarizeProduct(prod, offersState) {
  const shops = [];
  let lastChecked = 0;
  for (const offer of prod.offers || []) {
    const st = offersState[offerStateKey(offer.shop, offer.url)];
    if (st && st.last_checked_at) {
      const ts = Date.parse(st.last_checked_at);
      if (ts > lastChecked) lastChecked = ts;
    }
    shops.push({
      shop: offer.shop,
      url: offer.url,
      manual_only: Boolean(offer.manual_only),
      status: st ? st.status : 'non_controle',
      price_eur: st ? st.price_eur : null,
      in_stock: st ? !!st.in_stock : false,
      is_preorder: st ? !!st.is_preorder : false,
      last_checked_at: st ? (st.last_checked_at || '') : '',
      message: st ? String(st.message || '').slice(0, 160) : ''
    });
  }
  return {
    key: prod.key,
    tcg: prod.tcg,
    title: prod.title,
    msrp_eur: prod.msrp_eur,
    priority: prod.priority || 'normal',
    img: prod.img || '',
    fallback_search_url: prod.fallback_search_url || '',
    shops,
    last_checked_at: lastChecked ? new Date(lastChecked).toISOString() : ''
  };
}
