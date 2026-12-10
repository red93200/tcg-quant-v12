# -*- coding: utf-8 -*-
"""
build_market_snapshot.py — Construit le snapshot de prix MESURÉS multi-sources.

Sources permissives (pas de clé requise) :
  - Pokémon  : TCGdex v2 (redistribue les prix Cardmarket EUR, licence ouverte)
  - MTG      : Scryfall (prix EUR/USD quotidiens)
  - Yu-Gi-Oh : YGOPRODeck (cardmarket_price EUR + tcgplayer_price USD)

Entrée  : mobile_store/www/catalog_snapshot_store.json (cartes curées de l'app)
Sortie  : market_snapshot/measured_snapshot.json
Cache   : tools/market_cache/ (TTL 20h — le batch quotidien ne retélécharge pas 2×)

Usage :
  python -B tools/build_market_snapshot.py [--limit N] [--only pokemon|mtg|ygo] [--verbose]
"""
import json, sys, time, unicodedata, re, urllib.request, urllib.error, hashlib
from pathlib import Path
from datetime import datetime, timezone, timedelta

sys.stdout.reconfigure(encoding='utf-8')

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / 'tools' / 'market_cache'
OUT_DIR = ROOT / 'market_snapshot'
SNAPSHOT_SRC = ROOT / 'mobile_store' / 'www' / 'catalog_snapshot_store.json'
UA = {'User-Agent': 'TCGQuant/1.0 (snapshot builder; contact@tcg-quant.app)', 'Accept': 'application/json'}
CACHE_TTL_H = 20
PER_REQ_DELAY = 0.12  # politesse — 8 req/s max

CACHE_DIR.mkdir(parents=True, exist_ok=True)
OUT_DIR.mkdir(parents=True, exist_ok=True)

_last_req = [0.0]


def norm(s):
    s = unicodedata.normalize('NFKD', str(s or ''))
    s = ''.join(c for c in s if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()


RARITY_WORDS = re.compile(
    r'rare|foil|art|numbered|serial|borderless|extended|illustration|sp[ée]cial|ghost|starlight|'
    r'quarter|century|surge|alt\b|full|promo|pattern|new art|holo|reverse|etched|showcase|retro|serial', re.I)


def en_name(full):
    """Extrait le nom anglais entre parenthèses si présent et non-rareté, sinon le nom de base."""
    full = str(full or '')
    m = re.search(r'\(([^()]+)\)\s*$', full)
    if m and not RARITY_WORDS.search(m.group(1)):
        return m.group(1).strip()
    return base_name(full)


def base_name(full):
    """Nom nu : sans parenthèses (raretés/descriptions) ni suffixe ' - 214/167' / ' - XY123'."""
    s = re.sub(r'\s*\([^()]*\)', '', str(full or ''))
    s = re.sub(r'\s+-\s*(?:[A-Z]{1,5}\s*)?\d{1,4}(?:\s*/\s*\d{1,4})?\s*$', '', s)
    return s.strip()


def name_candidates(full):
    """Toutes les formes de nom à essayer, de la plus précise à la plus large."""
    out = []
    for nm in (en_name(full), base_name(full)):
        if nm and nm not in out:
            out.append(nm)
    return out


def num_parts(card_num):
    """'199/165' -> ('199', 199) ; 'LTR #246' -> ('246', 246) ; 'LOB-FR001' -> ('001', 1)"""
    s = str(card_num or '')
    m = re.match(r'\s*0*(\d+)\s*/\s*\d+', s)
    if m:
        return m.group(1), int(m.group(1))
    m = re.search(r'#\s*0*(\d+)', s)
    if m:
        return m.group(1), int(m.group(1))
    m = re.search(r'0*(\d{1,4})\s*$', s)
    if m:
        return m.group(1), int(m.group(1))
    return None, None


def fetch_json(url, cache_key=None, timeout=30):
    """GET JSON avec cache disque TTL + throttle poli."""
    if cache_key is None:
        cache_key = hashlib.sha256(url.encode()).hexdigest()[:24]
    cf = CACHE_DIR / (cache_key + '.json')
    if cf.exists():
        try:
            age = time.time() - cf.stat().st_mtime
            if age < CACHE_TTL_H * 3600:
                return json.loads(cf.read_text(encoding='utf-8')), True
        except Exception:
            pass
    dt = time.time() - _last_req[0]
    if dt < PER_REQ_DELAY:
        time.sleep(PER_REQ_DELAY - dt)
    req = urllib.request.Request(url, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.loads(r.read())
    except urllib.error.HTTPError as e:
        data = {'__http_error__': e.code}
    except Exception as e:
        data = {'__error__': str(e)[:200]}
    _last_req[0] = time.time()
    try:
        # ne pas cacher les erreurs (retry au prochain run)
        if '__error__' not in data and '__http_error__' not in data:
            cf.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
    except Exception:
        pass
    return data, False


# ---------------- Pokémon via TCGdex ----------------

def fetch_pokemon(card):
    names_try = name_candidates(card['full_name'])
    num_str, num_int = num_parts(card.get('card_num'))
    data = None
    for nm in names_try:
        for lang in ('en', 'fr'):
            q = urllib.request.quote(f'name=eq:{nm}', safe='=:')
            data, _ = fetch_json(f'https://api.tcgdex.net/v2/{lang}/cards?{q}')
            if isinstance(data, list) and data:
                break
            q2 = urllib.request.quote(f'name=like:{nm}', safe='=:')
            data, _ = fetch_json(f'https://api.tcgdex.net/v2/{lang}/cards?{q2}')
            if isinstance(data, list) and data:
                break
        if isinstance(data, list) and data:
            break
    if not isinstance(data, list) or not data:
        return None, 'no_candidate'
    cands = data
    # filtre par numéro si dispo (localId = numéro dans le set)
    best = None
    if num_int is not None:
        for c in cands:
            lid = str(c.get('localId') or '').lstrip('0')
            if lid and lid == str(num_int):
                best = c
                break
    if best is None:
        best = cands[0]
    detail, _ = fetch_json(f"https://api.tcgdex.net/v2/en/cards/{best['id']}")
    if not isinstance(detail, dict) or '__error__' in detail or '__http_error__' in detail:
        return None, 'detail_error'
    pricing = (detail.get('pricing') or {}).get('cardmarket') or {}
    if not pricing:
        return None, 'no_pricing'
    finish = str(card.get('finish') or '').lower()
    use_holo = finish in ('holo', 'foil', 'reverse') and (pricing.get('trend-holo') or pricing.get('avg-holo'))
    trend = pricing.get('trend-holo') if use_holo else pricing.get('trend')
    if trend in (None, 0):
        trend = pricing.get('avg-holo') if use_holo else pricing.get('avg')
    if not trend:
        return None, 'no_price'
    return {
        'price_eur': round(float(trend), 2),
        'avg1': pricing.get('avg1-holo') if use_holo else pricing.get('avg1'),
        'avg7': pricing.get('avg7-holo') if use_holo else pricing.get('avg7'),
        'avg30': pricing.get('avg30-holo') if use_holo else pricing.get('avg30'),
        'measured_at': str(pricing.get('updated') or '')[:10],
        'source': 'TCGdex (Cardmarket EUR)',
        'match': f"tcgdex:{detail.get('id')}",
        'confidence': 'exact_num' if (num_int is not None and str(best.get('localId') or '').lstrip('0') == str(num_int)) else 'name_only',
    }, None


# ---------------- MTG via Scryfall ----------------

def fetch_mtg(card):
    name_en = en_name(card['full_name'])
    num_str, num_int = num_parts(card.get('card_num'))
    mset = re.search(r'\(([A-Za-z0-9]{2,5})\)\s*$', str(card.get('set_name') or ''))
    detail = None
    if mset and num_int is not None:
        scry_set = mset.group(1).lower()
        detail, _ = fetch_json(f'https://api.scryfall.com/cards/{scry_set}/{num_int}')
        if isinstance(detail, dict) and (detail.get('__http_error__') or detail.get('object') == 'error'):
            detail = None
    if detail is None:
        for nm in name_candidates(card['full_name']):
            q = urllib.request.quote(nm)
            detail, _ = fetch_json(f'https://api.scryfall.com/cards/named?exact={q}')
            if isinstance(detail, dict) and not detail.get('__http_error__') and detail.get('object') != 'error':
                break
            detail, _ = fetch_json(f'https://api.scryfall.com/cards/named?fuzzy={q}')
            if isinstance(detail, dict) and not detail.get('__http_error__') and detail.get('object') != 'error':
                break
            detail = None
    # Variantes (extended art / surge foil…) : même nom, autre numéro collector — chercher toutes les impressions
    if detail is not None and num_int is not None and str(detail.get('collector_number')) != str(num_int):
        nm0 = base_name(card['full_name'])
        q = urllib.request.quote(f'!"{nm0}"')
        res, _ = fetch_json(f'https://api.scryfall.com/cards/search?q={q}&unique=prints')
        for c in (res.get('data') or []) if isinstance(res, dict) else []:
            if str(c.get('collector_number')) == str(num_int):
                detail = c
                break
    if not isinstance(detail, dict) or detail.get('object') == 'error' or '__http_error__' in detail or not detail.get('prices'):
        return None, 'not_found'
    prices = detail['prices']
    finish = str(card.get('finish') or '').lower()
    use_foil = finish in ('holo', 'foil')
    raw = prices.get('eur_foil') if use_foil else prices.get('eur')
    if raw is None:
        raw = prices.get('eur') or prices.get('eur_foil') or prices.get('usd_foil' if use_foil else 'usd')
    if raw is None:
        return None, 'no_price'
    eur = None
    try:
        eur = float(raw)
    except Exception:
        pass
    if eur is None:
        return None, 'price_parse'
    # si le prix retenu est en USD (pas d'EUR dispo), conversion à faire côté agrégateur
    currency = 'EUR' if (prices.get('eur') or prices.get('eur_foil')) else 'USD'
    return {
        'price_eur': round(eur, 2) if currency == 'EUR' else None,
        'price_usd': round(eur, 2) if currency == 'USD' else None,
        'avg1': None, 'avg7': None, 'avg30': None,
        'measured_at': datetime.now(timezone.utc).strftime('%Y-%m-%d'),
        'source': 'Scryfall',
        'match': f"scryfall:{detail.get('set')}:{detail.get('collector_number')}",
        'confidence': 'exact_num' if (num_int is not None and str(detail.get('collector_number')) == str(num_int)) else 'name_only',
    }, None


# ---------------- Yu-Gi-Oh via YGOPRODeck ----------------

def fetch_ygo(card):
    cards = None
    for nm in name_candidates(card['full_name']):
        q = urllib.request.quote(nm)
        data, _ = fetch_json(f'https://db.ygoprodeck.com/api/v7/cardinfo.php?name={q}')
        cards = data.get('data') if isinstance(data, dict) else None
        if cards:
            break
        q2 = urllib.request.quote(nm)
        data, _ = fetch_json(f'https://db.ygoprodeck.com/api/v7/cardinfo.php?fname={q2}')
        cards = data.get('data') if isinstance(data, dict) else None
        if cards:
            break
    if not cards:
        return None, 'not_found'
    c = cards[0]
    prices = (c.get('card_prices') or [{}])[0]
    cm = prices.get('cardmarket_price')
    tp = prices.get('tcgplayer_price')
    out = {
        'avg1': None, 'avg7': None, 'avg30': None,
        'measured_at': datetime.now(timezone.utc).strftime('%Y-%m-%d'),
        'source': 'YGOPRODeck (Cardmarket)',
        'match': f"ygoprodeck:{c.get('id')}",
        'confidence': 'name_only',
    }
    # affine par set si le code correspond (BLTR-FR118 -> BLTR-EN118, suffixe numérique + préfixe set)
    want = str(card.get('card_num') or '').upper().replace('-FR', '-EN').replace('FR0', 'EN0')
    mw = re.match(r'([A-Z]{2,5})-[A-Z]{0,2}(\d+)', want)
    wprefix, wnum = (mw.group(1), str(int(mw.group(2)))) if mw else (None, None)
    set_matched = False
    for s in (c.get('card_sets') or []):
        code = str(s.get('set_code') or '').upper()
        mc = re.match(r'([A-Z]{2,5})-[A-Z]{0,2}(\d+)', code)
        exact = bool(want) and code == want
        loose = bool(mc and wprefix) and mc.group(1) == wprefix and str(int(mc.group(2))) == wnum
        if exact or loose:
            set_matched = True
            try:
                sp = float(s.get('set_price') or 0)
            except Exception:
                sp = 0
            if sp > 0:
                out['price_usd'] = round(sp, 2)  # set_price est TCGplayer USD
                out['confidence'] = 'exact_num'
            break
    # Impression exacte identifiée mais sans prix (0) : ne surtout pas retomber sur le prix plancher
    if set_matched and 'price_usd' not in out:
        return None, 'exact_printing_unpriced'
    # YGO : le prix cardmarket/tcgplayer au niveau carte est le PLANCHER toutes impressions confondues
    # (0,02 € pour un Blue-Eyes classique) — trompeur sans correspondance d'impression exacte.
    if 'price_usd' not in out:
        return None, 'ygo_floor_price_untrusted'
    return out, None


FETCHERS = {
    'pokemon': ('Pokemon', fetch_pokemon),
    'mtg': ('MTG', fetch_mtg),
    'ygo': ('Yu-Gi-Oh!', fetch_ygo),
}


def main():
    args = sys.argv[1:]
    limit = None
    only = None
    verbose = '--verbose' in args
    for i, a in enumerate(args):
        if a == '--limit' and i + 1 < len(args):
            limit = int(args[i + 1])
        if a == '--only':
            only = args[i + 1].lower() if i + 1 < len(args) else None

    snap = json.loads(SNAPSHOT_SRC.read_text(encoding='utf-8'))
    cards = snap.get('cards') or []
    targets = []
    for key, (tcg_name, fn) in FETCHERS.items():
        if only and key != only:
            continue
        targets += [(key, c) for c in cards if c.get('tcg') == tcg_name]
    if limit:
        targets = targets[:limit]
    print(f'Cibles : {len(targets)} cartes à mesurer')

    # FX USD -> EUR (BCE via frankfurter, sans clé)
    fx, _ = fetch_json('https://api.frankfurter.app/latest?from=USD&to=EUR', cache_key='fx_usd_eur', timeout=15)
    usd_eur = (fx.get('rates') or {}).get('EUR') or 0.92
    fx_date = fx.get('date')
    print(f'FX USD->EUR : {usd_eur} ({fx_date})')

    items = []
    misses = {}
    t0 = time.time()
    for idx, (key, card) in enumerate(targets):
        fn = FETCHERS[key][1]
        try:
            res, err = fn(card)
        except Exception as e:
            res, err = None, f'exc:{repr(e)[:80]}'
        if res:
            price_eur = res.get('price_eur')
            # Impression exacte identifiée : son prix précis (même en USD converti) prime sur le
            # prix plancher multi-impressions de cardmarket_price (sinon Blue-Eyes afficherait 0,02 €).
            if res.get('confidence') == 'exact_num' and res.get('price_usd') is not None:
                price_eur = round(res['price_usd'] * usd_eur, 2)
            elif price_eur is None and res.get('price_usd') is not None:
                price_eur = round(res['price_usd'] * usd_eur, 2)
            if price_eur:
                items.append({
                    'tcg': card.get('tcg'),
                    'full_name': card.get('full_name'),
                    'set_name': card.get('set_name'),
                    'card_num': card.get('card_num'),
                    'rarity': card.get('rarity'),
                    'finish': card.get('finish'),
                    'language': card.get('language'),
                    'product_kind': card.get('product_kind'),
                    'price_eur': price_eur,
                    'avg1': res.get('avg1'),
                    'avg7': res.get('avg7'),
                    'avg30': res.get('avg30'),
                    'measured_at': res.get('measured_at'),
                    'source': res.get('source'),
                    'match': res.get('match'),
                    'confidence': res.get('confidence'),
                })
                if verbose:
                    print(f"  ok {card.get('tcg')} | {card.get('full_name')[:40]} -> {price_eur} EUR ({res.get('confidence')})")
            else:
                misses[card.get('full_name')] = 'no_eur'
        else:
            misses[card.get('full_name')] = err or 'unknown'
        if (idx + 1) % 50 == 0:
            print(f'  … {idx + 1}/{len(targets)} — {len(items)} mesurées ({time.time() - t0:.0f}s)')

    # Honnêteté : une impression spéciale (Starlight/QCSR/Ghost/Extended Art…) matchée par nom seul
    # recevrait le prix de l'impression de base — trompeur. On ne publie pas ces prix-là.
    SPECIAL_PRINT = re.compile(
        r'\b(starlight|ghost rare|quarter century|secret rare|surge foil|extended art|borderless|'
        r'serial numbered|alt art|full art|illustration|sp[ée]ciale|master ball|new art)\b', re.I)
    dropped = [it for it in items if it['confidence'] == 'name_only' and SPECIAL_PRINT.search(str(it.get('full_name') or ''))]
    if dropped:
        print(f"Honnêteté : {len(dropped)} prix d'impressions spéciales non publiés (impression exacte non identifiée)")
        items = [it for it in items if not (it['confidence'] == 'name_only' and SPECIAL_PRINT.search(str(it.get('full_name') or '')))]

    payload = {
        'version': 'measured-v1',
        'generated_at_utc': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'fx': {'USD_EUR': usd_eur, 'fx_date': fx_date},
        'sources': {
            'Pokemon': 'TCGdex v2 — prix Cardmarket redistribués (licence ouverte)',
            'MTG': 'Scryfall — prix quotidiens',
            'Yu-Gi-Oh!': 'YGOPRODeck — prix Cardmarket/TCGplayer',
        },
        'coverage': {
            'targets': len(targets),
            'measured': len(items),
            'pct': round(100.0 * len(items) / max(1, len(targets)), 1),
        },
        'items': items,
    }
    out = OUT_DIR / 'measured_snapshot.json'
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f"\nÉcrit : {out} — {len(items)}/{len(targets)} mesurées ({payload['coverage']['pct']} %)")
    by_conf = {}
    for it in items:
        by_conf[it['confidence']] = by_conf.get(it['confidence'], 0) + 1
    print('Confiance :', by_conf)
    if misses:
        print(f'Manquées : {len(misses)} — exemples :')
        for k, v in list(misses.items())[:8]:
            print(f'  - {str(k)[:60]} : {v}')


if __name__ == '__main__':
    main()
