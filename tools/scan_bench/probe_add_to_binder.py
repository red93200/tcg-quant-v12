# -*- coding: utf-8 -*-
"""Validation du correctif + : bottom sheet Ajouter-dans-classeur."""
import asyncio, json, subprocess, sys
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"
def sh(*args):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(args), capture_output=True, text=True, timeout=30).stdout.strip()

JS = r"""async () => {
  const out = { checks: {}, errors: [] };
  const onErr = e => out.errors.push(String(e && (e.message || e.reason) || e).slice(0, 120));
  window.addEventListener('error', onErr);
  window.addEventListener('unhandledrejection', onErr);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (cond, ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 3500)) { try { if (cond()) return true; } catch(e) {} await sleep(120); }
    try { return Boolean(cond()); } catch(e) { return false; }
  };
  try {
    if (typeof navigate === 'function') navigate('collection');
    await sleep(700);
    const shelf = document.getElementById('closedBindersShelfView');
    if (shelf && !shelf.hidden) {
      const b = shelf.querySelector('[data-open-binder], .shelf-binder-card, button');
      if (b) b.click();
      await until(() => { const w = document.getElementById('openBinderWorkspace'); return w && !w.hidden; });
    }
    const slot = document.querySelector('#ownedResults [data-binder-empty]');
    out.checks.slot_present = Boolean(slot);
    out.hint_visible = slot ? parseFloat(getComputedStyle(slot.querySelector('.tcg-binder-empty-hint')).opacity) > 0.5 : false;
    const binder = (document.getElementById('ownedBinder')?.value || 'Principal');
    out.binder_courant = binder;
    slot.click();
    const sheetOk = await until(() => document.getElementById('tcgAddToBinderSheet'));
    out.checks.sheet_ouvert = sheetOk;
    const sheet = document.getElementById('tcgAddToBinderSheet');
    if (sheet) {
      const txt = sheet.textContent;
      out.checks.titre_binder = txt.includes('Ajouter dans') && txt.includes(binder);
      const btns = sheet.querySelectorAll('button');
      out.checks.trois_choix = Boolean(document.getElementById('tcgAddSheetScanBtn') && document.getElementById('tcgAddSheetCatalogBtn') && document.getElementById('tcgAddSheetManualBtn'));
      out.checks.taille_tactile = Array.from(sheet.querySelectorAll('.tq-sheet-body button')).every(b => parseFloat(getComputedStyle(b).minHeight) >= 44 || b.offsetHeight >= 44);
      // test choix saisie manuelle -> drawer carte avec binder prerempli
      document.getElementById('tcgAddSheetManualBtn').click();
      const drawerOk = await until(() => { const d = document.getElementById('drawer'); return d && !d.hidden; });
      out.checks.drawer_ouvert = drawerOk;
      out.fBinder_value = document.getElementById('fBinder') ? document.getElementById('fBinder').value : 'absent';
      out.checks.binder_prerempli = out.fBinder_value === binder;
      const ov = document.getElementById('overlay');
      if (ov) ov.click();
      await sleep(300);
    }
  } catch (e) { out.errors.push('global: ' + String(e && e.message || e).slice(0, 140)); }
  window.removeEventListener('error', onErr);
  window.removeEventListener('unhandledrejection', onErr);
  out.ok = Object.values(out.checks).every(Boolean) && out.errors.length === 0;
  return out;
}"""

async def main():
    out0 = sh("shell", "cat /proc/net/unix")
    sock = None
    for line in out0.splitlines():
        if "webview_devtools_remote" in line:
            sock = line.rsplit(" ", 1).lstrip("@") if False else line.rsplit(" ", 1)[-1].lstrip("@")
    if not sock:
        print(json.dumps({"erreur": "pas de socket"})); sys.exit(1)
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
        for attempt in range(4):
            try:
                res = await page.evaluate(JS)
                break
            except Exception as e:
                if attempt == 3:
                    print(json.dumps({"erreur": str(e)[:200]})); sys.exit(1)
                await asyncio.sleep(3)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        await b.close()
    sys.exit(0 if res and res.get("ok") else 1)

asyncio.run(main())
