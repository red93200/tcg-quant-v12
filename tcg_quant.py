"""TCG Collection V11.5 — Module tcg_quant.py
Correctifs Audit V11.5 intégrés :
- Séparation stricte entre « Prévision étayée » (preuve temporelle requise) et « Signal exploratoire non prévisionnel » (potential=None sur cote isolée)
- Backtests Walk-Forward chronologiques rapides (sous-échantillonnage hebdomadaire sans fuite temporelle) aux horizons 30j, 180j (6m) et 365j (1a) face au modèle naïf
- Exposant de Hurst sur incréments centrés (>=16 points hebdomadaires) et amortissement dynamique multi-horizons
- Projection symétrique sur médiane 50e centile sans biais haussier unilatéral ni rebond forcé sur couteau qui tombe
- Potentiels nets après frais de revente (RESALE_FEE_PCT = 0.12) et séparation Sortino / dispersion inter-sources
"""
from bisect import bisect_left, bisect_right
import math
import re
from datetime import datetime, timezone
from statistics import median, pstdev

from tcg_store import SEALED_TERMS, age_days, has_term, norm


class ForecastEngine:
    VERSION = 'quant-v114-stat'
    ENGINE_GENERATION = 'quant-bayes-v15'
    RESALE_FEE_PCT = 0.12
    AFFINE_FIXED_FEE_CARD = 0.75
    AFFINE_FIXED_FEE_SEALED = 1.80
    AFFINE_VAR_FEE_PCT = 0.085
    ICONIC = (
        'dracaufeu', 'charizard', 'pikachu', 'evoli', 'eevee', 'noctali', 'umbreon', 'rayquaza', 'lugia', 'giratina',
        'mew', 'mewtwo', 'ectoplasma', 'gengar', 'magicarpe', 'magikarp', 'amphinobi', 'greninja', 'dracolosse', 'dragonite',
        'zoroark', 'diancie', 'tortank', 'blastoise', 'florizarre', 'venusaur', 'mentali', 'espeon', 'nymphali', 'sylveon',
        'luffy', 'nami', 'zoro', 'shanks', 'boa hancock', 'trafalgar law', 'yamato', 'chopper', 'ace', 'sabo',
        'elsa', 'raiponce', 'rapunzel', 'malefique', 'maleficent', 'mickey', 'stitch',
        'one ring', 'anneau unique', 'sheoldred', 'rhystic study', 'smothering tithe', 'orcish bowmasters', 'esper sentinel', 'lotho',
        'blue-eyes', 'dragon blanc', 'dark magician', 'magicien sombre', 'exodia', 'ash blossom', 'floraison de cendres', 'sp little knight', 'accesscode'
    )
    CHASE = (
        'sir', 'illustration speciale', 'special illustration', 'alt art', 'alternative', 'secret', 'enchantee', 'enchanted', 'manga',
        'parallel', 'leader parallel', 'master ball', 'gold', 'hyper rare', 'mythic', 'cold foil', 'treasure', 'serial',
        'vstar', 'vmax', 'prism star', 'ex', 'gx', 'starlight', 'quarter century', 'qcr', 'ultimate rare', 'ghost rare',
        'collector rare', 'pharaoh', 'full art', 'sar', 'sec', 'sp'
    )

    OPPORTUNITY_TIERS = ('Faible', 'Moyen', 'Fort', 'Exceptionnel')

    @classmethod
    def classify_tcg_asset_class(cls, card):
        """Classe un produit TCG selon sa microstructure économique et son cycle de vie."""
        c = card or {}
        full_n = norm(str(c.get('full_name', '')))
        rar_n = norm(str(c.get('rarity', '')) + ' ' + str(c.get('finish', '')) + ' ' + str(c.get('full_name', '')))
        cond_n = norm(str(c.get('condition', '')))
        is_sealed = c.get('product_kind') == 'sealed' or cond_n == 'scelle' or has_term(full_n, SEALED_TERMS)
        if is_sealed:
            if any(k in full_n for k in ('display', 'booster box', 'boite de boosters', 'etb', 'dresseur d\'elite', 'elite trainer', 'ultra premium', 'upc')):
                return 'sealed_core', 'Scellé déflationniste (Display/ETB)'
            return 'sealed_ancillary', 'Scellé accessoire (Coffret/Deck/Tin)'
        is_chase = has_term(rar_n, cls.CHASE)
        is_iconic = has_term(full_n, cls.ICONIC)
        if is_chase or is_iconic:
            return 'card_chase_collector', 'Carte Chase / Collection'
        px = float(c.get('effective_price') or c.get('price') or c.get('cur_eur') or c.get('current_eur') or 0.0)
        if px >= 8.0:
            return 'card_meta_staple', 'Carte jouable / Méta (risque rotation)'
        return 'card_standard', 'Carte standard / Bulk'

    @classmethod
    def _cohort_prior_params(cls, asset_class, age_days_val):
        """Retourne (prior_mu_pct, prior_tau_pct, jump_hazard_pct, label_cycle) pour Empirical Bayes."""
        a = float(age_days_val if age_days_val is not None else 365.0)
        if asset_class == 'sealed_core':
            if a < 180:
                return 4.5, 16.0, 0.0, 'Phase sous-presse / offre abondante (<6m)'
            if a < 540:
                return 13.5, 18.0, 0.0, 'Absorption distributeur (6–18m)'
            return 22.0, 20.0, 0.0, 'Hors-impression · offre strictement décroissante'
        if asset_class == 'sealed_ancillary':
            if a < 180:
                return 2.0, 14.0, 0.0, 'Coffret récent en rayon'
            return 11.0, 16.0, 0.0, 'Coffret mature à stock fini'
        if asset_class == 'card_chase_collector':
            if a < 60:
                return -8.0, 22.0, -7.5, 'Pic d’ouverture post-sortie (<60j)'
            if a < 270:
                return 7.5, 22.0, -1.5, 'Creux d’absorption M2–M9 (courbe en J)'
            return 14.5, 24.0, 0.0, 'Collection rare consolidée'
        if asset_class == 'card_meta_staple':
            if a < 180:
                return -4.0, 18.0, -9.0, 'Staple compétitif récent (risque réimpression)'
            if a < 540:
                return -9.5, 18.0, -12.0, 'Exposition rotation Standard / Tin reprint'
            return 1.5, 15.0, -4.0, 'Staple post-rotation stabilisé'
        return 1.5, 12.0, -2.5, 'Carte standard / faible profondeur'

    @classmethod
    def net_after_fees(cls, gain_pct):
        """Rendement net (%) après frais de revente de 12 % sur le prix de cession."""
        if gain_pct is None:
            return None
        try:
            g = float(gain_pct)
        except (TypeError, ValueError):
            return None
        if not math.isfinite(g):
            return None
        return round(((1.0 + g / 100.0) * (1.0 - cls.RESALE_FEE_PCT) - 1.0) * 100.0, 2)

    @classmethod
    def net_after_affine_costs(cls, gain_pct, price_eur, spread_ratio=None, is_sealed=False):
        """Rendement net réel (%) intégrant coût logistique fixe + commission variable + demi-spread."""
        if gain_pct is None or price_eur is None:
            return None
        try:
            g = float(gain_pct)
            p = float(price_eur)
        except (TypeError, ValueError):
            return None
        if not (math.isfinite(g) and math.isfinite(p)) or p <= 0:
            return None
        c_fix = cls.AFFINE_FIXED_FEE_SEALED if is_sealed else cls.AFFINE_FIXED_FEE_CARD
        exit_p = p * (1.0 + g / 100.0)
        # Pénalité d'illiquidité (demi-spread Roll / carnet) plafonnée à 6 %
        illiquid_pen = 0.0
        if spread_ratio is not None and math.isfinite(float(spread_ratio)) and 0.0 < float(spread_ratio) < 0.85:
            illiquid_pen = min(0.06, max(0.0, (0.85 - float(spread_ratio)) * 0.14))
        net_proceeds = exit_p * (1.0 - cls.AFFINE_VAR_FEE_PCT - illiquid_pen) - c_fix
        return round(((net_proceeds / p) - 1.0) * 100.0, 2)

    @staticmethod
    def _compute_sortino(annual_gain_pct, downside_vol_pct, risk_free_pct=2.0):
        """Ratio de Sortino fondé uniquement sur la volatilité baissière temporelle."""
        if annual_gain_pct is None or downside_vol_pct is None:
            return None
        try:
            g = float(annual_gain_pct)
            dv = float(downside_vol_pct)
        except (TypeError, ValueError):
            return None
        if not (math.isfinite(g) and math.isfinite(dv)):
            return None
        return round(max(-2.5, min(6.5, (g - risk_free_pct) / max(8.0, dv))), 2)

    @staticmethod
    def classify_tier(gain):
        """Quatre paliers de hausse; une baisse n'est pas une opportunité 'Faible'.

        Les seuils décrivent une AMPLITUDE DE RENDEMENT prévue, jamais
        une probabilité de réussite.
        """
        try:
            g = float(gain)
        except (TypeError, ValueError):
            return 'Signal exploratoire'
        if not math.isfinite(g):
            return 'Signal exploratoire'
        if g < 0:
            return 'Baisse'  # Statut de risque, hors 4 niveaux d'opportunité.
        if g < 20.0:
            return 'Faible'
        if g < 40.0:
            return 'Moyen'
        if g <= 60.0:
            return 'Fort'
        return 'Exceptionnel'

    @staticmethod
    def statistical_evidence(series, horizon_days=365, threshold_gain=0.20):
        """Fréquence *historique*, pas probabilité prédictive calibrée.

        Fenêtres à peu près disjointes pour limiter la pseudo-indépendance;
        donne Wilson 95 % seulement si >=8 issues observées et terminées.
        """
        from statistics import NormalDist
        if not series or horizon_days <= 0:
            return dict(observations=0, frequency=None, interval_95=None, probability_forecast=None)
        outcomes = []
        start = series[0][0]
        last = series[-1][0]
        anchors = list(range(start, last - horizon_days + 1, horizon_days))
        for anchor in anchors:
            a = min(series, key=lambda x: abs(x[0] - anchor))
            b = min(series, key=lambda x: abs(x[0] - (anchor + horizon_days)))
            tolerance = max(7, min(21, horizon_days // 12))
            if abs(a[0] - anchor) > tolerance or abs(b[0] - (anchor + horizon_days)) > tolerance:
                continue
            outcomes.append((b[1] / a[1] - 1) >= threshold_gain)
        n = len(outcomes)
        if n < 8:
            return dict(
                observations=n, frequency=None, interval_95=None, probability_forecast=None,
                note='Données insuffisantes pour une fréquence robuste'
            )
        k = sum(outcomes)
        phat = k / n
        z = NormalDist().inv_cdf(0.975)
        den = 1 + z * z / n
        centre = (phat + z * z / (2 * n)) / den
        margin = z * math.sqrt((phat * (1 - phat) + z * z / (4 * n)) / n) / den
        return dict(
            observations=n, frequency=round(phat, 4),
            interval_95=[round(max(0, centre - margin), 4), round(min(1, centre + margin), 4)],
            probability_forecast=None, note='Fréquence passée non calibrée; ne prédit pas une probabilité future'
        )

    @staticmethod
    def series(points):
        out = {}
        today = max(datetime.now(timezone.utc).date(), datetime.now().date())
        for p in points:
            try:
                if isinstance(p, (tuple, list)) and len(p) == 2:
                    d_ord, val = int(p[0]), float(p[1])
                    if d_ord <= today.toordinal() and math.isfinite(val) and val > 0:
                        out[d_ord] = val
                    continue
                dt = datetime.fromisoformat(str(p.get('snapshot_date') or p.get('at'))[:10]).date()
                value = float(p.get('market') if 'market' in p else p.get('price'))
                if dt <= today and math.isfinite(value) and value > 0:
                    out[dt.toordinal()] = value
            except Exception:
                continue
        return sorted(out.items())

    @classmethod
    def derive_multi_year_rule(cls, series_or_row, card=None):
        """Extrait dynamiquement une règle empirique multi-années depuis l'historique observé.

        Aucune valeur de rendement ou constante arbitraire n'est codée en dur :
        les paramètres (rendement médian annuel, consistance directionnelle, régime)
        proviennent exclusivement des fenêtres historiques réellement observées.
        Ce résultat est purement théorique (aide à la décision sans garantie).
        """
        if isinstance(series_or_row, dict):
            row = series_or_row
            if isinstance(row.get('multi_year_rule'), dict) and row['multi_year_rule'].get('rule_statement'):
                return row['multi_year_rule']
            span_days = int(row.get('history_days') or 0)
            obs_cnt = int(row.get('history_observations') or row.get('observations') or 0)
            hurst = float(row.get('hurst') or 0.50)
            long_ann = row.get('long_trend_annual')
            ch365 = row.get('change365')
            ch90 = row.get('change90')
            ch30 = row.get('change30')
            pot = row.get('potential')
            c_obj = card or row.get('card') or {}
            pub_days = age_days(c_obj.get('published_on')) or span_days
            vals = [float(v) for v in (long_ann, ch365, pot) if v is not None]
            med_ann = round(median(vals), 2) if vals else 0.0
            recent_proxy = float(ch90 if ch90 is not None else (ch30 or med_ann))
            consistency = 1.0 if (vals and all((v >= 0) == (med_ann >= 0) for v in vals)) else (0.5 if vals else 0.0)
            if span_days >= 365 and consistency >= 0.65:
                regime_label = 'Maturation pluriannuelle persistante'
            elif span_days >= 180 and med_ann > recent_proxy + 4.0:
                regime_label = 'Cycle de rebond / Rattrapage vers la tendance longue'
            elif span_days >= 180 and recent_proxy > med_ann + 4.0:
                regime_label = 'Consolidation après expansion pluriannuelle'
            elif pub_days and pub_days < 270:
                regime_label = "Fenêtre d'absorption post-sortie (< 9 mois)"
            else:
                regime_label = 'Observation tendancielle initiale (< 1 an)'
            years_obs = round(span_days / 365.25, 2)
            adj_factor = round(min(0.22, (max(0, span_days) / 730.0) * 0.12 * consistency), 4)
            stmt = (
                f"Règle empirique multi-années ({years_obs:.2f} an(s), {obs_cnt} relevés) : "
                f"tendance médiane observée de {med_ann:+.1f} %/an "
                f"(consistance {consistency * 100:.0f} %, Hurst {hurst:.2f}, régime : {regime_label}). "
                "Ce résultat est purement théorique : il synthétise les cycles passés comme simple aide à la décision et ne garantit rien."
                if span_days >= 90 and obs_cnt >= 8
                else "Historique pluriannuel insuffisant (< 90j / < 20 relevés) : aucune règle statistique prédictive émise ; indicateur exploratoire d’aide à la décision (non garantissant)."
            )
            return dict(
                is_theoretical=True,
                guaranteed=False,
                nature='Aide théorique à la décision — aucune garantie de valeur future ni de performance',
                years_observed=years_obs,
                windows_count=max(1, span_days // 365) if span_days >= 180 else 0,
                annual_segments=[],
                median_annual_pct=med_ann,
                consistency_pct=round(consistency * 100.0, 1),
                regime_label=regime_label,
                empirical_adjustment_factor=adj_factor,
                rule_statement=stmt,
            )

        series = list(series_or_row or [])
        if len(series) < 2:
            return cls.derive_multi_year_rule({}, card=card)
        start_d, end_d = series[0][0], series[-1][0]
        span_days = max(0, end_d - start_d)
        obs_cnt = len(series)

        # Découpage en fenêtres annuelles glissantes rétrospectives depuis `end_d`
        annual_segments = []
        w_end = end_d
        while w_end - start_d >= 120 and len(annual_segments) < 6:
            w_start = max(start_d, w_end - 365)
            seg = [(d, p) for d, p in series if w_start <= d <= w_end]
            if len(seg) >= 6 and (seg[-1][0] - seg[0][0]) >= 90:
                log_seg = [(d, math.log(p)) for d, p in seg]
                seg_slopes = [
                    (log_seg[j][1] - log_seg[i][1]) / (log_seg[j][0] - log_seg[i][0])
                    for i in range(len(log_seg))
                    for j in range(i + 1, len(log_seg))
                    if (log_seg[j][0] - log_seg[i][0]) >= 21
                ]
                if seg_slopes:
                    s_med = median(seg_slopes)
                else:
                    s_med = (log_seg[-1][1] - log_seg[0][1]) / max(1, (log_seg[-1][0] - log_seg[0][0]))
                ann_pct = max(-65.0, min(140.0, (math.exp(max(-4.0, min(4.0, s_med * 365.0))) - 1.0) * 100.0))
                s_iso = datetime.fromordinal(seg[0][0]).date().isoformat()
                e_iso = datetime.fromordinal(seg[-1][0]).date().isoformat()
                annual_segments.append(dict(
                    label=f"{s_iso[:4]}–{e_iso[:4]}" if s_iso[:4] != e_iso[:4] else s_iso[:4],
                    from_date=s_iso,
                    to_date=e_iso,
                    annual_pct=round(ann_pct, 1),
                    observations=len(seg),
                ))
            if w_start <= start_d:
                break
            w_end = w_start

        ann_vals = [seg['annual_pct'] for seg in annual_segments]
        med_ann = median(ann_vals) if ann_vals else 0.0
        if len(ann_vals) >= 1:
            same_sign = sum(1 for v in ann_vals if (v >= 0.0) == (med_ann >= 0.0))
            consistency = same_sign / len(ann_vals)
        else:
            consistency = 0.0

        log_w = [math.log(p) for d, p in series if d >= end_d - 730]
        hurst = cls.hurst_exponent(log_w) if len(log_w) >= 16 else 0.50
        recent_pts = [(d, p) for d, p in series if d >= end_d - 180]
        if len(recent_pts) >= 2 and (recent_pts[-1][0] - recent_pts[0][0]) >= 30:
            rec_s = (math.log(recent_pts[-1][1]) - math.log(recent_pts[0][1])) / max(1, (recent_pts[-1][0] - recent_pts[0][0]))
            recent_ann = (math.exp(max(-4.0, min(4.0, rec_s * 365.0))) - 1.0) * 100.0
        else:
            recent_ann = med_ann

        c_obj = card or {}
        pub_days = age_days(c_obj.get('published_on')) or span_days
        if span_days >= 365 and consistency >= 0.65:
            regime_label = 'Maturation pluriannuelle persistante'
        elif span_days >= 180 and med_ann > recent_ann + 4.0:
            regime_label = 'Cycle de rebond / Rattrapage vers la tendance longue'
        elif span_days >= 180 and recent_ann > med_ann + 4.0:
            regime_label = 'Consolidation après expansion pluriannuelle'
        elif pub_days < 270:
            regime_label = "Fenêtre d'absorption post-sortie (< 9 mois)"
        else:
            regime_label = 'Observation tendancielle initiale (< 1 an)'

        years_obs = round(span_days / 365.25, 2)
        adj_factor = min(0.22, (span_days / 730.0) * 0.12 * consistency) if span_days >= 270 else 0.0
        return dict(
            is_theoretical=True,
            guaranteed=False,
            nature='Aide théorique à la décision — aucune garantie de valeur future ni de performance',
            years_observed=years_obs,
            windows_count=len(annual_segments),
            annual_segments=annual_segments,
            median_annual_pct=round(med_ann, 2),
            consistency_pct=round(consistency * 100.0, 1),
            regime_label=regime_label,
            empirical_adjustment_factor=round(adj_factor, 4),
            rule_statement=(
                f"Règle empirique multi-années ({years_obs:.2f} an(s), {obs_cnt} relevés, {len(annual_segments)} fenêtre(s)) : "
                f"tendance médiane observée de {med_ann:+.1f} %/an (consistance {consistency * 100:.0f} %, Hurst {hurst:.2f}, régime : {regime_label}). "
                "Ce résultat est purement théorique : il synthétise les cycles passés comme simple aide à la décision et ne garantit rien."
            ),
        )

    @staticmethod
    def effective_sample_size(series):
        """Estime N_eff en filtrant les prix figés (stale prices) et l'autocorrélation bid-ask (Roll)."""
        n = len(series or [])
        if n < 2:
            return float(n), 0, 0.0
        nz_rets = []
        changes = 0
        for i in range(1, n):
            p0 = series[i - 1][1]
            p1 = series[i][1]
            if p0 > 0 and p1 > 0:
                r = math.log(p1 / p0)
                if abs(r) > 1e-4:
                    changes += 1
                    nz_rets.append(r)
        rho1 = 0.0
        if len(nz_rets) >= 6:
            mu = sum(nz_rets) / len(nz_rets)
            den = sum((r - mu) ** 2 for r in nz_rets)
            if den > 1e-12:
                num = sum((nz_rets[i] - mu) * (nz_rets[i - 1] - mu) for i in range(1, len(nz_rets)))
                rho1 = max(-0.65, min(0.65, num / den))
        mult = max(0.35, min(1.35, (1.0 - rho1) / max(0.35, (1.0 + rho1))))
        n_eff = max(1.0, min(float(n), max(1.0, float(changes)) * mult))
        return round(n_eff, 1), changes, round(rho1, 3)

    @staticmethod
    def lo_mackinlay_vr(log_prices):
        """Statistique robuste de Ratio de Variance de Lo-MacKinlay (avec correction hétéroscédastique)."""
        n = len(log_prices or [])
        if n < 16:
            return 1.0, 0.0
        rets = [log_prices[i] - log_prices[i - 1] for i in range(1, n)]
        m = len(rets)
        mu = sum(rets) / m
        xc = [r - mu for r in rets]
        sigma1_sq = sum(x * x for x in xc) / max(1, m - 1)
        if sigma1_sq <= 1e-12:
            return 1.0, 0.0
        q = min(6, max(2, n // 4))
        rk = [log_prices[i] - log_prices[i - q] for i in range(q, n)]
        if len(rk) < 4:
            return 1.0, 0.0
        muk = q * mu
        denom_q = max(1.0, q * (m - q + 1.0) * (1.0 - q / float(m)))
        sigma_q_sq = sum((v - muk) ** 2 for v in rk) / denom_q
        vr = max(0.20, min(3.20, sigma_q_sq / sigma1_sq))
        # Variance asymptotique hétéroscédastique simplifiée de Lo-MacKinlay
        sum_x2 = sum(x * x for x in xc)
        theta_var = 0.0
        if sum_x2 > 1e-12:
            for j in range(1, q):
                wt = (2.0 * (q - j) / q) ** 2
                num_d = sum((xc[t] ** 2) * (xc[t - j] ** 2) for t in range(j, m))
                delta_j = (m * num_d) / (sum_x2 ** 2) if sum_x2 > 0 else 0.0
                theta_var += wt * delta_j
        se = math.sqrt(max(1e-4, theta_var if theta_var > 1e-6 else (2.0 * (2 * q - 1) * (q - 1) / (3.0 * q * m))))
        z_stat = max(-5.0, min(5.0, (vr - 1.0) / se))
        return round(vr, 3), round(z_stat, 2)

    @staticmethod
    def hurst_exponent(log_prices):
        """Exposant de Hurst par ratio de variances sur incréments centrés.

        Requiert au moins 16 points hebdomadaires ; soustrait la dérive moyenne
        pour ne plus confondre tendance linéaire déterministe et mémoire longue.
        """
        n = len(log_prices)
        if n < 16:
            return 0.50
        diffs1 = [log_prices[i] - log_prices[i - 1] for i in range(1, n)]
        mean1 = sum(diffs1) / len(diffs1)
        var1 = sum((d - mean1) ** 2 for d in diffs1) / len(diffs1)
        if var1 <= 1e-12:
            return 0.50
        k = min(6, max(2, n // 4))
        diffsk = [log_prices[i] - log_prices[i - k] for i in range(k, n)]
        if len(diffsk) < 4:
            return 0.50
        meank = sum(diffsk) / len(diffsk)
        vark = sum((d - meank) ** 2 for d in diffsk) / len(diffsk)
        if vark <= 1e-12:
            return 0.20
        h = 0.5 * math.log(vark / var1) / math.log(k)
        return round(max(0.20, min(0.85, h)), 3)

    @classmethod
    def _backtest_horizon(cls, series, horizon_days=30, min_train_span=35):
        """Évalue hors-échantillon la pente Theil-Sen amortie face au prix constant à un horizon donné.

        Sous-échantillonne en paniers hebdomadaires ancrés sur d_cur (strictement d <= d_cur,
        zéro look-ahead) et collecte les résidus logarithmiques signés pour la prédiction conforme.
        """
        n_ser = len(series)
        if n_ser < 18 or (series[-1][0] - series[0][0]) < (min_train_span + horizon_days):
            return dict(count=0, model_mape=None, naive_mape=None, model_smape=None, naive_smape=None, beat_naive=None, log_resids=[])
        days = [d for d, _ in series]
        prices = [p for _, p in series]
        logs = [math.log(p) for p in prices]

        model_errs = []
        naive_errs = []
        model_smapes = []
        naive_smapes = []
        log_resids = []
        start_d = days[0] + min_train_span
        end_d = days[-1] - horizon_days
        step = max(7, (end_d - start_d) // 8)
        tol = max(5, min(14, horizon_days // 6))
        lookback = min(180, max(45, horizon_days))
        damping = 0.38 if horizon_days <= 45 else (0.34 if horizon_days <= 190 else 0.30)
        cap_low = -0.35 if horizon_days <= 45 else (-0.50 if horizon_days <= 190 else -0.65)
        cap_high = 0.45 if horizon_days <= 45 else (0.75 if horizon_days <= 190 else 1.15)
        use_weekly = n_ser > 60

        d_cur = start_d
        while d_cur <= end_d:
            hi = bisect_right(days, d_cur)
            fut_lo = bisect_left(days, d_cur + horizon_days - tol)
            fut_hi = bisect_right(days, d_cur + horizon_days + tol)
            if hi >= 10 and fut_lo < fut_hi:
                actual = prices[fut_lo]
                last_p = prices[hi - 1]
                lb = bisect_left(days, d_cur - lookback, 0, hi)
                if use_weekly and (hi - lb) > 20:
                    w_train = []
                    idx = lb
                    while idx < hi:
                        b_key = (days[idx] - d_cur) // 7
                        end_b = idx + 1
                        while end_b < hi and (days[end_b] - d_cur) // 7 == b_key:
                            end_b += 1
                        m = end_b - idx
                        med_d = 0.5 * (days[idx + (m - 1) // 2] + days[idx + m // 2])
                        if m == 1:
                            med_p = logs[idx]
                        elif m == 2:
                            med_p = 0.5 * (logs[idx] + logs[idx + 1])
                        else:
                            sub = sorted(logs[idx:end_b])
                            med_p = 0.5 * (sub[(m - 1) // 2] + sub[m // 2])
                        w_train.append((med_d, med_p))
                        idx = end_b
                else:
                    w_train = [(days[j], logs[j]) for j in range(lb, hi)]

                nw = len(w_train)
                slopes = [
                    (w_train[j][1] - w_train[i][1]) / (w_train[j][0] - w_train[i][0])
                    for i in range(nw)
                    for j in range(i + 1, nw)
                    if w_train[j][0] - w_train[i][0] >= 7
                ]
                if slopes:
                    slopes.sort()
                    ns = len(slopes)
                    med_s = 0.5 * (slopes[(ns - 1) // 2] + slopes[ns // 2])
                else:
                    med_s = 0.0
                pred = last_p * math.exp(max(cap_low, min(cap_high, med_s * float(horizon_days) * damping)))
                model_errs.append(abs(pred - actual) / actual * 100.0)
                naive_errs.append(abs(last_p - actual) / actual * 100.0)
                model_smapes.append((200.0 * abs(pred - actual) / (pred + actual)) if (pred + actual) > 0 else 0.0)
                naive_smapes.append((200.0 * abs(last_p - actual) / (last_p + actual)) if (last_p + actual) > 0 else 0.0)
                if actual > 0 and pred > 0:
                    log_resids.append(math.log(actual / pred))
            d_cur += step
        if not model_errs:
            return dict(count=0, model_mape=None, naive_mape=None, model_smape=None, naive_smape=None, beat_naive=None, log_resids=[])
        m_mape = round(sum(model_errs) / len(model_errs), 2)
        n_mape = round(sum(naive_errs) / len(naive_errs), 2)
        m_sm = round(sum(model_smapes) / len(model_smapes), 2)
        n_sm = round(sum(naive_smapes) / len(naive_smapes), 2)
        return dict(
            count=len(model_errs), model_mape=m_mape, naive_mape=n_mape,
            model_smape=m_sm, naive_smape=n_sm, beat_naive=(m_sm <= n_sm),
            log_resids=log_resids
        )

    @classmethod
    def walk_forward_backtest(cls, series):
        """Backtest Walk-Forward à 30j, 180j (6m) et 365j (1a) comparant le modèle à une base naïve (prix constant)."""
        bt30 = cls._backtest_horizon(series, horizon_days=30, min_train_span=35)
        bt180 = cls._backtest_horizon(series, horizon_days=180, min_train_span=90)
        bt365 = cls._backtest_horizon(series, horizon_days=365, min_train_span=120)
        out = dict(
            count=bt30['count'],
            model_mape=bt30['model_mape'],
            naive_mape=bt30['naive_mape'],
            model_smape=bt30.get('model_smape'),
            naive_smape=bt30.get('naive_smape'),
            beat_naive=bt30['beat_naive'],
            backtest_180_count=bt180['count'],
            backtest_180_error=bt180['model_mape'],
            baseline_180_error=bt180['naive_mape'],
            beat_naive_180=bt180['beat_naive'],
            log_resids_180=bt180.get('log_resids') or [],
            log_resids_365=bt365.get('log_resids') or [],
        )
        if bt365['count'] > 0:
            out.update(
                backtest_365_count=bt365['count'],
                backtest_365_error=bt365['model_mape'],
                baseline_365_error=bt365['naive_mape'],
                beat_naive_365=bt365['beat_naive']
            )
        return out

    @classmethod
    def project(cls, series):
        end, current = series[-1]
        span = end - series[0][0]
        window = [(d, p) for d, p in series if d >= end - 180]
        if len({d for d, p in window}) < 8 or span < 12:
            raise ValueError('Historique court (<8 relevés).')
        min_gap = 12 if span >= 45 else max(3, span // 3)
        n_eff, n_changes, rho1_roll = cls.effective_sample_size(series)

        def theil_sen_slope(days):
            buckets = {}
            step = 7 if span >= 35 else max(2, span // 5)
            for d, p in window:
                if d >= end - days:
                    buckets.setdefault((d - end) // step, []).append((d, math.log(p)))
            weekly = [(median(d for d, p in v), median(p for d, p in v)) for _, v in sorted(buckets.items())]
            slopes = [(p2 - p1) / (d2 - d1) for i, (d1, p1) in enumerate(weekly) for d2, p2 in weekly[i + 1:] if d2 - d1 >= min_gap]
            return (median(slopes) if slopes else 0.0), weekly

        s30, _ = theil_sen_slope(min(35, max(12, span)))
        s90, weekly = theil_sen_slope(min(90, max(12, span)))
        s180, weekly_180 = theil_sen_slope(min(180, max(12, span)))

        months = {}
        hurst_buckets = {}
        for day, price in series:
            lp = math.log(price)
            dt = datetime.fromordinal(day)
            months.setdefault((dt.year, dt.month), []).append((day, lp))
            if day >= end - 730:
                hurst_buckets.setdefault((day - end) // 7, []).append(lp)
        monthly = [(median(d for d, p in v), median(p for d, p in v)) for _, v in sorted(months.items())]
        long_slopes = [(p2 - p1) / (d2 - d1) for i, (d1, p1) in enumerate(monthly) for d2, p2 in monthly[i + 1:] if d2 - d1 >= 45]
        sfull = median(long_slopes) if long_slopes else s180

        log_w_hurst = [median(v) for _, v in sorted(hurst_buckets.items())]
        hurst = cls.hurst_exponent(log_w_hurst)
        vr_val, vr_z = cls.lo_mackinlay_vr(log_w_hurst)

        same_dir_trend = ((s90 > 0 and s180 > 0 and sfull > 0) or (s90 < 0 and s180 < 0 and sfull < 0)) and abs(s180 * 365.0) >= 0.14
        # Transition sigmoïde continue (plus de saut discontinu x2,3 sur bruit de Hurst)
        if same_dir_trend:
            regime_sig = 1.0
        else:
            z_comb = 0.55 * ((hurst - 0.50) / 0.06) + 0.45 * (vr_z / 1.45)
            eff_conf = min(1.0, max(0.25, n_eff / 24.0))
            regime_sig = 1.0 / (1.0 + math.exp(-max(-6.0, min(6.0, z_comb * eff_conf))))

        w30 = 0.08 + 0.22 * regime_sig
        w90 = 0.17 + 0.18 * regime_sig
        w180 = 0.40 - 0.20 * regime_sig
        wfull = 0.35 - 0.20 * regime_sig
        raw_slope = w30 * s30 + w90 * s90 + w180 * s180 + wfull * sfull
        base_d_long = 0.18 + 0.24 * regime_sig
        base_d_short = 0.14 + 0.16 * regime_sig
        base_damping = base_d_long if span >= 90 else base_d_short

        # Règle empirique multi-années : si la tendance longue sfull diverge de s180 sur >= 270 j,
        # appliquer un rappel continu pondéré par la consistance observée sur les fenêtres pluriannuelles.
        my_rule = cls.derive_multi_year_rule(series)
        if span >= 270 and abs(sfull - s180) > 1e-9:
            multi_yr_pull = (sfull - s180) * min(0.22, (span / 730.0) * 0.12 * (my_rule['consistency_pct'] / 100.0))
            raw_slope += multi_yr_pull

        bt = cls.walk_forward_backtest(series)
        # Amortissement dynamique multi-horizons (30j, 180j si >=3 plis, 365j si >=3 plis)
        shrink_mult = 1.0
        if bt.get('beat_naive') is False and bt.get('model_mape') is not None and bt.get('naive_mape') is not None:
            excess_err = max(0.0, bt['model_mape'] - bt['naive_mape'])
            if excess_err > 2.5:
                shrink_mult *= max(0.42, 1.0 - min(0.58, excess_err / 55.0))
        if (bt.get('backtest_180_count') or 0) >= 3 and bt.get('beat_naive_180') is False:
            ex180 = max(0.0, (bt.get('backtest_180_error') or 0.0) - (bt.get('baseline_180_error') or 0.0))
            if ex180 > 1.8:
                shrink_mult *= max(0.40, 1.0 - min(0.55, ex180 / 60.0))
        if (bt.get('backtest_365_count') or 0) >= 3 and bt.get('beat_naive_365') is False:
            ex365 = max(0.0, (bt.get('backtest_365_error') or 0.0) - (bt.get('baseline_365_error') or 0.0))
            if ex365 > 1.8:
                shrink_mult *= max(0.40, 1.0 - min(0.55, ex365 / 65.0))
        if not same_dir_trend and bt.get('beat_naive') is False and bt.get('beat_naive_180') is False:
            shrink_mult *= 0.65
        if n_eff < 14 and not same_dir_trend:
            shrink_mult *= max(0.55, n_eff / 14.0)
        damping = base_damping * max(0.20, shrink_mult)

        unamortized_log = max(math.log(0.42), min(math.log(2.65), 365.0 * base_damping * raw_slope))
        annual = max(math.log(0.48), min(math.log(2.40), 365.0 * damping * raw_slope))
        growth = current * math.exp(annual)

        def change(days):
            avail = [(d, p) for d, p in series if d <= end - days]
            return ((current / avail[-1][1] - 1.0) * 100.0) if (avail and end - days - avail[-1][0] <= 12) else None

        ch30, ch90 = change(30), change(90)
        values = [p for d, p in series if d >= end - 365]
        raw_med_365 = median(values) if values else current
        # Équilibre détréndé : corrige le biais de dérive lorsque la série monte régulièrement
        eq_drift_adj = math.exp(max(-0.20, min(0.22, sfull * min(182.5, span * 0.5) * 0.60)))
        eq_ref = raw_med_365 * eq_drift_adj if same_dir_trend else raw_med_365

        # Rappel d'Ornstein-Uhlenbeck détréndé combiné dans l'espace des log-prix (sans biais de Jensen)
        rebound = current
        w_ou = 0.0
        anti_persist = (hurst <= 0.44 and not same_dir_trend)
        deadband = 0.015 if anti_persist else 0.08
        log_cur = math.log(max(1e-6, current))
        log_eq = math.log(max(1e-6, eq_ref))
        theta_emp = 0.34
        if len(log_w_hurst) >= 12:
            res_ou = [log_w_hurst[i] - (sum(log_w_hurst) / len(log_w_hurst)) for i in range(len(log_w_hurst))]
            den_r = sum(v * v for v in res_ou[:-1])
            if den_r > 1e-9:
                phi1 = max(0.05, min(0.96, sum(res_ou[i] * res_ou[i + 1] for i in range(len(res_ou) - 1)) / den_r))
                theta_emp = max(0.16, min(0.75, 1.0 - phi1 ** 12))

        if current < eq_ref * (1.0 - deadband):
            falling_knife = (s30 < 0.0 and s90 < 0.0) or (
                ch30 is not None and ch90 is not None and ch30 < 0.0 and ch90 < 0.0
            )
            if not falling_knife and (anti_persist or s30 >= -0.0005 or (ch30 is not None and ch30 >= -2.5)):
                ou_theta = max(theta_emp, 0.58) if anti_persist else (theta_emp if hurst <= 0.52 else min(0.22, theta_emp))
                pull_log = min(0.35, max(0.0, log_eq - log_cur))
                rebound = current * math.exp(ou_theta * pull_log)
                w_ou = 0.68 if anti_persist else (0.30 if hurst <= 0.52 else 0.14)
        elif current > eq_ref * (1.0 + deadband):
            sustained_uptrend = same_dir_trend or (s30 > 0.0 and s90 > 0.0 and hurst > 0.48)
            if anti_persist or not sustained_uptrend:
                ou_theta = max(theta_emp, 0.58) if anti_persist else (theta_emp if hurst <= 0.52 else min(0.22, theta_emp))
                pull_log = max(-0.35, min(0.0, log_eq - log_cur))
                rebound = current * math.exp(ou_theta * pull_log)
                w_ou = 0.68 if anti_persist else (0.30 if hurst <= 0.52 else 0.14)

        log_growth = math.log(max(1e-6, growth / current))
        log_rebound = math.log(max(1e-6, rebound / current))
        log_target_rel = (1.0 - w_ou) * log_growth + w_ou * log_rebound
        target = current * math.exp(log_target_rel)
        model = (
            f'Rappel Ornstein-Uhlenbeck détréndé (H={hurst:.2f})'
            if w_ou > 0.0 and abs(rebound - current) > abs(growth - current)
            else f'Quant-Bayes Theil-Sen (H={hurst:.2f}, N_eff={int(round(n_eff))})'
        )

        vol_seq = weekly_180 if len(weekly_180) >= 6 else weekly
        returns = [(p2 - p1) * 7.0 / (d2 - d1) for (d1, p1), (d2, p2) in zip(vol_seq, vol_seq[1:]) if d2 > d1]
        stale_adj = math.sqrt(max(1.0, len(series) / max(1.0, n_eff)))
        volatility = (pstdev(returns) * math.sqrt(52) * min(1.8, stale_adj)) if len(returns) >= 3 else 0.22
        downside_rets = [min(0.0, r) for r in returns]
        downside_vol = (math.sqrt(sum(r * r for r in downside_rets) / max(1, len(downside_rets))) * math.sqrt(52) * min(1.8, stale_adj)) if returns else 0.15
        shock = max(0.14, min(0.68, volatility))

        # Prédiction conforme temporelle à 70 % ([Q15, Q85]) à partir des résidus hors-échantillon Walk-Forward
        wf_resids = list(bt.get('log_resids_365') or bt.get('log_resids_180') or [])
        sigma_eff = max(0.10, min(0.75, volatility * math.sqrt(max(1.0, 24.0 / max(4.0, n_eff)))))
        if len(wf_resids) >= 6:
            sr = sorted(wf_resids)
            q15_r = sr[max(0, min(len(sr) - 1, int(0.15 * (len(sr) - 1))))]
            q85_r = sr[max(0, min(len(sr) - 1, int(0.85 * (len(sr) - 1))))]
            q15_log = log_target_rel + 0.65 * q15_r - 0.35 * 1.04 * sigma_eff
            q85_log = log_target_rel + 0.65 * q85_r + 0.35 * 1.04 * sigma_eff
        else:
            q15_log = log_target_rel - 1.04 * sigma_eff
            q85_log = log_target_rel + 1.04 * sigma_eff
        conformal_q15 = round((math.exp(max(-1.6, min(1.8, q15_log))) - 1.0) * 100.0, 1)
        conformal_q50 = round((math.exp(log_target_rel) - 1.0) * 100.0, 2)
        conformal_q85 = round((math.exp(max(-1.4, min(2.2, q85_log))) - 1.0) * 100.0, 1)

        gain_tot = (target / current - 1.0) * 100.0
        attr_trend = round((math.exp(unamortized_log) - 1.0) * 100.0, 2)
        attr_damp = round((growth / current - 1.0) * 100.0 - attr_trend, 2)
        attr_ou = round(gain_tot - (attr_trend + attr_damp), 2)

        out = dict(
            current=current, target=target, growth_target=growth, rebound_target=rebound, reference=eq_ref,
            model_label=model, hurst=hurst, lo_mackinlay_vr=vr_val, lo_mackinlay_z=vr_z,
            effective_observations=n_eff, price_changes_count=n_changes, roll_autocorr=rho1_roll,
            change30=ch30, change90=ch90,
            volatility=round(volatility * 100, 1), downside_vol=round(downside_vol * 100, 1),
            stress_low=target * math.exp(-shock), stress_high=target * math.exp(shock),
            conformal_q15=conformal_q15, conformal_q50=conformal_q50, conformal_q85=conformal_q85,
            conformal_interval_70=[conformal_q15, conformal_q85],
            _attr_trend=attr_trend, _attr_damp=attr_damp, _attr_ou=attr_ou, _attr_sources=0.0,
            observations=len(window), history_days=span,
            history_start=datetime.fromordinal(series[0][0]).date().isoformat(),
            history_end=datetime.fromordinal(end).date().isoformat(),
            history_observations=len(series), first_price=series[0][1],
            lifetime_change=(current / series[0][1] - 1) * 100,
            all_time_high=max(p for _, p in series), all_time_low=min(p for _, p in series),
            drawdown_peak=(current / max(p for _, p in series) - 1) * 100,
            change365=change(365), long_trend_annual=(math.exp(max(-5, min(5, sfull * 365))) - 1) * 100,
            backtest_count=bt['count'], backtest_error=bt['model_mape'], baseline_error=bt['naive_mape'],
            beat_naive=bt['beat_naive'],
            backtest_180_count=bt['backtest_180_count'], backtest_180_error=bt['backtest_180_error'],
            baseline_180_error=bt['baseline_180_error'],
            beat_naive_180=bt['beat_naive_180'],
            multi_year_rule=my_rule,
            is_theoretical=True,
            guaranteed=False,
            theoretical_disclaimer="Aide théorique à la décision fondée sur l'observation statistique des dernières années — aucune garantie de valeur future."
        )
        if 'backtest_365_error' in bt:
            out.update(
                backtest_365_count=bt['backtest_365_count'],
                backtest_365_error=bt['backtest_365_error'],
                baseline_365_error=bt['baseline_365_error'],
                beat_naive_365=bt['beat_naive_365']
            )
        return out

    @classmethod
    def analyze(cls, points):
        from statistics import NormalDist
        series = cls.series(points)
        if not series:
            raise ValueError('Aucun historique exploitable.')
        end = series[-1][0]
        ref_today = max(datetime.now(timezone.utc).date(), datetime.now().date())
        if ref_today.toordinal() - end > 21:
            raise ValueError('Dernier relevé > 21 jours.')
        if len(series) < 20 or series[-1][0] - series[0][0] < 90:
            raise ValueError('Au moins 20 relevés datés sur 90 jours nécessaires.')
        p = cls.project(series)
        gain = round((p['target'] / p['current'] - 1) * 100, 2)
        bt_parts = []
        if p.get('backtest_error') is not None:
            bt_parts.append(f"Pente seule 30j MAPE {p['backtest_error']:.1f}%")
        if p.get('backtest_180_error') is not None:
            bt_parts.append(f"Pente seule 6m MAPE {p['backtest_180_error']:.1f}%")
        if p.get('backtest_365_error') is not None:
            bt_parts.append(f"Pente seule 1a MAPE {p['backtest_365_error']:.1f}%")
        bt_txt = (' · Backtest ' + ' / '.join(bt_parts)) if bt_parts else ''

        sortino = cls._compute_sortino(gain, p.get('downside_vol'))
        bt_err = p.get('backtest_error')
        bt_adj = 8 if (bt_err is not None and bt_err < 12.0) else (-6 if (bt_err is not None and bt_err > 25.0) else 0)
        eff_bonus = min(12, int(round(float(p.get('effective_observations') or 10) / 4.0)))
        density = max(35, min(95, 44 + min(24, int(p['history_days']) // 16) + eff_bonus + bt_adj))
        affine_net = cls.net_after_affine_costs(gain, p['current'])
        vol_frac = max(0.12, float(p.get('volatility') or 22.0) / 100.0)
        lcb_score = round((affine_net if affine_net is not None else gain) - 0.67 * float(p.get('downside_vol') or 15.0), 1)
        req_gross_break_even = 0.085 + cls.AFFINE_FIXED_FEE_CARD / max(0.5, float(p['current']))
        mu_log = math.log(max(0.25, 1.0 + gain / 100.0))
        z_net = (mu_log - math.log(1.0 + req_gross_break_even)) / vol_frac
        net_prob = round(max(0.05, min(0.95, NormalDist().cdf(z_net))), 2)

        p.update(
            potential=gain,
            potential_1y=gain,
            _base_potential_1y=gain,
            tier=cls.classify_tier(gain),
            conviction=density,
            sortino=sortino,
            as_of=datetime.fromordinal(end).date().isoformat(),
            reference_date=datetime.fromordinal(end).date().isoformat(),
            model=cls.VERSION,
            engine_generation=cls.ENGINE_GENERATION,
            is_forecast_eligible=True,
            analysis_quality='historique',
            validation=f"Densité effective ({int(round(p.get('effective_observations') or 0))} pts actifs) : {density}/100 · Quant-Bayes V15 (H={p['hurst']:.2f}, VR z={p.get('lo_mackinlay_z', 0.0):+.2f}){bt_txt}",
            drawdown=round((p['current'] / p['reference'] - 1) * 100, 2),
            basis=p['model_label'] + ' depuis ' + p['history_start'] + bt_txt,
            extra='',
            probability_forecast=None,
            probability_status='Non calibrée : en attente de 30+ échéances vérifiées dans forecast_journal',
            net_gain_prob_est=net_prob,
            affine_net_potential=affine_net,
            risk_adjusted_score=lcb_score,
            statistical_evidence_1y=cls.statistical_evidence(series, 365, 0.20)
        )
        gains = cls.horizon_gains(p)
        p['potential_6m'] = gains['six_m']
        p['potential_1y'] = gains['one_y']
        p['potential_2y'] = gains['two_y']
        p['potential_5y'] = gains['five_y']
        p['net_potential'] = cls.net_after_fees(gain)
        p['net_potential_6m'] = cls.net_after_fees(gains['six_m'])
        p['net_potential_1y'] = cls.net_after_fees(gains['one_y'])
        p['net_potential_2y'] = cls.net_after_fees(gains['two_y'])
        p['net_potential_5y'] = cls.net_after_fees(gains['five_y'])
        for k in ('current', 'target', 'reference', 'growth_target', 'rebound_target', 'stress_low', 'stress_high'):
            p[k] = round(p[k], 2)
        return p

    @classmethod
    def compute_alpha_profile(cls, card, base_price, hist_result=None, cm_data=None, pv_data=None):
        c = card or {}
        bp = float(base_price)
        full_n = norm(str(c.get('full_name', '')))
        rar_n = norm(str(c.get('rarity', '')) + ' ' + str(c.get('finish', '')) + ' ' + str(c.get('full_name', '')))
        cond_n = norm(str(c.get('condition', '')))
        lang_raw = norm(str(c.get('language') or 'fr'))
        lang = 'en' if lang_raw == 'en' else ('jp' if lang_raw in ('jp', 'jpn', 'ja') else 'fr')

        # Lu dans le nom de la fiche seulement : « Structure Deck » (nom d'édition) ne fait pas un scellé.
        is_sealed = c.get('product_kind') == 'sealed' or cond_n == 'scelle' or has_term(full_n, SEALED_TERMS)
        is_chase = has_term(rar_n, cls.CHASE)
        is_iconic = has_term(full_n, cls.ICONIC)

        score = 0.0
        tags = []
        details = []

        # Pondération dynamique issue de la tendance pluriannuelle réelle lorsqu'un historique est fourni
        hist_years = ((hist_result or {}).get('history_days') or 0) / 365.25
        long_ann = (hist_result or {}).get('long_trend_annual')
        vol_ann = float((hist_result or {}).get('volatility') or 22.0)

        low_p = (cm_data or {}).get('low') or c.get('catalog_low')
        high_p = c.get('catalog_high')
        mkt_p = (cm_data or {}).get('trend') or c.get('catalog_quote') or bp
        if low_p and mkt_p and float(low_p) > 0 and float(mkt_p) > 0:
            floor_ratio = float(low_p) / float(mkt_p)
            if floor_ratio >= 0.84:
                squeeze_boost = min(20.0, (floor_ratio - 0.75) * 60.0)
                score += squeeze_boost
                tags.append('Squeeze carnet (Low/Trend élevé)')
                details.append(f'Plancher à {floor_ratio*100:.0f}% du cours (+{squeeze_boost:.1f}%)')
            elif floor_ratio <= 0.55:
                overhang_pen = max(-18.0, (floor_ratio - 0.62) * 45.0)
                score += overhang_pen
                tags.append('Pression vendeuse (Low bas)')
                details.append(f'Plancher à {floor_ratio*100:.0f}% du cours ({overhang_pen:.1f}%)')

        # Plafonnement strict du bonus highPrice et rejet des annonces aberrantes (> 5x le cours)
        if high_p and mkt_p and float(high_p) > float(mkt_p) > 0:
            ceiling_ratio = float(high_p) / float(mkt_p)
            if 1.65 <= ceiling_ratio <= 5.0 and (is_chase or is_sealed or is_iconic):
                eff_ratio = min(ceiling_ratio, 2.8)
                ceil_boost = min(3.0, (eff_ratio - 1.5) * 2.5)
                score += ceil_boost
                details.append(f'Profondeur carnet haut x{ceiling_ratio:.1f} (+{ceil_boost:.1f}% plafonné)')

        pub_days = age_days(c.get('published_on')) or (hist_result or {}).get('history_days')
        if pub_days is not None:
            age_yrs = max(0.0, float(pub_days) / 365.25)
            # Modulateur continu fondé sur l'ancienneté observée et la classe d'actif (zéro prime forfaitaire figée)
            cycle_scale = max(0.25, min(1.5, abs(float(long_ann or 10.0)) / max(12.0, vol_ann))) if long_ann is not None else min(1.0, age_yrs / 1.5)
            if pub_days < 45 and not is_sealed:
                pen_new = -round(min(15.0, (45.0 - float(pub_days)) / 45.0 * 14.0), 1)
                score += pen_new
                tags.append('Sortie récente (<45j)')
                details.append(f"Afflux d’ouvertures post-sortie ({pen_new:.1f}%)")
            elif 75 <= pub_days <= 270:
                abs_gain = round(min(8.0, ((float(pub_days) - 75.0) / 195.0 * 4.5 + 2.0) * max(0.5, cycle_scale)), 1)
                score += abs_gain
                tags.append('Fenêtre d’absorption (3-9m)')
                details.append(f'Stabilisation post-sortie (+{abs_gain:.1f}%)')
            elif pub_days >= 540:
                oop_scale = min(2.0, age_yrs / 1.5) * (1.25 if is_sealed else (0.95 if is_chase else 0.55)) * max(0.4, cycle_scale)
                oop_boost = round(min(14.0, 5.0 * oop_scale), 1)
                score += oop_boost
                tags.append(f'Édition mature ({age_yrs:.1f} an(s))')
                details.append(f'Raréfaction hors-impression ({age_yrs:.1f} ans, +{oop_boost:.1f}%)')

        # Qualification descriptive des attributs (uniquement pondérée par les preuves observées : ancienneté / tendance / décote)
        if is_sealed:
            tags.append('Scellé')
            if long_ann is not None and hist_years >= 0.5:
                s_adj = round(max(-6.0, min(10.0, float(long_ann) * 0.25 * min(1.2, hist_years))), 1)
                score += s_adj
                details.append(f'Dynamique historique scellé ({s_adj:+.1f}%)')
        if is_chase:
            tags.append('Rareté Chase')
        if is_iconic:
            tags.append('Iconique')
        if lang in ('fr', 'jp') and c.get('tcg') in ('Pokemon', 'Lorcana', 'Yu-Gi-Oh!', 'One Piece') and (is_sealed or is_chase):
            tags.append(f'Édition {lang.upper()}')

        ath = max(filter(None, [bp, (hist_result or {}).get('all_time_high'), (cm_data or {}).get('avg30'), (pv_data or {}).get('average30'), c.get('_ath_eur')]), default=bp)
        dd = (bp / ath - 1.0) * 100.0 if (ath and ath > 0 and bp > 0) else 0.0
        smom = ((cm_data['avg7'] / cm_data['avg30'] - 1) * 100) if (cm_data and cm_data.get('avg7') and cm_data.get('avg30')) else ((hist_result or {}).get('change30') or float(c.get('_pct_change') or 0.0))
        # Pas de double comptage du rebond sur drawdown lorsqu'une série historique est déjà modélisée
        if not hist_result and -68.0 <= dd <= -15.0 and smom >= -4.0:
            sp = min(24.0, abs(dd) * 0.42 * (1.15 if (is_chase or is_iconic or is_sealed) else 0.85))
            score += sp
            tags.append('Rebond sur décote')
            details.append(f'Décote mesurée de {dd:.1f}% stabilisée (+{sp:.1f}%)')
        elif dd > -2.0 and smom > 22.0 and not is_sealed:
            heat_pen = -round(min(12.0, (smom - 20.0) * 0.45), 1)
            score += heat_pen
            tags.append('Surchauffe CT')
            details.append(f'Amortissement sur pic court terme ({heat_pen:.1f}%)')

        score = round(max(-35.0, min(68.0, score)), 1)
        return dict(
            alpha_gain=score, is_sealed=is_sealed, is_chase=is_chase, is_iconic=is_iconic,
            pub_days=pub_days,
            is_theoretical=True,
            exploratory_only=(hist_result is None),
            profile=' · '.join(tags[:3]) if tags else 'Standard',
            detail=' ; '.join(details) if details else 'Profil équilibré (aucun écart empirique majeur détecté)'
        )

    @classmethod
    def scale_to_horizon(cls, row, horizon='1y'):
        r = dict(row)
        if r.get('current_eur') is None and r.get('current') is None:
            raise ValueError('Aucune cote vérifiable pour projeter cet horizon.')
        cur = float(r.get('current_eur') if r.get('current_eur') is not None else r['current'])
        h_label = '+6 mois' if horizon == '6m' else ('+2 ans' if horizon == '2y' else ('+5 ans' if horizon == '5y' else '+1 an'))

        days = int(r.get('history_days') or 0)
        obs = int(r.get('history_observations') or 0)
        base_p1y = r.get('_base_potential_1y')
        if base_p1y is None:
            base_p1y = r.get('potential_1y') if r.get('potential_1y') is not None else r.get('potential')

        has_real_series = (
            obs >= 20
            and days >= 90
            and r.get('analysis_quality') == 'historique'
        )
        has_eligible_base = (
            r.get('is_forecast_eligible') is True
            and r.get('analysis_quality') != 'exploratoire'
        )

        # Signal purement exploratoire sans série historique valide : jamais promu
        if base_p1y is None or not (has_real_series or has_eligible_base):
            r.update(
                horizon=horizon,
                horizon_label=h_label,
                potential=None,
                potential_6m=None,
                potential_1y=None,
                potential_2y=None,
                potential_5y=None,
                net_potential=None,
                net_potential_6m=None,
                net_potential_1y=None,
                net_potential_2y=None,
                net_potential_5y=None,
                target=round(cur, 2),
                target_eur=round(cur, 2),
                tier='Signal exploratoire',
                is_forecast_eligible=False
            )
            return r

        r['_base_potential_1y'] = float(base_p1y)
        min_span = {'6m': 90, '1y': 180, '2y': 365, '5y': 365}.get(horizon, 180)
        if days < min_span:
            r.update(
                horizon=horizon,
                horizon_label=h_label,
                potential=None,
                net_potential=None,
                target=None,
                target_eur=None,
                tier='Signal exploratoire',
                is_forecast_eligible=False,
                probability_forecast=None,
                statistical_warning=f'Historique {days}j insuffisant pour horizon {h_label} (minimum {min_span}j)'
            )
            return r

        if r.get('potential_1y') is None:
            r['potential_1y'] = float(base_p1y)
        gains = cls.horizon_gains(r)
        r['potential_1y'] = gains['one_y']
        r['potential_6m'] = gains['six_m']
        r['potential_2y'] = gains['two_y']
        r['potential_5y'] = gains['five_y']
        r['net_potential_1y'] = cls.net_after_fees(gains['one_y'])
        r['net_potential_6m'] = cls.net_after_fees(gains['six_m'])
        r['net_potential_2y'] = cls.net_after_fees(gains['two_y'])
        r['net_potential_5y'] = cls.net_after_fees(gains['five_y'])

        if horizon == '6m':
            gain = gains['six_m']
        elif horizon == '2y':
            gain = gains['two_y']
        elif horizon == '5y':
            gain = gains['five_y']
        else:
            gain = round(gains['one_y'], 1)

        target_eur = round(cur * (1.0 + gain / 100.0), 2)
        tier = cls.classify_tier(gain)
        clean_basis = re.sub(r'^Horizon \+[^)]+\)\s*·\s*', '', str(r.get('basis', '')))
        clean_basis = re.sub(r'^Horizon [^·]+ · ', '', clean_basis)
        if str(r.get('statistical_warning', '')).startswith('Historique '):
            r['statistical_warning'] = 'Paliers par hausse estimée; ils ne représentent ni une probabilité ni une garantie.'
        base_1y_ref = float(r.get('potential_1y') or r.get('_base_potential_1y') or gain or 1.0)
        h_mult_t = 0.72 if horizon == '6m' else (1.42 if horizon == '2y' else (2.15 if horizon == '5y' else 1.0))
        q15_1y = r.get('conformal_q15')
        q85_1y = r.get('conformal_q85')
        if q15_1y is not None and q85_1y is not None:
            half_lo = max(4.0, (base_1y_ref - float(q15_1y)) * h_mult_t)
            half_hi = max(4.0, (float(q85_1y) - base_1y_ref) * h_mult_t)
            q15_h = round(gain - half_lo, 1)
            q85_h = round(gain + half_hi, 1)
        else:
            vol_h = max(8.0, float(r.get('volatility') or 22.0)) * h_mult_t
            q15_h = round(gain - vol_h * 0.9, 1)
            q85_h = round(gain + vol_h * 0.9, 1)
        c_obj = r.get('card') if isinstance(r.get('card'), dict) else {}
        is_s_flag = bool(c_obj.get('product_kind') == 'sealed')
        low_r = None
        if c_obj.get('catalog_low') and cur > 0:
            low_r = float(c_obj['catalog_low']) / cur
        aff_net_h = cls.net_after_affine_costs(gain, cur, spread_ratio=low_r, is_sealed=is_s_flag)
        r.update(
            horizon=horizon,
            horizon_label=h_label,
            is_forecast_eligible=True,
            potential=gain,
            net_potential=cls.net_after_fees(gain),
            affine_net_potential=aff_net_h,
            conformal_q15=q15_h,
            conformal_q85=q85_h,
            conformal_interval_70=[q15_h, q85_h],
            target=target_eur,
            target_eur=target_eur,
            tier=tier,
            basis=(
                f"Horizon {h_label} (Cible indicative {target_eur:.2f} € · "
                f"Densité des données {r.get('conviction', 'ND')}/100 · "
                f"Sortino {r.get('sortino') if r.get('sortino') is not None else 'ND'}) · "
                + clean_basis
            )
        )
        return r

    @staticmethod
    def horizon_gains(row):
        """Gains 1 an, 6 mois, 2 ans et 5 ans différenciés selon la classe d'actif TCG."""
        c = row.get('card') or {}
        raw_1y = row.get('potential_1y')
        if raw_1y is None:
            raw_1y = row.get('_base_potential_1y') if row.get('_base_potential_1y') is not None else (row.get('potential') or 0.0)
        p_1y = float(raw_1y)
        hurst = float(row.get('hurst') or 0.50)
        asset_cls = row.get('asset_lifecycle_class') or ForecastEngine.classify_tcg_asset_class(c)[0]
        is_sealed = c.get('product_kind') == 'sealed' or asset_cls in ('sealed_core', 'sealed_ancillary')
        is_meta_staple = (asset_cls == 'card_meta_staple')
        if row.get('potential_6m') is not None:
            six_m = float(row['potential_6m'])
        else:
            ch30 = float(row.get('change30') or c.get('_pct_change') or 0.0)
            short_w = 0.25 if hurst >= 0.52 else 0.14
            six_m = round(p_1y * 0.54 + max(-10.0, min(14.0, ch30 * short_w)), 1)
        if row.get('potential_2y') is not None:
            two_y = float(row['potential_2y'])
        else:
            pub_days = age_days(c.get('published_on')) or float(row.get('history_days') or 180)
            rate_1y = max(-0.45, min(1.25, p_1y / 100.0))
            if is_meta_staple:
                # Plafond prudent pour les cartes jouables exposées aux réimpressions / rotations à 2 ans
                two_y = round(max(-55.0, min(18.0, p_1y * 0.65 - 6.0)), 1)
            else:
                maturity_factor = (
                    min(16.0, (pub_days / 365.0) * (6.5 if is_sealed else 3.0))
                    if (pub_days >= 180 and p_1y > 0.0)
                    else 0.0
                )
                second_yr_retention = 0.78 if is_sealed else (0.68 if hurst >= 0.52 else 0.52)
                compounded = ((1.0 + rate_1y) * (1.0 + rate_1y * second_yr_retention) - 1.0) * 100.0
                two_y = round(max(-60.0, min(220.0, compounded + maturity_factor)), 1)
        if row.get('potential_5y') is not None:
            five_y = float(row['potential_5y'])
        else:
            if is_meta_staple:
                five_y = round(max(-68.0, min(25.0, two_y * 0.85 - 8.0)), 1)
            else:
                rate_1y = max(-0.45, min(1.25, p_1y / 100.0))
                late_retention = 0.52 if is_sealed else (0.42 if hurst >= 0.52 else 0.30)
                annual_tail = max(-0.18, min(0.45, rate_1y * late_retention))
                comp_5y = ((1.0 + two_y / 100.0) * ((1.0 + annual_tail) ** 3) - 1.0) * 100.0
                five_y = round(max(-75.0, min(420.0, comp_5y)), 1)
        return dict(one_y=p_1y, six_m=six_m, two_y=two_y, five_y=five_y)

    @classmethod
    def blend_multi_source(cls, base_price, currency, as_of_date, hist_result=None, cm_data=None, pv_data=None, us_eur_price=None, local_points=None, card=None, fx_is_fallback=False, allow_exploratory=False):
        from statistics import NormalDist
        if base_price is None or not math.isfinite(float(base_price)) or float(base_price) <= 0:
            raise ValueError('Aucune cote vérifiable (prix manquant).')
        bp = float(base_price)
        temporal_comps = []
        signals = []
        c = card or {}
        ch30 = hist_result.get('change30') if hist_result else c.get('_pct_change')
        ch90 = hist_result.get('change90') if hist_result else None
        asset_cls, asset_cls_label = cls.classify_tcg_asset_class(c)
        pub_days_est = age_days(c.get('published_on')) or (hist_result or {}).get('history_days') or 365
        prior_mu_cls, prior_tau_cls, jump_hazard_pct, cycle_label = cls._cohort_prior_params(asset_cls, pub_days_est)
        n_eff_hist = float((hist_result or {}).get('effective_observations') or (hist_result or {}).get('history_observations') or 8.0)

        # 1. Preuve temporelle issue d'une série historique (TickerMint / TCGCSV / SQLite >= 20 pts / 90j)
        if hist_result and hist_result.get('potential') is not None:
            w_h = 0.56 if hist_result.get('history_days', 0) >= 90 else 0.40
            temporal_comps.append((hist_result['potential'], w_h, f"Économétrie Quant-Bayes ({hist_result.get('history_days',0)}j, N_eff={int(round(n_eff_hist))})"))

        # 2. Preuve temporelle Cardmarket tempérée (évite l'extrapolation excessive x1,75 sur pic 7j)
        if cm_data:
            tr, a1, a7, a30, lo = cm_data.get('trend') or cm_data.get('price'), cm_data.get('avg1'), cm_data.get('avg7'), cm_data.get('avg30'), cm_data.get('low')
            if a7 and a30 and a7 > 0 and a30 > 0:
                m7_30 = (a7 / a30 - 1) * 100
                mt_30 = ((tr / a30 - 1) * 100) if (tr and tr > 0) else m7_30
                m1_7 = ((a1 / a7 - 1) * 100) if (a1 and a1 > 0) else 0.0
                if ch30 is None:
                    ch30 = round(mt_30, 1)
                acc = min(9.0, m1_7 * 0.45) if (a1 and m1_7 > 2 and m7_30 > 0) else (max(-9.0, m1_7 * 0.45) if (a1 and m1_7 < -4 and m7_30 > 5) else 0.0)
                reb = min(22.0, (a30 / tr - 1) * 32) if (not hist_result and tr and a30 > tr and a7 >= tr * 0.97) else 0.0
                cm_g = max(-38.0, min(58.0, (0.55 * m7_30 + 0.35 * mt_30 + 0.10 * m1_7) * 0.95 + reb + acc))
                temporal_comps.append((cm_g, 0.30, 'Vélocité Cardmarket tempérée (24h/7j/30j)'))
                signals.append(dict(label='Vélocité Cardmarket (7j vs 30j)', value=round(m7_30, 1), source='Cardmarket EUR', date=cm_data.get('date') or as_of_date, detail=f"7j: {a7:.2f}€ · 30j: {a30:.2f}€ · Trend: {(tr or 0):.2f}€"))
            elif tr and a30 and tr > 0 and a30 > 0:
                mt_30 = (tr / a30 - 1) * 100
                if ch30 is None:
                    ch30 = round(mt_30, 1)
                temporal_comps.append((max(-35.0, min(52.0, mt_30 * 0.90)), 0.22, 'Tendance Cardmarket (Trend/30j)'))

        # 3. Preuve temporelle issue d'une moyenne 30 jours externe (si fournie)
        if pv_data and pv_data.get('price') and pv_data.get('average30') and pv_data['average30'] > 0:
            pvp, pva = pv_data['price'], pv_data['average30']
            pvd = (pvp / pva - 1) * 100
            pvg = min(30.0, abs(pvd) * 0.55) if (not hist_result and pvd < -5) else max(-32.0, min(55.0, pvd * 1.15))
            temporal_comps.append((pvg, 0.24, 'Moyenne FR (30j)'))
            signals.append(dict(label='Écart Moyenne FR (30j)', value=round(pvd, 1), source=pv_data.get('provider') or 'Marché FR', date=pv_data.get('date') or as_of_date, detail=f"Cote FR: {pvp:.2f}€ vs Moy. 30j: {pva:.2f}€"))

        # 4. Preuve temporelle issue d'une variation datée explicite
        if not hist_result and local_points and len(local_points) >= 3 and (local_points[-1][0] - local_points[0][0]) >= 7:
            span_l = local_points[-1][0] - local_points[0][0]
            chg_l = (local_points[-1][1] / local_points[0][1] - 1.0) * 100.0
            ann_l = max(-38.0, min(60.0, chg_l * min(3.5, 90.0 / span_l) * 0.40))
            temporal_comps.append((ann_l, 0.22, f"Relevés locaux ({len(local_points)} pts / {span_l}j)"))
        elif not hist_result and c.get('_pct_change') is not None and c.get('_pct_period_days'):
            pct_c = float(c['_pct_change'])
            mov_gain = max(-35.0, min(55.0, pct_c * 0.90))
            temporal_comps.append((mov_gain, 0.22, f"Variation observée ({pct_c:+.1f}% sur {c['_pct_period_days']}j)"))

        alp = cls.compute_alpha_profile(c, bp, hist_result, cm_data, pv_data)
        signals.insert(0, dict(label=f"Profil Microstructure · {alp['profile']}", value=alp['alpha_gain'], source='Microstructure & Cycle TCG', date=as_of_date, detail=alp['detail']))

        has_temporal_evidence = len(temporal_comps) > 0
        evidence_span = int((hist_result or {}).get('history_days') or 0)
        evidence_observations = int((hist_result or {}).get('history_observations') or 0)
        my_rule = (hist_result or {}).get('multi_year_rule') or cls.derive_multi_year_rule(
            local_points if (local_points and len(local_points) >= 8) else dict(hist_result or {}, card=c, history_days=alp.get('pub_days') or evidence_span or 0),
            c
        )
        forecast_eligible = evidence_span >= 90 and evidence_observations >= 20
        if not forecast_eligible and not allow_exploratory:
            return dict(
                current=round(bp, 2),
                target=round(bp, 2),
                reference=round(bp, 2),
                growth_target=round(bp, 2),
                rebound_target=round(bp, 2),
                potential=None,
                potential_6m=None,
                potential_1y=None,
                potential_2y=None,
                net_potential=None,
                net_potential_6m=None,
                net_potential_1y=None,
                net_potential_2y=None,
                affine_net_potential=None,
                conformal_q15=None,
                conformal_q85=None,
                conformal_interval_70=None,
                net_gain_prob_est=None,
                risk_adjusted_score=None,
                asset_lifecycle_class=asset_cls,
                asset_lifecycle_label=asset_cls_label,
                exploratory_score=alp['alpha_gain'],
                tier='Signal exploratoire',
                is_forecast_eligible=False,
                analysis_quality='exploratoire',
                evidence_days=0,
                change30=None,
                change90=None,
                volatility=None,
                source_dispersion=None,
                sortino=None,
                conviction=25,
                stress_low=round(bp * 0.85, 2),
                stress_high=round(bp * 1.15, 2),
                observations=1,
                history_days=0,
                history_start=as_of_date,
                history_end=as_of_date,
                history_observations=1,
                first_price=round(bp, 2),
                lifetime_change=0.0,
                all_time_high=round(bp, 2),
                all_time_low=round(bp, 2),
                drawdown_peak=0.0,
                change365=None,
                long_trend_annual=None,
                backtest_count=0,
                backtest_error=None,
                baseline_error=None,
                hurst=0.50,
                effective_observations=1.0,
                model=cls.VERSION,
                engine_generation=cls.ENGINE_GENERATION,
                model_label=f"Signal exploratoire Quant-Bayes V15 ({asset_cls_label})",
                basis=f"Densité des données 25/100 · Historique de marché insuffisant (<90 jours ou <20 relevés). Classe : {asset_cls_label} ({cycle_label}). Score exploratoire : {alp['alpha_gain']:+.1f}",
                validation="Densité des données (non calibrée) : 25/100 · Prévision à 12 mois non établie (historique requis)",
                as_of=as_of_date,
                reference_date=as_of_date,
                signals=signals,
                multi_year_rule=my_rule,
                is_theoretical=True,
                guaranteed=False,
                theoretical_disclaimer="Aide théorique à la décision — aucune garantie de valeur future ni de performance."
            )

        # Lorsqu'une preuve temporelle réelle existe, le profil Alpha-Quant module la prévision avec un poids plafonné
        comps = list(temporal_comps)
        if currency == 'EUR' and bp > 0 and us_eur_price and us_eur_price > 0 and norm(c.get('language') or 'fr') == 'en':
            sp = (us_eur_price / bp - 1) * 100
            if 7 <= abs(sp) <= 140:
                comps.append((max(-28.0, min(48.0, sp * 0.40)), 0.15, 'Arbitrage US/EU (Même langue EN)'))
        comps.append((alp['alpha_gain'], 0.16 if has_temporal_evidence else 1.0, f"Microstructure & Cycle ({alp['profile']})"))

        tw = sum(w for _, w, _ in comps) or 1.0
        raw_gain = sum(g * w for g, w, _ in comps) / tw

        vals = [g for g, _, _ in comps]
        disp = pstdev(vals) if len(vals) >= 2 else 14.0

        # Empirical Bayes (James-Stein) par précision : rétrécit les séries peu liquides / bruitées vers la cohorte TCG
        vol_ann = float((hist_result or {}).get('volatility') or 24.0)
        se_sq = (vol_ann ** 2) / max(3.0, n_eff_hist / 1.5)
        tau_sq = prior_tau_cls ** 2
        lambda_eb = max(0.35, min(0.95, tau_sq / (tau_sq + se_sq)))
        if hist_result and my_rule.get('windows_count', 0) >= 1:
            cons_w = max(0.30, min(1.0, float(my_rule.get('consistency_pct') or 0.0) / 100.0))
            prior_hist = max(-25.0, min(35.0, float(my_rule.get('median_annual_pct') or 0.0) * cons_w))
            prior = 0.55 * prior_hist + 0.45 * (prior_mu_cls + jump_hazard_pct)
        else:
            prior = prior_mu_cls + jump_hazard_pct
        # Le risque de saut/rotation s'applique aux cartes méta jouables sur cote récente
        hazard_shift = (jump_hazard_pct * 0.45) if (asset_cls == 'card_meta_staple' and hist_result) else 0.0
        gain_1y = round(max(-65.0, min(140.0, lambda_eb * raw_gain + (1.0 - lambda_eb) * prior + hazard_shift)), 2)

        hurst = float((hist_result or {}).get('hurst') or 0.50)
        gains = cls.horizon_gains(dict(
            card=dict(c, product_kind='sealed' if alp['is_sealed'] else c.get('product_kind', 'card')),
            asset_lifecycle_class=asset_cls,
            potential_1y=gain_1y,
            change30=ch30,
            hurst=hurst,
            history_days=alp.get('pub_days') or evidence_span or 180
        ))
        gain_6m = gains['six_m']
        gain_2y = gains['two_y']

        target = round(bp * (1.0 + gain_1y / 100.0), 2)
        tier = cls.classify_tier(gain_1y)

        down_vol = (hist_result or {}).get('downside_vol') if (hist_result and hist_result.get('history_days', 0) >= 90) else None
        sortino = cls._compute_sortino(gain_1y, down_vol)

        bt_err = (hist_result or {}).get('backtest_error')
        bt_bonus = 8 if (bt_err is not None and bt_err < 12.0) else (-6 if (bt_err is not None and bt_err > 25.0) else 0)
        fx_pen = -10 if fx_is_fallback else 0
        conv = 36 + (22 if hist_result else 0) + (16 if cm_data else 0) + (10 if (pv_data or c.get('catalog_low')) else 0) + bt_bonus + fx_pen + (6 if disp < 18 else (-6 if disp > 35 else 0))
        conv = max(25, min(98, conv))

        low_r = (float(cm_data['low']) / bp) if (cm_data and cm_data.get('low') and bp > 0) else ((float(c['catalog_low']) / bp) if (c.get('catalog_low') and bp > 0) else None)
        aff_net = cls.net_after_affine_costs(gain_1y, bp, spread_ratio=low_r, is_sealed=alp['is_sealed'])
        down_v_num = float(down_vol if down_vol is not None else 18.0)
        lcb_score = round((aff_net if aff_net is not None else gain_1y) - 0.67 * down_v_num, 1)

        # Intervalle conforme ajusté autour de gain_1y
        if hist_result and hist_result.get('conformal_q15') is not None and hist_result.get('conformal_q85') is not None:
            spread_lo = max(6.0, float(hist_result.get('potential_1y') or gain_1y) - float(hist_result['conformal_q15']))
            spread_hi = max(6.0, float(hist_result['conformal_q85']) - float(hist_result.get('potential_1y') or gain_1y))
        else:
            spread_lo = spread_hi = max(12.0, vol_ann * 1.04)
        q15_blend = round(gain_1y - spread_lo, 1)
        q85_blend = round(gain_1y + spread_hi, 1)

        c_fix = cls.AFFINE_FIXED_FEE_SEALED if alp['is_sealed'] else cls.AFFINE_FIXED_FEE_CARD
        req_be = cls.AFFINE_VAR_FEE_PCT + c_fix / max(0.5, bp)
        vol_frac = max(0.12, vol_ann / 100.0)
        mu_log = math.log(max(0.25, 1.0 + gain_1y / 100.0))
        z_net = (mu_log - math.log(1.0 + req_be)) / vol_frac
        net_prob = round(max(0.05, min(0.95, NormalDist().cdf(z_net))), 2)

        # Attribution additive exacte pour explain_potential
        if hist_result and hist_result.get('_attr_trend') is not None:
            attr_t = round(float(hist_result['_attr_trend']), 2)
            attr_o = round(float(hist_result.get('_attr_ou') or 0.0), 2)
            attr_d = round(float(hist_result.get('_attr_damp') or 0.0), 2)
        else:
            attr_t = round(raw_gain, 2)
            attr_o = 0.0
            attr_d = round((lambda_eb - 1.0) * (raw_gain - prior), 2)
        attr_s = round(gain_1y - (attr_t + attr_o + attr_d), 2)

        used = ' + '.join(l for _, _, l in comps)
        base = dict(hist_result) if hist_result else dict(
            current=round(bp, 2), reference=round((cm_data or {}).get('avg30') or bp, 2),
            growth_target=target, rebound_target=target, volatility=None, downside_vol=None,
            stress_low=round(target * 0.83, 2), stress_high=round(target * 1.24, 2),
            observations=len(local_points) if local_points else len(temporal_comps),
            history_days=int(local_points[-1][0] - local_points[0][0]) if (local_points and len(local_points) >= 2) else 30,
            history_start=as_of_date, history_end=as_of_date,
            history_observations=len(local_points) if local_points else len(temporal_comps),
            first_price=round(bp, 2), lifetime_change=ch30 or 0.0,
            all_time_high=max(bp, target), all_time_low=bp, drawdown_peak=0.0, change365=None,
            long_trend_annual=gain_1y, backtest_count=0, backtest_error=None, baseline_error=None, hurst=0.50
        )
        base.update(
            current=round(bp, 2), target=target,
            potential=gain_1y, potential_6m=gain_6m, potential_1y=gain_1y, potential_2y=gain_2y,
            _base_potential_1y=gain_1y,
            net_potential=cls.net_after_fees(gain_1y),
            net_potential_6m=cls.net_after_fees(gain_6m),
            net_potential_1y=cls.net_after_fees(gain_1y),
            net_potential_2y=cls.net_after_fees(gain_2y),
            affine_net_potential=aff_net,
            conformal_q15=q15_blend,
            conformal_q50=gain_1y,
            conformal_q85=q85_blend,
            conformal_interval_70=[q15_blend, q85_blend],
            net_gain_prob_est=net_prob,
            risk_adjusted_score=lcb_score,
            asset_lifecycle_class=asset_cls,
            asset_lifecycle_label=asset_cls_label,
            _attr_trend=attr_t, _attr_ou=attr_o, _attr_damp=attr_d, _attr_sources=attr_s,
            source_dispersion=round(disp, 1),
            exploratory_score=alp['alpha_gain'],
            tier=tier, is_forecast_eligible=forecast_eligible,
            change30=ch30, change90=ch90, conviction=conv, sortino=sortino,
            model=cls.VERSION,
            engine_generation=cls.ENGINE_GENERATION,
            model_label=f"Quant-Bayes V15 ({asset_cls_label} · Densité {conv}/100 · Sortino {sortino if sortino is not None else 'ND'})",
            basis=f"Quant-Bayes V15 · {asset_cls_label} · N_eff={int(round(n_eff_hist))} · Fourchette 70% [{q15_blend:+.1f}% ; {q85_blend:+.1f}%] · {used}",
            validation=f"Densité des données (non calibrée) : {conv}/100 · Prob. gain net estimée : {int(round(net_prob*100))} % · Sortino : {sortino if sortino is not None else 'indisponible'}",
            as_of=as_of_date, reference_date=as_of_date,
            signals=signals + (base.get('signals') or []),
            probability_forecast=None,
            probability_status='Non calibrée : en attente de 30+ échéances vérifiées dans forecast_journal',
            statistical_evidence_1y=(hist_result or {}).get('statistical_evidence_1y'),
            statistical_warning='Paliers par hausse estimée; la fourchette 70% mesure la dispersion attendue.',
            analysis_quality='historique' if forecast_eligible else 'exploratoire',
            multi_year_rule=my_rule,
            is_theoretical=True,
            guaranteed=False,
            theoretical_disclaimer="Aide théorique à la décision fondée sur l'observation statistique des dernières années — ce résultat est indicatif et ne garantit aucune valeur ou performance future."
        )
        return base

    @classmethod
    def explain_potential(cls, analysis_or_card, horizon='1y', reliability=None):
        """Décompose le potentiel tendanciel en 4 facteurs explicables en français dont la somme des points vaut `potential`."""
        if horizon not in ('6m', '1y', '2y'):
            horizon = '1y'
        if not isinstance(analysis_or_card, dict):
            row = {}
        elif isinstance(analysis_or_card.get('potential_index'), dict):
            card_part = {k: v for k, v in analysis_or_card.items() if k != 'potential_index'}
            row = dict(card=card_part, **analysis_or_card['potential_index'])
            if row.get('current_eur') is None:
                eff = card_part.get('effective_price') if card_part.get('effective_price') is not None else card_part.get('price')
                if eff is not None:
                    row['current_eur'] = eff
            if row.get('current') is None and row.get('current_eur') is not None:
                row['current'] = row['current_eur']
        else:
            row = dict(analysis_or_card)

        if (row.get('current_eur') is not None or row.get('current') is not None) and (
            row.get('horizon') != horizon or 'potential' not in row
        ):
            try:
                row = cls.scale_to_horizon(row, horizon)
            except Exception:
                pass

        c = row.get('card') if isinstance(row.get('card'), dict) else row
        is_sealed = bool(
            c.get('product_kind') == 'sealed'
            or norm(str(c.get('condition', ''))) == 'scelle'
            or has_term(norm(str(c.get('full_name', ''))), SEALED_TERMS)
        )
        pot = row.get('potential')
        eligible = bool(row.get('is_forecast_eligible')) and pot is not None
        try:
            if eligible:
                pot = round(float(pot), 2)
                if not math.isfinite(pot):
                    eligible = False
                    pot = None
        except (TypeError, ValueError):
            eligible = False
            pot = None

        rel_obj = reliability if isinstance(reliability, dict) else dict(
            n=0,
            total_evaluated=0,
            hit_rate=None,
            median_error=None,
            enough=False,
            message='Pas assez de recul (moins de 30 échéances vérifiées)'
        )

        days = int(row.get('history_days') or 0)
        obs = int(row.get('history_observations') or row.get('observations') or 0)
        conv = int(row.get('conviction') or 25)
        disp = float(row.get('source_dispersion') or 0.0)
        bt_err = row.get('backtest_error')
        my_rule = row.get('multi_year_rule') if isinstance(row.get('multi_year_rule'), dict) else cls.derive_multi_year_rule(row, c)
        theo_disclaimer = (
            row.get('theoretical_disclaimer')
            or "Aide théorique à la décision fondée sur l'observation statistique des dernières années — ce résultat est indicatif et ne garantit aucune valeur ou performance future."
        )

        if not eligible:
            confidence = 'fragile'
            warn_msg = row.get('statistical_warning') or (
                f'Historique insuffisant ({days}j, {obs} relevés) : au moins 20 relevés datés sur 90 jours sont requis.'
            )
            factors = [
                dict(
                    key='tendance_historique',
                    label='Tendance historique des prix',
                    points=0.0,
                    detail=warn_msg
                ),
                dict(
                    key='equilibre_rappel',
                    label='Rappel vers le prix médian',
                    points=0.0,
                    detail='Médiane de long terme non disponible faute de série temporelle complète.'
                ),
                dict(
                    key='regime_volatilite_amortissement',
                    label='Régime de volatilité & amortissement',
                    points=0.0,
                    detail='Aucune extrapolation appliquée sur une cote isolée ou trop courte.'
                ),
                dict(
                    key='accord_sources_ou_scelle',
                    label='Ancienneté & profil scellé' if is_sealed else 'Accord des sources & profil de rareté',
                    points=0.0,
                    detail='Signal exploratoire descriptif uniquement (aucune projection chiffrée émise).'
                ),
            ]
            return dict(
                horizon=horizon,
                potential=None,
                net_potential=None,
                tier='Signal exploratoire',
                confidence=confidence,
                factors=factors,
                reliability=rel_obj,
                multi_year_rule=my_rule,
                is_theoretical=True,
                guaranteed=False,
                disclaimer=theo_disclaimer
            )

        if days >= 180 and obs >= 30 and conv >= 65 and disp <= 25.0 and (bt_err is None or bt_err <= 20.0):
            confidence = 'solide'
        elif days < 120 or obs < 22 or conv < 45 or disp > 40.0 or (bt_err is not None and bt_err > 35.0):
            confidence = 'fragile'
        else:
            confidence = 'correct'

        cur = float(row.get('current_eur') if row.get('current_eur') is not None else (row.get('current') or 10.0))
        if cur <= 0:
            cur = 10.0
        ref = float(row.get('reference') or cur)
        growth_t = float(row.get('growth_target') or (cur * (1.0 + pot / 100.0)))
        rebound_t = float(row.get('rebound_target') or cur)
        hurst = float(row.get('hurst') or 0.50)
        vol = float(row.get('volatility') if row.get('volatility') is not None else 22.0)

        base_1y = row.get('potential_1y')
        if base_1y is None:
            base_1y = row.get('_base_potential_1y') if row.get('_base_potential_1y') is not None else pot
        base_1y = float(base_1y)
        h_scale = (pot / base_1y) if abs(base_1y) > 1e-6 else (0.54 if horizon == '6m' else (1.65 if horizon == '2y' else 1.0))

        # Attribution exacte issue de project() / blend_multi_source() lorsqu'elle est présente
        if row.get('_attr_trend') is not None:
            pts_trend = round(float(row['_attr_trend']) * h_scale, 2)
            pts_rappel = round(float(row.get('_attr_ou') or 0.0) * h_scale, 2)
            pts_vol_amort = round(float(row.get('_attr_damp') or 0.0) * h_scale, 2)
            pts_sources = round(pot - (pts_trend + pts_rappel + pts_vol_amort), 2)
        else:
            g_growth_1y = ((growth_t / cur) - 1.0) * 100.0
            damp_frac = 0.25 if (vol > 28.0 or row.get('beat_naive') is False) else 0.18
            pts_trend = round((g_growth_1y * h_scale) / (1.0 - damp_frac), 1)
            pts_vol_amort = round((g_growth_1y * h_scale) - pts_trend, 1)
            if abs(rebound_t - cur) > 1e-4:
                w_ou = 0.45 if hurst <= 0.46 else (0.30 if hurst <= 0.52 else 0.15)
                g_reb_1y = ((rebound_t / cur) - 1.0) * 100.0
                pts_rappel = round(w_ou * (g_reb_1y - g_growth_1y) * h_scale, 1)
            else:
                pts_rappel = 0.0
            pts_sources = round(pot - (pts_trend + pts_rappel + pts_vol_amort), 2)

        ch30 = row.get('change30')
        ch30_txt = f', variation 30j {float(ch30):+.1f}%' if ch30 is not None else ''
        dev_med = ((cur / ref) - 1.0) * 100.0 if ref > 0 else 0.0
        pub_days = age_days(c.get('published_on')) or days
        cls_label = row.get('asset_lifecycle_label') or cls.classify_tcg_asset_class(c)[1]
        n_eff_disp = row.get('effective_observations') or obs

        factors = [
            dict(
                key='tendance_historique',
                label='Tendance historique des prix',
                points=pts_trend,
                detail=f'Pente robuste Theil-Sen mesurée sur {days} jours ({int(round(float(n_eff_disp)))} obs. effectives{ch30_txt}).'
            ),
            dict(
                key='equilibre_rappel',
                label='Rappel vers le prix médian',
                points=pts_rappel,
                detail=f'Cours actuel ({cur:.2f} €) face au niveau d’équilibre détréndé ({ref:.2f} €, écart {dev_med:+.1f}%).'
            ),
            dict(
                key='regime_volatilite_amortissement',
                label='Régime de volatilité & amortissement',
                points=pts_vol_amort,
                detail=f'Amortissement continu Lo-MacKinlay / Walk-Forward (Hurst {hurst:.2f}) et volatilité ({vol:.1f}%).'
            ),
            dict(
                key='accord_sources_ou_scelle',
                label='Cohorte Scellé & Prior Bayésien' if is_sealed else 'Cohorte Bayésienne & Risque Rare/Méta',
                points=pts_sources,
                detail=(
                    f'{cls_label} (ancienneté ~{int(pub_days)}j, densité {conv}/100, dispersion {disp:.1f}%).'
                )
            ),
        ]

        net_pot = row.get('net_potential')
        if net_pot is None:
            net_pot = cls.net_after_fees(pot)
        tier = str(row.get('tier') or cls.classify_tier(pot))

        return dict(
            horizon=horizon,
            potential=pot,
            net_potential=net_pot,
            affine_net_potential=row.get('affine_net_potential'),
            conformal_q15=row.get('conformal_q15'),
            conformal_q85=row.get('conformal_q85'),
            conformal_interval_70=row.get('conformal_interval_70'),
            net_gain_prob_est=row.get('net_gain_prob_est'),
            risk_adjusted_score=row.get('risk_adjusted_score'),
            asset_lifecycle_label=cls_label,
            tier=tier,
            confidence=confidence,
            factors=factors,
            reliability=rel_obj,
            multi_year_rule=my_rule,
            is_theoretical=True,
            guaranteed=False,
            disclaimer=theo_disclaimer
        )
