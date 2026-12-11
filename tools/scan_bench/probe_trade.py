# -*- coding: utf-8 -*-
# Verifie le module Bourse d'echange extrait (tcg_trade.js) dans l'app emulee :
# fonctions presentes, navigation, verdict demo, picker, absence d'erreurs JS.
import asyncio, subprocess

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async () => {
  const out = {};
  out.errors = window.__tcgTradeProbeErrors || [];
  if (!window.__tcgTradeProbeErrors) {
    window.__tcgTradeProbeErrors = [];
    window.addEventListener('error', e => window.__tcgTradeProbeErrors.push(String(e.message || '').slice(0, 90)));
  }

  // 1. exports du module presents
  out.addCardToTrade_fn = typeof window.addCardToTrade === 'function';
  out.refreshTradeSelectors_fn = typeof window.refreshTradeSelectors === 'function';
  out.renderTradeVerdict_fn = typeof window.renderTradeVerdict === 'function';

  // 2. navigation vers la vue trade
  try {
    if (typeof window.navigate === 'function') window.navigate('trade');
    await new Promise(r => setTimeout(r, 1200));
  } catch (e) { out.nav_err = String(e).slice(0, 80); }
  out.trade_panel_visible = !!(document.getElementById('tradeAnalyzerPanel') && !document.getElementById('tradeAnalyzerPanel').hidden);

  // 3. verdict a vide rend sans erreur
  const verdictBox = document.getElementById('tradeVerdictBox') || document.getElementById('tradeVerdict');
  out.verdict_box_present = !!verdictBox;

  // 4. preset demo : 2 cartes cedees contre 1 recue -> verdict non vide
  const demoBtn = document.getElementById('tradePresetDemoBtn');
  out.demo_btn_present = !!demoBtn;
  if (demoBtn) {
    demoBtn.click();
    await new Promise(r => setTimeout(r, 900));
  }
  const giveList = document.getElementById('tradeGiveList');
  const getList = document.getElementById('tradeGetList');
  out.give_lots_count = giveList ? giveList.querySelectorAll('article, .trade-lot, [class*=lot]').length : -1;
  out.give_list_nonempty = giveList ? giveList.innerHTML.length > 60 : false;
  out.get_list_nonempty = getList ? getList.innerHTML.length > 60 : false;
  out.verdict_nonempty = verdictBox ? verdictBox.innerHTML.length > 60 : false;
  const bodyTxt = document.body.textContent || '';
  out.verdict_tricolore = /Gagnant|Perdant|Équitable|Equitable|Déséquilibré/i.test(bodyTxt);

  // 5. clear lots
  const clearBtn = document.getElementById('tradeClearLotsBtn');
  if (clearBtn) {
    clearBtn.click();
    await new Promise(r => setTimeout(r, 500));
  }
  out.clear_ok = giveList ? giveList.innerHTML.length < 2000 : false;

  // 6. picker sheet
  out.picker_sheet_present = !!document.getElementById('tcgTradePickerSheet');
  const pickBtn = document.querySelector('[data-trade-pick]');
  out.pick_btn_present = !!pickBtn;
  if (pickBtn) {
    pickBtn.click();
    await new Promise(r => setTimeout(r, 700));
  }
  out.picker_opens = !!(document.getElementById('tcgTradePickerSheet') && !document.getElementById('tcgTradePickerSheet').hidden);
  const closeBtn = document.getElementById('tcgTradePickerCloseBtn');
  if (closeBtn) closeBtn.click();

  // 7. erreurs JS remontees ?
  out.js_errors = (window.__tcgTradeProbeErrors || []).slice(0, 4);
  out.error_count = (window.__tcgTradeProbeErrors || []).length;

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
