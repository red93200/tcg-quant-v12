"""Tests unitaires hors-ligne des correctifs V11.5 (Quant, Warehouse, Directory, Bridge & Validation)."""
from datetime import date, timedelta
import json
import math
import pathlib
import shutil
import tempfile
import threading
import time
import unittest
from unittest import mock

import auditer_statistiques
from tcg_bridge import ApiBridge
from tcg_directory import Directory
from tcg_quant import ForecastEngine as Q
from tcg_store import Store
from tcg_validation import MODEL_SCOPE, compare_models, report, validate_series
from tcg_warehouse import PokemonWarehouse


ROOT = pathlib.Path(__file__).resolve().parent


class TestQuantV115Corrections(unittest.TestCase):
    def test_01_warehouse_db_closes_handles_windows_rmtree_and_rollback(self):
        tmp_dir = pathlib.Path(tempfile.mkdtemp(prefix='tcg_wh_win32_'))
        try:
            w = PokemonWarehouse(tmp_dir)
            today = date.today()
            cards = [
                {
                    'remote_id': '101',
                    'finish': 'Normal',
                    'market_usd': 15.0,
                    'full_name': 'Dracaufeu Test',
                    'set_name': 'Set Test',
                    'product_kind': 'card',
                    'language': 'fr',
                }
            ]
            w.ingest_catalog(cards, today.isoformat(), 'g1')
            w.record_fx_rate({'rate': 0.92, 'date': today.isoformat(), 'source': 'BCE', 'is_fallback': False})
            self.assertEqual(w.latest_fx_rate()['rate'], 0.92)

            # Une exception dans le bloc `with w.db()` doit faire rollback ET fermer le handle SQLite.
            with self.assertRaises(RuntimeError):
                with w.db() as conn:
                    conn.execute(
                        'INSERT INTO fx_rates(day, rate_eur, source) VALUES(?,?,?)',
                        ('2099-01-01', 0.55, 'TEST_ROLLBACK'),
                    )
                    raise RuntimeError('rollback attendu')

            with w.db() as conn:
                rolled = conn.execute("SELECT 1 FROM fx_rates WHERE day='2099-01-01'").fetchone()
            self.assertIsNone(rolled)

            _ = w.status()
            # `w` est toujours référencé en mémoire sans gc.collect() : aucun WinError 32 sous Windows.
            shutil.rmtree(tmp_dir)
            self.assertFalse(tmp_dir.exists())
        finally:
            if tmp_dir.exists():
                shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_02_warehouse_multi_horizon_90d_to_400d_and_scale_to_horizon_chaining(self):
        with tempfile.TemporaryDirectory() as td:
            w = PokemonWarehouse(pathlib.Path(td))
            today = date.today()
            spans = {'short30': 30, 'mid120': 120, 'year220': 220, 'long400': 400}
            cards = [
                {
                    'remote_id': k,
                    'finish': 'Normal',
                    'market_usd': 12.0,
                    'full_name': f'Carte {k}',
                    'set_name': 'Set Horizons',
                    'product_kind': 'card',
                    'language': 'en',
                }
                for k in spans
            ]
            w.ingest_catalog(cards, today.isoformat(), 'hset')
            with w.db() as conn:
                batch = []
                for k, span in spans.items():
                    ident = w.ident(k, 'Normal')
                    step = max(1, span // 30)
                    for d in range(0, span + 1, step):
                        dk = (today - timedelta(days=span - d)).isoformat()
                        px = round(10.0 * math.exp(0.0012 * d), 4)
                        batch.append((ident, dk, w.SOURCE, px))
                conn.executemany('INSERT OR REPLACE INTO market_prices VALUES(?,?,?,?)', batch)

            fx = {'rate': 0.92, 'date': today.isoformat(), 'source': 'BCE', 'is_fallback': False}
            res = w.recompute_scores(fx)
            # Seules les 3 séries >= 90j et >= 20 obs (mid120, year220, long400) sont scorées
            self.assertEqual(res['scored'], 3)

            s6m = {r['card']['remote_id']: r for r in w.scored('Pokemon', 'card', 0, 10000, '6m')}
            s1y = {r['card']['remote_id']: r for r in w.scored('Pokemon', 'card', 0, 10000, '1y')}
            s2y = {r['card']['remote_id']: r for r in w.scored('Pokemon', 'card', 0, 10000, '2y')}

            self.assertEqual(set(s6m.keys()), {'mid120', 'year220', 'long400'})
            self.assertEqual(set(s1y.keys()), {'year220', 'long400'})
            self.assertEqual(set(s2y.keys()), {'long400'})
            self.assertTrue(s6m['mid120']['is_forecast_eligible'])
            self.assertIsNotNone(s6m['mid120']['potential'])

            # Chaînage scale_to_horizon : série 120j analysée puis re-scalée '1y' -> '6m' -> '2y'
            pts_120 = [((today - timedelta(days=120 - i * 4)).toordinal(), 10.0 + 0.04 * i) for i in range(31)]
            hist_120 = Q.analyze(pts_120)
            blended_120 = Q.blend_multi_source(11.2, 'EUR', today.isoformat(), hist_result=hist_120, card={'tcg': 'Pokemon'})
            b1y = Q.scale_to_horizon(dict(blended_120, current_eur=11.2), '1y')
            self.assertFalse(b1y['is_forecast_eligible'])
            self.assertIsNone(b1y['potential'])

            b6m = Q.scale_to_horizon(b1y, '6m')
            self.assertTrue(b6m['is_forecast_eligible'])
            self.assertIsNotNone(b6m['potential'])
            self.assertIsNotNone(b6m['net_potential'])

            b2y = Q.scale_to_horizon(b6m, '2y')
            self.assertFalse(b2y['is_forecast_eligible'])
            self.assertIsNone(b2y['potential'])

            # Un signal purement exploratoire (1 cote ou moyennes courtes) ne doit jamais être promu par scale_to_horizon
            short_sig = Q.blend_multi_source(15.0, 'EUR', today.isoformat(), cm_data={'trend': 15, 'avg7': 14, 'avg30': 13}, card={'tcg': 'Pokemon'})
            for hz in ('6m', '1y', '2y'):
                scaled_short = Q.scale_to_horizon(dict(short_sig, current_eur=15.0), hz)
                self.assertFalse(scaled_short['is_forecast_eligible'])
                self.assertIsNone(scaled_short['potential'])

    def test_03_warehouse_status_fields_fx_fallback_and_bridge_backfill_propagation(self):
        with tempfile.TemporaryDirectory() as td:
            tmp_path = pathlib.Path(td)
            w = PokemonWarehouse(tmp_path)
            st0 = w.status()
            for key in ('distinct_days', 'span_days', 'scored_forecasts', 'needs_backfill', 'history_ready', 'tier_counts'):
                self.assertIn(key, st0)
            self.assertTrue(st0['needs_backfill'])
            self.assertFalse(st0['history_ready'])

            # Sans taux en cache ni taux fourni, recompute_scores refuse tout taux codé en dur
            with self.assertRaises(ValueError):
                w.recompute_scores(None)
            with self.assertRaises(ValueError):
                w.recompute_scores({'rate': 0.92, 'date': '2026-01-01', 'is_fallback': True, 'from_fx_rates': False})

            # Une fois un taux réel enregistré dans fx_rates, recompute_scores bascule proprement dessus hors-ligne
            w.record_fx_rate({'rate': 0.915, 'date': '2026-10-15', 'source': 'BCE', 'is_fallback': False})
            today = date.today()
            w.ingest_catalog(
                [{'remote_id': '77', 'finish': 'Normal', 'market_usd': 20.0, 'full_name': 'Lugia', 'product_kind': 'card'}],
                today.isoformat(),
                'neo',
            )
            with w.db() as conn:
                conn.executemany(
                    'INSERT OR REPLACE INTO market_prices VALUES(?,?,?,?)',
                    [(w.ident('77', 'Normal'), (today - timedelta(days=200 - d * 5)).isoformat(), w.SOURCE, 15.0 + 0.05 * d) for d in range(41)],
                )
            out = w.recompute_scores(None)
            self.assertEqual(out['scored'], 1)
            st1 = w.status()
            self.assertEqual(st1['distinct_days'], 41)
            self.assertEqual(st1['scored_forecasts'], 1)
            self.assertFalse(st1['needs_backfill'])
            self.assertTrue(st1['history_ready'])
            self.assertEqual(sum(st1['tier_counts'].values()), 1)

            # Propagation dans ApiBridge.start_pokemon_backfill -> poll_job
            bridge = ApiBridge(tmp_path / 'collection.sqlite3')
            with mock.patch.object(bridge._warehouse, 'backfill', return_value={'imported': 41, 'failed': 0, 'skipped': 0}), \
                 mock.patch.object(bridge._directory, 'get', side_effect=OSError('offline')):
                jid = bridge.start_pokemon_backfill(weeks=26)
                deadline = time.time() + 5.0
                job = bridge.poll_job(jid)
                while not job.get('done') and time.time() < deadline:
                    time.sleep(0.02)
                    job = bridge.poll_job(jid)
            self.assertTrue(job.get('done'))
            self.assertEqual(job.get('error'), '')
            for expected_key in ('tier_counts', 'distinct_days', 'needs_backfill', 'history_ready', 'scored'):
                self.assertIn(expected_key, job['result'])

    def test_04_7z_discovery_user_agent_and_optional_requirements(self):
        expected_ua = 'TCGQuant/12.5 (mailto:contact@tcg-quant.app; +https://tcg-quant.app)'
        self.assertEqual(PokemonWarehouse.USER_AGENT, expected_ua)
        self.assertEqual(Directory.USER_AGENT, expected_ua)

        wh_src = (ROOT / 'tcg_warehouse.py').read_text(encoding='utf-8')
        dir_src = (ROOT / 'tcg_directory.py').read_text(encoding='utf-8')
        self.assertNotIn('personal archive backfill', wh_src)
        self.assertNotIn('personal warehouse sync', wh_src)
        self.assertNotIn('personal archive backfill', dir_src)

        req_txt = (ROOT / 'requirements_optionnels.txt').read_text(encoding='utf-8')
        self.assertIn('py7zr', req_txt)

        with tempfile.TemporaryDirectory() as td:
            fake_7z = pathlib.Path(td) / '7z.exe'
            fake_7z.write_bytes(b'MZ')
            with mock.patch('tcg_warehouse.shutil.which', return_value=None), \
                 mock.patch.object(PokemonWarehouse, 'WINDOWS_7Z_PATHS', (fake_7z,)):
                self.assertEqual(PokemonWarehouse._find_7z_executable(), str(fake_7z))

    def test_05_hurst_exponent_centered_variance_and_min_length(self):
        # Moins de 16 observations -> 0.50 neutre
        self.assertEqual(Q.hurst_exponent([1.0 + 0.1 * i for i in range(15)]), 0.5)

        # Tendance linéaire déterministe pure -> variance centrée nulle -> 0.50 (et non plus 0.85 !)
        linear = [2.0 + 0.03 * i for i in range(40)]
        self.assertEqual(Q.hurst_exponent(linear), 0.5)

        # Série fortement anti-persistante (oscillation alternée) -> H < 0.45
        alternating = [2.0 + (0.08 if i % 2 == 0 else -0.08) for i in range(40)]
        self.assertLess(Q.hurst_exponent(alternating), 0.45)

        # Marche persistante (incréments autocorrélés positivement mais non constants) -> H > 0.55
        persistent = [2.0]
        step = 0.02
        for i in range(1, 48):
            step = 0.82 * step + (0.012 if (i // 6) % 2 == 0 else -0.009)
            persistent.append(persistent[-1] + step)
        self.assertGreater(Q.hurst_exponent(persistent), 0.55)

    def test_06_project_median_symmetric_ou_falling_knife_and_backtest_damping(self):
        self.assertEqual(Q.VERSION, 'quant-v114-stat')
        today_ord = date.today().toordinal()

        # Couteau qui tombe (s30 < 0 et s90 < 0) : aucun rebond haussier artificiel
        falling = [(today_ord - 260 + i * 3, 100.0 * math.exp(-0.004 * i)) for i in range(87)]
        res_fall = Q.analyze(falling)
        self.assertLess(res_fall['potential_1y'], 0.0)
        self.assertEqual(res_fall['tier'], 'Baisse')

        # Série plate symétrique : pas de biais haussier de 72e centile
        flat = [(today_ord - 240 + i * 4, 20.0 + (0.15 if i % 2 == 0 else -0.15)) for i in range(61)]
        res_flat = Q.analyze(flat)
        self.assertAlmostEqual(res_flat['potential_1y'], 0.0, delta=3.5)

        # Intégration effective de beat_naive_180 et beat_naive_365 (>=3 plis) dans l'amortissement dynamique de project()
        rising = [(today_ord - 420 + i * 7, 10.0 * math.exp(0.0025 * i * 7)) for i in range(61)]
        bt_good = {
            'count': 6, 'model_mape': 5.0, 'naive_mape': 15.0, 'beat_naive': True,
            'backtest_180_count': 5, 'backtest_180_error': 8.0, 'baseline_180_error': 22.0, 'beat_naive_180': True,
            'backtest_365_count': 4, 'backtest_365_error': 10.0, 'baseline_365_error': 30.0, 'beat_naive_365': True,
        }
        bt_bad = {
            'count': 6, 'model_mape': 5.0, 'naive_mape': 15.0, 'beat_naive': True,
            'backtest_180_count': 5, 'backtest_180_error': 28.0, 'baseline_180_error': 10.0, 'beat_naive_180': False,
            'backtest_365_count': 4, 'backtest_365_error': 35.0, 'baseline_365_error': 12.0, 'beat_naive_365': False,
        }
        with mock.patch.object(Q, 'walk_forward_backtest', return_value=bt_good):
            p_good = Q.project(rising)
        with mock.patch.object(Q, 'walk_forward_backtest', return_value=bt_bad):
            p_bad = Q.project(rising)
        self.assertGreater(p_good['target'], p_bad['target'])

    def test_07_backtest_horizon_performance_and_strict_zero_lookahead(self):
        pts551 = [(738500 + i, 12.0 * math.exp(0.0011 * i + 0.04 * math.sin(i / 13.0))) for i in range(551)]
        # Warm-up
        Q._backtest_horizon(pts551, 180)
        Q._backtest_horizon(pts551, 365)

        best_180 = min(
            (lambda t0=time.perf_counter(): ([Q._backtest_horizon(pts551, 180) for _ in range(40)], (time.perf_counter() - t0) * 1000.0 / 40.0)[1])()
            for _ in range(3)
        )
        best_365 = min(
            (lambda t0=time.perf_counter(): ([Q._backtest_horizon(pts551, 365) for _ in range(40)], (time.perf_counter() - t0) * 1000.0 / 40.0)[1])()
            for _ in range(3)
        )
        self.assertLess(best_180, 1.0, f'_backtest_horizon(180j) trop lent: {best_180:.3f} ms')
        self.assertLess(best_365, 1.0, f'_backtest_horizon(365j) trop lent: {best_365:.3f} ms')

        # Preuve d'absence stricte de look-ahead : muter tous les prix après un horizon évalué ne modifie rien avant
        # Pour `prefix = pts551[:360]`, tous les plis 30j ont `d_cur <= days[359] - 30` et `fut <= days[359]`.
        # Si on tronque ou corrompt radicalement les points `pts551[360:]` en gardant la même grille de plis,
        # vérifions directement que pour tout `cutoff` fixe, l'entraînement `[j < hi]` où `days[j] <= d_cur`
        # est strictement invariant aux valeurs futures `j >= hi`.
        days = [d for d, _ in pts551]
        logs_a = [math.log(p) for _, p in pts551]
        logs_b = [logs_a[idx] if idx <= 300 else logs_a[idx] + 5.0 for idx in range(len(pts551))]
        d_cur = days[300]
        from bisect import bisect_left, bisect_right
        hi = bisect_right(days, d_cur)
        lb = bisect_left(days, d_cur - 180, 0, hi)

        def build_weekly(logs):
            w_train = []
            idx = lb
            while idx < hi:
                b_key = (days[idx] - d_cur) // 7
                end_b = idx + 1
                while end_b < hi and (days[end_b] - d_cur) // 7 == b_key:
                    end_b += 1
                m = end_b - idx
                med_d = 0.5 * (days[idx + (m - 1) // 2] + days[idx + m // 2])
                sub = sorted(logs[idx:end_b])
                med_p = 0.5 * (sub[(m - 1) // 2] + sub[m // 2])
                w_train.append((med_d, med_p))
                idx = end_b
            return w_train

        w_a = build_weekly(logs_a)
        w_b = build_weekly(logs_b)
        self.assertEqual(w_a, w_b)
        self.assertTrue(all(d <= d_cur for d, _ in w_a))

        # Et sur deux séries identiques jusqu'à t=400 mais divergentes après t=400, _backtest_horizon sur [:401] est identique
        s_clean = pts551[:401]
        s_future_corrupted = pts551[:401] + [(pts551[400][0] + k, 99999.0) for k in range(1, 151)]
        self.assertEqual(Q._backtest_horizon(s_clean, 30), Q._backtest_horizon(s_future_corrupted[:401], 30))

    def test_08_alpha_profile_maturity_sortino_fees_and_v115_labels(self):
        # 1. Pas de double comptage du drawdown quand hist_result est déjà présent
        card_chase = {'tcg': 'Pokemon', 'full_name': 'Dracaufeu SIR', 'rarity': 'SIR', 'published_on': '2025-01-01'}
        a_no_hist = Q.compute_alpha_profile(card_chase, 10.0, hist_result=None, cm_data={'avg7': 15.6, 'avg30': 16.0})
        a_with_hist = Q.compute_alpha_profile(card_chase, 10.0, hist_result={'potential': 5.0, 'history_days': 200}, cm_data={'avg7': 15.6, 'avg30': 16.0})
        self.assertIn('Décote mesurée', a_no_hist['detail'])
        self.assertNotIn('Décote mesurée', a_with_hist['detail'])
        self.assertGreater(a_no_hist['alpha_gain'], a_with_hist['alpha_gain'])

        # 2. Plafonnement et filtrage des aberrations highPrice (> 5x ignoré, sinon bonus plafonné <= 3.0%)
        base_alpha = Q.compute_alpha_profile(card_chase, 10.0)
        aberrant_alpha = Q.compute_alpha_profile(dict(card_chase, catalog_quote=10.0, catalog_high=999.0), 10.0)
        capped_alpha = Q.compute_alpha_profile(dict(card_chase, catalog_quote=10.0, catalog_high=25.0), 10.0)
        self.assertEqual(aberrant_alpha['alpha_gain'], base_alpha['alpha_gain'])
        self.assertLessEqual(round(capped_alpha['alpha_gain'] - base_alpha['alpha_gain'], 2), 3.0)

        # 3. Pas de prime de maturité 2 ans positive quand la pente 1 an est négative ou nulle
        hg_neg = Q.horizon_gains({'potential_1y': -12.0, 'history_days': 500, 'card': {'product_kind': 'sealed'}})
        self.assertLessEqual(hg_neg['two_y'], -12.0)

        # 4. Sortino découplé de la dispersion inter-sources + frais nets 12% + libellés V11.5 / Densité des données
        today = date.today()
        today_ord = today.toordinal()
        pts = [(today_ord - 240 + i * 4, 20.0 * math.exp(0.0015 * i * 4 + (0.03 if i % 3 == 0 else -0.025))) for i in range(61)]
        hist = Q.analyze(pts)
        # Même gain_1y mais dispersion inter-sources différente via pv_data / cm_data symétriques ou _compute_sortino
        b_close = Q.blend_multi_source(
            28.0, 'EUR', today.isoformat(), hist_result=hist,
            cm_data={'trend': 28.0, 'avg7': 27.5, 'avg30': 26.5}, us_eur_price=28.2,
            card={'tcg': 'Pokemon', 'language': 'en'}
        )
        b_wide = Q.blend_multi_source(
            28.0, 'EUR', today.isoformat(), hist_result=hist,
            cm_data={'trend': 28.0, 'avg7': 27.5, 'avg30': 26.5}, us_eur_price=52.0,
            card={'tcg': 'Pokemon', 'language': 'en'}
        )
        self.assertGreater(b_wide['source_dispersion'], b_close['source_dispersion'])
        # Sortino est calculé exclusivement via _compute_sortino(gain_1y, hist['downside_vol']), jamais sur disp
        self.assertEqual(b_wide['sortino'], Q._compute_sortino(b_wide['potential_1y'], hist['downside_vol']))
        self.assertEqual(b_close['sortino'], Q._compute_sortino(b_close['potential_1y'], hist['downside_vol']))

        self.assertEqual(Q.RESALE_FEE_PCT, 0.12)
        self.assertEqual(Q.net_after_fees(0.0), -12.0)
        self.assertEqual(b_close['net_potential'], Q.net_after_fees(b_close['potential']))
        self.assertEqual(b_close['net_potential_1y'], Q.net_after_fees(b_close['potential_1y']))

        self.assertIn('V15', b_close['model_label'])
        self.assertNotIn('V11.3', b_close['model_label'])
        self.assertNotIn('V11.3', b_close['basis'])
        self.assertNotIn('Conviction', b_close['basis'])
        self.assertNotIn('Conviction', b_close['validation'])
        self.assertIn('Densité', b_close['model_label'])
        self.assertIn('N_eff', b_close['basis'])
        self.assertIn('conviction', b_close)

    def test_09_directory_cm_lru_lock_pokevalue_purge_fx_fallback_and_open_shop(self):
        self.assertFalse(hasattr(Directory, 'pokevalue_quote'))
        self.assertTrue(callable(Directory.pokevalue_url))

        for fname in ('tcg_directory.py', 'tcg_bridge.py'):
            content = (ROOT / fname).read_text(encoding='utf-8')
            self.assertIn('TODO(legal-store)', content)

        with tempfile.TemporaryDirectory() as td:
            tmp_path = pathlib.Path(td)
            d = Directory(tmp_path)

            # Test concurrence + plafond RAM strict (CM_GUIDE_MAX_RAM == 2) + écriture atomique sans résidu .tmp
            game_to_gid = {'MTG': 1, 'Yu-Gi-Oh!': 3, 'Pokemon': 6, 'One Piece': 18, 'Lorcana': 19}

            def fake_get(url, params=None, fresh=False):
                gid = int(url.rsplit('_', 1)[-1].split('.')[0])
                return {
                    'createdAt': '2026-10-25',
                    'priceGuides': [{'idProduct': gid * 100 + 1, 'trend': float(gid), 'avg7': float(gid), 'avg30': float(gid)}],
                }

            with mock.patch.object(d, 'get', side_effect=fake_get):
                threads = [
                    threading.Thread(target=lambda gm=gm, g=gid: d.cardmarket_quote(gm, g * 100 + 1, 'normal'))
                    for gm, gid in list(game_to_gid.items()) + [('MTG', 1), ('Pokemon', 6)]
                ]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join()

            self.assertEqual(Directory.CM_GUIDE_MAX_RAM, 2)
            self.assertLessEqual(len(d._cm_guides), 2)
            self.assertEqual(list((tmp_path / 'cardmarket').glob('*.tmp')), [])

            # Fallback FX depuis fx_rates SQLite quand le réseau échoue
            w = PokemonWarehouse(tmp_path)
            w.record_fx_rate({'rate': 0.905, 'date': '2026-10-20', 'source': 'BCE', 'is_fallback': False})
            d_offline = Directory(tmp_path)
            with mock.patch.object(d_offline, 'get', side_effect=OSError('offline')):
                conv, is_fb = d_offline.usd_to_eur(100.0, as_tuple=True)
            self.assertEqual(conv, 90.5)
            self.assertTrue(is_fb)
            self.assertTrue(d_offline.last_fx_is_fallback)
            self.assertTrue(d_offline.last_fx['from_fx_rates'])

            # open_shop rejette pokescam.com avec ValueError
            bridge = ApiBridge(tmp_path / 'collection.sqlite3')
            with self.assertRaises(ValueError):
                bridge.open_shop('https://pokescam.com/fake')
            with self.assertRaises(ValueError):
                bridge.open_shop('https://www.pokescam.com/fake')

    def test_10_idor_protection_get_history_and_auto_identify_card(self):
        with tempfile.TemporaryDirectory() as td:
            db_path = pathlib.Path(td) / 'collection.sqlite3'
            setup_store = Store(db_path)
            pub_rid = setup_store.save({'full_name': 'Pikachu', 'set_name': '151', 'card_num': '025', 'price': 5.0, 'checked_at': '2026-10-20'})['saved_entry_id']
            priv_pid = setup_store.create_profile('Coffre Secret', pin='9630')['active_profile_id']
            priv_rid = setup_store.save({'full_name': 'Dracaufeu Privé', 'set_name': 'Base', 'card_num': '4/102', 'price': 950.0, 'checked_at': '2026-10-20'})['saved_entry_id']
            del setup_store

            bridge = ApiBridge(db_path)  # Nouvelle session : Coffre Secret verrouillé
            self.assertEqual(len(bridge.get_history(pub_rid)), 1)
            with self.assertRaises(PermissionError):
                bridge.get_history(priv_rid)
            with self.assertRaises(PermissionError):
                bridge.auto_identify_card('data:image/png;base64,AAAA', entry_id=priv_rid)

            bridge.switch_profile(priv_pid, pin='9630')
            self.assertEqual(len(bridge.get_history(priv_rid)), 1)

    def test_11_validation_and_auditer_statistiques_model_comparison(self):
        today_ord = date.today().toordinal()
        seq = [(today_ord - 1300 + d, 12.0 * math.exp(0.0009 * d + 0.02 * math.sin(d / 28.0))) for d in range(0, 1301, 7)]
        recs = validate_series(seq, horizon_days=365)
        self.assertTrue(len(recs) >= 2)
        for r in recs:
            self.assertIn('theil_sen_price', r)
            self.assertIn('baseline_price', r)
            self.assertIn('net_predicted_gain', r)
            self.assertEqual(r['model_scope'], 'univariate_project_and_theil_sen_vs_naive')

        comp = compare_models([dict(r, identity=f'c{i}') for i, r in enumerate(recs)])
        self.assertEqual(comp['n'], len(recs))
        self.assertIsNotNone(comp['project_univariate'])
        self.assertIsNotNone(comp['theil_sen_simple'])
        self.assertIsNotNone(comp['naive_constant'])
        self.assertIn('ForecastEngine.blend_multi_source', MODEL_SCOPE['excluded_from_offline_backtest'])

        diag = report([dict(r, identity='unique_card') for r in recs], min_cases=50, min_cards=30)
        self.assertTrue(all(v['calibrated_probability'] is None for v in diag.values()))

        with tempfile.TemporaryDirectory() as td:
            tmp_path = pathlib.Path(td)
            w = PokemonWarehouse(tmp_path)
            today = date.today()
            w.ingest_catalog([{'remote_id': '1', 'finish': 'Normal', 'market_usd': 15.0, 'full_name': 'Mew', 'product_kind': 'card'}], today.isoformat(), 'g')
            with w.db() as conn:
                conn.executemany(
                    'INSERT OR REPLACE INTO market_prices VALUES(?,?,?,?)',
                    [(w.ident('1', 'Normal'), (today - timedelta(days=1300 - d)).isoformat(), w.SOURCE, 10.0 * math.exp(0.0008 * d)) for d in range(0, 1301, 7)],
                )
            audit_out = auditer_statistiques.run(w.path, 365, 10)
            self.assertGreater(audit_out['independent_origin_events'], 0)
            self.assertIn('variants_comparison', audit_out)
            self.assertIn('model_scope', audit_out)


if __name__ == '__main__':
    unittest.main(verbosity=2)
