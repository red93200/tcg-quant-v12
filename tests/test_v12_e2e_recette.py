"""
Recette intégrée E2E & Scénarios Collectionneurs 5 Univers — TCG Quant V12.
Exécution : python -B tests/test_v12_e2e_recette.py
Teste Desktop (1440x900) + Mobile (390x844 & 375x812), Light & Dark themes,
contraste WCAG AA, multi-devises, 3 modes Classeur, doublons, vendues,
visuels de scellés sur les 5 univers, potentiel explicable & journal de fiabilité.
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

ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tcg_bridge import ApiBridge
from tcg_server import start_local_server
from tests.test_scan_pdf import MiniCDP, find_browser_executable


def run_recette():
    browser_exe = find_browser_executable()
    captures_dir = ROOT / 'docs' / 'captures'
    captures_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        td_path = pathlib.Path(td)
        bridge = ApiBridge(td_path / 'collection.sqlite3')

        # Jeu de test multi-univers réaliste (Cartes + Scellés sur les 5 univers)
        seed_items = [
            # Pokémon
            {'tcg': 'Pokemon', 'full_name': 'Dracaufeu ex', 'set_name': 'Écarlate et Violet - 151', 'card_num': '199/165', 'language': 'fr', 'finish': 'holo', 'quantity': 2, 'unit_cost': 95.0, 'price': 142.0, 'grade_score': 9.0, 'checked_at': '2026-10-15T10:00:00Z'},
            {'tcg': 'Pokemon', 'full_name': "Coffret Dresseur d'Élite (ETB) Pokémon 151", 'set_name': 'Écarlate et Violet - 151', 'card_num': 'Scellé', 'product_kind': 'sealed', 'condition': 'Scellé', 'language': 'fr', 'quantity': 1, 'unit_cost': 55.0, 'price': 98.0},
            # MTG
            {'tcg': 'MTG', 'full_name': "L'Anneau Unique", 'set_name': 'Le Seigneur des Anneaux', 'card_num': '246/281', 'language': 'fr', 'finish': 'foil', 'quantity': 1, 'unit_cost': 45.0, 'price': 78.0},
            {'tcg': 'MTG', 'full_name': 'Bundle Collector Horizons du Modern 3', 'set_name': 'Horizons du Modern 3', 'card_num': 'Scellé', 'product_kind': 'sealed', 'condition': 'Scellé', 'language': 'fr', 'quantity': 1, 'unit_cost': 70.0, 'price': 95.0},
            # Yu-Gi-Oh!
            {'tcg': 'Yu-Gi-Oh!', 'full_name': 'Magicien Sombre', 'set_name': 'Légende du Dragon Blanc', 'card_num': '005/126', 'language': 'fr', 'finish': 'holo', 'quantity': 3, 'unit_cost': 12.0, 'price': 22.0},
            {'tcg': 'Yu-Gi-Oh!', 'full_name': '25th Anniversary Tin Dueling Mirrors', 'set_name': 'MP24', 'card_num': 'Scellé', 'product_kind': 'sealed', 'condition': 'Scellé', 'language': 'en', 'quantity': 1, 'unit_cost': 20.0, 'price': 24.0},
            # Lorcana
            {'tcg': 'Lorcana', 'full_name': "Elsa - Esprit de l'Hiver", 'set_name': 'Le Premier Chapitre', 'card_num': '207/204', 'language': 'fr', 'finish': 'foil', 'quantity': 1, 'unit_cost': 380.0, 'price': 620.0},
            {'tcg': 'Lorcana', 'full_name': 'Display 24 Boosters Premier Chapitre', 'set_name': 'Le Premier Chapitre', 'card_num': 'Scellé', 'product_kind': 'sealed', 'condition': 'Scellé', 'language': 'fr', 'quantity': 1, 'unit_cost': 135.0, 'price': 215.0},
            # One Piece
            {'tcg': 'One Piece', 'full_name': 'Monkey.D.Luffy', 'set_name': 'Awakening of the New Era', 'card_num': 'OP05-119', 'language': 'en', 'finish': 'holo', 'quantity': 1, 'unit_cost': 35.0, 'price': 49.0},
            {'tcg': 'One Piece', 'full_name': 'Starter Deck One Piece ST-10', 'set_name': 'ST-10', 'card_num': 'Scellé', 'product_kind': 'sealed', 'condition': 'Scellé', 'language': 'en', 'quantity': 1, 'unit_cost': 30.0, 'price': 36.0},
            # Wishlist
            {'tcg': 'Pokemon', 'full_name': 'Mew ex', 'set_name': 'Écarlate et Violet - 151', 'card_num': '151/165', 'language': 'fr', 'record_kind': 'watch', 'quantity': 1, 'price': 18.0},
        ]
        for item in seed_items:
            bridge.save_collection_card(item)

        # Ajout de relevés historiques pour Dracaufeu ex (sparkline)
        bridge.save_collection_card({'entry_id': 1, 'tcg': 'Pokemon', 'full_name': 'Dracaufeu ex', 'set_name': 'Écarlate et Violet - 151', 'card_num': '199/165', 'language': 'fr', 'finish': 'holo', 'quantity': 2, 'unit_cost': 95.0, 'price': 130.0, 'grade_score': 9.0, 'checked_at': '2026-10-25T10:00:00Z'})
        bridge.save_collection_card({'entry_id': 1, 'tcg': 'Pokemon', 'full_name': 'Dracaufeu ex', 'set_name': 'Écarlate et Violet - 151', 'card_num': '199/165', 'language': 'fr', 'finish': 'holo', 'quantity': 2, 'unit_cost': 95.0, 'price': 142.0, 'grade_score': 9.0, 'checked_at': '2026-11-05T10:00:00Z'})

        srv_port = start_local_server(bridge, port=0)
        app_url = f'http://127.0.0.1:{srv_port}'

        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            dbg_port = s.getsockname()[1]

        user_data = td_path / 'chrome_e2e_v12'
        proc = subprocess.Popen([
            browser_exe,
            '--headless=new',
            f'--remote-debugging-port={dbg_port}',
            '--remote-allow-origins=*',
            f'--user-data-dir={user_data}',
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-gpu',
            app_url
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        cdp = None
        report = {}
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

            # Capture des erreurs console/JS
            cdp.eval_js("""(() => {
                window.__testErrors = [];
                window.addEventListener('error', e => window.__testErrors.push('ERR: ' + e.message));
                window.addEventListener('unhandledrejection', e => window.__testErrors.push('REJ: ' + (e.reason?.message || e.reason)));
            })()""")

            # Attente chargement collection
            for _ in range(40):
                if cdp.eval_js("Boolean(window.data && Array.isArray(window.data.items) && window.data.items.length >= 10)"):
                    break
                time.sleep(0.15)

            # 1. Desktop 1440x900 (Thème Clair "Papier d'archive" puis Sombre "Vitrine de nuit")
            cdp.call('Emulation.setDeviceMetricsOverride', {'width': 1440, 'height': 900, 'deviceScaleFactor': 1, 'mobile': False})
            time.sleep(0.25)

            contrast_report = cdp.eval_js("""(() => {
                function parseRgb(str) {
                    const m = str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
                    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0,0,0];
                }
                function lum(rgb) {
                    const a = rgb.map(v => {
                        const s = v / 255;
                        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
                    });
                    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
                }
                function ratio(fg, bg) {
                    const l1 = lum(parseRgb(fg)), l2 = lum(parseRgb(bg));
                    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
                }
                const res = {};
                for (const mode of ['dark', 'light']) {
                    if (mode === 'light') document.documentElement.classList.add('light');
                    else document.documentElement.classList.remove('light');
                    const panel = document.querySelector('.panel');
                    const muted = document.querySelector('.muted');
                    const btnP = document.querySelector('button.primary');
                    res[mode] = {
                        text_on_panel: ratio(getComputedStyle(panel).color, getComputedStyle(panel).backgroundColor),
                        muted_on_panel: ratio(getComputedStyle(muted).color, getComputedStyle(panel).backgroundColor),
                        primary_btn: ratio(getComputedStyle(btnP).color, getComputedStyle(btnP).backgroundColor)
                    };
                }
                document.documentElement.classList.add('light');
                return res;
            })()""")
            report['contrast'] = contrast_report
            for m, vals in contrast_report.items():
                for k, rval in vals.items():
                    assert rval >= 4.5, f"Contraste WCAG AA insuffisant ({m}.{k} = {rval})"

            # Vérifier la vitrine Pièce maîtresse + personnalisation IKEA du classeur
            vitrine_soul = cdp.eval_js("""(() => {
                const sp = document.getElementById('heroSpotlight');
                const spVisible = Boolean(sp && !sp.hidden && sp.innerText.trim().length > 5);
                document.getElementById('customizeBinderBtn').click();
                document.querySelector('[data-binder-finish="forest"]').click();
                const inp = document.getElementById('binderTitleInput');
                inp.value = 'Classeur 151 · Atelier';
                inp.dispatchEvent(new Event('input'));
                const appliedTheme = document.documentElement.dataset.binder;
                const appliedTitle = document.getElementById('binderHeroTitle').textContent;
                // Restaurer finition Atelier + titre par défaut pour capture de référence homogène
                document.querySelector('[data-binder-finish="atelier"]').click();
                inp.value = '';
                inp.dispatchEvent(new Event('input'));
                document.getElementById('binderCustomDoneBtn').click();
                return { spVisible, appliedTheme, appliedTitle };
            })()""")
            report['vitrine_soul'] = vitrine_soul
            assert vitrine_soul['spVisible'], "Pièce maîtresse (#heroSpotlight) absente de la Vitrine"
            assert vitrine_soul['appliedTheme'] == 'forest' and vitrine_soul['appliedTitle'] == 'Classeur 151 · Atelier'

            # Capture Desktop Clair (Vitrine)
            shot = cdp.call('Page.captureScreenshot', {'format': 'png'})
            (captures_dir / 'v12_desktop_light_overview.png').write_bytes(base64.b64decode(shot['data']))

            # Navigation Classeur + vérification visuels scellés + 3 modes + doublons + vendues
            binder_checks = cdp.eval_js("""(async () => {
                navigate('collection');
                await new Promise(r => setTimeout(r, 250));
                const cardsCount = document.querySelectorAll('#ownedResults .card').length;
                const sealedImgs = Array.from(document.querySelectorAll('#ownedResults img[data-sealed="1"]')).map(i => ({
                    alt: i.alt,
                    srcPrefix: (i.src || '').slice(0, 30),
                    complete: i.complete,
                    naturalWidth: i.naturalWidth
                }));
                // Test mode Par extension (silhouettes)
                document.querySelector('#colViewModes button[data-colmode="sets"]').click();
                await new Promise(r => setTimeout(r, 150));
                const setCards = document.querySelectorAll('#ownedResults .binder-set-card').length;
                const missingSlots = document.querySelectorAll('#ownedResults .sil-slot:not(.owned)').length;
                // Retour mode pochettes + filtre Doublons
                document.querySelector('#colViewModes button[data-colmode="binder"]').click();
                document.querySelector('#colChips button[data-chip="duplicates"]').click();
                await new Promise(r => setTimeout(r, 120));
                const dupCount = document.querySelectorAll('#ownedResults .card').length;
                document.querySelector('#colChips button[data-chip="all"]').click();
                return { cardsCount, sealedImgs, setCards, missingSlots, dupCount };
            })()""")
            report['binder'] = binder_checks
            assert binder_checks['cardsCount'] == 10, f"Attendu 10 cartes/scellés actifs, trouvé {binder_checks['cardsCount']}"
            assert len(binder_checks['sealedImgs']) == 5, "Les 5 scellés des 5 univers doivent être présents"
            for si in binder_checks['sealedImgs']:
                assert si['complete'] and si['naturalWidth'] > 0, f"Scellé sans visuel valide : {si}"
            assert binder_checks['setCards'] >= 5 and binder_checks['missingSlots'] >= 1
            assert binder_checks['dupCount'] == 2, f"Attendu 2 doublons (Dracaufeu ex + Magicien Sombre), obtenu {binder_checks['dupCount']}"

            shot_col_light = cdp.call('Page.captureScreenshot', {'format': 'png'})
            (captures_dir / 'v12_desktop_light_classeur.png').write_bytes(base64.b64decode(shot_col_light['data']))

            # Test Drawer (Sparkline, Pourquoi cette tendance ?, Marquer vendue) + Multi-Devises
            drawer_currency_checks = cdp.eval_js("""(async () => {
                // Marquer Elsa comme vendue via le bouton drawer
                const elsa = data.items.find(x => x.full_name.includes('Elsa'));
                await openEditor(elsa);
                await new Promise(r => setTimeout(r, 250));
                const explainVisible = document.getElementById('drawerExplainSlot').innerText.includes('POURQUOI CETTE TENDANCE');
                // Ferme drawer et marque vendue via API puis teste le filtre Vendues
                document.getElementById('closeDrawer').click();
                data = await api('mark_sold', elsa.entry_id, 690.0);
                renderAll();
                document.querySelector('#colChips button[data-chip="sold"]').click();
                await new Promise(r => setTimeout(r, 120));
                const soldCardCnt = document.querySelectorAll('#ownedResults .card').length;
                document.querySelector('#colChips button[data-chip="all"]').click();

                // Test multi-devises EUR -> USD -> EUR
                const beforeUsd = document.querySelector('#metrics .metric strong').innerText;
                const sel = document.getElementById('currencySelect');
                sel.value = 'USD';
                sel.dispatchEvent(new Event('change'));
                await new Promise(r => setTimeout(r, 250));
                const inUsd = document.querySelector('#metrics .metric strong').innerText;
                sel.value = 'EUR';
                sel.dispatchEvent(new Event('change'));
                await new Promise(r => setTimeout(r, 200));

                // Test Sparkline sur Dracaufeu ex
                const drac = data.items.find(x => x.full_name.includes('Dracaufeu'));
                await openEditor(drac);
                await new Promise(r => setTimeout(r, 300));
                const hasSparkSvg = Boolean(document.querySelector('#drawerSparklineSlot svg polyline'));
                document.getElementById('closeDrawer').click();

                return { explainVisible, soldCardCnt, realizedTotal: data.realized_total, beforeUsd, inUsd, hasSparkSvg };
            })()""")
            report['drawer_currency'] = drawer_currency_checks
            assert drawer_currency_checks['explainVisible']
            assert drawer_currency_checks['soldCardCnt'] == 1
            assert drawer_currency_checks['realizedTotal'] == 310.0
            assert '$' in drawer_currency_checks['inUsd'] and '€' in drawer_currency_checks['beforeUsd']
            assert drawer_currency_checks['hasSparkSvg']

            # Test Marché & Fiabilité (dark theme capture, sans toast résiduel)
            cdp.eval_js("document.getElementById('toast').hidden = true; document.documentElement.classList.remove('light'); navigate('analysis');")
            time.sleep(0.35)
            shot_dark_market = cdp.call('Page.captureScreenshot', {'format': 'png'})
            (captures_dir / 'v12_desktop_dark_marche.png').write_bytes(base64.b64decode(shot_dark_market['data']))

            # 2. Scénario Mobile 390x844 et 375x812 (Vitrine + Classeur + Réglages, thème clair et sombre)
            mobile_report = {}
            for vw, vh in ((390, 844), (375, 812)):
                cdp.call('Emulation.setDeviceMetricsOverride', {'width': vw, 'height': vh, 'deviceScaleFactor': 2, 'mobile': True})
                time.sleep(0.2)
                if vw == 390:
                    cdp.eval_js("document.documentElement.classList.add('light');")
                else:
                    cdp.eval_js("document.documentElement.classList.remove('light');")
                m_res = cdp.eval_js("""(async () => {
                    const out = { tabs: document.querySelectorAll('aside nav button').length, overflow: {}, minBtnH: 999, inputMinFont: 999 };
                    for (const v of ['overview', 'collection', 'analysis', 'settings', 'search', 'editions', 'grading']) {
                        navigate(v);
                        await new Promise(r => setTimeout(r, 120));
                        out.overflow[v] = document.documentElement.scrollWidth <= window.innerWidth;
                    }
                    document.querySelectorAll('aside nav button, header button').forEach(b => {
                        const r = b.getBoundingClientRect();
                        if (r.width > 0 && r.height > 0) out.minBtnH = Math.min(out.minBtnH, r.height);
                    });
                    document.querySelectorAll('input, select').forEach(inp => {
                        const cs = getComputedStyle(inp);
                        if (cs.display !== 'none') out.inputMinFont = Math.min(out.inputMinFont, parseFloat(cs.fontSize));
                    });
                    navigate('overview');
                    await new Promise(r => setTimeout(r, 150));
                    return out;
                })()""")
                mobile_report[f'{vw}x{vh}'] = m_res
                assert m_res['tabs'] == 5, f"Attendu 5 onglets dans la nav, trouvé {m_res['tabs']}"
                assert all(m_res['overflow'].values()), f"Overflow horizontal {vw}x{vh} : {m_res['overflow']}"
                assert m_res['minBtnH'] >= 44, f"Cible tactile < 44px ({m_res['minBtnH']}px) sur {vw}x{vh}"
                assert m_res['inputMinFont'] >= 16, f"Input < 16px ({m_res['inputMinFont']}px) sur {vw}x{vh}"

                shot_m = cdp.call('Page.captureScreenshot', {'format': 'png'})
                theme_tag = 'light' if vw == 390 else 'dark'
                (captures_dir / f'v12_mobile_{vw}_{theme_tag}.png').write_bytes(base64.b64decode(shot_m['data']))

            report['mobile'] = mobile_report
            js_errs = cdp.eval_js("window.__testErrors")
            report['js_errors'] = js_errs
            assert not js_errs, f"Erreurs JS détectées : {js_errs}"

            print(json.dumps(report, ensure_ascii=False, indent=2))
            print("RECETTE V12 E2E 5 UNIVERS + UI/UX MOBILE : 100% PASS")
        finally:
            if cdp:
                cdp.close()
            try:
                proc.terminate()
                proc.wait(timeout=3)
            except Exception:
                pass


if __name__ == '__main__':
    run_recette()
