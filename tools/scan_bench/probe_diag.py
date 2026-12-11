# -*- coding: utf-8 -*-
# Verifie que window.TCGPerf.exportDiagnosticReport() renvoie store_backend + errors + stats
import asyncio, subprocess

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async () => {
  const out = {};
  out.perf_present = !!(window.TCGPerf && typeof window.TCGPerf.exportDiagnosticReport === 'function');
  if (!out.perf_present) return out;
  const rep = window.TCGPerf.exportDiagnosticReport();
  out.has_store_backend = typeof rep.store_backend === 'string';
  out.store_backend = rep.store_backend;
  out.errors_is_array = Array.isArray(rep.errors);
  out.errors_len = Array.isArray(rep.errors) ? rep.errors.length : -1;
  out.stats_present = !!(rep.stats && typeof rep.stats === 'object');
  out.version = rep.version;
  out.has_generated_at = typeof rep.generated_at === 'string';
  // capture erreur : provoquer une rejection non geree et verifier l anneau
  Promise.reject(new Error('sonde_diag_test')).catch(() => {});
  window.dispatchEvent(new ErrorEvent('error', { message: 'sonde_diag_test', filename: 'test.js', lineno: 42 }));
  await new Promise(r => setTimeout(r, 120));
  const rep2 = window.TCGPerf.exportDiagnosticReport();
  out.error_captured = rep2.errors.some(e => String(e.message || '').includes('sonde_diag_test')) ? 'OK' : 'KO';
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
