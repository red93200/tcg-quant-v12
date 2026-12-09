# -*- coding: utf-8 -*-
"""Probe v2 — variantes de requêtes pokemontcg.io et Scryfall."""
import urllib.request, json, sys
sys.stdout.reconfigure(encoding='utf-8')
UA = {'User-Agent': 'TCGQuant-SnapshotBuilder/1.0'}

def get(url, timeout=25):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())

# pokemontcg variantes
for q in ['name:charizard number:199/165', 'number:"199/165"', 'name:"Charizard ex" set.id:sv3pt5', 'name:charizard*']:
    try:
        url = 'https://api.pokemontcg.io/v2/cards?q=' + urllib.request.quote(q, safe='') + '&pageSize=2'
        d = get(url)
        c = (d.get('data') or [{}])[0]
        print('POK q=', q, '-> count', d.get('totalCount'), '|', c.get('name'), c.get('number'), c.get('set', {}).get('id'),
              json.dumps(c.get('tcgplayer', {}).get('prices', {}), ensure_ascii=False)[:150])
    except Exception as e:
        print('POK q=', q, 'FAIL:', repr(e)[:110])

# scryfall variantes
for path in ['cards/ltr/451', 'cards/named?exact=The%20One%20Ring', 'cards/search?q=set%3Altr%20number%3A246']:
    try:
        d = get('https://api.scryfall.com/' + path)
        if 'data' in d:
            c = d['data'][0] if d['data'] else {}
            print('SCRY', path, '->', c.get('name'), c.get('collector_number'), json.dumps(c.get('prices', {}))[:140])
        else:
            print('SCRY', path, '->', d.get('name'), d.get('collector_number'), json.dumps(d.get('prices', {}))[:140])
    except Exception as e:
        print('SCRY', path, 'FAIL:', repr(e)[:110])

# TCGdex pricing — alternative Pokemon avec cardmarket intégré
try:
    d = get('https://api.tcgdex.net/v2/en/cards/sv03.5-199')
    print('TCGDEX sv03.5-199:', d.get('name'), '| pricing:', json.dumps(d.get('pricing', {}), ensure_ascii=False)[:260])
except Exception as e:
    print('TCGDEX FAIL:', repr(e)[:130])
