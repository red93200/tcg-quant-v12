import json
import os
import pathlib
import sys
import tempfile
import time
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright
from tcg_bridge import ApiBridge
from tcg_server import build_html_ui, start_local_server


def launch_chromium(playwright):
    chromium_path = os.environ.get('CHROMIUM_PATH')
    kwargs = {'headless': True, 'args': ['--no-sandbox']}
    if chromium_path:
        kwargs['executable_path'] = chromium_path
    try:
        return playwright.chromium.launch(**kwargs)
    except Exception:
        if chromium_path:
            raise
        for channel in ('msedge', 'chrome'):
            try:
                return playwright.chromium.launch(channel=channel, headless=True, args=['--no-sandbox'])
            except Exception:
                continue
        raise


MOCK_INIT_SCRIPT = '''window.pywebview={api:new Proxy({}, {get:(o,m)=>async (...args)=> {
  if(m==='get_collection')return {items:[],total:0,quantity:0,unpriced:0,coverage:0,cost:0,unrealized:null,paired:0,profiles:[],active_profile_id:'default',state_version:1};
  if(m==='ensure_collection_analysis')return {items:[],total:0,quantity:0,unpriced:0,coverage:0,cost:0,unrealized:null,paired:0,profiles:[],active_profile_id:'default',state_version:1};
  if(m==='get_state_version')return 1;
  if(m==='pokemon_market_status')return {products:0,snapshots:0,scored:0,distinct_days:0,needs_backfill:false,history_ready:false};
  if(m==='start_editions')return 'job-ed';
  if(m==='poll_job')return {done:true,result:{editions:[]},cards:[],states:{}};
  return [];
}})};'''

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
    bridge = ApiBridge(pathlib.Path(td) / 'collection.sqlite3')
    port = start_local_server(bridge, 8939)
    url = f'http://127.0.0.1:{port}'
    results = {}
    try:
        req = urllib.request.Request(
            url + '/api/get_collection',
            data=b'{"args":[]}',
            headers={'Content-Type': 'application/json', 'Origin': url},
            method='POST'
        )
        with urllib.request.urlopen(req, timeout=2) as r:
            results['http_without_token'] = r.status
    except urllib.error.HTTPError as exc:
        results['http_without_token'] = exc.code
    assert results['http_without_token'] == 403

    token = bridge._http_session_token
    req = urllib.request.Request(
        url + '/api/get_collection',
        data=b'{"args":[]}',
        headers={'Content-Type': 'application/json', 'X-TCG-Token': token, 'Origin': url},
        method='POST'
    )
    with urllib.request.urlopen(req, timeout=3) as resp:
        results['http_token_valid'] = resp.status
    assert results['http_token_valid'] == 200

    with sync_playwright() as p:
        browser = launch_chromium(p)
        fake = pathlib.Path(td) / 'browser_test.html'
        fake.write_text(build_html_ui('test', False), encoding='utf-8')
        html_content = fake.read_text('utf-8')

        # 1. Scénario Desktop (1440x900)
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.add_init_script(MOCK_INIT_SCRIPT)
        page.set_content(html_content, wait_until='domcontentloaded', timeout=15000)
        page.wait_for_timeout(1200)

        results['title'] = page.title()
        results['analysis_before_click'] = page.locator('[data-view="analysis"]').is_visible()
        page.locator('button[data-page="analysis"]').click()
        page.wait_for_timeout(300)
        results['analysis_after_click'] = page.locator('[data-view="analysis"]').is_visible()
        results['scan_callback'] = page.evaluate("typeof document.getElementById('marketRun').onclick === 'function'")
        results['tiers'] = page.locator('#marketTier option').evaluate_all('(nodes)=>nodes.map(n=>n.value)')
        page.locator('#marketLimit').select_option('50')
        page.evaluate("""() => {
            lastMarketCandidates = [];
            const gains=[10,30,50,75];
            let idx=0;
            for(let cat=0;cat<4;cat++) for(let i=0;i<50;i++){
              idx++;
              lastMarketCandidates.push({identity:'id-'+idx,card:{full_name:'Test '+idx,set_name:'Série test',card_num:String(idx),product_kind:'card',img:''},current_eur:9.2,current:9.2,
                potential_1y:gains[cat],potential_6m:gains[cat]*.5,potential_2y:gains[cat]*1.5,
                is_forecast_eligible:true,analysis_quality:'historique',history_days:400});
            }
            filterAndRenderMarketResults();
        }""")
        results['top50_headings'] = page.locator('#marketResults h2').all_text_contents()
        results['top50_cards'] = page.locator('#marketResults .card').count()
        assert results['top50_headings'] == ['Exceptionnel — TOP 50/50', 'Fort — TOP 50/50', 'Moyen — TOP 50/50', 'Faible — TOP 50/50']
        assert results['top50_cards'] == 200
        results['js_errors'] = errors[:10]
        for label in ('collection', 'analysis', 'settings'):
            page.locator(f'aside nav button[data-page="{label}"]').click()
            page.wait_for_timeout(120)
            results['navigation_' + label] = page.locator(f'[data-view="{label}"]').is_visible()
        for sub_go in ('search', 'editions', 'grading'):
            page.evaluate(f"navigate('{sub_go}')")
            page.wait_for_timeout(120)
            results['navigation_' + sub_go] = page.locator(f'[data-view="{sub_go}"]').is_visible()
        page.close()

        # 2. Scénario Mobile iPhone / Android (390x844)
        mpage = browser.new_page(viewport={'width': 390, 'height': 844})
        mobile_errors = []
        mpage.on('pageerror', lambda e: mobile_errors.append(str(e)))
        mpage.on('console', lambda m: mobile_errors.append(m.text) if m.type == 'error' else None)
        mpage.add_init_script(MOCK_INIT_SCRIPT)
        mpage.set_content(html_content, wait_until='domcontentloaded', timeout=15000)
        mpage.wait_for_timeout(1000)

        overflow_by_tab = {}
        for tab in ('overview', 'collection', 'analysis', 'settings'):
            mpage.locator(f'aside nav button[data-page="{tab}"]').click()
            mpage.wait_for_timeout(120)
            overflow_by_tab[tab] = mpage.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
        for sub_tab in ('search', 'editions', 'grading'):
            mpage.evaluate(f"navigate('{sub_tab}')")
            mpage.wait_for_timeout(120)
            overflow_by_tab[sub_tab] = mpage.evaluate('document.documentElement.scrollWidth <= window.innerWidth')

        mpage.locator('#headerSettingsBtn').click()
        mpage.wait_for_timeout(150)
        results['mobile_settings_accessible'] = (
            mpage.locator('[data-view="settings"]').is_visible()
            and mpage.locator('#exportJsonBtn').is_visible()
        )
        overflow_by_tab['settings'] = mpage.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
        results['mobile_overflow_ok_by_tab'] = overflow_by_tab
        results['mobile_no_horizontal_overflow'] = all(overflow_by_tab.values())
        results['mobile_js_errors'] = mobile_errors[:10]
        mpage.close()
        browser.close()

    print(json.dumps(results, ensure_ascii=False, indent=2))
    assert results['analysis_after_click'] and results['scan_callback']
    assert set(results['tiers']) == {'', 'Faible', 'Moyen', 'Fort', 'Exceptionnel'}
    assert not results['js_errors']
    assert all(results['navigation_' + n] for n in ('collection', 'analysis', 'settings', 'search', 'editions', 'grading'))
    assert results['mobile_settings_accessible']
    assert results['mobile_no_horizontal_overflow']
    assert not results['mobile_js_errors']
