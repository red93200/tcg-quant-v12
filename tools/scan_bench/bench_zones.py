# -*- coding: utf-8 -*-
import asyncio, json, sys, os, base64, subprocess, urllib.request
sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__)); BENCH = os.path.join(HERE, "bench")
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"
def get(u): return json.loads(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "bench"}), timeout=30).read())
d = get("https://api.tcgdex.net/v2/fr/sets/sv03.5")
print("SET keys:", [k for k in d.keys() if k != "cards"], "| abbr:", d.get("abbreviation"), "| tcgOnline:", d.get("tcgOnline"), "| count:", d.get("cardCount"))
lst = get("https://api.tcgdex.net/v2/fr/sets"); print("sets fr:", len(lst), "| sample:", lst[-1])
print("official=165:", [s["id"] for s in lst if s["cardCount"]["official"] == 165], "| 191:", [s["id"] for s in lst if s["cardCount"]["official"] == 191], "| 111:", [s["id"] for s in lst if s["cardCount"]["official"] == 111], "| 91:", [s["id"] for s in lst if s["cardCount"]["official"] == 91], "| 203:", [s["id"] for s in lst if s["cardCount"]["official"] == 203])
JS = r"""async ({b64, mime}) => {
  const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'data:' + mime + ';base64,' + b64; });
  const W = im.naturalWidth, H = im.naturalHeight;
  const strip = (y0, y1, scale, enh) => { const cv = document.createElement('canvas'); const sh = Math.round((y1 - y0) * H); cv.width = Math.round(W * scale); cv.height = Math.round(sh * scale); const c = cv.getContext('2d'); c.imageSmoothingQuality = 'high'; if (enh) c.filter = 'grayscale(1) contrast(1.6)'; c.drawImage(im, 0, Math.round(y0 * H), W, sh, 0, 0, cv.width, cv.height); return cv.toDataURL('image/jpeg', 0.95); };
  const rd = (u) => { try { const r = JSON.parse(window.TCGAndroidBridge.recognizeTextBase64(u)); return (r.lines || []); } catch (e) { return ['ERR ' + e]; } };
  return { W, H, top3: rd(strip(0, 0.16, 3, false)), bot3: rd(strip(0.86, 1, 3, false)), bot3enh: rd(strip(0.86, 1, 3, true)), bot2: rd(strip(0.80, 1, 2, false)) };
}"""
def sh(*a): return subprocess.run([ADB, "-s", "emulator-5554"] + list(a), capture_output=True, text=True, timeout=30).stdout.strip()
async def main():
    out = sh("shell", "cat /proc/net/unix"); sock = [l.rsplit(" ", 1)[-1].lstrip("@") for l in out.splitlines() if "webview_devtools_remote" in l][-1]
    sh("forward", "tcp:9222", "localabstract:%s" % sock)
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp("http://localhost:9222")
        page = [pg for ctx in b.contexts for pg in ctx.pages if "localhost" in (pg.url or "")][0]
        for f in ["pk_neo1-9.webp", "pk_bw1-20.webp", "pk_swsh7-215.webp", "pk_sv03_5-199.webp", "pk_sv04_5-232.webp", "pk_xyp-XY124.webp", "pk_sv08-238.webp", "mtg_ltr_246_fr.jpg"]:
            path = os.path.join(BENCH, f)
            r = await page.evaluate(JS, {"b64": base64.b64encode(open(path, "rb").read()).decode(), "mime": "image/webp" if f.endswith("webp") else "image/jpeg"})
            print("\n##", f, r["W"], "x", r["H"]); [print("  ", k, ":", r[k]) for k in ("top3", "bot3", "bot3enh", "bot2")]
        await b.close()
asyncio.run(main())
