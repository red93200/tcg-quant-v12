# -*- coding: utf-8 -*-
"""Validation Évolution 1 : pilule wishlist croisée + checkbox retrait wishlist + fallback PNG."""
import asyncio, json, subprocess
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"

def sh(*args):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(args), capture_output=True, text=True, timeout=30).stdout.strip()

JS = r"""async () => {
  const out = {};
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  if (window.TCGPro) window.TCGPro.requireFeature = () => true;

  // 1. Semer une carte en wishlist via l'api
  const wishPayload = {
    full_name: 'Pikachu Test Wishlist', set_name: 'Écarlate et Violet', card_num: '025/198',
    tcg: 'Pokemon', price: 12.5, quantity: 1, record_kind: 'watch', status: 'watch',
    language: 'fr', condition: 'NM'
  };
  try {
    const snap = await window.api('quick_action_card', wishPayload, 'watch');
    if (snap && Array.isArray(snap.items)) { window.data = snap; }
    out.seed_ok = true;
  } catch (e) { out.seed_err = String(e).slice(0, 120); }

  // 2. Verifier tradeFindWishlistMatch directement
  const fakeCard = { full_name: 'Pikachu Test Wishlist', card_num: '025/198', tcg: 'Pokemon' };
  const match = window.TCGTrade.findWishlistMatch(fakeCard);
  out.match_trouve = Boolean(match && match.full_name === 'Pikachu Test Wishlist');
  const noMatch = window.TCGTrade.findWishlistMatch({ full_name: 'Carte Inexistante Xyz', card_num: '999/999', tcg: 'Pokemon' });
  out.pas_de_faux_positif = noMatch === null;

  // 3. Ajouter la carte cote get et verifier la pilule dans le DOM
  if (typeof navigate === 'function') navigate('trade');
  await sleep(500);
  window.TCGTrade.clearDraft();
  window.addCardToTrade({ full_name: 'Dracaufeu ex', set_name: 'SV3', card_num: '006/165', tcg: 'Pokemon', price: 40 }, 'give', false);
  window.addCardToTrade({ full_name: 'Pikachu Test Wishlist', set_name: 'Écarlate et Violet', card_num: '025/198', tcg: 'Pokemon', price: 12.5 }, 'get', false);
  await sleep(400);
  const getListHtml = document.getElementById('tradeGetList') ? document.getElementById('tradeGetList').innerHTML : '';
  out.pilule_dans_lots = getListHtml.includes('♥ Wishlist');
  const giveListHtml = document.getElementById('tradeGiveList') ? document.getElementById('tradeGiveList').innerHTML : '';
  out.pas_pilule_cote_give = !giveListHtml.includes('♥ Wishlist');

  // 4. Modale de confirmation : checkbox wishlist presente et cochee
  window.TCGTrade.openConfirm();
  await sleep(300);
  const wishChk = document.getElementById('tcgConfirmSyncWish');
  out.checkbox_wishlist_presente = Boolean(wishChk);
  out.checkbox_wishlist_cochee = wishChk ? Boolean(wishChk.checked) : false;
  document.getElementById('tcgConfirmCancelBtn')?.click();
  await sleep(200);

  // 5. PNG fallback : buildFacePngDataUrl fonctionne toujours (SVG garanti)
  try {
    const url = await window.TCGTrade.buildFacePngDataUrl();
    out.png_ok = typeof url === 'string' && url.startsWith('data:image/png;base64,') && url.length > 5000;
  } catch (e) { out.png_err = String(e).slice(0, 120); }

  // 6. version bump
  out.version = window.TCGTrade.version;

  // nettoyage : retirer la carte wishlist semee
  try {
    const w = window.TCGTrade.findWishlistMatch(fakeCard);
    if (w && w.entry_id != null) await window.api('delete_collection_card', Number(w.entry_id));
    out.cleanup = true;
  } catch (e) { out.cleanup_err = String(e).slice(0, 80); }
  window.TCGTrade.clearDraft();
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
        for attempt in range(5):
            try:
                res = await page.evaluate(JS)
                print(json.dumps(res, ensure_ascii=False, indent=2))
                break
            except Exception as e:
                if attempt == 4:
                    print(json.dumps({"erreur": str(e)[:200]}))
                await asyncio.sleep(3)
        await b.close()

asyncio.run(main())
