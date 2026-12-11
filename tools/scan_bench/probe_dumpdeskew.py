# -*- coding: utf-8 -*-
# Dump l'image deskewee pour inspection visuelle
import asyncio, base64, os, subprocess, sys

BENCH = r'C:\Users\Parents Serri\Desktop\TCG_Analyzer\audit_mobile\bench'
OUT = r'C:\Users\Parents Serri\AppData\Local\Temp\deskewed_ring.jpg'
OUT_ORIG = r'C:\Users\Parents Serri\AppData\Local\Temp\orig_ring.jpg'

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async ({b64, mime}) => {
  const dataUrl = 'data:' + mime + ';base64,' + b64;
  const dk = await window.TCGGrading.deskewForScan(dataUrl, 'Pokemon');
  if (!dk || !dk.deskewed) return { deskewed: false };
  return { deskewed: true, url: dk.dataUrl.slice(0, 2000000), conf: dk.confidence, method: dk.method };
}"""

async def main():
    path = os.path.join(BENCH, sys.argv[1] if len(sys.argv) > 1 else 'mtg_ltr_246_fr.jpg')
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
        b64 = base64.b64encode(open(path, 'rb').read()).decode()
        open(OUT_ORIG, 'wb').write(open(path, 'rb').read())
        mime = 'image/jpeg'
        r = await asyncio.wait_for(page.evaluate(JS, {'b64': b64, 'mime': mime}), timeout=90)
        if r.get('deskewed'):
            data = r['url'].split(',', 1)[1]
            open(OUT, 'wb').write(base64.b64decode(data))
            print('deskewed image sauvegardee:', OUT, '| conf:', r.get('conf'), '| method:', r.get('method'))
        else:
            print('pas de deskew')
        try:
            await br.close()
        except Exception:
            pass

asyncio.run(main())
