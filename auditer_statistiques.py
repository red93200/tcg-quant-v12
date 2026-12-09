"""Audit probabiliste OFFLINE et non destructif de l'entrepôt Pokémon.

Usage: python auditer_statistiques.py --max-cartes 500 --horizon 365
Évalue hors échantillon à la fois :
- `ForecastEngine.project()` + `horizon_gains()` (modèle univarié amorti complet)
- la pente Theil-Sen simple amortie
face au modèle naïf constant (P_{t+h} = P_t), et documente explicitement `model_scope`.
Pour des séries < 18 mois, aucun backtest annuel n'est possible.
"""
import argparse
import json
import sqlite3
from datetime import date, datetime
from pathlib import Path
from tcg_store import Store
from tcg_validation import MODEL_SCOPE, compare_models, report, validate_series


def run(db_path, horizon, max_cards):
    resolved = Path(db_path).resolve()
    if not resolved.is_file():
        raise FileNotFoundError(f'Base entrepôt Pokémon introuvable : {resolved}')
    conn = sqlite3.connect(f'file:{resolved}?mode=ro', uri=True)
    try:
        cur = conn.execute(
            'SELECT identity,day,price_usd FROM market_prices WHERE source=? ORDER BY identity,day',
            ('TCGCSV-TCGplayer',)
        )
        last = None
        points = []
        assessed = 0
        events = []

        def process(ident, seq):
            nonlocal assessed
            if not ident or not seq:
                return
            assessed += 1
            vals = validate_series(seq, horizon_days=horizon)
            for x in vals:
                x['identity'] = ident
            events.extend(vals)

        for ident, day, price in cur:
            if last is not None and ident != last:
                process(last, points)
                points = []
                if assessed >= max_cards:
                    break
            last = ident
            try:
                points.append((datetime.fromisoformat(day).date().toordinal(), float(price)))
            except (TypeError, ValueError):
                pass
        else:
            if last is not None and assessed < max_cards:
                process(last, points)

        out = dict(
            created_at=date.today().isoformat(),
            horizon_days=horizon,
            examined_products=assessed,
            independent_origin_events=len(events),
            model='ForecastEngine.project (univarié amorti complet) + Theil-Sen simple vs Naïf constant (hors mélange multi-sources)',
            model_scope=MODEL_SCOPE,
            calibration='NON calibrée tant qu’un échantillon assez grand et des périodes réellement séparées ne sont pas disponibles',
            variants_comparison=compare_models(events),
            tiers=report(events),
        )
        return out
    finally:
        conn.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--db', default=str(Store().path.parent / 'pokemon_market.sqlite3'))
    parser.add_argument('--horizon', type=int, choices=[180, 365, 730], default=365)
    parser.add_argument('--max-cartes', type=int, default=500)
    parser.add_argument('--sortie', default='audit_statistique_local.json')
    args = parser.parse_args()
    result = run(args.db, args.horizon, max(1, args.max_cartes))
    Path(args.sortie).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False, indent=2))
