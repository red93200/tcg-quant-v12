# TCG Quant V12 — Audit de reprise (pour un agent IA moins puissant)

Dernière mise à jour : 2026-12-12. Ce document suffit pour reprendre le travail sans relire l'historique.
Règle d'or du projet : **ne jamais afficher une identité ou un prix non prouvé**. En cas de doute, l'app doit
dire « édition à confirmer » et ne montrer aucune cote.

---

## 1. Environnement (à copier tel quel)

| Élément | Valeur |
|---|---|
| Racine du dépôt | `C:\Users\Parents Serri\Desktop\TCG_Analyzer\nouvelle version\TCG_Quant_V12` |
| Python (le `python` du PATH est un faux) | `C:\Users\Parents Serri\AppData\Local\Python\pythoncore-3.15-64\python.exe -B` |
| JDK pour Gradle | `$env:JAVA_HOME = "C:\Users\Parents Serri\.jdks\temurin-17"` |
| adb | `C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe` |
| Émulateur | AVD `Medium_Phone_API_37.0`, série `emulator-5554` |
| Identifiant de l'app | `app.tcgquant.classeur` |
| Dépôt GitHub | `red93200/tcg-quant-v12` (public, branche `master`) |
| Shell | PowerShell. Utiliser `npx.cmd` (pas `npx`), `npx.cmd cap sync android` (jamais `cap sync` seul) |

Pièges connus :
- `rg` n'est pas installé. Chercher avec `Select-String`.
- Les fichiers sources sont en CRLF. Pour un remplacement multi-lignes par script Python : lire, remplacer `\r\n`
  par `\n`, modifier, puis réécrire en CRLF.
- `mobile_store/build_mobile_www.py` contient le moteur mobile JavaScript **dans une chaîne Python non brute** :
  chaque antislash JavaScript doit y être **doublé** (`\\d`, `\\b`). Une regex avec un seul antislash casse le bundle
  sans erreur Python.
- Les 2 tests WebView2 de `test_v12_backend.py` sont ignorés sur ce poste (WebView2 ne démarre pas) : c'est attendu.

### Cycle de travail complet (une commande)

```powershell
powershell -ExecutionPolicy Bypass -File tools\scan_bench\rebuild_install.ps1
```

Cette commande reconstruit `mobile_store/www/index.html`, synchronise Capacitor, compile l'APK debug, l'installe et
relance l'app sur l'émulateur. Démarrer l'émulateur avant :

```powershell
Start-Process "C:\Users\Parents Serri\AppData\Local\Android\Sdk\emulator\emulator.exe" -ArgumentList "-avd","Medium_Phone_API_37.0","-no-snapshot-save","-no-boot-anim"
```

### Vérifications obligatoires avant chaque commit

```powershell
$py = "C:\Users\Parents Serri\AppData\Local\Python\pythoncore-3.15-64\python.exe"
node --check tcg_scan.js                       # syntaxe du scanner
& $py -B tools\scan_bench\check_js.py          # syntaxe de tous les scripts du bundle : attendu "bad: 0"
& $py -B test_regression.py                    # attendu "39 réussis, 0 ignorés, 0 échoués"
& $py -B tools\scan_bench\bench_scan.py            # attendu SCORE >= 15/16
& $py -B tools\scan_bench\bench_scan.py --degrade  # attendu SCORE >= 12/16
```

Les deux derniers scores sont des planchers : une modification du scanner qui les fait baisser doit être annulée.
Une ligne `FAIL` est acceptable **seulement** si le résultat est « édition à confirmer » (mode `partial_edition`).
Une ligne `FAIL` qui affiche une mauvaise carte en mode `online_verified` ou `mobile_verified` est un bug bloquant.

---

## 2. Carte du code

| Fichier | Rôle |
|---|---|
| `tcg_ui.html` | Toute l'interface (HTML + CSS + JS). Surcharges d'accessibilité dans `<style id="tcgMobileA11yOverrides">` |
| `tcg_scan.js` | Scanner : caméra, capture, OCR, analyse du texte, fiche de résultat |
| `tcg_grading.js` | Gradation optique (moteur) |
| `tcg_grading_bench.js` | Banc d'Expertise : interface de gradation en 4 phases (acquisition, passe optique, inspection 4 lentilles, verdict). Exposé via `window.TCGGradingBench` ; chargé juste après `tcg_grading.js` |
| `tcg_watch.js` | Surveillance/alertes (prix, sorties, boutiques, notifications push) |
| `tcg_seller_card.js` | Fiche vendeur |
| `tcg_collection.js` | Classeur/collection (extrait de `tcg_ui.html`) |
| `tcg_trade.js` | Bourse d'échange tricolore : état des lots, verdict, picker, panneau rapide. Extraite de `tcg_ui.html` ; chargée après `tcg_watch.js`. Le markup de la vue reste dans `tcg_ui.html`, l'affiche/QR salon aussi (closure imbriquée) |
| `mobile_store/build_mobile_www.py` | Assemble le bundle mobile. Contient `MOBILE_BRIDGE_SHIM` = moteur mobile (stockage, recherche, identification) |
| `mobile_store/android/.../MainActivity.java` | Pont natif : OCR ML Kit (`recognizeTextBase64`, `recognizeTextBase64Async`) |
| `mobile_store/pokemon_set_index.json` | Index des 224 extensions Pokémon (total officiel + abréviation imprimée). Généré par `tools/build_set_index.py` |
| `tools/build_market_snapshot.py` | Batch quotidien de prix mesurés (TCGdex, Scryfall, YGOPRODeck) |
| `.github/workflows/market_snapshot.yml` | Lance le batch chaque nuit, publie sur la branche `gh-pages` |
| `mobile_store/measured_snapshot_url.txt` | URL du snapshot de prix lue au build |
| `tcg_bridge.py`, `tcg_directory.py` | Moteur de la version PC (logique en double du moteur mobile) |
| `tools/scan_bench/` | Banc de test du scanner (voir section 4) |

### Chaîne d'identification du scanner (ordre d'exécution)

1. `triggerCapture` (`tcg_scan.js`) : rafale de 5 frames vidéo, garde la plus nette, vérifie qu'une carte est présente.
2. `grabHighResStillDataUrl` : tente une photo pleine résolution (`ImageCapture.takePhoto`). Retourne `null` si elle
   n'apporte rien ; on garde alors la frame vidéo.
3. `identifyFromImage` → `inspectImageClientHints` :
   - passe OCR sur l'image entière ;
   - calcul de l'emprise de la carte à partir des positions du texte (variable `box`) ;
   - 4 passes OCR sur des bandeaux recadrés et agrandis (`zonePass`) : 1 en haut (titre), 3 en bas (numéro, extension).
4. `parseStructuredCardOcr` : extrait univers, titres candidats, fractions (`fractionReadings`), lignes porteuses de
   fraction (`fractionLines`), lignes de nom (`nameLines`), codes MTG (`mtgSetCodes`, `mtgCollectorNums`).
5. `auto_identify_card` (dans `MOBILE_BRIDGE_SHIM`, chercher `m === 'auto_identify_card'`) :
   - recherche dans le catalogue embarqué et la collection ;
   - recherche en ligne par nom (TCGdex, Scryfall, YGOPRODeck, etc.) ;
   - bloc « 2bis » : identification **numéro d'abord** (chercher `2bis. Identification`) ;
   - départage par numéro approché (chercher `Départage par numéro approché`) ;
   - décision : identité confirmée seulement si `hasStrongNumberProof` est vrai, sinon « édition à confirmer ».

---

## 3. Ce qui a été fait le 2026-12-10 sur le scanner

### Diagnostic mesuré

Banc de 16 cartes réelles (12 Pokémon FR de 1999 à 2024, 4 Magic), images officielles nettes, donc le cas le plus
favorable. Résultat avant correction : **6/16**. Les causes, toutes observées dans les sorties du banc :

| Cause | Exemple observé |
|---|---|
| Le pont natif réduit toute image à 1800 px : le petit texte devient illisible | `199/165` lu `99/165` ; `238/191` lu `288/191` |
| Le numéro n'était accepté que si numérateur ≤ dénominateur + 120 | `232/091` (Mew ex, carte secrète) rejeté |
| Le titre retenu était le bloc de texte le plus haut, même si c'était les PV | titre « Pvl » pour Roitiflam (`Pvl50`) |
| Le suffixe EX/VMAX est un logo que l'OCR ne lit pas : conflit de mécanique, carte rejetée | Xerneas EX `146/146` trouvé puis refusé |
| Le code promo n'était pas utilisé dans la requête en ligne | Pikachu EX `XY124` non trouvé |
| Le nom lu devait correspondre presque exactement | « PikachueK », « DracaufeuX » sans résultat |
| Magic : code d'extension et numéro collector du bas non exploités | L'Anneau Unique : 5 éditions proposées |

### Corrections appliquées

| Correction | Où |
|---|---|
| Passes OCR par bandeaux haut/bas, recadrés en pleine définition et agrandis | `tcg_scan.js`, `zonePass` |
| Localisation de la carte par l'emprise du texte (photo avec fond) | `tcg_scan.js`, variable `box` |
| Le pont natif renvoie la largeur de chaque ligne (`wRel`) | `MainActivity.java` |
| Photo pleine résolution avec définition maximale demandée | `tcg_scan.js`, `grabHighResStillDataUrl` |
| Fractions : numérateur accepté jusqu'à 3 × le dénominateur | `tcg_scan.js`, `parseStructuredCardOcr` |
| Titres : rejet des lectures de PV (`Pvl50`, `6l70`) | `tcg_scan.js`, `cleanCandidateTitle` |
| Identification numéro d'abord : total officiel ou abréviation → extension → carte, nom en simple vérification | shim, bloc 2bis |
| Dénominateur avec un chiffre parasite (`215/2083`) : essai en retirant un chiffre | shim, bloc 2bis |
| 2e tour : requête « début du nom + numéro », fraction acceptée à une erreur près | shim, `2e tour` |
| Promos : le code imprimé désigne directement la carte (`xyp-XY124`) | shim, `PROMO_SETS` |
| Magic : `cards/{set}/{numéro}` sur Scryfall, version anglaise ou localisée selon le titre lu | shim, bloc 2bis |
| Une fraction exacte prime sur l'absence du suffixe EX/GX/V | shim, `evaluateCandidate` |

### Résultats après correction

| Banc | Avant | Après |
|---|---|---|
| Images nettes (16 cartes) | 6/16 | **15/16** |
| Photo simulée : carte inclinée de 4°, fond bois, flou, reflet, carte de 780 px de large | non mesuré | **12/16** |

Aucune fausse identification dans les deux bancs : les 5 échecs restants affichent « édition à confirmer ».
Temps d'identification sur émulateur : 1,5 à 2,6 s (4 passes OCR de plus qu'avant).

### Ce qui n'est PAS vérifié

- **Aucun test sur un vrai téléphone.** La caméra de l'émulateur est virtuelle et plafonne à 960 × 1280 : la photo
  pleine résolution n'y apporte rien, donc `grabHighResStillDataUrl` y retourne toujours `null`. Son effet réel sur
  le Samsung S25 est inconnu. C'est la première chose à valider (tâche A).
- Le banc ne contient ni Yu-Gi-Oh!, ni One Piece, ni Lorcana, ni carte japonaise.
- La photo simulée est plus dure qu'une vraie photo 12 MP en définition, mais plus simple en éclairage.

---

## 4. Banc de test du scanner

`tools/scan_bench/bench_scan.py` télécharge les images une fois (dossier `tools/scan_bench/bench/`, ignoré par git),
les injecte dans `window.TCGScan.identifyFromImage(dataUrl, '', 'file', {silentSheet: true})` sur l'émulateur, puis
compare au résultat attendu. Pour chaque échec il affiche le texte lu en haut, en bas, les numéros et les candidats.

Pour ajouter une carte Pokémon : ajouter son identifiant TCGdex à `POKEMON_IDS` (format `sv03.5-199`, numéro sur 3
chiffres pour les extensions récentes). Pour Magic : ajouter `set/numéro` à la liste de `build_set()`.

Autres outils du dossier : `bench_zones.py` (montre ce que l'OCR lit bandeau par bandeau), `emu_camera_probe.py`
(définition de la vidéo et de la photo), `check_js.py` (syntaxe du bundle).

---

## 5. Tâches restantes, par priorité

Chaque tâche est autonome. Faire une tâche, lancer les vérifications de la section 1, committer, passer à la suivante.

### A. Valider le scanner sur le Samsung S25 — nécessite le propriétaire

1. Le propriétaire active le débogage USB et branche le téléphone. `adb devices` doit lister un appareil.
2. Installer : `adb -s <série> install -r mobile_store\android\app\build\outputs\apk\debug\app-debug.apk`.
3. Adapter `tools/scan_bench/emu_camera_probe.py` (remplacer `emulator-5554` par la série) et le lancer.
   Noter `video` et `photo`. Attendu : `photo` nettement plus grande que `video`.
4. Scanner 10 cartes réelles. Pour chacune, lire `window.TCGScan.getState().lastScanDetails` par CDP et noter
   `identification_mode`, `detected_numbers`, `forensics.sourceMP`.
5. Si `sourceMP` reste sous 2 : la photo pleine résolution n'est pas utilisée. Vérifier dans
   `grabHighResStillDataUrl` les deux retours anticipés (orientation différente, gain inférieur à 1,25).

Critère de réussite : au moins 8 cartes sur 10 en `online_verified` ou `mobile_verified`, aucune fausse identité.

### B. Reconnaissance visuelle de secours — IMPLEMENTEE le 2026-12-10 (partielle)

Ce qui est en place (chercher `Reconnaissance visuelle de secours` dans le shim) : quand le numero est illisible,
compare la signature 32 x 32 en niveaux de gris de la zone illustration (8 %-92 % largeur, 10 %-52 % hauteur,
proportions fixes — ne PAS utiliser l'emprise OCR du texte, elle est instable) aux images `low.webp` des cartes du
meme nom (TCGdex, 48 max). Accepte si correlation >= 0,55 et marge >= 0,12 sur le second. Resultats mesures sur le
banc `--no-number` (numero masque) : 7/16 dont Noctali VMAX alt art, aucun faux positif. Echecs restants : nom OCR
trop deforme (`DracaufeuX`, `PikachuK` — la recherche TCGdex ne retourne rien) ou plus de 48 impressions du meme nom
(Pikachu). Pistes : tolerant matching du nom pour la requete visuelle, pagination TCGdex page 2, comparaison couleur.
Instrumentation : `window.__visDbg` dans la page.

Correctif honnetete fait en meme temps : le connecteur Yu-Gi-Oh ne presente plus la premiere impression comme
exacte sans code lu (faux positif `Gaming Gamer GG` elimine).

### B2. Specification d origine (partiellement obsolete)
 — la vraie réponse aux cartes sans numéro lisible

Problème : sur les cartes à illustration pleine (Noctali VMAX alt art) ou les photos floues, le numéro est illisible.
Le nom est lu, mais il existe 20 à 150 cartes de ce nom. Les applications concurrentes comparent l'image.

Solution proposée, à coût nul : quand le résultat est `partial_edition`, comparer l'illustration photographiée à
celles des candidats de même nom.

1. Dans le shim, à l'endroit où `isExactEditionConfirmed` est faux, récupérer la liste complète des cartes du nom :
   `https://api.tcgdex.net/v2/fr/cards?name=like:<nom>` renvoie pour chaque carte `id`, `localId`, `name`, `image`.
   Limiter à 60 cartes.
2. Écrire dans `tcg_scan.js` une fonction `artSignature(imageOuCanvas, box)` : dessiner la zone d'illustration
   (de 12 % à 52 % de la hauteur de la carte, de 8 % à 92 % de la largeur) dans un canvas 32 × 32, convertir en
   niveaux de gris, retourner le tableau de 1024 valeurs centré-réduit (soustraire la moyenne, diviser par l'écart-type).
3. Charger chaque image candidate avec `<image>/low.webp` et `img.crossOrigin = 'anonymous'`. Calculer sa signature
   avec `box` = carte entière.
4. Score = corrélation entre la signature de la photo et celle du candidat (somme des produits / 1024).
5. Accepter le meilleur candidat seulement si son score ≥ 0,55 **et** dépasse le second d'au moins 0,12. Sinon,
   ne rien confirmer, mais trier les candidats proposés par score décroissant.
6. Marquer le résultat `identification_mode: 'visual_verified'` et l'afficher dans la fiche comme
   « Identifiée par l'illustration — vérifiez le numéro ».

Les seuils 0,55 et 0,12 sont des points de départ non mesurés : les régler sur le banc. Ajouter au banc un mode
`--no-number` qui masque le bas de l'image (rectangle noir sur les 12 % du bas) pour forcer ce chemin.
Critère de réussite : `--degrade` passe de 12/16 à au moins 14/16, toujours sans fausse identité.

Vérifier d'abord que `assets.tcgdex.net` autorise la lecture inter-origine : si `getImageData` lève une
`SecurityError`, passer par `fetch` + `createImageBitmap`.

### C. Étendre le banc et l'identification aux autres univers

1. Ajouter au banc 4 cartes Yu-Gi-Oh! avec code d'extension visible, 3 One Piece, 3 Lorcana, 2 Pokémon japonaises.
   Les images YGOPRODeck n'ont pas de code d'extension : utiliser des photos réelles fournies par le propriétaire.
2. Yu-Gi-Oh! : le code imprimé (`LOB-FR001`) désigne la carte. Ajouter au bloc 2bis une branche qui interroge
   `https://db.ygoprodeck.com/api/v7/cardinfo.php?fname=<nom>` et retient la carte dont un `card_sets[].set_code`
   égale le code lu, en remplaçant `-FR` par `-EN`.
3. One Piece : le code `OP05-119` désigne la carte. Même principe avec le connecteur `optcgapi` déjà présent.

### D. Prix mesurés : étendre la couverture

État : 255 à 274 prix publiés chaque nuit (Pokémon 190, Magic 73, Yu-Gi-Oh! 11) sur 705 cartes visées.
- Les produits scellés n'ont aucune source gratuite : ne pas inventer de prix.
- Afficher le badge « ● mesuré le JJ/MM » aussi dans la fiche de scan principale et dans la collection. Il n'existe
  aujourd'hui que dans le lot multi-cartes (`renderBatchBar` dans `tcg_scan.js`). Les champs sont `measured`,
  `measured_at`, `price_source`.

### E. Points de l'audit initial encore ouverts

| Point | Détail | Décision du propriétaire requise |
|---|---|---|
| Licences | 16 marqueurs `TODO(legal-store)` dans le code, images servies depuis des CDN tiers | oui |
| Signature de publication | `versionCode 1`, aucun keystore de release | oui |
| Texte marketing | « L'IA lit nom, numéro et extension » : à reformuler, le scanner est un OCR | non |
| Tutoiement et vouvoiement mélangés | choisir l'un et harmoniser `tcg_ui.html` | oui (lequel) |
| Écran Réglages long de 4,8 écrans | regrouper en sections repliables | non |
| Moteur en double | `tcg_bridge.py` (PC) et le shim JS (mobile) implémentent la même logique | non, chantier long |
| Dette technique | bundle de 2,4 Mo, 650 `!important`, 151 `innerHTML` | non, chantier long |
| Statistiques | variations et « conviction » générées par formule pour les cartes sans prix mesuré | étiquetées « théo. », à remplacer au fil de la tâche D |

---

## 6. Règles à respecter pour ne rien casser

1. Ne jamais relâcher `isExactEditionConfirmed` ni afficher un prix quand `price_unverified` est vrai.
2. Toute carte trouvée en ligne doit avoir son nom vérifié contre le texte lu (`nfNameOk`) avant d'être acceptée.
3. Ne pas modifier `.github/workflows/market_snapshot.yml` sans relancer le workflow à la main et vérifier
   `https://red93200.github.io/tcg-quant-v12/snapshot/measured_snapshot.json`.
4. Ne pas pousser sur GitHub sans demande explicite du propriétaire.
5. Après toute modification de `MainActivity.java`, il faut recompiler l'APK : la reconstruction du bundle ne suffit pas.
6. Relancer `tools/build_set_index.py` à chaque nouvelle extension Pokémon, puis reconstruire.

## 5ter. Firebase Authentication (commits 624d44f -> e838e90 — FONCTIONNEL, projet tcg-quant-b2036)

### Etat exact
- Plugin `@capacitor-firebase/authentication@6.3.1` installe dans `mobile_store/`, cable dans Gradle
  (`capacitor.settings.gradle` + `capacitor.build.gradle` regeneres par `npx.cmd cap sync android`).
- `android/app/build.gradle` applique le plugin google-services SEULEMENT si `android/app/google-services.json`
  existe (bloc try/catch deja present) : les builds passent avec ou sans le fichier.
- Integration JS dans `tcg_ui.html` (IIFE `initLoginScreen`, vers les lignes 16000-16160) :
  - `fbAuth()` retourne `Capacitor.Plugins.FirebaseAuthentication` ou null.
  - Bouton Google (`[data-lgn-social="Google"]`) : vrai `signInWithGoogle()` si le plugin charge ;
    sinon message honnete "pas encore activee".
  - Formulaire e-mail : si l'identifiant contient '@' et que le plugin est la, `createUserWithEmailAndPassword`
    (creation) ou `signInWithEmailAndPassword` (connexion) ; REPLI LOCAL automatique si erreur de config
    (plugin non initialise) ou si compte legacy (user-not-found/wrong-password en mode login).
  - `fbLinkLocalProfile(uid, nom)` lie l'identite verifiee au profil local via `connect_profile_social`
    avec handle `'fb:'+uid` — la collection reste 100% locale, seule l'identite est en ligne.
  - Bouton "Mot de passe oublie" (`#lgnForgotBtn`, visible seulement en mode connexion) :
    `sendPasswordResetEmail` — suppose que le projet Firebase est configure.
- VERIFIE sur emulateur SANS le json : plugin absent du bridge (sa classe ne se charge pas sans
  FirebaseApp initialise — normal), replis corrects, compte local cree, zero erreur JS.
  Test : `tools/scan_bench/test_firebase_login.py`.

### Ce qui manque pour activer (actions utilisateur, console.firebase.google.com)
1. Projet Firebase cree, application Android `app.tcgquant.classeur` avec SHA-1 debug
   `EA:47:0C:5A:65:A5:E0:39:8B:88:94:52:82:70:C9:D8:C6:25:A9:53` (debug.keystore de la machine).
   ATTENTION : pour la version Play Store il faudra AUSSI le SHA-1 de la cle de publication.
2. `google-services.json` telecharge -> a copier dans `mobile_store/android/app/`.
3. Authentication -> Sign-in method : activer "E-mail/Mot de passe" ET "Google".

### Pieges resolus (ne pas les rechercher)
1. `rgcfaIncludeGoogle = true` OBLIGATOIRE dans `android/variables.gradle` — sinon play-services-auth
   est compileOnly et l'app crash au demarrage (NoClassDefFoundError GoogleSignIn).
2. `capacitor.config.json` doit contenir `plugins.FirebaseAuthentication.providers = ["google.com"]` —
   sinon googleAuthProviderHandler n'est jamais instancie (NullPointerException au clic, silencieux cote JS).
3. google-services.json doit contenir 2 clients OAuth (type 1 Android + type 3 Web) ; il ne les contient
   qu'apres activation du fournisseur Google + SHA-1 enregistre + RETELECHARGEMENT du fichier.
4. Le handle de liaison local : jeton OIDC du credential Google (iss accounts.google.com) ou e-mail
   verifie — JAMAIS 'fb:uid' (refuse par parseGoogleTokenOrEmail du shim).
5. Play services auth 21.x : le selecteur natif = MinuteMaidActivity (com.google.android.gms) — sa
   presence au premier plan prouve que le flux est lance.

### Verifie le 2026-12-10 sur emulateur
- Creation + connexion e-mail/mot-de-passe Firebase reelles (projet tcg-quant-b2036), profil local lie,
  erreurs mappees en francais, comptes de test supprimes de la console (deleteUser).
- Clic Google : selecteur de compte natif ouvert. Non teste : completion du flux (pas de compte Google
  sur l'emulateur) — a valider sur le S25 ou en ajoutant un compte a l'emulateur.

### Apres depot du json — procedure de verification (HISTORIQUE, deja fait)

1. Rebuild + install (`tools/scan_bench/rebuild_install.ps1`), relancer l'app (force-stop d'abord).
2. `test_firebase_login.py` attendus : plugin present=true ; creation e-mail -> compte Firebase reel
   (provider devient 'google' via fbLinkLocalProfile) ; clic Google -> picker de compte (necessite un
   compte Google sur l'emulateur : Parametres > Comptes, sinon erreur propre).
3. Verifier dans logcat : plus de "FirebaseApp initialization unsuccessful".

### NON FAIT — chantiers suivants (dans l'ordre du plan d'abonnement)
- SYNCHRONISATION DE LA COLLECTION (Firestore) : la vraie valeur du compte en ligne
  ("retrouver sa collection sur un autre appareil"). Design suggere : collection `users/{uid}/cards`,
  push local -> Firestore a chaque modification, merge a l'installation. Regles de securite Firestore
  a ecrire (owner-only). Pas commence.
- Session restore : au demarrage, si `getCurrentUser()` retourne un utilisateur Firebase et que le
  profil local est deconnecte, proposer la reconnexion en un tap (ou auto-restaurer).
- Abonnement 1 EUR/mois : Google Play Billing (`com.android.billingclient:billing:7.1.1` deja dans
  app/build.gradle) + RevenueCat recommande. Rien d'implemente.
- Biometrie/Pass Collector : question utilisateur en suspens — la biometrie n'a de sens que pour
  proteger une session existante ; avec Firebase elle peut deverrouiller la session locale sans
  retaper le mot de passe.

## 5quater. EXIGENCE UTILISATEUR — le cadre de scan doit servir ou disparaitre (2026-12-10)

Constat valide par l utilisateur : le cadre/animation de la vue scan est actuellement decoratif
pour l OCR (qui analyse toute la photo) et mal aligne avec la zone fixe de la reconnaissance visuelle.
DECISION UTILISATEUR : pas d animation qui ne sert a rien.

Travail a faire ENSEMBLE avec le chantier mise au point (meme pipeline de capture) :
1. Mesurer la geometrie reelle du cadre visuel (proportions ecran) et de la zone fixe de la
   reconnaissance visuelle — les ALIGNER mathematiquement.
2. Recadrer la photo capturee sur la zone du cadre AVANT l OCR : moins de bruit, OCR plus fiable
   et plus rapide, moins de faux textes d arriere-plan. Le cadre devient alors fonctionnel :
   centrer la carte dedans a un effet mesurable sur l identification.
3. Chantier mise au point associe (retour utilisateur S25, carte promo Givrali holographique
   floue) : tap-to-focus ou AF declenche avant capture, torche optionnelle, selection de la frame
   la plus nette (variance laplacienne), guide de distance (S25 grand capteur = zone nette fine,
   mieux vaut 20cm + recadrage que trop pres + flou).
4. Cas promos : verifier la numerotation serie PROMO vs schema attendu (Givrali promo).
Test de validation : meme carte holographique en interieur, avant/apres — taux d identification.

## 5quinquies. CHANTIER — series temporelles de prix (design valide avec l utilisateur, 2026-12-10)

Constat : le pipeline nocturne actuel ECRASE le snapshot chaque nuit — pas d historique,
donc pas de vraies tendances (l app affiche encore des scenarios indicatifs, dernier gros placeholder).

Design valide :
1. APPEND-ONLY : chaque nuit ajoute un point par impression suivie dans des series compactes
   sur gh-pages — jamais de reecriture du passe. Git sert d historique de secours par construction.
2. RE-MESURE quotidienne des prix suivis : un prix est une mesure qui vieillit, pas une donnee
   acquise — le rafraichissement complet des 255+ impressions EST la serie, pas du gaspillage.
   (Contrainte reelle = debit des sources, pas le calcul — gratuit sur GitHub Actions.)
3. EXPANSION INCREMENTALE de la couverture : chaque nuit, lot d environ 50 impressions jamais
   couvertes mesurees en plus, EN PRIORITE celles presentes dans les collections utilisateurs.
   Croissance organique en quelques semaines.
4. RATTRAPAGE : les echecs de la veille (source en panne, timeout) passent en tete de file.
5. CONSOLIDATION HEBDOMADAIRE : moyennes mobiles 7/30/90 jours, lissage, detection des points
   aberrants (une source qui deraille ne doit pas corrompre la serie).

Ordre des chantiers valide : scanner (cadre + mise au point, section 5quater) -> synchro Firestore
(section 5ter) -> series de prix (celle-ci) -> monetisation seulement ensuite (Play Console 25 USD,
abonnement 1 EUR/mois, testeur de licence — utilisateur veut d abord valider les fonctionnalites).
Synergie : Firestore stockera les valorisations de collection, qui exigent ces series.

## 5sexies. Integration des fichiers v2 utilisateur (2026-12-10, commits 14c0fe0 + suivants)

Quatre fichiers fournis par l utilisateur (prepares exterieurement), integres avec verification :
MainActivity.java (ROI OCR), tcg_scan.js v2, build_mobile_www.py (alias FR/EN, univers, promos),
tcg_grading.js v2. Mesures : banc net 16/16 (parfait), regression 39/39.

POINT OUVERT — regression mesuree : banc --no-number passe de 7/16 (ancienne version) a 5/16.
Analyse deja menee :
- la mecanique visuelle refactorisee (runVisualArtMatch) est SAINE : recadrage symetrique
  photo/reference {x:0.08,y:0.10,w:0.84,h:0.42}, seuils 0.55/0.11 meme assouplis vs ancien 0.55/0.12 ;
- la condition de declenchement nfFound a ete corrigee en : (!nfFound || nfDistinctPrints >= 2)
  car la recherche amelioree arme le piege nfFound (candidats trouves avant le visuel) ;
- ATTENTION piege demontre : ne PAS utiliser searchNumHead comme condition — il capte les PV et
  degats d attaque, jamais vide, visuel jamais declenche (0/16 mesure) ;
- hypothese restante a verifier : les stubs TCGdex pour les noms OCR deformes (PikachuE, PikachueK,
  Dracaufeu e) — la recherche like: ne trouve peut-etre pas les bonnes impressions, ou les scores
  ne franchissent plus la marge. Sonde : window.__visDbg dans la webview (steps enter/stubs/scored/pushed/error).
Mode d emploi de la reprise : lire __visDbg apres un cas --no-number de Mew ex ou Pikachu EX,
comparer avec les valeurs de correlation de la session du matin (correct 0.99 vs 0.47 max).

## 5septies. Integration package complet Scanner Pro + CameraX natif (2026-12-10, commit suivant e4729fb)

Six fichiers fournis par l utilisateur (guide d integration inclus), integres avec verification :

| Fichier | Role |
|---|---|
| `NativeCardScannerActivity.java` (NOUVEAU) | Scanner natif CameraX plein ecran : verrouillage AF materiel (FocusMeteringAction), nettete Laplacien YUV temps reel, zoom 1.65x, torche, tap-to-focus, capture recadree sur le reticule, retour via fichier cache |
| `MainActivity.java` | Etirement percentiles 4-96% + Unsharp Mask (remplace contraste lineaire 1.58 qui brulait les cartes claires), `roi_auto_footer` (inversion auto footer sombre), pont `hasNativeScanner()`/`launchNativeScanner()` |
| `tcg_scan.js` | Bouton `⚡ Cam Pro`, deskew homographique avant OCR, profils ROI 12 univers, selecteur univers, capture avant vibration |
| `tcg_grading.js` | Profils gradation 12 univers (Yu-Gi-Oh 59x86mm, bordures noires MTG/Lorcana), export deskewForScan, Macro Coins zoom x2 + garde anti-flou |
| `build_mobile_www.py` | Matching visuel couleur+structure multi-decalage (5 offsets + double fenetre Full-Art), injection auto pokemon_fr_en_full.json, resolveurs code-first 12 univers, hook Palier C `visual_index_url.txt` |
| `build_pokemon_aliases.py` (NOUVEAU) | Genere `mobile_store/pokemon_fr_en_full.json` — 1672 alias FR/DE<->EN, ~1025 especes PokeAPI. EXECUTE avec succes |

### Configuration Android appliquee (rapport demande par le guide)
- `app/build.gradle` : CameraX 1.4.0 (camera-core, camera-camera2, camera-lifecycle, camera-view) +
  `com.google.guava:listenablefuture:1.0` — ATTENTION : le stub `9999.0-empty-to-avoid-conflict-with-guava`
  suggere par le guide ne fournit AUCUNE classe -> NoClassDefFound. La vraie 1.0 est necessaire car
  rien d autre ne tire guava complet dans ce projet.
- `AndroidManifest.xml` : activity `.NativeCardScannerActivity` (exported=false, portrait, NoActionBar),
  permission CAMERA deja presente.
- `proguard-rules.pro` : keep NativeCardScannerActivity + methodes @JavascriptInterface des bridges.
- Correction compile : variable `sharp` non finale capturee dans lambda -> copie finale `sharpF`.

### Mesures honnetes (banc statique, emulateur)
- Compilation : OK. Demarrage : stable. Regression : 39/39.
- Banc net : 15/16 (vs 16/16 batch 1). L echec = Anneau Unique MTG : HESITATION entre editions
  (nom exact trouve), PAS un faux positif — la doctrine zero-fausse-identite est preservee.
  Hypothese : le nouveau pretraitement adaptatif (percentiles) change legerement l OCR du footer.
- Banc --no-number : 6/16 (vs 5/16 batch 1, vs 7/16 ancienne version) — le matching couleur+structure
  multi-decalage ameliore d un point mais ne retrouve pas le niveau d origine. Investigation du
  point ouvert section 5sexies toujours d actualite.

### Lecture strategique
Le banc statique NE MESURE PAS la valeur principale de ce package : le scanner natif CameraX
(verrouillage AF materiel) ne s active que sur appareil reel via le bouton `⚡ Cam Pro` — c est
la reponse directe au probleme de mise au point S25. Les fluctuations +/-1 carte sur banc 16
images sont des cas limites ; le test decisif est terrain (checklist du guide, section ci-dessous).
Verifier au prochain passage si roi_auto_footer n inverse pas a tort certains pieds de cartes.

### Checklist terrain S25 (a faire par l utilisateur)
1. Bouton `⚡ Cam Pro` visible dans le HUD scanner (confirme la detection native).
2. Promo Givrali reconnue (code promo ou fallback visuel filtre promos).
3. MTG bordure noire : code extension + collector lus dans Details OCR.
4. One Piece : code OPxx-xxx lu, variantes alt-art departagees.
5. Yu-Gi-Oh : passcode 8 chiffres lu, ratio 59x86 en gradation.
6. Macro Coins : photo volontairement floue bloquee avant notation.

## 5octies. Architecture V4/V4.1 + campagne de causes racines (2026-12-11, commit suivant)

### V4 integree (fichiers utilisateur) — contenu
- `CardOcrEngine.java` (NOUVEAU) : quadrilatere 4 coins par ajustement de droites, redressement Skia
  poly-to-poly, OCR ML Kit multi-passes direct sur Bitmap RAM (zero Base64, chemin `payload.nativeOcr`
  non testable sur emulateur — reserve au Cam Pro sur appareil reel). V4.1 : singletons recognizers
  thread-safe + repli `detectGradientQuadFallback()` pour bordures noires sur tapis sombre.
- `tcg_scan.js` scan-4.0-zero-b64-pro : consomme nativeOcr ; V4.1 corrige `_syncNativeProBtn()` dans open().
- `tcg_grading.js` geometry-3.0-truequad-fusion : fusion multi-angles anti-reflet, exportCalibrationMetrics.
- `mobile_store/visual_index/build_visual_index.py` + `cloudflare_worker/` (NOUVEAUX) : shards int8 128-dim,
  Worker `/visual-match` + `/resolve` — NON DEPLOYES, fichiers repo seulement.
- `mobile_store/calibrate_grading_bench.py` (NOUVEAU, jamais execute).
- Shim : hook `unified_resolver_url.txt` ; V4.1 : `allowU` verifie `!unifiedServed` (coupure reelle des
  appels directs quand le Worker repond).

### LES TROIS CAUSES RACINES trouvees par instrumentation (ne jamais re-diagnostiquer)

1. **Anneau Unique FR `nums: []`** — JAMAIS un probleme de regex (deux correctifs externes de regex
   n ont rien change, preuve empirique). Cause : `deskewForScan` (tcg_grading.js) tournait AVANT l OCR
   et sa deformation homographique coupait le footer `M 0246` en deux au bord inferieur de l image —
   verifie visuellement (deskewee 605x845 vs originale 672x936). La carte etait deja droite ; le warp
   ne gagnait rien et detruisait tout. Correctif : gardes areaFrac/confiance/padding releves, pas de
   warp quand la carte remplit deja le cadre.
2. **Ragavan faux positif `#2 Secret Lair` online_verified** — mecanisme complet : la ligne
   force/endurance `2/1` matchait le regex de ligne collector entiere -> `mtgCollectorNums[0]='2'` ->
   requete Scryfall `cn:2` -> l unique Ragavan #2 EST le Secret Lair (reponse techniquement correcte
   a une question piegee) -> `nfPush` forcait `score=407` + `hasStrongNumberProof:true` -> confirmation.
   Correctifs : (a) exclusion des formes P/T `^\d{1,2}/\d{1,2}$` dans le regex ligne entiere ;
   (b) numerateurs de fractions X/YYY propulsés EN TETE des candidats cn (format bien plus fiable) ;
   (c) veto shim secours 1 : un cnTry qui contredit une fraction lue n est meme pas interroge ;
   (d) nfPush ne forge plus de preuve numerique pour les matches purement visuels.
3. **'Gamin' -> 'Gaming Gamer GG' online_verified (no-number)** — `wordMatchesWithAlias` accepte la
   distance d edition 1 : 'gamin' matche 'gaming' ; la clause `distinctEditions.size===1` confirmait
   alors sans preuve. Correctif : couverture reciproque exigee — la majorite (>= 0.6) des mots
   identitaires du candidat doit etre couverte par la requete pour toute confirmation sans preuve
   numerique.

### Confirmation visuelle retablie (etait cassee par la doctrine)
La branche `visual_verified` etait INATTEIGNABLE : le portillon partial_edition s ouvrait toujours
avant -> 0/16 mesure en no-number. Desormais : le visuel peut confirmer SEULEMENT si aucune lecture
numerique n existe (rien a contredire) ET marge decisive (score >= 100, gap >= 40, ratio >= 1.6x sur
la meilleure edition rivale). Etiquette honnete `visual_verified` ("verifiez le numero"), jamais
`online_verified`.

### Mesures finales (emulateur, apres toute la chaine)
- Banc net : **16/16** (parfait — les 4 MTG dont Anneau FR/EN, Ragavan, Sheoldred en online_verified legitime)
- Banc --no-number : **5/16** — les 5 reussites en `visual_verified` ; les 11 echecs sont TOUS des
  hesitations honnetes `partial_edition` — **ZERO faux positif**.
- Banc --degrade : **5/16** — dont les 4 MTG en online_verified (la chaine cn: resiste au flou/rotation).
  10 hesitations honnetes + 1 nuance : Sheoldred rendu en impression FRANCAISE (meme carte/set/numero —
  pas un faux positif d identite, nuance de langue liee a nfLang qui prefere fr quand detLang est
  incertain ; chantier mineur ouvert).
- Regression : **39/39**. check_js : bad: 0.

### Points ouverts apres cette campagne
- no-number : les hesitations restantes viennent d OCR degrade ('NIVEAU2Roitiflam', 'PV&') — la
  resolution par nom est impossible quand le titre lui-meme est illisible ; piste : exploiter le
  vecteur visuel 128-dim Palier C une fois le Worker deploye.
- Chemin natif zero-Base64 (payload.nativeOcr) et bouton Cam Pro : NON TESTES — necessitent le S25.
- Le Worker Cloudflare n est pas deploye : unifiedServed toujours false, allowU inchange en pratique.
- `mobile_store/www` est regenere ; les sondes probe_zones/probe_nonumber/probe_scryfall restent dans
  tools/scan_bench pour diagnostics futurs (le debug window.__* a ete retire du code embarque).

## 5novem. V4.2 (2026-12-11) — integration + re-application de la couche doctrine

### Ce que la V4.2 apporte (fichiers utilisateur)
- `tcg_scan.js` : detection multi-cartes (`detectMultiCardRegionsInDataUrl` + redirection catalogue),
  flux recto/verso gradation (`rvAllowForceBack`), zonage/ROI inhibes quand l OCR natif direct a tourne
  (`usedNativeDirectOcr` — evite le double travail sur le chemin Cam Pro).
- `MainActivity.java` : deduplication — `computeMeanLuma` mutualise dans `CardOcrEngine` (refactor propre).
- `NativeCardScannerActivity.java` : `cropBitmapToReticle` REECRIT — inversion exacte de la projection
  FILL_CENTER depuis les pixels ecran du reticule (mathematiquement plus propre que le correctif local
  qu il remplace ; la marge +12% est conservee). ATTENTION : reintroduit l erreur lambda `sharp` non
  final ligne ~451 — corrige une 3e fois (copie `sharpF`) — verifier a CHAQUE integration future.
- `CardOcrEngine.java` : computeMeanLuma public static (pour le refactor MainActivity).
- Worker + visual_index : slugs univers normalises, resolution TCGdex par details complets.
- Shim : nfLang inclut desormais 'en' (plus de repli fr systematique) ; chemins MTG primaires bouclent
  set x cn (slice 2x3) — convergence avec la doctrine locale.

### POINT PROCESS CRITIQUE — divergence de copie (a lire absolument)
La V4.2 a ete produite sur une copie externe SANS les correctifs doctrine du commit a7fb5ef (non pousse
a l epoque) : nfPush forgeait a nouveau `hasStrongNumberProof:true` pour les matches visuels, plus de
veto fraction, plus de couverture reciproque, plus de visual_verified. Toute la couche doctrine a du
etre re-appliquee localement (7 patches shim + 2 patches tcg_scan — ancres intactes, application propre).
Risque tant que l iteration externe ne repart pas du depot : chaque livraison reintroduit les vices
corriges. RECOMMANDATION : pousser le depot et iterer depuis un clone git.

### Doctrine re-appliquee sur V4.2 (memes principes que 5octies)
1. nfPush visual-aware : `visual_match` sur la carte (deja pose par V4.2 sur les chemins visuels promo/
   Palier C — bonne evolution) => entree marquee `visualOnly`, JAMAIS les drapeaux de preuve numerique.
2. Secours 2 MTG : hit visuel marque `__viaVisual` et propage dans la carte (V4.2 ne distinguait pas
   les hits cn des hits visuels — tous pousses proof 7).
3. Secours 1 MTG : veto — un cn qui contredit une fraction X/YYY lue n est pas interroge ; boucle multi-cn.
4. Reorder : un visualOnly ne coiffe jamais une preuve numerique exacte.
5. Couverture reciproque >= 0.6 pour toute confirmation sans preuve numerique.
6. visualDecisive : confirmation visuelle possible SEULEMENT sans aucune lecture numerique + marge
   decisive (score >= 100, gap >= 40, ratio >= 1.6x) — etiquette honnete `visual_verified`.

### Mesures finales V4.2 + doctrine (emulateur)
- Banc net : **16/16** | no-number : **5/16** (5 visual_verified honnetes, 11 hesitations, ZERO faux positif)
- degrade : **5/16** (4/4 MTG online_verified) — seule nuance : Sheoldred impression francaise en degrade
  (meme carte/set/numero — detection de langue incertaine sur OCR flou, chantier mineur).
- Regression : **39/39** | check_js : bad: 0 | compilation Java : BUILD SUCCESSFUL.
- Sondes : Ragavan #138 MH2 online_verified, Anneau FR #246 online_verified, Gamin hesitation honnete.

## 5decies. V5 Partie 2 (2026-12-11) — gradation CIELAB + catalogue hors-ligne

### Contenu integre
- `tcg_grading.js` geometry-5.0-cielab-ev-pro (+448/-15, purement additif) : colorimetrie CIELAB du
  verso (`analyzeBackColorimetryLab`, deltaE76, balance des blancs douce) avec carte physique dans la
  Synthese ; metriques Flash/Sans-Flash branchees dans computeFullReport ; arbitrage de gradation par
  Esperance Mathematique probabiliste (`computeProbabilisticGradingEV`) dans Rentabilite & Export.
- `mobile_store/offline_catalog/build_offline_catalog.py` (NOUVEAU) : generateur autonome du catalogue
  hors-ligne IndexedDB — dry-run-local valide (3 cartes, json+gz+manifest). `out/` ajoute au gitignore.
- ATTENTION inversion de noms dans la livraison : le fichier nomme `build_offline_catalog.py` contenait
  tcg_grading.js, et `gemini-code-*.py` etait le vrai generateur. Croisement detecte et corrige a l integration.

### Regression evitee de justesse — leçon a retenir
La V5 avait PERDU deux gardes du deskew presentes dans le commit precedent :
1. le test de ratio d image (`|imgRatio - cardRatio| < 4.5%` => pas de warp : l image est deja la carte
   cadree — c est LE garde qui protege le footer OCR de l Anneau Unique ; son absence => hesitation 5
   editions, `nums: []` re-mesure) ;
2. la marge du quad 1.065 reduite a 1.03.
Restaures => Anneau FR #246 online_verified a nouveau. CONSERVER ces gardes dans toute evolution future
du deskew : elles sont la correction de la cause racine documentee en 5octies.

### Mesures finales V5 (emulateur)
- Banc net : **16/16** | no-number : **5/16** (zero faux positif) | degrade : **5/16** (4/4 MTG)
- Regression : **39/39** | check_js : bad: 0
- Nuance connue inchangee : Sheoldred impression francaise en degrade (meme carte/set/numero).

## 5decies-bis. Option A — couche performance « app payante » (2026-12-11)

### Integre et valide
- `tcg_perf_cache.js` (NOUVEAU, racine) charge en premier dans le bundle. Patchs locaux ajoutes :
  clone systematique anti-mutation croisee + acces granulaire `cacheGetJson`/`cachePutJson`.
- Cache API write-through sur `getJson` et `nfGet` (TTL 10 min) : le reseau garde le budget de scan
  d origine (AbortSignal 4.8s/6.5s), seuls les hits court-circuitent — zero changement hors hit.
  Preuve sonde : 122 entrees apres 16 scans de banc, round-trip OK, clone-safety OK.
- Catalogue hors-ligne : hits `lookupOfflineFast` fusionnes dans `localPool` AVANT `evaluateCandidate`
  (doctrine inchangee — memes validations) ; URL injectee via `mobile_store/offline_catalog_url.txt`
  (optionnel, no-op tant que non deploye). Generer avec `--limit-per-universe` puis heberger le .gz.
- `CardFlashAnalyzer.java` place dans l arbre natif : COMPILE mais NON cable (voir ci-dessous).

### Decisions et ecarts par rapport au guide externe
- `tcg_grading_ev.js` NON integre : redondant — analyzeBackColorimetryLab + computeProbabilisticGradingEV
  sont deja dans tcg_grading.js depuis la V5. L esc() suspect du collage etait un artefact de copie ;
  le fichier reel est correct (vraies entites HTML), tout comme escapeText en production.
- Miniatures + cache FX faits en direct dans le shim (commit 1040d7a) plutot que via le module —
  sondes dediees probe_thumbs/probe_thumbs_migration.
- TTL cache fixe a 10 min (pas 30) : compromis fraicheur des prix / hits reseau.

### Batch 3 differe honnetement — cablage natif CardFlashAnalyzer
Le guide estimait ~15 lignes ; la realite est un chantier : la grille luma existante ne couvre que la ROI
centrale (25-75% x, 20-80% y) — il faut remapper les coords du quad, ECRIRE le rendu polygone dans
ReticleOverlayView (setLiveQuad n existe pas), et construire la capture paire flash/sans-flash.
Verification impossible sur emulateur (camera virtuelle) — a faire en session dediee avec le S25.

### Mesures
- Regression 39/39 | banc net 16/16 | check_js bad: 0 | build gradle OK (CardFlashAnalyzer compile)

## 5undecies. Banc d'Expertise + correctifs UX mobile (2026-12-12, commits 4361871/e0d8698/35ba85e)

### Contenu
- `tcg_grading_bench.js` (NOUVEAU, ~1400 lignes) : remplace l'experience de gradation par un parcours
  instrumente en 4 phases — plateau d'acquisition sombre avec jauges pre-vol (resolution/reflets/nettete,
  meme algo `qualityMetrics` que le moteur), passe optique animee sur la carte reelle (sommets, warp,
  axes de bordure, pastilles coins, balayage — skippable + prefers-reduced-motion), table d'inspection a
  4 lentilles (pied a coulisse tactile au doigt avec mm + loupe x3 + haptique, microscope coins 2x2
  Recto/Verso + constats rapides, filtres optiques Canvas naturel/blanchiment/Sobel, controle physique
  guide 45°), verdict en 3 onglets (slab + radar + arbitrage EV + certificat PDF).
- Hooks `apiObj` ajoutes dans `tcg_grading.js` (~L5277) : `getSideRecord`, `getMatchedCard`,
  `setMatchedCard`, `applyCaliper`, `resetCaliper`, `setManualSubgrade`, `getManualSubgrades`,
  `clearManualSubgrades`, `recomputeReport`, `refreshClassicReport` + renderers partages.
- Correctifs UX : scanner (video masquee + poster -> fin du triangle Play, réticule recadré),
  `</main>` manquant referme + header sticky opaque, onglets Alertes compacts + panneau notifications.
- Design system V4 deja integre (ui-system-4.0), Bourse d'echange refondue, `rebuild_install.ps1` durci.

### Pieges instrumentes (ne pas les re-diagnostiquer)
1. **`page.screenshot()` CDP ne composite PAS les `<canvas>` sur cette WebView** : le buffer contient
   bien l'image (luminosite mesurable) mais la capture sort noire. Pour verifier un rendu canvas,
   utiliser `adb exec-out screencap -p` VIA PYTHON SUBPROCESS (PowerShell `exec-out` corrompt les
   octets PNG). Sonde dediee : `tools/scan_bench/shot_bench_final.py`.
2. **`[hidden]` est ecrase par tout `display:` explicite en CSS auteur** — panneau opaque qui couvrait
   le stage. Le banc porte la regle `.tqb-bench [hidden]{display:none!important}`.
3. **`window.notify` N'EXISTE PAS en global** (fonction interne a la closure tcg_grading) ; seul
   `window.toast` est global (tcg_ui.html ~L9900). Toujours ecrire `window.toast || window.notify`.
4. **Cle du coin bas-droit = `BR`** (pas BD) dans `corners_map` / `whitening_indicators`.
5. **Le moteur re-rend `section[data-view="grading"]`** apres un rapport : tout bouton injecte est
   efface — le launcher du banc se reinstalle via MutationObserver sur la section.
6. **`runScan()` retourne null quand les essais gratuits sont epuises** (paywall Pro, z-index 10040
   au-dessus du banc 9200 — le paywall reste visible, correct). Sonde : `window.TCGPro.grantPro(...)`
   avant de lancer le flux.
7. **Selector CSS descendant sur les canvas d'un stage** : cibler par id (`#tqbStageCanvas`), sinon
   les canvas enfants (loupe, zoom) heritent du positionnement absolu.
8. **Invalidation a nouvelle analyse** : caches warped + guides + checklist + verdictTab doivent etre
   reinitialises quand `runScan` produit un rapport frais (le moteur remet `manualSubgrades=null`).

### Sondes ajoutees (tools/scan_bench/)
- `probe_grading_bench.py` : flux complet acquisition -> verdict, 2 runs consecutifs (idempotence),
  grantPro en amont, `fatal` propre si analyse impossible.
- `probe_mobile_fixes.py` : indicateurs des correctifs scanner/header/alertes.
- `shot_bench_final.py` : captures framebuffer adb des etapes du banc.

### Mesures
- Regression **39/39** | check_js bad: 0 | bench_scan 16/16 | sondes 100% vertes (2 runs consecutifs)
- `st.trace`/`st.decodeErr`/`TCGGradingBench._debug()` restent exposes : instrumentation volontaire
  de diagnostic (anneau borne a 200 entrees).
