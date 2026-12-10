# -*- coding: utf-8 -*-
"""
build_set_index.py — Index compact des extensions Pokemon (TCGdex) pour l'identification
"numero d'abord" du scanner : denominateur imprime (ex. 165) et abreviation imprimee (ex. MEW)
-> identifiant d'extension TCGdex (ex. sv03.5).

Sortie : mobile_store/pokemon_set_index.json  (embarque dans le bundle par build_mobile_www.py)
Usage  : python -B tools/build_set_index.py      (a relancer quand de nouvelles extensions sortent)
"""
import json, sys, time, urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8')
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'mobile_store' / 'pokemon_set_index.json'
UA = {'User-Agent': 'TCGQuant/1.0 (set index builder)', 'Accept': 'application/json'}


def get(url):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return json.loads(r.read())
        except Exception:
            time.sleep(1 + attempt)
    return None


def main():
    en = get('https://api.tcgdex.net/v2/en/sets') or []
    fr = {s['id']: s for s in (get('https://api.tcgdex.net/v2/fr/sets') or [])}
    out = []
    for i, s in enumerate(en):
        d = get(f"https://api.tcgdex.net/v2/en/sets/{s['id']}") or {}
        cc = d.get('cardCount') or s.get('cardCount') or {}
        abbr = ((d.get('abbreviation') or {}).get('official') or '').upper()
        out.append({
            'id': s['id'],
            'o': cc.get('official') or 0,
            't': cc.get('total') or 0,
            'a': abbr,
            'n': (fr.get(s['id']) or {}).get('name') or s.get('name') or '',
            'ne': s.get('name') or '',
            'fr': 1 if s['id'] in fr else 0,
        })
        if (i + 1) % 40 == 0:
            print(f'  ... {i + 1}/{len(en)}')
        time.sleep(0.05)
    for sid, s in fr.items():
        if not any(x['id'] == sid for x in out):
            cc = s.get('cardCount') or {}
            out.append({'id': sid, 'o': cc.get('official') or 0, 't': cc.get('total') or 0, 'a': '', 'n': s.get('name') or '', 'ne': '', 'fr': 1})
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f"Ecrit : {OUT} — {len(out)} extensions, {sum(1 for x in out if x['a'])} avec abreviation, {OUT.stat().st_size} octets")


if __name__ == '__main__':
    main()
