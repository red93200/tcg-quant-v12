# Roadmap produit & modèle économique — TCG Quant V12

> Les chiffres de marché sont des **estimations** à valider. Rien ici n'est une promesse de revenu.

## 1. Prix : ce que Pokéitem change
Pokéitem vend un accès **à vie 159,99 € (Pokémon) / 249,99 € (multi-jeux)** et des abonnements de 5,99 à 8,99 €/mois. Un public existe donc pour des tarifs élevés. À 3,99 € nous sommes très en dessous de la valeur perçue, et cela peut tirer la qualité perçue vers le bas.
**Recommandation à tester** (palier unique, sans abonnement) :
- Gratuit généreux : recherche, 1 classeur, 150 cartes, 10 scans/mois, mode enfant complet (argument familles).
- **Pro à vie : 14,99 € à 24,99 €** (à A/B tester via prix régionaux ou offre de lancement), débloquant : cartes illimitées, scans illimités, note théorique + PDF, analyse tendancielle complète, profils multiples avec PIN, export, multi-devises.
- Option complémentaire : **pack PDF/analyses** ou **soutien** à 2,99 €.
Impact par vente à 14,99 € TTC (TVA 20 %, commission 15 %) : ≈ 10,6 € net, soit **3,7× le net d'une vente à 3,99 €**. Il faut donc ≈ 3,7× moins de ventes pour amortir les coûts fixes (≈ 350 €/an en scénario lean, voir synthèse d'audit).

## 2. Pourquoi cela peut être lucratif
- **Aucun coût serveur par utilisateur** (snapshots statiques) → la marge ne s'érode pas avec le temps.
- **Mode enfant** : achat par un parent, moindre sensibilité au prix ; un enfant qui scanne ses cartes est un moteur de recommandation familial.
- **PDF d'analyse** : fonction visible, partageable (vente entre particuliers, décision de grading) → bouche-à-oreille.
- **Affiliation** (eBay Partner Network, TCGplayer) sur les liens d'achat, **jamais en mode enfant** ; conditions à vérifier.

## 3. Propositions pour le potentiel d'une carte (sans surcharger)
1. **Fiabilité observée** : « Sur les 214 prévisions arrivées à échéance dans ce palier, 63 % ont suivi la bonne direction (écart médian 11 %) » — ou « pas assez de recul » si n < 30. C'est la plus forte différenciation : personne ne publie ça.
2. **« Pourquoi ? »** : trois facteurs lisibles maximum par carte (tendance, volatilité, accord des sources).
3. **Badge de confiance** `Solide / Correct / Fragile`.
4. **Scellés** : facteur d'ancienneté de l'extension (le retrait du commerce soutient historiquement certains prix — à présenter comme observation passée, pas promesse).
5. **Plus tard / livré en V12.1** : comparateur local « Faut-il grader ? » (`#gradingBreakevenPanel`, seuil de rentabilité frais + commission) livré en V12.1 ; alertes locales sur favoris (opt-in) à prévoir en Phase 2.
À éviter : scores composites opaques, « signaux d'achat », classements « meilleures affaires ».

## 4. Phases
| Phase | Contenu | État |
|---|---|---|
| V12 | Parité Pokéitem ciblée, scan Pokédex + note théorique + PDF, mode enfant, refonte « Le Classeur », potentiel explicable, scellés visuels, recette collectionneurs + audit UI/UX + correctifs prioritaires | livré (`TCG_Quant_V12`) |
| V12.1 | Identité « Classeur d'Archiviste » (dos cuir & anneaux métalliques `.binder-rings`, finitions par profil, `La Pièce Maîtresse #heroSpotlight`, fiches à trous/pochettes), vente partielle `1..qty` sur doublons, simulateur « Faut-il grader ? », export CSV, prochains `#num` manquants | livré (`TCG_Quant_V12`) |
| V12.2 (actuelle) | Notation unifiée **1 à 10** (`#gradingScale1To10`, radar 4 piliers SVG, anatomie 8 zones SVG, curseurs manuels 1–10 en direct, fallback sans photo `synthesizeCardInspectionCanvas`, scanner `#tcgScanQuickGradeBox`, `#fGrade` 1–10), **PDF visuel 2 pages A4** (`circle`, `radarChart`, `anatomyDiagram`, matrice 6/10–10/10) + aperçu `#tcgCertPreviewModal`, Simulateur d'échange (`#tradeAnalyzerPanel`), Radar Pépites Raw (`#gradingWorthyRadar`), Liste de chasse (`#exportHuntListBtn`) & slots manquants interactifs, Baromètre d'allocation | livré & validé E2E WebView2 (`test_j7`) |
| Phase données | Worker nocturne → CDN, retrait / conformité légale des sources (`# TODO(legal-store)` dans `tcg_directory.py`), ventes réalisées réelles | à faire |
| Phase mobile | Capacitor/RN, SQLCipher, IAP, OCR natif (dont JAP), scan slab/classeur, widgets | à faire |
| Phase Stores | Comptes, Privacy Manifest, captures sans visuels sous copyright, bêta fermée | à faire |
