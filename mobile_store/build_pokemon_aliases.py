"""Génère `mobile_store/pokemon_fr_en_full.json` : dictionnaire complet FR <-> EN des ~1 025 Pokémon.

Exécution :
    python -B mobile_store/build_pokemon_aliases.py

Le fichier JSON produit est automatiquement embarqué par `mobile_store/build_mobile_www.py`
sous `window.__TCG_PK_ALIASES__` afin que le scanner mobile ne rejette jamais une carte FR
lors d'un fallback sur l'API TCGdex anglaise (ex: Givrali <-> Glaceon, Noctali <-> Umbreon...).
Aucune dépendance externe requise (stdlib Python uniquement).
"""
import concurrent.futures
import json
import pathlib
import re
import unicodedata
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / 'mobile_store' / 'pokemon_fr_en_full.json'
API_BASE = 'https://pokeapi.co/api/v2/pokemon-species'


def fold(text: str) -> str:
    s = unicodedata.normalize('NFD', str(text or ''))
    s = ''.join(ch for ch in s if unicodedata.category(ch) != 'Mn')
    s = re.sub(r'[^a-z0-9]+', '', s.lower())
    return s


def fetch_json(url: str, timeout: int = 12):
    req = urllib.request.Request(url, headers={'User-Agent': 'TCGQuant-AliasBuilder/1.0'})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode('utf-8'))


def fetch_species_pair(species_id: int):
    try:
        data = fetch_json(f'{API_BASE}/{species_id}/')
        names = data.get('names') or []
        by_lang = {}
        for entry in names:
            lang = (entry.get('language') or {}).get('name', '')
            if lang in ('fr', 'en', 'de', 'es'):
                by_lang[lang] = entry.get('name', '').strip()
        fr_n = fold(by_lang.get('fr', ''))
        en_n = fold(by_lang.get('en', ''))
        de_n = fold(by_lang.get('de', ''))
        pairs = []
        if fr_n and en_n and fr_n != en_n:
            pairs.append((fr_n, en_n))
        if de_n and en_n and de_n != en_n:
            pairs.append((de_n, en_n))
        return pairs
    except Exception:
        return []


def main():
    meta = fetch_json(f'{API_BASE}?limit=1')
    count = int(meta.get('count') or 1025)
    print(f'Récupération des {count} espèces Pokémon depuis PokeAPI...')
    aliases = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        for pairs in pool.map(fetch_species_pair, range(1, count + 1)):
            for src_key, en_val in pairs:
                aliases[src_key] = en_val

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(
        json.dumps(dict(sorted(aliases.items())), ensure_ascii=False, separators=(',', ':')),
        encoding='utf-8',
    )
    print(f'OK : {len(aliases)} alias écrits dans {OUT_PATH}')


if __name__ == '__main__':
    main()
