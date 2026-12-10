# -*- coding: utf-8 -*-
"""Banc de test identification scanner : vraies images de cartes -> TCGScan.identifyFromImage sur emulateur.
Usage: python -B bench_scan.py [--degrade]   (necessite emulateur + app lancee)"""
import asyncio, json, sys, urllib.request, os, base64, subprocess, time
sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
BENCH = os.path.join(HERE, "bench")
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"
UA = {"User-Agent": "TCGQuantBench/1.0", "Accept": "application/json"}

def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40).read()

POKEMON_IDS = ["base1-4", "neo1-9", "dp1-3", "bw1-20", "xy1-146", "sm1-21", "swsh7-215", "sv01-198",
               "sv03.5-199", "sv03.5-25", "sv04.5-232", "xyp-XY124", "svp-44", "sv02-185", "swsh9-TG05", "sv08-238"]

def build_set():
    cards = []
    for cid in POKEMON_IDS:
        p = os.path.join(BENCH, "pk_" + cid.replace(".", "_") + ".webp")
        meta_p = p + ".json"
        try:
            if not os.path.exists(meta_p):
                d = json.loads(fetch("https://api.tcgdex.net/v2/fr/cards/" + cid))
                if not d.get("image"):
                    print("skip (pas d'image FR):", cid); continue
                open(p, "wb").write(fetch(d["image"] + "/high.webp"))
                json.dump({"tcg": "Pokemon", "id": d["id"], "name": d["name"], "num": str(d.get("localId")), "set": d["set"]["name"]}, open(meta_p, "w", encoding="utf-8"), ensure_ascii=False)
            cards.append((p, json.load(open(meta_p, encoding="utf-8"))))
        except Exception as e:
            print("skip", cid, repr(e)[:80])
    for path in ["ltr/246/fr", "ltr/246", "mh2/138", "dmu/107"]:
        p = os.path.join(BENCH, "mtg_" + path.replace("/", "_") + ".jpg"); meta_p = p + ".json"
        try:
            if not os.path.exists(meta_p):
                d = json.loads(fetch("https://api.scryfall.com/cards/" + path)); time.sleep(0.15)
                open(p, "wb").write(fetch(d["image_uris"]["large"]))
                json.dump({"tcg": "MTG", "id": d["id"], "name": d.get("printed_name") or d["name"], "name_en": d["name"], "num": d["collector_number"], "set": d["set_name"]}, open(meta_p, "w", encoding="utf-8"), ensure_ascii=False)
            cards.append((p, json.load(open(meta_p, encoding="utf-8"))))
        except Exception as e:
            print("skip mtg", path, repr(e)[:80])
    for q in ["Elsa - Spirit of Winter", "Mickey Mouse - Brave Little Tailor"]:
        p = os.path.join(BENCH, "lor_" + q[:5] + ".jpg"); meta_p = p + ".json"
        try:
            if not os.path.exists(meta_p):
                d = json.loads(fetch("https://api.lorcast.com/v0/cards/search?q=" + urllib.request.quote(q)))["results"][0]
                open(p, "wb").write(fetch(d["image_uris"]["digital"]["normal"]))
                json.dump({"tcg": "Lorcana", "id": d["id"], "name": d["name"], "num": str(d["collector_number"]), "set": d["set"]["name"]}, open(meta_p, "w", encoding="utf-8"), ensure_ascii=False)
            cards.append((p, json.load(open(meta_p, encoding="utf-8"))))
        except Exception as e:
            print("skip lorcana", q, repr(e)[:80])
    return cards

def sh(*a):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(a), capture_output=True, text=True, timeout=30).stdout.strip()

JS = r"""async ({b64, mime, degrade, nonumber}) => {
  let dataUrl = 'data:' + mime + ';base64,' + b64;
  const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataUrl; });
  if (degrade) {
    // simule une photo : carte plus petite, inclinee, sur fond bois, flou leger, reflet
    const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 1600; const c = cv.getContext('2d');
    c.fillStyle = '#6b4a2e'; c.fillRect(0, 0, 1200, 1600);
    c.save(); c.translate(600, 800); c.rotate(4 * Math.PI / 180); c.filter = 'blur(1.2px) brightness(0.92)';
    c.drawImage(im, -390, -545, 780, 1090);
    if (nonumber) { c.fillStyle = '#000'; c.fillRect(-400, -545 + 1090 * 0.84, 800, 1090 * 0.16 + 40); }
    c.restore();
    const g = c.createLinearGradient(300, 300, 800, 900); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,0.28)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, 1200, 1600);
    dataUrl = cv.toDataURL('image/jpeg', 0.8);
  } else {
    const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight; const cx = cv.getContext('2d'); cx.drawImage(im, 0, 0);
    if (nonumber) { cx.fillStyle = '#000'; cx.fillRect(0, Math.floor(im.naturalHeight * 0.85), im.naturalWidth, Math.ceil(im.naturalHeight * 0.15) + 2); }
    dataUrl = cv.toDataURL('image/jpeg', 0.92);
  }
  let ocr = null;
  try { ocr = JSON.parse(window.TCGAndroidBridge.recognizeTextBase64(dataUrl)); } catch (e) {}
  const t0 = performance.now();
  let best = null, err = null;
  try { best = await window.TCGScan.identifyFromImage(dataUrl, '', 'file', {silentSheet: true}); } catch (e) { err = String(e).slice(0, 200); }
  const sd = (window.TCGScan.getState().lastScanDetails) || {};
  const blocks = (ocr && ocr.blocks) || [];
  return { err, ms: Math.round(performance.now() - t0),
    best: best ? {name: best.full_name, num: best.card_num, set: best.set_name, tcg: best.tcg, rid: best.remote_id || null, failed: !!best.identification_failed, price: best.price} : null,
    mode: sd.identification_mode, method: sd.method, codes: sd.detected_codes, nums: sd.detected_numbers, uni: sd.detected_universe, ocr_lines_sd: sd.ocr_lines,
    nCand: (window.TCGScan.getState().candidates || []).length,
    cands: (window.TCGScan.getState().candidates || []).slice(0, 4).map(c => (c.full_name || '') + ' #' + (c.card_num || '') + ' [' + (c.set_name || '') + ']'),
    ocrN: ocr && ocr.lines ? ocr.lines.length : 0,
    top: blocks.filter(b => b.zone === 'top').map(b => b.text).slice(0, 5),
    bottom: blocks.filter(b => b.zone === 'bottom').map(b => b.text).slice(0, 8) };
}"""

def norm_num(s):
    return str(s or "").split("/")[0].strip().upper().lstrip("0")

async def main():
    degrade = "--degrade" in sys.argv
    nonumber = "--no-number" in sys.argv
    cards = build_set()
    print("Cartes de test:", len(cards), "| degrade:", degrade, "| no-number:", nonumber)
    out = sh("shell", "cat /proc/net/unix"); sock = None
    for line in out.splitlines():
        if "webview_devtools_remote" in line: sock = line.rsplit(" ", 1)[-1].lstrip("@")
    sh("forward", "tcp:9222", "localabstract:%s" % sock)
    from playwright.async_api import async_playwright
    results = []
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp("http://localhost:9222")
        page = None
        for ctx in b.contexts:
            for pg in ctx.pages:
                if "localhost" in (pg.url or ""): page = pg
        page = page or b.contexts[0].pages[0]
        await page.evaluate("""() => { for (const x of document.querySelectorAll('button')) { if ((x.textContent||'').includes('Passer pour')) { x.click(); return; } } }""")
        ok = 0
        for path, meta in cards:
            b64 = base64.b64encode(open(path, "rb").read()).decode()
            mime = "image/webp" if path.endswith(".webp") else "image/jpeg"
            try:
                r = await asyncio.wait_for(page.evaluate(JS, {"b64": b64, "mime": mime, "degrade": degrade, "nonumber": nonumber}), timeout=90)
            except Exception as e:
                r = {"err": "timeout/" + repr(e)[:80], "best": None}
            best = r.get("best") or {}
            good = bool(best) and not best.get("failed") and norm_num(best.get("num")) == norm_num(meta["num"]) and (
                (best.get("rid") and str(best["rid"]).lower() == str(meta["id"]).lower()) or meta["set"].lower() in str(best.get("set") or "").lower() or (str(best.get("set") or "").lower() and str(best.get("set") or "").lower() in meta["set"].lower())) and (meta["tcg"] != "MTG" or meta["name"].lower() == str(best.get("name") or "").lower())
            ok += 1 if good else 0
            r["expected"] = meta; r["ok"] = good; results.append(r)
            print(("OK  " if good else "FAIL"), meta["tcg"], "|", meta["name"], "#" + meta["num"], "[" + meta["set"] + "]",
                  "=>", (best.get("name"), best.get("num"), best.get("set")) if best else None, "| mode:", r.get("mode"), "| ms:", r.get("ms"))
            if not good:
                print("      top:", r.get("top"), "\n      bottom:", r.get("bottom"), "\n      codes:", r.get("codes"), "nums:", r.get("nums"), "uni:", r.get("uni"), "\n      cands:", r.get("cands"), "| method:", r.get("method"), "| err:", r.get("err"))
        print("\nSCORE: %d/%d" % (ok, len(cards)))
        json.dump(results, open(os.path.join(HERE, "bench_results%s.json" % ("_degrade" if degrade else ("_nonumber" if nonumber else ""))), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        await b.close()

asyncio.run(main())
