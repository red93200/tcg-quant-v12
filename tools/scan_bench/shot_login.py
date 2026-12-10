# -*- coding: utf-8 -*-
"""Captures de la page de connexion sur l'emulateur (etats : connexion, creation, erreur, connecte, sombre).
Usage: python -B shot_login.py   -> tools/scan_bench/shots/login_*.png"""
import asyncio, json, os, subprocess, sys
sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "shots"); os.makedirs(OUT, exist_ok=True)
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"

def sh(*a):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(a), capture_output=True, text=True, timeout=30).stdout.strip()

MEASURE = """() => {
  const page = document.querySelector('.lgn-page');
  const small = [...page.querySelectorAll('button, input:not([type=checkbox])')].filter(e => e.offsetParent)
    .map(e => ({ id: e.id || e.className, h: Math.round(e.getBoundingClientRect().height), w: Math.round(e.getBoundingClientRect().width) }))
    .filter(x => x.h < 44 || x.w < 44);
  const over = [...page.querySelectorAll('*')].filter(e => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 1).length;
  return { small, overflowX: over, scrollH: page.scrollHeight, clientH: page.clientHeight, vw: innerWidth, vh: innerHeight };
}"""

async def main():
    sock = None
    for line in sh("shell", "cat /proc/net/unix").splitlines():
        if "webview_devtools_remote" in line: sock = line.rsplit(" ", 1)[-1].lstrip("@")
    sh("forward", "tcp:9222", "localabstract:%s" % sock)
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp("http://localhost:9222")
        page = next((pg for ctx in b.contexts for pg in ctx.pages if "localhost" in (pg.url or "")), b.contexts[0].pages[0])
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        await page.evaluate("""() => { for (const x of document.querySelectorAll('button')) { if ((x.textContent||'').includes('Passer pour')) { x.click(); return; } } }""")
        await asyncio.sleep(0.5)

        async def shot(name):
            await asyncio.sleep(0.4)
            await page.screenshot(path=os.path.join(OUT, "login_%s.png" % name))

        await page.evaluate("() => document.getElementById('headerAccountAvatarBtn').click()")
        await shot("1_connexion")
        print("mesures connexion:", json.dumps(await page.evaluate(MEASURE), ensure_ascii=False))

        await page.evaluate("() => { document.getElementById('lgnSecret').value = 'abc'; document.getElementById('lgnIdent').value = 'reda@exemple.com'; document.getElementById('lgnSubmit').click(); }")
        await shot("2_erreur")

        await page.evaluate("() => document.getElementById('lgnTabRegister').click()")
        await shot("3_creation")
        print("mesures creation:", json.dumps(await page.evaluate(MEASURE), ensure_ascii=False))

        # parcours reel : creation de compte puis reconnexion
        await page.evaluate("""() => {
          const set = (id, v) => { document.getElementById(id).value = v; };
          set('lgnName', 'Reda Collection'); set('lgnIdent', 'banc.test@exemple.com'); set('lgnSecret', 'banc1234'); set('lgnConfirm', 'banc1234');
          document.getElementById('lgnConsent').checked = true;
          document.getElementById('lgnSubmit').click();
        }""")
        await asyncio.sleep(2.5)
        st = await page.evaluate("""() => { const p = (data.profiles || []).find(x => x.profile_id === data.active_profile_id) || {};
          return { modalFermee: document.getElementById('tcgModernAuthModal').hidden, provider: p.auth_provider, nom: p.name,
                   avatar: document.getElementById('headerAccountAvatarBtn').className, initiales: document.getElementById('headerAvatarInitials').textContent,
                   erreur: document.getElementById('lgnError').textContent }; }""")
        print("apres creation:", json.dumps(st, ensure_ascii=False))
        await page.evaluate("() => document.getElementById('headerAccountAvatarBtn').click()")
        await shot("4_connecte")

        # mauvais mot de passe sur compte existant
        await page.evaluate("""() => { document.getElementById('lgnSwitchAccountBtn').click();
          document.getElementById('lgnIdent').value = 'banc.test@exemple.com'; document.getElementById('lgnSecret').value = 'mauvais99';
          document.getElementById('lgnSubmit').click(); }""")
        await asyncio.sleep(2)
        print("mauvais mot de passe:", await page.evaluate("() => document.getElementById('lgnError').textContent"))

        # theme sombre
        await page.evaluate("() => { document.getElementById('lgnError').hidden = true; document.getElementById('themeBtn').click(); }")
        await shot("5_sombre")
        await page.evaluate("() => document.getElementById('themeBtn').click()")

        # nettoyage : suppression du compte de test
        await page.evaluate("() => window.closeModernAuthModal()")
        res = await page.evaluate("""async () => { try { const s = await api('unlink_profile_account', data.active_profile_id); if (s && !s.__error__) { data = s; window.data = s; renderAll(); syncTopAccountBadge(); }
          const p = (data.profiles || []).find(x => x.profile_id === data.active_profile_id) || {}; return { provider: p.auth_provider, nom: p.name }; } catch (e) { return String(e); } }""")
        print("nettoyage:", json.dumps(res, ensure_ascii=False))
        print("erreurs JS:", errors)
        await b.close()

asyncio.run(main())
