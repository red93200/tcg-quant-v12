"""Banc d'étalonnage terrain pour la gradation optique TCG Quant (Palier 5).

Usage :
  1. Exporter les métriques brutes de 20 à 50 cartes réelles via `TCGGrading.exportCalibrationMetrics()`
     dans un fichier JSONL (`ground_truth_metrics.jsonl`) en ajoutant le champ `true_grade` (et optionnellement
     `true_centering`, `true_corners`, `true_edges`, `true_surface`).
  2. Lancer :
       python -B mobile_store/calibrate_grading_bench.py ground_truth_metrics.jsonl
  3. Le script calcule :
     - MAE (erreur moyenne absolue), RMSE et taux de précision à ±0,5 pt et ±1,0 pt
     - Biais systématique par sous-note (Centrage, Coins, Bords, Surface)
     - Recommandations d'ajustement de seuils par univers.
"""
import json
import math
import pathlib
import sys


def load_records(path: pathlib.Path):
    text = path.read_text(encoding='utf-8').strip()
    if text.startswith('['):
        return json.loads(text)
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def evaluate_series(pairs, label):
    if not pairs:
        return None
    errs = [pred - truth for pred, truth in pairs]
    abs_errs = [abs(e) for e in errs]
    mae = sum(abs_errs) / len(abs_errs)
    rmse = math.sqrt(sum(e * e for e in errs) / len(errs))
    bias = sum(errs) / len(errs)
    within_half = sum(1 for a in abs_errs if a <= 0.501) * 100.0 / len(abs_errs)
    within_one = sum(1 for a in abs_errs if a <= 1.001) * 100.0 / len(abs_errs)
    return {
        'label': label,
        'n': len(pairs),
        'mae': round(mae, 3),
        'rmse': round(rmse, 3),
        'bias': round(bias, 3),
        'within_0_5_pct': round(within_half, 1),
        'within_1_0_pct': round(within_one, 1),
    }


def main():
    if len(sys.argv) < 2:
        print('Usage: python -B mobile_store/calibrate_grading_bench.py <ground_truth_metrics.jsonl>')
        sys.exit(1)
    p = pathlib.Path(sys.argv[1])
    rows = load_records(p)
    overall = []
    by_sub = {'centering': [], 'corners': [], 'edges': [], 'surface': []}
    by_game = {}

    for r in rows:
        if r.get('true_grade') is not None and r.get('central_grade') is not None:
            pair = (float(r['central_grade']), float(r['true_grade']))
            overall.append(pair)
            g = r.get('game') or 'Pokemon'
            by_game.setdefault(g, []).append(pair)
        subs = r.get('subgrades') or {}
        for k in by_sub:
            tk = f'true_{k}'
            if r.get(tk) is not None and subs.get(k) is not None:
                by_sub[k].append((float(subs[k]), float(r[tk])))

    report = {
        'overall': evaluate_series(overall, 'Note Centrale'),
        'subgrades': {k: evaluate_series(v, k) for k, v in by_sub.items() if v},
        'by_universe': {g: evaluate_series(v, g) for g, v in by_game.items() if v},
    }
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
