# -*- coding: utf-8 -*-
# Verifie la refonte du viseur : reticule masque en multi, beam inactif si Auto OFF,
# presence des nouveaux elements (popover, focus ring, dock, segmented)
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
  const $ = id => document.getElementById(id);
  const vis = el => !!el && !el.hidden && el.getClientRects().length > 0;

  // etat initial (mode solo, auto off)
  const ret = $('tcgScanReticle');
  const beam = $('tcgScanBeam');
  const mm = $('tcgScanMultiMarks');
  out.reticle_visible_solo = vis(ret);
  out.beam_inactive_auto_off = beam ? !beam.classList.contains('active') : 'absent';
  out.multimarks_hidden_solo = mm ? mm.hidden : 'absent';

  // elements de la refonte
  out.settings_btn = !!$('tcgScanSettingsBtn');
  out.popover_present = !!$('tcgScanSettingsPop');
  out.focus_ring_present = !!$('tcgScanFocusRing');
  out.gallery_btn = !!$('tcgScanFileBtn');
  out.segmented_present = !!document.querySelector('.tcg-scan-segmented [data-scan-mode="multi"]');
  out.no_small_leds = !document.querySelector('.tcg-scan-small-leds');
  out.no_reticle_inner = !document.querySelector('.tcg-scan-reticle-inner');

  // popover contient Auto + Niveau
  const pop = $('tcgScanSettingsPop');
  out.auto_in_popover = !!(pop && pop.contains($('tcgScanAutoToggleBtn')));
  out.gyro_in_popover = !!(pop && pop.contains($('tcgScanGyroBtn')));

  // bascule en mode multi via le bouton segmente
  const mbtn = document.querySelector('.tcg-scan-segmented [data-scan-mode="multi"]');
  if (mbtn) {
    mbtn.click();
    await new Promise(r => setTimeout(r, 250));
  }
  out.reticle_hidden_multi = ret ? ret.hidden : 'absent';
  out.multimarks_shown_multi = mm ? !mm.hidden : 'absent';

  // retour solo
  const sbtn = document.querySelector('.tcg-scan-segmented [data-scan-mode="solo"]');
  if (sbtn) {
    sbtn.click();
    await new Promise(r => setTimeout(r, 250));
  }
  out.reticle_back_solo = ret ? !ret.hidden : 'absent';

  // beam s active quand Auto ON
  const abtn = $('tcgScanAutoToggleBtn');
  if (abtn) {
    abtn.click();
    await new Promise(r => setTimeout(r, 600));
    out.beam_active_auto_on = beam ? beam.classList.contains('active') : 'absent';
    abtn.click();
  }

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
