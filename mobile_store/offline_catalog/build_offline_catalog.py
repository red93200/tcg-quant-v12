"""Générateur de catalogue hors-ligne multi-univers (Local-First V5) pour TCG Quant.

Produit dans `mobile_store/offline_catalog/out/` :
  - `offline_catalog_v1.json`    : catalogue compact consommé par IndexedDB (`tcg_quant_offline_catalog_v1`)
  - `offline_catalog_v1.json.gz` : archive gzippée prête pour Cloudflare R2 / GitHub Pages
  - `manifest.json`              : version, horodatage UTC, SHA-256 et comptage par univers

Exécution :
    python -B mobile_store/offline_catalog/build_offline_catalog.py --limit-per-universe 1500
    python -B mobile_store/offline_catalog/build_offline_catalog.py --universes Pokemon MTG OnePiece Lorcana
    python -B mobile_store/offline_catalog/build_offline_catalog.py --dry-run-local
"""
import argparse
import datetime
import gzip
import hashlib
import json
import pathlib
import sys
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
OUT_DIR = ROOT / 'mobile_store' / 'offline_catalog' / 'out'
UA = 'TCGQuant-OfflineCatalogBuilder/5.0'


def fetch_json(url: str, timeout: int = 18):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode('utf-8'))


def get_usd_to_eur() -> float:
    try:
        data = fetch_json('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR', timeout=8)
        rate = float((data.get('rates') or {}).get('EUR') or 0)
        if 0.5 < rate < 1.5:
            return rate
    except Exception:
        pass
    return 0.92


def compact_card(tcg, full_name, set_name, card_num, rarity='', language='fr', price=None,
                 source='', remote_id='', provider=''):
    c = {
        'tcg': tcg,
        'full_name': str(full_name or '').strip(),
        'set_name': str(set_name or '').strip(),
        'card_num': str(card_num or '').strip(),
        'rarity': str(rarity or 'Standard').strip(),
        'language': str(language or 'fr').strip().lower(),
        'product_kind': 'card',
        'provider': provider,
    }
    if remote_id:
        c['remote_id'] = str(remote_id)
    if price is not None and float(price) > 0:
        eur = round(float(price), 2)
        c['price'] = eur
        c['effective_price'] = eur
        if source:
            c['source'] = source
    return c


def collect_pokemon(limit: int):
    cards = []
    sets = fetch_json('https://api.tcgdex.net/v2/fr/sets')
    for st in reversed(sets if isinstance(sets, list) else []):
        sid = st.get('id') or ''
        if not sid:
            continue
        try:
            detail = fetch_json(f'https://api.tcgdex.net/v2/fr/sets/{urllib.parse.quote(sid)}', timeout=15)
        except Exception:
            continue
        sname = detail.get('name') or sid
        tot = (detail.get('cardCount') or {}).get('official') or ''
        for c in detail.get('cards') or []:
            lid = str(c.get('localId') or '')
            num = f'{lid}/{tot}' if (tot and lid.isdigit()) else lid
            cards.append(compact_card(
                'Pokemon', c.get('name') or lid, sname, num,
                language='fr', remote_id=c.get('id') or '', provider='tcgdex'
            ))
            if len(cards) >= limit:
                return cards
    return cards


def collect_mtg(limit: int, usd_eur: float):
    cards = []
    url = 'https://api.scryfall.com/cards/search?q=lang%3Afr+game%3Apaper&order=released&dir=desc'
    while url and len(cards) < limit:
        data = fetch_json(url, timeout=20)
        for c in data.get('data') or []:
            pr = c.get('prices') or {}
            eur = float(pr.get('eur') or pr.get('eur_foil') or 0)
            src = 'Scryfall / Cardmarket (EUR)'
            if eur <= 0:
                usd = float(pr.get('usd') or pr.get('usd_foil') or 0)
                if usd > 0:
                    eur = round(usd * usd_eur, 2)
                    src = 'Scryfall (EUR)'
            cards.append(compact_card(
                'MTG', c.get('printed_name') or c.get('name') or '', c.get('set_name') or '',
                c.get('collector_number') or '', rarity=c.get('rarity') or '',
                language=c.get('lang') or 'fr', price=eur if eur > 0 else None,
                source=src if eur > 0 else '', remote_id=c.get('id') or '', provider='scryfall'
            ))
            if len(cards) >= limit:
                break
        url = data.get('next_page') if data.get('has_more') else None
    return cards


def collect_onepiece(limit: int, usd_eur: float):
    rows = fetch_json('https://optcgapi.com/api/allSetCards/', timeout=25)
    cards = []
    for c in (rows if isinstance(rows, list) else []):
        cid = str(c.get('card_set_id') or '').upper()
        if not cid:
            continue
        usd = float(c.get('market_price') or c.get('inventory_price') or 0)
        eur = round(usd * usd_eur, 2) if usd > 0 else None
        nm = str(c.get('card_name') or cid).split(' (')[0].strip()
        cards.append(compact_card(
            'One Piece', nm, c.get('set_name') or '', cid,
            rarity=c.get('rarity') or '', language='en', price=eur,
            source='OPTCG (EUR)' if eur else '', remote_id=cid, provider='optcgapi'
        ))
        if len(cards) >= limit:
            break
    return cards


def collect_lorcana(limit: int, usd_eur: float):
    sets = fetch_json('https://api.lorcast.com/v0/sets', timeout=15)
    cards = []
    for st in (sets.get('results') if isinstance(sets, dict) else []):
        code = str(st.get('code') or '')
        if not code:
            continue
        try:
            data = fetch_json(f'https://api.lorcast.com/v0/cards/search?q=set:{urllib.parse.quote(code)}', timeout=15)
        except Exception:
            continue
        for c in data.get('results') or []:
            pr = c.get('prices') or {}
            usd = float(pr.get('usd') or pr.get('usd_foil') or 0)
            eur = round(usd * usd_eur, 2) if usd > 0 else None
            name = f'{c.get("name")} — {c.get("version")}' if c.get('version') else (c.get('name') or '')
            cards.append(compact_card(
                'Lorcana', name, (c.get('set') or {}).get('name') or st.get('name') or 'Disney Lorcana',
                str(c.get('collector_number') or ''), rarity=c.get('rarity') or '',
                language='fr', price=eur, source='Lorcast (EUR)' if eur else '',
                remote_id=c.get('id') or '', provider='lorcast'
            ))
            if len(cards) >= limit:
                return cards
    return cards


def collect_yugioh(limit: int):
    data = fetch_json('https://db.ygoprodeck.com/api/v7/cardinfo.php?language=fr&num=1000&offset=0', timeout=25)
    cards = []
    for c in (data.get('data') if isinstance(data, dict) else []) or []:
        s0 = (c.get('card_sets') or [{}])[0]
        cp = (c.get('card_prices') or [{}])[0]
        eur = float(cp.get('cardmarket_price') or 0) or None
        cards.append(compact_card(
            'Yu-Gi-Oh!', c.get('name') or '', s0.get('set_name') or 'Yu-Gi-Oh! TCG',
            s0.get('set_code') or str(c.get('id') or ''), rarity=s0.get('set_rarity') or '',
            language='fr', price=eur, source='Cardmarket (EUR)' if eur else '',
            remote_id=str(c.get('id') or ''), provider='ygoprodeck'
        ))
        if len(cards) >= limit:
            break
    return cards


def collect_digimon(limit: int):
    rows = fetch_json('https://digimoncard.io/api-public/getAllCards.php?sort=name&series=Digimon%20Card%20Game&sortdirection=asc', timeout=25)
    cards = []
    for c in (rows if isinstance(rows, list) else []):
        dc = str(c.get('cardnumber') or '').upper()
        if not dc:
            continue
        cards.append(compact_card(
            'Digimon', c.get('name') or dc, 'Digimon Card Game', dc,
            language='en', remote_id=dc, provider='digimoncard'
        ))
        if len(cards) >= limit:
            break
    return cards


def main():
    ap = argparse.ArgumentParser(description='Construit le catalogue hors-ligne Local-First V5 pour IndexedDB / R2.')
    ap.add_argument('--universes', nargs='+', default=['Pokemon', 'MTG', 'OnePiece', 'Lorcana', 'YuGiOh', 'Digimon'],
                    choices=['Pokemon', 'MTG', 'OnePiece', 'Lorcana', 'YuGiOh', 'Digimon'])
    ap.add_argument('--limit-per-universe', type=int, default=1500)
    ap.add_argument('--dry-run-local', action='store_true', help='Valide le pipeline localement sans appel réseau.')
    args = ap.parse_args()

    all_cards = []
    if args.dry_run_local:
        all_cards = [
            compact_card('Pokemon', 'Dracaufeu ex', 'Écarlate et Violet — 151', '199/165', 'SIR', 'fr', 185.0, 'Cardmarket (EUR)', 'sv03.5-199', 'tcgdex'),
            compact_card('MTG', "L'Anneau Unique", 'Le Seigneur des Anneaux : récits de la Terre du Milieu', '246', 'mythic', 'fr', 62.0, 'Scryfall / Cardmarket (EUR)', 'ltr-246', 'scryfall'),
            compact_card('One Piece', 'Monkey.D.Luffy', 'Awakening of the New Era', 'OP05-119', 'SEC', 'en', 28.5, 'OPTCG (EUR)', 'OP05-119', 'optcgapi'),
        ]
    else:
        usd_eur = get_usd_to_eur()
        collectors = {
            'Pokemon': lambda: collect_pokemon(args.limit_per_universe),
            'MTG': lambda: collect_mtg(args.limit_per_universe, usd_eur),
            'OnePiece': lambda: collect_onepiece(args.limit_per_universe, usd_eur),
            'Lorcana': lambda: collect_lorcana(args.limit_per_universe, usd_eur),
            'YuGiOh': lambda: collect_yugioh(args.limit_per_universe),
            'Digimon': lambda: collect_digimon(args.limit_per_universe),
        }
        for u in args.universes:
            try:
                rows = collectors[u]()
                print(f'  {u:10s}: {len(rows):5d} cartes collectées')
                all_cards.extend(rows)
            except Exception as exc:
                print(f'  {u:10s}: erreur ({exc})', file=sys.stderr)

    # Déduplication stricte (tcg | nom | numéro | langue)
    dedup = []
    seen = set()
    by_universe = {}
    for c in all_cards:
        if not c.get('full_name'):
            continue
        k = (c['tcg'], c['full_name'].lower(), c['card_num'].lower(), c['language'])
        if k in seen:
            continue
        seen.add(k)
        dedup.append(c)
        by_universe[c['tcg']] = by_universe.get(c['tcg'], 0) + 1

    now_utc = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    ver = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d')
    payload = {
        'version': f'v5-{ver}',
        'generated_at_utc': now_utc,
        'count': len(dedup),
        'by_universe': by_universe,
        'cards': dedup,
    }

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    raw_bytes = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    json_path = OUT_DIR / 'offline_catalog_v1.json'
    gz_path = OUT_DIR / 'offline_catalog_v1.json.gz'
    man_path = OUT_DIR / 'manifest.json'

    json_path.write_bytes(raw_bytes)
    with gzip.open(gz_path, 'wb', compresslevel=9) as gzf:
        gzf.write(raw_bytes)

    manifest = {
        'version': payload['version'],
        'generated_at_utc': now_utc,
        'count': len(dedup),
        'by_universe': by_universe,
        'bytes_json': len(raw_bytes),
        'bytes_gzip': gz_path.stat().st_size,
        'sha256_json': hashlib.sha256(raw_bytes).hexdigest(),
    }
    man_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'OK : {len(dedup)} cartes -> {json_path.name} ({len(raw_bytes):,} o) | gzip ({gz_path.stat().st_size:,} o)')


if __name__ == '__main__':
    main()