# -*- coding: utf-8 -*-
import asyncio, sys, subprocess, json
sys.stdout.reconfigure(encoding="utf-8")
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"
def sh(*a): return subprocess.run([ADB, "-s", "emulator-5554"] + list(a), capture_output=True, text=True, timeout=30).stdout.strip()
async def main():
    sh("shell", "pm grant app.tcgquant.classeur android.permission.CAMERA")
    out = sh("shell", "cat /proc/net/unix"); sock = [l.rsplit(" ", 1)[-1].lstrip("@") for l in out.splitlines() if "webview_devtools_remote" in l][-1]
    sh("forward", "tcp:9222", "localabstract:%s" % sock)
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp("http://localhost:9222")
        page = [pg for ctx in b.contexts for pg in ctx.pages if "localhost" in (pg.url or "")][0]
        await page.evaluate("window.TCGScan.open()")
        await asyncio.sleep(6)
        r = await page.evaluate("""async () => {
          const v = document.getElementById('tcgScanVideo');
          const out = {video: v ? [v.videoWidth, v.videoHeight, v.readyState] : null, hasIC: typeof window.ImageCapture};
          try {
            const tr = v.srcObject.getVideoTracks()[0];
            out.settings = tr.getSettings ? {w: tr.getSettings().width, h: tr.getSettings().height} : null;
            const t0 = performance.now();
            const ic = new ImageCapture(tr); const caps = await ic.getPhotoCapabilities(); out.caps = {w: caps.imageWidth && [caps.imageWidth.min, caps.imageWidth.max], h: caps.imageHeight && [caps.imageHeight.min, caps.imageHeight.max]}; const blob = await Promise.race([ic.takePhoto({imageWidth: caps.imageWidth.max, imageHeight: caps.imageHeight.max}), new Promise(r => setTimeout(() => r(null), 5000))]);
            out.photoMs = Math.round(performance.now() - t0);
            if (blob) { const bmp = await createImageBitmap(blob); out.photo = [bmp.width, bmp.height, blob.size]; }
            else out.photo = 'timeout';
          } catch (e) { out.err = String(e).slice(0, 160); }
          return out;
        }""")
        print("CAMERA:", json.dumps(r))
        await page.evaluate("window.TCGScan.close()")
        await b.close()
asyncio.run(main())
