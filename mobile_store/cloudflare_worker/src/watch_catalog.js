/**
 * TCG Quant — Catalogue curaté des produits scellés surveillés par le Cron.
 *
 * Règles d'édition :
 *  - `offers[].url` : uniquement de VRAIES fiches produits HTTPS vérifiées vivantes
 *    (elles répondent même quand le produit est délisté des recherches — c'est
 *    précisément ce qui permet de détecter le restock).
 *  - `manual_only: true` pour les boutiques à anti-bot fort (Amazon, Pokémon
 *    Center, RK9) — le Cron les saute pour ne pas gaspiller de ticks.
 *  - `search_watch: true` : offre de type page recherche — signal plus faible
 *    (détecte le référencement du produit) mais légitime quand aucune fiche
 *    produit n'existe encore. Jamais d'alerte stock ferme depuis une recherche.
 *  - `msrp_eur` : Prix Public Conseillé FR estimé — la marge ±20 % filtre le
 *    scalping ; documenter le raisonnement en commentaire si incertain.
 *  - Les clés (`key`) sont stables et sans accents : elles deviennent les topics
 *    FCM `drop_<key>` — ne JAMAIS renommer une clé en production.
 *  - priority 'hot' = contrôlé ~2× plus souvent par le curseur tournant.
 */

export const WATCH_CATALOG = [
  // ═══ Pokémon ═══
  {
    key: 'pk_pre_etb',
    tcg: 'Pokemon',
    title: 'Coffret Dresseur d\'Élite — Évolutions Prismatiques (EV8.5)',
    msrp_eur: 59.99, // PPC constaté set spécial (ETB classique 54.99 + prime set .5)
    priority: 'hot',
    img: 'https://assets.tcgdex.net/fr/sv/sv08.5/161/high.webp',
    fallback_search_url: 'https://www.smythstoys.com/fr/fr-fr/search/?text=Pokemon+Evolutions+Prismatiques',
    offers: [
      { shop: 'playin', url: 'https://www.play-in.com/fr/produit/567915/coffret-dresseur-d-elite-etb-pokemon-evolutions-prismatiques-ev8-5-fr' },
      { shop: 'cultura', url: 'https://www.cultura.com/catalogsearch/result/?q=Pokemon+Evolutions+Prismatiques+Elite', search_watch: true, manual_only: true }
    ]
  },
  {
    key: 'pk_pre_bdl',
    tcg: 'Pokemon',
    title: 'Bundle 6 Boosters — Évolutions Prismatiques (EV8.5)',
    msrp_eur: 39.99, // intermédiaire entre le bundle standard (35.99) et le prix constaté Philibert (44.95)
    priority: 'hot',
    img: 'https://assets.tcgdex.net/fr/sv/sv08.5/161/high.webp',
    fallback_search_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Pokemon+Evolutions+Prismatiques+Bundle',
    offers: [
      { shop: 'philibert', url: 'https://www.philibertnet.com/fr/pokemon/153282-pokemon-ecarlate-et-violet-evolutions-prismatiques-bundle-6-boosters-196214106154.html' },
      { shop: 'playin', url: 'https://www.play-in.com/fr/recherche?s=Pokemon+Evolutions+Prismatiques+Bundle', search_watch: true }
    ]
  },
  {
    key: 'pk_me02_etb',
    tcg: 'Pokemon',
    title: 'Coffret Dresseur d\'Élite — Méga-Évolution Flammes Fantasmagoriques (ME02)',
    msrp_eur: 54.99,
    priority: 'hot',
    img: 'https://assets.tcgdex.net/fr/me/me02/188/high.webp',
    fallback_search_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Pokemon+Flammes+Fantasmagoriques+Elite',
    offers: [
      // Philibert incise le film plastique (anti-scalper) — c'est la version réellement vendue.
      { shop: 'philibert', url: 'https://www.philibertnet.com/fr/pokemon/165818-pokemon-coffret-dresseur-delite-mega-evolution-flammes-fantasmagoriques-boite-descellee-2100001255800.html' },
      { shop: 'playin', url: 'https://www.play-in.com/fr/recherche?s=Pokemon+Flammes+Fantasmagoriques+Elite', search_watch: true }
    ]
  },
  {
    key: 'pk_ev08_display',
    tcg: 'Pokemon',
    title: 'Display 36 Boosters — Étincelles Déferlantes (EV8)',
    msrp_eur: 215.64, // 36 × 5.99 PPC booster unitaire
    priority: 'normal',
    img: 'https://assets.tcgdex.net/fr/sv/sv08/238/high.webp',
    fallback_search_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Pokemon+Etincelles+Deferlantes+Boite',
    offers: [
      { shop: 'philibert', url: 'https://www.philibertnet.com/fr/pokemon/146287-pokemon-ev08-ecarlate-et-violet-etincelles-deferlantes-boite-de-36-boosters-820650569159.html' },
      { shop: 'playin', url: 'https://www.play-in.com/fr/produit/557244/boite-de-36-boosters-ecarlate-et-violet-etincelles-deferlantes-pokemon-fr' }
    ]
  },
  {
    key: 'pk_151_bdl',
    tcg: 'Pokemon',
    title: 'Bundle 6 Boosters — Pokémon 151 (SV3.5)',
    msrp_eur: 35.99,
    priority: 'hot',
    img: 'https://assets.tcgdex.net/fr/sv/sv03.5/199/high.webp',
    fallback_search_url: 'https://www.smythstoys.com/fr/fr-fr/search/?text=Pokemon+151+Bundle',
    offers: [
      // Aucune fiche produit bundle vérifiée à ce jour — surveillance du référencement.
      { shop: 'smyths', url: 'https://www.smythstoys.com/fr/fr-fr/search/?text=Pokemon+151+Bundle', search_watch: true, manual_only: true },
      { shop: 'amazon', url: 'https://www.amazon.fr/s?k=pokemon+151+bundle', manual_only: true }
    ]
  },
  {
    key: 'pk_151_booster',
    tcg: 'Pokemon',
    title: 'Booster — Pokémon 151 (SV3.5)',
    msrp_eur: 5.99,
    priority: 'normal',
    img: 'https://assets.tcgdex.net/fr/sv/sv03.5/199/high.webp',
    fallback_search_url: 'https://www.play-in.com/fr/recherche?s=Pokemon+151+Booster',
    offers: [
      { shop: 'playin', url: 'https://www.play-in.com/fr/produit/674636/booster-pokemon-ecarlate-et-violet-151-ev3-5-fr' }
    ]
  },
  {
    key: 'pk_ev08_booster',
    tcg: 'Pokemon',
    title: 'Booster — Étincelles Déferlantes (EV8)',
    msrp_eur: 5.99,
    priority: 'normal',
    img: 'https://assets.tcgdex.net/fr/sv/sv08/238/high.webp',
    fallback_search_url: 'https://www.play-in.com/fr/recherche?s=Pokemon+Etincelles+Deferlantes+Booster',
    offers: [
      { shop: 'playin', url: 'https://www.play-in.com/fr/produit/557243/booster-ecarlate-et-violet-etincelles-deferlantes-pokemon-fr' }
    ]
  },

  // ═══ One Piece ═══
  {
    key: 'op18_display',
    tcg: 'One Piece',
    title: 'Display 24 Boosters — OP-18 La Domination de Dieu (FR)',
    msrp_eur: 119.99, // PPC constaté display OP 24 boosters FR
    priority: 'hot',
    img: 'https://en.onepiece-cardgame.com/images/cardlist/card/OP09-119_p1.png',
    fallback_search_url: 'https://www.parkage.com/fr/recherche?q=One+Piece+OP-18',
    offers: [
      { shop: 'playin', url: 'https://www.play-in.com/fr/produit/685638/display-de-24-boosters-one-piece-tcg-la-domination-de-dieu-op-18-fr' },
      { shop: 'parkage', url: 'https://www.parkage.com/fr/recherche?q=One+Piece+OP-18+Domination', search_watch: true }
    ]
  },
  {
    key: 'op09_display',
    tcg: 'One Piece',
    title: 'Display 24 Boosters — OP-09 Les Nouveaux Empereurs (FR)',
    msrp_eur: 119.99,
    priority: 'normal',
    img: 'https://en.onepiece-cardgame.com/images/cardlist/card/OP09-119_p1.png',
    fallback_search_url: 'https://www.play-in.com/fr/recherche?s=One+Piece+OP09',
    offers: [
      // Fiche Parkage vérifiée — version anglaise (la FR n'est plus référencée) ; prix comparable.
      { shop: 'parkage', url: 'https://www.parkage.com/fr/1048192-boite-de-24-boosters-one-piece-card-game-op09-emperors-in-the-new-world-anglais' },
      { shop: 'playin', url: 'https://www.play-in.com/fr/recherche?s=One+Piece+OP09+Display', search_watch: true }
    ]
  },

  // ═══ Lorcana ═══
  {
    key: 'lor_azurite_trove',
    tcg: 'Lorcana',
    title: 'Le Trésor des Illumineurs — La Mer Azurite (Ch.6)',
    msrp_eur: 59.99,
    priority: 'normal',
    img: 'https://cards.lorcast.io/card/digital/normal/crd_fdaea5bd7f31497a8284771dd57894cf.avif',
    fallback_search_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Lorcana+Tresor+Azurite',
    offers: [
      { shop: 'philibert', url: 'https://www.philibertnet.com/fr/la-mer-azurite/143952-lorcana-le-tresor-des-illumineurs-la-mer-azurite-4050368984340.html' },
      { shop: 'cultura', url: 'https://www.cultura.com/catalogsearch/result/?q=Lorcana+Tresor+Illumineurs+Azurite', search_watch: true, manual_only: true }
    ]
  },

  // ═══ Yu-Gi-Oh! ═══
  {
    key: 'ygo_ra03_display',
    tcg: 'Yu-Gi-Oh!',
    title: 'Display 24 Boosters — Quarter Century Bonanza (RA03)',
    msrp_eur: 109.99,
    priority: 'normal',
    img: 'https://images.ygoprodeck.com/images/cards/46986414.jpg',
    fallback_search_url: 'https://www.parkage.com/fr/recherche?q=Quarter+Century+Bonanza',
    offers: [
      { shop: 'parkage', url: 'https://www.parkage.com/fr/1055881-display-of-24-boosters-quarter-century-bonanza' },
      { shop: 'playin', url: 'https://www.play-in.com/fr/recherche?s=Quarter+Century+Bonanza', search_watch: true }
    ]
  },

  // ═══ Magic: The Gathering ═══
  {
    key: 'mtg_fdn_display',
    tcg: 'MTG',
    title: 'Display 36 Boosters de Jeu — Fondations (FDN, FR)',
    msrp_eur: 149.99,
    priority: 'normal',
    img: 'https://api.scryfall.com/cards/named?fuzzy=Doubling+Season&format=image&version=normal',
    fallback_search_url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Magic+Fondations+Boite',
    offers: [
      { shop: 'playin', url: 'https://www.play-in.com/fr/produit/550312/boite-de-36-boosters-de-jeu-fondations-de-magic-the-gathering-magic-fr' },
      { shop: 'philibert', url: 'https://www.philibertnet.com/fr/recherche?controller=search&s=Magic+Fondations+Display', search_watch: true }
    ]
  }
];

/** Index produit par clé — lookup O(1) dans le cron et les endpoints. */
export const CATALOG_BY_KEY = Object.fromEntries(WATCH_CATALOG.map(p => [p.key, p]));
