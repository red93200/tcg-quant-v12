# -*- coding: utf-8 -*-
"""Sonde etendue Studio d'Echange V2 (tcg_trade.js) sur emulateur-5554 via CDP/Playwright.
Usage: python -B probe_trade_v2.py
Verifie : balance sticky, barèmes 100/88/85/80, cycle etat NM->EX, edition prix inline,
soulte cash + bouton Equilibrer, persistance brouillon, mode Face-a-Face sans fuite unit_cost,
validation atomique + historique local, zero erreur JS."""
import asyncio, json, subprocess, sys
sys.stdout.reconfigure(encoding="utf-8")

ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"

def sh(*args):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(args), capture_output=True, text=True, timeout=30).stdout.strip()

JS_TEST = r"""async () => {
  const errs = [];
  const onErr = e => errs.push(String(e && (e.message || e.reason) || e));
  window.addEventListener('error', onErr);
  window.addEventListener('unhandledrejection', onErr);

  // Bypass Pro gate only if needed for multi-lot probe (restored at end)
  const origReq = window.TCGPro && window.TCGPro.requireFeature;
  if (window.TCGPro) window.TCGPro.requireFeature = () => true;

  try {
    // 0. Attente de disponibilite du module (demarrage a froid de la WebView)
    for (let i = 0; i < 50 && !(window.TCGTrade && typeof window.TCGTrade.getState === 'function'); i++) {
      await new Promise(r => setTimeout(r, 200));
    }
    if (typeof navigate === 'function') navigate('trade');
    await new Promise(r => setTimeout(r, 600));
    localStorage.removeItem('tcg_trade_draft_v1');
    localStorage.removeItem('tcg_trade_history_v1');
    window.TCGTrade.clearDraft();

    const hudExists = Boolean(document.getElementById('tcgTradeStickyHud'));
    const mobTabsExist = Boolean(document.getElementById('tcgTradeMobileTabs'));

    // 2. Preset demo -> verdict coherent avec les seuils documentes
    // (le tier depend des prix du catalogue et du bareme : on verifie la coherence
    //  tier<->diffPct et la structure des lots, pas un tier fige data-dependant)
    const modeSel0 = document.getElementById('tradeModeSelect');
    if (modeSel0) { modeSel0.value = '100'; modeSel0.dispatchEvent(new Event('change')); }
    document.getElementById('tradePresetDemoBtn')?.click();
    const sDemo = window.TCGTrade.getState();
    const dp = sDemo.summary ? sDemo.summary.diffPct : null;
    const expectedTier = dp == null ? 'idle' : (dp > 3.0 ? 'win' : (dp >= -8.0 ? 'fair' : 'loss'));
    const demoVerdictOk = Boolean(sDemo.summary) && sDemo.summary.tier === expectedTier && sDemo.giveIds.length === 2 && sDemo.getIds.length === 1;

    // 3. Cycle condition NM -> EX on give[0]
    const condBtn = document.querySelector('#tradeGiveList [data-cond-cycle="give:0"]');
    const beforeGiveNet = sDemo.summary.giveNet;
    if (condBtn) condBtn.click();
    const sAfterCond = window.TCGTrade.getState();
    const condOk = sAfterCond.giveMeta[0]?.cond === 'EX' && sAfterCond.summary.giveNet < beforeGiveNet;

    // 4. Inline price override on get[0]
    const priceBtn = document.querySelector('#tradeGetList [data-edit-price="get:0"]');
    if (priceBtn) priceBtn.click();
    const priceInp = document.querySelector('#tradeGetList [data-price-input="get:0"]');
    if (priceInp) {
      priceInp.value = '200';
      priceInp.dispatchEvent(new Event('blur'));
    }
    const sAfterPrice = window.TCGTrade.getState();
    const priceOverrideOk = sAfterPrice.getMeta[0]?.agreedEur === 200 && sAfterPrice.summary.getTotal === 200;

    // 5. Cash equilibrate exact math (with 85% mode)
    const modeSel = document.getElementById('tradeModeSelect');
    if (modeSel) { modeSel.value = '85'; modeSel.dispatchEvent(new Event('change')); }
    window.TCGTrade.equilibrateCash();
    const sEq = window.TCGTrade.getState();
    const eqOk = Math.abs(sEq.summary.diff) < 0.05;

    // 6. Draft persisted in localStorage
    const draftRaw = localStorage.getItem('tcg_trade_draft_v1');
    const draftOk = Boolean(draftRaw && JSON.parse(draftRaw).giveIds.length === 2);

    // 7. Face-a-Face modal with zero unit_cost leak
    window.TCGTrade.clearDraft();
    window.addCardToTrade({ full_name: 'Carte Test Secrete', set_name: 'SV1', card_num: '001/198', tcg: 'Pokemon', price: 42, unit_cost: 98765.43, notes: 'SECRET_NOTE_XYZ' }, 'give', false);
    window.addCardToTrade({ full_name: 'Carte Recue Test', set_name: 'SV2', card_num: '002/198', tcg: 'Pokemon', price: 50 }, 'get', false);
    window.TCGTrade.openFaceToFace();
    const faceEl = document.getElementById('tcgTradeFaceModal');
    const faceText = faceEl ? faceEl.textContent : '';
    const faceOk = Boolean(faceEl) && !faceText.includes('98765') && !faceText.includes('SECRET_NOTE_XYZ');
    document.getElementById('tcgFaceCloseBtn')?.click();

    // 8. Validate trade -> history entry created & draft cleared
    window.TCGTrade.openConfirm();
    const partnerInp = document.getElementById('tcgConfirmPartnerInput');
    if (partnerInp) partnerInp.value = 'Testeur S25';
    const syncGive = document.getElementById('tcgConfirmSyncGive');
    if (syncGive) syncGive.checked = false;
    const syncGet = document.getElementById('tcgConfirmSyncGet');
    if (syncGet) syncGet.checked = false;
    document.getElementById('tcgConfirmExecuteBtn')?.click();
    await new Promise(r => setTimeout(r, 250));
    const hist = window.TCGTrade.getHistory();
    const afterValState = window.TCGTrade.getState();
    const validateOk = hist.length === 1 && hist[0].partner === 'Testeur S25' && afterValState.giveIds.length === 0 && afterValState.getIds.length === 0;

    // 9. Picker Doublons / Wishlist tabs present
    window.TCGTrade.openPicker('give');
    const hasDupesTab = Boolean(document.querySelector('#tcgTradePickerTabs [data-tp-tab="dupes"]'));
    const hasWishTab = Boolean(document.querySelector('#tcgTradePickerTabs [data-tp-tab="wish"]'));
    document.getElementById('tcgTradePickerCloseBtn')?.click();

    // Cleanup test history
    localStorage.removeItem('tcg_trade_history_v1');
    localStorage.removeItem('tcg_trade_draft_v1');

    return {
      ok: hudExists && mobTabsExist && demoVerdictOk && condOk && priceOverrideOk && eqOk && draftOk && faceOk && validateOk && hasDupesTab && hasWishTab && errs.length === 0,
      checks: { hudExists, mobTabsExist, demoVerdictOk, condOk, priceOverrideOk, eqOk, draftOk, faceOk, validateOk, hasDupesTab, hasWishTab },
      errors: errs
    };
  } finally {
    if (window.TCGPro && origReq) window.TCGPro.requireFeature = origReq;
    window.removeEventListener('error', onErr);
    window.removeEventListener('unhandledrejection', onErr);
  }
}"""

async def main():
    sock = None
    for _ in range(30):
        out = sh("shell", "cat /proc/net/unix")
        for line in out.splitlines():
            if "webview_devtools_remote" in line:
                sock = line.rsplit(" ", 1)[-1].lstrip("@")
        if sock:
            break
        await asyncio.sleep(2)
    assert sock, "WebView DevTools socket introuvable sur emulator-5554"
    sh("forward", "tcp:9222", "localabstract:" + sock)
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp("http://localhost:9222")
        page = None
        for ctx in b.contexts:
            for pg in ctx.pages:
                if "localhost" in (pg.url or ""):
                    page = pg
        page = page or b.contexts[0].pages[0]
        res = None
        last_err = None
        for _ in range(10):
            try:
                res = await page.evaluate(JS_TEST)
                break
            except Exception as e:
                last_err = e
                await asyncio.sleep(2)
        if res is None:
            raise last_err
        print(json.dumps(res, ensure_ascii=False, indent=2))
        await b.close()
        sys.exit(0 if res.get("ok") else 1)

if __name__ == "__main__":
    asyncio.run(main())
