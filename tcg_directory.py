"""TCG Collection V11.5 — Module tcg_directory.py
Connecteurs API multi-sources et résolveur de visuels multi-CDN :
- TCGdex (FR/EN), Scryfall (MTG), YGOPRODeck (Yu-Gi-Oh!), Lorcast (Lorcana), TickerMint (TCGplayer)
- Guide officiel Cardmarket S3 (EUR) avec verrou dédié, LRU borné (max 2 guides en RAM) et écriture atomique
- Taux de change BCE (Frankfurter) avec repli prioritaire sur fx_rates SQLite avant constante fixe
- Zéro scraping HTML (pokevalue_quote supprimé) et User-Agent applicatif explicite
"""
from collections import OrderedDict
import hashlib
import json
import os
import re
import sqlite3
import threading
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urlparse
from urllib.request import Request, urlopen

from tcg_store import (
    LRUCache, SEALED_TERMS, UNIVERSE_CATALOG,
    has_term, money, norm, now, smart_match
)

# Mode commercial activé : n'utilise que les API JSON structurées et bannit tout scraping HTML
COMMERCIAL_SAFE_MODE = True
USER_AGENT = 'TCGQuant/12.5 (mailto:contact@tcg-quant.app; +https://tcg-quant.app)'


class Directory:
    USER_AGENT = USER_AGENT
    CM_GUIDE_MAX_RAM = 2

    def __init__(self, base, store_safe_mode=False):
        self.base = Path(base)
        self.store_safe_mode = bool(store_safe_mode)
        self.cache = LRUCache(max_size=300)
        self.lock = threading.Lock()
        self._cm_lock = threading.RLock()
        self._cm_guides = OrderedDict()
        self.next_request = {}
        self.last_fx_is_fallback = False
        self.last_fx = None
        self._fx_multi_cache = None
        self._fx_multi_at = 0.0
        self._store_snapshot = None

    def load_store_snapshot(self):
        """Charge un snapshot catalogue CDN/Store local (`catalog_snapshot_store.json`) si présent."""
        if self._store_snapshot is not None:
            return self._store_snapshot
        candidates = (
            self.base / 'catalog_snapshot_store.json',
            Path(__file__).resolve().parent / 'mobile_store' / 'www' / 'catalog_snapshot_store.json',
        )
        for p in candidates:
            if p.is_file():
                try:
                    data = json.loads(p.read_text(encoding='utf-8'))
                    if isinstance(data, dict) and isinstance(data.get('cards'), list):
                        self._store_snapshot = data
                        return data
                except Exception:
                    pass
        return {'version': 'v12.4-store-snapshot', 'cards': []}

    def export_store_snapshot(self, dest_path, include_external_images=False):
        """Génère un snapshot catalogue Store-safe statique sans hotlink CDN tiers ni scraping."""
        cards = []
        for idx, (game, rows) in enumerate(UNIVERSE_CATALOG.items()):
            for j, item in enumerate(rows):
                entry = dict(item)
                entry['tcg'] = entry.get('tcg') or game
                entry['snapshot_id'] = f'snap_{idx}_{j}'
                if include_external_images:
                    entry['image_urls'] = self.image_candidates(entry)
                else:
                    # Mode Play Store « Zéro Hotlink » : fiches SVG originales + photos scannées par l'utilisateur.
                    entry['img'] = ''
                    entry['image_url'] = ''
                    entry['image_urls'] = []
                    entry['image_mode'] = 'local_svg_and_user_scans'
                cards.append(entry)
        payload = {
            'version': 'v12.5-store-snapshot',
            'generated_at': now(),
            'price_basis': 'curated_static_catalog_not_live_market',
            'prices_frozen': True,
            'mode': 'store_zero_hotlink_safe' if not include_external_images else 'cdn_store_safe',
            'image_policy': 'local_svg_and_user_scans_only' if not include_external_images else 'external_cdn',
            'cards_count': len(cards),
            'cards': cards,
        }
        out = Path(dest_path)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
        return payload

    def get(self, url, params=None, fresh=False):
        if params:
            url += '?' + urlencode(params)
        host = urlparse(url).netloc
        is_cm_guide = (host == 'downloads.s3.cardmarket.com')
        key = hashlib.sha256(url.encode()).hexdigest()
        cachefile = self.base / 'cache' / f'{key}.json'
        if not is_cm_guide:
            with self.lock:
                cached = self.cache.get(key)
            if not cached:
                try:
                    cached = json.loads(cachefile.read_text(encoding='utf-8'))
                except Exception:
                    pass
            if cached and ((time.time() - cached.get('at', 0) < 45) or (not fresh and time.time() - cached.get('at', 0) < 3600)):
                return cached['data']
        with self.lock:
            start = max(time.monotonic(), self.next_request.get(host, 0))
            self.next_request[host] = start + (0.55 if host == 'api.tickermint.cards' else 0.18)
        time.sleep(max(0, start - time.monotonic()))
        req = Request(url, headers={'User-Agent': USER_AGENT, 'Accept': 'application/json'})
        try:
            with urlopen(req, timeout=12 if is_cm_guide else 8) as r:
                data = json.loads(r.read(64_000_000 if is_cm_guide else 8_000_000))
        except HTTPError as e:
            if e.code in (400, 404):
                return {}
            raise RuntimeError(f'HTTP {e.code}') from e
        except Exception as e:
            raise RuntimeError('Source indisponible.') from e
        if not is_cm_guide:
            rec = {'at': time.time(), 'data': data}
            with self.lock:
                self.cache[key] = rec
            try:
                cachefile.parent.mkdir(parents=True, exist_ok=True)
                cachefile.write_text(json.dumps(rec), encoding='utf-8')
            except Exception:
                pass
        return data

    @staticmethod
    def pokevalue_url(c):
        """Construit uniquement un lien externe de navigation (aucune requête ni scraping)."""
        if c.get('tcg') != 'Pokemon' or norm(c.get('language') or 'fr') != 'fr':
            return None
        m = re.search(r'(\d+)', str(c.get('card_num', '')).split('/')[0])
        if not m:
            return None
        clean_name = re.sub(r'\([^)]*\)', '', str(c.get('full_name', ''))).strip()
        slug = lambda v: re.sub(r'[^a-z0-9]+', '-', norm(v)).strip('-')
        return 'https://www.pokevalue.fr/carte-pokemon/' + slug(c.get('set_name', '')) + '/' + slug(clean_name) + '-' + m.group(1).zfill(3)

    def catalog_build_stamp(self):
        """Vraie date de publication des exports TCGCSV."""
        url = 'https://tcgcsv.com/last-updated.txt'
        req = Request(url, headers={'User-Agent': USER_AGENT, 'Accept': 'text/plain'})
        with urlopen(req, timeout=10) as res:
            stamp = res.read(500).decode('utf-8', 'replace').strip()
        if not re.match(r'^\d{4}-\d{2}-\d{2}', stamp):
            raise ValueError('Date de publication TCGCSV illisible')
        return stamp

    def catalog_get(self, path, fresh=False):
        folder = self.base / 'catalogue'
        folder.mkdir(exist_ok=True)
        file = folder / (hashlib.sha256(path.encode()).hexdigest() + '.json')
        try:
            cached = json.loads(file.read_text(encoding='utf-8'))
            if not fresh and time.time() - cached.get('at', 0) < 86400:
                return cached['data']
        except Exception:
            pass
        data = self.get('https://tcgcsv.com/tcgplayer/' + path, fresh=fresh)
        if not isinstance(data, dict) or not data.get('success'):
            raise ValueError('Catalogue indisponible')
        try:
            file.write_text(json.dumps(dict(at=time.time(), data=data)), encoding='utf-8')
        except Exception:
            pass
        return data

    def catalog_groups(self, universe, fresh=False):
        groups = []
        for game, cat in [('Pokemon', 3), ('Yu-Gi-Oh!', 2), ('One Piece', 68), ('Lorcana', 71), ('MTG', 1), ('Flesh and Blood', 62), ('Digimon', 63), ('Star Wars', 79), ('Dragon Ball', 80), ('Dragon Ball', 27), ('MLP', 38), ('Riftbound', 89)]:
            if universe not in ('Global', game):
                continue
            try:
                for g in self.catalog_get(f'{cat}/groups', fresh=fresh).get('results', []):
                    if (g.get('publishedOn') or '')[:10] <= now()[:10]:
                        groups.append(dict(game=game, category=cat, group=g))
            except Exception:
                continue
        for game, rows in UNIVERSE_CATALOG.items():
            if universe not in ('Global', game):
                continue
            if any(x['game'] == game for x in groups):
                continue
            seen_sets = {}
            for item in rows:
                sname = item.get('set_name') or game
                if sname not in seen_sets:
                    seen_sets[sname] = dict(
                        game=game,
                        category='local',
                        group=dict(
                            groupId=f'local:{game}:{sname}',
                            name=sname,
                            publishedOn=(item.get('published_on') or '2024-01-01')[:10]
                        )
                    )
            groups.extend(seen_sets.values())
        return sorted(groups, key=lambda x: x['group'].get('publishedOn') or '', reverse=True)

    def catalog_cards(self, entry, kind, fresh=False):
        g = entry['group']
        if entry['category'] == 'local':
            cards = []
            for idx, raw in enumerate(UNIVERSE_CATALOG.get(entry['game'], [])):
                if (raw.get('set_name') or entry['game']) != g.get('name'):
                    continue
                pk = 'sealed' if raw.get('product_kind') == 'sealed' else 'card'
                if kind != 'all' and kind != pk:
                    continue
                c = dict(raw)
                c['tcg'] = entry['game']
                c['id'] = c.get('id') or f"loc:{entry['game']}:{idx}:{c.get('card_num', '')}"
                c['image_urls'] = self.image_candidates(c)
                cards.append(c)
            return cards
        base = f"{entry['category']}/{g['groupId']}"
        prods = (self.catalog_get(base + '/products', fresh=True) if fresh else self.catalog_get(base + '/products')).get('results', [])
        prices = (self.catalog_get(base + '/prices', fresh=True) if fresh else self.catalog_get(base + '/prices')).get('results', [])
        by_id = {}
        for q in prices:
            by_id.setdefault(q['productId'], []).append(q)
        cards = []
        pub_date = (g.get('publishedOn') or '')[:10]
        for raw in prods:
            if (raw.get('presaleInfo') or {}).get('isPresale'):
                continue
            ext = {x['name']: x['value'] for x in raw.get('extendedData', [])}
            num = ext.get('Number') or ext.get('Card Number')
            sealed = has_term(norm(raw.get('name', '')), SEALED_TERMS)
            if not num and not sealed:
                continue
            pk = 'sealed' if sealed and not num else 'card'
            if kind != 'all' and kind != pk:
                continue
            for q in (by_id.get(raw['productId']) or [dict(subTypeName='Standard', marketPrice=None)]):
                mkt_p = q.get('marketPrice')
                c = self.mint_card(
                    dict(
                        product_id=raw['productId'],
                        name=raw['name'],
                        set_name=g['name'],
                        card_number=num or ('Scellé #' + str(raw['productId'])),
                        sub_type_name=q.get('subTypeName'),
                        image_url=raw.get('imageUrl'),
                        rarity=ext.get('Rarity') or ('Produit Scellé' if pk == 'sealed' else '')
                    ),
                    entry['game']
                )
                c.update(
                    product_kind=pk,
                    merchant_url=raw.get('url'),
                    catalog_quote=mkt_p,
                    catalog_low=q.get('lowPrice'),
                    catalog_high=q.get('highPrice'),
                    published_on=pub_date,
                    market_usd=mkt_p,
                    market_date=now()[:10]
                )
                cards.append(c)
        return cards

    def _put_cm_guide_ram(self, gid, guide_obj):
        """Insère un guide Cardmarket parsé dans le LRU dédié (max 2 guides en RAM)."""
        if gid in self._cm_guides:
            self._cm_guides.move_to_end(gid)
        self._cm_guides[gid] = guide_obj
        while len(self._cm_guides) > self.CM_GUIDE_MAX_RAM:
            self._cm_guides.popitem(last=False)

    def cardmarket_quote(self, game, product_id, finish):
        gid = {'Pokemon': 6, 'MTG': 1, 'Yu-Gi-Oh!': 3, 'One Piece': 18, 'Lorcana': 19}.get(game)
        if not gid or not str(product_id).isdigit():
            raise ValueError('ID Cardmarket invalide.')
        folder = self.base / 'cardmarket'
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f'{gid}.json'

        with self._cm_lock:
            now_ts = time.time()
            cached = self._cm_guides.get(gid)
            if cached and (now_ts - cached.get('at', 0) < 86400):
                self._cm_guides.move_to_end(gid)
            else:
                cached = None
                try:
                    disk_obj = json.loads(path.read_text(encoding='utf-8'))
                    if isinstance(disk_obj, dict) and isinstance(disk_obj.get('prices'), dict) and (now_ts - disk_obj.get('at', 0) < 86400):
                        cached = disk_obj
                except Exception:
                    cached = None

                if not cached:
                    payload = self.get(
                        f'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_{gid}.json',
                        fresh=True
                    )
                    cached = dict(
                        at=time.time(),
                        date=payload.get('createdAt'),
                        prices={
                            str(x['idProduct']): x
                            for x in payload.get('priceGuides', [])
                            if isinstance(x, dict) and 'idProduct' in x
                        }
                    )
                    tmp_path = folder / f'{gid}.{os.getpid()}.{threading.get_ident()}.tmp'
                    try:
                        tmp_path.write_text(json.dumps(cached), encoding='utf-8')
                        os.replace(tmp_path, path)
                    finally:
                        if tmp_path.exists():
                            try:
                                tmp_path.unlink()
                            except OSError:
                                pass
                self._put_cm_guide_ram(gid, cached)

            q = cached['prices'].get(str(product_id))

        if not q:
            raise ValueError('Absent du guide Cardmarket.')
        suf = '-foil' if game not in ('One Piece', 'Yu-Gi-Oh!') and finish in ('foil', 'holo', 'Holofoil', 'Foil') else ''
        return dict(
            provider='Cardmarket · guide officiel', market='Cardmarket', currency='EUR',
            price=q.get('trend' + suf), date=cached['date'], independent=True,
            product_id=str(product_id), avg1=q.get('avg1' + suf),
            avg7=q.get('avg7' + suf), avg30=q.get('avg30' + suf), low=q.get('low' + suf)
        )

    def _latest_db_fx_rate(self):
        """Lit en repli le dernier taux enregistré dans pokemon_market.sqlite3 (table fx_rates)."""
        db_file = self.base / 'pokemon_market.sqlite3'
        if not db_file.is_file():
            return None
        conn = None
        try:
            conn = sqlite3.connect(str(db_file), timeout=5)
            row = conn.execute('SELECT day, rate_eur, source FROM fx_rates ORDER BY day DESC LIMIT 1').fetchone()
            if not row:
                return None
            day_s, rate_v, src = row
            r = float(rate_v)
            if 0 < r < 2:
                return dict(
                    rate=r,
                    date=str(day_s)[:10],
                    source=f"{src} (cache fx_rates {str(day_s)[:10]})",
                    is_fallback=True,
                    from_fx_rates=True
                )
        except Exception:
            return None
        finally:
            if conn is not None:
                conn.close()
        return None

    def euro_rate(self):
        try:
            d = self.get('https://api.frankfurter.dev/v1/latest', dict(base='USD', symbols='EUR'))
            fx = dict(rate=float(d['rates']['EUR']), date=d.get('date', now()[:10]), source='BCE', is_fallback=False)
            self.last_fx_is_fallback = False
            self.last_fx = fx
            return fx
        except Exception:
            self.last_fx_is_fallback = True
            cached = self._latest_db_fx_rate()
            if cached is not None:
                self.last_fx = cached
                return cached
            fx = dict(rate=0.92, date='2026-01-01', source='Repli hors-ligne (0.92)', is_fallback=True, from_fx_rates=False)
            self.last_fx = fx
            return fx

    def usd_to_eur(self, amount=None, as_tuple=False):
        """Retourne le taux USD→EUR (ou convertit `amount` si fourni) tout en mettant à jour `self.last_fx_is_fallback`."""
        fx = self.euro_rate()
        rate = float(fx['rate'])
        out_val = rate if amount is None else round(float(amount) * rate, 2)
        if as_tuple:
            return out_val, self.last_fx_is_fallback
        return out_val

    def fx_rates_eur_base(self, fresh=False):
        """Retourne les taux de change base EUR vers EUR, USD, GBP, CHF (BCE/Frankfurter ou repli hors-ligne)."""
        now_ts = time.time()
        if not fresh and self._fx_multi_cache and (now_ts - self._fx_multi_at < 3600):
            return dict(self._fx_multi_cache, rates=dict(self._fx_multi_cache['rates']))
        try:
            d = self.get('https://api.frankfurter.dev/v1/latest', dict(base='EUR', symbols='USD,GBP,CHF'), fresh=fresh)
            raw_rates = d.get('rates') if isinstance(d, dict) else None
            if not isinstance(raw_rates, dict) or not raw_rates.get('USD'):
                raise ValueError('Taux multi-devises BCE incomplets')
            rates = dict(
                EUR=1.0,
                USD=round(float(raw_rates['USD']), 4),
                GBP=round(float(raw_rates.get('GBP') or 0.855), 4),
                CHF=round(float(raw_rates.get('CHF') or 0.945), 4)
            )
            res = dict(
                base='EUR',
                rates=rates,
                date=str(d.get('date') or now()[:10])[:10],
                source='BCE',
                is_fallback=False
            )
            self._fx_multi_cache = res
            self._fx_multi_at = now_ts
            return dict(res, rates=dict(rates))
        except Exception:
            cached = self._latest_db_fx_rate() or (self.last_fx if isinstance(self.last_fx, dict) else None)
            r_eur = float(cached['rate']) if (cached and cached.get('rate') and 0 < float(cached['rate']) < 2) else 0.92
            usd_per_eur = round(1.0 / r_eur, 4)
            dt = str((cached or {}).get('date') or '2026-01-01')[:10]
            rates = dict(EUR=1.0, USD=usd_per_eur, GBP=0.855, CHF=0.945)
            return dict(
                base='EUR',
                rates=rates,
                date=dt,
                source=(cached or {}).get('source') or 'Repli hors-ligne BCE',
                is_fallback=True
            )

    @staticmethod
    def _ptcg_io_urls(remote_id, card_num=''):
        rid = str(remote_id or '').strip()
        if '-' not in rid:
            return []
        set_code, local_id = rid.rsplit('-', 1)
        set_l = set_code.lower()
        num_clean = (str(card_num or local_id).split('/')[0]).strip().lstrip('#')
        num_no_zero = num_clean.lstrip('0') or '1'
        mcd_map = {'2021swsh': 'mcd21', '2019sm': 'mcd19', '2018sm': 'mcd18', '2017sm': 'mcd17', '2016xy': 'mcd16', '2015xy': 'mcd15', '2014xy': 'mcd14', '2012bw': 'mcd12', '2011bw': 'mcd11'}
        promo_map = {'xy-p': 'xyp', 'bw-p': 'bwp', 'sm-p': 'smp', 'swsh-p': 'swshp', 'dp-p': 'dpp', 'hgss-p': 'hsp'}
        sv_map = {'sv01': 'sv1', 'sv02': 'sv2', 'sv03': 'sv3', 'sv03.5': 'sv3pt5', 'sv04': 'sv4', 'sv04.5': 'sv4pt5', 'sv05': 'sv5', 'sv06': 'sv6', 'sv06.5': 'sv6pt5', 'sv07': 'sv7', 'sv08': 'sv8'}
        mapped_set = mcd_map.get(set_l) or promo_map.get(set_l) or sv_map.get(set_l) or re.sub(r'^(swsh|sm|xy|bw)0+(\d+)$', r'\1\2', set_l)
        out = []
        for s_try in dict.fromkeys([mapped_set, set_l]):
            for n_try in dict.fromkeys([num_no_zero, num_clean, local_id]):
                if s_try and n_try:
                    out.append(f'https://images.pokemontcg.io/{s_try}/{n_try}_hires.png')
                    out.append(f'https://images.pokemontcg.io/{s_try}/{n_try}.png')
        return out

    def image_candidates(self, c):
        if self.store_safe_mode:
            return []
        urls = []

        def add(u):
            if isinstance(u, str) and u.startswith('https://') and u not in urls:
                urls.append(u)
                if 'assets.tcgdex.net/fr/' in u:
                    add(u.replace('assets.tcgdex.net/fr/', 'assets.tcgdex.net/en/'))
                if u.endswith('/high.webp'):
                    add(u[:-10] + '/low.webp')
                    add(u[:-10] + '/high.png')

        add(c.get('img'))
        add(c.get('image_url'))
        for u in (c.get('image_urls') or []):
            add(u)
        if c.get('tcg') == 'Pokemon' and c.get('remote_id'):
            for pt_u in self._ptcg_io_urls(c.get('remote_id'), c.get('card_num', '')):
                add(pt_u)
        raw_pid = c.get('remote_id') or c.get('product_id') or c.get('history_product_id') or ''
        if not str(raw_pid).isdigit() and isinstance(c.get('id'), str) and c['id'].startswith('warehouse:pokemon:3:'):
            parts = c['id'].split(':')
            if len(parts) >= 4 and parts[3].isdigit():
                raw_pid = parts[3]
        prov = c.get('provider')
        if str(raw_pid).isdigit() and (
            prov in ('tickermint', 'tcgcsv', 'warehouse', 'local', '', None)
            or (c.get('product_kind') == 'sealed' and prov != 'ygoprodeck')
        ):
            pid = str(raw_pid)
            add(f'https://tcgplayer-cdn.tcgplayer.com/product/{pid}_400w.jpg')
            add(f'https://product-images.tcgplayer.com/{pid}.jpg')
        if prov == 'ygoprodeck' and str(c.get('remote_id', '')).isdigit():
            yid = str(c['remote_id'])
            add(f'https://images.ygoprodeck.com/images/cards/{yid}.jpg')
        tcg_name = c.get('tcg') or ''
        raw_num = str(c.get('card_num') or '').strip()
        raw_full = str(c.get('full_name') or '').strip()
        is_sealed = c.get('product_kind') == 'sealed'
        if not is_sealed:
            if tcg_name == 'One Piece':
                m_op = re.match(r'^((?:OP|EB|ST|PRB)\d{2}-\d{3})', raw_num.upper())
                if m_op:
                    bcode = m_op.group(1)
                    spref = bcode.split('-')[0]
                    is_alt = any(w in (str(c.get('rarity', '')) + ' ' + raw_full).lower() for w in ('manga', 'alt', 'sp', 'wanted', 'parallel', 'signature'))
                    if is_alt:
                        add(f'https://en.onepiece-cardgame.com/images/cardlist/card/{bcode}_p2.png')
                        add(f'https://en.onepiece-cardgame.com/images/cardlist/card/{bcode}_p1.png')
                    add(f'https://en.onepiece-cardgame.com/images/cardlist/card/{bcode}.png')
                    add(f'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/one-piece/{spref}/{bcode}_EN.webp')
            elif tcg_name == 'MTG' and raw_full:
                clean_mtg = re.sub(r'\s*\([^)]*\)\s*', '', raw_full).split('/')[0].strip()
                if len(clean_mtg) >= 3:
                    add(f'https://api.scryfall.com/cards/named?fuzzy={quote(clean_mtg)}&format=image&version=normal')
            elif tcg_name == 'Star Wars':
                m_sw = re.match(r'^([A-Z]{3})-0*(\d+)', raw_num.upper())
                if m_sw:
                    add(f'https://api.swu-db.com/cards/{m_sw.group(1).lower()}/{m_sw.group(2)}?format=image')
            elif tcg_name == 'Digimon':
                m_dg = re.match(r'^(BT|EX|ST|P)0*(\d+)?-(\d+)', raw_num.upper())
                if m_dg:
                    dc = f"{m_dg.group(1)}{m_dg.group(2) or ''}-{m_dg.group(3)}"
                    add(f'https://world.digimoncard.com/images/cardlist/card/{dc}_P1.png')
                    add(f'https://world.digimoncard.com/images/cardlist/card/{dc}.png')
            elif tcg_name == 'Dragon Ball':
                m_db = re.match(r'^((?:FB|FS)\d{2}-\d{3})', raw_num.upper())
                if m_db:
                    dbc = m_db.group(1)
                    sp = dbc.split('-')[0]
                    add(f'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/dbs/{sp}/{dbc}.webp')
        return urls

    def alternate_images(self, c):
        if self.store_safe_mode:
            return dict(urls=[], note='Mode Store-safe : visuels SVG locaux et scans utilisateur uniquement.')
        urls = self.image_candidates(c)
        prov = c.get('provider')
        note = ''

        def add(u):
            if isinstance(u, str) and u.startswith('https://') and u not in urls:
                urls.append(u)

        try:
            # TODO(legal-store): Vérifier les conditions d'utilisation API Scryfall (attribution, rate-limit, fan-content Wizards) avant publication sur store commercial.
            if prov == 'scryfall':
                d = self.get('https://api.scryfall.com/cards/' + quote(str(c['remote_id']), safe=''))
                im = d.get('image_uris') or (d.get('card_faces') or [{}])[0].get('image_uris') or {}
                for k in ('normal', 'large', 'png'):
                    add(im.get(k))
            elif prov == 'tcgdex' and c.get('remote_id'):
                al = 'en' if norm(c.get('language') or 'fr') == 'en' else 'fr'
                for lang_try in (al, 'en' if al == 'fr' else 'fr'):
                    try:
                        d = self.get(f'https://api.tcgdex.net/v2/{lang_try}/cards/' + quote(str(c['remote_id']), safe=''))
                        if d.get('image'):
                            add(d['image'] + '/high.webp')
                            add(d['image'] + '/low.webp')
                            add(d['image'] + '/high.png')
                    except Exception:
                        pass
                for pt_u in self._ptcg_io_urls(c.get('remote_id'), c.get('card_num', '')):
                    add(pt_u)
            # TODO(legal-store): Vérifier les CGU de l'API Lorcast et la politique Ravensburger/Disney Lorcana avant distribution payante sur store.
            elif prov == 'lorcast':
                d = self.get('https://api.lorcast.com/v0/cards/' + quote(str(c['remote_id']), safe=''))
                for u in (d.get('image_uris') or {}).get('digital', {}).values():
                    add(u)
            # TODO(legal-store): Vérifier la politique API YGOPRODeck (interdiction de hotlinking intensif, cache local requis, droits Konami) avant publication store.
            elif prov == 'ygoprodeck' and str(c.get('remote_id', '')).isdigit():
                add(f"https://images.ygoprodeck.com/images/cards/{c['remote_id']}.jpg")
        except Exception as e:
            note = str(e)

        if c.get('tcg') in ('Pokemon', 'One Piece', 'Lorcana') and len(urls) < 6:
            try:
                # TODO(legal-store): Vérifier la licence d'exploitation commerciale des flux TickerMint / images CDN TCGplayer avant distribution sur store.
                slug = {'Pokemon': 'pokemon', 'One Piece': 'one-piece', 'Lorcana': 'lorcana'}[c['tcg']]
                num_tok = str(c.get('card_num', '')).split('/')[0].lstrip('#')
                q_str = f"{c.get('full_name', '')} {num_tok}".strip()
                rows = self.get('https://api.tickermint.cards/products/search', dict(q=norm(q_str), game=slug))
                for r in (rows if isinstance(rows, list) else [])[:3]:
                    if r.get('image_url'):
                        add(r['image_url'])
                    if r.get('product_id'):
                        add(f"https://tcgplayer-cdn.tcgplayer.com/product/{r['product_id']}_400w.jpg")
            except Exception:
                pass
        return dict(urls=urls, note=note)

    def convert(self, source, c, lang='en'):
        # TODO(legal-store): Connecteur Scryfall — valider conformité CGU Scryfall / politique Fan Content Wizards of the Coast pour usage commercial.
        if source == 'scryfall':
            faces = c.get('card_faces') or [{}]
            pr = c.get('prices') or {}
            out = dict(
                id='sf:' + c['id'], provider=source, remote_id=c['id'], tcg='MTG',
                full_name=c.get('printed_name') or c['name'], set_name=c['set_name'],
                card_num=c['collector_number'], rarity=c.get('rarity', ''),
                language='en' if c.get('lang', 'en') == 'en' else 'fr',
                img=(c.get('image_uris') or faces[0].get('image_uris') or {}).get('normal', ''),
                finishes=c.get('finishes') or ['nonfoil'],
                price=money(pr.get('eur') or pr.get('eur_foil')),
                product_kind='card'
            )
            if str(c.get('cardmarket_id') or '').isdigit():
                out['cardmarket_id'] = str(c['cardmarket_id'])
            if str(c.get('tcgplayer_id') or '').isdigit():
                out['history_product_id'] = str(c['tcgplayer_id'])
            return out
        if source == 'tcgdex':
            fallback_img = (self._ptcg_io_urls(c.get('id', ''), c.get('localId', '')) + [''])[0]
            return dict(
                id=f"dex:{lang}:{c['id']}", provider=source, remote_id=c['id'], tcg='Pokemon',
                full_name=c['name'], set_name=(c.get('set') or {}).get('name', c['id'].rsplit('-', 1)[0]),
                card_num=c.get('localId', ''), rarity=c.get('rarity', ''), language=lang,
                img=(c['image'] + '/high.webp') if c.get('image') else fallback_img,
                finishes=['standard', 'holo', 'reverse'], product_kind='card'
            )
        # TODO(legal-store): Connecteur YGOPRODeck — valider accord d'utilisation API et règles de cache d'images avant distribution store.
        if source == 'ygoprodeck':
            sets = c.get('card_sets') or [{}]
            first_set = sets[0]
            prices = (c.get('card_prices') or [{}])[0]
            cm_p = money(prices.get('cardmarket_price')) if float(prices.get('cardmarket_price') or 0) > 0 else None
            tcg_p = money(prices.get('tcgplayer_price')) if float(prices.get('tcgplayer_price') or 0) > 0 else None
            imgs = c.get('card_images') or [{}]
            return dict(
                id=f"ygo:{lang}:{c['id']}:{first_set.get('set_code','')}",
                provider='ygoprodeck', remote_id=str(c['id']), tcg='Yu-Gi-Oh!',
                full_name=c.get('name', ''), set_name=first_set.get('set_name') or 'Yu-Gi-Oh! TCG',
                card_num=first_set.get('set_code') or str(c['id']),
                rarity=first_set.get('set_rarity') or c.get('type', ''),
                language=lang, img=imgs[0].get('image_url', ''),
                finishes=['foil', 'standard'], finish='foil',
                price=cm_p, market_usd=tcg_p, product_kind='card',
                source='YGOPRODeck / Cardmarket — EUR' if cm_p else 'YGOPRODeck / TCGplayer'
            )
        # TODO(legal-store): Connecteur Lorcast — valider CGU API Lorcast et mentions légales Ravensburger avant distribution store.
        return dict(
            id='lc:' + c['id'], provider='lorcast', remote_id=c['id'], tcg='Lorcana',
            full_name=(c['name'] + ' — ' + (c.get('version') or '')).strip(' —'),
            set_name=(c.get('set') or {}).get('name', ''),
            card_num=c.get('collector_number', ''), rarity=c.get('rarity', ''),
            language='en', img=(c.get('image_uris') or {}).get('digital', {}).get('normal', ''),
            finishes=['nonfoil', 'foil'], product_kind='card'
        )

    # TODO(legal-store): Connecteur TickerMint — vérifier licence commerciale d'accès à api.tickermint.cards avant publication sur store.
    def mint_card(self, c, game=None):
        game = game or {'pokemon': 'Pokemon', 'one-piece': 'One Piece', 'lorcana': 'Lorcana', 'yugioh': 'Yu-Gi-Oh!', 'magic': 'MTG'}.get(c.get('game'), 'One Piece')
        pid = str(c['product_id'])
        fin = c.get('sub_type_name') or 'Standard'
        sealed = bool(c.get('kind')) or has_term(norm(c.get('name', '')), SEALED_TERMS)
        mkt = money(c.get('market') or c.get('marketPrice'))
        raw_img = c.get('image_url') or c.get('img') or (f'https://tcgplayer-cdn.tcgplayer.com/product/{pid}_400w.jpg' if pid.isdigit() else '')
        out = dict(
            id='mint:' + pid + ':' + norm(fin), provider='tickermint', remote_id=pid,
            tcg=game, full_name=c['name'], set_name=c.get('set_name', ''),
            card_num=c.get('card_number') or ('Scellé #' + pid if sealed else '#' + pid),
            rarity=c.get('rarity', '') or ('Produit Scellé' if sealed else ''),
            language='en', img=raw_img, image_url=raw_img, finishes=[fin], finish=fin,
            market_usd=mkt, product_kind='sealed' if sealed else 'card',
            source_url='https://tickermint.cards/card/' + pid
        )
        if c.get('ath_market'):
            out['_ath_usd'] = c.get('ath_market')
        return out

    def search_sealed_online(self, universe, query):
        out = []
        q_norm = norm(query)
        q_words = q_norm.split()
        for g_name, rows in UNIVERSE_CATALOG.items():
            if universe not in ('Global', g_name):
                continue
            for x in rows:
                if x.get('product_kind') == 'sealed' and all(w in norm(x.get('full_name', '') + ' ' + x.get('set_name', '') + ' ' + x.get('card_num', '')) for w in q_words):
                    out.append(dict(x, id=f"loc_seal:{g_name}:{x['card_num']}", tcg=g_name))
        # TODO(legal-store): Connecteur TickerMint (scellés) — confirmer conditions commerciales API avant distribution sur store.
        if not self.store_safe_mode:
            for game, slug in [('Pokemon', 'pokemon'), ('One Piece', 'one-piece'), ('Lorcana', 'lorcana')]:
                if universe not in ('Global', game):
                    continue
                try:
                    rows = self.get('https://api.tickermint.cards/products/search', dict(q=q_norm, game=slug))
                    for raw in (rows if isinstance(rows, list) else []):
                        mc = self.mint_card(raw, game)
                        if mc.get('product_kind') == 'sealed':
                            out.append(mc)
                except Exception:
                    pass
                try:
                    d_seal = self.get('https://api.tickermint.cards/desk/sealed', dict(game=slug))
                    for raw in (d_seal.get('products', []) if isinstance(d_seal, dict) else []):
                        if all(w in norm(str(raw.get('name', '')) + ' ' + str(raw.get('set_name', ''))) for w in q_words):
                            mc = self.mint_card(raw, game)
                            mc['product_kind'] = 'sealed'
                            out.append(mc)
                except Exception:
                    pass
        for c in out:
            c['image_urls'] = self.image_candidates(c)
        return out[:60]

    _FR_POKEMON_ACCENTS = {
        'evoli': 'Évoli', 'ecarlate': 'Écarlate', 'electhor': 'Électhor',
        'elektek': 'Élektek', 'etouraptor': 'Étouraptor', 'ecremeuh': 'Écrémeuh',
        'evolution': 'Évolution', 'etincelles': 'Étincelles', 'epee': 'Épée',
        'tenebres': 'Ténèbres', 'zenith': 'Zénith', 'celebi': 'Celebi',
    }

    def search_source(self, source, query, page=1, edition=''):
        # Mode Store-safe (Mobile CDN) : privilégie le snapshot local/CDN sans scraping direct multi-sources.
        if self.store_safe_mode:
            snap = self.load_store_snapshot()
            q_str = str(query or '').strip()
            scored = []
            for c in snap.get('cards', []):
                hay = f"{c.get('full_name', '')} {c.get('set_name', '')} {c.get('tcg', '')} {c.get('card_num', '')} {c.get('rarity', '')}"
                sc = smart_match(hay, q_str) if q_str else 1
                if sc > 0:
                    scored.append((sc, dict(c)))
            scored.sort(key=lambda x: x[0], reverse=True)
            matched = [x[1] for x in scored]
            start = max(0, (page - 1) * 40)
            return matched[start:start + 40], len(matched) > start + 40

        q_clean_str = str(query or '').strip()
        q_folded = norm(q_clean_str)
        # TODO(legal-store): Connecteurs externes (TickerMint, Scryfall, YGOPRODeck, Lorcast) — auditer licences commerciales et attributions requises avant soumission store.
        if source == 'One Piece':
            rows = self.get('https://api.tickermint.cards/products/search', dict(q=q_folded, game='one-piece'))
            rows = rows if isinstance(rows, list) else []
            cards = [self.mint_card(c) for c in rows[(page - 1) * 60:page * 60]]
            more = len(rows) > page * 60
        elif source == 'Magic':
            q = q_clean_str.lower() + (' set:' + edition.strip().lower() if edition else '')
            d = self.get('https://api.scryfall.com/cards/search', dict(q=q, unique='prints', include_multilingual='true', page=page))
            cards = [self.convert('scryfall', c) for c in d.get('data', [])]
            more = d.get('has_more', False)
        elif source.startswith('Yu-Gi-Oh'):
            lang = 'fr' if source.endswith('FR') else 'en'
            params = {'fname': q_clean_str.lower()}
            if lang == 'fr':
                params['language'] = 'fr'
            d = self.get('https://db.ygoprodeck.com/api/v7/cardinfo.php', params)
            rows = d.get('data', []) if isinstance(d, dict) else []
            cards = [self.convert('ygoprodeck', c, lang) for c in rows[(page - 1) * 40:page * 40]]
            more = len(rows) > page * 40
        elif source.startswith('Pokémon'):
            lang = 'fr' if source.endswith('FR') else 'en'
            words = q_clean_str.split()
            num = next((w for w in words if re.fullmatch(r'0*\d+(?:/0*\d+)?', w)), None)
            raw_name_words = [w for w in words if w != num]
            norm_name_words = []
            for w in raw_name_words:
                wf = norm(w)
                if lang == 'fr' and wf in self._FR_POKEMON_ACCENTS:
                    norm_name_words.append(self._FR_POKEMON_ACCENTS[wf])
                elif w.isupper() and len(w) > 2:
                    norm_name_words.append(w.capitalize())
                else:
                    norm_name_words.append(w.lower() if len(w) <= 3 else (w[0].upper() + w[1:].lower() if w.isalpha() else w))
            name = ' '.join(norm_name_words)
            params = {'pagination:page': page, 'pagination:itemsPerPage': 40}
            if name:
                params['name'] = 'like:' + name
            if num:
                num_clean = num.split('/')[0].lstrip('0') or '0'
                params['localId'] = 'like:' + num_clean
            if edition:
                params['set'] = 'like:' + edition.strip()
            d = self.get(f'https://api.tcgdex.net/v2/{lang}/cards', params)
            if (not isinstance(d, list) or not d) and name and name != ' '.join(raw_name_words).lower():
                params2 = dict(params, name='like:' + ' '.join(raw_name_words).lower())
                d = self.get(f'https://api.tcgdex.net/v2/{lang}/cards', params2)
            cards = [self.convert('tcgdex', c, lang) for c in d if isinstance(c, dict)] if isinstance(d, list) else []
            more = len(cards) == 40
        elif source == 'Lorcana':
            q = q_clean_str.lower() + (' set:' + edition.strip().lower() if edition else '')
            d = self.get('https://api.lorcast.com/v0/cards/search', dict(q=q, unique='prints'))
            rows = d.get('results', [])
            cards = [self.convert('lorcast', c) for c in rows[(page - 1) * 60:page * 60]]
            more = len(rows) > page * 60
        elif source in ('Catalogue Univers', 'MLP', 'Star Wars', 'Altered', 'Dragon Ball', 'Flesh and Blood', 'Digimon', 'Riftbound'):
            targets = ('MLP', 'Star Wars', 'Altered', 'Dragon Ball', 'Flesh and Blood', 'Digimon', 'Riftbound') if source == 'Catalogue Univers' else (source,)
            q_words = [w for w in q_folded.split() if len(w) >= 2]
            ed_norm = norm(edition)
            universe_aliases = {'mlp', 'pony', 'poney', 'little', 'star', 'wars', 'swu', 'unlimited', 'altered', 'dragon', 'ball', 'dbs', 'fusion', 'flesh', 'blood', 'fab', 'digimon', 'riftbound', 'league', 'lol'}
            scored_u = []
            for u_name in targets:
                u_norm = norm(u_name)
                show_all_u = (not q_words) or (source != 'Catalogue Univers' and all(w in u_norm or w in universe_aliases for w in q_words))
                for idx, item in enumerate(UNIVERSE_CATALOG.get(u_name, [])):
                    set_str = norm(item.get('set_name', ''))
                    if ed_norm and ed_norm not in set_str:
                        continue
                    hay = f"{u_name} {item.get('full_name', '')} {item.get('set_name', '')} {item.get('card_num', '')} {item.get('rarity', '')} {'scelle coffret booster display' if item.get('product_kind') == 'sealed' else ''}"
                    sc = 50 if show_all_u else smart_match(hay, q_clean_str)
                    if sc > 0:
                        slug_u = u_norm.replace(' ', '_')
                        c_copy = dict(item)
                        c_copy.setdefault('id', f"cat:{slug_u}:{c_copy.get('card_num') or idx}")
                        c_copy.setdefault('tcg', u_name)
                        c_copy.setdefault('product_kind', 'card')
                        c_copy.setdefault('language', 'fr')
                        if not c_copy.get('finishes'):
                            c_copy['finishes'] = [c_copy.get('finish') or 'Foil']
                        scored_u.append((sc, c_copy))
            scored_u.sort(key=lambda x: x[0], reverse=True)
            matched = [x[1] for x in scored_u]
            if source != 'Catalogue Univers' and not matched and len(q_norm) >= 3:
                tm_slugs = {
                    'MLP': 'my-little-pony',
                    'Star Wars': 'star-wars-unlimited',
                    'Altered': 'altered',
                    'Dragon Ball': 'dragon-ball-super-fusion-world',
                    'Flesh and Blood': 'flesh-and-blood',
                    'Digimon': 'digimon',
                    'Riftbound': 'riftbound',
                }
                slug = tm_slugs.get(source)
                if slug:
                    try:
                        rows = self.get('https://api.tickermint.cards/products/search', dict(q=q_norm, game=slug))
                        if isinstance(rows, list):
                            matched = [self.mint_card(r, source) for r in rows]
                    except Exception:
                        pass
            start = max(0, (page - 1) * 40)
            cards = matched[start:start + 40]
            more = len(matched) > start + 40
        else:
            cards, more = [], False
        for c in cards:
            c['image_urls'] = self.image_candidates(c)
        return cards, more

    def detail(self, card, finish=None, fresh=False):
        c = dict(card)
        prov = c.get('provider')
        value = c.get('price')
        source = c.get('source', '')
        date = ''
        # TODO(legal-store): Connecteurs detail() Scryfall, YGOPRODeck, TickerMint — vérifier conditions d'usage commercial des données de prix tierces.
        if self.store_safe_mode:
            finish = finish or (c.get('finishes') or ['standard'])[0]
            c.update(
                finish=finish, price=money(value), source=source or 'Snapshot Store-safe local',
                checked_at=now(), source_date=date,
                quote_status='Catalogue hors-ligne Store-safe',
                image_urls=[]
            )
            return c
        if prov == 'scryfall':
            raw = self.get('https://api.scryfall.com/cards/' + quote(str(c['remote_id']), safe=''), fresh=fresh)
            c.update(self.convert(prov, raw))
            finish = finish or c['finishes'][0]
            value = (raw.get('prices') or {}).get({'nonfoil': 'eur', 'foil': 'eur_foil'}.get(finish))
            source = 'Scryfall / Cardmarket — EUR'
        elif prov == 'tcgdex':
            lang = 'en' if norm(c.get('language') or 'fr') == 'en' else 'fr'
            raw = self.get(f'https://api.tcgdex.net/v2/{lang}/cards/' + quote(str(c['remote_id']), safe=''), fresh=fresh)
            c.update(self.convert(prov, raw, lang))
            finish = finish or 'standard'
            cm = (raw.get('pricing') or {}).get('cardmarket') or {}
            if not cm and lang != 'en':
                cm = (self.get('https://api.tcgdex.net/v2/en/cards/' + quote(str(c['remote_id']), safe=''), fresh=fresh).get('pricing') or {}).get('cardmarket') or {}
            if finish == 'reverse':
                value = cm.get('reverse-holo') or cm.get('avg7-reverse-holo')
            elif finish == 'holo':
                value = cm.get('trend-holo') or cm.get('avg7-holo') or cm.get('trend')
            else:
                value = cm.get('trend') or cm.get('avg7') or cm.get('trend-holo')
            source = 'TCGdex / Cardmarket — EUR'
            date = cm.get('updated', '')
        elif prov == 'ygoprodeck':
            d = self.get('https://db.ygoprodeck.com/api/v7/cardinfo.php', {'id': c['remote_id']}, fresh=fresh)
            rows = d.get('data', []) if isinstance(d, dict) else []
            if rows:
                conv = self.convert('ygoprodeck', rows[0], c.get('language', 'fr'))
                value = conv.get('price')
                source = 'YGOPRODeck / Cardmarket — EUR'
                if conv.get('market_usd'):
                    c['market_usd'] = conv['market_usd']
        elif prov == 'tickermint':
            raw = self.get('https://api.tickermint.cards/products/' + quote(str(c['remote_id']), safe=''))
            hist = self.get('https://api.tickermint.cards/products/' + quote(str(c['remote_id']), safe='') + '/prices')
            c.update(self.mint_card(raw, c['tcg']))
            c['finishes'] = list(hist) or ['Standard']
            finish = finish if finish in hist else c['finishes'][0]
            pts = [p for p in hist.get(finish, []) if p.get('market') is not None]
            if pts:
                last = sorted(pts, key=lambda p: p['snapshot_date'])[-1]
                c.update(market_usd=money(last['market']), market_date=last['snapshot_date'])
            source = 'TickerMint / TCGplayer (USD)'
        else:
            finish = finish or (c.get('finishes') or ['standard'])[0]
        value = money(value)
        c.update(
            finish=finish, price=value, source=source or 'Cote EUR indisponible',
            checked_at=now(), source_date=date,
            quote_status='Actualisée' if value is not None else 'Sans cote EUR directe',
            image_urls=self.image_candidates(c)
        )
        return c
