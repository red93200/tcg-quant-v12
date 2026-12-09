"""TCG Collection V11 — Module tcg_store.py
Contient :
- Les fonctions utilitaires (now, norm, money, age_days) et le filtre lexical strict (has_term, SEALED_TERMS)
- Le cache mémoire borné thread-safe (LRUCache)
- Le catalogue de référence UNIVERSE_CATALOG (zéro prix fictif : price=None)
- La classe Store V11 (SQLite relationnel indexé, Multi-Profils, Code PIN SHA-256, transfert de carte, patch_market et _record_price)
"""
import hashlib
import hmac
import json
import math
import os
import re
import sqlite3
import threading
import time
import unicodedata
import uuid
from collections import OrderedDict
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from statistics import median

IS_ANDROID = 'ANDROID_ARGUMENT' in os.environ or 'ANDROID_PRIVATE' in os.environ
MODEL_VERSION = 'quant-v114-stat'
SUPPORTED_CURRENCIES = ('EUR', 'USD', 'GBP', 'CHF')
PROFILE_KINDS = ('personal', 'investment')


def normalize_binder_tag(val, default='Principal'):
    clean = re.sub(r'\s+', ' ', str(val or '')).strip()[:72]
    return clean or default

# Termes recherchés en mots entiers uniquement (« ex » != « Index », « ace » != « Surface »)
SEALED_TERMS = (
    'display', 'booster box', 'scelle', 'coffret', 'etb', 'elite trainer',
    'bundle', 'case', 'tin', 'deck', 'trove', 'pack', 'starter deck',
    'structure deck', 'mega-tin', 'gift set', 'collection box'
)
_TERM_PATTERNS = {}


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def norm(v):
    s = str(v or '').casefold().replace('œ', 'oe').replace('æ', 'ae')
    return ''.join(
        c for c in unicodedata.normalize('NFKD', s)
        if not unicodedata.combining(c)
    ).strip()


_SEARCH_SYNONYMS = (
    ('dracaufeu', 'charizard'),
    ('noctali', 'umbreon'),
    ('amphinobi', 'greninja'),
    ('evoli', 'eevee'),
    ('tortank', 'blastoise'),
    ('florizarre', 'venusaur'),
    ('ectoplasma', 'gengar'),
    ('mentali', 'espeon'),
    ('nymphali', 'sylveon'),
    ('pyroli', 'flareon'),
    ('voltali', 'jolteon'),
    ('aquali', 'vaporeon'),
    ('dracolosse', 'dragonite'),
    ('leviator', 'gyarados'),
    ('mewtwo', 'mew two'),
    ('raiponce', 'rapunzel'),
    ('cendrillon', 'cinderella'),
    ('malefique', 'maleficent'),
    ('anneau unique', 'one ring'),
    ('yeux bleus', 'blue eyes'),
    ('magicien sombre', 'dark magician'),
    ('one piece', 'op'),
    ('star wars', 'swu'),
    ('dragon ball', 'dbs'),
    ('flesh and blood', 'fab'),
    ('my little pony', 'mlp'),
)


def _strip_zero_code(s):
    """Normalise OP05-119 / op 05 119 / 018/204 -> op5119 / 18204 pour tolérer les zéros et tirets."""
    compact = re.sub(r'[^a-z0-9]+', '', s)
    return re.sub(r'(?<=[a-z])0+(?=\d)|^0+(?=\d)', '', compact)


def _edit_dist_le1(a, b):
    """Retourne True si la distance de Damerau-Levenshtein entre a et b est <= 1."""
    la, lb = len(a), len(b)
    if abs(la - lb) > 1:
        return False
    if a == b:
        return True
    i = 0
    limit = min(la, lb)
    while i < limit and a[i] == b[i]:
        i += 1
    if la == lb:
        if i + 1 < la and a[i] == b[i + 1] and a[i + 1] == b[i]:
            return a[i + 2:] == b[i + 2:]
        return a[i + 1:] == b[i + 1:]
    if la > lb:
        return a[i + 1:] == b[i:]
    return a[i:] == b[i + 1:]


def smart_match(haystack, query):
    """Score > 0 si query correspond à haystack sans sensibilité à la casse, aux accents, aux tirets ni à 1 faute."""
    q_raw = norm(query)
    if not q_raw:
        return 1
    h_raw = norm(haystack)
    if not h_raw:
        return 0
    for fr_term, en_term in _SEARCH_SYNONYMS:
        if fr_term in h_raw and en_term not in h_raw:
            h_raw += ' ' + en_term
        elif en_term in h_raw and fr_term not in h_raw:
            h_raw += ' ' + fr_term

    h_clean = re.sub(r'[^a-z0-9]+', ' ', h_raw).strip()
    q_clean = re.sub(r'[^a-z0-9]+', ' ', q_raw).strip()
    if not q_clean:
        return 1
    if q_clean in h_clean:
        return 120 if h_clean.startswith(q_clean) else 100

    h_compact = _strip_zero_code(h_raw)
    q_compact = _strip_zero_code(q_raw)
    if len(q_compact) >= 2 and q_compact in h_compact:
        return 95

    h_words = [w for w in h_clean.split() if w]
    h_words_nz = [_strip_zero_code(w) for w in h_words]
    q_tokens = [t for t in q_clean.split() if t]
    total = 0
    for tok in q_tokens:
        tok_nz = _strip_zero_code(tok)
        if tok in h_clean or (len(tok_nz) >= 2 and tok_nz in h_compact):
            total += 30
            continue
        matched_tok = False
        for hw, hw_nz in zip(h_words, h_words_nz):
            if hw.startswith(tok) or (len(tok_nz) >= 2 and hw_nz == tok_nz):
                total += 24
                matched_tok = True
                break
            if len(tok) >= 4 and len(hw) >= 3 and (_edit_dist_le1(tok, hw) or (len(hw) > len(tok) and _edit_dist_le1(tok, hw[:len(tok)]))):
                total += 14
                matched_tok = True
                break
        if not matched_tok:
            return 0
    return max(10, total)


def money(v):
    if v is None or v == '':
        return None
    n = float(str(v).replace(',', '.'))
    if not math.isfinite(n) or not 0 <= n <= 100000000:
        raise ValueError('Montant invalide.')
    return round(n, 2)


def age_days(value):
    try:
        dt = datetime.fromisoformat(str(value).replace('Z', '+00:00')).replace(tzinfo=timezone.utc)
        return max(0.0, (datetime.now(timezone.utc) - dt).total_seconds() / 86400.0)
    except Exception:
        return None


def has_term(text, terms):
    key = tuple(terms)
    pattern = _TERM_PATTERNS.get(key)
    if pattern is None:
        alternatives = '|'.join(re.escape(t) for t in sorted(key, key=len, reverse=True))
        pattern = _TERM_PATTERNS[key] = re.compile(r'(?<![a-z0-9])(?:' + alternatives + r')(?![a-z0-9])')
    return pattern.search(text) is not None


def _hash_pin(pin):
    """Hash scrypt salé, compatible avec les anciens profils SHA-256."""
    clean = str(pin or '').strip()
    if not clean: return ''
    salt = os.urandom(16)
    digest = hashlib.scrypt(clean.encode(), salt=salt, n=16384, r=8, p=1, dklen=32)
    return 'scrypt$' + salt.hex() + '$' + digest.hex()


def _check_pin(pin, stored):
    import hmac
    if not stored: return True
    if stored.startswith('scrypt$'):
        try:
            _, salt_hex, digest_hex = stored.split('$')
            computed = hashlib.scrypt(str(pin or '').strip().encode(),salt=bytes.fromhex(salt_hex),n=16384,r=8,p=1,dklen=32)
            return hmac.compare_digest(computed, bytes.fromhex(digest_hex))
        except (ValueError, TypeError):
            return False
    # Migration transparente à la prochaine validation de l'ancien code PIN.
    legacy=hashlib.sha256(('tcg_pin_salt_v11:'+str(pin or '').strip()).encode()).hexdigest()
    return hmac.compare_digest(legacy,stored)


PIN_MIN_LENGTH = 4
PIN_MAX_LENGTH = 64
PIN_MAX_FAILURES = 5          # échecs consécutifs tolérés avant verrouillage temporaire
PIN_BACKOFF_BASE_SECONDS = 30  # durée du 1er verrouillage, doublée à chaque échec supplémentaire
PIN_BACKOFF_MAX_SECONDS = 3600
ANALYSIS_CACHE_TTL_DAYS = 90   # purge des analyses non rafraîchies depuis plus de 90 jours


def _validate_new_pin(pin):
    """Valide un NOUVEAU code PIN (vide = pas de PIN). Retourne le PIN nettoyé."""
    clean = str(pin or '').strip()
    if clean and not PIN_MIN_LENGTH <= len(clean) <= PIN_MAX_LENGTH:
        raise ValueError(f'Le code PIN doit contenir au moins {PIN_MIN_LENGTH} caractères (chiffres de préférence).')
    return clean


def _mask_identifier(raw):
    """Masque irréversiblement un e-mail ou identifiant pour affichage minimaliste RGPD."""
    s = str(raw or '').strip()
    if not s:
        return ''
    if '@' in s:
        local, dom = s.split('@', 1)
        loc_mask = (local[:1] + '***' + local[-1:]) if len(local) > 2 else (local[:1] + '***')
        return f'{loc_mask}@{dom.lower()}'
    return (s[:1] + '***' + s[-1:]) if len(s) > 2 else (s[:1] + '***')


class LRUCache:
    """Cache mémoire thread-safe à taille bornée pour éviter toute fuite RAM."""
    def __init__(self, max_size=300):
        self.max_size = max(16, int(max_size))
        self._data = OrderedDict()
        self._lock = threading.RLock()

    def get(self, key, default=None):
        with self._lock:
            if key not in self._data:
                return default
            self._data.move_to_end(key)
            return self._data[key]

    def __contains__(self, key):
        with self._lock:
            return key in self._data

    def __getitem__(self, key):
        with self._lock:
            val = self._data[key]
            self._data.move_to_end(key)
            return val

    def __setitem__(self, key, value):
        with self._lock:
            if key in self._data:
                self._data.move_to_end(key)
            self._data[key] = value
            while len(self._data) > self.max_size:
                self._data.popitem(last=False)

    def clear(self):
        with self._lock:
            self._data.clear()


# Références de démonstration : noms, éditions et numéros seulement. Aucune cote figée (zéro prix fictif).
UNIVERSE_CATALOG = {
    'Pokemon': [
        {'full_name': 'Dracaufeu ex (Charizard ex)', 'set_name': 'Écarlate et Violet - 151', 'card_num': '199/165', 'rarity': 'SIR', 'language': 'fr', 'finish': 'holo', 'price': None, 'img': 'https://images.pokemontcg.io/sv3pt5/199_hires.png', 'provider': 'tcgdex', 'remote_id': 'sv03.5-199', 'product_kind': 'card'},
        {'full_name': 'Pikachu', 'set_name': 'Écarlate et Violet - 151', 'card_num': '173/165', 'rarity': 'AR', 'language': 'fr', 'finish': 'holo', 'price': None, 'img': 'https://images.pokemontcg.io/sv3pt5/173_hires.png', 'provider': 'tcgdex', 'remote_id': 'sv03.5-173', 'product_kind': 'card'},
        {'full_name': 'Amphinobi ex (Greninja ex)', 'set_name': 'Mascarade Crépusculaire', 'card_num': '214/167', 'rarity': 'SIR', 'language': 'fr', 'finish': 'holo', 'price': None, 'img': 'https://images.pokemontcg.io/sv6/214_hires.png', 'provider': 'tcgdex', 'remote_id': 'sv06-214', 'product_kind': 'card'},
        {'full_name': 'Noctali VMAX (Umbreon VMAX)', 'set_name': 'Évolution Céleste', 'card_num': '215/203', 'rarity': 'Alt Art', 'language': 'fr', 'finish': 'holo', 'price': None, 'img': 'https://images.pokemontcg.io/swsh7/215_hires.png', 'provider': 'tcgdex', 'remote_id': 'swsh7-215', 'product_kind': 'card'},
        {'full_name': 'Coffret Dresseur d’Élite (ETB) Pokémon 151', 'set_name': 'Écarlate et Violet - 151', 'card_num': 'Scellé MEW-ETB', 'rarity': 'Produit Scellé', 'language': 'fr', 'finish': 'standard', 'price': None, 'img': 'https://images.pokemontcg.io/sv3pt5/logo.png', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2023-09-22'},
        {'full_name': 'Display 36 Boosters Évolution Céleste (Evolving Skies)', 'set_name': 'Épée et Bouclier - Évolution Céleste', 'card_num': 'Scellé EVS-BOX', 'rarity': 'Produit Scellé', 'language': 'fr', 'finish': 'standard', 'price': None, 'img': 'https://images.pokemontcg.io/swsh7/215_hires.png', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2021-08-27'},
        {'full_name': 'Bundle 6 Boosters Écarlate et Violet - 151', 'set_name': 'Écarlate et Violet - 151', 'card_num': 'Scellé MEW-BUNDLE', 'rarity': 'Produit Scellé', 'language': 'fr', 'finish': 'standard', 'price': None, 'img': 'https://images.pokemontcg.io/sv3pt5/logo.png', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2023-09-22'}
    ],
    'Yu-Gi-Oh!': [
        {'full_name': 'Dragon Blanc aux Yeux Bleus (Blue-Eyes White Dragon)', 'set_name': 'La Légende du Dragon Blanc aux Yeux Bleus', 'card_num': 'LOB-FR001', 'rarity': 'Ultra Rare / QCR', 'language': 'fr', 'finish': 'foil', 'price': None, 'img': 'https://images.ygoprodeck.com/images/cards/89631139.jpg', 'provider': 'ygoprodeck', 'remote_id': '89631139', 'product_kind': 'card'},
        {'full_name': 'Magicien Sombre (Dark Magician)', 'set_name': '25th Anniversary Rarity Collection', 'card_num': 'RA01-FR001', 'rarity': 'Quarter Century Secret Rare', 'language': 'fr', 'finish': 'foil', 'price': None, 'img': 'https://images.ygoprodeck.com/images/cards/46986414.jpg', 'provider': 'ygoprodeck', 'remote_id': '46986414', 'product_kind': 'card'},
        {'full_name': 'S:P Petite Chevalière (S:P Little Knight)', 'set_name': 'Âge du Seigneur Suprême (AGOV)', 'card_num': 'AGOV-FR046', 'rarity': 'Secret Rare', 'language': 'fr', 'finish': 'foil', 'price': None, 'img': 'https://images.ygoprodeck.com/images/cards/29301450.jpg', 'provider': 'ygoprodeck', 'remote_id': '29301450', 'product_kind': 'card'},
        {'full_name': 'Display 24 Boosters Quarter Century Bonanza', 'set_name': 'Quarter Century Bonanza (RA03)', 'card_num': 'Scellé RA03-BOX', 'rarity': 'Produit Scellé', 'language': 'fr', 'finish': 'standard', 'price': None, 'img': 'https://images.ygoprodeck.com/images/cards/89631139.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2024-11-07'}
    ],
    'One Piece': [
        {'full_name': 'Monkey D. Luffy (Gear 5)', 'set_name': 'Awakening of the New Era (OP-05)', 'card_num': 'OP05-119', 'rarity': 'SEC Parallel / Manga', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/527026_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2023-12-08'},
        {'full_name': 'Nami (Parallel Art)', 'set_name': 'Romance Dawn (OP-01)', 'card_num': 'OP01-016', 'rarity': 'R Parallel', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/454666_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2022-12-02'},
        {'full_name': 'Display Booster Box OP-05 Awakening of the New Era', 'set_name': 'Awakening of the New Era (OP-05)', 'card_num': 'Scellé OP05-BOX', 'rarity': 'Produit Scellé', 'language': 'en', 'finish': 'standard', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/498734_in_400x400.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2023-12-08'}
    ],
    'Lorcana': [
        {'full_name': "Elsa - Esprit de l'Hiver", 'set_name': 'Premier Chapitre', 'card_num': '207/204', 'rarity': 'Enchantée', 'language': 'fr', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/510153_in_400x400.jpg', 'provider': 'lorcast', 'product_kind': 'card', 'published_on': '2023-08-18'},
        {'full_name': 'Display 24 Boosters Lorcana Premier Chapitre', 'set_name': 'Premier Chapitre', 'card_num': 'Scellé LOR-CH1', 'rarity': 'Produit Scellé', 'language': 'fr', 'finish': 'standard', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/485256_in_400x400.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2023-08-18'}
    ],
    'MTG': [
        {'full_name': "L'Anneau Unique (The One Ring)", 'set_name': 'Le Seigneur des Anneaux (LTR)', 'card_num': 'LTR #246', 'rarity': 'Mythic Rare', 'language': 'fr', 'finish': 'foil', 'price': None, 'img': 'https://cards.scryfall.io/normal/front/d/5/d5806e68-1054-458e-866d-1f2470f682b2.jpg?1790212038', 'provider': 'scryfall', 'product_kind': 'card', 'published_on': '2023-06-23'},
        {'full_name': 'Lotho, Shirriff Corrompu', 'set_name': 'Le Seigneur des Anneaux (LTR)', 'card_num': 'LTR #213', 'rarity': 'Rare', 'language': 'fr', 'finish': 'nonfoil', 'price': None, 'img': 'https://cards.scryfall.io/normal/front/d/b/db99c8c5-749c-4068-b032-7c9c291f885b.jpg', 'provider': 'scryfall', 'remote_id': 'db99c8c5-749c-4068-b032-7c9c291f885b', 'product_kind': 'card', 'published_on': '2023-06-23'},
        {'full_name': 'Display Collector Boosters Le Seigneur des Anneaux (LTR)', 'set_name': 'Le Seigneur des Anneaux (LTR)', 'card_num': 'Scellé LTR-CBOX', 'rarity': 'Produit Scellé', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/541179_in_400x400.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2023-06-23'}
    ],
    'MLP': [
        {'full_name': "Twilight Sparkle — Princesse de l'Amitié (Prisme Cristal SSR)", 'set_name': 'Kayou Friendship Eternal - Boîte Prisme', 'card_num': 'MLP-SSR-001', 'rarity': 'SSR Prisme', 'language': 'en', 'finish': 'holo', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/139112_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-06-15'},
        {'full_name': 'Rainbow Dash — Sonic Rainboom (Arc-en-Ciel Céleste UR)', 'set_name': 'Kayou Miracle Magique', 'card_num': 'MLP-UR-007', 'rarity': 'UR Cristal', 'language': 'en', 'finish': 'full_art', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/139111_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-09-10'},
        {'full_name': "Pinkie Pie & Fluttershy — Harmonie d'Equestria", 'set_name': 'Kayou Friendship Eternal - Boîte Prisme', 'card_num': 'MLP-SR-014', 'rarity': 'SR Holo', 'language': 'en', 'finish': 'holo', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/139135_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-06-15'},
        {'full_name': 'Princess Celestia & Luna — Éclipse Royale (SP)', 'set_name': 'Kayou Miracle Magique', 'card_num': 'MLP-SP-003', 'rarity': 'SP Vitrail', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/139113_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-09-10'},
        {'full_name': 'Display 20 Boosters My Little Pony Kayou Prisme Céleste', 'set_name': 'Kayou Friendship Eternal - Boîte Prisme', 'card_num': 'Scellé MLP-BOX01', 'rarity': 'Produit Scellé', 'language': 'en', 'finish': 'standard', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/139134_in_400x400.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2024-06-15'}
    ],
    'Star Wars': [
        {'full_name': 'Darth Vader — Dark Lord of the Sith (Showcase)', 'set_name': 'Spark of Rebellion (SOR)', 'card_num': 'SOR-010', 'rarity': 'Showcase Foil', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://cdn.swu-db.com/images/cards/SOR/010.png', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-03-08'},
        {'full_name': 'Luke Skywalker — Jedi Knight (Hyperspace)', 'set_name': 'Spark of Rebellion (SOR)', 'card_num': 'SOR-005', 'rarity': 'Legendary', 'language': 'en', 'finish': 'holo', 'price': None, 'img': 'https://cdn.swu-db.com/images/cards/SOR/051.png', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-03-08'},
        {'full_name': 'Display 24 Boosters Star Wars: Unlimited — Spark of Rebellion', 'set_name': 'Spark of Rebellion (SOR)', 'card_num': 'Scellé SWU-SOR-BOX', 'rarity': 'Produit Scellé', 'language': 'en', 'finish': 'standard', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/533897_in_400x400.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2024-03-08'}
    ],
    'Altered': [
        {'full_name': 'Sierra & Oddball — Confluences (Unique)', 'set_name': 'Au-delà des Portes (BTG)', 'card_num': 'BTG-001-U', 'rarity': 'Unique', 'language': 'fr', 'finish': 'foil', 'price': None, 'img': 'https://www.altered.gg/cards/CORE/fr-fr/ALT_CORE_B_AX_01_C.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-09-13'},
        {'full_name': 'Akesha & Taru — Murmures', 'set_name': 'Au-delà des Portes (BTG)', 'card_num': 'BTG-064-R', 'rarity': 'Rare', 'language': 'fr', 'finish': 'standard', 'price': None, 'img': 'https://www.altered.gg/cards/CORE/fr-fr/ALT_CORE_B_YZ_01_C.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-09-13'},
        {'full_name': 'Display 36 Boosters Altered — Au-delà des Portes', 'set_name': 'Au-delà des Portes (BTG)', 'card_num': 'Scellé ALT-BTG-BOX', 'rarity': 'Produit Scellé', 'language': 'fr', 'finish': 'standard', 'price': None, 'img': 'https://www.altered.gg/cards/CORE/fr-fr/ALT_CORE_B_MU_22_R1.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2024-09-13'}
    ],
    'Dragon Ball': [
        {'full_name': 'Son Goku — Ultra Instinct (Secret Alt-Art)', 'set_name': 'Awakened Pulse (FB01)', 'card_num': 'FB01-139', 'rarity': 'SCR★★', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/536965_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-02-16'},
        {'full_name': 'Son Gohan : Childhood — Awakened Power', 'set_name': 'Awakened Pulse (FB01)', 'card_num': 'FB01-140', 'rarity': 'SCR★', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/536966_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-02-16'},
        {'full_name': 'Display 24 Boosters Dragon Ball Super Fusion World FB01', 'set_name': 'Awakened Pulse (FB01)', 'card_num': 'Scellé DBS-FB01-BOX', 'rarity': 'Produit Scellé', 'language': 'en', 'finish': 'standard', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/535546_in_400x400.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2024-02-16'}
    ],
    'Flesh and Blood': [
        {'full_name': "Fyendal's Spring Tunic (Cold Foil)", 'set_name': 'Welcome to Rathe (WTR)', 'card_num': 'WTR150', 'rarity': 'Legendary', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/225211_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2019-10-11'},
        {'full_name': 'Nuu, Alluring Desire (Marvel)', 'set_name': 'Part the Mistveil (MST)', 'card_num': 'MST001', 'rarity': 'Marvel', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/225899_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-05-31'},
        {'full_name': 'Display 24 Boosters Flesh and Blood — Part the Mistveil', 'set_name': 'Part the Mistveil (MST)', 'card_num': 'Scellé FAB-MST-BOX', 'rarity': 'Produit Scellé', 'language': 'en', 'finish': 'standard', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/528086_in_400x400.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2024-05-31'}
    ],
    'Digimon': [
        {'full_name': 'Omnimon (Ghost Rare Alternate Art)', 'set_name': 'New Evolution (BT-01)', 'card_num': 'BT1-084', 'rarity': 'SEC Ghost', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://world.digimoncard.com/images/cardlist/card/BT1-084.png', 'provider': 'local', 'product_kind': 'card', 'published_on': '2021-01-29'},
        {'full_name': 'Beelzemon (Blast Mode Alt-Art)', 'set_name': 'Infernal Ascension (EX-06)', 'card_num': 'EX6-056', 'rarity': 'SEC★', 'language': 'en', 'finish': 'holo', 'price': None, 'img': 'https://world.digimoncard.com/images/cardlist/card/BT16-102.png', 'provider': 'local', 'product_kind': 'card', 'published_on': '2024-06-28'},
        {'full_name': 'Display 24 Boosters Digimon Card Game — Infernal Ascension', 'set_name': 'Infernal Ascension (EX-06)', 'card_num': 'Scellé DGM-EX06-BOX', 'rarity': 'Produit Scellé', 'language': 'en', 'finish': 'standard', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/496021_in_400x400.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2024-06-28'}
    ],
    'Riftbound': [
        {'full_name': 'Jinx — Loose Cannon (Hextech Overnumbered)', 'set_name': 'Riftbound Set 1 — Origins', 'card_num': 'RFT-001', 'rarity': 'Overnumbered Foil', 'language': 'en', 'finish': 'foil', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/653097_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2025-10-31'},
        {'full_name': 'Ahri — Nine-Tailed Fox (Arcane Crest)', 'set_name': 'Riftbound Set 1 — Origins', 'card_num': 'RFT-009', 'rarity': 'Secret Rare', 'language': 'en', 'finish': 'holo', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/653101_in_400x400.jpg', 'provider': 'local', 'product_kind': 'card', 'published_on': '2025-10-31'},
        {'full_name': 'Display 24 Boosters Riftbound Origins (League of Legends TCG)', 'set_name': 'Riftbound Set 1 — Origins', 'card_num': 'Scellé RFT-BOX01', 'rarity': 'Produit Scellé', 'language': 'en', 'finish': 'standard', 'price': None, 'img': 'https://tcgplayer-cdn.tcgplayer.com/product/635368_in_400x400.jpg', 'provider': 'local', 'product_kind': 'sealed', 'published_on': '2025-10-31'}
    ]
}


class Store:
    """Gestionnaire SQLite V11 : colonnes relationnelles indexées, Multi-Profils (PIN, édition, transfert) et patch_market."""

    MARKET_FIELDS = (
        'provider', 'remote_id', 'cardmarket_id', 'img', 'price', 'checked_at',
        'source', 'source_date', 'quote_status', 'market_usd', 'market_date'
    )
    IDENTITY_FIELDS = ('finishes', 'source_url', 'history_product_id')
    PATCHABLE = MARKET_FIELDS + IDENTITY_FIELDS

    INDEXED_COLUMNS = (
        ('profile_id', "TEXT NOT NULL DEFAULT 'default'"),
        ('tcg', "TEXT NOT NULL DEFAULT 'Pokemon'"),
        ('provider', "TEXT NOT NULL DEFAULT ''"),
        ('remote_id', "TEXT NOT NULL DEFAULT ''"),
        ('full_name', "TEXT NOT NULL DEFAULT ''"),
        ('set_name', "TEXT NOT NULL DEFAULT ''"),
        ('card_num', "TEXT NOT NULL DEFAULT ''"),
        ('language', "TEXT NOT NULL DEFAULT 'fr'"),
        ('finish', "TEXT NOT NULL DEFAULT 'standard'"),
        ('condition', "TEXT NOT NULL DEFAULT 'Near Mint'"),
        ('product_kind', "TEXT NOT NULL DEFAULT 'card'"),
        ('record_kind', "TEXT NOT NULL DEFAULT 'collection'"),
        ('binder_tag', "TEXT NOT NULL DEFAULT 'Principal'"),
        ('quantity', "INTEGER NOT NULL DEFAULT 1"),
        ('price', "REAL"),
        ('manual_price', "REAL"),
        ('unit_cost', "REAL"),
        ('grade_score', "REAL"),
        ('checked_at', "TEXT"),
        ('source_date', "TEXT"),
        ('updated_at', "TEXT"),
    )

    def __init__(self, path=None):
        base_dir = Path(os.environ.get('ANDROID_PRIVATE') or os.environ.get('APPDATA') or Path.home()) / 'TCGQuantOS'
        self.path = Path(path) if path else base_dir / 'collection.sqlite3'
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self._version = 1
        self.active_profile_id = 'default'
        self._unlocked_profiles = set()  # On ne déverrouille pas un profil PIN au redémarrage
        self._pin_failures = {}  # profile_id -> (échecs consécutifs, instant de fin de verrouillage), en mémoire seulement
        self._pin_clock = time.monotonic
        self._init_and_migrate()

    @property
    def state_version(self):
        with self.lock:
            return self._version

    def _bump_version(self):
        with self.lock:
            self._version += 1
            return self._version

    @contextmanager
    def db(self):
        """Connexion SQLite : commit si succès, rollback si exception, et TOUJOURS fermée à la sortie."""
        conn = sqlite3.connect(str(self.path), timeout=25)
        conn.row_factory = sqlite3.Row
        conn.execute('PRAGMA synchronous=NORMAL')
        try:
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _verify_pin(self, db, pid, pin, stored):
        """Vérifie `pin` contre `stored` pour le profil `pid`.
        - PIN vide : False sans compter d'échec (l'interface doit d'abord le demander).
        - Backoff exponentiel après PIN_MAX_FAILURES échecs (ValueError explicite, jamais de crash).
        - Un ancien hash SHA-256 validé est réécrit en scrypt dans `profiles.pin_hash`."""
        if not stored:
            return True
        clean = str(pin or '').strip()
        if not clean:
            return False
        with self.lock:
            failures, locked_until = self._pin_failures.get(pid, (0, 0.0))
            remaining = locked_until - self._pin_clock()
            if remaining > 0:
                raise ValueError(f'Trop de codes PIN incorrects : réessayez dans {int(remaining) + 1} s.')
            if _check_pin(clean, stored):
                self._pin_failures.pop(pid, None)
                if not stored.startswith('scrypt$'):
                    db.execute('UPDATE profiles SET pin_hash=? WHERE profile_id=?', (_hash_pin(clean), pid))
                return True
            failures += 1
            locked_until = 0.0
            if failures >= PIN_MAX_FAILURES:
                delay = min(PIN_BACKOFF_MAX_SECONDS, PIN_BACKOFF_BASE_SECONDS * 2 ** (failures - PIN_MAX_FAILURES))
                locked_until = self._pin_clock() + delay
            self._pin_failures[pid] = (failures, locked_until)
            return False

    def assert_entry_accessible(self, entry_id):
        """Garde d'accès à une carte : lève ValueError si elle n'existe pas ou si l'identifiant est invalide,
        PermissionError si elle appartient à un profil protégé par PIN non déverrouillé dans cette session.
        Règle volontairement alignée sur snapshot() : un profil déverrouillé reste lisible (get_item après
        un transfert de carte), un profil verrouillé ne l'est jamais. Retourne le profile_id propriétaire."""
        try:
            eid = int(entry_id)
        except (TypeError, ValueError):
            raise ValueError('Identifiant de carte invalide.')
        with self.lock, self.db() as db:
            r = db.execute(
                'SELECT c.profile_id AS pid, p.kind AS kind, p.pin_hash AS pin_hash FROM collection c '
                'LEFT JOIN profiles p ON p.profile_id = c.profile_id WHERE c.id=?', (eid,)
            ).fetchone()
        if not r:
            raise ValueError('Carte introuvable.')
        pid = r['pid'] or 'default'
        if r['pin_hash'] and pid not in self._unlocked_profiles:
            raise PermissionError('PIN_REQUIRED : le profil de cette carte est protégé par un code PIN non déverrouillé.')
        return pid

    def is_kid_mode(self, profile_id=None):
        """Retiré : retourne systématiquement False."""
        return False

    def get_setting(self, key, default=None):
        """Lit une préférence persistée dans `app_settings`."""
        with self.lock, self.db() as db:
            row = db.execute('SELECT value FROM app_settings WHERE key=?', (str(key),)).fetchone()
        return row['value'] if row is not None else default

    def set_setting(self, key, val):
        """Persiste une préférence dans `app_settings`."""
        val_s = str(val)
        with self.lock, self.db() as db:
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES(?,?)', (str(key), val_s))
        self._bump_version()
        return val_s

    def display_currency(self, currency=None):
        """Lit ou persiste la devise d'affichage parmi ('EUR', 'USD', 'GBP', 'CHF')."""
        if currency is None or str(currency).strip() == '':
            cur = str(self.get_setting('display_currency', 'EUR') or 'EUR').strip().upper()
            return cur if cur in SUPPORTED_CURRENCIES else 'EUR'
        cur = str(currency).strip().upper()
        if cur not in SUPPORTED_CURRENCIES:
            raise ValueError(f'Devise non supportée : {currency} (attendu : EUR, USD, GBP, CHF).')
        self.set_setting('display_currency', cur)
        return cur

    def _init_and_migrate(self):
        with self.lock, self.db() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('PRAGMA synchronous=NORMAL')
            db.execute('CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)')
            db.execute(
                'CREATE TABLE IF NOT EXISTS profiles('
                'profile_id TEXT PRIMARY KEY, name TEXT NOT NULL, '
                'avatar TEXT NOT NULL DEFAULT "🃏", kind TEXT NOT NULL DEFAULT "personal", '
                'pin_hash TEXT NOT NULL DEFAULT "", target_goal_eur REAL, '
                'created_at TEXT NOT NULL)'
            )
            db.execute('CREATE TABLE IF NOT EXISTS entry_analysis(entry_id INTEGER PRIMARY KEY,variant TEXT,token TEXT,data TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS quick_actions(token TEXT PRIMARY KEY,entry_id INTEGER NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS analysis_cache(identity TEXT PRIMARY KEY,data TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS collection(id INTEGER PRIMARY KEY,data TEXT NOT NULL)')
            db.execute("CREATE TABLE IF NOT EXISTS price_history(id INTEGER PRIMARY KEY,entry_id INTEGER,at TEXT,price REAL,source TEXT,variant TEXT NOT NULL DEFAULT '')")
            ph_cols = {r['name'] for r in db.execute('PRAGMA table_info(price_history)').fetchall()}
            if 'variant' not in ph_cols:
                db.execute("ALTER TABLE price_history ADD COLUMN variant TEXT NOT NULL DEFAULT ''")
            fj_cols = {r['name'] for r in db.execute('PRAGMA table_info(forecast_journal)').fetchall()}
            if fj_cols and ('id' not in fj_cols or 'issued_at' not in fj_cols):
                legacy_fj = 'forecast_journal_legacy'
                if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (legacy_fj,)).fetchone():
                    legacy_fj = f'forecast_journal_legacy_{int(time.time())}'
                db.execute(f'ALTER TABLE forecast_journal RENAME TO {legacy_fj}')
            db.execute(
                'CREATE TABLE IF NOT EXISTS forecast_journal('
                'id INTEGER PRIMARY KEY, identity TEXT, tcg TEXT, issued_at TEXT, '
                'horizon TEXT, tier TEXT, base_price REAL, target_price REAL, '
                'potential REAL, model TEXT)'
            )
            db.execute('CREATE INDEX IF NOT EXISTS idx_fj_identity_hz ON forecast_journal(identity, horizon, issued_at)')

            prof_cols = {r['name'] for r in db.execute('PRAGMA table_info(profiles)').fetchall()}
            if 'pin_hash' not in prof_cols:
                db.execute('ALTER TABLE profiles ADD COLUMN pin_hash TEXT NOT NULL DEFAULT ""')
            if 'target_goal_eur' not in prof_cols:
                db.execute('ALTER TABLE profiles ADD COLUMN target_goal_eur REAL')
            if 'auth_provider' not in prof_cols:
                db.execute('ALTER TABLE profiles ADD COLUMN auth_provider TEXT NOT NULL DEFAULT "local"')
            if 'auth_subject_hash' not in prof_cols:
                db.execute('ALTER TABLE profiles ADD COLUMN auth_subject_hash TEXT NOT NULL DEFAULT ""')
            if 'auth_hint' not in prof_cols:
                db.execute('ALTER TABLE profiles ADD COLUMN auth_hint TEXT NOT NULL DEFAULT ""')
            if 'rgpd_consent_at' not in prof_cols:
                db.execute('ALTER TABLE profiles ADD COLUMN rgpd_consent_at TEXT NOT NULL DEFAULT ""')

            # analysis_cache bornée : horodatage + purge TTL (la table croissait sans limite).
            ac_cols = {r['name'] for r in db.execute('PRAGMA table_info(analysis_cache)').fetchall()}
            if 'updated_at' not in ac_cols:
                db.execute('ALTER TABLE analysis_cache ADD COLUMN updated_at TEXT')
            try:  # entrées d'un ancien modèle : jamais relues par snapshot(), donc inutiles
                db.execute(
                    "DELETE FROM analysis_cache WHERE updated_at IS NULL AND COALESCE(json_extract(data,'$.model'),'') != ?",
                    (MODEL_VERSION,)
                )
            except sqlite3.OperationalError:
                pass  # SQLite sans JSON1 : on s'en tient à la purge par âge
            db.execute('UPDATE analysis_cache SET updated_at=? WHERE updated_at IS NULL', (now(),))
            cutoff = (datetime.now(timezone.utc) - timedelta(days=ANALYSIS_CACHE_TTL_DAYS)).isoformat(timespec='seconds')
            db.execute('DELETE FROM analysis_cache WHERE updated_at < ?', (cutoff,))

            if not db.execute('SELECT 1 FROM profiles WHERE profile_id="default"').fetchone():
                db.execute(
                    'INSERT INTO profiles(profile_id, name, avatar, kind, pin_hash, target_goal_eur, created_at) '
                    'VALUES(?,?,?,?,?,?,?)',
                    ('default', 'Collection Principale', '🃏', 'personal', '', None, now())
                )

            # Migration douce : les anciens profils 'kid' sont convertis en 'personal' sans perte de fiches
            db.execute("UPDATE profiles SET kind='personal' WHERE kind='kid'")

            saved_prof = db.execute('SELECT value FROM app_settings WHERE key="active_profile_id"').fetchone()
            if saved_prof:
                row_p = db.execute('SELECT profile_id, kind, pin_hash FROM profiles WHERE profile_id=?', (saved_prof['value'],)).fetchone()
                if row_p and not row_p['pin_hash']:
                    self.active_profile_id = row_p['profile_id']
                    self._unlocked_profiles.add(self.active_profile_id)
            if not db.execute('SELECT 1 FROM app_settings WHERE key="display_currency"').fetchone():
                db.execute('INSERT INTO app_settings(key, value) VALUES("display_currency", "EUR")')

            existing_cols = {r['name'] for r in db.execute('PRAGMA table_info(collection)').fetchall()}
            added_any = False
            for col_name, col_def in self.INDEXED_COLUMNS:
                if col_name not in existing_cols:
                    db.execute(f'ALTER TABLE collection ADD COLUMN {col_name} {col_def}')
                    added_any = True

            db.execute('CREATE INDEX IF NOT EXISTS idx_col_profile_kind ON collection(profile_id, record_kind, tcg)')
            db.execute('CREATE INDEX IF NOT EXISTS idx_col_remote ON collection(provider, remote_id)')
            db.execute('CREATE INDEX IF NOT EXISTS idx_ph_entry_var ON price_history(entry_id, variant)')

            rows_to_backfill = db.execute(
                "SELECT id, data, profile_id FROM collection WHERE full_name = '' OR full_name IS NULL"
            ).fetchall()
            if added_any or rows_to_backfill:
                for r in rows_to_backfill:
                    try:
                        c = json.loads(r['data'])
                    except Exception:
                        continue
                    c['profile_id'] = c.get('profile_id') or r['profile_id'] or 'default'
                    self._update_row_columns(db, r['id'], c)

    def _update_row_columns(self, db, row_id, c):
        db.execute(
            '''UPDATE collection SET
               profile_id=?, tcg=?, provider=?, remote_id=?, full_name=?, set_name=?,
               card_num=?, language=?, finish=?, condition=?, product_kind=?,
               record_kind=?, binder_tag=?, quantity=?, price=?, manual_price=?, unit_cost=?,
               grade_score=?, checked_at=?, source_date=?, updated_at=?, data=?
               WHERE id=?''',
            (
                str(c.get('profile_id') or self.active_profile_id or 'default'),
                str(c.get('tcg') or 'Pokemon'),
                str(c.get('provider') or ''),
                str(c.get('remote_id') or ''),
                str(c.get('full_name') or ''),
                str(c.get('set_name') or ''),
                str(c.get('card_num') or ''),
                self.normalize_language(c.get('language') or ('en' if c.get('tcg') == 'One Piece' else 'fr')),
                str(c.get('finish') or 'standard'),
                str(c.get('condition') or 'Near Mint'),
                str(c.get('product_kind') or 'card'),
                str(c.get('record_kind') or 'collection'),
                normalize_binder_tag(c.get('binder_tag')),
                max(1, int(float(c.get('quantity') or 1))),
                money(c.get('price')),
                money(c.get('manual_price')),
                money(c.get('unit_cost')),
                float(c['grade_score']) if c.get('grade_score') is not None else None,
                c.get('checked_at'),
                c.get('source_date'),
                now(),
                json.dumps(c, ensure_ascii=False),
                int(row_id)
            )
        )

    # =========================================================================
    # GESTION COMPLÈTE DES PROFILS (CRÉATION, ÉDITION, PIN, TRANSFERT)
    # =========================================================================
    def _pseudonymize_subject(self, db, provider, raw_ident):
        """Condensat HMAC-SHA256 salé non réversible : aucun identifiant en clair stocké en base."""
        row = db.execute('SELECT value FROM app_settings WHERE key="rgpd_subject_salt"').fetchone()
        if row and row['value']:
            salt = bytes.fromhex(row['value'])
        else:
            salt = os.urandom(32)
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("rgpd_subject_salt", ?)', (salt.hex(),))
        payload = f'{str(provider).lower()}:{str(raw_ident).strip().lower()}'.encode('utf-8')
        return hmac.new(salt, payload, hashlib.sha256).hexdigest()

    def list_profiles(self):
        with self.lock, self.db() as db:
            profs = db.execute(
                'SELECT profile_id, name, avatar, kind, pin_hash, target_goal_eur, '
                'COALESCE(auth_provider, "local") AS auth_provider, '
                'COALESCE(auth_hint, "") AS auth_hint, '
                'COALESCE(rgpd_consent_at, "") AS rgpd_consent_at, created_at '
                'FROM profiles ORDER BY created_at ASC'
            ).fetchall()
            stats = {}
            for r in db.execute(
                '''SELECT profile_id,
                          SUM(CASE WHEN record_kind NOT IN ('watch', 'sold') THEN quantity ELSE 0 END) AS qty,
                          SUM(CASE WHEN record_kind NOT IN ('watch', 'sold') THEN COALESCE(manual_price, price, 0) * quantity ELSE 0 END) AS val
                   FROM collection GROUP BY profile_id'''
            ).fetchall():
                stats[r['profile_id']] = (int(r['qty'] or 0), round(float(r['val'] or 0.0), 2))
            result = []
            for p in profs:
                unlocked = (p['profile_id'] in self._unlocked_profiles) or not p['pin_hash']
                # Profil verrouillé : ni quantité ni valeur (None) tant que le PIN n'a pas été saisi.
                qty, val = stats.get(p['profile_id'], (0, 0.0)) if unlocked else (None, None)
                show_auth = unlocked
                result.append(dict(
                    profile_id=p['profile_id'],
                    name=p['name'],
                    avatar=p['avatar'],
                    kind='personal' if p['kind'] == 'kid' else p['kind'],
                    has_pin=bool(p['pin_hash']),
                    unlocked=unlocked,
                    auth_provider=p['auth_provider'] if show_auth else 'local',
                    auth_hint=p['auth_hint'] if show_auth else '',
                    rgpd_consent_at=p['rgpd_consent_at'] if show_auth else '',
                    target_goal_eur=p['target_goal_eur'] if show_auth else None,
                    created_at=p['created_at'],
                    quantity=qty,
                    total_eur=val,
                    active=(p['profile_id'] == self.active_profile_id)
                ))
            return result

    def create_profile(self, name, avatar='🃏', kind='personal', pin=''):
        clean_name = str(name or '').strip()[:40]
        if not clean_name:
            raise ValueError('Le nom du profil est obligatoire.')
        # Rétrocompatibilité si appelé en 3 arguments positionnels (name, avatar, pin)
        if pin == '' and str(kind or '') not in PROFILE_KINDS:
            if str(kind or '') == '':
                kind = 'personal'
            elif str(kind).strip().isdigit():
                pin = str(kind).strip()
                kind = 'personal'
        kind_str = str(kind or 'personal').strip().lower()
        if kind_str not in PROFILE_KINDS:
            raise ValueError(f'Type de profil invalide : {kind} (attendu : personal, investment).')
        p_hash = _hash_pin(_validate_new_pin(pin))
        pid = 'prof_' + uuid.uuid4().hex[:10]
        av = str(avatar or '🃏').strip()[:4] or '🃏'
        with self.lock, self.db() as db:
            db.execute(
                'INSERT INTO profiles(profile_id, name, avatar, kind, pin_hash, target_goal_eur, created_at) '
                'VALUES(?,?,?,?,?,?,?)',
                (pid, clean_name, av, kind_str, p_hash, None, now())
            )
            self.active_profile_id = pid
            self._unlocked_profiles.add(pid)
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("active_profile_id", ?)', (pid,))
        self._bump_version()
        return self.snapshot()

    def update_profile(self, profile_id, name=None, avatar=None, pin=None, current_pin=''):
        pid = str(profile_id or self.active_profile_id or 'default').strip()
        if pin is not None:
            _validate_new_pin(pin)
        with self.lock, self.db() as db:
            row = db.execute('SELECT * FROM profiles WHERE profile_id=?', (pid,)).fetchone()
            if not row:
                raise ValueError('Profil introuvable.')
            if row['pin_hash'] and not self._verify_pin(db, pid, current_pin, row['pin_hash']):
                raise ValueError('Code PIN actuel requis pour modifier ce profil.')
            cur_hash = db.execute('SELECT pin_hash FROM profiles WHERE profile_id=?', (pid,)).fetchone()['pin_hash']
            new_name = str(name).strip()[:40] if (name is not None and str(name).strip()) else row['name']
            new_av = str(avatar).strip()[:4] if (avatar is not None and str(avatar).strip()) else row['avatar']
            new_pin = _hash_pin(pin) if pin is not None else cur_hash
            db.execute(
                'UPDATE profiles SET name=?, avatar=?, pin_hash=? WHERE profile_id=?',
                (new_name, new_av, new_pin, pid)
            )
            self._unlocked_profiles.add(pid)
        self._bump_version()
        return self.snapshot()

    def switch_profile(self, profile_id, pin='', parent_pin=''):
        pid = str(profile_id or 'default').strip()
        with self.lock, self.db() as db:
            row = db.execute('SELECT profile_id, kind, pin_hash FROM profiles WHERE profile_id=?', (pid,)).fetchone()
            if not row:
                raise ValueError('Profil introuvable.')
            if row['pin_hash'] and pid not in self._unlocked_profiles:
                if not self._verify_pin(db, pid, pin, row['pin_hash']):
                    raise ValueError('PIN_REQUIRED' if not str(pin or '').strip() else 'Code PIN incorrect.')
                self._unlocked_profiles.add(pid)
            self.active_profile_id = pid
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("active_profile_id", ?)', (pid,))
        self._bump_version()
        return self.snapshot()

    def delete_profile(self, profile_id, pin=''):
        pid = str(profile_id or '').strip()
        if pid == 'default':
            raise ValueError('Le profil principal ne peut pas être supprimé.')
        with self.lock, self.db() as db:
            row = db.execute('SELECT pin_hash FROM profiles WHERE profile_id=?', (pid,)).fetchone()
            if row and row['pin_hash'] and not self._verify_pin(db, pid, pin, row['pin_hash']):
                raise ValueError('Code PIN requis ou incorrect pour supprimer ce profil.')
            eids = [r['id'] for r in db.execute('SELECT id FROM collection WHERE profile_id=?', (pid,)).fetchall()]
            for eid in eids:
                db.execute('DELETE FROM entry_analysis WHERE entry_id=?', (eid,))
                db.execute('DELETE FROM price_history WHERE entry_id=?', (eid,))
            db.execute('DELETE FROM collection WHERE profile_id=?', (pid,))
            db.execute('DELETE FROM profiles WHERE profile_id=?', (pid,))
            self._unlocked_profiles.discard(pid)
            if self.active_profile_id == pid:
                self.active_profile_id = 'default'
                db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("active_profile_id", "default")')
        self._bump_version()
        return self.snapshot()

    def move_card_profile(self, entry_id, target_profile_id, pin=''):
        """Transfère une carte d'un profil vers un autre sans perdre son historique ni son analyse."""
        target_pid = str(target_profile_id or '').strip()
        with self.lock, self.db() as db:
            target = db.execute('SELECT pin_hash FROM profiles WHERE profile_id=?', (target_pid,)).fetchone()
            if not target:
                raise ValueError('Profil de destination introuvable.')
            unlock_target = False
            if target['pin_hash'] and target_pid not in self._unlocked_profiles:
                if not self._verify_pin(db, target_pid, pin, target['pin_hash']):
                    raise ValueError('Code PIN du profil de destination requis.')
                unlock_target = True  # appliqué seulement si tous les contrôles passent
            row = db.execute('SELECT data, profile_id FROM collection WHERE id=?', (int(entry_id),)).fetchone()
            if not row:
                raise ValueError('Carte introuvable.')
            # Profil SOURCE : on ne sort pas une carte d'un profil protégé que l'on n'a pas déverrouillé (IDOR).
            source_pid = row['profile_id'] or 'default'
            source = db.execute('SELECT pin_hash FROM profiles WHERE profile_id=?', (source_pid,)).fetchone()
            if source and source['pin_hash'] and source_pid not in self._unlocked_profiles:
                raise ValueError('Transfert refusé : le profil source de la carte est protégé par un code PIN non déverrouillé.')
            data = json.loads(row['data'])
            data['profile_id'] = target_pid
            self._update_row_columns(db, int(entry_id), data)
            if unlock_target:
                self._unlocked_profiles.add(target_pid)
        self._bump_version()
        return self.snapshot()

    @staticmethod
    def _safe_profile_label(display_name, hint, prefix):
        clean = str(display_name or '').strip()[:40]
        if clean and '@' not in clean:
            return clean
        return f'{prefix} ({hint})' if hint else prefix

    def connect_profile_direct(self, identifier, secret, display_name='', avatar='◆',
                               rgpd_consent=False, create_if_missing=True, link_current=False, intent='auto'):
        """Connexion ou création de profil par identifiant Direct sous minimisation RGPD stricte."""
        if not bool(rgpd_consent):
            raise ValueError('Le consentement RGPD explicite est obligatoire pour lier ou créer un compte.')
        raw_ident = str(identifier or '').strip().lower()
        if len(raw_ident) < 3:
            raise ValueError('Identifiant ou e-mail invalide (3 caractères minimum).')
        clean_secret = _validate_new_pin(secret)
        if not clean_secret:
            raise ValueError('Un code secret / PIN d’au moins 4 caractères est obligatoire en connexion directe.')

        hint = _mask_identifier(raw_ident)
        av = str(avatar or '◆').strip()[:4] or '◆'
        consent_ts = now()
        action = 'login'
        intent_mode = str(intent or 'auto').strip().lower()

        with self.lock, self.db() as db:
            subj_hash = self._pseudonymize_subject(db, 'direct', raw_ident)
            existing = db.execute(
                'SELECT profile_id, name, avatar, pin_hash FROM profiles '
                'WHERE auth_provider="direct" AND auth_subject_hash=?',
                (subj_hash,)
            ).fetchone()
            if existing:
                if intent_mode == 'register' and not bool(link_current):
                    raise ValueError('Un compte Direct existe déjà avec cet identifiant : utilisez l’onglet « Me connecter ».')
                pid = existing['profile_id']
                if existing['pin_hash'] and not self._verify_pin(db, pid, clean_secret, existing['pin_hash']):
                    raise ValueError('Identifiant ou code secret incorrect.')
                safe_name = self._safe_profile_label(display_name, '', '') or existing['name']
                db.execute(
                    'UPDATE profiles SET name=?, auth_hint=?, rgpd_consent_at=? WHERE profile_id=?',
                    (safe_name, hint, consent_ts, pid)
                )
            elif bool(link_current):
                cur = db.execute(
                    'SELECT profile_id, kind, pin_hash, auth_provider FROM profiles WHERE profile_id=?',
                    (self.active_profile_id,)
                ).fetchone()
                if not cur:
                    raise ValueError('Impossible de lier le profil actif.')
                pid = cur['profile_id']
                if cur['pin_hash'] and pid not in self._unlocked_profiles:
                    if not self._verify_pin(db, pid, clean_secret, cur['pin_hash']):
                        raise ValueError('Le profil actif est verrouillé : entrez son code PIN actuel comme code secret pour le lier.')
                p_hash = _hash_pin(clean_secret) if not cur['pin_hash'] else cur['pin_hash']
                safe_name = self._safe_profile_label(display_name, '', '') or None
                db.execute(
                    'UPDATE profiles SET pin_hash=?, auth_provider="direct", auth_subject_hash=?, '
                    'auth_hint=?, rgpd_consent_at=?' + (', name=?' if safe_name else '') + ' WHERE profile_id=?',
                    (p_hash, subj_hash, hint, consent_ts) + ((safe_name, pid) if safe_name else (pid,))
                )
                action = 'linked'
            else:
                if not bool(create_if_missing):
                    raise ValueError('Aucun compte direct correspondant trouvé.')
                pid = 'prof_' + uuid.uuid4().hex[:10]
                safe_name = self._safe_profile_label(display_name, hint, 'Profil Direct')
                db.execute(
                    'INSERT INTO profiles(profile_id, name, avatar, kind, pin_hash, target_goal_eur, '
                    'auth_provider, auth_subject_hash, auth_hint, rgpd_consent_at, created_at) '
                    'VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                    (pid, safe_name, av, 'personal', _hash_pin(clean_secret), None,
                     'direct', subj_hash, hint, consent_ts, consent_ts)
                )
                action = 'created'

            self.active_profile_id = pid
            self._unlocked_profiles.add(pid)
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("active_profile_id", ?)', (pid,))
        self._bump_version()
        snap = self.snapshot()
        snap['auth_action'] = action
        return snap

    def connect_profile_google(self, google_sub_or_email, display_name='',
                               rgpd_consent=False, pin='', link_current=False):
        """Connexion ou liaison de profil via Google sous pseudonymisation RGPD stricte (aucun e-mail/jeton en clair)."""
        if not bool(rgpd_consent):
            raise ValueError('Le consentement RGPD explicite est obligatoire avant toute connexion Google.')
        raw_ident = str(google_sub_or_email or '').strip().lower()
        if len(raw_ident) < 3:
            raise ValueError('Identifiant Google ou e-mail invalide.')
        clean_pin = _validate_new_pin(pin)
        hint = _mask_identifier(raw_ident)
        consent_ts = now()
        action = 'login'

        with self.lock, self.db() as db:
            subj_hash = self._pseudonymize_subject(db, 'google', raw_ident)
            existing = db.execute(
                'SELECT profile_id, name, pin_hash FROM profiles '
                'WHERE auth_provider="google" AND auth_subject_hash=?',
                (subj_hash,)
            ).fetchone()
            if existing:
                pid = existing['profile_id']
                if existing['pin_hash'] and pid not in self._unlocked_profiles:
                    if not self._verify_pin(db, pid, clean_pin, existing['pin_hash']):
                        raise ValueError('PIN_REQUIRED' if not clean_pin else 'Code PIN incorrect pour ce profil Google.')
                safe_name = self._safe_profile_label(display_name, '', '') or existing['name']
                db.execute(
                    'UPDATE profiles SET name=?, auth_hint=?, rgpd_consent_at=? WHERE profile_id=?',
                    (safe_name, hint, consent_ts, pid)
                )
            elif bool(link_current):
                cur = db.execute(
                    'SELECT profile_id, kind, pin_hash FROM profiles WHERE profile_id=?',
                    (self.active_profile_id,)
                ).fetchone()
                if not cur:
                    raise ValueError('Impossible de lier le profil actif à un compte Google.')
                pid = cur['profile_id']
                if cur['pin_hash'] and pid not in self._unlocked_profiles:
                    if not self._verify_pin(db, pid, clean_pin, cur['pin_hash']):
                        raise ValueError('PIN_REQUIRED' if not clean_pin else 'Code PIN incorrect pour lier ce profil verrouillé.')
                safe_name = self._safe_profile_label(display_name, '', '') or None
                db.execute(
                    'UPDATE profiles SET auth_provider="google", auth_subject_hash=?, auth_hint=?, rgpd_consent_at=?' +
                    (', name=?' if safe_name else '') + ' WHERE profile_id=?',
                    (subj_hash, hint, consent_ts) + ((safe_name, pid) if safe_name else (pid,))
                )
                action = 'linked'
            else:
                pid = 'prof_' + uuid.uuid4().hex[:10]
                safe_name = self._safe_profile_label(display_name, hint, 'Profil Google')
                db.execute(
                    'INSERT INTO profiles(profile_id, name, avatar, kind, pin_hash, target_goal_eur, '
                    'auth_provider, auth_subject_hash, auth_hint, rgpd_consent_at, created_at) '
                    'VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                    (pid, safe_name, 'G', 'personal', _hash_pin(clean_pin), None,
                     'google', subj_hash, hint, consent_ts, consent_ts)
                )
                action = 'created'

            self.active_profile_id = pid
            self._unlocked_profiles.add(pid)
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("active_profile_id", ?)', (pid,))
        self._bump_version()
        snap = self.snapshot()
        snap['auth_action'] = action
        return snap

    def connect_profile_social(self, provider, subject_or_handle, display_name='',
                               rgpd_consent=False, pin='', link_current=True):
        """Connexion sociale ou sans mot de passe (Facebook, Google, Apple, Discord, Passkey, Pass Collector) sous pseudonymisation RGPD."""
        prov = str(provider or 'google').strip().lower()
        if prov == 'google':
            return self.connect_profile_google(
                subject_or_handle, display_name=display_name,
                rgpd_consent=rgpd_consent, pin=pin, link_current=link_current
            )
        allowed = {
            'facebook': ('Facebook', 'f'),
            'apple': ('Apple', ''),
            'discord': ('Discord', '◈'),
            'passkey': ('Passkey', '🔐'),
            'collector_pass': ('Pass Collector', '⚡'),
        }
        if prov not in allowed:
            raise ValueError(f'Fournisseur de connexion non supporté : {prov}')
        if not bool(rgpd_consent):
            raise ValueError('Le consentement RGPD explicite est obligatoire avant la connexion.')
        raw_ident = str(subject_or_handle or '').strip().lower()
        if len(raw_ident) < 2:
            raise ValueError('Identifiant ou pseudo trop court (2 caractères minimum).')
        clean_pin = _validate_new_pin(pin)
        prov_label, prov_avatar = allowed[prov]
        hint = _mask_identifier(raw_ident)
        consent_ts = now()
        action = 'login'

        with self.lock, self.db() as db:
            subj_hash = self._pseudonymize_subject(db, prov, raw_ident)
            existing = db.execute(
                'SELECT profile_id, name, pin_hash FROM profiles '
                'WHERE auth_provider=? AND auth_subject_hash=?',
                (prov, subj_hash)
            ).fetchone()
            if existing:
                pid = existing['profile_id']
                if existing['pin_hash'] and pid not in self._unlocked_profiles:
                    if not self._verify_pin(db, pid, clean_pin, existing['pin_hash']):
                        raise ValueError('PIN_REQUIRED' if not clean_pin else f'Code PIN incorrect pour ce profil {prov_label}.')
                safe_name = self._safe_profile_label(display_name, '', '') or existing['name']
                db.execute(
                    'UPDATE profiles SET name=?, auth_hint=?, rgpd_consent_at=? WHERE profile_id=?',
                    (safe_name, hint, consent_ts, pid)
                )
            elif bool(link_current):
                cur = db.execute(
                    'SELECT profile_id, kind, pin_hash FROM profiles WHERE profile_id=?',
                    (self.active_profile_id,)
                ).fetchone()
                if not cur:
                    raise ValueError(f'Impossible de lier le profil actif à {prov_label}.')
                pid = cur['profile_id']
                if cur['pin_hash'] and pid not in self._unlocked_profiles:
                    if not self._verify_pin(db, pid, clean_pin, cur['pin_hash']):
                        raise ValueError('PIN_REQUIRED' if not clean_pin else 'Code PIN incorrect pour lier ce profil verrouillé.')
                safe_name = self._safe_profile_label(display_name, '', '') or None
                db.execute(
                    'UPDATE profiles SET auth_provider=?, avatar=?, auth_subject_hash=?, auth_hint=?, rgpd_consent_at=?' +
                    (', name=?' if safe_name else '') + ' WHERE profile_id=?',
                    (prov, prov_avatar, subj_hash, hint, consent_ts) + ((safe_name, pid) if safe_name else (pid,))
                )
                action = 'linked'
            else:
                pid = 'prof_' + uuid.uuid4().hex[:10]
                safe_name = self._safe_profile_label(display_name, hint, f'Profil {prov_label}')
                db.execute(
                    'INSERT INTO profiles(profile_id, name, avatar, kind, pin_hash, target_goal_eur, '
                    'auth_provider, auth_subject_hash, auth_hint, rgpd_consent_at, created_at) '
                    'VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                    (pid, safe_name, prov_avatar, 'personal', _hash_pin(clean_pin), None,
                     prov, subj_hash, hint, consent_ts, consent_ts)
                )
                action = 'created'

            self.active_profile_id = pid
            self._unlocked_profiles.add(pid)
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("active_profile_id", ?)', (pid,))
        self._bump_version()
        snap = self.snapshot()
        snap['auth_action'] = action
        return snap

    def unlink_profile_account(self, profile_id=None, pin=''):
        """Retire le lien Google/Direct d'un profil (retrait du consentement RGPD) sans effacer les cartes locales."""
        pid = str(profile_id or self.active_profile_id or 'default').strip()
        with self.lock, self.db() as db:
            row = db.execute('SELECT profile_id, pin_hash FROM profiles WHERE profile_id=?', (pid,)).fetchone()
            if not row:
                raise ValueError('Profil introuvable.')
            if row['pin_hash'] and pid not in self._unlocked_profiles:
                if not self._verify_pin(db, pid, pin, row['pin_hash']):
                    raise ValueError('Code PIN requis pour dissocier ce profil.')
            db.execute(
                'UPDATE profiles SET auth_provider="local", auth_subject_hash="", '
                'auth_hint="", rgpd_consent_at="" WHERE profile_id=?',
                (pid,)
            )
        self._bump_version()
        return self.snapshot()

    def delete_account_and_data(self, profile_id=None, pin=''):
        """Suppression de compte conforme Google Play Account Deletion Policy (fonctionne aussi si lié au profil principal)."""
        pid = str(profile_id or self.active_profile_id or 'default').strip()
        if pid != 'default':
            return self.delete_profile(pid, pin=pin)
        with self.lock, self.db() as db:
            row = db.execute('SELECT profile_id, pin_hash, auth_provider FROM profiles WHERE profile_id="default"').fetchone()
            if not row:
                raise ValueError('Profil introuvable.')
            if row['pin_hash'] and 'default' not in self._unlocked_profiles:
                if not self._verify_pin(db, 'default', pin, row['pin_hash']):
                    raise ValueError('Code secret / PIN requis pour supprimer le compte lié.')
            eids = [r['id'] for r in db.execute('SELECT id FROM collection WHERE profile_id="default"').fetchall()]
            for eid in eids:
                db.execute('DELETE FROM entry_analysis WHERE entry_id=?', (eid,))
                db.execute('DELETE FROM price_history WHERE entry_id=?', (eid,))
            db.execute('DELETE FROM collection WHERE profile_id="default"')
            db.execute(
                'UPDATE profiles SET name="Collection Principale", avatar="🃏", pin_hash="", '
                'auth_provider="local", auth_subject_hash="", auth_hint="", rgpd_consent_at="" WHERE profile_id="default"'
            )
            self._unlocked_profiles.add('default')
            self.active_profile_id = 'default'
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("active_profile_id", "default")')
        self._bump_version()
        return self.snapshot()

    def export_rgpd_personal_data(self, profile_id=None, pin=''):
        """Portabilité (Art. 20 RGPD) : exporte uniquement les données minimales du profil demandé."""
        pid = str(profile_id or self.active_profile_id or 'default').strip()
        snap = self.snapshot(profile_id=pid, pin=pin)
        prof_meta = next((p for p in snap.get('profiles', []) if p['profile_id'] == pid), {})
        return dict(
            rgpd_notice='Minimisation stricte (Art. 5.1.c & Art. 20 RGPD) — aucun e-mail en clair, aucun jeton OAuth ni traqueur stocké.',
            exported_at=now(),
            profile=dict(
                profile_id=prof_meta.get('profile_id', pid),
                name=prof_meta.get('name', ''),
                kind=prof_meta.get('kind', 'personal'),
                auth_provider=prof_meta.get('auth_provider', 'local'),
                auth_hint=prof_meta.get('auth_hint', ''),
                rgpd_consent_at=prof_meta.get('rgpd_consent_at', ''),
                has_pin=bool(prof_meta.get('has_pin')),
                created_at=prof_meta.get('created_at', ''),
            ),
            items_count=len(snap.get('items') or []),
            items=snap.get('items') or [],
        )

    def reset_all_local_data(self, confirm_token='', pin=''):
        """Droit à l'oubli (Art. 17 RGPD & Apple Guideline 5.1.1(v)) : purge intégrale locale."""
        if str(confirm_token or '').strip().upper() != 'EFFACER':
            raise ValueError('Confirmation exacte "EFFACER" requise pour purger toutes les données locales.')
        with self.lock, self.db() as db:
            db.execute('DELETE FROM entry_analysis')
            db.execute('DELETE FROM quick_actions')
            db.execute('DELETE FROM price_history')
            db.execute('DELETE FROM forecast_journal')
            db.execute('DELETE FROM analysis_cache')
            db.execute('DELETE FROM collection')
            db.execute('DELETE FROM profiles WHERE profile_id != "default"')
            db.execute(
                'UPDATE profiles SET name="Collection Principale", avatar="🃏", kind="personal", '
                'pin_hash="", target_goal_eur=NULL, auth_provider="local", auth_subject_hash="", '
                'auth_hint="", rgpd_consent_at="" WHERE profile_id="default"'
            )
            new_salt = os.urandom(32).hex()
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("rgpd_subject_salt", ?)', (new_salt,))
            db.execute('INSERT OR REPLACE INTO app_settings(key, value) VALUES("active_profile_id", "default")')
            db.execute('DELETE FROM app_settings WHERE key="feedback_email"')
            self.active_profile_id = 'default'
            self._unlocked_profiles = {'default'}
        self._bump_version()
        snap = self.snapshot()
        snap['rgpd_reset'] = True
        return snap

    # =========================================================================
    # GESTION DES CARTES, HISTORIQUE & PATCH_MARKET
    # =========================================================================
    def get_item(self, entry_id):
        """Retourne la carte, None si introuvable ; PermissionError si son profil est verrouillé par PIN
        (même règle que assert_entry_accessible)."""
        try:
            self.assert_entry_accessible(entry_id)
        except ValueError:
            if not str(entry_id).lstrip('-').isdigit():
                raise
            return None
        with self.lock, self.db() as db:
            r = db.execute('SELECT id, data, profile_id FROM collection WHERE id=?', (int(entry_id),)).fetchone()
        if not r:
            return None
        d = json.loads(r['data'])
        d['entry_id'] = r['id']
        d['profile_id'] = r['profile_id'] or 'default'
        return d

    def variant(self, c):
        return json.dumps(
            [c.get(k, '') for k in ('provider', 'remote_id', 'full_name', 'set_name', 'card_num', 'language', 'finish')],
            ensure_ascii=False
        )

    def _state_variant(self, c):
        return json.dumps([self.variant(c), c.get('cardmarket_id') or ''])

    def analysis_key(self, c):
        if c.get('remote_id'):
            return json.dumps([c.get(k, '') for k in ('provider', 'remote_id', 'language', 'finish', 'product_kind')])
        return self.variant(c)

    def record_forecast(self, row):
        """Enregistre sans doublon journalier une prévision éligible dans `forecast_journal` (journal immuable)."""
        if not isinstance(row, dict) or row.get('model') != MODEL_VERSION:
            return False
        if not row.get('is_forecast_eligible') or row.get('potential') is None:
            return False
        c = row.get('card') if isinstance(row.get('card'), dict) else {}
        ident = str(row.get('identity') or (self.analysis_key(c) if c else '')).strip()
        if not ident:
            return False
        tcg = str(c.get('tcg') or row.get('tcg') or 'Pokemon')
        issued_at = str(row.get('issued_at') or row.get('as_of') or row.get('analyzed_at') or now())[:10]
        horizon = str(row.get('horizon') or '1y')
        if horizon not in ('6m', '1y', '2y'):
            horizon = '1y'
        tier = str(row.get('tier') or '')
        base_p = row.get('current_eur') if row.get('current_eur') is not None else row.get('current')
        target_p = row.get('target_eur') if row.get('target_eur') is not None else row.get('target')
        pot = row.get('potential')
        try:
            bp_f = round(float(base_p), 2)
            tp_f = round(float(target_p), 2)
            pot_f = round(float(pot), 2)
            if not (math.isfinite(bp_f) and math.isfinite(tp_f) and math.isfinite(pot_f) and bp_f > 0 and tp_f > 0):
                return False
        except (TypeError, ValueError):
            return False
        with self.lock, self.db() as db:
            exists = db.execute(
                'SELECT 1 FROM forecast_journal WHERE identity=? AND horizon=? AND substr(issued_at,1,10)=? LIMIT 1',
                (ident, horizon, issued_at)
            ).fetchone()
            if not exists:
                db.execute(
                    'INSERT INTO forecast_journal(identity, tcg, issued_at, horizon, tier, base_price, target_price, potential, model) '
                    'VALUES(?,?,?,?,?,?,?,?,?)',
                    (ident, tcg, issued_at, horizon, tier, bp_f, tp_f, pot_f, MODEL_VERSION)
                )
                return True
        return False

    def remember_analysis(self, row):
        if row.get('model') != MODEL_VERSION:
            return
        rec = {k: v for k, v in row.items() if k != 'card'}
        with self.lock, self.db() as db:
            db.execute(
                'INSERT OR REPLACE INTO analysis_cache(identity, data, updated_at) VALUES(?,?,?)',
                (self.analysis_key(row['card']), json.dumps(rec, ensure_ascii=False), now())
            )
        self.record_forecast(row)
        self._bump_version()

    def get_reliability(self, warehouse=None, horizon=None, evaluate_warehouse=False):
        """Évalue les prévisions de `forecast_journal` arrivées à échéance (ou sur les séries de l'entrepôt si demandé).
        N'invente jamais de taux de réussite : si n < 30, `enough` vaut False."""
        today_d = datetime.now(timezone.utc).date()
        with self.lock, self.db() as db:
            if horizon in ('6m', '1y', '2y'):
                j_rows = db.execute(
                    'SELECT id, identity, tcg, issued_at, horizon, tier, base_price, target_price, potential, model '
                    'FROM forecast_journal WHERE horizon=? ORDER BY id ASC',
                    (horizon,)
                ).fetchall()
            else:
                j_rows = db.execute(
                    'SELECT id, identity, tcg, issued_at, horizon, tier, base_price, target_price, potential, model '
                    'FROM forecast_journal ORDER BY id ASC'
                ).fetchall()
            col_rows = db.execute('SELECT id, data FROM collection').fetchall()
            ph_rows = db.execute('SELECT entry_id, at, price FROM price_history ORDER BY at ASC').fetchall()
            ac_rows = db.execute('SELECT identity, data, updated_at FROM analysis_cache').fetchall()

        ph_by_entry = {}
        for r in ph_rows:
            try:
                d_str = str(r['at'] or '')[:10]
                p_val = float(r['price'])
                if len(d_str) == 10 and p_val > 0:
                    ph_by_entry.setdefault(int(r['entry_id']), []).append((date.fromisoformat(d_str), p_val))
            except Exception:
                continue

        ident_prices = {}

        def add_obs(ident_key, obs_date, px):
            if not ident_key or obs_date is None or px is None or px <= 0:
                return
            ident_prices.setdefault(str(ident_key), []).append((obs_date, float(px)))

        for r in col_rows:
            try:
                c = json.loads(r['data'])
                eid = int(r['id'])
                keys = {
                    self.analysis_key(c),
                    self.variant(c),
                    str(c.get('id') or ''),
                    str(c.get('remote_id') or ''),
                    str(c.get('full_name') or '')
                }
                keys.discard('')
                for dt_o, px_o in ph_by_entry.get(eid, []):
                    for k in keys:
                        add_obs(k, dt_o, px_o)
                cur_px = c.get('price') if c.get('price') is not None else c.get('manual_price')
                if cur_px is not None and float(cur_px) > 0:
                    obs_d_str = str(c.get('source_date') or c.get('checked_at') or today_d.isoformat())[:10]
                    try:
                        obs_d = date.fromisoformat(obs_d_str)
                    except ValueError:
                        obs_d = today_d
                    for k in keys:
                        add_obs(k, obs_d, float(cur_px))
                        if obs_d < today_d:
                            add_obs(k, today_d, float(cur_px))
            except Exception:
                continue

        for r in ac_rows:
            try:
                d = json.loads(r['data'])
                px = d.get('current_eur') if d.get('current_eur') is not None else d.get('current')
                if px is not None and float(px) > 0:
                    obs_d_str = str(d.get('as_of') or r['updated_at'] or today_d.isoformat())[:10]
                    try:
                        obs_d = date.fromisoformat(obs_d_str)
                    except ValueError:
                        obs_d = today_d
                    add_obs(r['identity'], obs_d, float(px))
            except Exception:
                continue

        # Recherche complémentaire dans l'entrepôt Pokémon si disponible
        wh_db = getattr(warehouse, 'path', None) or (self.path.parent / 'pokemon_market.sqlite3')
        if Path(wh_db).is_file():
            try:
                wconn = sqlite3.connect(str(wh_db), timeout=5)
                try:
                    fx_row = wconn.execute('SELECT rate_eur FROM fx_rates ORDER BY day DESC LIMIT 1').fetchone()
                    fx_r = float(fx_row[0]) if (fx_row and 0 < float(fx_row[0]) < 2) else 0.92
                    needed_idents = {str(r['identity']) for r in j_rows if r['identity']}
                    for ident_k in needed_idents:
                        if ident_k.startswith('pokemon:'):
                            for d_s, p_usd in wconn.execute(
                                'SELECT day, price_usd FROM market_prices WHERE identity=? ORDER BY day ASC',
                                (ident_k,)
                            ).fetchall():
                                try:
                                    add_obs(ident_k, date.fromisoformat(str(d_s)[:10]), round(float(p_usd) * fx_r, 2))
                                except Exception:
                                    continue
                finally:
                    wconn.close()
            except Exception:
                pass

        evaluated = []
        pending_count = 0
        total_logged = len(j_rows)

        for r in j_rows:
            try:
                hz = str(r['horizon'] or '1y')
                hz_days = {'6m': 180, '1y': 365, '2y': 730}.get(hz, 365)
                issued_d = date.fromisoformat(str(r['issued_at'])[:10])
                due_d = issued_d + timedelta(days=hz_days)
                if due_d > today_d:
                    pending_count += 1
                    continue
                base_p = float(r['base_price'])
                target_p = float(r['target_price'])
                pot = float(r['potential']) if r['potential'] is not None else ((target_p / base_p - 1.0) * 100.0)
                if base_p <= 0 or target_p <= 0:
                    continue
                cands = ident_prices.get(str(r['identity']), [])
                valid_cands = [(d_o, p_o) for d_o, p_o in cands if d_o >= due_d - timedelta(days=21)]
                if not valid_cands:
                    pending_count += 1
                    continue
                best_d, actual_p = min(valid_cands, key=lambda x: abs((x[0] - due_d).days))
                if actual_p <= 0:
                    continue
                real_gain = ((actual_p / base_p) - 1.0) * 100.0
                hit = (pot >= 0.0 and real_gain >= 0.0) or (pot < 0.0 and real_gain < 0.0)
                err_pct = abs(target_p - actual_p) / actual_p * 100.0
                evaluated.append(dict(
                    identity=r['identity'],
                    horizon=hz,
                    tier=str(r['tier'] or 'Faible'),
                    predicted_gain=pot,
                    real_gain=round(real_gain, 2),
                    hit=hit,
                    err_pct=round(err_pct, 2)
                ))
            except Exception:
                continue

        if evaluate_warehouse and not evaluated and Path(wh_db).is_file():
            try:
                from tcg_validation import validate_series
                wconn = sqlite3.connect(str(wh_db), timeout=5)
                try:
                    hz_days_eval = {'6m': 180, '1y': 365, '2y': 730}.get(horizon or '1y', 365)
                    hz_code = horizon if horizon in ('6m', '1y', '2y') else '1y'
                    cur = wconn.execute('SELECT identity, day, price_usd FROM market_prices ORDER BY identity, day')
                    last_id, pts = None, []
                    for ident_k, d_s, p_v in cur:
                        if last_id is not None and ident_k != last_id:
                            for v in validate_series(pts, horizon_days=hz_days_eval):
                                hit = (v['predicted_gain'] >= 0 and v['real_gain'] >= 0) or (v['predicted_gain'] < 0 and v['real_gain'] < 0)
                                err = abs(v['predicted_price'] - v['actual_price']) / v['actual_price'] * 100.0
                                evaluated.append(dict(
                                    identity=last_id, horizon=hz_code, tier=v['predicted_tier'],
                                    predicted_gain=v['predicted_gain'], real_gain=v['real_gain'],
                                    hit=hit, err_pct=round(err, 2)
                                ))
                            pts = []
                        last_id = ident_k
                        pts.append((date.fromisoformat(str(d_s)[:10]).toordinal(), float(p_v)))
                    if last_id and pts:
                        for v in validate_series(pts, horizon_days=hz_days_eval):
                            hit = (v['predicted_gain'] >= 0 and v['real_gain'] >= 0) or (v['predicted_gain'] < 0 and v['real_gain'] < 0)
                            err = abs(v['predicted_price'] - v['actual_price']) / v['actual_price'] * 100.0
                            evaluated.append(dict(
                                identity=last_id, horizon=hz_code, tier=v['predicted_tier'],
                                predicted_gain=v['predicted_gain'], real_gain=v['real_gain'],
                                hit=hit, err_pct=round(err, 2)
                            ))
                finally:
                    wconn.close()
            except Exception:
                pass

        n = len(evaluated)
        enough = (n >= 30)
        hit_rate = round(sum(1 for x in evaluated if x['hit']) / n, 4) if n > 0 else None
        net_hit_rate = round(sum(1 for x in evaluated if x['real_gain'] > 12.0 and x['predicted_gain'] > 0.0) / max(1, sum(1 for x in evaluated if x['predicted_gain'] > 0.0)), 4) if any(x['predicted_gain'] > 0.0 for x in evaluated) else None
        spearman_ic = None
        if n >= 5:
            preds_r = sorted(range(n), key=lambda i: evaluated[i]['predicted_gain'])
            reals_r = sorted(range(n), key=lambda i: evaluated[i]['real_gain'])
            rp = [0] * n
            rr = [0] * n
            for rk, idx in enumerate(preds_r):
                rp[idx] = rk
            for rk, idx in enumerate(reals_r):
                rr[idx] = rk
            d2 = sum((rp[i] - rr[i]) ** 2 for i in range(n))
            spearman_ic = round(max(-1.0, min(1.0, 1.0 - (6.0 * d2) / (n * (n * n - 1)))), 4)
        med_err = round(median([x['err_pct'] for x in evaluated]), 2) if n > 0 else None
        msg = (
            'Pas assez de recul (moins de 30 échéances vérifiées)'
            if n < 30
            else f'{n} échéances vérifiées — direction correcte : {hit_rate * 100:.1f} %, erreur médiane : {med_err:.1f} %, IC Spearman : {(spearman_ic if spearman_ic is not None else 0.0):+.2f}'
        )

        by_tier = {}
        for t in ('Exceptionnel', 'Fort', 'Moyen', 'Faible', 'Baisse'):
            t_rows = [x for x in evaluated if x['tier'] == t]
            nt = len(t_rows)
            t_enough = (nt >= 30)
            t_hr = round(sum(1 for x in t_rows if x['hit']) / nt, 4) if nt > 0 else None
            t_me = round(median([x['err_pct'] for x in t_rows]), 2) if nt > 0 else None
            by_tier[t] = dict(
                n=nt,
                total_evaluated=nt,
                enough=t_enough,
                hit_rate=t_hr,
                median_error=t_me,
                brier=None,
                message=(
                    'Pas assez de recul (moins de 30 échéances vérifiées)'
                    if nt < 30
                    else f'{nt} échéances vérifiées'
                )
            )

        by_horizon = {}
        for hz_k in ('6m', '1y', '2y'):
            h_rows = [x for x in evaluated if x['horizon'] == hz_k]
            nh = len(h_rows)
            h_enough = (nh >= 30)
            h_hr = round(sum(1 for x in h_rows if x['hit']) / nh, 4) if nh > 0 else None
            h_me = round(median([x['err_pct'] for x in h_rows]), 2) if nh > 0 else None
            by_horizon[hz_k] = dict(
                n=nh,
                total_evaluated=nh,
                enough=h_enough,
                hit_rate=h_hr,
                median_error=h_me,
                brier=None,
                message=(
                    'Pas assez de recul (moins de 30 échéances vérifiées)'
                    if nh < 30
                    else f'{nh} échéances vérifiées'
                )
            )

        return dict(
            n=n,
            total_evaluated=n,
            total_logged=total_logged,
            pending_count=pending_count,
            enough=enough,
            hit_rate=hit_rate,
            net_hit_rate=net_hit_rate,
            spearman_ic=spearman_ic,
            median_error=med_err,
            brier=None,
            message=msg,
            by_tier=by_tier,
            by_horizon=by_horizon
        )

    def analysis_state(self, c):
        with self.lock, self.db() as db:
            r = db.execute(
                'SELECT data FROM entry_analysis WHERE entry_id=? AND variant=?',
                (c.get('entry_id'), self._state_variant(c))
            ).fetchone()
        return json.loads(r['data']) if r and r['data'] else None

    def set_analysis_state(self, c, token, state, finish=False):
        with self.lock, self.db() as db:
            cur = db.execute('SELECT data FROM collection WHERE id=?', (c['entry_id'],)).fetchone()
            if not cur:
                return
            if finish:
                db.execute(
                    'UPDATE entry_analysis SET data=? WHERE entry_id=? AND token=?',
                    (json.dumps(state, ensure_ascii=False), c['entry_id'], token)
                )
            else:
                db.execute(
                    'INSERT OR REPLACE INTO entry_analysis VALUES(?,?,?,?)',
                    (c['entry_id'], self._state_variant(c), token, json.dumps(state, ensure_ascii=False))
                )
        self._bump_version()

    def snapshot(self, profile_id=None, pin=''):
        target_profile = str(profile_id or self.active_profile_id or 'default')
        with self.lock, self.db() as gate:
            r = gate.execute('SELECT kind, pin_hash FROM profiles WHERE profile_id=?', (target_profile,)).fetchone()
            if r and r['pin_hash'] and target_profile not in self._unlocked_profiles:
                if not self._verify_pin(gate, target_profile, pin, r['pin_hash']):
                    raise ValueError('PIN_REQUIRED' if not str(pin or '').strip() else 'Code PIN incorrect.')
                self._unlocked_profiles.add(target_profile)
        with self.lock, self.db() as db:
            rows = db.execute(
                'SELECT id, data, profile_id FROM collection WHERE profile_id=? ORDER BY id DESC',
                (target_profile,)
            ).fetchall()
            items = []
            for r in rows:
                item = dict(json.loads(r['data']), entry_id=r['id'], profile_id=r['profile_id'])
                item['language'] = self.normalize_language(item.get('language') or ('en' if item.get('tcg') == 'One Piece' else 'fr'))
                item['binder_tag'] = normalize_binder_tag(item.get('binder_tag'))
                items.append(item)
            ea_map = {}
            ac_map = {}
            if items:
                eids = [c['entry_id'] for c in items]
                for k in range(0, len(eids), 500):
                    chunk = eids[k:k + 500]
                    ph = ','.join('?' * len(chunk))
                    for r in db.execute(f'SELECT entry_id, variant, data FROM entry_analysis WHERE entry_id IN ({ph})', chunk).fetchall():
                        if r['data']:
                            ea_map[(r['entry_id'], r['variant'])] = json.loads(r['data'])
                identities = list({self.analysis_key(c) for c in items})
                for k in range(0, len(identities), 500):
                    chunk = identities[k:k + 500]
                    ph = ','.join('?' * len(chunk))
                    for r in db.execute(f'SELECT identity, data FROM analysis_cache WHERE identity IN ({ph})', chunk).fetchall():
                        if r['data']:
                            ac_map[r['identity']] = json.loads(r['data'])
        profiles_list = self.list_profiles()
        disp_cur = self.display_currency()

        total = quantity = unpriced = cost = pair_value = pair_cost = paired = old = manual_total = auto_total = 0
        realized_total = 0.0
        sold_count = sold_quantity = duplicates_count = 0
        duplicates_list = []

        for c in items:
            st = ea_map.get((c.get('entry_id'), self._state_variant(c)))
            if st and st.get('model') != MODEL_VERSION and st.get('status') != 'pending':
                st = None
            previous = ac_map.get(self.analysis_key(c))
            if previous and previous.get('model') != MODEL_VERSION:
                previous = None
            c['potential_index'] = st or previous or dict(tier='Non évalué', potential=None, basis='Cliquez sur Mettre à jour')
            raw_rk = c.get('record_kind') or ('sold' if c.get('status') == 'sold' else 'collection')
            if raw_rk == 'sold' or c.get('status') == 'sold':
                c['record_kind'] = 'sold'
                c['status'] = 'sold'
            elif raw_rk == 'watch' or c.get('status') == 'watch':
                c['record_kind'] = 'watch'
                c['status'] = 'watch'
            else:
                c['record_kind'] = 'collection'
                c['status'] = 'owned'

            qty = max(1, int(float(c.get('quantity') or 1)))
            c['quantity'] = qty
            manual = c.get('manual_price') is not None
            price = c.get('manual_price') if manual else c.get('price')
            c['effective_price'] = price
            c['line_total'] = round(price * qty, 2) if price is not None else None
            days = age_days(c.get('source_date') or c.get('checked_at'))
            c['freshness'] = 'manual' if manual else ('missing' if price is None else ('recent' if days is not None and days <= 7 else 'old'))

            if c['record_kind'] == 'sold':
                sp = money(c.get('sold_price')) if c.get('sold_price') is not None else (price or 0.0)
                c['sold_price'] = sp
                c['sold_at'] = c.get('sold_at') or (c.get('updated_at') or now())[:10]
                unit_c = float(c.get('unit_cost') or 0.0)
                pnl = round(((sp or 0.0) - unit_c) * qty, 2)
                c['realized_pnl'] = pnl
                c['surplus_quantity'] = 0
                c['surplus_value'] = 0.0
                sold_count += 1
                sold_quantity += qty
                realized_total += pnl
                continue

            c['realized_pnl'] = None
            if c['record_kind'] == 'watch':
                c['surplus_quantity'] = 0
                c['surplus_value'] = 0.0
                continue

            if qty > 1:
                surplus_q = qty - 1
                c['surplus_quantity'] = surplus_q
                c['surplus_value'] = round(price * surplus_q, 2) if price is not None else 0.0
                duplicates_count += 1
                duplicates_list.append(c.get('id') or self.analysis_key(c))
            else:
                c['surplus_quantity'] = 0
                c['surplus_value'] = 0.0

            quantity += qty
            total += c['line_total'] or 0
            if price is None:
                unpriced += qty
            elif manual:
                manual_total += c['line_total']
            else:
                auto_total += c['line_total']
            if c['freshness'] == 'old':
                old += qty
            if c.get('unit_cost') is not None:
                cost += c['unit_cost'] * qty
                if price is not None:
                    pair_cost += c['unit_cost'] * qty
                    pair_value += c['line_total']
                    paired += qty

        active_prof_obj = next((p for p in profiles_list if p['profile_id'] == target_profile), None)
        custom_b_raw = self.get_setting(f'custom_binders:{target_profile}', '[]')
        try:
            custom_b = [normalize_binder_tag(x) for x in json.loads(custom_b_raw or '[]') if str(x or '').strip()]
        except Exception:
            custom_b = []
        binders = sorted({normalize_binder_tag(c.get('binder_tag')) for c in items} | {'Principal'} | set(custom_b))
        return dict(
            items=items,
            binders=binders,
            total=round(total, 2),
            quantity=quantity,
            unpriced=unpriced,
            old=old,
            cost=round(cost, 2),
            paired=paired,
            unrealized=(round(pair_value - pair_cost, 2) if paired else None),
            realized_total=round(realized_total, 2),
            sold_count=sold_count,
            sold_quantity=sold_quantity,
            duplicates=duplicates_list,
            duplicates_count=duplicates_count,
            display_currency=disp_cur,
            kid_mode=False,
            coverage=round(100 * (quantity - unpriced) / quantity) if quantity else 0,
            manual_total=round(manual_total, 2),
            auto_total=round(auto_total, 2),
            path=str(self.path),
            active_profile_id=target_profile,
            active_profile=active_prof_obj,
            profiles=profiles_list,
            state_version=self._version
        )

    def create_binder(self, name, pin=''):
        clean = normalize_binder_tag(name)
        if not clean:
            raise ValueError('Nom de classeur requis.')
        snap = self.snapshot(pin=pin)
        pid = snap['active_profile_id']
        raw = self.get_setting(f'custom_binders:{pid}', '[]')
        try:
            cur = [normalize_binder_tag(x) for x in json.loads(raw or '[]') if str(x or '').strip()]
        except Exception:
            cur = []
        if clean not in cur and clean != 'Principal':
            cur.append(clean)
            self.set_setting(f'custom_binders:{pid}', json.dumps(cur, ensure_ascii=False))
        return self.snapshot(pin=pin)

    def rename_binder(self, old_name, new_name, pin=''):
        old_clean = normalize_binder_tag(old_name)
        new_clean = normalize_binder_tag(new_name)
        if old_clean == 'Principal':
            raise ValueError('Le classeur Principal ne peut pas être renommé.')
        if not new_clean:
            raise ValueError('Nouveau nom de classeur requis.')
        snap = self.snapshot(pin=pin)
        pid = snap['active_profile_id']
        raw = self.get_setting(f'custom_binders:{pid}', '[]')
        try:
            cur = [normalize_binder_tag(x) for x in json.loads(raw or '[]') if str(x or '').strip()]
        except Exception:
            cur = []
        cur = [new_clean if x == old_clean else x for x in cur]
        if new_clean not in cur and new_clean != 'Principal':
            cur.append(new_clean)
        self.set_setting(f'custom_binders:{pid}', json.dumps(sorted(set(cur)), ensure_ascii=False))
        with self.lock, self.db() as db:
            rows = db.execute('SELECT id, data FROM collection WHERE profile_id=?', (pid,)).fetchall()
            for r in rows:
                d = json.loads(r['data'])
                if normalize_binder_tag(d.get('binder_tag')) == old_clean:
                    d['binder_tag'] = new_clean
                    self._update_row_columns(db, int(r['id']), d)
        self._bump_version()
        return self.snapshot(pin=pin)

    def delete_binder(self, name, move_to='Principal', pin=''):
        target_clean = normalize_binder_tag(name)
        purge_cards = str(move_to or '').strip() == '__DELETE_CARDS__'
        dest_clean = 'Principal' if purge_cards else normalize_binder_tag(move_to or 'Principal')
        if target_clean == 'Principal':
            raise ValueError('Le classeur Principal ne peut pas être supprimé.')
        snap = self.snapshot(pin=pin)
        pid = snap['active_profile_id']
        raw = self.get_setting(f'custom_binders:{pid}', '[]')
        try:
            cur = [normalize_binder_tag(x) for x in json.loads(raw or '[]') if str(x or '').strip()]
        except Exception:
            cur = []
        cur = [x for x in cur if x != target_clean]
        self.set_setting(f'custom_binders:{pid}', json.dumps(cur, ensure_ascii=False))
        with self.lock, self.db() as db:
            rows = db.execute('SELECT id, data FROM collection WHERE profile_id=?', (pid,)).fetchall()
            for r in rows:
                d = json.loads(r['data'])
                if normalize_binder_tag(d.get('binder_tag')) == target_clean:
                    rid = int(r['id'])
                    if purge_cards:
                        db.execute('DELETE FROM collection WHERE id=?', (rid,))
                        db.execute('DELETE FROM price_history WHERE entry_id=?', (rid,))
                    else:
                        d['binder_tag'] = dest_clean
                        self._update_row_columns(db, rid, d)
        self._bump_version()
        return self.snapshot(pin=pin)

    def mark_sold(self, entry_id, sold_price, sold_at=None, quantity=None, pin=''):
        """Marque une carte possédée comme vendue avec prix de cession et plus-value réalisée."""
        self.assert_entry_accessible(entry_id)
        sp = money(sold_price)
        if sp is None:
            raise ValueError('Prix de vente obligatoire.')
        s_at = str(sold_at or now()[:10]).strip() or now()[:10]
        eid = int(entry_id)
        with self.lock, self.db() as db:
            row = db.execute('SELECT id, data, profile_id FROM collection WHERE id=?', (eid,)).fetchone()
            if not row:
                raise ValueError('Carte introuvable.')
            if (row['profile_id'] or 'default') != self.active_profile_id:
                raise ValueError('Modification refusée : carte étrangère au profil actif.')
            c = json.loads(row['data'])
            cur_qty = max(1, int(float(c.get('quantity') or 1)))
            sell_qty = cur_qty if quantity is None else max(1, min(cur_qty, int(float(quantity))))
            unit_c = float(c.get('unit_cost') or 0.0)
            pnl = round((sp - unit_c) * sell_qty, 2)
            if sell_qty < cur_qty:
                c['quantity'] = cur_qty - sell_qty
                self._update_row_columns(db, eid, c)
                sold_c = dict(c)
                sold_c.update(
                    quantity=sell_qty,
                    record_kind='sold',
                    status='sold',
                    sold_price=sp,
                    sold_at=s_at,
                    realized_pnl=pnl
                )
                cur = db.execute('INSERT INTO collection(data) VALUES(?)', (json.dumps(sold_c, ensure_ascii=False),))
                self._update_row_columns(db, int(cur.lastrowid), sold_c)
            else:
                c.update(
                    quantity=sell_qty,
                    record_kind='sold',
                    status='sold',
                    sold_price=sp,
                    sold_at=s_at,
                    realized_pnl=pnl
                )
                self._update_row_columns(db, eid, c)
        self._bump_version()
        return self.snapshot(pin=pin)

    def unmark_sold(self, entry_id, pin=''):
        """Réintègre une carte vendue parmi les cartes possédées actives."""
        self.assert_entry_accessible(entry_id)
        eid = int(entry_id)
        with self.lock, self.db() as db:
            row = db.execute('SELECT id, data, profile_id FROM collection WHERE id=?', (eid,)).fetchone()
            if not row:
                raise ValueError('Carte introuvable.')
            if (row['profile_id'] or 'default') != self.active_profile_id:
                raise ValueError('Modification refusée : carte étrangère au profil actif.')
            c = json.loads(row['data'])
            c['record_kind'] = 'collection'
            c['status'] = 'owned'
            for k in ('sold_price', 'sold_at', 'realized_pnl'):
                c.pop(k, None)
            self._update_row_columns(db, eid, c)
        self._bump_version()
        return self.snapshot(pin=pin)

    def list_duplicates(self, profile_id=None, pin=''):
        """Retourne les cartes possédées actives avec `quantity > 1`, enrichies de `surplus_quantity` et `surplus_value`."""
        snap = self.snapshot(profile_id=profile_id, pin=pin)
        out = []
        for c in snap.get('items', []):
            if c.get('status') != 'owned' or c.get('record_kind') in ('watch', 'sold'):
                continue
            qty = int(c.get('quantity') or 1)
            if qty > 1:
                d = dict(c)
                surplus_q = qty - 1
                d['surplus_quantity'] = surplus_q
                eff_p = d.get('effective_price')
                d['surplus_value'] = round(float(eff_p) * surplus_q, 2) if eff_p is not None else 0.0
                out.append(d)
        out.sort(key=lambda x: (float(x.get('surplus_value') or 0.0), int(x.get('surplus_quantity') or 0)), reverse=True)
        return out

    LANG_MAP = {
        'en': 'en', 'eng': 'en', 'anglais': 'en', 'english': 'en', 'us': 'en',
        'jp': 'jp', 'jpn': 'jp', 'ja': 'jp', 'japonais': 'jp', 'japanese': 'jp',
        'kr': 'kr', 'kor': 'kr', 'ko': 'kr', 'coreen': 'kr', 'korean': 'kr',
        'zh': 'zh', 'zho': 'zh', 'cn': 'zh', 'chinois': 'zh', 'chinese': 'zh',
        'de': 'de', 'ger': 'de', 'deu': 'de', 'allemand': 'de', 'german': 'de',
        'it': 'it', 'ita': 'it', 'italien': 'it', 'italian': 'it',
        'es': 'es', 'spa': 'es', 'espagnol': 'es', 'spanish': 'es',
        'fr': 'fr', 'fra': 'fr', 'fre': 'fr', 'francais': 'fr', 'french': 'fr',
    }

    @staticmethod
    def normalize_language(val, default='fr'):
        return Store.LANG_MAP.get(norm(val or default), default)

    @staticmethod
    def _strip_data_uri_images(val):
        """Supprime récursivement les blobs base64 `data:image/` afin d'éviter le gonflement SQLite."""
        if isinstance(val, str):
            return None if val.strip().lower().startswith('data:image/') else val
        if isinstance(val, list):
            cleaned = [Store._strip_data_uri_images(v) for v in val]
            return [v for v in cleaned if v is not None]
        if isinstance(val, dict):
            out = {}
            for k, v in val.items():
                cv = Store._strip_data_uri_images(v)
                if cv is not None:
                    out[k] = cv
            return out
        return val

    def validate(self, c):
        c = self._strip_data_uri_images(dict(c))
        c['quantity'] = max(1, int(float(c.get('quantity', 1))))
        c['language'] = self.normalize_language(c.get('language'), default=('en' if c.get('tcg') == 'One Piece' else 'fr'))
        c['profile_id'] = str(c.get('profile_id') or self.active_profile_id or 'default')
        c['binder_tag'] = normalize_binder_tag(c.get('binder_tag'))
        for k in ('full_name', 'set_name', 'card_num'):
            c[k] = str(c.get(k, '')).strip()
            if not c[k]:
                raise ValueError('Nom, édition et numéro obligatoires.')
        for k in ('price', 'manual_price', 'unit_cost', 'target_price', 'sold_price'):
            c[k] = money(c.get(k))
        if c.get('record_kind') == 'sold' or c.get('status') == 'sold':
            c['record_kind'] = 'sold'
            c['status'] = 'sold'
            if c.get('sold_price') is not None:
                c['realized_pnl'] = round((float(c['sold_price']) - float(c.get('unit_cost') or 0.0)) * c['quantity'], 2)
        elif c.get('record_kind') == 'watch' or c.get('status') == 'watch':
            c['record_kind'] = 'watch'
            c['status'] = 'watch'
        else:
            c['record_kind'] = 'collection'
            c['status'] = 'owned'
        if c.get('grade_score') not in (None, ''):
            try:
                gs = round(float(str(c['grade_score']).replace(',', '.')) * 2) / 2
                c['grade_score'] = gs if 1.0 <= gs <= 10.0 else None
            except Exception:
                c['grade_score'] = None
        else:
            c['grade_score'] = None
        for k in ('effective_price', 'line_total', 'freshness', 'potential_index', 'surplus_quantity', 'surplus_value'):
            c.pop(k, None)
        return c

    def _record_price(self, db, entry_id, c):
        if c.get('price') is None or not c.get('checked_at'):
            return
        last = db.execute(
            'SELECT at, price FROM price_history WHERE entry_id=? AND variant=? ORDER BY id DESC LIMIT 1',
            (int(entry_id), self.variant(c))
        ).fetchone()
        if last and last['at'] == c['checked_at'] and last['price'] == c['price']:
            return
        db.execute(
            'INSERT INTO price_history(entry_id, at, price, source, variant) VALUES(?,?,?,?,?)',
            (int(entry_id), c['checked_at'], c['price'], c.get('source', ''), self.variant(c))
        )

    def save(self, c, pin=''):
        c = self.validate(c)
        self.snapshot(profile_id=c['profile_id'], pin=pin)  # garde de profil
        i = c.pop('entry_id', None)
        with self.lock, self.db() as db:
            if i:
                prior=db.execute('SELECT profile_id FROM collection WHERE id=?',(int(i),)).fetchone()
                if not prior or prior['profile_id'] != c['profile_id']:
                    raise ValueError('Modification refusée : carte étrangère au profil actif.')
            if i and c.get('manual_price') is not None:
                prev = db.execute('SELECT data FROM collection WHERE id=?', (int(i),)).fetchone()
                if prev:
                    c['price'] = json.loads(prev['data']).get('price')
            if i:
                self._update_row_columns(db, int(i), c)
            else:
                cur = db.execute('INSERT INTO collection(data) VALUES(?)', (json.dumps(c, ensure_ascii=False),))
                i = cur.lastrowid
                self._update_row_columns(db, int(i), c)
            if c.get('manual_price') is None:
                self._record_price(db, i, c)
        self._bump_version()
        return dict(self.snapshot(), saved_entry_id=i)

    def patch_market(self, entry_id, fields):
        allowed = {k: v for k, v in (fields or {}).items() if k in self.PATCHABLE}
        with self.lock, self.db() as db:
            row = db.execute('SELECT data, profile_id FROM collection WHERE id=?', (int(entry_id),)).fetchone()
            if not row:
                return False
            data = json.loads(row['data'])
            data['profile_id'] = data.get('profile_id') or row['profile_id'] or 'default'
            if data.get('manual_price') is not None:
                allowed.pop('price', None)
                allowed.pop('checked_at', None)
            if not allowed:
                return True
            data.update(allowed)
            self._update_row_columns(db, int(entry_id), data)
            if 'price' in allowed:
                self._record_price(db, entry_id, data)
        self._bump_version()
        return True

    def remove(self, i, pin=''):
        self.snapshot(pin=pin)
        with self.lock, self.db() as checkdb:
            owner = checkdb.execute('SELECT profile_id FROM collection WHERE id=?', (int(i),)).fetchone()
            if not owner or owner['profile_id'] != self.active_profile_id:
                raise ValueError('Suppression refusée : carte étrangère au profil actif.')
        with self.lock, self.db() as db:
            for t, col in [('entry_analysis', 'entry_id'), ('collection', 'id'), ('price_history', 'entry_id')]:
                db.execute(f'DELETE FROM {t} WHERE {col}=?', (int(i),))
        self._bump_version()
        return self.snapshot()

    def history(self, i, variant=None):
        try:
            self.assert_entry_accessible(i)
        except ValueError:
            if not str(i).lstrip('-').isdigit():
                raise
            return []
        with self.lock, self.db() as db:
            if variant is None:
                rows = db.execute(
                    'SELECT at, price, source FROM price_history WHERE entry_id=? ORDER BY id ASC',
                    (int(i),)
                ).fetchall()
            else:
                rows = db.execute(
                    'SELECT at, price, source FROM price_history WHERE entry_id=? AND variant=? ORDER BY id ASC',
                    (int(i), variant)
                ).fetchall()
            return [dict(at=r['at'], price=r['price'], source=r['source']) for r in rows]