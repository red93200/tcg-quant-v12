# -*- coding: utf-8 -*-
# Isole l'effet du deskew : ROI bottom sur image originale vs image deskewee
import asyncio, base64, os, subprocess, sys

BENCH = r'C:\Users\Parents Serri\Desktop\TCG_Analyzer\audit_mobile\bench'

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async ({b64, mime}) => {
  const dataUrl = 'data:' + mime + ';base64,' + b64;
  const native = async (url, mode) => {
    return await new Promise((resolve) => {
      const id = 'prb_' + Date.now() + '_' + Math.floor(Math.random() * 1e6);
      window.__tcgOcrCallbacks = window.__tcgOcrCallbacks || {};
      const timer = setTimeout(() => { delete window.__tcgOcrCallbacks[id]; resolve('TIMEOUT'); }, 12000);
      window.__tcgOcrCallbacks[id] = (res) => {
        clearTimeout(timer); delete window.__tcgOcrCallbacks[id];
        try { const r = JSON.parse(res); resolve(r && r.ok ? r.lines : ('ERR:' + String(res).slice(0, 90))); }
        catch (e) { resolve('PARSE:' + String(res).slice(0, 90)); }
      };
      window.__tcgOcrResolve = window.__tcgOcrResolve || ((cbId, obj) => {
        const cb = (window.__tcgOcrCallbacks || {})[cbId];
        if (cb) cb(JSON.stringify(obj));
      });
      try { window.TCGAndroidBridge.recognizeTextRoiAsync(url, id, mode); }
      catch (e) { clearTimeout(timer); delete window.__tcgOcrCallbacks[id]; resolve('EXC:' + String(e).slice(0, 90)); }
    });
  };
  const cropBottom = async (imgUrl, label) => {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = imgUrl; });
    const W0 = img.naturalWidth, H0 = img.naturalHeight;
    const rx0 = 0.01, rx1 = 0.70, ry0 = 0.88, ry1 = 1.0;
    const srcW = Math.max(8, Math.round((rx1 - rx0) * W0));
    const srcH = Math.max(8, Math.round((ry1 - ry0) * H0));
    const sc = Math.max(0.5, Math.min(3.2, 1600 / Math.max(srcW, 120))) * 1.55;
    const zc = document.createElement('canvas');
    zc.width = Math.max(16, Math.round(srcW * sc));
    zc.height = Math.max(16, Math.round(srcH * sc));
    const zx = zc.getContext('2d');
    zx.imageSmoothingQuality = 'high';
    zx.drawImage(img, Math.round(rx0 * W0), Math.round(ry0 * H0), srcW, srcH, 0, 0, zc.width, zc.height);
    const lines = await native(zc.toDataURL('image/jpeg', 0.94), 'roi_auto_footer');
    zc.width = 0; zc.height = 0;
    return { label, dims: W0 + 'x' + H0, lines };
  };
  const out = {};
  out.original = await cropBottom(dataUrl, 'original');
  let dk = null;
  try { dk = await window.TCGGrading.deskewForScan(dataUrl, 'Pokemon'); } catch (e) { out.dkErr = String(e).slice(0, 120); }
  if (dk && dk.deskewed && dk.dataUrl) {
    out.deskewInfo = { deskewed: true, conf: dk.confidence || dk.conf || null, coverage: dk.coverage || null };
    out.deskewed = await cropBottom(dk.dataUrl, 'deskewed');
  } else {
    out.deskewInfo = { deskewed: false, keys: dk ? Object.keys(dk).slice(0, 8) : null };
  }
  return out;
}"""

async def main():
    target = sys.argv[1] if len(sys.argv) > 1 else 'mtg_ltr_246_fr.jpg'
    path = os.path.join(BENCH, target)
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
        await page.evaluate("""() => { for (const x of document.querySelectorAll('button')) { if ((x.textContent||'').includes('Passer pour')) { x.click(); return; } } }""")
        b64 = base64.b64encode(open(path, 'rb').read()).decode()
        mime = 'image/webp' if path.endswith('.webp') else 'image/jpeg'
        r = await asyncio.wait_for(page.evaluate(JS, {'b64': b64, 'mime': mime}), timeout=90)
        print('deskew:', r.get('deskewInfo'), '| err:', r.get('dkErr'))
        for key in ('original', 'deskewed'):
            t = r.get(key)
            if not t: continue
            print('== %s dims=%s' % (key, t['dims']))
            lines = t.get('lines')
            if isinstance(lines, list):
                for ln in lines[:10]: print('   ', ln)
            else:
                print('   ', lines)
        try:
            await br.close()
        except Exception:
            pass

asyncio.run(main())
