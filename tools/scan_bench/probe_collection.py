# -*- coding: utf-8 -*-
"""Sonde comportementale du module Classeur — baseline avant extraction.
Verifie : etagere de classeurs, ouverture classeur, recherche, chips de filtre,
modes d affichage, steppers de quantite, rendu des cartes. Usage : python -B probe_collection.py
(necessite emulateur + app lancee). DOIT DONNER LE MEME RESULTAT AVANT ET APRES EXTRACTION."""
import asyncio, json, subprocess, sys
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"

def sh(*args):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(args), capture_output=True, text=True, timeout=30).stdout.strip()

JS = r"""async () => {
  const out = { checks: {}, errors: [] };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // polling deterministe : attend que cond() soit vrai (max 3.5s) — anti-flake rendu differe
  const until = async (cond, ms) => {
    const t0 = Date.now();
    const lim = ms || 3500;
    while (Date.now() - t0 < lim) {
      try { if (cond()) return true; } catch (e) {}
      await sleep(120);
    }
    try { return Boolean(cond()); } catch (e) { return false; }
  };
  const okHandler = e => { out.errors.push(String(e && e.message || e).slice(0, 120)); };
  window.addEventListener('error', okHandler);

  try {
    // seed 2 cartes de test (non scellees, classeur Principal)
    const seeds = [
      { full_name: 'Carte Sonde Alpha', set_name: 'SV1', card_num: '001/198', tcg: 'Pokemon', price: 10 },
      { full_name: 'Carte Sonde Beta', set_name: 'SV2', card_num: '002/198', tcg: 'Pokemon', price: 20 }
    ];
    const ids = [];
    for (const s of seeds) {
      const snap = await window.api('quick_action_card', Object.assign({ quantity: 2, record_kind: 'collection', status: 'owned', language: 'fr', condition: 'NM', binder_tag: 'Principal' }, s), 'collection');
      if (snap && Array.isArray(snap.items)) {
        window.data = snap;
        const f = snap.items.find(x => x.full_name === s.full_name);
        if (f) ids.push(f.entry_id);
      }
    }
    out.checks.seeded = ids.length === 2;

    // 1. navigation classeur -> etagere visible
    if (typeof navigate === 'function') navigate('collection');
    await sleep(700);
    const shelf = document.getElementById('closedBindersShelfView');
    const ws = document.getElementById('openBinderWorkspace');
    out.checks.etagere_ou_workspace_visible = Boolean((shelf && !shelf.hidden) || (ws && !ws.hidden));

    // 2. forcer la recherche -> le mode recherche bypass l etagere et montre les cartes
    const search = document.getElementById('ownedSearch');
    const grid = document.getElementById('ownedResults');
    const gtxt = () => grid ? grid.textContent : '';
    if (search) {
      search.value = 'Sonde Alpha';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // attente de l etat final exact : alpha present ET beta absent (peu importe l ordre du rendu)
    const rechercheOK = await until(() => gtxt().includes('Carte Sonde Alpha') && !gtxt().includes('Carte Sonde Beta'));
    out.checks.recherche_trouve_alpha = rechercheOK;
    out.checks.recherche_exclut_beta = rechercheOK;

    // 3. reset recherche -> liste complete
    if (search) {
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // synchro sur l apparition de beta (signal que la liste complete est re-rendue)
    out.checks.liste_complete_beta = await until(() => gtxt().includes('Carte Sonde Beta'));
    out.checks.liste_complete_alpha = gtxt().includes('Carte Sonde Alpha');

    // 4. chip doublons : wiring (classe active) + nos cartes (qty 2) restent visibles
    const chipDup = document.querySelector('[data-chip="duplicates"]');
    if (chipDup) chipDup.click();
    out.checks.chip_doublons_active = await until(() => chipDup && chipDup.classList.contains('active'), 1500);
    out.checks.chip_doublons_montre_cartes = gtxt().includes('Carte Sonde Alpha') && gtxt().includes('Carte Sonde Beta');
    const chipAll = document.querySelector('[data-chip="all"]');
    if (chipAll) chipAll.click();
    await until(() => chipAll && chipAll.classList.contains('active'), 1500);

    // 5. bascule etagere <-> classeur ouvert
    window.__binderShelfMode = true;
    if (typeof renderOwned === 'function') renderOwned();
    out.checks.retour_etagere = await until(() => shelf && !shelf.hidden);
    // ouvrir le classeur Principal depuis l etagere
    const shelfBtn = shelf ? shelf.querySelector('[data-open-binder], .shelf-binder-card, button') : null;
    if (shelfBtn) shelfBtn.click();
    else { window.__binderShelfMode = false; renderOwned(); }
    out.checks.ouverture_classeur = await until(() => ws && !ws.hidden);

    // 6. fonctions du contrat presentes
    out.checks.contrat = ['renderOwned', 'getFilteredOwnedList', 'renderClosedBindersShelf', 'syncBinderSelectors', 'parseFullSetSlotSortKey', 'compareFullSetSlots']
      .every(fn => typeof window[fn] === 'function');

    // cleanup
    for (const id of ids) {
      try { await window.api('delete_collection_card', Number(id)); } catch (e) {}
    }
    if (typeof renderOwned === 'function') renderOwned();
    out.checks.cleanup = true;
  } catch (e) {
    out.errors.push('global: ' + String(e && e.message || e).slice(0, 150));
  }
  window.removeEventListener('error', okHandler);
  out.ok = Object.values(out.checks).every(Boolean) && out.errors.length === 0;
  return out;
}"""

async def main():
    out0 = sh("shell", "cat /proc/net/unix")
    sock = None
    for line in out0.splitlines():
        if "webview_devtools_remote" in line:
            sock = line.rsplit(" ", 1)[-1].lstrip("@")
    if not sock:
        print(json.dumps({"erreur": "pas de socket devtools — app non lancee"})); sys.exit(1)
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
        for attempt in range(5):
            try:
                res = await page.evaluate(JS)
                break
            except Exception as e:
                if attempt == 4:
                    print(json.dumps({"erreur": str(e)[:200]})); sys.exit(1)
                await asyncio.sleep(3)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        await b.close()
    sys.exit(0 if res and res.get("ok") else 1)

asyncio.run(main())
