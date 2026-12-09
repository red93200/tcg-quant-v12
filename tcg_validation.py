"""Validation quantitative hors échantillon, sans appel réseau.

Ce module N'AFFECTE PAS les prix ou classements de production.
Il évalue et compare côte à côte, sur des origines chronologiques strictement sans fuite temporelle :
1. `ForecastEngine.project()` + `horizon_gains()` : modèle univarié amorti complet (Theil-Sen multi-échelles + Hurst centré + amortissement Walk-Forward + rappel médian symétrique)
2. `theil_sen_simple` : régression de pente Theil-Sen amortie seule (utilisée dans le backtest interne rapide)
3. `naive_constant` : hypothèse de marche aléatoire sans dérive (prix constant P_{t+h} = P_t)

Il ne prétend PAS calibrer le mélange hybride multi-sources (`blend_multi_source`) faute d'historiques
archivés date par date pour chaque source secondaire (Cardmarket 7j/30j, carnet low/high, arbitrage US/EU).
"""
import math
from datetime import datetime
from statistics import NormalDist, mean, median
from tcg_quant import ForecastEngine

MODEL_SCOPE = {
    'evaluated_variants': (
        'project_univariate_full',
        'theil_sen_simple',
        'naive_constant',
    ),
    'primary_model': 'ForecastEngine.project + ForecastEngine.horizon_gains (univarié amorti complet)',
    'secondary_model': 'Theil-Sen simple amorti (pente seule sur fenêtre glissante)',
    'baseline_model': 'Modèle naïf constant (P_{t+h} = P_t)',
    'excluded_from_offline_backtest': (
        'ForecastEngine.blend_multi_source (moyennes mobiles Cardmarket, microstructure carnet et arbitrage US/EU '
        'non historisés aux dates passées t)'
    ),
    'resale_fee_pct': ForecastEngine.RESALE_FEE_PCT,
}


def _wilson(k, n):
    if n <= 0:
        return None
    z = NormalDist().inv_cdf(0.975)
    p = k / n
    div = 1 + z * z / n
    ctr = (p + z * z / (2 * n)) / div
    err = z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / div
    return [round(max(0.0, ctr - err), 4), round(min(1.0, ctr + err), 4)]


def _theil_sen_simple_predict(train, horizon_days):
    """Prédiction Theil-Sen amortie simple strictement sur `train` (zéro look-ahead)."""
    end_d, last_p = train[-1]
    lookback = min(180, max(45, horizon_days))
    sub = [(d, math.log(p)) for d, p in train if d >= end_d - lookback]
    if len(sub) > 24:
        buckets = {}
        for d, lp in sub:
            buckets.setdefault((d - end_d) // 7, []).append((d, lp))
        w_train = [(median(d for d, _ in v), median(lp for _, lp in v)) for _, v in sorted(buckets.items())]
    else:
        w_train = sub
    slopes = [
        (p2 - p1) / (d2 - d1)
        for i, (d1, p1) in enumerate(w_train)
        for d2, p2 in w_train[i + 1:]
        if d2 - d1 >= 7
    ]
    med_s = median(slopes) if slopes else 0.0
    damping = 0.38 if horizon_days <= 45 else (0.34 if horizon_days <= 190 else 0.30)
    cap_low = -0.35 if horizon_days <= 45 else (-0.50 if horizon_days <= 190 else -0.65)
    cap_high = 0.45 if horizon_days <= 45 else (0.75 if horizon_days <= 190 else 1.15)
    return last_p * math.exp(max(cap_low, min(cap_high, med_s * float(horizon_days) * damping)))


def _smape(pred, actual):
    denom = abs(pred) + abs(actual)
    return (200.0 * abs(pred - actual) / denom) if denom > 0 else 0.0


def validate_series(points, horizon_days=365, min_train_days=180, step_days=None):
    """Réalise les prévisions uniquement avec les observations disponibles à t.

    Compare à chaque origine `ForecastEngine.project()` (modèle univarié complet)
    ET la pente Theil-Sen simple face au modèle naïf constant.
    """
    if horizon_days not in (180, 365, 730):
        raise ValueError('Horizon : 180, 365 ou 730 jours')
    ser = ForecastEngine.series(points)
    if len(ser) < 30:
        return []
    first, last = ser[0][0], ser[-1][0]
    step = step_days or horizon_days
    tol = max(8, min(21, horizon_days // 12))
    out = []
    for cutoff in range(first + min_train_days, last - horizon_days + 1, step):
        train = [x for x in ser if x[0] <= cutoff]
        if len(train) < 20 or train[-1][0] - train[0][0] < min_train_days - 21:
            continue
        if cutoff - train[-1][0] > tol:
            continue
        expected = cutoff + horizon_days
        future = min(
            (v for v in ser if expected - tol <= v[0] <= expected + tol),
            default=None, key=lambda v: abs(v[0] - expected)
        )
        if future is None:
            continue
        try:
            # Aucun point du futur n'est transmis à project() ni à _theil_sen_simple_predict().
            p = ForecastEngine.project(train)
            one = (p['target'] / p['current'] - 1.0) * 100.0
            r = {
                'potential_1y': one,
                '_base_potential_1y': one,
                'history_days': train[-1][0] - train[0][0],
                'change30': p['change30'],
                'hurst': p['hurst'],
                'card': {'product_kind': 'card'},
            }
            gain = ForecastEngine.horizon_gains(r)[{180: 'six_m', 365: 'one_y', 730: 'two_y'}[horizon_days]]
            pred = p['current'] * (1.0 + gain / 100.0)
            ts_pred = _theil_sen_simple_predict(train, horizon_days)
            if pred <= 0 or ts_pred <= 0:
                continue
            baseline = p['current']
            truth = future[1]
            real_gain = round((truth / baseline - 1.0) * 100.0, 2)
            ts_gain = round((ts_pred / baseline - 1.0) * 100.0, 2)
            out.append(dict(
                origin=datetime.fromordinal(train[-1][0]).date().isoformat(),
                outcome_date=datetime.fromordinal(future[0]).date().isoformat(),
                trained_observations=len(train),
                horizon_days=horizon_days,
                model_scope='univariate_project_and_theil_sen_vs_naive',
                predicted_gain=round(gain, 2),
                theil_sen_gain=ts_gain,
                real_gain=real_gain,
                net_predicted_gain=ForecastEngine.net_after_fees(gain),
                net_real_gain=ForecastEngine.net_after_fees(real_gain),
                predicted_price=pred,
                theil_sen_price=ts_pred,
                actual_price=truth,
                baseline_price=baseline,
                smape_project=round(_smape(pred, truth), 2),
                smape_theil_sen=round(_smape(ts_pred, truth), 2),
                smape_naive=round(_smape(baseline, truth), 2),
                predicted_tier=ForecastEngine.classify_tier(gain),
                theil_sen_tier=ForecastEngine.classify_tier(ts_gain),
            ))
        except (ValueError, KeyError, OverflowError, TypeError, ZeroDivisionError):
            continue
    return out


def compare_models(records):
    """Compare globalement ForecastEngine.project() et Theil-Sen simple face au modèle naïf constant."""
    n = len(records)
    cards = {r.get('identity') for r in records if r.get('identity')}
    if not n:
        return dict(
            n=0,
            distinct_products=0,
            model_scope=MODEL_SCOPE,
            project_univariate=None,
            theil_sen_simple=None,
            naive_constant=None,
            project_beats_naive=None,
            theil_sen_beats_naive=None,
            project_beats_theil_sen=None,
        )

    proj_smape = mean(_smape(r['predicted_price'], r['actual_price']) for r in records)
    ts_smape = mean(
        _smape(r.get('theil_sen_price', r['predicted_price']), r['actual_price'])
        for r in records
    )
    naive_smape = mean(_smape(r['baseline_price'], r['actual_price']) for r in records)

    proj_mape = mean(abs(r['predicted_price'] - r['actual_price']) / r['actual_price'] * 100.0 for r in records)
    ts_mape = mean(
        abs(r.get('theil_sen_price', r['predicted_price']) - r['actual_price']) / r['actual_price'] * 100.0
        for r in records
    )
    naive_mape = mean(abs(r['baseline_price'] - r['actual_price']) / r['actual_price'] * 100.0 for r in records)

    proj_dir = mean(
        1.0 if ((r['predicted_gain'] >= 0) == (r['real_gain'] >= 0)) else 0.0
        for r in records
    )
    ts_dir = mean(
        1.0 if ((r.get('theil_sen_gain', r['predicted_gain']) >= 0) == (r['real_gain'] >= 0)) else 0.0
        for r in records
    )
    proj_wins = mean(
        1.0 if abs(r['predicted_price'] - r['actual_price']) <= abs(r['baseline_price'] - r['actual_price']) else 0.0
        for r in records
    )
    ts_wins = mean(
        1.0 if abs(r.get('theil_sen_price', r['predicted_price']) - r['actual_price']) <= abs(r['baseline_price'] - r['actual_price']) else 0.0
        for r in records
    )

    return dict(
        n=n,
        distinct_products=len(cards),
        model_scope=MODEL_SCOPE,
        project_univariate=dict(
            smape=round(proj_smape, 2),
            mape=round(proj_mape, 2),
            directional_accuracy=round(proj_dir, 4),
            win_rate_vs_naive=round(proj_wins, 4),
            beats_naive=proj_smape < naive_smape,
        ),
        theil_sen_simple=dict(
            smape=round(ts_smape, 2),
            mape=round(ts_mape, 2),
            directional_accuracy=round(ts_dir, 4),
            win_rate_vs_naive=round(ts_wins, 4),
            beats_naive=ts_smape < naive_smape,
        ),
        naive_constant=dict(
            smape=round(naive_smape, 2),
            mape=round(naive_mape, 2),
        ),
        project_beats_naive=proj_smape < naive_smape,
        theil_sen_beats_naive=ts_smape < naive_smape,
        project_beats_theil_sen=proj_smape <= ts_smape,
    )


def report(records, min_cases=50, min_cards=30):
    """Agrège par palier sans transformer une fréquence passée en probabilité future calibrée."""
    result = {}
    for tier in ForecastEngine.OPPORTUNITY_TIERS:
        rows = [r for r in records if r.get('predicted_tier') == tier]
        n = len(rows)
        if not n:
            result[tier] = dict(
                n=0,
                calibrated_probability=None,
                historical_success=None,
                model_scope=MODEL_SCOPE['primary_model'],
            )
            continue
        hits = sum(1 for r in rows if r['real_gain'] >= {'Faible': 0, 'Moyen': 20, 'Fort': 40, 'Exceptionnel': 60}[tier])
        smape = mean(_smape(r['predicted_price'], r['actual_price']) for r in rows)
        ts_smape = mean(_smape(r.get('theil_sen_price', r['predicted_price']), r['actual_price']) for r in rows)
        baseline = mean(_smape(r['baseline_price'], r['actual_price']) for r in rows)
        cards = {r.get('identity') for r in rows if r.get('identity')}
        sufficient = n >= min_cases and len(cards) >= min_cards
        result[tier] = dict(
            n=n,
            distinct_products=len(cards),
            model_scope=MODEL_SCOPE['primary_model'],
            smape_model=round(smape, 2),
            smape_theil_sen=round(ts_smape, 2),
            smape_constant=round(baseline, 2),
            beats_baseline=smape < baseline,
            theil_sen_beats_baseline=ts_smape < baseline,
            project_beats_theil_sen=smape <= ts_smape,
            historical_success=round(hits / n, 4) if sufficient else None,
            historical_wilson_95=_wilson(hits, n) if sufficient else None,
            calibrated_probability=None,
            note=(
                'Fréquence observée, non probabilité future; corrélations entre produits à contrôler'
                if sufficient else 'Échantillon indépendant insuffisant pour afficher un taux de réussite'
            ),
        )
    return result
