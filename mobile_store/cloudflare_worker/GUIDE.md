# Guide Cloudflare — TCG Quant Watch Proxy

> **Pour qui** : le propriétaire de l'app TCG Quant (pas besoin d'être développeur).
> **Ce document** : tout ce qu'il faut savoir pour utiliser, surveiller et maintenir
> le Worker `tcg-quant-watch` en toute sérénité.

---

## 1. C'est quoi, concrètement ?

Un **Cloudflare Worker** = un mini-serveur que Cloudflare exécute pour toi, partout
dans le monde, **gratuitement** (dans la limite de 100 000 requêtes/jour).

Le tien a un seul rôle : **aller chercher les pages produits des boutiques TCG**
(Fnac, JouéClub, Philibert…) depuis les serveurs Cloudflare, puis renvoyer le HTML
à l'app mobile. Avantages :

- **Contournement CORS** : le téléphone n'a plus de restriction de domaine.
- **IP « propres »** : certaines boutiques bloquent les IP mobiles mais laissent
  passer celles de Cloudflare.
- **Cache intelligent** : les pages identiques sont servies depuis le cache
  Cloudflare au lieu de re-solliciter la boutique (moins de requêtes, plus rapide,
  plus polie envers les sites).
- **Vie privée** : les URLs surveillées ne transitent plus par des services tiers
  (r.jina.ai, allorigins) pour les sites qui passent par le Worker.

### L'escalade dans l'app (rappel)

À chaque vérification de stock, l'app essaie dans l'ordre :

```
1. direct   → le téléphone interroge la boutique lui-même
2. worker   → ton Worker Cloudflare (ce document)
3. reader   → r.jina.ai (service tiers, gratuit)
4. proxy    → allorigins.win (service tiers, gratuit)
```

Le premier qui renvoie une page **exploitable** gagne. Si un site bloque tout le
monde (Amazon, files Queue-it…), le statut « protection détectée » s'affiche et
l'utilisateur est prévenu — c'est voulu, pas un bug.

---

## 2. Votre compte et vos accès

| Élément | Valeur |
|---|---|
| Email du compte | `red93200@gmail.com` |
| Nom du Worker | `tcg-quant-watch` |
| URL publique | `https://tcg-quant-watch.red93200.workers.dev` |
| Plan | **Gratuit** (Workers Free) |
| Quota | 100 000 requêtes / jour |
| Fichiers | `mobile_store/cloudflare_worker/` |

**Connexion admin** : `npx wrangler login` dans le dossier `cloudflare_worker/`
(une fenêtre Cloudflare s'ouvre → Autoriser). Déjà fait sur ce PC.

---

## 3. Surveiller le Worker (au quotidien)

### a) Santé rapide — 10 secondes

Ouvrir dans un navigateur :

```
https://tcg-quant-watch.red93200.workers.dev/health
```

Réponse attendue : `{"ok":true,"ts":…}` → tout va bien.

### b) Les logs d'exécution (erreurs, détails)

1. `dash.cloudflare.com` → **Workers & Pages** → `tcg-quant-watch`
2. Onglet **Logs** (ou **Observability**) → **View logs**
3. Tu vois chaque invocation : succès, erreurs, exceptions.

### c) En direct depuis le terminal (optionnel)

```powershell
cd mobile_store/cloudflare_worker
.\node_modules\.bin\wrangler.cmd tail
```

Affiche le flux temps réel des requêtes pendant que l'app tourne.

### d) Statistiques d'usage

Dashboard → Worker → **Metrics** : requêtes/jour, taux d'erreur, CPU.
C'est là que tu verras approcher la limite des 100k/jour.

---

## 4. Le quota — le seul vrai point de vigilance

| Usage typique | Requêtes/jour |
|---|---|
| 1 utilisateur, 5 cibles, toutes les 5 min, app ouverte 8 h/jour | ~480 |
| 10 utilisateurs dans ces conditions | ~4 800 |
| 30 utilisateurs | ~14 400 |
| **Limite gratuite** | **100 000** |

**En pratique** : le gratuit tient largement jusqu'à ~50-100 utilisateurs actifs.

**Signes d'alerte** : le Worker commence à répondre `429 rate_limited` ou les
alertes Watch tardent. **Ce n'est pas grave** : l'app bascule automatiquement sur
`reader`/`proxy` — les utilisateurs continuent d'être servis.

**Le jour où ça arrive** : Workers Paid = **5 $/mois → 10 millions de requêtes**.
Une ligne dans `wrangler.toml` ou un clic dans le dashboard. Ce sera même un
argument pour le forfait Pro (« veille illimitée financée par l'abonnement »).

---

## 5. Maintenance courante

### Modifier le code du Worker

```powershell
cd mobile_store/cloudflare_worker
# éditer src/worker.js
.\node_modules\.bin\wrangler.cmd deploy     # ~10 secondes, zéro coupure
```

### Ajouter un domaine de boutique autorisé

Éditer la liste `ALLOWED_SUFFIXES` dans `src/worker.js`, redéployer.
(Attention : la liste doit rester alignée avec `CURATED_MSRP_SITES` dans
`tcg_watch.py` côté desktop.)

### Changer le TTL du cache

Constantes en haut de `src/worker.js` : `CACHE_TTL_SEC` (90 s) et
`CACHE_TTL_MAX` (600 s). Baisser = données plus fraîches mais plus de requêtes
d'origine. Pour du restock, 90 s est déjà très réactif.

### Désactiver le Worker dans l'app (sans rien casser)

Deux niveaux possibles :

- **Par utilisateur** (test) : `localStorage.setItem('tcg_watch_worker_url','off')`
- **Globalement** : remettre `WATCH_WORKER_BASE = ''` dans
  `mobile_store/build_mobile_www.py` et rebuilder. L'escalade retombe sur
  reader/proxy — rien d'autre ne change.

### Rollback (version précédente)

Dashboard → Worker → **Deployments** → cliquer un ancien déploiement →
**Rollback**. Ou `wrangler rollback` en CLI.

---

## 6. Sécurité — ce qui est déjà en place

| Protection | Détail |
|---|---|
| **Allowlist stricte** | ~30 domaines TCG uniquement ; tout le reste → `403`. Testé : google.com rejeté. |
| **HTTPS only** | Pas d'URL `http://`, pas d'userinfo (`user:pass@`). |
| **Plafond de taille** | 1,6 Mo max par page (les pages géantes sont rejetées). |
| **Timeout** | 12 s max par requête d'origine — pas de Worker qui tourne en boucle. |
| **Rate limit** | 60 req/min par IP (best-effort, par isolate). |
| **Pas de logs d'URLs** | Le Worker ne journalise pas les pages demandées. |
| **Clé optionnelle** | `WATCH_KEY` disponible en secret si un jour nécessaire (non activée : l'allowlist suffit à cette échelle, et la clé dans l'APK serait de toute façon extractible). |

**Limite honnête** : les requêtes vers `*.workers.dev` ne passent pas par les
règles WAF de zone (il n'y a pas de domaine custom). La protection anti-abus
est donc : allowlist + rate limit in-worker + la protection anti-abus native de
Cloudflare sur workers.dev. Si un jour tu prends un **domaine custom**
(ex. `watch.tondomaine.com`), on pourra ajouter des règles WAF avancées — mais
ce n'est pas nécessaire maintenant.

---

## 7. Coût — tout est gratuit aujourd'hui

| Poste | Tarif | Usage actuel |
|---|---|---|
| Workers (requêtes) | Gratuit < 100k/jour | ~quelques centaines/jour |
| Workers Logs | Gratuit | activé |
| Cache API | Inclus | activé |
| Domaine custom | Optionnel, ~10-15 $/an | **non pris** |
| Workers Paid | 5 $/mois si > 100k/jour | pas nécessaire |

**À ne pas prendre** : Browser Rendering (rendu JS, 10 $/mois) — inutile tant
que r.jina.ai couvre les SPA.

---

## 8. Dépannage — les symptômes et les causes

| Symptôme | Cause probable | Action |
|---|---|---|
| `/health` ne répond pas | Worker supprimé ou mauvais compte | `wrangler deploy` à nouveau |
| `429 rate_limited` | Quota journalier ou rate limit IP | Normal si > 100k/jour → voir §4 ; sinon attendre 1 min |
| `403 domain_not_allowed` | L'URL n'est pas une boutique curée | Normal — c'est la sécurité |
| `origin_http_403` | La boutique bloque les IP Cloudflare | Normal pour Fnac/Amazon → l'app escalade vers reader |
| `origin_unreachable` | Site en panne ou timeout | L'app réessaiera au prochain poll + backoff |
| Alertes qui tardent | Backoff après erreurs ou cooldown 45 s/domaine | Comportement voulu, voir `tcg_watch.js` |

---

## 9. Fiche mémo (à garder sous la main)

```
URL        : https://tcg-quant-watch.red93200.workers.dev
Compte     : red93200@gmail.com
Dossier    : mobile_store/cloudflare_worker/
Deploy     : .\node_modules\.bin\wrangler.cmd deploy
Logs live  : .\node_modules\.bin\wrangler.cmd tail
Dashboard  : https://dash.cloudflare.com → Workers & Pages
Test       : /health → {"ok":true}
```

**Règle d'or** : ne jamais supprimer le Worker sans preventive — l'app
retombe proprement sur les services tiers, mais tu perds l'avantage
« URLs chez toi » et une partie des boutiques qui ne passent que par Cloudflare.
