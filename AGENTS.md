# TCG Quant V12 — notes pour agents

Lire `docs/AUDIT_REPRISE.md` avant toute modification : environnement, carte du code, tâches restantes, règles.

## Commandes

```powershell
$py = "C:\Users\Parents Serri\AppData\Local\Python\pythoncore-3.15-64\python.exe"

# Reconstruire, installer et relancer l'app sur l'émulateur (emulator-5554 doit tourner)
powershell -ExecutionPolicy Bypass -File tools\scan_bench\rebuild_install.ps1
# Durci : timeouts sur chaque étape, vérif APK fraîche, exit 0/1 (chaînable).

# Vérifications avant commit
node --check tcg_scan.js
& $py -B tools\scan_bench\check_js.py              # attendu : bad: 0
& $py -B test_regression.py                        # attendu : 39 réussis
& $py -B tools\scan_bench\bench_scan.py            # attendu : SCORE >= 15/16
& $py -B tools\scan_bench\bench_scan.py --degrade  # attendu : SCORE >= 12/16
```

## Pièges

- `python`, `py` et `rg` ne fonctionnent pas sur ce poste. Utiliser le chemin Python ci-dessus et `Select-String`.
- `npx.cmd`, jamais `npx`. `npx.cmd cap sync android`, jamais `cap sync` seul.
- Gradle exige `JAVA_HOME = C:\Users\Parents Serri\.jdks\temurin-17`.
- Le JavaScript du moteur mobile vit dans une chaîne Python non brute de `mobile_store/build_mobile_www.py` :
  doubler chaque antislash.
- Fichiers sources en CRLF.
- Ne pas pousser sur GitHub sans demande explicite.
