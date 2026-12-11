# -*- coding: utf-8 -*-
# Sonde migration legacy thumbs : seed localStorage, reload (nouvelle session), verification migration complete
import asyncio, subprocess

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

SEED = r"""() => {
  localStorage.setItem('tcg_quant_scan_thumbs_v1', JSON.stringify({ '99992': 'bGVnYWN5', '99994': 'c2VlZA==' }));
  return true;
}"""

CHECK = r"""async () => {
  const out = {};
  const api = window.pywebview.api;
  out.legacy_read = await api.get_scan_thumb(99992);
  out.legacy_read2 = await api.get_scan_thumb(99994);
  out.legacy_key_after = localStorage.getItem('tcg_quant_scan_thumbs_v1');
  out.idb_keys = await new Promise(resolve => {
    try {
      const req = window.indexedDB.open('tcg_quant_thumbs_v1', 1);
      req.onsuccess = () => {
        const rq = req.result.transaction('thumbs', 'readonly').objectStore('thumbs').getAllKeys();
        rq.onsuccess = () => resolve(rq.result.map(String));
        rq.onerror = () => resolve(['err-keys']);
      };
      req.onerror = () => resolve(['err-open']);
    } catch (e) { resolve(['exc-open']); }
  });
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
        await page.evaluate(SEED)
        await page.reload()
        await asyncio.sleep(9)
        r = await asyncio.wait_for(page.evaluate(CHECK), timeout=45)
        ok = (r.get('legacy_read') == 'bGVnYWN5' and r.get('legacy_read2') == 'c2VlZA=='
              and r.get('legacy_key_after') is None
              and '99992' in (r.get('idb_keys') or []) and '99994' in (r.get('idb_keys') or []))
        print('legacy_read:', repr(r.get('legacy_read')), '| legacy_read2:', repr(r.get('legacy_read2')))
        print('legacy_key_after:', repr(r.get('legacy_key_after')))
        print('idb_keys:', r.get('idb_keys'))
        print('VERDICT MIGRATION:', 'OK' if ok else 'KO')
        try:
            await br.close()
        except Exception:
            pass

asyncio.run(main())
