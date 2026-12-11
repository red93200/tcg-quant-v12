# -*- coding: utf-8 -*-
# Sonde zonage : injecte une carte du banc et capture window.__zoneDbg + details de scan
import asyncio, base64, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
BENCH = r'C:\Users\Parents Serri\Desktop\TCG_Analyzer\audit_mobile\bench'

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async ({b64, mime}) => {
  const dataUrl = 'data:' + mime + ';base64,' + b64;
  try { JSON.parse(window.TCGAndroidBridge.recognizeTextBase64(dataUrl)); } catch (e) {}
  let best = null, err = null;
  try { best = await window.TCGScan.identifyFromImage(dataUrl, '', 'file', {silentSheet: true}); } catch (e) { err = String(e).slice(0, 160); }
  const sd = (window.TCGScan.getState().lastScanDetails) || {};
  return {
    err,
    best: best ? {name: best.full_name, num: best.card_num, set: best.set_name} : null,
    mode: sd.identification_mode, nums: sd.detected_numbers, codes: sd.detected_codes,
    zd: window.__zoneDbg || null,
    evalDbg: window.__evalDbg || null,
    connDbg: window.__mtgConnDbg || null,
    sec1Dbg: window.__secours1Dbg || null,
    roiDbg: window.__roiDbg || null,
    zd2: window.__zoneDbg2 || null,
    pd: window.__parsedDbg || null,
    cands: (window.TCGScan.getState().candidates || []).slice(0, 4).map(c => (c.full_name || '') + ' #' + (c.card_num || '') + ' [' + (c.set_name || '') + ']')
  };
}"""

async def main():
    target = sys.argv[1] if len(sys.argv) > 1 else 'ring_fr'
    files = {
        'ring_fr': 'mtg_anneau_unique_fr.jpg',
        'ragavan': 'mtg_ragavan.jpg',
    }
    fname = files.get(target, target)
    path = os.path.join(BENCH, fname)
    if not os.path.exists(path):
        print('fichiers dispo:', [f for f in os.listdir(BENCH) if 'mtg' in f.lower()][:8]); return
    out = sh('shell', 'cat /proc/net/unix'); sock = None
    for line in out.splitlines():
        if 'webview_devtools_remote' in line: sock = line.rsplit(' ', 1)[-1].lstrip('@')
    sh('forward', 'tcp:9222', 'localabstract:%s' % sock)
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp('http://localhost:9222')
        page = None
        for ctx in b.contexts:
            for pg in ctx.pages:
                if 'localhost' in (pg.url or ''): page = pg
        page = page or b.contexts[0].pages[0]
        await page.evaluate("""() => { for (const x of document.querySelectorAll('button')) { if ((x.textContent||'').includes('Passer pour')) { x.click(); return; } } }""")
        b64 = base64.b64encode(open(path, 'rb').read()).decode()
        mime = 'image/webp' if path.endswith('.webp') else 'image/jpeg'
        r = await asyncio.wait_for(page.evaluate(JS, {'b64': b64, 'mime': mime}), timeout=90)
        print('best:', r.get('best'), '| mode:', r.get('mode'))
        print('nums:', r.get('nums'), '| codes:', r.get('codes'))
        print('cands:', json.dumps(r.get('cands'), ensure_ascii=False)[:260])
        print('CONN:', r.get('connDbg'))
        print('SEC1:', r.get('sec1Dbg'))
        for ev in (r.get('evalDbg') or []):
            print('  EV sc=%s strong=%s vis=%s frac=%s head=%s | %s #%s [%s] %s %s' % (ev.get('sc'), ev.get('strong'), ev.get('vis'), ev.get('frac'), ev.get('head'), ev.get('n'), ev.get('num'), ev.get('set'), ev.get('prov'), ev.get('lang')))
        for rd in (r.get('roiDbg') or []):
            print('ROI %s/%s ok=%s nlines=%s stop=%s head=%s' % (rd.get('mode'), rd.get('zone'), rd.get('ok'), rd.get('nlines'), rd.get('stop'), (rd.get('rawHead') or '')[:60]))
            for fl in (rd.get('firstLines') or [])[:4]:
                print('     |', fl)
        pd = r.get('pd')
        print('PARSED cn:', pd.get('cn') if pd else None, '| sc:', pd.get('sc') if pd else None, '| fr:', pd.get('fr') if pd else None, '| uni:', pd.get('uni') if pd else None)
        zd2 = r.get('zd2')
        if zd2:
            print('--- blocs finaux bottom (apres passes ROI):')
            for b in zd2['blocks']:
                if b['z'] == 'bottom':
                    print('  y=%.3f w=%d | %s' % (b['y'], b['w'], b['t']))
        zd = r.get('zd')
        if not zd:
            print('PAS DE __zoneDbg — la branche zoning n a pas tourne !')
        else:
            print('box:', json.dumps(zd['box']))
            print('--- blocs avec wRel=0 (synthetiques) ou texte footer:')
            for i, pre in enumerate(zd['pre']):
                post = zd['post'][i] if i < len(zd['post']) else {}
                if pre['w'] == 0 or pre['z'] == 'bottom' or post.get('z') == 'bottom' or 'O2' in pre['t'] or '246' in pre['t'] or '303' in pre['t'] or '138' in pre['t']:
                    print('  [%s] y=%.3f w=%d | pre=%s -> post=%s | %s' % (i, pre['y'], pre['w'], pre['z'] or '?', post.get('z') or '?', pre['t']))
        await b.close()

asyncio.run(main())
