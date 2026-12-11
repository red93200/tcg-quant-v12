# -*- coding: utf-8 -*-
# Sonde no-number : meme masquage que le banc (bas 15% noirci) + capture debug interne
import asyncio, base64, json, os, subprocess, sys

BENCH = r'C:\Users\Parents Serri\Desktop\TCG_Analyzer\audit_mobile\bench'

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async ({b64, mime}) => {
  let dataUrl = 'data:' + mime + ';base64,' + b64;
  const im0 = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataUrl; });
  const cv0 = document.createElement('canvas'); cv0.width = im0.naturalWidth; cv0.height = im0.naturalHeight;
  const cx0 = cv0.getContext('2d'); cx0.drawImage(im0, 0, 0);
  cx0.fillStyle = '#000'; cx0.fillRect(0, Math.floor(im0.naturalHeight * 0.85), im0.naturalWidth, Math.ceil(im0.naturalHeight * 0.15) + 2);
  dataUrl = cv0.toDataURL('image/jpeg', 0.92);
  try { JSON.parse(window.TCGAndroidBridge.recognizeTextBase64(dataUrl)); } catch (e) {}
  let best = null, err = null;
  try { best = await window.TCGScan.identifyFromImage(dataUrl, '', 'file', {silentSheet: true}); } catch (e) { err = String(e).slice(0, 160); }
  const sd = (window.TCGScan.getState().lastScanDetails) || {};
  return {
    err,
    best: best ? {name: best.full_name, num: best.card_num, set: best.set_name} : null,
    mode: sd.identification_mode, nums: sd.detected_numbers, codes: sd.detected_codes,
    evalDbg: window.__evalDbg || null,
    cands: (window.TCGScan.getState().candidates || []).slice(0, 5).map(c => (c.full_name || '') + ' #' + (c.card_num || '') + ' [' + (c.set_name || '') + ']')
  };
}"""

async def main():
    fname = sys.argv[1] if len(sys.argv) > 1 else 'pkm_dracaufeu_base.jpg'
    path = os.path.join(BENCH, fname)
    if not os.path.exists(path):
        print('fichiers dispo:', sorted(os.listdir(BENCH))[:24]); return
    out = sh('shell', 'cat /proc/net/unix'); sock = None
    for line in out.splitlines():
        if 'webview_devtools_remote' in line: sock = line.rsplit(' ', 1)[-1].lstrip('@')
    sh('forward', 'tcp:9222', 'localabstract:%s' % sock)
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp('http://localhost:9222')
        page = None
        for ctx in b.contexts:
            for pg in ctx.pages:
                if 'localhost' in (pg.url or ''): page = pg
        page = page or b.contexts[0].pages[0]
        await page.evaluate("""() => { for (const x of document.querySelectorAll('button')) { if ((x.textContent||'').includes('Passer pour')) { x.click(); return; } } }""")
        b64 = base64.b64encode(open(path, 'rb').read()).decode()
        mime = 'image/webp' if path.endswith('.webp') else 'image/jpeg'
        r = await asyncio.wait_for(page.evaluate(JS, {'b64': b64, 'mime': mime}), timeout=90)
        print('best:', r.get('best'), '| mode:', r.get('mode'))
        print('nums:', r.get('nums'), '| codes:', r.get('codes'), '| err:', r.get('err'))
        print('cands:', json.dumps(r.get('cands'), ensure_ascii=False)[:300])
        for ev in (r.get('evalDbg') or []):
            print('  EV sc=%s strong=%s vis=%s frac=%s head=%s | %s #%s [%s] %s' % (ev.get('sc'), ev.get('strong'), ev.get('vis'), ev.get('frac'), ev.get('head'), ev.get('n'), ev.get('num'), ev.get('set'), ev.get('prov')))
        await b.close()

asyncio.run(main())
