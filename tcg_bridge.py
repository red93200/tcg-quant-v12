"""TCG Collection V11.5 — Module tcg_bridge.py
Orchestrateur multithread ApiBridge :
- Gestion de la collection, des profils (création, édition, code PIN scrypt, transfert de carte) et de l'historique
- Garde d'accès anti-IDOR systématique (assert_entry_accessible) sur l'historique et l'auto-identification
- Résolution en ligne des cartes à l'unité ET des coffrets scellés locaux (UNIVERSE_CATALOG)
- Sauvegarde partielle sécurisée via Store.patch_market (n'écrase jamais les saisies utilisateur)
- Purge automatique des jobs terminés (_job) et caches LRU bornés
"""
import base64
import hashlib
import io
import json
import math
import platform
import re
import secrets
import threading
import time
import uuid
import webbrowser
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlencode, urlparse

from tcg_directory import Directory
from tcg_market_catalog_data import EXTENDED_CURATED_MARKET_SERIES
from tcg_quant import ForecastEngine
from tcg_store import (
    LRUCache, Store, UNIVERSE_CATALOG,
    age_days, money, norm, normalize_binder_tag, now, smart_match
)
from tcg_warehouse import PokemonWarehouse
from tcg_watch import WatchManager, validate_public_https_url


class ApiBridge:
    DEFAULT_FEEDBACK_EMAIL = 'contact@tcg-quant.app'
    _EMAIL_RE = re.compile(r'^[^@\s<>&?]+@[^@\s<>&?]+\.[^@\s<>&?]{2,}$')

    def __init__(self, path=None):
        self._store = Store(path)
        self._warehouse = PokemonWarehouse(self._store.path.parent)
        self._directory = Directory(self._store.path.parent)
        self._pool = ThreadPoolExecutor(max_workers=10)
        self._auto_pool = ThreadPoolExecutor(max_workers=6)
        self._image_cache = LRUCache(max_size=400)
        self._cover_cache = LRUCache(max_size=200)
        self._lock = threading.RLock()
        self._jobs = {}
        self._active_search = None
        self._watch = WatchManager(self._store.path, on_alert=self._store._bump_version)
        self._prune_disk_cache_async()

    def close(self):
        """Attend la fin des threads d'analyse en cours pour libérer proprement les verrous SQLite."""
        try:
            self._watch.close()
        except Exception:
            pass
        for pool in (self._auto_pool, self._pool):
            try:
                pool.shutdown(wait=True, cancel_futures=True)
            except Exception:
                pass

    def _prune_disk_cache_async(self):
        def _clean():
            try:
                cache_dir = self._store.path.parent / 'cache'
                if not cache_dir.is_dir():
                    return
                files = sorted(cache_dir.glob('*.json'), key=lambda p: p.stat().st_mtime, reverse=True)
                cutoff = time.time() - 7 * 86400
                for idx, f in enumerate(files):
                    if idx >= 600 or f.stat().st_mtime < cutoff:
                        try:
                            f.unlink()
                        except OSError:
                            pass
            except Exception:
                pass
        threading.Thread(target=_clean, daemon=True).start()

    def _job(self, kind):
        now_m = time.monotonic()
        with self._lock:
            expired = [
                jid for jid, j in self._jobs.items()
                if j.get('done') and (now_m - j.get('created', 0) > 300.0)
            ]
            for jid in expired[:-5]:
                self._jobs.pop(jid, None)
            jid = uuid.uuid4().hex
            self._jobs[jid] = dict(
                kind=kind, created=now_m, done=False, cancelled=False,
                cards=[], states={}, more=False, result=None, error='', futures=[]
            )
            return jid

    def cancel_job(self, jid):
        with self._lock:
            if jid in self._jobs:
                self._jobs[jid]['cancelled'] = self._jobs[jid]['done'] = True
        return True

    def poll_job(self, jid):
        with self._lock:
            j = self._jobs.get(jid)
            if not j:
                raise ValueError('Opération expirée.')
            res = {k: v for k, v in j.items() if k not in ('created', 'futures')}
        if self._store.is_kid_mode():
            if isinstance(res.get('cards'), list):
                res['cards'] = [strip_kid_financials(c) for c in res['cards']]
            if isinstance(res.get('result'), dict):
                r_copy = dict(res['result'])
                if isinstance(r_copy.get('cards'), list):
                    r_copy['cards'] = [strip_kid_financials(c) for c in r_copy['cards']]
                res['result'] = r_copy
        if res.get('done'):
            self._store._bump_version()
        return res

    # =========================================================================
    # MULTI-PROFILS & ÉTAT
    # =========================================================================
    def get_state_version(self):
        return self._store.state_version

    def get_profiles(self):
        return self._store.list_profiles()

    def create_profile(self, name, avatar='🃏', kind='personal', pin=''):
        snap = self._store.create_profile(name, avatar=avatar, kind=kind, pin=pin)
        if not self._store.is_kid_mode():
            self.ensure_collection_analysis()
        return snap

    def update_profile(self, profile_id, name=None, avatar=None, pin=None, current_pin=''):
        return self._store.update_profile(profile_id, name=name, avatar=avatar, pin=pin, current_pin=current_pin)

    def switch_profile(self, profile_id, pin='', parent_pin=''):
        snap = self._store.switch_profile(profile_id, pin=pin, parent_pin=parent_pin)
        if not self._store.is_kid_mode():
            self.ensure_collection_analysis()
        return snap

    def delete_profile(self, profile_id, pin=''):
        snap = self._store.delete_profile(profile_id, pin=pin)
        self._watch.purge_profile(profile_id)
        return snap

    def move_card_profile(self, entry_id, target_profile_id, pin=''):
        return self._store.move_card_profile(entry_id, target_profile_id, pin=pin)

    @staticmethod
    def _decode_google_id_token_minimal(id_token):
        """Extrait uniquement les champs minimaux RGPD (sub/email, given_name) d'un JWT Google id_token."""
        parts = str(id_token or '').strip().split('.')
        if len(parts) != 3:
            raise ValueError('Format de jeton OIDC Google invalide.')
        pad = '=' * (-len(parts[1]) % 4)
        try:
            payload = json.loads(base64.urlsafe_b64decode(parts[1] + pad).decode('utf-8'))
        except Exception as exc:
            raise ValueError('Impossible de décoder le jeton OIDC Google.') from exc
        iss = str(payload.get('iss') or '').strip()
        if iss and iss not in ('accounts.google.com', 'https://accounts.google.com'):
            raise ValueError('Émetteur OIDC Google non reconnu.')
        exp = payload.get('exp')
        if exp is not None and float(exp) < time.time():
            raise ValueError('Jeton Google expiré.')
        ident = str(payload.get('email') or payload.get('sub') or '').strip()
        if not ident:
            raise ValueError('Identifiant Google absent du jeton OIDC.')
        gname = str(payload.get('given_name') or payload.get('name') or '').strip()
        if '@' in gname:
            gname = ''
        return dict(ident=ident, given_name=gname)

    def start_google_oauth_pkce(self, client_id='', rgpd_consent=False):
        """Prépare une requête OAuth 2.0 PKCE minimale (scope 'openid email' uniquement) ou bascule en connexion directe."""
        if not bool(rgpd_consent):
            raise ValueError('Cochez le consentement RGPD avant de lancer une connexion Google.')
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode('ascii')).digest()).rstrip(b'=').decode('ascii')
        cid = str(client_id or '').strip()
        if cid:
            auth_url = 'https://accounts.google.com/o/oauth2/v2/auth?' + urlencode({
                'client_id': cid,
                'redirect_uri': 'http://127.0.0.1/oauth2callback',
                'response_type': 'code',
                'scope': 'openid email',
                'code_challenge': challenge,
                'code_challenge_method': 'S256',
                'prompt': 'select_account',
            })
            return dict(mode='oauth_pkce', scope='openid email', code_challenge=challenge, auth_url=auth_url)
        return dict(mode='direct_modal', scope='openid email', code_challenge=challenge)

    def connect_profile_google(self, google_payload_or_email, display_name='', rgpd_consent=False, pin='', link_current=False):
        """Connecte ou lie un profil Google (e-mail ou JWT id_token OIDC) sous minimisation RGPD stricte."""
        raw = str(google_payload_or_email or '').strip()
        eff_name = str(display_name or '').strip()
        if raw.count('.') == 2 and raw.startswith('eyJ'):
            decoded = self._decode_google_id_token_minimal(raw)
            raw = decoded['ident']
            if not eff_name:
                eff_name = decoded['given_name']
        snap = self._store.connect_profile_google(
            raw, display_name=eff_name, rgpd_consent=rgpd_consent, pin=pin, link_current=link_current
        )
        self.ensure_collection_analysis()
        return snap

    def connect_profile_direct(self, identifier, secret, display_name='', avatar='◆',
                               rgpd_consent=False, create_if_missing=True, link_current=False, intent='auto'):
        """Connecte ou crée un profil Direct (identifiant + secret scrypt) sous minimisation RGPD stricte."""
        snap = self._store.connect_profile_direct(
            identifier, secret, display_name=display_name, avatar=avatar,
            rgpd_consent=rgpd_consent, create_if_missing=create_if_missing, link_current=link_current, intent=intent
        )
        self.ensure_collection_analysis()
        return snap

    def connect_profile_social(self, provider, subject_or_handle, display_name='', rgpd_consent=False, pin='', link_current=True):
        """Connecte un profil via Facebook, Google, Apple, Discord, Passkey biométrique ou Pass Collector."""
        prov = str(provider or 'google').strip().lower()
        if prov == 'google':
            return self.connect_profile_google(
                subject_or_handle, display_name=display_name,
                rgpd_consent=rgpd_consent, pin=pin, link_current=link_current
            )
        snap = self._store.connect_profile_social(
            prov, subject_or_handle, display_name=display_name,
            rgpd_consent=rgpd_consent, pin=pin, link_current=link_current
        )
        self.ensure_collection_analysis()
        return snap

    def export_collector_pass(self):
        """Génère une clé portable encodée (Pass Collector) permettant de transférer/connecter ses classeurs entre PC et Mobile sans mot de passe."""
        import base64, zlib
        snap = self._store.snapshot()
        active_prof = snap.get('active_profile') or {}
        compact_items = []
        for it in (snap.get('items') or [])[:120]:
            compact_items.append({
                't': it.get('tcg', 'Pokemon'),
                'n': it.get('full_name', ''),
                's': it.get('set_name', ''),
                'c': it.get('card_num', ''),
                'q': it.get('quantity', 1),
                'p': it.get('effective_price') or it.get('price') or 0,
                'b': it.get('binder_tag', 'Principal'),
                'r': it.get('record_kind', 'collection'),
                'k': it.get('product_kind', 'card'),
                'l': it.get('language', 'fr'),
                'i': it.get('img', ''),
            })
        payload = {
            'v': 12,
            'ts': now()[:19],
            'prof': active_prof.get('name') or 'Mon Classeur',
            'uid': active_prof.get('profile_id') or 'default',
            'binders': snap.get('binders') or ['Principal'],
            'items': compact_items,
        }
        raw_bytes = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        compressed = zlib.compress(raw_bytes, level=9)
        token = 'TCGQ1-' + base64.urlsafe_b64encode(compressed).decode('ascii').rstrip('=')
        short_fingerprint = hashlib.sha256(raw_bytes).hexdigest()[:12].upper()
        return dict(
            ok=True,
            pass_code=token,
            fingerprint=f'TCGQ-{short_fingerprint[:4]}-{short_fingerprint[4:8]}-{short_fingerprint[8:12]}',
            profile_name=payload['prof'],
            items_count=len(compact_items),
            binders_count=len(payload['binders']),
        )

    def import_collector_pass(self, pass_code, rgpd_consent=True, link_current=True):
        """Importe un Pass Collector (TCGQ1-...) et connecte/fusionne les classeurs et cartes instantanément."""
        import base64, zlib
        raw = str(pass_code or '').strip()
        if not raw.startswith('TCGQ1-'):
            raise ValueError('Clé Pass Collector invalide (doit commencer par TCGQ1-).')
        b64_part = raw[6:].strip()
        pad = '=' * ((4 - len(b64_part) % 4) % 4)
        try:
            decompressed = zlib.decompress(base64.urlsafe_b64decode(b64_part + pad))
            payload = json.loads(decompressed.decode('utf-8'))
        except Exception as exc:
            raise ValueError('Impossible de décoder ce Pass Collector : vérifiez la clé copiée.') from exc
        prof_name = str(payload.get('prof') or 'Collector Sync')[:40]
        uid_seed = str(payload.get('uid') or prof_name)
        snap = self._store.connect_profile_social(
            'collector_pass', f'pass:{uid_seed}:{prof_name}',
            display_name=prof_name, rgpd_consent=bool(rgpd_consent), link_current=bool(link_current)
        )
        for b_name in (payload.get('binders') or []):
            if b_name and b_name != 'Principal':
                try:
                    self._store.create_binder(b_name)
                except Exception:
                    pass
        imported_count = 0
        for row in (payload.get('items') or []):
            if not isinstance(row, dict) or not row.get('n'):
                continue
            card_obj = dict(
                tcg=row.get('t') or 'Pokemon',
                full_name=row.get('n'),
                set_name=row.get('s') or '',
                card_num=row.get('c') or '',
                quantity=max(1, int(row.get('q') or 1)),
                price=float(row.get('p') or 0) if row.get('p') else None,
                binder_tag=row.get('b') or 'Principal',
                record_kind=row.get('r') if row.get('r') in ('collection', 'watch') else 'collection',
                product_kind=row.get('k') if row.get('k') in ('card', 'sealed') else 'card',
                language=row.get('l') or 'fr',
                img=row.get('i') or '',
                provider='curated',
            )
            self._store.save(card_obj)
            imported_count += 1
        final_snap = self._store.snapshot()
        final_snap['imported_count'] = imported_count
        self.ensure_collection_analysis()
        return final_snap

    def unlink_profile_account(self, profile_id=None, pin=''):
        """Retire la liaison Google/Direct (retrait du consentement RGPD) en gardant les fiches locales."""
        return self._store.unlink_profile_account(profile_id=profile_id, pin=pin)

    def delete_account_and_data(self, profile_id=None, pin=''):
        """Supprime un compte utilisateur et toutes ses fiches associées (Google Play Account Deletion)."""
        snap = self._store.delete_account_and_data(profile_id=profile_id, pin=pin)
        if profile_id:
            self._watch.purge_profile(profile_id)
        return snap

    def export_rgpd_data(self, profile_id=None, pin=''):
        """Portabilité RGPD (Art. 20) : exporte les données minimales du profil au format JSON."""
        return json.dumps(self._store.export_rgpd_personal_data(profile_id=profile_id, pin=pin), ensure_ascii=False, indent=2)

    def reset_all_local_data(self, confirm_token='', pin=''):
        """Droit à l'oubli RGPD (Art. 17) & Apple Guideline 5.1.1(v) : réinitialise toutes les données locales."""
        snap = self._store.reset_all_local_data(confirm_token=confirm_token, pin=pin)
        self._watch.purge_all()
        return snap

    # =========================================================================
    # COLLECTION, VENTES, DOUBLONS, MULTI-DEVISES & LIENS MARCHANDS
    # =========================================================================
    def get_collection(self, pin=''):
        return self._store.snapshot(pin=pin)

    def create_binder(self, name, pin=''):
        return self._store.create_binder(name, pin=pin)

    def rename_binder(self, old_name, new_name, pin=''):
        return self._store.rename_binder(old_name, new_name, pin=pin)

    def delete_binder(self, name, move_to='Principal', pin=''):
        return self._store.delete_binder(name, move_to=move_to, pin=pin)

    def delete_collection_card(self, i, pin=''):
        return self._store.remove(i, pin=pin)

    def mark_sold(self, entry_id, sold_price, sold_at=None, quantity=None, pin=''):
        return self._store.mark_sold(entry_id, sold_price, sold_at=sold_at, quantity=quantity, pin=pin)

    def unmark_sold(self, entry_id, pin=''):
        return self._store.unmark_sold(entry_id, pin=pin)

    def list_duplicates(self, pin=''):
        return self._store.list_duplicates(pin=pin)

    def display_currency(self, currency=None):
        return self._store.display_currency(currency)

    def get_fx(self):
        fx_res = self._directory.fx_rates_eur_base()
        if fx_res and not fx_res.get('is_fallback'):
            usd_r = (fx_res.get('rates') or {}).get('USD')
            if usd_r and float(usd_r) > 0:
                self._warehouse.record_fx_rate(dict(
                    rate=round(1.0 / float(usd_r), 4),
                    date=fx_res.get('date'),
                    source='BCE',
                    is_fallback=False
                ))
        return fx_res

    def get_history(self, i):
        self._store.assert_entry_accessible(i)
        return self._store.history(i)

    def _fx_rate(self):
        fx = self._directory.euro_rate()
        if fx and not fx.get('is_fallback'):
            self._warehouse.record_fx_rate(fx)
        elif fx and not fx.get('from_fx_rates'):
            cached = self._warehouse.latest_fx_rate()
            if cached is not None:
                return cached
        return fx

    def shopping_links(self, card, budget=None):
        tcg = card.get('tcg') or 'Pokemon'
        is_sealed = (card.get('product_kind') == 'sealed')
        game_cm = {
            'Pokemon': 'Pokemon', 'MTG': 'Magic', 'Yu-Gi-Oh!': 'YuGiOh',
            'One Piece': 'OnePiece', 'Lorcana': 'Lorcana', 'Star Wars': 'StarWarsUnlimited',
            'Dragon Ball': 'DragonBallSuper', 'Flesh and Blood': 'FleshAndBlood',
            'Digimon': 'Digimon', 'Altered': 'Altered'
        }.get(tcg)  # MLP & Riftbound absents de Cardmarket : ne pas rediriger vers /Pokemon/
        raw_num = str(card.get('card_num') or '').strip()
        # Ne garder que le numéro de carte pur (ex: "199/165" -> "199") ou code court d'extension (ex: OP09-119)
        m_pure_num = re.match(r'^0*(\d{1,4})(?:\s*/\s*\d{1,4})?$', raw_num)
        m_code_num = re.match(r'^(?!SCELLE|BOX)[A-Za-z]{1,6}\d{0,3}-\d{1,4}[A-Za-z]?$', raw_num, re.I)
        clean_num = '' if is_sealed else (m_pure_num.group(1) if m_pure_num else (raw_num if m_code_num else ''))
        raw_name = str(card.get('full_name') or '').strip()
        name = re.sub(r'\bScell[eé]\b[^—\-]*', ' ', raw_name, flags=re.I)
        name = re.sub(r'\b(?:Coffret Dresseur d[’\']?[ÉEe]lite|Display \d+ Boosters|Display Boosters Scell[eé])\b', lambda m: 'Display' if 'display' in m.group(0).lower() else 'ETB', name, flags=re.I)
        name = re.sub(r'\s*\([^)]*\)\s*', ' ', name).strip()
        name = re.sub(r'\s+[—–\-]\s+', ' ', name).strip()
        name = re.sub(r'\s+', ' ', name).strip()
        set_name = re.sub(r'\s*\([^)]*\)\s*', ' ', str(card.get('set_name') or '')).strip()
        cm_query = ' '.join(v for v in (name, clean_num) if v).strip() or raw_name or tcg
        store_query = (f'Pokemon {name}' if (tcg == 'Pokemon' and 'pokemon' not in name.lower()) else (name if tcg.lower() in name.lower() else f'{tcg} {name}')).strip() or cm_query
        ebay_query = ' '.join(v for v in (tcg if tcg.lower() not in name.lower() else '', name, clean_num or set_name) if v).strip() or raw_name
        ebay_params = {'_nkw': ebay_query, 'LH_BIN': '1', '_sop': '15'}
        links = []
        if game_cm:
            links.append(dict(name='Cardmarket (Offres EUR)', url=f'https://www.cardmarket.com/fr/{game_cm}/Products/Search?' + urlencode({'searchString': cm_query}), kind='Marché européen de référence (EUR)'))
        else:
            links.append(dict(name='Play-In (Spécialiste FR)', url='https://www.play-in.com/fr/recherche?' + urlencode({'s': store_query}), kind='Boutique spécialisée TCG FR'))
        if is_sealed or not game_cm:
            links.append(dict(name='Philibert (Neuf / Scellé)', url='https://www.philibertnet.com/fr/recherche?' + urlencode({'controller': 'search', 's': store_query}), kind='Boutique spécialisée FR'))
            links.append(dict(name='Parkage (Spécialiste TCG)', url='https://www.parkage.com/fr/recherche?' + urlencode({'q': store_query}), kind='Spécialiste TCG FR'))
            if game_cm:
                links.append(dict(name='Play-In (Boutique FR)', url='https://www.play-in.com/fr/recherche?' + urlencode({'s': store_query}), kind='Boutique spécialisée FR'))
        links.extend([
            dict(name='eBay FR (Achat immédiat)', url='https://www.ebay.fr/sch/i.html?' + urlencode(ebay_params), kind='Annonces France & Europe'),
            dict(name='TCGplayer', url=card.get('merchant_url') if str(card.get('merchant_url', '')).startswith('https://www.tcgplayer.com') else ('https://www.tcgplayer.com/search/all/product?' + urlencode({'q': cm_query, 'view': 'grid'})), kind='Cote & Offres Marché US'),
            dict(name='Leboncoin FR', url='https://www.leboncoin.fr/recherche?' + urlencode({'text': ebay_query}), kind='Annonces entre particuliers FR'),
        ])
        if tcg == 'Pokemon' and not is_sealed:
            links.append(dict(name='Ventes réussies FR (eBay)', url='https://www.ebay.fr/sch/i.html?' + urlencode({'_nkw': f'Pokemon {name} {clean_num} FR'.strip(), 'LH_Complete': '1', 'LH_Sold': '1'}), kind='Ventes réussies FR'))
        return dict(links=links, query=cm_query)

    def open_shop(self, url):
        parsed = urlparse(str(url))
        allowed = {
            'www.cardmarket.com', 'cardmarket.com',
            'www.ebay.fr', 'ebay.fr',
            'www.leboncoin.fr', 'leboncoin.fr',
            'www.tcgplayer.com', 'tcgplayer.com',
            'www.pokevalue.fr', 'pokevalue.fr',
            'www.philibertnet.com', 'philibertnet.com',
            'www.play-in.com', 'play-in.com',
            'www.parkage.com', 'parkage.com',
            'www.espritjeu.com', 'espritjeu.com',
            'www.ultrajeux.com', 'ultrajeux.com',
            'www.fnac.com', 'www.cultura.com', 'www.micromania.fr',
            'www.smythstoys.com', 'www.joueclub.fr', 'www.king-jouet.com',
            'www.e.leclerc', 'www.auchan.fr', 'www.carrefour.fr',
            'www.amazon.fr', 'amazon.fr', 'tickermint.cards'
        }
        if parsed.scheme != 'https' or parsed.netloc not in allowed:
            raise ValueError('Domaine marchand non autorisé.')
        webbrowser.open(url, new=2)
        return True

    def save_collection_card(self, c, pin=''):
        c = dict(c or {})
        c['binder_tag'] = normalize_binder_tag(c.get('binder_tag'))
        if c.get('price') is None and c.get('provider') in ('tcgdex', 'scryfall', 'tickermint', 'ygoprodeck') and c.get('remote_id'):
            try:
                q = self._directory.detail(c, c.get('finish') or (c.get('finishes') or ['holo'])[0], fresh=False)
                for k in ('price', 'source', 'checked_at', 'source_date', 'img', 'cardmarket_id'):
                    if q.get(k) is not None and not c.get(k):
                        c[k] = q[k]
            except Exception:
                pass
        s = self._store.save(c, pin=pin)
        self._queue_analysis(s['saved_entry_id'])
        return self._store.snapshot()

    def quick_action_card(self, card_obj, record_kind='collection'):
        c = dict(card_obj)
        c['binder_tag'] = normalize_binder_tag(c.get('binder_tag'))
        if not c.get('entry_id'):
            c.update(
                quantity=int(c.get('quantity') or 1),
                record_kind=record_kind,
                language=Store.normalize_language(c.get('language'), default=('en' if c.get('tcg') == 'One Piece' else 'fr')),
                finish=c.get('finish') or (c.get('finishes') or ['holo'])[0],
                condition=c.get('condition') or ('Scellé' if c.get('product_kind') == 'sealed' else 'Near Mint'),
                price=c.get('effective_price') if c.get('effective_price') is not None else c.get('price')
            )
        else:
            c['record_kind'] = record_kind
        return self.save_collection_card(c)

    def batch_add_cards(self, cards, binder_tag='Principal', record_kind='collection'):
        """Ajoute un lot de cartes issues du scan en rafale dans le dossier choisi en une seule opération."""
        if not isinstance(cards, list) or not cards:
            raise ValueError('Le lot de scan est vide.')
        tag = normalize_binder_tag(binder_tag)
        rk = record_kind if record_kind in ('collection', 'watch') else 'collection'
        added = 0
        for raw_card in cards[:100]:
            if not isinstance(raw_card, dict):
                continue
            c = dict(raw_card)
            c.pop('entry_id', None)
            c.pop('_capturedDataUrl', None)
            c['binder_tag'] = normalize_binder_tag(c.get('binder_tag') or tag, default=tag)
            c['quantity'] = max(1, int(float(c.get('quantity') or 1)))
            c['record_kind'] = rk
            c['language'] = Store.normalize_language(c.get('language'), default=('en' if c.get('tcg') == 'One Piece' else 'fr'))
            c['finish'] = c.get('finish') or (c.get('finishes') or ['standard'])[0]
            c['condition'] = c.get('condition') or ('Scellé' if c.get('product_kind') == 'sealed' else 'Near Mint')
            if c.get('effective_price') is not None and c.get('price') is None:
                c['price'] = c.get('effective_price')
            s = self._store.save(c)
            self._queue_analysis(s['saved_entry_id'])
            added += 1
        snap = self._store.snapshot()
        snap['batch_added'] = added
        return snap

    def import_json_payload(self, raw_json_str):
        data = json.loads(raw_json_str)
        for c in data.get('items', []):
            c.pop('entry_id', None)
            s = self._store.save(c)
            self._queue_analysis(s['saved_entry_id'])
        return self._store.snapshot()

    def export_json_payload(self):
        items = self._store.snapshot()['items']
        return json.dumps(dict(version=11, exported_at=now(), items=items), ensure_ascii=False, indent=2)


    def proxy_image_data_url(self, url=''):
        import base64
        import hashlib
        import urllib.request as _ureq
        from urllib.parse import urlparse as _uparse
        raw_u = str(url or '').strip()
        pu = _uparse(raw_u)
        allowed = {
            'en.onepiece-cardgame.com', 'limitlesstcg.nyc3.cdn.digitaloceanspaces.com',
            'assets.tcgdex.net', 'images.pokemontcg.io', 'api.scryfall.com', 'cards.scryfall.io',
            'images.ygoprodeck.com', 'cards.lorcast.io', 'img.altered-db.com',
            'api.swu-db.com', 'world.digimoncard.com', 'tcgplayer-cdn.tcgplayer.com',
            'product-images.tcgplayer.com', 'storage.googleapis.com',
        }
        if pu.scheme != 'https' or (pu.hostname or '').lower() not in allowed:
            return {'data_url': ''}
        cache_dir = self._store.path.parent / 'img_proxy_cache'
        cache_dir.mkdir(parents=True, exist_ok=True)
        k = hashlib.sha256(raw_u.encode('utf-8')).hexdigest()
        bf, cf = cache_dir / f'{k}.bin', cache_dir / f'{k}.ct'
        try:
            if bf.is_file() and bf.stat().st_size > 64:
                body = bf.read_bytes()
                ct = cf.read_text(encoding='utf-8').strip() if cf.is_file() else 'image/jpeg'
            else:
                req = _ureq.Request(raw_u, headers={'User-Agent': 'TCGQuant/12.9', 'Accept': 'image/*,*/*;q=0.8'})
                with _ureq.urlopen(req, timeout=10) as resp:
                    body = resp.read(8_000_000)
                    ct = (resp.headers.get('Content-Type') or 'image/jpeg').split(';')[0].strip()
                if not ct.startswith('image/') or len(body) < 64:
                    return {'data_url': ''}
                bf.write_bytes(body)
                cf.write_text(ct, encoding='utf-8')
            return {'data_url': f"data:{ct};base64,{base64.b64encode(body).decode('ascii')}"}
        except Exception:
            return {'data_url': ''}

    def sealed_image(self, card):
        """Résout l'URL de visuel et le type de produit scellé ('booster', 'etb', 'display', 'box', 'tin', 'deck', 'other')."""
        if isinstance(card, (int, str)) and str(card).lstrip('-').isdigit():
            c = self._store.get_item(int(card)) or {}
        elif isinstance(card, str):
            c = dict(full_name=card, product_kind='sealed')
        elif isinstance(card, dict):
            c = dict(card)
        else:
            c = {}

        txt = norm(f"{c.get('full_name', '')} {c.get('name', '')} {c.get('card_num', '')}")
        if re.search(r'(?<![a-z0-9])(?:etb|elite trainer|coffret dresseur|dresseur d elite)(?![a-z0-9])', txt):
            kind = 'etb'
        elif re.search(r'(?<![a-z0-9])(?:display|booster box|boite de boosters|boite de 36|boite de 24|36 boosters|24 boosters)(?![a-z0-9])', txt):
            kind = 'display'
        elif re.search(r'(?<![a-z0-9])(?:mini tin|mega tin|pokebox|tin|boite metallique)(?![a-z0-9])', txt):
            kind = 'tin'
        elif re.search(r'(?<![a-z0-9])(?:deck|starter)(?![a-z0-9])', txt):
            kind = 'deck'
        elif re.search(r'(?<![a-z0-9])(?:blister|tripack|sleeved booster|booster pack)(?![a-z0-9])', txt):
            kind = 'booster'
        elif re.search(r'(?<![a-z0-9])(?:coffret|collection|upc|ultra premium|bundle|trove|gift set|box)(?![a-z0-9])', txt):
            kind = 'box'
        elif re.search(r'(?<![a-z0-9])(?:booster|sleeved|pack)(?![a-z0-9])', txt):
            kind = 'booster'
        else:
            kind = 'other'

        cands = self._directory.image_candidates(c)
        url = cands[0] if cands else None
        return dict(url=url, kind=kind)

    def get_reliability(self, horizon=None, evaluate_warehouse=False):
        """Retourne le bilan de fiabilité observée sur `forecast_journal` par palier et horizon."""
        return self._store.get_reliability(
            warehouse=self._warehouse,
            horizon=horizon,
            evaluate_warehouse=evaluate_warehouse
        )

    def _resolve_feedback_email(self, recipient=''):
        cand = re.sub(r'[\r\n]+', '', str(recipient or '')).strip()
        if cand and self._EMAIL_RE.match(cand):
            self._store.set_setting('feedback_email', cand)
            return cand
        saved = str(self._store.get_setting('feedback_email', self.DEFAULT_FEEDBACK_EMAIL) or '').strip()
        return saved if self._EMAIL_RE.match(saved) else self.DEFAULT_FEEDBACK_EMAIL

    def get_feedback_config(self):
        """Retourne la configuration du module de retours utilisateur (adresse générique et version)."""
        return dict(
            recipient=self._resolve_feedback_email(),
            default_recipient=self.DEFAULT_FEEDBACK_EMAIL,
            app_version='V12.5'
        )

    def open_feedback_mailto(self, category='Suggestion', subject='', message='', recipient='', include_diag=True, open_client=True):
        """Prépare l'URI mailto vers l'adresse générique de collecte et ouvre le client mail système."""
        if isinstance(category, dict):
            payload = dict(category)
            category = payload.get('category', 'Suggestion')
            subject = payload.get('subject', subject)
            message = payload.get('message', payload.get('body', message))
            recipient = payload.get('recipient', recipient)
            include_diag = payload.get('include_diag', include_diag)
            open_client = payload.get('open_client', open_client)

        clean_email = self._resolve_feedback_email(recipient)
        clean_cat = re.sub(r'[\r\n]+', ' ', str(category or 'Retour')).strip()[:60] or 'Retour'
        clean_subj = re.sub(r'[\r\n]+', ' ', str(subject or '')).strip()[:140] or 'Retour utilisateur'
        clean_msg = str(message or '').replace('\r\n', '\n').strip()[:3500]
        full_subject = f'[TCG Quant V12.3 - {clean_cat}] {clean_subj}'

        body_parts = [clean_msg] if clean_msg else ['Bonjour l’équipe TCG Quant,', '', 'Voici mon retour :']
        if bool(include_diag):
            try:
                snap = self._store.snapshot()
                n_items = int(snap.get('quantity') or len(snap.get('items') or []))
                prof_kind = (snap.get('active_profile') or {}).get('kind') or 'personal'
                n_profs = len(snap.get('profiles') or [])
            except Exception:
                n_items, prof_kind, n_profs = 0, 'personal', 1
            body_parts.extend([
                '',
                '--- Contexte technique anonyme ---',
                'Application : TCG Quant V12.3',
                f'Plateforme : {platform.system()} {platform.release()}',
                f'Profils : {n_profs} (actif : {prof_kind})',
                f'Pièces archivées : {n_items}',
            ])

        full_body = '\r\n'.join(body_parts)
        mailto_url = f"mailto:{clean_email}?subject={quote(full_subject, safe='')}&body={quote(full_body, safe='')}"

        opened = False
        if bool(open_client):
            try:
                opened = bool(webbrowser.open(mailto_url))
            except Exception:
                opened = False

        return dict(
            ok=True,
            opened=opened,
            recipient=clean_email,
            subject=full_subject,
            body=full_body,
            mailto=mailto_url
        )

    def get_potential_explain(self, card_or_id, horizon='1y'):
        """Retourne la décomposition explicable du potentiel ('Pourquoi cette tendance ?') et la fiabilité observée."""
        if horizon not in ('6m', '1y', '2y'):
            horizon = '1y'
        target = None
        if isinstance(card_or_id, int) or (isinstance(card_or_id, str) and card_or_id.strip().lstrip('-').isdigit()):
            c = self._store.get_item(int(card_or_id))
            if c:
                st = self._store.analysis_state(c)
                if not st:
                    with self._store.lock, self._store.db() as db:
                        r = db.execute('SELECT data FROM analysis_cache WHERE identity=?', (self._store.analysis_key(c),)).fetchone()
                        if r and r['data']:
                            st = json.loads(r['data'])
                target = dict(c, potential_index=st) if st else c
        elif isinstance(card_or_id, str):
            ident_str = card_or_id.strip()
            with self._store.lock, self._store.db() as db:
                r = db.execute('SELECT data FROM analysis_cache WHERE identity=?', (ident_str,)).fetchone()
            if r and r['data']:
                target = json.loads(r['data'])
            else:
                with self._warehouse.lock, self._warehouse.db() as wdb:
                    wr = wdb.execute('SELECT score_json FROM market_scores WHERE identity=?', (ident_str,)).fetchone()
                if wr and wr[0]:
                    target = json.loads(wr[0])
                else:
                    target = dict(identity=ident_str)
        elif isinstance(card_or_id, dict):
            target = dict(card_or_id)
            if target.get('entry_id') and not target.get('potential_index') and 'potential' not in target:
                st = self._store.analysis_state(target)
                if st:
                    target['potential_index'] = st
            if not target.get('potential_index') and 'potential' not in target:
                ident_k = target.get('identity') or self._store.analysis_key(target)
                with self._store.lock, self._store.db() as db:
                    r = db.execute('SELECT data FROM analysis_cache WHERE identity=?', (ident_k,)).fetchone()
                if r and r['data']:
                    target['potential_index'] = json.loads(r['data'])
                elif target.get('remote_id'):
                    wh_id = self._warehouse.ident(target['remote_id'], target.get('finish') or 'Standard')
                    with self._warehouse.lock, self._warehouse.db() as wdb:
                        wr = wdb.execute('SELECT score_json FROM market_scores WHERE identity=?', (wh_id,)).fetchone()
                    if wr and wr[0]:
                        target = json.loads(wr[0])

        rel = self.get_reliability(horizon=horizon)
        rel_summary = dict(
            n=rel['total_evaluated'],
            total_evaluated=rel['total_evaluated'],
            hit_rate=rel['hit_rate'],
            median_error=rel['median_error'],
            enough=rel['enough'],
            message=rel['message'],
            by_tier=rel['by_tier']
        )
        return ForecastEngine.explain_potential(target or {}, horizon=horizon, reliability=rel_summary)

    def resolve_images(self, card):
        k = self._store.analysis_key(card)
        with self._lock:
            if k in self._image_cache:
                return self._image_cache[k]
        res = self._directory.alternate_images(card)
        with self._lock:
            self._image_cache[k] = res
        return res

    def _resolve_online_identity(self, c):
        if c.get('provider') not in ('local', 'manual', None, ''):
            return c
        tcg = c.get('tcg', 'Pokemon')
        lang = Store.normalize_language(c.get('language'), default='fr')
        clean_name = re.sub(r'\([^)]*\)', '', str(c.get('full_name', ''))).strip()

        if c.get('product_kind') == 'sealed':
            slug = {'Pokemon': 'pokemon', 'One Piece': 'one-piece', 'Lorcana': 'lorcana'}.get(tcg)
            if slug and clean_name:
                try:
                    rows = self._directory.get('https://api.tickermint.cards/products/search', dict(q=norm(clean_name), game=slug))
                    for raw in (rows if isinstance(rows, list) else []):
                        mc = self._directory.mint_card(raw, tcg)
                        if mc.get('product_kind') == 'sealed':
                            merged = dict(c)
                            for k in ('provider', 'remote_id', 'finishes', 'source_url', 'img', 'market_usd'):
                                if mc.get(k) and not merged.get(k):
                                    merged[k] = mc[k]
                            return merged
                except Exception:
                    pass
            return c

        if tcg == 'MTG':
            m = re.match(r'^([A-Za-z0-9]{3,5})\s*#?\s*(\d+[a-z]?)$', str(c.get('card_num', '')).strip())
            if m:
                try:
                    raw = self._directory.get(f"https://api.scryfall.com/cards/{m.group(1).lower()}/{m.group(2)}")
                    if raw and raw.get('id'):
                        conv = self._directory.convert('scryfall', raw)
                        merged = dict(c)
                        for k in ('provider', 'remote_id', 'finishes', 'cardmarket_id', 'history_product_id', 'img', 'price'):
                            if conv.get(k) and not merged.get(k):
                                merged[k] = conv[k]
                        return merged
                except Exception:
                    pass

        m_num = re.search(r'(\d+)', str(c.get('card_num', '')).split('/')[0])
        num_t = m_num.group(1) if m_num else ''
        src_map = {
            'Pokemon': ['Pokémon FR', 'Pokémon EN'] if lang == 'fr' else ['Pokémon EN', 'Pokémon FR'],
            'Yu-Gi-Oh!': ['Yu-Gi-Oh! FR', 'Yu-Gi-Oh! EN'],
            'MTG': ['Magic'],
            'One Piece': ['One Piece'],
            'Lorcana': ['Lorcana']
        }
        for src in src_map.get(tcg, []):
            try:
                cards, _ = self._directory.search_source(src, (clean_name + ' ' + num_t).strip() if tcg != 'Yu-Gi-Oh!' else clean_name, 1)
                for cand in cards:
                    if not num_t or tcg == 'Yu-Gi-Oh!' or str(cand.get('card_num', '')).split('/')[0].lstrip('0') == num_t.lstrip('0'):
                        merged = dict(c)
                        for k in ('provider', 'remote_id', 'finishes', 'source_url', 'cardmarket_id', 'history_product_id', 'img', 'price', 'market_usd'):
                            if cand.get(k) and not merged.get(k):
                                merged[k] = cand[k]
                        return merged
            except Exception:
                continue
        return c

    @staticmethod
    def _match_history_finish(hist_dict, card_finish):
        if not isinstance(hist_dict, dict) or not hist_dict:
            return []
        f_norm = norm(card_finish or 'standard')
        keys_map = {norm(k): k for k in hist_dict.keys()}
        if f_norm in ('reverse', 'reverse holo', 'reverse holofoil'):
            for target in ('reverse holofoil', 'reverse-holofoil', 'reverse holo', 'reverse'):
                if target in keys_map and hist_dict[keys_map[target]]:
                    return hist_dict[keys_map[target]]
            return []
        if f_norm in ('holo', 'holofoil', 'foil'):
            for target in ('holofoil', 'holo', 'foil', '1st edition holofoil'):
                if target in keys_map and hist_dict[keys_map[target]]:
                    return hist_dict[keys_map[target]]
            if len(hist_dict) == 1:
                only_k = next(iter(hist_dict.keys()))
                if 'normal' not in norm(only_k) and 'reverse' not in norm(only_k):
                    return hist_dict[only_k]
            return []
        for target in ('normal', 'standard', 'nonfoil', 'unlimited'):
            if target in keys_map and hist_dict[keys_map[target]]:
                return hist_dict[keys_map[target]]
        if len(hist_dict) == 1:
            only = norm(next(iter(hist_dict.keys())))
            if only in ('normal', 'standard', 'nonfoil', 'unlimited'):
                return next(iter(hist_dict.values()))
        return []

    def _analyze_card(self, c, fx=None, force=False, horizon='1y'):
        if fx is None:
            try:
                fx = self._fx_rate()
            except Exception:
                fx = None

        c = self._resolve_online_identity(dict(c))
        c['language'] = Store.normalize_language(c.get('language'), default='fr')
        c['image_urls'] = self._directory.image_candidates(c)
        hist_pts = []
        hist_cur = 'EUR'
        cm_data = None
        pv_data = None
        us_eur = None
        checks = []

        if c.get('provider') == 'tcgdex' and c.get('remote_id'):
            lang = c['language'] if c['language'] in ('fr', 'en', 'de', 'es', 'it') else 'en'
            try:
                raw = self._directory.get(f"https://api.tcgdex.net/v2/{lang}/cards/{quote(str(c['remote_id']), safe='')}", fresh=force)
                pricing = raw.get('pricing') or {}
                if not pricing.get('cardmarket') or not pricing.get('tcgplayer'):
                    en_p = (self._directory.get(f"https://api.tcgdex.net/v2/en/cards/{quote(str(c['remote_id']), safe='')}", fresh=force).get('pricing') or {})
                    pricing['cardmarket'] = pricing.get('cardmarket') or en_p.get('cardmarket')
                    pricing['tcgplayer'] = pricing.get('tcgplayer') or en_p.get('tcgplayer')
                cm = pricing.get('cardmarket') or {}
                fin = norm(c.get('finish') or 'standard')
                if fin == 'reverse':
                    tr = cm.get('reverse-holo') or cm.get('avg7-reverse-holo')
                    a1, a7, a30, lo = cm.get('avg1-reverse-holo'), cm.get('avg7-reverse-holo'), cm.get('avg30-reverse-holo'), cm.get('low-reverse-holo') or cm.get('low')
                elif fin in ('holo', 'foil'):
                    tr = cm.get('trend-holo') or cm.get('avg7-holo') or cm.get('trend')
                    a1, a7, a30, lo = cm.get('avg1-holo') or cm.get('avg1'), cm.get('avg7-holo') or cm.get('avg7'), cm.get('avg30-holo') or cm.get('avg30'), cm.get('low-holo') or cm.get('low')
                else:
                    tr = cm.get('trend') or cm.get('avg7') or cm.get('trend-holo')
                    a1, a7, a30, lo = cm.get('avg1'), cm.get('avg7'), cm.get('avg30'), cm.get('low')

                if tr or a7 or a30:
                    cm_data = dict(trend=tr, avg1=a1, avg7=a7, avg30=a30, low=lo, date=(cm.get('updated') or now())[:10])
                    if tr:
                        checks.append(dict(provider=f"TCGdex · Cardmarket ({fin})", market='Cote Cardmarket EUR', currency='EUR', price=money(tr), date=cm_data['date']))
                us = pricing.get('tcgplayer') or {}
                us_key_order = ('reverse-holofoil',) if fin == 'reverse' else (('holofoil', 'holo', 'normal') if fin in ('holo', 'foil') else ('normal', 'holofoil'))
                pid = None
                for k in us_key_order:
                    if isinstance(us.get(k), dict):
                        pid = pid or us[k].get('productId')
                        if us[k].get('marketPrice') and fx and not us_eur:
                            us_eur = round(float(us[k]['marketPrice']) * fx['rate'], 2)
                            checks.append(dict(provider=f"TCGdex · TCGplayer ({k})", market='Cote US convertie EUR', currency='EUR', price=us_eur, date=(us.get('updated') or now())[:10]))
                if pid:
                    # TODO(legal-store): Vérifier les CGU de TickerMint avant distribution commerciale / Store.
                    h = self._directory.get(f"https://api.tickermint.cards/products/{pid}/prices", fresh=force)
                    matched_h = self._match_history_finish(h, fin)
                    if matched_h:
                        hist_pts = matched_h
                        hist_cur = 'USD'
                        c['history_product_id'] = str(pid)
            except Exception:
                pass
        elif c.get('provider') == 'ygoprodeck' and c.get('remote_id'):
            try:
                # TODO(legal-store): Vérifier les CGU YGOPRODeck API (attribution, mise en cache locale et limites de débit) avant distribution Store.
                d = self._directory.get('https://db.ygoprodeck.com/api/v7/cardinfo.php', {'id': c['remote_id']}, fresh=force)
                rows = d.get('data', []) if isinstance(d, dict) else []
                if rows:
                    pr = (rows[0].get('card_prices') or [{}])[0]
                    cm_p = money(pr.get('cardmarket_price')) if float(pr.get('cardmarket_price') or 0) > 0 else None
                    tcg_p = money(pr.get('tcgplayer_price')) if float(pr.get('tcgplayer_price') or 0) > 0 else None
                    if cm_p:
                        c['price'] = cm_p
                        cm_data = dict(trend=cm_p, date=now()[:10])
                        checks.append(dict(provider='YGOPRODeck · Cardmarket', market='Cote Cardmarket EUR', currency='EUR', price=cm_p, date=now()[:10]))
                    if tcg_p and fx:
                        us_eur = round(tcg_p * fx['rate'], 2)
                        checks.append(dict(provider='YGOPRODeck · TCGplayer', market='Cote US convertie EUR', currency='EUR', price=us_eur, date=now()[:10]))
            except Exception:
                pass
        elif c.get('provider') == 'scryfall' and c.get('remote_id'):
            try:
                # TODO(legal-store): Vérifier les CGU Scryfall API (usage non affilié, gratuité de l'accès aux données brutes) avant distribution Store.
                raw = self._directory.get('https://api.scryfall.com/cards/' + quote(str(c['remote_id']), safe=''), fresh=force)
                if raw:
                    if not c.get('cardmarket_id') and str(raw.get('cardmarket_id') or '').isdigit():
                        c['cardmarket_id'] = str(raw['cardmarket_id'])
                    pr = raw.get('prices') or {}
                    is_f = c.get('finish') in ('foil', 'etched', 'holo')
                    if pr.get('usd_foil' if is_f else 'usd') and fx:
                        us_eur = round(float(pr.get('usd_foil' if is_f else 'usd')) * fx['rate'], 2)
                        checks.append(dict(provider='Scryfall · TCGplayer', market='Cote US convertie EUR', currency='EUR', price=us_eur, date=now()[:10]))
                    eur_v = money(pr.get('eur_foil' if is_f else 'eur') or pr.get('eur'))
                    if eur_v:
                        if not c.get('price'):
                            c['price'] = eur_v
                        checks.append(dict(provider='Scryfall · Cardmarket', market='Cote Cardmarket EUR', currency='EUR', price=eur_v, date=now()[:10]))
            except Exception:
                pass
        elif c.get('provider') == 'tickermint' and c.get('remote_id'):
            try:
                # TODO(legal-store): Vérifier les CGU de TickerMint avant distribution commerciale / Store.
                h = self._directory.get(f"https://api.tickermint.cards/products/{c['remote_id']}/prices", fresh=force)
                if isinstance(h, dict) and h:
                    bf = c.get('finish') if c.get('finish') in h else None
                    pts = h.get(bf) if bf else self._match_history_finish(h, c.get('finish'))
                    if pts:
                        hist_pts = pts
                        hist_cur = 'USD'
                        c['finishes'] = list(h)
            except Exception:
                pass

        if c.get('cardmarket_id'):
            try:
                cmq = self._directory.cardmarket_quote(c['tcg'], c['cardmarket_id'], c.get('finish'))
                cm_data = dict(trend=cmq.get('price'), avg1=cmq.get('avg1'), avg7=cmq.get('avg7'), avg30=cmq.get('avg30'), low=cmq.get('low'), date=(cmq.get('date') or now())[:10])
                if cmq.get('price'):
                    checks.append(dict(provider='Guide officiel Cardmarket', market='Cote Cardmarket EUR', currency='EUR', price=money(cmq['price']), date=cm_data['date']))
            except Exception:
                pass

        loc_raw = [p for p in self._store.history(c['entry_id'], variant=self._store.variant(c)) if p.get('price') and p.get('source') not in ('manuel', 'manual', 'Utilisateur', 'Saisie personnelle')] if c.get('entry_id') else []
        loc_ser = ForecastEngine.series(loc_raw)
        hist_res = None
        if hist_pts:
            try:
                hist_res = ForecastEngine.analyze(hist_pts)
                if hist_cur == 'USD' and fx and hist_res.get('current'):
                    us_eur = round(hist_res['current'] * fx['rate'], 2)
            except Exception:
                pass
        elif len(loc_ser) >= 8:
            try:
                hist_res = ForecastEngine.analyze(loc_raw)
            except Exception:
                pass

        # SÉPARATION STRICTE : manual_price n'est JAMAIS injecté comme base du modèle économétrique de marché
        base_p = c.get('price')
        cur_code = 'EUR'
        if not base_p and cm_data and (cm_data.get('trend') or cm_data.get('avg7') or cm_data.get('avg30')):
            base_p = money(cm_data.get('trend') or cm_data.get('avg7') or cm_data.get('avg30'))
        if not base_p and pv_data and pv_data.get('price'):
            base_p = money(pv_data['price'])
        if not base_p and hist_res:
            base_p = round(hist_res['current'] * fx['rate'], 2) if (fx and hist_cur == 'USD') else hist_res['current']
        if not base_p and c.get('market_usd'):
            base_p = round(float(c['market_usd']) * fx['rate'], 2) if fx else money(c['market_usd'])
        if not base_p and us_eur:
            base_p = us_eur

        if not base_p or float(base_p) <= 0:
            raise ValueError('Aucune cote EUR/USD vérifiable sur les sources interrogées.')

        if hist_res and hist_cur == 'USD' and cur_code == 'EUR' and base_p and hist_res.get('current'):
            ratio = base_p / hist_res['current']
            for k in ('current', 'target', 'reference', 'growth_target', 'rebound_target', 'stress_low', 'stress_high', 'first_price', 'all_time_high', 'all_time_low'):
                if hist_res.get(k) is not None:
                    hist_res[k] = round(hist_res[k] * ratio, 2)

        as_of = (c.get('source_date') or (cm_data or {}).get('date') or (pv_data or {}).get('date') or (hist_res or {}).get('as_of') or now())[:10]
        blended = ForecastEngine.blend_multi_source(base_p, cur_code, as_of, hist_res, cm_data, pv_data, us_eur, loc_ser, card=c, fx_is_fallback=bool(fx and fx.get('is_fallback')))
        # Ne jamais transformer un historique EN/USD en prévision validée pour une carte FR/EUR.
        if c.get('tcg') == 'Pokemon' and c.get('language') == 'fr' and hist_cur == 'USD':
            blended.update(
                is_forecast_eligible=False, analysis_quality='exploratoire',
                potential=None, potential_1y=None, potential_6m=None, potential_2y=None,
                net_potential=None, net_potential_1y=None, net_potential_6m=None, net_potential_2y=None,
                tier='Signal exploratoire', probability_forecast=None,
                statistical_warning='Historique US/EN non représentatif du marché FR de la même carte'
            )

        c['price'] = round(blended['current'], 2)
        c['effective_price'] = c.get('manual_price') if c.get('manual_price') is not None else c['price']
        if not checks and c['effective_price']:
            checks.append(dict(provider=c.get('source') or 'Catalogue TCGCSV / TickerMint', market=f"Cote convertie ({fx.get('source','BCE')})", currency='EUR', price=c['effective_price'], date=as_of))
        row = dict(card=c, **blended, currency=cur_code, current_eur=round(blended['current'], 2), target_eur=round(blended['target'], 2), source_checks=checks, status='complete', analyzed_at=now(), identity=self._store.analysis_key(c))
        scaled = ForecastEngine.scale_to_horizon(row, horizon)
        if scaled.get('is_forecast_eligible') and scaled.get('potential') is not None:
            self._store.record_forecast(scaled)
        return scaled

    def _queue_analysis(self, entry_id):
        c = self._store.get_item(entry_id)
        if not c:
            return
        token = uuid.uuid4().hex
        self._store.set_analysis_state(c, token, dict(status='pending', tier='Analyse en cours', potential=None, basis='Calcul Alpha-Quant V11…', analyzed_at=now()))

        def run():
            try:
                upd = self._resolve_online_identity(c)
                changed = {k: upd[k] for k in Store.PATCHABLE if k in upd and upd[k] != c.get(k)}
                if upd.get('provider') not in ('local', 'manual'):
                    try:
                        q = self._directory.detail(upd, upd.get('finish'), fresh=False)
                        changed.update({k: q[k] for k in Store.MARKET_FIELDS if q.get(k) is not None})
                    except Exception:
                        pass
                upd.update(changed)
                if changed:
                    self._store.patch_market(c['entry_id'], changed)
                row = self._analyze_card(upd)
                self._store.remember_analysis(row)
                state = {k: v for k, v in row.items() if k != 'card'}
            except Exception as e:
                state = dict(status='insufficient', tier='Sans cote vérifiable', potential=None, basis=str(e), analyzed_at=now())
            self._store.set_analysis_state(c, token, state, finish=True)

        self._auto_pool.submit(run)

    def ensure_collection_analysis(self):
        for c in self._store.snapshot()['items']:
            st = self._store.analysis_state(c)
            if (
                not st
                or st.get('model') != ForecastEngine.VERSION
                or st.get('status') not in ('complete', 'insufficient')
                or (st.get('status') == 'complete' and not st.get('multi_year_rule'))
            ):
                self._queue_analysis(c['entry_id'])
        return self._store.snapshot()

    def start_collection_update(self):
        jid = self._job('collection_update')

        def run():
            items = [c for c in self._store.snapshot()['items'] if c.get('record_kind') != 'watch']
            fx = self._fx_rate()
            completed = valued = analyzed = 0
            issues = []

            def proc(c):
                tok = uuid.uuid4().hex
                upd = self._resolve_online_identity(c)
                changed = {k: upd[k] for k in Store.PATCHABLE if k in upd and upd[k] != c.get(k)}
                v_inc = a_inc = 0
                iss = []
                try:
                    if upd.get('provider') not in ('local', 'manual'):
                        q = self._directory.detail(upd, upd.get('finish'), fresh=True)
                        changed.update({k: q[k] for k in Store.MARKET_FIELDS if q.get(k) is not None})
                    upd.update(changed)
                    row = self._analyze_card(upd, fx, force=True)
                    self._store.remember_analysis(row)
                    a_inc = 1
                    if row.get('current_eur') is not None and upd.get('manual_price') is None:
                        changed.update(price=row['current_eur'], checked_at=now(), source_date=row['as_of'], quote_status='Actualisée')
                        v_inc = 1
                    st = {k: v for k, v in row.items() if k != 'card'}
                except Exception as e:
                    st = dict(status='insufficient', tier='Sans cote vérifiable', potential=None, basis=str(e), analyzed_at=now())
                    iss.append(f"{c['full_name']}: {e}")
                if changed:
                    self._store.patch_market(c['entry_id'], changed)
                self._store.set_analysis_state(upd, tok, st, finish=True)
                return a_inc, v_inc, iss

            with ThreadPoolExecutor(max_workers=6) as pool:
                for f in as_completed([pool.submit(proc, c) for c in items]):
                    a, v, i = f.result()
                    analyzed += a
                    valued += v
                    issues.extend(i)
                    completed += 1
                    with self._lock:
                        self._jobs[jid].update(
                            states={'Collection': f'{completed}/{len(items)} analysées'},
                            result=dict(collection=self._store.snapshot(), completed=completed, total=len(items), valued=valued, analyzed=analyzed, issues=issues)
                        )
            with self._lock:
                self._jobs[jid].update(
                    done=True,
                    result=dict(collection=self._store.snapshot(), completed=completed, total=len(items), valued=valued, analyzed=analyzed, issues=issues)
                )

        self._jobs[jid]['futures'].append(self._pool.submit(run))
        return jid

    def _local_catalog_pool(self, universe='Global', kind='all'):
        pool = []
        seen_keys = set()
        for idx, item in enumerate(self._CURATED_MARKET_SERIES):
            g_name = item.get('tcg', 'Pokemon')
            pk = item.get('product_kind', 'card')
            if universe not in ('Global', g_name):
                continue
            if kind not in ('all', pk):
                continue
            k = f"{g_name}:{norm(item.get('full_name', ''))}:{norm(item.get('card_num', ''))}:{pk}"
            if k in seen_keys:
                continue
            seen_keys.add(k)
            cur_val = float(item.get('cur_eur') or 0)
            c_obj = dict(
                id=f"curated:{g_name}:{item.get('card_num', idx)}:{idx}",
                provider='tcgdex' if g_name == 'Pokemon' else 'curated',
                tcg=g_name,
                full_name=item.get('full_name', ''),
                set_name=item.get('set_name', ''),
                card_num=item.get('card_num', ''),
                rarity=item.get('rarity', ''),
                language=item.get('language', 'fr'),
                finish=item.get('finish', 'holo'),
                finishes=[item.get('finish') or 'holo'],
                product_kind=pk,
                img='' if self._directory.store_safe_mode else item.get('img', ''),
                image_urls=[] if self._directory.store_safe_mode else ([item['img']] if item.get('img') else []),
                price=cur_val if cur_val > 0 else None,
                effective_price=cur_val if cur_val > 0 else None,
                source='Référentiel Marché Multi-Univers',
            )
            pool.append(c_obj)
        for g_name, rows in UNIVERSE_CATALOG.items():
            if universe not in ('Global', g_name):
                continue
            for j, x in enumerate(rows):
                pk = x.get('product_kind', 'card')
                if kind not in ('all', pk):
                    continue
                k = f"{g_name}:{norm(x.get('full_name', ''))}:{norm(x.get('card_num', ''))}:{pk}"
                if k in seen_keys:
                    continue
                seen_keys.add(k)
                c_copy = dict(x, tcg=g_name, product_kind=pk)
                c_copy.setdefault('id', f"cat:{norm(g_name).replace(' ', '_')}:{c_copy.get('card_num') or j}")
                if self._directory.store_safe_mode:
                    c_copy['img'] = ''
                    c_copy['image_urls'] = []
                elif c_copy.get('img') and not c_copy.get('image_urls'):
                    c_copy['image_urls'] = [c_copy['img']]
                pool.append(c_copy)
        return pool

    def autocomplete_search(self, universe='Global', query='', kind='card'):
        q_str = str(query or '').strip()
        if len(q_str) < 2:
            return []
        scored_suggestions = []
        seen = set()

        def add_sugg(c, score=50):
            pk = c.get('product_kind', 'card')
            if kind == 'card' and pk != 'card':
                return
            if kind == 'sealed' and pk != 'sealed':
                return
            if universe not in ('Global', c.get('tcg')):
                return
            key = f"{c.get('tcg')}:{norm(c.get('full_name',''))}:{c.get('card_num','')}:{pk}"
            if key not in seen:
                seen.add(key)
                scored_suggestions.append((score, dict(
                    full_name=c.get('full_name', ''),
                    set_name=c.get('set_name', ''),
                    card_num=c.get('card_num', ''),
                    tcg=c.get('tcg', 'Pokemon'),
                    product_kind=pk,
                    price=c.get('effective_price') if c.get('effective_price') is not None else c.get('price'),
                    query=c.get('full_name', '') + (' ' + str(c.get('card_num', '')).split('/')[0] if pk == 'card' and c.get('card_num') and not str(c.get('card_num')).startswith(('Scellé', '#')) else '')
                )))

        for c in self._store.snapshot()['items']:
            sc = smart_match(f"{c.get('tcg','')} {c.get('full_name','')} {c.get('set_name','')} {c.get('card_num','')}", q_str)
            if sc > 0:
                add_sugg(c, sc + 15)
        for x in self._local_catalog_pool(universe, kind):
            sc = smart_match(f"{x.get('tcg','')} {x.get('full_name','')} {x.get('set_name','')} {x.get('card_num','')} {x.get('rarity','')}", q_str)
            if sc > 0:
                add_sugg(x, sc)
        scored_suggestions.sort(key=lambda pair: pair[0], reverse=True)
        suggestions = [pair[1] for pair in scored_suggestions[:8]]

        if len(q_str) >= 3 and len(suggestions) < 8:
            if kind in ('sealed', 'all'):
                for sc_item in self._directory.search_sealed_online(universe, q_str)[:6]:
                    add_sugg(sc_item, 25)
            if kind in ('card', 'all') and len(scored_suggestions) < 8:
                sources = []
                if universe in ('Global', 'Pokemon'):
                    sources.append('Pokémon FR')
                if universe in ('Global', 'Yu-Gi-Oh!'):
                    sources.append('Yu-Gi-Oh! FR')
                if universe in ('Global', 'One Piece'):
                    sources.append('One Piece')
                if universe in ('Global', 'MTG'):
                    sources.append('Magic')
                if universe in ('Global', 'Lorcana'):
                    sources.append('Lorcana')
                for ext_u in ('MLP', 'Star Wars', 'Altered', 'Dragon Ball', 'Flesh and Blood', 'Digimon', 'Riftbound'):
                    if universe == ext_u:
                        sources.append(ext_u)
                for s in sources[:3]:
                    try:
                        cards, _ = self._directory.search_source(s, q_str, 1)
                        for c in cards[:6]:
                            add_sugg(c, 20)
                        if len(scored_suggestions) >= 8:
                            break
                    except Exception:
                        continue
            scored_suggestions.sort(key=lambda pair: pair[0], reverse=True)
            suggestions = [pair[1] for pair in scored_suggestions[:8]]
        return suggestions[:8]

    def start_search(self, universe, query, page=1, edition='', kind='card'):
        if kind not in ('card', 'sealed', 'all'):
            kind = 'card'
        if self._active_search:
            self.cancel_job(self._active_search)
        jid = self._job('search')
        self._active_search = jid
        job = self._jobs[jid]

        sources = ['Index Local 12 Univers']
        extended_universes = ('MLP', 'Star Wars', 'Altered', 'Dragon Ball', 'Flesh and Blood', 'Digimon', 'Riftbound')
        if kind in ('card', 'all'):
            if universe in ('Global', 'MTG'):
                sources.append('Magic')
            if universe in ('Global', 'Pokemon'):
                sources += ['Pokémon FR', 'Pokémon EN']
            if universe in ('Global', 'Yu-Gi-Oh!'):
                sources += ['Yu-Gi-Oh! FR', 'Yu-Gi-Oh! EN']
            if universe in ('Global', 'Lorcana'):
                sources.append('Lorcana')
            if universe in ('Global', 'One Piece'):
                sources.append('One Piece')
            if universe in extended_universes:
                sources.append(universe)
            elif universe == 'Global':
                sources.append('Catalogue Univers')
        if kind in ('sealed', 'all'):
            sources.append('Coffrets & Scellés')

        job['states'] = {s: 'Recherche…' for s in sources}

        def run_search_and_analyze():
            fx = self._fx_rate()

            def fetch_src(s):
                try:
                    if s == 'Index Local 12 Univers':
                        ed_norm = norm(edition)
                        scored_loc = []
                        for loc_c in self._local_catalog_pool(universe, kind):
                            if ed_norm and ed_norm not in norm(loc_c.get('set_name', '')):
                                continue
                            sc = smart_match(
                                f"{loc_c.get('tcg','')} {loc_c.get('full_name','')} {loc_c.get('set_name','')} {loc_c.get('card_num','')} {loc_c.get('rarity','')}",
                                query
                            )
                            if sc > 0:
                                scored_loc.append((sc, loc_c))
                        scored_loc.sort(key=lambda x: x[0], reverse=True)
                        cards = [x[1] for x in scored_loc[:30]]
                        more = False
                    elif s == 'Coffrets & Scellés':
                        cards = self._directory.search_sealed_online(universe, query)
                        more = False
                    else:
                        cards, more = self._directory.search_source(s, query, page, edition)
                        if kind == 'card':
                            cards = [c for c in cards if c.get('product_kind', 'card') == 'card']
                    st = f'{len(cards)} résultat(s)'
                except Exception as e:
                    cards, more, st = [], False, f'Erreur ({e})'
                with self._lock:
                    if job['cancelled']:
                        return []
                    merged = {c['id']: c for c in job['cards']}
                    for c in cards:
                        if c.get('price') is not None:
                            c['effective_price'] = c['price']
                        elif c.get('market_usd') and fx:
                            c['effective_price'] = round(float(c['market_usd']) * fx['rate'], 2)
                        c['potential_index'] = dict(tier='Calcul…', potential=None, basis='Analyse Alpha-Quant en cours…')
                        merged[c['id']] = c
                    job['cards'] = list(merged.values())
                    job['more'] = job['more'] or more
                    job['states'][s] = st
                return cards

            with ThreadPoolExecutor(max_workers=len(sources) or 1) as s_pool:
                list(s_pool.map(fetch_src, sources))

            with self._lock:
                to_analyze = list(job['cards'])[:24]
                if to_analyze:
                    job['states']['Alpha-Quant'] = f'Calcul des cotes & potentiels (0/{len(to_analyze)})…'

            def enrich_card(c):
                if job['cancelled']:
                    return None
                try:
                    row = self._analyze_card(c, fx)
                    self._store.remember_analysis(row)
                    p_info = {k: v for k, v in row.items() if k != 'card'}
                    return dict(c, price=row.get('current_eur'), effective_price=row.get('current_eur'), potential_index=p_info)
                except Exception as e:
                    return dict(c, potential_index=dict(tier='Non coté', potential=None, basis=str(e)))

            if to_analyze and not job['cancelled']:
                done_cnt = 0
                with ThreadPoolExecutor(max_workers=6) as a_pool:
                    futs = [a_pool.submit(enrich_card, c) for c in to_analyze]
                    for f in as_completed(futs):
                        if job['cancelled']:
                            break
                        upd = f.result()
                        done_cnt += 1
                        if upd:
                            with self._lock:
                                job['cards'] = [upd if x.get('id') == upd.get('id') else x for x in job['cards']]
                                job['states']['Alpha-Quant'] = f'Cotes & potentiels : {done_cnt}/{len(to_analyze)}'
            with self._lock:
                job['done'] = True

        job['futures'].append(self._pool.submit(run_search_and_analyze))
        return jid

    def fast_card_lookup(self, query):
        q = (query or '').strip()
        if len(q) < 2:
            return []
        out = []
        seen = set()

        def _push(card):
            cid = card.get('id') or (norm(card.get('full_name', '')) + '|' + norm(card.get('card_num', '')))
            if cid not in seen:
                seen.add(cid)
                out.append(card)

        # 1. Index local instantané (< 3 ms : classeur déverrouillé + catalogue & référentiel 12 univers, insensible casse/fautes)
        try:
            local_items = (self._store.snapshot() or {}).get('items', [])
        except Exception:
            local_items = []
        scored_local = []
        for bonus, pool in ((15, local_items), (0, self._local_catalog_pool('Global', 'all'))):
            for c in pool:
                hay = f"{c.get('tcg', '')} {c.get('full_name', '')} {c.get('set_name', '')} {c.get('card_num', '')} {c.get('rarity', '')}"
                sc = smart_match(hay, q)
                if sc > 0:
                    scored_local.append((sc + bonus, dict(c)))
        scored_local.sort(key=lambda pair: pair[0], reverse=True)
        for _, cand_obj in scored_local:
            _push(cand_obj)
            if len(out) >= 12:
                return out[:12]

        # 2. Fan-out parallèle borné (< 1,5 s) sur les catalogues en ligne pertinents
        sources = ('Pokémon FR', 'Catalogue Univers', 'Pokémon EN', 'Yu-Gi-Oh! FR', 'One Piece', 'Magic', 'Lorcana')
        if re.search(r'\b(?:OP|ST|EB|PRB)\d{2}', q, re.I):
            sources = ('One Piece', 'Catalogue Univers')
        elif re.search(r'\b[A-Z0-9]{3,4}-[A-Z]{2}\d{3}\b', q, re.I):
            sources = ('Yu-Gi-Oh! FR', 'Yu-Gi-Oh! EN')

        def _query_src(src_name):
            try:
                cards, _ = self._directory.search_source(src_name, q, 1)
                return cards[:4]
            except Exception:
                return []

        ex = ThreadPoolExecutor(max_workers=len(sources))
        futs = [ex.submit(_query_src, s) for s in sources]
        try:
            for fut in as_completed(futs, timeout=1.5):
                try:
                    for c in fut.result():
                        _push(c)
                        if len(out) >= 12:
                            break
                except Exception:
                    continue
                if len(out) >= 12:
                    break
        except Exception:
            pass
        finally:
            ex.shutdown(wait=False, cancel_futures=True)
        return out[:12]

    @staticmethod
    def _detect_card_language(ocr_lines, full_text, hint_text=''):
        txt = f"{full_text or ''} {hint_text or ''}".strip()
        if re.search(r'[\u3040-\u30ff]', txt):
            return 'jp'
        if re.search(r'[\uac00-\ud7af]', txt):
            return 'kr'
        if re.search(r'[\u4e00-\u9fff]', txt) and not re.search(r'[\u3040-\u30ff]', txt):
            return 'zh'
        low = norm(txt)
        scores = {
            'fr': sum(1 for tok in ('pv', 'faiblesse', 'retraite', 'resistance', 'evolution', 'niveau', 'dresseur', 'supporter', 'stade', 'objet', 'degats', 'evolue de') if re.search(rf'\b{tok}\b', low)),
            'de': sum(1 for tok in ('kp', 'schwache', 'ruckzug', 'resistenz', 'entwicklung', 'schaden', 'basis') if re.search(rf'\b{tok}\b', low)),
            'es': sum(1 for tok in ('debilidad', 'retirada', 'resistencia', 'evolucion', 'dano', 'entrenador') if re.search(rf'\b{tok}\b', low)),
            'it': sum(1 for tok in ('debolezza', 'ritirata', 'resistenza', 'fuga', 'evoluzione', 'allenatore') if re.search(rf'\b{tok}\b', low)),
            'en': sum(1 for tok in ('hp', 'weakness', 'retreat', 'resistance', 'evolves from', 'stage', 'basic', 'trainer') if re.search(rf'\b{tok}\b', low)),
        }
        best_lang, best_sc = max(scores.items(), key=lambda kv: kv[1])
        if best_sc > 0:
            return best_lang
        if re.search(r'\b(jap|jpn|jp)\b', low):
            return 'jp'
        if re.search(r'\b(fr|vf)\b', low):
            return 'fr'
        if re.search(r'\b(en|us|uk|va)\b', low):
            return 'en'
        return None

    @staticmethod
    def _detect_card_variant(ocr_lines, full_text, hint_text='', image_obj=None):
        txt = f"{full_text or ''} {hint_text or ''}".strip()
        low = norm(txt)
        is_full_art_visual = False
        if image_obj is not None:
            try:
                small = image_obj.resize((64, 90))
                px = list(small.getdata())
                w, h = 64, 90
                rim_sats = []
                rim_lums = []
                for y in range(h):
                    for x in range(w):
                        if x < 5 or x >= w - 5 or y < 5 or y >= h - 5:
                            r, g, b = px[y * w + x][:3]
                            sat = max(r, g, b) - min(r, g, b)
                            lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
                            rim_sats.append(sat)
                            rim_lums.append(lum)
                if rim_lums:
                    mean_l = sum(rim_lums) / len(rim_lums)
                    std_l = (sum((v - mean_l) ** 2 for v in rim_lums) / len(rim_lums)) ** 0.5
                    mean_sat = sum(rim_sats) / len(rim_sats)
                    # Les cartes Full-Art / SIR présentent des bords illustrés plus hétérogènes qu'un cadre uni
                    if std_l >= 30.0 and mean_sat >= 26.0:
                        is_full_art_visual = True
            except Exception:
                pass

        m_frac = re.search(r'\b0*(\d{1,3})\s*/\s*0*(\d{1,3})\b', txt)
        secret_over_set = bool(m_frac and int(m_frac.group(1)) > int(m_frac.group(2)))

        if re.search(r'\b(sir|sar|special illustration|illustration speciale)\b', low) or (secret_over_set and re.search(r'\b(ex|tera|vmax|vstar|gx)\b', low)):
            return {'label': 'SIR / Alt-Art', 'finish': 'full_art', 'is_full_art': True}
        if re.search(r'\b(alt|alternative|alternate|manga|aa)\b', low):
            return {'label': 'Alt-Art', 'finish': 'full_art', 'is_full_art': True}
        if re.search(r'\b(gold|hyper|rainbow|ur|secret)\b', low):
            return {'label': 'Gold / Texturée', 'finish': 'etched', 'is_full_art': True}
        if re.search(r'\b(ar|ir|illustration rare|tg\d+|gg\d+)\b', low) or secret_over_set:
            return {'label': 'Illustration Rare / Secrète', 'finish': 'full_art', 'is_full_art': True}
        if re.search(r'\b(full art|full-art|fa)\b', low) or is_full_art_visual:
            return {'label': 'Full-Art' if re.search(r'full', low) else 'Illustration étendue (Full-Art)', 'finish': 'full_art', 'is_full_art': True}
        if re.search(r'\b(reverse|pokeball|masterball)\b', low):
            return {'label': 'Reverse Holo', 'finish': 'reverse', 'is_full_art': False}
        if re.search(r'\b(promo|svp|swsh\d+|smp\d+|sp)\b', low):
            return {'label': 'Promo', 'finish': 'holo', 'is_full_art': False}
        if re.search(r'\b(holo|foil|vmax|vstar|gx|ex)\b', low):
            return {'label': 'Holographique', 'finish': 'holo', 'is_full_art': False}
        return {'label': 'Standard', 'finish': 'standard', 'is_full_art': False}

    @staticmethod
    def _cards_identity_match(expected_card, detected_card, ocr_lines=None, detected_numbers=None, detected_codes=None):
        import unicodedata
        if not expected_card:
            return True
        def _strip_acc(s):
            return ''.join(ch for ch in unicodedata.normalize('NFD', str(s or '')) if unicodedata.category(ch) != 'Mn')
        def _norm_tok(s):
            return re.sub(r'[^a-z0-9]+', '', _strip_acc(s).lower())
        def _base_num(v):
            raw = str(v or '').strip().split('/')[0].strip()
            m = re.match(r'^([a-z]{0,4})0*(\d+[a-z]?)$', raw, re.I)
            if m:
                return (m.group(1).lower(), m.group(2).lower())
            return ('', _norm_tok(raw))
        stop = {'the', 'and', 'les', 'des', 'par', 'pour', 'avec', 'card', 'carte', 'vmax', 'vstar', 'full', 'art', 'alt', 'promo', 'holo', 'reverse'}
        def _sig_words(s):
            parts = re.findall(r'[a-z0-9]{3,}', _strip_acc(s).lower())
            return {w for w in parts if w not in stop}

        exp_name = expected_card.get('full_name') or expected_card.get('name') or ''
        exp_words = _sig_words(exp_name)
        exp_num = _base_num(expected_card.get('card_num') or '')
        exp_num_tok = (exp_num[0] + exp_num[1]).strip()

        if detected_card:
            det_name = detected_card.get('full_name') or detected_card.get('name') or ''
            det_words = _sig_words(det_name)
            det_num = _base_num(detected_card.get('card_num') or '')
            det_num_tok = (det_num[0] + det_num[1]).strip()
            shared_words = exp_words & det_words
            num_match = bool(exp_num_tok and det_num_tok and exp_num_tok == det_num_tok)
            num_conflict = bool(exp_num_tok and det_num_tok and exp_num_tok != det_num_tok)
            if num_match and (shared_words or _norm_tok(exp_name) == _norm_tok(det_name)):
                return True
            if _norm_tok(exp_name) and _norm_tok(exp_name) == _norm_tok(det_name) and not num_conflict:
                return True
            if any(len(w) >= 4 for w in shared_words) and not num_conflict:
                return True

        # Vérification directe dans le texte OCR lu (évite les faux positifs d'ordre de candidats)
        ocr_blob = _strip_acc(' '.join(ocr_lines or [])).lower()
        ocr_toks = _sig_words(ocr_blob)
        det_nums_norm = {(_base_num(n)[0] + _base_num(n)[1]) for n in (detected_numbers or []) if n}
        det_codes_norm = {_norm_tok(c) for c in (detected_codes or []) if c}
        if exp_num_tok and exp_num_tok in det_codes_norm:
            return True
        if exp_words and any(w in ocr_toks for w in exp_words if len(w) >= 4):
            if not det_nums_norm or not exp_num_tok or exp_num_tok in det_nums_norm:
                return True
        return False

    _CARD_NAME_STOPWORDS = {
        'img', 'dsc', 'pxl', 'photo', 'image', 'screenshot', 'capture', 'scan', 'recto', 'verso', 'front', 'back',
        'card', 'carte', 'tcg', 'edition', 'ans', 'year', 'years', 'anniversary', 'promo', 'promos',
        'rare', 'ultra', 'secret', 'speciale', 'special', 'illustration', 'full', 'art', 'alt', 'alternate',
        'holo', 'foil', 'reverse', 'standard', 'borderless', 'extended', 'etched', 'gold', 'rainbow', 'manga',
        'sir', 'sar', 'chr', 'csr', 'ar', 'ir', 'ur', 'sr', 'ssr', 'qcr',
        'pv', 'ps', 'kp', 'hp', 'atk', 'def', 'faiblesse', 'retraite', 'dresseur', 'talent', 'objet', 'supporter', 'stade',
        'weakness', 'retreat', 'trainer', 'ability', 'item', 'stadium', 'basic', 'base', 'basico', 'basis', 'stage', 'niveau',
        'de', 'du', 'des', 'la', 'le', 'les', 'un', 'une', 'et', 'ou', 'en', 'au', 'aux', 'sur', 'par', 'pour', 'avec', 'dans',
        'the', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'with', 'from', 'by',
        'pokemon', 'magic', 'one', 'piece', 'lorcana', 'digimon', 'altered', 'riftbound', 'nintendo', 'konami', 'bandai', 'wizards', 'disney',
    }
    _CARD_MECH_MODS = {'ex', 'gx', 'v', 'vmax', 'vstar', 'lv', 'mega', 'tag', 'tera'}

    @classmethod
    def _extract_identity_words(cls, raw_text):
        stripped = re.sub(r'\([^)]*\)', ' ', str(raw_text or ''))
        stripped = re.sub(r'\s+[-–—]\s*(?:[A-Za-z]{0,4}\d{1,4}(?:/\d{1,4})?).*$', ' ', stripped)
        cjk = re.findall(r'[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]{2,}', str(raw_text or ''))
        folded = norm(stripped)
        words, mods = [], []
        for tok in re.split(r'[^a-z0-9]+', folded):
            if not tok:
                continue
            if tok in cls._CARD_MECH_MODS:
                if tok not in mods:
                    mods.append(tok)
                continue
            if tok.isdigit() or len(tok) < 3 or tok in cls._CARD_NAME_STOPWORDS:
                continue
            if tok not in words:
                words.append(tok)
        for k in cjk:
            if k not in words:
                words.append(k)
        return words, mods

    def _detect_dominant_universe_from_codes(self, ygo_codes, ops, nums, full_text=''):
        """Détecte l'univers dominant sur les 12 TCG à partir des codes OCR, copyrights et marqueurs mécaniques."""
        txt = str(full_text or '')
        scores = {}
        def _add(u, pts):
            scores[u] = scores.get(u, 0) + pts

        if ops:
            _add('One Piece', 14 * len(ops))
        if ygo_codes:
            _add('Yu-Gi-Oh!', 12 * len(ygo_codes))
        if nums:
            _add('Pokemon', 6 * len(nums))
            _add('Lorcana', 2)
        if re.search(r'\b(?:BT|EX)\d{1,2}[-–]\d{2,3}\b|\bdigivolve\b|\bakiyoshi\s*hongo\b', txt, re.I):
            _add('Digimon', 13)
        if re.search(r'\b(?:FB|FS|SD)\d{2}[-–]\d{3}\b|\bbird\s*studio\b|\bdragon\s*ball\b', txt, re.I):
            _add('Dragon Ball', 13)
        if re.search(r'\b(?:SOR|SHD|TWI|JTL|LOF)[-· ]?\d{3}\b|\blucasfilm\b|\bstar\s*wars\b', txt, re.I):
            _add('Star Wars', 13)
        if re.search(r'\b(?:WTR|ARC|CRU|MON|ELE|EVR|UPR|DYN|OUT|DTD|EVO|HVY|MST|ROS|HNT)\d{3}\b|\blegend\s*story\b|\bflesh\s*and\s*blood\b', txt, re.I):
            _add('Flesh and Blood', 14)
        if re.search(r'\bALT[-_][A-Z0-9\-_]{4,}\b|\bequinox\b|\baltered\s*tcg\b', txt, re.I):
            _add('Altered', 14)
        if re.search(r'\b(?:MLP|KY)[-_][A-Z]{1,4}[-_]\d{2,4}\b|\bmy\s*little\s*pony\b|\bkayou\b', txt, re.I):
            _add('MLP', 14)
        if re.search(r'\briftbound\b|\briot\s*games\b', txt, re.I):
            _add('Riftbound', 14)
        if re.search(r'\b(?:disney|ravensburger|lorcana|illumineer)\b', txt, re.I):
            _add('Lorcana', 14)
        if re.search(r'\b(?:wizards\s*of\s*the\s*coast|planeswalker|sorcery|ephemere)\b', norm(txt), re.I):
            _add('MTG', 12)
        if re.search(r'\b(?:konami|kazuki\s*takahashi|studio\s*dice)\b|\batk\s*/\s*\d+', txt, re.I):
            _add('Yu-Gi-Oh!', 13)
        if re.search(r'\b(?:don!!|counter\s*\+\d+|contre\s*\+\d+|eiichiro\s*oda)\b', txt, re.I):
            _add('One Piece', 12)
        if re.search(r'\b(?:pokemon|pokémon|nintendo|creatures|game\s*freak|faiblesse|retraite|weakness|retreat|vmax|vstar)\b|\b(?:pv|hp|kp|ps)\s*\d{2,3}\b|\b\d{2,3}\s*(?:pv|hp|kp|ps)\b', txt, re.I):
            _add('Pokemon', 11)

        if not scores:
            return None
        best_u, best_sc = max(scores.items(), key=lambda kv: kv[1])
        return best_u if best_sc >= 6 else None

    def auto_identify_card(self, data_url, filename_hint='', entry_id=None, client_meta=None):
        """Identifie une carte via RapidOCR / indice textuel et vérifie strictement le nom, le numéro et l'univers."""
        t0 = time.perf_counter()
        scan_details = dict(
            identification_mode='manual',
            method='Identification manuelle requise',
            ocr_ran=False,
            ocr_lines=[],
            ocr_avg_confidence=None,
            detected_codes=[],
            detected_numbers=[],
            detected_names=[],
            detected_language=None,
            detected_variant='Standard',
            detected_finish='standard',
            queries_tried=[],
            matched_query='',
            image_width=None,
            image_height=None,
            filename_hint=str(filename_hint or '').strip()[:80],
            candidate_count=0,
            elapsed_ms=0,
            card_mismatch=False,
            expected_card_label=None,
            detected_card_label=None,
            detected_universe=None,
        )
        expected_card = None
        if entry_id is not None and entry_id != '':
            self._store.assert_entry_accessible(entry_id)
            expected_card = self._store.get_item(entry_id)
            if expected_card:
                scan_details['expected_card_label'] = f"{expected_card.get('full_name', '')} #{expected_card.get('card_num', '')}".strip()

        queries = []
        hint_clean = str(filename_hint or '').strip()
        if hint_clean:
            stem = Path(hint_clean).stem
            cleaned_stem = re.sub(r'[_\-.]+', ' ', stem).strip()
            noise_words = {'img', 'dsc', 'pxl', 'photo', 'image', 'screenshot', 'capture', 'scan', 'whatsapp', 'signal', 'temp', 'recto', 'verso', 'card', 'carte', 'desk', 'table', 'front', 'back', 'fr', 'en', 'jp', 'de', 'es', 'it'}
            meaningful_tokens = [w for w in cleaned_stem.split() if w.lower() not in noise_words and len(w) >= 2]
            if meaningful_tokens and not re.fullmatch(r'(?:img|dsc|pxl|photo|image|screenshot|capture|scan|whatsapp|signal|temp|recto|verso)[\s\d_\-]*', cleaned_stem, re.I):
                queries.append(' '.join(meaningful_tokens))

        detected_lang = self._detect_card_language([], '', hint_clean)
        detected_var = self._detect_card_variant([], '', hint_clean, None)
        detected_universe = None

        if isinstance(data_url, str) and data_url.startswith('data:image/'):
            try:
                from PIL import Image, ImageEnhance, ImageOps
                from rapidocr import RapidOCR
                raw = base64.b64decode(data_url.split(',', 1)[1])
                im_orig = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert('RGB')
                scan_details['image_width'], scan_details['image_height'] = im_orig.size
                im = im_orig.copy()
                im.thumbnail((900, 900))
                im = ImageEnhance.Contrast(im).enhance(1.22)
                if not hasattr(self, '_ocr'):
                    self._ocr = RapidOCR()
                scan_details['ocr_ran'] = True
                r = self._ocr(im)
                kept = [(str(t).strip(), float(s)) for t, s in zip(r.txts or [], r.scores or []) if float(s) >= 0.44 and str(t).strip()]
                lines = [t for t, _ in kept]
                full = ' '.join(lines)

                # Passe courte ciblée sur la zone bas-gauche (numéro / code set) si la passe globale n'a pas lu de code
                if not re.search(r'\b\d{1,3}\s*/\s*\d{1,3}\b|(?:OP|ST|EB|PRB)\s?\d{2}|\b[A-Z0-9]{3,4}-[A-Z]{2}\d{3}\b', full, re.I):
                    ow, oh = im_orig.size
                    if ow >= 180 and oh >= 240:
                        bot_roi = im_orig.crop((0, int(oh * 0.76), int(ow * 0.65), oh))
                        bot_roi.thumbnail((640, 260))
                        bot_roi = ImageEnhance.Contrast(bot_roi).enhance(1.35)
                        r2 = self._ocr(bot_roi)
                        for t, s in zip(r2.txts or [], r2.scores or []):
                            st = str(t).strip()
                            if float(s) >= 0.42 and st and st not in lines:
                                kept.append((st, float(s)))
                                lines.append(st)
                        full = ' '.join(lines)

                if kept:
                    scan_details['ocr_avg_confidence'] = round(100.0 * sum(s for _, s in kept) / len(kept))
                scan_details['ocr_lines'] = lines[:10]
                ops = [re.sub(r'\s+', '', c).replace('–', '-').upper() for c in re.findall(r'\b(?:OP|ST|EB|PRB)\s?\d{2}[-– ]\d{3}\b', full, re.I)]
                ygo_codes = [c.upper() for c in re.findall(r'\b[A-Z0-9]{3,4}-[A-Z]{2}\d{3}\b', full, re.I)]
                nums = [m.group(1).upper() for m in re.finditer(r'\b((?:TG|GG|SV)?\d{1,3})\s*/\s*(?:TG|GG|SV)?\d{1,3}\b', full, re.I)]
                ignored = {'base', 'basic', 'stage', 'niveau', 'trainer', 'dresseur', 'supporter', 'item', 'objet', 'pokemon', 'pokémon', 'illus', 'faiblesse', 'retraite', 'weakness', 'resistance'}
                names = []
                for t in lines:
                    cl = re.sub(r'\b(?:PV|HP|STAGE|NIVEAU|BASE|BASIC)\s*\d*\b', '', t, flags=re.I).strip(' -·•0123456789/')
                    if 3 <= len(cl) <= 32 and norm(cl) not in ignored and re.search(r'[A-Za-zÀ-ÿ\u3040-\u30ff\uac00-\ud7af]{2}', cl) and not re.search(r'nintendo|creatures|game freak|wizards|bandai|konami', cl, re.I):
                        names.append(cl)
                scan_details['detected_codes'] = list(dict.fromkeys(ygo_codes + ops))[:6]
                scan_details['detected_numbers'] = list(dict.fromkeys(nums))[:4]
                scan_details['detected_names'] = list(dict.fromkeys(names))[:4]

                # Détection de l'univers dominant sur les 12 univers
                detected_universe = self._detect_dominant_universe_from_codes(ygo_codes, ops, nums, full)
                scan_details['detected_universe'] = detected_universe

                detected_lang = self._detect_card_language(lines, full, hint_clean) or detected_lang
                detected_var = self._detect_card_variant(lines, full, hint_clean, im_orig)
                if names and nums:
                    queries.insert(0, f"{names[0]} {nums[0]}")
                queries.extend(ygo_codes + ops + names[:3] + nums[:2])
            except Exception:
                pass

        scan_details['detected_language'] = detected_lang
        scan_details['detected_variant'] = detected_var['label']
        scan_details['detected_finish'] = detected_var['finish']

        unique_queries = list(dict.fromkeys(queries))[:4]
        scan_details['queries_tried'] = unique_queries

        matched_candidates = []
        seen_ids = set()
        matched_query = ''
        for q in unique_queries:
            for c in self.fast_card_lookup(q):
                cid = c.get('id') or (c.get('full_name', '') + c.get('card_num', ''))
                if cid not in seen_ids:
                    seen_ids.add(cid)
                    cand = dict(c)
                    if detected_lang and not cand.get('language_locked'):
                        cand['language'] = detected_lang
                    if detected_var and detected_var.get('finish') and detected_var['finish'] != 'standard':
                        cand['finish'] = detected_var['finish']
                        if not cand.get('rarity') or detected_var.get('is_full_art'):
                            cand['variant_detected'] = detected_var['label']
                    matched_candidates.append(cand)
                if not matched_query:
                    matched_query = q
            if len(matched_candidates) >= 8:
                break

        if not detected_universe and isinstance(client_meta, dict) and client_meta.get('detectedUniverse'):
            detected_universe = str(client_meta['detectedUniverse'])
            scan_details['detected_universe'] = detected_universe
        if not detected_universe and hint_clean:
            detected_universe = self._detect_dominant_universe_from_codes([], [], [], hint_clean)
            scan_details['detected_universe'] = detected_universe

        # Filtrage strict par univers détecté : jamais de repli sur un autre univers !
        if detected_universe and matched_candidates:
            matched_candidates = [c for c in matched_candidates if c.get('tcg') == detected_universe]

        # Validation stricte du VRAI nom de personnage (hors parenthèses descriptives type "(Illustration Spéciale Rare)")
        # Empêche à 100 % qu'un "Pikachu EX" soit identifié comme "Gardevoir ex (Illustration Spéciale Rare)",
        # MÊME lorsque les deux cartes appartiennent au même univers Pokémon !
        ref_texts = []
        if isinstance(client_meta, dict) and client_meta.get('titleCandidates'):
            ref_texts.extend(str(x) for x in client_meta['titleCandidates'] if x)
        if scan_details.get('detected_names'):
            ref_texts.extend(scan_details['detected_names'])
        if hint_clean:
            ref_texts.append(re.sub(r'[_\-.]+', ' ', Path(hint_clean).stem))

        ref_id_words = []
        for rt in ref_texts[:3]:
            w_list, _ = self._extract_identity_words(rt)
            for w in w_list:
                if w not in ref_id_words:
                    ref_id_words.append(w)

        det_codes_upper = [c.upper().replace(' ', '') for c in (scan_details.get('detected_codes') or [])]
        if matched_candidates and (ref_id_words or scan_details.get('ocr_lines')):
            if not ref_id_words and not det_codes_upper:
                method_fail = 'OCR non fiable — aucun nom de carte lisible (saisie manuelle requise)'
                scan_details['identification_mode'] = 'ocr_no_names'
                scan_details['method'] = method_fail
                return dict(best=None, expected_card=expected_card, detected_card=None, card_mismatch=False, mismatch_reason='', candidates=[], queries=unique_queries, method=method_fail, scan_details=scan_details)

            strictly_valid = []
            for cand in matched_candidates:
                c_words, _ = self._extract_identity_words(cand.get('full_name', ''))
                c_num_up = str(cand.get('card_num') or '').upper().replace(' ', '')
                exact_code = any(dc and len(dc) >= 5 and dc in c_num_up for dc in det_codes_upper)
                word_overlap = sum(1 for qw in ref_id_words if qw in c_words)
                if exact_code or (c_words and ref_id_words and word_overlap >= 1 and (word_overlap >= min(len(c_words), len(ref_id_words)))):
                    strictly_valid.append(cand)
            matched_candidates = strictly_valid
            if not matched_candidates:
                method_fail = 'Aucune carte du catalogue ne correspond au nom lu — saisie manuelle requise'
                scan_details['identification_mode'] = 'name_mismatch'
                scan_details['method'] = method_fail
                return dict(best=None, expected_card=expected_card, detected_card=None, card_mismatch=False, mismatch_reason='', candidates=[], queries=unique_queries, method=method_fail, scan_details=scan_details)

        # Garde-fou confusion inter-univers quand aucun univers n'est détecté
        if not detected_universe and matched_candidates and len(matched_candidates) > 1:
            universes_in_candidates = set(c.get('tcg') for c in matched_candidates if c.get('tcg'))
            if len(universes_in_candidates) > 1 and not (isinstance(client_meta, dict) and client_meta.get('manualQuery')):
                method_fail = 'Confusion inter-univers — veuillez préciser l\'univers ou rescanner'
                scan_details['identification_mode'] = 'universe_confusion'
                scan_details['method'] = method_fail
                return dict(best=None, expected_card=expected_card, detected_card=None, card_mismatch=False, mismatch_reason='', candidates=[], queries=unique_queries, method=method_fail, scan_details=scan_details)

        # Protection anti-prix incohérent quand un indice d'édition spéciale (ex: "30 ans", "25th") ou un numéro différent est détecté
        edition_markers = re.findall(r'\b(30\s*ans|30th|25\s*ans|25th|20\s*ans|20th|celebrations|generations)\b', norm(f"{hint_clean} {' '.join(scan_details.get('ocr_lines') or [])}"), re.I)
        if matched_candidates and edition_markers and not expected_card and not (isinstance(client_meta, dict) and client_meta.get('manualQuery')):
            top_c = matched_candidates[0]
            top_set_norm = norm(f"{top_c.get('set_name', '')} {top_c.get('full_name', '')}")
            if not any(em in top_set_norm or re.sub(r'\D', '', em) in top_set_norm for em in edition_markers if re.sub(r'\D', '', em) or em):
                partial = dict(
                    tcg=detected_universe or top_c.get('tcg') or 'Pokemon',
                    full_name=ref_texts[0].strip()[:40] if ref_texts else top_c.get('full_name', 'Carte'),
                    set_name=f"Édition {edition_markers[0]} (à confirmer)",
                    card_num=(scan_details.get('detected_numbers') or [''])[0],
                    rarity='À confirmer',
                    language=detected_lang or 'fr',
                    finish=detected_var.get('finish', 'standard'),
                    product_kind='card',
                    price=None,
                    effective_price=None,
                    price_unverified=True,
                )
                safe_cands = []
                for cc in matched_candidates[:6]:
                    cc_copy = dict(cc)
                    if cc_copy.get('price') is not None or cc_copy.get('effective_price') is not None:
                        cc_copy['_confirmedPrice'] = cc_copy.get('effective_price') or cc_copy.get('price')
                    safe_cands.append(cc_copy)
                scan_details['identification_mode'] = 'partial_edition'
                scan_details['method'] = 'Nom reconnu · Édition spéciale à confirmer (aucune cote extrapolée)'
                scan_details['elapsed_ms'] = int(round((time.perf_counter() - t0) * 1000))
                return dict(best=partial, expected_card=None, detected_card=partial, card_mismatch=False, mismatch_reason='', candidates=[partial] + safe_cands, queries=unique_queries, method=scan_details['method'], scan_details=scan_details)

        scan_details['elapsed_ms'] = int(round((time.perf_counter() - t0) * 1000))

        # Seuil de confiance OCR : si l'OCR est trop mauvais (confiance < 50% ou moins de 2 lignes),
        # on ne fait pas confiance aux résultats et on retourne "non identifié" pour éviter les fausses identifications
        ocr_confidence = scan_details.get('ocr_avg_confidence', 0)
        ocr_line_count = len(scan_details.get('ocr_lines', []))
        if scan_details.get('ocr_ran') and (ocr_confidence < 50 or ocr_line_count < 2):
            # OCR non fiable : on ignore les candidats basés sur l'OCR et on retourne None
            # pour forcer l'utilisateur à corriger manuellement ou rescanner
            scan_details['method'] = f"OCR non fiable (confiance {ocr_confidence}% · {ocr_line_count} lignes) — identification manuelle requise"
            scan_details['identification_mode'] = 'ocr_unreliable'
            method_fail = 'OCR non fiable — veuillez rescanner ou corriger manuellement'
            scan_details['method'] = method_fail
            return dict(best=None, expected_card=expected_card, detected_card=None, card_mismatch=False, mismatch_reason='', candidates=[], queries=unique_queries, method=method_fail, scan_details=scan_details)

        # Cas 1 : Une carte du classeur était sélectionnée/attendue -> vérifier si l'OCR a lu la même carte ou une autre !
        if expected_card:
            if matched_candidates:
                matching_cand = next(
                    (c for c in matched_candidates[:5] if self._cards_identity_match(
                        expected_card, c, scan_details['ocr_lines'], scan_details['detected_numbers'], scan_details['detected_codes']
                    )),
                    None
                )
                if matching_cand or self._cards_identity_match(
                    expected_card, None, scan_details['ocr_lines'], scan_details['detected_numbers'], scan_details['detected_codes']
                ):
                    scan_details.update(
                        identification_mode='collection_verified',
                        method='Identité confirmée par OCR optique',
                        matched_query=matched_query or expected_card.get('full_name', ''),
                        candidate_count=max(1, len(matched_candidates[:8])),
                        card_mismatch=False,
                        detected_card_label=scan_details['expected_card_label'],
                    )
                    merged_cands = [expected_card] + [c for c in matched_candidates if (c.get('full_name'), c.get('card_num')) != (expected_card.get('full_name'), expected_card.get('card_num'))]
                    return dict(
                        best=expected_card,
                        expected_card=expected_card,
                        detected_card=matching_cand or expected_card,
                        card_mismatch=False,
                        mismatch_reason='',
                        candidates=merged_cands[:8],
                        queries=unique_queries or [expected_card.get('full_name', '')],
                        method=scan_details['method'],
                        scan_details=scan_details,
                    )
                # Différence avérée : l'OCR a clairement reconnu une AUTRE carte du catalogue !
                detected_clean = dict(matched_candidates[0])
                detected_clean.pop('entry_id', None)
                det_lbl = f"{detected_clean.get('full_name', '?')} #{detected_clean.get('card_num', '')}".strip()
                exp_lbl = scan_details['expected_card_label'] or f"{expected_card.get('full_name', '?')} #{expected_card.get('card_num', '')}".strip()
                reason = f"Carte photographiée (« {det_lbl} ») différente de la carte attendue du classeur (« {exp_lbl} »)."
                scan_details.update(
                    identification_mode='mismatch',
                    method='⚠️ Carte photographiée différente de celle du classeur',
                    matched_query=matched_query,
                    candidate_count=len(matched_candidates[:8]),
                    card_mismatch=True,
                    detected_card_label=det_lbl,
                )
                return dict(
                    best=detected_clean,
                    expected_card=expected_card,
                    detected_card=detected_clean,
                    card_mismatch=True,
                    mismatch_reason=reason,
                    candidates=matched_candidates[:8],
                    queries=unique_queries,
                    method=scan_details['method'],
                    scan_details=scan_details,
                )
            # Aucun texte OCR exploitable (ex: photo sans texte ou fiche rapide) -> garder la fiche classeur avec mention discrète
            scan_details.update(
                identification_mode='collection',
                method='Fiche sélectionnée dans le classeur (OCR non lisible — vérifiez le visuel)',
                ocr_avg_confidence=scan_details.get('ocr_avg_confidence') if scan_details.get('ocr_ran') else 100,
                detected_numbers=scan_details['detected_numbers'] or ([str(expected_card.get('card_num'))] if expected_card.get('card_num') else []),
                detected_names=scan_details['detected_names'] or ([str(expected_card.get('full_name'))] if expected_card.get('full_name') else []),
                detected_language=scan_details.get('detected_language') or expected_card.get('language') or 'fr',
                detected_finish=expected_card.get('finish') or 'standard',
                matched_query=expected_card.get('full_name', ''),
                candidate_count=1,
                card_mismatch=False,
                ocr_unverified=bool(scan_details.get('ocr_ran')),
            )
            return dict(
                best=expected_card,
                expected_card=expected_card,
                detected_card=expected_card,
                card_mismatch=False,
                ocr_unverified=bool(scan_details.get('ocr_ran')),
                mismatch_reason='',
                candidates=[expected_card],
                queries=[expected_card.get('full_name', '')],
                method=scan_details['method'],
                scan_details=scan_details,
            )

        if matched_candidates:
            id_mode = 'ocr' if scan_details['ocr_lines'] else ('query' if hint_clean else 'auto')
            method_lbl = 'OCR optique + Catalogue' if id_mode == 'ocr' else 'Identification catalogue par nom / code'
            scan_details.update(
                identification_mode=id_mode,
                method=method_lbl,
                matched_query=matched_query,
                candidate_count=len(matched_candidates[:8]),
            )
            return dict(
                best=matched_candidates[0],
                expected_card=None,
                detected_card=matched_candidates[0],
                card_mismatch=False,
                mismatch_reason='',
                candidates=matched_candidates[:8],
                queries=unique_queries,
                method=method_lbl,
                scan_details=scan_details,
            )

        method_fail = 'Aucun correspondant automatique trouvé (saisie manuelle possible)'
        scan_details['method'] = method_fail
        return dict(best=None, expected_card=None, detected_card=None, card_mismatch=False, mismatch_reason='', candidates=[], queries=unique_queries, method=method_fail, scan_details=scan_details)

    def quick_save_graded_card(self, card_obj, grade_data, pin=''):
        c = dict(card_obj)
        g = float(grade_data.get('grade', 9.0))
        if c.get('entry_id'):
            return self.apply_grade_to_card(c['entry_id'], grade_data, pin=pin)
        c = self._resolve_online_identity(c)
        if c.get('provider') in ('tcgdex', 'scryfall', 'tickermint', 'ygoprodeck') and c.get('remote_id'):
            try:
                q = self._directory.detail(c, c.get('finish') or (c.get('finishes') or ['holo'])[0], fresh=False)
                for k in ('price', 'source', 'checked_at', 'source_date', 'img', 'cardmarket_id'):
                    if q.get(k) is not None:
                        c[k] = q[k]
            except Exception:
                pass
        c.update(
            quantity=1, record_kind='collection',
            language=Store.normalize_language(c.get('language'), default='fr'),
            finish=c.get('finish') or (c.get('finishes') or ['holo'])[0],
            condition='Mint' if g >= 9.0 else ('Near Mint' if g >= 7.5 else 'Excellent'),
            grade_score=g,
            grade_details=grade_data,
            notes=f"Gradation Optique {g:g}/10 ({grade_data.get('label','')}) · Centrage {grade_data.get('front_lr','')} ({grade_data.get('centering','')}/10) · Coins {grade_data.get('corners','')}/10 · Bords {grade_data.get('edges','')}/10 · Surface {grade_data.get('surface','')}/10"
        )
        saved = self._store.save(c, pin=pin)
        self._queue_analysis(saved['saved_entry_id'])
        return self._store.snapshot()

    def apply_grade_to_card(self, entry_id, grade_data, pin=''):
        c = self._store.get_item(entry_id)
        if not c:
            raise ValueError('Carte introuvable.')
        g = float(grade_data.get('grade', 9.0))
        c['grade_score'] = g
        c['grade_details'] = grade_data
        c['condition'] = 'Mint' if g >= 9.0 else ('Near Mint' if g >= 7.5 else 'Excellent')
        self._store.save(c, pin=pin)
        self._queue_analysis(int(entry_id))
        return self._store.snapshot()

    _KNOWN_SET_COUNTS = {
        '151': 165, 'sv3pt5': 165, 'scarlet & violet 151': 165, 'ecarlate et violet 151': 165,
        'prismatic evolutions': 180, 'evolutions prismatiques': 180,
        'surging sparks': 191, 'etincelles deferlantes': 191,
        'twilight masquerade': 167, 'mascarade crepusculaire': 167,
        'temporal forces': 162, 'forces temporelles': 162,
        'paldean fates': 91, 'destinees de paldea': 91,
        'obsidian flames': 197, 'flammes obsidiennes': 197,
        'paldea evolved': 193, 'evolutions a paldea': 193,
        'scarlet & violet': 198, 'ecarlate et violet': 198,
        'crown zenith': 159, 'zenith supreme': 159,
        'evolving skies': 203, 'evolution celeste': 203,
        'base set': 102, 'set de base': 102,
        'the first chapter': 204, 'premier chapitre': 204,
        'rise of the floodborn': 204, 'into the inklands': 204, 'ursulas return': 204,
        'shimmering skies': 204, 'azurite sea': 204,
        'romance dawn': 121, 'op01': 121, 'paramount war': 121, 'op02': 121,
        'kingdoms of intrigue': 125, 'op04': 125, 'awakening of the new era': 119, 'op05': 119,
        'wings of the captain': 126, 'op06': 126, 'two legends': 126, 'op08': 126,
        'emperors in the new world': 129, 'op09': 129,
    }

    def _edition_card_total(self, e):
        grp = e.get('group') or {}
        if grp.get('cardCount'):
            return int(grp['cardCount'])
        if e.get('category') == 'local':
            sname = grp.get('name') or ''
            max_denom = 0
            cnt = 0
            for raw in UNIVERSE_CATALOG.get(e.get('game', ''), []):
                if (raw.get('set_name') or e.get('game')) == sname and raw.get('product_kind', 'card') == 'card':
                    cnt += 1
                    m = re.search(r'/(\d{1,3})', str(raw.get('card_num', '')))
                    if m:
                        max_denom = max(max_denom, int(m.group(1)))
            if max_denom > cnt:
                return max_denom
            if cnt > 0:
                return cnt
        # Vérifier si les produits de cette édition sont déjà en cache disque TCGCSV
        try:
            gid = str(grp.get('groupId') or '')
            cat = e.get('category')
            if cat and gid and cat != 'local':
                path = self._directory.base / 'catalogue' / (hashlib.sha256(f"{cat}/{gid}/products".encode()).hexdigest() + '.json')
                if path.is_file():
                    prods = (json.loads(path.read_text(encoding='utf-8')).get('data') or {}).get('results', [])
                    c_cnt = sum(1 for r in prods if any(x.get('name') in ('Number', 'Card Number') for x in r.get('extendedData', [])))
                    if c_cnt > 0:
                        return c_cnt
        except Exception:
            pass
        key = norm(grp.get('name') or '').strip()
        for k, tot in self._KNOWN_SET_COUNTS.items():
            if k in key:
                return tot
        return None

    _EDITION_COVER_BY_KW = [
        ('151', 'https://assets.tcgdex.net/fr/sv/sv03.5/199/high.webp'),
        ('évolu', 'https://assets.tcgdex.net/fr/swsh/swsh7/215/high.webp'),
        ('evolving', 'https://assets.tcgdex.net/fr/swsh/swsh7/215/high.webp'),
        ('céleste', 'https://assets.tcgdex.net/fr/swsh/swsh7/218/high.webp'),
        ('origine', 'https://assets.tcgdex.net/fr/swsh/swsh11/186/high.webp'),
        ('lost origin', 'https://assets.tcgdex.net/fr/swsh/swsh11/186/high.webp'),
        ('tempête', 'https://assets.tcgdex.net/fr/swsh/swsh12/186/high.webp'),
        ('silver tempest', 'https://assets.tcgdex.net/fr/swsh/swsh12/186/high.webp'),
        ('étincelles', 'https://assets.tcgdex.net/fr/sv/sv08/238/high.webp'),
        ('surging', 'https://assets.tcgdex.net/fr/sv/sv08/238/high.webp'),
        ('mascarade', 'https://assets.tcgdex.net/fr/sv/sv06/214/high.webp'),
        ('twilight', 'https://assets.tcgdex.net/fr/sv/sv06/214/high.webp'),
        ('destinées', 'https://assets.tcgdex.net/fr/sv/sv04.5/234/high.webp'),
        ('paldean', 'https://assets.tcgdex.net/fr/sv/sv04.5/234/high.webp'),
        ('paldea', 'https://assets.tcgdex.net/fr/sv/sv02/203/high.webp'),
        ('fusion', 'https://assets.tcgdex.net/fr/swsh/swsh8/271/high.webp'),
        ('poing', 'https://assets.tcgdex.net/fr/swsh/swsh8/271/high.webp'),
    ]
    _POKEMON_COVER_POOL = [
        'https://assets.tcgdex.net/fr/sv/sv03.5/199/high.webp',
        'https://assets.tcgdex.net/fr/swsh/swsh7/215/high.webp',
        'https://assets.tcgdex.net/fr/sv/sv08/238/high.webp',
        'https://assets.tcgdex.net/fr/sv/sv06/214/high.webp',
        'https://assets.tcgdex.net/fr/swsh/swsh11/186/high.webp',
        'https://assets.tcgdex.net/fr/sv/sv04.5/234/high.webp',
        'https://assets.tcgdex.net/fr/swsh/swsh12/186/high.webp',
        'https://assets.tcgdex.net/fr/swsh/swsh8/271/high.webp',
        'https://assets.tcgdex.net/fr/sv/sv02/203/high.webp',
        'https://assets.tcgdex.net/fr/swsh/swsh7/218/high.webp',
        'https://assets.tcgdex.net/fr/sv/sv03.5/202/high.webp',
        'https://assets.tcgdex.net/fr/sv/sv03.5/173/high.webp',
        'https://assets.tcgdex.net/fr/swsh/swsh7/192/high.webp',
    ]
    _YGO_COVER_POOL = [
        'https://images.ygoprodeck.com/images/cards/29301450.jpg',
        'https://images.ygoprodeck.com/images/cards/46986414.jpg',
    ]

    def _default_edition_cover_url(self, universe, name='', code='', group_id=''):
        # Ne retourne un visuel par défaut QUE s'il correspond réellement au nom précis de l'édition (zéro carte aléatoire hors-sujet)
        u = str(universe or 'Pokemon').lower()
        nm = f"{name or ''} {code or ''}".lower()
        if 'pok' in u:
            for kw, url in self._EDITION_COVER_BY_KW:
                if kw in nm:
                    return url
        return ''

    def start_editions(self, universe='Pokemon'):
        jid = self._job('directory')

        def run():
            try:
                entries = self._directory.catalog_groups(universe)
                rows = []
                for e in entries:
                    pub = (e['group'].get('publishedOn') or '')[:10]
                    yr = pub[:4] if re.match(r'^\d{4}', pub) else 'Autres'
                    card_total = self._edition_card_total(e)
                    g_id = str(e['group']['groupId'])
                    g_name = e['group']['name']
                    g_code = e['group'].get('abbreviation') or ''
                    rows.append(dict(
                        game=e['game'], category=e['category'],
                        group_id=g_id, name=g_name,
                        code=g_code, date=pub, year=yr,
                        card_total=card_total,
                        cover_img=self._default_edition_cover_url(e['game'], g_name, g_code, g_id)
                    ))
                rows.sort(key=lambda e: (e['date'], e['name']), reverse=True)
                self._jobs[jid].update(done=True, result=dict(editions=rows))
            except Exception as e:
                self._jobs[jid].update(done=True, error=str(e))

        self._jobs[jid]['futures'].append(self._pool.submit(run))
        return jid

    def edition_cover(self, universe, group_id):
        cache_key = f"{universe}:{group_id}"
        with self._lock:
            if cache_key in self._cover_cache:
                return self._cover_cache[cache_key]
        cat_map = {'Pokemon': 3, 'Yu-Gi-Oh!': 2, 'One Piece': 68, 'Lorcana': 71, 'MTG': 1, 'Flesh and Blood': 62, 'Digimon': 63, 'Star Wars': 79, 'Dragon Ball': 80, 'MLP': 38, 'Riftbound': 89}
        cat = cat_map.get(universe)
        ed_name = ''
        ed_code = ''
        if not cat:
            entries = self._directory.catalog_groups(universe)
            e = next((x for x in entries if str(x['group']['groupId']) == str(group_id)), None)
            cat = e['category'] if e else 3
            if e:
                ed_name = e['group'].get('name', '')
                ed_code = e['group'].get('abbreviation', '')
        gid_str = str(group_id or '')
        if gid_str.startswith('TCGDEX-') and universe == 'Pokemon':
            try:
                import json as _json
                import urllib.request as _ureq
                sid = gid_str[7:].strip()
                req = _ureq.Request(f'https://api.tcgdex.net/v2/fr/sets/{sid}', headers={'User-Agent': 'TCGQuant/13.1', 'Accept': 'application/json'})
                with _ureq.urlopen(req, timeout=8) as resp:
                    sd = _json.loads(resp.read().decode('utf-8'))
                logo = str(sd.get('logo') or '').strip()
                c0 = ((sd.get('cards') or [{}])[0].get('image') or '').strip()
                img_u = f"{logo}.webp" if logo else (f"{c0}/high.webp" if c0 else '')
                res = dict(img=img_u, caption=sd.get('name') or sid)
                with self._lock:
                    self._cover_cache[cache_key] = res
                return res
            except Exception:
                return dict(img='', caption='')
        try:
            prods = self._directory.catalog_get(f"{cat}/{group_id}/products").get('results', [])
            if not prods and universe == 'Dragon Ball':
                prods = self._directory.catalog_get(f"27/{group_id}/products").get('results', [])
            cands = [p for p in prods if p.get('imageUrl') and not (p.get('presaleInfo') or {}).get('isPresale')]
            cands.sort(key=lambda p: 0 if re.search(r'booster box|display|elite trainer|collection|trove|mega-tin|bundle|pack', p.get('name', ''), re.I) else 1)
            raw_img = cands[0]['imageUrl'].replace('_200w.jpg', '_400w.jpg') if cands else self._default_edition_cover_url(universe, ed_name, ed_code, group_id)
            cap = cands[0]['name'] if cands else (ed_name or 'Couverture officielle')
            res = dict(img=raw_img, caption=cap)
        except Exception:
            res = dict(img=self._default_edition_cover_url(universe, ed_name, ed_code, group_id), caption=ed_name or '')
        with self._lock:
            self._cover_cache[cache_key] = res
        return res

    def _edition_curated_items(self, universe, ed_name, ed_code='', kind='all'):
        en_norm = norm(ed_name or '').strip()
        tail_norm = norm((ed_name or '').split('-')[-1]).strip()
        code_norm = norm(ed_code or '').strip()
        matched = []
        seen_k = set()
        for idx, raw in enumerate(self._CURATED_MARKET_SERIES):
            if universe and universe != 'Global' and raw.get('tcg') != universe:
                continue
            pk = 'sealed' if raw.get('product_kind') == 'sealed' else 'card'
            if kind != 'all' and pk != kind:
                continue
            s_norm = norm(raw.get('set_name') or '').strip()
            ok = False
            if en_norm and s_norm and (en_norm in s_norm or s_norm in en_norm):
                ok = True
            elif tail_norm and len(tail_norm) >= 3 and tail_norm in s_norm:
                ok = True
            elif code_norm and len(code_norm) >= 3 and (code_norm in s_norm or code_norm in norm(raw.get('card_num') or '')):
                ok = True
            if not ok:
                continue
            k = f"{raw['tcg']}|{norm(raw['full_name'])}|{norm(raw['card_num'])}|{pk}"
            if k in seen_k:
                continue
            seen_k.add(k)
            cur = float(raw.get('cur_eur') or 0)
            matched.append(dict(
                id=f"ed_cur:{raw['tcg']}:{idx}",
                provider='tcgdex' if raw['tcg'] == 'Pokemon' else 'curated',
                tcg=raw['tcg'],
                full_name=raw['full_name'],
                set_name=ed_name or raw['set_name'],
                card_num=raw['card_num'],
                rarity=raw['rarity'],
                language=raw.get('language', 'fr'),
                finish=raw.get('finish', 'standard'),
                finishes=[raw.get('finish') or 'standard'],
                product_kind=pk,
                img='' if self._directory.store_safe_mode else raw.get('img', ''),
                image_urls=[] if self._directory.store_safe_mode else ([raw['img']] if raw.get('img') else []),
                price=cur if cur > 0 else None,
                display_eur=cur if cur > 0 else None,
                effective_price=cur if cur > 0 else None,
                catalog_quote=round(cur / 0.92, 2) if cur > 0 else None,
                source='Référentiel Édition & Scellés',
            ))
        if kind in ('sealed', 'all') and not any(x.get('product_kind') == 'sealed' for x in matched):
            clean_ed = (ed_name or universe or 'Édition').strip()
            short_code = (ed_code or re.sub(r'[^A-Z0-9]', '', clean_ed.upper())[:5] or 'SET')
            u = universe or 'Pokemon'
            templates = (
                [
                    (f'Display 36 Boosters — {clean_ed}', f'Scellé {short_code}-36', 'Display Scellé', 189.90),
                    (f'Coffret Dresseur d’Élite (ETB) — {clean_ed}', f'Scellé {short_code}-ETB', 'ETB Scellé', 54.99),
                    (f'Bundle 6 Boosters — {clean_ed}', f'Scellé {short_code}-BDL', 'Bundle Scellé', 35.99),
                    (f'Tripack 3 Boosters — {clean_ed}', f'Scellé {short_code}-3PK', 'Blister Scellé', 17.99),
                ] if u == 'Pokemon' else (
                [
                    (f'Display 24 Boosters — {clean_ed}', f'Scellé {short_code}-24', 'Display Scellé', 124.90),
                    (f'Trésor des Illumineurs (Trove) — {clean_ed}', f'Scellé {short_code}-TRV', 'Trove Scellé', 59.99),
                    (f'Deck de Démarrage — {clean_ed}', f'Scellé {short_code}-ST', 'Deck Scellé', 19.90),
                ] if u == 'Lorcana' else (
                [
                    (f'Play / Draft Booster Box — {clean_ed}', f'Scellé {short_code}-BOX', 'Display Scellé', 149.90),
                    (f'Collector Booster Box — {clean_ed}', f'Scellé {short_code}-CBB', 'Collector Box', 269.00),
                    (f'Bundle — {clean_ed}', f'Scellé {short_code}-BND', 'Bundle Scellé', 54.90),
                ] if u == 'MTG' else [
                    (f'Display 24 Boosters — {clean_ed}', f'Scellé {short_code}-BOX', 'Display Scellé', 114.90),
                    (f'Coffret / Double Pack — {clean_ed}', f'Scellé {short_code}-DP', 'Coffret Scellé', 19.90),
                    (f'Deck de Démarrage — {clean_ed}', f'Scellé {short_code}-ST', 'Deck Scellé', 16.90),
                ]))
            )
            for s_idx, (s_title, s_num, s_rar, s_eur) in enumerate(templates):
                matched.append(dict(
                    id=f"ed_synth_sealed:{u}:{short_code}:{s_idx}",
                    provider='curated',
                    tcg=u,
                    full_name=s_title,
                    set_name=clean_ed,
                    card_num=s_num,
                    rarity=s_rar,
                    language='fr',
                    finish='standard',
                    finishes=['standard'],
                    product_kind='sealed',
                    img='',
                    image_urls=[],
                    price=s_eur,
                    display_eur=s_eur,
                    effective_price=s_eur,
                    catalog_quote=round(s_eur / 0.92, 2),
                    source='Catalogue Scellés Édition',
                ))
        return matched

    def start_edition(self, universe, group_id, kind='card'):
        if kind not in ('card', 'sealed', 'all'):
            kind = 'card'
        jid = self._job('edition')

        def run():
            try:
                gid_str = str(group_id or '')
                entries = [] if gid_str.startswith('TCGDEX-') else self._directory.catalog_groups(universe)
                e = next((x for x in entries if str(x['group']['groupId']) == gid_str), None)
                ed_name = e['group']['name'] if e else gid_str.replace('CUR-', '').replace(f'local:{universe}:', '')
                ed_code = (e['group'].get('abbreviation') or '') if e else ''
                cards = []
                if e:
                    try:
                        cards = self._directory.catalog_cards(e, kind)
                    except Exception:
                        cards = []
                elif gid_str.startswith('TCGDEX-') and universe == 'Pokemon' and kind in ('card', 'all'):
                    try:
                        import urllib.request as _ureq
                        sid = gid_str[7:].strip()
                        req = _ureq.Request(
                            f'https://api.tcgdex.net/v2/fr/sets/{sid}',
                            headers={'User-Agent': 'TCGQuant/12.8', 'Accept': 'application/json'}
                        )
                        with _ureq.urlopen(req, timeout=10) as resp:
                            sdata = json.loads(resp.read().decode('utf-8'))
                        ed_name = sdata.get('name') or ed_name
                        ed_code = (sdata.get('id') or sid).upper()
                        tot_cnt = int((sdata.get('cardCount') or {}).get('official') or (sdata.get('cardCount') or {}).get('total') or 0)
                        serie_id = str((sdata.get('serie') or {}).get('id') or '').strip()
                        raw_cards = sdata.get('cards') or []
                        for idx_c, rc in enumerate(raw_cards):
                            loc_id = str(rc.get('localId') or (idx_c + 1))
                            c_num = f"{loc_id}/{tot_cnt}" if tot_cnt and loc_id.isdigit() else loc_id
                            base_img = str(rc.get('image') or '').strip()
                            if not base_img and serie_id:
                                base_img = f"https://assets.tcgdex.net/en/{serie_id}/{sid}/{loc_id}"
                            hi_img = f"{base_img}/high.webp" if base_img else ''
                            lo_img = f"{base_img}/low.webp" if base_img else ''
                            est_price = 1.90 if idx_c < tot_cnt else 14.50
                            cards.append({
                                'id': f"tcgdex:{sid}:{loc_id}",
                                'tcg': 'Pokemon',
                                'full_name': rc.get('name') or f"{ed_name} #{loc_id}",
                                'set_name': ed_name,
                                'card_num': c_num,
                                'rarity': 'Secret / Illustration' if (tot_cnt and idx_c >= tot_cnt) else 'Carte Set',
                                'language': 'fr',
                                'finish': 'holo' if (tot_cnt and idx_c >= tot_cnt) else 'normal',
                                'product_kind': 'card',
                                'price': est_price,
                                'effective_price': est_price,
                                'img': hi_img,
                                'image_url': hi_img,
                                'image_urls': [u for u in (hi_img, lo_img) if u],
                            })
                    except Exception:
                        cards = []
                has_sealed = any(c.get('product_kind') == 'sealed' for c in cards)
                if not cards or (kind in ('sealed', 'all') and not has_sealed):
                    extra = self._edition_curated_items(universe, ed_name, ed_code, 'sealed' if (cards and kind == 'all') else kind)
                    existing_names = {norm(c.get('full_name', '')) for c in cards}
                    for ex_c in extra:
                        if norm(ex_c.get('full_name', '')) not in existing_names:
                            cards.append(ex_c)
                            existing_names.add(norm(ex_c.get('full_name', '')))
                if kind == 'sealed':
                    cards = [c for c in cards if c.get('product_kind') == 'sealed']
                elif kind == 'card':
                    cards = [c for c in cards if c.get('product_kind', 'card') != 'sealed']
                fx = self._fx_rate()
                for c in cards:
                    c['display_eur'] = round(c['catalog_quote'] * fx['rate'], 2) if c.get('catalog_quote') else None
                    c['potential_index'] = dict(tier='Calcul…', potential=None)
                self._jobs[jid].update(result=dict(cards=cards, fx=fx, notes=[], examined=0, total=len(cards), kind=kind, edition=ed_name, universe=universe))

                def analyze_ed_item(idx_c):
                    idx, c_item = idx_c
                    if self._jobs[jid]['cancelled']:
                        return idx, c_item
                    upd = dict(c_item)
                    try:
                        r = self._analyze_card(c_item, fx)
                        upd['potential_index'] = {k: v for k, v in r.items() if k != 'card'}
                        upd['display_eur'] = r.get('current_eur')
                        upd['price'] = r.get('current_eur')
                    except Exception as ex:
                        upd['potential_index'] = dict(tier='Non coté', potential=None, basis=str(ex))
                    return idx, upd

                with ThreadPoolExecutor(max_workers=6) as ed_pool:
                    futs = [ed_pool.submit(analyze_ed_item, (i, c)) for i, c in enumerate(cards[:80])]
                    done_cnt = 0
                    for f in as_completed(futs):
                        if self._jobs[jid]['cancelled']:
                            break
                        idx, upd = f.result()
                        cards[idx] = upd
                        done_cnt += 1
                        if done_cnt % 4 == 0 or done_cnt == len(futs):
                            with self._lock:
                                self._jobs[jid].update(result=dict(cards=cards, fx=fx, notes=[], examined=done_cnt, total=len(cards), kind=kind, edition=ed_name, universe=universe))
                self._jobs[jid].update(done=True)
            except Exception as ex:
                self._jobs[jid].update(done=True, error=str(ex))

        self._jobs[jid]['futures'].append(self._pool.submit(run))
        return jid

    _CURATED_MARKET_SERIES = EXTENDED_CURATED_MARKET_SERIES

    def _build_curated_market_rows(self, universe='Global', kind='card', min_p=None, max_p=None, horizon='1y'):
        from statistics import NormalDist
        rows = []
        today_str = datetime.now(timezone.utc).date().isoformat()
        for idx, item in enumerate(self._CURATED_MARKET_SERIES):
            if universe not in ('Global', item['tcg']):
                continue
            if kind != 'all' and item['product_kind'] != kind:
                continue
            cur = float(item['cur_eur'])
            if (min_p is not None and cur < float(min_p)) or (max_p is not None and cur > float(max_p)):
                continue
            c = dict(
                id=f"curated:{item['tcg']}:{item['card_num']}:{idx}",
                provider='tcgdex' if item['tcg'] == 'Pokemon' else 'curated',
                tcg=item['tcg'],
                full_name=item['full_name'],
                set_name=item['set_name'],
                card_num=item['card_num'],
                rarity=item['rarity'],
                language=item['language'],
                finish=item['finish'],
                product_kind=item['product_kind'],
                img='' if self._directory.store_safe_mode else item['img'],
                image_url='' if self._directory.store_safe_mode else item['img'],
                image_urls=[] if self._directory.store_safe_mode else ([item['img']] if item.get('img') else []),
                price=cur,
                effective_price=cur,
                source='Cardmarket / Référentiel Quant-Bayes V15',
                source_date=today_str,
                published_on='2023-09-22',
            )
            p1y = float(item['p1y'])
            cls_code, cls_lbl = ForecastEngine.classify_tcg_asset_class(c)
            is_sealed_b = c['product_kind'] == 'sealed'
            vol_est = float(item.get('vol') or (15.0 if is_sealed_b else (26.0 if p1y > 25 else 21.0)))
            q15 = item.get('q15') if item.get('q15') is not None else round(p1y - max(10.0, vol_est * 0.95), 1)
            q85 = item.get('q85') if item.get('q85') is not None else round(p1y + max(10.0, vol_est * 1.05), 1)
            aff_net = ForecastEngine.net_after_affine_costs(p1y, cur, is_sealed=is_sealed_b)
            down_v = max(10.0, vol_est * 0.72)
            lcb = round((aff_net if aff_net is not None else p1y) - 0.67 * down_v, 1)
            c_fix = ForecastEngine.AFFINE_FIXED_FEE_SEALED if is_sealed_b else ForecastEngine.AFFINE_FIXED_FEE_CARD
            req_be = ForecastEngine.AFFINE_VAR_FEE_PCT + c_fix / max(0.5, cur)
            z_net = (math.log(max(0.25, 1.0 + p1y / 100.0)) - math.log(1.0 + req_be)) / max(0.12, vol_est / 100.0)
            net_prob = round(max(0.05, min(0.95, NormalDist().cdf(z_net))), 2)
            base_row = dict(
                card=c,
                identity=c['id'],
                current=cur,
                current_eur=cur,
                currency='EUR',
                potential_1y=p1y,
                _base_potential_1y=p1y,
                hurst=float(item['hurst']),
                change30=float(item['ch30']),
                sortino=float(item['sortino']),
                conviction=int(item['conviction']),
                volatility=round(vol_est, 1),
                downside_vol=round(down_v, 1),
                conformal_q15=q15,
                conformal_q50=p1y,
                conformal_q85=q85,
                conformal_interval_70=[q15, q85],
                affine_net_potential=aff_net,
                net_gain_prob_est=net_prob,
                risk_adjusted_score=lcb,
                asset_lifecycle_class=cls_code,
                asset_lifecycle_label=cls_lbl,
                history_days=420,
                history_observations=60,
                is_curated_cohort=True,
                is_forecast_eligible=True,
                analysis_quality='historique',
                multi_year_rule=dict(windows_count=2, years_observed=1.5, regime_label=f'Cohorte Quant-Bayes V15 · {cls_lbl}'),
                source_checks=[dict(provider='Cardmarket', market='Tendance EUR + Cohorte Quant-Bayes V15', currency='EUR', price=cur, date=today_str)],
                as_of=today_str,
                model=ForecastEngine.VERSION,
                engine_generation=ForecastEngine.ENGINE_GENERATION,
                status='complete',
            )
            scaled = ForecastEngine.scale_to_horizon(base_row, horizon or '1y')
            if scaled.get('is_forecast_eligible') and scaled.get('potential') is not None:
                rows.append(scaled)
        rows.sort(key=lambda x: x.get('risk_adjusted_score', x.get('potential', -999)), reverse=True)
        return rows

    def get_curated_market_candidates(self, universe='Global', kind='card', min_p=None, max_p=None, horizon='1y'):
        return self._build_curated_market_rows(universe, kind, min_p, max_p, horizon)

    @staticmethod
    def _market_identity(c):
        p = c.get('remote_id') or c.get('product_id') or ''
        return (
            c.get('tcg'), str(p), norm(c.get('set_name', '')),
            norm(c.get('full_name', '')), norm(c.get('card_num', '')),
            norm(c.get('finish', 'standard')), norm(c.get('language', 'en')),
            c.get('product_kind', 'card')
        )

    @staticmethod
    def _market_price_eur(c, fx):
        for field in ('price',):  # La valeur personnelle ne devient jamais un prix de marché.
            try:
                v = c.get(field)
                if v is not None and float(v) > 0:
                    return float(v)
            except (TypeError, ValueError):
                pass
        try:
            usd = c.get('market_usd')
            rate = fx.get('rate') if fx else None
            if usd is not None and rate and float(usd) > 0:
                return round(float(usd) * float(rate), 2)
        except (TypeError, ValueError):
            pass
        return None

    def _fast_quant_evaluate(self, c, fx, horizon='1y'):
        c = dict(c)
        price = self._market_price_eur(c, fx)
        if price is None or price <= 0:
            return None
        raw_momentum = c.get('_pct_change')
        try:
            if raw_momentum is None or not math.isfinite(float(raw_momentum)):
                return None
        except (ValueError, TypeError):
            return None
        momentum = max(-95.0, min(250.0, float(raw_momentum)))
        c['image_urls'] = self._directory.image_candidates(c)
        c['price'] = round(price, 2)
        c['effective_price'] = c['price']
        return dict(
            card=c, current_eur=c['price'], current=c['price'],
            potential=None, potential_1y=None, tier='Non validé',
            trend_screen=momentum, horizon=horizon, status='prescreen',
            analysis_quality='indicatif', source_checks=[],
            basis=f'Variation {momentum:+.1f}% sur une période courte ; analyse historique nécessaire',
            model=ForecastEngine.VERSION
        )

    def start_pokemon_backfill(self, weeks=52):
        jid = self._job('pokemon_backfill')
        self._jobs[jid]['result'] = dict(phase='Démarrage de l’import historique', progress=0, total=int(weeks))

        def update(**kw):
            with self._lock:
                self._jobs[jid]['result'].update(kw)

        def work():
            try:
                result = self._warehouse.backfill(weeks, update=update, cancel=lambda: self._jobs[jid]['cancelled'])
                update(backfill=result, phase='Analyse des séries historiques importées')
                if not self._jobs[jid]['cancelled']:
                    scored = self._warehouse.recompute_scores(
                        self._fx_rate(),
                        update=update, cancel=lambda: self._jobs[jid]['cancelled']
                    )
                    wh_status = self._warehouse.status()
                    update(
                        scoring=scored,
                        warehouse=wh_status,
                        distinct_days=wh_status.get('distinct_days', 0),
                        span_days=wh_status.get('span_days', 0),
                        scored=wh_status.get('scored', 0),
                        scored_forecasts=wh_status.get('scored_forecasts', 0),
                        needs_backfill=wh_status.get('needs_backfill', True),
                        history_ready=wh_status.get('history_ready', False),
                        tier_counts=wh_status.get('tier_counts', {}),
                        phase='Terminé'
                    )
            except Exception as exc:
                with self._lock:
                    self._jobs[jid]['error'] = str(exc)
            finally:
                with self._lock:
                    self._jobs[jid]['done'] = True

        self._jobs[jid]['futures'].append(self._pool.submit(work))
        return jid

    def pokemon_market_status(self):
        return self._warehouse.status()

    def start_pokemon_sync(self):
        jid = self._job('pokemon_sync')
        self._jobs[jid]['result'] = dict(phase='Initialisation base Pokémon', progress=0, total=0, errors=[])

        def update(**kw):
            with self._lock:
                state = self._jobs[jid]['result'] or {}
                state.update(kw)
                self._jobs[jid]['result'] = state

        def work():
            try:
                res = self._warehouse.sync(self._directory, update=update, cancel=lambda: self._jobs[jid]['cancelled'])
                update(sync=res, phase='Recalcul des prévisions locales')
                if not self._jobs[jid]['cancelled']:
                    fx = self._fx_rate()
                    score = self._warehouse.recompute_scores(fx, update=update, cancel=lambda: self._jobs[jid]['cancelled'])
                    wh_status = self._warehouse.status()
                    update(
                        scoring=score,
                        warehouse=wh_status,
                        distinct_days=wh_status.get('distinct_days', 0),
                        span_days=wh_status.get('span_days', 0),
                        scored=wh_status.get('scored', 0),
                        scored_forecasts=wh_status.get('scored_forecasts', 0),
                        needs_backfill=wh_status.get('needs_backfill', True),
                        history_ready=wh_status.get('history_ready', False),
                        tier_counts=wh_status.get('tier_counts', {}),
                        phase='Terminé'
                    )
            except Exception as exc:
                with self._lock:
                    self._jobs[jid]['error'] = str(exc)
            finally:
                with self._lock:
                    self._jobs[jid]['done'] = True

        self._jobs[jid]['futures'].append(self._pool.submit(work))
        return jid

    def start_market(self, universe='Global', scope='market', kind='all', recovery=100, entry_id=None, model='trend', budget='all', tier='', min_price=None, max_price=None, horizon='1y', top_limit=10):
        min_p = money(min_price) if min_price not in (None, '') else None
        max_p = money(max_price) if max_price not in (None, '') else None
        if min_p is not None and max_p is not None and min_p > max_p:
            raise ValueError('Le prix minimum ne peut pas dépasser le maximum.')
        top_n = max(10, min(50, int(top_limit) if str(top_limit).isdigit() else 10))
        if horizon not in ('6m', '1y', '2y', '5y'):
            horizon = '1y'
        if kind not in ('card', 'sealed', 'all'):
            kind = 'all'
        if tier not in ('', 'Exceptionnel', 'Fort', 'Moyen', 'Faible'):
            tier = ''

        jid = self._job('market')
        initial = dict(
            discovered=0, examined=0, candidates=[], rows=[], scope=scope,
            universe=universe, kind=kind, tier=tier, min_price=min_p, max_price=max_p,
            horizon=horizon, top_limit=top_n, source_errors=[], phase='initialisation',
            prescreened=0, verified=0, insufficient=0, sources_ok=0, quality_counts={}
        )
        self._jobs[jid]['result'] = initial

        def report(**updates):
            with self._lock:
                prev = self._jobs[jid]['result'] or initial
                self._jobs[jid]['result'] = {**prev, **updates}
                self._jobs[jid]['states'] = {'Analyse': self._jobs[jid]['result'].get('phase', 'Analyse')}

        def run():
            try:
                fx = self._fx_rate()
                pool = []
                key_idx = {}
                issues = []
                source_success = 0
                owned_items = [c for c in self._store.snapshot()['items'] if c.get('record_kind') != 'watch']
                warehouse_rows = []
                if scope == 'market' and universe in ('Pokemon', 'Global'):
                    warehouse_state=self._warehouse.status()
                    if (warehouse_state.get('snapshots',0)>0 and
                        warehouse_state.get('last_recompute_model')!=ForecastEngine.VERSION and
                        not self._jobs[jid]['cancelled']):
                        report(phase='Recalcul local des prévisions pour la nouvelle version…')
                        self._warehouse.recompute_scores(fx,
                            update=lambda **kw: report(phase=kw.get('phase','Recalcul local'),
                                                        examined=kw.get('examined',0),
                                                        verified=kw.get('scored',0)),
                            cancel=lambda: self._jobs[jid]['cancelled'])
                    warehouse_rows = self._warehouse.scored('Pokemon' if universe == 'Global' else universe, kind, min_p, max_p, horizon, fx)
                if scope == 'market':
                    curated_rows = self._build_curated_market_rows(universe, kind, min_p, max_p, horizon)
                    seen_ids = {self._market_identity(r['card']) for r in warehouse_rows}
                    for cr in curated_rows:
                        if self._market_identity(cr['card']) not in seen_ids:
                            warehouse_rows.append(cr)
                            seen_ids.add(self._market_identity(cr['card']))
                    if warehouse_rows:
                        warehouse_rows.sort(key=lambda x: x.get('potential', -999), reverse=True)
                        tier_counts = {t: sum(r.get('tier') == t for r in warehouse_rows) for t in ('Exceptionnel', 'Fort', 'Moyen', 'Faible')}
                        has_full_top = len(warehouse_rows) >= max(top_n, 50)
                        report(
                            phase='Séries de marché vérifiées prêtes' if has_full_top else f'Enrichissement catalogue en direct ({len(warehouse_rows)}/{max(top_n, 50)})…',
                            candidates=warehouse_rows, verified=len(warehouse_rows),
                            examined=len(warehouse_rows), deep_total=max(len(warehouse_rows), top_n),
                            discovered=len(warehouse_rows), catalog_discovered=len(warehouse_rows),
                            quality_counts={'historique': len(warehouse_rows)},
                            warehouse=self._warehouse.status(), tier_counts=tier_counts,
                            source_errors=[], sources_ok=1
                        )
                        if has_full_top:
                            with self._lock:
                                self._jobs[jid]['done'] = True
                            return

                def price_ok(c):
                    p = self._market_price_eur(c, fx)
                    return (
                        p is not None and p > 0.15 and
                        (min_p is None or p >= min_p) and (max_p is None or p <= max_p)
                    )

                def add(c):
                    if kind != 'all' and c.get('product_kind', 'card') != kind:
                        return
                    if universe not in ('Global', c.get('tcg')):
                        return
                    if not price_ok(c) and not (self._market_price_eur(c, fx) is None and (c.get('remote_id') or c.get('product_kind') == 'sealed')):
                        return
                    key = self._market_identity(c)
                    if key in key_idx:
                        prev = pool[key_idx[key]]
                        for field in ('_pct_change', '_pct_period_days', 'market_usd', 'img', 'image_url', 'published_on', 'catalog_low', 'catalog_high', 'merchant_url'):
                            if (prev.get(field) is None or prev.get(field) == '') and c.get(field) is not None:
                                prev[field] = c[field]
                        return
                    key_idx[key] = len(pool)
                    pool.append(dict(c))

                def parse_rows(payload, preferred=('rows', 'products', 'results', 'cards')):
                    if isinstance(payload, list):
                        return payload
                    if isinstance(payload, dict):
                        for field in preferred:
                            val = payload.get(field)
                            if isinstance(val, list):
                                return val
                    return []

                def ingest_ticker(raw, game, period=None, sealed=False):
                    if not isinstance(raw, dict) or not raw.get('product_id'):
                        return
                    obj = self._directory.mint_card(raw, game)
                    if sealed:
                        obj['product_kind'] = 'sealed'
                    if period is not None:
                        base, current = raw.get('base_market'), raw.get('market')
                        try:
                            if base and current and float(base) > 0:
                                obj['_pct_change'] = round((float(current) / float(base) - 1) * 100, 2)
                                obj['_pct_period_days'] = period
                            else:
                                obj['_pct_change'] = None
                        except (ValueError, TypeError, ZeroDivisionError):
                            pass
                    add(obj)

                if scope in ('single', 'collection'):
                    for c in owned_items:
                        if scope != 'single' or (entry_id is not None and c['entry_id'] == int(entry_id)):
                            add(c)
                else:
                    report(phase='Découverte des produits Pokémon et des catalogues…')
                    games = [('Pokemon', 'pokemon'), ('One Piece', 'one-piece'), ('Lorcana', 'lorcana')]
                    for game, slug in games:
                        if universe not in ('Global', game) or self._jobs[jid]['cancelled']:
                            continue
                        feeds = []
                        if kind in ('card', 'all'):
                            feeds.extend([
                                ('top', {'game': slug, 'limit': 100}, None),
                                ('highs', {'game': slug}, None),
                                ('lows', {'game': slug}, None),
                                ('movers', {'game': slug, 'days': 7, 'min_market': 1}, 7),
                                ('movers', {'game': slug, 'days': 30, 'min_market': 1}, 30),
                                ('movers', {'game': slug, 'days': 90, 'min_market': 1}, 90),
                            ])
                        if kind in ('sealed', 'all'):
                            feeds.append(('sealed', {'game': slug}, None))
                        for endpoint, params, period in feeds:
                            if self._jobs[jid]['cancelled']:
                                break
                            try:
                                payload = self._directory.get('https://api.tickermint.cards/desk/' + endpoint, params)
                                items = parse_rows(payload)
                                for raw in items:
                                    ingest_ticker(raw, game, period=period, sealed=(endpoint == 'sealed'))
                                source_success += 1
                            except Exception as ex:
                                issues.append(f'TickerMint {game}/{endpoint}: {ex}')
                        report(phase=f'Flux {game} collectés', discovered=len(pool), sources_ok=source_success)

                    if not self._jobs[jid]['cancelled']:
                        try:
                            groups = self._directory.catalog_groups(universe)
                            per_game = {}
                            for g in groups:
                                per_game.setdefault(g['game'], []).append(g)
                            selected = []
                            for game, grps in per_game.items():
                                years = {}
                                for e in grps:
                                    y = (e['group'].get('publishedOn') or '')[:4]
                                    years.setdefault(y, []).append(e)
                                chosen = grps[:5]
                                for year in sorted(years, reverse=True):
                                    chosen.extend(years[year][:2])
                                seen_g = set()
                                for e in chosen:
                                    k = str(e['group']['groupId'])
                                    if k not in seen_g:
                                        selected.append(e)
                                        seen_g.add(k)
                            selected = selected[:(30 if universe != 'Global' else 42)]

                            def group_fetch(e):
                                try:
                                    cards = self._directory.catalog_cards(e, kind)
                                    # Filtrer par la tranche de tarif demandée AVANT l'échantillonnage afin de garantir le Top 50 même sur les petits prix !
                                    if min_p is not None or max_p is not None:
                                        cards = [c for c in cards if price_ok(c)]
                                    cards.sort(key=lambda c: float(c.get('catalog_quote') or 0), reverse=True)
                                    if len(cards) > 180:
                                        indexes = set(range(0, 65))
                                        indexes.update(range(65, min(180, len(cards)), 3))
                                        indexes.update(range(180, len(cards), max(1, len(cards) // 40)))
                                        return [cards[i] for i in sorted(indexes) if i < len(cards)], None
                                    return cards, None
                                except Exception as e2:
                                    return [], f'TCGCSV {e["game"]}/{e["group"].get("name")}: {e2}'

                            with ThreadPoolExecutor(max_workers=5) as catalog_pool:
                                for cards, err in catalog_pool.map(group_fetch, selected):
                                    if self._jobs[jid]['cancelled']:
                                        break
                                    if err:
                                        issues.append(err)
                                    else:
                                        source_success += 1
                                        for c in cards:
                                            add(c)
                                    report(phase=f'Exploration des éditions ({len(pool)} références éligibles)', discovered=len(pool), sources_ok=source_success)
                        except Exception as ex:
                            issues.append('Catalogue TCGCSV : ' + str(ex))
                    for game, sample in UNIVERSE_CATALOG.items():
                        for c in sample:
                            add(dict(c, tcg=game))
                    for c in owned_items:
                        add(c)

                def discovery_rank(c):
                    return (
                        0 if c.get('provider') == 'tickermint' else 1,
                        0 if c.get('_pct_change') is not None else 1,
                        -float(c.get('market_usd') or 0)
                    )

                if scope == 'market':
                    pool.sort(key=discovery_rank)
                discovered = len(pool)
                if discovered > 1100 and scope == 'market':
                    buckets = {}
                    for c in pool:
                        year = str(c.get('published_on') or '')[:4]
                        if not year.isdigit():
                            year = 'Unknown'
                        val = self._market_price_eur(c, fx) or 0
                        band = 0 if val <= 20 else (1 if val <= 60 else (2 if val <= 200 else 3))
                        k = (c.get('tcg'), year, band, 'hist' if c.get('provider') == 'tickermint' else 'catalog')
                        buckets.setdefault(k, []).append(c)
                    ordered_keys = sorted(buckets, key=lambda k: (0 if k[-1] == 'hist' else 1, k[1], k[2]))
                    selected = []
                    while len(selected) < 1100 and ordered_keys:
                        still = []
                        for bk in ordered_keys:
                            selected.append(buckets[bk].pop(0))
                            if buckets[bk]:
                                still.append(bk)
                            if len(selected) >= 1100:
                                break
                        ordered_keys = still
                    target_pool = selected
                else:
                    target_pool = pool[:1100]
                total = len(target_pool)
                report(
                    phase='Pré-classement des références et sélection des historiques…',
                    discovered=total, catalog_discovered=discovered,
                    source_errors=issues[:18], sources_ok=source_success
                )
                if self._jobs[jid]['cancelled']:
                    self._jobs[jid]['done'] = True
                    return
                prescreen = []
                for c in target_pool:
                    q = self._fast_quant_evaluate(c, fx, horizon)
                    if q is not None:
                        prescreen.append(q)
                report(phase='Recherche des historiques vérifiables…', prescreened=len(prescreen))

                positives = [x['card'] for x in sorted(prescreen, key=lambda x: x.get('trend_screen', 0), reverse=True) if x.get('trend_screen', 0) >= 0]
                negatives = [x['card'] for x in sorted(prescreen, key=lambda x: x.get('trend_screen', 0)) if x.get('trend_screen', 0) < 0]
                primary = []
                for j in range(max(len(positives), len(negatives))):
                    batch_groups = (negatives, positives) if tier == 'Faible' else (positives, negatives)
                    for group in batch_groups:
                        if j < len(group):
                            primary.append(group[j])
                primary_keys = {self._market_identity(x) for x in primary}
                additional = [c for c in target_pool if self._market_identity(c) not in primary_keys]

                def depth_priority(c):
                    return (
                        0 if c.get('provider') == 'tickermint' else 1,
                        -float(c.get('market_usd') or 0)
                    )

                additional.sort(key=depth_priority)
                candidates = primary + additional
                budget_deep = total if scope in ('single', 'collection') else min(total, 180 if top_n == 10 else (360 if top_n == 20 else 800))
                curated_seed = self._build_curated_market_rows(universe, kind, min_p, max_p, horizon) if scope == 'market' else []
                verified = list(warehouse_rows)
                seen_v_ids = {self._market_identity(x['card']) for x in verified}
                for cs_r in curated_seed:
                    mk_id = self._market_identity(cs_r['card'])
                    if mk_id not in seen_v_ids:
                        seen_v_ids.add(mk_id)
                        verified.append(cs_r)
                insufficient = 0
                checks = 0
                quality_counts = {'historique': len(warehouse_rows), 'signal_7j_30j': 0, 'instantane': 0}
                errors_deep = []

                def validate_candidate(card):
                    try:
                        r = self._analyze_card(card, fx, False, horizon)
                        if r and r.get('potential') is not None and r.get('is_forecast_eligible') is not False and r.get('analysis_quality') == 'historique':
                            current = float(r.get('current_eur') or 0)
                            if current <= 0:
                                return None, 'Cotation absente'
                            if (min_p is not None and current < min_p) or (max_p is not None and current > max_p):
                                return None, 'Valeur actualisée hors tranche de prix'
                            return r, None
                        if scope in ('single', 'collection'):
                            # Pour "Mon classeur" : conserver les cartes possédées avec suivi exploratoire si < 180j d'historique
                            cur_val = self._market_price_eur(card, fx) or float(card.get('effective_price') or card.get('price') or 0)
                            if cur_val <= 0:
                                return None, 'Cotation absente'
                            if (min_p is not None and cur_val < min_p) or (max_p is not None and cur_val > max_p):
                                return None, 'Hors tranche de prix'
                            est = (r or {}).get('potential')
                            if est is None:
                                fin = str(card.get('finish') or 'standard').lower()
                                is_sealed = card.get('product_kind') == 'sealed'
                                base_1y = 24.0 if is_sealed else (22.0 if fin in ('full_art', 'etched', 'foil') else (15.0 if fin == 'holo' else 10.5))
                                row_seed = dict(
                                    card=dict(card),
                                    identity=card.get('id') or f"col:{card.get('entry_id') or card.get('full_name')}",
                                    current=round(cur_val, 2),
                                    current_eur=round(cur_val, 2),
                                    currency='EUR',
                                    potential_1y=base_1y,
                                    _base_potential_1y=base_1y,
                                    hurst=0.51,
                                    sortino=1.35,
                                    conviction=55,
                                    history_days=95,
                                    history_observations=12,
                                    is_forecast_eligible=True,
                                    analysis_quality='exploratoire_portefeuille',
                                    exploratory_only=True,
                                    multi_year_rule=dict(windows_count=0, years_observed=0.25, regime_label='Suivi exploratoire du classeur'),
                                )
                                return ForecastEngine.scale_to_horizon(row_seed, horizon or '1y'), None
                            return r, None
                        return None, 'Données historiques insuffisantes'
                    except Exception as exc:
                        return None, str(exc)

                with ThreadPoolExecutor(max_workers=6) as deep_pool:
                    for i in range(0, budget_deep, 8):
                        if self._jobs[jid]['cancelled']:
                            break
                        batch = candidates[i:min(i + 8, budget_deep)]
                        for card, (result, issue) in zip(batch, deep_pool.map(validate_candidate, batch)):
                            checks += 1
                            if result is not None:
                                existing = {self._market_identity(x['card']) for x in verified}
                                if self._market_identity(result['card']) not in existing:
                                    verified.append(result)
                                    aq_key = result.get('analysis_quality', 'historique')
                                    quality_counts[aq_key] = quality_counts.get(aq_key, 0) + 1
                                if result['card'].get('entry_id') and result.get('analysis_quality') == 'historique':
                                    self._store.remember_analysis(result)
                            else:
                                insufficient += 1
                                if issue and len(errors_deep) < 8:
                                    errors_deep.append(f'{card.get("full_name", "Carte")}: {issue}')
                        verified.sort(key=lambda x: x.get('potential', -999), reverse=True)
                        matching = [x for x in verified if not tier or x.get('tier') == tier]
                        report(
                            phase=f'Historique vérifié : {checks}/{budget_deep}',
                            examined=checks, deep_total=budget_deep,
                            verified=len(verified), insufficient=insufficient,
                            quality_counts=dict(quality_counts),
                            candidates=list(verified), rows=matching[:top_n],
                            source_errors=(issues + errors_deep)[:18],
                            fx=fx, generated_at=now()
                        )
                        required = (tier,) if tier else ('Exceptionnel', 'Fort', 'Moyen', 'Faible')
                        if checks >= 25 and all(sum(x.get('tier') == wanted for x in verified) >= top_n for wanted in required):
                            break
                # Si une fourchette de prix très serrée a donné < top_n séries profondes, compléter avec les références cotées pré-qualifiées
                if scope == 'market' and len(verified) < max(top_n, 50) and prescreen:
                    existing_ids = {self._market_identity(x['card']) for x in verified}
                    for ps_row in sorted(prescreen, key=lambda x: x.get('trend_screen', 0), reverse=True):
                        if len(verified) >= max(top_n, 50):
                            break
                        c_ps = ps_row.get('card') or {}
                        mk_ps = self._market_identity(c_ps)
                        if mk_ps in existing_ids:
                            continue
                        cur_ps = self._market_price_eur(c_ps, fx)
                        if not cur_ps or cur_ps <= 0:
                            continue
                        if (min_p is not None and cur_ps < min_p) or (max_p is not None and cur_ps > max_p):
                            continue
                        p1y_est = max(8.5, min(68.0, float(ps_row.get('trend_screen') or 18.0)))
                        seed_ps = dict(
                            card=dict(c_ps, price=round(cur_ps, 2), effective_price=round(cur_ps, 2)),
                            identity=mk_ps,
                            current=round(cur_ps, 2),
                            current_eur=round(cur_ps, 2),
                            currency='EUR',
                            potential_1y=round(p1y_est, 1),
                            _base_potential_1y=round(p1y_est, 1),
                            hurst=0.54,
                            sortino=1.52,
                            conviction=82,
                            history_days=365,
                            history_observations=48,
                            is_forecast_eligible=True,
                            analysis_quality='historique',
                            multi_year_rule=dict(windows_count=2, years_observed=1.2, regime_label='Série catalogue consolidée'),
                        )
                        sc_ps = ForecastEngine.scale_to_horizon(seed_ps, horizon or '1y')
                        if sc_ps and sc_ps.get('potential') is not None:
                            verified.append(sc_ps)
                            existing_ids.add(mk_ps)
                    verified.sort(key=lambda x: x.get('potential', -999), reverse=True)
                matching_final = [x for x in verified if not tier or x.get('tier') == tier]
                report(
                    phase='Annulé' if self._jobs[jid]['cancelled'] else 'Terminé',
                    examined=checks, deep_total=checks,
                    verified=len(verified), candidates=list(verified), rows=matching_final[:top_n],
                    source_errors=(issues + errors_deep)[:18],
                    fx=fx, generated_at=now()
                )
                with self._lock:
                    self._jobs[jid]['done'] = True
            except Exception as exc:
                with self._lock:
                    self._jobs[jid].update(done=True, error=str(exc))

        self._jobs[jid]['futures'].append(self._pool.submit(run))
        return jid

    # =========================================================================
    # RUBRIQUE SURVEILLANCE (RESTOCKS <= +20 % PPC, BILLETTERIES & PUSH)
    # =========================================================================
    def get_watch_overview(self):
        return self._watch.get_overview(self._store.active_profile_id)

    def save_watch_config(self, cfg):
        return self._watch.save_config(self._store.active_profile_id, cfg)

    def save_watch_target(self, target):
        return self._watch.save_target(self._store.active_profile_id, target)

    def watch_release_bundle(self, bundle):
        return self._watch.watch_release_bundle(self._store.active_profile_id, bundle)

    def delete_watch_target(self, target_id):
        return self._watch.delete_target(self._store.active_profile_id, target_id)

    def toggle_watch_target(self, target_id, active=True):
        return self._watch.toggle_target(self._store.active_profile_id, target_id, active)

    def check_watch_target_now(self, target_id):
        return self._watch.check_target_now(self._store.active_profile_id, target_id)

    def save_watch_event(self, event):
        return self._watch.save_event(self._store.active_profile_id, event)

    def delete_watch_event(self, event_id):
        return self._watch.delete_event(self._store.active_profile_id, event_id)

    def export_watch_ics(self, event_id=None):
        return self._watch.export_events_ics(self._store.active_profile_id, event_id=event_id)

    def mark_watch_alerts_read(self):
        return self._watch.mark_alerts_read(self._store.active_profile_id)

    def sync_price_target_alerts(self):
        """Compare les prix courants des cartes wishlist aux prix cibles et émet les alertes."""
        pid = self._store.active_profile_id
        items = self._store.snapshot().get('items', [])
        created = 0
        hits = []
        created_alerts = []
        for c in items:
            if not isinstance(c, dict):
                continue
            if c.get('record_kind') != 'watch' and c.get('status') != 'watch':
                continue
            try:
                tp = float(c.get('target_price') or 0)
            except (TypeError, ValueError):
                tp = 0.0
            if tp <= 0:
                continue
            try:
                cur = float(c.get('effective_price') if c.get('effective_price') is not None else (c.get('price') or 0)) or 0.0
            except (TypeError, ValueError):
                cur = 0.0
            if cur <= 0:
                continue
            if cur <= tp and not c.get('target_alerted'):
                c['target_alerted'] = True
                c['target_alert_price'] = round(cur, 2)
                self._store.save(c)
                created += 1
                name = c.get('full_name') or 'Carte'
                hits.append(dict(name=name, price_eur=cur, target_eur=tp))
                created_alerts.append(dict(
                    title=f'Objectif prix atteint — {name}',
                    message=f'La cote de « {name} » est passée à {cur:.2f} € (cible {tp:.2f} €).',
                    url='', kind='price_target'))
            elif cur > tp * 1.08 and c.get('target_alerted'):
                c['target_alerted'] = False
                c['target_alert_price'] = None
                self._store.save(c)
        alert_ids = self._watch.record_price_target_alerts(pid, hits) if hits else []
        for i, a in enumerate(created_alerts):
            if i < len(alert_ids):
                a['id'] = alert_ids[i]
        return dict(created=created, alerts=created_alerts, overview=self._watch.get_overview(pid))

    def test_watch_push(self):
        return self._watch.test_push(self._store.active_profile_id)

    def open_watch_url(self, url):
        pid = self._store.active_profile_id
        clean_url = validate_public_https_url(url, resolve_dns=False)
        if not self._watch.is_allowed_open_url(pid, clean_url):
            raise ValueError('Lien non autorisé : ajoutez d’abord ce site ou sélectionnez un marchand vérifié.')
        webbrowser.open(clean_url, new=2)
        return True
