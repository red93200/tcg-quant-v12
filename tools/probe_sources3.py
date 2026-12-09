# -*- coding: utf-8 -*-
"""Probe v3 — Scryfall avec headers complets, MTGJSON en alternative, structure sets TCGdex."""
import urllib.request, json, sys
sys.stdout.reconfigure(encoding='utf-8')

def get(url, headers=None, timeout=30, maxread=None):
    h = {'User-Agent': 'TCGQuant/1.0 (contact@tcg-quant.app)', 'Accept': 'application/json'}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read(maxread) if maxread else r.read()
        return raw

# Scryfall avec UA descriptif complet
try:
    raw = get('https://api.scryfall.com/cards/named?exact=The+One+Ring&set=ltr')
    d = json.loads(raw)
    print('SCRYFALL OK:', d.get('name'), d.get('collector_number'), json.dumps(d.get('prices', {}))[:150])
except Exception as e:
    print('SCRYFALL FAIL:', repr(e)[:140])

# MTGJSON meta — taille du fichier prices
try:
    raw = get('https://mtgjson.com/api/v5/Meta.json')
    d = json.loads(raw)
    print('MTGJSON meta OK - version:', d.get('data', {}).get('version'), 'date:', d.get('data', {}).get('date'))
except Exception as e:
    print('MTGJSON meta FAIL:', repr(e)[:130])

# TCGdex — structure d'un set complet (sv03.5) et formats d'id
try:
    raw = get('https://api.tcgdex.net/v2/en/sets/sv03.5')
    d = json.loads(raw)
    cards = d.get('cards') or []
    print('TCGDEX set sv03.5:', len(cards), 'cartes — ids sample:', [c.get('id') for c in cards[:3]], '| champs carte:', list((cards[0] or {}).keys())[:12])
except Exception as e:
    print('TCGDEX set FAIL:', repr(e)[:130])

# TCGdex — endpoint série complète ? (toutes les cartes d'un coup ?)
try:
    raw = get('https://api.tcgdex.net/v2/en/sets', timeout=20)
    d = json.loads(raw)
    print('TCGDEX sets count:', len(d), '| dernier:', json.dumps(d[-1], ensure_ascii=False)[:120])
except Exception as e:
    print('TCGDEX sets FAIL:', repr(e)[:120])
