# Prix mesurés quotidiens — guide de mise en route (15 min)

Ce système remplace progressivement les prix figés du catalogue par des prix
**mesurés** quotidiennement sur des sources permissives :

| Univers | Source | Prix |
|---|---|---|
| Pokémon | TCGdex v2 (redistribue Cardmarket, licence ouverte) | EUR + moyennes 1/7/30 j |
| Magic | Scryfall | EUR quotidien |
| Yu-Gi-Oh! | YGOPRODeck | Cardmarket EUR / TCGplayer USD (converti BCE) |

## Étape 1 — pousser le repo sur GitHub

```
git remote add origin https://github.com/<toi>/<repo>.git
git push -u origin master
```

## Étape 2 — activer GitHub Pages

Une fois le premier run du workflow passé (Actions > Run workflow),
une branche `gh-pages` existe avec `snapshot/measured_snapshot.json`.
Dans Settings > Pages : source = branche `gh-pages`, dossier `/ (root)`.

L'URL publique sera :
`https://<toi>.github.io/<repo>/snapshot/measured_snapshot.json`

## Étape 3 — brancher l'app

Crée le fichier `mobile_store/measured_snapshot_url.txt` contenant cette URL
(une seule ligne), puis régénère l'app :

```
python -B mobile_store/build_mobile_www.py
npx cap sync android
```

Au lancement suivant, l'app télécharge silencieusement le snapshot et fusionne
les prix mesurés dans le catalogue local : les cartes couvertes affichent leur
prix réel du jour, et `avg7`/`avg30` deviennent des variations mesurées.

## Couverture honnête (v1)

- Les 3 grands univers sont couverts (Pokémon/MTG/Yu-Gi-Oh ≈ 700 cartes curées).
- Les produits scellés (displays, ETB) et les variantes alt-art sans nom anglais
  exact ne sont pas encore matchés — la couverture exacte est inscrite dans le
  snapshot lui-même (`coverage.pct`).
- Les 9 autres univers (Lorcana, One Piece…) n'ont pas encore de source
  permissive branchée — le cadre est prêt pour en ajouter.

## Coût

0 € — GitHub Actions gratuit (2000 min/mois, le batch en utilise ~10/jour),
GitHub Pages gratuit, toutes les APIs sans clé.
