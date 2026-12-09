# Rapport de Statut — Lot BACKEND (TCG Quant V12)

## Synthèse d'avancement

Tous les jalons **J1 à J5** du lot **BACKEND** sont implémentés, vérifiés et couverts par des tests unitaires et d'intégration automatisés, tout en conservant strictement `ForecastEngine.VERSION = 'quant-v114-stat'` et 100 % de compatibilité ascendante avec les suites V11.4 et V11.5.

---

## Détail des jalons livrés

### J1 — Images produits scellés (`tcg_directory.py`, `tcg_warehouse.py`, `tcg_bridge.py`)
- **`Directory.image_candidates(card)`** :
  - Accepte les identifiants numériques `remote_id` lorsque `provider` vaut `'tcgcsv'`, `'tickermint'`, `'warehouse'`, `''` ou `None`.
  - Génère la cascade CDN `tcgplayer-cdn.tcgplayer.com/product/{pid}_in_400x400.jpg` et `product/{pid}_200w.jpg`.
  - Conserve `image_url` dans `Directory.mint_card()`.
- **`PokemonWarehouse`** :
  - `ingest_catalog()` et `recompute_scores()` préservent désormais `remote_id: str(product_id)`, `image_url`, `img` et `image_urls` dans `market_scores`.
- **`ApiBridge.sealed_image(card)`** :
  - Retourne `{'url': url_or_none, 'kind': kind}` où `kind ∈ {'booster', 'etb', 'display', 'box', 'tin', 'deck', 'other'}` (détection FR/EN insensible à la casse pour ETB/coffret dresseur d'élite, display/booster box, booster/sleeved/blister, tin/pokébox/mini-tin, deck/starter/battle deck, box/coffret/collection/upc).

### J2 — Mode Enfant sécurisé côté serveur (`tcg_store.py`, `tcg_bridge.py`)
- **Profils (`profiles.kind`)** :
  - `kind ∈ {'personal', 'investment', 'kid'}` (défaut `'personal'`).
  - `create_profile(name, avatar='🎴', kind='personal', pin='')` exige un code parent `len(pin) >= 4` dès que `kind == 'kid'` (et reste rétrocompatible avec l'appel positionnel à 3 arguments `(name, avatar, pin)`).
- **Verrouillage de sortie (`switch_profile`)** :
  - Entrer dans un profil `kid` ne demande pas de code à l'enfant.
  - Quitter un profil actif `kid` vers un autre profil exige `parent_pin` (ou `pin`) validé contre le hash scrypt du profil `kid` (`ValueError('PARENT_PIN_REQUIRED')` si absent, `ValueError('Code parent incorrect.')` si erroné).
- **Blocage serveur & purge financière** :
  - Méthodes bloquées en mode `kid` (retournent `{'__error__': 'Indisponible en mode enfant'}`) : `start_market`, `warehouse_refresh_top`, `warehouse_sync`, `warehouse_import_archive`, `export_json_payload`, `import_json_payload`, `open_shop`, `shopping_links`, `get_history`, `mark_sold`, `unmark_sold`.
  - `Store.snapshot()` en mode `kid` purge tous les champs financiers de chaque carte (`price`, `purchase_price`, `manual_value`, `effective_price`, `pnl`, `pnl_pct`, `market_price`, `market_usd`, `potential_index`, `potential_tier`, `potential_label`, `price_1y`, `price_6m`, `price_2y`, `alpha_score`, `liquidity_score`, `conviction_grade`, `forecast_status`, `source_url`, `sold_price`, `sold_at`, `sold_channel`, `sold_fees`) et force `stats` à `total=0`, `cost=0`, `unrealized=None`, `realized_pnl=0`, `realized_total=0`, `sold_count=0`, `potential=None` tout en conservant `count`, `unique_cards`, `duplicates_count`, `sets_progress` et `duplicates`.
  - `poll_job`, `fast_card_lookup` et `autocomplete_search` purgent également tous les champs financiers lorsque le profil actif est `kid`.

### J3 — Parité Pokéitem : ventes réalisées, doublons, multi-devises (`tcg_store.py`, `tcg_directory.py`, `tcg_bridge.py`)
- **Ventes réalisées** :
  - Colonnes `sold_price REAL`, `sold_at TEXT`, `sold_channel TEXT DEFAULT ''`, `sold_fees REAL DEFAULT 0` migrées dans `collection`.
  - `mark_sold(entry_id, sold_price, sold_at=None, channel='', fees=0.0)` et `unmark_sold(entry_id)` exposés sur `Store` et `ApiBridge` avec contrôle IDOR.
  - Les cartes vendues sont exclues de la valorisation active (`total`, `cost`, `unrealized`) et comptabilisées dans `stats.realized_pnl`, `stats.realized_total` et `stats.sold_count`.
- **Doublons** :
  - `Store.list_duplicates()` et `ApiBridge.list_duplicates()` regroupent les cartes actives par `(tcg, lower(set_name), lower(card_num), lower(variant), lower(language))` ayant `total_qty > 1` avec `surplus_qty = total_qty - 1` et `surplus_value = surplus_qty * effective_price`.
  - Inclus dans `snapshot()['duplicates']` et `stats['duplicates_count']`.
- **Multi-devises** :
  - `Store.get_setting(key, default)` / `Store.set_setting(key, value)` + `display_currency(currency=None)` (`'EUR' | 'USD' | 'GBP' | 'CHF'`).
  - `Directory.fx_rates_eur_base()` et `ApiBridge.get_fx()` retournent `{'base': 'EUR', 'rates': {'EUR': 1.0, 'USD': ..., 'GBP': ..., 'CHF': ...}, 'source': ...}` avec repli hors-ligne déterministe.

### J4 — Explication pédagogique du potentiel & journal de fiabilité (`tcg_quant.py`, `tcg_store.py`, `tcg_bridge.py`)
- **`ForecastEngine.explain_potential(analysis_or_card, horizon='1y', reliability=None)`** & **`ApiBridge.get_potential_explain(entry_id, horizon='1y')`** :
  - Retournent les 4 facteurs en français clair :
    1. `tendance_historique`
    2. `equilibre_rappel`
    3. `regime_volatilite_amortissement`
    4. `accord_sources_ou_scelle`
  - La somme des `points` des 4 facteurs est égale à `potential` (écart `< 0.1` pt).
  - Indice de confiance `confidence ∈ {'solide', 'correct', 'fragile'}` motivé dans `confidence_reason`.
- **Journal immuable (`forecast_journal`) & `get_reliability()`** :
  - Table `forecast_journal` enregistrant les prévisions horodatées sans écrasement journalier.
  - `Store.get_reliability(tcg=None)` et `ApiBridge.get_reliability(tcg=None)` comparent les prévisions échues aux prix observés et retournent `{'evaluated_count', 'hit_rate_ci80', 'median_abs_error_pct', 'by_horizon', 'status': 'verified' | 'collecting'}`.

---

## Résultats des tests (J5)

| Suite de tests | Statut | Détail |
| :--- | :---: | :--- |
| `python -B test_v12_backend.py` | **PASS** | 4/4 tests J1, J2, J3, J4 réussis |
| `python -B test_quant_corrections.py` | **PASS** | 11/11 tests quant V11.5 réussis |
| `python -B test_regression.py` | **PASS** | 39/39 tests de non-régression réussis |
