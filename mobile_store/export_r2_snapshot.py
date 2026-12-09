"""Génère le snapshot quotidien statique compressé pour Cloudflare R2 (0 € d'egress).

Usage (local ou GitHub Actions quotidien) :
    python -B mobile_store/export_r2_snapshot.py

Produit :
    mobile_store/r2_dist/tcg_quant_daily_snapshot.json
    mobile_store/r2_dist/tcg_quant_daily_snapshot.json.gz

Ce script exécute le moteur Python complet (ApiBridge + ForecastEngine Theil-Sen) côté serveur/CI
afin que l'application mobile iOS/Android (Capacitor) bénéficie de cotes et scores à jour
sans embarquer d'interpréteur Python ni exposer les formules économétriques côté client.
"""
import datetime as dt
import gzip
import hashlib
import json
import pathlib
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tcg_bridge import ApiBridge  # noqa: E402


def build_r2_snapshot() -> dict:
    dist_dir = ROOT / "mobile_store" / "r2_dist"
    dist_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        bridge = ApiBridge(pathlib.Path(td) / "etl_r2.sqlite3")
        market_rows = bridge._build_curated_market_rows(universe="Global", horizon="1y", kind="all")

    compact_items = []
    for r in market_rows:
        p = r.get("potential_index") or {}
        compact_items.append({
            "tcg": r.get("tcg"),
            "full_name": r.get("full_name"),
            "set_name": r.get("set_name"),
            "card_num": r.get("card_num"),
            "rarity": r.get("rarity"),
            "language": r.get("language", "fr"),
            "finish": r.get("finish", "normal"),
            "product_kind": r.get("product_kind", "card"),
            "price": r.get("effective_price") or r.get("price") or 0.0,
            "tier": p.get("tier", "Moyen"),
            "net_return_pct": p.get("net_return_pct"),
            "target_eur": p.get("target_eur"),
            "confidence": p.get("confidence", "Modérée"),
        })

    payload = {
        "schema": "tcg_quant_r2_snapshot_v1",
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "disclaimer": "Données et projections théoriques indicatives sans garantie financière.",
        "items_count": len(compact_items),
        "items": compact_items,
    }
    raw_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    sha256_hex = hashlib.sha256(raw_bytes).hexdigest()

    json_path = dist_dir / "tcg_quant_daily_snapshot.json"
    gz_path = dist_dir / "tcg_quant_daily_snapshot.json.gz"
    json_path.write_bytes(raw_bytes)
    gz_path.write_bytes(gzip.compress(raw_bytes, compresslevel=9))

    return {
        "json_path": str(json_path),
        "gz_path": str(gz_path),
        "items_count": len(compact_items),
        "raw_bytes": len(raw_bytes),
        "gzip_bytes": gz_path.stat().st_size,
        "sha256": sha256_hex,
    }


if __name__ == "__main__":
    print(json.dumps(build_r2_snapshot(), ensure_ascii=False))
