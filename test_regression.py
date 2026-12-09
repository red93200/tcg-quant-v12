"""Tests hors ligne : aucune réponse de prix inventée ni requête fournisseur."""
import hashlib, inspect, json, math, pathlib, re, shutil, socket, sqlite3, sys, tempfile, time
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone

try:
    import pytest
except ImportError:
    class _SkipTest(Exception):
        pass

    class _Mark:
        @staticmethod
        def parametrize(argnames, argvalues):
            names = [a.strip() for a in argnames.split(',')] if isinstance(argnames, str) else list(argnames)
            def _decorator(fn):
                existing = getattr(fn, '_parametrize_specs', [])
                fn._parametrize_specs = [(names, list(argvalues))] + existing
                return fn
            return _decorator

    class _RaisesCtx:
        def __init__(self, exc_types, match=None):
            self.exc_types = exc_types
            self.match = match
            self.value = None

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_val, tb):
            if exc_type is None:
                raise AssertionError(f'Exception attendue {self.exc_types}, mais aucune exception levée.')
            if not issubclass(exc_type, self.exc_types):
                return False
            if self.match and not re.search(self.match, str(exc_val)):
                raise AssertionError(f'Message {str(exc_val)!r} ne correspond pas à {self.match!r}.')
            self.value = exc_val
            return True

    class _PytestShim:
        mark = _Mark()
        SkipException = _SkipTest

        @staticmethod
        def raises(exc_types, match=None):
            return _RaisesCtx(exc_types, match=match)

        @staticmethod
        def skip(reason=''):
            raise _SkipTest(reason)

    pytest = _PytestShim()

from tcg_quant import ForecastEngine as Q
from tcg_store import MODEL_VERSION, PIN_BACKOFF_BASE_SECONDS, PIN_MAX_FAILURES, Store, _check_pin, _hash_pin
from tcg_bridge import ApiBridge
from tcg_warehouse import PokemonWarehouse
from tcg_server import V11_UI_PATCH, build_html_ui, start_local_server

@pytest.mark.parametrize('v,tier', [(-10,'Baisse'),(0,'Faible'),(19.99,'Faible'),(20,'Moyen'),(39.99,'Moyen'),(40,'Fort'),(60,'Fort'),(60.01,'Exceptionnel'),(80,'Exceptionnel'),(float('nan'),'Signal exploratoire'),(None,'Signal exploratoire')])
def test_tier_boundaries(v,tier):
    assert Q.classify_tier(v) == tier

def test_no_fake_probability():
    assert Q.statistical_evidence([],365,0.6)['probability_forecast'] is None
    today=date.today().toordinal()
    points=[(today-120+i*4,10+i*0.10) for i in range(31)]
    res=Q.analyze(points)
    assert res['probability_forecast'] is None
    assert res['statistical_evidence_1y']['frequency'] is None

def test_short_signal_not_annual_forecast():
    r=Q.blend_multi_source(12,'EUR',date.today().isoformat(),cm_data={'trend':12,'avg7':11,'avg30':9},card={'tcg':'Pokemon'})
    assert r['potential'] is None and r['is_forecast_eligible'] is False
    assert Q.scale_to_horizon(dict(r,current_eur=12),'1y')['potential'] is None

def test_one_quote_not_forecast():
    r=Q.blend_multi_source(15,'EUR',date.today().isoformat(),card={'full_name':'Pikachu','tcg':'Pokemon'})
    assert r['potential'] is None and r['tier']=='Signal exploratoire'

@pytest.mark.parametrize('horizon,span,expected', [('6m',89,False),('6m',90,True),('1y',179,False),('1y',180,True),('2y',364,False),('2y',365,True)])
def test_horizon_span_gate(horizon,span,expected):
    base={'current_eur':10,'potential_1y':25,'potential_6m':12,'potential_2y':65,'history_days':span,'is_forecast_eligible':True}
    got=Q.scale_to_horizon(base,horizon)
    assert (got['potential'] is not None)==expected

def test_variant_match():
    h={'Normal':[1], 'Holofoil':[2], 'Reverse Holofoil':[3]}
    assert ApiBridge._match_history_finish(h,'holo') == [2]
    assert ApiBridge._match_history_finish(h,'reverse') == [3]
    assert ApiBridge._match_history_finish(h,'standard') == [1]

def test_market_ignores_manual_value(tmp_path):
    b=ApiBridge(tmp_path/'collection.sqlite3')
    val=b._market_price_eur({'price':9,'manual_price':999,'market_usd':13}, {'rate':.9})
    assert val == 9
    assert b._market_price_eur({'manual_price':999}, {'rate':.9}) is None

def test_pin_scrypt_legacy_compat():
    p=_hash_pin('1234')
    assert p.startswith('scrypt$') and _check_pin('1234',p) and not _check_pin('0000',p)
    import hashlib
    old=hashlib.sha256(b'tcg_pin_salt_v11:1234').hexdigest()
    assert _check_pin('1234',old) and not _check_pin('1111',old)

def test_profile_safety_and_original_fields(tmp_path):
    s=Store(tmp_path/'collection.sqlite3')
    c=dict(full_name='Test',set_name='Edition',card_num='1',quantity=3,notes='Perso',price=10,manual_price=999,checked_at='2026-10-20')
    rid=s.save(c)['saved_entry_id']
    stored=s.get_item(rid)
    assert stored['notes']=='Perso' and stored['manual_price']==999
    assert len(s.history(rid)) == 0
    p=s.create_profile('Privé',pin='4321')['active_profile_id']
    s=Store(tmp_path/'collection.sqlite3')  # nouvelle session: profil protégé verrouillé
    s.switch_profile('default')
    with pytest.raises(ValueError):
        s.move_card_profile(rid,p)
    s.move_card_profile(rid,p,pin='4321')
    assert s.get_item(rid)['notes']=='Perso'
    s.switch_profile('default')
    with pytest.raises(ValueError):
        s.remove(rid)
    with pytest.raises(ValueError):
        s.update_profile(p,name='Volé')
    s.update_profile(p,name='Autorisé',current_pin='4321')
    assert s.list_profiles()[1]['name']=='Autorisé'

def test_user_separated_price_history(tmp_path):
    s=Store(tmp_path/'collection.sqlite3')
    c=dict(full_name='Test',set_name='Edition',card_num='7',finish='normal',price=5,checked_at='2026-10-20',source='Cardmarket')
    id=s.save(c)['saved_entry_id']
    orig=s.get_item(id)
    assert len(s.history(id,s.variant(orig)))==1
    s.patch_market(id,dict(price=7,checked_at='2026-10-22',source='Cardmarket'))
    assert len(s.history(id,s.variant(orig)))==2
    assert s.get_item(id)['price']==7
    assert s.get_item(id)['manual_price'] is None

def test_warehouse_duplicate_import_count(tmp_path):
    w=PokemonWarehouse(tmp_path)
    today=date.today().isoformat()
    card={'remote_id':'5','finish':'Normal','market_usd':10,'full_name':'Test','product_kind':'card'}
    w.ingest_catalog([card],today,'100')
    payload={'results':[{'productId':5,'subTypeName':'Normal','marketPrice':9}]}
    d=(date.today()-timedelta(days=5)).isoformat()
    assert w.ingest_archive_prices(payload,d,'100')==1
    assert w.ingest_archive_prices(payload,d,'100')==0
    assert w.status()['snapshots']==2

def test_html_full_and_navigation_handlers():
    h=build_html_ui('xyz',True)
    assert len(h)>100_000
    assert 'function navigate' in h and "$('marketRun').onclick" in h
    assert '<option value="Exceptionnel">' in h
    assert 'value="Modéré"' not in h and 'value="Négatif"' not in h
    assert 'X-TCG-Token' in h
    for mod in ('TCGPdf', 'TCGSealed', 'TCGScan', 'TCGGrading', 'TCGWatch'):
        assert mod in h, f'Module {mod} absent du HTML assemblé'
    for retired in ('TCGKid', 'newKidProfileBtn', 'gradingWorthyRadar', 'openPokedexScanBtn'):
        assert retired not in h, f'Référence retirée encore présente : {retired}'
    assert 'Le Classeur' in h and 'currencySelect' in h and 'colViewModes' in h
    assert 'gradingLaunchScanBtn' in h and 'ownedBinder' in h and 'exportTradeTextBtn' in h

def test_many_market_series_and_tiers(tmp_path):
    w=PokemonWarehouse(tmp_path)
    today=datetime.now(timezone.utc).date()
    cards=[]
    for i in range(60):
        cards.append({'remote_id':str(i),'finish':'Normal','market_usd':10,'full_name':f'Carte {i}','set_name':'E1','product_kind':'card','language':'en'})
    w.ingest_catalog(cards,today.isoformat(),'e1')
    with w.db() as db:
        batch=[]
        for i in range(60):
            ident=w.ident(str(i),'Normal')
            annual_r=(0.005 if i<15 else 0.045 if i<30 else .10 if i<45 else .20)
            for day in range(0,371,7):
                d=(today-timedelta(days=364-day)).isoformat()
                price=round(10*math.exp(annual_r*(day/365.0)),5)
                batch.append((ident,d,w.SOURCE,price))
        db.executemany('INSERT OR REPLACE INTO market_prices VALUES(?,?,?,?)',batch)
    info=w.recompute_scores({'rate':.92,'date':today.isoformat(),'source':'BCE','is_fallback':False})
    rows=w.scored('Pokemon','card',0,100000,'1y')
    assert info['scored']==60 and len(rows)==60
    assert all(x['is_forecast_eligible'] for x in rows)
    assert len({x['identity'] for x in rows})==60
    assert all(x['tier'] in Q.OPPORTUNITY_TIERS + ('Baisse',) for x in rows)

def test_warehouse_four_independent_top50(tmp_path):
    """200 variantes / 4 groupes; aucune carte ne figure dans deux paliers."""
    w=PokemonWarehouse(tmp_path)
    today=date.today()
    groups=[.00025,.0014,.0026,.0044]
    products=[dict(remote_id=str(i),finish='Normal',market_usd=10,full_name=f'Pokémon test {i}',set_name='Édition test',product_kind='card',language='en') for i in range(200)]
    w.ingest_catalog(products,today.isoformat(),'g')
    with w.db() as db:
        batch=[]
        for i in range(200):
            ident=w.ident(str(i),'Normal');r=groups[i//50]
            for d in range(0,421,7):
                datekey=(today-timedelta(days=420-d)).isoformat()
                val=10*math.exp(r*(d-420))
                batch.append((ident,datekey,w.SOURCE,val))
        db.executemany('INSERT OR REPLACE INTO market_prices VALUES(?,?,?,?)',batch)
    ans=w.recompute_scores({'rate':.92,'date':today.isoformat(),'is_fallback':False,'source':'BCE'})
    assert ans['scored']==200
    allrows=w.scored('Pokemon','card',5,20,'1y')
    assert len(allrows)==200
    sets={tier:{r['identity'] for r in allrows if r['tier']==tier} for tier in Q.OPPORTUNITY_TIERS}
    print('TOP Counts:',{t:len(v) for t,v in sets.items()})
    assert all(len(v)==50 for v in sets.values())
    assert len(set.union(*sets.values()))==200

def test_walk_forward_statistical_validation_no_fake_certainty():
    from tcg_validation import validate_series, report
    n=date.today().toordinal()
    seq=[(n-1300+d,10*math.exp(0.001*d)) for d in range(0,1301,7)]
    outputs=validate_series(seq,horizon_days=365)
    assert outputs
    assert all(o['outcome_date']>o['origin'] for o in outputs)
    assert all(o['trained_observations']>=20 for o in outputs)
    assert all(o['actual_price']>0 for o in outputs)
    diag=report([dict(o,identity='carte') for o in outputs],min_cases=50,min_cards=30)
    assert all(x['calibrated_probability'] is None for x in diag.values())
    assert all(x['historical_success'] is None for x in diag.values())

def test_migration_old_v11_sqlite(tmp_path):
    """Ouvre une base effectivement créée par tcg_store.py de V11 antérieure."""
    import gc, importlib.util
    file = (pathlib.Path(__file__).resolve().parent / '../Sauvegarde_sources_avant_correctifs/tcg_store_V11_precedent.py').resolve()
    if not file.is_file():
        pytest.skip('Source de référence V11 non disponible')
    spec = importlib.util.spec_from_file_location('old_tcg_store_for_tests', file)
    old = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(old)
    db = tmp_path / 'collection.sqlite3'
    former = old.Store(db)
    id = former.save(dict(full_name='Pikachu', set_name='151', card_num='025', quantity=2, notes='Ne jamais perdre', manual_price=34))['saved_entry_id']
    former.create_profile('Ancien PIN', pin='9865')
    former.switch_profile('default')
    del former
    gc.collect()
    new = Store(db)
    c = new.get_item(id)
    assert c['notes'] == 'Ne jamais perdre' and c['quantity'] == 2 and c['manual_price'] == 34
    priv = next(p for p in new.list_profiles() if p['name'] == 'Ancien PIN')
    with pytest.raises(ValueError):
        new.switch_profile(priv['profile_id'], pin='0000')
    new.switch_profile(priv['profile_id'], pin='9865')
    assert new.list_profiles()[1]['active']


def test_sqlite_connections_closed_windows_rmtree():
    """Vérifie la fermeture effective des connexions SQLite (shutil.rmtree sous Windows sans WinError 32)."""
    tmp_dir = pathlib.Path(tempfile.mkdtemp(prefix='tcg_win_rmtree_'))
    try:
        db_path = tmp_dir / 'collection.sqlite3'
        s = Store(db_path)
        rid = s.save(dict(full_name='Dracaufeu ex', set_name='151', card_num='199/165', price=125, checked_at='2026-10-20'))['saved_entry_id']
        assert s.get_item(rid)['full_name'] == 'Dracaufeu ex'
        assert len(s.history(rid)) == 1
        s.patch_market(rid, dict(price=130, checked_at='2026-10-21', source='Cardmarket'))
        pid = s.create_profile('Coffre', pin='1234')['active_profile_id']
        s2 = Store(db_path)
        with pytest.raises(ValueError):
            s2.switch_profile(pid, pin='0000')
        s2.switch_profile(pid, pin='1234')
        s2.remove(rid) if False else None
        # Instances `s` et `s2` toujours en vie, sans gc.collect() : aucun handle SQLite ne doit rester ouvert
        shutil.rmtree(tmp_dir)
        assert not tmp_dir.exists()
    finally:
        if tmp_dir.exists():
            shutil.rmtree(tmp_dir, ignore_errors=True)


def test_idor_move_card_from_locked_source_blocked(tmp_path):
    """Bloque tout transfert IDOR move_card_profile depuis un profil source verrouillé."""
    db_path = tmp_path / 'collection.sqlite3'
    s = Store(db_path)
    secret_pid = s.create_profile('Secret', pin='4321')['active_profile_id']
    secret_rid = s.save(dict(full_name='Noctali VMAX', set_name='EVS', card_num='215/203', price=850))['saved_entry_id']
    open_pid = s.create_profile('PublicBis', pin='')['active_profile_id']
    s.switch_profile('default')

    attacker = Store(db_path)  # Nouvelle session : `secret_pid` est verrouillé
    with pytest.raises(ValueError, match='profil source'):
        attacker.move_card_profile(secret_rid, 'default')
    with pytest.raises(ValueError, match='profil source'):
        attacker.move_card_profile(secret_rid, open_pid)
    assert attacker.snapshot()['items'] == []

    # Une fois le profil source déverrouillé légitimement, le transfert est autorisé
    attacker.switch_profile(secret_pid, pin='4321')
    attacker.move_card_profile(secret_rid, 'default')
    attacker.switch_profile('default')
    assert len(attacker.snapshot()['items']) == 1


def test_assert_entry_accessible_and_get_item_locked_profile(tmp_path):
    """Vérifie assert_entry_accessible, get_item, history et le masquage list_profiles sur profil verrouillé."""
    db_path = tmp_path / 'collection.sqlite3'
    s = Store(db_path)
    pub_rid = s.save(dict(full_name='Pikachu', set_name='151', card_num='173/165', price=25, checked_at='2026-10-20'))['saved_entry_id']
    priv_pid = s.create_profile('Privé', pin='8520')['active_profile_id']
    priv_rid = s.save(dict(full_name='Luffy Manga', set_name='OP-05', card_num='OP05-119', price=1900, checked_at='2026-10-20'))['saved_entry_id']

    fresh = Store(db_path)
    assert fresh.assert_entry_accessible(pub_rid) == 'default'
    assert fresh.get_item(pub_rid)['full_name'] == 'Pikachu'
    assert fresh.get_item(999999) is None
    with pytest.raises(ValueError):
        fresh.assert_entry_accessible(999999)
    with pytest.raises(ValueError):
        fresh.assert_entry_accessible('non_numerique')

    with pytest.raises(PermissionError):
        fresh.assert_entry_accessible(priv_rid)
    with pytest.raises(PermissionError):
        fresh.get_item(priv_rid)
    with pytest.raises(PermissionError):
        fresh.history(priv_rid)

    locked_meta = next(p for p in fresh.list_profiles() if p['profile_id'] == priv_pid)
    assert locked_meta['unlocked'] is False
    assert locked_meta['quantity'] is None and locked_meta['total_eur'] is None

    fresh.switch_profile(priv_pid, pin='8520')
    assert fresh.assert_entry_accessible(priv_rid) == priv_pid
    assert fresh.get_item(priv_rid)['full_name'] == 'Luffy Manga'
    assert len(fresh.history(priv_rid)) == 1


def test_legacy_sha256_transparent_migration_to_scrypt_persisted(tmp_path):
    """Vérifie que la validation d'un ancien PIN SHA-256 migre et persiste un hash scrypt$ en DB."""
    db_path = tmp_path / 'collection.sqlite3'
    s = Store(db_path)
    p1 = s.create_profile('LegacySwitch', pin='1122')['active_profile_id']
    p2 = s.create_profile('LegacySnap', pin='3344')['active_profile_id']
    legacy_1 = hashlib.sha256(b'tcg_pin_salt_v11:1122').hexdigest()
    legacy_2 = hashlib.sha256(b'tcg_pin_salt_v11:3344').hexdigest()
    with s.db() as conn:
        conn.execute('UPDATE profiles SET pin_hash=? WHERE profile_id=?', (legacy_1, p1))
        conn.execute('UPDATE profiles SET pin_hash=? WHERE profile_id=?', (legacy_2, p2))

    s2 = Store(db_path)
    s2.switch_profile(p1, pin='1122')
    s2.snapshot(profile_id=p2, pin='3344')

    with s2.db() as conn:
        h1 = conn.execute('SELECT pin_hash FROM profiles WHERE profile_id=?', (p1,)).fetchone()['pin_hash']
        h2 = conn.execute('SELECT pin_hash FROM profiles WHERE profile_id=?', (p2,)).fetchone()['pin_hash']
    assert h1.startswith('scrypt$') and h2.startswith('scrypt$')

    s3 = Store(db_path)
    with pytest.raises(ValueError):
        s3.switch_profile(p1, pin='0000')
    s3.switch_profile(p1, pin='1122')
    assert s3.active_profile_id == p1


def test_pin_bruteforce_backoff(tmp_path):
    """Vérifie le verrouillage temporaire exponentiel après PIN_MAX_FAILURES codes PIN erronés."""
    db_path = tmp_path / 'collection.sqlite3'
    s = Store(db_path)
    pid = s.create_profile('Blindé', pin='7531')['active_profile_id']

    s2 = Store(db_path)
    now_mono = [1000.0]
    s2._pin_clock = lambda: now_mono[0]

    # Un PIN vide demande la saisie ('PIN_REQUIRED') sans incrémenter le compteur d'échecs
    for _ in range(PIN_MAX_FAILURES + 2):
        with pytest.raises(ValueError, match='PIN_REQUIRED'):
            s2.switch_profile(pid, pin='')
        with pytest.raises(ValueError, match='PIN_REQUIRED'):
            s2.snapshot(profile_id=pid, pin='')

    for _ in range(PIN_MAX_FAILURES):
        with pytest.raises(ValueError, match='incorrect'):
            s2.switch_profile(pid, pin='0000')

    # Verrouillage actif (30s) : même le bon code PIN est temporairement refusé
    now_mono[0] += 5.0
    with pytest.raises(ValueError, match='Trop de codes PIN incorrects'):
        s2.switch_profile(pid, pin='7531')
    with pytest.raises(ValueError, match='Trop de codes PIN incorrects'):
        s2.snapshot(profile_id=pid, pin='7531')

    # Après expiration du 1er délai, un nouvel échec double le backoff (60s)
    now_mono[0] += PIN_BACKOFF_BASE_SECONDS
    with pytest.raises(ValueError, match='incorrect'):
        s2.snapshot(profile_id=pid, pin='9999')
    now_mono[0] += PIN_BACKOFF_BASE_SECONDS + 5.0  # 35s < 60s
    with pytest.raises(ValueError, match='Trop de codes PIN incorrects'):
        s2.switch_profile(pid, pin='7531')

    # Après 60s complètes, le bon code PIN déverrouille et réinitialise le compteur
    now_mono[0] += PIN_BACKOFF_BASE_SECONDS
    snap = s2.switch_profile(pid, pin='7531')
    assert snap['active_profile_id'] == pid


def test_update_profile_with_current_pin(tmp_path):
    """Vérifie l'obligation et la prise en compte de current_pin dans update_profile."""
    db_path = tmp_path / 'collection.sqlite3'
    s = Store(db_path)
    pid = s.create_profile('Coffre', avatar='📦', pin='2468')['active_profile_id']

    with pytest.raises(ValueError, match='Code PIN actuel requis'):
        s.update_profile(pid, name='Piraté')
    with pytest.raises(ValueError, match='Code PIN actuel requis'):
        s.update_profile(pid, name='Piraté', current_pin='0000')

    # Renommage en conservant le PIN actuel (pin=None)
    s.update_profile(pid, name='Coffre Renommé', avatar='💎', pin=None, current_pin='2468')
    s_check = Store(db_path)
    with pytest.raises(ValueError):
        s_check.switch_profile(pid, pin='0000')
    s_check.switch_profile(pid, pin='2468')
    assert s_check.snapshot()['active_profile']['name'] == 'Coffre Renommé'

    # Changement de PIN puis retrait du PIN
    s_check.update_profile(pid, pin='1357', current_pin='2468')
    s_check2 = Store(db_path)
    with pytest.raises(ValueError):
        s_check2.switch_profile(pid, pin='2468')
    s_check2.switch_profile(pid, pin='1357')
    s_check2.update_profile(pid, pin='', current_pin='1357')
    assert next(p for p in s_check2.list_profiles() if p['profile_id'] == pid)['has_pin'] is False


def test_snapshot_scoped_analysis_queries(tmp_path):
    """Vérifie que snapshot() ne scanne que les entry_id et identity du profil actif."""
    db_path = tmp_path / 'collection.sqlite3'
    s = Store(db_path)
    rid = s.save(dict(full_name='Amphinobi ex', set_name='TWM', card_num='214/167', remote_id='sv06-214', provider='tcgdex'))['saved_entry_id']
    card = s.get_item(rid)
    s.remember_analysis(dict(card=card, model=MODEL_VERSION, tier='Fort', potential=42.5, basis='Test'))
    # Entrées étrangères volontairement non-JSON : un scan complet ferait échouer json.loads()
    with s.db() as conn:
        conn.execute('INSERT INTO analysis_cache(identity, data, updated_at) VALUES(?,?,?)', ('foreign_identity', 'NOT_JSON', '2099-01-01T00:00:00+00:00'))
        conn.execute('INSERT INTO entry_analysis(entry_id, variant, token, data) VALUES(?,?,?,?)', (999999, 'v', 't', 'NOT_JSON'))
    snap = s.snapshot()
    assert snap['items'][0]['potential_index']['tier'] == 'Fort'


def test_http_server_negative_content_length_csp_and_ui_modals(tmp_path):
    """Vérifie le rejet HTTP 400 sur Content-Length: -1 / invalide, la CSP, les ports occupés et les modales UI."""
    assert 'prompt(' not in V11_UI_PATCH and 'confirm(' not in V11_UI_PATCH
    assert 'window.tcgAskConfirm' in V11_UI_PATCH and 'tcgAskPin' in V11_UI_PATCH
    assert 'inputmode="numeric"' in V11_UI_PATCH and 'role="dialog"' in V11_UI_PATCH and 'aria-modal="true"' in V11_UI_PATCH
    assert 'DeviceOrientationEvent.requestPermission' in V11_UI_PATCH
    assert '(Verrouillé)' in V11_UI_PATCH

    bridge = ApiBridge(tmp_path / 'collection.sqlite3')
    port = start_local_server(bridge, port=0)
    tok = bridge._http_session_token
    try:
        def raw_http(req_bytes):
            with socket.create_connection(('127.0.0.1', port), timeout=5) as sock:
                sock.sendall(req_bytes)
                chunks = []
                while True:
                    data = sock.recv(65536)
                    if not data:
                        break
                    chunks.append(data)
                return b''.join(chunks).decode('utf-8', errors='replace')

        get_resp = raw_http(f'GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n'.encode('ascii'))
        status_line, headers_block = get_resp.split('\r\n\r\n', 1)[0].split('\r\n', 1)
        assert ' 200 ' in status_line
        assert 'content-security-policy:' in headers_block.lower()
        assert "default-src 'self'" in headers_block

        # Content-Length: -1 -> rejet immédiat HTTP 400 sans blocage rfile.read(-1)
        neg_resp = raw_http((
            f'POST /api/get_state_version HTTP/1.1\r\n'
            f'Host: 127.0.0.1:{port}\r\n'
            f'Origin: http://127.0.0.1:{port}\r\n'
            f'X-TCG-Token: {tok}\r\n'
            f'Content-Type: application/json\r\n'
            f'Content-Length: -1\r\n'
            f'Connection: close\r\n\r\n'
        ).encode('ascii'))
        assert neg_resp.startswith('HTTP/1.0 400') or neg_resp.startswith('HTTP/1.1 400')

        # Content-Length non entier -> rejet HTTP 400
        nan_resp = raw_http((
            f'POST /api/get_state_version HTTP/1.1\r\n'
            f'Host: 127.0.0.1:{port}\r\n'
            f'Origin: http://127.0.0.1:{port}\r\n'
            f'X-TCG-Token: {tok}\r\n'
            f'Content-Type: application/json\r\n'
            f'Content-Length: invalid\r\n'
            f'Connection: close\r\n\r\n'
        ).encode('ascii'))
        assert nan_resp.startswith('HTTP/1.0 400') or nan_resp.startswith('HTTP/1.1 400')

        # Requête valide -> HTTP 200
        body = b'{"args":[]}'
        ok_resp = raw_http((
            f'POST /api/get_state_version HTTP/1.1\r\n'
            f'Host: 127.0.0.1:{port}\r\n'
            f'Origin: http://127.0.0.1:{port}\r\n'
            f'X-TCG-Token: {tok}\r\n'
            f'Content-Type: application/json\r\n'
            f'Content-Length: {len(body)}\r\n'
            f'Connection: close\r\n\r\n'
        ).encode('ascii') + body)
        assert ok_resp.startswith('HTTP/1.0 200') or ok_resp.startswith('HTTP/1.1 200')
        assert '"result"' in ok_resp

        # Saturation de tous les ports candidats -> RuntimeError explicite
        busy_socks = []
        try:
            busy_ports = []
            for _ in range(3):
                bs = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                bs.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 0) if hasattr(socket, 'SO_EXCLUSIVEADDRUSE') else None
                if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
                    bs.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                bs.bind(('127.0.0.1', 0))
                bs.listen(1)
                busy_socks.append(bs)
                busy_ports.append(bs.getsockname()[1])
            with pytest.raises(RuntimeError, match='aucun des ports'):
                start_local_server(bridge, ports=tuple(busy_ports))
        finally:
            for bs in busy_socks:
                bs.close()
    finally:
        srv = getattr(bridge, '_http_server', None)
        if srv is not None:
            srv.shutdown()
            srv.server_close()


if __name__ == '__main__':
    passed = skipped = failed = 0
    for name, fn in list(globals().items()):
        if not name.startswith('test_') or not callable(fn):
            continue
        sig = inspect.signature(fn)
        specs = getattr(fn, '_parametrize_specs', None)
        cases = [{}]
        if specs:
            for argnames, argvalues in specs:
                new_cases = []
                for base in cases:
                    for vals in argvalues:
                        row = vals if isinstance(vals, (tuple, list)) and len(argnames) > 1 else (vals,)
                        merged = dict(base)
                        merged.update(zip(argnames, row))
                        new_cases.append(merged)
                cases = new_cases
        for case in cases:
            label = f'{name}({case})' if case else name
            tmp_ctx = tempfile.TemporaryDirectory(ignore_cleanup_errors=True) if 'tmp_path' in sig.parameters else None
            try:
                kwargs = dict(case)
                if tmp_ctx is not None:
                    kwargs['tmp_path'] = pathlib.Path(tmp_ctx.name)
                fn(**kwargs)
                passed += 1
                print(f'PASS {label}')
            except getattr(pytest, 'SkipException', ()) as sk:
                skipped += 1
                print(f'SKIP {label}: {sk}')
            except Exception as exc:
                failed += 1
                print(f'FAIL {label}: {exc!r}', file=sys.stderr)
            finally:
                if tmp_ctx is not None:
                    tmp_ctx.cleanup()
    print(f'\nRésumé : {passed} réussis, {skipped} ignorés, {failed} échoués.')
    sys.exit(1 if failed else 0)
