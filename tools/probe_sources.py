# -*- coding: utf-8 -*-
"""Probe one-shot des 3 sources permissives pour valider les formats avant d'écrire le batch."""
import urllib.request, json, sys
sys.stdout.reconfigure(encoding='utf-8')
UA = {'User-Agent': 'TCGQuant-SnapshotBuilder/1.0'}

def get(url, timeout=25):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())

# 1. pokemontcg.io — Charizard ex 199/165 (151, sv3pt5)
try:
    q = urllib.request.quote('name:"charizard ex" number:199')
    d = get('https://api.pokemontcg.io/v2/cards?q=' + q + '&pageSize=3')
    c = (d.get('data') or [{}])[0]
    print('POKEMONTCG:', c.get('name'), c.get('number'), c.get('set', {}).get('id'),
          json.dumps(c.get('tcgplayer', {}).get('prices', {}), ensure_ascii=False)[:240])
except Exception as e:
    print('POKEMONTCG FAIL:', repr(e)[:140])

# 2. Scryfall — The One Ring LTR 246
try:
    d = get('https://api.scryfall.com/cards/ltr/246')
    print('SCRYFALL:', d.get('name'), d.get('set'), d.get('collector_number'),
          json.dumps(d.get('prices', {}), ensure_ascii=False)[:200])
except Exception as e:
    print('SCRYFALL FAIL:', repr(e)[:140])

# 3. YGOPRODeck — Blue-Eyes par nom exact + format des prix/sets
try:
    q = urllib.request.quote('Blue-Eyes White Dragon')
    d = get('https://db.ygoprodeck.com/api/v7/cardinfo.php?name=' + q)
    c = (d.get('data') or [{}])[0]
    print('YGOPRODECK:', c.get('name'),
          json.dumps((c.get('card_prices') or [{}])[0], ensure_ascii=False)[:240])
    print('  sets:', json.dumps((c.get('card_sets') or [])[:2], ensure_ascii=False)[:220])
except Exception as e:
    print('YGOPRODECK FAIL:', repr(e)[:140])

# 4. FX EUR/USD Banque centrale européenne (frankfurter, sans clé)
try:
    d = get('https://api.frankfurter.app/latest?from=USD&to=EUR', timeout=15)
    print('FX:', d)
except Exception as e:
    print('FX FAIL:', repr(e)[:130])
