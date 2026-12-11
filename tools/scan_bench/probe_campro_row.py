# -*- coding: utf-8 -*-
# Verifie que le bouton Cam Pro de la rangee existe dans le DOM overlay une fois le scan ouvert
import asyncio, subprocess

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async () => {
  const out = {};
  try {
    if (window.TCGScan && typeof window.TCGScan.open === 'function') {
      window.TCGScan.open();
      await new Promise(r => setTimeout(r, 900));
    }
  } catch (e) { out.open_err = String(e).slice(0, 80); }
  const rowBtn = document.getElementById('tcgScanNativeProRowBtn');
  out.row_btn_in_dom = !!rowBtn;
  out.row_btn_hidden_on_emu = rowBtn ? rowBtn.hidden : 'absent';
  out.row_btn_label = rowBtn ? (rowBtn.textContent || '').trim() : '';
  out.hud_btn_present = !!document.getElementById('tcgScanNativeProBtn');
  out.row_btn_has_handler = rowBtn ? typeof rowBtn.onclick === 'function' : false;
  try { if (window.TCGScan && typeof window.TCGScan.close === 'function') window.TCGScan.close(); } catch (e) {}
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
