# -*- coding: utf-8 -*-
# Verifie le Lot W1 dans l'app emulee : parseur durci du shim, dedup UI, fonctions presentes
import asyncio, subprocess

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async () => {
  const out = {};
  const mw = window.__mobileWatch;
  out.parse_exposed = !!(mw && typeof mw.parsePage === 'function');
  if (out.parse_exposed) {
    // 1. priorite negative : rupture fiche + ajouter panier similaire -> rupture
    const hNeg = '<html><body><p>Actuellement en rupture de stock</p><div>Produits similaires <button>Ajouter au panier</button></div></body></html>';
    const r1 = mw.parsePage(hNeg, 'https://www.fnac.com/p1', 54.99, null, true, 200, '');
    out.neg_prioritaire = r1.status;

    // 2. prix regex hors bande basse (seuil port 19,99 vs msrp 54,99) -> ignore
    const hShip = '<html><body><div>ETB Pokemon</div><p>Livraison offerte dès 19,99 €</p><button>Ajouter au panier</button></body></html>';
    const r2 = mw.parsePage(hShip, 'https://www.cultura.com/p2', 54.99, null, true, 200, '');
    out.prix_hors_bande_null = r2.price_eur === null;

    // 3. prix texte plausible dans la bande -> conserve
    const hOk = '<html><body><div>ETB Pokemon</div><p>Prix : 54,90 €</p><button>Ajouter au panier</button></body></html>';
    const r3 = mw.parsePage(hOk, 'https://www.philibertnet.com/p3', 54.99, null, true, 200, '');
    out.prix_dans_bande = r3.price_eur;
  }

  // 4. navigation vers l'onglet watch pour verifs DOM
  try {
    if (typeof window.navigate === 'function') window.navigate('watch');
    await new Promise(r => setTimeout(r, 1500));
  } catch (e) { out.nav_err = String(e).slice(0, 60); }

  out.watch_root = !!document.getElementById('watchRoot');
  // onglet Mes alertes : pas de vitrine restock dupliquee
  const tabBtns = Array.from(document.querySelectorAll('button')).filter(b => /Mes alertes/i.test(b.textContent || ''));
  if (tabBtns.length) {
    tabBtns[0].click();
    await new Promise(r => setTimeout(r, 800));
  }
  out.restock_box_in_mes_alertes = !!document.getElementById('wQuickRestockSearchInput');

  // retour radar : la vitrine est la (dans le details)
  const radarBtns = Array.from(document.querySelectorAll('button')).filter(b => /Sorties à venir/i.test(b.textContent || ''));
  if (radarBtns.length) {
    radarBtns[0].click();
    await new Promise(r => setTimeout(r, 800));
  }
  out.restock_box_in_radar = !!document.getElementById('wQuickRestockSearchInput');

  // 5. onglet Notifications : accordeon options avancees sur mobile
  const notifBtns = Array.from(document.querySelectorAll('button')).filter(b => /^Notifications$/.test((b.textContent || '').trim()));
  if (notifBtns.length) {
    notifBtns[0].click();
    await new Promise(r => setTimeout(r, 800));
  }
  out.accordeon_mobile = !!document.querySelector('.watch-adv-fold');
  out.ntfy_dans_accordeon = !!(document.querySelector('.watch-adv-fold') && document.querySelector('.watch-adv-fold').contains(document.getElementById('wNtfyGroup')));
  out.texte_honnete = (document.body.textContent || '').includes('en cours de migration');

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
