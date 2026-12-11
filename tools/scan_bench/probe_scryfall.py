# -*- coding: utf-8 -*-
# Teste les requetes Scryfall exactes du pipeline pour Ragavan
import asyncio, subprocess

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async () => {
  const getJson = async url => {
    try { const r = await fetch(url, { headers: { 'Accept': 'application/json' } }); return r.ok ? await r.json() : { err: r.status }; }
    catch (e) { return { exc: String(e).slice(0, 80) }; }
  };
  const out = {};
  const q1 = 'Ragavan Nimble Pilferer cn:138';
  const d1 = await getJson('https://api.scryfall.com/cards/search?q=' + encodeURIComponent(q1) + '&include_multilingual=true&unique=prints');
  out.cn138 = {
    total: d1 && d1.total_cards != null ? d1.total_cards : ('err:' + JSON.stringify(d1).slice(0, 90)),
    rows: ((d1 && d1.data) || []).slice(0, 6).map(c => c.name + ' #' + c.collector_number + ' [' + c.set + '] lang=' + c.lang + ' pn=' + (c.printed_name || ''))
  };
  const q2 = 'Ragavan, Nimble Pilferer cn:138';
  const d2 = await getJson('https://api.scryfall.com/cards/search?q=' + encodeURIComponent(q2) + '&include_multilingual=true&unique=prints');
  out.cn138_virgule = {
    total: d2 && d2.total_cards != null ? d2.total_cards : ('err:' + JSON.stringify(d2).slice(0, 90)),
    rows: ((d2 && d2.data) || []).slice(0, 4).map(c => c.name + ' #' + c.collector_number + ' lang=' + c.lang)
  };
  return out;
}"""

async def main():
    out0 = sh('shell', 'cat /proc/net/unix'); sock = None
    for line in out0.splitlines():
        if 'webview_devtools_remote' in line: sock = line.rsplit(' ', 1)[-1].lstrip('@')
    sh('forward', 'tcp:9222', 'localabstract:%s' % sock)
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        br = await p.chromium.connect_over_cdp('http://localhost:9222')
        page = None
        for ctx in br.contexts:
            for pg in ctx.pages:
                if 'localhost' in (pg.url or ''): page = pg
        page = page or br.contexts[0].pages[0]
        await page.evaluate("""() => { for (const x of document.querySelectorAll('button')) { if ((x.textContent||'').includes('Passer pour')) { x.click(); return; } } }""")
        r = await asyncio.wait_for(page.evaluate(JS), timeout=60)
        for k, v in r.items():
            print('==', k, '| total:', v.get('total'))
            for row in v.get('rows', []): print('   ', row)
        try:
            await br.close()
        except Exception:
            pass

asyncio.run(main())
