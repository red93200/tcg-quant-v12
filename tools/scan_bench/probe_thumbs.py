# -*- coding: utf-8 -*-
# Sonde round-trip miniatures IndexedDB : ecriture/lecture, prefixe dataURL, migration legacy localStorage
import asyncio, subprocess

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async () => {
  const out = {};
  const api = window.pywebview.api;
  // 1. round-trip simple
  await api.save_scan_thumb(99991, 'dGVzdA==');
  out.roundtrip = await api.get_scan_thumb(99991);
  // 2. prefixe dataURL retire
  await api.save_scan_thumb(99993, 'data:image/jpeg;base64,cHJlZml4');
  out.prefixed = await api.get_scan_thumb(99993);
  // 3. migration legacy : on seed l ancien format localStorage puis on lit
  localStorage.setItem('tcg_quant_scan_thumbs_v1', JSON.stringify({ '99992': 'bGVnYWN5' }));
  out.legacy_read = await api.get_scan_thumb(99992);
  out.legacy_key_after = localStorage.getItem('tcg_quant_scan_thumbs_v1');
  // 4. verification directe IndexedDB
  out.idb_keys = await new Promise(resolve => {
    try {
      const req = window.indexedDB.open('tcg_quant_thumbs_v1', 1);
      req.onsuccess = () => {
        try {
          const rq = req.result.transaction('thumbs', 'readonly').objectStore('thumbs').getAllKeys();
          rq.onsuccess = () => resolve(rq.result.map(String).slice(-6));
          rq.onerror = () => resolve(['err-keys']);
        } catch (e) { resolve(['exc:' + String(e).slice(0, 60)]); }
      };
      req.onerror = () => resolve(['err-open']);
    } catch (e) { resolve(['exc-open']); }
  });
  // 5. entree absente
  out.missing = await api.get_scan_thumb(99999);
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
        r = await asyncio.wait_for(page.evaluate(JS), timeout=45)
        ok = True
        exp = {'roundtrip': 'dGVzdA==', 'prefixed': 'cHJlZml4', 'legacy_read': 'bGVnYWN5', 'missing': None}
        for k, v in exp.items():
            got = r.get(k, '<absent>')
            status = 'OK ' if got == v else 'KO '
            if got != v: ok = False
            print('%s%s: %r (attendu %r)' % (status, k, got, v))
        print('legacy_key_after:', repr(r.get('legacy_key_after')), '(attendu None apres migration)')
        print('idb_keys:', r.get('idb_keys'))
        print('VERDICT:', 'OK' if ok and r.get('legacy_key_after') is None else 'A VERIFIER')
        try:
            await br.close()
        except Exception:
            pass

asyncio.run(main())
