# -*- coding: utf-8 -*-
# Isole la difference pipeline vs sonde : clamping y1 a 1.0 + math exacte du pipeline
import asyncio, base64, os, subprocess, sys

BENCH = r'C:\Users\Parents Serri\Desktop\TCG_Analyzer\audit_mobile\bench'

def sh(*a):
    adb = r'C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe'
    return subprocess.run([adb, '-s', 'emulator-5554'] + list(a), capture_output=True, text=True).stdout

JS = r"""async ({b64, mime}) => {
  const dataUrl = 'data:' + mime + ';base64,' + b64;
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataUrl; });
  const W0 = img.naturalWidth, H0 = img.naturalHeight;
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
  // math EXACTE du pipeline (runProfileRoi) : rx/ry clames a [0,1], scale identique
  const pipeCrop = (x0, y0, x1, y1, mult) => {
    const rx0 = Math.max(0, x0), rx1 = Math.min(1, x1), ry0 = Math.max(0, y0), ry1 = Math.min(1, y1);
    const srcW = Math.max(8, Math.round((rx1 - rx0) * W0));
    const srcH = Math.max(8, Math.round((ry1 - ry0) * H0));
    const sc = Math.max(0.5, Math.min(3.2, 1600 / Math.max(srcW, 120))) * mult;
    const zc = document.createElement('canvas');
    zc.width = Math.max(16, Math.round(srcW * sc));
    zc.height = Math.max(16, Math.round(srcH * sc));
    const zx = zc.getContext('2d');
    zx.imageSmoothingQuality = 'high';
    zx.drawImage(img, Math.round(rx0 * W0), Math.round(ry0 * H0), srcW, srcH, 0, 0, zc.width, zc.height);
    return { url: zc.toDataURL('image/jpeg', 0.94), dims: zc.width + 'x' + zc.height + ' srcW=' + srcW + ' srcH=' + srcH + ' sc=' + sc.toFixed(2) };
  };
  const out = { W0, H0, tests: {} };
  // A : math exacte du pipeline (y1 clame a 1.0)
  const a = pipeCrop(0.01, 0.88, 0.70, 1.02, 1.55);
  out.tests.A_pipeline_exact = { dims: a.dims, lines: await native(a.url, 'roi_auto_footer') };
  // B : sans clamping (ma sonde d avant)
  const bx0 = 0.01, by0 = 0.88, bx1 = 0.70, by1 = 1.02;
  const srcW = Math.max(8, Math.round((bx1 - bx0) * W0));
  const srcH = Math.max(8, Math.round((by1 - by0) * H0));
  const sc = Math.max(0.5, Math.min(3.2, 1600 / Math.max(srcW, 120))) * 1.55;
  const zc = document.createElement('canvas');
  zc.width = Math.max(16, Math.round(srcW * sc));
  zc.height = Math.max(16, Math.round(srcH * sc));
  const zx = zc.getContext('2d');
  zx.imageSmoothingQuality = 'high';
  zx.drawImage(img, Math.round(bx0 * W0), Math.round(by0 * H0), srcW, srcH, 0, 0, zc.width, zc.height);
  out.tests.B_non_clampe = { dims: zc.width + 'x' + zc.height + ' srcH=' + srcH, lines: await native(zc.toDataURL('image/jpeg', 0.94), 'roi_auto_footer') };
  // C : pipeline exact mais roi simple
  out.tests.C_pipeline_roi_simple = { lines: await native(a.url, 'roi') };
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
        print('image: %dx%d' % (r['W0'], r['H0']))
        for name, t in r['tests'].items():
            print('== %s %s' % (name, t.get('dims', '')))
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
