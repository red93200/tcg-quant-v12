"""
Tests automatisés B4 — Mode Enfant (tcg_kid.js) & Illustrations Scellés (tcg_sealed.js) — TCG Quant V12.
Exécution : python -B tests/test_kid_sealed.py
"""
import base64
import json
import os
import pathlib
import re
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


def run_tests():
    browser_exe = find_browser_executable()
    captures_dir = ROOT / 'docs' / 'captures'
    captures_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        td_path = pathlib.Path(td)
        bridge = ApiBridge(td_path / 'collection.sqlite3')

        # Ajoute une carte + un scellé au profil par défaut
        bridge.save_collection_card({
            'full_name': "Coffret Dresseur d'Élite (ETB) Écarlate et Violet - 151",
            'tcg': 'Pokemon',
            'set_name': 'Écarlate et Violet - 151',
            'card_num': 'Scellé',
            'product_kind': 'sealed',
            'condition': 'Scellé',
            'quantity': 1,
            'price': 95.0,
            'unit_cost': 55.0
        })

        # Crée un profil Enfant sécurisé par code parent '2580'
        snap_kid = bridge.create_profile('Album de Léo', '★', 'kid', '2580')
        kid_pid = snap_kid['active_profile_id']
        bridge.save_collection_card({
            'full_name': 'Pikachu',
            'tcg': 'Pokemon',
            'set_name': '151',
            'card_num': '025/165',
            'rarity': 'Commune',
            'language': 'fr',
            'finish': 'holo',
            'quantity': 2,
            'price': 12.0,
            'unit_cost': 5.0
        })
        bridge.save_collection_card({
            'full_name': 'Display 24 Boosters Premier Chapitre',
            'tcg': 'Lorcana',
            'set_name': 'Premier Chapitre',
            'card_num': 'Scellé',
            'product_kind': 'sealed',
            'condition': 'Scellé',
            'quantity': 1,
            'price': 140.0
        })
        # Revenir sur default au départ pour tester aussi le passage vers kid puis la sortie
        bridge.switch_profile('default', parent_pin='2580')

        srv_port = start_local_server(bridge, port=0)
        app_url = f'http://127.0.0.1:{srv_port}'

        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            dbg_port = s.getsockname()[1]

        user_data = td_path / 'chrome_kid_sealed'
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
        try:
            ws_url = None
            for _ in range(40):
                try:
                    with urllib.request.urlopen(f'http://127.0.0.1:{dbg_port}/json', timeout=1) as r:
                        targets = json.loads(r.read().decode('utf-8'))
                    page_targets = [t for t in targets if t.get('type') == 'page' and t.get('webSocketDebuggerUrl')]
                    if page_targets:
                        ws_url = page_targets[0]['webSocketDebuggerUrl']
                        break
                except Exception:
                    time.sleep(0.15)
            assert ws_url, 'WebSocket CDP introuvable'

            cdp = MiniCDP(ws_url)
            cdp.call('Runtime.enable')
            cdp.call('Emulation.setDeviceMetricsOverride', {
                'width': 390, 'height': 844, 'deviceScaleFactor': 2, 'mobile': True
            })

            # Attente de window.init & chargement
            ready = False
            for _ in range(30):
                ready = cdp.eval_js("Boolean(window.TCGSealed && window.TCGKid && document.getElementById('profileSelect'))")
                if ready:
                    break
                time.sleep(0.2)
            assert ready, 'TCGSealed / TCGKid non chargés dans la page'

            # 1. Test TCGSealed.kindOf et SVG pour 12 produits réels FR/EN des 5 univers
            sealed_res = cdp.eval_js("""(() => {
                const samples = [
                    {full_name: "Coffret Dresseur d'Élite (ETB) Écarlate et Violet 151", set_name: "SV3.5 151", tcg: "Pokemon", expected: "etb"},
                    {full_name: "Elite Trainer Box Surging Sparks", set_name: "Surging Sparks", tcg: "Pokemon", expected: "etb"},
                    {full_name: "Display 36 Boosters Évolution Céleste", set_name: "Évolution Céleste", tcg: "Pokemon", expected: "display"},
                    {full_name: "Booster Box Awakening of the New Era OP-05", set_name: "OP-05", tcg: "One Piece", expected: "display"},
                    {full_name: "Boîte de 24 Boosters Le Premier Chapitre", set_name: "Chapitre 1", tcg: "Lorcana", expected: "display"},
                    {full_name: "Booster sous blister Mascarade Crépusculaire", set_name: "SV06", tcg: "Pokemon", expected: "booster"},
                    {full_name: "Tripack 3 Boosters Couronne Stellaire", set_name: "SV07", tcg: "Pokemon", expected: "booster"},
                    {full_name: "Pokébox Dracaufeu ex Métal", set_name: "2024", tcg: "Pokemon", expected: "tin"},
                    {full_name: "25th Anniversary Tin Dueling Mirrors", set_name: "MP24", tcg: "Yu-Gi-Oh!", expected: "tin"},
                    {full_name: "Starter Deck Commander Eldrazi Incursion", set_name: "MH3", tcg: "MTG", expected: "deck"},
                    {full_name: "Coffret Ultra Premium (UPC) Célébrations avec un nom extrêmement long pour tester la troncature sans débordement", set_name: "Célébrations", tcg: "Pokemon", expected: "box"},
                    {full_name: "Bundle Collector Horizons du Modern 3", set_name: "MH3", tcg: "MTG", expected: "box"}
                ];
                return samples.map(s => {
                    const kind = TCGSealed.kindOf(s);
                    const uri = TCGSealed.svg(s);
                    const xml = decodeURIComponent(uri.split(',')[1] || '');
                    return {
                        name: s.full_name,
                        expected: s.expected,
                        got: kind,
                        isDataSvg: uri.startsWith('data:image/svg+xml;utf8,'),
                        hasSvgRoot: xml.includes('<svg') && xml.includes('</svg>'),
                        hasBannedBrand: /\\b(PSA|BGS|CGC|PCA)\\b/i.test(xml),
                        svgUri: uri
                    };
                });
            })()""")
            assert len(sealed_res) == 12
            for r in sealed_res:
                assert r['got'] == r['expected'], f"kindOf erroné pour {r['name']}: attendu {r['expected']}, obtenu {r['got']}"
                assert r['isDataSvg'] and r['hasSvgRoot'], f"SVG invalide pour {r['name']}"
                assert not r['hasBannedBrand'], f"Marque interdite dans SVG {r['name']}"
            print("PASS B4.1 TCGSealed.kindOf + SVG sur 12 produits FR/EN des 5 univers")

            # 2. Test installFallback sur <img> cassé/vide + capture grille de scellés
            fallback_ok = cdp.eval_js("""(async () => {
                const box = document.createElement('div');
                box.id = 'testSealedGrid';
                box.style.cssText = 'position:fixed;inset:0;z-index:900;background:#F3ECDD;padding:16px;display:grid;grid-template-columns:1fr 1fr;gap:12px;overflow:auto';
                const names = [
                    {full_name:"Coffret Dresseur d'Élite 151", set_name:"SV3.5", tcg:"Pokemon"},
                    {full_name:"Display Booster Box OP-05", set_name:"OP-05", tcg:"One Piece"},
                    {full_name:"Boîte de boosters Premier Chapitre", set_name:"Chapitre 1", tcg:"Lorcana"},
                    {full_name:"Bundle Collector MH3", set_name:"MH3", tcg:"MTG"}
                ];
                box.innerHTML = names.map(n =>
                    `<div style="background:#FBF7EE;border:1.5px solid #D9CFBA;border-radius:14px;padding:8px">
                       <img data-sealed="1" data-name="${n.full_name}" data-set="${n.set_name}" data-tcg="${n.tcg}" style="width:100%;height:auto;display:block" alt="${n.full_name}">
                     </div>`
                ).join('');
                document.body.appendChild(box);
                await new Promise(r => setTimeout(r, 120));
                const imgs = Array.from(box.querySelectorAll('img'));
                const ok = imgs.every(i => i.src.startsWith('data:image/svg+xml') && i.dataset.sealedFallbackApplied === '1');
                return ok;
            })()""")
            assert fallback_ok, 'installFallback n’a pas remplacé les <img> scellés vides'
            shot_sealed = cdp.call('Page.captureScreenshot', {'format': 'png'})
            (captures_dir / 'sealed_grid_v12.png').write_bytes(base64.b64decode(shot_sealed['data']))
            cdp.eval_js("document.getElementById('testSealedGrid')?.remove()")
            print("PASS B4.2 TCGSealed.installFallback + capture docs/captures/sealed_grid_v12.png")

            # 3. Bascule vers le profil Enfant et vérification stricte (3 onglets, zéro prix/lien/export, mobile 390x844)
            kid_state = cdp.eval_js(f"""(async () => {{
                data = await api('switch_profile', '{kid_pid}', '', '');
                syncProfileBar(data);
                await new Promise(r => setTimeout(r, 100));
                const app = document.getElementById('kidApp');
                const tabs = Array.from(app.querySelectorAll('.kid-tabbar button')).map(b => b.innerText.trim());
                const html = app.innerHTML;
                const txt = app.innerText;
                const extLinks = app.querySelectorAll('a[href^="http"]').length;
                const minTarget = Math.min(...Array.from(app.querySelectorAll('button')).map(b => b.getBoundingClientRect().height));
                const overflowOk = document.documentElement.scrollWidth <= window.innerWidth;
                return {{
                    hasKidApp: Boolean(app),
                    bodyHasClass: document.body.classList.contains('kid-mode'),
                    mainInert: document.querySelector('main')?.hasAttribute('inert'),
                    tabs,
                    extLinks,
                    hasEuroSymbol: html.includes('€') || txt.includes('€'),
                    hasDollarSymbol: txt.includes('$'),
                    hasPoundSymbol: txt.includes('£'),
                    hasCurrencyWord: /\\b(EUR|USD|GBP|CHF)\\b/.test(txt),
                    hasForbiddenWords: /\\b(prix|cote|cotes|tendance|tendances|exporter|sauvegarde|réglages)\\b/i.test(txt),
                    minTarget,
                    overflowOk
                }};
            }})()""")
            assert kid_state['hasKidApp'] and kid_state['bodyHasClass'] and kid_state['mainInert']
            assert kid_state['tabs'] == ['Album', 'Scanner', 'Chercher'], f"Onglets attendus [Album, Scanner, Chercher], obtenu {kid_state['tabs']}"
            assert kid_state['extLinks'] == 0
            assert not kid_state['hasEuroSymbol'] and not kid_state['hasDollarSymbol'] and not kid_state['hasPoundSymbol']
            assert not kid_state['hasCurrencyWord'] and not kid_state['hasForbiddenWords'], f"Contenu interdit trouvé: {kid_state}"
            assert kid_state['minTarget'] >= 44, f"Cible tactile trop petite: {kid_state['minTarget']}px"
            assert kid_state['overflowOk'], 'Débordement horizontal détecté sur 390x844 en mode enfant'

            # Capture mode enfant sombre et clair
            shot_kid_dark = cdp.call('Page.captureScreenshot', {'format': 'png'})
            (captures_dir / 'kid_album_dark_390.png').write_bytes(base64.b64decode(shot_kid_dark['data']))
            cdp.eval_js("document.documentElement.classList.add('light')")
            time.sleep(0.1)
            shot_kid_light = cdp.call('Page.captureScreenshot', {'format': 'png'})
            (captures_dir / 'kid_album_light_390.png').write_bytes(base64.b64decode(shot_kid_light['data']))
            cdp.eval_js("document.documentElement.classList.remove('light')")
            print("PASS B4.3 Mode Enfant (3 onglets, zéro prix/devise/lien, inert, mobile 390x844, captures PNG)")

            # 4. Vérification impossibilité de quitter le mode enfant sans code parent + sortie valide avec '2580'
            exit_res = cdp.eval_js("""(async () => {
                let blockedNoPin = false;
                try {
                    await api('switch_profile', 'default', '', '');
                } catch (e) {
                    blockedNoPin = String(e.message || e).includes('PARENT_PIN_REQUIRED');
                }
                let blockedWrongPin = false;
                try {
                    await api('switch_profile', 'default', '', '9999');
                } catch (e) {
                    blockedWrongPin = String(e.message || e).includes('incorrect');
                }
                data = await api('switch_profile', 'default', '', '2580');
                syncProfileBar(data);
                await new Promise(r => setTimeout(r, 80));
                return {
                    blockedNoPin,
                    blockedWrongPin,
                    exitedCleanly: !document.getElementById('kidApp') && !document.body.classList.contains('kid-mode') && !document.querySelector('main')?.hasAttribute('inert'),
                    activeId: data.active_profile_id
                };
            })()""")
            assert exit_res['blockedNoPin'] and exit_res['blockedWrongPin']
            assert exit_res['exitedCleanly'] and exit_res['activeId'] == 'default'
            print("PASS B4.4 Garde code parent à la sortie + nettoyage complet DOM")
            print("ALL B4 TESTS PASSED!")
        finally:
            if cdp:
                cdp.close()
            try:
                proc.terminate()
                proc.wait(timeout=3)
            except Exception:
                pass


if __name__ == '__main__':
    run_tests()
