# -*- coding: utf-8 -*-
"""Validation Banc d'Expertise : acquisition, passe optique, 4 lentilles, verdict."""
import asyncio, base64, json, subprocess, sys
from pathlib import Path

ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"
ROOT = Path(__file__).resolve().parent.parent.parent
IMG_F = ROOT / "tools" / "scan_bench" / "bench" / "mtg_dmu_107.jpg"
IMG_B = ROOT / "tools" / "scan_bench" / "bench" / "mtg_ltr_246.jpg"

def sh(*args):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(args), capture_output=True, text=True, timeout=30).stdout.strip()

def b64(p):
    return base64.b64encode(Path(p).read_bytes()).decode()

def file_expr(b64s, name):
    return f"""async () => {{
      const bin = atob({json.dumps(b64s)});
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const f = new File([arr], {json.dumps(name)}, {{type: 'image/jpeg'}});
      await window.handleFrontScan.name; // noop
      return f.size;
    }}"""

async def main():
    out0 = sh("shell", "cat /proc/net/unix")
    sock = None
    for line in out0.splitlines():
        if "webview_devtools_remote" in line:
            sock = line.rsplit(" ", 1)[-1].lstrip("@")
    if not sock:
        print(json.dumps({"erreur": "pas de socket"})); sys.exit(1)
    sh("forward", "tcp:9222", "localabstract:" + sock)
    from playwright.async_api import async_playwright
    res = {}
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp("http://localhost:9222")
        page = None
        for ctx in b.contexts:
            for pg in ctx.pages:
                if "localhost" in (pg.url or ""):
                    page = pg
        page = page or b.contexts[0].pages[0]
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))

        # === 0. Onglet gradation + launcher ===
        await page.evaluate("() => { if (typeof navigate === 'function') navigate('grading'); }")
        await asyncio.sleep(1.2)
        # le scan optique est une feature Pro : octroi test sinon le quota gratuit
        # epuise renvoie null et le banc retombe sur l'acquisition
        await page.evaluate("() => { if (window.TCGPro && window.TCGPro.grantPro) window.TCGPro.grantPro('bench_probe'); }")
        res['boot'] = await page.evaluate("""() => ({
          bench: !!(window.TCGGradingBench && window.TCGGradingBench.version),
          hooks: !!(window.TCGGrading && window.TCGGrading.applyCaliper && window.TCGGrading.setManualSubgrade && window.TCGGrading.renderEncapsulatedSlabHtml),
          launcher: !!document.getElementById('tcgBenchOpenBtn')
        })""")

        # === 1. Injecte Recto + Verso via les handlers classiques ===
        for side, img, name in (('front', IMG_F, 'mtg_dmu_107.jpg'), ('back', IMG_B, 'mtg_ltr_246.jpg')):
            handler = 'handleFrontScan' if side == 'front' else 'handleBackScan'
            await page.evaluate(f"""async () => {{
              const bin = atob({json.dumps(b64(img))});
              const arr = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
              const f = new File([arr], {json.dumps(name)}, {{type: 'image/jpeg'}});
              await window.{handler}(f);
            }}""")
            await asyncio.sleep(0.6)

        # === 2. Ouvre le banc ===
        await page.evaluate("""() => {
          const b = document.getElementById('tcgBenchOpenBtn');
          if (b) b.click(); else window.TCGGradingBench.open();
        }""")
        await asyncio.sleep(0.8)
        # un rapport deja present ouvre le banc directement en inspect/verdict :
        # remonter jusqu'a la phase acquire via les boutons retour reels
        for _ in range(4):
            if await page.evaluate("() => !!document.getElementById('tqbGoPass')"):
                break
            await page.evaluate("""() => {
              const b = document.getElementById('tqbBackAcquire') || document.getElementById('tqbBackInspect');
              if (b) b.click();
            }""")
            await asyncio.sleep(0.5)
        res['acquire'] = await page.evaluate("""() => ({
          phase_modal: !!document.getElementById('tcgBenchModal'),
          plate: !!document.getElementById('tqbPlate'),
          gauges: document.querySelectorAll('#tcgBenchModal .tqb-gauge').length,
          go_disabled: document.getElementById('tqbGoPass') ? document.getElementById('tqbGoPass').disabled : null,
          side_tabs: document.querySelectorAll('#tcgBenchModal .tqb-side-tab').length
        })""")
        await page.screenshot(path="bench_1_acquire.png")

        # === 3. Lance la passe optique ===
        await page.evaluate("() => { document.getElementById('tqbGoPass').click(); }")
        await asyncio.sleep(2.2)
        res['pass_mid'] = await page.evaluate("""() => ({
          stage: !!document.getElementById('tqbPassStage'),
          raw_img: !!document.getElementById('tqbPassRaw'),
          lines_on: [...document.querySelectorAll('.tqb-pass-line')].filter(e => e.className.includes('on') || e.className.includes('done')).length
        })""")
        await page.screenshot(path="bench_2_pass.png")
        # attendre l'inspection (analyse + replay ~4-8 s)
        for _ in range(45):
            if await page.evaluate("() => !!document.getElementById('tqbStageCanvas')"):
                break
            await asyncio.sleep(0.7)
        stage_ok = await page.evaluate("() => !!document.getElementById('tqbStageCanvas')")
        res['dbg'] = await page.evaluate("""() => {
          const d = (window.TCGGradingBench && window.TCGGradingBench._debug) ? window.TCGGradingBench._debug() : {};
          return {phase: d.phase, trace: d.trace || null, decodeErr: d.decodeErr || null,
                  frec: !!(window.TCGGrading.getSideRecord && window.TCGGrading.getSideRecord('front'))};
        }""")
        if not stage_ok:
            res['fatal'] = 'analyse: pas de stage apres la passe'
            res['errors'] = errors[:12]
            print(json.dumps(res, indent=2, ensure_ascii=False, default=str))
            await b.close()
            return

        res['inspect'] = await page.evaluate("""() => ({
          stage: !!document.getElementById('tqbStageCanvas'),
          lenses: document.querySelectorAll('#tcgBenchModal .tqb-lens').length,
          pill: (document.querySelector('#tqbGradePill .tqb-grade-pill')||{}).textContent || '',
          hud: (document.getElementById('tqbHud')||{}).textContent || '',
          report: !!(window.TCGGrading.getCurrentReport && window.TCGGrading.getCurrentReport()),
          grade: (window.TCGGrading.getCurrentReport()||{}).grade || null
        })""")
        await asyncio.sleep(0.6)
        await page.screenshot(path="bench_3_caliper.png")

        # === 3b. Drag du caliper gauche : mesure + note live ===
        geo = await page.evaluate("""() => {
          const st = document.getElementById('tqbStage');
          const cv = document.getElementById('tqbStageCanvas');
          if (!st || !cv) return null;
          const sr = st.getBoundingClientRect();
          const rec = window.TCGGrading.getSideRecord('front');
          if (!rec || !rec.guides) return null;
          const imgW = rec.normalized_width || 1280, imgH = rec.normalized_height || 1790;
          const s = Math.min(sr.width / imgW, sr.height / imgH);
          const dw = imgW * s, dh = imgH * s;
          const x = (sr.width - dw) / 2, y = (sr.height - dh) / 2;
          return {lx: sr.left + x + rec.guides.left * dw, my: sr.top + y + dh / 2, x, y, dw, dh, left: sr.left, top: sr.top};
        }""")
        res['caliper_geo'] = geo
        if geo:
            before = res['inspect']['grade']
            await page.mouse.move(geo['lx'], geo['my'])
            await page.mouse.down()
            await page.mouse.move(geo['lx'] + geo['dw'] * 0.02, geo['my'], steps=6)
            await page.mouse.up()
            await asyncio.sleep(0.5)
            after = await page.evaluate("() => { const r = window.TCGGrading.getCurrentReport(); return {grade: r && r.grade, rec: window.TCGGrading.getSideRecord('front').lr_short, mode: window.TCGGrading.getSideRecord('front').centering_mode}; }")
            res['caliper_drag'] = {'before': before, 'after': after}
            await page.screenshot(path="bench_3b_caliper_drag.png")

        # === 4. Microscope ===
        await page.evaluate("() => { document.querySelector('[data-lens=microscope]').click(); }")
        for _ in range(20):
            if await page.evaluate("() => document.querySelectorAll('#tqbMicroGrid .tqb-micro-cell').length >= 4"):
                break
            await asyncio.sleep(0.5)
        await asyncio.sleep(0.3)
        res['micro'] = await page.evaluate("""() => ({
          cells: document.querySelectorAll('#tqbMicroGrid .tqb-micro-cell').length,
          findings: document.querySelectorAll('#tqbFindings [data-finding]').length,
          scores: [...document.querySelectorAll('.tqb-micro-score')].map(e => e.textContent)
        })""")
        await page.screenshot(path="bench_4_micro.png")

        # zoom coin + constat
        await page.evaluate("() => { document.querySelector('#tqbMicroGrid .tqb-micro-cell').click(); }")
        await asyncio.sleep(0.5)
        res['zoom'] = await page.evaluate("() => !!document.getElementById('tqbZoomCanvas') && !document.getElementById('tqbZoom').hidden")
        await page.screenshot(path="bench_4b_zoom.png")
        await page.evaluate("() => { const z = document.getElementById('tqbZoomClose'); if (z) z.click(); }")
        # constat rapide -> sous-note Coins
        await page.evaluate("() => { const b = [...document.querySelectorAll('#tqbFindings [data-finding]')].find(x => x.dataset.finding === '7.5'); if (b) b.click(); }")
        await asyncio.sleep(0.6)
        res['finding_applied'] = await page.evaluate("""() => ({
          manual: window.TCGGrading.getManualSubgrades(),
          corners: (window.TCGGrading.getCurrentReport()||{}).subgrades?.corners?.score
        })""")

        # === 5. Optique ===
        await page.evaluate("() => { document.querySelector('[data-lens=optics]').click(); }")
        await asyncio.sleep(0.7)
        res['optics_natural'] = await page.evaluate("() => !!document.getElementById('tqbStageCanvas')")
        await page.evaluate("() => { document.querySelector('[data-omode=whitening]').click(); }")
        await asyncio.sleep(0.9)
        await page.screenshot(path="bench_5_whitening.png")
        await page.evaluate("() => { document.querySelector('[data-omode=contours]').click(); }")
        await asyncio.sleep(1.4)
        await page.screenshot(path="bench_5b_contours.png")
        res['optics'] = await page.evaluate("() => document.querySelector('[data-omode=contours]').classList.contains('on')")

        # === 6. Physique ===
        await page.evaluate("() => { document.querySelector('[data-lens=physical]').click(); }")
        await asyncio.sleep(0.6)
        res['physical'] = await page.evaluate("""() => ({
          questions: document.querySelectorAll('#tqbChecklist [data-q]').length,
          checklist_visible: !document.getElementById('tqbChecklist').hidden
        })""")
        # reponse "1-2 legeres" aux rayures -> cap surface 8.5
        await page.evaluate("() => { const b = document.querySelector('#tqbChecklist [data-q=scratches][data-v=light]'); if (b) b.click(); }")
        await asyncio.sleep(0.7)
        res['physical_applied'] = await page.evaluate("""() => ({
          manual: window.TCGGrading.getManualSubgrades(),
          surface: (window.TCGGrading.getCurrentReport()||{}).subgrades?.surface?.score,
          grade: (window.TCGGrading.getCurrentReport()||{}).grade
        })""")
        await page.screenshot(path="bench_6_physical.png")

        # === 7. Verdict (3 onglets) ===
        await page.evaluate("() => { document.getElementById('tqbGoVerdict').click(); }")
        for _ in range(14):
            if await page.evaluate("() => !!document.getElementById('tqbSlab')"):
                break
            await asyncio.sleep(0.5)
        await asyncio.sleep(0.3)
        res['verdict'] = await page.evaluate("""() => ({
          slab: !!document.getElementById('tqbSlab'),
          radar: !!document.querySelector('#tqbVerdictBody svg'),
          tabs: document.querySelectorAll('#tcgBenchModal .tqb-tab').length
        })""")
        await page.screenshot(path="bench_7_verdict.png")
        await page.evaluate("() => { document.querySelector('[data-vtab=arbitrage]').click(); }")
        await asyncio.sleep(0.7)
        res['arbitrage'] = await page.evaluate("""() => ({
          out: (document.getElementById('tqbBeOut')||{}).textContent?.slice(0, 120) || '',
          ev: !!document.querySelector('#tqbBeOut')
        })""")
        await page.screenshot(path="bench_8_arbitrage.png")
        await page.evaluate("() => { document.querySelector('[data-vtab=certif]').click(); }")
        await asyncio.sleep(0.5)
        res['certif'] = await page.evaluate("""() => ({
          btns: [...document.querySelectorAll('#tqbVerdictBody button')].map(e => e.textContent.trim().slice(0, 40))
        })""")
        await page.screenshot(path="bench_9_certif.png")

        # === 8. Fermeture ===
        await page.evaluate("() => { document.getElementById('tqbCloseBtn').click(); }")
        await asyncio.sleep(0.5)
        res['closed'] = await page.evaluate("() => !document.getElementById('tcgBenchModal')")
        res['errors'] = errors[:12]
        print(json.dumps(res, indent=2, ensure_ascii=False, default=str))
        await b.close()

asyncio.run(main())
