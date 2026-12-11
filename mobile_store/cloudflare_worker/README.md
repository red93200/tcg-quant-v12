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

## Veille serveur 24/7 (Lot W2a)

Le Worker ne fait plus que proxyfier : un **Cron toutes les 3 minutes** contrôle
le catalogue curaté (`src/watch_catalog.js`) en curseur tournant (5 offres/tick,
les produits `hot` 2× plus souvent), parse les fiches avec les règles durcies du
Lot W1, et pousse les alertes restock/précommande en **FCM HTTP v1 par topics**
(`drop_<key>`) — zéro base utilisateur, zéro PII côté serveur.

| Route | Rôle |
|---|---|
| `GET /watch/feed` | état consolidé public (produits, statuts boutiques, `last_restock_seen`) — `Cache-Control: public, max-age=30` |
| `GET /watch/status` | santé du cron : dernier tick, erreurs, mode FCM actif/dry-run, KV lié |
| `GET /watch/tick` | déclenche un tick manuel (protégé par `WATCH_KEY` si configurée) |

### Mise en service (une fois)

```powershell
.\node_modules\.bin\wrangler.cmd kv namespace create WATCH_KV
# copier l'id dans wrangler.toml ([[kv_namespaces]], 3 lignes à décommenter)
.\node_modules\.bin\wrangler.cmd secret put FCM_PROJECT_ID     # tcg-quant-b2036
.\node_modules\.bin\wrangler.cmd secret put FCM_CLIENT_EMAIL   # compte de service Firebase
.\node_modules\.bin\wrangler.cmd secret put FCM_PRIVATE_KEY    # clé privée (jamais commitée)
```

Sans les secrets FCM, tout fonctionne en **dry-run** : la veille et le feed sont
opérationnels, les alertes sont loguées au lieu d'être poussées.

### Budgets plan gratuit — la mathématique honnête

- **Cron** : 480 ticks/jour × 1 écriture KV consolidée (`watch_feed_v1`) = 480
  écritures/jour — sous le plafond KV gratuit (~1 000/jour) avec marge.
- **CPU** : 10 ms/invocation max. Le parseur est optimisé pour ce budget
  (profilé : ~1 ms/page décisive JSON-LD, ~2,3 ms/page à analyse texte) ;
  l'attente réseau ne compte pas dans le CPU. 5 offres/tick ≈ 5-9 ms.
- **Découvertes terrain intégrées au parseur** : philibert réécrit les fiches
  délistées en page catégorie (HTTP 200 — détection canonical, sinon faux
  restocks) ; play-in place le JSON-LD Product à ~500k ; les reCAPTCHA des
  formulaires de contact ne sont PAS des blocages (faux positifs) ;
  `schema.org/BackOrder` = commandable → traité comme précommande.

### Tests

```powershell
node test\test_shop_parsers.mjs    # règles de parsing (21 tests)
node test\test_cron_logic.mjs      # round-robin + anti-rebond (19 tests)
node test\test_fcm_v1.mjs          # JWT RS256 + topics (12 tests)
node test\test_real_pages.mjs      # fixtures réelles capturées (15 tests)
node test\test_integration.mjs     # end-to-end réseau live, ticks réels (21 tests)
```