# -*- coding: utf-8 -*-
"""Verification de l'integration Firebase sur la page de connexion (emulateur).
Teste les comportements SANS google-services.json (repli honnete) ou AVEC (vrai flux).
Usage: python -B test_firebase_login.py"""
import asyncio, json, os, subprocess, sys
sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
ADB = r"C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"

def sh(*a):
    return subprocess.run([ADB, "-s", "emulator-5554"] + list(a), capture_output=True, text=True, timeout=30).stdout.strip()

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
        # si un compte est deja connecte, on se remet en mode "switch account"
        await page.evaluate("() => document.getElementById('headerAccountAvatarBtn').click()")
        await asyncio.sleep(0.6)

        fb = await page.evaluate("() => !!(window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.FirebaseAuthentication)")
        print("1) plugin Firebase present dans le bridge:", fb)

        # mode connexion : lien "mot de passe oublie" visible
        r1 = await page.evaluate("""() => ({
          oubliVisible: !document.getElementById('lgnForgotRow').hidden,
          titre: (document.querySelector('.lgn-title')||{}).textContent })""")
        print("2) mode connexion:", json.dumps(r1, ensure_ascii=False))

        # mode creation : lien cache
        await page.evaluate("() => document.getElementById('lgnTabRegister').click()")
        await asyncio.sleep(0.3)
        r2 = await page.evaluate("() => ({ oubliVisible: !document.getElementById('lgnForgotRow').hidden })")
        print("3) mode creation, oubli cache (attendu False):", r2["oubliVisible"])
        await page.evaluate("() => document.getElementById('lgnTabLogin').click()")
        await asyncio.sleep(0.3)

        # clic Google : sans json -> message honnete ; avec json -> flux reel ou erreur propre
        await page.evaluate("""() => {
          for (const x of document.querySelectorAll('[data-lgn-social]')) {
            if (x.dataset.lgnSocial === 'Google') { x.click(); return; }
          }
        }""")
        await asyncio.sleep(3)
        g = await page.evaluate("""() => ({
          info: document.getElementById('lgnInfo').textContent,
          infoVisible: !document.getElementById('lgnInfo').hidden })""")
        print("4) apres clic Google:", json.dumps(g, ensure_ascii=False))

        # creation de compte e-mail : sans json -> repli local ; avec json -> compte Firebase
        await page.evaluate("() => document.getElementById('lgnTabRegister').click()")
        await asyncio.sleep(0.3)
        await page.evaluate("""() => {
          const set = (id, v) => { document.getElementById(id).value = v; };
          set('lgnName', 'Test Firebase'); set('lgnIdent', 'fb.test@exemple.com'); set('lgnSecret', 'fbtest123'); set('lgnConfirm', 'fbtest123');
          document.getElementById('lgnConsent').checked = true;
          document.getElementById('lgnSubmit').click();
        }""")
        await asyncio.sleep(4)
        st = await page.evaluate("""() => { const pr = (data.profiles || []).find(x => x.profile_id === data.active_profile_id) || {};
          return { modalFermee: document.getElementById('tcgModernAuthModal').hidden, provider: pr.auth_provider, nom: pr.name,
                   erreur: document.getElementById('lgnError').textContent,
                   erreurVisible: !document.getElementById('lgnError').hidden }; }""")
        print("5) apres creation e-mail:", json.dumps(st, ensure_ascii=False))

        # nettoyage : suppression du compte de test
        res = await page.evaluate("""async () => { try {
          if (!document.getElementById('tcgModernAuthModal').hidden) window.closeModernAuthModal();
          const s = await api('unlink_profile_account', data.active_profile_id);
          if (s && !s.__error__) { data = s; window.data = s; renderAll(); syncTopAccountBadge(); }
          const pr = (data.profiles || []).find(x => x.profile_id === data.active_profile_id) || {};
          return { provider: pr.auth_provider, nom: pr.name };
        } catch (e) { return String(e); } }""")
        print("6) nettoyage:", json.dumps(res, ensure_ascii=False))
        print("7) erreurs JS:", errors if errors else "aucune")
        await b.close()

asyncio.run(main())
