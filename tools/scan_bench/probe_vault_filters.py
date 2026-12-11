# -*- coding: utf-8 -*-
"""Validation correctifs coffre : toggle chips + compteurs live."""
import asyncio, json, subprocess
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"

def sh(*args):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(args), capture_output=True, text=True, timeout=30).stdout.strip()

JS = r"""async () => {
  const out = {};
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const seeds = [
    { full_name: 'Display Écarlate et Violet EV01', tcg: 'Pokemon', price: 140, product_kind: 'sealed' },
    { full_name: 'ETB Écarlate et Violet 151', tcg: 'Pokemon', price: 55, product_kind: 'sealed' },
    { full_name: 'Coffret Pikachu Ex Collection', tcg: 'Pokemon', price: 35, product_kind: 'sealed' }
  ];
  const ids = [];
  for (const s of seeds) {
    const snap = await window.api('quick_action_card', Object.assign({ quantity: 1, record_kind: 'collection', status: 'owned', language: 'fr', condition: 'Neuf scellé', card_num: 'scellé' }, s), 'collection');
    if (snap && Array.isArray(snap.items)) {
      window.data = snap;
      const found = snap.items.find(x => x.full_name === s.full_name);
      if (found) ids.push(found.entry_id);
    }
  }
  out.seeded = ids.length;

  if (typeof navigate === 'function') navigate('vault');
  await sleep(600);

  // 1. compteurs visibles sur les chips
  const strip = document.getElementById('vaultFormatStrip');
  const chipAll = strip.querySelector('[data-vfmt="all"]');
  const chipDisplay = strip.querySelector('[data-vfmt="display"]');
  const chipBooster = strip.querySelector('[data-vfmt="booster"]');
  out.compteur_tout = chipAll ? chipAll.textContent.trim() : '?';
  out.compteur_display = chipDisplay ? chipDisplay.textContent.trim() : '?';
  out.compteur_booster_sans_compte = chipBooster ? chipBooster.textContent.trim() : '?';

  // 2. filtre display actif -> compte liste + classe active
  chipDisplay.click();
  await sleep(200);
  const grid = document.getElementById('vaultShelfGrid');
  out.filtre_display_nb = grid.querySelectorAll('[data-vault-idx]').length;
  out.chip_display_active = chipDisplay.classList.contains('active');
  out.fmt_etat = window.__vaultFmt;

  // 3. TOGGLE : 2e clic -> retour a 'all'
  chipDisplay.click();
  await sleep(200);
  out.toggle_fmt = window.__vaultFmt;
  out.toggle_ok = window.__vaultFmt === 'all';
  out.toggle_liste_complete = grid.querySelectorAll('[data-vault-idx]').length;
  out.chip_tout_active_apres_toggle = chipAll.classList.contains('active');
  out.chip_display_inactive_apres_toggle = !chipDisplay.classList.contains('active');

  // 4. filtrer puis cliquer 'Tout' explicitement marche aussi
  chipDisplay.click();
  await sleep(150);
  chipAll.click();
  await sleep(150);
  out.reset_via_tout = window.__vaultFmt === 'all' && grid.querySelectorAll('[data-vault-idx]').length === 3;

  for (const id of ids) {
    try { await window.api('delete_collection_card', Number(id)); } catch (e) {}
  }
  window.__vaultFmt = 'all';
  renderVault();
  out.cleanup = true;
  return out;
}"""

async def main():
    out0 = sh("shell", "cat /proc/net/unix")
    sock = None
    for line in out0.splitlines():
        if "webview_devtools_remote" in line:
            sock = line.rsplit(" ", 1)[-1].lstrip("@")
    if not sock:
        print(json.dumps({"erreur": "pas de socket devtools"})); return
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
        for attempt in range(4):
            try:
                res = await page.evaluate(JS)
                print(json.dumps(res, ensure_ascii=False, indent=2))
                break
            except Exception as e:
                if attempt == 3:
                    print(json.dumps({"erreur": str(e)[:200]}))
                await asyncio.sleep(3)
        await b.close()

asyncio.run(main())
