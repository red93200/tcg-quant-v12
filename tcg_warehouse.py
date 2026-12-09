"""TCG Collection V11.5 — Module tcg_warehouse.py
Entrepôt local SQLite indépendant pour l'historique quotidien Pokémon (TCGCSV / TCGplayer) :
- Connexion SQLite gérée par @contextmanager avec fermeture garantie (zéro WinError 32 sous Windows)
- Synchronisation journalière par groupe sans appel répétitif lors des scans
- Amorçage historique optionnel sur 52–104 semaines d'archives (.7z / py7zr / dossiers extraits)
- Recalcul hors verrou DB par lots (lecture batch -> CPU hors SQLite -> écriture batch)
- Éligibilité évaluée par horizon (6m >= 90j, 1y >= 180j, 2y >= 365j) et repli FX via fx_rates
"""
from contextlib import contextmanager
import hashlib
import json
import math
import re
import shutil
import sqlite3
import subprocess
import tempfile
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.request import Request, urlopen

from tcg_directory import Directory
from tcg_quant import ForecastEngine
from tcg_store import age_days, norm

USER_AGENT = 'TCGQuant/12.5 (mailto:contact@tcg-quant.app; +https://tcg-quant.app)'


class PokemonWarehouse:
    """Entrepôt local indépendant de la collection utilisateur.

    TCGCSV = snapshots quotidiens TCGplayer (USD, cartes EN) ; aucune
    assimilation aux ventes réalisées ni aux éditions FR. Ne jamais mélanger
    les finitions et ne pas fabriquer l'historique des dates manquantes.
    """
    SOURCE = 'TCGCSV-TCGplayer'
    USER_AGENT = USER_AGENT
    SEVEN_ZIP_MAGIC = b'7z\xbc\xaf\x27\x1c'
    WINDOWS_7Z_PATHS = (
        Path(r'C:\Program Files\7-Zip\7z.exe'),
        Path(r'C:\Program Files (x86)\7-Zip\7z.exe'),
    )

    SCORE_COLUMNS = (
        ('product_kind', "TEXT NOT NULL DEFAULT 'card'"),
        ('tier', "TEXT NOT NULL DEFAULT ''"),
        ('price_eur', "REAL"),
        ('as_of', "TEXT NOT NULL DEFAULT ''"),
        ('quality', "TEXT NOT NULL DEFAULT 'historique'"),
    )

    def __init__(self, base):
        self.path = Path(base) / 'pokemon_market.sqlite3'
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        with self.db() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('PRAGMA synchronous=NORMAL')
            db.execute(
                'CREATE TABLE IF NOT EXISTS market_products ('
                'identity TEXT PRIMARY KEY, card_json TEXT NOT NULL, '
                'last_usd REAL, last_day TEXT, source TEXT NOT NULL)'
            )
            db.execute(
                'CREATE TABLE IF NOT EXISTS market_prices ('
                'identity TEXT NOT NULL, day TEXT NOT NULL, '
                'source TEXT NOT NULL, price_usd REAL NOT NULL, '
                'PRIMARY KEY(identity, day, source))'
            )
            db.execute('CREATE INDEX IF NOT EXISTS idx_market_prices_day ON market_prices(day)')
            db.execute(
                'CREATE TABLE IF NOT EXISTS market_scores ('
                'identity TEXT PRIMARY KEY, model TEXT NOT NULL, '
                'score_json TEXT NOT NULL, updated_day TEXT NOT NULL)'
            )
            db.execute(
                'CREATE TABLE IF NOT EXISTS sync_groups ('
                'group_id TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, '
                'PRIMARY KEY(group_id, day))'
            )
            db.execute('CREATE TABLE IF NOT EXISTS sync_info (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
            db.execute(
                'CREATE TABLE IF NOT EXISTS fx_rates ('
                'day TEXT PRIMARY KEY, rate_eur REAL NOT NULL, source TEXT NOT NULL)'
            )

            existing_cols = {r[1] for r in db.execute('PRAGMA table_info(market_scores)').fetchall()}
            for col_name, col_def in self.SCORE_COLUMNS:
                if col_name not in existing_cols:
                    db.execute(f'ALTER TABLE market_scores ADD COLUMN {col_name} {col_def}')

            db.execute(
                'CREATE INDEX IF NOT EXISTS idx_market_scores_lookup '
                'ON market_scores(model, product_kind, tier, price_eur)'
            )

    @contextmanager
    def db(self):
        """Connexion SQLite : commit si succès, rollback si erreur, et fermeture systématique."""
        conn = sqlite3.connect(str(self.path), timeout=40)
        conn.execute('PRAGMA synchronous=NORMAL')
        try:
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    @staticmethod
    def ident(product_id, finish):
        return f'pokemon:3:{str(product_id)}:{norm(finish)}'

    def record_fx_rate(self, fx):
        if not fx or fx.get('is_fallback'):
            return
        try:
            rate = float(fx.get('rate') or 0)
            day = str(fx.get('date') or datetime.now(timezone.utc).date().isoformat())[:10]
            if 0 < rate < 2 and re.fullmatch(r'\d{4}-\d{2}-\d{2}', day):
                with self.lock, self.db() as db:
                    db.execute(
                        'INSERT OR REPLACE INTO fx_rates(day, rate_eur, source) VALUES(?,?,?)',
                        (day, rate, str(fx.get('source') or 'BCE'))
                    )
        except (TypeError, ValueError):
            pass

    def latest_fx_rate(self):
        """Retourne le dernier taux USD/EUR enregistré dans fx_rates, ou None."""
        with self.lock, self.db() as db:
            row = db.execute(
                'SELECT day, rate_eur, source FROM fx_rates ORDER BY day DESC LIMIT 1'
            ).fetchone()
        if not row:
            return None
        day_str, rate_val, src = row
        try:
            rate = float(rate_val)
        except (TypeError, ValueError):
            return None
        if not (0 < rate < 2):
            return None
        return dict(
            rate=rate,
            date=str(day_str)[:10],
            source=f"{src} (cache fx_rates {str(day_str)[:10]})",
            is_fallback=True,
            from_fx_rates=True
        )

    def ingest_catalog(self, cards, day, group_id):
        count = 0
        with self.lock, self.db() as db:
            for raw in cards:
                pid = str(raw.get('remote_id') or raw.get('product_id') or '').strip()
                val = raw.get('market_usd')
                if not pid or val is None:
                    continue
                try:
                    price = float(val)
                except (ValueError, TypeError):
                    continue
                if not math.isfinite(price) or price <= 0:
                    continue
                fin = str(raw.get('finish') or 'Standard')
                key = self.ident(pid, fin)
                c = dict(raw)
                cdn_u = f'https://tcgplayer-cdn.tcgplayer.com/product/{pid}_400w.jpg' if pid.isdigit() else ''
                img_u = c.get('image_url') or c.get('img') or cdn_u
                img_candidates = list(dict.fromkeys(filter(None, [
                    c.get('img'), c.get('image_url'),
                    cdn_u,
                    f'https://product-images.tcgplayer.com/{pid}.jpg' if pid.isdigit() else ''
                ] + list(c.get('image_urls') or []))))
                c.update(
                    id='warehouse:' + key, provider='warehouse', remote_id=pid, tcg='Pokemon',
                    language='en', market_usd=price, price=None,
                    image_url=img_u, img=c.get('img') or img_u, image_urls=img_candidates,
                    source='TCGCSV / TCGplayer', source_date=day,
                    source_url=c.get('merchant_url') or 'https://tcgcsv.com/'
                )
                db.execute(
                    'INSERT INTO market_products VALUES(?,?,?,?,?) '
                    'ON CONFLICT(identity) DO UPDATE SET card_json=excluded.card_json,last_usd=excluded.last_usd,last_day=excluded.last_day',
                    (key, json.dumps(c, ensure_ascii=False), price, day, self.SOURCE)
                )
                db.execute(
                    'INSERT INTO market_prices VALUES(?,?,?,?) '
                    'ON CONFLICT(identity,day,source) DO UPDATE SET price_usd=excluded.price_usd',
                    (key, day, self.SOURCE, price)
                )
                count += 1
            db.execute('INSERT OR REPLACE INTO sync_groups VALUES(?,?,?)', (str(group_id), day, count))
        return count

    def ingest_archive_prices(self, payload, day, group_id):
        rows = payload.get('results') if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            raise ValueError('Archive TCGCSV invalide : résultats absents')
        updated = 0
        with self.lock, self.db() as db:
            known = {
                r[0] for r in db.execute('SELECT identity FROM market_products').fetchall()
            }
            if not known:
                return 0
            for q in rows:
                if not isinstance(q, dict) or q.get('marketPrice') is None:
                    continue
                try:
                    price = float(q['marketPrice'])
                except (TypeError, ValueError):
                    continue
                if not math.isfinite(price) or price <= 0:
                    continue
                key = self.ident(q.get('productId'), q.get('subTypeName') or 'Standard')
                if key in known:
                    cur = db.execute(
                        'INSERT OR IGNORE INTO market_prices VALUES(?,?,?,?)',
                        (key, day, self.SOURCE, price)
                    )
                    if cur.rowcount and cur.rowcount > 0:
                        updated += 1
        return updated

    def ingest_extracted_archive(self, root):
        root = Path(root)
        if not root.is_dir():
            raise ValueError('Dossier archive introuvable')
        total = groups = 0
        for path in root.rglob('prices'):
            if len(path.parts) < 4 or path.parent.parent.name != '3':
                continue
            day = path.parent.parent.parent.name
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', day):
                continue
            try:
                if path.stat().st_size > 15_000_000:
                    continue
                payload = json.loads(path.read_text(encoding='utf-8'))
                n = self.ingest_archive_prices(payload, day, path.parent.name)
                total += n
                groups += 1
            except (ValueError, OSError, UnicodeError):
                continue
        return {'snapshots_imported': total, 'groups': groups}

    def _verify_7z_file(self, file):
        file = Path(file)
        if not file.is_file():
            raise FileNotFoundError(file)
        size = file.stat().st_size
        if size < 32 or size > 35_000_000:
            raise ValueError(f'Taille d’archive 7z invalide ({size} octets)')
        h = hashlib.sha256()
        with file.open('rb') as f:
            head = f.read(6)
            if head != self.SEVEN_ZIP_MAGIC:
                raise ValueError('Signature binaire 7z invalide (fichier corrompu ou page HTML)')
            h.update(head)
            while True:
                chunk = f.read(65536)
                if not chunk:
                    break
                h.update(chunk)
        return h.hexdigest()

    @classmethod
    def _find_7z_executable(cls):
        exe = shutil.which('7z') or shutil.which('7za') or shutil.which('7zz')
        if exe:
            return exe
        for candidate in cls.WINDOWS_7Z_PATHS:
            if candidate.is_file():
                return str(candidate)
        return None

    def ingest_7z(self, file):
        file = Path(file)
        sha256_hex = self._verify_7z_file(file)
        with tempfile.TemporaryDirectory(prefix='tcg_pokemon_archive_') as td:
            exe = self._find_7z_executable()
            if exe:
                proc = subprocess.run([exe, 'x', '-y', f'-o{td}', str(file)], capture_output=True, text=True, timeout=180)
                if proc.returncode:
                    raise RuntimeError('7z : ' + proc.stderr[-300:])
            else:
                try:
                    import py7zr
                except ImportError as exc:
                    raise RuntimeError('Archives 7z : installer 7-Zip ou pip install py7zr.') from exc
                with py7zr.SevenZipFile(file, 'r') as archive:
                    archive.extractall(path=td)
            res = self.ingest_extracted_archive(td)
            res['sha256'] = sha256_hex
            return res

    def backfill(self, weeks=52, update=None, cancel=None):
        weeks = max(1, min(104, int(weeks)))
        if self.status()['products'] == 0:
            raise ValueError('Synchronisez d’abord le catalogue Pokémon avec « Actualiser base »')
        archive_dir = self.path.parent / 'tcgcsv_archives'
        archive_dir.mkdir(parents=True, exist_ok=True)
        imported = failed = skipped = 0
        errors = []
        for ix, w in enumerate(range(weeks, 0, -1)):
            if cancel and cancel():
                break
            day = (datetime.now(timezone.utc).date() - timedelta(days=w * 7)).isoformat()
            file = archive_dir / f'prices-{day}.ppmd.7z'
            stamp = file.with_suffix('.imported')
            if stamp.exists():
                skipped += 1
            else:
                try:
                    if not file.exists():
                        url = f'https://tcgcsv.com/archive/tcgplayer/prices-{day}.ppmd.7z'
                        req = Request(url, headers={'User-Agent': USER_AGENT})
                        part = file.with_suffix('.part')
                        try:
                            with urlopen(req, timeout=45) as response, part.open('wb') as out:
                                size = 0
                                while True:
                                    block = response.read(65536)
                                    if not block:
                                        break
                                    size += len(block)
                                    if size > 30_000_000:
                                        raise ValueError('Archive anormalement volumineuse')
                                    out.write(block)
                            part.replace(file)
                        finally:
                            if part.exists():
                                part.unlink()
                    info = self.ingest_7z(file)
                    if not info['groups']:
                        raise ValueError('Archive sans fichiers Pokémon lisibles')
                    stamp.write_text(json.dumps(info, ensure_ascii=False), encoding='utf-8')
                    imported += info['snapshots_imported']
                except Exception as exc:
                    failed += 1
                    if file.exists():
                        try:
                            self._verify_7z_file(file)
                        except Exception:
                            try:
                                file.unlink()
                            except OSError:
                                pass
                    if len(errors) < 12:
                        errors.append(f'{day}: {exc}')
                    if 'installer 7-Zip' in str(exc):
                        raise RuntimeError('Installer 7-Zip (gratuit) ou py7zr, puis relancer l’import historique ; les archives restent conservées.') from exc
            if update:
                update(
                    phase='Import historique TCGCSV (hebdomadaire)',
                    progress=ix + 1, total=weeks,
                    imported=imported, failed=failed, skipped=skipped
                )
        return dict(
            imported=imported, failed=failed, skipped=skipped,
            errors=errors, cancelled=bool(cancel and cancel())
        )

    def status(self):
        tier_counts = {t: 0 for t in ForecastEngine.OPPORTUNITY_TIERS}
        with self.lock, self.db() as db:
            products = db.execute('SELECT COUNT(*) FROM market_products').fetchone()[0]
            snapshots = db.execute('SELECT COUNT(*) FROM market_prices').fetchone()[0]
            distinct_days, min_day, max_day = db.execute(
                'SELECT COUNT(DISTINCT day), MIN(day), MAX(day) FROM market_prices'
            ).fetchone()
            scored = db.execute(
                'SELECT COUNT(*) FROM market_scores WHERE model=?',
                (ForecastEngine.VERSION,)
            ).fetchone()[0]
            scored_forecasts = db.execute(
                "SELECT COUNT(*) FROM market_scores WHERE model=? AND quality='historique'",
                (ForecastEngine.VERSION,)
            ).fetchone()[0]
            for tier_name, cnt in db.execute(
                'SELECT tier, COUNT(*) FROM market_scores WHERE model=? GROUP BY tier',
                (ForecastEngine.VERSION,)
            ).fetchall():
                if tier_name:
                    tier_counts[tier_name] = int(cnt)
            last = db.execute('SELECT MAX(last_day) FROM market_products').fetchone()[0]
            info = db.execute('SELECT value FROM sync_info WHERE key="last_full_day"').fetchone()
            model_info = db.execute('SELECT value FROM sync_info WHERE key="last_recompute_model"').fetchone()

        distinct_days = int(distinct_days or 0)
        span_days = 0
        if min_day and max_day:
            try:
                span_days = max(0, (date.fromisoformat(str(max_day)[:10]) - date.fromisoformat(str(min_day)[:10])).days)
            except ValueError:
                span_days = 0
        needs_backfill = (distinct_days < 20) or (span_days < 90)
        history_ready = bool(scored_forecasts > 0)

        return dict(
            products=products,
            snapshots=snapshots,
            distinct_days=distinct_days,
            span_days=span_days,
            scored=scored,
            scored_forecasts=scored_forecasts,
            needs_backfill=needs_backfill,
            history_ready=history_ready,
            tier_counts=tier_counts,
            last_day=last,
            last_full_day=info[0] if info else None,
            last_recompute_model=model_info[0] if model_info else None,
            path=str(self.path)
        )

    def sync(self, directory, update=None, cancel=None, force=False):
        utc_day = datetime.now(timezone.utc).date().isoformat()
        build_stamp = None
        if hasattr(directory, 'catalog_build_stamp'):
            build_stamp = directory.catalog_build_stamp()
            utc_day = build_stamp[:10]
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', utc_day):
                raise ValueError('Date du dernier export TCGCSV invalide')
        with self.lock, self.db() as db:
            done_today = {x[0] for x in db.execute('SELECT group_id FROM sync_groups WHERE day=?', (utc_day,))}
        groups = directory.catalog_groups('Pokemon', fresh=True) if isinstance(directory, Directory) else directory.catalog_groups('Pokemon')
        if not groups:
            raise RuntimeError('Catalogue TCGCSV inaccessible : aucune édition Pokémon')
        total = len(groups)
        successful = failed = stored = 0
        errors = []
        for i, group in enumerate(groups):
            if cancel and cancel():
                break
            gid = str(group['group']['groupId'])
            if gid in done_today and not force:
                successful += 1
                continue
            try:
                cards = directory.catalog_cards(group, 'all', fresh=True) if isinstance(directory, Directory) else directory.catalog_cards(group, 'all')
                n = self.ingest_catalog(cards, utc_day, gid)
                successful += 1
                stored += n
            except Exception as ex:
                failed += 1
                if len(errors) < 20:
                    errors.append(f'Edition {gid} : {ex}')
            if update and (i % 3 == 0 or i + 1 == total):
                update(
                    phase='Synchronisation du catalogue Pokémon',
                    progress=i + 1, total=total,
                    successful=successful, failed=failed, stored=stored
                )
        if successful == total and not (cancel and cancel()):
            with self.lock, self.db() as db:
                db.execute('INSERT OR REPLACE INTO sync_info VALUES(?,?)', ('last_full_day', utc_day))
                if build_stamp:
                    db.execute('INSERT OR REPLACE INTO sync_info VALUES(?,?)', ('last_build_stamp', build_stamp))
        return dict(
            total=total, successful=successful, failed=failed,
            stored=stored, errors=errors, cancelled=bool(cancel and cancel())
        )

    def recompute_scores(self, fx, update=None, cancel=None):
        effective_fx = fx
        if not effective_fx or effective_fx.get('is_fallback'):
            cached_fx = self.latest_fx_rate()
            if cached_fx is not None:
                effective_fx = cached_fx
            else:
                raise ValueError('Taux USD/EUR de secours refusé pour construire un classement fiable. Relancer lorsque Frankfurter/BCE est accessible.')
        rate = float((effective_fx or {}).get('rate') or 0)
        if not (0 < rate < 2):
            raise ValueError('Taux USD/EUR indisponible')
        if not effective_fx.get('is_fallback'):
            self.record_fx_rate(effective_fx)
        fx_date = str((effective_fx or {}).get('date') or datetime.now(timezone.utc).date().isoformat())[:10]

        # 1. Lecture courte des produits et de la liste ordonnée des identités
        with self.lock, self.db() as db:
            cards = {k: json.loads(c) for k, c in db.execute('SELECT identity,card_json FROM market_products').fetchall()}
            all_idents = [r[0] for r in db.execute('SELECT DISTINCT identity FROM market_prices WHERE source=? ORDER BY identity', (self.SOURCE,)).fetchall()]

        counted = analyzed = 0
        valid_identities = set()
        today_ord = datetime.now(timezone.utc).date().toordinal()

        sql_upsert = (
            'INSERT INTO market_scores('
            'identity, model, score_json, updated_day, product_kind, tier, price_eur, as_of, quality'
            ') VALUES(?,?,?,?,?,?,?,?,?) '
            'ON CONFLICT(identity) DO UPDATE SET '
            'model=excluded.model, score_json=excluded.score_json, updated_day=excluded.updated_day, '
            'product_kind=excluded.product_kind, tier=excluded.tier, price_eur=excluded.price_eur, '
            'as_of=excluded.as_of, quality=excluded.quality'
        )

        def score_one(ident, points):
            if len(points) < 20 or points[-1][0] - points[0][0] < 90:
                return None
            if today_ord - points[-1][0] > 14:
                return None
            c = cards.get(ident)
            if not c:
                return None
            c = dict(c)
            pid_str = str(c.get('remote_id') or c.get('product_id') or (ident.split(':')[2] if ident.count(':') >= 2 else '')).strip()
            if pid_str:
                c['remote_id'] = pid_str
            cdn_u = f'https://tcgplayer-cdn.tcgplayer.com/product/{pid_str}_400w.jpg' if pid_str.isdigit() else ''
            img_u = c.get('image_url') or c.get('img') or cdn_u
            c['image_url'] = img_u
            if not c.get('img') and img_u:
                c['img'] = img_u
            c['image_urls'] = list(dict.fromkeys(filter(None, [
                c.get('img'), c.get('image_url'),
                cdn_u,
                f'https://product-images.tcgplayer.com/{pid_str}.jpg' if pid_str.isdigit() else ''
            ] + list(c.get('image_urls') or []))))
            try:
                p = ForecastEngine.analyze(points)
                native_usd = round(p['current'], 2)
                current = round(p['current'] * rate, 2)
                if current <= 0.15:
                    return None
                for fld in ('current', 'target', 'reference', 'growth_target', 'rebound_target', 'stress_low', 'stress_high', 'first_price', 'all_time_high', 'all_time_low'):
                    if p.get(fld) is not None:
                        p[fld] = round(p[fld] * rate, 2)
                as_of_str = datetime.fromordinal(points[-1][0]).date().isoformat()
                gains = ForecastEngine.horizon_gains(p)
                span_days = int(p.get('history_days') or 0)
                # Conserver les potentiels multi-horizons sans figer is_forecast_eligible=False pour les séries 90-179j
                p.update(
                    card=c,
                    current_usd=native_usd,
                    current_eur=current,
                    target_eur=p['target'],
                    currency='EUR',
                    native_currency='USD',
                    fx_rate_used=rate,
                    fx_date_used=fx_date,
                    potential_1y=gains['one_y'],
                    potential_6m=gains['six_m'],
                    potential_2y=gains['two_y'],
                    potential_5y=gains['five_y'],
                    _base_potential_1y=gains['one_y'],
                    net_potential=ForecastEngine.net_after_fees(gains['one_y']),
                    net_potential_1y=ForecastEngine.net_after_fees(gains['one_y']),
                    net_potential_6m=ForecastEngine.net_after_fees(gains['six_m']),
                    net_potential_2y=ForecastEngine.net_after_fees(gains['two_y']),
                    net_potential_5y=ForecastEngine.net_after_fees(gains['five_y']),
                    model=ForecastEngine.VERSION,
                    is_forecast_eligible=True,
                    analysis_quality='historique',
                    source_checks=[dict(
                        provider=self.SOURCE,
                        market=f'TCGplayer EN ({native_usd:.2f} USD → EUR taux BCE {fx_date})',
                        currency='EUR',
                        price=current,
                        date=as_of_str
                    )],
                    basis='Série USD native TCGCSV/TCGplayer (EN), convertie au taux BCE du ' + fx_date + ' ; ' + p.get('basis', ''),
                    status='complete',
                    identity=ident
                )
                # Colonne relationnelle tier cohérente sur l'horizon de référence 1y (>=180j requis pour 1y)
                if span_days >= 180:
                    p_1y = ForecastEngine.scale_to_horizon(p, '1y')
                    indexed_tier = str(p_1y.get('tier') or 'Signal exploratoire')
                    stored_obj = p_1y
                else:
                    indexed_tier = 'Signal exploratoire'
                    p['tier'] = indexed_tier
                    stored_obj = p

                pk = str(c.get('product_kind') or 'card')
                return (
                    ident,
                    ForecastEngine.VERSION,
                    json.dumps(stored_obj, ensure_ascii=False),
                    as_of_str,
                    pk,
                    indexed_tier,
                    current,
                    as_of_str,
                    'historique'
                )
            except (ValueError, KeyError, TypeError, OverflowError):
                return None

        # 2. Lecture par lots, calcul CPU hors verrou DB, puis écriture par batch
        chunk_size = 400
        for offset in range(0, len(all_idents), chunk_size):
            if cancel and cancel():
                break
            chunk_idents = all_idents[offset:offset + chunk_size]
            lo_ident, hi_ident = chunk_idents[0], chunk_idents[-1]

            # Lecture courte sous verrou
            with self.lock, self.db() as db:
                raw_rows = db.execute(
                    'SELECT identity, day, price_usd FROM market_prices '
                    'WHERE source=? AND identity>=? AND identity<=? ORDER BY identity, day',
                    (self.SOURCE, lo_ident, hi_ident)
                ).fetchall()

            # Regroupement et calcul CPU HORS verrou DB et HORS transaction SQLite
            grouped = []
            cur_id = None
            cur_pts = []
            for ident, day_s, price_v in raw_rows:
                if cur_id is not None and ident != cur_id:
                    grouped.append((cur_id, cur_pts))
                    cur_pts = []
                cur_id = ident
                try:
                    cur_pts.append((date.fromisoformat(day_s).toordinal(), float(price_v)))
                except (ValueError, TypeError):
                    continue
            if cur_id is not None:
                grouped.append((cur_id, cur_pts))

            batch = []
            for ident, pts in grouped:
                if cancel and cancel():
                    break
                counted += 1
                row_tuple = score_one(ident, pts)
                if row_tuple is not None:
                    analyzed += 1
                    valid_identities.add(ident)
                    batch.append(row_tuple)

            # Écriture courte par batch
            if batch:
                with self.lock, self.db() as db:
                    db.executemany(sql_upsert, batch)

            if update:
                update(phase='Calcul local des historiques', examined=counted, scored=analyzed)

        if not (cancel and cancel()):
            with self.lock, self.db() as db:
                existing = db.execute('SELECT identity FROM market_scores').fetchall()
                stale = [(v[0],) for v in existing if v[0] not in valid_identities]
                if stale:
                    db.executemany('DELETE FROM market_scores WHERE identity=?', stale)
                db.execute(
                    'INSERT OR REPLACE INTO sync_info(key,value) VALUES(?,?)',
                    ('last_recompute_model', ForecastEngine.VERSION)
                )
        return dict(examined=counted, scored=analyzed, cancelled=bool(cancel and cancel()))

    def scored(self, universe, kind, min_price, max_price, horizon, fx=None):
        if universe not in ('Pokemon', 'Global'):
            return []
        rows = []
        cutoff_day = (datetime.now(timezone.utc).date() - timedelta(days=14)).isoformat()
        query = 'SELECT score_json FROM market_scores WHERE model=?'
        params = [ForecastEngine.VERSION]
        if kind != 'all':
            query += ' AND (product_kind=? OR product_kind="")'
            params.append(kind)
        if min_price is not None:
            query += ' AND (price_eur IS NULL OR price_eur >= ?)'
            params.append(float(min_price))
        if max_price is not None:
            query += ' AND (price_eur IS NULL OR price_eur <= ?)'
            params.append(float(max_price))

        with self.lock, self.db() as db:
            records = db.execute(query, params).fetchall()

        for (raw,) in records:
            try:
                x = json.loads(raw)
                c = x.get('card') or {}
                if kind != 'all' and c.get('product_kind') != kind:
                    continue
                as_of_val = x.get('as_of') or ''
                if as_of_val < cutoff_day and (age_days(as_of_val) is None or age_days(as_of_val) > 14):
                    continue
                row = ForecastEngine.scale_to_horizon(x, horizon)
                if not row.get('is_forecast_eligible') or row.get('potential') is None:
                    continue
                val = row.get('current_eur')
                if val is None or (min_price is not None and val < min_price) or (max_price is not None and val > max_price):
                    continue
                rows.append(row)
            except (ValueError, TypeError, KeyError, ZeroDivisionError):
                continue
        rows.sort(key=lambda x: x.get('potential', -999), reverse=True)
        return rows
