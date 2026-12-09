# Comparatif Pokéitem × TCG Quant V12

> Source : synthèse web (fiche App Store et sites tiers, **non vérifiée une à une**). Vérifier tarifs et fonctions sur la fiche Store de Pokéitem avant toute décision.

## Pokéitem en bref
App iOS/Android/web, très orientée Pokémon FR, plus One Piece, Yu-Gi-Oh!, Dragon Ball, Riftbound selon la formule. Note Store citée ≈ 4,9/5. **Gratuit** : 1 000 cartes, 10 scellés, 20 scans/mois (+1 de secours/jour), 1 classeur. **Premium** (Pokémon) : 2,99 €/sem · 5,99 €/mois · 49,99 €/an · **159,99 € à vie**. **Premium+** (multi-jeux) : 4,99 €/sem · 8,99 €/mois · 79,99 €/an · **249,99 € à vie**.

## Matrice de parité

| Fonction Pokéitem | État TCG Quant V11.5 | Décision V12 |
|---|---|---|
| Scan carte (extension, n°, rareté, langue) | OCR Python, pas de scan « fluide » | **Refonte « Pokédex »** (lot SCAN) |
| Scan de slabs (étiquette + note) | ❌ | Phase mobile (OCR natif) |
| Scan d'une page de classeur (bêta) | ❌ | Phase mobile |
| Recherche manuelle 100 000+ cartes, multi-langues | ✅ 5 jeux, FR/EN | Conserver, ajouter JP en Phase 2 |
| Cote Cardmarket NM par langue | ✅ + garde-fou US/FR | **Argument fort**, à mettre en avant |
| Ventes eBay, indice de confiance | ❌ | Indice de confiance maison (lot BACKEND §7) |
| Multi-devises (EUR, USD, GBP, CHF) | ❌ | **Livrer** (lot BACKEND + UI) |
| Scellés | ✅ mais **sans visuels** (bug) | **Corriger** (§8 du HANDOFF) |
| Classeurs Pokédex / extension / vitrine | ❌ (liste simple) | **Livrer 3 modes** |
| Plus-value (coût d'achat) | ✅ V11.5 | Conserver |
| Marquer « vendu » + gain figé | ❌ | **Livrer** |
| Doublons / wishlist | partiel (« à surveiller ») | **Livrer** liste doublons, wishlist exposée |
| Courbes d'évolution, stats avancées | sparkline par carte | Courbe de valeur du portefeuille (lot UI) |
| Widgets écran d'accueil | ❌ | Phase mobile |
| Réseau social, messagerie | ❌ | **Non** (modération, RGPD) |
| Marché entre dresseurs | ❌ | **Non** (responsabilité, paiements) |
| Annuaire de boutiques | ❌ | **Non** (hors cœur) |
| XP, quêtes, saisons | ❌ | Badges de complétion **sobres** uniquement |
| Prix | Abonnement jusqu'à 250 € à vie | **Sans abonnement** (voir roadmap) |

## Ce que TCG Quant fait que Pokéitem ne documente pas
1. **Analyse mesurée** : projection avec plage de stress, net de frais, **fiabilité observée** via journal des prévisions.
2. **Note théorique + PDF** d'analyse d'état par scan.
3. **Mode enfant** dédié et protégé par code parent.
4. **Local-first**, sans compte.
5. **Cinq univers** dans toutes les formules (Pokéitem sépare Premium et Premium+).

## Risques à surveiller
Pokéitem est établi, très bien noté, réactif sur ses variantes de cartes, et couvre déjà scellés, classeurs et slabs. Sur le seul suivi de collection Pokémon, il sera difficile de le battre. L'écart se joue sur le **potentiel honnête**, le **scan avec note et PDF**, le **mode enfant** et le **prix sans abonnement**.
