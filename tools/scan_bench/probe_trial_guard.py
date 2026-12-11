# -*- coding: utf-8 -*-
# Verifie le garde-fou essais gratuits : consumeTrialIfQualityOk ne decompte que si qualite reelle
import asyncio, subprocess

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async () => {
  const out = {};
  out.helper_present = !!(window.TCGGrading && typeof window.TCGGrading.consumeTrialIfQualityOk === 'function');
  if (!out.helper_present) return out;
  // espion de decompte
  let consumed = 0;
  const proBackup = window.TCGPro;
  window.TCGPro = window.TCGPro || {};
  const origConsume = window.TCGPro.consumeScanTrial;
  window.TCGPro.consumeScanTrial = () => { consumed++; };
  const h = window.TCGGrading.consumeTrialIfQualityOk;
  const goodReport = { sides: { front: { is_synthetic: false } }, grade: { quality: { level: 'bonne' } } };
  const synthReport = { sides: { front: { is_synthetic: true } }, grade: { quality: { level: 'moyenne' } } };
  const badReport = { sides: { front: { is_synthetic: false } }, grade: { quality: { level: 'insuffisante' } } };
  consumed = 0; h(goodReport);   out.good_consumes = consumed === 1 ? 'OK' : 'KO(' + consumed + ')';
  consumed = 0; h(synthReport);  out.synthetic_blocked = consumed === 0 ? 'OK' : 'KO(' + consumed + ')';
  consumed = 0; h(badReport);    out.insuffisante_blocked = consumed === 0 ? 'OK' : 'KO(' + consumed + ')';
  consumed = 0; h(null);         out.null_blocked = consumed === 0 ? 'OK' : 'KO(' + consumed + ')';
  if (origConsume) window.TCGPro.consumeScanTrial = origConsume;
  else if (proBackup) window.TCGPro = proBackup;
  // visibilite Cam Pro : sur emulateur, hasNativeCameraX faux -> bouton rangee cache (flux inchange)
  const rowBtn = document.getElementById('tcgScanNativeProRowBtn');
  out.row_btn_exists = !!rowBtn;
  out.row_btn_hidden_on_emu = rowBtn ? rowBtn.hidden : 'absent';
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
