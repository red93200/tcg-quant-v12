# TCG Quant — Watch Proxy (Cloudflare Worker)

Fetch des pages produits TCG depuis les IP Cloudflare, avec cache et allowlist
stricte. Remplace `r.jina.ai` / `allorigins` pour les boutiques qui bloquent les
IP mobiles, sans envoyer les URLs à des tiers.

## Déploiement (5 min, gratuit)

```bash
cd mobile_store/cloudflare_worker
npm i -g wrangler        # ou npx wrangler
npx wrangler login       # compte Cloudflare gratuit
npx wrangler deploy
```

L'URL obtenue ressemble à : `https://tcg-quant-watch.<compte>.workers.dev`

## Activer dans l'app (sans rebuild)

Dans la WebView / console de l'app, une seule fois :

```js
localStorage.setItem('tcg_watch_worker_url', 'https://tcg-quant-watch.<compte>.workers.dev')
```

La stratégie `worker` s'insère alors automatiquement entre `direct` et `reader`
pour tous les sites (y compris ceux à ordre personnalisé).

## Clé optionnelle (recommandé)

```bash
npx wrangler secret put WATCH_KEY   # choisir une longue chaîne aléatoire
```

Puis dans l'app, la clé doit être envoyée — prévu via header `X-TCG-Watch-Key`.
(TODO intégration app : lire `localStorage.tcg_watch_worker_key` et l'envoyer.)

## Endpoints

| Route | Rôle |
|---|---|
| `GET /health` | `{ok:true}` — test de vie |
| `GET /sites` | domaines autorisés (debug) |
| `GET /fetch?url=<https>` | HTML brut + `ETag` / `Last-Modified` / `x-worker-cache` |

## Sécurité

- **Allowlist stricte** : seuls les ~30 domaines TCG curés sont fetchables
  (suffixe exact ou sous-domaine). Tout le reste → `403 domain_not_allowed`.
  Ce n'est PAS un proxy ouvert.
- HTTPS uniquement, pas d'userinfo, timeout 12 s, plafond 1,6 Mo.
- Rate limit best-effort 60 req/min/IP par isolate. **Renforcer** dans le
  dashboard Cloudflare : *Security → WAF → Rate limiting* →
  `tcg-quant-watch.workers.dev/fetch` → 30 req/min/IP → action Block 10 min.
- Pas de log des URLs cibles (privacy by design).

## Cache & quotas

- Cache API : TTL 90 s (plancher), respecte `Cache-Control` origine jusqu'à 600 s.
- `If-None-Match` / `If-Modified-Since` propagés ; `304` servi depuis le cache.
- **Math honnête** : le plan gratuit = 100 000 req/jour. À 5 min d'intervalle
  et 10 cibles actives ≈ 2 880 req/jour/utilisateur → ~35 utilisateurs.
  Options : monter `interval_sec` minimum, ou Workers Paid (5 $/mois,
  10 M req/jour) quand la base grandit.

## Limites connues

- Les IP Cloudflare sont parfois bloquées par Datadome/Queue-it au même titre
  que les IP mobiles — c'est un étage de plus, pas une baguette magique.
  L'escalade `direct → worker → reader → proxy` absorbe ces cas.
- Le Worker ne rend pas le JS (SPA) : Cultura & co. passent toujours par
  `reader` (r.jina.ai). Un rendu JS demanderait Browser Rendering (payant).
