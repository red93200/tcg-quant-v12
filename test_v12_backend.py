"""Tests unitaires V12 du lot BACKEND (J1 Scellés, J2 Retrait Kid + Binders + Batch Scan, J3 Parité Pokéitem, J4 Potentiel explicable & Fiabilité)."""
from datetime import date, timedelta
import json
import math
import pathlib
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

from tcg_bridge import ApiBridge
from tcg_directory import Directory
from tcg_quant import ForecastEngine as Q
from tcg_store import Store
from tcg_warehouse import PokemonWarehouse


class TestV12Backend(unittest.TestCase):
    def test_j1_sealed_images_cdn_warehouse_and_kind_detection(self):
        with tempfile.TemporaryDirectory() as td:
            tmp_path = pathlib.Path(td)
            d = Directory(tmp_path)

            # 1. Directory.image_candidates génère les URLs CDN TCGplayer pour tout remote_id numérique
            for prov in ('tcgcsv', 'tickermint', 'warehouse', '', None):
                cands = d.image_candidates({'provider': prov, 'remote_id': '550123', 'product_kind': 'sealed'})
                self.assertIn('https://tcgplayer-cdn.tcgplayer.com/product/550123_400w.jpg', cands)
                self.assertIn('https://product-images.tcgplayer.com/550123.jpg', cands)

            # 2. PokemonWarehouse conserve remote_id et image_url dans market_scores
            w = PokemonWarehouse(tmp_path)
            today = date.today()
            w.ingest_catalog(
                [{
                    'remote_id': 284500,
                    'finish': 'Standard',
                    'market_usd': 145.0,
                    'full_name': 'Display 36 Boosters Évolution Céleste',
                    'set_name': 'Évolution Céleste',
                    'product_kind': 'sealed',
                    'language': 'en',
                }],
                today.isoformat(),
                'evs'
            )
            ident = w.ident(284500, 'Standard')
            with w.db() as conn:
                conn.executemany(
                    'INSERT OR REPLACE INTO market_prices VALUES(?,?,?,?)',
                    [(ident, (today - timedelta(days=240 - i * 6)).isoformat(), w.SOURCE, 110.0 + 0.8 * i) for i in range(41)]
                )
            fx = {'rate': 0.92, 'date': today.isoformat(), 'source': 'BCE', 'is_fallback': False}
            res = w.recompute_scores(fx)
            self.assertEqual(res['scored'], 1)
            scored_rows = w.scored('Pokemon', 'sealed', 0, 10000, '1y')
            self.assertEqual(len(scored_rows), 1)
            scored_card = scored_rows[0]['card']
            self.assertEqual(scored_card['remote_id'], '284500')
            self.assertEqual(scored_card['image_url'], 'https://tcgplayer-cdn.tcgplayer.com/product/284500_400w.jpg')
            self.assertIn('https://tcgplayer-cdn.tcgplayer.com/product/284500_400w.jpg', scored_card['image_urls'])

            # 3. ApiBridge.sealed_image détecte finement les types FR/EN
            bridge = ApiBridge(tmp_path / 'collection.sqlite3')
            cases = [
                ({'full_name': "Coffret Dresseur d'Élite (ETB) Pokémon 151", 'remote_id': '501'}, 'etb'),
                ({'full_name': 'Elite Trainer Box Surging Sparks'}, 'etb'),
                ({'full_name': 'Display 36 Boosters Évolution Céleste'}, 'display'),
                ({'full_name': 'Booster Box Awakening of the New Era'}, 'display'),
                ({'full_name': 'Boîte de boosters Lorcana'}, 'display'),
                ({'full_name': 'Pokébox Dracaufeu ex'}, 'tin'),
                ({'full_name': 'Mini Tin Paldea Friends'}, 'tin'),
                ({'full_name': 'Deck de Combat Deluxe'}, 'deck'),
                ({'full_name': 'Starter Deck One Piece ST-10'}, 'deck'),
                ({'full_name': 'Coffret Collection Ultra Premium (UPC) 151'}, 'box'),
                ({'full_name': 'Booster sous blister Écarlate et Violet'}, 'booster'),
                ({'full_name': 'Tripack 3 Boosters Mascarade Crépusculaire'}, 'booster'),
                ({'full_name': 'Portfolio Classeur 9 pochettes'}, 'other'),
            ]
            for card_in, expected_kind in cases:
                si = bridge.sealed_image(card_in)
                self.assertEqual(si['kind'], expected_kind, f"Attendu {expected_kind} pour {card_in['full_name']}, obtenu {si['kind']}")
                if card_in.get('remote_id') == '501':
                    self.assertEqual(si['url'], 'https://tcgplayer-cdn.tcgplayer.com/product/501_400w.jpg')
                else:
                    self.assertIsNone(si['url'])

    def test_j2_kid_mode_retired_migration_binders_and_batch_scan(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_path = pathlib.Path(td) / 'collection.sqlite3'

            # 1. Simuler une ancienne base SQLite contenant un profil kind='kid' -> migration douce vers 'personal'
            conn = sqlite3.connect(str(db_path))
            conn.execute('CREATE TABLE profiles(profile_id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT "🃏", kind TEXT NOT NULL DEFAULT "personal", pin_hash TEXT NOT NULL DEFAULT "", target_goal_eur REAL, created_at TEXT NOT NULL)')
            conn.execute('INSERT INTO profiles VALUES("legacy_k", "Ancien Album", "★", "kid", "", NULL, "2026-01-01T00:00:00Z")')
            conn.commit()
            conn.close()

            bridge = ApiBridge(db_path)
            try:
                # 2. Création d'un nouveau profil kind='kid' rejetée
                with self.assertRaises(ValueError):
                    bridge.create_profile('Album Enfant', '★', 'kid', '2580')

                # 3. Migration douce vérifiée : le profil legacy_k est passé en 'personal' et kid_mode reste False
                profs = bridge._store.list_profiles()
                leg = next((p for p in profs if p['profile_id'] == 'legacy_k'), None)
                self.assertIsNotNone(leg)
                self.assertEqual(leg['kind'], 'personal')
                self.assertFalse(bridge._store.is_kid_mode())

                # 4. Dossiers personnalisés (binder_tag) et ajout en lot (batch_add_cards)
                snap_lot = bridge.batch_add_cards([
                    {'tcg': 'Pokemon', 'full_name': 'Pikachu', 'set_name': '151', 'card_num': '025/165', 'price': 5.5},
                    {'tcg': 'One Piece', 'full_name': 'Luffy', 'set_name': 'OP05', 'card_num': 'OP05-119', 'price': 28.0},
                ], binder_tag='À échanger')
                self.assertEqual(snap_lot['batch_added'], 2)
                self.assertIn('À échanger', snap_lot['binders'])
                self.assertTrue(all(c['binder_tag'] == 'À échanger' for c in snap_lot['items']))

                # 5. auto_identify_card : retourne scan_details complet et JAMAIS une carte aléatoire de la collection quand introuvable
                with mock.patch.object(bridge, 'fast_card_lookup', return_value=[]):
                    res_id = bridge.auto_identify_card('', '', None)
                self.assertIsNone(res_id['best'])
                self.assertEqual(res_id['candidates'], [])
                self.assertIsInstance(res_id.get('scan_details'), dict)
                self.assertIn('identification_mode', res_id['scan_details'])
            finally:
                bridge.close()

    def test_j3_sold_cards_realized_pnl_duplicates_and_multicurrency(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_path = pathlib.Path(td) / 'collection.sqlite3'
            bridge = ApiBridge(db_path)

            # Ajout de 2 cartes : une avec quantité 3 (doublon) et une avec quantité 1
            bridge.save_collection_card({
                'full_name': 'Dracaufeu ex',
                'set_name': '151',
                'card_num': '199/165',
                'quantity': 3,
                'price': 120.0,
                'unit_cost': 80.0,
            })
            bridge.save_collection_card({
                'full_name': 'Noctali VMAX',
                'set_name': 'Évolution Céleste',
                'card_num': '215/203',
                'quantity': 1,
                'price': 600.0,
                'unit_cost': 400.0,
            })
            snap0 = bridge.get_collection()
            self.assertEqual(snap0['quantity'], 4)
            self.assertEqual(snap0['total'], 960.0)
            self.assertEqual(snap0['duplicates_count'], 1)
            dups = bridge.list_duplicates()
            self.assertEqual(len(dups), 1)
            self.assertEqual(dups[0]['full_name'], 'Dracaufeu ex')
            self.assertEqual(dups[0]['surplus_quantity'], 2)
            self.assertEqual(dups[0]['surplus_value'], 240.0)

            # Marquer Noctali VMAX comme vendu à 750 € (coût 400 € -> plus-value réalisée +350 €)
            noctali_id = next(c['entry_id'] for c in snap0['items'] if 'Noctali' in c['full_name'])
            snap1 = bridge.mark_sold(noctali_id, 750.0, sold_at='2026-11-10')
            self.assertEqual(snap1['quantity'], 3)
            self.assertEqual(snap1['total'], 360.0)
            self.assertEqual(snap1['sold_count'], 1)
            self.assertEqual(snap1['realized_total'], 350.0)
            sold_item = next(c for c in snap1['items'] if c['entry_id'] == noctali_id)
            self.assertEqual(sold_item['status'], 'sold')
            self.assertEqual(sold_item['record_kind'], 'sold')
            self.assertEqual(sold_item['sold_price'], 750.0)
            self.assertEqual(sold_item['sold_at'], '2026-11-10')
            self.assertEqual(sold_item['realized_pnl'], 350.0)

            # Réintégrer la carte vendue avec unmark_sold
            snap2 = bridge.unmark_sold(noctali_id)
            self.assertEqual(snap2['quantity'], 4)
            self.assertEqual(snap2['total'], 960.0)
            self.assertEqual(snap2['sold_count'], 0)
            self.assertEqual(snap2['realized_total'], 0.0)

            # Multi-devises (EUR, USD, GBP, CHF)
            self.assertEqual(bridge.display_currency(), 'EUR')
            self.assertEqual(bridge.display_currency('USD'), 'USD')
            self.assertEqual(bridge.get_collection()['display_currency'], 'USD')
            self.assertEqual(bridge._store.get_setting('display_currency'), 'USD')
            with self.assertRaises(ValueError):
                bridge.display_currency('JPY')

            with mock.patch.object(bridge._directory, 'get', side_effect=OSError('offline')):
                fx_info = bridge.get_fx()
            self.assertEqual(fx_info['base'], 'EUR')
            self.assertTrue(fx_info['is_fallback'])
            for cur_k in ('EUR', 'USD', 'GBP', 'CHF'):
                self.assertIn(cur_k, fx_info['rates'])
                self.assertGreater(fx_info['rates'][cur_k], 0)

    def test_j4_explain_potential_sum_and_forecast_journal_reliability(self):
        self.assertEqual(Q.VERSION, 'quant-v114-stat')
        today = date.today()
        today_ord = today.toordinal()

        # 1. Décomposition du potentiel : somme des points == potential (à 0.1 pt près) sur 6m, 1y, 2y
        pts = [(today_ord - 400 + i * 5, 25.0 * math.exp(0.0011 * i * 5 + 0.02 * math.sin(i))) for i in range(81)]
        hist = Q.analyze(pts)
        blended = Q.blend_multi_source(
            hist['current'],
            'EUR',
            today.isoformat(),
            hist_result=hist,
            cm_data={'trend': hist['current'], 'avg7': hist['current'] * 0.98, 'avg30': hist['current'] * 0.94},
            card={'tcg': 'Pokemon', 'full_name': 'Coffret ETB 151', 'product_kind': 'sealed', 'published_on': '2023-09-22'}
        )
        for hz in ('6m', '1y', '2y'):
            exp = Q.explain_potential(blended, horizon=hz)
            self.assertEqual(exp['horizon'], hz)
            self.assertIsNotNone(exp['potential'])
            self.assertEqual(exp['net_potential'], Q.net_after_fees(exp['potential']))
            self.assertIn(exp['confidence'], ('solide', 'correct', 'fragile'))
            self.assertEqual(len(exp['factors']), 4)
            keys = [f['key'] for f in exp['factors']]
            self.assertEqual(
                keys,
                ['tendance_historique', 'equilibre_rappel', 'regime_volatilite_amortissement', 'accord_sources_ou_scelle']
            )
            pts_sum = sum(f['points'] for f in exp['factors'])
            self.assertAlmostEqual(pts_sum, exp['potential'], delta=0.1)

        # 2. Journal immuable forecast_journal & get_reliability()
        with tempfile.TemporaryDirectory() as td:
            db_path = pathlib.Path(td) / 'collection.sqlite3'
            bridge = ApiBridge(db_path)

            # À vide : 0 échéance évaluée, pas de taux de réussite inventé
            rel0 = bridge.get_reliability()
            self.assertEqual(rel0['total_evaluated'], 0)
            self.assertFalse(rel0['enough'])
            self.assertIsNone(rel0['hit_rate'])
            self.assertEqual(rel0['message'], 'Pas assez de recul (moins de 30 échéances vérifiées)')

            # Enregistrement automatique sans doublon le même jour pour la même (identity, horizon)
            sample_row = Q.scale_to_horizon(
                dict(
                    blended,
                    card={'tcg': 'Pokemon', 'full_name': 'Dracaufeu', 'remote_id': 'sv3.5-199', 'provider': 'tcgdex'},
                    current_eur=hist['current'],
                    identity='["tcgdex", "sv3.5-199", "fr", "holo", "card"]'
                ),
                '1y'
            )
            self.assertTrue(bridge._store.record_forecast(sample_row))
            self.assertFalse(bridge._store.record_forecast(sample_row))  # doublon même jour ignoré

            exp_bridge = bridge.get_potential_explain(sample_row, horizon='1y')
            self.assertAlmostEqual(
                sum(f['points'] for f in exp_bridge['factors']),
                exp_bridge['potential'],
                delta=0.1
            )

            # Insertion de 35 prévisions arrivées à échéance (> 365j) et de leurs prix réalisés dans analysis_cache
            old_issue = (today - timedelta(days=380)).isoformat()
            with bridge._store.db() as conn:
                for idx in range(35):
                    ident = f'card_test_{idx}'
                    conn.execute(
                        'INSERT INTO forecast_journal(identity, tcg, issued_at, horizon, tier, base_price, target_price, potential, model) '
                        'VALUES(?,?,?,?,?,?,?,?,?)',
                        (ident, 'Pokemon', old_issue, '1y', 'Moyen', 20.0, 25.0, 25.0, Q.VERSION)
                    )
                    realized_px = 24.0 if idx < 28 else 18.0
                    conn.execute(
                        'INSERT OR REPLACE INTO analysis_cache(identity, data, updated_at) VALUES(?,?,?)',
                        (ident, json.dumps({'current_eur': realized_px, 'as_of': today.isoformat(), 'model': Q.VERSION}), today.isoformat())
                    )

            rel35 = bridge.get_reliability()
            self.assertEqual(rel35['total_evaluated'], 35)
            self.assertTrue(rel35['enough'])
            self.assertAlmostEqual(rel35['hit_rate'], 28 / 35, places=4)
            self.assertIsNotNone(rel35['median_error'])
            self.assertEqual(rel35['by_tier']['Moyen']['n'], 35)
            self.assertTrue(rel35['by_tier']['Moyen']['enough'])

    def test_j5_legacy_v11_forecast_journal_migration(self):
        """Vérifie la migration non destructive d'une ancienne base contenant l'ancien schéma forecast_journal."""
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_path = pathlib.Path(td) / 'collection.sqlite3'
            conn = sqlite3.connect(db_path)
            try:
                conn.execute('CREATE TABLE collection(id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
                conn.execute('CREATE TABLE price_history(id INTEGER PRIMARY KEY, entry_id INTEGER, at TEXT, price REAL, source TEXT)')
                conn.execute(
                    'CREATE TABLE forecast_journal('
                    'identity TEXT, model TEXT, as_of TEXT, horizon TEXT, created_at TEXT, data TEXT, '
                    'PRIMARY KEY(identity, model, as_of, horizon))'
                )
                conn.execute('INSERT INTO collection(id, data) VALUES(1, ?)', (json.dumps({'full_name': 'Pikachu', 'tcg': 'Pokemon'}),))
                conn.execute(
                    'INSERT INTO forecast_journal VALUES(?,?,?,?,?,?)',
                    ('["tcgdex","base1-58","fr"]', 'ensemble-v80', '2026-10-24', '1y', '2026-10-24T20:00:00+00:00', '{"potential":3.1}')
                )
                conn.commit()
            finally:
                conn.close()

            bridge = ApiBridge(db_path)
            snap = bridge.get_collection()
            self.assertEqual(len(snap['items']), 1)
            self.assertEqual(snap['items'][0]['full_name'], 'Pikachu')
            rel = bridge.get_reliability()
            self.assertEqual(rel['n'], 0)
            with bridge._store.db() as db2:
                leg_cnt = db2.execute('SELECT count(*) FROM forecast_journal_legacy').fetchone()[0]
                self.assertEqual(leg_cnt, 1)

    def test_j6_partial_duplicate_sale_splits_row(self):
        """Vérifie la vente partielle d'1 exemplaire sur un doublon (qty=3 -> 2 actifs + 1 vendu)."""
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            bridge = ApiBridge(pathlib.Path(td) / 'collection.sqlite3')
            bridge.save_collection_card({
                'tcg': 'Pokemon',
                'full_name': 'Dracaufeu ex',
                'set_name': '151',
                'card_num': '199/165',
                'language': 'fr',
                'quantity': 3,
                'unit_cost': 90.0,
                'price': 140.0,
                'manual_price': 140.0,
                'provider': 'manual'
            })
            snap0 = bridge.get_collection()
            eid = snap0['items'][0]['entry_id']
            snap1 = bridge.mark_sold(eid, 150.0, '2026-11-12', 1)
            active = [c for c in snap1['items'] if c.get('status') != 'sold']
            sold = [c for c in snap1['items'] if c.get('status') == 'sold']
            self.assertEqual(len(active), 1)
            self.assertEqual(active[0]['quantity'], 2)
            self.assertEqual(len(sold), 1)
            self.assertEqual(sold[0]['quantity'], 1)
            self.assertEqual(sold[0]['realized_pnl'], 60.0)
            self.assertEqual(snap1['realized_total'], 60.0)
            self.assertEqual(snap1['duplicates_count'], 1)

    def test_j7_webview_grade_1_to_10_visual_pdf_and_trade_analyzer(self):
        """Recette E2E réelle dans WebView2 : notation 1-10, curseurs, PDF visuel 2p sans marques tierces, Trade Analyzer & Mode Enfant."""
        root_dir = pathlib.Path(__file__).resolve().parent
        worker_script = r'''
import json, pathlib, sys, time, webview
sys.path.insert(0, sys.argv[2])
from tcg_bridge import ApiBridge
from tcg_server import build_html_ui

td = pathlib.Path(sys.argv[1])
bridge = ApiBridge(td / 'e2e.sqlite3')
bridge.save_collection_card({
    'tcg': 'Pokemon', 'full_name': 'Dracaufeu ex', 'set_name': '151', 'card_num': '199/165',
    'language': 'fr', 'finish': 'holo', 'quantity': 1, 'unit_cost': 60.0, 'price': 140.0,
    'manual_price': 140.0, 'provider': 'manual'
})
bridge.save_collection_card({
    'tcg': 'Pokemon', 'full_name': 'Noctali VMAX', 'set_name': 'Évolution Céleste', 'card_num': '215/203',
    'language': 'fr', 'finish': 'holo', 'quantity': 1, 'unit_cost': 220.0, 'price': 480.0,
    'manual_price': 480.0, 'grade_score': 9.5, 'provider': 'manual'
})
bridge.save_collection_card({
    'tcg': 'Pokemon', 'full_name': 'Coffret Dresseur 151', 'set_name': '151', 'card_num': 'ETB-151',
    'language': 'fr', 'product_kind': 'sealed', 'condition': 'Scellé', 'binder_tag': 'Coffre Scellé',
    'quantity': 1, 'unit_cost': 55.0, 'price': 115.0, 'manual_price': 115.0, 'provider': 'manual'
})

out = {'ok': False, 'errors': []}
win = webview.create_window(
    'E2E V12.2',
    html=build_html_ui(session_token='', force_http_bridge=False),
    js_api=bridge,
    width=1280,
    height=900,
    hidden=True
)

def worker(w):
    try:
        ready = False
        for _ in range(40):
            ready = w.evaluate_js("Boolean(window.data && Array.isArray(window.data.items) && window.data.items.length >= 3 && window.TCGGrading && window.TCGPdf && window.TCGScan)")
            if ready:
                break
            time.sleep(0.25)
        if not ready:
            out['errors'].append('App init timeout')
            return
        w.evaluate_js("""
        window.__e2eRes = null;
        window.__e2eErrs = [];
        window.addEventListener('error', e => window.__e2eErrs.push(String(e.message || e)));
        (async () => {
          try {
            const allocText = document.getElementById('archiveAllocationBar')?.textContent || '';
            const fGradeCount = document.querySelectorAll('#fGrade option').length;

            // 1. Trade Analyzer
            document.getElementById('toggleTradeBtn').click();
            const tradeVisible = !document.getElementById('tradeAnalyzerPanel').hidden;
            document.getElementById('tradeModeSelect').value = '85';
            document.getElementById('tradeModeSelect').dispatchEvent(new Event('change'));
            const tradeVerdict = document.getElementById('tradeVerdictBox')?.textContent || '';

            // 2. Open Grading 1-10 without photo + explicit launch button + scan details + PDF 2 pages
            const hasLaunchBtn = Boolean(document.getElementById('gradingLaunchScanBtn'));
            const launchDisabledBefore = Boolean(document.getElementById('gradingLaunchScanBtn')?.disabled);
            await window.TCGScan.open();
            const scanStateOpen = window.TCGScan.getState();
            const scanBtnText = (document.getElementById('tcgScanShutterBtn')?.textContent || '').trim();
            const hasBatchToggle = Boolean(document.getElementById('tcgScanBatchToggleBtn'));
            window.TCGScan.close();

            const target = window.data.items.find(c => !c.grade_score && c.product_kind !== 'sealed');
            await window.TCGGrading.openForCard(target, {scanMeta: {method: 'OCR optique + Catalogue', ocr_avg_confidence: 92, ocr_lines: ['Dracaufeu ex', '199/165'], detected_numbers: ['199']}});
            const hasScale = Boolean(document.getElementById('gradingScale1To10'));
            const hasScanDetailsCard = Boolean(document.getElementById('gradingScanDetailsCard'));
            const svgCount = document.querySelectorAll('#gradingVisualDiagrams svg').length;
            const sliderCount = document.querySelectorAll('#gradingManualSliders input[type="range"]').length;
            const noWorthyClutter = !document.getElementById('gradingWorthyRadar');
            const noDuplicatePokedexBtn = !document.getElementById('openPokedexScanBtn');
            const noKidNodes = !document.getElementById('kidApp') && !document.getElementById('newKidProfileBtn');
            const hasBinderFilter = Boolean(document.getElementById('ownedBinder')) && Boolean(document.getElementById('exportTradeTextBtn'));

            // Sliders interaction -> set centering=10, corners=9.5
            const sCent = document.getElementById('slider_centering');
            sCent.value = '10';
            sCent.dispatchEvent(new Event('input'));
            const sCorn = document.getElementById('slider_corners');
            sCorn.value = '9.5';
            sCorn.dispatchEvent(new Event('input'));
            const rep = window.TCGGrading.getCurrentReport();

            // Cert preview modal
            document.getElementById('gradingPreviewCertBtn').click();
            const modalOpen = Boolean(document.getElementById('tcgCertPreviewModal'));
            document.getElementById('certModalCloseBtn')?.click();

            // Generate 2-page PDF bytes synchronously
            const bytes = window.TCGPdf.buildAnalysisPdfBytes(rep);
            let pdfStr = '';
            for (let i = 0; i < bytes.length; i++) pdfStr += String.fromCharCode(bytes[i]);
            const hasPdfHdr = pdfStr.startsWith('%PDF-1.4') && pdfStr.includes('%%EOF');
            const hasTwoPages = pdfStr.includes('/Count 2');
            const hasVisualMarkers = pdfStr.includes('PROFIL 4 PILIERS') && pdfStr.includes('ANATOMIE DES 8 ZONES') && pdfStr.includes('PROJECTION DE VALEUR');
            const hasScanEnrichment = pdfStr.includes('LORS DU SCAN') && pdfStr.includes('MESUR');
            const hasMandatory = pdfStr.includes('Note th') && pdfStr.includes('non certifiante');
            const forbiddenBrands = /\b(PSA|BGS|CGC|PCA)\b/i.test(pdfStr);

            // 2b. Settings: Profile Management Center & Feedback Mailto in WebView2
            window.navigate('settings');
            const settingsProfCount = document.querySelectorAll('#settingsProfilesGrid .profile-card').length;
            const feedbackEmailVal = document.getElementById('feedbackRecipientInput')?.value || '';
            const feedbackBtnRect = document.getElementById('sendFeedbackMailBtn')?.getBoundingClientRect();
            const feedbackInputStyle = getComputedStyle(document.getElementById('feedbackSubjectInput'));
            document.getElementById('feedbackSubjectInput').value = 'Test Suggestion Stores';
            document.getElementById('feedbackMessageInput').value = 'Super app, ajouter export Apple Wallet.';
            document.getElementById('copyFeedbackBtn').click();
            await new Promise(r => setTimeout(r, 120));
            const feedbackStatusVisible = !document.getElementById('feedbackStatusBox').hidden;
            const feedbackMailtoHref = document.getElementById('feedbackDirectMailtoLink')?.getAttribute('href') || '';

            // 2c. Settings: Connexion Google RGPD (pseudonymisation + purge DOM) dans WebView2
            document.getElementById('settingsGoogleConnectBtn').click();
            document.getElementById('authIdentifierInput').value = 'elena.store@gmail.com';
            document.getElementById('authDisplayNameInput').value = 'Elena Store';
            document.getElementById('authRgpdConsentCheck').checked = true;
            document.getElementById('authSubmitBtn').click();
            await new Promise(r => setTimeout(r, 250));
            const authInputAfter = document.getElementById('authIdentifierInput')?.value || '';
            const profGridText = document.getElementById('settingsProfilesGrid')?.textContent || '';
            const hasGoogleBadge = profGridText.includes('Google');
            const hasMaskedHint = profGridText.includes('e***e@gmail.com');
            const hasCleartextEmailInDom = profGridText.includes('elena.store@gmail.com');

            // 2d. Mentions légales, notice théorique non garantissante & langues TCG
            const topLegalOk = Boolean(document.getElementById('topLegalColophon')?.textContent?.includes('théorique'));
            const settingsLegalOk = Boolean(document.getElementById('settingsLegalPanel')?.textContent?.includes('Règle empirique multi-années'));
            const appFooterOk = Boolean(document.getElementById('appColophonFooter')?.textContent?.includes('V12.5'));
            const fLanguageCount = document.querySelectorAll('#fLanguage option').length;
            const fLangHasJp = Array.from(document.querySelectorAll('#fLanguage option')).some(o => o.value === 'jp');
            document.getElementById('openLegalModalSettingsBtn')?.click();
            const legalModalOpened = Boolean(document.getElementById('tcgLegalModal') && !document.getElementById('tcgLegalModal').hidden);
            document.getElementById('tcgLegalAckBtn')?.click();
            const legalModalClosed = Boolean(document.getElementById('tcgLegalModal')?.hidden);

            window.__e2eRes = {
              allocText, fGradeCount, tradeVisible, tradeVerdict,
              hasLaunchBtn, launchDisabledBefore,
              scanAutoCapture: scanStateOpen?.autoCapture, scanBtnText, hasBatchToggle,
              hasScale, hasScanDetailsCard, svgCount, sliderCount,
              noWorthyClutter, noDuplicatePokedexBtn, noKidNodes, hasBinderFilter,
              central: rep?.grade?.central, manual: rep?.grade?.manual, modalOpen,
              pdfLen: bytes.length, hasPdfHdr, hasTwoPages, hasVisualMarkers, hasScanEnrichment, hasMandatory, forbiddenBrands,
              settingsProfCount, feedbackEmailVal,
              feedbackBtnH: feedbackBtnRect ? feedbackBtnRect.height : 0,
              feedbackInputFontPx: parseFloat(feedbackInputStyle?.fontSize || '0'),
              feedbackStatusVisible, feedbackMailtoHref,
              authInputAfter, hasGoogleBadge, hasMaskedHint, hasCleartextEmailInDom,
              topLegalOk, settingsLegalOk, appFooterOk, fLanguageCount, fLangHasJp, legalModalOpened, legalModalClosed,
              jsErrors: window.__e2eErrs
            };
          } catch (err) {
            window.__e2eRes = { error: String(err && err.stack ? err.stack : err), jsErrors: window.__e2eErrs };
          }
        })();
        """)
        for _ in range(40):
            res = w.evaluate_js('window.__e2eRes')
            if res:
                out.update(res)
                out['ok'] = 'error' not in res
                break
            time.sleep(0.25)
    except Exception as exc:
        out['errors'].append(repr(exc))
    finally:
        w.destroy()

webview.start(worker, win)
print(json.dumps(out, ensure_ascii=False))
'''
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            worker_path = pathlib.Path(td) / 'e2e_worker.py'
            worker_path.write_text(worker_script, encoding='utf-8')
            proc = subprocess.run(
                [sys.executable, '-B', str(worker_path), td, str(root_dir)],
                cwd=str(root_dir),
                timeout=45,
                capture_output=True,
                text=True,
                encoding='utf-8'
            )
            self.assertEqual(proc.returncode, 0, f'Subprocess failed: stderr={proc.stderr}\nstdout={proc.stdout}')
            lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip().startswith('{')]
            self.assertTrue(lines, f'JSON manquant dans stdout={proc.stdout}\nstderr={proc.stderr}')
            res = json.loads(lines[-1])
            if not res.get('ok') and any('WebViewException' in str(e) or 'Main window failed to start' in str(e) for e in res.get('errors', [])):
                self.skipTest('WebView2 evaluate_js indisponible sur ce poste : ' + str(res.get('errors'))[:160])
            self.assertTrue(res.get('ok'), f'Erreur E2E: {res}')
            self.assertEqual(res.get('jsErrors'), [])
            self.assertIn('Cartes', res.get('allocText', ''))
            self.assertIn('Scellés', res.get('allocText', ''))
            self.assertGreaterEqual(res.get('fGradeCount', 0), 15)
            self.assertTrue(res.get('tradeVisible'))
            self.assertTrue(res.get('tradeVerdict'))
            self.assertTrue(res.get('hasLaunchBtn'))
            self.assertTrue(res.get('launchDisabledBefore'))
            self.assertIs(res.get('scanAutoCapture'), False)
            self.assertIn('Lancer le scan', res.get('scanBtnText', ''))
            self.assertTrue(res.get('hasBatchToggle'))
            self.assertTrue(res.get('hasScale'))
            self.assertTrue(res.get('hasScanDetailsCard'))
            self.assertEqual(res.get('svgCount'), 2)
            self.assertEqual(res.get('sliderCount'), 4)
            self.assertTrue(res.get('noWorthyClutter'))
            self.assertTrue(res.get('noDuplicatePokedexBtn'))
            self.assertTrue(res.get('noKidNodes'))
            self.assertTrue(res.get('hasBinderFilter'))
            self.assertTrue(res.get('manual'))
            self.assertGreaterEqual(res.get('central', 0), 8.0)
            self.assertTrue(res.get('modalOpen'))
            self.assertTrue(res.get('hasPdfHdr'))
            self.assertTrue(res.get('hasTwoPages'))
            self.assertTrue(res.get('hasVisualMarkers'))
            self.assertTrue(res.get('hasScanEnrichment'))
            self.assertTrue(res.get('hasMandatory'))
            self.assertFalse(res.get('forbiddenBrands'))
            self.assertGreater(res.get('pdfLen', 0), 5000)
            self.assertGreaterEqual(res.get('settingsProfCount', 0), 1)
            self.assertEqual(res.get('feedbackEmailVal'), 'contact@tcg-quant.app')
            self.assertGreaterEqual(res.get('feedbackBtnH', 0), 44)
            self.assertGreaterEqual(res.get('feedbackInputFontPx', 0), 16)
            self.assertTrue(res.get('feedbackStatusVisible'))
            self.assertTrue(res.get('feedbackMailtoHref', '').startswith('mailto:contact@tcg-quant.app?'))
            self.assertEqual(res.get('authInputAfter'), '')
            self.assertTrue(res.get('hasGoogleBadge'))
            self.assertTrue(res.get('hasMaskedHint'))
            self.assertFalse(res.get('hasCleartextEmailInDom'))
            self.assertTrue(res.get('topLegalOk'))
            self.assertTrue(res.get('settingsLegalOk'))
            self.assertTrue(res.get('appFooterOk'))
            self.assertGreaterEqual(res.get('fLanguageCount', 0), 8)
            self.assertTrue(res.get('fLangHasJp'))
            self.assertTrue(res.get('legalModalOpened'))
            self.assertTrue(res.get('legalModalClosed'))

    def test_j8_profiles_center_and_feedback_mailto(self):
        """Vérifie get_feedback_config et open_feedback_mailto (mailto générique + assainissement)."""
        from tcg_bridge import ApiBridge
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_path = pathlib.Path(td) / 'v12_feedback_test.db'
            bridge = ApiBridge(db_path)

            cfg = bridge.get_feedback_config()
            self.assertEqual(cfg.get('recipient'), 'contact@tcg-quant.app')

            res = bridge.open_feedback_mailto(
                category="Signalement de bug",
                subject="Scan recto hors cadre\r\nBcc:evil@example.com",
                message="Bonjour,\nVoici mon retour sur le PDF.",
                recipient="",
                include_diag=True,
                open_client=False,
            )
            self.assertTrue(res.get('ok'))
            self.assertEqual(res.get('recipient'), 'contact@tcg-quant.app')
            self.assertNotIn('\r', res.get('subject', ''))
            self.assertNotIn('\n', res.get('subject', ''))
            self.assertTrue(res.get('mailto', '').startswith('mailto:contact@tcg-quant.app?subject='))
            self.assertIn('TCG%20Quant%20V12.3', res.get('mailto', ''))
            self.assertIn('--- Contexte technique anonyme ---', res.get('body', ''))

            # Personnalisation d'une adresse e-mail générique valide + rejet d'une adresse malformée
            res2 = bridge.open_feedback_mailto(
                category="Suggestion",
                subject="Idée",
                message="Ajouter filtre holo.",
                recipient="support@mon-app-tcg.fr",
                include_diag=False,
                open_client=False,
            )
            self.assertEqual(res2.get('recipient'), 'support@mon-app-tcg.fr')
            self.assertEqual(bridge.get_feedback_config().get('recipient'), 'support@mon-app-tcg.fr')

            res_bad = bridge.open_feedback_mailto(
                category="Suggestion",
                subject="Injection",
                message="Test",
                recipient="bad?bcc=x@y.fr\n",
                include_diag=False,
                open_client=False,
            )
            self.assertEqual(res_bad.get('recipient'), 'support@mon-app-tcg.fr')

    def test_j9_rgpd_google_and_direct_auth_and_store_kit(self):
        """Vérifie OAuth PKCE Google, Direct scrypt, minimisation RGPD SQLite, Mode Enfant et kit Store-safe Capacitor."""
        import base64

        root_dir = pathlib.Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_path = pathlib.Path(td) / 'v12_rgpd_test.db'
            bridge = ApiBridge(db_path)

            # 1. Préparation PKCE Google (consentement obligatoire)
            with self.assertRaises(ValueError):
                bridge.start_google_oauth_pkce(rgpd_consent=False)

            pkce_local = bridge.start_google_oauth_pkce(rgpd_consent=True)
            self.assertEqual(pkce_local.get('mode'), 'direct_modal')
            self.assertEqual(pkce_local.get('scope'), 'openid email')
            self.assertGreaterEqual(len(pkce_local.get('code_challenge', '')), 40)

            pkce_web = bridge.start_google_oauth_pkce(
                client_id='12345-test.apps.googleusercontent.com',
                rgpd_consent=True,
            )
            self.assertEqual(pkce_web.get('mode'), 'oauth_pkce')
            self.assertIn('code_challenge_method=S256', pkce_web.get('auth_url', ''))
            self.assertIn('scope=openid+email', pkce_web.get('auth_url', ''))

            # 2. Connexion Google via e-mail puis via JWT OIDC minimal
            snap_g = bridge.connect_profile_google(
                'alice.collection@gmail.com',
                display_name='Alice',
                rgpd_consent=True,
            )
            self.assertEqual(snap_g['active_profile']['auth_provider'], 'google')
            self.assertEqual(snap_g['active_profile']['auth_hint'], 'a***n@gmail.com')

            def _b64u(obj):
                return base64.urlsafe_b64encode(json.dumps(obj).encode('utf-8')).rstrip(b'=').decode('ascii')

            jwt_tok = (
                f"{_b64u({'alg': 'none', 'typ': 'JWT'})}."
                f"{_b64u({'iss': 'https://accounts.google.com', 'email': 'bob.oidc@gmail.com', 'given_name': 'Bob', 'exp': time.time() + 3600})}."
                "sig"
            )
            snap_jwt = bridge.connect_profile_google(jwt_tok, rgpd_consent=True)
            self.assertEqual(snap_jwt['active_profile']['name'], 'Bob')
            self.assertEqual(snap_jwt['active_profile']['auth_provider'], 'google')
            self.assertEqual(snap_jwt['active_profile']['auth_hint'], 'b***c@gmail.com')

            # 3. Audit SQLite direct : zéro e-mail en clair et empreinte HMAC-SHA256 sur 64 hex
            with sqlite3.connect(str(db_path)) as conn:
                cols = [r[1] for r in conn.execute("PRAGMA table_info(profiles)").fetchall()]
                rows = conn.execute("SELECT * FROM profiles").fetchall()
            raw_dump = json.dumps(rows, ensure_ascii=False).lower()
            self.assertNotIn('alice.collection@gmail.com', raw_dump)
            self.assertNotIn('bob.oidc@gmail.com', raw_dump)
            hash_idx = cols.index('auth_subject_hash')
            hashes = [r[hash_idx] for r in rows if r[hash_idx]]
            self.assertGreaterEqual(len(hashes), 2)
            for h in hashes:
                self.assertRegex(h, r'^[0-9a-f]{64}$')

            # 4. Connexion Directe (scrypt), reconnexion, mauvais secret et refus sans consentement
            snap_d = bridge.connect_profile_direct(
                'marc.direct@example.org',
                'Secret#2026',
                display_name='Marc Direct',
                rgpd_consent=True,
            )
            self.assertEqual(snap_d['active_profile']['auth_provider'], 'direct')
            self.assertEqual(snap_d['active_profile']['auth_hint'], 'm***t@example.org')

            snap_d2 = bridge.connect_profile_direct(
                'marc.direct@example.org',
                'Secret#2026',
                rgpd_consent=True,
            )
            self.assertEqual(snap_d2['active_profile']['profile_id'], snap_d['active_profile']['profile_id'])

            with self.assertRaises(ValueError):
                bridge.connect_profile_direct('marc.direct@example.org', 'Wrong#9999', rgpd_consent=True)
            with self.assertRaises(ValueError):
                bridge.connect_profile_direct('no.consent@example.org', 'Secret#2026', rgpd_consent=False)

            # 5. Export de portabilité RGPD (Art. 20) & dissociation (Art. 7)
            rgpd_raw = bridge.export_rgpd_data()
            rgpd_doc = json.loads(rgpd_raw)
            self.assertIn('aucun e-mail en clair', rgpd_doc.get('rgpd_notice', ''))
            self.assertEqual(rgpd_doc.get('profile', {}).get('auth_provider'), 'direct')
            self.assertEqual(rgpd_doc.get('profile', {}).get('auth_hint'), 'm***t@example.org')
            self.assertTrue(rgpd_doc.get('profile', {}).get('rgpd_consent_at'))
            self.assertNotIn('auth_subject_hash', rgpd_raw)
            self.assertNotIn('alice.collection@gmail.com', rgpd_raw.lower())
            self.assertNotIn('bob.oidc@gmail.com', rgpd_raw.lower())
            self.assertNotIn('marc.direct@example.org', rgpd_raw.lower())

            snap_unlinked = bridge.unlink_profile_account()
            self.assertEqual(snap_unlinked['active_profile']['auth_provider'], 'local')
            self.assertEqual(snap_unlinked['active_profile']['auth_hint'], '')

            # 6. Réinitialisation totale locale (Art. 17 / Apple 5.1.1(v))
            with self.assertRaises(ValueError):
                bridge.reset_all_local_data('MAUVAIS')

            snap_reset = bridge.reset_all_local_data('EFFACER')
            self.assertEqual(len(snap_reset.get('profiles', [])), 1)
            self.assertEqual(snap_reset['active_profile']['auth_provider'], 'local')
            self.assertEqual(len(snap_reset.get('items', [])), 0)

        # 7. Mode catalogue Store-safe et présence/validité du kit mobile_store Capacitor 6
        store_dir = root_dir / 'mobile_store'
        www_dir = store_dir / 'www'
        d_store = Directory(www_dir, store_safe_mode=True)
        rows, _has_more = d_store.search_source('pokemon', 'Dracaufeu')
        self.assertGreaterEqual(len(rows), 1)

        cap_cfg = json.loads((store_dir / 'capacitor.config.json').read_text(encoding='utf-8'))
        self.assertEqual(cap_cfg.get('appId'), 'app.tcgquant.classeur')
        pkg_cfg = json.loads((store_dir / 'package.json').read_text(encoding='utf-8'))
        self.assertIn('@capacitor/core', pkg_cfg.get('dependencies', {}))

        priv_xml = (store_dir / 'ios' / 'App' / 'PrivacyInfo.xcprivacy').read_text(encoding='utf-8')
        self.assertIn('<key>NSPrivacyTracking</key>', priv_xml)
        self.assertIn('<false/>', priv_xml)

        plist_xml = (store_dir / 'ios' / 'App' / 'Info.plist.additions.xml').read_text(encoding='utf-8')
        self.assertIn('NSCameraUsageDescription', plist_xml)

        manifest_xml = (store_dir / 'android' / 'AndroidManifest.additions.xml').read_text(encoding='utf-8')
        self.assertIn('com.google.android.gms.permission.AD_ID', manifest_xml)
        self.assertIn('tools:node="remove"', manifest_xml)

        policy_html = (store_dir / 'PRIVACY_POLICY_RGPD.html').read_text(encoding='utf-8')
        self.assertIn('HMAC-SHA256', policy_html)
        self.assertIn('Fan Content', policy_html)
        self.assertIn('MIT', policy_html)

        self.assertTrue((www_dir / 'index.html').is_file())
        snap_raw = (www_dir / 'catalog_snapshot_store.json').read_text(encoding='utf-8')
        snap_json = json.loads(snap_raw)
        self.assertGreaterEqual(len(snap_json.get('cards', [])), 10)
        self.assertEqual(snap_json.get('mode'), 'store_zero_hotlink_safe')
        for blocked_cdn in ('images.ygoprodeck.com', 'images.pokemontcg.io', 'tcgplayer-cdn.tcgplayer.com'):
            self.assertNotIn(blocked_cdn, snap_raw)

    def test_j10_multi_year_empirical_rule_theoretical_disclaimers_and_mobile_parity(self):
        """Vérifie la règle empirique pluriannuelle sans constante en dur, les avertissements théoriques, les 8 langues et la parité mobile."""
        import math
        from datetime import datetime, timedelta, timezone
        from tcg_quant import ForecastEngine
        from tcg_bridge import ApiBridge

        today = datetime.now(timezone.utc).date()
        # Série multi-années (~720 jours, ~75 points) à croissance régulière ~14%/an
        pts = []
        for day in range(0, 720, 10):
            d = (today - timedelta(days=719 - day)).isoformat()
            price = round(25.0 * math.exp(0.14 * (day / 365.0)), 4)
            pts.append({'at': d, 'price': price})

        series = ForecastEngine.series(pts)
        rule = ForecastEngine.derive_multi_year_rule(series)
        self.assertTrue(rule.get('is_theoretical'))
        self.assertFalse(rule.get('guaranteed'))
        self.assertGreaterEqual(rule.get('windows_count', 0), 2)
        self.assertGreaterEqual(rule.get('years_observed', 0.0), 1.5)
        self.assertIn('théorique', rule.get('rule_statement', '').lower())
        self.assertIn('garanti', rule.get('rule_statement', '').lower())

        hist_res = ForecastEngine.analyze(pts)
        card = {'full_name': 'Dracaufeu EX', 'tcg': 'Pokemon', 'set_name': '151', 'card_num': '199', 'language': 'jp'}
        blended = ForecastEngine.blend_multi_source(32.0, 'EUR', today.isoformat(), hist_result=hist_res, card=card)
        self.assertTrue(blended.get('is_theoretical'))
        self.assertFalse(blended.get('guaranteed'))
        self.assertIsInstance(blended.get('multi_year_rule'), dict)
        self.assertIn('garanti', blended.get('theoretical_disclaimer', '').lower())

        # Sans historique daté : reste strictement exploratoire et ne garantit rien
        exploratory = ForecastEngine.blend_multi_source(120.0, 'EUR', today.isoformat(), card={'full_name': 'Display Test', 'tcg': 'Pokemon', 'product_kind': 'sealed'})
        self.assertTrue(exploratory.get('is_theoretical'))
        self.assertFalse(exploratory.get('guaranteed'))
        self.assertIsNone(exploratory.get('potential'))

        exp = ForecastEngine.explain_potential(blended, '1y')
        self.assertTrue(exp.get('is_theoretical'))
        self.assertFalse(exp.get('guaranteed'))
        self.assertEqual(len(exp.get('factors', [])), 4)
        self.assertIsInstance(exp.get('multi_year_rule'), dict)
        self.assertIn('indicatif', exp.get('disclaimer', '').lower())

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            bridge = ApiBridge(pathlib.Path(td) / 'v125_j10.db')
            saved = bridge.save_collection_card({
                'full_name': 'Pikachu JP',
                'tcg': 'Pokemon',
                'set_name': 'SV2a',
                'card_num': '025',
                'language': 'jp',
                'finish': 'full_art',
                'condition': 'Near Mint',
                'quantity': 1,
                'grade_score': 9.5,
                'grade_details': {
                    'front_thumb': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
                    'centering': 9.5,
                },
            })
            item = saved['items'][0]
            self.assertEqual(item['language'], 'jp')
            self.assertNotIn('front_thumb', item.get('grade_details') or {})
            bridge.close()

        # Parité du bundle mobile Capacitor
        mob_html = (pathlib.Path(__file__).resolve().parent / 'mobile_store' / 'www' / 'index.html').read_text(encoding='utf-8')
        self.assertIn('syncProfileBar', mob_html)
        self.assertIn('deriveMobileMultiYearRule', mob_html)
        self.assertIn('settingsLegalPanel', mob_html)
        self.assertIn('tcgLegalModal', mob_html)
        forbidden_re = re.compile(r'\b(' + 'P' + 'SA|B' + 'GS|C' + 'GC|P' + 'CA)\b', re.I)
        self.assertIsNone(forbidden_re.search(mob_html))

    def test_j11_watch_msrp_20pct_events_push_ssrf_and_kid_guard(self):
        """Vérifie la rubrique Surveillance : <= +20% PPC, 24 sites curatés, dates/ICS, push téléphone, SSRF, Mode Enfant et RGPD."""
        from datetime import datetime, timedelta, timezone
        from tcg_watch import (
            CURATED_MSRP_SITES, MIN_INTERVAL_SEC,
            send_push_notification, validate_public_https_url
        )

        # 1. Répertoire curaté >= 20 sites répartis dans 4 catégories dont billetteries
        self.assertGreaterEqual(len(CURATED_MSRP_SITES), 20)
        cats = {s['category'] for s in CURATED_MSRP_SITES}
        self.assertEqual(cats, {'officiel', 'retail_fr', 'specialiste_tcg', 'billetterie'})

        # 2. Protection SSRF stricte
        for bad_url in (
            'http://www.fnac.com/coffret',
            'file:///etc/passwd',
            'https://127.0.0.1/admin',
            'https://localhost/secret',
            'https://192.168.1.10/router',
        ):
            with self.assertRaises(ValueError):
                validate_public_https_url(bad_url, resolve_dns=False)

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            bridge = ApiBridge(pathlib.Path(td) / 'watch_j11.sqlite3')
            try:
                # 3. Configuration push ntfy & intervalle >= 120s forcé
                cfg = bridge.save_watch_config({
                    'push_provider': 'ntfy',
                    'ntfy_topic': 'tcgquant-test-j11',
                    'default_interval_sec': 15,  # doit être relevé à MIN_INTERVAL_SEC (120)
                    'strict_20pct_only': True,
                    'strict_curated_sites': True,
                })
                self.assertEqual(cfg['default_interval_sec'], MIN_INTERVAL_SEC)
                self.assertTrue(cfg['strict_20pct_only'])

                # Mode strict sites curatés : refuse un domaine inconnu
                with self.assertRaises(ValueError):
                    bridge.save_watch_target({
                        'name': 'Test Inconnu',
                        'url': 'https://www.random-scalper-shop.example/box',
                        'msrp_eur': 54.99,
                    })

                # Ajout sur site curaté (Fnac) + vérification plafond <= 20%
                ov = bridge.save_watch_target({
                    'name': 'Coffret Pokémon 151 — Édition « Test » €',
                    'tcg': 'Pokemon',
                    'url': 'https://www.fnac.com/etb-pokemon-151',
                    'msrp_eur': 54.99,
                    'max_price_eur': 120.0,  # doit être borné à 54.99 * 1.20 = 65.99
                    'interval_sec': 30,      # relevé à 120
                })
                self.assertEqual(len(ov['targets']), 1)
                tgt = ov['targets'][0]
                self.assertEqual(tgt['max_price_eur'], 65.99)
                self.assertEqual(tgt['interval_sec'], MIN_INTERVAL_SEC)

                # 4a. Stock à 59.99 EUR (+9.1 % <= +20%) -> alerte + push ntfy avec header Click sûr
                sent_requests = []

                class _DummyResp:
                    status = 200
                    def __enter__(self): return self
                    def __exit__(self, *a): pass

                def fake_urlopen(req, timeout=10):
                    sent_requests.append({
                        'url': req.full_url,
                        'headers': dict(req.header_items()),
                        'data': req.data.decode('utf-8', errors='replace') if req.data else '',
                    })
                    return _DummyResp()

                html_ok = '''<html><script type="application/ld+json">{
                    "@type": "Product",
                    "name": "ETB 151",
                    "offers": {"@type": "Offer", "price": "59.99", "priceCurrency": "EUR", "availability": "https://schema.org/InStock", "seller": {"name": "Fnac"}}
                }</script></html>'''

                with mock.patch('urllib.request.urlopen', side_effect=fake_urlopen):
                    chk_ok = bridge._watch.check_target_now(
                        bridge._store.active_profile_id,
                        tgt['id'],
                        fetch_fn=lambda u, **kw: {'status': 200, 'html': html_ok, 'etag': 'e1', 'last_modified': ''},
                    )
                self.assertEqual(chk_ok['outcome'], 'stock_ok_prix_valide')
                self.assertTrue(chk_ok['alerted'])
                self.assertEqual(len(sent_requests), 1)
                self.assertIn('ntfy.sh/tcgquant-test-j11', sent_requests[0]['url'])
                self.assertEqual(sent_requests[0]['headers'].get('Click'), 'https://www.fnac.com/etb-pokemon-151')

                # 4b. Stock à 74.99 EUR (+36.4 % > +20%) -> filtré, aucune alerte !
                html_over = '''<html><script type="application/ld+json">{
                    "@type": "Product",
                    "offers": {"@type": "Offer", "price": "74.99", "priceCurrency": "EUR", "availability": "https://schema.org/InStock", "seller": {"name": "Scalper Tiers"}}
                }</script></html>'''
                with mock.patch('urllib.request.urlopen', side_effect=fake_urlopen):
                    chk_over = bridge._watch.check_target_now(
                        bridge._store.active_profile_id,
                        tgt['id'],
                        fetch_fn=lambda u, **kw: {'status': 200, 'html': html_over},
                    )
                self.assertEqual(chk_over['outcome'], 'hors_plafond_20pct')
                self.assertFalse(chk_over['alerted'])
                self.assertEqual(len(sent_requests), 1)

                # 4c. Protection anti-bot / Cloudflare Turnstile / HTTP 429 -> pause honnête sans contournement
                chk_bot = bridge._watch.check_target_now(
                    bridge._store.active_profile_id,
                    tgt['id'],
                    fetch_fn=lambda u, **kw: {'status': 429, 'html': '<div class="cf-turnstile">Verify you are human</div>'},
                )
                self.assertEqual(chk_bot['outcome'], 'protection_detectee')
                self.assertFalse(chk_bot['alerted'])
                self.assertTrue(chk_bot['parsed']['needs_backoff'])

                # 5. Dispatch push Discord & Pushover (sans erreur réseau)
                for prov_cfg in (
                    {'push_provider': 'discord', 'webhook_url': 'https://discord.com/api/webhooks/123/abc'},
                    {'push_provider': 'pushover', 'pushover_user': 'u123', 'pushover_token': 't123'},
                ):
                    with mock.patch('urllib.request.urlopen', side_effect=fake_urlopen):
                        p_res = send_push_notification(prov_cfg, 'Stock €’—', 'Dispo', url='https://rk9.gg/tournament')
                        self.assertTrue(p_res['ok'])

                # 6. Événements (dates clés), rappel dédupliqué T-15 min et export .ics RFC 5545
                now_utc = datetime.now(timezone.utc)
                soon_iso = (now_utc + timedelta(minutes=12)).isoformat(timespec='seconds')
                ov_ev = bridge.save_watch_event({
                    'title': 'File Régional Pokémon Lille',
                    'event_type': 'queue',
                    'tcg': 'Pokemon',
                    'site_name': 'RK9 Labs',
                    'url': 'https://rk9.gg/tournament/lille',
                    'event_at': soon_iso,
                    'remind_offsets': '60,15,5',
                })
                ev_id = ov_ev['events'][0]['id']
                fired1 = bridge._watch.process_due_events(bridge._store.active_profile_id, now_dt=now_utc, push_fn=lambda *a, **kw: {'ok': True})
                fired2 = bridge._watch.process_due_events(bridge._store.active_profile_id, now_dt=now_utc, push_fn=lambda *a, **kw: {'ok': True})
                self.assertEqual(len(fired1), 1)
                self.assertEqual(fired1[0]['offset'], 60)
                self.assertEqual(len(fired2), 1)  # déclenche le 2e palier (15 min <= 12)
                fired3 = bridge._watch.process_due_events(bridge._store.active_profile_id, now_dt=now_utc, push_fn=lambda *a, **kw: {'ok': True})
                self.assertEqual(len(fired3), 0)  # plus aucun doublon sur les paliers déjà tirés !

                ics = bridge.export_watch_ics(ev_id)
                self.assertIn('BEGIN:VCALENDAR', ics)
                self.assertIn('BEGIN:VALARM', ics)
                self.assertIn('-PT15M', ics)
                self.assertIn('URL:https://rk9.gg/tournament/lille', ics)

                # 7. Purge RGPD totale efface toutes les données de surveillance
                bridge.reset_all_local_data('EFFACER')
                ov_after = bridge.get_watch_overview()
                self.assertEqual(len(ov_after['targets']), 0)
                self.assertEqual(len(ov_after['events']), 0)
                self.assertEqual(len(ov_after['alerts']), 0)
            finally:
                bridge.close()

        # 9. Parité bundle mobile Capacitor
        mob_html2 = (pathlib.Path(__file__).resolve().parent / 'mobile_store' / 'www' / 'index.html').read_text(encoding='utf-8')
        self.assertIn('TCGWatch', mob_html2)
        self.assertIn('watchViewSection', mob_html2)
        forbidden_re2 = re.compile(r'\b(' + 'P' + 'SA|B' + 'GS|C' + 'GC|P' + 'CA)\b', re.I)
        self.assertIsNone(forbidden_re2.search(mob_html2))

    def test_j12_release_radar_universes_follow(self):
        """Vérifie le Radar des sorties par univers, migration release_key, suivi idempotent, allowlist source et bundle mobile."""
        from tcg_releases import RADAR_UNIVERSES, RELEASE_RADAR, release_radar_issues
        from tcg_watch import WatchManager

        self.assertEqual(release_radar_issues(), [])
        self.assertGreaterEqual(len(RELEASE_RADAR), 15)
        distinct_tcgs = {e['tcg'] for e in RELEASE_RADAR}
        self.assertGreaterEqual(len(distinct_tcgs), 11)
        visual_entries = [e for e in RELEASE_RADAR if e.get('image_url')]
        self.assertGreaterEqual(len(visual_entries), 30)
        self.assertGreaterEqual(len({e['tcg'] for e in visual_entries}), 11)
        bad_img_issues = release_radar_issues([
            dict(RELEASE_RADAR[0], image_url='http://insecure.example.com/box.jpg')
        ])
        self.assertTrue(any('image_url' in msg for msg in bad_img_issues))
        keys = [e['key'] for e in RELEASE_RADAR]
        self.assertEqual(len(keys), len(set(keys)))
        for entry in RELEASE_RADAR:
            self.assertIn(entry['tcg'], RADAR_UNIVERSES)
            self.assertNotIn('vertexaisearch', entry['source_url'].lower())
            if entry.get('image_url'):
                self.assertTrue(entry['image_url'].startswith('https://'))
                self.assertNotIn('vertexaisearch', entry['image_url'].lower())
            for prod in entry.get('products') or ():
                if prod.get('image_url'):
                    self.assertTrue(prod['image_url'].startswith('https://'))

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            td_path = pathlib.Path(td)
            bridge = ApiBridge(td_path / 'radar.sqlite3')
            try:
                ov = bridge.get_watch_overview()
                self.assertTrue(ov.get('release_radar'))
                self.assertTrue(ov.get('release_radar_verified_on'))

                first_entry = ov['release_radar'][0]
                rel_key = first_entry['key']
                ev_payload = {
                    'title': first_entry['title'],
                    'event_type': 'release',
                    'tcg': first_entry['tcg'],
                    'site_name': first_entry.get('source_name', ''),
                    'url': first_entry['source_url'],
                    'event_at': '2027-02-06T08:00:00Z',
                    'remind_offsets': '1440,60',
                    'release_key': rel_key,
                }
                ov1 = bridge.save_watch_event(ev_payload)
                ov2 = bridge.save_watch_event(dict(ev_payload, remind_offsets='10080,1440,60'))
                matching = [ev for ev in ov2['events'] if ev.get('release_key') == rel_key]
                self.assertEqual(len(ov1['events']), 1)
                self.assertEqual(len(matching), 1)
                self.assertEqual(matching[0]['remind_offsets'], '10080,1440,60')

                self.assertTrue(
                    bridge._watch.is_allowed_open_url(
                        bridge._store.active_profile_id,
                        first_entry['source_url'],
                    )
                )
            finally:
                bridge.close()

            # Migration non destructive depuis un ancien schéma watch_events sans colonne release_key
            legacy_db = td_path / 'legacy_watch.sqlite3'
            conn = sqlite3.connect(legacy_db)
            try:
                conn.execute(
                    '''CREATE TABLE IF NOT EXISTS watch_events(
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        profile_id TEXT NOT NULL,
                        title TEXT NOT NULL,
                        event_type TEXT NOT NULL DEFAULT 'release',
                        tcg TEXT NOT NULL DEFAULT 'Pokemon',
                        site_name TEXT NOT NULL DEFAULT '',
                        url TEXT NOT NULL DEFAULT '',
                        event_at TEXT NOT NULL,
                        remind_offsets TEXT NOT NULL DEFAULT '1440,60,15,5',
                        fired_offsets TEXT NOT NULL DEFAULT '[]',
                        notes TEXT NOT NULL DEFAULT '',
                        active INTEGER NOT NULL DEFAULT 1,
                        created_at TEXT NOT NULL
                    )'''
                )
                conn.commit()
            finally:
                conn.close()

            wm = WatchManager(legacy_db, start_worker=False)
            try:
                with wm.db() as db:
                    cols = {r['name'] for r in db.execute('PRAGMA table_info(watch_events)').fetchall()}
                self.assertIn('release_key', cols)
            finally:
                wm.close()

        mob_html = (pathlib.Path(__file__).resolve().parent / 'mobile_store' / 'www' / 'index.html').read_text(encoding='utf-8')
        self.assertIn('release_radar', mob_html)
        self.assertIn('radar-spotlight', mob_html)
        self.assertIn('radar-hero-poster', mob_html)
        self.assertIn('Flowing-Fists-Booster-Box.jpg', mob_html)
        forbidden_re = re.compile(r'\b(' + 'P' + 'SA|B' + 'GS|C' + 'GC|P' + 'CA)\b', re.I)
        self.assertIsNone(forbidden_re.search(mob_html))

    def test_j13_preorder_detection_and_radar_watch(self):
        """Vérifie la détection précommande + tarif acceptable, anti-faux-positif <nav>, transition veille->préco, et Méga-Rayquaza PPC."""
        from tcg_releases import RELEASE_RADAR
        from tcg_watch import WatchManager, parse_product_page

        ray = next(e for e in RELEASE_RADAR if e['key'] == 'pkm-mega-rayquaza-tournoi')
        self.assertEqual(ray['release_date'], '2027-02-12')
        self.assertEqual(ray['products'][0]['bench'], 'poke_ptc')

        # 1. Pas de faux positif quand « Précommandes » est seulement dans le <nav> et la fiche dit « Bientôt disponible »
        nav_only_html = (
            '<html><body><header><nav><a href="/precommandes">Précommandes</a></nav></header>'
            '<main><h1>Coffret Méga-Rayquaza-ex</h1><p>Bientôt disponible · Être averti de la disponibilité</p></main>'
            '</body></html>'
        )
        r_soon = parse_product_page(nav_only_html, 'https://www.philibertnet.com/fr/produit.html', msrp_eur=54.99)
        self.assertEqual(r_soon['status'], 'bientot_disponible')
        self.assertFalse(r_soon['should_alert'])
        self.assertFalse(r_soon['is_preorder'])

        # 2. Détection Précommande ouverte + entités HTML + prix acceptable <= +20 % PPC
        preco_ok_html = (
            '<html><body><main><h1>Collection Tournoi Premium Méga-Rayquaza-ex</h1>'
            '<button>Pr&eacute;commander maintenant</button>'
            '<meta itemprop="price" content="59.99"/>'
            '</main></body></html>'
        )
        r_ok = parse_product_page(preco_ok_html, 'https://www.play-in.com/fr/produit/123', msrp_eur=54.99)
        self.assertEqual(r_ok['status'], 'precommande_ok_prix_valide')
        self.assertTrue(r_ok['is_preorder'])
        self.assertTrue(r_ok['should_alert'])
        self.assertEqual(r_ok['price_eur'], 59.99)

        # 3. Tarif max personnalisé plus strict bloquant une précommande à 59.99 € si max=58.00 €
        r_custom_over = parse_product_page(preco_ok_html, 'https://www.play-in.com/fr/produit/123', msrp_eur=54.99, max_price_eur=58.00)
        self.assertEqual(r_custom_over['status'], 'precommande_hors_plafond')
        self.assertTrue(r_custom_over['is_preorder'])
        self.assertFalse(r_custom_over['should_alert'])

        # 4. Schema.org PreOrder > +20 % PPC bloqué
        preco_jsonld_scalp = (
            '<html><head><script type="application/ld+json">'
            '{"@context":"https://schema.org","@type":"Product","offers":{"@type":"Offer","price":79.90,"priceCurrency":"EUR","availability":"https://schema.org/PreOrder"}}'
            '</script></head><body><h1>Coffret</h1></body></html>'
        )
        r_scalp = parse_product_page(preco_jsonld_scalp, 'https://www.parkage.com/fr/produit/123', msrp_eur=54.99)
        self.assertEqual(r_scalp['status'], 'precommande_hors_plafond')
        self.assertFalse(r_scalp['should_alert'])

        # 5. Cycle réel DB + migration watch_targets.release_key + transition bientot_disponible -> precommande_ok_prix_valide
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            td_path = pathlib.Path(td)
            legacy_db = td_path / 'legacy_targets.sqlite3'
            conn = sqlite3.connect(legacy_db)
            try:
                conn.execute(
                    '''CREATE TABLE IF NOT EXISTS watch_targets(
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        profile_id TEXT NOT NULL,
                        name TEXT NOT NULL,
                        tcg TEXT NOT NULL DEFAULT 'Pokemon',
                        kind TEXT NOT NULL DEFAULT 'product',
                        url TEXT NOT NULL,
                        site_id TEXT NOT NULL DEFAULT '',
                        site_name TEXT NOT NULL DEFAULT '',
                        msrp_eur REAL NOT NULL,
                        max_price_eur REAL NOT NULL,
                        interval_sec INTEGER NOT NULL DEFAULT 300,
                        active INTEGER NOT NULL DEFAULT 1,
                        status TEXT NOT NULL DEFAULT 'en_attente',
                        last_price_eur REAL,
                        last_seller TEXT NOT NULL DEFAULT '',
                        last_message TEXT NOT NULL DEFAULT '',
                        etag TEXT NOT NULL DEFAULT '',
                        last_modified TEXT NOT NULL DEFAULT '',
                        last_checked_at TEXT NOT NULL DEFAULT '',
                        last_alert_at TEXT NOT NULL DEFAULT '',
                        backoff_until REAL NOT NULL DEFAULT 0,
                        error_count INTEGER NOT NULL DEFAULT 0,
                        created_at TEXT NOT NULL
                    )'''
                )
                conn.commit()
            finally:
                conn.close()

            wm = WatchManager(legacy_db, start_worker=False)
            try:
                with wm.db() as db:
                    cols = {r['name'] for r in db.execute('PRAGMA table_info(watch_targets)').fetchall()}
                self.assertIn('release_key', cols)

                ov = wm.save_target('default', {
                    'name': 'Collection Tournoi Premium Méga-Rayquaza-ex',
                    'kind': 'preorder',
                    'tcg': 'Pokemon',
                    'msrp_eur': 54.99,
                    'max_price_eur': 65.99,
                    'url': 'https://www.philibertnet.com/fr/rayquaza-ptc.html',
                    'release_key': 'pkm-mega-rayquaza-tournoi',
                })
                tid = ov['targets'][0]['id']
                self.assertEqual(ov['targets'][0]['kind'], 'preorder')
                self.assertEqual(ov['targets'][0]['release_key'], 'pkm-mega-rayquaza-tournoi')

                pushes = []
                def fake_push(cfg, title, message, url='', priority='high', tags='bell'):
                    pushes.append({'title': title, 'message': message, 'url': url, 'tags': tags})
                    return {'ok': True, 'provider': 'local', 'detail': 'ok'}

                res1 = wm.check_target_now(
                    'default', tid,
                    fetch_fn=lambda u, **kw: {'status': 200, 'html': nav_only_html, 'etag': '', 'last_modified': ''},
                    push_fn=fake_push,
                )
                self.assertEqual(res1['outcome'], 'bientot_disponible')
                self.assertFalse(res1['alerted'])
                self.assertEqual(len(pushes), 0)

                jsonld_ok = (
                    '<html><head><script type="application/ld+json">'
                    '{"@context":"https://schema.org","@type":"Product","offers":{"@type":"Offer","price":64.99,"priceCurrency":"EUR","availability":"https://schema.org/PreOrder"}}'
                    '</script></head><body><button>Précommander</button></body></html>'
                )
                res2 = wm.check_target_now(
                    'default', tid,
                    fetch_fn=lambda u, **kw: {'status': 200, 'html': jsonld_ok, 'etag': '', 'last_modified': ''},
                    push_fn=fake_push,
                )
                self.assertEqual(res2['outcome'], 'precommande_ok_prix_valide')
                self.assertTrue(res2['alerted'])
                self.assertEqual(len(pushes), 1)
                self.assertIn('PRÉCOMMANDE', pushes[0]['title'])
                self.assertEqual(res2['overview']['alerts'][0]['kind'], 'preorder')

                # E. Surveillance multi-boutiques en 1 clic sans URL utilisateur + protection faux positifs page recherche
                ov_bundle = wm.watch_release_bundle('default', {
                    'release_key': 'pkm-me07',
                    'name': 'Méga-Évolution – Poings Fluides (ME07) — ETB',
                    'tcg': 'Pokemon',
                    'kind': 'preorder',
                    'msrp_eur': 54.99,
                    'max_price_eur': 65.99,
                })
                rel_tgts = [t for t in ov_bundle['targets'] if t['release_key'] == 'pkm-me07']
                self.assertEqual(len(rel_tgts), 6)
                self.assertTrue(all(t['url'].startswith('https://') for t in rel_tgts))

                # Relance idempotente sans doublon
                ov_bundle2 = wm.watch_release_bundle('default', {
                    'release_key': 'pkm-me07',
                    'name': 'Méga-Évolution – Poings Fluides (ME07) — ETB',
                    'tcg': 'Pokemon',
                    'kind': 'preorder',
                    'msrp_eur': 54.99,
                    'max_price_eur': 62.00,
                })
                self.assertEqual(len([t for t in ov_bundle2['targets'] if t['release_key'] == 'pkm-me07']), 6)

                search_empty = parse_product_page(
                    '<html><body><div>Aucun résultat pour Poings Fluides</div><button>Ajouter au panier</button></body></html>',
                    'https://www.philibertnet.com/fr/recherche?search_query=Poings+Fluides',
                    54.99,
                    expected_name='Méga-Évolution Poings Fluides ME07',
                )
                self.assertEqual(search_empty['status'], 'bientot_disponible')
                self.assertFalse(search_empty['should_alert'])

                search_hit = parse_product_page(
                    '<html><head><script type="application/ld+json">{"@type":"Offer","price":59.99,"priceCurrency":"EUR","availability":"https://schema.org/PreOrder"}</script></head><body><h1>Coffret Poings Fluides ME07</h1><button>Précommander</button></body></html>',
                    'https://www.philibertnet.com/fr/recherche?search_query=Poings+Fluides',
                    54.99,
                    expected_name='Méga-Évolution Poings Fluides ME07',
                )
                self.assertEqual(search_hit['status'], 'precommande_ok_prix_valide')
                self.assertTrue(search_hit['should_alert'])
            finally:
                wm.close()

        mob_html = (pathlib.Path(__file__).resolve().parent / 'mobile_store' / 'www' / 'index.html').read_text(encoding='utf-8')
        self.assertIn('precommande_ok_prix_valide', mob_html)
        self.assertIn('poke_ptc', mob_html)
        self.assertIn('wPreorderForm', mob_html)
        self.assertIn('watch_release_bundle', mob_html)
        self.assertNotIn('sidebarSanctuaryDock', mob_html)

    def test_v12_optical_grading_zero_nd_10_on_10_variant_lang_completion_and_roi(self):
        """Vérifie le moteur optique 10/10 sans ND, calibreurs interactifs, détection langue/variante, ROI et complétion X/Y."""
        root_dir = pathlib.Path(__file__).resolve().parent
        from tcg_bridge import ApiBridge

        # 1. Backend : langue, variante (y compris détection visuelle Full-Art) & complétion d'éditions
        self.assertEqual(ApiBridge._detect_card_language([], 'PV 330 Faiblesse Retraite Dracaufeu ex'), 'fr')
        self.assertEqual(ApiBridge._detect_card_language([], 'HP 280 Weakness Retreat Charizard ex'), 'en')
        self.assertEqual(ApiBridge._detect_card_language([], 'ピカチュウ ex ワザ'), 'jp')
        self.assertEqual(ApiBridge._detect_card_language([], 'KP 120 Schwäche Rückzug'), 'de')

        v_sir = ApiBridge._detect_card_variant(['Dracaufeu ex', '199/165', 'SIR'], 'Dracaufeu ex 199/165 SIR')
        self.assertEqual(v_sir['finish'], 'full_art')
        self.assertTrue(v_sir['is_full_art'])

        # Image simulée 64x90 avec bords saturés/hétérogènes (Full-Art / illustration étendue)
        class _MockBorderImg:
            def resize(self, _sz):
                return self
            def getdata(self):
                px = []
                for y in range(90):
                    for _x in range(64):
                        px.append((240, 50, 30) if (y // 6) % 2 == 0 else (20, 210, 120))
                return px

        v_vis = ApiBridge._detect_card_variant([], 'Carte test', image_obj=_MockBorderImg())
        self.assertEqual(v_vis['finish'], 'full_art')

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            bridge = ApiBridge(pathlib.Path(td) / 'test_grade.sqlite3')
            try:
                bridge.save_collection_card({
                    'tcg': 'Pokemon', 'full_name': 'Dracaufeu ex', 'set_name': '151', 'card_num': '199/165',
                    'language': 'fr', 'finish': 'full_art', 'rarity': 'SIR', 'quantity': 1,
                    'unit_cost': 65.0, 'price': 150.0, 'manual_price': 150.0, 'provider': 'manual'
                })
                fast_hits = bridge.fast_card_lookup('Dracaufeu 199')
                self.assertTrue(fast_hits and 'Dracaufeu' in fast_hits[0].get('full_name', ''))
                id_res = bridge.auto_identify_card('', 'Dracaufeu_199.png')
                self.assertTrue(id_res.get('best') and id_res['scan_details']['elapsed_ms'] < 3000)
                total_151 = bridge._edition_card_total({'game': 'Pokemon', 'category': 'online', 'group': {'name': 'Scarlet & Violet 151', 'groupId': '9999'}})
                self.assertEqual(total_151, 165)
            finally:
                try:
                    bridge._store.conn.close()
                except Exception:
                    pass

        # 2. WebView2 réel : photo carte sur table texturée + carte Full-Art sans cadre + carte parfaite 10/10
        worker_script = r'''
import json, pathlib, sys, time, webview
sys.path.insert(0, sys.argv[2])
from tcg_bridge import ApiBridge
from tcg_server import build_html_ui

td = pathlib.Path(sys.argv[1])
bridge = ApiBridge(td / 'g10.sqlite3')
bridge.save_collection_card({
    'tcg': 'Pokemon', 'full_name': 'Dracaufeu ex', 'set_name': '151', 'card_num': '199/165',
    'language': 'fr', 'finish': 'full_art', 'rarity': 'SIR', 'quantity': 1,
    'unit_cost': 60.0, 'price': 150.0, 'manual_price': 150.0, 'provider': 'manual'
})
out = {'ok': False, 'errors': []}
win = webview.create_window('Grade 10 QA', html=build_html_ui(session_token='', force_http_bridge=False), js_api=bridge, width=1280, height=900, hidden=True)

def worker(w):
    try:
        ready = False
        eval_errs = 0
        last_eval_exc = None
        for _ in range(40):
            try:
                if w.evaluate_js("Boolean(window.TCGGrading && window.TCGScan && window.data && window.data.items.length >= 1)"):
                    ready = True
                    break
            except Exception as e:
                eval_errs += 1
                last_eval_exc = e
                if eval_errs >= 3:
                    out['env'] = 'webview_eval_unavailable: ' + repr(last_eval_exc)[:160]
                    return
            time.sleep(0.25)
        if not ready:
            out['errors'].append('init timeout')
            if eval_errs:
                out['env'] = 'webview_eval_unavailable: ' + repr(last_eval_exc)[:160]
            return
        w.evaluate_js("""
        window.__g10Res = null;
        (async () => {
          try {
            // A. Fabriquer une photo sur table boisée texturée + carte centrée parfaitement (doit éviter ND et viser 9.5–10)
            const makeCardPhoto = (texturedDesk, borderless) => {
              const cv = document.createElement('canvas');
              cv.width = 500; cv.height = 680;
              const ctx = cv.getContext('2d');
              ctx.fillStyle = texturedDesk ? '#8b5e3c' : '#1e293b';
              ctx.fillRect(0, 0, 500, 680);
              if (texturedDesk) {
                ctx.fillStyle = '#7c5132';
                for (let y = 0; y < 680; y += 14) ctx.fillRect(0, y, 500, 3);
              }
              const cx = 60, cy = 50, cw = 380, ch = 532;
              if (borderless) {
                const grad = ctx.createLinearGradient(cx, cy, cx + cw, cy + ch);
                grad.addColorStop(0, '#0ea5e9'); grad.addColorStop(0.5, '#6366f1'); grad.addColorStop(1, '#f43f5e');
                ctx.fillStyle = grad;
                ctx.fillRect(cx, cy, cw, ch);
                ctx.fillStyle = '#0f172a';
                ctx.fillRect(cx + 22, cy + 22, cw - 44, ch - 44);
              } else {
                ctx.fillStyle = '#e2e8f0';
                ctx.fillRect(cx, cy, cw, ch);
                ctx.fillStyle = '#1e3a8a';
                ctx.fillRect(cx + 22, cy + 28, cw - 44, ch - 56);
              }
              ctx.fillStyle = '#f8fafc';
              ctx.font = 'bold 20px sans-serif';
              ctx.fillText('DRACAUFEU EX', cx + 44, cy + 72);
              return cv.toDataURL('image/jpeg', 0.94);
            };

            const deskPhoto = makeCardPhoto(true, false);
            const frontMint = await window.TCGGrading.analyze(deskPhoto, false);
            const backMint = await window.TCGGrading.analyze(makeCardPhoto(false, false), true);
            const fullArtSide = await window.TCGGrading.analyze(makeCardPhoto(true, true), false);

            // Afficher le rapport dans l'UI puis tester nudge interactif
            window.navigate('grading');
            const repPristine = window.TCGGrading.computeFullReport(frontMint, backMint, window.data.items[0]);
            await window.TCGGrading.openForCard(window.data.items[0], { frontImage: deskPhoto });
            const hasCaliper = Boolean(document.getElementById('gradingCaliperStage'));
            const setAllSliders = v => {
              ['centering', 'corners', 'edges', 'surface'].forEach(k => {
                const el = document.getElementById('slider_' + k);
                if (el) { el.value = String(v); el.dispatchEvent(new Event('input')); }
              });
            };
            const slabInitialTier = document.getElementById('gradingVisualSlab')?.getAttribute('data-slab-tier');
            setAllSliders(10);
            const slabGold = document.getElementById('gradingVisualSlab')?.getAttribute('data-slab-tier');
            setAllSliders(9.5);
            const slabSilver = document.getElementById('gradingVisualSlab')?.getAttribute('data-slab-tier');
            setAllSliders(9);
            const slabBronze = document.getElementById('gradingVisualSlab')?.getAttribute('data-slab-tier');
            const nudgeBtn = document.querySelector('[data-nudge="front:left:0.005"]');
            if (nudgeBtn) nudgeBtn.click();
            const repAfterNudge = window.TCGGrading.getCurrentReport();

            // Vérifier vitrine courbe & ROI + grille carte ROI
            window.navigate('overview');
            const chartHtml = document.getElementById('overviewChartBox')?.innerHTML || '';
            const metricsHtml = document.getElementById('metrics')?.innerHTML || '';

            window.__g10Res = {
              frontLr: frontMint.lr_short,
              frontTb: frontMint.tb_short,
              frontMode: frontMint.centering_mode,
              fullArtLr: fullArtSide.lr_short,
              fullArtTb: fullArtSide.tb_short,
              pristineCentral: repPristine.grade.central,
              pristineCentering: repPristine.subgrades.centering.score,
              hasCaliper,
              slabInitialTier,
              slabGold,
              slabSilver,
              slabBronze,
              nudgedCentral: repAfterNudge?.grade?.central,
              chartHasRoi: chartHtml.includes('ROI') && chartHtml.includes('<path'),
              metricsHasRoi: metricsHtml.includes('ROI'),
            };
          } catch (e) {
            window.__g10Res = { error: String(e && e.stack ? e.stack : e) };
          }
        })();
        """)
        for _ in range(40):
            try:
                res = w.evaluate_js('window.__g10Res')
            except Exception as e:
                out['env'] = 'webview_eval_unavailable: ' + repr(e)[:160]
                return
            if res:
                out.update(res)
                out['ok'] = 'error' not in res
                break
            time.sleep(0.25)
        else:
            out['errors'].append('g10Res timeout')
    finally:
        w.destroy()

webview.start(worker, win)
print(json.dumps(out, ensure_ascii=False))
'''
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            wp = pathlib.Path(td) / 'g10_worker.py'
            wp.write_text(worker_script, encoding='utf-8')
            proc = subprocess.run([sys.executable, '-B', str(wp), td, str(root_dir)], cwd=str(root_dir), timeout=180, capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            lines = [ln for ln in proc.stdout.strip().splitlines() if ln.strip().startswith('{')]
            res = json.loads(lines[-1])
            if res.get('env'):
                self.skipTest('WebView2 evaluate_js indisponible sur ce poste : ' + str(res['env']))
            self.assertTrue(res.get('ok'), res)
            self.assertNotEqual(res.get('frontLr'), 'ND')
            self.assertNotEqual(res.get('frontTb'), 'ND')
            self.assertNotEqual(res.get('fullArtLr'), 'ND')
            self.assertNotEqual(res.get('fullArtTb'), 'ND')
            self.assertGreaterEqual(res.get('pristineCentral'), 9.5)
            self.assertTrue(res.get('hasCaliper'))
            self.assertEqual(res.get('slabGold'), 'gold')
            self.assertEqual(res.get('slabSilver'), 'silver')
            self.assertEqual(res.get('slabBronze'), 'bronze')
            self.assertTrue(res.get('chartHasRoi'))
            self.assertTrue(res.get('metricsHasRoi'))

        mob_html = (root_dir / 'mobile_store' / 'www' / 'index.html').read_text(encoding='utf-8')
        self.assertIn('gradingCaliperStage', mob_html)
        self.assertIn('gradingVisualSlab', mob_html)
        self.assertIn('tq-slab-acrylic', mob_html)
        self.assertIn('detectGradientQuad', mob_html)
        self.assertIn('buildOverviewGrowthCurveHtml', mob_html)
        self.assertIn('tcgScanLangSelect', mob_html)
        self.assertIn('e._comp', mob_html)


if __name__ == '__main__':
    unittest.main(verbosity=2)
