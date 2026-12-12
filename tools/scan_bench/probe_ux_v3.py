# -*- coding: utf-8 -*-
"""Sonde globale UX Mobile V3 sur emulator-5554 via CDP/Playwright.
Usage : python -B tools/scan_bench/probe_ux_v3.py
Verifie :
  1) tcg_design_system.js (window.TCGUi, CSS unifie, toastUndo, skeletonHtml)
  2) tcg_trade_v3.js (compatibilite totale probe_trade_v2 + HUD compact + Bottom Dock +
     stepper groupe - N + + cash sans re-render liste + bouton ✓ prix inline + Undo + PNG Face-a-Face)
  3) tcg_seller_card.js (generation PNG 1080x1350 Fiche Vendeur valide)
  4) Zero erreur JS non geree.
"""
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

  const origReq = window.TCGPro && window.TCGPro.requireFeature;
  if (window.TCGPro) window.TCGPro.requireFeature = () => true;

  try {
    // 0. Attente de disponibilite du module (demarrage a froid de la WebView)
    for (let i = 0; i < 50 && !(window.TCGTrade && typeof window.TCGTrade.getState === 'function'); i++) {
      await new Promise(r => setTimeout(r, 200));
    }
    for (const b of document.querySelectorAll('button')) {
      if ((b.textContent || '').includes('Passer pour')) { b.click(); break; }
    }

    // 1. Design System unifie
    const dsLoaded = Boolean(window.TCGUi && window.TCGUi.version === 'ui-system-4.0' && document.getElementById('tcgUnifiedDesignSystemStyles'));
    const skelOk = Boolean(window.TCGUi && window.TCGUi.skeletonHtml('row', 2).includes('tq-skel'));

    // 2. Navigation Trade + Reset + Chrome V3
    if (typeof navigate === 'function') navigate('trade');
    await new Promise(r => setTimeout(r, 600));
    localStorage.removeItem('tcg_trade_draft_v1');
    localStorage.removeItem('tcg_trade_history_v1');
    window.TCGTrade.clearDraft();

    const hudEl = document.getElementById('tcgTradeStickyHud');
    const hudExists = Boolean(hudEl);
    const hudCompactHeight = hudEl ? Math.round(hudEl.getBoundingClientRect().height) : 999;
    const hudCompactOk = hudCompactHeight > 40 && hudCompactHeight <= 155;
    const bottomDockOk = Boolean(document.getElementById('tcgTradeBottomDock'));
    const mobTabsExist = Boolean(document.getElementById('tcgTradeMobileTabs'));

    // 3. Preset Demo + Grouping Stepper test
    // (verdict coherent avec les seuils documentes : le tier depend des prix catalogue
    //  et du bareme — on verifie la coherence tier<->diffPct, pas un tier fige data-dependant)
    const modeSel0 = document.getElementById('tradeModeSelect');
    if (modeSel0) { modeSel0.value = '100'; modeSel0.dispatchEvent(new Event('change')); }
    document.getElementById('tradePresetDemoBtn')?.click();
    await new Promise(r => setTimeout(r, 350));
    const sDemo = window.TCGTrade.getState();
    const dp0 = sDemo.summary ? sDemo.summary.diffPct : null;
    const expectedTier0 = dp0 == null ? 'idle' : (dp0 > 3.0 ? 'win' : (dp0 >= -8.0 ? 'fair' : 'loss'));
    const demoVerdictOk = Boolean(sDemo.summary) && sDemo.summary.tier === expectedTier0 && sDemo.giveIds.length === 2 && sDemo.getIds.length === 1;

    // Duplicate give[0] -> grouped visually with stepper showing 2
    const dupBtn = document.querySelector('#tradeGiveList [data-dup-line="give:0"]');
    if (dupBtn) dupBtn.click();
    await new Promise(r => setTimeout(r, 250));
    const sAfterDup = window.TCGTrade.getState();
    const groupedStepperOk = sAfterDup.giveIds.length === 3 && document.querySelectorAll('#tradeGiveList .tcg-trade-card-row').length === 2;

    // 4. Undo test after removing 1 item via stepper −
    const rmBtn = document.querySelector('#tradeGiveList [data-rm-give]');
    if (rmBtn) rmBtn.click();
    await new Promise(r => setTimeout(r, 250));
    const afterRmCount = window.TCGTrade.getState().giveIds.length;
    const undoToastVisible = Boolean(document.getElementById('tcgUndoToast'));
    window.TCGTrade.undoLastRemove();
    await new Promise(r => setTimeout(r, 250));
    const undoOk = afterRmCount === 2 && window.TCGTrade.getState().giveIds.length === 3 && undoToastVisible;

    // 5. Cycle etat NM -> EX
    document.getElementById('tradePresetDemoBtn')?.click();
    await new Promise(r => setTimeout(r, 350));
    const beforeGiveNet = window.TCGTrade.getState().summary.giveNet;
    document.querySelector('#tradeGiveList [data-cond-cycle="give:0"]')?.click();
    await new Promise(r => setTimeout(r, 250));
    const condOk = window.TCGTrade.getState().giveMeta[0]?.cond === 'EX' && window.TCGTrade.getState().summary.giveNet < beforeGiveNet;

    // 6. Inline price with explicit ✓ button
    document.querySelector('#tradeGetList [data-edit-price="get:0"]')?.click();
    await new Promise(r => setTimeout(r, 250));
    const priceInp = document.querySelector('#tradeGetList [data-price-input="get:0"]');
    const priceOkBtn = document.querySelector('#tradeGetList [data-price-confirm="get:0"]');
    if (priceInp) priceInp.value = '200';
    if (priceOkBtn) priceOkBtn.click();
    await new Promise(r => setTimeout(r, 250));
    const priceOverrideOk = window.TCGTrade.getState().getMeta[0]?.agreedEur === 200 && window.TCGTrade.getState().summary.getTotal === 200;

    // 7. Cash input surgical update (does NOT destroy #tradeGiveList DOM nodes!)
    const markerNode = document.querySelector('#tradeGiveList .tcg-trade-card-row');
    if (markerNode) markerNode.dataset.noRerenderProbe = 'alive';
    const cashInp = document.getElementById('tradeCashGetEur');
    if (cashInp) {
      cashInp.value = '15';
      cashInp.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await new Promise(r => setTimeout(r, 250));
    const cashNoRerenderOk = document.querySelector('#tradeGiveList .tcg-trade-card-row')?.dataset.noRerenderProbe === 'alive'
      && window.TCGTrade.getState().summary.getTotal === 215;

    // 8. Equilibrate exact math
    const modeSel = document.getElementById('tradeModeSelect');
    if (modeSel) { modeSel.value = '85'; modeSel.dispatchEvent(new Event('change')); }
    await new Promise(r => setTimeout(r, 250));
    window.TCGTrade.equilibrateCash();
    await new Promise(r => setTimeout(r, 250));
    const eqOk = Math.abs(window.TCGTrade.getState().summary.diff) < 0.05;

    // 9. Face-a-Face modal + zero private leak + PNG data URL generation
    window.TCGTrade.clearDraft();
    window.addCardToTrade({ full_name: 'Carte Test Secrete', set_name: 'SV1', card_num: '001/198', tcg: 'Pokemon', price: 42, unit_cost: 98765.43, notes: 'SECRET_NOTE_XYZ' }, 'give', false);
    window.addCardToTrade({ full_name: 'Carte Recue Test', set_name: 'SV2', card_num: '002/198', tcg: 'Pokemon', price: 50 }, 'get', false);
    window.TCGTrade.openFaceToFace();
    const faceEl = document.getElementById('tcgTradeFaceModal');
    const faceText = faceEl ? faceEl.textContent : '';
    const faceOk = Boolean(faceEl) && !faceText.includes('98765') && !faceText.includes('SECRET_NOTE_XYZ');
    const facePngUrl = await window.TCGTrade.buildFacePngDataUrl();
    const facePngOk = typeof facePngUrl === 'string' && facePngUrl.startsWith('data:image/png;base64,') && facePngUrl.length > 5000;
    document.getElementById('tcgFaceCloseBtn')?.click();

    // 10. Validate trade -> history entry created & draft cleared
    window.TCGTrade.openConfirm();
    const partnerInp = document.getElementById('tcgConfirmPartnerInput');
    if (partnerInp) partnerInp.value = 'Testeur S25 V3';
    const syncGive = document.getElementById('tcgConfirmSyncGive');
    if (syncGive) syncGive.checked = false;
    const syncGet = document.getElementById('tcgConfirmSyncGet');
    if (syncGet) syncGet.checked = false;
    document.getElementById('tcgConfirmExecuteBtn')?.click();
    await new Promise(r => setTimeout(r, 220));
    const hist = window.TCGTrade.getHistory();
    const validateOk = hist.length === 1 && hist[0].partner === 'Testeur S25 V3' && window.TCGTrade.getState().giveIds.length === 0;

    // 11. Seller Condition PNG Card exporter
    const sellerLoaded = Boolean(window.TCGSellerCard && typeof window.TCGSellerCard.buildDataUrl === 'function');
    let sellerPngOk = false;
    if (sellerLoaded) {
      const dummyRep = {
        analysisId: 'TQ-TEST-001',
        date: new Date().toISOString(),
        card: { name: 'Dracaufeu ex', set: '151', number: '199/165', language: 'fr', finish: 'full_art', game: 'Pokemon' },
        sides: { front: { lr_short: '49/51', tb_short: '50/50', corners_map: { TL: 9.5, TR: 9.0, BL: 9.5, BR: 9.0 }, corners: {} } },
        subgrades: { centering: { score: 9.5 }, corners: { score: 9.0 }, edges: { score: 9.5 }, surface: { score: 9.0 } },
        grade: { low: 8.5, central: 9.0, high: 9.5, quality: { level: 'bonne' } }
      };
      const sellerUrl = await window.TCGSellerCard.buildDataUrl(dummyRep);
      sellerPngOk = typeof sellerUrl === 'string' && sellerUrl.startsWith('data:image/png;base64,') && sellerUrl.length > 5000;
    }

    // Cleanup
    localStorage.removeItem('tcg_trade_history_v1');
    localStorage.removeItem('tcg_trade_draft_v1');
    const ut = document.getElementById('tcgUndoToast');
    if (ut) ut.remove();

    const checks = {
      dsLoaded, skelOk, hudExists, hudCompactOk, bottomDockOk, mobTabsExist,
      demoVerdictOk, groupedStepperOk, undoOk, condOk, priceOverrideOk,
      cashNoRerenderOk, eqOk, faceOk, facePngOk, validateOk, sellerLoaded, sellerPngOk
    };
    const allOk = Object.values(checks).every(Boolean) && errs.length === 0;
    return { ok: allOk, hudCompactHeight, checks, errors: errs };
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
