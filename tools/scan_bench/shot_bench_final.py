# -*- coding: utf-8 -*-
"""Captures framebuffer finales du banc (acquisition + microscope + caliper)."""
import asyncio, json, subprocess, sys
from pathlib import Path

ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"
OUT = Path(__file__).resolve().parent

def screencap(name):
    p = subprocess.run([ADB, "-s", "emulator-5554", "exec-out", "screencap", "-p"],
                       capture_output=True, timeout=30)
    (OUT / name).write_bytes(p.stdout)
    print(name, len(p.stdout))

def sh(*a):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(a), capture_output=True, text=True, timeout=30).stdout.strip()

async def main():
    out0 = sh("shell", "cat /proc/net/unix")
    sock = None
    for line in out0.splitlines():
        if "webview_devtools_remote" in line:
            sock = line.rsplit(" ", 1)[-1].lstrip("@")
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
        await page.evaluate("() => { if (typeof navigate === 'function') navigate('grading'); }")
        await asyncio.sleep(1.0)
        await page.evaluate("() => { const b=document.getElementById('tcgBenchOpenBtn'); if(b) b.click(); else window.TCGGradingBench.open(); }")
        await asyncio.sleep(1.2)
        # remonter en acquire si besoin
        for _ in range(4):
            if await page.evaluate("() => !!document.getElementById('tqbGoPass')"):
                break
            await page.evaluate("""() => {
              const b = document.getElementById('tqbBackAcquire') || document.getElementById('tqbBackInspect');
              if (b) b.click(); }""")
            await asyncio.sleep(0.5)
        await asyncio.sleep(1.5)  # laisser le preflight se calculer
        screencap("fin_acquire.png")
        # micro : remonter en inspect puis lentille coins
        await page.evaluate("() => { const d = window.TCGGradingBench._debug(); d.phase='inspect'; window.TCGGradingBench.open ? null : null; }")
        await page.evaluate("""() => {
          const d = window.TCGGradingBench._debug();
          if (d.phase !== 'inspect') { /* force re-render via open path */ }
        }""")
        # mieux : utiliser le bouton verdict->inspect ou fermer/rouvrir
        await page.evaluate("() => { window.TCGGradingBench.close(); }")
        await asyncio.sleep(0.4)
        await page.evaluate("() => { window.TCGGradingBench.open(); }")
        await asyncio.sleep(1.5)
        ph = await page.evaluate("() => window.TCGGradingBench._debug().phase")
        print("phase apres reouverture:", ph)
        if ph == 'inspect':
            await page.evaluate("() => { document.querySelector('[data-lens=microscope]').click(); }")
            await asyncio.sleep(1.5)
            screencap("fin_micro.png")
            await page.evaluate("() => { document.querySelector('[data-lens=caliper]').click(); }")
            await asyncio.sleep(1.0)
            screencap("fin_caliper.png")
        await b.close()

asyncio.run(main())
