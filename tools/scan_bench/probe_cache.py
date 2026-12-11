# -*- coding: utf-8 -*-
# Verifie que le cache API write-through s est reellement rempli pendant les scans du banc
import asyncio, subprocess

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async () => {
  const out = {};
  out.perf_present = !!(window.TCGPerf && typeof window.TCGPerf.cacheGetJson === 'function');
  out.api_cache_count = await new Promise(resolve => {
    try {
      const req = window.indexedDB.open('tcg_quant_perf_v1', 1);
      req.onsuccess = () => {
        try {
          if (!req.result.objectStoreNames.contains('api_cache')) { resolve('no-store'); return; }
          const rq = req.result.transaction('api_cache', 'readonly').objectStore('api_cache').count();
          rq.onsuccess = () => resolve(rq.result);
          rq.onerror = () => resolve('err');
        } catch (e) { resolve('exc'); }
      };
      req.onerror = () => resolve('err-open');
    } catch (e) { resolve('exc-open'); }
  });
  // round-trip direct
  if (out.perf_present) {
    await window.TCGPerf.cachePutJson('https://test.local/x', { a: 1 });
    const hit = await window.TCGPerf.cacheGetJson('https://test.local/x', 600000);
    out.roundtrip = hit && hit.a === 1 ? 'OK' : 'KO:' + JSON.stringify(hit);
    // clone-safety : muter le hit ne doit pas affecter le cache
    if (hit) hit.a = 999;
    const hit2 = await window.TCGPerf.cacheGetJson('https://test.local/x', 600000);
    out.clone_safe = hit2 && hit2.a === 1 ? 'OK' : 'KO:' + JSON.stringify(hit2);
  }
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
        for k, v in r.items(): print('%s: %r' % (k, v))
        try:
            await br.close()
        except Exception:
            pass

asyncio.run(main())
