"""Constructeur d'index visuel Palier C (128-dim int8) & catalogue unifié multi-univers pour TCG Quant.

Exécution :
    python -B mobile_store/visual_index/build_visual_index.py --universe Pokemon --limit 2000
    python -B mobile_store/visual_index/build_visual_index.py --universe MTG --set ltr
    python -B mobile_store/visual_index/build_visual_index.py --universe OnePiece --limit 1500

Sorties dans `mobile_store/visual_index/out/` :
  - `visual_shard_<slug>.bin`      : vecteurs 128-dim L2-normalisés quantifiés int8 (128 octets/carte)
  - `visual_meta_<slug>.json`      : métadonnées légères alignées par index (id, nom, set, n°, img, prix EUR)
  - `vectorize_<slug>.ndjson`      : export prêt pour `npx wrangler vectorize insert` (Cloudflare Vectorize)

Le descripteur 128-dim est mathématiquement IDENTIQUE à `computeClientVisualVector128()` dans
`mobile_store/build_mobile_www.py` :
  - Dims  0..63 : Luminance 8x8 z-scorée (anti-reflet luma < 246), poids 0.55
  - Dims 64..79 : Chrominance RG (R - G) 4x4 z-scorée (minStd = 14), poids 0.16
  - Dims 80..95 : Chrominance YB (0.5*(R+G) - B) 4x4 z-scorée (minStd = 14), poids 0.14
  - Dims 96..127: Histogramme de gradients orientés 2x2x8 (HOG-lite sur 32x32), poids 0.15
  -> Vecteur final normalisé L2 puis quantifié en int8 [-127, +127].

Prérequis : Pillow (`pip install pillow`) — zéro dépendance lourde obligatoire.
"""
import argparse
import concurrent.futures
import io
import json
import math
import pathlib
import struct
import urllib.parse
import urllib.request

try:
    from PIL import Image
except ImportError as exc:
    raise SystemExit("Pillow requis : pip install pillow") from exc

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
OUT_DIR = ROOT / 'mobile_store' / 'visual_index' / 'out'
UA = 'TCGQuant-VisualIndexer/2.0'


def fetch_bytes(url: str, timeout: int = 12) -> bytes:
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': '*/*'})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_json(url: str, timeout: int = 15):
    return json.loads(fetch_bytes(url, timeout=timeout).decode('utf-8'))


def _zscore(arr, valid, min_std: float = 1.0):
    vals = [arr[i] for i in range(len(arr)) if valid[i]]
    if not vals:
        return [0.0] * len(arr)
    mean = sum(vals) / len(vals)
    var = sum((v - mean) ** 2 for v in vals) / len(vals)
    sd = max(min_std, math.sqrt(var) or 1.0)
    return [((arr[i] - mean) / sd) if valid[i] else 0.0 for i in range(len(arr))]


def compute_visual_vector_128(img: Image.Image, crop_box=(0.07, 0.08, 0.86, 0.52)):
    """Calcule le vecteur 128-dim L2-normalisé strictement identique au client JS."""
    im = img.convert('RGB')
    w, h = im.size
    x0 = max(0, int(round(crop_box[0] * w)))
    y0 = max(0, int(round(crop_box[1] * h)))
    cw = max(8, int(round(crop_box[2] * w)))
    ch = max(8, int(round(crop_box[3] * h)))
    crop = im.crop((x0, y0, min(w, x0 + cw), min(h, y0 + ch)))

    # 1) Grille 32x32 pour gradients orientés (HOG-lite 2x2 x 8 orientations)
    im32 = crop.resize((32, 32), Image.Resampling.BILINEAR)
    px32 = list(im32.getdata())
    lum32 = [0.2126 * r + 0.7152 * g + 0.0722 * b for (r, g, b) in px32]
    hog = [0.0] * 32
    for y in range(1, 31):
        qy = 0 if y < 16 else 1
        row = y * 32
        for x in range(1, 31):
            k = row + x
            if lum32[k] >= 246.0:
                continue
            gx = lum32[k + 1] - lum32[k - 1]
            gy = lum32[k + 32] - lum32[k - 32]
            mag = math.hypot(gx, gy)
            if mag < 1e-3:
                continue
            ang = math.atan2(gy, gx)
            if ang < 0:
                ang += math.pi
            b_idx = min(7, int((ang / math.pi) * 8.0))
            qx = 0 if x < 16 else 1
            hog[(qy * 2 + qx) * 8 + b_idx] += mag
    hog_norm = math.sqrt(sum(v * v for v in hog)) or 1.0
    hog = [v / hog_norm for v in hog]

    # 2) Luminance 8x8 (64 dims)
    im8 = crop.resize((8, 8), Image.Resampling.BILINEAR)
    px8 = list(im8.getdata())
    lum8 = [0.2126 * r + 0.7152 * g + 0.0722 * b for (r, g, b) in px8]
    val8 = [1 if l < 246.0 else 0 for l in lum8]
    z_lum8 = _zscore(lum8, val8, 1.0)
    l_norm = math.sqrt(sum(v * v for v in z_lum8)) or 1.0
    z_lum8 = [v / l_norm for v in z_lum8]

    # 3) Chrominance RG & YB 4x4 (16 + 16 dims)
    im4 = crop.resize((4, 4), Image.Resampling.BILINEAR)
    px4 = list(im4.getdata())
    rg4 = [float(r - g) for (r, g, b) in px4]
    yb4 = [0.5 * (r + g) - b for (r, g, b) in px4]
    val4 = [1 if (0.2126 * r + 0.7152 * g + 0.0722 * b) < 246.0 else 0 for (r, g, b) in px4]
    z_rg4 = _zscore(rg4, val4, 14.0)
    z_yb4 = _zscore(yb4, val4, 14.0)
    rg_norm = math.sqrt(sum(v * v for v in z_rg4)) or 1.0
    yb_norm = math.sqrt(sum(v * v for v in z_yb4)) or 1.0
    z_rg4 = [v / rg_norm for v in z_rg4]
    z_yb4 = [v / yb_norm for v in z_yb4]

    # Assemblage pondéré + normalisation L2 finale
    w_l, w_rg, w_yb, w_h = math.sqrt(0.55), math.sqrt(0.16), math.sqrt(0.14), math.sqrt(0.15)
    vec = (
        [v * w_l for v in z_lum8]
        + [v * w_rg for v in z_rg4]
        + [v * w_yb for v in z_yb4]
        + [v * w_h for v in hog]
    )
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


def quantize_int8(vec):
    return [max(-127, min(127, int(round(v * 127.0)))) for v in vec]


def collect_pokemon_cards(limit: int, set_filter: str = ''):
    sets = fetch_json('https://api.tcgdex.net/v2/fr/sets')
    cards = []
    for st in sets:
        sid = st.get('id', '')
        if set_filter and sid.lower() != set_filter.lower():
            continue
        try:
            detail = fetch_json(f'https://api.tcgdex.net/v2/fr/sets/{urllib.parse.quote(sid)}')
        except Exception:
            continue
        sname = detail.get('name') or sid
        tot = (detail.get('cardCount') or {}).get('official') or ''
        for c in detail.get('cards') or []:
            img_base = c.get('image') or ''
            if not img_base:
                continue
            lid = str(c.get('localId') or '')
            cards.append({
                'id': f'dex:fr:{c.get("id")}',
                'tcg': 'Pokemon',
                'full_name': c.get('name') or lid,
                'set_name': sname,
                'card_num': f'{lid}/{tot}' if (tot and lid.isdigit()) else lid,
                'img': f'{img_base}/high.webp',
                'thumb_url': f'{img_base}/low.webp',
                'provider': 'tcgdex',
            })
            if len(cards) >= limit:
                return cards
    return cards


def collect_mtg_cards(limit: int, set_filter: str = 'ltr'):
    cards = []
    q = f'e:{set_filter}' if set_filter else 'lang:fr'
    url = f'https://api.scryfall.com/cards/search?q={urllib.parse.quote(q)}&unique=prints'
    while url and len(cards) < limit:
        data = fetch_json(url)
        for c in data.get('data') or []:
            faces = c.get('card_faces') or [{}]
            im = c.get('image_uris') or faces[0].get('image_uris') or {}
            thumb = im.get('small') or im.get('normal') or ''
            if not thumb:
                continue
            pr = c.get('prices') or {}
            eur = float(pr.get('eur') or pr.get('eur_foil') or 0) or None
            cards.append({
                'id': f'sf:{c.get("id")}',
                'tcg': 'MTG',
                'full_name': c.get('printed_name') or c.get('name') or '',
                'set_name': c.get('set_name') or '',
                'card_num': str(c.get('collector_number') or ''),
                'price': eur,
                'img': im.get('normal') or thumb,
                'thumb_url': thumb,
                'provider': 'scryfall',
            })
            if len(cards) >= limit:
                break
        url = data.get('next_page') if data.get('has_more') else None
    return cards


def collect_onepiece_cards(limit: int, set_filter: str = ''):
    url = (
        f'https://optcgapi.com/api/sets/card/{urllib.parse.quote(set_filter.upper())}/'
        if set_filter else 'https://optcgapi.com/api/allSetCards/'
    )
    rows = fetch_json(url, timeout=25)
    cards = []
    seen = set()
    for c in (rows if isinstance(rows, list) else []):
        cid = str(c.get('card_set_id') or '').upper()
        img = c.get('card_image') or ''
        if not cid or not img or cid in seen:
            continue
        seen.add(cid)
        usd = float(c.get('market_price') or c.get('inventory_price') or 0)
        cards.append({
            'id': f'op:{cid}',
            'tcg': 'One Piece',
            'full_name': str(c.get('card_name') or cid).split(' (')[0].strip(),
            'set_name': c.get('set_name') or '',
            'card_num': cid,
            'price': round(usd * 0.92, 2) if usd > 0 else None,
            'img': img,
            'thumb_url': img,
            'provider': 'optcgapi',
        })
        if len(cards) >= limit:
            break
    return cards


def collect_lorcana_cards(limit: int, set_filter: str = ''):
    sets = fetch_json('https://api.lorcast.com/v0/sets')
    cards = []
    for st in (sets.get('results') if isinstance(sets, dict) else []):
        code = str(st.get('code') or '')
        if set_filter and code.lower() != set_filter.lower():
            continue
        try:
            data = fetch_json(f'https://api.lorcast.com/v0/cards/search?q=set:{urllib.parse.quote(code)}')
        except Exception:
            continue
        for c in (data.get('results') or []):
            im = (c.get('image_uris') or {}).get('digital') or {}
            thumb = im.get('small') or im.get('normal') or ''
            if not thumb:
                continue
            pr = c.get('prices') or {}
            usd = float(pr.get('usd') or pr.get('usd_foil') or 0)
            cards.append({
                'id': f'lc:{c.get("id")}',
                'tcg': 'Lorcana',
                'full_name': f'{c.get("name")} — {c.get("version")}' if c.get('version') else (c.get('name') or ''),
                'set_name': (c.get('set') or {}).get('name') or st.get('name') or 'Disney Lorcana',
                'card_num': str(c.get('collector_number') or ''),
                'price': round(usd * 0.92, 2) if usd > 0 else None,
                'img': im.get('normal') or thumb,
                'thumb_url': thumb,
                'provider': 'lorcast',
            })
            if len(cards) >= limit:
                return cards
    return cards


def index_card_item(card, crop_box):
    try:
        raw = fetch_bytes(card['thumb_url'], timeout=10)
        im = Image.open(io.BytesIO(raw))
        vec = compute_visual_vector_128(im, crop_box)
        qvec = quantize_int8(vec)
        meta = {k: v for k, v in card.items() if k != 'thumb_url'}
        return meta, vec, qvec
    except Exception:
        return None


def main():
    ap = argparse.ArgumentParser(description='Construit un shard visuel 128-dim int8 + NDJSON Cloudflare Vectorize.')
    ap.add_argument('--universe', required=True, choices=['Pokemon', 'MTG', 'OnePiece', 'Lorcana'])
    ap.add_argument('--set', dest='set_filter', default='', help='Code extension optionnel (ex: sv03.5, svp, ltr, OP-05)')
    ap.add_argument('--limit', type=int, default=1200)
    ap.add_argument('--workers', type=int, default=12)
    args = ap.parse_args()

    if args.universe == 'Pokemon':
        cards = collect_pokemon_cards(args.limit, args.set_filter)
        crop_box = (0.07, 0.08, 0.86, 0.52)
    elif args.universe == 'OnePiece':
        cards = collect_onepiece_cards(args.limit, args.set_filter)
        crop_box = (0.07, 0.07, 0.86, 0.62)
    elif args.universe == 'Lorcana':
        cards = collect_lorcana_cards(args.limit, args.set_filter)
        crop_box = (0.07, 0.08, 0.86, 0.46)
    else:
        cards = collect_mtg_cards(args.limit, args.set_filter or 'ltr')
        crop_box = (0.08, 0.11, 0.84, 0.43)

    print(f'Indexation visuelle de {len(cards)} cartes ({args.universe})...')
    metas = []
    bin_chunks = bytearray()
    ndjson_lines = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = [pool.submit(index_card_item, c, crop_box) for c in cards]
        for fut in concurrent.futures.as_completed(futs):
            res = fut.result()
            if not res:
                continue
            meta, vec, qvec = res
            metas.append(meta)
            bin_chunks.extend(struct.pack('128b', *qvec))
            ndjson_lines.append(json.dumps({
                'id': meta['id'],
                'values': [round(x, 5) for x in vec],
                'metadata': {
                    'tcg': meta['tcg'],
                    'full_name': meta['full_name'],
                    'set_name': meta['set_name'],
                    'card_num': meta['card_num'],
                    'img': meta.get('img', ''),
                },
            }, ensure_ascii=False))

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    slug_map = {'pokemon': 'pokemon', 'mtg': 'mtg', 'onepiece': 'one_piece', 'one piece': 'one_piece', 'lorcana': 'lorcana'}
    base_slug = slug_map.get(args.universe.lower(), args.universe.lower().replace(' ', '_'))
    slug = base_slug + (f'_{args.set_filter.lower()}' if args.set_filter else '')
    bin_path = OUT_DIR / f'visual_shard_{slug}.bin'
    meta_path = OUT_DIR / f'visual_meta_{slug}.json'
    nd_path = OUT_DIR / f'vectorize_{slug}.ndjson'

    bin_path.write_bytes(bytes(bin_chunks))
    meta_path.write_text(json.dumps({'version': 1, 'dim': 128, 'count': len(metas), 'items': metas}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    nd_path.write_text('\n'.join(ndjson_lines) + '\n', encoding='utf-8')
    print(f'OK : {len(metas)} cartes -> {bin_path.name} ({len(bin_chunks):,} octets) + {nd_path.name}')


if __name__ == '__main__':
    main()
