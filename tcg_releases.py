"""TCG Quant V12 — Radar des sorties : annonces officielles par univers (données curatées, sourcées, datées)."""
from datetime import date
import re

RADAR_VERIFIED_ON = '2026-11-21'

RADAR_UNIVERSES = (
    'Pokemon',
    'MLP',
    'Yu-Gi-Oh!',
    'MTG',
    'One Piece',
    'Lorcana',
    'Star Wars',
    'Altered',
    'Dragon Ball',
    'Flesh and Blood',
    'Digimon',
    'Riftbound',
)

VALID_DATE_STATUS = ('confirmée', 'annoncée', 'estimée')
VALID_DATE_PRECISION = ('day', 'month')
VALID_KINDS = ('extension', 'coffret', 'special', 'deck', 'evenement')
VALID_IMAGE_FITS = ('', 'pack', 'banner')
_KEY_RE = re.compile(r'^[a-z0-9-]{3,80}$')

RELEASE_RADAR = [
    # --- Pokémon ---
    dict(
        key='pkm-me06-regne-delta',
        tcg='Pokemon',
        title='Méga-Évolution – Règne Delta (ME06)',
        subtitle='Extension principale · Méga-Rayquaza-ex & Stades Légendaires',
        release_date='2026-11-06',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='extension',
        image_url='https://d1i787aglh9bmb.cloudfront.net/assets/img/share/fr-fr/delta-reign/share_fb.jpg',
        image_fit='banner',
        products=[
            dict(label='Display 36 boosters', bench='poke_display'),
            dict(label='Coffret Dresseur d’Élite', bench='poke_etb'),
            dict(label='Booster sous blister', bench='poke_booster'),
        ],
        source_name='Site officiel JCC Pokémon FR',
        source_url='https://tcg.pokemon.com/fr-fr/expansions/delta-reign/',
    ),
    dict(
        key='pkm-journee-pokemon-2027',
        tcg='Pokemon',
        title='Collection Journée Pokémon 2027',
        subtitle='Coffret spécial · Promo Pikachu estampillée, pièce & 3 boosters',
        release_date='2027-01-29',
        date_precision='day',
        presale_date='',
        date_status='annoncée',
        kind='coffret',
        image_url='https://www.pokebeach.com/news/2026/11/Pokemon-Day-2027-858x1024.jpg',
        image_fit='pack',
        products=[
            dict(
                label='Coffret Collection Journée 2027',
                bench='poke_coffret',
                image_url='https://www.pokebeach.com/news/2026/11/Pokemon-Day-2027-858x1024.jpg',
            ),
        ],
        source_name='PokéBeach · Annonce officielle',
        source_url='https://www.pokebeach.com/2026/11/pokemon-day-2027-collection-revealed-for-january',
    ),
    dict(
        key='pkm-me07-poings-fluides',
        tcg='Pokemon',
        title='Méga-Évolution – Poings Fluides (ME07)',
        subtitle='Extension principale · Méga-Lucario Z-ex',
        release_date='2027-02-06',
        date_precision='day',
        presale_date='2027-01-23',
        date_status='confirmée',
        kind='extension',
        image_url='https://www.pokebeach.com/news/2026/11/Pokemon_TCG_Mega_Evolution%E2%80%94Flowing_Fists_Elite_Trainer_Box-1-1024x976.jpg',
        image_fit='pack',
        products=[
            dict(
                label='Display 36 boosters',
                bench='poke_display',
                image_url='https://www.pokebeach.com/news/2026/11/Flowing-Fists-Booster-Box.jpg',
            ),
            dict(
                label='Coffret Dresseur d’Élite',
                bench='poke_etb',
                image_url='https://www.pokebeach.com/news/2026/11/Pokemon_TCG_Mega_Evolution%E2%80%94Flowing_Fists_Elite_Trainer_Box-1-1024x976.jpg',
            ),
            dict(
                label='Booster sous blister',
                bench='poke_booster',
                image_url='https://www.pokebeach.com/news/2026/11/Flowing-Fists-Sleeves-Booster-Packs.jpg',
            ),
        ],
        source_name='PokéBeach · Lineup officiel',
        source_url='https://www.pokebeach.com/2026/11/flowing-fists-tcg-set-officially-revealed-for-february-full-product-lineup-revealed',
    ),
    dict(
        key='pkm-mega-rayquaza-tournoi',
        tcg='Pokemon',
        title='Collection Tournoi Premium Méga-Rayquaza-ex',
        subtitle='Coffret Premium · Carte promo Full Art & accessoires',
        release_date='2027-02-12',
        date_precision='day',
        presale_date='',
        date_status='annoncée',
        kind='coffret',
        image_url='https://www.pokemon.com/static-assets/content-assets/cms2/img/trading-card-game/series/incrementals/2026/mega-rayquaza-ex-premium-tournament-collection/mega-rayquaza-ex-premium-tournament-collection-169-en.png',
        image_fit='pack',
        products=[
            dict(
                label='Coffret Tournoi Premium',
                bench='poke_ptc',
                image_url='https://www.pokemon.com/static-assets/content-assets/cms2/img/trading-card-game/series/incrementals/2026/mega-rayquaza-ex-premium-tournament-collection/mega-rayquaza-ex-premium-tournament-collection-169-en.png',
            ),
        ],
        source_name='Site officiel JCC Pokémon FR',
        source_url='https://tcg.pokemon.com/fr-fr/',
    ),
    # --- My Little Pony TCG ---
    dict(
        key='mlp-kayou-mini-series-1',
        tcg='MLP',
        title='My Little Pony x Kayou — Mini Card Collection (Série 1)',
        subtitle='Édition spéciale collection · Format mini cartes',
        release_date='2027-01-01',
        date_precision='month',
        presale_date='',
        date_status='annoncée',
        kind='special',
        image_url='https://static-sg.kayouofficial.com/overseas/website/2026/06/17/44e16b3561633cb6c8c7a875c2f605d2-1739-1232.png',
        image_fit='pack',
        products=[
            dict(
                label='Coffret Mini Card Série 1',
                bench='',
                image_url='https://static-sg.kayouofficial.com/overseas/website/2026/06/17/44e16b3561633cb6c8c7a875c2f605d2-1739-1232.png',
            ),
        ],
        source_name='Kayou Official',
        source_url='https://kayouofficial.com/',
    ),
    dict(
        key='mlp-kayou-the-coronation',
        tcg='MLP',
        title='My Little Pony TCG — Set 5 : The Coronation',
        subtitle='Extension principale Kayou · Mécaniques Leap In, Revelation & Triumph',
        release_date='2027-02-19',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='extension',
        image_url='https://cdn.shopify.com/s/files/1/0680/9947/3574/files/2185a71c-2625-4da7-8fec-93e9760f70fa.jpg?v=1793644025',
        image_fit='pack',
        products=[
            dict(
                label='Display 20 boosters',
                bench='',
                image_url='https://cdn.shopify.com/s/files/1/0680/9947/3574/files/2185a71c-2625-4da7-8fec-93e9760f70fa.jpg?v=1793644025',
            ),
            dict(
                label='Lot / Coffret 5–10 boosters',
                bench='',
                image_url='https://cdn.shopify.com/s/files/1/0680/9947/3574/files/9d17b989-533e-45c8-9b32-3dc838166527.jpg?v=1793644176',
            ),
        ],
        source_name='Many Realms · Catalogue Kayou',
        source_url='https://manyrealms.com/products/my-little-pony-tcg-the-coronation-booster-box-20-packs',
    ),
    # --- Yu-Gi-Oh! ---
    dict(
        key='ygo-magnificent-maestros',
        tcg='Yu-Gi-Oh!',
        title='Magnificent Maestros',
        subtitle='Coffret de collection · Événements OTS en boutiques partenaires',
        release_date='2026-11-12',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='coffret',
        image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/07/MAMS-Tuckbox-02-EN.webp',
        image_fit='pack',
        products=[
            dict(
                label='Coffret Collector',
                bench='',
                image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/07/MAMS-Tuckbox-02-EN.webp',
            ),
        ],
        source_name='Konami Yu-Gi-Oh! Europe',
        source_url='https://www.yugioh-card.com/eu/product/magnificent-maestros/',
    ),
    dict(
        key='ygo-glorious-victors',
        tcg='Yu-Gi-Oh!',
        title='Glorious Victors',
        subtitle='Booster spécial · 60 cartes, Collector’s Rares & Starlight Rares',
        release_date='2026-12-04',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='special',
        image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/08/GLVI-Foil-Stack-US.webp',
        image_fit='pack',
        products=[
            dict(
                label='Display Boosters',
                bench='',
                image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/08/GLVI-Foil-Stack-US.webp',
            ),
            dict(
                label='Booster unitaire',
                bench='',
                image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/08/GLVI-Foil-Single-US.webp',
            ),
        ],
        source_name='Konami Yu-Gi-Oh! Europe',
        source_url='https://www.yugioh-card.com/eu/product/glorious-victors/',
    ),
    dict(
        key='ygo-structure-yugi-kaiba-2026',
        tcg='Yu-Gi-Oh!',
        title='Decks de Structure : Yugi Muto & Seto Kaiba (Éd. 2026)',
        subtitle='Decks préconstruits · Éditions revisitées 2026',
        release_date='2026-12-10',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='deck',
        image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/09/SDMY-Tuck-01-FR.webp',
        image_fit='pack',
        products=[
            dict(
                label='Deck de Structure Yugi Muto',
                bench='',
                image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/09/SDMY-Tuck-01-FR.webp',
            ),
            dict(
                label='Deck de Structure Seto Kaiba',
                bench='',
                image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/09/SDKS-Tuck-01-EN.webp',
            ),
        ],
        source_name='Konami Yu-Gi-Oh! Europe',
        source_url='https://www.yugioh-card.com/eu/product/structure-deck-yugi-muto/',
    ),
    dict(
        key='ygo-immortal-phoenix',
        tcg='Yu-Gi-Oh!',
        title='Immortal Phoenix (Série 14)',
        subtitle='Extension principale · Archétype Sun God (OTS)',
        release_date='2027-01-29',
        date_precision='day',
        presale_date='2027-01-27',
        date_status='confirmée',
        kind='extension',
        image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/09/IMPH-Foil-Stack-US.webp',
        image_fit='pack',
        products=[
            dict(
                label='Display 24 boosters',
                bench='',
                image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/09/IMPH-Foil-Stack-US.webp',
            ),
            dict(
                label='Booster',
                bench='',
                image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/09/IMPH-Foil-Single-US.webp',
            ),
        ],
        source_name='Konami Yu-Gi-Oh! Europe',
        source_url='https://www.yugioh-card.com/eu/product/immortal-phoenix/',
    ),
    dict(
        key='ygo-maze-of-machines',
        tcg='Yu-Gi-Oh!',
        title='Maze of Machines',
        subtitle='Booster spécial Hobby · Machines TÉNÈBRES, Cubic & cartes GX',
        release_date='2027-03-18',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='special',
        image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/10/MZMC-Foil-Stack-01-EN.webp',
        image_fit='pack',
        products=[
            dict(
                label='Display Boosters',
                bench='',
                image_url='https://www.yugioh-card.com/eu/wp-content/uploads/2026/10/MZMC-Foil-Stack-01-EN.webp',
            ),
        ],
        source_name='Konami Yu-Gi-Oh! Europe',
        source_url='https://www.yugioh-card.com/eu/product/maze-of-machines/',
    ),
    # --- Magic: The Gathering ---
    dict(
        key='mtg-nauctis-sunken-realm',
        tcg='MTG',
        title='Nauctis: The Sunken Realm',
        subtitle='Extension principale · Plan sous-marin',
        release_date='2027-02-05',
        date_precision='day',
        presale_date='2027-01-29',
        date_status='confirmée',
        kind='extension',
        image_url='https://images.ctfassets.net/s5n2t79q9icq/5JNaeJLkIONtC8EZMYrhvx/2616cafce0bf6247d1a92bd3f2ffc3eb/WizTT_3297H_C01A_NAU-1010_EN_548x432_Booster.webp',
        image_fit='pack',
        products=[
            dict(
                label='Play Booster Box',
                bench='mtg_display',
                image_url='https://images.ctfassets.net/s5n2t79q9icq/5JNaeJLkIONtC8EZMYrhvx/2616cafce0bf6247d1a92bd3f2ffc3eb/WizTT_3297H_C01A_NAU-1010_EN_548x432_Booster.webp',
            ),
            dict(label='Bundle / Prerelease Pack', bench=''),
        ],
        source_name='Wizards of the Coast',
        source_url='https://magic.wizards.com/en/products/nauctis-the-sunken-realm',
    ),
    dict(
        key='mtg-marvel-darkhold-destiny',
        tcg='MTG',
        title='Magic: The Gathering | Marvel: Darkhold Destiny',
        subtitle='Extension Universes Beyond · Doctor Strange, Thor & Hela',
        release_date='2027-04-09',
        date_precision='day',
        presale_date='2027-04-02',
        date_status='confirmée',
        kind='extension',
        image_url='https://images.ctfassets.net/s5n2t79q9icq/53cxh8DNs0JKYDF23aRGm3/ce0cb0758898be529a6425148a227026/bbeEe3liIi1vnkal.jpg?fl=progressive',
        image_fit='banner',
        products=[
            dict(label='Play Booster Box', bench='mtg_display'),
            dict(label='Collector Booster Display', bench=''),
        ],
        source_name='Wizards of the Coast',
        source_url='https://magic.wizards.com/en/products/marvel/marvel-darkhold-destiny',
    ),
    # --- One Piece Card Game ---
    dict(
        key='op-18-dominance-of-god',
        tcg='One Piece',
        title='OP-18 — La Domination de Dieu (The Dominance of God)',
        subtitle='Extension principale · Arc Water Seven & Double Pack Vol.13',
        release_date='2026-11-20',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='extension',
        image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/09/18/u9x6yVKge5GfInnp/img_item01.webp',
        image_fit='pack',
        products=[
            dict(
                label='Display 24 boosters OP-18',
                bench='op_display',
                image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/09/18/u9x6yVKge5GfInnp/img_item01.webp',
            ),
            dict(
                label='Double Pack DP-13',
                bench='',
                image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/10/22/8E2FeX8OpHXYRbib/img_item01.webp',
            ),
        ],
        source_name='Bandai One Piece Card Game FR',
        source_url='https://fr.onepiece-cardgame.com/products/op18.html',
    ),
    dict(
        key='op-st37-st38-starters',
        tcg='One Piece',
        title='Decks de Démarrage ST-37 & ST-38',
        subtitle='ST-37 La Princesse du Désert & ST-38 Baroque Works',
        release_date='2026-12-18',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='deck',
        image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/10/15/wU7ZVtO5f22t5S0E/img_item01.webp',
        image_fit='pack',
        products=[
            dict(
                label='Starter Deck ST-37',
                bench='',
                image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/10/15/wU7ZVtO5f22t5S0E/img_item01.webp',
            ),
            dict(
                label='Starter Deck ST-38',
                bench='',
                image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/10/15/h9Yesu5JshQ5gTSA/img_item01.webp',
            ),
        ],
        source_name='Bandai One Piece Card Game FR',
        source_url='https://fr.onepiece-cardgame.com/products/st37.html',
    ),
    dict(
        key='op-eb06-east-blue',
        tcg='One Piece',
        title='EB-06 — Extra Booster East Blue',
        subtitle='Extra Booster thématique · Personnages de la saga East Blue',
        release_date='2027-01-29',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='special',
        image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/11/04/I001u6XGEsPNiiVR/img_item01.webp',
        image_fit='pack',
        products=[
            dict(
                label='Display 24 boosters EB-06',
                bench='op_display',
                image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/11/04/I001u6XGEsPNiiVR/img_item01.webp',
            ),
        ],
        source_name='Bandai One Piece Card Game FR',
        source_url='https://fr.onepiece-cardgame.com/products/eb06.html',
    ),
    dict(
        key='op-19-come-in-world',
        tcg='One Piece',
        title='OP-19 — Allô le monde, vous m’entendez ?',
        subtitle='Extension principale · Arc Egghead',
        release_date='2027-03-05',
        date_precision='day',
        presale_date='2027-02-26',
        date_status='confirmée',
        kind='extension',
        image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/11/05/RZNR0LBZnscOGNok/img_item01.webp',
        image_fit='pack',
        products=[
            dict(
                label='Display 24 boosters OP-19',
                bench='op_display',
                image_url='https://fr.onepiece-cardgame.com/onepiececg/bccard/fr/products/2026/11/05/RZNR0LBZnscOGNok/img_item01.webp',
            ),
        ],
        source_name='Bandai One Piece Card Game FR',
        source_url='https://fr.onepiece-cardgame.com/products/op19.html',
    ),
    dict(
        key='op-peb01-drawing-dreams',
        tcg='One Piece',
        title='PEB-01 — Le Dessin de vos Rêves',
        subtitle='Premium Extra Booster · Cartes 100 % foil & illustrations alternatives',
        release_date='2027-04-23',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='special',
        products=[
            dict(label='Display PEB-01', bench='op_display'),
        ],
        source_name='Bandai One Piece Card Game FR',
        source_url='https://fr.onepiece-cardgame.com/products/peb01.html',
    ),
    # --- Disney Lorcana ---
    dict(
        key='lor-set15-entrez-en-encresombre',
        tcg='Lorcana',
        title='Set 15 : Entrez en Encresombre (Into the Inkdark)',
        subtitle='Extension principale · Méchants Disney',
        release_date='2027-02-12',
        date_precision='day',
        presale_date='2027-02-05',
        date_status='confirmée',
        kind='extension',
        image_url='https://i0.wp.com/disneylorcana.com/wp-content/uploads/2026/09/zmadyrbjhp.webp',
        image_fit='banner',
        products=[
            dict(label='Coffret Trésor des Illumineurs', bench='lorcana_trove'),
            dict(label='Display Boosters', bench=''),
            dict(label='Booster Collector (EN)', bench=''),
        ],
        source_name='Disney Lorcana Officiel',
        source_url='https://disneylorcana.com/en/product/into-the-inkdark/',
    ),
    dict(
        key='lor-set16-aventure-cosmique',
        tcg='Lorcana',
        title='Set 16 : Aventure Cosmique (Cosmic Quest)',
        subtitle='Extension spatiale · Lilo & Stitch, WALL-E & Ariel',
        release_date='2027-05-01',
        date_precision='month',
        presale_date='',
        date_status='estimée',
        kind='extension',
        products=[
            dict(label='Coffret Trésor des Illumineurs', bench='lorcana_trove'),
            dict(label='Display Boosters', bench=''),
        ],
        source_name='Disney Lorcana Officiel',
        source_url='https://disneylorcana.com/',
    ),
    # --- Star Wars: Unlimited ---
    dict(
        key='swu-icons-2027',
        tcg='Star Wars',
        title='Star Wars: Unlimited — Icons 2027 Edition',
        subtitle='Mini-set d’entrée & collection · 194 cartes & 8 nouveaux Leaders',
        release_date='2026-11-20',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='special',
        image_url='https://cdn.starwarsunlimited.com//SWHA_027_Icons_Article_preview_891b76832c.jpg',
        image_fit='banner',
        products=[
            dict(label='Booster Icons 2027', bench=''),
        ],
        source_name='Star Wars: Unlimited Officiel',
        source_url='https://starwarsunlimited.com/articles/starting-with-icons',
    ),
    dict(
        key='swu-set10-legacy-of-skywalker',
        tcg='Star Wars',
        title='Set 10 : Legacy of Skywalker',
        subtitle='Extension principale · Saga Skywalker toutes ères',
        release_date='2027-03-01',
        date_precision='month',
        presale_date='',
        date_status='annoncée',
        kind='extension',
        image_url='https://cdn.starwarsunlimited.com//GC_26_Stage_Shot2_1920x1080_8b35abe7d8.jpg',
        image_fit='banner',
        products=[
            dict(label='Display Boosters Set 10', bench=''),
            dict(label='Deck Spotlight', bench=''),
        ],
        source_name='Fantasy Flight Games · SWU',
        source_url='https://starwarsunlimited.com/articles/galactic-recap-season-one',
    ),
    # --- Altered ---
    # Aucune sortie officielle annoncée post-novembre 2026 (arrêt Equinox mars 2026).
    # --- Dragon Ball Super Card Game: Fusion World ---
    dict(
        key='dbs-fw-fb12-reach-the-god',
        tcg='Dragon Ball',
        title='Fusion World [FB12] — Reach the God',
        subtitle='Extension principale · 123 cartes + code numérique',
        release_date='2026-12-18',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='extension',
        image_url='https://www.dbs-cardgame.com/fw/bccard/en/news/2026/09/18/zKs7xaZyT9WHv4Wn/FB12_en.png',
        image_fit='pack',
        products=[
            dict(
                label='Display FB12',
                bench='',
                image_url='https://www.dbs-cardgame.com/fw/bccard/en/news/2026/09/18/zKs7xaZyT9WHv4Wn/FB12_en.png',
            ),
            dict(label='Booster unitaire', bench=''),
        ],
        source_name='Bandai Dragon Ball Super FW',
        source_url='https://www.dbs-cardgame.com/fw/en/products/',
    ),
    dict(
        key='dbs-fw-fs13-fs14-starters',
        tcg='Dragon Ball',
        title='Starter Decks FS13 & FS14 — Saiyan Raised on Earth / Prince of Saiyan',
        subtitle='Decks de démarrage officiels Goku & Vegeta',
        release_date='2027-01-22',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='deck',
        image_url='https://www.dbs-cardgame.com/fw/bccard/en/news/2026/09/18/tX93vIS6Inob8mI0/banner_FS13_en.jpg',
        image_fit='banner',
        products=[
            dict(label='Starter Deck FS13', bench=''),
            dict(label='Starter Deck FS14', bench=''),
        ],
        source_name='Bandai Dragon Ball Super FW',
        source_url='https://www.dbs-cardgame.com/fw/en/products/',
    ),
    # --- Flesh and Blood ---
    dict(
        key='fab-assassin-mortimer',
        tcg='Flesh and Blood',
        title='Mastery Pack Assassin & Armory Deck: Dr. Mortimer',
        subtitle='Pack Maîtrise Assassin & Deck préconstruit',
        release_date='2026-11-13',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='deck',
        image_url='https://cdn.fabtcg.com/uploads/2026/08/en_ad_mortimer_displaymockup-682x1024.webp',
        image_fit='pack',
        products=[
            dict(
                label='Mastery Pack Assassin',
                bench='',
                image_url='https://cdn.fabtcg.com/uploads/2026/07/EN_MPA_Display_Mockup.png',
            ),
            dict(
                label='Armory Deck Dr. Mortimer',
                bench='',
                image_url='https://cdn.fabtcg.com/uploads/2026/08/en_ad_mortimer_displaymockup-682x1024.webp',
            ),
        ],
        source_name='Legend Story Studios',
        source_url='https://fabtcg.com/products/boosters/mastery-pack-assassin/',
    ),
    dict(
        key='fab-silver-age-outbreak',
        tcg='Flesh and Blood',
        title='Silver Age: Outbreak & Armory Deck: Min',
        subtitle='Decks préconstruits de lancement FAB 3.0',
        release_date='2027-02-05',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='deck',
        image_url='https://cdn.fabtcg.com/uploads/2026/10/en_slv_display_obk-507x560.png',
        image_fit='pack',
        products=[
            dict(
                label='Silver Age: Outbreak',
                bench='',
                image_url='https://cdn.fabtcg.com/uploads/2026/10/en_slv_display_obk-507x560.png',
            ),
            dict(
                label='Armory Deck: Min',
                bench='',
                image_url='https://cdn.fabtcg.com/uploads/2026/10/en_ad_min_mockup-373x560.png',
            ),
        ],
        source_name='Legend Story Studios',
        source_url='https://fabtcg.com/products/product/silver-age-outbreak/',
    ),
    dict(
        key='fab-outbreak',
        tcg='Flesh and Blood',
        title='Outbreak — Extension Principale (FAB 3.0)',
        subtitle='Extension majeure · Avant-première mondiale Philadelphie',
        release_date='2027-02-12',
        date_precision='day',
        presale_date='2027-01-29',
        date_status='confirmée',
        kind='extension',
        image_url='https://cdn.fabtcg.com/uploads/2026/10/en_obk_display-466x560.png',
        image_fit='pack',
        products=[
            dict(
                label='Booster Display Outbreak',
                bench='',
                image_url='https://cdn.fabtcg.com/uploads/2026/10/en_obk_display-466x560.png',
            ),
        ],
        source_name='Legend Story Studios',
        source_url='https://fabtcg.com/products/booster-set/obk/',
    ),
    dict(
        key='fab-mastery-pack-brute',
        tcg='Flesh and Blood',
        title='Mastery Pack Brute',
        subtitle='Nouveau héros Brute, arme & jeton dédié',
        release_date='2027-04-02',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='special',
        image_url='https://cdn.fabtcg.com/uploads/2026/11/en_mpb_display-424x560.png',
        image_fit='pack',
        products=[
            dict(
                label='Display Mastery Pack Brute',
                bench='',
                image_url='https://cdn.fabtcg.com/uploads/2026/11/en_mpb_display-424x560.png',
            ),
        ],
        source_name='Legend Story Studios',
        source_url='https://fabtcg.com/products/product/mastery-pack-brute/',
    ),
    # --- Digimon Card Game ---
    dict(
        key='dgm-alysion-st25-st26',
        tcg='Digimon',
        title='Starter Decks ST-25 & ST-26 — Digimon Alysion',
        subtitle='ST-25 Rubeusdramon & ST-26 Yukinamon',
        release_date='2026-12-04',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='deck',
        image_url='https://world.digimoncard.com/images/products/deck/st-25/img_pkg.png',
        image_fit='pack',
        products=[
            dict(
                label='Starter Deck ST-25',
                bench='',
                image_url='https://world.digimoncard.com/images/products/deck/st-25/img_pkg.png',
            ),
            dict(
                label='Starter Deck ST-26',
                bench='',
                image_url='https://world.digimoncard.com/images/products/deck/st-26/img_pkg.png',
            ),
        ],
        source_name='Bandai Digimon Card Game',
        source_url='https://world.digimoncard.com/products/deck/st-25/',
    ),
    dict(
        key='dgm-bt27-ignition-of-x',
        tcg='Digimon',
        title='BT-27 — Booster Ignition of X',
        subtitle='Extension principale · 108 cartes X-Antibody',
        release_date='2026-12-11',
        date_precision='day',
        presale_date='2026-12-04',
        date_status='confirmée',
        kind='extension',
        image_url='https://world.digimoncard.com/images/products/pack/ver27/img_pkg.png',
        image_fit='pack',
        products=[
            dict(
                label='Display BT-27',
                bench='',
                image_url='https://world.digimoncard.com/images/products/pack/ver27/img_pkg.png',
            ),
        ],
        source_name='Bandai Digimon Card Game',
        source_url='https://world.digimoncard.com/products/pack/ver27/',
    ),
    dict(
        key='dgm-ex14-malevolent-vii',
        tcg='Digimon',
        title='EX-14 — Extra Booster Malevolent VII',
        subtitle='Extra Booster · Seven Great Demon Lords (81 cartes)',
        release_date='2027-01-22',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='special',
        image_url='https://world.digimoncard.com/images/products/pack/ex-14/img_pkg.png',
        image_fit='pack',
        products=[
            dict(
                label='Display EX-14',
                bench='',
                image_url='https://world.digimoncard.com/images/products/pack/ex-14/img_pkg.png',
            ),
        ],
        source_name='Bandai Digimon Card Game',
        source_url='https://world.digimoncard.com/products/pack/ex-14/',
    ),
    dict(
        key='dgm-bt28-abyss-of-x',
        tcg='Digimon',
        title='BT-28 — Booster Abyss of X',
        subtitle='Extension principale · Suite X-Antibody',
        release_date='2027-03-12',
        date_precision='day',
        presale_date='2027-03-05',
        date_status='annoncée',
        kind='extension',
        products=[
            dict(label='Display BT-28', bench=''),
        ],
        source_name='Bandai Digimon Card Game',
        source_url='https://world.digimoncard.com/products/',
    ),
    dict(
        key='dgm-bt29-world-explorers',
        tcg='Digimon',
        title='BT-29 — World Explorers',
        subtitle='Extension spéciale · Univers Digimon World & Next Order',
        release_date='2027-05-21',
        date_precision='day',
        presale_date='',
        date_status='annoncée',
        kind='extension',
        products=[
            dict(label='Display BT-29', bench=''),
        ],
        source_name='Bandai Digimon Card Game',
        source_url='https://world.digimoncard.com/products/',
    ),
    # --- Riftbound (League of Legends TCG) ---
    dict(
        key='rfb-gift-of-the-rift',
        tcg='Riftbound',
        title='Gift of the Rift Bundle',
        subtitle='Coffret compilation des 5 premiers sets + carte promo (EN)',
        release_date='2026-12-04',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='coffret',
        image_url='https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/c29867848499a536072d5a4cc34082b9e28dc500-2880x1620.jpg',
        image_fit='banner',
        products=[
            dict(label='Bundle Gift of the Rift', bench='other_coffret'),
        ],
        source_name='Riot Games · PlayRiftbound',
        source_url='https://playriftbound.com/en-us/news/announcements/products-and-sets-into-2027/',
    ),
    dict(
        key='rfb-set6-legacy',
        tcg='Riftbound',
        title='Set 6 : Legacy (Héritage)',
        subtitle='Extension principale FR/EN · 239 cartes & Champion Decks',
        release_date='2027-01-29',
        date_precision='day',
        presale_date='2027-01-22',
        date_status='confirmée',
        kind='extension',
        image_url='https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/3075b1c91e58ecbe6ab8feeda1e0069e7dababfa-1478x832.jpg',
        image_fit='banner',
        products=[
            dict(label='Display Legacy Set 6', bench=''),
            dict(label='Deck Champion', bench=''),
        ],
        source_name='Riot Games · PlayRiftbound',
        source_url='https://playriftbound.com/en-us/news/announcements/products-and-sets-into-2027/',
    ),
    dict(
        key='rfb-proving-grounds-2',
        tcg='Riftbound',
        title='Proving Grounds (2e Édition)',
        subtitle='Coffret d’initiation · Heimerdinger, Karma, Vladimir & Illaoi',
        release_date='2027-02-19',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='coffret',
        image_url='https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/0cefdc0cb8850d29a5e14bc6ee31a880395eeef2-3840x2160.jpg',
        image_fit='banner',
        products=[
            dict(label='Coffret Proving Grounds (2e Éd.)', bench='other_coffret'),
        ],
        source_name='Riot Games · PlayRiftbound',
        source_url='https://playriftbound.com/en-us/news/announcements/products-and-sets-into-2027/',
    ),
    dict(
        key='rfb-set7-the-reckoning',
        tcg='Riftbound',
        title='Set 7 : The Reckoning',
        subtitle='Extension principale de printemps · League of Legends TCG',
        release_date='2027-04-30',
        date_precision='day',
        presale_date='',
        date_status='confirmée',
        kind='extension',
        image_url='https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/014147566751abcc4bb07de4929b650f1cf292e4-1478x832.jpg',
        image_fit='banner',
        products=[
            dict(label='Display Set 7', bench=''),
        ],
        source_name='Riot Games · PlayRiftbound',
        source_url='https://playriftbound.com/en-us/news/announcements/products-and-sets-into-2027/',
    ),
]


def _check_https_url(val, label, key, idx, issues):
    url = str(val or '')
    if url and (not url.startswith('https://') or 'vertexaisearch' in url.lower()):
        issues.append(f'{key or idx}: {label} invalide ({url!r}).')


def release_radar_issues(entries=None, bench_ids=None):
    """Retourne la liste des anomalies détectées dans les fiches du Radar des sorties."""
    rows = RELEASE_RADAR if entries is None else entries
    if bench_ids is None:
        from tcg_watch import MSRP_BENCHMARKS
        valid_benches = {b['id'] for b in MSRP_BENCHMARKS}
    else:
        valid_benches = set(bench_ids)

    issues = []
    seen_keys = set()
    for idx, entry in enumerate(rows):
        if not isinstance(entry, dict):
            issues.append(f'Entrée #{idx}: dictionnaire attendu.')
            continue
        key = str(entry.get('key') or '')
        if not _KEY_RE.match(key):
            issues.append(f'Entrée #{idx}: clé invalide ({key!r}).')
        elif key in seen_keys:
            issues.append(f'Entrée {key}: clé dupliquée.')
        seen_keys.add(key)

        tcg = entry.get('tcg')
        if tcg not in RADAR_UNIVERSES:
            issues.append(f'{key or idx}: univers inconnu ({tcg!r}).')

        if not str(entry.get('title') or '').strip():
            issues.append(f'{key or idx}: titre manquant.')

        r_date = str(entry.get('release_date') or '')
        try:
            date.fromisoformat(r_date)
        except ValueError:
            issues.append(f'{key or idx}: release_date ISO invalide ({r_date!r}).')

        p_date = str(entry.get('presale_date') or '')
        if p_date:
            try:
                date.fromisoformat(p_date)
            except ValueError:
                issues.append(f'{key or idx}: presale_date ISO invalide ({p_date!r}).')

        if entry.get('date_status') not in VALID_DATE_STATUS:
            issues.append(f'{key or idx}: date_status invalide ({entry.get("date_status")!r}).')
        if entry.get('date_precision') not in VALID_DATE_PRECISION:
            issues.append(f'{key or idx}: date_precision invalide ({entry.get("date_precision")!r}).')
        if entry.get('kind') not in VALID_KINDS:
            issues.append(f'{key or idx}: kind invalide ({entry.get("kind")!r}).')

        src_url = str(entry.get('source_url') or '')
        if not src_url.startswith('https://') or 'vertexaisearch' in src_url.lower():
            issues.append(f'{key or idx}: source_url invalide ({src_url!r}).')

        img_fit = str(entry.get('image_fit') or '')
        if img_fit not in VALID_IMAGE_FITS:
            issues.append(f'{key or idx}: image_fit invalide ({img_fit!r}).')
        _check_https_url(entry.get('image_url'), 'image_url', key, idx, issues)

        for p_idx, prod in enumerate(entry.get('products') or ()):
            if not isinstance(prod, dict):
                issues.append(f'{key or idx}: produit #{p_idx} invalide.')
                continue
            b_id = str(prod.get('bench') or '')
            if b_id and b_id not in valid_benches:
                issues.append(f'{key or idx}: bench inconnu ({b_id!r}).')
            _check_https_url(prod.get('image_url'), f'products[{p_idx}].image_url', key, idx, issues)

    return issues
