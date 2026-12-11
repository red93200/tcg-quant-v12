"""TCG Quant V12 — Module tcg_watch.py
Rubrique « Surveillance » :
- Radar des sorties par univers (annonces officielles vérifiées et datées + rappels en 1 clic)
- Suivi en continu à rythme raisonnable (intervalle >= 120 s, jitter, cooldown par domaine, ETag / Last-Modified)
- Règle stricte <= +20 % du Prix Public Conseillé (PPC / MSRP) + annuaire de 24 sites vérifiés (officiels, grandes enseignes FR, spécialistes TCG, billetteries officielles)
- Suivi des dates (sorties, préventes, tirages au sort, files d'attente), rappels automatiques (J-1, H-1, T-15 min, T-5 min) et export Calendrier .ics (RFC 5545)
- Alertes push immédiates sur téléphone (ntfy.sh, Discord, Pushover, Webhook HTTPS) avec lien direct pour payer soi-même
- Sécurité stricte anti-SSRF (HTTPS public uniquement + vérification IP globale DNS), zéro bot d'achat ni contournement anti-bot
"""
import html as html_lib
import ipaddress
import json
import random
import re
import socket
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from tcg_releases import RADAR_VERIFIED_ON, RELEASE_RADAR, release_radar_issues

MAX_MSRP_MARKUP_PCT = 20.0
MIN_INTERVAL_SEC = 120
DEFAULT_INTERVAL_SEC = 300
MAX_INTERVAL_SEC = 86400
DOMAIN_COOLDOWN_SEC = 45
RE_ALERT_COOLDOWN_SEC = 3600
RE_ALERT_REBOUND_SEC = 1200  # anti-rebond : pas de re-alertes rapprochees sauf baisse de prix

VALID_EVENT_TYPES = ('release', 'presale', 'raffle', 'queue')
VALID_PUSH_PROVIDERS = ('local', 'ntfy', 'discord', 'pushover', 'webhook')
_NTFY_TOPIC_RE = re.compile(r'^[A-Za-z0-9._-]{4,64}$')

MSRP_BENCHMARKS = [
    dict(id='poke_booster', label='Pokémon · Booster sous blister', tcg='Pokemon', msrp_eur=5.99),
    dict(id='poke_tripack', label='Pokémon · Tripack / Duopack', tcg='Pokemon', msrp_eur=17.99),
    dict(id='poke_coffret', label='Pokémon · Coffret Collection (4–6 boosters)', tcg='Pokemon', msrp_eur=24.99),
    dict(id='poke_tin', label='Pokémon · Pokébox / Mini-Tin XL', tcg='Pokemon', msrp_eur=27.99),
    dict(id='poke_bundle', label='Pokémon · Booster Bundle (6 boosters)', tcg='Pokemon', msrp_eur=35.99),
    dict(id='poke_etb', label='Pokémon · Coffret Dresseur d’Élite (ETB)', tcg='Pokemon', msrp_eur=54.99),
    dict(id='poke_ptc', label='Pokémon · Coffret Tournoi Premium', tcg='Pokemon', msrp_eur=54.99),
    dict(id='poke_etb_spec', label='Pokémon · ETB Série Spéciale (.5)', tcg='Pokemon', msrp_eur=59.99),
    dict(id='poke_upc', label='Pokémon · Coffret Ultra Premium (UPC)', tcg='Pokemon', msrp_eur=139.99),
    dict(id='poke_display', label='Pokémon · Display 36 Boosters', tcg='Pokemon', msrp_eur=215.64),
    dict(id='lorcana_trove', label='Disney Lorcana · Coffret Trésor des Illumineurs', tcg='Lorcana', msrp_eur=59.99),
    dict(id='op_display', label='One Piece · Display 24 Boosters', tcg='One Piece', msrp_eur=119.99),
    dict(id='mtg_display', label='Magic: The Gathering · Play Booster Box', tcg='MTG', msrp_eur=149.99),
    dict(id='other_coffret', label='Coffret TCG (MLP / Altered / SWU / Yu-Gi-Oh!)', tcg='Global', msrp_eur=49.99),
    dict(id='ticket_regional', label='Billetterie · Tournoi Régional / Compétition', tcg='Billetterie', msrp_eur=65.00),
    dict(id='ticket_salon', label='Billetterie · Salon / Festival / Pop-up', tcg='Billetterie', msrp_eur=45.00),
]


def _build_release_radar_public():
    try:
        bench_ids = {b['id'] for b in MSRP_BENCHMARKS}
        out = []
        seen = set()
        for entry in RELEASE_RADAR or ():
            if not isinstance(entry, dict):
                continue
            k = str(entry.get('key') or '')
            if k in seen:
                continue
            if not release_radar_issues([entry], bench_ids=bench_ids):
                seen.add(k)
                out.append(entry)
        return out
    except Exception:
        return []


RELEASE_RADAR_PUBLIC = _build_release_radar_public()

CURATED_MSRP_SITES = [
    # --- 1. Boutiques Officielles Éditeurs (0 % surcote / prix public exact) ---
    dict(
        id='pokemon_center',
        name='Pokémon Center (UK/EU/US)',
        domain='pokemoncenter.com',
        extra_domains=['pokemoncenter.co.uk'],
        category='officiel',
        typical_markup='0 % PPC strict',
        url='https://www.pokemoncenter.com',
        marketplace_warning=False,
        note='Éditeur officiel. Exclusivités ETB Pokémon Center à prix public exact.'
    ),
    dict(
        id='asmodee_store',
        name='Asmodee Store FR',
        domain='store.asmodee.com',
        extra_domains=['asmodee.fr', 'fr.asmodee.com'],
        category='officiel',
        typical_markup='0 % PPC strict',
        url='https://store.asmodee.com',
        marketplace_warning=False,
        note='Distributeur officiel France pour Star Wars Unlimited, Altered et jeux Asmodee.'
    ),
    dict(
        id='ravensburger_fr',
        name='Ravensburger Boutique Officielle',
        domain='www.ravensburger.fr',
        extra_domains=['ravensburger.com'],
        category='officiel',
        typical_markup='0 % PPC strict',
        url='https://www.ravensburger.fr',
        marketplace_warning=False,
        note='Boutique officielle Disney Lorcana à tarif public conseillé.'
    ),
    dict(
        id='bandai_store',
        name='Bandai Namco Store EU',
        domain='store.bandainamcoent.eu',
        extra_domains=['p-bandai.com'],
        category='officiel',
        typical_markup='0 % PPC strict',
        url='https://store.bandainamcoent.eu',
        marketplace_warning=False,
        note='Précommandes officielles One Piece, Dragon Ball Fusion World et Digimon.'
    ),
    dict(
        id='wizards_secretlair',
        name='Wizards Secret Lair EU',
        domain='secretlair.wizards.com',
        extra_domains=[],
        category='officiel',
        typical_markup='0 % PPC strict',
        url='https://secretlair.wizards.com/eu',
        marketplace_warning=False,
        note='Drops Magic directs éditeur (stock limité sur certaines séries).'
    ),

    # --- 2. Grandes Enseignes FR (PPC à +10 % max, hors vendeurs tiers marketplace) ---
    dict(
        id='fnac',
        name='Fnac (Vendu par Fnac uniquement)',
        domain='www.fnac.com',
        extra_domains=[],
        category='retail_fr',
        typical_markup='0 % à +8 % PPC',
        url='https://www.fnac.com',
        marketplace_warning=True,
        note='Toujours cocher le filtre « Vendu par Fnac ». Exclure les vendeurs tiers.'
    ),
    dict(
        id='cultura',
        name='Cultura (Vendu par Cultura)',
        domain='www.cultura.com',
        extra_domains=[],
        category='retail_fr',
        typical_markup='0 % à +5 % PPC',
        url='https://www.cultura.com',
        marketplace_warning=True,
        note='Excellent sur réassorts Pokémon / Lorcana ; attention aux vendeurs partenaires.'
    ),
    dict(
        id='smyths_fr',
        name='Smyths Toys France',
        domain='www.smythstoys.com',
        extra_domains=[],
        category='retail_fr',
        typical_markup='0 % PPC strict',
        url='https://www.smythstoys.com/fr/fr-fr',
        marketplace_warning=False,
        note='Pas de marketplace : 100 % stock direct à prix public ou légèrement sous PPC.'
    ),
    dict(
        id='joueclub',
        name='JouéClub',
        domain='www.joueclub.fr',
        extra_domains=[],
        category='retail_fr',
        typical_markup='0 % à +10 % PPC',
        url='https://www.joueclub.fr',
        marketplace_warning=False,
        note='Stock propre avec option retrait magasin pratique le jour des sorties.'
    ),
    dict(
        id='king_jouet',
        name='King Jouet',
        domain='www.king-jouet.com',
        extra_domains=[],
        category='retail_fr',
        typical_markup='0 % à +10 % PPC',
        url='https://www.king-jouet.com',
        marketplace_warning=False,
        note='Précommandes fréquentes le matin sur ETB, Pokébox et Tripacks.'
    ),
    dict(
        id='micromania',
        name='Micromania-Zing',
        domain='www.micromania.fr',
        extra_domains=[],
        category='retail_fr',
        typical_markup='0 % à +10 % PPC',
        url='https://www.micromania.fr',
        marketplace_warning=False,
        note='Quota strict 1 ou 2 par client qui aide à limiter les achats massifs.'
    ),
    dict(
        id='eleclerc',
        name='E.Leclerc Espace Culturel',
        domain='www.e.leclerc',
        extra_domains=['leclerc.fr'],
        category='retail_fr',
        typical_markup='-5 % à +5 % PPC',
        url='https://www.e.leclerc',
        marketplace_warning=True,
        note='Parmi les meilleurs prix FR sur coffrets quand « Vendu et expédié par E.Leclerc ».'
    ),
    dict(
        id='auchan',
        name='Auchan (Vendu par Auchan)',
        domain='www.auchan.fr',
        extra_domains=[],
        category='retail_fr',
        typical_markup='-5 % à +8 % PPC',
        url='https://www.auchan.fr',
        marketplace_warning=True,
        note='Surveiller les réassorts nocturnes en ne conservant que l’offre vendue par Auchan.'
    ),
    dict(
        id='carrefour',
        name='Carrefour (Vendu par Carrefour)',
        domain='www.carrefour.fr',
        extra_domains=[],
        category='retail_fr',
        typical_markup='0 % à +8 % PPC',
        url='https://www.carrefour.fr',
        marketplace_warning=True,
        note='Drive / livraison directe souvent au PPC ou avec remise cagnotte fidélité.'
    ),
    dict(
        id='amazon_fr',
        name='Amazon FR (Vendu par Amazon uniquement)',
        domain='www.amazon.fr',
        extra_domains=[],
        category='retail_fr',
        typical_markup='0 % à +15 % PPC',
        url='https://www.amazon.fr',
        marketplace_warning=True,
        note='Système d’invitation officielle sur coffrets chauds ; ignorer tout vendeur tiers > +20 %.'
    ),

    # --- 3. Boutiques Spécialisées TCG FR réputées (PPC à +20 % max) ---
    dict(
        id='philibert',
        name='Philibert (Strasbourg)',
        domain='www.philibertnet.com',
        extra_domains=[],
        category='specialiste_tcg',
        typical_markup='0 % à +15 % PPC',
        url='https://www.philibertnet.com',
        marketplace_warning=False,
        note='Référence jeu/TCG en France. Précommandes sérieuses, zéro marketplace.'
    ),
    dict(
        id='playin',
        name='Playin by Magic Bazar',
        domain='www.play-in.com',
        extra_domains=[],
        category='specialiste_tcg',
        typical_markup='0 % à +20 % PPC',
        url='https://www.play-in.com',
        marketplace_warning=False,
        note='Boutiques physiques + web (Pokémon, Magic, One Piece, Lorcana, Riftbound).'
    ),
    dict(
        id='parkage',
        name='Parkage (Paris)',
        domain='www.parkage.com',
        extra_domains=[],
        category='specialiste_tcg',
        typical_markup='0 % à +20 % PPC',
        url='https://www.parkage.com',
        marketplace_warning=False,
        note='Spécialiste historique multi-TCG (displays, scellés FR/EN/JP, tournois).'
    ),
    dict(
        id='ultrajeux',
        name='UltraJeux',
        domain='www.ultrajeux.com',
        extra_domains=[],
        category='specialiste_tcg',
        typical_markup='0 % à +20 % PPC',
        url='https://www.ultrajeux.com',
        marketplace_warning=False,
        note='Large choix Yu-Gi-Oh!, Pokémon, One Piece et Dragon Ball.'
    ),
    dict(
        id='espritjeu',
        name='Esprit Jeu',
        domain='www.espritjeu.com',
        extra_domains=[],
        category='specialiste_tcg',
        typical_markup='0 % à +12 % PPC',
        url='https://www.espritjeu.com',
        marketplace_warning=False,
        note='Tarifs très proches du PPC conseillé sur Pokémon, Lorcana et Altered.'
    ),

    # --- 4. Billetteries Officielles (prix facial officiel 0 % surcote) ---
    dict(
        id='rk9',
        name='RK9 Labs (Tournois Pokémon)',
        domain='rk9.gg',
        extra_domains=['play.pokemon.com'],
        category='billetterie',
        typical_markup='Prix facial officiel (0 %)',
        url='https://rk9.gg',
        marketplace_warning=False,
        note='Billetterie officielle des Championnats Régionaux & Internationaux Pokémon.'
    ),
    dict(
        id='ticketmaster_fr',
        name='Ticketmaster France',
        domain='www.ticketmaster.fr',
        extra_domains=[],
        category='billetterie',
        typical_markup='Prix facial officiel (0 %)',
        url='https://www.ticketmaster.fr',
        marketplace_warning=False,
        note='File virtuelle officielle ; ouvrir 1 seul onglet 15 min avant l’ouverture.'
    ),
    dict(
        id='fnac_spectacles',
        name='Fnac Spectacles',
        domain='www.fnacspectacles.com',
        extra_domains=['www.francebillet.com'],
        category='billetterie',
        typical_markup='Prix facial officiel (0 %)',
        url='https://www.fnacspectacles.com',
        marketplace_warning=False,
        note='Billetterie salons, concerts et événements pop-culture sans revente spéculative.'
    ),
    dict(
        id='seetickets',
        name='See Tickets / Billetteries Événements',
        domain='www.seetickets.com',
        extra_domains=['www.billetweb.fr', 'www.eventbrite.fr'],
        category='billetterie',
        typical_markup='Prix facial officiel (0 %)',
        url='https://www.seetickets.com',
        marketplace_warning=False,
        note='Billetteries officielles de salons TCG, avant-premières et événements locaux.'
    ),
]

# Stratégie de veille mobile PAR BOUTIQUE (sur mesure, pas de méthode unique).
# Clés = domaines (le host ou un de ses sous-domaines déclenche la règle).
#   order  : ordre des canaux de récupération ['direct','reader','proxy']
#            (reader = rendu JS côté serveur via r.jina.ai, proxy = allorigins)
#   expect : 'low' = protection trop forte → l'UI doit le signaler honnêtement
#   note   : explication affichée à l'utilisateur
WATCH_SITE_RULES = {
    # --- SPA / pages rendues en JS : le HTML brut est vide → reader d'abord ---
    'www.cultura.com': {
        'order': ['reader', 'direct', 'proxy'],
        'note': 'Cultura est une application JS : lecture de la page rendue requise.'
    },
    'www.carrefour.fr': {
        'order': ['reader', 'direct', 'proxy'],
        'note': 'Pages marketplace majoritairement rendues côté client.'
    },
    'www.auchan.fr': {
        'order': ['reader', 'direct', 'proxy'],
        'note': 'Pages marketplace majoritairement rendues côté client.'
    },
    # --- Protections trop fortes : surveillance automatisée peu fiable ---
    'www.amazon.fr': {
        'expect': 'low',
        'note': 'Amazon bloque fortement les robots (captcha permanent) : les alertes automatiques sont incertaines.'
    },
    'www.ticketmaster.fr': {
        'expect': 'low',
        'note': 'Files virtuelles fréquentes lors des drops : vérifiez manuellement.'
    },
    'www.fnacspectacles.com': {
        'expect': 'low',
        'note': 'Files d’attente virtuelles fréquentes : alertes automatiques incertaines.'
    },
    'www.francebillet.com': {
        'expect': 'low',
        'note': 'Files d’attente virtuelles fréquentes : alertes automatiques incertaines.'
    },
    'rk9.gg': {
        'expect': 'low',
        'note': 'Drops avec file virtuelle (Queue-it) : la surveillance auto ne passera pas toujours.'
    },
    'play.pokemon.com': {
        'expect': 'low',
        'note': 'File virtuelle officielle lors des drops Pokémon : surveillance auto limitée.'
    },
}

DROP_TACTICS_GUIDE = {
    'checklist': [
        {'id': 'chk_accounts', 'label': 'Comptes créés et session déjà connectée sur Fnac, Cultura, Micromania, Pokémon Center, RK9/Ticketmaster'},
        {'id': 'chk_pay', 'label': 'Adresse de livraison + carte bancaire / Apple Pay / Google Pay enregistrés en paiement 1-clic'},
        {'id': 'chk_3ds', 'label': 'Application bancaire ouverte à proximité pour valider 3D-Secure en moins de 10 secondes'},
        {'id': 'chk_push', 'label': 'Notification push téléphone testée (ntfy.sh ou Discord) avec sonnerie autorisée'},
        {'id': 'chk_one_tab', 'label': 'Discipline de file d’attente : 1 seul onglet par navigateur (zéro F5 pendant la file virtuelle)'},
        {'id': 'chk_seller', 'label': 'Vérification vendeur activée : exclure tout vendeur tiers marketplace dépassant +20 % du PPC'},
        {'id': 'chk_calendar', 'label': 'Événements ajoutés à l’agenda avec alarme T-15 min et T-5 min via Export .ics'},
        {'id': 'chk_ids', 'label': 'Identifiant Joueur (Player ID Pokémon / Bandaitcg+ / Wizards) copié dans le presse-papiers avant une billetterie'},
    ],
    'tips': [
        {
            'title': '1. Préparez la fiche 24 h avant (zéro friction au checkout)',
            'tag': 'T-24h · Préparation',
            'detail': 'Les ruptures se jouent entre 45 secondes et 4 minutes. Avoir déjà saisi votre adresse, choisi le point relais habituel et mémorisé votre carte (ou Apple Pay / PayPal One-Touch) divise par 4 le temps de commande.'
        },
        {
            'title': '2. File virtuelle & tirage : connectez-vous à T-15 min, pas à H+00',
            'tag': 'Files & Billetteries',
            'detail': 'Sur Ticketmaster, Fnac Spectacles, RK9 ou Pokémon Center, l’attribution de place en salle d’attente se fait souvent au lancement depuis les utilisateurs déjà présents. Un seul onglet ouvert 10–15 min avant suffit ; actualiser (F5) vous renvoie généralement en queue de file.'
        },
        {
            'title': '3. Piège Marketplace tiers vs règle ≤ +20 % PPC',
            'tag': 'Anti-Scalp +20 %',
            'detail': 'Amazon, Fnac, Leclerc, Auchan et Cultura hébergent des vendeurs tiers affichant parfois un coffret à +80 % ou +150 %. Ne suivez que les offres « Vendu et expédié par l’enseigne » : cette rubrique bloque automatiquement toute alerte au-delà de PPC × 1,20.'
        },
        {
            'title': '4. Fenêtres de réassorts retail FR & secondes vagues',
            'tag': 'Réassorts',
            'detail': 'En France, les mises en ligne initiales tombent fréquemment le matin (8h30–10h30) et les réassorts post-annulation d’impayés entre H+15 min et 48 h plus tard. Garder la surveillance active après la sortie initiale permet de capter les paniers annulés.'
        },
        {
            'title': '5. Doublez Web + Retrait Magasin (Click & Collect) & Boutiques Locales',
            'tag': 'Terrain + En Ligne',
            'detail': 'Les boutiques spécialisées locales (Playin, Parkage, boutiques de jeux indépendantes) et le Click & Collect Cultura / JouéClub réservent souvent des allocations en retrait sur place que les bots en ligne ne peuvent pas capter.'
        },
        {
            'title': '6. Réseau propre (Wi‑Fi domestique ou 5G) : bannissez les VPN',
            'tag': 'Délivrabilité',
            'detail': 'Les IP de datacenters et VPN partagés déclenchent presque systématiquement les pare-feux anti-bot au moment du paiement. Privilégiez une connexion résidentielle ou votre 4G/5G habituelle, sans multiples onglets parallèles.'
        },
    ],
}

_CURRENCY_SAFE_EUR = {'EUR': 1.0, 'USD': 0.94, 'GBP': 1.19, 'CHF': 1.07}

_ANTI_BOT_MARKERS = (
    'cf-turnstile', 'challenge-platform', '/cdn-cgi/challenge-platform',
    'datadome', 'captcha-delivery.com', 'perimeterx', '_pxhd',
    'g-recaptcha', 'h-captcha', 'verify you are human',
    'attention required! | cloudflare', 'enable javascript and cookies to continue',
    'queue-it.net', 'you are now in line'
)

_NEGATIVE_STOCK_PHRASES = (
    'rupture de stock', 'en rupture', 'actuellement indisponible',
    'temporairement indisponible', 'produit indisponible', 'stock épuisé',
    'épuisé', 'out of stock', 'currently unavailable', 'sold out',
    'sold-out', 'temporarily out of stock', 'no longer available',
    'pas en stock', 'plus en stock', 'complet', 'guichet fermé',
    'aucun billet disponible', 'billets épuisés', 'précommandes épuisées',
    'précommande épuisée', 'précommande fermée', 'précommandes complètes',
    'stock de précommande épuisé', 'stock précommande épuisé'
)

_COMING_SOON_PHRASES = (
    'bientôt disponible', 'prochainement disponible', 'sortie prochaine',
    'bientôt en précommande', 'ouverture prochaine', 'coming soon',
    'available soon', 'notify me when available', 'm’avertir quand disponible',
    'être averti de la disponibilité', 'prévenir lorsque disponible'
)

_PREORDER_OPEN_PHRASES = (
    'précommander maintenant', 'précommander dès maintenant', 'pré-commander',
    'précommander', 'en précommande', 'disponible en précommande',
    'précommande ouverte', 'précommandes ouvertes', 'ouverture des précommandes',
    'prévente ouverte', 'prévente en cours', 'ajouter en précommande',
    'réserver en précommande', 'pré-réserver', 'pre-order now',
    'preorder now', 'pre-order', 'preorder'
)

_POSITIVE_STOCK_PHRASES = (
    'ajouter au panier', 'ajouter à mon panier', 'en stock',
    'disponible en ligne', 'réserver vos places', 'acheter des billets',
    'billets disponibles', 'add to cart', 'add to basket',
    'in stock', 'available to order'
)

_EMPTY_SEARCH_PHRASES = (
    'aucun résultat', 'aucun produit ne correspond', 'aucun article trouvé',
    'aucun article ne correspond', '0 résultat', 'no results found',
    'nothing found', 'pas de résultat', 'sorry, no products matched',
    'aucune offre disponible'
)

_GENERIC_SEARCH_TOKENS = {
    'pokemon', 'pokémon', 'magic', 'gathering', 'yugioh', 'lorcana', 'disney',
    'piece', 'digimon', 'altered', 'riftbound', 'dragon', 'flesh', 'blood',
    'coffret', 'display', 'booster', 'boosters', 'dresseur', 'elite', 'bundle',
    'collection', 'edition', 'extension', 'starter', 'deck', 'decks', 'pack',
    'tournoi', 'premium', 'special', 'spécial', 'speciale', 'spéciale', 'carte', 'cartes',
}

AUTO_SEARCH_STORE_TEMPLATES = {
    'philibert': dict(tcgs=['all'], tpl='https://www.philibertnet.com/fr/recherche?controller=search&s={q}'),
    'playin': dict(tcgs=['Pokemon', 'MTG', 'Yu-Gi-Oh!', 'One Piece', 'Lorcana', 'Flesh and Blood', 'Altered', 'Star Wars', 'Dragon Ball', 'Digimon', 'Riftbound'], tpl='https://www.play-in.com/fr/recherche?s={q}'),
    'parkage': dict(tcgs=['Pokemon', 'MTG', 'Yu-Gi-Oh!', 'One Piece', 'Lorcana', 'Flesh and Blood', 'Dragon Ball', 'Digimon'], tpl='https://www.parkage.com/fr/recherche?q={q}'),
    'espritjeu': dict(tcgs=['Pokemon', 'Lorcana', 'Altered', 'MTG', 'One Piece'], tpl='https://www.espritjeu.com/dhtml/resultat_recherche.php?keywords={q}'),
    'fnac': dict(tcgs=['all'], tpl='https://www.fnac.com/SearchResult/ResultList.aspx?Search={q}'),
    'cultura': dict(tcgs=['Pokemon', 'Lorcana', 'Yu-Gi-Oh!', 'One Piece', 'MTG'], tpl='https://www.cultura.com/catalogsearch/result/?q={q}'),
    'smyths_fr': dict(tcgs=['Pokemon', 'Lorcana', 'Yu-Gi-Oh!', 'One Piece'], tpl='https://www.smythstoys.com/fr/fr-fr/search/?text={q}'),
    'micromania': dict(tcgs=['Pokemon', 'Lorcana', 'One Piece', 'Yu-Gi-Oh!'], tpl='https://www.micromania.fr/on/demandware.store/Sites-Micromania-Site/default/Search-Show?q={q}'),
    'king_jouet': dict(tcgs=['Pokemon', 'Lorcana'], tpl='https://www.king-jouet.com/jeux-jouets/recherche.htm?text={q}'),
    'asmodee_store': dict(tcgs=['Star Wars', 'Altered'], tpl='https://store.asmodee.com/search?q={q}'),
    'amazon_fr': dict(tcgs=['all'], tpl='https://www.amazon.fr/s?k={q}'),
}


def _clean_search_query(raw_name):
    txt = str(raw_name or '')
    txt = re.sub(r'\([^)]*\)', ' ', txt)
    txt = txt.split('—')[0].split('|')[0]
    txt = re.sub(r'[–—:]', ' ', txt)
    return re.sub(r'\s+', ' ', txt).strip()[:96]


def build_auto_search_url(site_id, query_text):
    spec = AUTO_SEARCH_STORE_TEMPLATES.get(str(site_id or '').strip())
    if not spec:
        return ''
    cleaned = _clean_search_query(query_text) or 'TCG'
    q_enc = urllib.parse.quote(cleaned, safe='')
    q_path = urllib.parse.quote(cleaned.lower().replace(' ', '-'), safe='-')
    return spec['tpl'].format(q=q_enc, q_path=q_path)


def default_store_ids_for_tcg(tcg, limit=6):
    t = str(tcg or 'Pokemon').strip()
    out = []
    for sid, spec in AUTO_SEARCH_STORE_TEMPLATES.items():
        if 'all' in spec['tcgs'] or t in spec['tcgs']:
            out.append(sid)
            if len(out) >= limit:
                break
    return out


def _is_search_url(url):
    try:
        p = urllib.parse.urlparse(str(url or ''))
        target = (p.path + '?' + p.query).lower()
        return any(tok in target for tok in ('/recherche', '/search', 'catalogsearch', 'searchresult', 'search-show', 'resultat_recherche', '/s?k=', 'search_query='))
    except Exception:
        return False


def _distinctive_query_tokens(expected_name):
    cleaned = _clean_search_query(expected_name).casefold()
    raw_tokens = re.findall(r'[a-z0-9à-ÿ]{4,}', cleaned)
    return [tok for tok in raw_tokens if tok not in _GENERIC_SEARCH_TOKENS]

_USER_AGENT = 'TCGQuantWatch/1.0 (+local-collector-alert)'


def _clean_domain(host):
    h = str(host or '').strip().lower().rstrip('.')
    return h[4:] if h.startswith('www.') else h


def match_curated_site(url):
    """Retourne la fiche site vérifié (<= +20 % PPC) si le domaine correspond, sinon None."""
    try:
        parsed = urllib.parse.urlparse(str(url or '').strip())
        host = (parsed.hostname or '').strip().lower().rstrip('.')
    except Exception:
        return None
    if not host:
        return None
    clean_h = _clean_domain(host)
    for site in CURATED_MSRP_SITES:
        candidates = [site['domain']] + list(site.get('extra_domains') or [])
        for cand in candidates:
            c_raw = str(cand).strip().lower()
            c_clean = _clean_domain(c_raw)
            if host == c_raw or clean_h == c_clean or host.endswith('.' + c_clean):
                return site
    return None


def validate_public_https_url(url, resolve_dns=True):
    """Valide une URL HTTPS publique (anti-SSRF strict : bloque localhost, IP privées/locales et schémas non-HTTPS)."""
    raw = str(url or '').strip()
    if not raw or len(raw) > 2000:
        raise ValueError('URL vide ou trop longue.')
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme.lower() != 'https':
        raise ValueError('Seules les URLs HTTPS sécurisées sont autorisées.')
    if parsed.username or parsed.password:
        raise ValueError('Identifiants intégrés dans l’URL refusés.')
    host = (parsed.hostname or '').strip().lower().rstrip('.')
    if not host:
        raise ValueError('Nom de domaine manquant dans l’URL.')
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError('Port d’URL invalide.') from exc
    if port not in (None, 443):
        raise ValueError('Seul le port HTTPS standard (443) est autorisé.')

    blocked_hosts = ('localhost', 'localhost.localdomain', '127.0.0.1', '::1', '0.0.0.0')
    if host in blocked_hosts or host.endswith(('.local', '.internal', '.localhost', '.lan', '.home', '.arpa')):
        raise ValueError('Adresse locale ou interne interdite.')

    try:
        ip_lit = ipaddress.ip_address(host.split('%', 1)[0])
        if not ip_lit.is_global:
            raise ValueError('Adresse IP non publique interdite.')
    except ValueError as exc:
        if 'non publique' in str(exc):
            raise

    if resolve_dns:
        try:
            infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise ValueError(f'Nom de domaine impossible à résoudre : {host}') from exc
        if not infos:
            raise ValueError(f'Aucune adresse réseau publique trouvée pour {host}')
        for info in infos:
            ip_str = str(info[4][0]).split('%', 1)[0]
            try:
                ip_obj = ipaddress.ip_address(ip_str)
            except ValueError as exc:
                raise ValueError('Adresse IP résolue invalide.') from exc
            if not ip_obj.is_global:
                raise ValueError('Résolution DNS vers une adresse non publique bloquée (anti-SSRF).')
    return raw


class _SafePublicRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        abs_url = urllib.parse.urljoin(req.full_url, newurl)
        validate_public_https_url(abs_url, resolve_dns=True)
        return super().redirect_request(req, fp, code, msg, headers, abs_url)


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def _parse_iso_dt(value):
    s = str(value or '').strip()
    if not s:
        return None
    if s.endswith('Z'):
        s = s[:-1] + '+00:00'
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _to_float_price(val):
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return round(f, 2) if 0 < f < 100000 else None
    s = str(val).strip()
    s = re.sub(r'[^\d.,]', '', s)
    if not s:
        return None
    if ',' in s and '.' in s:
        if s.rfind(',') > s.rfind('.'):
            s = s.replace('.', '').replace(',', '.')
        else:
            s = s.replace(',', '')
    elif ',' in s:
        s = s.replace(',', '.')
    try:
        f = float(s)
        return round(f, 2) if 0 < f < 100000 else None
    except ValueError:
        return None


def _extract_jsonld_offers(html_text):
    offers = []
    scripts = re.findall(
        r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
        html_text or '',
        flags=re.IGNORECASE | re.DOTALL
    )
    def _walk(node):
        if isinstance(node, list):
            for el in node:
                _walk(el)
            return
        if not isinstance(node, dict):
            return
        tp = node.get('@type')
        tp_str = ' '.join(tp) if isinstance(tp, list) else str(tp or '')
        if 'Offer' in tp_str:
            price = _to_float_price(node.get('price') if node.get('price') is not None else node.get('lowPrice'))
            avail = str(node.get('availability') or '').strip()
            cur = str(node.get('priceCurrency') or 'EUR').strip().upper()
            seller_obj = node.get('seller') or node.get('offeredBy') or {}
            seller = seller_obj.get('name', '') if isinstance(seller_obj, dict) else str(seller_obj or '')
            if avail or price is not None:
                offers.append(dict(price=price, availability=avail, currency=cur, seller=str(seller).strip()))
        for key in ('offers', 'mainEntity', '@graph', 'itemOffered', 'subEvent'):
            if key in node:
                _walk(node[key])
    for raw in scripts:
        cleaned = raw.strip()
        if not cleaned:
            continue
        try:
            _walk(json.loads(cleaned))
        except Exception:
            continue
    return offers


def _visible_product_text(html_text):
    """Extrait le texte principal sans menus <nav>/<header>/<footer> ni <script>/<style> pour limiter les faux positifs."""
    txt = str(html_text or '')
    for tag in ('script', 'style', 'noscript', 'header', 'nav', 'footer'):
        txt = re.sub(rf'<{tag}\b[^>]*>.*?</{tag}>', ' ', txt, flags=re.IGNORECASE | re.DOTALL)
    txt = re.sub(r'<[^>]+>', ' ', txt)
    txt = html_lib.unescape(txt)
    return re.sub(r'\s+', ' ', txt).strip().casefold()


def parse_product_page(html_text, url, msrp_eur, max_price_eur=None, strict_20pct=True, http_status=200, expected_name=''):
    """Analyse une page HTML produit/précommande/billetterie et applique le plafond strict <= +20 % du PPC."""
    body = str(html_text or '')
    low = body.casefold()
    msrp = float(msrp_eur or 0)
    cap_20 = round(msrp * (1.0 + MAX_MSRP_MARKUP_PCT / 100.0), 2) if msrp > 0 else None
    custom_max = float(max_price_eur) if max_price_eur is not None and float(max_price_eur) > 0 else None
    if strict_20pct and cap_20 is not None:
        effective_cap = min(cap_20, custom_max) if custom_max is not None else cap_20
    else:
        effective_cap = custom_max if custom_max is not None else cap_20

    if int(http_status or 200) in (403, 429, 503) or any(marker in low for marker in _ANTI_BOT_MARKERS):
        return dict(
            status='protection_detectee',
            should_alert=False,
            needs_backoff=True,
            in_stock=False,
            is_preorder=False,
            price_eur=None,
            currency='EUR',
            markup_pct=None,
            effective_cap_eur=effective_cap,
            seller='',
            message='Protection anti-bot ou file virtuelle détectée (HTTP '
                    f'{http_status}) — pause automatique et ouverture manuelle recommandée.'
        )

    offers = _extract_jsonld_offers(body)
    best_offer = None
    for off in offers:
        av = off['availability'].lower()
        is_pre_tok = any(tok in av for tok in ('preorder', 'presale'))
        in_st = is_pre_tok or any(tok in av for tok in ('instock', 'limitedavailability', 'onlineonly'))
        out_st = any(tok in av for tok in ('outofstock', 'soldout', 'discontinued'))
        if in_st and not out_st:
            if best_offer is None or (off['price'] is not None and (best_offer['price'] is None or off['price'] < best_offer['price'])):
                best_offer = dict(off, _in_stock=True, _out_stock=False, _is_preorder=is_pre_tok)
        elif out_st and best_offer is None:
            best_offer = dict(off, _in_stock=False, _out_stock=True, _is_preorder=False)
        elif best_offer is None:
            best_offer = dict(off, _in_stock=None, _out_stock=None, _is_preorder=is_pre_tok)

    raw_price = best_offer['price'] if best_offer else None
    currency = best_offer['currency'] if best_offer else 'EUR'
    seller = best_offer['seller'] if best_offer else ''

    if raw_price is None:
        for pat in (
            r'<meta[^>]+property=["\'](?:product|og):price:amount["\'][^>]+content=["\']([^"\']+)["\']',
            r'<meta[^>]+itemprop=["\']price["\'][^>]+content=["\']([^"\']+)["\']',
            r'itemprop=["\']price["\'][^>]*content=["\']([^"\']+)["\']',
            r'data-(?:price-amount|product-price)=["\']([^"\']+)["\']',
        ):
            m = re.search(pat, body, flags=re.IGNORECASE)
            if m:
                raw_price = _to_float_price(m.group(1))
                if raw_price is not None:
                    break
        m_cur = re.search(r'priceCurrency["\']?\s*[:=]\s*["\']([A-Z]{3})["\']', body)
        if m_cur:
            currency = m_cur.group(1).upper()

    # Borne anti-bruit : un prix extrait par regex hors [45 %, 300 %] du PPC est presque
    # toujours un seuil de livraison offerte ou une mention marketing — on l'ignore.
    if raw_price is not None and msrp > 0 and best_offer is None:
        if raw_price < msrp * 0.45 or raw_price > msrp * 3.0:
            raw_price = None

    price_eur = None
    if raw_price is not None:
        rate = _CURRENCY_SAFE_EUR.get(currency, 1.0)
        price_eur = round(raw_price * rate, 2)

    in_stock = best_offer['_in_stock'] if best_offer else None
    out_stock = best_offer['_out_stock'] if best_offer else False
    is_preorder = bool(best_offer and best_offer.get('_is_preorder'))

    if in_stock is None or not is_preorder:
        m_avail = re.search(r'itemprop=["\']availability["\'][^>]+(?:href|content)=["\']([^"\']+)["\']', body, flags=re.IGNORECASE)
        if m_avail:
            av = m_avail.group(1).lower()
            is_pre_tok = any(tok in av for tok in ('preorder', 'presale'))
            if is_pre_tok:
                is_preorder = True
            if in_stock is None:
                if is_pre_tok or any(tok in av for tok in ('instock', 'limitedavailability')):
                    in_stock = True
                elif any(tok in av for tok in ('outofstock', 'soldout', 'discontinued')):
                    in_stock = False
                    out_stock = True

    cleaned_low = _visible_product_text(body)
    if _is_search_url(url):
        if any(ep in cleaned_low for ep in _EMPTY_SEARCH_PHRASES):
            return dict(
                status='bientot_disponible',
                should_alert=False,
                needs_backoff=False,
                in_stock=False,
                is_preorder=False,
                price_eur=None,
                currency=currency,
                markup_pct=None,
                effective_cap_eur=effective_cap,
                seller=seller,
                message='Pas encore référencé sur cette boutique — surveillance active avant mise en ligne.'
            )
        dist_toks = _distinctive_query_tokens(expected_name)
        if dist_toks and not any(tok in cleaned_low for tok in dist_toks):
            return dict(
                status='bientot_disponible',
                should_alert=False,
                needs_backoff=False,
                in_stock=False,
                is_preorder=False,
                price_eur=None,
                currency=currency,
                markup_pct=None,
                effective_cap_eur=effective_cap,
                seller=seller,
                message='Article pas encore listé sur cette boutique — veille avant ouverture.'
            )
        # Anti-faux-positif : sur une page de recherche générique, ne jamais déclencher "En stock"
        # sans prix chiffré ni offre structurée confirmée pour éviter les "en stock" de menus/bandeaux.
        if best_offer is None and price_eur is None:
            return dict(
                status='en_attente',
                should_alert=False,
                needs_backoff=False,
                in_stock=False,
                is_preorder=False,
                price_eur=None,
                currency=currency,
                markup_pct=None,
                effective_cap_eur=effective_cap,
                seller=seller,
                message='Page de recherche multi-résultats sans tarif produit isolé — vérifiez directement ou renseignez l’URL produit exacte.'
            )

    has_negative = any(p in cleaned_low for p in _NEGATIVE_STOCK_PHRASES)
    for p in _NEGATIVE_STOCK_PHRASES:
        cleaned_low = cleaned_low.replace(p, ' ')
    has_coming_soon = any(p in cleaned_low for p in _COMING_SOON_PHRASES)
    has_preorder_open = any(p in cleaned_low for p in _PREORDER_OPEN_PHRASES)
    has_positive = any(p in cleaned_low for p in _POSITIVE_STOCK_PHRASES)

    if has_preorder_open and not has_negative:
        is_preorder = True

    if in_stock is None:
        # Priorite a la rupture explicite de la fiche : les blocs « Produits similaires »
        # contiennent souvent des boutons « Ajouter au panier » sans rapport avec l'article surveille.
        if has_negative:
            in_stock = False
            out_stock = True
        elif has_preorder_open or has_positive:
            in_stock = True
        elif has_coming_soon:
            in_stock = False

    markup_pct = round(((price_eur / msrp) - 1.0) * 100.0, 1) if (price_eur is not None and msrp > 0) else None
    site_meta = match_curated_site(url)
    seller_warn = ''
    if site_meta and site_meta.get('marketplace_warning') and seller:
        brand_token = site_meta['name'].split('(')[0].split()[0].casefold()
        if brand_token and brand_token not in seller.casefold():
            seller_warn = f' (Vendeur tiers détecté : {seller} — vérifiez avant de payer)'

    if in_stock:
        if price_eur is not None and effective_cap is not None and price_eur > effective_cap:
            over_status = 'precommande_hors_plafond' if is_preorder else 'hors_plafond_20pct'
            kind_lbl = 'Précommande détectée' if is_preorder else 'En stock'
            return dict(
                status=over_status,
                should_alert=False,
                needs_backoff=False,
                in_stock=True,
                is_preorder=is_preorder,
                price_eur=price_eur,
                currency=currency,
                markup_pct=markup_pct,
                effective_cap_eur=effective_cap,
                seller=seller,
                message=(
                    f'{kind_lbl} à {price_eur:.2f} € ({markup_pct:+.1f} % vs PPC {msrp:.2f} €) : '
                    f'alerte filtrée car au-dessus du plafond acceptable ({effective_cap:.2f} €).{seller_warn}'
                )
            )
        price_txt = f'{price_eur:.2f} €' if price_eur is not None else 'prix à confirmer sur la page'
        pct_txt = f' ({markup_pct:+.1f} % vs PPC)' if markup_pct is not None else ''
        cap_txt = f'{effective_cap:.2f} €' if effective_cap is not None else '+20 % PPC'
        if is_preorder:
            return dict(
                status='precommande_ok_prix_valide',
                should_alert=True,
                needs_backoff=False,
                in_stock=True,
                is_preorder=True,
                price_eur=price_eur,
                currency=currency,
                markup_pct=markup_pct,
                effective_cap_eur=effective_cap,
                seller=seller,
                message=f'Précommande ouverte à {price_txt}{pct_txt} — tarif acceptable (≤ {cap_txt}).{seller_warn}'
            )
        return dict(
            status='stock_ok_prix_valide',
            should_alert=True,
            needs_backoff=False,
            in_stock=True,
            is_preorder=False,
            price_eur=price_eur,
            currency=currency,
            markup_pct=markup_pct,
            effective_cap_eur=effective_cap,
            seller=seller,
            message=f'Disponible à {price_txt}{pct_txt} — dans votre plafond ≤ +20 % PPC.{seller_warn}'
        )

    if has_coming_soon and not out_stock:
        return dict(
            status='bientot_disponible',
            should_alert=False,
            needs_backoff=False,
            in_stock=False,
            is_preorder=False,
            price_eur=price_eur,
            currency=currency,
            markup_pct=markup_pct,
            effective_cap_eur=effective_cap,
            seller=seller,
            message='Fiche « Bientôt disponible » en veille avant ouverture des précommandes.'
        )

    if out_stock or in_stock is False:
        return dict(
            status='rupture',
            should_alert=False,
            needs_backoff=False,
            in_stock=False,
            is_preorder=False,
            price_eur=price_eur,
            currency=currency,
            markup_pct=markup_pct,
            effective_cap_eur=effective_cap,
            seller=seller,
            message='Actuellement en rupture / précommandes épuisées.'
        )

    return dict(
        status='indetermine',
        should_alert=False,
        needs_backoff=False,
        in_stock=False,
        is_preorder=False,
        price_eur=price_eur,
        currency=currency,
        markup_pct=markup_pct,
        effective_cap_eur=effective_cap,
        seller=seller,
        message='Page consultée : disponibilité ou précommande non structurée (vérifiez manuellement si besoin).'
    )


def _header_safe(val):
    """Nettoie une valeur d'en-tête HTTP (anti-injection CR/LF et compatibilité latin-1 stricte)."""
    txt = str(val or '').replace('\r', ' ').replace('\n', ' ')
    for src, dst in (('€', ' EUR'), ('’', "'"), ('‘', "'"), ('“', '"'), ('”', '"'), ('—', '-'), ('–', '-'), ('…', '...'), ('≤', '<='), ('→', '->')):
        txt = txt.replace(src, dst)
    return txt.encode('latin-1', errors='ignore').decode('latin-1').strip()[:240]


def send_push_notification(cfg, title, message, url='', priority='high', tags='bell', urlopen_fn=None):
    """Envoie une notification push immédiate vers le téléphone (ntfy, Discord, Pushover ou Webhook)."""
    provider = str((cfg or {}).get('push_provider') or 'local').strip().lower()
    if provider == 'local':
        return dict(ok=True, provider='local', detail='Notification locale enregistrée dans l’application.')

    safe_url = ''
    if url:
        safe_url = validate_public_https_url(url, resolve_dns=False)

    opener = urlopen_fn or urllib.request.urlopen

    if provider == 'ntfy':
        topic = str((cfg or {}).get('ntfy_topic') or '').strip()
        if not _NTFY_TOPIC_RE.match(topic):
            raise ValueError('Topic ntfy invalide (4 à 64 caractères : lettres, chiffres, "-", "_").')
        server = str((cfg or {}).get('ntfy_server') or 'https://ntfy.sh').strip().rstrip('/')
        endpoint = validate_public_https_url(f'{server}/{topic}', resolve_dns=False)
        headers = {
            'Title': _header_safe(title),
            'Priority': 'urgent' if priority == 'high' else 'default',
            'Tags': _header_safe(tags or 'bell'),
            'Content-Type': 'text/plain; charset=utf-8',
            'User-Agent': _USER_AGENT,
        }
        if safe_url:
            headers['Click'] = _header_safe(safe_url)
            headers['Actions'] = _header_safe(f'view, Ouvrir pour payer, {safe_url}')
        body = (f'{message}\n\nLien direct : {safe_url}' if safe_url else message).encode('utf-8')
        req = urllib.request.Request(endpoint, data=body, headers=headers, method='POST')
        with opener(req, timeout=10) as resp:
            status = getattr(resp, 'status', 200)
            if status >= 400:
                raise RuntimeError(f'Échec ntfy HTTP {status}')
        return dict(ok=True, provider='ntfy', detail=f'Push envoyé vers ntfy ({topic}).')

    if provider == 'discord':
        webhook_url = validate_public_https_url((cfg or {}).get('webhook_url'), resolve_dns=False)
        payload = {
            'username': 'TCG Quant Surveillance',
            'embeds': [{
                'title': str(title)[:200],
                'description': str(message)[:1800],
                'url': safe_url or None,
                'color': 15756828,
            }],
        }
        if safe_url:
            payload['content'] = f'**{title}** — Ouvrir pour payer : {safe_url}'
        req = urllib.request.Request(
            webhook_url,
            data=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
            headers={'Content-Type': 'application/json', 'User-Agent': _USER_AGENT},
            method='POST'
        )
        with opener(req, timeout=10) as resp:
            status = getattr(resp, 'status', 204)
            if status >= 400:
                raise RuntimeError(f'Échec Discord Webhook HTTP {status}')
        return dict(ok=True, provider='discord', detail='Notification envoyée vers votre salon Discord mobile.')

    if provider == 'pushover':
        token = str((cfg or {}).get('pushover_token') or '').strip()
        user_key = str((cfg or {}).get('pushover_user') or '').strip()
        if not token or not user_key:
            raise ValueError('Renseignez Pushover API Token et User Key.')
        form = {
            'token': token,
            'user': user_key,
            'title': str(title)[:200],
            'message': str(message)[:1000],
            'priority': '1' if priority == 'high' else '0',
        }
        if safe_url:
            form['url'] = safe_url
            form['url_title'] = 'Ouvrir pour payer'
        req = urllib.request.Request(
            'https://api.pushover.net/1/messages.json',
            data=urllib.parse.urlencode(form).encode('utf-8'),
            headers={'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': _USER_AGENT},
            method='POST'
        )
        with opener(req, timeout=10) as resp:
            status = getattr(resp, 'status', 200)
            if status >= 400:
                raise RuntimeError(f'Échec Pushover HTTP {status}')
        return dict(ok=True, provider='pushover', detail='Notification Pushover envoyée sur téléphone.')

    if provider == 'webhook':
        webhook_url = validate_public_https_url((cfg or {}).get('webhook_url'), resolve_dns=False)
        req = urllib.request.Request(
            webhook_url,
            data=json.dumps(dict(title=title, message=message, url=safe_url, priority=priority, sent_at=_now_iso()), ensure_ascii=False).encode('utf-8'),
            headers={'Content-Type': 'application/json', 'User-Agent': _USER_AGENT},
            method='POST'
        )
        with opener(req, timeout=10) as resp:
            status = getattr(resp, 'status', 200)
            if status >= 400:
                raise RuntimeError(f'Échec Webhook HTTP {status}')
        return dict(ok=True, provider='webhook', detail='Webhook HTTPS déclenché.')

    raise ValueError(f'Canal push non reconnu : {provider}')


def _ics_escape(txt):
    s = str(txt or '').replace('\\', '\\\\').replace(';', '\\;').replace(',', '\\,')
    return s.replace('\r\n', '\\n').replace('\n', '\\n').replace('\r', '\\n')


def _ics_fold(line):
    out = []
    cur = str(line)
    while len(cur) > 74:
        out.append(cur[:74])
        cur = ' ' + cur[74:]
    out.append(cur)
    return '\r\n'.join(out)


class WatchManager:
    """Gestionnaire SQLite + Worker raisonnable de surveillance produits, billetteries & rappels drops."""

    def __init__(self, db_path, on_alert=None, start_worker=True):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.on_alert = on_alert
        self._lock = threading.RLock()
        self._stop_event = threading.Event()
        self._domain_last_hit = {}
        self._init_db()
        self._worker = None
        if start_worker:
            self._worker = threading.Thread(target=self._worker_loop, name='tcg_watch_worker', daemon=True)
            self._worker.start()

    @contextmanager
    def db(self):
        conn = sqlite3.connect(self.db_path, timeout=30)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self):
        with self._lock, self.db() as db:
            db.execute(
                '''CREATE TABLE IF NOT EXISTS watch_targets(
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    profile_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    tcg TEXT NOT NULL DEFAULT 'Pokemon',
                    kind TEXT NOT NULL DEFAULT 'product',
                    url TEXT NOT NULL,
                    site_id TEXT NOT NULL DEFAULT '',
                    site_name TEXT NOT NULL DEFAULT '',
                    msrp_eur REAL NOT NULL,
                    max_price_eur REAL NOT NULL,
                    interval_sec INTEGER NOT NULL DEFAULT 300,
                    active INTEGER NOT NULL DEFAULT 1,
                    status TEXT NOT NULL DEFAULT 'en_attente',
                    last_price_eur REAL,
                    last_seller TEXT NOT NULL DEFAULT '',
                    last_message TEXT NOT NULL DEFAULT '',
                    etag TEXT NOT NULL DEFAULT '',
                    last_modified TEXT NOT NULL DEFAULT '',
                    last_checked_at TEXT NOT NULL DEFAULT '',
                    last_alert_at TEXT NOT NULL DEFAULT '',
                    backoff_until REAL NOT NULL DEFAULT 0,
                    error_count INTEGER NOT NULL DEFAULT 0,
                    release_key TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                )'''
            )
            wt_cols = {r['name'] for r in db.execute('PRAGMA table_info(watch_targets)').fetchall()}
            if 'release_key' not in wt_cols:
                db.execute("ALTER TABLE watch_targets ADD COLUMN release_key TEXT NOT NULL DEFAULT ''")
            db.execute(
                '''CREATE TABLE IF NOT EXISTS watch_events(
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    profile_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    event_type TEXT NOT NULL DEFAULT 'release',
                    tcg TEXT NOT NULL DEFAULT 'Pokemon',
                    site_name TEXT NOT NULL DEFAULT '',
                    url TEXT NOT NULL DEFAULT '',
                    event_at TEXT NOT NULL,
                    remind_offsets TEXT NOT NULL DEFAULT '1440,60,15,5',
                    fired_offsets TEXT NOT NULL DEFAULT '[]',
                    notes TEXT NOT NULL DEFAULT '',
                    release_key TEXT NOT NULL DEFAULT '',
                    active INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL
                )'''
            )
            ev_cols = {r['name'] for r in db.execute('PRAGMA table_info(watch_events)').fetchall()}
            if 'release_key' not in ev_cols:
                db.execute("ALTER TABLE watch_events ADD COLUMN release_key TEXT NOT NULL DEFAULT ''")
            db.execute(
                '''CREATE TABLE IF NOT EXISTS watch_alerts(
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    profile_id TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'stock',
                    title TEXT NOT NULL,
                    message TEXT NOT NULL,
                    url TEXT NOT NULL DEFAULT '',
                    price_eur REAL,
                    msrp_eur REAL,
                    read INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                )'''
            )
            db.execute(
                '''CREATE TABLE IF NOT EXISTS watch_config(
                    profile_id TEXT PRIMARY KEY,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    default_interval_sec INTEGER NOT NULL DEFAULT 300,
                    strict_20pct_only INTEGER NOT NULL DEFAULT 1,
                    strict_curated_sites INTEGER NOT NULL DEFAULT 0,
                    push_provider TEXT NOT NULL DEFAULT 'local',
                    ntfy_topic TEXT NOT NULL DEFAULT '',
                    ntfy_server TEXT NOT NULL DEFAULT 'https://ntfy.sh',
                    webhook_url TEXT NOT NULL DEFAULT '',
                    pushover_token TEXT NOT NULL DEFAULT '',
                    pushover_user TEXT NOT NULL DEFAULT '',
                    browser_notify INTEGER NOT NULL DEFAULT 1,
                    sound_alert INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT NOT NULL
                )'''
            )
            db.execute('CREATE INDEX IF NOT EXISTS idx_wt_prof ON watch_targets(profile_id, active)')
            db.execute('CREATE INDEX IF NOT EXISTS idx_wt_relkey ON watch_targets(profile_id, release_key)')
            db.execute('CREATE INDEX IF NOT EXISTS idx_we_prof ON watch_events(profile_id, event_at)')
            db.execute('CREATE INDEX IF NOT EXISTS idx_we_relkey ON watch_events(profile_id, release_key)')
            db.execute('CREATE INDEX IF NOT EXISTS idx_wa_prof ON watch_alerts(profile_id, read, id)')

    def close(self):
        self._stop_event.set()
        if self._worker and self._worker.is_alive():
            self._worker.join(timeout=2.0)

    def _notify_update(self):
        if callable(self.on_alert):
            try:
                self.on_alert()
            except Exception:
                pass

    def _raw_config(self, db, profile_id):
        pid = str(profile_id or 'default').strip() or 'default'
        row = db.execute('SELECT * FROM watch_config WHERE profile_id=?', (pid,)).fetchone()
        if not row:
            return dict(
                profile_id=pid,
                enabled=True,
                default_interval_sec=DEFAULT_INTERVAL_SEC,
                strict_20pct_only=True,
                strict_curated_sites=False,
                push_provider='local',
                ntfy_topic='',
                ntfy_server='https://ntfy.sh',
                webhook_url='',
                pushover_token='',
                pushover_user='',
                browser_notify=True,
                sound_alert=True,
                updated_at=''
            )
        d = dict(row)
        d['enabled'] = bool(d['enabled'])
        d['strict_20pct_only'] = bool(d['strict_20pct_only'])
        d['strict_curated_sites'] = bool(d['strict_curated_sites'])
        d['browser_notify'] = bool(d['browser_notify'])
        d['sound_alert'] = bool(d['sound_alert'])
        return d

    def get_config(self, profile_id):
        with self._lock, self.db() as db:
            cfg = self._raw_config(db, profile_id)
        cfg['has_pushover_token'] = bool(cfg.pop('pushover_token', ''))
        return cfg

    def save_config(self, profile_id, data):
        pid = str(profile_id or 'default').strip() or 'default'
        d = dict(data or {})
        provider = str(d.get('push_provider') or 'local').strip().lower()
        if provider not in VALID_PUSH_PROVIDERS:
            raise ValueError('Canal de notification push invalide.')
        interval = max(MIN_INTERVAL_SEC, min(MAX_INTERVAL_SEC, int(d.get('default_interval_sec') or DEFAULT_INTERVAL_SEC)))
        topic = str(d.get('ntfy_topic') or '').strip()
        if topic and not _NTFY_TOPIC_RE.match(topic):
            raise ValueError('Nom de topic ntfy invalide (4–64 caractères alphanumériques, "-" ou "_").')
        ntfy_server = str(d.get('ntfy_server') or 'https://ntfy.sh').strip().rstrip('/')
        if ntfy_server:
            validate_public_https_url(ntfy_server, resolve_dns=False)
        webhook_url = str(d.get('webhook_url') or '').strip()
        if webhook_url:
            validate_public_https_url(webhook_url, resolve_dns=False)

        with self._lock, self.db() as db:
            prev = self._raw_config(db, pid)
            push_tok = str(d.get('pushover_token') or '').strip() or prev.get('pushover_token', '')
            push_usr = str(d.get('pushover_user') or '').strip()
            db.execute(
                '''INSERT OR REPLACE INTO watch_config(
                    profile_id, enabled, default_interval_sec, strict_20pct_only, strict_curated_sites,
                    push_provider, ntfy_topic, ntfy_server, webhook_url, pushover_token, pushover_user,
                    browser_notify, sound_alert, updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                (
                    pid,
                    1 if d.get('enabled', True) else 0,
                    interval,
                    1 if d.get('strict_20pct_only', True) else 0,
                    1 if d.get('strict_curated_sites', False) else 0,
                    provider,
                    topic,
                    ntfy_server or 'https://ntfy.sh',
                    webhook_url,
                    push_tok,
                    push_usr,
                    1 if d.get('browser_notify', True) else 0,
                    1 if d.get('sound_alert', True) else 0,
                    _now_iso(),
                )
            )
            # Applique immédiatement la nouvelle cadence (X minutes) aux cibles actives du profil
            db.execute('UPDATE watch_targets SET interval_sec=? WHERE profile_id=?', (interval, pid))
        return self.get_config(pid)

    def get_overview(self, profile_id):
        pid = str(profile_id or 'default').strip() or 'default'
        cfg = self.get_config(pid)
        with self._lock, self.db() as db:
            targets = [dict(r) for r in db.execute(
                'SELECT * FROM watch_targets WHERE profile_id=? ORDER BY active DESC, id DESC',
                (pid,)
            ).fetchall()]
            for t in targets:
                t['active'] = bool(t['active'])
                t['cap_20_eur'] = round(float(t['msrp_eur']) * 1.20, 2)
                if t.get('last_price_eur') is not None and float(t['msrp_eur']) > 0:
                    t['last_markup_pct'] = round((float(t['last_price_eur']) / float(t['msrp_eur']) - 1.0) * 100.0, 1)
                else:
                    t['last_markup_pct'] = None

            events = [dict(r) for r in db.execute(
                'SELECT * FROM watch_events WHERE profile_id=? ORDER BY event_at ASC',
                (pid,)
            ).fetchall()]
            for ev in events:
                ev['active'] = bool(ev['active'])
                try:
                    ev['fired_list'] = json.loads(ev.get('fired_offsets') or '[]')
                except Exception:
                    ev['fired_list'] = []

            cutoff_30d = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
            db.execute(
                'DELETE FROM watch_alerts WHERE profile_id=? AND read=1 AND created_at != "" AND created_at < ?',
                (pid, cutoff_30d)
            )
            alerts = [dict(r) for r in db.execute(
                'SELECT * FROM watch_alerts WHERE profile_id=? ORDER BY id DESC LIMIT 50',
                (pid,)
            ).fetchall()]
            for a in alerts:
                a['read'] = bool(a['read'])
            unread = db.execute(
                'SELECT COUNT(*) AS n FROM watch_alerts WHERE profile_id=? AND read=0',
                (pid,)
            ).fetchone()['n']

        return dict(
            config=cfg,
            targets=targets,
            events=events,
            alerts=alerts,
            unread_count=int(unread or 0),
            curated_sites=CURATED_MSRP_SITES,
            watch_rules=WATCH_SITE_RULES,
            auto_search_templates=AUTO_SEARCH_STORE_TEMPLATES,
            msrp_benchmarks=MSRP_BENCHMARKS,
            tactics_guide=DROP_TACTICS_GUIDE,
            release_radar=RELEASE_RADAR_PUBLIC,
            release_radar_verified_on=RADAR_VERIFIED_ON,
        )

    def watch_release_bundle(self, profile_id, data):
        """Crée automatiquement les surveillances multi-boutiques pour une sortie ou un produit sans saisie d'URL."""
        pid = str(profile_id or 'default').strip() or 'default'
        d = dict(data or {})
        name = str(d.get('name') or '').strip()[:120]
        if not name:
            raise ValueError('Indiquez le nom du produit ou de la sortie à surveiller.')
        tcg = str(d.get('tcg') or 'Pokemon').strip()[:40] or 'Pokemon'
        kind = str(d.get('kind') or 'preorder').strip().lower()
        if kind not in ('product', 'preorder', 'ticket'):
            kind = 'preorder'
        msrp = float(d.get('msrp_eur') or 0)
        if msrp <= 0 or msrp > 100000:
            raise ValueError('Indiquez un prix public conseillé (> 0 €).')
        cap_20 = round(msrp * (1.0 + MAX_MSRP_MARKUP_PCT / 100.0), 2)
        raw_max = d.get('max_price_eur')
        req_max = float(raw_max) if raw_max not in (None, '', 0) else cap_20
        interval = max(MIN_INTERVAL_SEC, min(MAX_INTERVAL_SEC, int(d.get('interval_sec') or DEFAULT_INTERVAL_SEC)))
        release_key = re.sub(r'[^a-z0-9-]', '', str(d.get('release_key') or '').lower())[:80]
        search_query = str(d.get('search_query') or name).strip()[:96]
        site_ids = [str(s).strip() for s in (d.get('site_ids') or []) if str(s).strip() in AUTO_SEARCH_STORE_TEMPLATES]
        if not site_ids:
            site_ids = default_store_ids_for_tcg(tcg, limit=6)
        site_by_id = {s['id']: s for s in CURATED_MSRP_SITES}

        with self._lock, self.db() as db:
            cfg = self._raw_config(db, pid)
            max_price = min(req_max, cap_20) if cfg['strict_20pct_only'] else max(0.01, req_max)
            now_str = _now_iso()
            for sid in site_ids:
                url = build_auto_search_url(sid, search_query)
                if not url:
                    continue
                site_meta = site_by_id.get(sid)
                site_name = site_meta['name'] if site_meta else sid
                existing = None
                if release_key:
                    existing = db.execute(
                        'SELECT id FROM watch_targets WHERE profile_id=? AND release_key=? AND site_id=? LIMIT 1',
                        (pid, release_key, sid),
                    ).fetchone()
                if not existing:
                    existing = db.execute(
                        'SELECT id FROM watch_targets WHERE profile_id=? AND url=? AND name=? LIMIT 1',
                        (pid, url, name),
                    ).fetchone()
                if existing:
                    db.execute(
                        '''UPDATE watch_targets SET name=?, tcg=?, kind=?, url=?, site_id=?, site_name=?,
                           msrp_eur=?, max_price_eur=?, interval_sec=?, active=1 WHERE id=? AND profile_id=?''',
                        (name, tcg, kind, url, sid, site_name, round(msrp, 2), round(max_price, 2), interval, existing['id'], pid),
                    )
                else:
                    db.execute(
                        '''INSERT INTO watch_targets(
                            profile_id, name, tcg, kind, url, site_id, site_name,
                            msrp_eur, max_price_eur, interval_sec, release_key, active, created_at
                        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?)''',
                        (pid, name, tcg, kind, url, sid, site_name, round(msrp, 2), round(max_price, 2), interval, release_key, now_str),
                    )
        return self.get_overview(pid)

    def save_target(self, profile_id, data):
        pid = str(profile_id or 'default').strip() or 'default'
        d = dict(data or {})
        name = str(d.get('name') or '').strip()[:120]
        if not name:
            raise ValueError('Indiquez le nom du produit ou de la billetterie à surveiller.')
        url = validate_public_https_url(d.get('url'), resolve_dns=False)
        site_meta = match_curated_site(url)

        msrp = float(d.get('msrp_eur') or 0)
        if msrp <= 0 or msrp > 100000:
            raise ValueError('Indiquez le Prix Public Conseillé (PPC) exact (> 0 €) pour appliquer la règle ≤ +20 %.')
        cap_20 = round(msrp * (1.0 + MAX_MSRP_MARKUP_PCT / 100.0), 2)
        raw_max = d.get('max_price_eur')
        req_max = float(raw_max) if raw_max not in (None, '', 0) else cap_20
        interval = max(MIN_INTERVAL_SEC, min(MAX_INTERVAL_SEC, int(d.get('interval_sec') or DEFAULT_INTERVAL_SEC)))
        tcg = str(d.get('tcg') or 'Pokemon').strip()[:40] or 'Pokemon'
        kind = str(d.get('kind') or 'product').strip().lower()
        if kind not in ('product', 'preorder', 'ticket'):
            kind = 'product'
        release_key = re.sub(r'[^a-z0-9-]', '', str(d.get('release_key') or '').lower())[:80]

        with self._lock, self.db() as db:
            cfg = self._raw_config(db, pid)
            if cfg['strict_curated_sites'] and not site_meta:
                raise ValueError('Domaine absent de la liste des 24 sites vérifiés ≤ +20 % PPC (option stricte activée).')
            max_price = min(req_max, cap_20) if cfg['strict_20pct_only'] else max(0.01, req_max)
            site_id = site_meta['id'] if site_meta else ''
            site_name = site_meta['name'] if site_meta else (urllib.parse.urlparse(url).hostname or '')
            tid = d.get('id')
            if tid:
                db.execute(
                    '''UPDATE watch_targets SET name=?, tcg=?, kind=?, url=?, site_id=?, site_name=?,
                       msrp_eur=?, max_price_eur=?, interval_sec=?, release_key=?
                       WHERE id=? AND profile_id=?''',
                    (name, tcg, kind, url, site_id, site_name, round(msrp, 2), round(max_price, 2), interval, release_key, int(tid), pid)
                )
            else:
                db.execute(
                    '''INSERT INTO watch_targets(
                        profile_id, name, tcg, kind, url, site_id, site_name,
                        msrp_eur, max_price_eur, interval_sec, release_key, active, created_at
                    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?)''',
                    (pid, name, tcg, kind, url, site_id, site_name, round(msrp, 2), round(max_price, 2), interval, release_key, _now_iso())
                )
        return self.get_overview(pid)

    def delete_target(self, profile_id, target_id):
        pid = str(profile_id or 'default').strip() or 'default'
        with self._lock, self.db() as db:
            db.execute('DELETE FROM watch_targets WHERE id=? AND profile_id=?', (int(target_id), pid))
        return self.get_overview(pid)

    def toggle_target(self, profile_id, target_id, active):
        pid = str(profile_id or 'default').strip() or 'default'
        with self._lock, self.db() as db:
            db.execute(
                'UPDATE watch_targets SET active=?, backoff_until=0 WHERE id=? AND profile_id=?',
                (1 if active else 0, int(target_id), pid)
            )
        return self.get_overview(pid)

    def _insert_alert(self, db, profile_id, kind, title, message, url='', price_eur=None, msrp_eur=None):
        cur = db.execute(
            '''INSERT INTO watch_alerts(profile_id, kind, title, message, url, price_eur, msrp_eur, read, created_at)
               VALUES(?,?,?,?,?,?,?,0,?)''',
            (profile_id, kind, str(title)[:160], str(message)[:600], str(url or '')[:500], price_eur, msrp_eur, _now_iso())
        )
        return cur.lastrowid

    def _default_fetch(self, url, etag='', last_modified=''):
        validate_public_https_url(url, resolve_dns=True)
        headers = {
            'User-Agent': _USER_AGENT,
            'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9',
            'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
        }
        if etag:
            headers['If-None-Match'] = etag
        if last_modified:
            headers['If-Modified-Since'] = last_modified
        opener = urllib.request.build_opener(_SafePublicRedirectHandler)
        req = urllib.request.Request(url, headers=headers, method='GET')
        try:
            with opener.open(req, timeout=12) as resp:
                raw = resp.read(1572864)
                return dict(
                    status=int(getattr(resp, 'status', 200)),
                    html=raw.decode('utf-8', errors='replace'),
                    etag=str(resp.headers.get('ETag') or ''),
                    last_modified=str(resp.headers.get('Last-Modified') or ''),
                )
        except urllib.error.HTTPError as err:
            raw = b''
            try:
                raw = err.read(131072)
            except Exception:
                pass
            return dict(
                status=int(err.code),
                html=raw.decode('utf-8', errors='replace'),
                etag='',
                last_modified='',
            )

    def check_target_now(self, profile_id, target_id, fetch_fn=None, push_fn=None):
        """Vérifie immédiatement une page surveillée et déclenche une alerte push si stock <= +20 % PPC."""
        pid = str(profile_id or 'default').strip() or 'default'
        with self._lock, self.db() as db:
            row = db.execute('SELECT * FROM watch_targets WHERE id=? AND profile_id=?', (int(target_id), pid)).fetchone()
            if not row:
                raise ValueError('Surveillance introuvable.')
            target = dict(row)
            cfg = self._raw_config(db, pid)

        fetcher = fetch_fn or self._default_fetch
        try:
            res = fetcher(target['url'], etag=target.get('etag') or '', last_modified=target.get('last_modified') or '')
        except Exception as exc:
            with self._lock, self.db() as db:
                errs = int(target.get('error_count') or 0) + 1
                backoff = time.time() + min(1800, 300 * (2 ** min(3, errs - 1)))
                db.execute(
                    'UPDATE watch_targets SET status=?, last_message=?, last_checked_at=?, error_count=?, backoff_until=? WHERE id=?',
                    ('erreur_reseau', f'Erreur réseau : {str(exc)[:180]}', _now_iso(), errs, backoff, target['id'])
                )
            return dict(outcome='erreur_reseau', alerted=False, overview=self.get_overview(pid))

        http_status = int(res.get('status') or 200)
        if http_status == 304:
            with self._lock, self.db() as db:
                db.execute('UPDATE watch_targets SET last_checked_at=? WHERE id=?', (_now_iso(), target['id']))
            return dict(outcome=target.get('status') or 'inchangé', alerted=False, overview=self.get_overview(pid))

        parsed = parse_product_page(
            res.get('html') or '',
            target['url'],
            target['msrp_eur'],
            max_price_eur=target.get('max_price_eur'),
            strict_20pct=cfg['strict_20pct_only'],
            http_status=http_status,
            expected_name=target.get('name') or '',
        )

        new_status = parsed['status']
        prev_status = target.get('status') or 'en_attente'
        now_str = _now_iso()
        errs = int(target.get('error_count') or 0) + 1 if parsed['needs_backoff'] else 0
        backoff = time.time() + min(1800, 600 * (2 ** min(2, max(0, errs - 1)))) if parsed['needs_backoff'] else 0.0

        should_dispatch = False
        if parsed['should_alert']:
            last_alert_dt = _parse_iso_dt(target.get('last_alert_at'))
            # Baisse de prix réelle sur une disponibilité déjà connue : déroge à l'anti-rebond.
            price_drop = False
            try:
                prev_price = target.get('last_price_eur')
                price_drop = (
                    parsed['price_eur'] is not None and prev_price is not None
                    and float(parsed['price_eur']) < float(prev_price) - 0.009
                )
            except (TypeError, ValueError):
                price_drop = False
            # Notification UNIQUEMENT lors du passage réel en disponibilité / ouverture précommande (zéro notification périodique répétitive)
            if prev_status != new_status or last_alert_dt is None or price_drop:
                should_dispatch = True
                # Anti-rebond 20 min : un statut qui clignote (stock → rupture → stock) ne re-notifie pas.
                if last_alert_dt is not None and not price_drop:
                    age_sec = (datetime.now(timezone.utc) - last_alert_dt).total_seconds()
                    if age_sec < RE_ALERT_REBOUND_SEC:
                        should_dispatch = False

        is_preorder_alert = (new_status == 'precommande_ok_prix_valide')
        push_res = None
        if should_dispatch:
            prefix = 'PRÉCOMMANDE ≤ +20%' if is_preorder_alert else 'STOCK ≤ +20%'
            title = f"{prefix} : {target['name']}"
            body = f"{parsed['message']}\nSite : {target.get('site_name') or target['url']}"
            tags = 'package,rotating_light,shopping_cart' if is_preorder_alert else 'rotating_light,shopping_cart'
            dispatcher = push_fn or send_push_notification
            try:
                push_res = dispatcher(cfg, title, body, url=target['url'], priority='high', tags=tags)
            except Exception as exc:
                push_res = dict(ok=False, provider=cfg['push_provider'], detail=str(exc))

        with self._lock, self.db() as db:
            db.execute(
                '''UPDATE watch_targets SET
                   status=?, last_price_eur=?, last_seller=?, last_message=?,
                   etag=?, last_modified=?, last_checked_at=?, error_count=?, backoff_until=?,
                   last_alert_at=CASE WHEN ? THEN ? ELSE last_alert_at END
                   WHERE id=?''',
                (
                    new_status,
                    parsed['price_eur'],
                    parsed['seller'],
                    parsed['message'],
                    res.get('etag') or target.get('etag') or '',
                    res.get('last_modified') or target.get('last_modified') or '',
                    now_str,
                    errs,
                    backoff,
                    1 if should_dispatch else 0,
                    now_str,
                    target['id'],
                )
            )
            if should_dispatch:
                al_kind = 'preorder' if is_preorder_alert else 'stock'
                al_title = f"{'Précommande ouverte' if is_preorder_alert else 'Disponible'} : {target['name']}"
                self._insert_alert(
                    db, pid, al_kind, al_title, parsed['message'],
                    url=target['url'], price_eur=parsed['price_eur'], msrp_eur=target['msrp_eur']
                )
        if should_dispatch:
            self._notify_update()
        return dict(outcome=new_status, alerted=should_dispatch, parsed=parsed, push=push_res, overview=self.get_overview(pid))

    def save_event(self, profile_id, data):
        pid = str(profile_id or 'default').strip() or 'default'
        d = dict(data or {})
        title = str(d.get('title') or '').strip()[:140]
        if not title:
            raise ValueError('Indiquez le titre de la sortie, prévente, file ou tirage.')
        ev_type = str(d.get('event_type') or 'release').strip().lower()
        if ev_type not in VALID_EVENT_TYPES:
            raise ValueError('Type d’événement invalide.')
        dt = _parse_iso_dt(d.get('event_at'))
        if not dt:
            raise ValueError('Date et heure invalides (format ISO attendu).')
        ev_iso = dt.isoformat(timespec='seconds')
        raw_url = str(d.get('url') or '').strip()
        url = validate_public_https_url(raw_url, resolve_dns=False) if raw_url else ''
        site_meta = match_curated_site(url) if url else None
        site_name = str(d.get('site_name') or (site_meta['name'] if site_meta else '')).strip()[:100]
        tcg = str(d.get('tcg') or 'Pokemon').strip()[:40] or 'Pokemon'
        notes = str(d.get('notes') or '').strip()[:300]
        release_key = re.sub(r'[^a-z0-9-]', '', str(d.get('release_key') or '').lower())[:80]

        offsets_in = d.get('remind_offsets') or '1440,60,15,5'
        if isinstance(offsets_in, list):
            parts = [str(int(x)) for x in offsets_in if int(x) >= 0]
        else:
            parts = [str(int(x.strip())) for x in str(offsets_in).split(',') if x.strip().isdigit()]
        offsets_str = ','.join(sorted(set(parts), key=lambda s: int(s), reverse=True)) or '15'

        with self._lock, self.db() as db:
            eid = d.get('id')
            if not eid and release_key:
                existing = db.execute(
                    'SELECT id FROM watch_events WHERE profile_id=? AND release_key=? LIMIT 1',
                    (pid, release_key),
                ).fetchone()
                if existing:
                    eid = existing['id']
            if eid:
                db.execute(
                    '''UPDATE watch_events SET title=?, event_type=?, tcg=?, site_name=?, url=?,
                       event_at=?, remind_offsets=?, notes=?, release_key=? WHERE id=? AND profile_id=?''',
                    (title, ev_type, tcg, site_name, url, ev_iso, offsets_str, notes, release_key, int(eid), pid)
                )
            else:
                db.execute(
                    '''INSERT INTO watch_events(
                        profile_id, title, event_type, tcg, site_name, url,
                        event_at, remind_offsets, fired_offsets, notes, release_key, active, created_at
                    ) VALUES(?,?,?,?,?,?,?,?,'[]',?,?,1,?)''',
                    (pid, title, ev_type, tcg, site_name, url, ev_iso, offsets_str, notes, release_key, _now_iso())
                )
        return self.get_overview(pid)

    def delete_event(self, profile_id, event_id):
        pid = str(profile_id or 'default').strip() or 'default'
        with self._lock, self.db() as db:
            db.execute('DELETE FROM watch_events WHERE id=? AND profile_id=?', (int(event_id), pid))
        return self.get_overview(pid)

    def process_due_events(self, profile_id=None, now_dt=None, push_fn=None):
        """Déclenche les rappels (J-1, H-1, T-15 min, T-5 min) pour être dans la file à l'heure."""
        cur_dt = now_dt or datetime.now(timezone.utc)
        if cur_dt.tzinfo is None:
            cur_dt = cur_dt.replace(tzinfo=timezone.utc)
        triggered = []

        with self._lock, self.db() as db:
            if profile_id:
                rows = db.execute('SELECT * FROM watch_events WHERE profile_id=? AND active=1', (profile_id,)).fetchall()
            else:
                rows = db.execute('SELECT * FROM watch_events WHERE active=1').fetchall()
            events = [dict(r) for r in rows]

        for ev in events:
            ev_dt = _parse_iso_dt(ev['event_at'])
            if not ev_dt:
                continue
            mins_left = (ev_dt - cur_dt).total_seconds() / 60.0
            if mins_left < -5.0:
                continue
            try:
                fired = json.loads(ev.get('fired_offsets') or '[]')
            except Exception:
                fired = []
            offsets = sorted([int(x) for x in str(ev.get('remind_offsets') or '').split(',') if x.strip().isdigit()], reverse=True)
            due_offset = None
            for off in offsets:
                if mins_left <= float(off) and off not in fired:
                    due_offset = off
                    break
            if due_offset is None:
                continue

            with self._lock, self.db() as db:
                cfg = self._raw_config(db, ev['profile_id'])

            label_type = {'release': 'Sortie', 'presale': 'Prévente', 'raffle': 'Tirage au sort', 'queue': 'File virtuelle'}.get(ev['event_type'], 'Événement')
            when_lbl = 'MAINTENANT' if mins_left <= 1 else (f'dans {int(round(mins_left))} min' if mins_left < 90 else f'dans {round(mins_left / 60.0, 1)} h')
            r_title = f'Rappel {label_type} ({when_lbl}) : {ev["title"]}'
            r_msg = (
                f'Connectez-vous à l’heure pour préparer la file / le tirage'
                f'{(" sur " + ev["site_name"]) if ev.get("site_name") else ""}. '
                f'{ev.get("notes") or ""}'
            ).strip()

            dispatcher = push_fn or send_push_notification
            try:
                dispatcher(cfg, r_title, r_msg, url=ev.get('url') or '', priority='high', tags='alarm_clock')
            except Exception:
                pass

            fired.append(due_offset)
            with self._lock, self.db() as db:
                db.execute('UPDATE watch_events SET fired_offsets=? WHERE id=?', (json.dumps(sorted(set(fired))), ev['id']))
                self._insert_alert(db, ev['profile_id'], 'event_reminder', r_title, r_msg, url=ev.get('url') or '')
            triggered.append(dict(event_id=ev['id'], offset=due_offset, title=r_title))

        if triggered:
            self._notify_update()
        return triggered

    def export_events_ics(self, profile_id, event_id=None):
        """Génère un calendrier iCalendar (.ics RFC 5545) avec alarmes T-15 min et T-5 min."""
        pid = str(profile_id or 'default').strip() or 'default'
        with self._lock, self.db() as db:
            if event_id is not None:
                rows = db.execute('SELECT * FROM watch_events WHERE profile_id=? AND id=?', (pid, int(event_id))).fetchall()
            else:
                rows = db.execute('SELECT * FROM watch_events WHERE profile_id=? AND active=1 ORDER BY event_at ASC', (pid,)).fetchall()
        events = [dict(r) for r in rows]
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//TCG Quant//Surveillance Drops//FR',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
        ]
        for ev in events:
            dt = _parse_iso_dt(ev['event_at'])
            if not dt:
                continue
            dt_end = dt + timedelta(minutes=30)
            lines.extend([
                'BEGIN:VEVENT',
                f'UID:tcgwatch-{ev["id"]}-{abs(hash(ev["title"]))}@tcg-quant.app',
                f'DTSTAMP:{stamp}',
                f'DTSTART:{dt.strftime("%Y%m%dT%H%M%SZ")}',
                f'DTEND:{dt_end.strftime("%Y%m%dT%H%M%SZ")}',
                _ics_fold(f'SUMMARY:[TCG] {_ics_escape(ev["title"])}'),
                _ics_fold(f'DESCRIPTION:{_ics_escape((ev.get("site_name") or "") + " — " + (ev.get("notes") or "Rappel ouverture file / sortie <= +20% PPC"))}'),
            ])
            if ev.get('url'):
                lines.append(_ics_fold(f'URL:{ev["url"]}'))
            offsets = [int(x) for x in str(ev.get('remind_offsets') or '15').split(',') if x.strip().isdigit() and 0 < int(x) <= 1440]
            for off in (offsets or [15]):
                lines.extend([
                    'BEGIN:VALARM',
                    'ACTION:DISPLAY',
                    _ics_fold(f'DESCRIPTION:Préparez la connexion : {_ics_escape(ev["title"])}'),
                    f'TRIGGER:-PT{off}M',
                    'END:VALARM',
                ])
            lines.append('END:VEVENT')
        lines.append('END:VCALENDAR')
        return '\r\n'.join(lines) + '\r\n'

    def mark_alerts_read(self, profile_id):
        pid = str(profile_id or 'default').strip() or 'default'
        with self._lock, self.db() as db:
            db.execute('UPDATE watch_alerts SET read=1 WHERE profile_id=?', (pid,))
        return self.get_overview(pid)

    def record_price_target_alerts(self, profile_id, hits, push_fn=None):
        """Enregistre des alertes « prix cible atteint » pour des cartes de la wishlist.

        hits : liste de dicts {name, price_eur, target_eur}. Retourne le nombre d'alertes créées.
        """
        pid = str(profile_id or 'default').strip() or 'default'
        hits = [h for h in (hits or []) if isinstance(h, dict)]
        if not hits:
            return []
        alert_ids = []
        with self._lock, self.db() as db:
            cfg = self._raw_config(db, pid)
            for h in hits:
                name = str(h.get('name') or 'Carte')[:140]
                cur = float(h.get('price_eur') or 0)
                tp = float(h.get('target_eur') or 0)
                title = f'Objectif prix atteint — {name}'
                msg = f'La cote de « {name} » est passée à {cur:.2f} € (cible {tp:.2f} €).'
                alert_ids.append(self._insert_alert(db, pid, 'price_target', title, msg, url='', price_eur=round(cur, 2)))
        dispatcher = push_fn or send_push_notification
        for h in hits:
            name = str(h.get('name') or 'Carte')[:140]
            try:
                dispatcher(cfg, f'Objectif prix atteint — {name}',
                           f'La cote de « {name} » est sous votre cible d\'achat.',
                           url='', priority='default', tags='bell')
            except Exception:
                pass
        self._notify_update()
        return alert_ids

    def test_push(self, profile_id, push_fn=None):
        pid = str(profile_id or 'default').strip() or 'default'
        with self._lock, self.db() as db:
            cfg = self._raw_config(db, pid)
        title = 'Test Alerte TCG Quant (<= +20% PPC)'
        msg = 'Vos notifications téléphone avec lien direct de paiement sont opérationnelles.'
        test_sale_url = 'https://www.smythstoys.com/fr/fr-fr'
        dispatcher = push_fn or send_push_notification
        res = dispatcher(cfg, title, msg, url=test_sale_url, priority='default', tags='white_check_mark')
        with self._lock, self.db() as db:
            self._insert_alert(db, pid, 'test', title, res.get('detail') or msg, url=test_sale_url)
        self._notify_update()
        return dict(res, url=test_sale_url, alert=dict(title=title, message=msg, url=test_sale_url), overview=self.get_overview(pid))

    def is_allowed_open_url(self, profile_id, url):
        pid = str(profile_id or 'default').strip() or 'default'
        clean = str(url or '').strip()
        if not clean:
            return False
        validate_public_https_url(clean, resolve_dns=False)
        if match_curated_site(clean):
            return True
        if any(clean == str(e.get('source_url') or '').strip() for e in RELEASE_RADAR_PUBLIC):
            return True
        with self._lock, self.db() as db:
            for tbl in ('watch_targets', 'watch_events', 'watch_alerts'):
                row = db.execute(f'SELECT 1 FROM {tbl} WHERE profile_id=? AND url=? LIMIT 1', (pid, clean)).fetchone()
                if row:
                    return True
        return False

    def purge_profile(self, profile_id):
        pid = str(profile_id or '').strip()
        if not pid:
            return
        with self._lock, self.db() as db:
            for tbl in ('watch_targets', 'watch_events', 'watch_alerts', 'watch_config'):
                db.execute(f'DELETE FROM {tbl} WHERE profile_id=?', (pid,))

    def purge_all(self):
        with self._lock, self.db() as db:
            for tbl in ('watch_targets', 'watch_events', 'watch_alerts', 'watch_config'):
                db.execute(f'DELETE FROM {tbl}')

    def _worker_loop(self):
        while not self._stop_event.wait(20.0):
            try:
                self.process_due_events()
                now_ts = time.time()
                due_target = None
                with self._lock, self.db() as db:
                    rows = db.execute(
                        '''SELECT t.*, COALESCE(c.enabled, 1) AS cfg_enabled
                           FROM watch_targets t
                           LEFT JOIN watch_config c ON c.profile_id = t.profile_id
                           WHERE t.active=1 AND t.backoff_until <= ?
                           ORDER BY t.last_checked_at ASC LIMIT 20''',
                        (now_ts,)
                    ).fetchall()
                for r in rows:
                    if not int(r['cfg_enabled']):
                        continue
                    host = _clean_domain(urllib.parse.urlparse(r['url']).hostname)
                    if now_ts - self._domain_last_hit.get(host, 0.0) < DOMAIN_COOLDOWN_SEC:
                        continue
                    last_dt = _parse_iso_dt(r['last_checked_at'])
                    jitter = 1.0 + random.uniform(-0.15, 0.15)
                    needed = max(MIN_INTERVAL_SEC, int(r['interval_sec'] or DEFAULT_INTERVAL_SEC)) * jitter
                    if last_dt is None or (datetime.now(timezone.utc) - last_dt).total_seconds() >= needed:
                        due_target = dict(r)
                        self._domain_last_hit[host] = now_ts
                        break
                if due_target:
                    self.check_target_now(due_target['profile_id'], due_target['id'])
            except Exception:
                pass
