"""
Tests de recette "Collectionneurs 6 Personas" & mesures d'audit UI/UX — TCG Quant V12.
Exécution : python -B tests/test_collector_personas.py
Simule : Pokémon, Magic, Yu-Gi-Oh!, Lorcana, One Piece (Scan Pokédex -> PDF) + Mode Enfant,
et collecte les métriques réelles d'ergonomie, fallbacks visuels, en-tête mobile et états d'analyse.
"""
import base64
import json
import pathlib
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import date, timedelta

ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tcg_bridge import ApiBridge
from tcg_quant import ForecastEngine
from tcg_server import start_local_server
from tests.test_scan_pdf import MiniCDP, find_browser_executable


def run_personas():
    browser_exe = find_browser_executable()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        td_path = pathlib.Path(td)
        bridge = ApiBridge(td_path / 'collection.sqlite3')

        # 1. Seeding réaliste multi-univers (avec et sans historique, FR/EN, scellés & cartes)
        today = date.today()
        items = [
            # Persona 1 : Pokémon
            {
                'tcg': 'Pokemon', 'full_name': 'Dracaufeu ex', 'set_name': 'Écarlate et Violet - 151',
                'card_num': '199/165', 'language': 'fr', 'finish': 'holo', 'quantity': 2,
                'unit_cost': 95.0, 'price': 102.0, 'grade_score': 9.0,
                'source_date': (today - timedelta(days=203)).isoformat(),
                'checked_at': (today - timedelta(days=203)).isoformat() + 'T10:00:00Z',
            },
            {
                'tcg': 'Pokemon', 'full_name': "Coffret Dresseur d'Élite (ETB) Pokémon 151",
                'set_name': 'Écarlate et Violet - 151', 'card_num': 'Scellé',
                'product_kind': 'sealed', 'condition': 'Scellé', 'language': 'fr',
                'quantity': 1, 'unit_cost': 55.0, 'price': 98.0,
            },
            {
                'tcg': 'Pokemon', 'full_name': 'Pikachu Grey Felt Hat',
                'set_name': 'Promo SVP', 'card_num': '085', 'language': 'en',
                'finish': 'holo', 'quantity': 1, 'unit_cost': 80.0, 'manual_price': 115.0,
                'source': 'manual', 'provider': 'manual',
            },
            # Persona 2 : Magic
            {
                'tcg': 'MTG', 'full_name': "L'Anneau Unique", 'set_name': 'Le Seigneur des Anneaux',
                'card_num': '246/281', 'language': 'fr', 'finish': 'foil', 'quantity': 1,
                'unit_cost': 45.0, 'price': 78.0,
            },
            {
                'tcg': 'MTG', 'full_name': 'Bundle Collector Horizons du Modern 3',
                'set_name': 'Horizons du Modern 3', 'card_num': 'Scellé',
                'product_kind': 'sealed', 'condition': 'Scellé', 'language': 'fr',
                'quantity': 1, 'unit_cost': 70.0, 'price': 95.0,
            },
            # Persona 3 : Yu-Gi-Oh!
            {
                'tcg': 'Yu-Gi-Oh!', 'full_name': 'Magicien Sombre', 'set_name': 'Légende du Dragon Blanc',
                'card_num': '005/126', 'language': 'fr', 'finish': 'holo', 'quantity': 3,
                'unit_cost': 12.0, 'price': 22.0,
            },
            {
                'tcg': 'Yu-Gi-Oh!', 'full_name': '25th Anniversary Tin Dueling Mirrors',
                'set_name': 'MP24', 'card_num': 'Scellé', 'product_kind': 'sealed',
                'condition': 'Scellé', 'language': 'en', 'quantity': 1, 'unit_cost': 20.0, 'price': 24.0,
            },
            # Persona 4 : Lorcana
            {
                'tcg': 'Lorcana', 'full_name': "Elsa - Esprit de l'Hiver", 'set_name': 'Le Premier Chapitre',
                'card_num': '207/204', 'language': 'fr', 'finish': 'foil', 'quantity': 1,
                'unit_cost': 380.0, 'price': 620.0,
            },
            {
                'tcg': 'Lorcana', 'full_name': 'Display 24 Boosters Premier Chapitre',
                'set_name': 'Le Premier Chapitre', 'card_num': 'Scellé',
                'product_kind': 'sealed', 'condition': 'Scellé', 'language': 'fr',
                'quantity': 1, 'unit_cost': 135.0, 'price': 215.0,
            },
            # Persona 5 : One Piece
            {
                'tcg': 'One Piece', 'full_name': 'Monkey.D.Luffy', 'set_name': 'Awakening of the New Era',
                'card_num': 'OP05-119', 'language': 'en', 'finish': 'holo', 'quantity': 1,
                'unit_cost': 35.0, 'price': 49.0,
            },
            {
                'tcg': 'One Piece', 'full_name': 'Starter Deck One Piece ST-10',
                'set_name': 'ST-10', 'card_num': 'Scellé', 'product_kind': 'sealed',
                'condition': 'Scellé', 'language': 'en', 'quantity': 1, 'unit_cost': 30.0, 'price': 36.0,
            },
        ]
        for it in items:
            res = bridge.save_collection_card(it)
        drac_item = next(x for x in res['items'] if x['full_name'] == 'Dracaufeu ex')
        drac_id = drac_item['entry_id']
        for w in range(1, 30):
            d_w = (today - timedelta(days=203 - w * 7)).isoformat()
            p_w = round(102.0 + w * 1.4, 2)
            bridge.save_collection_card({
                'entry_id': drac_id, 'tcg': 'Pokemon', 'full_name': 'Dracaufeu ex',
                'set_name': 'Écarlate et Violet - 151', 'card_num': '199/165', 'language': 'fr',
                'finish': 'holo', 'quantity': 2, 'unit_cost': 95.0, 'price': p_w,
                'source_date': d_w, 'checked_at': d_w + 'T10:00:00Z',
            })

        # Test backend réel : explain_potential + get_reliability + ensure_collection_analysis
        explain_drac = bridge.get_potential_explain(drac_id, '1y')
        assert explain_drac['horizon'] == '1y'
        assert isinstance(explain_drac.get('factors'), list) and len(explain_drac['factors']) == 4
        if explain_drac.get('potential') is not None:
            s_factors = round(sum(f['points'] for f in explain_drac['factors']), 2)
            assert abs(s_factors - explain_drac['potential']) <= 0.15, f"Écart somme facteurs: {s_factors} vs {explain_drac['potential']}"

        rel_before = bridge.get_reliability('1y')
        assert rel_before['enough'] is False and rel_before['n'] < 30
        metrics_report_backend = {'explain_drac': explain_drac, 'rel_before': rel_before}

        # Création profil Enfant (Persona 6)
        kid_prof = bridge.create_profile('Léo (8 ans)', kind='kid', pin='2580')
        kid_pid = kid_prof['active_profile_id']
        bridge.switch_profile('default', parent_pin='2580')  # Retour profil principal avec PIN parent

        srv_port = start_local_server(bridge, port=0)
        app_url = f'http://127.0.0.1:{srv_port}'
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            dbg_port = s.getsockname()[1]

        proc = subprocess.Popen([
            browser_exe, '--headless=new', f'--remote-debugging-port={dbg_port}',
            '--remote-allow-origins=*', f'--user-data-dir={td_path / "chrome_personas"}',
            '--no-first-run', '--no-default-browser-check', '--disable-gpu', app_url
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        cdp = None
        metrics_report = {}
        try:
            ws_url = None
            for _ in range(40):
                try:
                    with urllib.request.urlopen(f'http://127.0.0.1:{dbg_port}/json', timeout=1) as r:
                        targets = json.loads(r.read().decode('utf-8'))
                    pt = [t for t in targets if t.get('type') == 'page' and t.get('webSocketDebuggerUrl')]
                    if pt:
                        ws_url = pt[0]['webSocketDebuggerUrl']
                        break
                except Exception:
                    time.sleep(0.15)
            assert ws_url
            cdp = MiniCDP(ws_url)
            cdp.call('Runtime.enable')
            cdp.eval_js("""(() => {
                window.__personaErrors = [];
                window.addEventListener('error', e => window.__personaErrors.push('ERR: ' + e.message));
                window.addEventListener('unhandledrejection', e => window.__personaErrors.push('REJ: ' + (e.reason?.message || e.reason)));
            })()""")
            for _ in range(40):
                if cdp.eval_js("Boolean(window.data && Array.isArray(window.data.items) && window.data.items.length >= 11)"):
                    break
                time.sleep(0.15)

            # Attente courte que _auto_pool traite quelques analyses en tâche de fond
            time.sleep(0.9)
            cdp.eval_js("api('get_collection').then(d => { data = d; renderAll(); })")
            time.sleep(0.3)

            # Audit ergonomique UI/UX Desktop + Mobile sur l'écran réel
            cdp.call('Emulation.setDeviceMetricsOverride', {'width': 1440, 'height': 900, 'deviceScaleFactor': 1, 'mobile': False})
            time.sleep(0.2)
            ui_probe = cdp.eval_js("""(async () => {
                navigate('collection');
                await new Promise(r => setTimeout(r, 250));
                const cardImgs = Array.from(document.querySelectorAll('#ownedResults .card img')).map(img => ({
                    alt: img.alt,
                    sealed: img.dataset.sealed === '1',
                    isDarkGeneric: (img.src || '').includes('1E212C') && (img.src || '').includes('Visuel'),
                    ok: img.complete && img.naturalWidth > 0,
                }));
                const pendingBadges = document.querySelectorAll('#ownedResults .card').length
                    ? Array.from(document.querySelectorAll('#ownedResults .card')).filter(c => c.innerText.includes('ANALYSE EN COURS')).length
                    : 0;
                const profSel = document.getElementById('profileSelect');
                const profTrunc = profSel ? {
                    scrollW: profSel.scrollWidth,
                    clientW: profSel.clientWidth,
                    text: profSel.options[profSel.selectedIndex] ? profSel.options[profSel.selectedIndex].textContent : ''
                } : null;

                // Test Persona 5 : Scanner Pokédex -> Labo Optique -> Rapport PDF
                await TCGScan.open({mode: 'normal'});
                await new Promise(r => setTimeout(r, 150));
                const scanTitle = document.getElementById('tcgScanHeaderTitle')?.textContent || '';
                const scanHasReticle = Boolean(document.getElementById('tcgScanReticle'));
                TCGScan.close();

                const mkSide = (border, cornerWhite) => {
                    const cv = document.createElement('canvas');
                    cv.width = 630; cv.height = 880;
                    const ctx = cv.getContext('2d');
                    ctx.fillStyle = '#0e1116'; ctx.fillRect(0, 0, 630, 880);
                    ctx.fillStyle = '#1b4372'; ctx.fillRect(40, 40, 550, 800);
                    ctx.fillStyle = '#d4aa54'; ctx.fillRect(40 + border, 40 + border, 550 - 2 * border, 800 - 2 * border);
                    if (cornerWhite) {
                        ctx.fillStyle = '#f8f8f8';
                        ctx.fillRect(40, 40, 14, 14);
                    }
                    return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.9));
                };
                const fFile = new File([await mkSide(28, false)], 'front.jpg', {type: 'image/jpeg'});
                const bFile = new File([await mkSide(28, false)], 'back.jpg', {type: 'image/jpeg'});
                await handleFrontScan(fFile);
                await handleBackScan(bFile);
                const report = TCGGrading.getCurrentReport();
                const pdfBytes = TCGPdf.buildAnalysisPdfBytes(report);
                const pdfHead = String.fromCharCode(...pdfBytes.slice(0, 8));
                const pdfTail = String.fromCharCode(...pdfBytes.slice(-8));
                const rawJson = JSON.stringify(report);
                const hasGradingBrands = /\b(PSA|BGS|CGC|PCA)\b/i.test(rawJson);

                // Persona 6 : Switch vers Mode Enfant -> vérifier UI -> ajout carte -> sortie par code parent
                data = await api('switch_profile', """ + json.dumps(kid_pid) + """, '');
                await window.applyProfileModeUI(data);
                await new Promise(r => setTimeout(r, 250));
                const kidTabs = Array.from(document.querySelectorAll('#kidApp .kid-tabbar button')).map(b => b.textContent.trim());
                const kidVisibleText = (document.getElementById('kidApp')?.innerText || '');
                const kidHasCurrency = /[€$£]|\b(EUR|USD|GBP|CHF)\b/.test(kidVisibleText);
                const kidBgInert = document.querySelector('main')?.hasAttribute('inert');
                // Navigation Chercher & Scanner en Mode Enfant
                document.querySelector('#kidApp button[data-kid-tab="search"]')?.click();
                await new Promise(r => setTimeout(r, 120));
                const kidSearchVisible = Boolean(document.getElementById('kidSearchInput'));
                document.querySelector('#kidApp button[data-kid-tab="album"]')?.click();
                // Ajout d'une carte par le Jeune Collectionneur via Chercher
                await api('save_collection_card', {
                    tcg: 'Pokemon', full_name: 'Bulbizarre', set_name: '151', card_num: '001/165',
                    language: 'fr', quantity: 1, unit_cost: 0, price: 2.5
                });
                data = await api('get_collection');
                await window.applyProfileModeUI(data);
                const kidCardAdded = (data.items || []).some(i => i.full_name === 'Bulbizarre' && i.price === undefined && i.unit_cost === undefined);

                // Retour profil principal avec mauvais code puis bon code
                let wrongPinBlocked = false;
                try { await api('switch_profile', 'default', '', '0000'); } catch (e) { wrongPinBlocked = true; }
                data = await api('switch_profile', 'default', '', '2580');
                await window.applyProfileModeUI(data);

                toast('Vérification Toast mobile');
                const toastEl = document.querySelector('.toast');
                const toastPointerEvents = toastEl ? getComputedStyle(toastEl).pointerEvents : null;

                return {
                    cardImgs, pendingBadges, profTrunc,
                    scanTitle, scanHasReticle,
                    gradeRange: report?.grade ? [report.grade.low, report.grade.central, report.grade.high] : null,
                    pdfHead, pdfTail, pdfBytesLen: pdfBytes.length, hasGradingBrands,
                    kidTabs, kidHasCurrency, kidBgInert, kidSearchVisible, kidCardAdded, wrongPinBlocked,
                    toastPointerEvents,
                    jsErrors: window.__personaErrors || []
                };
            })()""")

            # Mesure hauteur réelle de l'en-tête sur Mobile 375x812
            cdp.call('Emulation.setDeviceMetricsOverride', {'width': 375, 'height': 812, 'deviceScaleFactor': 2, 'mobile': True})
            time.sleep(0.2)
            mob_probe = cdp.eval_js("""(() => {
                navigate('overview');
                const hdr = document.querySelector('main header');
                const nav = document.querySelector('aside.sidebar');
                return {
                    headerHeight: hdr ? Math.round(hdr.getBoundingClientRect().height) : 0,
                    bottomNavHeight: nav ? Math.round(nav.getBoundingClientRect().height) : 0,
                    heroTop: document.querySelector('.hero') ? Math.round(document.querySelector('.hero').getBoundingClientRect().top) : 0,
                };
            })()""")

            metrics_report['backend_quant'] = metrics_report_backend
            metrics_report['desktop_and_personas'] = ui_probe
            metrics_report['mobile_375'] = mob_probe
            print(json.dumps(metrics_report, ensure_ascii=False, indent=2))

            # Assertions de fonctionnalité critique (les frictions UI restent tracées dans metrics_report)
            assert ui_probe['scanHasReticle'] and "Lentille" in ui_probe['scanTitle']
            assert ui_probe['gradeRange'] and len(ui_probe['gradeRange']) == 3 and ui_probe['pdfHead'].startswith('%PDF-1.4') and ui_probe['pdfBytesLen'] > 3000
            assert not ui_probe['hasGradingBrands'], "Aucune marque d'entreprise de gradation autorisée"
            assert not ui_probe['jsErrors'], f"Erreurs JS personas: {ui_probe['jsErrors']}"
            assert len(ui_probe['kidTabs']) == 3 and not ui_probe['kidHasCurrency']
            assert ui_probe['kidBgInert'] and ui_probe['kidCardAdded'] and ui_probe['wrongPinBlocked']
            assert all(ci['ok'] and not ci['isDarkGeneric'] for ci in ui_probe['cardImgs']), f"Visuel dégradé: {ui_probe['cardImgs']}"
            assert ui_probe['toastPointerEvents'] == 'none', "Toast doit laisser passer les clics"
            assert ui_probe['profTrunc'] and ui_probe['profTrunc']['clientW'] >= 280
            assert mob_probe['headerHeight'] <= 245, f"Header mobile trop haut: {mob_probe['headerHeight']}"

            print("PERSONAS 5 UNIVERS + KID + MESURES AUDIT : PASS")
        finally:
            if cdp:
                cdp.close()
            try:
                proc.terminate()
                proc.wait(timeout=3)
            except Exception:
                pass


if __name__ == '__main__':
    run_personas()
