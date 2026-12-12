# -*- coding: utf-8 -*-
"""Validation des 3 fixes mobiles : scanner (Play/reticule), scroll header, onglets Alertes."""
import asyncio, json, subprocess, sys
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"
def sh(*args):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(args), capture_output=True, text=True, timeout=30).stdout.strip()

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
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp("http://localhost:9222")
        page = None
        for ctx in b.contexts:
            for pg in ctx.pages:
                if "localhost" in (pg.url or ""):
                    page = pg
        page = page or b.contexts[0].pages[0]
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:160]))

        # === 1. Scanner ===
        await page.evaluate("() => { if (window.TCGScan) TCGScan.open({scanMode:'solo'}); }")
        await asyncio.sleep(3.0)
        scan = await page.evaluate("""() => {
          const v = document.getElementById('tcgScanVideo');
          const modal = document.getElementById('tcgScanModal');
          const ret = document.querySelector('.tcg-scan-reticle-wrap');
          const wrap = document.querySelector('.tcg-scan-stability-wrap');
          const st = document.querySelector('.tcg-scan-stage');
          const r = ret && ret.getBoundingClientRect();
          return {
            video_hidden: v ? v.hidden : null,
            video_src: v && v.srcObject ? 'live' : 'none',
            no_stream_cls: modal ? modal.classList.contains('is-no-stream') : null,
            is_error_pill: wrap ? wrap.classList.contains('is-error') : null,
            status_txt: (document.getElementById('tcgScanStatusText')||{}).textContent || '',
            reticle: r ? {w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight} : null,
            pct_visible: (() => { const e = document.getElementById('tcgScanStabilityPct'); return e ? getComputedStyle(e).display !== 'none' : null; })(),
            beam_visible: (() => { const e = document.getElementById('tcgScanBeam'); return e ? getComputedStyle(e).display !== 'none' : null; })()
          };
        }""")
        await page.screenshot(path="fix_scanner.png")
        await page.evaluate("() => { const c = document.getElementById('tcgScanCloseBtn'); if (c) c.click(); }")
        await asyncio.sleep(0.6)

        # === 2. Onglets Alertes + cloche ===
        await page.evaluate("() => { if (typeof navigate === 'function') navigate('watch'); }")
        await asyncio.sleep(1.6)
        tabs = await page.evaluate("""() => {
          const row = document.querySelector('.watch-subnav-row');
          const tabs = document.getElementById('watchSubTabs');
          const gear = document.querySelector('.watch-notif-gear-btn');
          const rr = row && row.getBoundingClientRect();
          const gr = gear && gear.getBoundingClientRect();
          const over = rr && gr ? (gr.right <= rr.right + 1) : null;
          return {
            row_present: Boolean(row),
            tabs_grid: tabs ? getComputedStyle(tabs).display : null,
            btn_count: tabs ? tabs.querySelectorAll('button').length : 0,
            labels: tabs ? Array.from(tabs.querySelectorAll('button')).map(b => b.textContent.trim()) : [],
            gear_present: Boolean(gear), gear_in_bounds: over, vw: innerWidth,
            row_right: rr ? Math.round(rr.right) : null, gear_right: gr ? Math.round(gr.right) : null
          };
        }""")
        await page.screenshot(path="fix_alertes_tabs.png")

        # === 3. Clic cloche -> panneau notifications unifie ===
        await page.evaluate("() => { const g = document.querySelector('.watch-notif-gear-btn'); if (g) g.click(); }")
        await asyncio.sleep(1.2)
        notif = await page.evaluate("""() => {
          const card = document.getElementById('wNativeNotifCard');
          const form = document.getElementById('watchConfigForm');
          const det = form ? form.querySelector('details.watch-adv-push') : null;
          const testBtn = document.getElementById('wTestNativeNotifBtn');
          const all = (document.getElementById('watchRoot')||document.body).innerText || '';
          return {
            native_card: Boolean(card),
            adv_details_folded: det ? !det.open : null,
            test_btn_outlined: testBtn ? testBtn.classList.contains('watch-btn-outline') : null,
            jargon_cloudflare: all.includes('Cloudflare') || all.includes('Worker'),
            navigateur_only: all.includes('Navigateur uniquement'),
            browser_row_visible: Boolean(document.getElementById('wBrowserNotifyCheck'))
          };
        }""")
        await page.screenshot(path="fix_notifications.png")

        # === 4. Scroll : header sticky ne passe pas sous la barre ===
        await page.evaluate("() => { const t = document.querySelector('[data-wtab=\"targets\"]'); if (t) t.click(); }")
        await asyncio.sleep(0.9)
        scroll = await page.evaluate("""() => {
          const hdr = document.querySelector('main > header.spread');
          const main = document.querySelector('main');
          main.parentElement === document.body ? window.scrollTo(0, 600) : main.scrollTop = 600;
          const r = hdr.getBoundingClientRect();
          const cs = getComputedStyle(hdr);
          return { pos: cs.position, top: Math.round(r.top), sticky_top: cs.top, bg: cs.backgroundColor.slice(0,30), vh: innerHeight };
        }""")
        await page.screenshot(path="fix_scroll_header.png")

        print(json.dumps({"scan": scan, "tabs": tabs, "notif": notif, "scroll": scroll, "errors": errors}, ensure_ascii=False))
        await b.close()

asyncio.run(main())
